import { Hbar, HbarUnit, Transaction, TransferTransaction } from "@hiero-ledger/sdk";
import { findInTopic, MIRROR, publish, readTopic, type TopicMessage } from "./hcs.js";
import { accountId, hederaClient } from "./hedera.js";
import { countsToward, type Outcome } from "./scorer.js";

// Refunded if wrong. When a scored signal misses, the outside buyer who paid for it gets the payment back.
// Rules: only real outside payments (never internal or swap partners), only paid divergence signals that
// were scored (so tradeable under the rule they were sold with), once per payment, at most
// REFUND_DAILY_CAP refunds in 24 hours. Every refund is an expense on the ledger topic.
// Off unless REFUNDS_SINCE (ISO time) is set; only signals sold after it are refunded.

const SINCE = process.env.REFUNDS_SINCE ? Date.parse(process.env.REFUNDS_SINCE) : NaN;
export const refundsOn = Number.isFinite(SINCE);
const DAILY_CAP = Number(process.env.REFUND_DAILY_CAP || 10);
const MAX_TINYBAR = 1_000_000n; // never more than the 0.01 HBAR signal price

// The payer's transaction id, read from the x402 payment header before settlement. Ledger revenue
// records the same id once settled, which links a sold signal to who paid for it.
export function paymentTx(header: string | undefined): string | undefined {
  if (!header) return undefined;
  try {
    const b64 = JSON.parse(Buffer.from(header, "base64").toString()).payload?.transaction;
    return typeof b64 === "string" ? Transaction.fromBytes(Buffer.from(b64, "base64")).transactionId?.toString() : undefined;
  } catch {
    return undefined;
  }
}

let running: Promise<unknown> | undefined;

export async function refundMisses(isOutside: (from: string, ledger: TopicMessage[]) => boolean) {
  if (!refundsOn) return { off: "set REFUNDS_SINCE to turn refunds on" };
  if (running) return { skipped: "a refund run is already in progress" };
  const job = run(isOutside).finally(() => (running = undefined));
  running = job;
  return job;
}

async function run(isOutside: (from: string, ledger: TopicMessage[]) => boolean) {
  const [outcomes, ledger] = await Promise.all([readTopic("outcomes", 100), readTopic("ledger", 100)]);
  const refunds = ledger.filter((m) => m.body.kind === "expense" && m.body.product === "refund");
  const done = new Set(refunds.map((m) => String(m.body.refundFor)));
  let left = DAILY_CAP - refunds.filter((m) => Date.now() - Date.parse(m.at) < 24 * 3600_000).length;
  const misses = outcomes.map((m) => m.body as unknown as Outcome).filter((o) => o.kind === "outcome" && !o.hit && countsToward(o) && Date.parse(o.signaledAt) >= SINCE);
  const paid: { to: string; tx: string; refundFor: string; signal: string }[] = [];
  const skipped: { signal: string; why: string }[] = [];
  for (const o of misses) {
    const s = await findInTopic("signals", (m) => m.body.id === o.id && m.body.kind === "sold", 2);
    const pay = s?.body.tx;
    if (!s || typeof pay !== "string" || s.body.product) {
      skipped.push({ signal: o.id, why: "not a paid divergence signal with a known payment" });
      continue;
    }
    if (done.has(pay)) continue; // once per payment, even if it bought both pairs
    const rev = ledger.find((m) => m.body.kind === "revenue" && m.body.tx === pay);
    const from = String(rev?.body.from ?? "");
    if (!rev || rev.body.internal || rev.body.reciprocal || !isOutside(from, ledger)) {
      skipped.push({ signal: o.id, why: rev ? "internal or swap-partner payment" : "payment not found on the ledger" });
      done.add(pay);
      continue;
    }
    if (left <= 0) {
      skipped.push({ signal: o.id, why: `daily cap of ${DAILY_CAP} refunds reached` });
      break;
    }
    const tinybar = BigInt(String(rev.body.tinybar ?? 0)) < MAX_TINYBAR ? BigInt(String(rev.body.tinybar ?? 0)) : MAX_TINYBAR;
    if (tinybar <= 0n) continue;
    const amount = Hbar.from(tinybar.toString(), HbarUnit.Tinybar);
    const resp = await new TransferTransaction().addHbarTransfer(accountId, amount.negated()).addHbarTransfer(from, amount).execute(hederaClient());
    await resp.getReceipt(hederaClient());
    const tx = resp.transactionId.toString();
    await publish("ledger", {
      kind: "expense",
      product: "refund",
      asset: "HBAR",
      tinybar: tinybar.toString(),
      usd: await usdOf(tinybar),
      to: from,
      tx,
      refundFor: pay,
      signal: o.id,
      reason: `signal missed: ${o.closedPct}% of the gap closed`,
    });
    done.add(pay);
    left--;
    paid.push({ to: from, tx, refundFor: pay, signal: o.id });
  }
  return { paid, skipped, dailyCapLeft: left };
}

async function usdOf(tinybar: bigint): Promise<number | undefined> {
  try {
    const r = (await (await fetch(`${MIRROR}/api/v1/network/exchangerate`, { signal: AbortSignal.timeout(5_000) })).json()) as {
      current_rate: { cent_equivalent: number; hbar_equivalent: number };
    };
    return Math.round((Number(tinybar) / 1e8) * (r.current_rate.cent_equivalent / r.current_rate.hbar_equivalent / 100) * 1e6) / 1e6;
  } catch {
    return undefined;
  }
}
