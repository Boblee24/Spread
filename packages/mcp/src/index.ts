#!/usr/bin/env -S npx tsx
// Spread MCP server: lets Claude, Cursor or any MCP client buy Spread's signed divergence
// signals over x402 on Hedera testnet, paying from the user's own account.
// Env: HEDERA_ACCOUNT_ID, HEDERA_PRIVATE_KEY (the buyer's ECDSA key), optional SPREAD_URL,
// MAX_TINYBAR (per-payment cap, default 0.1 HBAR), SPREAD_TRIAL_CODE (one free call).
// stdout carries the MCP protocol, so anything else goes to stderr.
import { createHash } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { verifyMessage } from "viem";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";

const BASE = (process.env.SPREAD_URL || "https://spread-agent.vercel.app").replace(/\/$/, "");
const NETWORK = "hedera:testnet" as const;
const MAX_TINYBAR = process.env.MAX_TINYBAR || "10000000";
const TRIAL = process.env.SPREAD_TRIAL_CODE;

let http: x402HTTPClient | undefined;
function payer(): x402HTTPClient {
  if (http) return http;
  const accountId = process.env.HEDERA_ACCOUNT_ID;
  const raw = process.env.HEDERA_PRIVATE_KEY?.trim();
  if (!accountId || !raw) throw new Error("Set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY (a Hedera testnet ECDSA account) in the MCP server's env.");
  // The portal shows ECDSA keys as hex (0x...) or DER (3030...).
  const key = raw.startsWith("30") && raw.length > 66 ? PrivateKey.fromStringDer(raw) : PrivateKey.fromStringECDSA(raw);
  http = new x402HTTPClient(
    x402Client.fromConfig({
      schemes: [{ network: NETWORK, client: new ExactHederaScheme(createClientHederaSigner(accountId, key, { network: NETWORK })) }],
      spendControls: { allowedAssets: [{ network: NETWORK, asset: "0.0.0", maxAmountPerPayment: MAX_TINYBAR }] },
    }),
  );
  return http;
}

type Signal = Record<string, unknown> & { id: string; signer: `0x${string}`; signature: `0x${string}` };

// id = sha256 of the signal minus id/signer/signature; signature = EIP-191 over the id bytes.
async function verify(s: Signal): Promise<boolean> {
  const { id, signer, signature, ...body } = s;
  const expected = "0x" + createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return expected === id && verifyMessage({ address: signer, message: { raw: id as `0x${string}` }, signature }).catch(() => false);
}

// HashScan wants 0.0.x-seconds-nanos rather than 0.0.x@seconds.nanos.
const hashscan = (tx: string) => {
  const [acct, ts] = tx.split("@");
  return `https://hashscan.io/testnet/transaction/${ts ? `${acct}-${ts.replace(".", "-")}` : tx}`;
};

async function buy(path: string) {
  const url = `${BASE}${path}`;
  const headers: Record<string, string> = TRIAL ? { "x-spread-trial": TRIAL } : {};
  const first = await fetch(url, { headers });
  if (first.ok) return { body: await first.json(), payment: TRIAL ? "free trial call" : "none" };
  if (first.status !== 402) throw new Error(`${first.status} ${(await first.text()).slice(0, 200)}`);

  const h = payer();
  const required = h.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
  const payload = await h.createPaymentPayload(required);
  const paid = await fetch(url, { headers: { ...headers, ...h.encodePaymentSignatureHeader(payload) } });
  if (!paid.ok) throw new Error(`payment failed: ${paid.status} ${(await paid.text()).slice(0, 200)}`);
  const receipt = paid.headers.get("payment-response");
  const tx = receipt ? String(JSON.parse(Buffer.from(receipt, "base64").toString()).transaction ?? "") : "";
  const tinybar = Number(required.accepts?.[0]?.amount ?? 0);
  return { body: await paid.json(), payment: { hbar: tinybar / 1e8, to: required.accepts?.[0]?.payTo, tx, hashscan: tx ? hashscan(tx) : null } };
}

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: String((e as Error).message ?? e) }] });

const server = new McpServer({ name: "spread", version: "0.1.0" });

server.registerTool(
  "get_divergence",
  {
    description:
      "Buy a signed cross-venue price-divergence signal (SaucerSwap on Hedera vs Uniswap) for 0.01 testnet HBAR, paid over x402 from your Hedera account. " +
      "divergenceBps > 0 means SaucerSwap is above Uniswap. costBps is the round-trip pool fee; tradeable is true only when the gap beats it. " +
      "Each signal's signature is checked before it is returned.",
    inputSchema: { pair: z.enum(["ETH/USD", "BTC/USD"]).optional().describe("Omit for every pair.") },
  },
  async ({ pair }) => {
    try {
      const { body, payment } = await buy(`/signal/divergence${pair ? `?pair=${encodeURIComponent(pair)}` : ""}`);
      const signals = (body.signals ?? []) as Signal[];
      const checked = await Promise.all(signals.map(async (s) => ({ ...s, verified: await verify(s) })));
      return text({ signals: checked, refused: body.refused ?? [], payment });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "get_regime",
  {
    description:
      "Buy a signed volatility regime (calm / normal / stressed) for 0.01 testnet HBAR, paid over x402. Computed from 2 hours of 5-minute TWAPs " +
      "from the Uniswap v3 oracle; annualVolPct is the realised volatility. Signatures are checked before returning.",
    inputSchema: { pair: z.enum(["ETH/USD", "BTC/USD"]).optional().describe("Omit for every pair.") },
  },
  async ({ pair }) => {
    try {
      const { body, payment } = await buy(`/signal/regime${pair ? `?pair=${encodeURIComponent(pair)}` : ""}`);
      const regimes = (body.regimes ?? []) as Signal[];
      const checked = await Promise.all(regimes.map(async (r) => ({ ...r, verified: await verify(r) })));
      return text({ regimes: checked, refused: body.refused ?? [], payment });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "get_track_record",
  {
    description: "Free. Spread's public record from Hedera HCS: sales, outside buyers, and the hit rate of signals scored after their horizon.",
    inputSchema: {},
  },
  async () => {
    try {
      const r = await fetch(`${BASE}/track-record`);
      if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
      return text(await r.json());
    } catch (e) {
      return fail(e);
    }
  },
);

await server.connect(new StdioServerTransport());
console.error(`spread-mcp ready (${BASE})`);
