// Sets spread.eth's records on its Permissioned Resolver (ENSv2, Sepolia), then gives Spread's
// agent key (the Hedera account's EVM key, which signs every signal) permission to update its own
// live-stat text records, and nothing else (EAC setter roles, scoped per key).
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode, ENS_NAME, erc7930, evmCoinType } from "../ens.js";
import { AGENT_ID, BASE_URL, IDENTITY_REGISTRY, REGISTRATION_PATH } from "../erc8004.js";
import { signerAddress } from "../signer.js";

export const LIVE_KEYS = ["price", "hit-rate", "signals-scored", "sales", "updated-at"];

const state = JSON.parse(readFileSync(new URL("../../ens.sepolia.json", import.meta.url), "utf8"));
const resolver = state.resolver as `0x${string}`;
const raw = (process.env.SEPOLIA_PRIVATE_KEY || "").trim();
const owner = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`);
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const wallet = createWalletClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL), account: owner });
const abi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
]);
const name = dnsEncode(ENS_NAME);
const text = (key: string, value: string) => encodeFunctionData({ abi, functionName: "setText", args: [name, key, value] });

const records: Record<string, string> = {
  description: "Sells signed cross-venue price-divergence signals (SaucerSwap vs Uniswap) to agents over x402 on Hedera.",
  url: BASE_URL,
  "com.github": "Boblee24/Spread",
  // ENSIP-26
  "agent-context":
    `Spread is an agent that sells signed SaucerSwap vs Uniswap price gaps (ETH/USD, BTC/USD) over x402 on Hedera testnet. ` +
    `Pay 0.01 HBAR at ${BASE_URL}/signal/divergence. Signals are EIP-191 signed by ${signerAddress}; sales and scored outcomes are on HCS (see ${BASE_URL}/track-record).`,
  "agent-endpoint[web]": `${BASE_URL}/`,
  // ENSIP-25: link to the ERC-8004 entry on Hedera testnet (chain 296)
  [`agent-registration[${erc7930(296, IDENTITY_REGISTRY)}][${AGENT_ID}]`]: "1",
  "agent-card": `${BASE_URL}${REGISTRATION_PATH}`,
  "x402-endpoint": `${BASE_URL}/signal/divergence`,
  "hedera-account": process.env.HEDERA_ACCOUNT_ID || "",
  signer: signerAddress,
  price: "0.01 HBAR",
};

const calls = [
  ...Object.entries(records).map(([k, v]) => text(k, v)),
  // the signer's address for ETH (60) and for Hedera's EVM chain (ENSIP-11 coin type of 296)
  encodeFunctionData({ abi, functionName: "setAddress", args: [name, 60n, signerAddress] }),
  encodeFunctionData({ abi, functionName: "setAddress", args: [name, evmCoinType(296), signerAddress] }),
];
let hash = await wallet.writeContract({ address: resolver, abi, functionName: "multicall", args: [calls] });
console.log("records:", (await pub.waitForTransactionReceipt({ hash })).status, `https://sepolia.etherscan.io/tx/${hash}`);

// Let the agent key update only its live stats.
for (const key of LIVE_KEYS) {
  hash = await wallet.writeContract({ address: resolver, abi, functionName: "grantSetterRoles", args: [text(key, ""), signerAddress] });
  console.log(`grant ${key}:`, (await pub.waitForTransactionReceipt({ hash })).status);
}

// Gas for the agent's own updates on Sepolia (testnet ETH, between Spread's own wallets).
if ((await pub.getBalance({ address: signerAddress })) < parseEther("0.002")) {
  hash = await wallet.sendTransaction({ to: signerAddress, value: parseEther("0.01") });
  console.log("fund agent key:", (await pub.waitForTransactionReceipt({ hash })).status, hash);
}
