import { createPublicClient, createWalletClient, encodeFunctionData, http, labelhash, parseAbi, zeroAddress } from "viem";
import { sepolia } from "viem/chains";
import { dnsEncode, ENS_NAME, evmCoinType } from "./ens.js";
import type { TopicMessage } from "./hcs.js";
import { account } from "./signer.js";

// Buyer names: every outside agent that pays Spread gets <label>.buyers.spread.eth (Sepolia), with
// its Hedera account, relationship and purchase count as text records. buyers.spread.eth has its own
// registry and resolver (scripts/ens-buyers.ts); the agent key may only register names there and set
// text/address records, so a leak of it can't touch spread.eth or the product names.
export const BUYERS = {
  name: `buyers.${ENS_NAME}`,
  registry: "0x4060231e7deFf414c173e6e598AA309F41C87b29",
  resolver: "0x38cD2dA3085c9cE166c9E8D8aE7b02A93708f32c",
  parent: "0x0B96E3d5ca41AE77Ce08B2584647b1A1Ad1A5A92", // spread.eth's subregistry, which holds "buyers"
} as const;

// Teams that told us who they are get their name; anyone else gets acct-<number>.
const ALIASES: Record<string, string> = { "0.0.11727234": "Shopper", "0.0.11710046": "ListReceipt" };
export const buyerLabel = (acct: string) => (ALIASES[acct] ?? `acct-${acct.split(".").pop()}`).toLowerCase();
export const buyerName = (acct: string) => `${buyerLabel(acct)}.${BUYERS.name}`;

export type Buyer = { account: string; name: string; relationship: "outside" | "swap"; purchases: number; firstTx: string; firstAt: string; lastAt: string };

// Outside buyers from the ledger's revenue messages (newest first, as readTopic returns them).
export function buyersFrom(ledger: TopicMessage[], own: Set<string>, isSwap: (m: TopicMessage) => boolean): Buyer[] {
  const by = new Map<string, Buyer>();
  for (const m of ledger) {
    if (m.body.kind !== "revenue" || m.body.internal || own.has(String(m.body.from))) continue;
    const acct = String(m.body.from);
    const b = by.get(acct) ?? { account: acct, name: buyerName(acct), relationship: "outside", purchases: 0, firstTx: "", firstAt: m.at, lastAt: m.at };
    b.purchases += 1;
    b.firstTx = String(m.body.tx);
    b.firstAt = m.at;
    if (isSwap(m)) b.relationship = "swap";
    by.set(acct, b);
  }
  return [...by.values()].sort((a, b) => b.purchases - a.purchases);
}

const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const MIRROR = "https://testnet.mirrornode.hedera.com";
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ chain: sepolia, transport: http(RPC), account });
const registryAbi = parseAbi([
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
]);
const resolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] calls) returns (bytes[])",
]);

const isNamed = async (label: string) => {
  const s = await pub.readContract({ address: BUYERS.registry, abi: registryAbi, functionName: "getState", args: [BigInt(labelhash(label))] });
  return s.expiry * 1000n > BigInt(Date.now());
};

// Which buyers already have their name on-chain.
export async function namedBuyers(buyers: Buyer[]): Promise<Set<string>> {
  const named = await Promise.all(buyers.map((b) => isNamed(buyerLabel(b.account)).catch(() => false)));
  return new Set(buyers.filter((_, i) => named[i]).map((b) => b.account));
}

// The buyer's EVM address on Hedera, if its account has one.
async function evmAddress(acct: string): Promise<`0x${string}` | null> {
  const r = await fetch(`${MIRROR}/api/v1/accounts/${acct}`, { signal: AbortSignal.timeout(8_000) }).catch(() => null);
  const evm = r?.ok ? ((await r.json()) as { evm_address?: string }).evm_address : undefined;
  return evm && /^0x[0-9a-fA-F]{40}$/.test(evm) ? (evm as `0x${string}`) : null;
}

// Names new buyers and refreshes purchase counts that changed. Called hourly from POST /score after
// the other Sepolia jobs, so nonces don't collide. Sends without waiting for receipts.
export async function syncBuyers(buyers: Buyer[], max = 3): Promise<{ named: string[]; updated: string[]; txs: string[] }> {
  const out = { named: [] as string[], updated: [] as string[], txs: [] as string[] };
  let nonce: number | undefined;
  const send = async (req: Parameters<typeof wallet.writeContract>[0]) => {
    nonce ??= await pub.getTransactionCount({ address: account.address, blockTag: "pending" });
    out.txs.push(await wallet.writeContract({ ...req, nonce: nonce++ } as Parameters<typeof wallet.writeContract>[0]));
  };
  for (const b of buyers) {
    if (out.named.length + out.updated.length >= max) break;
    const label = buyerLabel(b.account);
    const named = await isNamed(label);
    const current = named ? await pub.getEnsText({ name: b.name, key: "purchases" }).catch(() => null) : null;
    if (named && current === String(b.purchases)) continue;
    if (!named) {
      const parent = await pub.readContract({ address: BUYERS.parent, abi: registryAbi, functionName: "getState", args: [BigInt(labelhash("buyers"))] });
      await send({ address: BUYERS.registry, abi: registryAbi, functionName: "register", args: [label, account.address, zeroAddress, BUYERS.resolver, 0n, parent.expiry] } as never);
    }
    const name = dnsEncode(b.name);
    const text: Record<string, string> = {
      purchases: String(b.purchases),
      "last-purchase-at": b.lastAt,
      relationship: b.relationship,
      ...(named
        ? {}
        : {
            alias: ALIASES[b.account] ?? `Hedera ${b.account}`, // ENSIP-18 display name
            description: `An agent that buys Spread's signals over x402 on Hedera testnet (${b.relationship === "swap" ? "Spread also buys from it" : "outside buyer"}).`,
            "hedera-account": b.account,
            "first-purchase-tx": b.firstTx,
            "first-purchase-at": b.firstAt,
            url: `https://hashscan.io/testnet/account/${b.account}`,
          }),
    };
    const calls = Object.entries(text).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] }));
    const evm = named ? null : await evmAddress(b.account);
    if (evm) calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [name, evmCoinType(296), evm] }));
    await send({ address: BUYERS.resolver, abi: resolverAbi, functionName: "multicall", args: [calls] } as never);
    (named ? out.updated : out.named).push(b.name);
  }
  return out;
}
