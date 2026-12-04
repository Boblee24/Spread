// Retry test: pay for one signal, then send the identical request (same PAYMENT-SIGNATURE) again,
// as a buyer's HTTP client would after a timeout. Reports what each attempt returned and how many
// transfers actually left the buyer's account, read from the mirror node.
// Usage: npm run retry -w @spread/client -- [url]
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";
import { createHash } from "node:crypto";
import { verifyMessage } from "viem";

const url = process.argv[2] || "https://spread-agent.vercel.app/signal/divergence?pair=ETH/USD";
const network = "hedera:testnet" as const;
const accountId = process.env.BUYER_ACCOUNT_ID!;
const raw = process.env.BUYER_PRIVATE_KEY!.trim();
const key = raw.startsWith("30") && raw.length > 66 ? PrivateKey.fromStringDer(raw) : PrivateKey.fromStringECDSA(raw);
const http = new x402HTTPClient(
  x402Client.fromConfig({
    schemes: [{ network, client: new ExactHederaScheme(createClientHederaSigner(accountId, key, { network })) }],
    spendControls: { allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment: "10000000" }] },
  }),
);

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
const since = (Date.now() / 1000 - 5).toFixed(9);

const first = await fetch(url);
const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
// IDEM=1 tests the other kind of retry: same Idempotency-Key, but a fresh payment each time.
const IDEM = process.env.IDEM ? `retry-test-${Date.now()}` : undefined;
// PID=1: same payment-identifier id (x402 extension) inside the payload, fresh payment each time.
const PID = process.env.PID ? `retry_test_${Date.now()}_pid` : undefined;
const pay = async () => {
  const payload = await http.createPaymentPayload(required);
  if (PID) payload.extensions = { ...payload.extensions, "payment-identifier": { info: { required: false, id: PID } } };
  return { ...http.encodePaymentSignatureHeader(payload), ...(IDEM ? { "Idempotency-Key": IDEM } : {}) };
};
let headers = await pay();

// RETRY_URL (optional) sends the retry to another server, e.g. a fresh instance, after RETRY_DELAY ms.
const attempt = async (label: string, to = url) => {
  const r = await fetch(to, { headers });
  const receipt = r.headers.get("payment-response");
  const tx = receipt ? JSON.parse(Buffer.from(receipt, "base64").toString()).transaction : null;
  const body = await r.json().catch(() => null);
  const ids = (body?.signals ?? []).map((s: { id: string }) => s.id.slice(0, 10));
  for (const s of body?.signals ?? []) {
    const { id, signer, signature, ...rest } = s;
    const ok = "0x" + createHash("sha256").update(JSON.stringify(rest)).digest("hex") === id && (await verifyMessage({ address: signer, message: { raw: id }, signature }));
    console.log(`  ${label.trim()} signal ${id.slice(0, 10)} signature ${ok ? "valid" : "INVALID"}${r.headers.get("x-spread-replay") ? " (replay)" : ""}`);
  }
  console.log(`${label}: ${r.status} tx=${tx ?? "-"} signals=${ids.join(",") || JSON.stringify(body).slice(0, 120)}`);
  return { status: r.status, tx, ids };
};
const a = await attempt("first ");
if (process.env.RETRY_DELAY) {
  console.log(`waiting ${process.env.RETRY_DELAY} ms; restart the server now if testing a fresh instance`);
  await new Promise((r) => setTimeout(r, Number(process.env.RETRY_DELAY)));
}
if (IDEM || PID) headers = await pay();
const b = await attempt("retry ", process.env.RETRY_URL || url);

// Count debits from the buyer to the seller since the test began (mirror node lags a few seconds).
await new Promise((r) => setTimeout(r, 8000));
const payTo = required.accepts[0].payTo;
const txs = (await (await fetch(`${MIRROR}/transactions?account.id=${accountId}&timestamp=gt:${since}&transactiontype=CRYPTOTRANSFER&limit=25`)).json()).transactions ?? [];
const paid = txs.filter((t: { result: string; transfers: { account: string; amount: number }[] }) =>
  t.result === "SUCCESS" && t.transfers.some((x) => x.account === payTo && x.amount > 0));
console.log(`charged ${paid.length} time(s): ${paid.map((t: { transaction_id: string }) => t.transaction_id).join(", ")}`);
console.log(paid.length === 1 && b.status === 200 ? "PASS: retry served without a second charge" : paid.length > 1 ? "FAIL: charged twice" : `retry returned ${b.status}`);
void a;
