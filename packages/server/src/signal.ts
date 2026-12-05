import { createHash } from "node:crypto";
import { PAIRS, type Pair, roundTripFeeBps, saucerswapQuote, uniswapPool, uniswapQuote } from "./prices.js";
import { pHit, type PHit } from "./calibration.js";
import { netEdgeWithin, type NetEdge } from "./netedge.js";
import { signId, signerAddress } from "./signer.js";

const MAX_AGE_MS = 60_000; // stale quotes get no signal
const MAX_SANE_BPS = 2_000; // >20% apart = broken quote, not a real gap
const EXECUTION_TIMEOUT_MS = 9_000; // net-edge quotes are optional: the signal ships without them rather than wait
export const HORIZON_MIN = 15; // the scorer checks whether the gap closed after this long

export type Signal = {
  id: string;
  pair: Pair;
  saucerswap: number;
  uniswap: number;
  divergenceBps: number; // (saucerswap - uniswap) / uniswap
  direction: "saucerswap-rich" | "saucerswap-cheap" | "flat";
  costBps: number; // round-trip pool fees across both venues
  tradeable: boolean; // gap is bigger than costBps
  saucerswapDepthUsd: number | null;
  confidence: number; // 0..1
  horizonMinutes: number;
  createdAt: string;
  // The two pools read for this signal (since 5 Dec): SaucerSwap V2 on Hedera mainnet, Uniswap v3 on Ethereum mainnet.
  pools?: { saucerswap: string; uniswap: string };
  // Executable net edge at real sizes (see netedge.ts). Present on signals since scorer v2; omitted if the quotes failed.
  execution?: NetEdge;
  // Calibrated chance this signal scores a hit, fit on Spread's own scored outcomes (see calibration.ts).
  pHit?: PHit;
  signer: string; // EVM address of the Spread account
  signature: string; // EIP-191 signature over the id (sha256 of the body JSON)
};

// Signed (sold) signals also carry execution quotes by default; internal reads (scorer, trader) skip them.
export async function computeSignal(pair: Pair, opts: { sign?: boolean; execution?: boolean } = {}): Promise<Signal> {
  const [ss, uni] = await Promise.all([saucerswapQuote(pair), uniswapQuote(pair)]);
  const now = Date.now();
  if (now - ss.at > MAX_AGE_MS || now - uni.at > MAX_AGE_MS) throw new Error("stale quote");

  const bps = ((ss.usd - uni.usd) / uni.usd) * 10_000;
  if (Math.abs(bps) > MAX_SANE_BPS) throw new Error(`refusing to sign: ${bps.toFixed(0)} bps looks like a bad quote`);

  const body = {
    pair,
    saucerswap: round(ss.usd),
    uniswap: round(uni.usd),
    divergenceBps: Math.round(bps * 10) / 10,
    direction: (Math.abs(bps) < 5 ? "flat" : bps > 0 ? "saucerswap-rich" : "saucerswap-cheap") as Signal["direction"],
    costBps: roundTripFeeBps(pair),
    tradeable: Math.abs(bps) > roundTripFeeBps(pair),
    saucerswapDepthUsd: ss.depthUsd === undefined ? null : Math.round(ss.depthUsd),
    // Confidence falls as the gap nears the sanity limit and as the SaucerSwap pool gets thin
    // (full weight at $250k+ of depth, since that side is the shallow one).
    confidence: Math.round((1 - Math.abs(bps) / MAX_SANE_BPS) * Math.min(1, (ss.depthUsd ?? 0) / 250_000) * 100) / 100,
    horizonMinutes: HORIZON_MIN,
    createdAt: new Date(now).toISOString(),
    pools: { saucerswap: PAIRS[pair].saucerPool, uniswap: uniswapPool(pair) },
    ...((opts.execution ?? opts.sign !== false) ? await extras(pair, bps, ss.depthUsd ?? null) : {}),
  };
  const id = `0x${createHash("sha256").update(JSON.stringify(body)).digest("hex")}` as const;
  return { id, ...body, signer: signerAddress, signature: opts.sign === false ? "" : await signId(id) };
}

async function extras(pair: Pair, bps: number, depthUsd: number | null): Promise<{ execution?: NetEdge; pHit?: PHit }> {
  const [e, p] = await Promise.all([netEdgeWithin(pair, bps, EXECUTION_TIMEOUT_MS), pHit(pair, bps, roundTripFeeBps(pair), depthUsd).catch(() => undefined)]);
  return { ...(e ? { execution: e } : {}), ...(p ? { pHit: p } : {}) };
}

export const pairs = Object.keys(PAIRS) as Pair[];

function round(n: number) {
  return Math.round(n * 1e4) / 1e4;
}
