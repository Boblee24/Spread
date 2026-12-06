// /track-record for people: the same numbers agents get as JSON, as a readable page.
type Rate = { scored: number; hits: number; hitRate: number | null; rule?: string };
type Outcome = { pair?: string; signaledAt?: string; bpsAtSignal?: number; bpsNow?: number; closedPct?: number; hit?: boolean; scorer?: string };
type Sale = { at: string; from: unknown; internal: boolean; reciprocal: boolean; tx: unknown };
export type TrackRecord = {
  sales: number;
  outsideSales: number;
  outsideBuyers: unknown[];
  reciprocalSales: number;
  signalsPublished: number;
  score: Rate & { excludedBelowCost?: number; byScorer?: Record<string, { scored: number; hits: number }>; recent?: Outcome[] };
  hbar: Rate;
  usdt: Rate;
  recentSales: Sale[];
  topics: Record<string, { id: string; hashscan: string }>;
};

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const HS = "https://hashscan.io/testnet/";
const txUrl = (t: unknown) => HS + "transaction/" + String(t).replace("@", "-").replace(/\.(\d+)$/, "-$1");
const when = (iso?: string) => (iso ? esc(iso.slice(5, 16).replace("T", " ")) + " UTC" : "");
const pct = (r: Rate) => (r.hitRate == null ? "–" : `${r.hitRate}%`);

function rateCard(title: string, r: Rate, extra = "") {
  return `<section class="card"><div class="k">${esc(title)}</div><div class="big">${pct(r)}</div>
<div class="sub">${r.hits} hit${r.hits === 1 ? "" : "s"} of ${r.scored} scored${extra}</div>${r.rule ? `<p class="rule">${esc(r.rule)}</p>` : ""}</section>`;
}

export function trackRecordPage(d: TrackRecord) {
  const v = d.score.byScorer ?? {};
  const scorers = Object.entries(v).map(([k, s]) => `${esc(k)} ${s.hits}/${s.scored}`).join(" · ");
  const ethbtc = rateCard(
    "ETH/BTC · SaucerSwap vs Uniswap",
    { ...d.score, rule: "15 minutes after each signal, did at least half the gap close? Gaps below trading costs aren't counted." },
    `${scorers ? ` · ${scorers}` : ""}${d.score.excludedBelowCost ? ` · ${d.score.excludedBelowCost} below costs not counted` : ""}`,
  );
  const outcomes = (d.score.recent ?? [])
    .map(
      (o) => `<tr><td>${when(o.signaledAt)}</td><td>${esc(o.pair)}</td><td class="n">${esc(o.bpsAtSignal)} → ${esc(o.bpsNow)} bps</td>
<td class="n">${esc(o.closedPct)}%</td><td><span class="pill ${o.hit ? "hit" : "miss"}">${o.hit ? "hit" : "miss"}</span></td><td class="dim">${esc(o.scorer ?? "v1")}</td></tr>`,
    )
    .join("");
  const sales = d.recentSales
    .map((s) => {
      const kind = s.internal ? "our test wallet" : s.reciprocal ? "swap partner" : "outside";
      return `<tr><td>${when(s.at)}</td><td class="mono">${esc(s.from)}</td><td><span class="pill ${s.internal ? "int" : s.reciprocal ? "rec" : "out"}">${kind}</span></td>
<td><a href="${esc(txUrl(s.tx))}" target="_blank" rel="noopener">tx ↗</a></td></tr>`;
    })
    .join("");
  const topics = Object.entries(d.topics)
    .map(([k, t]) => `<a href="${esc(t.hashscan)}" target="_blank" rel="noopener">${esc(k)} <span class="mono">${esc(t.id)}</span> ↗</a>`)
    .join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Track record · Spread</title><link rel="icon" href="/favicon.svg">
<meta name="description" content="Spread's public record: sales, buyers and scored hit rates, read from Hedera Consensus Service.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--ink:#0a0e18;--ink2:#0f1522;--ink3:#141c2b;--rule:#1d2536;--rule2:#2c3649;--bone:#eef0f3;--text:#c3c8d1;--mute:#8a93a6;--faint:#566079;
 --brass:#c9a35c;--mint:#6cc9a1;--red:#e5482d;--ice:#9cc0e6;--sans:"Manrope",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace}
*{box-sizing:border-box;margin:0}
body{background:var(--ink);color:var(--text);font:15px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--bone)}a:hover{color:var(--brass)}a:focus-visible{outline:2px solid var(--brass);outline-offset:2px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 28px;border-bottom:1px solid var(--rule)}
.logo{display:flex;align-items:center;gap:10px;color:var(--bone);font-weight:800;font-size:20px;text-decoration:none}.logo img{width:28px;height:28px}
nav{display:flex;gap:22px;font-weight:500;font-size:13px}nav a{color:var(--mute);text-decoration:none}nav a:hover{color:var(--bone)}
main{max-width:1080px;margin:0 auto;padding:44px 28px 64px}
.k{font:500 11px/1.4 var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--brass)}
h1{font-size:clamp(30px,5vw,42px);font-weight:800;color:var(--bone);letter-spacing:-.02em;margin:8px 0 10px}
.lead{color:var(--mute);max-width:640px}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:34px 0 14px}
.kpi,.card{background:var(--ink2);border:1px solid var(--rule);border-radius:12px;padding:18px 20px}
.kpi b{display:block;font-size:34px;font-weight:800;color:var(--bone);line-height:1.1;margin-top:6px}
.kpi span{color:var(--mute);font-size:13px}
.rates{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:14px;margin-bottom:40px}
.big{font-size:46px;font-weight:800;color:var(--bone);line-height:1.1;margin-top:8px}
.sub{color:var(--text);font-size:13px;margin-top:2px}.rule{color:var(--faint);font-size:12.5px;margin-top:10px;line-height:1.5}
h2{font-size:18px;color:var(--bone);font-weight:700;margin:0 0 12px}
.wrap{overflow-x:auto;border:1px solid var(--rule);border-radius:12px;margin-bottom:40px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;font:500 11px var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--faint);padding:12px 16px;border-bottom:1px solid var(--rule);background:var(--ink2)}
td{padding:10px 16px;border-bottom:1px solid var(--rule);white-space:nowrap}tr:last-child td{border-bottom:0}
.n,.mono{font-family:var(--mono);font-size:12.5px}.dim{color:var(--faint)}
.pill{font:500 11px var(--mono);padding:2px 8px;border-radius:999px;border:1px solid}
.hit{color:var(--mint);border-color:#2b5a48}.miss{color:var(--red);border-color:#5a2a22}
.out{color:var(--brass);border-color:#5a4a2a}.rec{color:var(--ice);border-color:#2e4560}.int{color:var(--mute);border-color:var(--rule2)}
.topics{display:flex;flex-wrap:wrap;gap:10px}.topics a{text-decoration:none;border:1px solid var(--rule2);border-radius:8px;padding:8px 12px;font-size:13px}
.foot{color:var(--faint);font-size:12.5px;margin-top:28px}
@media (max-width:760px){header{padding:14px 18px}nav{gap:14px}main{padding:30px 18px 48px}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.rates{grid-template-columns:minmax(0,1fr)}}
</style></head><body>
<header><a class="logo" href="/dashboard"><img src="/favicon.svg" alt="">spread</a>
<nav><a href="/dashboard">Dashboard</a><a href="/docs">Docs</a><a href="/track-record?format=json">JSON</a></nav></header>
<main>
<div class="k">Track record · read from Hedera</div>
<h1>Every sale and every miss, on the record</h1>
<p class="lead">These numbers are rebuilt from Spread's Hedera Consensus Service topics each time this page loads, so they can't be edited after the fact. Agents get the same data as JSON.</p>
<div class="kpis">
<div class="kpi"><div class="k">Outside sales</div><b>${d.outsideSales}</b><span>paid calls from other agents</span></div>
<div class="kpi"><div class="k">Outside buyers</div><b>${d.outsideBuyers.length}</b><span>Hedera accounts</span></div>
<div class="kpi"><div class="k">Swap partners</div><b>${d.reciprocalSales}</b><span>counted apart</span></div>
<div class="kpi"><div class="k">All sales</div><b>${d.sales}</b><span>incl. our test wallets</span></div>
</div>
<div class="rates">${ethbtc}${rateCard("HBAR/USD · pool vs Chainlink", d.hbar)}${rateCard("USDT/USD · pool vs Chainlink", d.usdt)}</div>
<h2>Recent ETH/BTC outcomes</h2>
<div class="wrap"><table><thead><tr><th>Signal</th><th>Pair</th><th>Gap then → 15 min later</th><th>Closed</th><th>Result</th><th>Rule</th></tr></thead><tbody>${outcomes || `<tr><td colspan="6" class="dim">No scored outcomes yet.</td></tr>`}</tbody></table></div>
<h2>Recent sales</h2>
<div class="wrap"><table><thead><tr><th>Time</th><th>Payer</th><th>Counted as</th><th>Payment</th></tr></thead><tbody>${sales}</tbody></table></div>
<h2>Check it yourself on HashScan</h2>
<div class="topics">${topics}</div>
<p class="foot">${d.signalsPublished} recent signals on HCS. Hedera testnet. Any signal can be checked at /signal/&lt;id&gt;.</p>
</main></body></html>`;
}
