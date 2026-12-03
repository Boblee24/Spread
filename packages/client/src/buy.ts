// Buy one Spread signal over x402 on Hedera.
// Usage: npm run buy -- [url]   (defaults to http://localhost:3402/signal/divergence)
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";

const url = process.argv[2] || "http://localhost:3402/signal/divergence";
const network = (process.env.X402_NETWORK || "hedera:testnet") as "hedera:testnet";
const accountId = process.env.BUYER_ACCOUNT_ID!;
if (!accountId || !process.env.BUYER_PRIVATE_KEY) throw new Error("Set BUYER_ACCOUNT_ID and BUYER_PRIVATE_KEY in .env");
const raw = process.env.BUYER_PRIVATE_KEY.trim();
// Portal shows the ECDSA key as hex (0x...) or DER (3030...)
const key = raw.startsWith("30") && raw.length > 66 ? PrivateKey.fromStringDer(raw) : PrivateKey.fromStringECDSA(raw);

const signer = createClientHederaSigner(accountId, key, { network });
// HBAR (asset 0.0.0) isn't a default asset, so allow it explicitly, capped at 0.1 HBAR per payment.
const MAX_TINYBAR = process.env.MAX_TINYBAR || "10000000";
const client = x402Client.fromConfig({
  schemes: [{ network, client: new ExactHederaScheme(signer) }],
  spendControls: { allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment: MAX_TINYBAR }] },
});
const http = new x402HTTPClient(client);

const first = await fetch(url);
if (first.status !== 402) {
  console.log(first.status, await first.text());
  process.exit(0);
}
const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.clone().json().catch(() => undefined));
console.log("402: paying", required.accepts?.[0]?.amount, "tinybar to", required.accepts?.[0]?.payTo);

const payload = await http.createPaymentPayload(required);
const paid = await fetch(url, { headers: http.encodePaymentSignatureHeader(payload) });
console.log("status", paid.status);
console.log(JSON.stringify(await paid.clone().json().catch(() => paid.text()), null, 2));
const receipt = paid.headers.get("payment-response");
if (receipt) {
  const settle = JSON.parse(Buffer.from(receipt, "base64").toString());
  // HashScan wants 0.0.x-seconds-nanos rather than 0.0.x@seconds.nanos
  const [acct, ts] = String(settle.transaction).split("@");
  const hashscanId = ts ? `${acct}-${ts.replace(".", "-")}` : settle.transaction;
  console.log("tx:", settle.transaction, `https://hashscan.io/testnet/transaction/${hashscanId}`);
}
