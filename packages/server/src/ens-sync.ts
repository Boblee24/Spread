import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";
import { dnsEncode, ENS_NAME, ENS_RESOLVER } from "./ens.js";
import { account } from "./signer.js";

// Spread updates its own live stats on spread.eth (Sepolia), signing with its agent key, which
// only holds setText rights for LIVE_KEYS. At most once an hour; called from POST /score.
const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const RESOLVER = ENS_RESOLVER as `0x${string}`;
const EVERY_MS = 55 * 60_000;
const abi = parseAbi(["function setText(bytes name, string key, string value)", "function multicall(bytes[] calls) returns (bytes[])"]);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ chain: sepolia, transport: http(RPC), account });

export type LiveStats = { price: string; hitRate: number | null; scored: number; sales: number; refundRate?: string; netEdgeMedian?: string };

export async function syncEns(stats: LiveStats, now = Date.now()): Promise<{ tx?: string; skipped?: string }> {
  const last = await pub.getEnsText({ name: ENS_NAME, key: "updated-at" }).catch(() => null);
  if (last && now - Date.parse(last) < EVERY_MS) return { skipped: `updated ${last}` };
  const name = dnsEncode(ENS_NAME);
  const values: Record<string, string> = {
    price: stats.price,
    "hit-rate": stats.hitRate === null ? "n/a" : `${stats.hitRate}%`,
    "signals-scored": String(stats.scored),
    sales: String(stats.sales),
    "updated-at": new Date(now).toISOString(),
    // Agent may set these since scripts/ens-trust.ts (5 Dec).
    ...(stats.refundRate ? { "refund-rate": stats.refundRate } : {}),
    ...(stats.netEdgeMedian ? { "net-edge-median": stats.netEdgeMedian } : {}),
  };
  const calls = Object.entries(values).map(([k, v]) => encodeFunctionData({ abi, functionName: "setText", args: [name, k, v] }));
  // Send without waiting for the receipt: a serverless request shouldn't sit through a block.
  const tx = await wallet.writeContract({ address: RESOLVER, abi, functionName: "multicall", args: [calls] });
  return { tx };
}
