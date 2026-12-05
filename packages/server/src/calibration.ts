import { readTopic, type TopicMessage } from "./hcs.js";
import type { Pair } from "./prices.js";

// Calibrated hit probability. A small logistic regression, refit every 10 minutes from Spread's own
// scored outcomes on HCS (joined to the signals they score). Features: how far the gap is above pool
// fees (log ratio) and SaucerSwap depth (log10 USD). Strong L2 regularisation keeps it near the base
// rate while there are few outcomes; every pHit says how many outcomes it was fit on.

const REFIT_MS = 10 * 60_000;
const LAMBDA = 0.5; // L2 penalty on the feature weights (not the intercept); chosen so 16 outcomes give 3–28%, not 0–60%
const MIN_OUTCOMES = 8;

export type Model = { w: number[]; mean: number[]; sd: number[]; n: number; hits: number; fittedAt: string };
export type PHit = { p: number; n: number; hits: number; model: string; fittedAt: string };
type Point = { x: number[]; y: number };

export const features = (bps: number, costBps: number, depthUsd: number | null | undefined) => [
  Math.log(Math.max(Math.abs(bps), 0.1) / Math.max(costBps, 1)),
  Math.log10(Math.max(depthUsd ?? 1, 1)),
];

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

// Plain gradient descent on the penalised log loss, on standardised features. Deterministic.
export function fit(points: Point[], lambda = LAMBDA, steps = 3000, lr = 0.1): Omit<Model, "fittedAt"> {
  const k = points[0].x.length;
  const mean = Array.from({ length: k }, (_, j) => points.reduce((a, p) => a + p.x[j], 0) / points.length);
  const sd = Array.from({ length: k }, (_, j) => Math.sqrt(points.reduce((a, p) => a + (p.x[j] - mean[j]) ** 2, 0) / points.length) || 1);
  const xs = points.map((p) => [1, ...p.x.map((v, j) => (v - mean[j]) / sd[j])]);
  const w = new Array(k + 1).fill(0);
  for (let t = 0; t < steps; t++) {
    const g = new Array(k + 1).fill(0);
    xs.forEach((x, i) => {
      const err = sigmoid(x.reduce((a, v, j) => a + v * w[j], 0)) - points[i].y;
      x.forEach((v, j) => (g[j] += err * v));
    });
    for (let j = 0; j <= k; j++) w[j] -= lr * (g[j] / xs.length + (j ? lambda * w[j] : 0));
  }
  return { w, mean, sd, n: points.length, hits: points.filter((p) => p.y === 1).length };
}

export function predict(m: Pick<Model, "w" | "mean" | "sd">, x: number[]): number {
  const z = m.w[0] + x.reduce((a, v, j) => a + m.w[j + 1] * ((v - m.mean[j]) / m.sd[j]), 0);
  return sigmoid(z);
}

let cache: { at: number; model: Model | null } | undefined;

async function pages(topic: "signals" | "outcomes", n: number) {
  let all: TopicMessage[] = [];
  let before: number | undefined;
  for (let i = 0; i < n; i++) {
    const page = await readTopic(topic, 100, before);
    if (!page.length) break;
    all = all.concat(page);
    before = Math.min(...page.flatMap((m) => m.seqs ?? [m.seq]));
  }
  return all;
}

async function model(): Promise<Model | null> {
  if (cache && Date.now() - cache.at < REFIT_MS) return cache.model;
  const [signals, outcomes] = await Promise.all([pages("signals", 3), pages("outcomes", 2)]);
  const byId = new Map(signals.map((m) => [String(m.body.id), m.body]));
  const seen = new Set<string>();
  const points: Point[] = [];
  for (const o of outcomes.map((m) => m.body)) {
    const id = String(o.id);
    const s = byId.get(id);
    if (o.kind !== "outcome" || seen.has(id) || !s || typeof s.costBps !== "number") continue;
    seen.add(id);
    points.push({ x: features(Number(s.divergenceBps), Number(s.costBps), s.saucerswapDepthUsd as number | null), y: o.hit ? 1 : 0 });
  }
  const m = points.length >= MIN_OUTCOMES ? { ...fit(points), fittedAt: new Date().toISOString() } : null;
  cache = { at: Date.now(), model: m };
  return m;
}

export async function pHit(_pair: Pair, bps: number, costBps: number, depthUsd: number | null): Promise<PHit | undefined> {
  const m = await model().catch(() => null);
  if (!m) return undefined;
  return {
    p: Math.round(predict(m, features(bps, costBps, depthUsd)) * 100) / 100,
    n: m.n,
    hits: m.hits,
    model: "logistic regression on gap/fees and SaucerSwap depth, L2, refit every 10 min from HCS outcomes",
    fittedAt: m.fittedAt,
  };
}
