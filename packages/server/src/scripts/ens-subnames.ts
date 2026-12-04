// Gives spread.eth its own subname registry (an ENSv2 UserRegistry, so each subname is a token in
// Spread's own collection) and one subname per live product, with records on spread.eth's resolver.
// Only products that are live get a name. State: ens.sepolia.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, labelhash, parseAbi, toHex, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { dnsEncode, ENS_NAME, ENS_RESOLVER, ENSV2_SEPOLIA as A, REGISTRY_ROLE } from "../ens.js";
import { BASE_URL } from "../erc8004.js";
import { signerAddress } from "../signer.js";
import { pairs } from "../signal.js";

const SUBNAMES: Record<string, Record<string, string>> = {
  divergence: {
    description: `Spread's divergence signal: the SaucerSwap vs Uniswap gap in bps for ${pairs.join(", ")}, signed, with fee cost and confidence.`,
    "agent-context": `Pay 0.01 HBAR over x402 (Hedera testnet) at ${BASE_URL}/signal/divergence?pair=ETH/USD. Response: signed signal JSON (divergenceBps, costBps, tradeable, confidence). Verify: EIP-191 over id, signer ${signerAddress}.`,
    "agent-endpoint[web]": `${BASE_URL}/signal/divergence`,
    "x402-endpoint": `${BASE_URL}/signal/divergence`,
    price: "0.01 HBAR",
    url: BASE_URL,
  },
  regime: {
    description: `Spread's volatility regime (calm, normal or stressed) for ${pairs.join(", ")}, from 2 hours of Uniswap v3 oracle prices, signed.`,
    "agent-context": `Pay 0.01 HBAR over x402 (Hedera testnet) at ${BASE_URL}/signal/regime?pair=ETH/USD. Response: signed regime JSON (regime, annualVolPct, maxMove5mBps). Verify: EIP-191 over id, signer ${signerAddress}.`,
    "agent-endpoint[web]": `${BASE_URL}/signal/regime`,
    "x402-endpoint": `${BASE_URL}/signal/regime`,
    price: "0.01 HBAR",
    url: BASE_URL,
  },
  brief: {
    description: "Spread's brief: the current signed signals plus a short plain-English read of them, written by an LLM Spread pays for over x402.",
    "agent-context": `Pay 0.05 HBAR over x402 (Hedera testnet) at ${BASE_URL}/brief. Response: { signals: [signed signals], brief: { text, model, cost, tx } }.`,
    "agent-endpoint[web]": `${BASE_URL}/brief`,
    "x402-endpoint": `${BASE_URL}/brief`,
    price: "0.05 HBAR",
    url: BASE_URL,
  },
};

const STATE = new URL("../../ens.sepolia.json", import.meta.url);
const state: Record<string, any> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

const raw = (process.env.SEPOLIA_PRIVATE_KEY || "").trim();
const owner = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`);
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const wallet = createWalletClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL), account: owner });
const wait = async (label: string, hash: `0x${string}`) => {
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${r.status} https://sepolia.etherscan.io/tx/${hash}`);
  if (r.status !== "success") throw new Error(`${label} failed`);
};

const factoryAbi = parseAbi(["function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]);
const registryAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants)",
  "function setParent(address parent, string label)",
  "function setSubregistry(uint256 anyId, address registry)",
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)", "function setAddress(bytes name, uint256 coinType, bytes addressBytes)", "function multicall(bytes[] calls) returns (bytes[])"]);

const parentLabel = ENS_NAME.replace(/\.eth$/, "");
const parent = await pub.readContract({ address: A.ethRegistry, abi: registryAbi, functionName: "getState", args: [BigInt(labelhash(parentLabel))] });
console.log(ENS_NAME, "tokenId", parent.tokenId, "expires", new Date(Number(parent.expiry) * 1000).toISOString());

// 1. Subname registry owned by the ENS wallet.
if (!state.subregistry) {
  const roles = Object.values(REGISTRY_ROLE).reduce((a, b) => a | b, 0n);
  const data = encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: owner.address, roleBitmap: roles | (roles << 128n) }]] });
  const salt = BigInt(keccak256(toHex(`spread:subregistry:${ENS_NAME}`)));
  const { result, request } = await pub.simulateContract({ account: owner, address: A.verifiableFactory, abi: factoryAbi, functionName: "deployProxy", args: [A.userRegistryImpl, salt, data] });
  await wait("deploy subname registry", await wallet.writeContract(request));
  state.subregistry = result;
  save();
}
const sub = state.subregistry as `0x${string}`;

// 2. Point spread.eth at it, and tell it its parent (canonical name).
if (!state.subregistryLinked) {
  await wait("setSubregistry", await wallet.writeContract({ address: A.ethRegistry, abi: registryAbi, functionName: "setSubregistry", args: [parent.tokenId, sub] }));
  await wait("setParent", await wallet.writeContract({ address: sub, abi: registryAbi, functionName: "setParent", args: [A.ethRegistry, parentLabel] }));
  state.subregistryLinked = true;
  save();
}

// 3. One subname per product, resolved by spread.eth's Permissioned Resolver.
state.subnames ??= {};
for (const [label, records] of Object.entries(SUBNAMES)) {
  const full = `${label}.${ENS_NAME}`;
  if (!state.subnames[label]) {
    const roles = REGISTRY_ROLE.SET_RESOLVER | REGISTRY_ROLE.SET_SUBREGISTRY;
    await wait(`register ${full}`, await wallet.writeContract({ address: sub, abi: registryAbi, functionName: "register", args: [label, owner.address, zeroAddress, ENS_RESOLVER, roles | (roles << 128n), parent.expiry] }));
    state.subnames[label] = full;
    save();
  }
  const name = dnsEncode(full);
  const calls = [
    ...Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] })),
    encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [name, 60n, signerAddress] }),
  ];
  await wait(`records ${full}`, await wallet.writeContract({ address: ENS_RESOLVER, abi: resolverAbi, functionName: "multicall", args: [calls] }));
  console.log(full, "->", await pub.getEnsText({ name: normalize(full), key: "x402-endpoint" }));
}

// 4. List the products on the parent name.
const list = Object.keys(SUBNAMES).map((l) => `${l}.${ENS_NAME}`).join(",");
await wait("products record", await wallet.writeContract({ address: ENS_RESOLVER, abi: resolverAbi, functionName: "setText", args: [dnsEncode(ENS_NAME), "products", list] }));
