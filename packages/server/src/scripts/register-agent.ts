// One-off: registers Spread in the ERC-8004 IdentityRegistry on Hedera testnet, owned by Spread's own account.
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from "viem";
import { BASE_URL, IDENTITY_REGISTRY, REGISTRATION_PATH } from "../erc8004.js";
import { account } from "../signer.js";

const chain = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } } });
const pub = createPublicClient({ chain, transport: http() });
const wallet = createWalletClient({ chain, transport: http(), account });
const abi = parseAbi([
  "function register(string agentURI) returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  "function balanceOf(address) view returns (uint256)",
]);

const uri = `${BASE_URL}${REGISTRATION_PATH}`;
if ((await pub.readContract({ address: IDENTITY_REGISTRY, abi, functionName: "balanceOf", args: [account.address] })) > 0n && !process.argv.includes("--again"))
  throw new Error(`${account.address} already holds an agent NFT; pass --again to register another`);
const hash = await wallet.writeContract({ address: IDENTITY_REGISTRY, abi, functionName: "register", args: [uri] });
const receipt = await pub.waitForTransactionReceipt({ hash });
const log = receipt.logs.find((l) => l.address.toLowerCase() === IDENTITY_REGISTRY.toLowerCase() && l.topics.length === 4);
console.log(JSON.stringify({ owner: account.address, uri, tx: hash, status: receipt.status, agentId: log ? BigInt(log.topics[3]!).toString() : null }, null, 2));
