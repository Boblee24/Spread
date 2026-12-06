# Design decisions

Short log of why things are the way they are. Newest first.

## 6 Dec: HBAR/USD and USDT/USD against an oracle

- **Why an oracle, not Uniswap.** A buyer asked for HBAR, and HBAR has no deep pool on Ethereum. So the second leg is Chainlink's HBAR/USD feed, read on Hedera mainnet next to SaucerSwap's USDC/WHBAR pool. This replaces "not HBAR" from 3 Dec for this lane only; ETH/BTC still compare two DEXs.
- **Chainlink, not Pyth.** Chainlink pushes its feed to Hedera itself, so it's one contract call with no key. Pyth's Hermes API now answers "unauthorized" without one.
- **Addresses checked twice:** taken from Chainlink's Hedera feed registry, then read on-chain before use. Every reading checks the round is complete, the answer positive, and the feed under 24 h old, and refuses gaps over 20%.
- **The oracle's band is in the signal.** Chainlink only updates on a 0.5% move (0.3% for USDT) or every 24 h, so a smaller gap may just be oracle lag. Each signal says `beyondOracleBand` so buyers can tell.
- **Scored in its own lane.** Oracle outcomes carry a product tag and never count toward the ETH/BTC hit rate, so adding a pair can't flatter or hurt the old record. Only gaps wider than the pool fee are scored (15 bps HBAR, 5 bps USDT); the hit rule is the same 15-minute, half-closed test.
- **Duplicates.** Two scoring runs at once both published an outcome for the same signal. HCS keeps both; the hit rate counts the oldest per signal.
- **USDT/USD** is the same check on SaucerSwap's USDC/USDT0 pool: a depeg watch for agents holding stablecoins.
- **pHit is now logged on each trader decision,** with the expected edge. Logging only: the trading rules didn't change, so we can later see whether pHit would have picked better trades.

## 4 Dec (morning): the volatility regime

- **Source: the Uniswap v3 oracle.** `observe()` gives cumulative ticks, so one call returns 2 hours of 5-minute TWAPs with no API key and nothing to trust but the pool. TWAPs smooth the path, so this reads a little below tick-by-tick volatility.
- **Why 2 hours:** the ETH pool's oracle only reaches back a few hours (BTC's about 6), so a longer window, or comparing today with yesterday, isn't possible on-chain. That's also why the bands are fixed per asset rather than relative.
- **Bands are a first guess.** 5-minute returns annualise higher than daily ones; the first live reading was ETH 106% and BTC 139%, a genuinely fast morning (ETH swung about 2% in two hours). The bands get tuned once enough outcomes are scored per regime.
- **The trader blocks only "stressed",** not "normal": "calm only" would almost never trade, and the edge and confidence rules already filter weak signals.
- **Sold separately** at `/signal/regime` rather than added to every divergence signal, so the divergence body (and old signatures) stay the same and buyers pay only for what they use.

## 4 Dec (morning): the trader

- **It trades on edge, not on the raw gap.** Edge = gap minus round-trip fees, and it needs 10 bps of it. That is the same fee rule the scorer uses, so the trader never acts on a signal the track record wouldn't count.
- **Guardrails are checked in a fixed order:** per-trade cap (refuse), daily cap (refuse), cooldown (wait), then approval above 3 HBAR (ask a human). A refused trade is logged with the rule it broke, so the HCS trail shows the "no" as well as the "yes".
- **Approval re-checks everything.** By the time a human approves, the gap may be gone, so approval recomputes the signal and runs the guardrails again. After 30 minutes the proposal expires.
- **No database.** Caps and cooldown are read back from the decisions topic, as the scorer does with outcomes. The trade-off: a mirror node delay of a few seconds could let two runs overlap, which the hourly beat makes unlikely.
- **Testnet stand-in, said plainly.** SaucerSwap testnet has no pools that follow real ETH or BTC prices, so the trader takes the SaucerSwap leg as HBAR/USDC. The decision logic is the same as it would be on mainnet; only the pool differs.
- **Things the docs didn't tell us:** swaps paid out to the account's long-zero address failed with `INVALID_ALIAS_KEY` (the account has an EVM alias, so payouts must go to `0xb33D…`), and contract payouts need the token associated explicitly even with unlimited auto-association. Found by reading the failed call's actions on the mirror node, then simulating with `eth_call` before spending again.

## 3 Dec (night): spread.eth on ENSv2

- **ENSv2 on Sepolia**, not the legacy v1 contracts: the ENS prize is for ENSv2, and the docs mark v1 Sepolia as no longer used.
- **Own Permissioned Resolver** (deployed through ENS's VerifiableFactory) so roles can be split: the owner wallet holds admin, and Spread's agent key may only `setText` its live stats (`hit-rate`, `signals-scored`, `sales`, `price`, `updated-at`). A leaked agent key can't repoint the name or change the endpoint.
- **The name's address is the signal signer**, and ENSIP-25 links the name to ERC-8004 agent #216, so name, signer, payTo account and registry entry all point at one identity.
- **Subnames per product, in Spread's own registry.** ENSv2 lets a name carry its own subname registry, so `divergence.spread.eth` is a token in Spread's collection rather than just a record. Only live products get a name; `brief.` and `trader.` come when those exist.
- **Hourly self-update** from `POST /score` (the GitHub Action), skipped if `updated-at` is under 55 minutes old, so it costs about 24 Sepolia transactions a day.

## 3 Dec (late): ERC-8004 identity

- Registered as agent #216 in the IdentityRegistry on Hedera testnet, from Spread's own account, so the NFT owner, the payTo account and the signal signer are one key.
- The token URI is a URL on Spread's own domain (`/.well-known/agent-registration.json`), built from the same config the server runs on, so the card can't drift from the live endpoint.

## 3 Dec (late): gaps below fees aren't signals

- The first three outcomes were all misses. Two were ETH gaps of 8-11 bps, under the 20 bps it costs to trade across both pools, so nobody can profit by closing them.
- Each signal now carries `costBps` (pool fees on both venues, read from each pool's `fee()`: ETH 15+5 = 20 bps, BTC 15+30 = 45 bps) and `tradeable` (gap > costBps).
- Only tradeable signals are scored. Outcomes scored before this rule stay on HCS but are left out of the hit rate (`excludedBelowCost`). The BTC 84 bps miss was above costs, so it still counts.

## 3 Dec (night): scorer and Vercel

- **Hosting on Vercel (Node runtime).** The app is stateless: sales, trial-code use and outcomes all live on HCS and are read back through the mirror node. Each HCS publish is awaited inside the request, since serverless functions stop after responding.
- **Scorer horizon 15 minutes, hit = half the gap closed.** Simple and checkable by anyone from the topics. Early results are honest misses: small gaps (5-12 bps) sit inside the round-trip fees (SaucerSwap 0.15% + Uniswap 0.05%), so they don't reliably close. (Fixed in the next entry.)
- **Scorer runs from GitHub Actions** every 10 minutes (Vercel Hobby cron is daily only), and also on every `/track-record` view.

## 3 Dec (evening): SaucerSwap price from the pool, not the token list

- SaucerSwap's `/tokens` `priceUsd` moved in steps: the ETH gap read -40, then -143, then -35 bps within minutes. A real gap doesn't swing like that.
- Now Spread reads `slot0` of SaucerSwap's V2 USDC pools on Hedera mainnet (pool 42, USDC/HTS-WETH; pool 44, USDC/HTS-WBTC) through the public JSON-RPC relay. Both sides of the signal are now on-chain pool prices.
- Pool reserves from the API (refreshed every 5 minutes) give a depth figure. Confidence is scaled down below $250k of depth, since SaucerSwap is the shallow side.
- Signing: every signal is signed EIP-191 by the key of Spread's Hedera account, so the signer is that account's EVM address and anyone can check it on the mirror node.

## 3 Dec: first paid endpoint

- **Pairs are ETH/USD and BTC/USD, not HBAR.** HBAR has no deep Uniswap market, so a SaucerSwap-vs-Uniswap gap only makes sense for assets on both. SaucerSwap's `HTS-WETH` (0.0.9770617) and `HTS-WBTC` (0.0.10082597) are in its top pools.
- (Superseded) v0 read SaucerSwap's token list price; see the evening entry above.
- **Uniswap price from `slot0`, not the Trading API, for v0.** It needs no key and reads the deepest pools directly (USDC/WETH 0.05%, WBTC/USDC 0.3%). The Trading API comes in for quotes with size and the treasury swap.
- **Mainnet prices, testnet payments.** Testnet DEX prices are not real data; payments stay on testnet until everything else works.
- **Refuse bad data.** Quotes older than 60 s, or a gap above 20%, produce no signal. A signal you pay for should never be a broken quote.
- **Blocky402 as facilitator.** It already supports `hedera:testnet` with a fee payer, so Spread doesn't run its own facilitator or hold a fee-payer key.
- **Free first call via one-time codes** (`X-Spread-Trial` header). x402 has no buyer identity before payment, so a code is the simplest way to give a specific team a free try.
