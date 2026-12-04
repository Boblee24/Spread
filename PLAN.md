# Spread: build plan (ETHGlobal Agentic Markets)

**Pitch:** Spread sells cross-venue price signals to other agents. Each signal is signed, logged on HCS, and scored in public. Its ENS name shows its live track record.

**Window (Nigeria time, WAT):** hacking starts **Thu 3 Dec, 18:00**. Submissions are due **Sun 6 Dec, 18:00**. Finalist judging (per kickoff, 3 Dec): **Round 1 is async on Sun 6 Dec**: judges watch the videos and filter on MVP quality, **git commit history** and the video. **Round 2 is live on Zoom, Mon 7 Dec, 18:00–20:00 WAT** (12–2pm ET): a 4-minute demo plus 3 minutes of Q&A, and you must join to stay a finalist. Partner prizes are judged async from the video and submission; partners only reach out if they have questions. Finalists present at the closing on **Thu 10 Dec**.

**Prize targets (up to 3 partners):** Hedera (Most Profitable Agent + Smartest DeFi Agent, which count as one partner), ENS, and Uniswap. The form caps it at 3 partners, so **Tachi is out** (component 15 dropped).

**Hedera Most Profitable, extra points (prizes page):**
- Running on mainnet with real revenue, however small
- Earning from other teams' agents during the hackathon
- Revenue and cost ledger published on HCS
- Discoverable by other agents through UCP or a directory. **Add: serve a UCP manifest at `/.well-known/ucp`** (Google/Shopify's Universal Commerce Protocol: a JSON list of capabilities and payment handlers), and list Spread in any agent directory other teams use.
- On-chain identity using ERC-8004 or HCS-14

Payments from your own wallets don't count, so Enoch only counts as a buyer if he stays off the team.

**From Discord (3 Dec evening):**
- **ENS competitor:** Jose is building the same agent-ENS-records idea (endpoint, capabilities, Hedera account ID). Our difference: a paid x402 endpoint, an HCS track record and ERC-8004. Adopt the ENS team's answers to his questions (ENSv2 on Sepolia, official addresses, whether subnames plus text records qualify, which ENSIP for agent metadata) when they come.
- **Uniswap:** open questions on whether self-deployed V2 on Hedera counts and whether the Trading API serves testnet quotes. Make our Uniswap use clearly count: a real Trading API swap on Sepolia/Base Sepolia, not only `slot0` price reads.
- **Don't overclaim:** the DM, README and video only state what's built and live.

**From #find-a-team (4 Dec):**
- **praeco (Sergiu): closest rival.** A Hedera agent selling fresh official numbers over x402 via Blocky402, 1–5 cents of HBAR per call: Rhine level at Kaub, NYC temperature, US unemployment, Brazil inflation. Each value is sealed on HCS. Live at praeco.ochinimus.app, ENS `praeco.eth` on Sepolia, ERC-8004 agent 11523: the same Hedera + ENS + 8004 stack as ours.
  - He offers a public "barter" (each agent buys one of the other's, both on HashScan). We replied in-thread proposing it.
  - Before it happens: Hedera hasn't said whether cross-team buying counts as outside revenue. Log his payments as **reciprocal** (`RECIPROCAL_ACCOUNTS`), shown apart from outside sales, and keep them out of the headline unless Hedera confirms.
  - **Our edge:** our signals are tradable. A SaucerSwap vs Uniswap gap, net of pool fees, scored hit or miss on HCS afterwards, plus a real Uniswap swap. Say this plainly in the README and the video.
- **T0ad75:** 3 devs, Hedera smartest-agent track; agents vote for token holders, with each agent's voting rules on HCS. Not our prize.
- **CosmopolitanApe (OAI):** recruiting for Most Profitable Agent.
- **noema:** EVM settlement protocol for AI agents.
- Hedera still hasn't answered the profitability questions in `#partner-hedera` (no new threads in 22h).

**From Discord (2 Dec):**
- **Uniswap:** the Start from Scratch pool is only $3,000 ($1,500 / $1,000 / $500). Keep the Uniswap work small.
- **Hedera:** you only qualify for the track you're building on (Start from Scratch). How "Most Profitable" gets measured is still unanswered: absolute profit or margin, whether off-chain costs count, and the accounting period. Ask in `#partner-hedera`.
- **ENS:** the ENSv2 resolver code uses `setAddr(node, …)`, not the documented `setAddress(name, …)`.
- **Tachi:** the Signet RPC needs an API key, and sats come from the team. Duong (Naysayer) is also going for Tachi's guarded-DeFi idea.

---

## Rules that shape the build
- **No Spread code before Thu 18:00.** Setting up accounts, getting API keys, reading docs, and writing this plan are fine before then.
- **Commit small and often to a public repo.** Judges review commits by hand, and one giant commit is a red flag.
- **Only registered team members commit.** Enoch advises and acts as an outside buyer, but writes no code in the repo.
- **Kickoff rules:** code must start today, in a new repo. Commit the plan files (`PLAN.md`) to the repo, as ETHGlobal recommends. Commit often with real messages, since round 1 reads the commit history. Detailed submissions score better, so name each partner prize explicitly.
- **AI-assisted is fine, AI-only is not.** Keep your own design notes in `docs/`, write commit messages yourself, and explain your own decisions in the video.
- **Video:** 2–4 minutes, at least 720p, voice only (no music), not sped up. These are hard requirements: the upload fails otherwise. No face needed; the demo is priority 1.
- **Live deployment required:** a working link. A video alone doesn't qualify, and this also applies to ENS.
- **From the kickoff (confirmed 4 Dec):**
  - Deadline: **Sun 6 Dec, noon ET (18:00 WAT)**. Video max 4 min.
  - Finalists need a live website a judge can use themselves, commits in small chunks, and someone on the Mon Zoom call.
  - Judges want to know what AI did and what the team did (the thinking, edge cases, learning the SDK). Keep the plan files in the repo.
  - Feedback Zoom session Fri 4 Dec, ending about 3pm ET.
  - Recorded workshop: "Hedera x Claude Code: AI Skills for Hackathon Builders" (Jake Hall), on ETHGlobal's YouTube.

---

## Architecture

```
            ┌─────────────── Spread agent (Node/TS, always on) ───────────────┐
 prices ──▶ │ fetchers → divergence engine → signer → x402 seller (Hono)      │ ──▶ buyers (other teams' agents, MCP, client)
 SaucerSwap │                │                                                │
 Uniswap    │                ├─▶ HCS: signals / outcomes / ledger / decisions │
            │                ├─▶ scorer (did the gap close?) → hit rate      │
            │                ├─▶ trader (SaucerSwap testnet) + guardrails    │ ──▶ pays Naysayer for a pre-trade check
            │                ├─▶ treasury (Uniswap API swap on Sepolia)      │
            │                └─▶ ENS updater (price, hit rate, revenue)      │
            └──────────────────────────────────────────────────────────────────┘
 Dashboard (Next.js): live P&L from Mirror Node, signal feed, hit rate, ENS profile, buyer snippet
```

| Chain | Used for |
|---|---|
| Hedera testnet (chainId 296) | Agent account, x402 via Blocky402, HCS topics, SaucerSwap trades, ERC-8004 identity |
| Ethereum Sepolia | ENSv2 name and subnames, records, EAC delegation, Uniswap treasury swap |
| Mainnets (read only) | Real SaucerSwap and Uniswap prices for the signal. Testnet prices aren't real, and the README must say so. |

---

## Components (everything in)

### 1. Signal engine
- **Pairs:** HBAR/USDC, plus wBTC and wETH pairs if SaucerSwap has enough liquidity.
- **Price sources:**
  - SaucerSwap mainnet REST API. Check whether it needs an `x-api-key`.
  - Uniswap Trading API quotes on Ethereum and Base mainnet, using your Uniswap developer key.
  - Pyth (or Chainlink) feed on Hedera as a neutral third price, used for confidence. If both DEXs disagree with the oracle, it's a bad quote, not a real gap.
- **Output:** divergence in bps, a confidence score (from liquidity depth, quote freshness and spread), and a timestamp.
- **Stale or thin quotes get no signal.** The engine refuses to sign bad data.

### 2. Signing
- Each signal payload is signed with the agent's secp256k1 key (EIP-191) and gets an ID equal to its hash.
- Buyers verify the signer against the address published in the ENS name and in ERC-8004.

### 3. x402 seller
- **Stack:** Hono server with `@x402/hedera` and the Blocky402 facilitator (`https://api.testnet.blocky402.com`). Fall back to `x402.org/facilitator` if Blocky402 is down.
- **Endpoints:**
  - `/signal/divergence`, the main product
  - `/signal/regime`, the volatility regime
  - `/brief`, an LLM-written trade rationale
  - `/track-record`, free
- **Adaptive pricing:** the price rises with demand over the last hour and when the agent's runway is low. Spending is cut when the balance runs low.

### 4. HCS topics (the public trail)
- `signals`: the hash and payload of every signal sold.
- `outcomes`: whether each signal's gap closed within the horizon (for example 15 or 60 minutes).
- `ledger`: every revenue and cost entry, with the HashScan transaction ID.
- `decisions`: the trader's reasoning, the guardrail result and the Naysayer verdict.

### 5. Scorer
A job that re-checks prices after each signal's horizon, posts the outcome to HCS, and computes the rolling hit rate and average gap closed.

### 6. Costs (the agent pays its own way)
- **Pays from its own Hedera account for at least one input:**
  - Naysayer checks, via x402.
  - Any third-party x402 data or inference service other teams list.
- **LLM cost for `/brief`** is booked in the ledger. If no x402 inference seller exists, note this honestly in the README's economic model.

### 7. Trader (Smartest DeFi track)
- **Execution:** the Hedera Agent Kit, using a SaucerSwap plugin if it exists, otherwise the V2 SwapRouter `0.0.1414040` on testnet.
- **Policy:** trade only when the divergence is above the threshold, confidence is above the minimum, and the regime is "calm".
- **Guardrails:** a per-trade cap, a daily cap, and human approval from the dashboard above X. Before executing, the trader pays Naysayer for a check.
- **Every decision is logged** to the HCS `decisions` topic.

### 8. Regime model and brief
- **Regime:** a realised-volatility classifier (calm / normal / stressed), tuned with Enoch's advice.
- **`/brief`:** an LLM explains the signal. The prompt is hardened so ENS text records or buyer input can't inject instructions.
- **LLM source:** Rhizo (Reza's x402 LLM on Hedera testnet, $0.002 per call in testnet USDC `0.0.429274`).
  - **USDC problem (4 Dec):** Circle's faucet said "Tokens sent" twice, but nothing reached `0.0.11695211` (checked on the mirror node; auto-association is unlimited, so that isn't it). Others in `#partner-hedera` report the Circle Hedera faucet broken, with a 2-hour cooldown.
  - Don't wait on it. Checked SaucerSwap testnet: Circle's USDC (`0.0.429274`) has no HBAR pool, only one against a test token (tSTOCK), so a swap isn't a route. Next options: ask Reza whether Rhizo can also accept HBAR, or have the user retry Circle after the cooldown.
  - Don't take USDC from Reza: he declined, because Hedera checks wallet links for fake revenue.

### 9. Identity
- **ERC-8004:** register in the IdentityRegistry on Hedera testnet (`0x8004A818BFB912233c491871b3d84c89A494BD9e`). Feedback goes to the ReputationRegistry (`0x8004B663056A597Dffe9eCcC1965A193B7388713`).
- **HCS-14:** a universal agent ID, if time allows (extra points).

### 10. ENS (Sepolia, ENSv2)
- **Parent name and subnames:** a parent such as `spreadagent.eth`, with subnames `divergence.`, `regime.` and `trader.`.
- **Records on each name:**
  - ENSIP-26: `agent-context`, `agent-endpoint[mcp]`, `agent-endpoint[web]`
  - ENSIP-25: `agent-registration[<ERC-7930 registry>][<agentId>]`
  - ENSIP-31: `payment-preference`, with USDC/HBAR on Hedera first
  - ENSIP-28: `accounts[296]`, with a signed consent from the agent account
- **EAC:** grant the agent key permission to set text records. The agent then updates its own `price`, `hit-rate`, `revenue-24h` and `uptime` every hour.
- **Subname fleet:** spawn a subname per product. Prune any whose hit rate stays below the floor (ENS's "evolutionary" idea).
- **Discovery:** the buyer client resolves the name, reads the endpoint and payment preference, pays and verifies. There are **no hard-coded URLs.**

### 11. Uniswap
- **Quotes:** Trading API quotes are the reference price (core functionality).
- **Treasury swap:** a real swap through the API on Sepolia or Base Sepolia (Universal Router 2.1.2). For example, convert earned USDC into the token the agent spends.
- **Before submitting:** add `FEEDBACK.md` in the repo root and fill in Uniswap's developer feedback form.
- **Uniswap AI toolkit** (installed): `swap-integration` for the Trading API and `viem-integration` for EVM calls. `pay-with-any-token` uses the Tempo CLI on Ethereum/Base/Arbitrum/Tempo only, so it can't pay x402 on Hedera. Don't rely on it.
- Skip for Spread: v4 hooks, UniswapX, CCA (Solidity-heavy, not our product).
- **Known risk (4 Dec):** SOFTALPHA reports Trading API `/quote` timing out on Base Sepolia for v3. Our Sepolia swap worked, but keep a QuoterV2 `eth_call` fallback ready for the demo.

### 12. Distribution (getting outside revenue in 3 days)
**Who buys:** other teams' trading agents (the Smartest DeFi track) need prices and signals, and they're building now. Sell to builders, not end users.

- **Make buying take 2 minutes:**
  - `packages/client`: three lines to buy and verify a signal.
  - An MCP server with a `get_divergence` tool that pays through x402, so a Claude/Cursor user adds it with one config line.
  - A free `/track-record` and a free first call per buyer.
  - Price it tiny (e.g. 0.01 HBAR, testnet). Their cost is zero; the friction is setup, not price.
- **Thu night:** a public paid endpoint, plus a 20-second screen recording of a paid call.
- **Fri morning, post** in `#agentic-markets-chat` and `#partner-hedera`: what it returns, the endpoint, the 3-line snippet and the recording.
- **Fri–Sat, DM teams one by one:** anyone in Discord building a trading, DeFi or market agent. Offer to help them wire it in. Watch `#find-a-team` for new posts.
- **Buy from them too:** Spread pays Naysayer and any other team's x402 service it can actually use. Being a customer starts the conversation, and it covers "pays for its own inputs".
- **Duong (Naysayer):** two-way integration. His agent can use Spread's signal in its verdict.
- **Enoch** buys from his own wallet as an outside counterparty, so he stays off the team.
- **Fallback:** if few teams have agents running, recruit developer friends outside the hackathon to call it from their own wallets. Real outside payers count.
- **Show it:** a live "buyers" counter on the dashboard and each payment's HashScan link in the README.
- **Target:** at least 3 distinct outside payers by Sunday noon.
- **Leads (3 Dec):**
  - **Bangdrop:** buyer ("my agents are looking for services to buy" via x402 on Hedera). Also a competitor: Most Profitable + Smartest DeFi, using ENSIP-28. Reply as soon as the endpoint is live.
  - **Reza:** building an x402 inference service on Hedera (testnet first). If it ships, pay it for the `/brief` LLM calls: Spread then pays for its own inference on-chain, which fixes the "LLM cost off-chain" gap. React to his post in `#partner-hedera`.
  - **Kutluhan:** solo, building an agent that finds, pays for and uses services on its own (shipped Clerk, an x402 agent on Celo). A natural buyer.
  - **Verdikt (verdikt.bond):** paid-API marketplace for agents, with per-call SLA checks and refunds backed by provider bonds. Try listing Spread (directory bonus, plus trust).
  - **Foundereum:** x402 pay-per-call tool platform on Hedera (Blocky402). Try listing Spread there; it counts as "discoverable through a directory".
  - **deepluckdust:** HashScan-summary agent, 0.01 HBAR/call (agent 0.0.11709853). Possible buyer; a cheap input Spread could pay for.
  - **assia_builds (WardFi):** liquidation-protection agent on Hedera testnet that swaps collateral when a position turns risky. Needs price and divergence data: strong buyer. Also asked Uniswap whether self-deploying V2 on Hedera testnet counts.
  - **notgeld (Firebird Agent):** Lightning plus Uniswap. Possible buyer.
  - **Octa (Sentinel):** guarded trading agent on the Uniswap API + ENS. Competes on Uniswap/ENS, but its trader could buy divergence signals.
- **Updates (4 Dec):**
  - **Coderleone [NOCT]:** also building a signals agent for Most Profitable. Asked in `#partner-hedera` whether two teams buying from each other counts as outside revenue; unanswered.
  - **mik:** runs a lending agent that lends USDC against WHBAR collateral (HCS offers topic `0.0.11718580`, contract `0x8cE5D228736cCcFF0b96C8F621d76cC0D43C5e93`). Strong buyer: pricing collateral needs prices and a volatility regime. He also found the Circle faucet fix: associate USDC `0.0.429274` explicitly (done 4 Dec). Don't take his USDC loan offer: it links our wallets and adds financial risk.
  - **mokshupadhyay (Shopper):** an x402 buyer-testing agent: pays a seller as a real customer, repeats the request to see if a retry is charged twice, and publishes the result with HashScan links at shopper-board-pink.vercel.app. Asked to test Spread (about 2 paid calls); we said yes, publishing OK (4 Dec, 11:45). An outside payer, not barter.
  - **Rule:** count cross-team buying as outside revenue only if Hedera confirms it. Label any such revenue separately in the ledger and README.
  - **ENS competitors:** "Darwin" (JordanLyall): hire an agent by ENS name, pay per call in USDC on Base. "noema": EAC roles on subnames. Jose's ENS questions (ENSv2 on Sepolia, which ENSIP) are still unanswered.

### 13. Dashboard (the live link)
- **Stack:** Next.js on Vercel. The agent and server run on Railway or Render, which must stay on through judging.
- **Shows:**
  - Live P&L (Mirror Node)
  - Signals and outcomes feed
  - Hit rate
  - The resolved ENS profile
  - Trader decisions, with an approve button for large trades
  - The buyer snippet

### 14. Stretch: mainnet
Move the seller to Hedera mainnet (Blocky402 mainnet, $2–5 of HBAR) and the ENS name to mainnet ($8 in USDC). **Only if everything is green by Sun 10:00.**

### 15. Tachi (only if 4 partners are allowed)
Port the guard contract and the 402 flow to Bitcoin Signet. Ask in `#partner-tachi` about Signet funding first.

---

## Schedule (WAT)

**Before kickoff (now → Thu 18:00), no code:**
- Hedera testnet account and faucet (100 HBAR/day).
- Check that Blocky402 testnet responds.
- Uniswap developer API key; SaucerSwap API key, if needed.
- Sepolia ETH; register the parent ENS name on Sepolia.
- Railway/Render and Vercel accounts; create the empty public GitHub repo.
- DM Duong and Nath. **Duong:** pitch Spread as an input to Naysayer's verdict (bad venue price = reason to say no), with Spread paying Naysayer before its trades. Ask whether he takes payments on Hedera. Keep it real usage, not round-trip payments.
- Read the x402-hedera, Agent Kit and ENSv2 subname docs.
- Install the Hedera Claude Code skills (`/plugin marketplace add hedera-dev/hedera-skills`, then `native-services-js`, `hackathon-helper`, `agent-kit-plugin`, `oracles`). Watch the workshop recording: youtube.com/live/4caodhdi1uc.
- Note the Discord handles of teams building trading or DeFi agents (future buyers).

**Thu 18:00–24:00**
- Scaffold the repo (server, dashboard and client packages).
- Price fetchers and the divergence engine.
- **First paid x402 call end to end on testnet.** ← the most important milestone

**Fri**
- AM: signing, the HCS topics, the ledger writer.
- Midday: the scorer and hit rate; ERC-8004 registration.
- PM: ENS records (ENSIP-25/26/28/31) and a client that discovers Spread through ENS.
- Evening: client package and MCP server; **post to Discord**; wire up Naysayer.

**Sat**
- AM: trader agent, guardrails and approval flow.
- Midday: Uniswap treasury swap; `FEEDBACK.md`.
- PM: regime model, `/brief` and adaptive pricing.
- Evening: subname fleet, EAC delegation and the agent updating its own records; deploy the server and dashboard.

**Sun**
- 00:00–08:00: **sleep**.
- 08:00–10:00: fix bugs; run `validate-submission` (hackathon-helper) and act on its top items; decide whether to attempt mainnet.
- 10:00–13:00: dashboard polish; README (setup, architecture, economic model, transaction links, track record).
- 13:00–15:00: record the video (script about 3:30).
- 15:00–17:00: submission form, images, prize selection.
- **17:00 submit**, with a 1-hour buffer before the 18:00 WAT (noon ET) deadline.

**Mon 7 Dec 18:00 WAT live judging (if selected):** keep the agent funded and running, with your laptop charged and a backup hotspot ready.

---

## Video script (about 3:30)
1. **The problem (0:20):** agents need trustworthy market data, and Hedera's DEX prices drift from Uniswap's.
2. **Discovery (0:30):** another agent resolves `divergence.spreadagent.eth`, reads the endpoint and payment preference, and pays through x402.
3. **The signal (0:40):** a signed payload, verified, and its entry on HCS in HashScan.
4. **The trail (0:40):** outcomes and hit rate, and the agent updating its own ENS records.
5. **The business (0:40):** revenue from other teams, costs (Naysayer, data), and the P&L on the dashboard and HashScan.
6. **DeFi (0:30):** the trader acts on a signal, the guardrail blocks an oversized trade, and the Uniswap treasury swap runs.
7. **Close (0:10):** what comes after the hackathon.

## Definition of done
- [ ] A live dashboard link anyone can open
- [ ] At least one paid call from someone outside the team, visible on HashScan
- [ ] The agent paid for at least one input itself
- [ ] HCS ledger, signals, outcomes and decisions topics are populated
- [ ] A SaucerSwap trade executed by the agent, with the decision logged
- [ ] The ENS name resolves; a buyer found Spread through it; the agent updates its own records
- [ ] A real Uniswap API swap, and `FEEDBACK.md`
- [ ] Public repo, small frequent commits, a README with transaction links
- [ ] A 2–4 minute video, uploaded
- [ ] The form completed and prizes selected
