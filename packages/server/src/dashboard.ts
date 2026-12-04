import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { readTopic, topics } from "./hcs.js";
import { accountId, network } from "./hedera.js";
import { hitRate } from "./scorer.js";
import { ENS_NAME, LIVE_KEYS } from "./ens.js";
import { AGENT_ID } from "./erc8004.js";

// The live dashboard: one public page, all of it read from HCS, the mirror node and ENS.
// Nothing here is stored by Spread; every number links back to where it can be checked.

const MIRROR = network === "mainnet" ? "https://mainnet.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com";
const sep = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });

let ensCache: { at: number; records: Record<string, string | null> } | undefined;
async function ensRecords() {
  if (ensCache && Date.now() - ensCache.at < 5 * 60_000) return ensCache.records;
  const keys = [...LIVE_KEYS];
  const values = await Promise.all(keys.map((key) => sep.getEnsText({ name: ENS_NAME, key }).catch(() => null)));
  ensCache = { at: Date.now(), records: Object.fromEntries(keys.map((k, i) => [k, values[i]])) };
  return ensCache.records;
}

async function hbarBalance(): Promise<number | null> {
  const r = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`, { signal: AbortSignal.timeout(8_000) }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json()) as { balance?: { balance?: number } };
  return j.balance?.balance === undefined ? null : j.balance.balance / 1e8;
}

export async function dashboardData(own: Set<string>, reciprocal: Set<string>) {
  const [ledger, signals, decisions, score, balance, ens] = await Promise.all([
    readTopic("ledger", 100),
    readTopic("signals", 30),
    readTopic("decisions", 40),
    hitRate(),
    hbarBalance(),
    ensRecords(),
  ]);
  const revenue = ledger.filter((m) => m.body.kind === "revenue");
  const isOwn = (m: (typeof revenue)[number]) => Boolean(m.body.internal) || own.has(String(m.body.from));
  const isRecip = (m: (typeof revenue)[number]) => Boolean(m.body.reciprocal) || reciprocal.has(String(m.body.from));
  const outside = revenue.filter((m) => !isOwn(m) && !isRecip(m));
  const tinybar = (ms: typeof revenue) => ms.reduce((a, m) => a + Number(m.body.tinybar ?? 0), 0) / 1e8;
  const expenses = ledger.filter((m) => m.body.kind === "expense");
  const trades = decisions.filter((m) => m.body.kind === "trade");
  const pending = trades.filter((m) => m.body.status === "needs-approval" && !trades.some((o) => o.body.approvalId === m.body.approvalId && o.body.status !== "needs-approval"));

  return {
    agent: { account: accountId.toString(), ens: ENS_NAME, erc8004: AGENT_ID, network },
    totals: {
      sales: revenue.length,
      outsideSales: outside.length,
      outsideBuyers: new Set(outside.map((m) => m.body.from)).size,
      reciprocalSales: revenue.filter(isRecip).length,
      revenueHbar: tinybar(revenue),
      outsideRevenueHbar: tinybar(outside),
      expenses: expenses.length,
      balanceHbar: balance,
    },
    score: { scored: score.scored, hits: score.hits, hitRate: score.hitRate, avgClosedPct: score.avgClosedPct, excludedBelowCost: score.excludedBelowCost },
    signals: signals.slice(0, 12).map((m) => ({ at: m.at, ...pick(m.body, ["kind", "product", "pair", "divergenceBps", "costBps", "tradeable", "confidence", "regime", "annualVolPct"]) })),
    sales: revenue.slice(0, 10).map((m) => ({ at: m.at, from: m.body.from, tag: isOwn(m) ? "internal" : isRecip(m) ? "reciprocal" : "outside", product: m.body.product, tx: m.body.tx })),
    decisions: decisions.slice(0, 12).map((m) => ({
      at: m.at,
      ...pick(m.body, ["kind", "status", "action", "reason", "pair", "side", "sizeHbar", "regime", "approvalId", "tx", "test"]),
    })),
    pending: pending.map((m) => ({ at: m.at, ...pick(m.body, ["approvalId", "pair", "side", "sizeHbar", "edgeBps", "reason"]) })),
    ens,
    topics,
  };
}

const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

export const DASHBOARD_HTML = /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spread · live</title>
<style>
:root{--bg:#0d0f12;--panel:#15181d;--line:#242932;--fg:#e6e8eb;--dim:#8a919c;--ok:#4cc38a;--bad:#e5484d;--warn:#f5a524;--acc:#7aa2f7}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg);font:12px/1.4 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1400px;margin:0 auto;padding:12px 16px;display:grid;gap:10px;grid-template-rows:auto auto 1fr auto;height:100vh}
header{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
h1{font-size:16px;margin:0;letter-spacing:.3px}.tag{color:var(--dim)}
.links{margin-left:auto;display:flex;gap:12px;flex-wrap:wrap}
.tiles{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}
.tile{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.tile b{display:block;font-size:18px;font-variant-numeric:tabular-nums;margin-top:2px}
.tile span{color:var(--dim);font-size:11px}
.cols{display:grid;grid-template-columns:1.1fr 1.3fr 1fr;gap:10px;min-height:0}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 10px;overflow:auto;min-height:0}
.panel h2{font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--dim);margin:0 0 6px;display:flex;justify-content:space-between}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
td{padding:3px 4px;border-top:1px solid var(--line);vertical-align:top;white-space:nowrap}
td.w{white-space:normal;color:var(--dim)}
.pill{display:inline-block;padding:0 6px;border-radius:9px;font-size:10.5px;border:1px solid var(--line)}
.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}.dim{color:var(--dim)}
.foot{display:grid;grid-template-columns:1fr 1fr;gap:10px}
code{font:11px ui-monospace,SFMono-Regular,Consolas,monospace;background:#0a0c0f;border:1px solid var(--line);border-radius:6px;padding:6px 8px;display:block;overflow-x:auto;white-space:nowrap}
button{background:var(--acc);color:#0d0f12;border:0;border-radius:5px;padding:2px 8px;font:inherit;cursor:pointer}
@media (max-width:900px){.tiles{grid-template-columns:repeat(3,1fr)}.cols,.foot{grid-template-columns:1fr}.wrap{height:auto}}
</style></head><body><div class="wrap">
<header><h1>Spread</h1><span class="tag">signed SaucerSwap vs Uniswap price gaps, sold to agents over x402 on Hedera</span>
<span class="links" id="links"></span></header>
<section class="tiles" id="tiles"></section>
<section class="cols">
 <div class="panel"><h2>Signals sold <a id="sigTopic" target="_blank">HCS</a></h2><table id="signals"></table></div>
 <div class="panel"><h2>Agent decisions: trader &amp; treasury <a id="decTopic" target="_blank">HCS</a></h2><div id="pending"></div><table id="decisions"></table></div>
 <div class="panel"><h2>Sales <a id="ledTopic" target="_blank">HCS ledger</a></h2><table id="sales"></table>
  <h2 style="margin-top:10px">spread.eth (live records) <a id="ensLink" target="_blank">ENS</a></h2><table id="ens"></table></div>
</section>
<section class="foot">
 <div><span class="dim">Buy a signal (Hedera testnet ECDSA account in .env):</span><code>npm run buy -- https://spread-agent.vercel.app/signal/divergence</code></div>
 <div><span class="dim">From Claude Code (MCP):</span><code>claude mcp add spread -e HEDERA_ACCOUNT_ID=0.0.xxxx -e HEDERA_PRIVATE_KEY=&lt;key&gt; -- npx tsx ./packages/mcp/src/index.ts</code></div>
</section></div>
<script>
const $=(id)=>document.getElementById(id);
const esc=(s)=>String(s??"").replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const ago=(t)=>{const s=(Date.now()-Date.parse(t))/1000;return s<90?Math.round(s)+"s":s<5400?Math.round(s/60)+"m":s<129600?Math.round(s/3600)+"h":Math.round(s/86400)+"d"};
let NET="testnet";
const hs=(p)=>"https://hashscan.io/"+NET+"/"+p;
const txLink=(tx)=>{if(!tx)return"";const t=String(tx);if(t.startsWith("0x"))return '<a target="_blank" href="https://sepolia.etherscan.io/tx/'+esc(t)+'">tx</a>';
 return '<a target="_blank" href="'+hs("transaction/"+t.replace("@","-").replace(/\\.(\\d+)$/,"-$1"))+'">tx</a>'};
const cls=(s)=>({executed:"ok",swap:"ok","needs-approval":"warn",blocked:"bad",failed:"bad",hold:"dim",skipped:"dim"})[s]||"";
async function approve(id){const t=sessionStorage.tok||prompt("Approval token");if(!t)return;sessionStorage.tok=t;
 const r=await fetch("/trader/approve/"+id,{method:"POST",headers:{"x-approval-token":t}});const j=await r.json();
 if(r.status===401){delete sessionStorage.tok}alert(j.status?j.status+": "+j.reason:(j.error||r.status));load()}
async function load(){
 const d=await (await fetch("/dashboard/data")).json();NET=d.agent.network;
 $("links").innerHTML=['<a target="_blank" href="'+hs("account/"+d.agent.account)+'">'+esc(d.agent.account)+'</a>',
  '<a target="_blank" href="https://sepolia.app.ens.domains/'+esc(d.agent.ens)+'">'+esc(d.agent.ens)+'</a>',
  '<a target="_blank" href="/.well-known/agent-registration.json">ERC-8004 #'+d.agent.erc8004+'</a>',
  '<a target="_blank" href="/track-record">track record</a>','<a target="_blank" href="https://github.com/Boblee24/Spread">GitHub</a>'].join("");
 const T=d.totals,S=d.score;
 const tiles=[["Outside buyers",T.outsideBuyers,T.outsideSales+" outside sales"+(T.reciprocalSales?" · "+T.reciprocalSales+" reciprocal":"")],
  ["Sales",T.sales,T.revenueHbar.toFixed(2)+" HBAR revenue"],
  ["Hit rate",S.hitRate===null?"n/a":S.hitRate+"%",S.hits+"/"+S.scored+" gaps closed ≥50% in 15 min"],
  ["Avg gap closed",S.avgClosedPct===null?"n/a":S.avgClosedPct+"%",S.excludedBelowCost+" below-fee gaps not scored"],
  ["Balance",T.balanceHbar===null?"…":T.balanceHbar.toFixed(1)+" ℏ","Spread's own account"],
  ["Pending approvals",d.pending.length,"trades over the approval limit"]];
 $("tiles").innerHTML=tiles.map(([k,v,s])=>'<div class="tile"><span>'+esc(k)+'</span><b>'+esc(v)+'</b><span>'+esc(s)+'</span></div>').join("");
 $("signals").innerHTML=d.signals.map((s)=>{const r=s.product==="regime"?'<span class="pill">'+esc(s.regime)+'</span> '+esc(s.annualVolPct)+"% vol"
  :(s.divergenceBps>0?"+":"")+esc(s.divergenceBps)+" bps"+(s.costBps===undefined?" <span class=dim>(before the fee rule)</span>":" <span class=dim>/ fees "+esc(s.costBps)+"</span> "+(s.tradeable?'<span class="ok">tradeable</span>':'<span class="dim">below fees</span>'));
  return "<tr><td class=dim>"+ago(s.at)+"</td><td>"+esc(s.pair)+"</td><td>"+r+"</td><td class=dim>"+esc(s.kind==="trial"?"trial":s.product||"divergence")+"</td></tr>"}).join("")||"<tr><td class=dim>none yet</td></tr>";
 $("pending").innerHTML=d.pending.map((p)=>'<div class="tile" style="margin-bottom:6px"><span class="warn">needs approval</span> '+esc(p.side)+" "+esc(p.sizeHbar)+" HBAR on "+esc(p.pair)+' (edge '+esc(p.edgeBps)+' bps) <button onclick="approve(\\''+esc(p.approvalId)+'\\')">Approve</button></div>').join("");
 $("decisions").innerHTML=d.decisions.map((x)=>{const st=x.status||x.action;return "<tr><td class=dim>"+ago(x.at)+"</td><td>"+esc(x.kind)+(x.test?' <span class="pill">test</span>':"")+'</td><td class="'+cls(st)+'">'+esc(st)+'</td><td class="w">'+esc(x.reason||"")+"</td><td>"+txLink(x.tx)+"</td></tr>"}).join("")||"<tr><td class=dim>none yet</td></tr>";
 $("sales").innerHTML=d.sales.map((s)=>"<tr><td class=dim>"+ago(s.at)+'</td><td><a target="_blank" href="'+hs("account/"+s.from)+'">'+esc(s.from)+'</a></td><td><span class="pill '+(s.tag==="outside"?"ok":"")+'">'+esc(s.tag)+"</span></td><td class=dim>"+esc(s.product||"")+"</td><td>"+txLink(s.tx)+"</td></tr>").join("")||"<tr><td class=dim>none yet</td></tr>";
 $("ens").innerHTML=Object.entries(d.ens).map(([k,v])=>"<tr><td class=dim>"+esc(k)+"</td><td>"+esc(v??"–")+"</td></tr>").join("");
 $("ensLink").href="https://sepolia.app.ens.domains/"+d.agent.ens;
 $("sigTopic").href=hs("topic/"+d.topics.signals);$("decTopic").href=hs("topic/"+d.topics.decisions);$("ledTopic").href=hs("topic/"+d.topics.ledger);
}
load().catch(console.error);setInterval(()=>load().catch(console.error),30000);
</script></body></html>`;
