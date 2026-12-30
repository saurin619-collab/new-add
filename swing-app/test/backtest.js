// node backtest.js <folder of price json> <index json> ; prints results and writes backtest.json there
const fs = require('fs'), path = require('path'), E = require('../engine.js');
const [dir, idxFile] = process.argv.slice(2), opt = Object.fromEntries(process.argv.slice(4).map(x => x.split('=')));
const cfg = { ...E.CFG }; for (const k in opt) if (k in cfg) cfg[k] = +opt[k];
const univ = fs.readFileSync(path.join(dir, '../n500.csv'), 'utf8').trim().split('\n').slice(1).map(l => l.split(',')[2]);
const S = {}; for (const s of univ) { const f = `${dir}/${s}.json`; if (fs.existsSync(f)) { const b = JSON.parse(fs.readFileSync(f)); S[s] = { b, at: new Map(b.map((x, i) => [x[0], i])) }; } }
const idx = JSON.parse(fs.readFileSync(idxFile)).data.map(x => [x.date.slice(0, 10), x.open, x.high, x.low, x.close, 0]);
const nifty = JSON.parse(fs.readFileSync(`${dir}/^NSEI.json`)), nAt = new Map(nifty.map((x, i) => [x[0], i]));
const days = idx.map(x => x[0]);
for (const s in S) { const { b } = S[s]; S[s].hh = b.map((_, i) => { let h = 0, at = 0; for (let k = Math.max(0, i - 251); k <= i; k++) if (b[k][2] >= h) { h = b[k][2]; at = k; } return [h, at]; }); }
let cash = cfg.capital, open = [], closed = [], curve = [], fees = 0, exposure = 0, amb = 0; const lv = [0, 0, 0], skip = {};
const mult = { };
const value = d => open.reduce((t, p) => { const x = S[p.s], i = x.at.get(d); if (i != null) p.last = x.b[i][4]; return t + p.qty * p.last; }, 0);
const book = (p, sells, d) => { for (const x of sells) { const v = x.qty * x.price, f = E.cost('sell', v); cash += v - f; fees += f; p.pnl += v - f - x.qty * p.entry; p.why.push(x.why); }
  if (!p.qty) { p.exitDate = d; closed.push(p); } };
const ambs = [], hf = path.join(dir, '../hourly.json'), HR = !opt.raw && fs.existsSync(hf) ? JSON.parse(fs.readFileSync(hf)) : {}; let kept = 0, hit = 0; // hourly.json: 1 = stop came after entry, 0 = before
const start = days.findIndex(d => d >= (opt.from || '2022-07-01'));
const end = opt.to ? days.findLastIndex(d => d <= opt.to) : days.length - 1;
for (let k = start; k <= end; k++) {
  const d = days[k], y = days[k - 1];
  // Regime from yesterday's close
  let up = 0, n = 0, ft = 0, fn = 0;
  for (const s in S) { const x = S[s], i = x.at.get(y); if (i == null || i < 20) continue; n++; if (x.b[i][4] > E.sma(x.b, 20, i)) up++;
    const j = i - 5; if (j > 100) { const [h, at] = x.hh[j]; if (x.b[j][4] >= .97 * h && j - at <= 5) { fn++; if (x.b[i][4] > x.b[j][4]) ft++; } } }
  const r = E.regime({ close: idx[k - 1][4], s10: E.sma(idx, 10, k - 1), s20: E.sma(idx, 20, k - 1) }, 100 * up / n, fn >= 10 ? 100 * ft / fn : null, cfg);
  if (opt.noregime) { r.level = 2; r.mult = 1; }
  lv[r.level]++;
  // Manage what is open
  for (const p of open) { const x = S[p.s], i = x.at.get(d); if (i == null) continue;
    book(p, [...E.stepPosition(p, x.b[i], r.level, cfg), ...(p.qty ? E.stepClose(p, x.b[i][4], E.sma(x.b, 10, i), null, cfg) : [])], d); }
  open = open.filter(p => p.qty);
  const dd = E.drawdown(closed, d, cfg), m = r.mult * dd.mult, eq = cash + value(y);
  if (m > 0) {
    const ni = nAt.get(y), nr = ni > 63 ? nifty[ni][4] / nifty[ni - 63][4] : 1, list = [];
    for (const s in S) { const x = S[s], i = x.at.get(y); if (i == null || !x.at.has(d)) continue;
      const rs = i >= 63 ? 100 * (x.b[i][4] / x.b[i - 63][4] - nr) : 100 * (x.b[i][4] / x.b[0][4] - 1); if (rs < cfg.minRS) continue;
      const st = E.detect(x.b, i, cfg); if (st && st.ready) list.push({ s, rs, st, i }); }
    list.sort((a, b) => b.rs - a.rs); const mg = 100 * (idx[k][1] / idx[k - 1][4] - 1);
    for (const { s, st, i, rs } of list.slice(0, 20)) {
      const x = S[s], t = x.b[i + 1], line = E.tick(st.pivot + .05, true), mine = open.filter(p => p.s === s);
      if (mine.length && !(mine.length === 1 && x.b[i][4] >= mine[0].entry * 1.1)) continue;
      if (!mine.length && new Set(open.map(p => p.s)).size >= cfg.maxPositions) continue;
      if (opt.entry === 'close') { // buy at the close only if it closed above the line on strong volume
        let av = 0; for (let q = i - 19; q <= i; q++) av += x.b[q][5] / 20;
        if (t[4] < line || t[5] < (+opt.vol || 1.5) * av || t[4] > line * (1 + (+opt.maxext || 4) / 100)) continue;
        const fill = t[4] * (1 + cfg.slip / 100), pl = E.plan(fill, t[3], eq, cash, m, mine.reduce((a, p) => a + p.qty * p.last, 0), cfg, !!mine.length); if (pl.qty < 1) continue;
        const f = E.cost('buy', pl.value); cash -= pl.value + f; fees += f;
        open.push({ s, type: st.type, entry: fill, stop: pl.stop, stop0: pl.stop, qty: pl.qty, q0: pl.qty, date: d, pnl: -f, why: [], last: fill, level: r.level, add: !!mine.length }); continue; }
      const o = E.openRule(t[1], x.b[i][4], line, mg, cfg); if (o.kind === 'skip') { if (t[2] >= line) skip[o.why] = (skip[o.why] || 0) + 1; continue; }
      const trig = o.kind === 'line' ? Math.max(line, t[1]) : Math.max(line, t[1] * 1.005); // daily bars: first-15-min high is approximated
      if (t[2] < trig || trig > line * (1 + cfg.chase / 100)) continue;
      const fill = trig * (1 + cfg.slip / 100), low = Math.min(x.b[i][3], x.b[i - 1][3], x.b[i - 2][3]);
      const pl = E.plan(fill, low, eq, cash, m, mine.reduce((a, p) => a + p.qty * p.last, 0), cfg, !!mine.length); if (pl.qty < 1) continue;
      const f = E.cost('buy', pl.value); cash -= pl.value + f; fees += f;
      const p = { s, type: st.type, entry: fill, stop: pl.stop, stop0: pl.stop, qty: pl.qty, q0: pl.qty, date: d, pnl: -f, why: [], last: fill, level: r.level, add: !!mine.length };
      open.push(p);
      if (t[3] <= p.stop) { if (t[1] < trig && t[4] > p.stop) { amb++; const h = HR[s + d]; ambs.push([s, d, trig, p.stop]); if (opt.kind || h === 0) { if (h === 0) kept++; continue; } if (h === 1) hit++; } book(p, [{ qty: p.qty, price: p.stop * (1 - cfg.slip / 100), why: 'Stop loss' }].map(z => { p.qty = 0; return z; }), d); }
    }
    open = open.filter(p => p.qty);
  }
  const v = value(d); exposure += v / (cash + v); curve.push([d, Math.round(cash + v)]);
}
const eq = curve.map(x => x[1]); let pk = 0, mdd = 0, mddR = 0; for (const e of eq) { pk = Math.max(pk, e); if (1 - e / pk > mdd) { mdd = 1 - e / pk; mddR = pk - e; } }
const w = closed.filter(p => p.pnl > 0), l = closed.filter(p => p.pnl <= 0), sum = a => a.reduce((t, p) => t + p.pnl, 0), yrs = curve.length / 248;
const by = f => { const o = {}; for (const p of closed) { const g = o[f(p)] ||= { n: 0, win: 0, pnl: 0 }; g.n++; g.win += p.pnl > 0; g.pnl += p.pnl; } for (const g in o) o[g].pnl = Math.round(o[g].pnl); return o; };
const iy = {}; for (const [d, e] of curve) iy[d.slice(0, 4)] = e; const yr = {}; let pv = cfg.capital; for (const a in iy) { yr[a] = +(100 * (iy[a] / pv - 1)).toFixed(1); pv = iy[a]; }
const out = { from: curve[0][0], to: curve.at(-1)[0], final: eq.at(-1), ret: +(eq.at(-1) / cfg.capital * 100 - 100).toFixed(1), cagr: +(100 * ((eq.at(-1) / cfg.capital) ** (1 / yrs) - 1)).toFixed(1), mdd: +(100 * mdd).toFixed(1), mddR, trades: closed.length,
  winRate: +(100 * w.length / closed.length).toFixed(1), avgWin: Math.round(sum(w) / w.length), avgLoss: Math.round(sum(l) / l.length), pf: +(sum(w) / -sum(l)).toFixed(2), fees: Math.round(fees), exposure: +(100 * exposure / curve.length).toFixed(0), levels: lv, ambiguous: amb, hourly: { stopped: hit, survived: kept },
  bench: { smallcap: +(100 * (idx[end][4] / idx[start - 1][4] - 1)).toFixed(1), nifty: +(100 * (nifty[nAt.get(days[end])][4] / nifty[nAt.get(days[start - 1])][4] - 1)).toFixed(1) }, years: yr };
if (opt.dump) fs.writeFileSync(opt.dump, JSON.stringify(ambs));
if (opt.brief) console.log(JSON.stringify({ o: process.argv.slice(4).join(' '), ret: out.ret, cagr: out.cagr, mdd: out.mdd, n: out.trades, win: out.winRate, pf: out.pf, fees: out.fees, exp: out.exposure, bench: out.bench }));
else { console.log(out, by(p => p.type), by(p => p.why.at(-1)), skip); fs.writeFileSync(path.join(dir, '../backtest.json'), JSON.stringify({ ...out, types: by(p => p.type), curve, idx: idx.slice(start - 1, end + 1).map(x => Math.round(x[4] / idx[start - 1][4] * cfg.capital)) })); }
