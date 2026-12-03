import { createPublicClient, http, parseAbi } from "viem";
import { mainnet } from "viem/chains";

// Mainnet prices only: testnet DEX prices are not real.

export type Quote = { venue: string; usd: number; at: number };

const SAUCERSWAP_TOKENS = "https://api.saucerswap.finance/tokens";

// SaucerSwap (Hedera mainnet) token ids for the assets we compare.
export const PAIRS = {
  "ETH/USD": { saucer: "0.0.9770617" }, // HTS-WETH
  "BTC/USD": { saucer: "0.0.10082597" }, // HTS-WBTC
} as const;
export type Pair = keyof typeof PAIRS;

// Uniswap v3 mainnet pools (deep, USDC-quoted).
const UNI_POOLS: Record<Pair, { pool: `0x${string}` }> = {
  "ETH/USD": { pool: "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640" }, // USDC/WETH 0.05%
  "BTC/USD": { pool: "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35" }, // WBTC/USDC 0.3%
};

const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);
const erc20Abi = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);

const eth = createPublicClient({
  chain: mainnet,
  transport: http(process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com"),
});

let ssCache: { at: number; tokens: Array<{ id: string; priceUsd: number }> } | undefined;

export async function saucerswapQuote(pair: Pair): Promise<Quote> {
  if (!ssCache || Date.now() - ssCache.at > 15_000) {
    const res = await fetch(SAUCERSWAP_TOKENS, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`SaucerSwap ${res.status}`);
    ssCache = { at: Date.now(), tokens: await res.json() };
  }
  const t = ssCache.tokens.find((x) => x.id === PAIRS[pair].saucer);
  if (!t || !t.priceUsd) throw new Error(`SaucerSwap: no price for ${pair}`);
  return { venue: "saucerswap", usd: t.priceUsd, at: ssCache.at };
}

const poolMeta = new Map<string, { usdcIs0: boolean; dec0: number; dec1: number }>();

export async function uniswapQuote(pair: Pair): Promise<Quote> {
  const { pool } = UNI_POOLS[pair];
  let meta = poolMeta.get(pool);
  if (!meta) {
    const [t0, t1] = await Promise.all([
      eth.readContract({ address: pool, abi: poolAbi, functionName: "token0" }),
      eth.readContract({ address: pool, abi: poolAbi, functionName: "token1" }),
    ]);
    const [dec0, dec1, sym0] = await Promise.all([
      eth.readContract({ address: t0, abi: erc20Abi, functionName: "decimals" }),
      eth.readContract({ address: t1, abi: erc20Abi, functionName: "decimals" }),
      eth.readContract({ address: t0, abi: erc20Abi, functionName: "symbol" }),
    ]);
    meta = { usdcIs0: sym0 === "USDC", dec0, dec1 };
    poolMeta.set(pool, meta);
  }
  const [sqrtPriceX96] = await eth.readContract({ address: pool, abi: poolAbi, functionName: "slot0" });
  const s = Number(sqrtPriceX96) / 2 ** 96;
  // price of token0 denominated in token1, in human units
  const p0in1 = s * s * 10 ** (meta.dec0 - meta.dec1);
  const usd = meta.usdcIs0 ? 1 / p0in1 : p0in1;
  return { venue: "uniswap-v3", usd, at: Date.now() };
}
