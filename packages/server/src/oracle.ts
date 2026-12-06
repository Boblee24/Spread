import { createHash } from "node:crypto";
import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { signId, signerAddress } from "./signer.js";

// HBAR/USD: SaucerSwap's pool price against Chainlink's oracle, both read on Hedera mainnet.
// There is no deep HBAR pool on Ethereum, so the second leg is an oracle, not a DEX.
//   Pool:   SaucerSwap V2 USDC/WHBAR, pool id 9, 0.0.3964804 (api.saucerswap.finance/v2/pools); token0 USDC (6), token1 WHBAR (8)
//   Oracle: Chainlink HBAR / USD proxy on Hedera mainnet (docs.chain.link data feeds, Hedera): 8 decimals,
//           updates on a 0.5% move or every 24 h, so gaps under 50 bps can be oracle lag.
// Not scored yet: the track record only covers the ETH/BTC divergence signal.

const POOL = "0x00000000000000000000000000000000003c7f84" as const; // 0.0.3964804
const FEED = "0xAF685FB45C12b92b5054ccb9313e135525F9b5d5" as const;
const ORACLE_DEVIATION_BPS = 50;
const MAX_ORACLE_AGE_S = 86_400 + 600; // heartbeat plus slack
const MAX_SANE_BPS = 2_000;

const hedera = createPublicClient({
  chain: defineChain({ id: 295, name: "Hedera", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [process.env.HEDERA_MAINNET_RPC_URL || "https://mainnet.hashio.io/api"] } } }),
  transport: http(),
});
const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)"]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"]);

export type OracleSignal = {
  id: string;
  pair: "HBAR/USD";
  saucerswap: number;
  oracle: number;
  gapBps: number; // (saucerswap - oracle) / oracle
  direction: "saucerswap-rich" | "saucerswap-cheap" | "flat";
  oracleUpdatedAt: string;
  oracleDeviationBps: number; // the feed only moves after this much change, so smaller gaps may be lag
  beyondOracleBand: boolean; // |gapBps| > oracleDeviationBps
  sources: { saucerswap: string; oracle: string };
  createdAt: string;
  signer: string;
  signature: string;
};

export async function hbarOracleSignal(): Promise<OracleSignal> {
  const [[sqrtPriceX96], [roundId, answer, , updatedAt, answeredInRound]] = await Promise.all([
    hedera.readContract({ address: POOL, abi: poolAbi, functionName: "slot0" }),
    hedera.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" }),
  ]);
  if (answeredInRound < roundId || updatedAt === 0n || answer <= 0n) throw new Error("oracle round incomplete");
  const age = Date.now() / 1000 - Number(updatedAt);
  if (age > MAX_ORACLE_AGE_S) throw new Error(`oracle stale (${Math.round(age / 3600)} h)`);

  const s = Number(sqrtPriceX96) / 2 ** 96;
  const pool = 1 / (s * s * 10 ** (6 - 8)); // USDC per HBAR
  const oracle = Number(answer) / 1e8;
  const bps = ((pool - oracle) / oracle) * 10_000;
  if (Math.abs(bps) > MAX_SANE_BPS) throw new Error(`refusing to sign: ${bps.toFixed(0)} bps looks like a bad quote`);

  const body = {
    pair: "HBAR/USD" as const,
    saucerswap: Math.round(pool * 1e6) / 1e6,
    oracle: Math.round(oracle * 1e6) / 1e6,
    gapBps: Math.round(bps * 10) / 10,
    direction: (Math.abs(bps) < 5 ? "flat" : bps > 0 ? "saucerswap-rich" : "saucerswap-cheap") as OracleSignal["direction"],
    oracleUpdatedAt: new Date(Number(updatedAt) * 1000).toISOString(),
    oracleDeviationBps: ORACLE_DEVIATION_BPS,
    beyondOracleBand: Math.abs(bps) > ORACLE_DEVIATION_BPS,
    sources: { saucerswap: `SaucerSwap V2 USDC/WHBAR pool 0.0.3964804 (${POOL}), Hedera mainnet`, oracle: `Chainlink HBAR / USD ${FEED}, Hedera mainnet` },
    createdAt: new Date().toISOString(),
  };
  const id = `0x${createHash("sha256").update(JSON.stringify(body)).digest("hex")}` as const;
  return { id, ...body, signer: signerAddress, signature: await signId(id) };
}
