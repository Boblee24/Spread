import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer, x402ResourceServer } from "@x402/hono";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import type { Network } from "@x402/core/types";
import { computeSignal, pairs } from "./signal.js";
import type { Pair } from "./prices.js";
import { recordSale, sales } from "./sales.js";
import { signerAddress } from "./signer.js";
import { publish, topics } from "./hcs.js";
import { hashscan } from "./hedera.js";

const NETWORK = (process.env.X402_NETWORK || "hedera:testnet") as Network;
const PAY_TO = must("HEDERA_ACCOUNT_ID");
const PRICE = process.env.PRICE_TINYBAR || "1000000"; // 0.01 HBAR
const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://api.testnet.blocky402.com";

// Accounts the team controls (test buyers). Their payments are logged but marked internal.
const OWN_ACCOUNTS = new Set([PAY_TO, ...(process.env.OWN_ACCOUNTS || process.env.BUYER_ACCOUNT_ID || "").split(",")].map((s) => s.trim()).filter(Boolean));

// One-time codes for a free first call (header: X-Spread-Trial).
const trialCodes = new Set((process.env.TRIAL_CODES || "").split(",").map((s) => s.trim()).filter(Boolean));

const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL }))
  .register(NETWORK, new ExactHederaScheme())
  .onAfterSettle(async ({ result }) => {
    if (!result.success) return;
    recordSale({ payer: result.payer, tx: result.transaction, network: result.network, amount: PRICE });
    // Our own test wallets are flagged so they're never counted as outside revenue.
    const internal = OWN_ACCOUNTS.has(String(result.payer));
    void publish("ledger", { kind: "revenue", asset: "HBAR", tinybar: PRICE, from: result.payer, internal, tx: result.transaction, product: "signal/divergence" });
  });

const routes = {
  "GET /signal/divergence": {
    accepts: { scheme: "exact", network: NETWORK, payTo: PAY_TO, price: { asset: "0.0.0", amount: PRICE } },
    description: "Signed cross-venue price divergence (SaucerSwap vs Uniswap) for ETH/USD and BTC/USD, in bps with confidence.",
    mimeType: "application/json",
    serviceName: "Spread",
    tags: ["price", "signal", "defi", "arbitrage", "hedera"],
  },
};

const httpServer = new x402HTTPResourceServer(resourceServer, routes).onProtectedRequest(async (ctx) => {
  const code = ctx.adapter.getHeader("x-spread-trial");
  if (code && trialCodes.delete(code)) {
    console.log(`trial code used: ${code}`);
    return { grantAccess: true };
  }
});

const app = new Hono();

app.get("/", (c) =>
  c.json({
    name: "Spread",
    about: "Sells signed cross-venue price-divergence signals to agents over x402 on Hedera.",
    paid: { "GET /signal/divergence?pair=ETH/USD": `${Number(PRICE) / 1e8} HBAR (${NETWORK})` },
    free: ["GET /track-record", "GET /health"],
    hcsTopics: topics,
    pairs,
    payTo: PAY_TO,
    signer: signerAddress,
    verify: "id = sha256(JSON of the signal minus id/signer/signature); signature = EIP-191 personal_sign over the id bytes, by signer (the EVM address of payTo).",
  }),
);
app.get("/health", (c) => c.json({ ok: true }));
app.get("/track-record", (c) =>
  c.json({
    sales: sales().length,
    recent: sales().slice(-20),
    topics: Object.fromEntries(Object.entries(topics).map(([k, id]) => [k, { id, hashscan: hashscan(`topic/${id}`) }])),
  }),
);

app.use(paymentMiddlewareFromHTTPServer(httpServer));

app.get("/signal/divergence", async (c) => {
  const q = c.req.query("pair");
  const list = (q ? [q] : pairs) as Pair[];
  if (list.some((p) => !pairs.includes(p))) return c.json({ error: `pair must be one of ${pairs.join(", ")}` }, 400);
  const results = await Promise.allSettled(list.map(computeSignal));
  const trial = Boolean(c.req.header("x-spread-trial"));
  for (const r of results) if (r.status === "fulfilled") void publish("signals", { kind: trial ? "trial" : "sold", ...r.value });
  return c.json({
    signals: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
    refused: results.flatMap((r, i) => (r.status === "rejected" ? [{ pair: list[i], reason: String(r.reason?.message ?? r.reason) }] : [])),
  });
});

const port = Number(process.env.PORT || 3402);
serve({ fetch: app.fetch, port }, () => console.log(`Spread on http://localhost:${port} (payTo ${PAY_TO}, ${NETWORK})`));

function must(name: string): string {
  const v = process.env[name];
  if (!v || v.includes("xxxxx")) throw new Error(`Set ${name} in .env`);
  return v;
}
