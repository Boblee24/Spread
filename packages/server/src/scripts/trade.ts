// Run the trader once. Flags: --dry (decide, write nothing), --size <hbar> (force a size,
// e.g. to show the per-trade cap refusing it), --approve <approvalId> (approve a pending trade).
import { approve, RULES, runTrader } from "../trader.js";
const arg = (f: string) => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : undefined);
console.log("rules", RULES);
const id = arg("--approve");
const size = arg("--size");
console.log(id ? await approve(id, "cli") : await runTrader({ dryRun: process.argv.includes("--dry"), size: size ? Number(size) : undefined }));
process.exit(0); // the Hedera client keeps the process open
