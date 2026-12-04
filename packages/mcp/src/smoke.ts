// Smoke test: start the MCP server over stdio, list tools, call both (pays 0.01 HBAR from BUYER_ACCOUNT_ID).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({
  command: "npx", args: ["tsx", "src/index.ts"],
  env: { ...process.env, HEDERA_ACCOUNT_ID: process.env.BUYER_ACCOUNT_ID!, HEDERA_PRIVATE_KEY: process.env.BUYER_PRIVATE_KEY! } as Record<string, string>,
}));
console.log((await client.listTools()).tools.map((t) => t.name));
const tr = await client.callTool({ name: "get_track_record", arguments: {} });
console.log("track-record ok");
const d = await client.callTool({ name: "get_divergence", arguments: { pair: "BTC/USD" } });
console.log((d.content as any)[0].text);
await client.close();
