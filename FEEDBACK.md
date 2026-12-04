# Uniswap Trading API: builder feedback

From building Spread's treasury (`packages/server/src/treasury.ts`): an agent that swaps on Sepolia through the Trading API with no human in the loop.

## What worked well
- Sepolia quotes and swaps worked with a normal API key. No special testnet setup was needed.
- `/quote` → `/swap` with the quote spread into the body was easy to follow. On Sepolia it came back as CLASSIC routing through a v4 pool, and the swap filled exactly at the quoted output (188.589088 USDC for 0.004 ETH).
- `gasFeeUSD` and `routeString` in the quote made it easy to log each decision in a readable form.

## What tripped us up
1. **`routingPreference: "CLASSIC"` is rejected.** The API returns `"routingPreference" must be one of [BEST_PRICE, FASTEST]`. Some guides still list `CLASSIC` as a value. On Sepolia, `BEST_PRICE` returns CLASSIC routes anyway.
2. **The router depends on a header.** Without `x-universal-router-version`, the quote returned a ready `swapTransaction` aimed at `0x7E4f…43f3`. With `2.0`, `/swap` targets `0x3A9D…F98b`. Our agent allowlists the router address, so this showed up as a refused swap. A note in the docs on which router each version uses per chain would help agents that pin addresses.
3. **Testnet pool prices are far from real prices.** The Sepolia WETH/USDC pool quoted about 47,000 USDC per ETH. An agent can't sanity-check a testnet quote against a real price feed, so slippage is the only guard left. A flag in the quote for "this pool's price is far from the reference price" would help.
4. **IPv6 timeouts from Node.** `fetch` from Node 24 timed out connecting to `trade-api.gateway.uniswap.org` on our network until we set `dns.setDefaultResultOrder("ipv4first")`. curl worked, so this may be local, but others may hit it.

## Wish list
- An example in the docs for an autonomous agent: allowlisted router, max size per swap, and a decision log.
- A `/swap` field that echoes the minimum output the transaction enforces, so the agent can check it before signing.
