// Trust records on spread.eth (Sepolia, ENSv2), run once with the owner key:
//  - ENSIP-31 payment-preference: Spread is paid in native HBAR on Hedera testnet (chain 296).
//  - ENSIP-28 owned account: Spread's Hedera EVM address on chain 296, with that key's EIP-712 consent.
//  - Lets the agent key update two more live stats itself: refund-rate and net-edge-median.
// Specs: docs.ens.domains/ensip/31, /ensip/28, /ensip/24 (data records).
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, http, keccak256, namehash, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode, ENS_NAME, erc7930, TRUST_KEYS } from "../ens.js";
import { account as agent, signerAddress } from "../signer.js";

const state = JSON.parse(readFileSync(new URL("../../ens.sepolia.json", import.meta.url), "utf8"));
const resolver = state.resolver as `0x${string}`;
const raw = (process.env.SEPOLIA_PRIVATE_KEY || "").trim();
const owner = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`);
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const wallet = createWalletClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL), account: owner });
const abi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes data)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
]);
const name = dnsEncode(ENS_NAME);
const node = namehash(ENS_NAME);
const HEDERA_TESTNET = 296;

// Check the spec's constants before signing anything.
const CONSENT_TYPEHASH = keccak256(toHex("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)"));
if (CONSENT_TYPEHASH !== "0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d") throw new Error("Consent typehash mismatch");
const domain = { name: "ENS Name Owned Accounts", version: "1", chainId: sepolia.id } as const;
const sep = keccak256(
  encodeAbiParameters(
    [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }],
    [keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId)")), keccak256(toHex(domain.name)), keccak256(toHex(domain.version)), BigInt(domain.chainId)],
  ),
);
if (sep !== "0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6") throw new Error(`domain separator mismatch ${sep}`);

// ENSIP-31: a 7930 chain identifier (empty address) = the chain's native asset.
const paymentPreference = erc7930(HEDERA_TESTNET, "");

// ENSIP-28: one owned account on chain 296, consent valid for one year.
const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);
const signature = await agent.signTypedData({
  domain,
  types: { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] },
  primaryType: "Consent",
  message: { node, accountChainId: BigInt(HEDERA_TESTNET), account: signerAddress, expiresAt },
});
const accounts = encodeAbiParameters([{ type: "address" }], [signerAddress]);
const proof = encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);
const chains = encodeAbiParameters([{ type: "uint256" }], [BigInt(HEDERA_TESTNET)]);

const data = (key: string, value: `0x${string}`) => encodeFunctionData({ abi, functionName: "setData", args: [name, key, value] });
const calls = [
  data("payment-preference", paymentPreference),
  data(`accounts[${HEDERA_TESTNET}]`, accounts),
  data(`accounts[${HEDERA_TESTNET}][${signerAddress.toLowerCase()}]`, proof),
  data("accounts-chains", chains),
];
let hash = await wallet.writeContract({ address: resolver, abi, functionName: "multicall", args: [calls] });
console.log("data records:", (await pub.waitForTransactionReceipt({ hash })).status, `https://sepolia.etherscan.io/tx/${hash}`);

for (const key of TRUST_KEYS) {
  const setter = encodeFunctionData({ abi, functionName: "setText", args: [name, key, ""] });
  hash = await wallet.writeContract({ address: resolver, abi, functionName: "grantSetterRoles", args: [setter, signerAddress] });
  console.log(`grant ${key}:`, (await pub.waitForTransactionReceipt({ hash })).status);
}
console.log({ paymentPreference, expiresAt: new Date(Number(expiresAt) * 1000).toISOString() });
