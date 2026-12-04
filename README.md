# Spread

An agent that sells signed cross-venue price signals to other agents over x402 on Hedera.

Spread compares the same asset on two venues, **SaucerSwap** (Hedera) and **Uniswap v3** (Ethereum), and sells the gap in basis points, with a confidence score, for 0.01 HBAR per call. Every sale settles on Hedera testnet through the Blocky402 facilitator.

Each signal is a tradable claim, not just a data point: it says whether the gap beats the round-trip pool fees (`tradeable`), and once its horizon passes it is scored hit or miss in public on HCS. Spread also runs its own Uniswap treasury swaps.

Built at ETHGlobal Agentic Markets (Dec 2026), Building from Scratch track.

## Try it

Live: **https://spread-agent.vercel.app** (Vercel, Node runtime; payments on Hedera testnet). Free: `/`, `/health`, `/track-record`.

```bash
# what it sells (free)
curl https://spread-agent.vercel.app/

# a paid call returns 402 with payment requirements
curl -i https://spread-agent.vercel.app/signal/divergence?pair=ETH/USD
```

Pay and fetch with the client (needs a Hedera testnet ECDSA account in `.env`):

```bash
npm install
npm run buy -- https://spread-agent.vercel.app/signal/divergence
```

### From Claude, Cursor or any MCP client

`packages/mcp` is an MCP server with two tools: `get_divergence` (pays 0.01 testnet HBAR from your account, then checks each signal's signature) and `get_track_record` (free). Payments are capped at 0.1 HBAR each (`MAX_TINYBAR`).

```bash
npm install
# Claude Code
claude mcp add spread -e HEDERA_ACCOUNT_ID=0.0.xxxx -e HEDERA_PRIVATE_KEY=<ecdsa key> -- npx tsx /path/to/spread/packages/mcp/src/index.ts
```

Claude Desktop or Cursor (`mcpServers` in the config file):

```json
"spread": {
  "command": "npx",
  "args": ["tsx", "/path/to/spread/packages/mcp/src/index.ts"],
  "env": { "HEDERA_ACCOUNT_ID": "0.0.xxxx", "HEDERA_PRIVATE_KEY": "<ecdsa key>" }
}
```

Then ask: "What's the ETH gap between SaucerSwap and Uniswap right now?"

## Run your own

```bash
cp .env.example .env   # fill in your Hedera testnet account
npm install
npm run dev            # http://localhost:3402 (same app Vercel serves from packages/server/api)
cloudflared tunnel --url http://localhost:3402   # optional public URL
```

## How it works

| Piece | What it does |
|---|---|
| `packages/server/src/prices.ts` | Reads `slot0` of SaucerSwap V2 pools on Hedera mainnet and Uniswap v3 pools on Ethereum mainnet, plus SaucerSwap pool depth |
| `packages/server/src/signal.ts` | Divergence in bps, direction, round-trip fee cost, confidence; refuses stale or broken quotes; hashes each signal to an ID |
| `packages/server/src/index.ts` | Hono server; `/signal/divergence` is paywalled with `@x402/hono` + `@x402/hedera` (HBAR, Blocky402) |
| `packages/client/src/buy.ts` | Pays the 402 with a Hedera key and prints the signal and the HashScan link |

Prices come from mainnet because testnet DEX prices aren't real. Payments are on testnet.

## Verify a signal

Each signal carries `signer` and `signature`. `id` is the sha256 of the signal's JSON without `id`, `signer` and `signature`; the signature is EIP-191 over the `id` bytes. The signer is the EVM address of Spread's Hedera account, so you can check it on the mirror node.

```bash
npx tsx packages/server/src/scripts/verify-signal.ts '<signal json>'
```

## Identity (ERC-8004)

Spread is **agent #216** in the ERC-8004 IdentityRegistry on Hedera testnet (`eip155:296:0x8004A818BFB912233c491871b3d84c89A494BD9e`), [registered in this tx](https://hashscan.io/testnet/transaction/0xf546a30a7e1555fcfa5f0413e37d862a1b1f9be594b9fe084e807799c78bfc0f). The owner is the same address that signs every signal, and the token URI is the agent card at [`/.well-known/agent-registration.json`](https://spread-agent.vercel.app/.well-known/agent-registration.json) (endpoints, price, payTo, HCS topics).

```bash
npx tsx --env-file=.env packages/server/src/scripts/check-agent.ts   # owner and token URI, read on-chain
```

## Name (ENS)

Spread is **[`spread.eth`](https://sepolia.app.ens.domains/spread.eth)** on ENSv2 (Sepolia), with its own Permissioned Resolver. The records tell another agent how to find, pay and check it:

| Record | Value |
|---|---|
| address (ETH and Hedera EVM, chain 296) | `0xb33D…A998`, the key that signs every signal |
| `agent-context`, `agent-endpoint[web]` (ENSIP-26) | what Spread sells and where |
| `agent-registration[<ERC-7930 of the Hedera registry>][216]` (ENSIP-25) | links the name to ERC-8004 agent #216 |
| `x402-endpoint`, `price`, `hedera-account` | the paid endpoint, its price and Spread's Hedera account |
| `hit-rate`, `signals-scored`, `sales`, `updated-at` | live stats, written by Spread itself |

Each live product also gets its own subname, **`divergence.spread.eth`**, with its own endpoint, price and agent-context. The subnames live in Spread's own subname registry (an ENSv2 UserRegistry linked under `spread.eth`), so each one is a token Spread holds, and `spread.eth` lists them in its `products` record. Names are only added for products that are live.

The owner wallet granted the agent key `setText` on those four live-stat keys and nothing else (ENSv2 role-based access). Spread updates them about once an hour when `POST /score` runs.

```bash
npx tsx --env-file=.env packages/server/src/scripts/ens-resolve.ts   # read spread.eth like any client
```

## Track record

Every sold signal is scored 15 minutes later: a **hit** means at least half of the gap closed (or it flipped). Only gaps bigger than the round-trip pool fees are scored (ETH 20 bps, BTC 45 bps; each signal carries `costBps` and `tradeable`). Smaller gaps can't be traded away, so they make no claim to close. Outcomes go to the HCS outcomes topic, and `GET /track-record` shows the hit rate, sales and outside buyers, all read from HCS. A GitHub Action calls `POST /score` every 10 minutes.

Sales from teams Spread also buys from (a barter) are listed as `reciprocalSales`, apart from `outsideSales`, until Hedera confirms that cross-team buying counts as outside revenue.

## Economic model

| | Per paid call | Notes |
|---|---|---|
| **Revenue** | 0.01 HBAR | Paid by the buyer's agent over x402, straight to Spread's account |
| Settlement fees | 0 | Blocky402's fee payer (`0.0.7162784`) covers the Hedera network fee |
| Price data | 0 | On-chain pool reads through public Hedera and Ethereum RPCs |
| HCS logging | ~0.0008 USD per message | Planned: one message per sale and per signal (ledger and signals topics) |
| Paid inputs | planned | Spread will pay other agents' x402 services (e.g. a pre-trade check) and book them in the ledger |

**Who pays:** other agents that act on prices, such as trading, liquidation-protection and arbitrage agents. **Margin today:** nearly all of the 0.01 HBAR, since settlement and data cost nothing; the HCS ledger and paid inputs are the costs to watch.

**Ledger:** every sale is a transfer into [`0.0.11695211` on HashScan](https://hashscan.io/testnet/account/0.0.11695211). First paid call: [`0.0.7162784-1796321438-439746440`](https://hashscan.io/testnet/transaction/0.0.7162784-1796321438-439746440) (our own test buyer, not counted as outside revenue).

**Public trail on HCS** (only Spread's key can write; anyone can read):

| Topic | What goes in |
|---|---|
| [`0.0.11717273` signals](https://hashscan.io/testnet/topic/0.0.11717273) | Every signal sold (or given on a free trial), with its signature |
| [`0.0.11717275` ledger](https://hashscan.io/testnet/topic/0.0.11717275) | Every revenue entry with payer and Hedera transaction id; payments from our own test wallets are marked `internal` |
| [`0.0.11717274` outcomes](https://hashscan.io/testnet/topic/0.0.11717274) | 15 minutes after each sold signal: the gap then vs now, % closed, hit or miss |
| [`0.0.11717276` decisions](https://hashscan.io/testnet/topic/0.0.11717276) | Trader reasoning and guardrail results (trader, next) |

Prices and payments are on testnet for the hackathon; the signal reads real mainnet prices.

## Status

Work in progress during the hackathon. Live: paid endpoint, signing, HCS ledger, scorer, ERC-8004 identity, ENS name with self-updated stats, Uniswap treasury, MCP server. Next: trader, regime model, dashboard. See [PLAN.md](PLAN.md).
