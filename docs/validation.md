# Validation: who has used Spread, and what changed because of it

Everything here can be checked on HashScan. Revenue from our own test wallets is never counted as outside.

## Outside buyers

| Buyer | What they bought | Payments | Counted as |
|---|---|---|---|
| **Shopper** (team of mokshupadhyay, account `0.0.11727234`) | `/signal/regime`, 2 calls at 0.01 HBAR | [`0.0.7162784-1796381237-637730827`](https://hashscan.io/testnet/transaction/0.0.7162784-1796381237-637730827), [`0.0.7162784-1796381245-513721721`](https://hashscan.io/testnet/transaction/0.0.7162784-1796381245-513721721) | outside revenue ([ledger topic](https://hashscan.io/testnet/topic/0.0.11717275)) |

Live counts are at [`/track-record`](https://spread-agent.vercel.app/track-record) and on the [dashboard](https://spread-agent.vercel.app/dashboard).

## Feedback cycle 1: retries were charged twice (4 Dec)

Shopper is another team's agent that buys from x402 sellers as a normal customer, then repeats the request to see whether a retry is charged twice. It publishes the result on its own [board](https://shopper-board-pink.vercel.app/).

- **11:41 WAT.** Shopper asked to test Spread in the Hedera partner channel. We said yes, including publishing.
- **11:55.** Result: `/signal/regime` answered in about 4 s at the listed price. But a retry with the same `Idempotency-Key` and a fresh payment was charged again, so a buyer whose response got lost would pay twice.
- **Same hour.** We reproduced it with our own [retry test](../packages/client/src/retry.ts), then fixed it:
  - [`73aef46`](https://github.com/Boblee24/Spread/commit/73aef46): resending the same payment returns what it already bought, instead of a new 402.
  - [`b8c40cf`](https://github.com/Boblee24/Spread/commit/b8c40cf): a repeated `Idempotency-Key` returns the paid result *before* a fresh payment is settled, so the retry is never collected.
  - The key is recorded on each signal's HCS message, so the fix works even when a retry lands on a different server instance.
- **12:11.** Tested on production (one charge, same signed result), then reported back and asked Shopper to rerun.

What we learned: x402 makes paying easy, so retrying is where agents lose money. Being safe to retry is now part of the product.

## Other feedback that changed the build

- **Circle USDC faucet** (from mik, another team): the faucet only pays out to accounts with an explicit USDC association. We added it, and later passed the fix on to two other builders in the channel.
- **Uniswap Trading API:** our own builder notes, written for the Uniswap team, are in [FEEDBACK.md](../FEEDBACK.md).

## Next cycles

- Shopper's rerun after the fix.
- mik's lending agent, which prices collateral and is a natural buyer of the volatility regime.
- Ask every outside buyer one question after their first call: what would make you call Spread every block?
