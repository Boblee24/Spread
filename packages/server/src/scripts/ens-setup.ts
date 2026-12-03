// One-off: gives Spread an ENSv2 name on Sepolia with its own Permissioned Resolver.
// Stages (each skips if already done, state kept in ens.sepolia.json):
//   1. deploy a Permissioned Resolver proxy owned by the ENS wallet (SEPOLIA_PRIVATE_KEY)
//   2. commit, wait 60 s, register the name (paid in Sepolia MockUSDC, minted here)
// Records are set by scripts/ens-records.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseAbi, toHex, zeroAddress, zeroHash } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ENS_NAME, ENSV2_SEPOLIA as A, OWNER_ROLES } from "../ens.js";

const STATE = new URL("../../ens.sepolia.json", import.meta.url);
const state: Record<string, string> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

const raw = (process.env.SEPOLIA_PRIVATE_KEY || "").trim();
const owner = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`);
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const wallet = createWalletClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL), account: owner });
const send = async (label: string, hash: `0x${string}`) => {
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${r.status} https://sepolia.etherscan.io/tx/${hash}`);
  if (r.status !== "success") throw new Error(`${label} failed`);
  return r;
};

const label = ENS_NAME.replace(/\.eth$/, "");
const DURATION = 31_536_000n; // 1 year

const factoryAbi = parseAbi(["function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]);
const resolverAbi = parseAbi(["function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)"]);
const registrarAbi = parseAbi([
  "function isAvailable(string) view returns (bool)",
  "function getRegisterPrice(string,uint64,address) view returns (uint256,uint256)",
  "function makeCommitment(string label,address owner,bytes32 secret,address subregistry,address resolver,uint64 duration,bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32)",
  "function register(string label,address owner,bytes32 secret,address subregistry,address resolver,uint64 duration,address paymentToken,bytes32 referrer) returns (uint256)",
]);
const erc20 = parseAbi(["function mint(address,uint256)", "function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);

console.log("owner", owner.address, "name", ENS_NAME);

// 1. Resolver
if (!state.resolver) {
  const data = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner.address, roleBitmap: OWNER_ROLES }], []] });
  const salt = BigInt(keccak256(toHex(`spread:${ENS_NAME}`)));
  const { result, request } = await pub.simulateContract({ account: owner, address: A.verifiableFactory, abi: factoryAbi, functionName: "deployProxy", args: [A.permissionedResolverImpl, salt, data] });
  await send("deploy resolver", await wallet.writeContract(request));
  state.resolver = result;
  save();
}
console.log("resolver", state.resolver);

// 2. Register
if (!state.registerTx) {
  if (!(await pub.readContract({ address: A.ethRegistrar, abi: registrarAbi, functionName: "isAvailable", args: [label] }))) throw new Error(`${ENS_NAME} is taken`);
  const [basePrice, premium] = await pub.readContract({ address: A.ethRegistrar, abi: registrarAbi, functionName: "getRegisterPrice", args: [label, DURATION, A.mockUsdc] });
  const price = basePrice + premium;
  if ((await pub.readContract({ address: A.mockUsdc, abi: erc20, functionName: "balanceOf", args: [owner.address] })) < price)
    await send("mint MockUSDC", await wallet.writeContract({ address: A.mockUsdc, abi: erc20, functionName: "mint", args: [owner.address, price * 2n] }));
  await send("approve", await wallet.writeContract({ address: A.mockUsdc, abi: erc20, functionName: "approve", args: [A.ethRegistrar, price] }));

  const secret = keccak256(toHex(`${owner.address}:${Date.now()}:${Math.random()}`));
  const args = [label, owner.address, secret, zeroAddress, state.resolver as `0x${string}`, DURATION, zeroHash] as const;
  const commitment = await pub.readContract({ address: A.ethRegistrar, abi: registrarAbi, functionName: "makeCommitment", args });
  await send("commit", await wallet.writeContract({ address: A.ethRegistrar, abi: registrarAbi, functionName: "commit", args: [commitment] }));
  console.log("waiting 70 s (minimum commitment age)...");
  await new Promise((r) => setTimeout(r, 70_000));
  const hash = await wallet.writeContract({
    address: A.ethRegistrar,
    abi: registrarAbi,
    functionName: "register",
    args: [label, owner.address, secret, zeroAddress, state.resolver as `0x${string}`, DURATION, A.mockUsdc, zeroHash],
  });
  await send("register", hash);
  state.name = ENS_NAME;
  state.owner = owner.address;
  state.registerTx = hash;
  save();
}
console.log("done", state);
