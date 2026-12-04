import { topics } from "./hcs.js";
import { signerAddress } from "./signer.js";
import { pairs } from "./signal.js";
import { ENS_NAME } from "./ens.js";

// ERC-8004 identity: Spread is agent AGENT_ID in the IdentityRegistry on Hedera testnet (chain 296).
// The token URI points at /.well-known/agent-registration.json, served by app.ts from this file.
export const IDENTITY_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
export const REPUTATION_REGISTRY = "0x8004B663056A597Dffe9eCcC1965A193B7388713";
export const CHAIN_ID = 296;
export const AGENT_ID: number | null = 216; // registered 3 Dec, tx 0xf546a30a…bfc0f (scripts/register-agent.ts)
export const BASE_URL = process.env.PUBLIC_URL || "https://spread-agent.vercel.app";
export const REGISTRATION_PATH = "/.well-known/agent-registration.json";

export function registration(payTo: string, priceTinybar: string) {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Spread",
    description: `Sells signed cross-venue price-divergence signals (SaucerSwap vs Uniswap, ${pairs.join(", ")}) and a volatility regime to agents over x402 on Hedera, ${Number(priceTinybar) / 1e8} HBAR per call. Every sale, scored outcome and trading decision is on HCS.`,
    services: [
      { name: "web", endpoint: `${BASE_URL}/` },
      { name: "x402", endpoint: `${BASE_URL}/signal/divergence`, network: "hedera:testnet", payTo, asset: "HBAR", amount: priceTinybar },
      { name: "x402", endpoint: `${BASE_URL}/signal/regime`, network: "hedera:testnet", payTo, asset: "HBAR", amount: priceTinybar },
      { name: "x402", endpoint: `${BASE_URL}/brief`, network: "hedera:testnet", payTo, asset: "HBAR", amount: process.env.BRIEF_PRICE_TINYBAR || "5000000" },
      { name: "trader", endpoint: `${BASE_URL}/trader` },
      { name: "track-record", endpoint: `${BASE_URL}/track-record` },
      { name: "ENS", endpoint: ENS_NAME, chain: "sepolia" },
    ],
    x402Support: true,
    active: true,
    signer: signerAddress,
    hcsTopics: topics,
    registrations: AGENT_ID === null ? [] : [{ agentId: AGENT_ID, agentRegistry: `eip155:${CHAIN_ID}:${IDENTITY_REGISTRY}` }],
    supportedTrust: ["reputation"],
  };
}
