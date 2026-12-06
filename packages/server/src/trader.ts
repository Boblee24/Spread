import { createHash } from "node:crypto";
import { AccountAllowanceApproveTransaction, TokenAssociateTransaction, ContractExecuteTransaction, Hbar, HbarUnit } from "@hiero-ledger/sdk";
import { createPublicClient, defineChain, encodeFunctionData, http, parseAbi } from "viem";
import { computeSignal, pairs, type Signal } from "./signal.js";
import { regime } from "./regime.js";
import { pHit } from "./calibration.js";
import { accountId, hederaClient } from "./hedera.js";
import { publish, readTopic } from "./hcs.js";
// Tokens must go to the account's EVM alias: Hedera rejects transfers to the long-zero form
// of an account that has an alias (INVALID_ALIAS_KEY).
import { signerAddress } from "./signer.js";

// The trader acts on Spread's own signals, inside hard guardrails, and logs every decision to HCS.
//
// Signals read real mainnet prices. SaucerSwap testnet has no pools that track them, so the trader
// takes the SaucerSwap leg on testnet with HBAR/USDC as a stand-in for the asset/USDC pool:
// SaucerSwap rich -> sell the asset (HBAR -> USDC); SaucerSwap cheap -> buy it (USDC -> HBAR).
// On mainnet the same code would point at the real WETH/WBTC pools.

const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
export const RULES = {
  enabled: process.env.TRADER_ENABLED !== "false",
  minEdgeBps: num("TRADER_MIN_EDGE_BPS", 10), // gap must beat round-trip fees by at least this
  minConfidence: num("TRADER_MIN_CONFIDENCE", 0.3),
  blockedRegimes: (process.env.TRADER_BLOCKED_REGIMES || "stressed").split(","), // no trades in a fast market
  baseHbar: num("TRADER_BASE_HBAR", 1), // size = base + perEdgeBps * edge, before caps
  perEdgeBpsHbar: num("TRADER_PER_EDGE_BPS_HBAR", 0.02),
  maxTradeHbar: num("TRADER_MAX_TRADE_HBAR", 5), // per-trade cap: refused above this
  dailyCapHbar: num("TRADER_DAILY_CAP_HBAR", 20), // executed volume over 24 h
  approvalAboveHbar: num("TRADER_APPROVAL_ABOVE_HBAR", 3), // bigger trades wait for a human
  cooldownMin: num("TRADER_COOLDOWN_MIN", 60), // at most one trade per hour
  approvalTtlMin: 30,
  slippagePct: 1,
};

// SaucerSwap V1 on Hedera testnet (docs.saucerswap.finance, contract deployments).
const ROUTER_ID = "0.0.19264"; // SaucerSwapV1RouterV3
const WHBAR = "0.0.15058";
const GAS = 1_000_000;
const USDC = "0.0.5449"; // SaucerSwap's testnet USDC (not Circle's)
const evm = (id: string) => `0x${BigInt(id.split(".")[2]).toString(16).padStart(40, "0")}` as `0x${string}`;
const routerAbi = parseAbi([
  "function getAmountsOut(uint amountIn, address[] path) view returns (uint[] amounts)",
  "function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)",
  "function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] path, address to, uint deadline) returns (uint[] amounts)",
]);
const testnet = createPublicClient({
  chain: defineChain({ id: 296, name: "Hedera testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } } }),
  transport: http(),
});

export type Side = "sell-hbar" | "buy-hbar";
type Status = "skipped" | "blocked" | "needs-approval" | "executed" | "failed";
export type Decision = {
  kind: "trade";
  status: Status;
  reason: string;
  pair?: string;
  signalId?: string;
  divergenceBps?: number;
  costBps?: number;
  edgeBps?: number;
  confidence?: number;
  // Logged only, not used by the policy (from 6 Dec): the calibrated chance of a hit and pHit x edge.
  pHit?: number;
  pHitN?: number;
  expectedEdgeBps?: number;
  regime?: string;
  annualVolPct?: number;
  side?: Side;
  sizeHbar?: number;
  approvalId?: string;
  approvedBy?: string;
  amountOut?: string;
  tx?: string;
};

export const edge = (s: Pick<Signal, "divergenceBps" | "costBps">) => Math.round((Math.abs(s.divergenceBps) - s.costBps) * 10) / 10;
export const sizeFor = (edgeBps: number) => Math.round((RULES.baseHbar + RULES.perEdgeBpsHbar * edgeBps) * 100) / 100;

// Recent trade decisions from HCS: the only state the trader has, so it runs the same anywhere.
async function history() {
  const msgs = (await readTopic("decisions", 100)).filter((m) => m.body.kind === "trade");
  const since = (min: number) => msgs.filter((m) => Date.now() - Date.parse(m.at) < min * 60_000);
  const executed = since(24 * 60).filter((m) => m.body.status === "executed");
  return {
    msgs,
    volume24h: executed.reduce((a, m) => a + Number(m.body.sizeHbar ?? 0), 0),
    lastTradeAt: executed[0]?.at,
  };
}

// Guardrails for a proposed size. Returns the first rule it breaks, or null.
export function guardrail(size: number, h: { volume24h: number; lastTradeAt?: string }, opts: { approved?: boolean } = {}) {
  if (size > RULES.maxTradeHbar) return { status: "blocked" as const, reason: `size ${size} HBAR is over the per-trade cap of ${RULES.maxTradeHbar}` };
  if (h.volume24h + size > RULES.dailyCapHbar)
    return { status: "blocked" as const, reason: `would take 24h volume to ${h.volume24h + size} HBAR, over the daily cap of ${RULES.dailyCapHbar}` };
  if (h.lastTradeAt && Date.now() - Date.parse(h.lastTradeAt) < RULES.cooldownMin * 60_000)
    return { status: "skipped" as const, reason: `cooldown: last trade at ${h.lastTradeAt}` };
  if (!opts.approved && size > RULES.approvalAboveHbar)
    return { status: "needs-approval" as const, reason: `size ${size} HBAR is over ${RULES.approvalAboveHbar}, so a human must approve it` };
  return null;
}

// Looks at fresh signals, applies the policy and guardrails, and trades at most once.
// `size` overrides the computed size (used to show a guardrail refusing an oversized trade).
export async function runTrader(opts: { size?: number; dryRun?: boolean } = {}): Promise<Decision> {
  const log = opts.dryRun ? async (d: Decision) => d : logDecision; // a dry run writes nothing
  if (!RULES.enabled) return log({ kind: "trade", status: "skipped", reason: "trader disabled (TRADER_ENABLED=false)" });

  const signals = (await Promise.allSettled(pairs.map((p) => computeSignal(p, { sign: false })))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!signals.length) return log({ kind: "trade", status: "skipped", reason: "no fresh quotes" });

  // Policy: the signal must be tradeable, beat fees by the minimum edge, and be confident enough.
  const best = signals.sort((a, b) => edge(b) - edge(a))[0];
  const base: Decision = {
    kind: "trade",
    status: "skipped",
    reason: "",
    pair: best.pair,
    signalId: best.id,
    divergenceBps: best.divergenceBps,
    costBps: best.costBps,
    edgeBps: edge(best),
    confidence: best.confidence,
    ...(await calibrated(best)),
  };
  if (edge(best) < RULES.minEdgeBps) return log({ ...base, reason: `best edge ${edge(best)} bps is under the ${RULES.minEdgeBps} bps minimum` });
  if (best.confidence < RULES.minConfidence) return log({ ...base, reason: `confidence ${best.confidence} is under ${RULES.minConfidence}` });
  // In a fast market a gap can widen before it closes, and fills slip, so the trader stands aside.
  const r = await regime(best.pair);
  base.regime = r.regime;
  base.annualVolPct = r.annualVolPct;
  if (RULES.blockedRegimes.includes(r.regime)) return log({ ...base, reason: `regime is ${r.regime} (${r.annualVolPct}% annualised vol over 2 h)` });

  const side: Side = best.direction === "saucerswap-rich" ? "sell-hbar" : "buy-hbar";
  const sizeHbar = opts.size ?? Math.min(sizeFor(edge(best)), RULES.maxTradeHbar);
  const proposal = { ...base, side, sizeHbar };
  const stop = guardrail(sizeHbar, await history());
  if (stop) {
    const approvalId = stop.status === "needs-approval" ? hashId(proposal) : undefined;
    return log({ ...proposal, ...stop, ...(approvalId ? { approvalId } : {}) });
  }
  if (opts.dryRun) return { ...proposal, status: "skipped", reason: "dry run: would execute now" };
  return log(await execute(proposal, side, sizeHbar));
}

// A human approves a pending trade by its approvalId. The guardrails run again, and the trade only
// goes ahead if a fresh signal on the same pair still points the same way with enough edge.
export async function approve(approvalId: string, approvedBy = "human"): Promise<Decision> {
  const log = logDecision;
  const h = await history();
  const pending = h.msgs.find((m) => m.body.approvalId === approvalId && m.body.status === "needs-approval");
  if (!pending) return { kind: "trade", status: "failed", reason: `no pending trade ${approvalId}` };
  if (h.msgs.some((m) => m.body.approvalId === approvalId && m.body.status !== "needs-approval"))
    return { kind: "trade", status: "failed", reason: `trade ${approvalId} was already handled` };
  const p = pending.body as unknown as Decision;
  if (Date.now() - Date.parse(pending.at) > RULES.approvalTtlMin * 60_000)
    return log({ ...p, status: "skipped", reason: `approval came after ${RULES.approvalTtlMin} min; the signal is stale`, approvedBy });

  const fresh = await computeSignal(p.pair as Signal["pair"], { sign: false });
  const freshSide: Side = fresh.direction === "saucerswap-rich" ? "sell-hbar" : "buy-hbar";
  if (freshSide !== p.side || edge(fresh) < RULES.minEdgeBps)
    return log({ ...p, status: "skipped", reason: `gap moved since the proposal (now ${fresh.divergenceBps} bps, edge ${edge(fresh)})`, approvedBy });
  const r = await regime(p.pair as Signal["pair"]);
  if (RULES.blockedRegimes.includes(r.regime))
    return log({ ...p, status: "skipped", reason: `regime turned ${r.regime} (${r.annualVolPct}% vol) before approval`, approvedBy });
  const stop = guardrail(p.sizeHbar!, h, { approved: true });
  if (stop) return log({ ...p, ...stop, approvedBy });
  return log(await execute({ ...p, approvedBy }, p.side!, p.sizeHbar!));
}

export async function execute(d: Decision, side: Side, sizeHbar: number): Promise<Decision> {
  const client = hederaClient();
  try {
    const path = side === "sell-hbar" ? [evm(WHBAR), evm(USDC)] : [evm(USDC), evm(WHBAR)];
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    let amountIn: bigint;
    if (side === "sell-hbar") {
      amountIn = BigInt(Math.round(sizeHbar * 1e8)); // tinybar
    } else {
      // Buy sizeHbar worth of HBAR with USDC, limited to the USDC Spread holds.
      const [, usdcPerSize] = await quote(BigInt(Math.round(sizeHbar * 1e8)), [evm(WHBAR), evm(USDC)]);
      const held = (await usdcHeld()) ?? 0n;
      if (held === 0n) return { ...d, status: "skipped", reason: "no testnet USDC to buy HBAR with yet" };
      amountIn = usdcPerSize < held ? usdcPerSize : held;
    }
    if (side === "sell-hbar") await ensureUsdcAssociated(client);
    const [, out] = await quote(amountIn, path);
    const minOut = (out * BigInt(100 - RULES.slippagePct)) / 100n;

    let tx: ContractExecuteTransaction;
    if (side === "sell-hbar") {
      tx = new ContractExecuteTransaction()
        .setContractId(ROUTER_ID)
        .setGas(GAS)
        .setPayableAmount(Hbar.from(Number(amountIn), HbarUnit.Tinybar))
        .setFunctionParameters(hex(encodeFunctionData({ abi: routerAbi, functionName: "swapExactETHForTokens", args: [minOut, path, signerAddress as `0x${string}`, deadline] })));
    } else {
      // HTS allowance for the router to pull exactly amountIn USDC.
      await (await new AccountAllowanceApproveTransaction().approveTokenAllowance(USDC, accountId, ROUTER_ID, Number(amountIn)).execute(client)).getReceipt(client);
      tx = new ContractExecuteTransaction()
        .setContractId(ROUTER_ID)
        .setGas(GAS)
        .setFunctionParameters(hex(encodeFunctionData({ abi: routerAbi, functionName: "swapExactTokensForETH", args: [amountIn, minOut, path, signerAddress as `0x${string}`, deadline] })));
    }
    const resp = await tx.execute(client);
    const receipt = await resp.getReceipt(client);
    return {
      ...d,
      status: "executed",
      reason: `${side} on SaucerSwap testnet (${receipt.status.toString()})`,
      amountOut: side === "sell-hbar" ? `${Number(out) / 1e6} USDC (quoted)` : `${Number(out) / 1e8} HBAR (quoted)`,
      tx: resp.transactionId.toString(),
    };
  } catch (e) {
    return { ...d, status: "failed", reason: String((e as Error).message).slice(0, 200) };
  } finally {
    client.close();
  }
}

// Contract transfers to Spread fail ("Safe token transfer failed!") unless USDC is associated
// explicitly; auto-association doesn't cover them here. One-time, cheap.
async function ensureUsdcAssociated(client: ReturnType<typeof hederaClient>) {
  if ((await usdcHeld()) !== null) return;
  const r = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([USDC]).execute(client);
  await r.getReceipt(client).catch((e) => {
    if (!String(e.message).includes("TOKEN_ALREADY_ASSOCIATED")) throw e;
  });
}

// Spread's USDC balance from the mirror node; null when the token isn't associated.
async function usdcHeld(): Promise<bigint | null> {
  const r = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${accountId}/tokens?token.id=${USDC}`, { signal: AbortSignal.timeout(10_000) });
  const { tokens = [] } = (await r.json()) as { tokens?: Array<{ balance: number }> };
  return tokens.length ? BigInt(tokens[0].balance) : null;
}

async function quote(amountIn: bigint, path: `0x${string}`[]) {
  return testnet.readContract({ address: evm(ROUTER_ID), abi: routerAbi, functionName: "getAmountsOut", args: [amountIn, path] }) as Promise<readonly bigint[]>;
}

const hex = (data: `0x${string}`) => Buffer.from(data.slice(2), "hex");
const hashId = (d: Decision) => createHash("sha256").update(JSON.stringify([d.signalId, d.side, d.sizeHbar])).digest("hex").slice(0, 12);

// What the calibration model expects from this signal. Recorded with the decision so the rules can later be
// checked against it; it never changes what the trader does.
async function calibrated(s: Signal): Promise<Pick<Decision, "pHit" | "pHitN" | "expectedEdgeBps">> {
  const p = await pHit(s.pair, s.divergenceBps, s.costBps, s.saucerswapDepthUsd).catch(() => undefined);
  return p ? { pHit: p.p, pHitN: p.n, expectedEdgeBps: Math.round(p.p * edge(s) * 10) / 10 } : {};
}

async function logDecision(d: Decision): Promise<Decision> {
  await publish("decisions", d);
  return d;
}
