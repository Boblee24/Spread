import { computeSignal, HORIZON_MIN, pairs } from "./signal.js";
import { type Pair, roundTripFeeBps } from "./prices.js";
import { publish, readTopic } from "./hcs.js";

// Scores sold signals once their horizon has passed: did the gap close?
// Stateless: due signals come from the signals topic, already-scored ids from the outcomes topic,
// so it can run from any request, a cron, or a GitHub Action without double counting (best effort).

// Only gaps bigger than the round-trip fees are scored: smaller ones can't be arbitraged away,
// so the signal makes no claim that they will close (direction stays, tradeable is false).
const scorable = (pair: Pair, bps: number) => Math.abs(bps) > roundTripFeeBps(pair);

// Scorer v2 (from 5 Dec 2026): signals that carry `execution` quotes are scored only if a $1k round trip
// was profitable after price impact, pool fees and gas on both chains (net edge > 0). Older signals keep
// the v1 rule above and their published outcomes are never rescored; v2 outcomes say `scorer: "v2"`.
type Execution = { sizes?: { sizeUsd: number; netEdgeBps: number }[] };
const netEdgeAt1k = (e: Execution | undefined) => e?.sizes?.find((x) => x.sizeUsd === 1_000)?.netEdgeBps;
const scorableV2 = (e: Execution) => (netEdgeAt1k(e) ?? 0) > 0;
// Would the scorer score this signal once its horizon passes? (v2 rule if it carries execution, else v1.)
export const eligibleForScoring = (s: { pair: Pair; divergenceBps: number; execution?: Execution }) =>
  pairs.includes(s.pair) && (s.execution ? scorableV2(s.execution) : scorable(s.pair, s.divergenceBps));
export const countsToward = (o: { pair: Pair; bpsAtSignal: number; scorer?: string }) =>
  o.scorer === "v2" || (pairs.includes(o.pair) && scorable(o.pair, o.bpsAtSignal));
const HIT_CLOSED_PCT = 50; // a hit = at least half of the gap closed (or it flipped)
const MAX_PER_RUN = 10;

export type Outcome = {
  kind: "outcome";
  id: string;
  pair: Pair;
  signaledAt: string;
  bpsAtSignal: number;
  bpsNow: number;
  closedPct: number;
  hit: boolean;
  horizonMinutes: number;
  scorer?: "v2"; // absent = v1
  netEdgeBpsAtSignal?: number; // v2 only: net edge of a $1k round trip when the signal was made
};

export async function scoreDue(now = Date.now()): Promise<Outcome[]> {
  const [signals, outcomes] = await Promise.all([readTopic("signals", 100), readTopic("outcomes", 100)]);
  const scored = new Set(outcomes.map((o) => String(o.body.id)));
  const seen = new Set<string>();

  const due = signals
    .map((m) => m.body as Record<string, unknown> & { id: string; pair: Pair; divergenceBps: number; createdAt: string; execution?: Execution })
    .filter((s) => {
      if (!s.id || scored.has(s.id) || seen.has(s.id)) return false;
      seen.add(s.id);
      if (!pairs.includes(s.pair)) return false; // oracle signals (HBAR, USDT) are scored in oracle.ts
      const horizon = Number(s.horizonMinutes ?? HORIZON_MIN) * 60_000;
      const eligible = s.execution ? scorableV2(s.execution) : scorable(s.pair, s.divergenceBps);
      return eligible && now - Date.parse(s.createdAt) >= horizon;
    })
    .slice(0, MAX_PER_RUN);
  if (!due.length) return [];

  // One fresh reading per pair, shared by every due signal on that pair.
  const nowBps = new Map<Pair, number>();
  for (const pair of new Set(due.map((s) => s.pair))) {
    try {
      nowBps.set(pair, (await computeSignal(pair, { sign: false })).divergenceBps);
    } catch {
      // bad or stale quote right now: leave those signals for the next run
    }
  }

  const results: Outcome[] = [];
  for (const s of due) {
    const bpsNow = nowBps.get(s.pair);
    if (bpsNow === undefined) continue;
    const flipped = Math.sign(bpsNow) !== Math.sign(s.divergenceBps) && bpsNow !== 0;
    const closedPct = Math.round((1 - Math.abs(bpsNow) / Math.abs(s.divergenceBps)) * 1000) / 10;
    const outcome: Outcome = {
      kind: "outcome",
      id: s.id,
      pair: s.pair,
      signaledAt: s.createdAt,
      bpsAtSignal: s.divergenceBps,
      bpsNow,
      closedPct: flipped ? 100 : closedPct,
      hit: flipped || closedPct >= HIT_CLOSED_PCT,
      horizonMinutes: Number(s.horizonMinutes ?? HORIZON_MIN),
      ...(s.execution ? { scorer: "v2" as const, netEdgeBpsAtSignal: netEdgeAt1k(s.execution) } : {}),
    };
    await publish("outcomes", outcome);
    results.push(outcome);
  }
  return results;
}

export async function hitRate() {
  const all = (await readTopic("outcomes", 100)).map((m) => m.body as unknown as Outcome).filter((o) => o.kind === "outcome" && !(o as { product?: string }).product); // HBAR/USD has its own lane (oracle.ts)
  // Outcomes scored before the fee rule stay on HCS but don't count toward the hit rate.
  const outcomes = all.filter(countsToward);
  const hits = outcomes.filter((o) => o.hit).length;
  const by = (v2: boolean) => {
    const os = outcomes.filter((o) => (o.scorer === "v2") === v2);
    return { scored: os.length, hits: os.filter((o) => o.hit).length };
  };
  return {
    scored: outcomes.length,
    excludedBelowCost: all.length - outcomes.length,
    hits,
    hitRate: outcomes.length ? Math.round((hits / outcomes.length) * 1000) / 10 : null,
    avgClosedPct: outcomes.length ? Math.round((outcomes.reduce((a, o) => a + o.closedPct, 0) / outcomes.length) * 10) / 10 : null,
    byScorer: { v1: by(false), v2: by(true) },
    recent: outcomes.slice(0, 10),
  };
}
