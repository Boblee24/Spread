// Sets up buyers.spread.eth: a subregistry and a resolver of its own, where Spread names the agents
// that pay it. Per the ENSv2 pattern, the agent key gets narrow rights here and nowhere else:
// REGISTRAR on the buyers registry, and SET_TEXT + SET_ADDRESS on the buyers resolver.
// The owner key keeps every other role. Run once: tsx --env-file=.env packages/server/src/scripts/ens-buyers.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, labelhash, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode, ENS_NAME, ENSV2_SEPOLIA as A, OWNER_ROLES, REGISTRY_ROLE, ROLE } from "../ens.js";
import { BASE_URL } from "../erc8004.js";
import { signerAddress } from "../signer.js";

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
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
]);
const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function multicall(bytes[] calls) returns (bytes[])",
]);

const LABEL = "buyers";
const FULL = `${LABEL}.${ENS_NAME}`;
const sub = state.subregistry as `0x${string}`;
if (!sub) throw new Error("run ens-subnames.ts first");
state.buyers ??= {};
const deploy = async (what: string, impl: `0x${string}`, data: `0x${string}`) => {
  const salt = BigInt(keccak256(toHex(`spread:${what}:${FULL}`)));
  const { result, request } = await pub.simulateContract({ account: owner, address: A.verifiableFactory, abi: factoryAbi, functionName: "deployProxy", args: [impl, salt, data] });
  await wait(`deploy ${what}`, await wallet.writeContract(request));
  return result;
};

// 1. The buyers resolver: owner gets everything, the agent key only text and address records.
if (!state.buyers.resolver) {
  const grants = [
    { account: owner.address, roleBitmap: OWNER_ROLES },
    { account: signerAddress, roleBitmap: ROLE.SET_TEXT | ROLE.SET_ADDRESS },
  ];
  state.buyers.resolver = await deploy("resolver", A.permissionedResolverImpl, encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [grants, []] }));
  save();
}

// 2. The buyers registry: owner gets everything, the agent key may only register names.
if (!state.buyers.registry) {
  const all = Object.values(REGISTRY_ROLE).reduce((a, b) => a | b, 0n);
  const grants = [
    { account: owner.address, roleBitmap: all | (all << 128n) },
    { account: signerAddress, roleBitmap: REGISTRY_ROLE.REGISTRAR },
  ];
  state.buyers.registry = await deploy("registry", A.userRegistryImpl, encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [grants] }));
  save();
}
const { registry, resolver } = state.buyers as { registry: `0x${string}`; resolver: `0x${string}` };

// 3. buyers.spread.eth in spread.eth's subregistry, pointing at both, and the registry's parent link.
if (!state.buyers.name) {
  const parent = await pub.readContract({ address: A.ethRegistry, abi: registryAbi, functionName: "getState", args: [BigInt(labelhash(ENS_NAME.replace(/\.eth$/, "")))] });
  const roles = REGISTRY_ROLE.SET_RESOLVER | REGISTRY_ROLE.SET_SUBREGISTRY;
  await wait(`register ${FULL}`, await wallet.writeContract({ address: sub, abi: registryAbi, functionName: "register", args: [LABEL, owner.address, registry, resolver, roles | (roles << 128n), parent.expiry] }));
  await wait("setParent", await wallet.writeContract({ address: registry, abi: registryAbi, functionName: "setParent", args: [sub, LABEL] }));
  state.buyers.name = FULL;
  save();
}

// 4. Records on buyers.spread.eth itself.
const name = dnsEncode(FULL);
const records = {
  description: "Agents that have paid Spread over x402. Spread's agent names each one here after its first purchase and keeps its purchase count current.",
  url: `${BASE_URL}/buyers`,
};
const calls = Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] }));
await wait(`records ${FULL}`, await wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] }));
console.log(FULL, { registry, resolver });
