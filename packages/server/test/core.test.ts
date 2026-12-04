// Core rules that must not drift: signal signing, the trader's guardrails and sizing, and the
// volatility regime maths. No network, no real keys: a throwaway key is set before the imports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { verifyMessage } from "viem";

process.env.HEDERA_ACCOUNT_ID ||= "0.0.1001";
process.env.HEDERA_PRIVATE_KEY = randomBytes(32).toString("hex");

const { signId, signerAddress } = await import("../src/signer.js");
const { RULES, edge, sizeFor, guardrail } = await import("../src/trader.js");
const { volatility, classify } = await import("../src/regime.js");

const idOf = (body: object) => `0x${createHash("sha256").update(JSON.stringify(body)).digest("hex")}` as const;

test("a signed signal verifies, and any edit to it breaks the id", async () => {
  const body = { pair: "ETH/USD", saucerswap: 1550.1, uniswap: 1548.0, divergenceBps: 13.6, costBps: 20 };
  const id = idOf(body);
  const signature = await signId(id);
  assert.equal(await verifyMessage({ address: signerAddress, message: { raw: id }, signature }), true);
  assert.notEqual(idOf({ ...body, divergenceBps: 99 }), id);
  const other = await verifyMessage({ address: "0x000000000000000000000000000000000000dEaD", message: { raw: id }, signature });
  assert.equal(other, false);
});

test("edge is the gap left after fees, and size grows with it", () => {
  assert.equal(edge({ divergenceBps: -40, costBps: 20 }), 20);
  assert.equal(edge({ divergenceBps: 10.2, costBps: 20 }), -9.8);
  assert.equal(sizeFor(0), RULES.baseHbar);
  assert.ok(sizeFor(20) > sizeFor(10));
});

test("guardrails: per-trade cap, daily cap, cooldown, then human approval", () => {
  const fresh = { volume24h: 0 };
  assert.equal(guardrail(RULES.maxTradeHbar + 1, fresh)?.status, "blocked");
  assert.equal(guardrail(2, { volume24h: RULES.dailyCapHbar - 1 })?.status, "blocked");
  const recent = new Date(Date.now() - (RULES.cooldownMin / 2) * 60_000).toISOString();
  assert.equal(guardrail(1, { volume24h: 1, lastTradeAt: recent })?.status, "skipped");
  const big = RULES.approvalAboveHbar + 0.5;
  assert.ok(big <= RULES.maxTradeHbar, "test assumes approval threshold is under the per-trade cap");
  assert.equal(guardrail(big, fresh)?.status, "needs-approval");
  assert.equal(guardrail(big, fresh, { approved: true }), null);
  assert.equal(guardrail(1, fresh), null);
});

test("volatility: a flat price is calm, a jumpy one is stressed", () => {
  const flat = Array.from({ length: 25 }, (_, i) => BigInt(i) * 300n * 200_000n);
  assert.equal(volatility(flat).annualVolPct, 0);
  assert.equal(classify("ETH/USD", volatility(flat).annualVolPct), "calm");

  // TWAP tick alternates by 20 ticks (~0.2%) every 5 minutes.
  let c = 0n;
  const jumpy = [0n];
  for (let i = 0; i < 24; i++) jumpy.push((c += BigInt(300 * (200_000 + (i % 2 ? 20 : -20)))));
  const v = volatility(jumpy);
  assert.ok(v.annualVolPct > 100, `expected high vol, got ${v.annualVolPct}`);
  assert.equal(classify("ETH/USD", v.annualVolPct), "stressed");
  assert.ok(v.maxMove5mBps > 0);
});

test("regime bands differ per asset", () => {
  assert.equal(classify("ETH/USD", 50), "normal");
  assert.equal(classify("BTC/USD", 80), "stressed");
  assert.equal(classify("BTC/USD", 20), "calm");
});
