# token-launch-radar-akun4

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/bayipanda85-ux/token-launch-radar-akun4/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/bayipanda85-ux/token-launch-radar-akun4/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Fajar Radar: every protocol in the sealed DefiLlama snapshot, accounted for in the open and ranked where it
records no token. Of 758 protocols: 416 record a live token and are set aside, 149 are wrapper/bridge/exchange
products excluded by named reason, and **193 are ranked** — all 40 watchlist protocols plus 153 early finds down
to the snapshot's own $5M floor.

## Model

Implied launch value = TVL × blended multiple × momentum × seasoning × breadth. The blended multiple mixes, in
log space, the median market-cap/TVL of same-category protocols whose token already trades with a **size curve**
— OLS of log10(market cap) on log10(TVL) over 125 traded peers: `log10(mcap) = 2.593 + 0.571·log10(TVL)` — so a
$3B protocol is not valued at a $10M protocol's multiple.

## Validation (held out, same snapshot)

- **Launch propensity:** a 5-fold logistic model (size, age, chains, 7d change, in-fold category rate) predicting
  whether a clean protocol records a token, n=430, base rate 0.551: **AUC 0.783, Brier 0.187** out of fold.
- **Size curve:** held-out median |log10 error| **0.518** (mean 0.656), refit per fold.
- **Rank uncertainty:** bootstrap p10–p90 per row from 240 seeded resamples of the peer multiples.

## Farm verdict, costed in $/hour

Each row prices gas + 6%/yr carry + fees on a TVL-tiered ticket over 8–10 weeks against the
probability-weighted airdrop share (propensity × 10%-of-implied pool × pro-rata share of an assumed
25%-of-TVL active base): **9 farm / 67 watch / 117 skip** at a $5/hour farm bar. Biggest implied value is not
the best farm — dilution decides, and the board says so per row.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser. Node 22.18+, standard library only, no network, deterministic.

MIT licensed. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
