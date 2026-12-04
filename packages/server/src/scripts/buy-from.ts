// Spread buys from another agent over x402 (HBAR, Hedera testnet), paying from its own account,
// and books the cost on the HCS ledger. Swaps with other teams are marked reciprocal.
// Usage: npx tsx --env-file=.env packages/server/src/scripts/buy-from.ts <url> [label] [--reciprocal]
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { accountId, privateKey } from "../hedera.js";
import { publish } from "../hcs.js";

const [url, label = "purchase"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const reciprocal = process.argv.includes("--reciprocal");
if (!url) throw new Error("usage: buy-from.ts <url> [label] [--reciprocal]");

const NETWORK = "hedera:testnet" as const;
const MAX_TINYBAR = "200000"; // 0.002 HBAR cap per purchase

const http = new x402HTTPClient(
  x402Client.fromConfig({
    schemes: [{ network: NETWORK, client: new ExactHederaScheme(createClientHederaSigner(accountId.toString(), privateKey, { network: NETWORK })) }],
    spendControls: { allowedAssets: [{ network: NETWORK, asset: "0.0.0", maxAmountPerPayment: MAX_TINYBAR }] },
  }),
);

const first = await fetch(url, { signal: AbortSignal.timeout(20_000) });
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
const offer = required.accepts?.[0];
console.log("paying", offer?.amount, "tinybar to", offer?.payTo);

const paid = await fetch(url, { headers: http.encodePaymentSignatureHeader(await http.createPaymentPayload(required)), signal: AbortSignal.timeout(30_000) });
const text = await paid.text();
console.log("status", paid.status, text.slice(0, 400));
if (!paid.ok) process.exit(1);

const receipt = paid.headers.get("payment-response");
const tx = receipt ? String(JSON.parse(Buffer.from(receipt, "base64").toString()).transaction ?? "") || null : null;
await publish("ledger", {
  kind: "expense",
  asset: "HBAR",
  tinybar: String(offer?.amount ?? ""),
  to: offer?.payTo,
  tx,
  product: label,
  url,
  ...(reciprocal ? { reciprocal: true } : {}),
});
console.log("tx:", tx, "booked on ledger");
process.exit(0); // the Hedera client keeps the process alive otherwise
