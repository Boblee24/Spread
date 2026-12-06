import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { readTopic, topics } from "./hcs.js";
import { accountId, network } from "./hedera.js";
import { countsToward, hitRate, type Outcome } from "./scorer.js";
import { ENS_NAME, LIVE_KEYS } from "./ens.js";
import { AGENT_ID } from "./erc8004.js";
import { type Pair, roundTripFeeBps } from "./prices.js";
import { pairs } from "./signal.js";
import { refundsOn } from "./refunds.js";

// The live dashboard: one public page, all of it read from HCS, the mirror node and ENS.
// Nothing here is stored by Spread, nothing is computed for show; every number links back to
// where it can be checked. Where there is no data yet, the page says so.

const MIRROR = network === "mainnet" ? "https://mainnet.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com";
const CIRCLE_USDC = "0.0.429274";
const sep = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });

let ensCache: { at: number; records: Record<string, string | null> } | undefined;
async function ensRecords() {
  if (ensCache && Date.now() - ensCache.at < 5 * 60_000) return ensCache.records;
  const keys = [...LIVE_KEYS];
  const values = await Promise.all(keys.map((key) => sep.getEnsText({ name: ENS_NAME, key }).catch(() => null)));
  ensCache = { at: Date.now(), records: Object.fromEntries(keys.map((k, i) => [k, values[i]])) };
  return ensCache.records;
}

async function balances(): Promise<{ hbar: number | null; usdc: number | null }> {
  const r = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`, { signal: AbortSignal.timeout(8_000) }).catch(() => null);
  if (!r?.ok) return { hbar: null, usdc: null };
  const j = (await r.json()) as { balance?: { balance?: number; tokens?: Array<{ token_id: string; balance: number }> } };
  const usdc = j.balance?.tokens?.find((t) => t.token_id === CIRCLE_USDC);
  return { hbar: j.balance?.balance === undefined ? null : j.balance.balance / 1e8, usdc: usdc ? usdc.balance / 1e6 : null };
}

type Msg = Awaited<ReturnType<typeof readTopic>>[number];
const num = (v: unknown) => (typeof v === "number" ? v : v === undefined || v === null ? undefined : Number(v));

export async function dashboardData(own: Set<string>, reciprocal: Set<string>) {
  const [ledger, signals, decisions, outcomes, score, bal, ens] = await Promise.all([
    readTopic("ledger", 100),
    readTopic("signals", 100),
    readTopic("decisions", 60),
    readTopic("outcomes", 60),
    hitRate(),
    balances(),
    ensRecords(),
  ]);

  // The most recent published reading per pair: the gap from the last signal sold, the regime from
  // the last regime sold or the trader's last look, whichever is newer. Each carries its age.
  const markets = pairs.map((pair) => {
    const gap = signals.find((m) => m.body.pair === pair && typeof m.body.divergenceBps === "number");
    const regimeSold = signals.find((m) => m.body.pair === pair && m.body.product === "regime");
    const regimeTrader = decisions.find((m) => m.body.kind === "trade" && m.body.pair === pair && m.body.regime);
    const reg = [regimeSold, regimeTrader].filter(Boolean).sort((a, b) => Date.parse(b!.at) - Date.parse(a!.at))[0];
    return {
      pair,
      gap: gap
        ? {
            at: gap.at,
            saucerswap: num(gap.body.saucerswap),
            uniswap: num(gap.body.uniswap),
            bps: num(gap.body.divergenceBps)!,
            costBps: num(gap.body.costBps) ?? roundTripFeeBps(pair as Pair),
            confidence: num(gap.body.confidence),
            id: typeof gap.body.id === "string" ? gap.body.id : undefined,
            ...netEdgeOf(gap.body),
            pHit: num((gap.body.pHit as { p?: number } | undefined)?.p),
          }
        : null,
      regime: reg ? { at: reg.at, regime: String(reg.body.regime), vol: num(reg.body.annualVolPct), from: reg === regimeSold ? "sold" : "trader" } : null,
    };
  });

  // Revenue, split honestly: outside buyers, our own test wallets, and teams we also buy from.
  const revenue = ledger.filter((m) => m.body.kind === "revenue");
  const tagOf = (m: Msg) =>
    m.body.internal || own.has(String(m.body.from)) ? "internal" : m.body.reciprocal || reciprocal.has(String(m.body.from)) ? "reciprocal" : "outside";
  const split = (tag: string) => {
    const ms = revenue.filter((m) => tagOf(m) === tag);
    return { count: ms.length, hbar: ms.reduce((a, m) => a + Number(m.body.tinybar ?? 0), 0) / 1e8, buyers: new Set(ms.map((m) => m.body.from)).size };
  };
  const expenses = ledger.filter((m) => m.body.kind === "expense");

  const trade = decisions.find((m) => m.body.kind === "trade" && !m.body.test);
  const treasury = decisions.find((m) => m.body.kind === "treasury");

  return {
    agent: { account: accountId.toString(), ens: ENS_NAME, erc8004: AGENT_ID, network, topics },
    markets,
    score: { scored: score.scored, hits: score.hits, hitRate: score.hitRate, avgClosedPct: score.avgClosedPct, excluded: score.excludedBelowCost, byScorer: score.byScorer },
    refunds: {
      on: refundsOn,
      count: ledger.filter((m) => m.body.kind === "expense" && m.body.product === "refund").length,
      hbar: ledger.filter((m) => m.body.kind === "expense" && m.body.product === "refund").reduce((a, m) => a + Number(m.body.tinybar ?? 0), 0) / 1e8,
    },
    outcomes: outcomes
      .filter((m) => m.body.kind === "outcome" && !m.body.product) // HBAR/USD outcomes have their own lane
      .slice(0, 30)
      .map((m) => ({ at: m.at, pair: m.body.pair, hit: Boolean(m.body.hit), closedPct: num(m.body.closedPct), counted: countsToward(m.body as unknown as Outcome), scorer: m.body.scorer === "v2" ? "v2" : "v1" })),
    revenue: { outside: split("outside"), internal: split("internal"), reciprocal: split("reciprocal") },
    expenses: {
      count: expenses.length,
      usd: expenses.reduce((a, m) => a + Number(m.body.usd ?? 0), 0),
      last: expenses[0] ? { at: expenses[0].at, product: expenses[0].body.product, tx: expenses[0].body.tx } : null,
    },
    balances: bal,
    trade: trade ? { at: trade.at, ...pick(trade.body, ["status", "reason", "pair", "side", "sizeHbar", "edgeBps", "regime", "tx", "approvalId"]) } : null,
    treasury: treasury ? { at: treasury.at, ...pick(treasury.body, ["action", "reason", "ethBefore", "usdcBefore", "tx"]) } : null,
    pending: decisions
      .filter((m) => m.body.status === "needs-approval" && !decisions.some((o) => o.body.approvalId === m.body.approvalId && o.body.status !== "needs-approval"))
      .filter((m) => Date.now() - Date.parse(String(m.at)) < 30 * 60_000) // approvals expire after 30 minutes (RULES.approvalTtlMin)
      .map((m) => ({ at: m.at, ...pick(m.body, ["approvalId", "pair", "side", "sizeHbar", "edgeBps"]) })),
    feed: signals.slice(0, 14).map((m) => ({ at: m.at, ...pick(m.body, ["kind", "product", "pair", "divergenceBps", "costBps", "tradeable", "regime", "annualVolPct", "gapBps"]) })),
    sales: revenue.slice(0, 6).map((m) => ({ at: m.at, from: m.body.from, tag: tagOf(m), product: m.body.product, tx: m.body.tx })),
    ens,
  };
}

// Net edge of a $1k and $10k round trip, if the signal carries execution quotes (since 5 Dec).
function netEdgeOf(body: Record<string, unknown>) {
  const sizes = (body.execution as { sizes?: { sizeUsd: number; netEdgeBps: number }[] } | undefined)?.sizes;
  const at = (usd: number) => sizes?.find((x) => x.sizeUsd === usd)?.netEdgeBps;
  return { net1k: at(1_000), net10k: at(10_000) };
}

const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

// The split-coin mark, inline so it can animate: two halves of a platinum coin pulled apart, an S
// written in one stroke, and a vermilion cut where the halves part. Same geometry as /brand/mark.svg.
const S_PATH = "M326 178C312 150 284 136 252 136C212 136 186 158 186 190C186 226 218 240 256 252C296 264 330 280 330 322C330 356 300 378 258 378C222 378 194 362 180 334";
export function mark(id: string, cls: string, size = 34) {
  const half = (clip: string, part: string, dx: number) =>
    `<g class="${part}" style="transform:translate(${dx}px,0)"><g clip-path="url(#${clip}${id})"><circle cx="256" cy="256" r="184" fill="url(#g${id})"/><circle cx="256" cy="256" r="184" fill="url(#l${id})"/>` +
    `<circle class="ring" pathLength="1" cx="256" cy="256" r="156" fill="none" stroke="#c9a35c" stroke-width="3"/><path class="s" pathLength="1" d="${S_PATH}" stroke-width="40"/></g></g>`;
  return `<svg class="coin ${cls}" viewBox="0 0 512 512" width="${size}" height="${size}" style="overflow:visible" aria-hidden="true"><defs>` +
    `<linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#c4c9d1"/><stop offset="1" stop-color="#6f7682"/></linearGradient>` +
    `<radialGradient id="l${id}" cx=".3" cy=".25" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<clipPath id="t${id}"><rect x="-200" width="912" height="246"/></clipPath><clipPath id="b${id}"><rect x="-200" y="266" width="912" height="246"/></clipPath></defs>` +
    half("t", "top", -28) + half("b", "bot", 28) +
    `<rect class="cut" x="96" y="252.5" width="320" height="7" rx="3.5" fill="#e5482d"/></svg>`;
}

export const DASHBOARD_HTML = /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spread · the gap, live</title>
<meta name="description" content="Spread sells signed SaucerSwap vs Uniswap price gaps to agents over x402 on Hedera. Every sale, outcome and decision is public on HCS.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#0a0e18"><meta property="og:title" content="Spread · signed price gaps for agents"><meta property="og:description" content="SaucerSwap vs Uniswap gaps, sold over x402 on Hedera. Every sale, outcome and decision is public on HCS.">
<meta property="og:image" content="https://spread-agent.vercel.app/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{
 --ink:#0a0e18;--ink2:#0f1522;--rule:#1d2536;--rule2:#2c3649;
 --bone:#eef0f3;--mute:#8a93a6;--faint:#566079;
 --amber:#c9a35c;--amber-d:#5e4c2c;--mint:#6cc9a1;--red:#e5482d;--sky:#9cc0e6;
 --serif:"Manrope",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace;
}
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:var(--ink);color:var(--bone);font:11.5px/1.45 var(--mono);-webkit-font-smoothing:antialiased}
body{background:
 radial-gradient(1100px 520px at 80% -12%,rgba(156,192,230,.09),transparent 60%),
 radial-gradient(700px 420px at -5% 110%,rgba(201,163,92,.05),transparent 60%),var(--ink)}
body:after{content:"";position:fixed;inset:0;pointer-events:none;opacity:.05;mix-blend-mode:overlay;
 background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
a{color:inherit;text-decoration:none;border-bottom:1px dotted var(--faint)}a:hover{color:var(--amber);border-color:var(--amber)}
.app{height:100vh;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr auto;padding:14px 22px 10px;gap:12px;max-width:1480px;margin:0 auto}
.mast{display:flex;align-items:flex-end;gap:18px;border-bottom:1px solid var(--rule);padding-bottom:9px}
.brand{display:flex;align-items:center;gap:9px;border:0;color:var(--bone)}.brand:hover{color:var(--bone)}
.brand span{font:800 25px/1 var(--serif);letter-spacing:-.05em}
.coin .s{fill:none;stroke:var(--ink);stroke-opacity:.9;stroke-linecap:butt;stroke-linejoin:round}
.idle .top{animation:idleTop 6s ease-in-out infinite}.idle .bot{animation:idleBot 6s ease-in-out infinite}
@keyframes idleTop{0%,100%{transform:translate(-28px,0)}50%{transform:translate(-38px,0)}}
@keyframes idleBot{0%,100%{transform:translate(28px,0)}50%{transform:translate(38px,0)}}
#splash{position:fixed;inset:0;z-index:9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:var(--ink);transition:opacity .6s,visibility .6s}
#splash p{font:500 10px var(--mono);letter-spacing:.2em;text-transform:uppercase;color:var(--mute)}
body.ready #splash{opacity:0;visibility:hidden}
.intro .top{animation:inTop 1s cubic-bezier(.2,.8,.2,1) both}.intro .bot{animation:inBot 1s cubic-bezier(.2,.8,.2,1) both}
.intro .s{stroke-dasharray:1;stroke-dashoffset:1;animation:write 1.3s .45s cubic-bezier(.65,0,.35,1) forwards}
.intro .ring{stroke-dasharray:1;stroke-dashoffset:1;animation:write 1.1s .2s ease-out forwards}
.intro .cut{transform-origin:256px 256px;animation:cut .5s 1.55s cubic-bezier(.2,.8,.2,1) both}
@keyframes inTop{from{transform:translate(-120px,-14px);opacity:0}to{transform:translate(-28px,0);opacity:1}}
@keyframes inBot{from{transform:translate(120px,14px);opacity:0}to{transform:translate(28px,0);opacity:1}}
@keyframes write{to{stroke-dashoffset:0}}@keyframes cut{from{transform:scaleX(0)}}
.dekq{width:15px;height:15px;font:italic 600 10px var(--serif);margin-left:-10px;align-self:center}
.nav{margin-left:auto;display:flex;gap:24px;align-items:center;color:var(--mute);flex-wrap:wrap;justify-content:flex-end;font:500 13px var(--serif);letter-spacing:0}
.nav .gh{border:0;display:inline-flex;color:var(--mute)}.nav .gh:hover{color:var(--bone)}
.live{display:inline-flex;align-items:center;gap:6px;color:var(--bone)}
.live:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--mint);box-shadow:0 0 0 0 rgba(95,212,160,.6);animation:pulse 2s infinite}
@keyframes pulse{70%{box-shadow:0 0 0 7px rgba(95,212,160,0)}100%{box-shadow:0 0 0 0 rgba(95,212,160,0)}}
html,body{overflow-x:hidden}.grid>*{min-width:0}
.grid{display:grid;grid-template-columns:1fr 1fr .92fr;grid-template-rows:minmax(0,1.05fr) minmax(0,1fr);gap:12px;min-height:0}
.card{position:relative;background:linear-gradient(180deg,rgba(255,255,255,.018),transparent 40%),var(--ink2);border:1px solid var(--rule);
 border-radius:6px;padding:12px 14px;min-height:0;overflow:hidden;display:flex;flex-direction:column;opacity:0;transform:translateY(6px);animation:rise .6s cubic-bezier(.2,.7,.2,1) forwards}
.card:nth-child(2){animation-delay:.06s}.card:nth-child(3){animation-delay:.12s}.card:nth-child(4){animation-delay:.18s}.card:nth-child(5){animation-delay:.24s}.card:nth-child(6){animation-delay:.3s}
@keyframes rise{to{opacity:1;transform:none}}
.k{font-size:9.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--mute);display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.k b{color:var(--bone);font-weight:500}
.q{position:relative;display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;margin-left:6px;border:1px solid var(--rule2);border-radius:50%;font:600 8.5px var(--mono);color:var(--mute);cursor:help;letter-spacing:0;vertical-align:1px;font-style:normal}
.q{background:var(--amber);border-color:var(--amber)!important;color:var(--ink)!important;font-weight:800}
.q:hover,.q:focus{background:#f0c878;border-color:#f0c878!important;box-shadow:0 0 0 3px rgba(201,163,92,.25);outline:0}
.q:after{content:attr(data-tip);position:absolute;left:-6px;top:19px;z-index:5;width:250px;padding:8px 10px;background:#141c2d;border:1px solid var(--rule2);border-radius:6px;box-shadow:0 10px 30px rgba(0,0,0,.5);
 font:400 11px/1.5 var(--serif);letter-spacing:0;text-transform:none;color:var(--bone);opacity:0;visibility:hidden;transform:translateY(-3px);transition:.15s;pointer-events:none}
.q:after{display:none}
#tt{position:fixed;z-index:30;max-width:260px;padding:8px 10px;background:#141c2d;border:1px solid var(--rule2);border-radius:6px;box-shadow:0 10px 30px rgba(0,0,0,.5);font:400 11px/1.5 var(--serif);color:var(--bone);opacity:0;visibility:hidden;transition:opacity .15s;pointer-events:none}
#tt.on{opacity:1;visibility:visible}
a:focus-visible,button:focus-visible{outline:2px solid var(--sky);outline-offset:2px;border-radius:2px}
.copy{background:transparent;color:var(--mute);border:1px solid var(--rule2);margin-left:-10px}
.copy:hover{color:var(--bone);border-color:var(--mute)}
.empty{color:var(--faint);font-family:var(--serif);font-size:12.5px;font-weight:500}
.big{font:300 62px/.95 var(--serif);letter-spacing:-3px;margin:10px 0 2px;font-variant-numeric:tabular-nums}
.big small{font:500 12px var(--mono);letter-spacing:0;color:var(--mute);margin-left:6px}
.verdict{align-self:flex-start;display:inline-block;font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;padding:2px 7px;border:1px solid currentColor;border-radius:2px}
.v-go{color:var(--amber)}.v-no{color:var(--faint)}
.gauge{position:relative;height:46px;margin:auto 0 8px}
.rail{position:absolute;left:0;right:0;top:22px;height:1px;background:var(--rule2)}
.band{position:absolute;top:13px;height:19px;background:repeating-linear-gradient(135deg,rgba(236,228,212,.07) 0 4px,transparent 4px 8px);border-left:1px dashed var(--faint);border-right:1px dashed var(--faint)}
.gapfill{position:absolute;top:19px;height:7px;background:var(--amber);opacity:.85;transform-origin:left;animation:grow .9s .3s cubic-bezier(.2,.7,.2,1) both}
.gapfill.dim{background:var(--mute);opacity:.45}
@keyframes grow{from{transform:scaleX(0)}}
.mark{position:absolute;top:4px;width:1px;height:32px;background:var(--bone)}
.mark span{position:absolute;top:-2px;left:5px;font-size:9px;white-space:nowrap;color:var(--mute)}
.mark.s{background:var(--amber)}.mark.s span{color:var(--amber)}
.ticks{display:flex;justify-content:space-between;color:var(--faint);font-size:9px;margin:0 0 12px}
.mk-foot{display:flex;gap:14px;flex-wrap:wrap;color:var(--mute);font-size:10.5px;margin-top:auto;border-top:1px solid var(--rule);padding-top:7px}
.mk-net{display:flex;justify-content:space-between;gap:10px;color:var(--mute);font-size:10.5px;padding-top:5px}.mk-net .pos{color:var(--mint)}.mk-net .neg{color:var(--red)}
.mk-foot b{color:var(--bone);font-weight:500}
.reg{display:inline-flex;align-items:center;gap:5px}
.reg:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--c,var(--faint))}
.rate{font:300 72px/.9 var(--serif);letter-spacing:-4px;margin:8px 0 0}
.rate small{font:500 12px var(--mono);letter-spacing:0;color:var(--mute)}
.dots{display:flex;flex-wrap:wrap;gap:4px;margin:12px 0 8px}
.dot{width:11px;height:11px;border-radius:2px;background:var(--rule2)}
.dot.h{background:var(--mint)}.dot.m{background:var(--red)}.dot.x{background:transparent;border:1px solid var(--rule2)}
.legend{display:flex;gap:12px;color:var(--faint);font-size:9.5px;flex-wrap:wrap}
.legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.note{color:var(--mute);font-size:10.5px;margin-top:auto;padding-top:8px}
.rev-big{font:300 40px/1 var(--serif);letter-spacing:-2px;margin:8px 0 2px}
.bar{display:flex;height:8px;border-radius:1px;overflow:hidden;background:var(--rule);margin:10px 0 8px}
.bar div{height:100%;animation:grow .9s .4s both;transform-origin:left}
.rows{display:grid;gap:4px}
.row{display:grid;grid-template-columns:10px 1fr auto auto;gap:8px;align-items:center;color:var(--mute)}
.row i{width:8px;height:8px;border-radius:2px}
.row b{color:var(--bone);font-weight:500;text-align:right;min-width:52px}
.split2{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:auto;border-top:1px solid var(--rule);padding-top:8px}
.mini .v{font:500 18px var(--serif);letter-spacing:-.5px;margin-top:2px}
.mini .s{color:var(--faint);font-size:9.5px}
.dec{border-left:2px solid var(--c,var(--rule2));padding:2px 0 2px 10px;margin-top:9px}
.dec .st{font:600 17px var(--serif);letter-spacing:-.3px;color:var(--c,var(--bone))}
.dec .why{color:var(--mute);margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dec .meta{color:var(--faint);font-size:10px;margin-top:3px}
.pend{margin-top:8px;padding:6px 8px;border:1px dashed var(--amber-d);color:var(--amber);display:flex;justify-content:space-between;align-items:center;gap:8px}
button{font:500 10px var(--mono);letter-spacing:.08em;text-transform:uppercase;background:var(--amber);color:var(--ink);border:0;border-radius:2px;padding:4px 9px;cursor:pointer}
.feed{margin-top:8px;display:grid;overflow:auto;max-height:calc(100% - 22px);scrollbar-width:thin;scrollbar-color:var(--rule2) transparent}
.feed::-webkit-scrollbar{width:6px}.feed::-webkit-scrollbar-track{background:transparent}.feed::-webkit-scrollbar-thumb{background:var(--rule2);border-radius:3px}
.fi{display:grid;grid-template-columns:34px 58px 1fr auto;gap:8px;padding:4px 0;border-top:1px solid var(--rule);align-items:baseline}
.fi .t{color:var(--faint)}.fi .p{color:var(--bone)}.fi .x{color:var(--mute);text-align:right;font-size:10px}
.pos{color:var(--amber)}.neg{color:var(--sky)}
.foot{display:flex;gap:18px;align-items:center;color:var(--faint);font-size:10px;border-top:1px solid var(--rule);padding-top:8px;flex-wrap:wrap}
.foot code{color:var(--bone);background:rgba(255,255,255,.03);border:1px solid var(--rule);padding:3px 8px;border-radius:2px}
.foot .sp{margin-left:auto}
@media (max-width:1100px){.app{height:auto}.grid{grid-template-columns:1fr 1fr;grid-template-rows:auto}}
@media (max-width:700px){
 .app{padding:12px 14px;height:auto}.grid{grid-template-columns:minmax(0,1fr)}.k{flex-wrap:wrap}
 .mast{flex-wrap:wrap}.nav{margin-left:0;justify-content:flex-start;gap:16px}.dek{display:none}
 .card{min-height:0} .note,.split2{margin-top:10px} .big{font-size:52px}.rate{font-size:60px}.feed{max-height:260px}
 .foot code{display:block;overflow-x:auto;white-space:nowrap;max-width:100%}.foot .sp{margin-left:0}
}
@media (prefers-reduced-motion:reduce){*{animation:none!important}#splash{transition:none}.card{opacity:1;transform:none}.coin .s,.coin .ring{stroke-dashoffset:0!important}.coin .top{transform:translate(-28px,0)}.coin .bot{transform:translate(28px,0)}}
</style></head><body><div id="splash">${mark("s", "intro", 132)}<p>reading Hedera</p></div><div class="app">
<header class="mast">
 <a class="brand" href="/dashboard" aria-label="Spread">${mark("h", "idle")}<span>spread</span></a>
 <i class="q dekq" tabindex="0" role="note" aria-label="About Spread" data-tip="Signed price gaps between SaucerSwap (Hedera) and Uniswap, sold to agents over x402. Every sale, outcome and decision is public on HCS.">i</i>
 <nav class="nav" id="nav"><span class="live" id="live">live</span></nav>
</header>
<main class="grid">
 <section class="card" id="m0"></section>
 <section class="card" id="m1"></section>
 <section class="card" id="rec"></section>
 <section class="card" id="rev"></section>
 <section class="card" id="agent"></section>
 <section class="card" id="feedc"></section>
</main>
<footer class="foot">
 <span>buy a signal</span><code id="cmd">npm run buy -- https://spread-agent.vercel.app/signal/divergence</code><button class="copy" onclick="navigator.clipboard.writeText($('cmd').textContent).then(()=>{this.textContent='copied';setTimeout(()=>this.textContent='copy',1500)})">copy</button>
 <span class="sp" id="topics"></span>
</footer></div>
<script>
const $=(id)=>document.getElementById(id);
// One floating tooltip, placed against the window so no card can clip it.
const tt=document.createElement("div");tt.id="tt";tt.setAttribute("role","tooltip");document.body.appendChild(tt);
const showTip=(q)=>{tt.textContent=q.dataset.tip;tt.classList.add("on");const r=q.getBoundingClientRect(),w=tt.offsetWidth,h=tt.offsetHeight;
 const x=Math.min(Math.max(8,r.left-6),innerWidth-w-8);let y=r.bottom+6;if(y+h>innerHeight-8)y=Math.max(8,r.top-h-6);tt.style.left=x+"px";tt.style.top=y+"px"};
const tipOf=(e)=>e.target&&e.target.closest?e.target.closest(".q"):null;
document.addEventListener("mouseover",(e)=>{const q=tipOf(e);q?showTip(q):document.activeElement&&document.activeElement.classList.contains("q")||tt.classList.remove("on")});
document.addEventListener("focusin",(e)=>{const q=tipOf(e);if(q)showTip(q)});
document.addEventListener("focusout",()=>tt.classList.remove("on"));
addEventListener("scroll",()=>tt.classList.remove("on"),true);
const esc=(s)=>String(s??"").replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const ago=(t)=>{if(!t)return"";const s=(Date.now()-Date.parse(t))/1000;return s<90?Math.round(s)+"s":s<5400?Math.round(s/60)+"m":s<129600?Math.round(s/3600)+"h":Math.round(s/86400)+"d"};
const fmt=(n,d=2)=>n==null||isNaN(n)?"–":Number(n).toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
let NET="testnet",fetchedAt=0;
const hs=(p)=>"https://hashscan.io/"+NET+"/"+p;
const tx=(t,label)=>{if(!t)return"";t=String(t);const url=t.startsWith("0x")?"https://sepolia.etherscan.io/tx/"+t:hs("transaction/"+t.replace("@","-").replace(/\\.(\\d+)$/,"-$1"));return '<a target="_blank" rel="noopener" href="'+esc(url)+'">'+(label||"tx ↗")+"</a>"};
const REG={calm:"var(--mint)",normal:"var(--sky)",stressed:"var(--red)"};
const STC={executed:"var(--mint)",hold:"var(--sky)","needs-approval":"var(--amber)",blocked:"var(--red)",failed:"var(--red)",skipped:"var(--mute)"};

const tip=(t)=>'<i class="q" tabindex="0" role="note" aria-label="'+t+'" data-tip="'+t+'">?</i>';
function market(m){
 const g=m.gap,r=m.regime;
 if(!g)return '<div class="k">'+esc(m.pair)+'</div><p class="empty" style="margin-top:30px">No signal sold for '+esc(m.pair)+" yet.</p>";
 const go=Math.abs(g.bps)>g.costBps;
 const span=Math.max(Math.abs(g.bps)*1.35,g.costBps*1.7,25);
 const x=(b)=>((b+span)/(2*span))*100;
 const lo=Math.min(0,g.bps),hi=Math.max(0,g.bps);
 return '<div class="k"><span>'+esc(m.pair)+' · SaucerSwap vs Uniswap'+tip("The price gap between the two exchanges, in basis points (1 bp = 0.01%). It is only worth trading when it is wider than the hatched fee band. Regime is how volatile the last 2 hours were.")+'</span><span>last sold <b>'+ago(g.at)+'</b> ago</span></div>'+
 '<div class="big">'+(g.bps>0?"+":"")+fmt(g.bps,1)+'<small>bps</small></div>'+
 '<span class="verdict '+(go?"v-go":"v-no")+'">'+(go?"beats fees · tradeable":"inside fee band")+"</span>"+
 '<div class="gauge"><div class="rail"></div>'+
  '<div class="band" style="left:'+x(-g.costBps)+'%;width:'+(x(g.costBps)-x(-g.costBps))+'%" title="round-trip fees ±'+g.costBps+' bps"></div>'+
  '<div class="gapfill '+(go?"":"dim")+'" style="left:'+x(lo)+'%;width:'+(x(hi)-x(lo))+'%"></div>'+
  '<div class="mark" style="left:'+x(0)+'%"><span'+(g.bps>0?' style="left:auto;right:5px"':"")+'>Uniswap $'+fmt(g.uniswap,0)+"</span></div>"+
  '<div class="mark s" style="left:'+x(g.bps)+'%"><span'+(g.bps<0?' style="left:auto;right:5px"':"")+'>SaucerSwap $'+fmt(g.saucerswap,0)+"</span></div>"+
 '</div><div class="ticks"><span>−'+Math.round(span)+'</span><span>fees ±'+g.costBps+' bps</span><span>+'+Math.round(span)+"</span></div>"+
 '<div class="mk-foot"><span>regime '+(r?'<b class="reg" style="--c:'+(REG[r.regime]||"var(--faint)")+'">'+esc(r.regime)+"</b>"+(r.vol!=null?" · "+fmt(r.vol,0)+"% vol":"")+' <span style="color:var(--faint)">('+ago(r.at)+")</span>":'<b style="color:var(--faint)">not measured yet</b>')+
 '</span><span>'+(g.pHit!=null?'pHit <b>'+fmt(g.pHit,2)+'</b>':'confidence <b>'+(g.confidence!=null?fmt(g.confidence,2):"–")+"</b>")+"</span></div>"+
 (g.net1k!=null?'<div class="mk-net"><span title="What a round trip would actually return after price impact, pool fees and gas on both chains, from live Uniswap Trading API and SaucerSwap quotes. Bridging not included.">net edge $1k <b class="'+(g.net1k>0?"pos":"neg")+'">'+(g.net1k>0?"+":"")+fmt(g.net1k,1)+'</b> · $10k <b class="'+(g.net10k>0?"pos":"neg")+'">'+(g.net10k>0?"+":"")+fmt(g.net10k,1)+' bps</b></span>'+(g.id?'<a target="_blank" rel="noopener" href="/signal/'+esc(g.id)+'">verify ↗</a>':"")+"</div>":"");
}

function record(d){
 const S=d.score,o=d.outcomes;
 const dots=o.slice().reverse().map((x)=>'<span class="dot '+(!x.counted?"x":x.hit?"h":"m")+'" title="'+esc(x.pair)+" · "+(x.counted?(x.hit?"hit":"miss"):"below fees, not counted")+(x.closedPct!=null?" · "+x.closedPct+"% closed":"")+'"></span>').join("");
 return '<div class="k"><span>Track record · HCS outcomes'+tip("Every signal sold is checked again 15 minutes later. A hit means the gap closed by at least half. Gaps smaller than the fees are not counted.")+'</span><a target="_blank" rel="noopener" href="'+hs("topic/"+d.agent.topics.outcomes)+'">topic ↗</a></div>'+
 (S.scored?'<div class="rate">'+fmt(S.hitRate,0)+'<small>% hit rate</small></div>':'<div class="rate" style="color:var(--faint)">–</div><p class="empty">No tradeable signal has been scored yet.</p>')+
 '<div class="dots">'+dots+"</div>"+
 '<div class="legend"><span><i style="background:var(--mint)"></i>closed ≥50% in 15 min</span><span><i style="background:var(--red)"></i>miss</span><span><i style="border:1px solid var(--rule2)"></i>below fees</span></div>'+
 '<p class="note">'+S.hits+" hit"+(S.hits===1?"":"s")+" of "+S.scored+" scored"+(S.byScorer?" (v2 net-edge rule: "+S.byScorer.v2.hits+"/"+S.byScorer.v2.scored+")":"")+" · "+S.excluded+" below-fee gaps not counted"+(d.refunds&&d.refunds.on?" · refunds "+d.refunds.count+" ("+fmt(d.refunds.hbar,2)+" HBAR)":"")+"</p>";
}

function revenue(d){
 const R=d.revenue,tot=R.outside.hbar+R.internal.hbar+R.reciprocal.hbar||1;
 const seg=(v,c)=>v.hbar?'<div style="width:'+(v.hbar/tot*100)+'%;background:'+c+'"></div>':"";
 const row=(c,label,v)=>'<div class="row"><i style="background:'+c+'"></i><span>'+label+'</span><span>'+v.count+" sale"+(v.count===1?"":"s")+"</span><b>"+fmt(v.hbar,2)+" ℏ</b></div>";
 const B=d.balances,E=d.expenses;
 return '<div class="k"><span>Revenue · HCS ledger'+tip("Every x402 payment is logged on Hedera's consensus service (HCS). Outside means real buyers; internal means our own test wallets; barter means teams we also buy from.")+'</span><a target="_blank" rel="noopener" href="'+hs("topic/"+d.agent.topics.ledger)+'">ledger ↗</a></div>'+
 '<div class="rev-big">'+R.outside.buyers+' <span style="font:500 13px var(--mono);letter-spacing:0;margin-left:6px;color:var(--mute)">outside buyer'+(R.outside.buyers===1?"":"s")+"</span></div>"+
 '<div class="bar">'+seg(R.outside,"var(--amber)")+seg(R.reciprocal,"var(--sky)")+seg(R.internal,"var(--rule2)")+"</div>"+
 '<div class="rows">'+row("var(--amber)","outside",R.outside)+row("var(--sky)","barter (reciprocal)",R.reciprocal)+row("var(--rule2)","internal (our test wallets)",R.internal)+"</div>"+
 '<div class="split2"><div class="mini"><div class="k">paid out</div><div class="v">$'+fmt(E.usd,3)+'</div><div class="s">'+E.count+" LLM call"+(E.count===1?"":"s")+" to Rhizo "+(E.last?tx(E.last.tx):"")+"</div></div>"+
 '<div class="mini"><div class="k">balance</div><div class="v">'+(B.hbar!=null?fmt(B.hbar,1)+" ℏ":"–")+'</div><div class="s">'+(B.usdc!=null?fmt(B.usdc,3)+" USDC · ":"")+'<a target="_blank" rel="noopener" href="'+hs("account/"+d.agent.account)+'">account ↗</a></div></div></div>';
}

function agent(d){
 const t=d.trade,tr=d.treasury;
 const tc=t?(STC[t.status]||"var(--bone)"):"var(--faint)";
 const tradeH=t?'<div class="dec" style="--c:'+tc+'"><div class="st">'+esc(t.status)+(t.pair?' <span style="font:11px var(--mono);color:var(--mute)">'+esc(t.pair)+"</span>":"")+'</div><div class="why">'+esc(t.reason)+'</div><div class="meta">'+ago(t.at)+" ago "+tx(t.tx)+"</div></div>":'<p class="empty" style="margin-top:10px">The trader hasn\\'t made a decision yet.</p>';
 const trH=tr?'<div class="dec" style="--c:'+(STC[tr.action]||"var(--mint)")+'"><div class="st">'+esc(tr.action)+' <span style="font:11px var(--mono);color:var(--mute)">'+fmt(Number(tr.ethBefore),4)+" ETH · "+fmt(Number(tr.usdcBefore),0)+' USDC</span></div><div class="why">'+esc(tr.reason)+'</div><div class="meta">'+ago(tr.at)+" ago "+tx(tr.tx)+"</div></div>":'<p class="empty">No treasury check yet.</p>';
 const pend=d.pending.map((p)=>'<div class="pend"><span>'+esc(p.side)+" "+esc(p.sizeHbar)+" ℏ · "+esc(p.pair)+" · edge "+esc(p.edgeBps)+' bps</span><button onclick="approve(\\''+esc(p.approvalId)+'\\')">approve</button></div>').join("");
 return '<div class="k"><span>The agent · decisions on HCS'+tip("Spread trades and rebalances its own treasury. Every decision is published with its reason, including the trades it chose to skip.")+'</span><a target="_blank" rel="noopener" href="'+hs("topic/"+d.agent.topics.decisions)+'">topic ↗</a></div>'+
 '<div class="k" style="margin-top:8px"><span>trader · SaucerSwap testnet</span><a href="/trader" target="_blank">rules ↗</a></div>'+tradeH+pend+
 '<div class="k" style="margin-top:12px"><span>treasury · Uniswap, Sepolia</span></div>'+trH;
}

function feed(d){
 const items=d.feed.map((s)=>{let v;
  if(s.gapBps!=null)v='<span class="'+(s.gapBps>0?"pos":"neg")+'">'+(s.gapBps>0?"+":"")+fmt(s.gapBps,1)+' bps</span> <span style="color:var(--faint)">vs oracle</span>';
  else if(s.product==="regime")v='<span class="reg" style="--c:'+(REG[s.regime]||"var(--faint)")+'">'+esc(s.regime)+"</span> "+fmt(s.annualVolPct,0)+"% vol";
  else v='<span class="'+(s.divergenceBps>0?"pos":"neg")+'">'+(s.divergenceBps>0?"+":"")+fmt(s.divergenceBps,1)+" bps</span>"+(s.costBps!=null?' <span style="color:var(--faint)">/ '+s.costBps+"</span>":"");
  return '<div class="fi"><span class="t">'+ago(s.at)+'</span><span class="p">'+esc(s.pair)+"</span><span>"+v+'</span><span class="x">'+esc(s.kind==="trial"?"trial":s.product||"divergence")+"</span></div>"}).join("");
 return '<div class="k"><span>Signals sold'+tip("The most recent paid calls, newest first. Open the topic to check each one on HashScan.")+'</span><a target="_blank" rel="noopener" href="'+hs("topic/"+d.agent.topics.signals)+'">topic ↗</a></div>'+
 (items?'<div class="feed">'+items+"</div>":'<p class="empty" style="margin-top:10px">Nothing sold yet.</p>');
}

async function approve(id){const t=sessionStorage.tok||prompt("Approval token");if(!t)return;sessionStorage.tok=t;
 const r=await fetch("/trader/approve/"+id,{method:"POST",headers:{"x-approval-token":t}});const j=await r.json();
 if(r.status===401)delete sessionStorage.tok;alert(j.status?j.status+": "+j.reason:(j.error||r.status));load()}

async function load(){
 const d=await (await fetch("/dashboard/data")).json();NET=d.agent.network;fetchedAt=Date.now();
 $("nav").innerHTML='<span class="live" id="live">live</span>'+
  '<a target="_blank" rel="noopener" href="'+hs("account/"+d.agent.account)+'">'+esc(d.agent.account)+"</a>"+
  '<a target="_blank" rel="noopener" href="https://sepolia.app.ens.domains/'+esc(d.agent.ens)+'">'+esc(d.agent.ens)+"</a>"+
  '<a target="_blank" href="/.well-known/agent-registration.json">ERC-8004 #'+d.agent.erc8004+"</a>"+
  '<a href="/docs">docs</a>'+
  '<a class="gh" target="_blank" rel="noopener" href="https://github.com/Boblee24/Spread" aria-label="GitHub" title="GitHub"><svg viewBox="0 0 16 16" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg></a>';
 $("m0").innerHTML=market(d.markets[0]);$("m1").innerHTML=market(d.markets[1]);
 $("rec").innerHTML=record(d);$("rev").innerHTML=revenue(d);$("agent").innerHTML=agent(d);$("feedc").innerHTML=feed(d);
 $("topics").innerHTML="hedera "+esc(d.agent.network)+" · ens "+(d.ens["updated-at"]?"updated "+ago(d.ens["updated-at"])+" ago":"–");
}
setInterval(()=>{const l=$("live");if(l&&fetchedAt)l.textContent="live · "+ago(new Date(fetchedAt).toISOString())},1000);
const introDone=new Promise((r)=>setTimeout(r,matchMedia("(prefers-reduced-motion:reduce)").matches?0:2000));
Promise.allSettled([load(),introDone]).then(()=>document.body.classList.add("ready"));setInterval(()=>load().catch(console.error),30000);
</script></body></html>`;
