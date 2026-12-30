# Swing desk

A paper trading page for NSE shares. It follows the Swing Niveshak 2027 plan with ₹1,00,000 of paper money. It never places a real order.

- `index.html`, `app.js`: the page. It runs as a Claude artifact and uses the viewer's Zerodha, StockScans and NSE BHAV COPY connectors.
- `engine.js`: the trading rules. All limits are in `CFG` at the top.
- `backtest.json`: the past test shown on the page (Nifty 500, July 2022 to December 2026).

Data flow: StockScans lists strong stocks and market breadth, NSE gives index closes, Zerodha gives prices and candles. The account is one database document, `desk/state`. Finished sessions are saved; the running session is replayed from 5-minute candles, so a reload never repeats a trade.

Tests: `node --test test/engine.test.js`

Past test: `node test/backtest.js <folder of price json> <index json>`. Price files are not in this repository. Add `kind=1` for the best-case reading of unclear candles.
