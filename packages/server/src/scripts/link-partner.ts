// Records on the HCS ledger that a buyer account belongs to a swap partner that sells from another
// account, so its purchases are labelled "swap", not "outside". Evidence should be public (e.g. the
// partner's own ledger entry naming the payment).
// Usage: tsx --env-file=.env packages/server/src/scripts/link-partner.ts <buyer account> <seller account> <evidence url>
import { publish } from "../hcs.js";

const [account, sellsFrom, evidence] = process.argv.slice(2);
if (!/^0\.0\.\d+$/.test(account ?? "") || !/^0\.0\.\d+$/.test(sellsFrom ?? "") || !evidence) throw new Error("usage: link-partner.ts <buyer> <seller> <evidence url>");
console.log("seq", await publish("ledger", { kind: "partner", account, sellsFrom, evidence }));
process.exit(0);
