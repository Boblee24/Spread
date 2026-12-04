import { setDefaultResultOrder } from "node:dns";
import { createPublicClient, createWalletClient, formatEther, formatUnits, http, isAddress, isHex, parseAbi, parseEther } from "viem";
import { sepolia } from "viem/chains";
import { publish } from "./hcs.js";
import { account } from "./signer.js";

// Spread's Sepolia treasury, run by its own agent key. The key needs ETH for gas (it updates
// spread.eth every hour). Policy: keep ETH between FLOOR and CEILING; park the excess in USDC
// through the Uniswap Trading API, and swap USDC back to ETH when gas runs low.
// Every decision (swap or hold) goes to the HCS decisions topic.
setDefaultResultOrder("ipv4first"); // the Trading API host times out over IPv6 on some networks

const API = "https://trade-api.gateway.uniswap.org/v1";
const CHAIN_ID = 11155111;
const ETH = "0x0000000000000000000000000000000000000000";
const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"; // Circle USDC on Sepolia
const UNIVERSAL_ROUTER = "0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b"; // Universal Router (v4 deployments, Sepolia); swaps to anything else are refused
const FLOOR = parseEther(process.env.TREASURY_FLOOR_ETH || "0.004");
const CEILING = parseEther(process.env.TREASURY_CEILING_ETH || "0.008");
const TARGET = (FLOOR + CEILING) / 2n;
const MAX_SWAP = parseEther("0.005"); // guardrail: never move more than this in one swap
const SLIPPAGE = 1; // percent
const AGENT_INFO = JSON.stringify({ integration_name: "swap-integration", decision_origin: "autonomous", version: "1.6.0" });

const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ chain: sepolia, transport: http(RPC), account });
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

async function api(path: string, body: object) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.UNISWAP_API_KEY || "",
      "x-universal-router-version": "2.0",
      "x-agent-info": AGENT_INFO,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as any;
  if (!res.ok) throw new Error(`uniswap ${path} ${res.status}: ${j.detail || j.errorCode}`);
  return j;
}

async function send(tx: { to: string; data: string; value?: string; from?: string }) {
  if (!isAddress(tx.to) || !isHex(tx.data) || tx.data === "0x") throw new Error("bad transaction from API");
  const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data as `0x${string}`, value: BigInt(tx.value || "0") });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`tx reverted ${hash}`);
  return hash;
}

export type Plan = { action: "hold" | "eth-to-usdc" | "usdc-to-eth"; amount: bigint; eth: bigint; usdc: bigint; reason: string };

export async function plan(): Promise<Plan> {
  const [eth, usdc] = await Promise.all([pub.getBalance({ address: account.address }), pub.readContract({ address: USDC, abi: erc20, functionName: "balanceOf", args: [account.address] })]);
  if (eth > CEILING) {
    const amount = eth - TARGET > MAX_SWAP ? MAX_SWAP : eth - TARGET;
    return { action: "eth-to-usdc", amount, eth, usdc, reason: `ETH ${formatEther(eth)} above ceiling ${formatEther(CEILING)}` };
  }
  if (eth < FLOOR && usdc > 0n) return { action: "usdc-to-eth", amount: usdc, eth, usdc, reason: `ETH ${formatEther(eth)} below floor ${formatEther(FLOOR)}` };
  return { action: "hold", amount: 0n, eth, usdc, reason: `ETH ${formatEther(eth)} within ${formatEther(FLOOR)}-${formatEther(CEILING)}` };
}

export async function rebalance(p?: Plan) {
  p ??= await plan();
  const base = { kind: "treasury", chain: "sepolia", wallet: account.address, ethBefore: formatEther(p.eth), usdcBefore: formatUnits(p.usdc, 6), reason: p.reason };
  if (p.action === "hold") {
    await publish("decisions", { ...base, action: "hold" });
    return { ...base, action: "hold" };
  }
  const [tokenIn, tokenOut] = p.action === "eth-to-usdc" ? [ETH, USDC] : [USDC, ETH];
  if (tokenIn !== ETH) {
    const { approval } = await api("/check_approval", { walletAddress: account.address, token: tokenIn, amount: p.amount.toString(), chainId: CHAIN_ID });
    if (approval) await send(approval);
  }
  const quote = await api("/quote", {
    swapper: account.address, tokenIn, tokenOut, tokenInChainId: String(CHAIN_ID), tokenOutChainId: String(CHAIN_ID),
    amount: p.amount.toString(), type: "EXACT_INPUT", slippageTolerance: SLIPPAGE, routingPreference: "BEST_PRICE",
  });
  if (quote.routing !== "CLASSIC") throw new Error(`unexpected routing ${quote.routing}`);
  const { permitData, permitTransaction, ...clean } = quote;
  let request: Record<string, unknown> = clean;
  if (permitData) request = { ...clean, permitData, signature: await wallet.signTypedData({ ...permitData, primaryType: "PermitSingle" }) };
  const { swap } = await api("/swap", request);
  if (swap.to.toLowerCase() !== UNIVERSAL_ROUTER.toLowerCase()) throw new Error(`refusing swap to unknown router ${swap.to}`);
  const tx = await send(swap);
  const result = {
    ...base, action: p.action, amountIn: p.action === "eth-to-usdc" ? formatEther(p.amount) : formatUnits(p.amount, 6),
    quotedOut: quote.quote.output.amount, minOut: quote.quote.output.minimumAmount, route: quote.quote.routeString, tx,
  };
  await publish("decisions", result);
  return result;
}
