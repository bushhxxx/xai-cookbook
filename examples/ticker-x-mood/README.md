---
title: Ticker to 𝕏 Mood
seo_title: "Stock and Coin Mood: Score Live 𝕏 Posts for a Ticker"
description: Pass a stock or coin ticker and score live 𝕏 mood as bullish, bearish, or neutral from popular posts about it.
type: app
level: intermediate
languages: [typescript]
capabilities: [x-data, structured-output, reasoning]
models: [grok-4.7]
env: [XAI_API_KEY]
icon: line-chart
authors: [bushhxxx]
date: 2026-12-25
---

# Ticker to 𝕏 Mood

This app scores the live mood on 𝕏 for any stock or coin ticker, such as `AAPL`, `TSLA`, `BTC`, or `ETH`. It follows the same search, filter, and score steps as the [𝕏 sentiment tracker](../x-sentiment-tracker/), with the Bitcoin market framing from the [𝕏 sentiment notebook](../x-sentiment-analysis/).

Give it a ticker and it searches 𝕏 for popular posts about that ticker from the last 3 days, keeps the posts that speak to market mood, and prints a score from -1 (bearish) to +1 (bullish), a bullish / bearish / neutral label, a short reason, and a few supporting posts.

## What you'll learn

- Turn a ticker into an 𝕏 search query with the cashtag, the symbol, and the hashtag
- Search 𝕏 with Grok's built-in X Search tool and keep only the posts X Search cited
- Filter noise with a low reasoning effort, then score market mood as structured output
- Read `XAI_API_KEY` from `.env` and fail with a clear message when it is missing

## Run it

You need Node.js 22.13 or later. Put your API key in `.env` at the root of the repo, or export `XAI_API_KEY`. Grok searches 𝕏 for you, so you don't need an X developer account.

```bash
cd examples/ticker-x-mood/typescript
npm install
npm start -- AAPL
```

Pass any ticker. A leading `$` is fine:

```bash
npm start -- BTC
npm start -- '$ETH'
```

The command prints the ticker, the score, the mood label, Grok's reasoning, and a few supporting posts. A run searches once per day for the last 3 days. X Search is billed per post it fetches, on top of token costs. To search a different number of days, change `DAYS` at the top of `src/mood.ts`.

## How it works

The shared code is in `src/mood.ts`. `scoreTicker()` runs these steps:

1. `parseTicker()` strips a leading `$`, uppercases the symbol, and rejects anything that is not a short ticker.
2. `findPosts()` streams a `grok-4.7` request with `xSearch()` limited to one day, asking for that day's most popular posts as JSON. The query is `($TICKER OR TICKER OR #TICKER) min_faves:20 -is:retweet -is:reply`. Citations keep only the posts X Search actually returned. `scoreTicker()` runs one search for each of the last 3 days and drops duplicates.
3. `filterPosts()` keeps posts that speak to the ticker's market mood, using a low reasoning effort.
4. `scoreMood()` scores the kept posts from -1 (bearish) to 1 (bullish) and returns the reasoning and the posts that influenced the score. Scores outside -1 to 1 are clamped.

`src/index.ts` checks for `XAI_API_KEY`, runs `scoreTicker()`, and prints the result. It never prints the key.
