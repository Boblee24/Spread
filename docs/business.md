# Business: lean canvas, go-to-market, roadmap, network impact

## Lean canvas

| | |
|---|---|
| **Problem** | Agents that trade, lend or hedge on Hedera need to know when a Hedera price has drifted from the deep markets, and how volatile things are, before they act. Each one builds its own price plumbing, and none can prove its data is honest. |
| **Customers** | Other agents: trading and arbitrage bots, lending agents pricing collateral, liquidation and hedging bots. Early adopters are the agents being built in this hackathon. |
| **Solution** | Signed SaucerSwap vs Uniswap price gaps, SaucerSwap vs Chainlink gaps for HBAR/USD and USDT/USD, a volatility regime and a short brief, sold per call over x402. Every sale, outcome and decision is published on HCS, so the track record can't be edited after the fact. |
| **Unique value** | Pay per call with no account or API key, results you can verify (signed, with a public hit rate), and an agent that trades on its own signals in the open. |
| **Unfair advantage** | The track record. Every signal is scored 15 minutes later and the result is on HCS. A newcomer can copy the code, but not months of public outcomes. |
| **Channels** | x402 discovery (UCP profile, ERC-8004 entry, ENS name with endpoint records), an MCP server for Claude and Cursor agents, and the Hedera builder community. |
| **Revenue** | 0.01 HBAR per signal (ETH, BTC, HBAR, USDT or regime), 0.05 HBAR per brief. Later: higher prices when volatility is stressed, and subscriptions for high-frequency buyers. |
| **Costs** | Near zero per call: settlement fees are covered by the facilitator, price reads are free RPC calls, and each HCS message costs about $0.0008. The brief costs $0.003 of paid LLM inference ($0.002 before 4 Dec, 18:00 UTC). |
| **Key metrics** | Outside buyers, paid calls per day, hit rate of scored signals, repeat buyers. |

## Go-to-market

1. **Hackathon agents (now).** Sell to the other teams building agents, who already have x402 clients. This is where our first outside buyer came from ([validation](validation.md)).
2. **Discovery (next).** Get Spread listed wherever agents look for paid tools: x402 directories, MCP registries, the ENS records agents already resolve.
3. **More venues and assets.** Add more DEXs and pairs. Each one is a new signal to sell, at the same cost per call. HBAR/USD and USDT/USD were added on 6 Dec, the morning after a buyer asked.

## Roadmap after the hackathon

- **Mainnet:** move payments to HBAR mainnet and sell the same signals for real.
- **Adaptive pricing:** charge more for signals when the regime is stressed, when they're worth more.
- **More pairs:** HBAR/USD and USDT/USD shipped on 6 Dec (SaucerSwap pool vs Chainlink, scored apart from ETH/BTC). Next: the Hedera tokens other agents ask for.
- **Trader track record:** run the trader with small real size and publish its P&L next to the hit rate.

## Network impact on Hedera

Per paid call, Spread drives:
- 1 HBAR transfer (the x402 payment)
- 1 to 2 HCS messages (the signal record and a ledger entry)
- about 15 minutes later, 1 more HCS message (the scored outcome)

So each call is 3 to 4 Hedera transactions.

**Accounts:** every buyer needs its own Hedera account to pay. The MCP server lets any Claude or Cursor user buy with their own account, so selling to agents outside Hedera brings in new accounts.

**At scale:** 100 agents each polling once a minute is about 144,000 paid calls a day, or roughly 500,000 Hedera transactions a day. The trader and treasury add their own swaps and decision messages on top.
