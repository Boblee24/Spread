// Runs the buyer-naming pass once, outside the hourly job: tsx --env-file=.env packages/server/src/scripts/buyers-sync.ts
import { buyersFrom, syncBuyers } from "../buyers.js";
import { readTopic } from "../hcs.js";

const own = new Set([process.env.HEDERA_ACCOUNT_ID, ...(process.env.OWN_ACCOUNTS || process.env.BUYER_ACCOUNT_ID || "").split(",")].map((s) => (s ?? "").trim()).filter(Boolean));
const ledger = await readTopic("ledger", 100);
const partners = new Set(ledger.filter((m) => m.body.kind === "expense" && m.body.reciprocal).map((m) => String(m.body.to)));
const buyers = buyersFrom(ledger, own, (m) => Boolean(m.body.reciprocal) || partners.has(String(m.body.from)));
console.log(buyers.map((b) => `${b.name} ${b.relationship} x${b.purchases}`).join("\n"));
if (!process.env.DRY) console.log(await syncBuyers(buyers));
process.exit(0);
