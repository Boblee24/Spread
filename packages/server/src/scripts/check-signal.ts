// Print current signals without the paywall (dev check).
import { computeSignal, pairs } from "../signal.js";
for (const p of pairs) {
  try {
    console.log(JSON.stringify(await computeSignal(p)));
  } catch (e) {
    console.log(p, "refused:", (e as Error).message);
  }
}
