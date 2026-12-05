// Calibration maths only: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.HEDERA_ACCOUNT_ID ||= "0.0.1001";
process.env.HEDERA_PRIVATE_KEY = randomBytes(32).toString("hex");
const { features, fit, predict } = await import("../src/calibration.js");

test("with no signal in the features, pHit is the base rate", () => {
  // hits spread evenly across both feature values (one in four of each)
  const even = Array.from({ length: 24 }, (_, i) => ({ x: [i % 2, 5], y: Math.floor(i / 2) % 4 === 0 ? 1 : 0 }));
  const m = fit(even, 0.5);
  assert.ok(Math.abs(predict(m, [0, 5]) - 0.25) < 0.05);
  assert.ok(Math.abs(predict(m, [1, 5]) - 0.25) < 0.05);
});

test("pHit falls as the gap grows when big gaps keep missing, and stays inside (0, 1)", () => {
  const pts = [10, 15, 20, 25, 80, 100, 120, 150].map((bps, i) => ({ x: features(bps, 20, 500_000), y: i < 3 ? 1 : 0 }));
  const m = fit(pts, 0.5);
  const small = predict(m, features(15, 20, 500_000));
  const big = predict(m, features(150, 20, 500_000));
  assert.ok(small > big);
  assert.ok(big > 0 && small < 1);
});
