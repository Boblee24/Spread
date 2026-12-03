import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { AGENT_ID, IDENTITY_REGISTRY } from "../erc8004.js";
const chain = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } } });
const c = createPublicClient({ chain, transport: http() });
const abi = parseAbi(["function ownerOf(uint256) view returns (address)", "function tokenURI(uint256) view returns (string)"]);
const id = BigInt(process.argv[2] ?? AGENT_ID ?? 0);
console.log({ agentId: id.toString(), owner: await c.readContract({ address: IDENTITY_REGISTRY, abi, functionName: "ownerOf", args: [id] }), uri: await c.readContract({ address: IDENTITY_REGISTRY, abi, functionName: "tokenURI", args: [id] }) });
