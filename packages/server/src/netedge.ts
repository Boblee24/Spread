import { createPublicClient, defineChain, encodePacked, http, parseAbi } from "viem";
import type { Pair } from "./prices.js";
import { signerAddress } from "./signer.js";

// Executable net edge: what a round trip across both venues would actually return at a real size,
// after price impact, pool fees and gas on both chains. Read-only quotes, nothing is traded.
//   Uniswap leg:    Trading API POST /quote on Ethereum mainnet (AMM routes only, so gasFeeUSD is given)
//   SaucerSwap leg: SaucerSwapV2QuoterV2 0.0.3949424 on Hedera mainnet (docs.saucerswap.finance, contract deployments)
// Not included: moving the asset between Hedera and Ethereum (bridge fees and time). The signal says so.

const SIZES_USD = [1_000, 10_000];
const CACHE_MS = 60_000;
const TRADING_API = "https://trade-api.gateway.uniswap.org/v1";
const QUOTER = "0x00000000000000000000000000000000003c4370" as const; // 0.0.3949424 (mirror node evm_address)
const MIRROR = "https://mainnet-public.mirrornode.hedera.com/api/v1";

// Token addresses read from the pools Spread already prices (token0/token1 on-chain).
const ETH_USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const HTS_USDC = "0x000000000000000000000000000000000006f89a"; // 0.0.456858, 6 decimals
const LEGS: Record<Pair, { ethAsset: `0x${string}`; ethDecimals: number; htsAsset: `0x${string}`; htsDecimals: number; saucerFee: number }> = {
  "ETH/USD": { ethAsset: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", ethDecimals: 18, htsAsset: "0x0000000000000000000000000000000000951679", htsDecimals: 8, saucerFee: 1500 },
  "BTC/USD": { ethAsset: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", ethDecimals: 8, htsAsset: "0x000000000000000000000000000000000099d925", htsDecimals: 8, saucerFee: 1500 },
};

const hedera = createPublicClient({
  chain: defineChain({ id: 295, name: "Hedera", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [process.env.HEDERA_MAINNET_RPC_URL || "https://mainnet.hashio.io/api"] } } }),
  transport: http(),
});
const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

export type NetEdgeAtSize = { sizeUsd: number; returnUsd: number; gasUsd: { ethereum: number; hedera: number }; netEdgeBps: number };
export type NetEdge = {
  route: "buy-uniswap-sell-saucerswap" | "buy-saucerswap-sell-uniswap";
  quotedAt: string; // can be up to 5 minutes older than the signal if a fresh quote was slow
  sizes: NetEdgeAtSize[];
  maxProfitableSizeUsd: number | null; // largest tested size with a positive net edge
  excludes: string;
  sources: { uniswap: string; saucerswap: string };
};

async function uniswapQuote(tokenIn: string, tokenOut: string, amount: bigint): Promise<{ out: bigint; gasUsd: number }> {
  const res = await fetch(`${TRADING_API}/quote`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.UNISWAP_API_KEY || "",
      "x-universal-router-version": "2.0",
      "x-agent-info": JSON.stringify({ integration_name: "swap-integration", decision_origin: "autonomous", version: "1.6.0" }),
    },
    body: JSON.stringify({
      swapper: signerAddress,
      tokenIn,
      tokenOut,
      tokenInChainId: "1",
      tokenOutChainId: "1",
      amount: amount.toString(),
      type: "EXACT_INPUT",
      slippageTolerance: 0.5,
      routingPreference: "BEST_PRICE",
      protocols: ["V2", "V3", "V4"], // AMM pools only (CLASSIC), so the quote includes gasFeeUSD
    }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`uniswap quote ${res.status}`);
  const j = (await res.json()) as { routing?: string; quote?: { output?: { amount?: string }; gasFeeUSD?: string } };
  if (j.routing !== "CLASSIC" || !j.quote?.output?.amount) throw new Error(`uniswap quote: unexpected routing ${j.routing}`);
  return { out: BigInt(j.quote.output.amount), gasUsd: Number(j.quote.gasFeeUSD ?? 0) };
}

let hbarUsdCache: { at: number; usd: number } | undefined;
async function hbarUsd(): Promise<number> {
  if (hbarUsdCache && Date.now() - hbarUsdCache.at < 10 * 60_000) return hbarUsdCache.usd;
  const r = (await (await fetch(`${MIRROR}/network/exchangerate`, { signal: AbortSignal.timeout(8_000) })).json()) as {
    current_rate: { cent_equivalent: number; hbar_equivalent: number };
  };
  const usd = r.current_rate.cent_equivalent / r.current_rate.hbar_equivalent / 100;
  hbarUsdCache = { at: Date.now(), usd };
  return usd;
}

async function saucerQuote(tokenIn: `0x${string}`, tokenOut: `0x${string}`, fee: number, amount: bigint): Promise<{ out: bigint; gasUsd: number }> {
  const path = encodePacked(["address", "uint24", "address"], [tokenIn, fee, tokenOut]);
  const { result } = await hedera.simulateContract({ address: QUOTER, abi: quoterAbi, functionName: "quoteExactInput", args: [path, amount] });
  const [out, , , gasEstimate] = result;
  const [gasPrice, usd] = await Promise.all([hedera.getGasPrice(), hbarUsd()]); // gas price in weibars (1 HBAR = 1e18)
  return { out, gasUsd: (Number(gasEstimate * gasPrice) / 1e18) * usd };
}

async function atSize(pair: Pair, buyOnUniswap: boolean, sizeUsd: number): Promise<NetEdgeAtSize> {
  const L = LEGS[pair];
  const usdcIn = BigInt(sizeUsd) * 1_000_000n;
  let usdcOut: bigint;
  let gas: { ethereum: number; hedera: number };
  if (buyOnUniswap) {
    const buy = await uniswapQuote(ETH_USDC, L.ethAsset, usdcIn);
    const asHts = buy.out / 10n ** BigInt(L.ethDecimals - L.htsDecimals); // same asset, fewer decimals on Hedera
    const sell = await saucerQuote(L.htsAsset, HTS_USDC, L.saucerFee, asHts);
    usdcOut = sell.out;
    gas = { ethereum: buy.gasUsd, hedera: sell.gasUsd };
  } else {
    const buy = await saucerQuote(HTS_USDC, L.htsAsset, L.saucerFee, usdcIn);
    const asEth = buy.out * 10n ** BigInt(L.ethDecimals - L.htsDecimals);
    const sell = await uniswapQuote(L.ethAsset, ETH_USDC, asEth);
    usdcOut = sell.out;
    gas = { ethereum: sell.gasUsd, hedera: buy.gasUsd };
  }
  const returnUsd = Number(usdcOut) / 1e6;
  const net = returnUsd - sizeUsd - gas.ethereum - gas.hedera;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { sizeUsd, returnUsd: r2(returnUsd), gasUsd: { ethereum: r2(gas.ethereum), hedera: Math.round(gas.hedera * 1e4) / 1e4 }, netEdgeBps: Math.round((net / sizeUsd) * 1e5) / 10 };
}

const cache = new Map<string, { at: number; edge: NetEdge }>();
const inflight = new Map<string, Promise<NetEdge>>();
const FALLBACK_MAX_AGE_MS = 5 * 60_000;

// divergenceBps > 0 means SaucerSwap is rich: buy on Uniswap, sell on SaucerSwap.
export async function netEdge(pair: Pair, divergenceBps: number): Promise<NetEdge> {
  const buyOnUniswap = divergenceBps > 0;
  const key = `${pair}:${buyOnUniswap}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.edge;
  let job = inflight.get(key);
  if (!job) {
    job = (async () => {
      const sizes = await Promise.all(SIZES_USD.map((s) => atSize(pair, buyOnUniswap, s)));
      const profitable = sizes.filter((s) => s.netEdgeBps > 0).map((s) => s.sizeUsd);
      const edge: NetEdge = {
        route: buyOnUniswap ? "buy-uniswap-sell-saucerswap" : "buy-saucerswap-sell-uniswap",
        quotedAt: new Date().toISOString(),
        sizes,
        maxProfitableSizeUsd: profitable.length ? Math.max(...profitable) : null,
        excludes: "moving the asset between Hedera and Ethereum (bridge fees and time)",
        sources: { uniswap: "Uniswap Trading API /quote, Ethereum mainnet, AMM pools only", saucerswap: "SaucerSwapV2QuoterV2 0.0.3949424, Hedera mainnet" },
      };
      cache.set(key, { at: Date.now(), edge });
      return edge;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return job;
}

// For signals: wait up to `ms` for fresh quotes, else fall back to the last good ones if under 5 minutes old.
export async function netEdgeWithin(pair: Pair, divergenceBps: number, ms: number): Promise<NetEdge | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((res) => (timer = setTimeout(() => res(undefined), ms)));
  const fresh = await Promise.race([netEdge(pair, divergenceBps).catch(() => undefined), timeout]);
  clearTimeout(timer);
  if (fresh) return fresh;
  const last = cache.get(`${pair}:${divergenceBps > 0}`);
  return last && Date.now() - last.at < FALLBACK_MAX_AGE_MS ? last.edge : undefined;
}
