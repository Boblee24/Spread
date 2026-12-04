import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { accountId, privateKey } from "./hedera.js";
import { publish } from "./hcs.js";
import type { Signal } from "./signal.js";

// Spread buys its own input: a short plain-English read of the signals from Rhizo, an LLM
// sold per request over x402 on Hedera testnet ($0.003 in testnet USDC since 4 Dec 18:00 UTC, was $0.002; paid from Spread's account).
const RHIZO_URL = process.env.RHIZO_URL || "https://api.rhizo.reza.dev/v1/chat/completions";
const RHIZO_MODEL = process.env.RHIZO_MODEL || "nvidia/nemotron-3.5-bolt";
const NETWORK = "hedera:testnet" as const;
export const TESTNET_USDC = "0.0.429274"; // 6 decimals
const MAX_USDC_UNITS = "10000"; // never pay more than $0.01 for one brief

let http: x402HTTPClient | undefined;
function client() {
  http ??= new x402HTTPClient(
    x402Client.fromConfig({
      schemes: [{ network: NETWORK, client: new ExactHederaScheme(createClientHederaSigner(accountId.toString(), privateKey, { network: NETWORK })) }],
      spendControls: { allowedAssets: [{ network: NETWORK, asset: TESTNET_USDC, maxAmountPerPayment: MAX_USDC_UNITS }] },
    }),
  );
  return http;
}

export type Brief = { text: string; model: string; cost: { asset: string; units: string; usd: number }; tx: string | null };

export async function brief(signals: Signal[]): Promise<Brief> {
  const body = JSON.stringify({
    model: RHIZO_MODEL,
    max_tokens: 200,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content:
          "You explain cross-venue price gaps to trading agents. Use only the numbers given. Two or three short sentences, no advice. " +
          "divergenceBps = (saucerswap - uniswap)/uniswap in basis points. costBps = pool fees for a round trip; tradeable = gap > costBps.",
      },
      { role: "user", content: JSON.stringify(signals.map(({ signature, signer, id, ...s }) => s)) },
    ],
  });
  const init = { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(20_000) };

  const first = await fetch(RHIZO_URL, init);
  if (first.status !== 402) throw new Error(`rhizo: expected 402, got ${first.status}`);
  const h = client();
  const required = h.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
  const units = String(required.accepts?.[0]?.amount ?? "");
  const payload = await h.createPaymentPayload(required);
  const paid = await fetch(RHIZO_URL, { ...init, signal: AbortSignal.timeout(25_000), headers: { ...init.headers, ...h.encodePaymentSignatureHeader(payload) } });
  if (!paid.ok) throw new Error(`rhizo: ${paid.status} ${(await paid.text()).slice(0, 200)}`);

  const out = (await paid.json()) as { model?: string; choices?: Array<{ message?: { content?: string } }> };
  const receipt = paid.headers.get("payment-response");
  const tx = receipt ? String(JSON.parse(Buffer.from(receipt, "base64").toString()).transaction ?? "") || null : null;
  const cost = { asset: TESTNET_USDC, units, usd: Number(units) / 1e6 };

  // Spending goes on the same public ledger as revenue.
  await publish("ledger", { kind: "expense", asset: "USDC", tokenId: TESTNET_USDC, units, usd: cost.usd, to: required.accepts?.[0]?.payTo, tx, product: "rhizo/chat" });
  return { text: (out.choices?.[0]?.message?.content ?? "").trim(), model: out.model ?? RHIZO_MODEL, cost, tx };
}
