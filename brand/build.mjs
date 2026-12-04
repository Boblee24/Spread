// Regenerate from a scratch folder with: npm i opentype.js@1 @fontsource/manrope@5 @resvg/resvg-js@2, then node build.mjs <outDir>
// Builds Spread's brand files: SVG marks/lockups (wordmark outlined, no web fonts), PNG icons, OG image.
// Usage: node build.mjs <outDir>
import fs from "node:fs";
import path from "node:path";
import opentype from "opentype.js";
import { Resvg } from "@resvg/resvg-js";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const font = opentype.parse(fs.readFileSync("node_modules/@fontsource/manrope/files/manrope-latin-800-normal.woff").buffer);

const C = { ink: "#0a0e18", deep: "#0f1522", plat: "#eef0f3", steel: "#c4c9d1", slate: "#8a93a6", cut: "#e5482d", brass: "#c9a35c", ice: "#9cc0e6" };
export const S = "M326 178C312 150 284 136 252 136C212 136 186 158 186 190C186 226 218 240 256 252C296 264 330 280 330 322C330 356 300 378 258 378C222 378 194 362 180 334";

// The coin, in 512 units. tone "plat" = platinum coin with ink S (for dark grounds),
// tone "ink" = graphite coin with platinum S (for light grounds). small = favicon cut (no S).
function coin({ tone = "plat", small = false, id = "a" } = {}) {
  const [g0, g1, g2, sc] = tone === "plat" ? ["#ffffff", C.steel, "#6f7682", C.ink] : ["#3a4254", "#1a2132", C.ink, C.plat];
  const gh = small ? 16 : 10, dx = small ? 36 : 28;
  const inner = small
    ? `<circle cx="256" cy="256" r="148" fill="none" stroke="${sc}" stroke-opacity=".4" stroke-width="18"/>`
    : `<circle cx="256" cy="256" r="156" fill="none" stroke="${C.brass}" stroke-width="3"/><path d="${S}" fill="none" stroke="${sc}" stroke-opacity=".9" stroke-width="40" stroke-linejoin="round"/>`;
  const half = (clip, x) =>
    `<g transform="translate(${x} 0)"><g clip-path="url(#${clip}-${id})"><circle cx="256" cy="256" r="184" fill="url(#m-${id})"/><circle cx="256" cy="256" r="184" fill="url(#h-${id})"/>${inner}</g></g>`;
  const defs = `<linearGradient id="m-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${g0}"/><stop offset=".5" stop-color="${g1}"/><stop offset="1" stop-color="${g2}"/></linearGradient>
<radialGradient id="h-${id}" cx=".3" cy=".25" r=".8"><stop offset="0" stop-color="#fff" stop-opacity="${tone === "plat" ? 0.55 : 0.18}"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></radialGradient>
<clipPath id="t-${id}"><rect x="-100" width="712" height="${256 - gh}"/></clipPath><clipPath id="b-${id}"><rect x="-100" y="${256 + gh}" width="712" height="${256 - gh}"/></clipPath>`;
  const body = `${half("t", -dx)}${half("b", dx)}<rect x="${small ? 84 : 96}" y="${256 - (small ? 7 : 3.5)}" width="${small ? 344 : 320}" height="${small ? 14 : 7}" rx="3.5" fill="${C.cut}"/>`;
  return { defs, body };
}

// "spread" in Manrope ExtraBold, tracked tight, as outlines.
function wordmark(size, tracking = -0.045) {
  const glyphs = font.stringToGlyphs("spread");
  const scale = size / font.unitsPerEm;
  let x = 0, d = "";
  glyphs.forEach((g, i) => {
    d += g.getPath(x, 0, size).toPathData(2);
    x += g.advanceWidth * scale + tracking * size;
    if (glyphs[i + 1]) x += font.getKerningValue(g, glyphs[i + 1]) * scale;
  });
  return { d, width: x - tracking * size, ascent: font.ascender * scale };
}

const svg = (w, h, inner, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${bg ? `<rect width="${w}" height="${h}" fill="${bg}"/>` : ""}${inner}</svg>\n`;

function mark(tone, small = false, pad = 0) {
  const c = coin({ tone, small, id: tone + (small ? "s" : "") });
  const v = 512 + pad * 2;
  return svg(v, v, `<defs>${c.defs}</defs><g transform="translate(${pad} ${pad})">${c.body}</g>`);
}

function lockup(tone) {
  const c = coin({ tone, id: "l" + tone });
  const w = wordmark(236);
  const xh = 236 * 0.52; // optical centre of lowercase
  const W = 512 + 44 + w.width + 30, H = 512;
  const fill = tone === "plat" ? C.plat : C.ink;
  return svg(Math.round(W), H, `<defs>${c.defs}</defs><g id="icon">${c.body}</g><g id="wordmark" transform="translate(556 ${256 + xh / 2})"><path d="${w.d}" fill="${fill}"/></g>`);
}

function favicon(small = true) {
  const c = coin({ small, id: "f" + small });
  return svg(512, 512, `<defs>${c.defs}</defs><rect width="512" height="512" rx="112" fill="${C.ink}"/><g transform="translate(56 56) scale(.78125)">${c.body}</g>`);
}

function og() {
  const c = coin({ id: "o" });
  const w = wordmark(150);
  const tag = (t, x, y, s, fill, weight = 500) => {
    const p = font.getPath(t, x, y, s).toPathData(2);
    return `<path d="${p}" fill="${fill}" fill-opacity="${weight}"/>`;
  };
  const line = (t, x, y, s, fill) => `<path d="${font.getPath(t, x, y, s).toPathData(2)}" fill="${fill}"/>`;
  return svg(1200, 630, `<defs>${c.defs}<radialGradient id="glow" cx=".78" cy="0" r=".9"><stop offset="0" stop-color="${C.ice}" stop-opacity=".14"/><stop offset="1" stop-color="${C.ice}" stop-opacity="0"/></radialGradient></defs>
<rect width="1200" height="630" fill="${C.ink}"/><rect width="1200" height="630" fill="url(#glow)"/>
<g transform="translate(720 120) scale(.76)">${c.body}</g>
<g transform="translate(90 300)"><path d="${w.d}" fill="${C.plat}"/></g>
${line("Signed price gaps, sold to agents.", 92, 380, 34, C.steel)}
${line("SaucerSwap vs Uniswap  ·  x402 on Hedera  ·  public on HCS", 92, 520, 22, C.slate)}
<rect x="92" y="430" width="64" height="5" rx="2.5" fill="${C.cut}"/>`, null);
}

const files = {
  "mark.svg": mark("plat", false, 16),
  "mark-light.svg": mark("ink", false, 16),
  "logo.svg": lockup("plat"),
  "logo-light.svg": lockup("ink"),
  "favicon.svg": favicon(),
  "og.svg": og(),
};
for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(out, n), s);
const png = (src, w, name) => fs.writeFileSync(path.join(out, name), new Resvg(src, { fitTo: { mode: "width", value: w } }).render().asPng());
png(favicon(false), 180, "apple-touch-icon.png");
png(favicon(false), 512, "icon-512.png");
png(files["favicon.svg"], 32, "favicon-32.png");
png(files["og.svg"], 1200, "og.png");
png(files["logo.svg"], 1200, "logo.png");
console.log(fs.readdirSync(out).map((f) => `${f} ${fs.statSync(path.join(out, f)).size}`).join("\n"));
