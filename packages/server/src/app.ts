import { Hono, type Context } from "hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer, x402ResourceServer } from "@x402/hono";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { declarePaymentIdentifierExtension, PAYMENT_IDENTIFIER } from "@x402/extensions/payment-identifier";
import type { Network } from "@x402/core/types";
import { computeSignal, pairs } from "./signal.js";
import type { Pair } from "./prices.js";
import { createHash } from "node:crypto";
import { signerAddress, signId } from "./signer.js";
import { regime } from "./regime.js";
import { hbarHitRate, hbarOracleSignal, oracleHitRate, oracleSignal, scoreOracleDue } from "./oracle.js";
import { hashCode, publish, readTopic, topics } from "./hcs.js";
import { hashscan } from "./hedera.js";
import { hitRate, scoreDue } from "./scorer.js";
import { paymentTx, refundMisses, refundsOn } from "./refunds.js";
import { delayedSignal, isSignalId, lookupSignal, signalPage } from "./signal-page.js";
import { brief } from "./rhizo.js";
import { AGENT_ID, BASE_URL, CHAIN_ID, IDENTITY_REGISTRY, REGISTRATION_PATH, registration } from "./erc8004.js";
import { SCHEMAS, ucpProfile } from "./ucp.js";
import { ENS_NAME } from "./ens.js";
import { syncEns } from "./ens-sync.js";
import { BUYERS, buyersFrom, namedBuyers, syncBuyers } from "./buyers.js";
import { rebalance } from "./treasury.js";
import { approve, RULES, runTrader } from "./trader.js";
import { DASHBOARD_HTML, dashboardData } from "./dashboard.js";
import { docsPage } from "./docs.js";
import { BRAND } from "./brand.js";
import { notFound } from "./notfound.js";
import { trackRecordPage, type TrackRecord } from "./track-page.js";

// The Spread HTTP app. Stateless, so it runs the same locally (src/index.ts) and on Vercel (api/index.ts).

const NETWORK = (process.env.X402_NETWORK || "hedera:testnet") as Network;
const PAY_TO = must("HEDERA_ACCOUNT_ID");
const PRICE = process.env.PRICE_TINYBAR || "1000000"; // 0.01 HBAR
const BRIEF_PRICE = process.env.BRIEF_PRICE_TINYBAR || "5000000"; // 0.05 HBAR: signals plus a Rhizo read, which costs Spread $0.003 (capped at $0.01 in rhizo.ts)
const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://api.testnet.blocky402.com";

// Accounts the team controls (test buyers). Their payments are logged but marked internal.
const OWN_ACCOUNTS = new Set(
  [PAY_TO, ...(process.env.OWN_ACCOUNTS || process.env.BUYER_ACCOUNT_ID || "").split(",")].map((s) => s.trim()).filter(Boolean),
);

// One-time codes for a free first call (header: X-Spread-Trial). Use is recorded on the signals
// topic as a hash of the code, so a code works once across every server instance.
const TRIAL_CODES = new Set((process.env.TRIAL_CODES || "").split(",").map((s) => s.trim()).filter(Boolean));

// Teams Spread also buys from (barter). Their payments are real, but labelled apart from outside
// sales until Hedera confirms that cross-team buying counts as outside revenue.
const RECIPROCAL_ACCOUNTS = new Set((process.env.RECIPROCAL_ACCOUNTS || "").split(",").map((s) => s.trim()).filter(Boolean));
// Plus every account Spread itself paid in a purchase marked reciprocal on the ledger (scripts/buy-from.ts).
const swapPartners = (ledger: { body: Record<string, unknown> }[]) =>
  new Set([
    ...RECIPROCAL_ACCOUNTS,
    ...ledger.filter((m) => m.body.kind === "expense" && m.body.reciprocal).map((m) => String(m.body.to)),
    // A swap partner that pays from a different account than it sells from (scripts/link-partner.ts).
    ...ledger.filter((m) => m.body.kind === "partner").map((m) => String(m.body.account)),
  ]);

async function trialAlreadyUsed(code: string): Promise<boolean> {
  const h = hashCode(code);
  const msgs = await readTopic("signals", 100);
  return msgs.some((m) => m.body.trial === h);
}

const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL }))
  .register(NETWORK, new ExactHederaScheme())
  .onAfterSettle(async ({ result, requirements, paymentPayload }) => {
    if (!result.success) return;
    const internal = OWN_ACCOUNTS.has(String(result.payer));
    const reciprocal = swapPartners(await readTopic("ledger", 100).catch(() => [])).has(String(result.payer));
    const product = new URL(String(paymentPayload.resource?.url ?? "http://x/signal/divergence")).pathname.slice(1);
    console.log(`sale: ${requirements.amount} tinybar from ${result.payer}${internal ? " (internal)" : ""} tx ${result.transaction}`);
    await publish("ledger", {
      kind: "revenue",
      asset: "HBAR",
      tinybar: requirements.amount,
      from: result.payer,
      internal,
      ...(reciprocal ? { reciprocal } : {}),
      tx: result.transaction,
      product,
    });
  });

// Tell buyers retries are safe: an Idempotency-Key header or a payment-identifier id (x402 extension)
// that was already paid for gets the same answer back, and the new payment is never settled.
const RETRY_SAFE = { [PAYMENT_IDENTIFIER]: declarePaymentIdentifierExtension(false) };

const routes = {
  "GET /signal/divergence": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: PRICE } },
    description: "Signed cross-venue price divergence (SaucerSwap vs Uniswap) for ETH/USD and BTC/USD, in bps with confidence.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["price", "signal", "defi", "arbitrage", "hedera"],
    extensions: RETRY_SAFE,
  },
  "GET /signal/regime": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: PRICE } },
    description: "Signed volatility regime (calm / normal / stressed) for ETH/USD and BTC/USD, from 2 hours of Uniswap v3 oracle prices.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["volatility", "regime", "signal", "defi", "hedera"],
    extensions: RETRY_SAFE,
  },
  "GET /signal/hbar": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: PRICE } },
    description: "Signed HBAR/USD gap between SaucerSwap's USDC/HBAR pool and Chainlink's HBAR/USD oracle, both on Hedera mainnet, in bps. Not scored yet.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["price", "oracle", "signal", "defi", "hedera"],
    extensions: RETRY_SAFE,
  },
  "GET /signal/usdt": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: PRICE } },
    description: "Signed USDT/USD depeg check: SaucerSwap's USDC/USDT0 pool against Chainlink's USDT/USD oracle, both on Hedera mainnet, in bps.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["price", "oracle", "stablecoin", "signal", "hedera"],
    extensions: RETRY_SAFE,
  },
  "GET /brief": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: BRIEF_PRICE } },
    description: "Fresh signed signals for every pair plus a two-sentence plain-English read, written by an LLM Spread buys per call from Rhizo over x402.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["price", "signal", "defi", "llm", "hedera"],
  },
};

const httpServer = new x402HTTPResourceServer(resourceServer, routes).onProtectedRequest(async (ctx) => {
  const code = ctx.adapter.getHeader("x-spread-trial");
  if (code && TRIAL_CODES.has(code) && !(await trialAlreadyUsed(code).catch(() => true))) {
    console.log(`trial code used: ${hashCode(code)}`);
    return { grantAccess: true };
  }
});

export const app = new Hono();
app.notFound(notFound);

// People who open the bare URL in a browser get the dashboard; agents and curl still get the JSON index.
app.get("/", (c, next) => ((c.req.header("accept") ?? "").includes("text/html") ? c.redirect("/dashboard") : next()));
app.get("/", (c) =>
  c.json({
    name: "Spread",
    about: "Sells signed cross-venue price-divergence signals to agents over x402 on Hedera.",
    paid: {
      "GET /signal/divergence?pair=ETH/USD": `${Number(PRICE) / 1e8} HBAR (${NETWORK})`,
      "GET /signal/regime?pair=ETH/USD": `${Number(PRICE) / 1e8} HBAR (${NETWORK})`,
      "GET /signal/hbar": `${Number(PRICE) / 1e8} HBAR (${NETWORK})`,
      "GET /signal/usdt": `${Number(PRICE) / 1e8} HBAR (${NETWORK})`,
      "GET /brief": `${Number(BRIEF_PRICE) / 1e8} HBAR (${NETWORK})`,
    },
    docs: `${BASE_URL}/docs`,
    free: ["GET /signal/delayed", "GET /signal/:id", "GET /dashboard", "GET /docs", "GET /buyers", "GET /track-record", "GET /trader", "GET /health", "POST /score", `GET ${REGISTRATION_PATH}`, "GET /.well-known/ucp"],
    pairs,
    payTo: PAY_TO,
    signer: signerAddress,
    verify:
      "id = sha256(JSON of the signal minus id/signer/signature); signature = EIP-191 personal_sign over the id bytes, by signer (the EVM address of payTo).",
    hcsTopics: topics,
    ens: { name: ENS_NAME, chain: "sepolia", app: `https://sepolia.app.ens.domains/${ENS_NAME}` },
    erc8004: { agentId: AGENT_ID, registry: `eip155:${CHAIN_ID}:${IDENTITY_REGISTRY}`, card: REGISTRATION_PATH },
  }),
);

app.get(REGISTRATION_PATH, (c) => c.json(registration(PAY_TO, PRICE)));

// UCP business profile: what Spread sells and how it is paid, for agent platforms that read UCP.
app.get("/.well-known/ucp", (c) =>
  c.json(ucpProfile(BASE_URL, { network: NETWORK, payTo: PAY_TO, facilitator: FACILITATOR_URL, price: PRICE, briefPrice: BRIEF_PRICE })),
);
app.get("/schemas/:name{[a-z]+\.json}", (c) => {
  const schema = SCHEMAS[c.req.param("name").replace(/\.json$/, "")];
  return schema ? c.json(schema) : c.json({ error: "no such schema" }, 404);
});

app.get("/health", (c) => c.json({ ok: true }));

app.get("/track-record", async (c) => {
  // Score anything that came due, so the record is current whenever someone looks.
  // Wait at most 5 s for that, so the page always answers; the 10-minute cron finishes any scoring left.
  const scoring = (async () => {
    await scoreDue().catch((e) => console.error("score:", (e as Error).message));
    await scoreOracleDue().catch((e) => console.error("score oracle pairs:", (e as Error).message));
  })();
  await Promise.race([scoring, new Promise((r) => setTimeout(r, 5_000))]);
  const [ledger, signals, score, hbar, usdt] = await Promise.all([readTopic("ledger", 100), readTopic("signals", 100), hitRate(), hbarHitRate(), oracleHitRate("USDT/USD")]);
  const revenue = ledger.filter((m) => m.body.kind === "revenue");
  const partners = swapPartners(ledger);
  const isReciprocal = (m: (typeof revenue)[number]) => Boolean(m.body.reciprocal) || partners.has(String(m.body.from));
  const external = revenue.filter((m) => !m.body.internal && !OWN_ACCOUNTS.has(String(m.body.from)));
  const outside = external.filter((m) => !isReciprocal(m));
  const reciprocal = external.filter(isReciprocal);
  const data = {
    sales: revenue.length,
    outsideSales: outside.length,
    outsideBuyers: [...new Set(outside.map((m) => m.body.from))],
    // Sales to teams Spread also buys from; kept out of outsideSales until Hedera rules on barter.
    reciprocalSales: reciprocal.length,
    signalsPublished: signals.length,
    score,
    // HBAR/USD vs oracle, scored apart from the ETH/BTC record above.
    hbar,
    usdt,
    recentSales: revenue.slice(0, 20).map((m) => ({ at: m.at, from: m.body.from, internal: Boolean(m.body.internal), reciprocal: isReciprocal(m), tx: m.body.tx })),
    topics: Object.fromEntries(Object.entries(topics).map(([k, id]) => [k, { id, hashscan: hashscan(`topic/${id}`) }])),
  };
  // Browsers get a readable page; agents (and ?format=json) get the JSON.
  const wantsHtml = (c.req.header("accept") ?? "").includes("text/html") && c.req.query("format") !== "json";
  return wantsHtml ? c.html(trackRecordPage(data as TrackRecord)) : c.json(data);
});

// Scores signals whose horizon has passed and posts outcomes to HCS, then runs the hourly jobs.
// Called every 10 minutes by cron-job.org (GitHub's schedule never fired for this repo).
app.post("/score", async (c) => {
  // With SCORE_TOKEN set, only the scheduler (header x-score-token) may run the hourly jobs.
  const token = process.env.SCORE_TOKEN;
  if (token && c.req.header("x-score-token") !== token) return c.json({ error: "unauthorized" }, 401);
  const scored = await scoreDue();
  const hbarScored = await scoreOracleDue().catch((e) => ({ error: String((e as Error).message).slice(0, 200) }));
  // Refunds for misses (off unless REFUNDS_SINCE is set). Never for internal or swap-partner payments.
  const refunds = await refundMisses((from, ledger) => !OWN_ACCOUNTS.has(from) && !swapPartners(ledger).has(from)).catch((e) => ({
    error: String((e as Error).message).slice(0, 200),
  }));
  // Then refresh spread.eth's live stats (at most hourly; failures don't block scoring).
  const ens = await Promise.all([hitRate(), readTopic("ledger", 100), readTopic("signals", 100)])
    .then(([score, ledger, signals]) =>
      syncEns({
        price: `${Number(PRICE) / 1e8} HBAR`,
        hitRate: score.hitRate,
        scored: score.scored,
        sales: ledger.filter((m) => m.body.kind === "revenue").length,
        refundRate: refundRate(ledger),
        netEdgeMedian: netEdgeMedian(signals),
      }),
    )
    .catch((e) => ({ error: String((e as Error).message).slice(0, 200) }));
  // On the same hourly beat, in parallel (Vercel allows 30 s): the Sepolia treasury checks its gas
  // balance, and the trader acts on fresh signals inside its guardrails. Every decision goes to HCS.
  const fail = (e: unknown) => ({ error: String((e as Error).message).slice(0, 200) });
  const skipped = { skipped: "runs with the hourly ENS update" };
  const [treasury, trader] = "tx" in ens ? await Promise.all([rebalance().catch(fail), runTrader().catch(fail)]) : [skipped, skipped];
  // Then name new buyers under buyers.spread.eth (after the other Sepolia jobs, so nonces don't clash).
  const buyers = "tx" in ens ? await readTopic("ledger", 100).then((l) => syncBuyers(outsideBuyers(l))).catch(fail) : skipped;
  return c.json({ scored, hbarScored, refunds, ens, treasury, trader, buyers });
});

// For spread.eth: refunds as a share of outside signal sales since refunds were switched on.
function refundRate(ledger: Awaited<ReturnType<typeof readTopic>>): string {
  if (!refundsOn) return "off";
  const since = Date.parse(process.env.REFUNDS_SINCE!);
  const partners = swapPartners(ledger);
  const sales = ledger.filter(
    (m) => m.body.kind === "revenue" && m.body.product === "signal/divergence" && !m.body.internal && !m.body.reciprocal &&
      !OWN_ACCOUNTS.has(String(m.body.from)) && !partners.has(String(m.body.from)) && Date.parse(m.at) >= since,
  ).length;
  const refunds = ledger.filter((m) => m.body.kind === "expense" && m.body.product === "refund").length;
  return sales ? `${Math.round((refunds / sales) * 1000) / 10}% (${refunds} of ${sales} outside signal sales)` : `0% (no outside signal sales yet)`;
}

// For spread.eth: median net edge of a $1k round trip across recent signals that carry execution quotes.
function netEdgeMedian(signals: Awaited<ReturnType<typeof readTopic>>): string | undefined {
  const xs = signals
    .map((m) => (m.body.execution as { sizes?: { sizeUsd: number; netEdgeBps: number }[] } | undefined)?.sizes?.find((x) => x.sizeUsd === 1_000)?.netEdgeBps)
    .filter((x): x is number => typeof x === "number")
    .sort((a, b) => a - b);
  if (!xs.length) return undefined;
  const mid = xs.length / 2;
  const median = xs.length % 2 ? xs[Math.floor(mid)] : (xs[mid - 1] + xs[mid]) / 2;
  return `${Math.round(median * 10) / 10} bps at $1k (${xs.length} signals)`;
}

// Outside agents that have paid Spread, each named under buyers.spread.eth (Sepolia).
const outsideBuyers = (ledger: Awaited<ReturnType<typeof readTopic>>) => {
  const partners = swapPartners(ledger);
  return buyersFrom(ledger, OWN_ACCOUNTS, (m) => Boolean(m.body.reciprocal) || partners.has(String(m.body.from)));
};
app.get("/buyers", async (c) => {
  const buyers = outsideBuyers(await readTopic("ledger", 100));
  const named = await namedBuyers(buyers);
  return c.json({
    ens: BUYERS.name,
    note: "Counts cover the last 100 ledger messages. Names are registered hourly by Spread's agent key, which may only register names and set records under buyers.spread.eth.",
    buyers: buyers.map((b) => ({ ...b, named: named.has(b.account) })),
  });
});

// The trader's rules and its recent decisions (from HCS).
app.get("/trader", async (c) => {
  const decisions = (await readTopic("decisions", 100)).filter((m) => m.body.kind === "trade");
  return c.json({
    rules: RULES,
    venue: "SaucerSwap V1 on Hedera testnet (HBAR/USDC as a stand-in for the asset/USDC pool)",
    pending: decisions.filter((m) => m.body.status === "needs-approval" && !decisions.some((o) => o.body.approvalId === m.body.approvalId && o.body.status !== "needs-approval")).map((m) => ({ at: m.at, ...m.body })),
    recent: decisions.slice(0, 20).map((m) => ({ at: m.at, ...m.body, hashscan: typeof m.body.tx === "string" ? hashscan(`transaction/${m.body.tx.replace("@", "-").replace(/\.(\d+)$/, "-$1")}`) : undefined })),
  });
});

// A human approves a pending trade. Needs the TRADER_APPROVAL_TOKEN; guardrails run again first.
app.post("/trader/approve/:id", async (c) => {
  const token = process.env.TRADER_APPROVAL_TOKEN;
  if (!token || c.req.header("x-approval-token") !== token) return c.json({ error: "unauthorized" }, 401);
  return c.json(await approve(c.req.param("id"), "human"));
});

// Brand files (logo, icons, link-preview image), embedded at build time.
const brandFile = (name: string) => (c: Context) => {
  const f = BRAND[name];
  if (!f) return c.notFound();
  return c.body(Buffer.from(f.b64, "base64"), 200, { "content-type": f.type, "cache-control": "public, max-age=86400" });
};
app.get("/brand/:file", (c) => brandFile(c.req.param("file"))(c));
app.get("/favicon.svg", brandFile("favicon.svg"));
app.get("/favicon.ico", brandFile("favicon-32.png"));
app.get("/apple-touch-icon.png", brandFile("apple-touch-icon.png"));
app.get("/og.png", brandFile("og.png"));

// The live dashboard (for people) and the JSON behind it.
app.get("/dashboard", (c) => c.html(DASHBOARD_HTML));
app.get("/docs", (c) => c.html(docsPage()!));
app.get("/docs/", (c) => c.redirect("/docs", 301));
app.get("/docs/:slug", (c) => {
  const html = docsPage(c.req.param("slug"));
  return html ? c.html(html) : c.redirect("/docs");
});
app.get("/dashboard/data", async (c) => c.json(await dashboardData(OWN_ACCOUNTS, swapPartners(await readTopic("ledger", 100).catch(() => [])))));

// Retries are free. A buyer whose client times out and resends the same PAYMENT-SIGNATURE, or the
// same Idempotency-Key with a fresh payment, gets what the first payment already bought. This runs
// before the payment middleware, so the fresh payment is never settled. Requests are recognised by
// a hash of the payment header or of the key (with the path and query), kept in memory and on each
// signal's HCS record so a different server instance can find them too.
const REPLAYABLE = new Set(["/signal/divergence", "/signal/regime", "/signal/hbar", "/signal/usdt"]);
const replays = new Map<string, object>();
const payRef = (h: string) => createHash("sha256").update(h).digest("hex").slice(0, 16);
app.use(async (c, next) => {
  if (!REPLAYABLE.has(c.req.path)) return next();
  const { pay, idem, pid } = paid(c);
  if (!pay && !idem && !pid) return next();
  let body = (pay && replays.get(pay)) || (idem && replays.get(idem)) || (pid && replays.get(pid)) || undefined;
  if (!body) {
    const sold = (await readTopic("signals", 100))
      .filter((m) => (pay && m.body.pay === pay) || (idem && m.body.idem === idem) || (pid && m.body.pid === pid))
      .sort((a, b) => a.seq - b.seq);
    if (sold.length) {
      const items = sold.map(({ body: { v, kind, pay, idem, pid, product, trial, ...signal } }) => signal);
      body = c.req.path === "/signal/regime" ? { regimes: items, refused: [] } : { signals: items, refused: [] };
    }
  }
  if (!body) return next();
  c.header("x-spread-replay", "already paid");
  return c.json(body);
});
// Reputation before payment: every 402 carries Spread's scored record, so a buyer can judge past
// signals before paying for a new one. Every number links back to HCS. Cached for 5 minutes.
let repCache: { at: number; rep: Record<string, unknown> } | undefined;
async function reputation() {
  if (repCache && Date.now() - repCache.at < 5 * 60_000) return repCache.rep;
  const [s, hbar, usdt] = await Promise.all([hitRate(), hbarHitRate(), oracleHitRate("USDT/USD")]);
  const rep = {
    hitRate: s.hitRate,
    hits: s.hits,
    scored: s.scored,
    byScorer: s.byScorer,
    rule: "15 minutes after each tradeable signal, Spread re-prices both pools; a hit means at least half the gap closed. Scorer v2 signals count only if a $1k round trip was profitable after impact, fees and gas",
    ...(refundsOn ? { refund: "0.01 HBAR back to outside buyers if a scored divergence signal misses (once per payment, daily cap)" } : {}),
    hbar: { hitRate: hbar.hitRate, hits: hbar.hits, scored: hbar.scored, note: "HBAR/USD vs oracle, scored separately" },
    usdt: { hitRate: usdt.hitRate, hits: usdt.hits, scored: usdt.scored, note: "USDT/USD vs oracle, scored separately" },
    record: `${BASE_URL}/track-record`,
    outcomes: hashscan(`topic/${topics.outcomes}`),
    signer: signerAddress,
  };
  repCache = { at: Date.now(), rep };
  return rep;
}
app.use(async (c, next) => {
  await next();
  if (c.res.status !== 402) return;
  const rep = await reputation().catch(() => null);
  if (!rep) return;
  const body = await c.res.clone().json().catch(() => ({}));
  const headers = new Headers(c.res.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  headers.set("x-spread-reputation", `hit rate ${rep.hitRate ?? "n/a"}% (${rep.hits}/${rep.scored} scored); ${rep.record}`);
  c.res = new Response(JSON.stringify({ ...body, reputation: rep }), { status: 402, headers });
});
app.use(paymentMiddlewareFromHTTPServer(httpServer));

app.get("/signal/divergence", async (c) => {
  const q = c.req.query("pair");
  const list = (q ? [q] : pairs) as Pair[];
  if (list.some((p) => !pairs.includes(p))) return c.json({ error: `pair must be one of ${pairs.join(", ")}` }, 400);
  const results = await Promise.allSettled(list.map((p) => computeSignal(p)));
  const code = c.req.header("x-spread-trial");
  const trial = code && TRIAL_CODES.has(code) ? hashCode(code) : undefined;
  await Promise.all(
    results.flatMap((r) => (r.status === "fulfilled" ? [publish("signals", { kind: trial ? "trial" : "sold", ...(trial ? { trial } : {}), ...paid(c), ...payTx(c), ...r.value })] : [])),
  );
  return c.json(remember(c, {
    signals: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
    refused: results.flatMap((r, i) => (r.status === "rejected" ? [{ pair: list[i], reason: String(r.reason?.message ?? r.reason) }] : [])),
  }));
});

// Same signing scheme as the divergence signal: id = sha256 of the body, EIP-191 signature over the id.
app.get("/signal/regime", async (c) => {
  const q = c.req.query("pair");
  const list = (q ? [q] : pairs) as Pair[];
  if (list.some((p) => !pairs.includes(p))) return c.json({ error: `pair must be one of ${pairs.join(", ")}` }, 400);
  const results = await Promise.allSettled(
    list.map(async (p) => {
      const body = await regime(p);
      const id = `0x${createHash("sha256").update(JSON.stringify(body)).digest("hex")}` as const;
      return { id, ...body, signer: signerAddress, signature: await signId(id) };
    }),
  );
  const regimes = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  await Promise.all(regimes.map((r) => publish("signals", { kind: "sold", product: "regime", ...paid(c), ...r })));
  return c.json(remember(c, {
    regimes,
    refused: results.flatMap((r, i) => (r.status === "rejected" ? [{ pair: list[i], reason: String(r.reason?.message ?? r.reason) }] : [])),
  }));
});

// HBAR/USD: SaucerSwap pool vs Chainlink oracle on Hedera (oracle.ts). Same signing; not scored.
app.get("/signal/hbar", async (c) => {
  try {
    const s = await hbarOracleSignal();
    await publish("signals", { kind: "sold", product: "hbar-oracle", ...paid(c), ...s });
    return c.json(remember(c, { signals: [s], refused: [] }));
  } catch (e) {
    return c.json(remember(c, { signals: [], refused: [{ pair: "HBAR/USD", reason: String((e as Error).message ?? e) }] }));
  }
});

// USDT/USD: same lane as HBAR/USD (oracle.ts), a depeg check for stablecoin holders.
app.get("/signal/usdt", async (c) => {
  try {
    const s = await oracleSignal("USDT/USD");
    await publish("signals", { kind: "sold", product: "usdt-oracle", ...paid(c), ...s });
    return c.json(remember(c, { signals: [s], refused: [] }));
  } catch (e) {
    return c.json(remember(c, { signals: [], refused: [{ pair: "USDT/USD", reason: String((e as Error).message ?? e) }] }));
  }
});

// Free: the newest signal at least 15 minutes old, with its outcome. Must sit above /signal/:id.
app.get("/signal/delayed", async (c) => {
  const d = await delayedSignal();
  return d ? c.json(d) : c.json({ error: "no signal old enough yet" }, 404);
});

// Free: look up any published signal by id. HTML for browsers, JSON with ?format=json or Accept: application/json.
app.get("/signal/:id", async (c) => {
  const id = c.req.param("id").toLowerCase();
  if (!isSignalId(id)) return c.json({ error: "id must be 0x followed by 64 hex characters" }, 400);
  const data = await lookupSignal(id);
  const wantsJson = c.req.query("format") === "json" || !(c.req.header("accept") ?? "").includes("text/html");
  if (wantsJson) return data ? c.json(data) : c.json({ error: "signal not found" }, 404);
  return c.html(signalPage(id, data), data ? 200 : 404);
});

// The payer's Hedera transaction id, so a refund can find who paid for a signal (see refunds.ts).
function payTx(c: Context): { tx?: string } {
  const tx = paymentTx(c.req.header("payment-signature") ?? c.req.header("x-payment"));
  return tx ? { tx } : {};
}

// Short refs for the payment, the Idempotency-Key and the payment-identifier id behind this request
// (see the replay middleware). Keys are scoped to the path and query, so one key can't buy two products.
function paid(c: Context): { pay?: string; idem?: string; pid?: string } {
  const sig = c.req.header("payment-signature") ?? c.req.header("x-payment");
  const key = c.req.header("idempotency-key");
  const u = new URL(c.req.url);
  const scope = (k: string) => payRef(`${k} ${u.pathname}${u.search}`);
  const id = sig ? paymentId(sig) : undefined;
  return { ...(sig ? { pay: payRef(sig) } : {}), ...(key ? { idem: scope(key) } : {}), ...(id ? { pid: scope(`pid:${id}`) } : {}) };
}
function paymentId(sig: string): string | undefined {
  try {
    const id = JSON.parse(Buffer.from(sig, "base64").toString()).extensions?.[PAYMENT_IDENTIFIER]?.info?.id;
    return typeof id === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
function remember<T extends object>(c: Context, body: T): T {
  for (const ref of Object.values(paid(c))) replays.set(ref, body);
  while (replays.size > 500) replays.delete(replays.keys().next().value!);
  return body;
}

function must(name: string): string {
  const v = process.env[name];
  if (!v || v.includes("xxxxx")) throw new Error(`Set ${name} in .env`);
  return v;
}

app.get("/brief", async (c) => {
  const results = await Promise.allSettled(pairs.map((p) => computeSignal(p)));
  const signals = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!signals.length) return c.json({ error: "no fresh quotes right now" }, 503);
  await Promise.all(signals.map((s) => publish("signals", { kind: "sold", product: "brief", ...s })));
  const read = await brief(signals).catch((e) => ({ error: String((e as Error).message) }));
  return c.json({ signals, brief: read });
});
