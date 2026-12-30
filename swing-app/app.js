{
const $ = id => document.getElementById(id), E = Engine, CFG = E.CFG;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (x, d = 0) => (x < 0 ? '−' : '') + '₹' + Math.abs(x).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const pc = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d) + '%';
const cls = x => x > 0 ? 'up' : x < 0 ? 'down' : '';
const wait = ms => new Promise(r => setTimeout(r, ms));
const ist = (t = Date.now()) => new Date(t + 198e5).toISOString(); // India time as text
const dayOf = () => ist().slice(0, 10), clock = () => ist().slice(11, 16);
const nice = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const nextWeekday = d => { do d = shift(d, 1); while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())); return d; };
const DONE = '15:45', IDX = 267017, INDEXES = [['Nifty 50', 'NSE:NIFTY 50'], ['NIFTY Midcap 100', 'NSE:NIFTY MIDCAP 100'], ['NIFTY Smallcap 100', 'NSE:NIFTY SMLCAP 100']];

let mcp, doc, S = null, live = null, quotes = {}, busy = false, lastTick = 0, sess = null;
// S = { rev, book, scan, exits: [{id, date, at}], paused }

/* ---------- connectors ---------- */
const text = r => (r.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n') || (typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload || ''));
let gate = Promise.resolve();
async function call(server, tool, input, gap = 0) {
  if (gap) { const g = gate; gate = g.then(() => wait(gap)); await g; } // keeps Zerodha under 3 calls a second
  for (let n = 0; ; n++) {
    try { return await mcp.callTool(server, tool, input, { cache: false }); }
    catch (e) { if (n < 2 && e.retryable) { await wait(e.retryAfterMs || 1500 * (n + 1)); continue; } e.server = server; throw e; }
  }
}
const asJson = r => { if (r.payload && typeof r.payload === 'object') return r.payload; return JSON.parse(text(r)); };
const kite = async (input, gap = 340) => asJson(await call('zerodha', 'market', input, gap)).data;
const scanTool = async (tool, input) => text(await call('Stockscan', tool, input));
const candles = async (tk, interval, from, to) => ((await kite({ mode: 'historical', instrument_token: tk, interval, from_date: from, to_date: to })) || [])
  .map(c => [interval === 'day' ? c.date.slice(0, 10) : c.date, c.open, c.high, c.low, c.close, c.volume]);
async function quote(ids) { const out = {}; for (let i = 0; i < ids.length; i += 200) Object.assign(out, await kite({ mode: 'quote', instruments: ids.slice(i, i + 200) })); return out; }
async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } })); }
function tables(md) {
  const out = []; let t = null;
  for (const l of md.split('\n')) {
    if (!l.startsWith('|')) { t = null; continue; }
    const c = l.split('|').slice(1, -1).map(x => x.trim());
    if (!t) out.push(t = { head: c, rows: [] }); else if (!/^:?-+:?$/.test(c[0])) t.rows.push(Object.fromEntries(t.head.map((h, i) => [h, c[i]])));
  }
  return out;
}
const num = x => { const v = parseFloat(String(x ?? '').replace(/[,%+]/g, '')); return Number.isFinite(v) ? v : null; };

/* ---------- market data ---------- */
// NSE closes, topped up with Zerodha for days NSE has not published yet.
async function sessions() {
  const idx = {};
  await Promise.all(INDEXES.map(async ([name, key]) => {
    const d = asJson(await call('NSE BHAV COPY', 'get_index_history', { indexName: name, months: 3, endDate: 'today' })).data;
    idx[name] = { key, bars: d.map(x => [x.date, x.open, x.high, x.low, x.close, 0]) };
  }));
  const small = idx['NIFTY Smallcap 100'].bars, last = small[small.length - 1][0], today = dayOf(), q = await quote(INDEXES.map(x => x[1]));
  let running = null;
  if (today > last) for (const c of await candles(IDX, 'day', shift(last, 1), today)) {
    if (c[0] === today && clock() < DONE) { running = { date: today, open: c[1], prev: small[small.length - 1][4] }; continue; }
    for (const [name, key] of INDEXES) idx[name].bars.push(name.includes('Small') ? c : c[0] === today && q[key] ? [today, q[key].ohlc.open, 0, 0, q[key].last_price, 0] : null);
  }
  for (const n in idx) idx[n].bars = idx[n].bars.filter(Boolean);
  const days = idx['NIFTY Smallcap 100'].bars;
  return { idx, days: days.map(b => b[0]), bars: days, running, q };
}
const level = (bars, asOf) => { const b = bars.filter(x => x[0] <= asOf); return { close: b[b.length - 1][4], s10: E.sma(b, 10), s20: E.sma(b, 20) }; };

async function resultDates(syms) { // { SYMBOL: 'YYYY-MM-DD' } for dates already announced
  const out = {};
  for (let i = 0; i < syms.length; i += 15) {
    const md = await scanTool('getResultsCalendar', { companyKeys: syms.slice(i, i + 15) }), nm = {};
    for (const m of md.matchAll(/"([^"]+)" → (.+?) \(companyKey/g)) nm[m[2]] = m[1];
    for (const m of md.matchAll(/^- (.+): (\d{2} \w{3} \d{4})$/gm)) if (nm[m[1]]) out[nm[m[1]]] = new Date(m[2] + ' UTC').toISOString().slice(0, 10);
  }
  return out;
}

const daily = {}; // symbol -> bars, kept for this visit
const F = (left, sign, right) => ({ left, sign, right: String(right) });
const BASIC = [F('Close Price', '>', 30), F('Market Capitalization', '>', 500), F('Volume SMA 20D * Close Price', '>', 5e7), F('52WH Distance', '<=', 20)];
const idOf = r => (r.Link || '').split('/').pop();

async function scan(asOf, latest) {
  say(`Scanning as of ${nice(asOf)}: finding strong stocks`);
  const base = { board: 'mainboard', asOfDate: asOf };
  const [all, md, br, sec] = await Promise.all([
    scanTool('screenStocks', { ...base, filters: BASIC, limit: 1 }),
    scanTool('screenStocks', { ...base, filters: [...BASIC, F('Close Price', '>', 'SMA 50D'), F('Returns Vs Nifty 500 3M', '>', CFG.minRS)], sortBy: 'Returns Vs Nifty 500 3M', limit: 150 }),
    scanTool('getMarketBreadth', { days: 60 }), scanTool('getSectorStrength', { limit: 300 })]);
  const rows = (tables(md)[0] || { rows: [] }).rows, sector = {};
  for (const r of (tables(sec)[0] || { rows: [] }).rows) sector[r.Industry] = { score: num(r.Score), st: r.Status };
  const hist = ((tables(br).find(t => t.head[0] === 'Date') || { rows: [] }).rows).map(r => [r.Date, num(r['>20D EMA'])]).filter(r => r[0] <= asOf).slice(-20);
  const breadth = hist.length && hist[hist.length - 1][0] === asOf ? hist[hist.length - 1][1] : null;
  // Do last week's breakouts still hold? Only checked for the newest session.
  let follow = null;
  const at5 = sess.days[sess.days.indexOf(asOf) - 5];
  if (latest && at5) {
    const f = (tables(await scanTool('screenStocks', { asOfDate: at5, limit: 100, filters: [F('Market Capitalization', '>=', 1000), F('52WH Distance', '<=', 3), F('52WH Distance Days', '<=', 5)] }))[0] || { rows: [] }).rows;
    const q = await quote(f.map(idOf)), have = f.filter(r => q[idOf(r)]);
    if (have.length >= 10) follow = 100 * have.filter(r => { const z = q[idOf(r)]; return (sess.running ? z.ohlc.close : z.last_price) > num(r['Close Price']); }).length / have.length;
  }
  const small = sess.idx['NIFTY Smallcap 100'].bars, reg = E.regime(level(small, asOf), breadth, follow);
  const q = await quote(rows.map(idOf)), list = []; let done = 0, failed = 0, circuit = 0;
  await pool(rows, 3, async (r, rank) => {
    const id = idOf(r), z = q[id], [x, s] = id.split(':');
    try {
      if (!z) { failed++; return; }
      const band = 100 * (z.upper_circuit_limit - z.lower_circuit_limit) / (z.upper_circuit_limit + z.lower_circuit_limit);
      if (band && band < 5.5) { circuit++; return; }
      if (!daily[s] || daily[s][daily[s].length - 1][0] < asOf) daily[s] = await candles(z.instrument_token, 'day', shift(asOf, -420), sess.days[sess.days.length - 1]);
      const b = daily[s].filter(c => c[0] <= asOf), st = b.length && b[b.length - 1][0] === asOf ? E.detect(b) : null;
      if (!st) return;
      const n = b.length - 1, sc = sector[r.Industry] || {};
      list.push({ s, x, id, tk: z.instrument_token, name: r.Name, ind: r.Industry, sec: sc.score ?? null, weakSector: sc.st === 'Underperforming', rank, rs: num(r['Returns Vs Nifty 500 3M']),
        type: st.type, prevClose: st.close, line: E.tick(st.pivot + 0.05, true), dist: +st.dist.toFixed(1), len: st.len, depth: +st.depth.toFixed(1), run: Math.round(st.run),
        swingLow: Math.min(b[n][3], b[n - 1][3], b[n - 2][3]), ready: st.ready, spark: b.slice(-60).map(c => +c[4].toFixed(2)) });
    } catch (e) { if (e.code === 'needs_reauth' || e.code === 'server_not_connected') throw e; failed++; }
    finally { say(`Scanning as of ${nice(asOf)}: checked ${++done} of ${rows.length} charts`); }
  });
  const near = list.filter(o => o.ready), res = near.length ? await resultDates(near.map(o => o.s)) : {};
  for (const o of near) if (res[o.s] && res[o.s] > asOf && res[o.s] <= shift(asOf, 7)) o.results = res[o.s];
  list.sort((a, b) => a.weakSector - b.weakSector || a.rank - b.rank); // strong sector first, then the strongest stocks
  const total = num((all.match(/\*\*([\d,]+) stocks? match/) || [])[1]);
  return { asOf, level: reg.level, name: reg.name, mult: reg.mult, breadth, follow, hist, list,
    idx: INDEXES.map(([n]) => ({ n, ...level(sess.idx[n].bars, asOf) })), counts: { total, leaders: rows.length, circuit, failed, setups: list.length }, at: Date.now() };
}
const orders = sc => sc.list.filter(o => o.ready && !o.results);

// Pausing counts from the moment it was pressed, so buys made earlier that day stay.
const pausedAt = (date, t) => { let on = false; for (const p of S.pauses) if (p.date < date || (p.date === date && p.at <= t)) on = p.on; return on; };
const setPause = (on, at = clock()) => { S.pauses = [...S.pauses.slice(-9), { date: dayOf(), at, on }]; };
async function replayDay(date, final) {
  const os = orders(S.scan), need = {};
  for (const o of os) need[o.s] = o.id; for (const p of S.book.positions) need[p.s] ||= `${p.x || 'NSE'}:${p.s}`;
  const syms = Object.keys(need), tk = {}; os.forEach(o => tk[o.s] = o.tk);
  const miss = syms.filter(s => !tk[s]); if (miss.length) { const q = await quote(miss.map(s => need[s])); miss.forEach(s => tk[s] = q[need[s]]?.instrument_token); }
  const ses = { date, final, paused: t => pausedAt(date, t), candles: {}, closes9: {}, resultsNext: {}, exits: S.exits.filter(x => x.date <= date).map(x => ({ id: x.id, at: x.date < date ? '00:00' : x.at })) };
  const cut = Date.now() - 3e5;
  await pool(syms.filter(s => tk[s]), 3, async s => { ses.candles[s] = (await candles(tk[s], '5minute', `${date} 09:15:00`, `${date} 15:30:00`)).filter(c => c[0].slice(11, 16) >= '09:15' && Date.parse(c[0]) <= cut); });
  // Never finish a day on missing prices: a stop could be skipped.
  if (final) for (const p of S.book.positions) if (!(ses.candles[p.s] || []).length) throw Object.assign(new Error(`No prices for ${p.s} on ${nice(date)}`), { server: 'zerodha' });
  const held = [...new Set([...S.book.positions.map(p => p.s), ...os.map(o => o.s)])];
  for (const p of S.book.positions) if (!daily[p.s] || daily[p.s][daily[p.s].length - 1][0] < S.scan.asOf) daily[p.s] = await candles(tk[p.s], 'day', shift(date, -40), S.scan.asOf);
  for (const s of held) if (daily[s]) ses.closes9[s] = daily[s].filter(c => c[0] < date).slice(-9).map(c => c[4]);
  if (S.book.positions.length) { const r = await resultDates(S.book.positions.map(p => p.s)), nx = nextWeekday(date); for (const s in r) if (r[s] > date && r[s] <= nx) ses.resultsNext[s] = r[s]; }
  const small = sess.bars, i = small.findIndex(b => b[0] === date);
  ses.marketGap = i > 0 ? 100 * (small[i][1] / small[i - 1][4] - 1) : sess.running ? 100 * (sess.running.open / sess.running.prev - 1) : 0;
  return E.replay(S.book, { level: S.scan.level, mult: S.scan.mult, orders: os }, ses);
}

/* ---------- main loop ---------- */
async function refresh(rescan) {
  if (busy || !mcp || !S) return; busy = true; buttons(); $('err').innerHTML = '';
  try {
    say('Reading the index from NSE'); sess = await sessions();
    const days = sess.days, last = days[days.length - 1];
    if (!S.book) S.book = E.newBook(last);
    for (const d of days.filter(x => x > S.book.lastSession)) {
      const prev = days[days.indexOf(d) - 1];
      if (!S.scan || S.scan.asOf !== prev) S.scan = await scan(prev, false);
      say(`Replaying ${nice(d)} on 5-minute candles`);
      S.book = (await replayDay(d, true)).book; S.exits = S.exits.filter(x => x.date > d); await save();
    }
    const early = S.scan && S.scan.breadth == null && Date.now() - (S.scan.at || 0) > 18e5; // StockScans had not published that day yet
    if (rescan || early || S.scan?.seed || !S.scan || S.scan.asOf !== last) { S.scan = await scan(last, true); await save(); }
    live = sess.running ? await replayDay(sess.running.date, false) : null;
    lastTick = Date.now(); await prices(); say();
  } catch (e) { fail(e); }
  busy = false; buttons(); render();
}
async function prices() {
  if (!S?.scan) return;
  const b = live ? live.book : S.book;
  quotes = await quote([...new Set([...INDEXES.map(x => x[1]), ...orders(S.scan).map(o => o.id), ...b.positions.map(p => `${p.x || 'NSE'}:${p.s}`)])]);
}
function fail(e) {
  const who = { zerodha: 'Zerodha', Stockscan: 'StockScans', 'NSE BHAV COPY': 'NSE' }[e.server] || 'A data source';
  const auth = ['needs_reauth', 'server_not_connected', 'consent_denied', 'not_granted'].includes(e.code) || /session|token|login|auth/i.test(e.message || '');
  $('err').innerHTML = `<div class="msg bad"><b>${esc(who)} did not answer.</b> ${auth ? `Reconnect ${esc(who)} in Claude’s connector settings, allow it for this page, then press Refresh.` : 'Your paper account is safe. Press Refresh to try again.'}<br><span class="dim">${esc(e.message || e.code || e)}</span></div>`;
  say('Showing the last saved data');
}
async function save() {
  if (!doc) return;
  S.rev = (S.rev || 0) + 1;
  try {
    const cur = await doc.get(), d = cur.exists ? cur.data() : null;
    if (d && d.rev >= S.rev) { S = JSON.parse(d.json); return; } // another tab is ahead: use its account
    await doc.set({ rev: S.rev, json: JSON.stringify(S), at: ist() });
  } catch (e) { $('err').innerHTML = `<div class="msg bad"><b>Could not save.</b> Changes from this visit may be lost. <span class="dim">${esc(e.message || e.code)}</span></div>`; }
}
function say(t) { $('status').textContent = t || (live ? `Market open. Prices update every 15 seconds. Last ${clock()}` : `Up to date at ${clock()} India time. ${S?.scan ? `Scan from the ${nice(S.scan.asOf)} close.` : ''}`); }
function buttons() { for (const b of ['b-refresh', 'b-scan', 'b-pause', 'b-reset']) $(b).disabled = busy || !S || (!mcp && b !== 'b-pause'); if (S) $('b-pause').textContent = S.paused ? 'Resume buys' : 'Pause new buys'; }

/* ---------- drawing ---------- */
const heat = v => { const st = [[15, [232, 69, 44]], [40, [247, 228, 99]], [65, [79, 193, 198]]]; if (v <= 15) return 'rgb(232,69,44)'; if (v >= 65) return 'rgb(79,193,198)';
  const k = v < 40 ? 0 : 1, a = st[k], b = st[k + 1], f = (v - a[0]) / (b[0] - a[0]); return `rgb(${a[1].map((x, i) => Math.round(x + f * (b[1][i] - x)))})`; };
const empty = t => `<p class="dim">${t}</p>`;
function render() {
  if (!S) return;
  const b = live ? live.book : S.book, sc = S.scan;
  if (sc) {
    const dd = E.drawdown(b ? b.closed : [], dayOf()), sm = sc.idx[2];
    $('head').textContent = ['Very weak market. Stay in cash.', 'Weak market. Trade half size.', 'Strong market. Trade normal size.'][sc.level];
    $('sub').textContent = `Smallcap 100 closed at ${sm.close.toLocaleString('en-IN')} on ${nice(sc.asOf)}, ${sm.close > sm.s10 ? 'above' : 'below'} its 10-day average and ${sm.close > sm.s20 ? 'above' : 'below'} its 20-day average.`
      + (sc.breadth == null ? ' StockScans has not published market breadth for that day yet.' : '') + (sc.follow != null ? ` ${Math.round(sc.follow)}% of last week’s breakouts are still holding.` : '') + (dd.losses >= 3 ? ` ${dd.losses} losses in a row: ${dd.state.toLowerCase()}.` : '');
    const mx = Math.max(60, ...sc.hist.map(h => h[1]));
    $('cols').innerHTML = sc.hist.map(h => `<i style="height:${100 * h[1] / mx}%;background:${heat(h[1])}" title="${esc(nice(h[0]))}: ${h[1]}%"></i>`).join('');
    const h0 = sc.hist[0], h1 = sc.hist[sc.hist.length - 1];
    $('ends').innerHTML = h0 ? `<span>${esc(nice(h0[0]))}: ${h0[1]}%</span><span>Stocks above their 20-day average</span><span><b style="color:var(--ink)">${esc(nice(h1[0]))}: ${h1[1]}%</b></span>` : '';
  }
  if (b) {
    const pos = b.positions.map(p => ({ ...p, now: quotes[`${p.x || 'NSE'}:${p.s}`]?.last_price ?? p.last }));
    const eq = b.cash + pos.reduce((t, p) => t + p.qty * p.now, 0), g = eq - CFG.capital, risk = pos.reduce((t, p) => t + p.qty * Math.max(0, p.now - p.stop), 0);
    $('figs').innerHTML = [['Paper account', rs(eq), `${pc(100 * g / CFG.capital, 2)} since ${nice(b.start)}`, cls(g)], ['Cash', rs(b.cash), `${Math.round(100 * b.cash / eq)}% of the account`], ['Open positions', pos.length, `of ${CFG.maxPositions} allowed`], ['Drop if every stop hits', rs(risk), pc(-100 * risk / eq, 1) + ' of the account']]
      .map(([l, v, n, c]) => `<div><span>${l}</span><div class="big">${v}</div><span class="${c || ''}">${n}</span></div>`).join('');
    $('pos').innerHTML = pos.length ? `<div class="scroll"><table><tr><th>Stock</th><th class="n">Shares</th><th class="n">Bought at</th><th class="n">Now</th><th class="n">Gain</th><th class="n">Stop</th><th>Next step</th><th></th></tr>${pos.map(p => { const u = p.pnl + p.qty * (p.now - p.entry), r = 100 * (p.now / p.entry - 1), goal = (S.scan?.level === 2 ? CFG.partialStrong : CFG.partialWeak);
      return `<tr><td class="name">${esc(p.s)}</td><td class="n">${p.qty}</td><td class="n">${p.entry.toFixed(2)}</td><td class="n">${p.now.toFixed(2)}</td><td class="n ${cls(u)}">${rs(u)}<br>${pc(r)}</td><td class="n">${p.stop.toFixed(2)}</td><td>${p.partial ? 'Sell the rest below the 10 SMA' : p.safe ? `Sell one third at +${goal}%` : 'Stop to cost at +5%'}</td><td>${S.exits.some(x => x.id === p.id) ? 'Selling' : `<button data-x="${esc(p.id)}">Sell</button>`}</td></tr>`; }).join('')}</table></div>` : empty(sc && !sc.mult ? 'None. The plan says no trades in a very weak market.' : 'None yet. The app buys when a stock crosses its line.');
    $('closed').innerHTML = b.closed.length ? `<div class="scroll"><table><tr><th>Stock</th><th>Setup</th><th>Bought</th><th>Sold</th><th class="n">Entry</th><th class="n">Exit</th><th class="n">Profit after costs</th><th>Why</th></tr>${[...b.closed].reverse().map(p => `<tr><td class="name">${esc(p.s)}</td><td>${esc(p.type)}</td><td>${nice(p.date)}</td><td>${nice(p.exitDate)}</td><td class="n">${p.entry.toFixed(2)}</td><td class="n">${(p.lastSell || 0).toFixed(2)}</td><td class="n ${cls(p.pnl)}">${rs(p.pnl)}</td><td>${esc(p.why)}</td></tr>`).join('')}</table></div>` : empty('No closed trades yet.');
    $('log').innerHTML = b.log.length ? `<div class="scroll"><table>${b.log.slice(-40).reverse().map(l => `<tr><td>${esc(l[0])}</td><td class="name">${esc(l[1])}</td><td>${esc(l[2])}</td></tr>`).join('')}</table></div>` : empty('Every paper buy and sell will be listed here with its time and reason.');
    lines('eqc', b.curve.map(c => c[0]), [{ v: b.curve.map(c => c[1]), c: '#4fc1c6', n: 'Account' }]);
  }
  if (sc) {
    const os = orders(sc), eq = b ? E.equity(b) : CFG.capital, m = sc.mult * E.drawdown(b ? b.closed : [], dayOf()).mult;
    $('h-orders').textContent = live ? 'Buy orders today' : 'Buy orders for the next session';
    $('orders').innerHTML = (m ? '' : `<p><b>No buying.</b> ${sc.mult ? 'You are on a week off after five losses in a row.' : 'The app keeps ₹0 in new trades until the market improves.'} The size shown is what a normal market would allow.</p>`)
      + (os.length ? `<div class="scroll"><table><tr><th>Stock</th><th>Setup</th><th class="n">Price</th><th class="n">Buy above</th><th class="n">Stop loss</th><th class="n">Target 1:3</th><th class="n">Shares</th><th class="n">Loss if wrong</th><th>${live ? 'Status' : 'Sector'}</th></tr>${os.map(o => { const p = E.plan(o.line, o.swingLow, eq, eq, m || 1), now = quotes[o.id]?.last_price ?? o.prevClose;
        return `<tr><td class="name">${esc(o.s)}</td><td>${esc(o.type)}</td><td class="n">${now.toFixed(2)}</td><td class="n"><b>${o.line.toFixed(2)}</b></td><td class="n">${p.stop.toFixed(2)}</td><td class="n">${p.target.toFixed(2)}</td><td class="n">${p.qty || 'Too costly'}</td><td class="n">${p.qty ? rs(p.risk) : ''}</td><td>${esc(live ? live.status[o.s] || '' : o.ind)}</td></tr>`; }).join('')}</table></div>` : empty('No stock is close enough to its breakout line.'));
    $('ready').innerHTML = sc.list.filter(o => o.ready).map(o => { const p = E.plan(o.line, o.swingLow, eq, eq, 1), lo = Math.min(...o.spark, p.stop), hi = Math.max(...o.spark, o.line), y = v => 92 - 88 * (v - lo) / (hi - lo);
      return `<article class="card"><header><h3>${esc(o.s)}</h3><span class="dim">${esc(o.type)}</span></header><span class="dim">${esc(o.name)}, ${esc(o.ind)}</span>
      <svg viewBox="0 0 300 96" preserveAspectRatio="none" aria-hidden="true"><g fill="none" vector-effect="non-scaling-stroke"><path d="M0 ${y(o.line)}H300" stroke="#f7e463" stroke-dasharray="6 4"/><path d="M200 ${y(p.stop)}H300" stroke="#ff7a61" stroke-dasharray="6 4"/><path d="M${o.spark.map((v, i) => `${(300 * i / (o.spark.length - 1)).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}" stroke="#f3f5ff" stroke-width="2"/></g></svg>
      <dl><div><dt>Close</dt><dd>${o.prevClose.toFixed(2)}</dd></div><div><dt>Buy above</dt><dd>${o.line.toFixed(2)}</dd></div><div><dt>Stop</dt><dd>${p.stop.toFixed(2)}</dd></div><div><dt>Rise before</dt><dd>${o.run}%</dd></div><div><dt>Base</dt><dd>${o.len} days</dd></div><div><dt>Fall in base</dt><dd>${o.depth}%</dd></div></dl>${o.results ? `<p class="down">Results on ${nice(o.results)}. Left out.</p>` : ''}</article>`; }).join('') || empty('Nothing is ready.');
    $('focus').innerHTML = `<div class="scroll"><table><tr><th>Stock</th><th>Setup</th><th class="n">Close</th><th class="n">Line</th><th class="n">Below line</th></tr>${sc.list.filter(o => !o.ready).map(o => `<tr><td class="name">${esc(o.s)}</td><td>${esc(o.type)}</td><td class="n">${o.prevClose.toFixed(2)}</td><td class="n">${o.line.toFixed(2)}</td><td class="n">${o.dist}%</td></tr>`).join('')}</table></div>`;
    const c = sc.counts; $('funnel').textContent = `${c.total ?? 'Some'} stocks passed the price, size, turnover and 52-week-high filters. ${c.leaders} of them beat the Nifty 500 by more than 10% in three months and trade above their 50-day average. ${c.circuit ? `${c.circuit} had a 5% circuit limit and were dropped. ` : ''}${c.setups} showed one of your four setups.${c.failed ? ` ${c.failed} charts could not be read.` : ''}`;
  }
}
function lines(id, days, sets) {
  const el = $(id), W = el.clientWidth, Hh = 300; if (!W) return;
  const all = sets.flatMap(s => s.v); let lo = Math.min(...all), hi = Math.max(...all); if (hi - lo < 2000) { lo -= 1000; hi += 1000; }
  const n = days.length, R = W < 500 ? 88 : 150, x = i => 62 + (W - 62 - R) * (n < 2 ? 0 : i / (n - 1)), y = v => 14 + (Hh - 44) * (1 - (v - lo) / (hi - lo));
  const step = [1000, 2000, 5000, 10000, 20000, 25000, 50000].find(s => (hi - lo) / s <= 5) || 1e5; let g = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<path d="M62 ${y(v)}H${W - R}" stroke="#2b3a78"/><text x="0" y="${y(v) + 5}" fill="#b3bde6" font-size="13">₹${(v / 1000).toFixed(0)}k</text>`;
  const ends = sets.map(s => ({ s, y: y(s.v[n - 1]) })).sort((a, b) => a.y - b.y); ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 18) e.y = ends[i - 1].y + 18; });
  el.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  el.innerHTML = g + sets.map(s => n < 2 ? `<circle cx="${x(0)}" cy="${y(s.v[0])}" r="4" fill="${s.c}"/>` : `<path d="M${s.v.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}" fill="none" stroke="${s.c}" stroke-width="2.5"/>`).join('')
    + ends.map(e => `<text x="${(n < 2 ? x(0) : W - R) + 8}" y="${e.y + 5}" fill="${e.s.c}" font-size="13" font-weight="700">${W < 500 ? e.s.m || e.s.n : e.s.n}</text>`).join('')
    + `<text x="62" y="${Hh - 6}" fill="#b3bde6" font-size="13">${days[0].slice(0, 7)}</text>` + (n > 1 ? `<text x="${W - R}" y="${Hh - 6}" fill="#b3bde6" font-size="13" text-anchor="end">${days[n - 1].slice(0, 7)}</text>` : '');
}
let BT = null;
function drawTest() {
  if (!BT) return; const { low: l, high: h, bench } = BT;
  $('t-lead').textContent = `I ran the plan on the Nifty 500 from ${nice(BT.from)} 2022 to ${nice(BT.to)} 2026, with Zerodha costs. ₹1,00,000 became between ${rs(BT.pts.at(-1)[1])} and ${rs(BT.pts.at(-1)[2])}. The Smallcap 100 index rose ${bench.smallcap}% and the Nifty 50 rose ${bench.nifty}% in the same time.`;
  lines('chart', BT.pts.map(p => p[0]), [{ v: BT.pts.map(p => p[3]), c: '#8da2ff', n: 'Smallcap 100', m: 'Smallcap' }, { v: BT.pts.map(p => p[2]), c: '#4fc1c6', n: 'Plan, best case', m: 'Best case' }, { v: BT.pts.map(p => p[1]), c: '#ff7a61', n: 'Plan, worst case', m: 'Worst case' }]);
  $('t-stats').innerHTML = `<div class="scroll"><table><tr><th></th><th class="n">Worst case</th><th class="n">Best case</th></tr>${[['Total return', x => pc(x.ret)], ['Biggest fall from a peak', x => pc(-x.mdd)], ['Trades', x => x.trades], ['Winning trades', x => x.winRate + '%'], ['Average win', x => rs(x.avgWin)], ['Average loss', x => rs(x.avgLoss)], ['Costs and taxes paid', x => rs(x.fees)]].map(([n, f]) => `<tr><td class="name">${n}</td><td class="n">${f(l)}</td><td class="n">${f(h)}</td></tr>`).join('')}</table></div>`;
}
// Return in each period. Entry on the line uses the best-case reading of unclear candles.
const VAR = [['Plan as written', -9.6, -5.6], ['Wider stop, 6 to 8%', -11.4, 2.1], ['Stop to cost at +10%, not +5%', -2, 9.4], ['Buy at the close on high volume', 5.7, -11.5], ['Close entry and wider stop', 6.5, -14.8], ['Ignore the market level', -6.4, -2.2]];
$('t-var').innerHTML = `<div class="scroll"><table><tr><th>Change</th><th class="n">2022 to 2024</th><th class="n">2025 and 2026</th></tr>${VAR.map(v => `<tr><td class="name">${v[0]}</td><td class="n ${cls(v[1])}">${pc(v[1])}</td><td class="n ${cls(v[2])}">${pc(v[2])}</td></tr>`).join('')}<tr><td class="name">Smallcap 100 index</td><td class="n up">+122.2%</td><td class="n up">+2.8%</td></tr></table></div>`;
const RULES = [['Market strong', 'Index above its 10 and 20 SMA', 'Smallcap 100 above both: normal size'], ['Market weak', 'Half size', 'Smallcap 100 below either one. Also when under 40% of last week’s breakouts hold'], ['Market very weak', 'Only cash', 'Smallcap 100 below both, and under 35% of stocks above their 20-day average'],
  ['Five filters', 'Price, market cap, turnover, near high, no small circuit', '₹30, ₹500 crore, ₹5 crore a day, within 20% of the high, 5% circuit dropped'], ['Strongest stocks', 'Strong sector, relative strength', 'Beats Nifty 500 by 10% in three months. Weak sectors go last'], ['Setups', 'Tight range, volatility contraction, base, IPO base', 'All need a 30% rise first, falling volume and smaller candles'],
  ['Opens flat', 'Buy when it crosses the line', 'Up to 1% higher. Never more than 2% above the line'], ['Opens 1 to 3% higher', 'Buy above the first 5 or 15 minutes', 'First 15 minutes'], ['Opens 7 to 8% higher', 'Leave it', 'Anything above 3% is left'], ['Market gap down', 'No fresh entries', 'Smallcap 100 opens 1% lower, or the stock 3% lower'],
  ['Stop loss', 'Within 3 to 4%', 'Below the last three days’ low, kept between 3% and 4%'], ['Size', 'Usually 20%, never above 25%', '20%, or 10% in a weak market. At most five stocks'], ['Up 4 to 5%', 'Stop loss to buying price', 'At +5%'], ['First profit', 'One third at 15%, or 8 to 10% if weak', '+15%, or +9% if weak'], ['The rest', 'Hold until it breaks the 10 SMA', 'Checked at 3:05 pm'],
  ['Adding', 'Up 10% and a new base', 'Adds 10% once, still within 25%'], ['Results', 'Not through results', 'No buying within 7 days. The day before: sell half if up 15%, otherwise all'], ['Losing streak', 'Half size, then a week off', 'Half after three losses in a row, a week off after five']];
$('rules').innerHTML = `<table><tr><th>Rule</th><th>Your plan</th><th>What the app does</th></tr>${RULES.map(r => `<tr><td class="name">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table>`;

/* ---------- controls ---------- */
const views = ['today', 'watchlist', 'trades', 'test', 'rules'];
function route() { const v = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today'; for (const x of views) $('v-' + x).hidden = x !== v; document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.hash === '#' + v)); const on = document.querySelector('nav a.on'); on.parentElement.scrollLeft = on.offsetLeft - 60; render(); if (v === 'test') drawTest(); }
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
$('b-refresh').onclick = () => refresh(); $('b-scan').onclick = () => refresh(true);
$('b-pause').onclick = async () => { S.paused = !S.paused; setPause(S.paused); buttons(); await save(); buttons(); if (live) refresh(); };
$('pos').onclick = async e => { const id = e.target.dataset?.x; if (!id || busy) return; // sells on the next 5-minute candle
  const t = clock(), open = sess?.running; S.exits.push({ id, date: open ? dayOf() : shift(S.book.lastSession, 1), at: open ? t : '00:00' }); render(); await save(); if (open) refresh(); };
let sure = false; $('b-reset').onclick = async () => { if (!sure) { sure = true; $('b-reset').textContent = 'Press again to clear everything'; setTimeout(() => { sure = false; $('b-reset').textContent = 'Reset paper account'; }, 5000); return; }
  sure = false; $('b-reset').textContent = 'Reset paper account'; S.book = E.newBook(S.book.lastSession); S.exits = []; live = null; if (sess?.running) { S.pauses = []; setPause(true, '00:00'); setPause(S.paused); } // do not buy this morning's trades again
  await save(); render(); refresh(); };
new ResizeObserver(() => { render(); if (!$('v-test').hidden) drawTest(); }).observe($('v-today').parentElement);
setInterval(async () => {
  if (document.hidden || busy || !S || !mcp || !sess) return;
  if (sess.running && (Date.now() - lastTick > 3e5 || clock() >= DONE)) return refresh();
  if (sess.running) { try { await prices(); say(); render(); } catch (e) { fail(e); } }
  else if (Date.now() - lastTick > 6e5 && clock() >= '09:15' && clock() < '16:30') refresh(); // the market may have opened
}, 15000);

(async () => {
  route(); buttons();
  fetch('backtest.json').then(r => r.json()).then(j => { BT = j; if (!$('v-test').hidden) drawTest(); }).catch(() => { $('t-lead').textContent = 'The test data did not load.'; });
  const C = window.claude, use = n => C ? C.use(n).catch(() => null) : null;
  const pm = use('mcp'), pd = use('db');
  const db = await Promise.race([pd, wait(15000).then(() => null)]);
  if (db) { doc = db.doc('desk/state'); try { let s = await doc.get(); if (!s.exists && s.metadata?.fromCache) { await wait(2000); s = await doc.get(); }
    if (s.exists) S = JSON.parse(s.data().json); else if (!s.metadata?.fromCache) S = { rev: 0, book: null, scan: null, exits: [], pauses: [], paused: false }; if (S) S.pauses ||= []; } catch (e) { doc = null; fail(e); } }
  if (!S) { $('head').textContent = 'Could not open your paper account'; $('sub').textContent = 'Open this page signed in to Claude, then reload it.'; say('Nothing was changed.'); return; }
  render();
  mcp = await pm; buttons();
  if (!mcp) { $('err').innerHTML = '<div class="msg bad"><b>Live data is not connected here.</b> Open this page in the Claude app or on claude.ai and allow Zerodha, StockScans and NSE.</div>'; say('Showing the last saved data'); return; }
  refresh();
})();
}
