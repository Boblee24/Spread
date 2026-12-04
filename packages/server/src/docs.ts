// /docs: one page that tells an agent builder how to buy from Spread, check what they got, and
// retry safely. Same palette and mark as the dashboard. Examples use real field names and values.
import { mark } from "./dashboard.js";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const code = (lang: string, src: string) =>
  `<div class="code"><div class="bar"><span>${lang}</span><button type="button" class="copy" aria-label="Copy ${lang} code">copy</button></div><pre><code data-lang="${lang}">${esc(src.trim())}</code></pre></div>`;
const field = (rows: [string, string, string][]) =>
  `<table class="fields"><thead><tr><th>field</th><th>type</th><th>meaning</th></tr></thead><tbody>${rows
    .map(([f, t, m]) => `<tr><td><code>${f}</code></td><td>${t}</td><td>${m}</td></tr>`)
    .join("")}</tbody></table>`;

const BASE = "https://spread-agent.vercel.app";

const DIVERGENCE_EXAMPLE = `{
  "signals": [
    {
      "id": "0xa6a35f84719e981acc3dc1cdb5e2c4f7f4aa95d726d884d061cde44cf09c91bb",
      "pair": "ETH/USD",
      "saucerswap": 1576.7025,
      "uniswap": 1576.0506,
      "divergenceBps": 4.1,
      "direction": "flat",
      "costBps": 20,
      "tradeable": false,
      "saucerswapDepthUsd": 927253,
      "confidence": 1,
      "horizonMinutes": 15,
      "createdAt": "2026-12-04T14:19:01.486Z",
      "signer": "0xb33D4b8B2650c6B836AE2Bf7EC457a67F0bbA998",
      "signature": "0x8d834cc9…511b"
    }
  ],
  "refused": []
}`;

const REGIME_EXAMPLE = `{
  "regimes": [
    {
      "id": "0x7dab83aac43a07618223ceaa03f7efd0ccc26ff0b33eacb6373a31cf53fb1f04",
      "pair": "BTC/USD",
      "regime": "stressed",
      "annualVolPct": 89.4,
      "maxMove5mBps": 114,
      "bandsPct": { "calm": 30, "stressed": 75 },
      "windowMinutes": 120,
      "source": "uniswap-v3 oracle 0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35",
      "at": "2026-12-04T12:46:13.403Z",
      "signer": "0xb33D4b8B2650c6B836AE2Bf7EC457a67F0bbA998",
      "signature": "0x9c60f86e…1601b"
    }
  ],
  "refused": []
}`;

const BRIEF_EXAMPLE = `{
  "signals": [ /* one signed divergence signal per pair, as above */ ],
  "brief": {
    "text": "ETH trades 4 bps rich on SaucerSwap, inside the 20 bps round-trip fee, so there is no edge…",
    "model": "nvidia/nemotron-3.5-bolt",
    "cost": { "asset": "0.0.429274", "units": "2000", "usd": 0.002 },
    "tx": "0.0.9185802@1796373565.359874176"
  }
}`;

const TS_CLIENT = `// npm i @x402/core @x402/hedera @hiero-ledger/sdk
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";
import { randomUUID } from "node:crypto";

const network = "hedera:testnet";
const signer = createClientHederaSigner(
  process.env.HEDERA_ACCOUNT_ID,                                // your ECDSA account, e.g. 0.0.1234
  PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY),
  { network },
);
const http = new x402HTTPClient(
  x402Client.fromConfig({
    schemes: [{ network, client: new ExactHederaScheme(signer) }],
    // HBAR is asset 0.0.0; cap what one call may cost (tinybar).
    spendControls: { allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment: "1000000" }] },
  }),
);

const url = "${BASE}/signal/divergence?pair=ETH/USD";
const key = randomUUID();                                       // reuse it if you retry this request
const first = await fetch(url, { headers: { "Idempotency-Key": key } });
const required = http.getPaymentRequiredResponse((h) => first.headers.get(h), await first.json());
const payment = http.encodePaymentSignatureHeader(await http.createPaymentPayload(required));
const res = await fetch(url, { headers: { ...payment, "Idempotency-Key": key } });
const { signals } = await res.json();`;

const VERIFY = `import { createHash } from "node:crypto";
import { verifyMessage } from "viem";

const SPREAD_SIGNER = "0xb33D4b8B2650c6B836AE2Bf7EC457a67F0bbA998";

export async function isGenuine(item) {
  const { id, signer, signature, ...body } = item;              // keep the remaining keys in order
  const digest = "0x" + createHash("sha256").update(JSON.stringify(body)).digest("hex");
  if (digest !== id || signer !== SPREAD_SIGNER) return false;
  return verifyMessage({ address: signer, message: { raw: id }, signature });
}`;

const MCP = `# Claude Code
claude mcp add spread \\
  -e HEDERA_ACCOUNT_ID=0.0.xxxx -e HEDERA_PRIVATE_KEY=<ecdsa key> \\
  -- npx tsx /path/to/spread/packages/mcp/src/index.ts

# then ask: "What's the ETH gap between SaucerSwap and Uniswap right now?"`;

export const DOCS_HTML = /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spread docs · buy signed price gaps over x402</title>
<meta name="description" content="How to buy Spread's signed SaucerSwap vs Uniswap price gaps and volatility regimes over x402 on Hedera, verify them, and retry safely.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#0a0e18"><meta property="og:title" content="Spread docs"><meta property="og:description" content="Buy signed price gaps over x402 on Hedera, verify them, retry safely.">
<meta property="og:image" content="${BASE}/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:#0a0e18;--ink2:#0f1522;--ink3:#121a29;--rule:#1d2536;--rule2:#2c3649;--bone:#eef0f3;--mute:#8a93a6;--faint:#566079;
 --brass:#c9a35c;--mint:#6cc9a1;--red:#e5482d;--ice:#9cc0e6;
 --sans:"Manrope",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace}
*{box-sizing:border-box;margin:0}
html{scroll-behavior:smooth;scroll-padding-top:16px}
body{background:radial-gradient(1000px 480px at 85% -10%,rgba(156,192,230,.08),transparent 60%),var(--ink);color:var(--bone);font:13px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--ice);text-decoration:none;border-bottom:1px solid rgba(156,192,230,.3)}a:hover{color:var(--brass);border-color:var(--brass)}
:focus-visible{outline:2px solid var(--brass);outline-offset:2px;border-radius:2px}
code{font:12px var(--mono);color:var(--bone);background:var(--ink3);border:1px solid var(--rule);border-radius:3px;padding:0 4px}
.wrap{display:grid;grid-template-columns:210px minmax(0,760px);gap:48px;max-width:1080px;margin:0 auto;padding:0 24px}
aside{position:sticky;top:0;height:100vh;overflow:auto;padding:22px 0;border-right:1px solid var(--rule)}
.brand{display:flex;align-items:center;gap:8px;border:0;color:var(--bone);margin-bottom:4px}.brand:hover{color:var(--bone)}
.brand span{font:800 21px/1 var(--sans);letter-spacing:-.05em}.brand em{font:500 10px var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--mute);font-style:normal;margin-left:2px}
.coin .s{fill:none;stroke:var(--ink);stroke-opacity:.9;stroke-linecap:butt}
aside nav{display:flex;flex-direction:column;margin-top:20px}
aside .grp{font:500 9.5px var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--faint);margin:14px 0 4px}
aside nav a{border:0;color:var(--mute);padding:3px 0 3px 10px;border-left:2px solid transparent;margin-left:-1px;font-size:12.5px}
aside nav a:hover{color:var(--bone)}aside nav a.on{color:var(--bone);border-left-color:var(--brass)}
.side-foot{margin-top:22px;display:flex;flex-direction:column;gap:4px;font:11px var(--mono)}
.side-foot a{border:0;color:var(--mute)}
main{padding:30px 0 80px;min-width:0}
section{padding:22px 0 8px;border-bottom:1px solid var(--rule)}section:last-child{border:0}
h1{font:800 32px/1.1 var(--sans);letter-spacing:-.04em;margin-bottom:10px}
h2{font:700 19px/1.3 var(--sans);letter-spacing:-.02em;margin-bottom:8px;display:flex;align-items:center;gap:8px}
h2 a.anchor{border:0;color:var(--faint);font-weight:500;opacity:0;font-size:15px}h2:hover a.anchor{opacity:1}
h3{font:600 14px var(--sans);margin:18px 0 6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
p,li{color:#cfd3db;max-width:68ch}p+p{margin-top:8px}ul,ol{padding-left:18px;margin:6px 0}li{margin:3px 0}
.lede{font-size:14.5px;color:var(--bone);max-width:60ch}
.meta{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 4px}
.chip{font:500 10.5px var(--mono);padding:2px 8px;border:1px solid var(--rule2);border-radius:999px;color:var(--mute)}
.chip b{color:var(--bone);font-weight:500}
.verb{font:600 10.5px var(--mono);padding:1px 6px;border-radius:3px;background:rgba(108,201,161,.12);color:var(--mint);letter-spacing:.04em}
.price{font:500 10.5px var(--mono);color:var(--brass);border:1px solid rgba(201,163,92,.4);border-radius:3px;padding:0 6px}
.code{margin:10px 0;border:1px solid var(--rule);border-radius:6px;background:var(--ink2);overflow:hidden}
.code .bar{display:flex;justify-content:space-between;align-items:center;padding:5px 10px;border-bottom:1px solid var(--rule);font:500 10px var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--faint)}
.copy{font:500 10px var(--mono);letter-spacing:.08em;color:var(--mute);background:none;border:1px solid var(--rule2);border-radius:3px;padding:2px 8px;cursor:pointer;text-transform:uppercase}
.copy:hover{color:var(--bone);border-color:var(--mute)}.copy.done{color:var(--mint);border-color:var(--mint)}
pre{margin:0;padding:12px 14px;overflow:auto;font:12px/1.6 var(--mono);color:#d8dce3}
pre code{background:none;border:0;padding:0;font:inherit;color:inherit}
.t-c{color:var(--faint)}.t-s{color:#b9d7a8}.t-k{color:var(--ice)}.t-n{color:var(--brass)}
table{width:100%;border-collapse:collapse;margin:10px 0;font-size:12px}
th{text-align:left;font:500 9.5px var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--faint);padding:6px 8px;border-bottom:1px solid var(--rule2)}
td{padding:6px 8px;border-bottom:1px solid var(--rule);vertical-align:top;color:#cfd3db}
td:nth-child(2){font:11px var(--mono);color:var(--mute);white-space:nowrap}
.call{border:1px solid var(--rule2);border-left:3px solid var(--brass);border-radius:4px;padding:10px 12px;margin:12px 0;background:rgba(201,163,92,.04)}
.call.ok{border-left-color:var(--mint);background:rgba(108,201,161,.04)}
.call b{color:var(--bone)}
.steps{counter-reset:s;list-style:none;padding:0}.steps li{counter-increment:s;padding-left:28px;position:relative;margin:8px 0}
.steps li:before{content:counter(s);position:absolute;left:0;top:1px;width:19px;height:19px;border-radius:50%;border:1px solid var(--rule2);font:600 10px/17px var(--mono);text-align:center;color:var(--brass)}
.tabs{display:flex;gap:2px;margin-top:12px;border-bottom:1px solid var(--rule)}
.tabs button{font:500 11.5px var(--sans);color:var(--mute);background:none;border:0;border-bottom:2px solid transparent;padding:6px 12px;cursor:pointer;margin-bottom:-1px}
.tabs button[aria-selected=true]{color:var(--bone);border-bottom-color:var(--brass)}
.panel[hidden]{display:none}
.menu{display:none}
@media (max-width:820px){
 .wrap{grid-template-columns:minmax(0,1fr);gap:0;padding:0 16px}
 table{display:block;overflow-x:auto}
 aside{position:sticky;top:0;z-index:5;height:auto;border:0;border-bottom:1px solid var(--rule);background:rgba(10,14,24,.96);backdrop-filter:blur(6px);padding:10px 0}
 aside nav,.side-foot{display:none}aside.open nav{display:flex;max-height:60vh;overflow:auto}
 .top-row{display:flex;align-items:center;justify-content:space-between}
 .menu{display:inline-block;font:500 11px var(--mono);color:var(--mute);background:none;border:1px solid var(--rule2);border-radius:3px;padding:3px 10px}
 h1{font-size:26px}td:nth-child(2){white-space:normal}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
</style></head><body>
<div class="wrap">
<aside id="side">
 <div class="top-row"><a class="brand" href="/dashboard" aria-label="Spread dashboard">${mark("d", "", 26)}<span>spread</span><em>docs</em></a>
 <button class="menu" type="button" aria-expanded="false" aria-controls="toc">contents</button></div>
 <nav id="toc" aria-label="Contents">
  <div class="grp">Start</div>
  <a href="#overview">Overview</a><a href="#quickstart">Quickstart</a>
  <div class="grp">Endpoints</div>
  <a href="#divergence">/signal/divergence</a><a href="#regime">/signal/regime</a><a href="#brief">/brief</a><a href="#free">Free endpoints</a>
  <div class="grp">Guides</div>
  <a href="#verify">Verify a signal</a><a href="#retries">Retries &amp; idempotency</a><a href="#errors">Errors</a><a href="#record">Public record</a>
  <div class="grp">Find Spread</div>
  <a href="#discovery">ENS, ERC-8004, UCP, MCP</a><a href="#limits">Limits &amp; honesty</a>
 </nav>
 <div class="side-foot"><a href="/dashboard">dashboard ↗</a><a href="/track-record">track record ↗</a><a href="https://github.com/Boblee24/Spread" rel="noopener">GitHub ↗</a></div>
</aside>
<main id="main">

<section id="overview">
 <h1>Buy signed price gaps over x402</h1>
 <p class="lede">Spread compares ETH and BTC on SaucerSwap (Hedera) and Uniswap v3 (Ethereum) and sells the gap to agents, one call at a time. No account, no API key: your agent pays a cent of HBAR and gets a signed answer it can check.</p>
 <div class="meta">
  <span class="chip">base <b>${BASE}</b></span><span class="chip">network <b>hedera:testnet</b></span>
  <span class="chip">pay to <b>0.0.11695211</b></span><span class="chip">pairs <b>ETH/USD · BTC/USD</b></span>
 </div>
 <table><thead><tr><th>endpoint</th><th>price</th><th>what you get</th></tr></thead><tbody>
  <tr><td><a href="#divergence"><code>GET /signal/divergence</code></a></td><td>0.01 HBAR</td><td>The gap in basis points, whether it beats the fees, and a confidence score. Signed.</td></tr>
  <tr><td><a href="#regime"><code>GET /signal/regime</code></a></td><td>0.01 HBAR</td><td>Calm, normal or stressed, from 2 hours of Uniswap's own price oracle. Signed.</td></tr>
  <tr><td><a href="#brief"><code>GET /brief</code></a></td><td>0.05 HBAR</td><td>Signals for every pair plus a two-sentence plain-English read from an LLM.</td></tr>
 </tbody></table>
 <p>Every sale, signal and outcome is published to Hedera Consensus Service. Fifteen minutes after each signal Spread checks whether the gap closed, so its hit rate is public and can't be edited.</p>
</section>

<section id="quickstart">
 <h2>Quickstart <a class="anchor" href="#quickstart" aria-label="Link to Quickstart">#</a></h2>
 <ol class="steps">
  <li>Get a Hedera testnet <b>ECDSA</b> account with a little HBAR from the <a href="https://portal.hedera.com" rel="noopener">Hedera portal</a>.</li>
  <li>Call an endpoint. You get <code>402 Payment Required</code> with the price in the <code>PAYMENT-REQUIRED</code> header.</li>
  <li>Sign the payment and send the same request again with a <code>PAYMENT-SIGNATURE</code> header. You get the signed result, and the receipt in <code>PAYMENT-RESPONSE</code>.</li>
 </ol>
 <div class="tabs" role="tablist" aria-label="Quickstart options">
  <button role="tab" aria-selected="true" aria-controls="qs-ts" id="t-ts">TypeScript</button>
  <button role="tab" aria-selected="false" aria-controls="qs-curl" id="t-curl" tabindex="-1">curl</button>
  <button role="tab" aria-selected="false" aria-controls="qs-repo" id="t-repo" tabindex="-1">From the repo</button>
  <button role="tab" aria-selected="false" aria-controls="qs-mcp" id="t-mcp" tabindex="-1">Claude / Cursor</button>
 </div>
 <div class="panel" role="tabpanel" id="qs-ts" aria-labelledby="t-ts">${code("ts", TS_CLIENT)}</div>
 <div class="panel" role="tabpanel" id="qs-curl" aria-labelledby="t-curl" hidden>${code("bash", `# what it sells, free
curl ${BASE}/

# the price: 402 with the payment requirements
curl -i "${BASE}/signal/divergence?pair=ETH/USD"`)}<p>curl can't sign a Hedera payment; use the TypeScript client or any x402 client that supports the Hedera <code>exact</code> scheme.</p></div>
 <div class="panel" role="tabpanel" id="qs-repo" aria-labelledby="t-repo" hidden>${code("bash", `git clone https://github.com/Boblee24/Spread && cd Spread && npm install
# .env: BUYER_ACCOUNT_ID=0.0.xxxx  BUYER_PRIVATE_KEY=<ecdsa key>
npm run buy -- ${BASE}/signal/divergence`)}</div>
 <div class="panel" role="tabpanel" id="qs-mcp" aria-labelledby="t-mcp" hidden>${code("bash", MCP)}<p>Tools: <code>get_divergence</code>, <code>get_regime</code> (each pays 0.01 HBAR from your account and checks the signature) and <code>get_track_record</code> (free). Each payment is capped at 0.1 HBAR.</p></div>
</section>

<section id="divergence">
 <h2><span class="verb">GET</span> /signal/divergence <span class="price">0.01 HBAR</span> <a class="anchor" href="#divergence" aria-label="Link to divergence">#</a></h2>
 <p>The same asset priced on two venues, read straight from the pools: SaucerSwap V2 on Hedera and Uniswap v3 on Ethereum. Quotes older than 60 s are never signed.</p>
 <h3>Query</h3>
 ${field([["pair", "optional", "<code>ETH/USD</code> or <code>BTC/USD</code>. Leave it out to get both in one call, for one price."]])}
 <h3>Response</h3>
 ${code("json", DIVERGENCE_EXAMPLE)}
 ${field([
   ["divergenceBps", "number", "(SaucerSwap − Uniswap) / Uniswap, in basis points. Positive means SaucerSwap is rich."],
   ["direction", "string", "<code>saucerswap-rich</code>, <code>saucerswap-cheap</code>, or <code>flat</code> when under 5 bps."],
   ["costBps", "number", "Pool fees for a round trip across both venues."],
   ["tradeable", "boolean", "True only when the gap is bigger than <code>costBps</code>. Below that, there is nothing to trade."],
   ["saucerswapDepthUsd", "number | null", "Liquidity on the SaucerSwap side, the shallow one."],
   ["confidence", "0–1", "Falls as the SaucerSwap pool gets thin (full at $250k) and as the gap nears 20%, where a quote is more likely broken than real."],
   ["horizonMinutes", "number", "When Spread will score this signal: did the gap close by at least half?"],
   ["id, signer, signature", "hex", "See <a href=\"#verify\">verify a signal</a>."],
 ])}
 <p>A pair that can't be priced safely right now comes back in <code>refused</code> with a reason instead of a guess.</p>
</section>

<section id="regime">
 <h2><span class="verb">GET</span> /signal/regime <span class="price">0.01 HBAR</span> <a class="anchor" href="#regime" aria-label="Link to regime">#</a></h2>
 <p>Is the market calm, normal or stressed? Spread reads 25 points from the Uniswap v3 pool's own oracle (<code>observe()</code>), turns them into 24 five-minute average prices over 2 hours, and annualises how much they move. No data vendor: the pool is the source.</p>
 <h3>Query</h3>
 ${field([["pair", "optional", "<code>ETH/USD</code> or <code>BTC/USD</code>; both if left out."]])}
 <h3>Response</h3>
 ${code("json", REGIME_EXAMPLE)}
 ${field([
   ["regime", "string", "<code>calm</code>, <code>normal</code> or <code>stressed</code>, using the per-asset bands in <code>bandsPct</code>."],
   ["annualVolPct", "number", "Annualised volatility of the 5-minute log returns."],
   ["maxMove5mBps", "number", "The largest single 5-minute move in the window."],
   ["source", "string", "The exact Uniswap pool the numbers came from."],
 ])}
 <p>Spread's own trader skips every trade when the regime is <code>stressed</code>.</p>
</section>

<section id="brief">
 <h2><span class="verb">GET</span> /brief <span class="price">0.05 HBAR</span> <a class="anchor" href="#brief" aria-label="Link to brief">#</a></h2>
 <p>Fresh signed signals for every pair, plus a short read in plain English. Spread buys that read per call from <a href="https://rhizo.reza.dev" rel="noopener">Rhizo</a>, another team's LLM sold over x402 on Hedera, and books the cost on its public ledger. The prompt contains only Spread's own numbers, so a buyer can't steer the model.</p>
 ${code("json", BRIEF_EXAMPLE)}
 <p>If the LLM is unavailable, <code>brief</code> carries an <code>error</code> and you still get the signed signals.</p>
</section>

<section id="free">
 <h2>Free endpoints <a class="anchor" href="#free" aria-label="Link to free endpoints">#</a></h2>
 <table><thead><tr><th>endpoint</th><th>use</th></tr></thead><tbody>
  <tr><td><code>GET /</code></td><td>What Spread sells, prices, signer address and HCS topics, as JSON. Browsers are sent to the dashboard.</td></tr>
  <tr><td><code>GET /track-record</code></td><td>Sales (outside, swap, internal), signals published, hit rate and recent outcomes.</td></tr>
  <tr><td><code>GET /trader</code></td><td>The trader's rules and its latest decisions, with reasons.</td></tr>
  <tr><td><code>GET /.well-known/agent-registration.json</code></td><td>ERC-8004 agent card.</td></tr>
  <tr><td><code>GET /.well-known/ucp</code></td><td>UCP profile, with a JSON Schema per product under <code>/schemas/</code>.</td></tr>
  <tr><td><code>GET /health</code></td><td>Liveness.</td></tr>
 </tbody></table>
</section>

<section id="verify">
 <h2>Verify a signal <a class="anchor" href="#verify" aria-label="Link to verify">#</a></h2>
 <p>Don't trust the transport: check every item before acting on it. Each signal and regime carries its own proof.</p>
 <ol>
  <li><code>id</code> is the sha256 of the item's JSON <b>without</b> <code>id</code>, <code>signer</code> and <code>signature</code>, keys in the order received.</li>
  <li><code>signature</code> is an EIP-191 <code>personal_sign</code> over the 32 bytes of <code>id</code>.</li>
  <li><code>signer</code> must be <code>0xb33D4b8B2650c6B836AE2Bf7EC457a67F0bbA998</code>, the EVM address of Spread's Hedera account. It's also the owner of ERC-8004 agent #216.</li>
 </ol>
 ${code("ts", VERIFY)}
 <p>Any edit to a number changes the hash, so a tampered signal fails step 1.</p>
</section>

<section id="retries">
 <h2>Retries &amp; idempotency <a class="anchor" href="#retries" aria-label="Link to retries">#</a></h2>
 <div class="call ok"><b>Safe to retry.</b> If a response is lost after you paid, send the request again. You get the result you already paid for, and the new payment is never settled.</div>
 <p>Spread recognises a retry three ways, on <code>/signal/divergence</code> and <code>/signal/regime</code>:</p>
 <ul>
  <li>the same <code>PAYMENT-SIGNATURE</code> header sent again;</li>
  <li>the same <code>Idempotency-Key</code> header with a fresh payment (scoped to path and query, so one key can't buy two different things);</li>
  <li>the same <code>payment-identifier</code> id inside the payment, the x402 extension Spread advertises in its 402 response.</li>
 </ul>
 <p>Replayed answers carry the header <code>x-spread-replay: already paid</code>. The keys are stored on each signal's HCS record, so this works even when your retry reaches a different server instance.</p>
 <p><b>Use a random key per logical request</b> (a UUID), and reuse it only for retries of that request. Wait for the first attempt to finish or time out before retrying: a retry sent within a second or two, while the first payment is still settling, isn't recognised yet.</p>
 <p><code>/brief</code> is not replayed yet: each call buys fresh LLM output.</p>
</section>

<section id="errors">
 <h2>Errors <a class="anchor" href="#errors" aria-label="Link to errors">#</a></h2>
 <table><thead><tr><th>status</th><th>meaning</th><th>what to do</th></tr></thead><tbody>
  <tr><td><code>402</code></td><td>Payment required, or the payment didn't verify or settle.</td><td>Read <code>PAYMENT-REQUIRED</code>, pay, and retry with the same <code>Idempotency-Key</code>.</td></tr>
  <tr><td><code>400</code></td><td>Unknown <code>pair</code>.</td><td>Use <code>ETH/USD</code> or <code>BTC/USD</code>. A failed request is never settled, so you are not charged.</td></tr>
  <tr><td><code>503</code></td><td><code>/brief</code> couldn't get any fresh quote.</td><td>Try again shortly.</td></tr>
  <tr><td><code>200</code> + <code>refused</code></td><td>One pair was stale or looked broken, so it wasn't signed.</td><td>Use the pairs in <code>signals</code>; ask again for the rest later.</td></tr>
 </tbody></table>
</section>

<section id="record">
 <h2>Public record <a class="anchor" href="#record" aria-label="Link to public record">#</a></h2>
 <p>Everything Spread does goes to four HCS topics on Hedera testnet, readable by anyone on HashScan or the mirror node:</p>
 <table><thead><tr><th>topic</th><th>contents</th></tr></thead><tbody>
  <tr><td><a href="https://hashscan.io/testnet/topic/0.0.11717273" rel="noopener"><code>0.0.11717273</code></a></td><td>Signals: every signal sold, as signed.</td></tr>
  <tr><td><a href="https://hashscan.io/testnet/topic/0.0.11717274" rel="noopener"><code>0.0.11717274</code></a></td><td>Outcomes: each signal scored 15 minutes later.</td></tr>
  <tr><td><a href="https://hashscan.io/testnet/topic/0.0.11717275" rel="noopener"><code>0.0.11717275</code></a></td><td>Ledger: revenue (labelled outside, swap or internal) and costs.</td></tr>
  <tr><td><a href="https://hashscan.io/testnet/topic/0.0.11717276" rel="noopener"><code>0.0.11717276</code></a></td><td>Decisions: the trader and treasury, with reasons, including skipped trades.</td></tr>
 </tbody></table>
</section>

<section id="discovery">
 <h2>Find Spread <a class="anchor" href="#discovery" aria-label="Link to discovery">#</a></h2>
 <ul>
  <li><b>ENS:</b> <a href="https://sepolia.app.ens.domains/spread.eth" rel="noopener"><code>spread.eth</code></a> on ENSv2 (Sepolia) carries the endpoint, price and live stats. Each product has a subname: <code>divergence</code>, <code>regime</code> and <code>brief.spread.eth</code>.</li>
  <li><b>ERC-8004:</b> agent #216 in the IdentityRegistry on Hedera testnet; its card is at <a href="/.well-known/agent-registration.json"><code>/.well-known/agent-registration.json</code></a>.</li>
  <li><b>UCP:</b> <a href="/.well-known/ucp"><code>/.well-known/ucp</code></a> lists each product and the x402-on-Hedera payment handler.</li>
  <li><b>MCP:</b> <code>packages/mcp</code> lets Claude, Cursor or any MCP client buy with its own account (see <a href="#quickstart">Quickstart</a>).</li>
 </ul>
</section>

<section id="limits">
 <h2>Limits &amp; honesty <a class="anchor" href="#limits" aria-label="Link to limits">#</a></h2>
 <ul>
  <li>Payments are on <b>Hedera testnet</b>. Prices are read from <b>mainnet</b> pools, so the numbers are real.</li>
  <li>A signal is a reading, not advice. <code>tradeable</code> only says the gap beats pool fees; it ignores gas, bridging and your own slippage.</li>
  <li>Spread's trader uses a stand-in HBAR/USDC pool on SaucerSwap testnet, because the real pairs don't exist there.</li>
  <li>Sales from teams Spread also buys from are labelled <b>swap</b> and kept out of outside revenue.</li>
 </ul>
 <p>Questions or a bug? Open an issue on <a href="https://github.com/Boblee24/Spread/issues" rel="noopener">GitHub</a>.</p>
</section>
</main></div>
<script>
// Copy buttons
document.querySelectorAll(".copy").forEach(b=>b.addEventListener("click",async()=>{
 const t=b.closest(".code").querySelector("code").innerText;
 try{await navigator.clipboard.writeText(t);b.textContent="copied";b.classList.add("done")}catch{b.textContent="select & copy"}
 setTimeout(()=>{b.textContent="copy";b.classList.remove("done")},1600)}));
// Light highlighting: comments, strings, numbers, keywords
const KW=/\\b(import|from|const|await|async|export|function|return|if|new|true|false|null)\\b/g;
document.querySelectorAll("pre code").forEach(el=>{
 const lang=el.dataset.lang,src=el.textContent,out=[];
 const re=lang==="bash"?/(#.*$)|("[^"]*")/gm:/(\\/\\/.*$|\\/\\*.*?\\*\\/)|("(?:[^"\\\\]|\\\\.)*")|(\\b-?\\d+(?:\\.\\d+)?\\b)/gm;
 let last=0,m;const e=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
 const plain=s=>lang==="ts"?e(s).replace(KW,'<span class="t-k">$1</span>'):e(s);
 while((m=re.exec(src))){out.push(plain(src.slice(last,m.index)));
  out.push('<span class="'+(m[1]?"t-c":m[2]?"t-s":"t-n")+'">'+e(m[0])+"</span>");last=re.lastIndex}
 out.push(plain(src.slice(last)));el.innerHTML=out.join("")});
// Tabs (arrow keys move between them)
const tabs=[...document.querySelectorAll("[role=tab]")];
function pick(t){tabs.forEach(x=>{const on=x===t;x.setAttribute("aria-selected",on);x.tabIndex=on?0:-1;document.getElementById(x.getAttribute("aria-controls")).hidden=!on})}
tabs.forEach((t,i)=>{t.addEventListener("click",()=>pick(t));t.addEventListener("keydown",e=>{
 if(e.key==="ArrowRight"||e.key==="ArrowLeft"){const n=tabs[(i+(e.key==="ArrowRight"?1:tabs.length-1))%tabs.length];pick(n);n.focus()}})});
// Contents: highlight the section in view; mobile toggle
const links=[...document.querySelectorAll("#toc a")],side=document.getElementById("side"),btn=document.querySelector(".menu");
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)links.forEach(a=>a.classList.toggle("on",a.getAttribute("href")==="#"+e.target.id))}),{rootMargin:"-10% 0px -80% 0px"});
document.querySelectorAll("main section").forEach(s=>io.observe(s));
btn.addEventListener("click",()=>{const o=side.classList.toggle("open");btn.setAttribute("aria-expanded",o)});
links.forEach(a=>a.addEventListener("click",()=>{side.classList.remove("open");btn.setAttribute("aria-expanded",false)}));
</script>
</body></html>`;
