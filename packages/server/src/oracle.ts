import { createHash } from "node:crypto";
import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { signId, signerAddress } from "./signer.js";
import { publish, readTopic } from "./hcs.js";

// HBAR/USD: SaucerSwap's pool price against Chainlink's oracle, both read on Hedera mainnet.
// There is no deep HBAR pool on Ethereum, so the second leg is an oracle, not a DEX.
//   Pool:   SaucerSwap V2 USDC/WHBAR, pool id 9, 0.0.3964804 (api.saucerswap.finance/v2/pools); token0 USDC (6), token1 WHBAR (8)
//   Oracle: Chainlink HBAR / USD proxy on Hedera mainnet (docs.chain.link data feeds, Hedera): 8 decimals,
//           updates on a 0.5% move or every 24 h, so gaps under 50 bps can be oracle lag.
// Scored in its own lane (from 6 Dec): outcomes carry product "hbar-oracle" and never count toward the ETH/BTC hit rate.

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

async function readGap() {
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
  return { pool, oracle, bps, updatedAt };
}

export async function hbarOracleSignal(): Promise<OracleSignal> {
  const { pool, oracle, bps, updatedAt } = await readGap();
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

// Scoring, same test as ETH/BTC: 15 minutes later, did the gap to the oracle close by at least half (or flip)?
// Only gaps wider than the SaucerSwap pool fee (15 bps) are scored; smaller ones aren't worth trading.
export const HBAR_HORIZON_MIN = 15;
export const HBAR_MIN_GAP_BPS = 15;
export const hbarScorable = (gapBps: number) => Math.abs(gapBps) > HBAR_MIN_GAP_BPS;

export type HbarOutcome = {
  kind: "outcome";
  product: "hbar-oracle";
  id: string;
  pair: "HBAR/USD";
  signaledAt: string;
  bpsAtSignal: number;
  bpsNow: number;
  closedPct: number;
  hit: boolean;
  horizonMinutes: number;
};

export async function scoreHbarDue(now = Date.now()): Promise<HbarOutcome[]> {
  const [signals, outcomes] = await Promise.all([readTopic("signals", 100), readTopic("outcomes", 100)]);
  const scored = new Set(outcomes.map((o) => String(o.body.id)));
  const seen = new Set<string>();
  const due = signals
    .map((m) => m.body as Record<string, unknown> & { id: string; gapBps: number; createdAt: string })
    .filter((s) => {
      if (s.product !== "hbar-oracle" || !s.id || scored.has(s.id) || seen.has(s.id)) return false;
      seen.add(s.id);
      return hbarScorable(s.gapBps) && now - Date.parse(s.createdAt) >= HBAR_HORIZON_MIN * 60_000;
    })
    .slice(0, 10);
  if (!due.length) return [];
  let bpsNow: number;
  try {
    bpsNow = Math.round((await readGap()).bps * 10) / 10;
  } catch {
    return []; // bad or stale reading right now: try again next run
  }
  const results: HbarOutcome[] = [];
  for (const s of due) {
    const flipped = Math.sign(bpsNow) !== Math.sign(s.gapBps) && bpsNow !== 0;
    const closedPct = Math.round((1 - Math.abs(bpsNow) / Math.abs(s.gapBps)) * 1000) / 10;
    const o: HbarOutcome = {
      kind: "outcome",
      product: "hbar-oracle",
      id: s.id,
      pair: "HBAR/USD",
      signaledAt: s.createdAt,
      bpsAtSignal: s.gapBps,
      bpsNow,
      closedPct: flipped ? 100 : closedPct,
      hit: flipped || closedPct >= 50,
      horizonMinutes: HBAR_HORIZON_MIN,
    };
    await publish("outcomes", o);
    results.push(o);
  }
  return results;
}

export async function hbarHitRate() {
  // Oldest outcome per signal id wins: two scoring runs at once can both publish before the mirror node shows either.
  const byId = new Map<string, Record<string, unknown>>();
  for (const m of [...(await readTopic("outcomes", 100))].sort((x, y) => x.seq - y.seq))
    if (m.body.kind === "outcome" && m.body.product === "hbar-oracle" && !byId.has(String(m.body.id))) byId.set(String(m.body.id), m.body);
  const os = [...byId.values()];
  const hits = os.filter((o) => o.hit).length;
  return {
    scored: os.length,
    hits,
    hitRate: os.length ? Math.round((hits / os.length) * 1000) / 10 : null,
    rule: `15 minutes after each HBAR/USD signal with a gap over ${HBAR_MIN_GAP_BPS} bps, Spread re-reads the pool and the oracle; a hit means at least half the gap closed. Reported apart from the ETH/BTC hit rate.`,
  };
}
