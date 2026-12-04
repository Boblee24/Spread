// UCP (Universal Commerce Protocol) business profile at /.well-known/ucp, so agent platforms that read
// UCP can discover what Spread sells and how it gets paid. UCP defines shopping capabilities and
// card/wallet payment handlers; it has no data-API or x402 entries, so Spread declares its own under
// its reverse-domain namespace, as the spec requires for vendor capabilities.

const UCP_VERSION = "2026-08-25";
const VERSION = "2026-12-04"; // Spread's own capability versions
const NS = "app.vercel.spread-agent";
const DOCS = "https://github.com/Boblee24/Spread#readme";

export function ucpProfile(base: string, opts: { network: string; payTo: string; facilitator: string; price: string; briefPrice: string }) {
  const capability = (name: string, path: string, price: string, schema: string) => [
    { version: VERSION, spec: DOCS, schema: `${base}/schemas/${schema}.json`, config: { method: "GET", endpoint: `${base}${path}`, price_tinybar: price, asset: "HBAR" } },
  ];
  return {
    ucp: {
      version: UCP_VERSION,
      services: {
        [`${NS}.signals`]: [
          { version: VERSION, spec: DOCS, transport: "rest", endpoint: base, schema: `${base}/schemas/signal.json` },
        ],
      },
      capabilities: {
        [`${NS}.divergence`]: capability("divergence", "/signal/divergence", opts.price, "signal"),
        [`${NS}.regime`]: capability("regime", "/signal/regime", opts.price, "regime"),
        [`${NS}.brief`]: capability("brief", "/brief", opts.briefPrice, "brief"),
      },
      payment_handlers: {
        [`${NS}.x402_hedera`]: [
          {
            id: `x402-${opts.network}`,
            version: VERSION,
            spec: "https://docs.x402.org",
            available_instruments: [{ type: "x402", constraints: { network: opts.network, asset: "0.0.0", scheme: "exact" } }],
            config: { pay_to: opts.payTo, facilitator: opts.facilitator, flow: "GET -> 402 PAYMENT-REQUIRED -> retry with PAYMENT-SIGNATURE" },
          },
        ],
      },
    },
  };
}

// Small JSON Schemas for what each capability returns (one item of the response array).
const signed = {
  id: { type: "string", description: "sha256 of the item minus id/signer/signature" },
  signer: { type: "string", description: "EVM address; EIP-191 signature over the id bytes" },
  signature: { type: "string" },
};
export const SCHEMAS: Record<string, object> = {
  signal: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Spread divergence signal",
    type: "object",
    required: ["id", "pair", "saucerswap", "uniswap", "divergenceBps", "costBps", "tradeable", "confidence", "createdAt", "signer", "signature"],
    properties: {
      pair: { enum: ["ETH/USD", "BTC/USD"] },
      saucerswap: { type: "number" },
      uniswap: { type: "number" },
      divergenceBps: { type: "number", description: "(saucerswap - uniswap) / uniswap, basis points" },
      direction: { enum: ["saucerswap-rich", "saucerswap-cheap", "flat"] },
      costBps: { type: "number", description: "round-trip pool fees" },
      tradeable: { type: "boolean" },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      horizonMinutes: { type: "number" },
      createdAt: { type: "string", format: "date-time" },
      ...signed,
    },
  },
  regime: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Spread volatility regime",
    type: "object",
    required: ["id", "pair", "regime", "annualVolPct", "at", "signer", "signature"],
    properties: {
      pair: { enum: ["ETH/USD", "BTC/USD"] },
      regime: { enum: ["calm", "normal", "stressed"] },
      annualVolPct: { type: "number" },
      maxMove5mBps: { type: "number" },
      windowMinutes: { type: "number" },
      source: { type: "string" },
      at: { type: "string", format: "date-time" },
      ...signed,
    },
  },
  brief: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Spread brief",
    type: "object",
    required: ["signals", "brief"],
    properties: {
      signals: { type: "array", items: { $ref: "signal.json" } },
      brief: {
        type: "object",
        properties: { text: { type: "string" }, model: { type: "string" }, cost: { type: "object" }, tx: { type: ["string", "null"] } },
      },
    },
  },
};
