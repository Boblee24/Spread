// Show the treasury plan; pass --execute to run it (one swap at most).
import { formatEther, formatUnits } from "viem";
import { plan, rebalance } from "../treasury.js";
const p = await plan();
console.log({ action: p.action, amount: p.amount.toString(), eth: formatEther(p.eth), usdc: formatUnits(p.usdc, 6), reason: p.reason });
if (process.argv.includes("--execute")) console.log(await rebalance(p));
process.exit(0); // the Hedera client keeps the process open
