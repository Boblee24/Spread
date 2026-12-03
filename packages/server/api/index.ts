// Vercel entry (Node.js runtime: the Hedera SDK needs gRPC, which Edge doesn't have).
// vercel.json rewrites every path here; Hono routes it.
import { handle } from "@hono/node-server/vercel";
import { app } from "../src/app.js";

export default handle(app);
