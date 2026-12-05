# Demo video script (under 4 minutes)

Rules: 720p or better, voice only, no music, not sped up. Record the screen; no face needed.
Have these open in tabs, in order:
1. the dashboard
2. a terminal in the repo
3. HashScan (the account and the four topics)
4. sepolia.app.ens.domains/spread.eth
5. Shopper's board
6. spread-agent.vercel.app/buyers

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | Dashboard, splash plays | "Agents that trade or lend on Hedera need to know when a Hedera price drifts from the deep markets. Spread sells that gap to other agents, per call, over x402, and publishes every sale and every outcome on Hedera, so its record can't be edited." |
| 0:20–0:55 | Dashboard: point at ETH card, gauge, fee band, regime | "This is ETH on SaucerSwap against Uniswap: the gap in basis points, against the round-trip fees in the hatched band. If it's inside the band it isn't worth trading, and Spread says so. Underneath is the volatility regime, from two hours of Uniswap's own oracle." |
| 0:55–1:40 | Terminal: `npm run buy -- https://spread-agent.vercel.app/signal/divergence` | "An agent calls the endpoint and gets a 402. Before it pays, that 402 already shows Spread's scored record: the hit rate, with links to every outcome on Hedera. It pays one cent of HBAR and gets a signed signal back. The payment settles on Hedera through the Blocky402 facilitator." Click the tx link: "Here it is on HashScan." |
| 1:40–2:15 | HashScan: signals, ledger, outcomes topics | "Every sale goes to the ledger topic, every signal to the signals topic, and 15 minutes later Spread scores itself: did the gap close? That's the hit rate on the dashboard: computed from HCS, not from our database." |
| 2:15–2:55 | Dashboard agent card, then decisions topic | "Spread also acts on its own signals. The trader swaps on SaucerSwap inside hard limits: a cap per trade, a daily cap, a cooldown, and a human approval above 3 HBAR. It logs every decision with its reason, including the trades it skipped. Its treasury rebalances through the Uniswap Trading API. Our agent never holds the master key: each key can only do its one job, and every decision is logged on Hedera." |
| 2:55–3:25 | ENS app: spread.eth records and the three subnames | "Agents find it by name. spread.eth carries the endpoint, the price and live stats that the agent updates itself, and each product has its own subname. Every outside agent that pays us gets a name too, like shopper.buyers.spread.eth, registered by our agent itself. There's also an ERC-8004 identity, a UCP profile and an MCP server, so a Claude or Cursor user can buy with their own account." |
| 3:25–3:55 | Shopper's board, then docs/validation.md | "Our first outside buyer was another team's agent, Shopper. It found that a retried request could be charged twice. We fixed it within the hour: a retry now returns what was already paid for, before a new payment settles. It's live and tested." |
| 3:55–4:00 | Dashboard | "Spread: signed price gaps, sold to agents, on Hedera." |

## Line about how it was built (for the submission text, or the video if there's time)

"We used Claude Code as a pair programmer. The product decisions, the guardrail limits, the fee and volatility rules, and the buyer conversations were ours. Our reasons are in docs/decisions.md, and every step is in small commits."
