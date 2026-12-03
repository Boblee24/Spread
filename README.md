# Spread

An agent that sells signed cross-venue price signals to other agents over x402 on Hedera.

Spread compares the same asset on two venues, **SaucerSwap** (Hedera) and **Uniswap v3** (Ethereum), and sells the gap in basis points, with a confidence score, for 0.01 HBAR per call. Every sale settles on Hedera testnet through the Blocky402 facilitator.

Built at ETHGlobal Agentic Markets (Dec 2026), Building from Scratch track.

## Try it

```bash
# what it sells (free)
curl https://<endpoint>/

# a paid call returns 402 with payment requirements
curl -i https://<endpoint>/signal/divergence?pair=ETH/USD
```

Pay and fetch with the client (needs a Hedera testnet ECDSA account in `.env`):

```bash
npm install
npm run buy -- https://<endpoint>/signal/divergence
```

## Run your own

```bash
cp .env.example .env   # fill in your Hedera testnet account
npm install
npm run dev            # http://localhost:3402
cloudflared tunnel --url http://localhost:3402   # optional public URL
```

## How it works

| Piece | What it does |
|---|---|
| `packages/server/src/prices.ts` | Reads SaucerSwap mainnet token prices and Uniswap v3 mainnet pool prices (`slot0`) |
| `packages/server/src/signal.ts` | Divergence in bps, direction, confidence; refuses stale or broken quotes; hashes each signal to an ID |
| `packages/server/src/index.ts` | Hono server; `/signal/divergence` is paywalled with `@x402/hono` + `@x402/hedera` (HBAR, Blocky402) |
| `packages/client/src/buy.ts` | Pays the 402 with a Hedera key and prints the signal and the HashScan link |

Prices come from mainnet because testnet DEX prices aren't real. Payments are on testnet.

## Status

Work in progress during the hackathon. See [PLAN.md](PLAN.md) for the full plan (HCS ledger, scoring, ENS identity, trader, Uniswap treasury).
