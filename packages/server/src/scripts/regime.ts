// Print the current volatility regime for every pair.
import { pairs } from "../signal.js";
import { regime } from "../regime.js";
for (const p of pairs) console.log(await regime(p));
process.exit(0);
