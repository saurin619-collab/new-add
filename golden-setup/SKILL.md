---
name: golden-setup
description: >-
  Golden Setup trade planner for Bitcoin and gold, based on the Power of Stocks
  (Subhasish) YouTube playlist. Turns one directional view into a written plan:
  round-number entry, small fixed stop, limited re-entries, a shift to the next
  level after repeated stops, and a 1:3 or better target with three ways to
  exit. Plans long or short, reviews a past trade against the rules, or
  turns the rules into a backtest spec. It never places an order. Use when the
  user says "golden setup", "Power of Stocks setup", "Subhasish strategy",
  "round level entry", or "plan a golden setup trade on BTC or gold".
argument-hint: "[BTC|GOLD] [long|short] [price]"
---

# golden-setup

Decide one direction, make the market prove it by crossing a round level, lose
small several times if needed, and hold the one that moves. The setup loses
more often than it wins, so it depends on the size of the winners.

**Source and limits.** Written from auto-generated Hindi captions, without
seeing any charts. Part 1, Part 2 and Trading Rules captions were the main
source; the three practice sessions were only partly read. These are the
teacher's rules, not proven results. Items marked *(added)* are not his.

## What to get first

1. Instrument: BTC or gold. Others need their own levels and stop; ask.
2. Current price, and the last closed candle (open, high, low, close). Never
   guess a price. Ask, or fetch it and state the source and time.
3. Intraday or positional.
4. Account size and risk per trade, if the user wants a position size.

## The rules

### 1. One view
- Last closed candle closed near its high: long only.
- Closed near its low: short only.
- Anything else is confusing: **no trade**.
- Intraday, read the 1-hour or 4-hour candle before the session. Positional,
  read the daily or weekly candle.
- "Near" is not defined in the videos. *(added)* Use the top or bottom 25% of
  the candle's range, and say that this is an assumption.
- Write the view down. If price runs the other way, do nothing. Never flip.

### 2. Entry level
Use the next round level **in the direction of the trade**: above price for a
long, below for a short. Enter only when price crosses it.

| | BTC intraday | BTC positional | Gold intraday |
|---|---|---|---|
| Level | 100s or 500s | 1,000s | 5s or 10s |
| Stop | 150-200 points (250 at most) | 250-500 points | $3-5 |
| Minimum target | 500-600 points, often 1,000 | 2,000 points | $25-30 |

- If the nearest level is almost touching price, use the next one. Live, he
  kept BTC entries roughly 100-200 points away.
- He is flexible in practice: he also used 75,250 on BTC and 4,808 on gold.
- He says it works in Indian markets intraday only, because of overnight gaps.
  He gives no Indian levels or stops.

### 3. Re-entry
- Stopped out: enter again when price crosses the same level again.
- After 2-3 stops at one level, move to the next round level or the recent
  high (long) or low (short).
- At most 4-5 tries a day in total. In the live sessions he stopped at 3-4.
  Then finish for the day.

### 4. Time
Pick one time and keep it for at least a month. He prefers the US market open.
Skip weekends; he says they rarely move.

### 5. Exit: choose one before entering
- **Partial:** close 80-90% at the target and let the rest run.
- **Book and re-enter:** close all at 1:3, then place a fresh order at the next
  round level in the same direction, with the same small stop.
- **Trail:** in a straight run, keep the stop at the previous candle's high
  (short) or low (long). In a choppy move, wait for price to break past the
  last pullback, then move the stop to that pullback's high (short) or low
  (long).

### 6. Risk
- He teaches 5% of capital per trade, sized to survive 20 straight losses.
  Five stops in one day at 5% is about 25% of the account.
- *(added)* Default to 1% or less per trade, and set a daily loss limit.
- Size = money at risk / stop distance, adjusted for contract size. Ask for
  the contract size; do not assume it.
- Risk more only from profits, never from starting capital.
- His starting advice: paper trade 10 days, then the smallest allowed size.

## Output

Give this plan, filled in, and nothing vaguer:

```
GOLDEN SETUP  <instrument>  <long/short/no trade>  <date, time, price source>
View:        <candle and why>
Entry:       cross of <level>
Stop:        <price> (<distance>)
Target:      <price> (<distance>, 1:<R>)
Tries:       <max>, then done for the day
Shift:       after 2-3 stops, move entry to <next level>
Exit style:  <partial / re-enter / trail>
Worst day:   <max tries x risk per trade, plus fees>
No trade if: <price never crosses the level, or moves the other way>
```

Example (from Trading Rules, 0:32): the daily candle closes weak at 115,295.
Short below 115,000, stop 115,200, target 114,000, so 1:5. Up to 5 tries.
If price rises instead, there is no trade.

## Check before giving a plan
- Stop is on the losing side, target on the winning side, reward at least 1:3.
- Breakeven win rate before fees is 1 / (1 + R): 25% at 1:3, 33% at 1:2.
- Small stops make fees and slippage large relative to risk. Ask for the fee
  rate and include it.

## Reviewing or backtesting
- Review: check each rule in order and say which were kept or broken. A stopped
  trade that followed the rules is not a mistake.
- Backtest: count **every** stop and re-entry, with fees and slippage. If a bar
  touches both stop and target, count the stop. Fix the candle definition,
  time, tries and exit before testing. Report trade count, win rate, average R,
  longest losing streak and maximum drawdown.

## Be honest about
- His backtests were a few dates checked by eye, often without counting stops.
- He showed a 31% win rate with average wins about 3 times average losses, over
  90 days on one account. That is his own screen and not independently checked.
- He says he has a partner deal with the exchange he promotes.
- Never promise profit. Never call the setup proven.

## What it never does
Never places an order, never recommends a broker or exchange, never widens a
stop, and never adds tries after the limit.

Education only, not financial advice. Leveraged crypto and gold trading can
lose the whole account.

## Sources
- Part 1, setup: https://youtu.be/8cbKitkmxFc (rule 0:28, positional 0:52)
- Part 2, exits: https://youtu.be/lArNd0cfsc0 (0:06, 0:21, 1:09)
- Trading Rules: https://youtu.be/tWulhHBOHJU (0:27, 0:32, 0:47, 1:13, 1:21)
- Practice: https://youtu.be/VB-515O3h-s, https://youtu.be/f6oRG58VrEA,
  https://youtu.be/UYAN39Mle-U
