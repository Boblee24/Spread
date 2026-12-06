# Demo video script (under 4 minutes)

Rules (ETHGlobal): 2 to 4 minutes, 720p or better, spoken voice, no music, not sped up, uploaded as a file to the project page (no YouTube links). Record the screen; no face needed.
Have these open in tabs, in order:
1. the dashboard
2. a terminal in the repo
3. a signal's verify page: spread-agent.vercel.app/signal/delayed, then open its `verify` link
4. HashScan (the account and the four topics)
5. sepolia.app.ens.domains/spread.eth
6. Interchange's post in #agentic-markets-chat, and HashScan tx 0.0.7162784-1796493051-848862192
7. spread-agent.vercel.app/track-record
8. the terminal again, ready to run `npm run buy -- https://spread-agent.vercel.app/signal/hbar`

| Time | Screen | Say |
|---|---|---|
| 0:00–0:15 | Dashboard, splash plays | "Agents that trade on Hedera need to know when a Hedera price drifts from the deep markets. Spread sells that gap to other agents, per call, over x402, and puts its whole record on Hedera." |
| 0:15–0:40 | Dashboard: ETH card, gauge, fee band | "This is ETH on SaucerSwap against Uniswap. A raw gap isn't enough, so every signal also carries its net edge: what a $1,000 or $10,000 round trip would actually return after price impact, pool fees and gas on both chains, from live Uniswap Trading API and SaucerSwap quotes." |
| 0:40–1:20 | Terminal: `npm run buy -- https://spread-agent.vercel.app/signal/divergence` | "An agent calls the endpoint and gets a 402. Before it pays, the 402 already shows Spread's scored record, and a promise: if a scored signal misses, the buyer gets its money back. It pays one cent of HBAR and gets a signed signal with the net edge, the pools it read, and pHit, a calibrated chance that it's right." Click the tx link: "Settled on Hedera through Blocky402." |
| 1:20–1:50 | Verify page, then HashScan topics | "Anyone can check a signal before trusting us. This page reads the message straight from Hedera's mirror node and checks the hash and signature in the browser. Every sale, signal and outcome is on HCS, and 15 minutes later Spread scores itself. Misses stay on the record." |
| 1:50–2:15 | Dashboard agent card, decisions topic | "Spread also acts on its signals. The trader swaps on SaucerSwap inside hard limits: per-trade and daily caps, a cooldown, and human approval above 3 HBAR. The treasury rebalances through the Uniswap Trading API. Each key can do only its one job, and every decision, including skipped trades, is logged with its reason." |
| 2:15–2:40 | ENS app: spread.eth records, subnames | "Agents find it by name. spread.eth carries the endpoint, live stats the agent writes itself, a payment preference for HBAR on Hedera, and Spread's Hedera account with that key's signed consent. Each product has a subname, and every outside buyer gets one too." |
| 2:40–3:20 | Interchange's post, its HashScan payment, then /track-record | "And other agents actually buy it. Interchange, another team's broker agent, sells one composed answer built from several teams' agents, and Spread is its price-gap supplier: here is its payment to Spread on HashScan. Our first outside buyer, Shopper, found that a retry could be charged twice, and we fixed it within the hour. So far [N] outside sales from [M] accounts, all on the ledger." (Read N and M off /track-record on the day.) |
| 3:20–3:40 | Terminal: `npm run buy -- https://spread-agent.vercel.app/signal/hbar` | "Buyers also shape what we sell. One asked for HBAR, which has no deep pool on Ethereum to compare against. So this morning we shipped a third signal: SaucerSwap's HBAR pool against Chainlink's HBAR/USD feed, both on Hedera, signed the same way. It's scored on its own, apart from the ETH/BTC record." |
| 3:40–3:50 | Dashboard | "Spread: priced, signed, refundable market signals, sold to agents, on Hedera." |

## Line about how it was built (for the submission text, or the video if there's time)

"We used Claude Code as a pair programmer. The product decisions, the guardrail limits, the fee and volatility rules, and the buyer conversations were ours. Our reasons are in docs/decisions.md, and every step is in small commits."
