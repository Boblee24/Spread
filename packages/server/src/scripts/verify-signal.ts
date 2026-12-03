// Verify a Spread signal: recompute its id from the body and check the signature.
// Usage: npx tsx src/scripts/verify-signal.ts '<signal json>'
import { createHash } from "node:crypto";
import { verifyMessage } from "viem";

const sig = JSON.parse(process.argv[2]);
const { id, signer, signature, ...body } = sig;
const expected = "0x" + createHash("sha256").update(JSON.stringify(body)).digest("hex");
const ok = expected === id && (await verifyMessage({ address: signer, message: { raw: id }, signature }));
console.log(ok ? `valid, signed by ${signer}` : "INVALID");
