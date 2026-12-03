# Design decisions

Short log of why things are the way they are. Newest first.

## 3 Dec: first paid endpoint

- **Pairs are ETH/USD and BTC/USD, not HBAR.** HBAR has no deep Uniswap market, so a SaucerSwap-vs-Uniswap gap only makes sense for assets on both. SaucerSwap's `HTS-WETH` (0.0.9770617) and `HTS-WBTC` (0.0.10082597) are in its top pools.
- **Uniswap price from `slot0`, not the Trading API, for v0.** It needs no key and reads the deepest pools directly (USDC/WETH 0.05%, WBTC/USDC 0.3%). The Trading API comes in for quotes with size and the treasury swap.
- **Mainnet prices, testnet payments.** Testnet DEX prices are not real data; payments stay on testnet until everything else works.
- **Refuse bad data.** Quotes older than 60 s, or a gap above 20%, produce no signal. A signal you pay for should never be a broken quote.
- **Blocky402 as facilitator.** It already supports `hedera:testnet` with a fee payer, so Spread doesn't run its own facilitator or hold a fee-payer key.
- **Free first call via one-time codes** (`X-Spread-Trial` header). x402 has no buyer identity before payment, so a code is the simplest way to give a specific team a free try.
