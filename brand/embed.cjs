// Embeds the files in /brand into packages/server/src/brand.ts (run from the repo root after build.mjs).
const fs = require("fs");
const files = ["logo.svg", "logo-light.svg", "mark.svg", "mark-light.svg", "favicon.svg", "favicon-32.png", "apple-touch-icon.png", "icon-512.png", "og.png"];
let s = "// Generated from /brand (node brand/embed.cjs). Served at /brand/<file>, /favicon.svg, /apple-touch-icon.png and /og.png,\n// embedded so the serverless build needs no file access.\nexport const BRAND: Record<string, { type: string; b64: string }> = {\n";
for (const f of files) s += `  "${f}": { type: "${f.endsWith(".svg") ? "image/svg+xml" : "image/png"}", b64: "${fs.readFileSync("brand/" + f).toString("base64")}" },\n`;
fs.writeFileSync("packages/server/src/brand.ts", s + "};\n");
