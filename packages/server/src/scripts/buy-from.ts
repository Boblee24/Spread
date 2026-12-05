// Spread buys from another agent over x402 (HBAR or testnet USDC, Hedera testnet), paying from its own account,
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
const USDC = "0.0.429274";
// Caps per purchase: 0.01 HBAR, or $0.01 in testnet USDC. HBAR is preferred when a seller offers both.
const CAPS: Record<string, string> = { "0.0.0": "1000000", [USDC]: "10000" };

const http = new x402HTTPClient(
  x402Client.fromConfig({
    schemes: [{ network: NETWORK, client: new ExactHederaScheme(createClientHederaSigner(accountId.toString(), privateKey, { network: NETWORK })) }],
    spendControls: { allowedAssets: Object.entries(CAPS).map(([asset, max]) => ({ network: NETWORK, asset, maxAmountPerPayment: max })) },
  }),
);

const first = await fetch(url, { signal: AbortSignal.timeout(20_000) });
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
const offer = ["0.0.0", USDC].map((a) => required.accepts?.find((o) => o.network === NETWORK && o.asset === a && BigInt(o.amount) <= BigInt(CAPS[a]))).find(Boolean);
if (!offer) throw new Error(`no offer within caps: ${JSON.stringify(required.accepts?.map((o) => [o.asset, o.amount]))}`);
const isHbar = offer.asset === "0.0.0";
console.log("paying", offer.amount, isHbar ? "tinybar" : "USDC units", "to", offer.payTo);

const paid = await fetch(url, { headers: http.encodePaymentSignatureHeader(await http.createPaymentPayload({ ...required, accepts: [offer] })), signal: AbortSignal.timeout(30_000) });
const text = await paid.text();
console.log("status", paid.status, text.slice(0, 400));
if (!paid.ok) process.exit(1);

const receipt = paid.headers.get("payment-response");
const tx = receipt ? String(JSON.parse(Buffer.from(receipt, "base64").toString()).transaction ?? "") || null : null;
await publish("ledger", {
  kind: "expense",
  ...(isHbar ? { asset: "HBAR", tinybar: offer.amount } : { asset: "USDC", tokenId: USDC, units: offer.amount, usd: Number(offer.amount) / 1e6 }),
  to: offer.payTo,
  tx,
  product: label,
  url,
  ...(reciprocal ? { reciprocal: true } : {}),
});
console.log("tx:", tx, "booked on ledger");
process.exit(0); // the Hedera client keeps the process alive otherwise
