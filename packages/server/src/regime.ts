import { parseAbi } from "viem";
import { eth, type Pair, uniswapPool } from "./prices.js";

// Volatility regime from Uniswap v3's own price oracle: no data vendor, nothing to trust but the pool.
// observe() returns cumulative ticks; the average tick over each 5-minute step gives a TWAP, and the
// spread of TWAP-to-TWAP log returns over the last 2 hours is the realised volatility.
// TWAPs smooth the path a little, so this reads slightly lower than tick-by-tick volatility.

const STEP_SEC = 300;
const STEPS = 24; // 2 hours
const PER_YEAR = (365 * 24 * 3600) / STEP_SEC;
const LN_TICK = Math.log(1.0001);

// Annualised volatility bands, per asset (BTC usually runs calmer than ETH). A first guess, set for
// 5-minute sampling (which reads higher than daily vol); to be tuned against the scored outcomes.
// The ETH pool's oracle only reaches back a few hours, so a 'vs its own day' baseline isn't possible on-chain.
const BANDS: Record<Pair, { calm: number; stressed: number }> = {
  "ETH/USD": { calm: 40, stressed: 100 },
  "BTC/USD": { calm: 30, stressed: 75 },
};

export type Regime = {
  pair: Pair;
  regime: "calm" | "normal" | "stressed";
  annualVolPct: number;
  maxMove5mBps: number; // biggest single 5-minute move in the window
  bandsPct: { calm: number; stressed: number };
  windowMinutes: number;
  source: string;
  at: string;
};

const abi = parseAbi(["function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)"]);

// Realised volatility from tick cumulatives taken STEP_SEC apart (oldest first).
export function volatility(cum: readonly bigint[]): { annualVolPct: number; maxMove5mBps: number } {
  const avgTick = cum.slice(1).map((c, i) => Number(c - cum[i]) / STEP_SEC);
  const returns = avgTick.slice(1).map((t, i) => (t - avgTick[i]) * LN_TICK); // sign doesn't matter for vol
  const mean = returns.reduce((a, r) => a + r, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / (returns.length - 1);
  return {
    annualVolPct: Math.round(Math.sqrt(variance * PER_YEAR) * 1000) / 10,
    maxMove5mBps: Math.round(Math.max(...returns.map(Math.abs)) * 10_000 * 10) / 10,
  };
}

export const classify = (pair: Pair, annualVolPct: number): Regime["regime"] =>
  annualVolPct < BANDS[pair].calm ? "calm" : annualVolPct > BANDS[pair].stressed ? "stressed" : "normal";

export async function regime(pair: Pair): Promise<Regime> {
  const pool = uniswapPool(pair);
  const ago = Array.from({ length: STEPS + 1 }, (_, i) => (STEPS - i) * STEP_SEC); // oldest first
  const [cum] = await eth.readContract({ address: pool, abi, functionName: "observe", args: [ago] });
  const { annualVolPct, maxMove5mBps } = volatility(cum);
  return {
    pair,
    regime: classify(pair, annualVolPct),
    annualVolPct,
    maxMove5mBps,
    bandsPct: BANDS[pair],
    windowMinutes: (STEPS * STEP_SEC) / 60,
    source: `uniswap-v3 oracle ${pool}`,
    at: new Date().toISOString(),
  };
}
