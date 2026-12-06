import { findInTopic, MIRROR, topics, type TopicMessage } from "./hcs.js";
import { hashscan } from "./hedera.js";
import { BASE_URL } from "./erc8004.js";
import { eligibleForScoring } from "./scorer.js";
import { HBAR_HORIZON_MIN, oracleConfigFor, oracleScorable } from "./oracle.js";
import { signerAddress } from "./signer.js";
import { HORIZON_MIN } from "./signal.js";
import type { Pair } from "./prices.js";

// Verify before you buy: any published signal can be looked up by id, with its outcome, for free.
// Every signal is public on HCS anyway; these routes only make it easy to find and check.
// The page re-fetches the raw message from the mirror node in the browser and checks the hash and the
// EIP-191 signature there, so it doesn't rely on trusting this server.

const WRAPPER_KEYS = new Set(["v", "kind", "trial", "pay", "idem", "pid", "tx"]);
export const isSignalId = (id: string) => /^0x[0-9a-f]{64}$/.test(id);

type Body = Record<string, unknown> & { id: string; pair: Pair; divergenceBps?: number; createdAt?: string; horizonMinutes?: number; product?: string };

function view(m: TopicMessage) {
  const signal = Object.fromEntries(Object.entries(m.body).filter(([k]) => !WRAPPER_KEYS.has(k))) as Body;
  return { signal, hcs: { topic: topics.signals, seqs: m.seqs ?? [m.seq], at: m.at, hashscan: hashscan(`topic/${topics.signals}`) } };
}

async function outcomeFor(s: Body, now = Date.now()) {
  const o = await findInTopic("outcomes", (m) => m.body.kind === "outcome" && m.body.id === s.id, 3);
  if (o) return { status: "scored" as const, outcome: o.body, outcomeAt: o.at };
  const oc = oracleConfigFor(s.product);
  if (oc) {
    if (!oracleScorable(oc.pair, Number(s.gapBps))) return { status: "not scored" as const, reason: `gap was under ${oc.minGapBps} bps (the pool fee)` };
    const due = Date.parse(String(s.createdAt)) + HBAR_HORIZON_MIN * 60_000;
    return now < due ? { status: "pending" as const, scoredAfter: new Date(due).toISOString() } : { status: "due" as const, reason: "waiting for the next scoring run (every 10 minutes)" };
  }
  if (s.product === "regime" || s.divergenceBps === undefined) return { status: "not scored" as const, reason: "regime readings are not scored" };
  if (!eligibleForScoring(s as Parameters<typeof eligibleForScoring>[0]))
    return { status: "not scored" as const, reason: s.execution ? "a $1k round trip was not profitable after costs (scorer v2)" : "gap was below round-trip fees (scorer v1)" };
  const due = Date.parse(String(s.createdAt)) + Number(s.horizonMinutes ?? HORIZON_MIN) * 60_000;
  if (now < due) return { status: "pending" as const, scoredAfter: new Date(due).toISOString() };
  return { status: "due" as const, reason: "waiting for the next scoring run (every 10 minutes)" };
}

export async function lookupSignal(id: string) {
  const m = await findInTopic("signals", (x) => x.body.id === id);
  if (!m) return undefined;
  const v = view(m);
  return { ...v, ...(await outcomeFor(v.signal)), verify: `${BASE_URL}/signal/${id}` };
}

// Newest divergence signal that is at least 15 minutes old, so buyers can sample the product for free.
export async function delayedSignal(now = Date.now()) {
  const cutoff = now - HORIZON_MIN * 60_000;
  const m = await findInTopic(
    "signals",
    (x) => typeof x.body.divergenceBps === "number" && x.body.product !== "regime" && typeof x.body.id === "string" && Date.parse(String(x.body.createdAt)) <= cutoff,
    3,
  );
  if (!m) return undefined;
  const v = view(m);
  return { delayedBy: `${HORIZON_MIN}+ minutes`, ...v, ...(await outcomeFor(v.signal, now)), verify: `${BASE_URL}/signal/${v.signal.id}` };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function signalPage(id: string, data: Awaited<ReturnType<typeof lookupSignal>>) {
  const s = data?.signal;
  const ex = s?.execution as { sizes?: { sizeUsd: number; netEdgeBps: number }[]; quotedAt?: string } | undefined;
  const o = data && "outcome" in data ? (data.outcome as Record<string, unknown>) : undefined;
  const row = (k: string, v: unknown) => `<div class="r"><span>${esc(k)}</span><b>${v}</b></div>`;
  const signalCard = s
    ? [
        row("pair", esc(s.pair)),
        s.divergenceBps !== undefined ? row("gap", `${esc(s.divergenceBps)} bps · ${esc(s.direction)}`) : s.gapBps !== undefined ? row("gap vs oracle", `${esc(s.gapBps)} bps · ${esc(s.direction)}`) : row("product", esc(s.product ?? "regime")),
        s.costBps !== undefined ? row("pool fees", `${esc(s.costBps)} bps`) : "",
        ...(ex?.sizes ?? []).map((x) => row(`net edge $${x.sizeUsd.toLocaleString("en-US")}`, `<span class="${x.netEdgeBps > 0 ? "up" : "dn"}">${esc(x.netEdgeBps)} bps</span>`)),
        row("created", esc(s.createdAt)),
      ].join("")
    : "";
  const status = data?.status ?? "";
  const outcomeCard = o
    ? [
        row("result", `<span class="${o.hit ? "up" : "dn"}">${o.hit ? "hit" : "miss"}</span>`),
        row("gap then → now", `${esc(o.bpsAtSignal)} → ${esc(o.bpsNow)} bps`),
        row("closed", `${esc(o.closedPct)}%`),
        row("scorer", esc(o.scorer ?? "v1")),
      ].join("")
    : row("status", esc(status)) + ("reason" in (data ?? {}) ? row("why", esc((data as { reason?: string }).reason)) : "") + ("scoredAfter" in (data ?? {}) ? row("scored after", esc((data as { scoredAfter?: string }).scoredAfter)) : "");
  const boot = data ? JSON.stringify({ id, mirror: MIRROR, topic: data.hcs.topic, seqs: data.hcs.seqs, spread: signerAddress }) : "null";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Signal ${esc(id.slice(0, 10))}… · Spread</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{--ink:#0a0e18;--ink2:#0f1522;--rule:#1d2536;--bone:#eef0f3;--mute:#8a93a6;--faint:#566079;--amber:#c9a35c;--mint:#6cc9a1;--red:#e5482d}
*{box-sizing:border-box;margin:0}body{background:var(--ink);color:var(--bone);font:12px/1.5 ui-monospace,Consolas,monospace;padding:28px;max-width:980px;margin:auto}
a{color:var(--amber)}h1{font:600 16px system-ui,sans-serif;margin-bottom:4px}.id{color:var(--mute);word-break:break-all;margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.card{background:var(--ink2);border:1px solid var(--rule);border-radius:8px;padding:14px}
.card h2{font:600 11px system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin-bottom:10px}
.r{display:flex;justify-content:space-between;gap:10px;padding:3px 0;border-bottom:1px dashed var(--rule)}.r span{color:var(--mute)}.r b{font-weight:500;text-align:right}
.up{color:var(--mint)}.dn{color:var(--red)}.ck{padding:3px 0}.ck i{font-style:normal;display:inline-block;width:18px}
details{margin-top:14px}summary{cursor:pointer;color:var(--mute)}pre{white-space:pre-wrap;word-break:break-all;color:var(--mute);margin-top:8px;font-size:11px}
.foot{margin-top:16px;color:var(--faint)}@media(max-width:600px){body{padding:16px}}
</style></head><body>
<h1>Spread signal</h1><div class="id">${esc(id)}</div>
${data ? `<div class="grid">
<div class="card"><h2>Signal</h2>${signalCard}</div>
<div class="card"><h2>Outcome</h2>${outcomeCard}</div>
<div class="card"><h2>Checked in your browser</h2><div id="checks"><div class="ck"><i>…</i>fetching from the Hedera mirror node</div></div></div>
</div>
<details><summary>Raw message from HCS</summary><pre id="raw"></pre></details>
<p class="foot">Published on HCS topic <a href="${esc(data.hcs.hashscan)}" rel="noopener">${esc(data.hcs.topic)}</a> at ${esc(data.hcs.at)}. JSON: <a href="/signal/${esc(id)}?format=json">/signal/${esc(id.slice(0, 10))}…?format=json</a> · free sample: <a href="/signal/delayed">/signal/delayed</a> · <a href="/docs/verify">how verification works</a></p>`
    : `<p>No signal with this id in the last 500 messages on the signals topic.</p><p class="foot"><a href="/signal/delayed">See a delayed signal</a> · <a href="/track-record">Track record</a></p>`}
<script type="module">
const D = ${boot};
if (D) {
  const box = document.getElementById("checks");
  const out = [];
  const show = () => (box.innerHTML = out.map(([ok, t]) => '<div class="ck"><i class="' + (ok ? "up" : "dn") + '">' + (ok ? "✓" : "✗") + "</i>" + t + "</div>").join(""));
  try {
    const parts = await Promise.all(D.seqs.map((n) => fetch(D.mirror + "/api/v1/topics/" + D.topic + "/messages/" + n).then((r) => r.json())));
    const bytes = parts.flatMap((p) => [...Uint8Array.from(atob(p.message), (c) => c.charCodeAt(0))]);
    const msg = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
    document.getElementById("raw").textContent = JSON.stringify(msg, null, 2);
    out.push([true, "read " + D.seqs.length + " message chunk(s) from the mirror node"]);
    const keys = Object.keys(msg), body = {};
    for (const k of keys.slice(keys.indexOf("id") + 1, keys.indexOf("signer"))) body[k] = msg[k];
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
    const hash = "0x" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    out.push([hash === msg.id && msg.id === D.id, "id is the sha256 of the signal body"]);
    show();
    const { verifyMessage } = await import("https://esm.sh/viem@2.58.10");
    const sigOk = await verifyMessage({ address: msg.signer, message: { raw: msg.id }, signature: msg.signature });
    out.push([sigOk, "EIP-191 signature is valid for " + msg.signer.slice(0, 10) + "…"]);
    out.push([msg.signer.toLowerCase() === D.spread.toLowerCase(), "signer is Spread's key"]);
  } catch (e) {
    out.push([false, "could not verify: " + String(e.message || e)]);
  }
  show();
}
</script></body></html>`;
}
