import { computeSignal, HORIZON_MIN, pairs } from "./signal.js";
import { type Pair, roundTripFeeBps } from "./prices.js";
import { publish, readTopic } from "./hcs.js";

// Scores sold signals once their horizon has passed: did the gap close?
// Stateless: due signals come from the signals topic, already-scored ids from the outcomes topic,
// so it can run from any request, a cron, or a GitHub Action without double counting (best effort).

// Only gaps bigger than the round-trip fees are scored: smaller ones can't be arbitraged away,
// so the signal makes no claim that they will close (direction stays, tradeable is false).
const scorable = (pair: Pair, bps: number) => Math.abs(bps) > roundTripFeeBps(pair);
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
};

export async function scoreDue(now = Date.now()): Promise<Outcome[]> {
  const [signals, outcomes] = await Promise.all([readTopic("signals", 100), readTopic("outcomes", 100)]);
  const scored = new Set(outcomes.map((o) => String(o.body.id)));
  const seen = new Set<string>();

  const due = signals
    .map((m) => m.body as Record<string, unknown> & { id: string; pair: Pair; divergenceBps: number; createdAt: string })
    .filter((s) => {
      if (!s.id || scored.has(s.id) || seen.has(s.id)) return false;
      seen.add(s.id);
      const horizon = Number(s.horizonMinutes ?? HORIZON_MIN) * 60_000;
      return pairs.includes(s.pair) && scorable(s.pair, s.divergenceBps) && now - Date.parse(s.createdAt) >= horizon;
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
    };
    await publish("outcomes", outcome);
    results.push(outcome);
  }
  return results;
}

export async function hitRate() {
  const all = (await readTopic("outcomes", 100)).map((m) => m.body as unknown as Outcome).filter((o) => o.kind === "outcome");
  // Outcomes scored before the fee rule stay on HCS but don't count toward the hit rate.
  const outcomes = all.filter((o) => pairs.includes(o.pair) && scorable(o.pair, o.bpsAtSignal));
  const hits = outcomes.filter((o) => o.hit).length;
  return {
    scored: outcomes.length,
    excludedBelowCost: all.length - outcomes.length,
    hits,
    hitRate: outcomes.length ? Math.round((hits / outcomes.length) * 1000) / 10 : null,
    avgClosedPct: outcomes.length ? Math.round((outcomes.reduce((a, o) => a + o.closedPct, 0) / outcomes.length) * 10) / 10 : null,
    recent: outcomes.slice(0, 10),
  };
}
