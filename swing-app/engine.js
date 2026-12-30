// Swing plan engine: pure functions, shared by the live page, the backtest and the tests.
// Bars are [date, open, high, low, close, volume], oldest first.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Engine = make();
})(typeof self !== 'undefined' ? self : this, function () {
  const CFG = {
    capital: 100000, sizePct: 20, maxPct: 25, addPct: 10, riskPct: 1, maxPositions: 5,
    minPrice: 30, minTurnover: 5e7, nearHigh: 0.8, uptrend: 1.3, minRS: 10,
    stopMin: 3, stopMax: 4, rr: 3, costMove: 5, partialStrong: 15, partialWeak: 9,
    gapDown: -3, marketGapDown: -1, gapFlat: 1, gapMax: 3, chase: 2, actionable: 5, focus: 12,
    halfAfter: 3, pauseAfter: 5, pauseDays: 7, slip: 0.05, breadthLow: 35, followLow: 40
  };
  const O = 1, H = 2, L = 3, C = 4, V = 5;
  const mean = (b, k, from, to) => { // inclusive, clamped at the start
    from = Math.max(0, from); let s = 0;
    for (let i = from; i <= to; i++) s += b[i][k];
    return s / (to - from + 1);
  };
  const sma = (b, n, i = b.length - 1) => i + 1 < n ? null : mean(b, C, i - n + 1, i);
  const rangePct = (b, from, to) => {
    from = Math.max(0, from); let s = 0;
    for (let i = from; i <= to; i++) s += (b[i][H] - b[i][L]) / b[i][C];
    return 100 * s / (to - from + 1);
  };

  // Sizes of each fall inside a base, in %, using swings of 3% or more.
  function falls(b, p, i) {
    const out = []; let peak = b[p][H], low = Infinity, down = true;
    for (let k = p + 1; k <= i; k++) {
      if (down) {
        if (b[k][L] < low) low = b[k][L];
        else if (b[k][H] >= low * 1.03) { out.push(100 * (peak - low) / peak); down = false; peak = b[k][H]; }
      } else if (b[k][H] > peak) peak = b[k][H];
      else if (b[k][L] <= peak * 0.97) { down = true; low = b[k][L]; }
    }
    if (down && low < Infinity) out.push(100 * (peak - low) / peak);
    return out.filter(x => x >= 2);
  }

  // Pages 3 to 5 of the plan. Returns the setup standing at bar i, or null.
  function detect(b, i = b.length - 1, cfg = CFG) {
    if (i < 25) return null;
    const c = b[i][C];
    if (c < cfg.minPrice) return null;
    let t = 0; for (let k = i - 19; k <= i; k++) t += b[k][C] * b[k][V];
    if (t / 20 < cfg.minTurnover) return null;
    let hi = 0; for (let k = Math.max(0, i - 251); k <= i; k++) if (b[k][H] > hi) hi = b[k][H];
    if (c < cfg.nearHigh * hi) return null;
    const s50 = sma(b, 50, i), s200 = sma(b, 200, i);
    if (s50 && c < s50) return null;
    if (s50 && s200 && s50 < s200) return null;
    let top = Math.max(b[i][H], b[i - 1][H], b[i - 2][H], b[i - 3][H]);
    let low = Math.min(b[i][L], b[i - 1][L], b[i - 2][L], b[i - 3][L]), best = null;
    for (let p = i - 4; p >= Math.max(5, i - 50); p--) {
      if (best && b[p][H] > best.pivot * 1.03) break;
      if (b[p][H] >= top) {
        const len = i - p, pivot = b[p][H], depth = 100 * (pivot - low) / pivot, dist = 100 * (pivot - c) / pivot;
        let floor = Infinity; for (let k = Math.max(0, p - 60); k <= p; k++) if (b[k][L] < floor) floor = b[k][L];
        const run = pivot / floor;
        const dry = mean(b, V, p + 1, i) / mean(b, V, p - 19, p);
        const calm = rangePct(b, i - 4, i) / rangePct(b, p - 19, p);
        if (run >= cfg.uptrend && dry < 1 && calm < 1 && dist <= cfg.focus) {
          const f = falls(b, p, i);
          const vcp = f.length >= 2 && f.every((x, k) => !k || x < f[k - 1]) && f[f.length - 1] <= 8;
          const type = i < 250 && len <= 9 && depth <= 15 ? 'IPO base'
            : len >= 5 && len <= 15 && depth <= 8 ? 'Tight range'
            : len >= 10 && depth <= 30 && vcp ? 'Volatility contraction'
            : len >= 20 && len <= 45 && depth <= 25 ? 'Standard base' : null;
          // Keep going outwards: the line is the top of the whole base, not of its last few days.
          if (type) best = { type, pivot, baseLow: low, len, depth, dist, run: 100 * (run - 1), dry, calm,
            falls: f, close: c, date: b[i][0], ready: dist <= cfg.actionable };
        }
      }
      if (b[p][H] > top) top = b[p][H];
      if (b[p][L] < low) low = b[p][L];
    }
    return best;
  }

  // Page 2. idx = {close, s10, s20} for Nifty Smallcap 100. breadth, follow in % or null.
  function regime(idx, breadth, follow, cfg = CFG) {
    const a10 = idx.close > idx.s10, a20 = idx.close > idx.s20;
    let level = a10 && a20 ? 2 : !a10 && !a20 && breadth != null && breadth < cfg.breadthLow ? 0 : 1;
    if (follow != null && follow < cfg.followLow && level) level--;
    return { level, name: ['Very weak', 'Weak', 'Strong'][level], mult: [0, 0.5, 1][level], a10, a20, breadth, follow };
  }

  // Page 6.3. closed = finished trades, oldest first, {pnl, exitDate}.
  function drawdown(closed, today, cfg = CFG) {
    let n = 0; for (let k = closed.length - 1; k >= 0 && closed[k].pnl < 0; k--) n++;
    if (n >= cfg.pauseAfter) {
      const days = (Date.parse(today) - Date.parse(closed[closed.length - 1].exitDate)) / 864e5;
      if (days < cfg.pauseDays) return { losses: n, mult: 0, state: 'One week off' };
    }
    return n >= cfg.halfAfter ? { losses: n, mult: 0.5, state: 'Half size' } : { losses: n, mult: 1, state: 'Normal size' };
  }

  // Zerodha equity delivery charges in rupees (brokerage is zero on delivery).
  function cost(side, value) {
    const exch = value * 0.0000307, stt = value * 0.001;
    return side === 'buy' ? stt + exch * 1.18 + value * 0.00015 : stt + exch * 1.18 + 15.34;
  }
  const tick = (x, up) => (up ? Math.ceil(x * 20 - 1e-6) : Math.floor(x * 20 + 1e-6)) / 20;

  // Entry, stop, target and quantity for a buy at price `entry`.
  function plan(entry, swingLow, equity, cash, mult, held = 0, cfg = CFG, addOn = false) {
    const raw = 100 * (entry - swingLow) / entry;
    const stopPct = Math.min(cfg.stopMax, Math.max(cfg.stopMin, raw || cfg.stopMin));
    const stop = tick(entry * (1 - stopPct / 100), true);
    const pct = Math.min(addOn ? cfg.addPct : cfg.sizePct, 100 * cfg.riskPct / stopPct, cfg.maxPct) * mult;
    const room = Math.max(0, equity * cfg.maxPct / 100 - held);
    const qty = Math.max(0, Math.floor(Math.min(equity * pct / 100, room, cash / 1.0015) / entry));
    return { entry, stop, stopPct, target: tick(entry + cfg.rr * (entry - stop), true), pct, qty,
      value: qty * entry, risk: qty * (entry - stop) };
  }

  // Page 5. What the open says about a breakout buy.
  function openRule(open, prevClose, line, marketGap, cfg = CFG) {
    const gap = 100 * (open / prevClose - 1);
    if (marketGap <= cfg.marketGapDown) return { kind: 'skip', gap, why: 'Market opened with a gap down' };
    if (gap <= cfg.gapDown) return { kind: 'skip', gap, why: 'Stock opened with a gap down' };
    if (gap > cfg.gapMax) return { kind: 'skip', gap, why: 'Opened too far above' };
    return gap > cfg.gapFlat ? { kind: 'range', gap, why: 'Buy above the high of the first 15 minutes' }
      : { kind: 'line', gap, why: 'Buy when it crosses the line' };
  }

  // One candle on an open position. The stop is checked first, so a candle that
  // touches both the stop and a target counts as the stop. Returns sells to record.
  function stepPosition(pos, bar, level, cfg = CFG) {
    const sells = [];
    if (bar[L] <= pos.stop) {
      sells.push({ qty: pos.qty, price: Math.min(bar[O], pos.stop) * (1 - cfg.slip / 100), why: pos.safe ? 'Stop at cost' : 'Stop loss' });
      pos.qty = 0; return sells;
    }
    const goal = level === 2 ? cfg.partialStrong : cfg.partialWeak;
    if (!pos.partial && bar[H] >= pos.entry * (1 + goal / 100)) {
      const q = pos.qty >= 3 ? Math.floor(pos.qty / 3) : 0;
      pos.partial = true;
      if (q) { sells.push({ qty: q, price: Math.max(bar[O], pos.entry * (1 + goal / 100)), why: `One third at +${goal}%` }); pos.qty -= q; }
    }
    if (!pos.safe && bar[H] >= pos.entry * (1 + cfg.costMove / 100)) { pos.safe = true; pos.stop = tick(pos.entry, true); }
    return sells;
  }

  // Just before the close: results tomorrow, then the 10 SMA trail on what is left.
  function stepClose(pos, close, s10, resultsNext, cfg = CFG) {
    if (!pos.qty) return [];
    if (resultsNext && pos.resultsDone !== resultsNext) {
      const up = 100 * (close / pos.entry - 1), half = up >= 15 && pos.qty > 1;
      const q = half ? Math.floor(pos.qty / 2) : pos.qty;
      pos.resultsDone = resultsNext; pos.qty -= q;
      return [{ qty: q, price: close * (1 - cfg.slip / 100), why: half ? 'Results tomorrow: half' : 'Results tomorrow: all' }];
    }
    if (pos.partial && s10 && close < s10) {
      const q = pos.qty; pos.qty = 0;
      return [{ qty: q, price: close * (1 - cfg.slip / 100), why: 'Closed below 10 SMA' }];
    }
    return [];
  }

  const newBook = (date, cfg = CFG) => ({ cash: cfg.capital, start: date, lastSession: date, positions: [], closed: [], curve: [[date, cfg.capital]], log: [] });
  const equity = b => b.cash + b.positions.reduce((t, p) => t + p.qty * p.last, 0);

  // Runs one trading session on 5-minute candles and returns a new book; the input is untouched.
  // scan: { level, mult, orders: [{ s, type, line, swingLow, prevClose }] } made from the close before this session.
  // ses: { date, marketGap, candles: { s: [[iso, o, h, l, c, v]] }, closes9: { s: [9 closes] }, resultsNext: { s: date },
  //        final, paused (true, or a function of 'HH:MM'), exits: [{ id, at: 'HH:MM' }] }
  function replay(book, scan, ses, cfg = CFG) {
    const b = JSON.parse(JSON.stringify(book)), status = {}, hm = c => c[0].slice(11, 16);
    const at = {}, times = new Set();
    for (const s in ses.candles) { at[s] = new Map(ses.candles[s].map(c => [hm(c), c])); for (const t of at[s].keys()) times.add(t); }
    const eq0 = equity(b), note = (t, s, text) => b.log.push([ses.date + ' ' + t, s, text]);
    const settle = (p, sells, t) => {
      for (const x of sells) {
        const v = x.qty * x.price, f = cost('sell', v);
        b.cash += v - f; p.pnl += v - f - x.qty * p.entry; p.fees += f; p.why = x.why; p.lastSell = x.price;
        note(t, p.s, `Sold ${x.qty} at ${x.price.toFixed(2)}. ${x.why}`);
      }
      if (sells.length && !p.qty) { p.exitDate = ses.date; b.closed.push(p); }
    };
    const open = {};
    for (const o of scan.orders) {
      const c = ses.candles[o.s];
      if (!c || !c.length) { status[o.s] = 'Waiting for the open'; continue; }
      const r = open[o.s] = openRule(c[0][O], o.prevClose, o.line, ses.marketGap, cfg);
      r.hi15 = Math.max(...c.filter(x => hm(x) < '09:30').map(x => x[H]), 0);
      status[o.s] = r.kind === 'skip' ? 'Skipped. ' + r.why : r.why;
    }
    const sorted = [...times].sort(), final = sorted[sorted.length - 1];
    for (const t of sorted) {
      for (const p of b.positions) {
        const c = at[p.s] && at[p.s].get(t);
        if (!p.qty || !c || p.since === ses.date + t) continue;
        p.last = c[C];
        const ex = (ses.exits || []).find(x => x.id === p.id && x.at <= t);
        if (ex) { const q = p.qty; p.qty = 0; settle(p, [{ qty: q, price: c[O] * (1 - cfg.slip / 100), why: 'Closed by you' }], t); continue; }
        settle(p, stepPosition(p, c, scan.level, cfg), t);
        if (p.qty && p.closeDone !== ses.date && (t >= '15:05' || (ses.final && t === final))) {
          p.closeDone = ses.date;
          const n = (ses.closes9 || {})[p.s], s10 = n && n.length === 9 ? (n.reduce((a, x) => a + x, 0) + c[C]) / 10 : null;
          settle(p, stepClose(p, c[C], s10, (ses.resultsNext || {})[p.s] || null, cfg), t);
        }
      }
      b.positions = b.positions.filter(p => p.qty);
      if (t >= '15:00') continue;
      for (const o of scan.orders) {
        const c = at[o.s] && at[o.s].get(t), r = open[o.s];
        if (!c || !r || r.kind === 'skip' || r.done) continue;
        if (r.kind === 'range' && t < '09:30') continue;
        const trig = r.kind === 'range' ? Math.max(o.line, tick(r.hi15 + 0.05, true)) : o.line;
        if (c[H] < trig) continue;
        const price = Math.max(trig, c[O]) * (1 + cfg.slip / 100);
        if (price > o.line * (1 + cfg.chase / 100)) { status[o.s] = 'Crossed, but already too far above the line'; continue; }
        const mult = scan.mult * drawdown(b.closed, ses.date, cfg).mult;
        if (typeof ses.paused === 'function' ? ses.paused(t) : ses.paused) { status[o.s] = 'Crossed. New buys are paused by you'; continue; }
        if (!mult) { status[o.s] = scan.mult ? 'Crossed. On a week off after losses' : 'Crossed. Market is very weak, so stayed in cash'; continue; }
        const mine = b.positions.filter(p => p.s === o.s);
        if (mine.length > 1 || (mine.length && !(o.prevClose >= mine[0].entry * 1.1))) { r.done = true; status[o.s] = 'Already holding'; continue; }
        if (!mine.length && new Set(b.positions.map(p => p.s)).size >= cfg.maxPositions) { status[o.s] = `Crossed. Already holding ${cfg.maxPositions} stocks`; continue; }
        const pl = plan(price, o.swingLow, eq0, b.cash, mult, mine.reduce((a, p) => a + p.qty * p.last, 0), cfg, !!mine.length);
        r.done = true;
        if (pl.qty < 1) { status[o.s] = 'Crossed. One share costs more than the position size'; continue; }
        const f = cost('buy', pl.value); b.cash -= pl.value + f;
        const p = { id: `${o.s}-${ses.date}`, s: o.s, x: o.x, type: o.type, date: ses.date, entry: price, stop: pl.stop, stop0: pl.stop, target: pl.target,
          qty: pl.qty, q0: pl.qty, partial: false, safe: false, last: c[C], pnl: -f, fees: f, level: scan.level, add: !!mine.length, since: ses.date + t };
        b.positions.push(p); status[o.s] = `Bought ${pl.qty} at ${price.toFixed(2)}`;
        note(t, o.s, `Bought ${pl.qty} at ${price.toFixed(2)}. ${o.type}, stop ${pl.stop.toFixed(2)}`);
        if (c[C] <= p.stop) { const q = p.qty; p.qty = 0; settle(p, [{ qty: q, price: c[C], why: 'Stop loss' }], t); b.positions = b.positions.filter(z => z.qty); }
      }
    }
    if (ses.final) {
      b.lastSession = ses.date; b.curve.push([ses.date, Math.round(equity(b))]); b.log = b.log.slice(-200);
    }
    return { book: b, status };
  }
  return { CFG, newBook, equity, replay, sma, falls, detect, regime, drawdown, cost, tick, plan, openRule, stepPosition, stepClose };
});
