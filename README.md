<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo.svg">
    <img src="brand/logo-light.svg" alt="Spread" width="320">
  </picture>
</p>

# Spread

An agent that sells signed cross-venue price signals to other agents over x402 on Hedera.

Spread compares the same asset on two venues, **SaucerSwap** (Hedera) and **Uniswap v3** (Ethereum), and sells the gap in basis points, with a confidence score, for 0.01 HBAR per call. Every sale settles on Hedera testnet through the Blocky402 facilitator.

Each signal is a tradable claim, not just a data point: it says whether the gap beats the round-trip pool fees (`tradeable`), and once its horizon passes it is scored hit or miss in public on HCS. Spread also runs its own Uniswap treasury swaps.

## Why

- **Problem.** Agents that trade, lend or hedge on Hedera need to know when a Hedera price has drifted from the deep markets, and how volatile things are, before they act. Each builds its own price plumbing, and none can prove its data was honest.
- **What Spread does.** It sells that answer per call, with no account or API key: pay 0.01 HBAR, get a signed signal. Every signal is scored 15 minutes later, in public, on HCS, so its hit rate can't be edited after the fact.
- **Why Hedera.** Cheap, fast payments make per-call pricing work. HCS gives an ordered, timestamped record anyone can read. Each paid call is 3 to 4 Hedera transactions ([network impact](docs/business.md#network-impact-on-hedera)).
- **Proof.** Another team's agent bought from it, found a double charge on retries, and we fixed it the same hour ([validation](docs/validation.md)).

Built at ETHGlobal Agentic Markets (Dec 2026), Building from Scratch track. Demo script: [docs/demo.md](docs/demo.md).

## Try it

Live: **https://spread-agent.vercel.app** (Vercel, Node runtime; payments on Hedera testnet). Docs: **[/docs](https://spread-agent.vercel.app/docs)** (endpoints, verifying signals, safe retries). Dashboard: **[/dashboard](https://spread-agent.vercel.app/dashboard)** (sales, hit rate, signals, trader and treasury decisions, live ENS records, all read from HCS, the mirror node and ENS). Free: `/`, `/health`, `/buyers`, `/track-record`, `/trader`, `/.well-known/ucp`.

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

`packages/mcp` is an MCP server with three tools: `get_divergence` and `get_regime` (each pays 0.01 testnet HBAR from your account, then checks the signature) and `get_track_record` (free). Payments are capped at 0.1 HBAR each (`MAX_TINYBAR`).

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

**Before you buy:** `GET /signal/delayed` returns, free, the newest signal at least 15 minutes old with its outcome. `GET /signal/<id>` shows any published signal and its outcome; in a browser it re-reads the message from the Hedera mirror node and checks the hash and the EIP-191 signature on the page itself, so you don't have to trust Spread's server. Add `?format=json` for JSON.

Each signal carries `signer` and `signature`. `id` is the sha256 of the signal's JSON without `id`, `signer` and `signature`; the signature is EIP-191 over the `id` bytes. The signer is the EVM address of Spread's Hedera account, so you can check it on the mirror node.

```bash
npx tsx packages/server/src/scripts/verify-signal.ts '<signal json>'
```

## Discovery (UCP)

`GET /.well-known/ucp` is a [UCP](https://ucp.dev) business profile (spec `2026-08-25`): the divergence, regime and brief capabilities, each with a JSON Schema under `/schemas/`, and an x402-on-Hedera payment handler. UCP itself only defines shopping capabilities and card or wallet payment handlers, so Spread declares its own under its reverse-domain namespace (`app.vercel.spread-agent.*`), as the spec asks vendors to. A platform that doesn't know these names will skip them; the profile is there so agents that read UCP can find what Spread sells and how to pay.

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
| `refund-rate`, `net-edge-median` | share of outside signal sales refunded, and the median $1k net edge; also written by Spread |
| `payment-preference` (ENSIP-31, data record) | `0x0001000002012800`: native HBAR on Hedera testnet (ERC-7930 chain id 296) |
| `accounts[296]` + proof (ENSIP-28, data records) | Spread's Hedera EVM address, with that key's EIP-712 consent (expires Dec 2027) |

Each live product also gets its own subname, **`divergence.spread.eth`**, **`regime.spread.eth`** and **`brief.spread.eth`**, each with its own endpoint, price and agent-context. The subnames live in Spread's own subname registry (an ENSv2 UserRegistry linked under `spread.eth`), so each one is a token Spread holds, and `spread.eth` lists them in its `products` record. Names are only added for products that are live.

The owner wallet granted the agent key `setText` on the live-stat keys and nothing else (ENSv2 role-based access). Spread updates them about once an hour when `POST /score` runs.

**Buyer names.** Each outside agent that pays Spread gets a name under **`buyers.spread.eth`**: [`shopper.buyers.spread.eth`](https://sepolia.app.ens.domains/shopper.buyers.spread.eth) and [`listreceipt.buyers.spread.eth`](https://sepolia.app.ens.domains/listreceipt.buyers.spread.eth) so far. Records: `alias` (ENSIP-18), `hedera-account`, the buyer's EVM address on Hedera (ENSIP-11), `purchases`, `first-purchase-tx` and `relationship` (`outside`, or `swap` when Spread also buys from it). `buyers.spread.eth` has its own registry and resolver ([`scripts/ens-buyers.ts`](packages/server/src/scripts/ens-buyers.ts)). There the agent key holds only REGISTRAR and SET_TEXT/SET_ADDRESS, and it holds them nowhere else. So the agent can name a new buyer itself, hourly from `POST /score`, but it can't touch `spread.eth`. List: [`/buyers`](https://spread-agent.vercel.app/buyers).

The ENSIP-31 and ENSIP-28 records were set once by the owner ([`scripts/ens-trust.ts`](packages/server/src/scripts/ens-trust.ts)), which checks the spec's Consent type hash and Sepolia domain separator before signing.

```bash
npx tsx --env-file=.env packages/server/src/scripts/ens-resolve.ts   # read spread.eth like any client
```

## Track record

Every sold signal is scored 15 minutes later: a **hit** means at least half of the gap closed (or it flipped). Only gaps bigger than the round-trip pool fees are scored (ETH 20 bps, BTC 45 bps; each signal carries `costBps` and `tradeable`). Smaller gaps can't be traded away, so they make no claim to close. **Scorer v2 (since 5 Dec):** signals that carry `execution` are scored only if a $1k round trip was profitable after impact, fees and gas (`netEdgeBps` > 0); their outcomes say `scorer: "v2"`. Older signals keep the v1 rule and are never rescored. `/track-record` and every 402 show the split in `byScorer`. Each sold signal also carries `pHit`, a calibrated hit probability from a small logistic regression (gap over fees, SaucerSwap depth) refit every 10 minutes from these outcomes, with the sample size it was fit on. Since 6 Dec the trader also records `pHit` and `expectedEdgeBps` (pHit × edge) with each decision on HCS; they are logged for later review and don't change what it trades. `confidence` stays the simpler depth-and-sanity score it always was. Outcomes go to the HCS outcomes topic, and `GET /track-record` shows the hit rate, sales and outside buyers, all read from HCS. A cron-job.org job calls `POST /score` every 10 minutes (with a shared `x-score-token`); GitHub's schedule never fired for this repo, so the Action is now a manual backup.

**Reputation before payment.** Every 402 from a paid endpoint carries the record a buyer would want before paying: a `reputation` object in the body (hit rate, hits, signals scored, the scoring rule, links to `/track-record` and the outcomes topic, and the signing address) and an `x-spread-reputation` header. An agent can decide whether Spread's past signals were good enough without paying first.

Sales from teams Spread also buys from (a barter) are listed as `reciprocalSales`, apart from `outsideSales`, until Hedera confirms that cross-team buying counts as outside revenue.

### Refunds (built, off until switched on)

When a scored divergence signal misses, Spread can pay the buyer back (0.01 HBAR) from its own account and log it as a `refund` expense on the ledger topic. Rules: only real outside payments, never our test wallets or swap partners; once per payment, even if it bought both pairs; at most `REFUND_DAILY_CAP` (default 10) a day. Each sold signal records the payer's Hedera transaction id (`tx`), which is how a miss is traced back to who paid. Refunds stay off until `REFUNDS_SINCE` is set, and only signals sold after that time qualify. When on, every 402's `reputation` says so.

## HBAR/USD vs oracle

`GET /signal/hbar` (0.01 HBAR, signed the same way) compares SaucerSwap's USDC/HBAR pool (0.0.3964804) with Chainlink's HBAR/USD feed, both read on Hedera mainnet. HBAR has no deep pool on Ethereum, so the second leg is an oracle, not a DEX. A buyer asked for it on 6 Dec. The feed only updates on a 0.5% move or every 24 hours, so `beyondOracleBand` flags gaps bigger than that. It is scored in its own lane: 15 minutes after a gap over 15 bps (the pool fee), a hit means at least half of it closed. Its outcomes carry `product: "hbar-oracle"` and its hit rate is reported as `hbar` on `/track-record`, never mixed into the ETH/BTC record.

`GET /signal/usdt` (same price, same signing and scoring) does the same for USDT: SaucerSwap's USDC/USDT0 pool (0.0.10418141) against Chainlink's USDT/USD feed on Hedera, as a depeg check. That feed updates on a 0.3% move, and gaps over 5 bps (the pool fee) are scored, reported as `usdt` on `/track-record`.

## Volatility regime

`GET /signal/regime` (0.01 HBAR, signed like the divergence signal) says whether a market is **calm**, **normal** or **stressed**. It reads 25 points from the Uniswap v3 pool's own price oracle (`observe()`), turns them into 24 five-minute TWAPs over the last 2 hours, and annualises the spread of their log returns. No data vendor: the pool is the source.

- Bands (annualised): ETH calm under 40%, stressed over 100%; BTC calm under 30%, stressed over 75%. These are a first guess, set for 5-minute sampling, to be tuned against scored outcomes.
- The trader stands aside when the regime is stressed: gaps can widen before they close and fills slip.
- Locally: `npx tsx --env-file=../../.env src/scripts/regime.ts`.

## Trader (Hedera, SaucerSwap)

`packages/server/src/trader.ts` acts on Spread's own signals once an hour and logs every decision, including "do nothing", to the HCS decisions topic. `GET /trader` shows its rules, pending approvals and recent decisions.

- **Policy:** trade only when the gap beats the round-trip fees by at least 10 bps, confidence is at least 0.3, and the regime isn't stressed. Size grows with the edge.
- **Guardrails:** a per-trade cap (5 HBAR), a daily cap (20 HBAR over 24 h), a one-hour cooldown, and human approval above 3 HBAR. A pending trade is approved with `POST /trader/approve/<id>` (token required); the guardrails run again, and the trade is dropped if a fresh signal no longer agrees or 30 minutes have passed.
- **Execution:** SaucerSwap V1 router on Hedera testnet, through the Hedera SDK. The signals read mainnet prices, and testnet has no pools that track them, so the trader takes the SaucerSwap leg with HBAR/USDC standing in for the asset/USDC pool. Mainnet would use the real WETH/WBTC pools.
- **State:** none of its own. Caps and cooldown are computed from the decisions topic, so it runs the same on Vercel or a laptop.
- Try it: `npx tsx --env-file=../../.env src/scripts/trade.ts --dry` (add `--size 10` to watch the per-trade cap refuse it).
- First swaps (manual tests of the swap path, logged on HCS as tests): [HBAR → USDC](https://hashscan.io/testnet/transaction/0.0.11695211-1796366028-096827622), [USDC → HBAR](https://hashscan.io/testnet/transaction/0.0.11695211-1796366049-213677839).
- Edge case we hit: tokens sent to the account's long-zero address (`0x…b2746b`) fail with `INVALID_ALIAS_KEY` because the account has an EVM alias, so swaps pay out to the alias (`0xb33D…`). Contract payouts also need USDC associated explicitly.

## Treasury (Uniswap)

`packages/server/src/treasury.ts` keeps the agent key's Sepolia ETH (gas for ENS updates) between 0.004 and 0.008 ETH, swapping through the Uniswap Trading API when it drifts out of range (at most 0.005 ETH per swap). It only signs transactions aimed at the allowlisted Universal Router, and logs each decision, including holds, to the decisions topic. First swap: [0.004 ETH → 188.59 USDC](https://sepolia.etherscan.io/tx/0x1fbb61fdefc0602864e5ae2ea649e9e90e18b162c5103c0c74ad8f7b53e628df). Builder feedback: [FEEDBACK.md](FEEDBACK.md).

## Speed, fees and alternatives

**Latency.** The first request (the 402 with the price) returns in about 0.7 s. A full paid call took about 12 s end to end in our test (4 Dec), counting client start-up, signing, settlement on Hedera through the facilitator, and reading both pools. Most of that is payment settlement. Spread is meant for agents deciding whether a gap is worth acting on, not for high-frequency trading.

**Exchange fees.** Every signal carries `costBps`, the pool fees for buying on one venue and selling on the other: ETH 20 bps (SaucerSwap 0.15% + Uniswap 0.05%), BTC 45 bps (0.15% + 0.30%). `tradeable` is true only when the gap is bigger than that. It leaves out gas, bridging and slippage.

**Net edge (since 5 Dec).** Each sold signal also carries `execution`: real quotes for a round trip at $1k and $10k, buying on the cheap venue and selling on the rich one. The Uniswap leg comes from the Uniswap Trading API `/quote` on Ethereum mainnet (AMM pools only, with `gasFeeUSD`). The SaucerSwap leg comes from SaucerSwap's QuoterV2 (`0.0.3949424`) on Hedera mainnet, plus gas at the network gas price. `netEdgeBps` is what is left after price impact, pool fees and gas on both chains; `maxProfitableSizeUsd` is the largest tested size that still makes money. Moving the asset between chains (bridging) is not included, and the signal says so. If the quotes are slow, the signal uses ones up to 5 minutes old (see `quotedAt`) or ships without `execution`. This adds a few seconds to a paid call (capped at 9 s).

**Alternatives.**

| | What it gives you | How you pay |
|---|---|---|
| Swap aggregators (1inch, 0x, Paraswap) | the best route for a trade you've already decided on | per trade |
| Oracles (Chainlink, Pyth, Supra) | one reference price per asset | integration |
| Data vendors (Kaiko, Amberdata, CoinGecko API) | market data for people | subscription and API key |
| **Spread** | the Hedera vs Ethereum gap, net of fees, signed, with a public hit rate | per call over x402, no account |

## Economic model

| | Per paid call | Notes |
|---|---|---|
| **Revenue** | 0.01 HBAR (`/signal/*`), 0.05 HBAR (`/brief`) | Paid by the buyer's agent over x402, straight to Spread's account |
| Settlement fees | 0 | Blocky402's fee payer (`0.0.7162784`) covers the Hedera network fee |
| Price data | 0 | On-chain pool reads through public Hedera and Ethereum RPCs |
| HCS logging | ~0.0008 USD per message | Live: one message per sale and per signal, plus outcomes and decisions (signals with net-edge quotes are 2 chunks) |
| Execution quotes | 0 | Uniswap Trading API and SaucerSwap's quoter via a free-tier Hedera RPC (Validation Cloud) |
| Refunds | 0.01 HBAR per missed signal | Outside buyers only, once per payment, at most 5 a day; each one is an `expense` on the ledger |
| Paid inputs (`/brief` only) | $0.003 in testnet USDC ($0.002 before 4 Dec, 18:00 UTC) | Spread pays [Rhizo](https://api.rhizo.reza.dev), another team's x402 LLM on Hedera, for each brief's plain-English read, from its own account; booked as an `expense` in the HCS ledger. First one: [`0.0.9185802-1796373565-359874176`](https://hashscan.io/testnet/transaction/0.0.9185802-1796373565-359874176) |

**`/brief`:** fresh signed signals for every pair plus a two-sentence read written by an LLM. Spread buys that read per call from Rhizo, so the agent pays for its own inference on-chain instead of hiding an API bill. Margin: 0.05 HBAR in, $0.003 out. The prompt carries only Spread's own numbers (no buyer input), so a buyer can't steer the model.

**Who pays:** other agents that act on prices, such as trading, liquidation-protection and arbitrage agents. **Margin today:** nearly all of the 0.01 HBAR, since settlement and data cost nothing; the HCS ledger and paid inputs are the costs to watch.

**Ledger:** every sale is a transfer into [`0.0.11695211` on HashScan](https://hashscan.io/testnet/account/0.0.11695211). First paid call: [`0.0.7162784-1796321438-439746440`](https://hashscan.io/testnet/transaction/0.0.7162784-1796321438-439746440) (our own test buyer, not counted as outside revenue).

**Public trail on HCS** (only Spread's key can write; anyone can read):

| Topic | What goes in |
|---|---|
| [`0.0.11717273` signals](https://hashscan.io/testnet/topic/0.0.11717273) | Every signal sold (or given on a free trial), with its signature |
| [`0.0.11717275` ledger](https://hashscan.io/testnet/topic/0.0.11717275) | Every revenue entry with payer and Hedera transaction id; payments from our own test wallets are marked `internal` |
| [`0.0.11717274` outcomes](https://hashscan.io/testnet/topic/0.0.11717274) | 15 minutes after each sold signal: the gap then vs now, % closed, hit or miss |
| [`0.0.11717276` decisions](https://hashscan.io/testnet/topic/0.0.11717276) | Trader and treasury decisions: reasoning, guardrail results, and transaction ids |

Prices and payments are on testnet for the hackathon; the signal reads real mainnet prices.

## Prize mapping

| Prize | Where to look |
|---|---|
| Hedera: Most Profitable Agent | x402 sales and every cost (Rhizo inference, refunds) on the HCS ledger; outside, swap and internal revenue labelled apart at [`/track-record`](https://spread-agent.vercel.app/track-record) |
| Hedera: Smartest DeFi Agent | signals with executable net edge, a public hit rate scored on HCS, refunds when wrong, and a trader with guardrails ([Trader](#trader-hedera-saucerswap)) |
| ENS | `spread.eth` on ENSv2: agent-written live stats, ENSIP-25/26 agent records, ENSIP-31 payment preference, ENSIP-28 owned account, product subnames, and buyer names under `buyers.spread.eth` |
| Uniswap | Uniswap Trading API `/quote` prices the Ethereum leg of every signal's net edge; the treasury swaps through the Trading API ([Treasury](#treasury-uniswap)) |

## Status

Live on Hedera testnet: paid endpoints (divergence, regime, brief), signing, HCS ledger, scorer, ERC-8004 identity, ENS name and product subnames, Uniswap treasury, MCP server, trader with guardrails, volatility regime, safe retries, and the [dashboard](https://spread-agent.vercel.app/dashboard). First outside buyer on 4 Dec.

- [Validation](docs/validation.md): outside buyers, and the feedback that changed the build
- [Business](docs/business.md): lean canvas, go-to-market, roadmap, network impact
- [Design decisions](docs/decisions.md) and the [plan](PLAN.md)
