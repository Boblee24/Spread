import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { mainnet } from "viem/chains";

// Mainnet prices only: testnet DEX prices are not real.

export type Quote = { venue: string; usd: number; at: number; depthUsd?: number };

const SAUCERSWAP_POOLS_API = "https://api.saucerswap.finance/v2/pools";

// SaucerSwap V2 (concentrated liquidity) USDC pools on Hedera mainnet, read on-chain.
// token0 is USDC (0.0.456858, 6 decimals) in both; the other side has 8 decimals.
export const PAIRS = {
  "ETH/USD": { saucerPoolId: 42, saucerPool: "0x00000000000000000000000000000000009525bb" as const, feeBps: 15 }, // USDC/HTS-WETH
  "BTC/USD": { saucerPoolId: 44, saucerPool: "0x00000000000000000000000000000000009a01c4" as const, feeBps: 15 }, // USDC/HTS-WBTC
};
export type Pair = keyof typeof PAIRS;

// Uniswap v3 mainnet pools (deep, USDC-quoted).
const UNI_POOLS: Record<Pair, { pool: `0x${string}`; feeBps: number }> = {
  "ETH/USD": { pool: "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640", feeBps: 5 }, // USDC/WETH
  "BTC/USD": { pool: "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35", feeBps: 30 }, // WBTC/USDC
};

// Pool fees for buying on one venue and selling on the other (read from each pool's fee()).
// A gap smaller than this can't be traded for profit, so it isn't expected to close.
export const uniswapPool = (pair: Pair) => UNI_POOLS[pair].pool;

export const roundTripFeeBps = (pair: Pair) => PAIRS[pair].feeBps + UNI_POOLS[pair].feeBps;

const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);
const erc20Abi = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);

const hederaMainnet = defineChain({
  id: 295,
  name: "Hedera",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [process.env.HEDERA_MAINNET_RPC_URL || "https://mainnet.hashio.io/api"] } },
});
const hedera = createPublicClient({ chain: hederaMainnet, transport: http() });

export const eth = createPublicClient({
  chain: mainnet,
  transport: http(process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com"),
});

// Pool reserves from SaucerSwap's API, refreshed every 5 minutes, for a depth estimate.
// The price itself always comes from slot0 on-chain.
type Reserves = { usdc: number; asset: number };
let reservesCache: { at: number; byId: Map<number, Reserves> } | undefined;

async function saucerDepthUsd(poolId: number, priceUsd: number): Promise<number | undefined> {
  try {
    if (!reservesCache || Date.now() - reservesCache.at > 300_000) {
      const res = await fetch(SAUCERSWAP_POOLS_API, { signal: AbortSignal.timeout(10_000) });
      const pools: Array<{ id: number; amountA: string; amountB: string; tokenA: { decimals: number }; tokenB: { decimals: number } }> =
        await res.json();
      const byId = new Map<number, Reserves>();
      for (const p of pools)
        byId.set(p.id, { usdc: Number(p.amountA) / 10 ** p.tokenA.decimals, asset: Number(p.amountB) / 10 ** p.tokenB.decimals });
      reservesCache = { at: Date.now(), byId };
    }
    const r = reservesCache.byId.get(poolId);
    return r ? r.usdc + r.asset * priceUsd : undefined;
  } catch {
    return undefined;
  }
}

export async function saucerswapQuote(pair: Pair): Promise<Quote> {
  const { saucerPool, saucerPoolId } = PAIRS[pair];
  const [sqrtPriceX96] = await hedera.readContract({ address: saucerPool, abi: poolAbi, functionName: "slot0" });
  const s = Number(sqrtPriceX96) / 2 ** 96;
  const usdcPerAsset = 1 / (s * s * 10 ** (6 - 8)); // token0 = USDC (6), token1 = asset (8)
  return { venue: "saucerswap-v2", usd: usdcPerAsset, at: Date.now(), depthUsd: await saucerDepthUsd(saucerPoolId, usdcPerAsset) };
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
