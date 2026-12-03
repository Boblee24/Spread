// Local server: `npm run dev`. On Vercel the same app is served by api/index.ts.
import { serve } from "@hono/node-server";
import { app } from "./app.js";

const port = Number(process.env.PORT || 3402);
serve({ fetch: app.fetch, port }, () => console.log(`Spread on http://localhost:${port}`));
