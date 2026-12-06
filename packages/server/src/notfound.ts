import type { Context } from "hono";

// 404s: a page for browsers, JSON for agents (they read the list of real endpoints and retry).
const ENDPOINTS = ["/signal/divergence", "/signal/regime", "/signal/hbar", "/signal/usdt", "/brief", "/signal/delayed", "/track-record", "/docs"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function notFound(c: Context) {
  const path = c.req.path;
  if (!(c.req.header("accept") ?? "").includes("text/html"))
    return c.json({ error: "not found", path, endpoints: ENDPOINTS, docs: "https://spread-agent.vercel.app/docs" }, 404);
  const shown = esc(path.length > 48 ? path.slice(0, 47) + "…" : path);
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Not found · Spread</title><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--ink:#0a0e18;--ink3:#141c2b;--rule:#1d2536;--rule2:#2c3649;--bone:#eef0f3;--text:#c3c8d1;--mute:#8a93a6;--faint:#566079;--brass:#c9a35c;--red:#e5482d;
 --sans:"Manrope",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:32px 20px;background:radial-gradient(ellipse at 70% 0%,#18202f 0%,var(--ink) 60%);color:var(--text);font:15px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
main{width:100%;max-width:560px}
.top{display:flex;align-items:center;gap:10px;color:var(--bone);font-weight:800;font-size:20px;text-decoration:none;margin-bottom:44px}
.top img{width:30px;height:30px}
.k{font:500 11px/1 var(--mono);letter-spacing:.18em;text-transform:uppercase;color:var(--brass)}
h1{font-size:clamp(64px,16vw,112px);line-height:1;font-weight:800;color:var(--bone);letter-spacing:-.04em;margin:14px 0 4px}
h1 small{font:500 18px var(--mono);color:var(--mute);letter-spacing:0;margin-left:6px}
.band{position:relative;height:34px;margin:26px 0 8px}
.band:before{content:"";position:absolute;left:0;right:0;top:16px;border-top:1px solid var(--rule2)}
.band i{position:absolute;top:4px;width:2px;height:26px;border-radius:1px}
.band .a{left:22%;background:var(--brass)}.band .b{left:78%;background:var(--mute)}
.band span{position:absolute;top:15px;left:22%;width:56%;height:3px;background:repeating-linear-gradient(90deg,var(--red) 0 6px,transparent 6px 10px)}
.legend{display:flex;justify-content:space-between;font:12px var(--mono);color:var(--faint)}
.legend b{color:var(--text);font-weight:500}
p{margin:28px 0 26px;color:var(--text)}
code{font:.9em var(--mono);color:var(--bone);background:var(--ink3);border:1px solid var(--rule);border-radius:5px;padding:.1em .4em;word-break:break-all}
nav{display:flex;flex-wrap:wrap;gap:10px}
nav a{font-weight:600;font-size:14px;text-decoration:none;padding:9px 16px;border-radius:8px;border:1px solid var(--rule2);color:var(--bone)}
nav a:first-child{background:var(--brass);border-color:var(--brass);color:var(--ink)}
nav a:hover{border-color:var(--brass)}nav a:first-child:hover{background:#d8b675}
a:focus-visible{outline:2px solid var(--brass);outline-offset:2px}
</style></head><body><main>
<a class="top" href="/dashboard"><img src="/favicon.svg" alt="">spread</a>
<div class="k">Not found</div>
<h1>404<small>bps</small></h1>
<div class="band" aria-hidden="true"><i class="a"></i><span></span><i class="b"></i></div>
<div class="legend"><span>you asked for <b>${shown}</b></span><span>we have <b>nothing here</b></span></div>
<p>That gap won't close: no page or endpoint lives at <code>${shown}</code>. Agents get this as JSON with the list of real endpoints.</p>
<nav><a href="/dashboard">Dashboard</a><a href="/docs">Docs</a><a href="/track-record">Track record</a></nav>
</main></body></html>`,
    404,
  );
}
