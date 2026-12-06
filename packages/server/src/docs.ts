// /docs: multi-page docs for agent builders (how to buy, check what you got, retry safely).
// Layout follows the usual docs pattern: top bar, section nav on the left, "On this page" on the
// right, one topic per page, prev/next at the bottom, Ctrl K search. Same palette and mark as the dashboard.
import { mark } from "./dashboard.js";

const BASE = "https://spread-agent.vercel.app";
const REPO = "https://github.com/Boblee24/Spread";
const SIGNER = "0xb33D4b8B2650c6B836AE2Bf7EC457a67F0bbA998";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slugify = (s: string) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/&amp;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Building blocks
const code = (label: string, lang: string, src: string) =>
  `<div class="code"><div class="code-h"><span>${label}</span><button type="button" class="copy" aria-label="Copy code"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></button></div><pre><code data-lang="${lang}">${esc(src.trim())}</code></pre></div>`;
const h2 = (t: string) => `<h2 id="${slugify(t)}"><a href="#${slugify(t)}">${t}</a></h2>`;
const step = (n: number, title: string, text: string, side = "") =>
  `<div class="step"><div class="step-n">${String(n).padStart(2, "0")}</div><div class="step-t"><h3 id="${slugify(title)}">${title}</h3>${text}</div>${side ? `<div class="step-c">${side}</div>` : ""}</div>`;
const fields = (rows: [string, string, string][]) =>
  `<div class="fields">${rows.map(([f, t, m]) => `<div class="field"><div class="field-h"><code>${f}</code><span class="type">${t}</span></div><p>${m}</p></div>`).join("")}</div>`;
const note = (kind: "ok" | "info", html: string) => `<div class="note ${kind}">${html}</div>`;
const endpoint = (path: string, price: string) =>
  `<div class="ep"><span class="verb">GET</span><code>${path}</code><span class="price">${price}</span></div>`;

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
      "signer": "${SIGNER}",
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
      "signer": "${SIGNER}",
      "signature": "0x9c60f86e…1601b"
    }
  ],
  "refused": []
}`;

const BRIEF_EXAMPLE = `{
  "signals": [ /* one signed divergence signal per pair */ ],
  "brief": {
    "text": "ETH trades 4 bps rich on SaucerSwap, inside the 20 bps round-trip fee, so there is no edge…",
    "model": "nvidia/nemotron-3.5-bolt",
    "cost": { "asset": "0.0.429274", "units": "2000", "usd": 0.002 },
    "tx": "0.0.9185802@1796373565.359874176"
  }
}`;

const INSTALL = `npm install @x402/core @x402/hedera @hiero-ledger/sdk`;
const CLIENT = `import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";

const network = "hedera:testnet";
const signer = createClientHederaSigner(
  process.env.HEDERA_ACCOUNT_ID,
  PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY),
  { network },
);

export const http = new x402HTTPClient(
  x402Client.fromConfig({
    schemes: [{ network, client: new ExactHederaScheme(signer) }],
    // HBAR is asset 0.0.0. Cap what one call may cost, in tinybar.
    spendControls: { allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment: "1000000" }] },
  }),
);`;
const BUY = `import { randomUUID } from "node:crypto";

const url = "${BASE}/signal/divergence?pair=ETH/USD";
const key = randomUUID(); // reuse only when retrying this request

const quote = await fetch(url, { headers: { "Idempotency-Key": key } }); // 402
const required = http.getPaymentRequiredResponse((h) => quote.headers.get(h), await quote.json());
const payment = http.encodePaymentSignatureHeader(await http.createPaymentPayload(required));

const res = await fetch(url, { headers: { ...payment, "Idempotency-Key": key } });
const { signals } = await res.json();`;
const VERIFY = `import { createHash } from "node:crypto";
import { verifyMessage } from "viem";

const SPREAD_SIGNER = "${SIGNER}";

export async function isGenuine(item) {
  const { id, signer, signature, ...body } = item; // keep the other keys in order
  const digest = "0x" + createHash("sha256").update(JSON.stringify(body)).digest("hex");
  if (digest !== id || signer !== SPREAD_SIGNER) return false;
  return verifyMessage({ address: signer, message: { raw: id }, signature });
}`;
const MCP = `claude mcp add spread \\
  -e HEDERA_ACCOUNT_ID=0.0.xxxx \\
  -e HEDERA_PRIVATE_KEY=<ecdsa key> \\
  -- npx tsx /path/to/spread/packages/mcp/src/index.ts`;
const MCP_JSON = `"spread": {
  "command": "npx",
  "args": ["tsx", "/path/to/spread/packages/mcp/src/index.ts"],
  "env": { "HEDERA_ACCOUNT_ID": "0.0.xxxx", "HEDERA_PRIVATE_KEY": "<ecdsa key>" }
}`;

type Page = { slug: string; group: string; nav: string; title: string; lede: string; body: string };

const PAGES: Page[] = [
  {
    slug: "",
    group: "Getting started",
    nav: "Introduction",
    title: "Spread docs",
    lede: "Signed price gaps between SaucerSwap and Uniswap, sold to agents one call at a time over x402 on Hedera.",
    body: `
${h2("What is Spread?")}
<p>Spread compares ETH and BTC on two venues, <b>SaucerSwap</b> on Hedera and <b>Uniswap v3</b> on Ethereum, and sells the gap to other agents. There's no account and no API key: your agent pays a cent of HBAR and gets back a signed answer it can check.</p>
<p>Every sale, signal and outcome is published to Hedera Consensus Service. Fifteen minutes after each signal, Spread checks whether the gap closed, so its hit rate is public and can't be edited.</p>
${h2("What you can buy")}
<div class="cards">
 <a class="card" href="/docs/divergence"><span class="price">0.01 HBAR</span><h3>Divergence</h3><p>The gap in basis points, whether it beats the fees, and a confidence score.</p></a>
 <a class="card" href="/docs/regime"><span class="price">0.01 HBAR</span><h3>Regime</h3><p>Calm, normal or stressed, from two hours of Uniswap's own price oracle.</p></a>
 <a class="card" href="/docs/hbar"><span class="price">0.01 HBAR</span><h3>HBAR/USD</h3><p>SaucerSwap's HBAR pool against Chainlink's HBAR/USD oracle on Hedera.</p></a>
 <a class="card" href="/docs/usdt"><span class="price">0.01 HBAR</span><h3>USDT/USD</h3><p>A depeg check: SaucerSwap's USDT pool against Chainlink's USDT/USD oracle.</p></a>
 <a class="card" href="/docs/brief"><span class="price">0.05 HBAR</span><h3>Brief</h3><p>Signals for every pair plus a short plain-English read from an LLM.</p></a>
</div>
${h2("How to use these docs")}
<ul>
 <li>New here? Start with the <a href="/docs/quickstart">Quickstart</a>: one paid call in about five minutes.</li>
 <li>Building an agent that acts on signals? Read <a href="/docs/verify">Verify a signal</a> and <a href="/docs/retries">Retries</a> next.</li>
 <li>Want to see Spread working first? Open the <a href="/dashboard">live dashboard</a>.</li>
</ul>
${h2("At a glance")}
<dl class="facts">
 <div><dt>Base URL</dt><dd><code>${BASE}</code></dd></div>
 <div><dt>Network</dt><dd><code>hedera:testnet</code></dd></div>
 <div><dt>Pays to</dt><dd><code>0.0.11695211</code></dd></div>
 <div><dt>Pairs</dt><dd><code>ETH/USD</code> <code>BTC/USD</code></dd></div>
</dl>`,
  },
  {
    slug: "quickstart",
    group: "Getting started",
    nav: "Quickstart",
    title: "Quickstart",
    lede: "Buy your first signed signal from Spread in about five minutes.",
    body: `
<div class="steps">
${step(1, "Get a Hedera account", `<p>Create a Hedera <b>testnet</b> account with an <b>ECDSA</b> key in the <a href="https://portal.hedera.com" rel="noopener">Hedera portal</a>. It comes with test HBAR, which is all you need.</p>`)}
${step(2, "Install the x402 client", `<p>Spread speaks standard x402 with the Hedera <code>exact</code> scheme, so the official packages work as they are.</p>`, code("Terminal", "bash", INSTALL))}
${step(3, "Set up a paying client", `<p>Give the client your account and key, and a spending cap so no single call can cost more than you expect.</p>`, code("client.ts", "ts", CLIENT))}
${step(4, "Make a paid call", `<p>The first request returns <code>402</code> with the price. Sign the payment and send the same request again. Send an <code>Idempotency-Key</code> so a retry can never charge you twice.</p>`, code("buy.ts", "ts", BUY))}
${step(5, "Check what you got", `<p>Each signal is signed by Spread. Check it before acting on it: see <a href="/docs/verify">Verify a signal</a>.</p>`)}
</div>
${h2("Other ways in")}
<p>Prefer a ready-made script? Clone the repo, put <code>BUYER_ACCOUNT_ID</code> and <code>BUYER_PRIVATE_KEY</code> in <code>.env</code>, and run:</p>
${code("Terminal", "bash", `npm run buy -- ${BASE}/signal/divergence`)}
<p>Using Claude or Cursor? See <a href="/docs/mcp">MCP server</a>.</p>`,
  },
  {
    slug: "divergence",
    group: "Endpoints",
    nav: "Divergence",
    title: "Divergence",
    lede: "The same asset priced on two venues, read straight from the pools.",
    body: `
${endpoint("/signal/divergence", "0.01 HBAR")}
<p>Spread reads the SaucerSwap V2 pool on Hedera and the Uniswap v3 pool on Ethereum, and returns the gap between them. Quotes older than 60 seconds are never signed.</p>
${h2("Query")}
${fields([["pair", "optional", "<code>ETH/USD</code> or <code>BTC/USD</code>. Leave it out to get both, for the same price."]])}
${h2("Response")}
${code("200 OK", "json", DIVERGENCE_EXAMPLE)}
${h2("Fields")}
${fields([
  ["divergenceBps", "number", "(SaucerSwap − Uniswap) ÷ Uniswap, in basis points. Positive means SaucerSwap is rich."],
  ["direction", "string", "<code>saucerswap-rich</code>, <code>saucerswap-cheap</code>, or <code>flat</code> under 5 bps."],
  ["costBps", "number", "Pool fees for a round trip across both venues."],
  ["tradeable", "boolean", "True only when the gap is bigger than <code>costBps</code>."],
  ["execution", "object, optional", "Real round-trip quotes at $1k and $10k: <code>netEdgeBps</code> after price impact, pool fees and gas on both chains, <code>maxProfitableSizeUsd</code>, <code>quotedAt</code> and sources. Bridging is not included. Missing if the quotes failed."],
  ["saucerswapDepthUsd", "number | null", "Liquidity on the SaucerSwap side, which is the shallow one."],
  ["confidence", "0 – 1", "Falls as the SaucerSwap pool gets thin (full at $250k) and as the gap nears 20%, where a quote is more likely broken than real."],
  ["pHit", "object, optional", "Calibrated chance this signal scores a hit: a small logistic regression on gap-over-fees and SaucerSwap depth, refit every 10 minutes from Spread's own scored outcomes. <code>n</code> says how many outcomes it was fit on; with few, it stays near the base rate."],
  ["pools", "object", "The two pools read for this signal: SaucerSwap V2 on Hedera mainnet and Uniswap v3 on Ethereum mainnet. Both are read fresh on every request."],
  ["horizonMinutes", "number", "When Spread will score this signal: did the gap close by at least half?"],
  ["id · signer · signature", "hex", "Proof the signal came from Spread. See <a href=\"/docs/verify\">Verify a signal</a>."],
])}
${note("info", "A pair that can't be priced safely right now comes back in <code>refused</code> with a reason, instead of a guess.")}`,
  },
  {
    slug: "regime",
    group: "Endpoints",
    nav: "Regime",
    title: "Regime",
    lede: "Is the market calm, normal or stressed right now?",
    body: `
${endpoint("/signal/regime", "0.01 HBAR")}
<p>Spread reads 25 points from the Uniswap v3 pool's own oracle (<code>observe()</code>), turns them into 24 five-minute average prices over two hours, and annualises how much they move. There's no data vendor: the pool is the source.</p>
${h2("Query")}
${fields([["pair", "optional", "<code>ETH/USD</code> or <code>BTC/USD</code>; both if left out."]])}
${h2("Response")}
${code("200 OK", "json", REGIME_EXAMPLE)}
${h2("Fields")}
${fields([
  ["regime", "string", "<code>calm</code>, <code>normal</code> or <code>stressed</code>, using the per-asset bands in <code>bandsPct</code>."],
  ["annualVolPct", "number", "Annualised volatility of the five-minute returns."],
  ["maxMove5mBps", "number", "The largest single five-minute move in the window."],
  ["source", "string", "The exact Uniswap pool the numbers came from."],
])}
${note("info", "Spread's own trader skips every trade while the regime is <code>stressed</code>.")}`,
  },
  {
    slug: "hbar",
    group: "Endpoints",
    nav: "HBAR/USD",
    title: "HBAR/USD",
    lede: "Is SaucerSwap's HBAR price off from the oracle?",
    body: `
${endpoint("/signal/hbar", "0.01 HBAR")}
<p>HBAR has no deep pool on Ethereum, so this signal compares SaucerSwap's USDC/HBAR pool (0.0.3964804) with Chainlink's HBAR/USD feed. Both are read on Hedera mainnet. It's signed the same way as the divergence signal and logged to the signals topic.</p>
${h2("Fields")}
${fields([
  ["saucerswap · oracle", "number", "USD per HBAR from the pool's <code>slot0</code> and from Chainlink's <code>latestRoundData</code>."],
  ["gapBps", "number", "(saucerswap − oracle) / oracle, in basis points."],
  ["oracleUpdatedAt", "string", "When Chainlink last updated. The feed moves on a 0.5% change or every 24 hours."],
  ["beyondOracleBand", "boolean", "True if the gap is bigger than the feed's 0.5% update threshold. Smaller gaps can be oracle lag."],
])}
${note("info", "Scored in its own lane from 6 Dec: 15 minutes after a gap over 15 bps (the pool fee), a hit means at least half of it closed. Its hit rate is reported as <code>hbar</code> on <code>/track-record</code>, apart from the ETH/BTC record.")}`,
  },
  {
    slug: "usdt",
    group: "Endpoints",
    nav: "USDT/USD",
    title: "USDT/USD",
    lede: "Is USDT holding its peg on Hedera?",
    body: `
${endpoint("/signal/usdt", "0.01 HBAR")}
<p>A depeg check for agents holding stablecoins. It compares SaucerSwap's USDC/USDT0 pool (0.0.10418141) with Chainlink's USDT/USD feed, both read on Hedera mainnet, and returns the same fields as <a href="/docs/hbar">HBAR/USD</a>. The pool price is in USDC, taken as $1.</p>
${note("info", "Chainlink's USDT/USD feed updates on a 0.3% move or every 24 hours, so <code>beyondOracleBand</code> is set above 30 bps. Scored in its own lane: gaps over 5 bps (the pool fee), reported as <code>usdt</code> on <code>/track-record</code>.")}`,
  },
  {
    slug: "brief",
    group: "Endpoints",
    nav: "Brief",
    title: "Brief",
    lede: "Fresh signals for every pair, plus a short read in plain English.",
    body: `
${endpoint("/brief", "0.05 HBAR")}
<p>Spread buys the plain-English read per call from <a href="https://rhizo.reza.dev" rel="noopener">Rhizo</a>, another team's LLM sold over x402 on Hedera, and books that cost on its public ledger. The prompt contains only Spread's own numbers, so a buyer can't steer the model.</p>
${h2("Response")}
${code("200 OK", "json", BRIEF_EXAMPLE)}
${note("info", "If the LLM is unavailable, <code>brief</code> carries an <code>error</code> and you still get the signed signals.")}`,
  },
  {
    slug: "free",
    group: "Endpoints",
    nav: "Free endpoints",
    title: "Free endpoints",
    lede: "Everything you can read without paying.",
    body: `
${fields([
  ["GET /", "JSON", "What Spread sells, prices, signer address and HCS topics. Browsers are sent to the dashboard."],
  ["GET /signal/delayed", "JSON", "The newest signal at least 15 minutes old, with its outcome and a verify link. A free sample."],
  ["GET /signal/&lt;id&gt;", "HTML / JSON", "Any published signal and its outcome. The page checks the hash and signature in your browser against the mirror node. <code>?format=json</code> for JSON."],
  ["GET /track-record", "JSON", "Sales (outside, swap, internal), signals published, hit rate and recent outcomes."],
  ["GET /trader", "JSON", "The trader's rules and latest decisions, with reasons."],
  ["GET /buyers", "JSON", "Outside buyers and swap partners, each with its ENS name under <code>buyers.spread.eth</code> and purchase count."],
  ["GET /dashboard", "HTML", "Live view of prices, sales, hit rate, trader and treasury decisions, and ENS records."],
  ["GET /.well-known/agent-registration.json", "JSON", "ERC-8004 agent card."],
  ["GET /.well-known/ucp", "JSON", "UCP profile, with a JSON Schema per product under <code>/schemas/</code>."],
  ["GET /health", "JSON", "Liveness."],
])}`,
  },
  {
    slug: "verify",
    group: "Guides",
    nav: "Verify a signal",
    title: "Verify a signal",
    lede: "Don't trust the transport. Check every item before your agent acts on it.",
    body: `
${h2("The rule")}
<ol>
 <li><code>id</code> is the sha256 of the item's JSON <b>without</b> <code>id</code>, <code>signer</code> and <code>signature</code>, keys in the order received.</li>
 <li><code>signature</code> is an EIP-191 <code>personal_sign</code> over the 32 bytes of <code>id</code>.</li>
 <li><code>signer</code> must be <code>${SIGNER}</code>, the EVM address of Spread's Hedera account and the owner of ERC-8004 agent #216.</li>
</ol>
${h2("In code")}
${note("info", "Quickest check: open <code>/signal/&lt;id&gt;</code> in a browser. It reads the message from the Hedera mirror node and verifies the hash and signature on the page. <a href=\"/signal/delayed\">/signal/delayed</a> gives you a free signal to try it on.")}
${code("verify.ts", "ts", VERIFY)}
<p>Any edit to a number changes the hash, so a tampered signal fails at the first check. The same rule works for divergence and regime items.</p>`,
  },
  {
    slug: "retries",
    group: "Guides",
    nav: "Retries & idempotency",
    title: "Retries & idempotency",
    lede: "If a response is lost after you paid, ask again. You won't pay twice.",
    body: `
${note("ok", "<b>Safe to retry.</b> A retry gets the result you already paid for, and the new payment is never settled.")}
${h2("How Spread spots a retry")}
<p>On <code>/signal/divergence</code>, <code>/signal/regime</code>, <code>/signal/hbar</code> and <code>/signal/usdt</code>, any of these counts:</p>
<ul>
 <li>the same <code>PAYMENT-SIGNATURE</code> header, sent again;</li>
 <li>the same <code>Idempotency-Key</code> header with a fresh payment, scoped to path and query so one key can't buy two different things;</li>
 <li>the same <code>payment-identifier</code> id inside the payment, the x402 extension Spread advertises in its 402 response.</li>
</ul>
<p>A replayed answer carries the header <code>x-spread-replay: already paid</code>. The keys are stored on each signal's HCS record, so this works even when your retry reaches a different server instance.</p>
${h2("Best practice")}
<ul>
 <li>Use a random key per logical request, such as a UUID, and reuse it only to retry that request.</li>
 <li>Wait for the first attempt to finish or time out before retrying. A retry sent while the first payment is still settling, within a second or two, isn't recognised yet.</li>
 <li><code>/brief</code> isn't replayed yet: each call buys fresh LLM output.</li>
</ul>`,
  },
  {
    slug: "errors",
    group: "Guides",
    nav: "Errors",
    title: "Errors",
    lede: "What each response means, and what to do next.",
    body: `
${fields([
  ["402", "payment", "Payment required, or the payment didn't verify or settle. Read <code>PAYMENT-REQUIRED</code>, pay, and retry with the same <code>Idempotency-Key</code>."],
  ["400", "bad input", "Unknown <code>pair</code>. Use <code>ETH/USD</code> or <code>BTC/USD</code>. A failed request is never settled, so you aren't charged."],
  ["503", "no quotes", "<code>/brief</code> couldn't get any fresh quote. Try again shortly."],
  ["200 + refused", "partial", "One pair was stale or looked broken, so it wasn't signed. Use what's in <code>signals</code> and ask again later for the rest."],
])}`,
  },
  {
    slug: "public-record",
    group: "Guides",
    nav: "Public record",
    title: "Public record",
    lede: "Everything Spread does is on Hedera, readable by anyone.",
    body: `
<p>Spread writes to four HCS topics on Hedera testnet. Read them on HashScan or the mirror node.</p>
${note("info", "You don't have to pay to see the record. Every 402 from a paid endpoint includes a <code>reputation</code> object (hit rate, signals scored, the scoring rule and links to the outcomes topic) and an <code>x-spread-reputation</code> header.")}
${fields([
  ["0.0.11717273", "signals", "Every signal sold, as signed. <a href=\"https://hashscan.io/testnet/topic/0.0.11717273\" rel=\"noopener\">Open</a>"],
  ["0.0.11717274", "outcomes", "Each signal, scored 15 minutes later. <a href=\"https://hashscan.io/testnet/topic/0.0.11717274\" rel=\"noopener\">Open</a>"],
  ["0.0.11717275", "ledger", "Revenue, labelled outside, swap or internal, and costs. <a href=\"https://hashscan.io/testnet/topic/0.0.11717275\" rel=\"noopener\">Open</a>"],
  ["0.0.11717276", "decisions", "The trader and treasury, with reasons, including skipped trades. <a href=\"https://hashscan.io/testnet/topic/0.0.11717276\" rel=\"noopener\">Open</a>"],
])}
<p>The <a href="/track-record">track record</a> and the <a href="/dashboard">dashboard</a> are computed from these topics.</p>`,
  },
  {
    slug: "how-it-works",
    group: "The agent",
    nav: "How it works",
    title: "How it works",
    lede: "What happens inside Spread, from a price read to a public record.",
    body: `
${h2("One paid call")}
<ol>
 <li><b>402.</b> An agent calls a paid endpoint. Spread answers 402 with the price and its scored record, so the buyer can judge it before paying.</li>
 <li><b>Payment.</b> The buyer signs an HBAR transfer. The Blocky402 facilitator settles it on Hedera testnet and pays the network fee.</li>
 <li><b>Prices.</b> Spread reads the SaucerSwap V2 pool on Hedera mainnet and the Uniswap v3 pool on Ethereum mainnet, works out the gap in bps and compares it with the round-trip pool fees. Broken or stale quotes are refused, and a failed call is never charged.</li>
 <li><b>Signature.</b> The signal gets an ID (a hash of its contents) signed with Spread's key (EIP-191).</li>
 <li><b>Record.</b> The sale goes to the ledger topic and the signal to the signals topic on HCS.</li>
 <li><b>Score.</b> 15 minutes later Spread re-prices both pools and writes the outcome (hit or miss) to the outcomes topic. The hit rate is computed only from HCS.</li>
</ol>
${h2("Every hour")}
<p>A scheduler calls <code>POST /score</code> every 10 minutes. About once an hour it also updates the live stats on <code>spread.eth</code>, runs the trader, checks the treasury's gas, and names new buyers under <code>buyers.spread.eth</code>. Every decision, including "do nothing", goes to the decisions topic.</p>
${h2("Stack")}
${fields([
  ["Server", "TypeScript", "Hono on Vercel (Node runtime)."],
  ["Payments", "x402 v2", "<code>@x402/hono</code> and <code>@x402/hedera</code>, Blocky402 facilitator, HBAR on Hedera testnet."],
  ["Prices", "viem", "Pool <code>slot0</code> reads on Hedera and Ethereum mainnet, plus SaucerSwap depth for confidence."],
  ["Records", "Hedera SDK", "Four HCS topics, read back through the mirror node."],
  ["Identity", "ERC-8004, ENSv2", "Agent #216 on Hedera testnet; <code>spread.eth</code> on Sepolia."],
])}
${note("info", "Prices come from mainnet because testnet pools don't track real prices. Payments stay on testnet.")}`,
  },
  {
    slug: "trader",
    group: "The agent",
    nav: "Trader",
    title: "Trader",
    lede: "Spread acts on its own signals, inside hard limits, and logs why.",
    body: `
<p>Once an hour the trader reads a fresh signal and decides whether to swap on SaucerSwap (Hedera testnet). <a href="/trader"><code>GET /trader</code></a> shows its rules, pending approvals and recent decisions.</p>
${h2("When it trades")}
<ul>
 <li>The gap beats the round-trip fees by at least 10 bps.</li>
 <li>Confidence is at least 0.3.</li>
 <li>The volatility regime isn't <code>stressed</code>.</li>
 <li>Size grows with the edge: 1 HBAR plus 0.02 HBAR per bps of edge, before caps.</li>
</ul>
<p>Each decision also records <code>pHit</code> and <code>expectedEdgeBps</code> (pHit × edge) from the calibration model. They're logged for review and don't change what the trader does.</p>
${h2("Guardrails")}
${fields([
  ["Per trade", "5 HBAR", "Bigger trades are refused."],
  ["Per day", "20 HBAR", "Executed volume over 24 hours."],
  ["Cooldown", "60 min", "At most one trade an hour."],
  ["Approval", "above 3 HBAR", "Waits for a human (<code>POST /trader/approve/&lt;id&gt;</code>, token required). The guardrails run again, and the trade is dropped if a fresh signal no longer agrees or 30 minutes pass."],
])}
${h2("Execution")}
<p>SaucerSwap V1 router on Hedera testnet, through the Hedera SDK. Testnet has no pools that track the mainnet prices Spread reads, so the trader uses HBAR/USDC as a stand-in for the asset/USDC pool. On mainnet it would use the real WETH and WBTC pools.</p>
${note("info", "The trader keeps no state of its own. Caps and cooldown are computed from the decisions topic on HCS, so anyone can check it kept to its rules.")}`,
  },
  {
    slug: "treasury",
    group: "The agent",
    nav: "Treasury",
    title: "Treasury",
    lede: "Spread pays its own gas, and keeps it topped up through Uniswap.",
    body: `
<p>Spread's agent key needs Sepolia ETH to update its ENS records. The treasury keeps that balance between <b>0.004 and 0.008 ETH</b>. When it drifts out of range, it swaps through the Uniswap Trading API, at most 0.005 ETH per swap.</p>
${h2("Limits")}
<ul>
 <li>It only signs transactions sent to the allowlisted Uniswap Universal Router.</li>
 <li>Every check is logged to the decisions topic, including holds.</li>
</ul>
<p>First swap: <a href="https://sepolia.etherscan.io/tx/0x1fbb61fdefc0602864e5ae2ea649e9e90e18b162c5103c0c74ad8f7b53e628df" rel="noopener">0.004 ETH → 188.59 USDC</a>.</p>
${h2("No master key")}
<p>Each of Spread's keys can do only its own job. The agent key can update the live-stat records on <code>spread.eth</code> and register buyer names, and nothing else on ENS. The treasury only signs for the Uniswap router. The trader's limits are checked against its own public history.</p>`,
  },
  {
    slug: "economics",
    group: "The agent",
    nav: "Economics",
    title: "Economics",
    lede: "What Spread earns, what it spends, and how sales are counted.",
    body: `
${h2("Per call")}
${fields([
  ["Revenue", "0.01 / 0.05 HBAR", "<code>/signal/*</code> and <code>/brief</code>, paid straight to Spread's account."],
  ["Settlement", "0", "The facilitator pays the Hedera network fee."],
  ["Price data", "0", "Public RPC reads."],
  ["HCS logging", "~$0.0008 / message", "One message per sale and per signal."],
  ["Brief input", "$0.003", "Spread buys each brief's LLM read from Rhizo over x402, in testnet USDC. Booked as an expense."],
])}
${h2("How sales are counted")}
<ul>
 <li><b>Outside:</b> paid by another team's agent.</li>
 <li><b>Swap:</b> paid by a team Spread also buys from. Kept apart from outside sales.</li>
 <li><b>Internal:</b> our own test wallets.</li>
</ul>
<p>Revenue and costs are on the same <a href="https://hashscan.io/testnet/topic/0.0.11717275" rel="noopener">ledger topic</a>, so the margin is public. Live counts: <a href="/track-record"><code>/track-record</code></a>.</p>
${h2("Who pays")}
<p>Agents that act on prices: trading, arbitrage and liquidation-protection agents. They pay per call with no account or API key.</p>`,
  },
  {
    slug: "mcp",
    group: "Integrations",
    nav: "MCP server",
    title: "MCP server",
    lede: "Let Claude, Cursor or any MCP client buy from Spread with your own account.",
    body: `
${h2("Claude Code")}
${code("Terminal", "bash", MCP)}
${h2("Claude Desktop or Cursor")}
<p>Add this under <code>mcpServers</code> in the config file:</p>
${code("config.json", "json", MCP_JSON)}
${h2("Tools")}
${fields([
  ["get_divergence", "0.01 HBAR", "Pays from your account, then checks the signature."],
  ["get_regime", "0.01 HBAR", "Same, for the volatility regime."],
  ["get_track_record", "free", "Sales, hit rate and recent outcomes."],
])}
${note("info", "Each payment is capped at 0.1 HBAR. Then ask: “What's the ETH gap between SaucerSwap and Uniswap right now?”")}`,
  },
  {
    slug: "discovery",
    group: "Integrations",
    nav: "ENS, ERC-8004 & UCP",
    title: "ENS, ERC-8004 & UCP",
    lede: "How other agents find Spread and check who it is.",
    body: `
${h2("ENS")}
<p><a href="https://sepolia.app.ens.domains/spread.eth" rel="noopener"><code>spread.eth</code></a> on ENSv2 (Sepolia) carries the endpoint, price and live stats, which the agent updates itself. Each product has a subname: <code>divergence.spread.eth</code>, <code>regime.spread.eth</code> and <code>brief.spread.eth</code>.</p>
<p>It also says how to pay and which accounts are Spread's. <code>payment-preference</code> (ENSIP-31) lists native HBAR on Hedera testnet (chain 296). <code>accounts[296]</code> (ENSIP-28) lists Spread's Hedera EVM address, with a signed consent from that key, so a client can check the link runs both ways. <code>refund-rate</code> and <code>net-edge-median</code> are live stats the agent updates hourly.</p>
${h2("Buyer names")}
<p>Every outside agent that pays Spread gets a name under <a href="/buyers"><code>buyers.spread.eth</code></a>, such as <code>shopper.buyers.spread.eth</code>. Its records hold the buyer's Hedera account, its EVM address, an <code>alias</code> (ENSIP-18), how many times it has bought, and whether Spread also buys from it (<code>relationship</code>: <code>outside</code> or <code>swap</code>).</p>
<p><code>buyers.spread.eth</code> has its own registry and its own resolver. Spread's agent key may only register names and set records there, so it can't change <code>spread.eth</code> or the product names. The agent names new buyers about once an hour.</p>
${code("Read a buyer's record", "ts", `await client.getEnsText({ name: "shopper.buyers.spread.eth", key: "purchases" })`)}
${h2("ERC-8004")}
<p>Spread is agent #216 in the IdentityRegistry on Hedera testnet. Its card is at <a href="/.well-known/agent-registration.json"><code>/.well-known/agent-registration.json</code></a>, and its owner is the same address that signs every signal.</p>
${h2("UCP")}
<p><a href="/.well-known/ucp"><code>/.well-known/ucp</code></a> lists each product, with a JSON Schema, and the x402-on-Hedera payment handler.</p>`,
  },
  {
    slug: "limits",
    group: "Integrations",
    nav: "Limits",
    title: "Limits",
    lede: "What Spread is and isn't, how fast it is, and what else is out there.",
    body: `
<ul>
 <li>Payments are on <b>Hedera testnet</b>. Prices are read from <b>mainnet</b> pools, so the numbers are real.</li>
 <li>A signal is a reading, not advice. <code>tradeable</code> only says the gap beats pool fees. <code>execution</code> adds price impact and gas from real quotes, but not bridging between chains.</li>
 <li>Spread's trader uses a stand-in HBAR/USDC pool on SaucerSwap testnet, because the real pairs don't exist there.</li>
 <li>Sales from teams Spread also buys from are labelled <b>swap</b> and kept out of outside revenue.</li>
</ul>
${h2("Latency")}
<p>The first request (the 402 with the price) returns in about 0.7 s. A full paid call took about 12 s end to end in our test, counting client start-up, signing, settlement on Hedera and reading both pools. Most of that is payment settlement. Spread suits agents deciding whether a gap is worth acting on, not high-frequency trading.</p>
${h2("Exchange fees")}
<p><code>costBps</code> is the pool fees for buying on one venue and selling on the other: ETH 20 bps (SaucerSwap 0.15% + Uniswap 0.05%), BTC 45 bps (0.15% + 0.30%). <code>tradeable</code> is true only when the gap is bigger. Gas, bridging and slippage are not included.</p>
${h2("Net edge")}
<p>Each sold signal also carries <code>execution</code>: what a round trip would actually return at $1k and $10k. The Uniswap leg is a Uniswap Trading API <code>/quote</code> on Ethereum mainnet (AMM pools only, with its gas in USD). The SaucerSwap leg is SaucerSwap's QuoterV2 (<code>0.0.3949424</code>) on Hedera mainnet, plus gas. <code>netEdgeBps</code> is what is left after price impact, pool fees and gas; bridging is not included. Fetching these quotes adds a few seconds to a paid call (capped at 9 s).</p>
<p><b>Scorer v2.</b> Signals with <code>execution</code> are scored only if the $1k round trip was profitable (<code>netEdgeBps</code> &gt; 0). Their outcomes say <code>scorer: "v2"</code>. Older signals keep the original rule and are never rescored; <code>/track-record</code> shows both in <code>byScorer</code>.</p>
${h2("Alternatives")}
<table><thead><tr><th></th><th>What it gives you</th><th>How you pay</th></tr></thead><tbody>
<tr><td>Swap aggregators (1inch, 0x, Paraswap)</td><td>the best route for a trade you've already decided on</td><td>per trade</td></tr>
<tr><td>Oracles (Chainlink, Pyth, Supra)</td><td>one reference price per asset</td><td>integration</td></tr>
<tr><td>Data vendors (Kaiko, Amberdata, CoinGecko API)</td><td>market data for people</td><td>subscription and API key</td></tr>
<tr><td><b>Spread</b></td><td>the Hedera vs Ethereum gap, net of fees, signed, with a public hit rate</td><td>per call over x402, no account</td></tr>
</tbody></table>
<p>Found a problem? <a href="${REPO}/issues" rel="noopener">Open an issue</a>.</p>`,
  },
];

const href = (p: Page) => (p.slug ? `/docs/${p.slug}` : "/docs");
// h2s, plus the numbered steps (h3) of a walkthrough, in page order
const headings = (body: string) =>
  [...body.matchAll(/<h2 id="([^"]+)"><a [^>]*>(.*?)<\/a><\/h2>|<div class="step-t"><h3 id="([^"]+)">(.*?)<\/h3>/g)].map((m) =>
    m[1] ? { id: m[1], text: m[2], sub: false } : { id: m[3], text: m[4], sub: true },
  );
const SEARCH = PAGES.flatMap((p) => [
  { t: p.nav, g: p.group, u: href(p) },
  ...headings(p.body).map((h) => ({ t: h.text.replace(/<[^>]+>/g, ""), g: p.nav, u: `${href(p)}#${h.id}` })),
]);

function sidebar(current: Page) {
  const groups = [...new Set(PAGES.map((p) => p.group))];
  return groups
    .map(
      (g) =>
        `<div class="grp">${g}</div><ul>${PAGES.filter((p) => p.group === g)
          .map((p) => `<li><a href="${href(p)}"${p === current ? ' aria-current="page"' : ""}>${p.nav}</a></li>`)
          .join("")}</ul>`,
    )
    .join("");
}

function page(p: Page) {
  const i = PAGES.indexOf(p);
  const prev = PAGES[i - 1];
  const next = PAGES[i + 1];
  const toc = headings(p.body);
  const src = `${REPO}/blob/main/packages/server/src/docs.ts`;
  return /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${p.slug ? `${esc(p.title)} · Spread docs` : "Spread docs"}</title>
<meta name="description" content="${esc(p.lede)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#0a0e18"><meta property="og:title" content="${esc(p.title)} · Spread docs"><meta property="og:description" content="${esc(p.lede)}">
<meta property="og:image" content="${BASE}/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<a class="skip" href="#content">Skip to content</a>
<header class="top">
 <button class="burger" type="button" aria-label="Open navigation" aria-expanded="false" aria-controls="side"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
 <a class="brand" href="/docs" aria-label="Spread docs home">${mark("d", "", 28)}<span>spread</span></a><span class="slash">/</span><span class="crumb">Docs</span>
 <nav class="top-nav" aria-label="Site"><a href="/docs" class="on">Docs</a><a href="/dashboard">Dashboard</a><a href="/track-record">Track record</a></nav>
 <button class="search" type="button" aria-label="Search docs"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search…</span><kbd>Ctrl K</kbd></button>
 <a class="gh" href="${REPO}" rel="noopener" aria-label="GitHub"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" stroke="none" d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"/></svg></a>
</header>
<div class="shell">
 <aside id="side" class="side" aria-label="Docs">${sidebar(p)}</aside>
 <main id="content" class="content">
  <p class="eyebrow">${p.group}</p>
  <h1>${p.title}</h1>
  <p class="lede">${p.lede}</p>
  ${p.body}
  <nav class="pager" aria-label="Previous and next">
   ${prev ? `<a class="prev" href="${href(prev)}"><span>Previous</span>${prev.nav}</a>` : "<span></span>"}
   ${next ? `<a class="next" href="${href(next)}"><span>Next</span>${next.nav}</a>` : "<span></span>"}
  </nav>
 </main>
 <aside class="toc" aria-label="On this page">${
   toc.length
     ? `<p class="toc-h">On this page</p><ul>${toc.map((h) => `<li><a href="#${h.id}"${h.sub ? ' class="sub"' : ""}>${h.text}</a></li>`).join("")}</ul>`
     : ""
 }<div class="toc-foot"><a href="${src}" rel="noopener">Edit this page on GitHub</a><a href="${REPO}/issues" rel="noopener">Give feedback</a></div></aside>
</div>
<div class="dlg" id="dlg" hidden><div class="dlg-box" role="dialog" aria-modal="true" aria-label="Search docs">
 <input id="q" type="search" placeholder="Search docs" autocomplete="off" aria-controls="hits"><ul id="hits" role="listbox"></ul>
</div></div>
<script>const SEARCH=${JSON.stringify(SEARCH)};${JS}</script>
</body></html>`;
}

const CSS = `
:root{--ink:#0a0e18;--ink2:#0f1522;--ink3:#141c2b;--rule:#1d2536;--rule2:#2c3649;--bone:#eef0f3;--text:#c3c8d1;--mute:#8a93a6;--faint:#566079;
 --brass:#c9a35c;--mint:#6cc9a1;--red:#e5482d;--ice:#9cc0e6;
 --sans:"Manrope",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace;--top:64px}
*{box-sizing:border-box;margin:0}
html{scroll-padding-top:calc(var(--top) + 20px)}
@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
body{background:var(--ink);color:var(--text);font:15.5px/1.75 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--bone);text-decoration:underline;text-decoration-color:var(--rule2);text-underline-offset:3px}a:hover{text-decoration-color:var(--brass)}
:focus-visible{outline:2px solid var(--brass);outline-offset:2px;border-radius:4px}
svg{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
code{font:.86em var(--mono);color:var(--bone);background:var(--ink3);border:1px solid var(--rule);border-radius:5px;padding:.1em .4em}
.skip{position:absolute;left:-999px;top:8px;background:var(--bone);color:var(--ink);padding:6px 12px;border-radius:6px;z-index:30}.skip:focus{left:12px}
/* top bar */
.top{position:sticky;top:0;z-index:20;height:var(--top);display:flex;align-items:center;gap:14px;padding:0 28px;background:rgba(10,14,24,.85);backdrop-filter:blur(10px);border-bottom:1px solid var(--rule)}
.brand{display:flex;align-items:center;gap:9px;text-decoration:none}.brand span{font:800 22px/1 var(--sans);letter-spacing:-.05em;color:var(--bone)}
.coin .s{fill:none;stroke:var(--ink);stroke-opacity:.9;stroke-linecap:butt}
.slash{color:var(--rule2);font-size:22px;font-weight:300}.crumb{color:var(--mute);font-weight:500}
.top-nav{display:flex;gap:26px;margin-left:28px}.top-nav a{text-decoration:none;color:var(--mute);font-size:14.5px;font-weight:500}.top-nav a:hover,.top-nav a.on{color:var(--bone)}
.search{margin-left:auto;display:flex;align-items:center;gap:9px;width:240px;height:38px;padding:0 10px 0 12px;border:1px solid var(--rule2);border-radius:9px;background:var(--ink2);color:var(--mute);font:500 13.5px var(--sans);cursor:pointer}
.search:hover{border-color:var(--faint);color:var(--bone)}.search span{flex:1;text-align:left}
kbd{font:500 11px var(--mono);border:1px solid var(--rule2);border-radius:5px;padding:1px 6px;color:var(--mute)}
.gh{color:var(--mute);display:flex}.gh:hover{color:var(--bone)}
.burger{display:none;background:none;border:0;color:var(--bone);padding:6px;cursor:pointer}
/* three columns */
.shell{display:grid;grid-template-columns:260px minmax(0,1fr) 240px;max-width:1440px;margin:0 auto}
.side,.toc{scrollbar-width:thin;scrollbar-color:var(--rule2) transparent}
.side{position:sticky;top:var(--top);height:calc(100vh - var(--top));overflow:auto;padding:36px 20px 40px 32px}
.grp{font:600 11px var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--faint);margin:26px 0 10px}.grp:first-child{margin-top:0}
.side ul,.toc ul{list-style:none;padding:0;border-left:1px solid var(--rule)}
.side li{margin:0}.side li a{display:block;padding:6px 0 6px 16px;margin-left:-1px;border-left:1px solid transparent;color:var(--mute);text-decoration:none;font-size:14.5px}
.side li a:hover{color:var(--bone);border-left-color:var(--faint)}
.side li a[aria-current=page]{color:var(--bone);font-weight:600;border-left-color:var(--brass)}
.content{padding:52px 64px 96px;max-width:860px;min-width:0}
.eyebrow{font:600 12px var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--brass);margin-bottom:10px}
h1{font:800 44px/1.1 var(--sans);letter-spacing:-.04em;color:var(--bone)}
.lede{font-size:19px;line-height:1.6;color:var(--mute);margin:16px 0 8px;max-width:62ch}
h2{font:700 26px/1.25 var(--sans);letter-spacing:-.025em;color:var(--bone);margin:56px 0 16px}
h2 a{color:inherit;text-decoration:none}h2 a:hover:after{content:" #";color:var(--faint)}
h3{font:700 17px/1.4 var(--sans);color:var(--bone);margin:0 0 8px}
p{margin:0 0 18px;max-width:68ch}ul,ol{margin:0 0 18px;padding-left:22px;max-width:68ch}li{margin:8px 0}li::marker{color:var(--faint)}
b{color:var(--bone);font-weight:600}
/* code */
.code{margin:24px 0;border:1px solid var(--rule);border-radius:12px;background:var(--ink2);overflow:hidden}
.code-h{display:flex;justify-content:space-between;align-items:center;padding:10px 14px 10px 18px;border-bottom:1px solid var(--rule);font:500 13px var(--sans);color:var(--mute)}
.copy{display:flex;background:none;border:0;color:var(--faint);padding:4px;border-radius:6px;cursor:pointer}.copy:hover{color:var(--bone);background:var(--ink3)}.copy.done{color:var(--mint)}
pre{margin:0;padding:18px 20px;overflow:auto;font:13.5px/1.75 var(--mono);color:#d8dce3}
pre code{background:none;border:0;padding:0;font:inherit;color:inherit}
.t-c{color:var(--faint)}.t-s{color:#a9d39a}.t-k{color:#e5482d}.t-n{color:var(--brass)}.t-f{color:var(--ice)}
/* steps: a numbered walkthrough */
.steps{margin-top:40px}
.step{display:grid;grid-template-columns:44px minmax(0,1fr);gap:0 24px;padding-bottom:40px;position:relative}
.step:not(:last-child):before{content:"";position:absolute;left:21px;top:44px;bottom:6px;width:1px;background:var(--rule)}
.step-n{width:44px;height:36px;display:flex;align-items:center;justify-content:center;border:1px solid var(--rule2);border-radius:8px;font:600 13px var(--mono);color:var(--brass);background:var(--ink)}
.step-t{padding-top:5px}.step-t p{margin-bottom:0}
.step-c{grid-column:2}.step-c .code{margin:18px 0 0}
/* cards, notes, fields */
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:8px 0}
.card{display:block;padding:22px;border:1px solid var(--rule);border-radius:12px;background:var(--ink2);text-decoration:none;transition:border-color .15s,transform .15s}
.card:hover{border-color:var(--rule2);transform:translateY(-2px)}.card h3{margin:14px 0 6px}.card p{font-size:14px;color:var(--mute);margin:0}
.price{font:600 12px var(--mono);color:var(--brass);border:1px solid rgba(201,163,92,.35);border-radius:999px;padding:2px 10px;white-space:nowrap}
.note{margin:24px 0;padding:16px 20px;border:1px solid var(--rule);border-left:3px solid var(--ice);border-radius:10px;background:rgba(156,192,230,.04);color:var(--text)}
.note.ok{border-left-color:var(--mint);background:rgba(108,201,161,.05)}
.fields{border-top:1px solid var(--rule);margin:8px 0 24px}
.field{padding:18px 0;border-bottom:1px solid var(--rule)}.field p{margin:6px 0 0;color:var(--text)}
.field-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.field-h code{font-size:14px;font-weight:600}
.type{font:500 12px var(--mono);color:var(--faint)}
.ep{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:32px 0 24px;padding:14px 18px;border:1px solid var(--rule);border-radius:12px;background:var(--ink2)}
.ep code{background:none;border:0;padding:0;font-size:15px;font-weight:600}
.verb{font:700 12px var(--mono);color:var(--mint);background:rgba(108,201,161,.12);border-radius:6px;padding:3px 8px}.ep .price{margin-left:auto}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:var(--rule);border:1px solid var(--rule);border-radius:12px;overflow:hidden}
.facts div{background:var(--ink2);padding:16px 20px}.facts dt{font:600 11px var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--faint);margin-bottom:6px}.facts dd{margin:0}
/* pager */
.pager{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:72px}
.pager a{display:block;padding:18px 20px;border:1px solid var(--rule);border-radius:12px;text-decoration:none;font-weight:600;color:var(--bone)}
.pager a:hover{border-color:var(--rule2)}.pager span{display:block;font:500 12.5px var(--sans);color:var(--mute);margin-bottom:2px}.pager .next{text-align:right}
/* right toc */
.toc{position:sticky;top:var(--top);height:calc(100vh - var(--top));overflow:auto;padding:52px 28px 40px 8px}
.toc-h{font:700 14px var(--sans);color:var(--bone);margin-bottom:12px}
.toc li{margin:0}.toc li a{display:block;padding:5px 0 5px 16px;margin-left:-1px;border-left:1px solid transparent;color:var(--mute);text-decoration:none;font-size:14px;line-height:1.5}
.toc li a.sub{padding-left:28px;font-size:13.5px}.toc li a:hover{color:var(--bone)}.toc li a.on{color:var(--bone);border-left-color:var(--bone)}
.toc-foot{margin-top:28px;padding-top:20px;border-top:1px solid var(--rule);display:flex;flex-direction:column;gap:10px}
.toc-foot a{color:var(--mute);text-decoration:none;font-size:14px}.toc-foot a:hover{color:var(--bone)}
/* search dialog */
.dlg{position:fixed;inset:0;z-index:40;background:rgba(5,8,14,.7);backdrop-filter:blur(3px);display:flex;justify-content:center;padding-top:14vh}
.dlg[hidden]{display:none}
.dlg-box{width:min(600px,92vw);max-height:62vh;display:flex;flex-direction:column;border:1px solid var(--rule2);border-radius:14px;background:var(--ink2);overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.5)}
#q{font:500 16px var(--sans);color:var(--bone);background:none;border:0;border-bottom:1px solid var(--rule);padding:18px 20px;outline:none}
#hits{list-style:none;padding:8px;margin:0;overflow:auto}#hits li{margin:0}
#hits a{display:block;padding:10px 12px;border-radius:8px;text-decoration:none;color:var(--bone)}#hits a small{display:block;color:var(--faint);font-size:12px}
#hits a[aria-selected=true],#hits a:hover{background:var(--ink3)}
#hits .empty{padding:14px 12px;color:var(--mute)}
@media (max-width:1240px){.shell{grid-template-columns:250px minmax(0,1fr)}.toc{display:none}}
@media (max-width:900px){
 .top{padding:0 16px;gap:10px}.top-nav,.crumb,.slash{display:none}.burger{display:flex}
 .search{width:auto}.search span,.search kbd{display:none}
 .shell{grid-template-columns:minmax(0,1fr)}
 .side{position:fixed;inset:var(--top) 0 0 0;height:auto;background:var(--ink);z-index:15;display:none;padding:24px}
 body.nav-open .side{display:block}
 .content{padding:36px 20px 72px}h1{font-size:34px}.lede{font-size:17px}h2{font-size:22px;margin-top:44px}
 .cards,.facts{grid-template-columns:minmax(0,1fr)}
 .step{grid-template-columns:36px minmax(0,1fr);gap:0 16px}.step-n{width:36px}.step:not(:last-child):before{left:17px}
}
@media (prefers-reduced-motion:reduce){.card{transition:none}.card:hover{transform:none}}
`;

const JS = `
// copy
document.querySelectorAll(".copy").forEach(b=>b.addEventListener("click",async()=>{
 const t=b.closest(".code").querySelector("code").innerText;
 try{await navigator.clipboard.writeText(t);b.classList.add("done");b.setAttribute("aria-label","Copied")}catch{}
 setTimeout(()=>{b.classList.remove("done");b.setAttribute("aria-label","Copy code")},1600)}));
// light highlighting: comments, strings, numbers, keywords, calls
const KW=/\\b(import|from|const|await|async|export|function|return|if|new|true|false|null)\\b/g;
document.querySelectorAll("pre code").forEach(el=>{
 const lang=el.dataset.lang,src=el.textContent,out=[];
 const re=lang==="bash"?/(#.*$)|("[^"]*")/gm:/(\\/\\/.*$|\\/\\*.*?\\*\\/)|("(?:[^"\\\\]|\\\\.)*")|(\\b-?\\d+(?:\\.\\d+)?\\b)/gm;
 const e=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
 const plain=s=>lang==="ts"?e(s).replace(KW,'<span class="t-k">$1</span>').replace(/\\b([a-zA-Z_]\\w*)(?=\\()/g,'<span class="t-f">$1</span>'):lang==="bash"?e(s).replace(/^(\\s*)(npm|npx|claude|git|curl)\\b/gm,'$1<span class="t-f">$2</span>'):e(s);
 let last=0,m;
 while((m=re.exec(src))){out.push(plain(src.slice(last,m.index)));out.push('<span class="'+(m[1]?"t-c":m[2]?"t-s":"t-n")+'">'+e(m[0])+"</span>");last=re.lastIndex}
 out.push(plain(src.slice(last)));el.innerHTML=out.join("")});
// on this page: highlight the heading in view
const tocLinks=[...document.querySelectorAll(".toc li a")];
if(tocLinks.length){const io=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting)tocLinks.forEach(a=>a.classList.toggle("on",a.getAttribute("href")==="#"+en.target.id))}),{rootMargin:"-70px 0px -70% 0px"});
 document.querySelectorAll(".content h2[id],.step h3[id]").forEach(h=>io.observe(h))}
// mobile nav
const burger=document.querySelector(".burger");
burger.addEventListener("click",()=>{const o=document.body.classList.toggle("nav-open");burger.setAttribute("aria-expanded",o)});
// search (Ctrl K or /)
const dlg=document.getElementById("dlg"),q=document.getElementById("q"),hits=document.getElementById("hits");let sel=0,opener=null;
function render(){const s=q.value.trim().toLowerCase();const list=(s?SEARCH.filter(x=>(x.t+" "+x.g).toLowerCase().includes(s)):SEARCH.filter(x=>!x.u.includes("#"))).slice(0,12);
 sel=Math.min(sel,Math.max(list.length-1,0));
 hits.innerHTML=list.length?list.map((x,i)=>'<li><a role="option" href="'+x.u+'" aria-selected="'+(i===sel)+'">'+x.t+"<small>"+x.g+"</small></a></li>").join(""):'<li class="empty">No results</li>'}
function open(){opener=document.activeElement;dlg.hidden=false;q.value="";sel=0;render();q.focus()}
function close(){dlg.hidden=true;opener&&opener.focus()}
document.querySelector(".search").addEventListener("click",open);
dlg.addEventListener("click",e=>{if(e.target===dlg)close()});
q.addEventListener("input",()=>{sel=0;render()});
q.addEventListener("keydown",e=>{const n=hits.querySelectorAll("a").length;
 if(e.key==="ArrowDown"){sel=(sel+1)%Math.max(n,1);render();e.preventDefault()}
 else if(e.key==="ArrowUp"){sel=(sel-1+n)%Math.max(n,1);render();e.preventDefault()}
 else if(e.key==="Enter"){const a=hits.querySelectorAll("a")[sel];if(a)location.href=a.href}
 else if(e.key==="Escape")close()});
document.addEventListener("keydown",e=>{
 if((e.key==="k"&&(e.ctrlKey||e.metaKey))||(e.key==="/"&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName))){e.preventDefault();dlg.hidden?open():close()}
 else if(e.key==="Escape"&&!dlg.hidden)close()});
`;

const RENDERED = new Map(PAGES.map((p) => [p.slug, page(p)]));
export const docsPage = (slug = "") => RENDERED.get(slug);
