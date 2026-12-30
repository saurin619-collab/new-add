const test = require('node:test'), assert = require('node:assert'), E = require('../engine.js');
const bar = (i, o, h, l, c, v = 1e6) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), o, h, l, c, v];
const tight = () => { const b = [];
  for (let i = 0; i < 60; i++) { const p = 100 + i; b.push(bar(i, p, p * 1.01, p * 0.985, p + .5, 2e6)); }
  for (let i = 60; i < 70; i++) b.push(bar(i, 157, 158, 155.5, 157, 8e5)); return b; };
const pos = () => ({ entry: 100, stop: 97, qty: 90, partial: false, safe: false });

test('finds a tight range after a 30% run and puts the line at the base high', () => {
  const s = E.detect(tight()); assert.equal(s.type, 'IPO base' === s.type ? s.type : 'Tight range');
  assert.ok(Math.abs(s.pivot - 159 * 1.01) < 1e-9); assert.ok(s.ready); });
test('no setup without the 30% run, with rising volume, or when illiquid', () => {
  assert.equal(E.detect(tight().map(b => [b[0], ...b.slice(1, 5).map(x => 150 + x / 20), b[5]])), null);
  assert.equal(E.detect(tight().map((b, i) => i >= 60 ? [...b.slice(0, 5), 5e6] : b)), null);
  assert.equal(E.detect(tight().map(b => [...b.slice(0, 5), 1000])), null); });
test('falls inside a base are measured in order', () => {
  const b = [[0, 0, 100, 99, 100], [0, 0, 95, 85, 86], [0, 0, 99, 90, 99], [0, 0, 97, 91, 92], [0, 0, 99, 95, 98]];
  const f = E.falls(b, 0, 4); assert.equal(f.length, 2); assert.ok(f[0] > f[1]); });
test('market levels follow the plan', () => {
  assert.equal(E.regime({ close: 10, s10: 9, s20: 8 }, 60, 70).level, 2);
  assert.equal(E.regime({ close: 8.5, s10: 9, s20: 8 }, 60, 70).level, 1);
  assert.equal(E.regime({ close: 7, s10: 9, s20: 8 }, 21, 70).level, 0);
  assert.equal(E.regime({ close: 10, s10: 9, s20: 8 }, 60, 20).level, 1); });
test('size: 20% normally, stop inside 3-4%, never above 25% in one stock', () => {
  const p = E.plan(100, 90, 1e5, 1e5, 1); assert.equal(p.stop, 96); assert.equal(p.qty, 200); assert.equal(p.target, 112);
  assert.equal(E.plan(100, 99.5, 1e5, 1e5, 1).stop, 97); assert.equal(E.plan(100, 96, 1e5, 1e5, .5).qty, 100);
  assert.equal(E.plan(100, 96, 1e5, 1e5, 1, 20000, E.CFG, true).qty, 50); assert.equal(E.plan(100, 96, 1e5, 1e5, 0).qty, 0);
  assert.equal(E.plan(100, 96, 1e5, 5000, 1).qty, 49); });
test('open rules', () => {
  assert.equal(E.openRule(100, 100, 102, 0).kind, 'line'); assert.equal(E.openRule(102, 100, 102, 0).kind, 'range');
  assert.equal(E.openRule(107.5, 100, 102, 0).kind, 'skip'); assert.equal(E.openRule(100, 100, 102, -1.5).kind, 'skip');
  assert.equal(E.openRule(96.5, 100, 102, 0).kind, 'skip'); });
test('stop wins when one candle touches both; a gap below fills at the open', () => {
  assert.equal(E.stepPosition(pos(), bar(0, 100, 120, 96, 110), 2)[0].why, 'Stop loss');
  assert.ok(E.stepPosition(pos(), bar(0, 90, 91, 89, 90), 2)[0].price <= 90); });
test('stop to cost at +5%, a third at +15% (strong) or +9% (weak), rest on the 10 SMA', () => {
  const p = pos(); assert.equal(E.stepPosition(p, bar(0, 101, 106, 100, 105), 2).length, 0); assert.equal(p.stop, 100);
  const s = E.stepPosition(p, bar(1, 110, 116, 109, 115), 2); assert.equal(s[0].qty, 30); assert.equal(p.qty, 60);
  assert.equal(E.stepClose(p, 112, 111).length, 0); assert.equal(E.stepClose(p, 110, 111)[0].qty, 60); assert.equal(p.qty, 0);
  assert.equal(E.stepPosition(pos(), bar(0, 101, 109.5, 100, 109), 1)[0].qty, 30); });
test('results tomorrow: half if up 15%, otherwise all', () => {
  assert.equal(E.stepClose(pos(), 116, 100, '2027-01-05')[0].qty, 45); assert.equal(E.stepClose(pos(), 110, 100, '2027-01-05')[0].qty, 90); });
test('losing streak: half size, then a week off, then half again', () => {
  const l = n => Array(n).fill({ pnl: -1, exitDate: '2027-01-01' });
  assert.equal(E.drawdown(l(2), '2027-01-02').mult, 1); assert.equal(E.drawdown(l(3), '2027-01-02').mult, .5);
  assert.equal(E.drawdown(l(5), '2027-01-04').mult, 0); assert.equal(E.drawdown(l(5), '2027-01-09').mult, .5); });

const day = '2027-01-04', cs = rows => rows.map(([t, ...x]) => [`${day}T${t}:00+05:30`, ...x, 1000]);
const order = { s: 'AAA', type: 'Tight range', line: 100, swingLow: 97, prevClose: 99 };
const run = (rows, o = {}, sc = {}) => E.replay(o.book || E.newBook('2027-01-01'), { level: 2, mult: 1, orders: [order], ...sc },
  { date: day, marketGap: 0, candles: { AAA: cs(rows) }, final: true, ...o });
test('replay: buys on the line, books costs, and leaves the input book alone', () => {
  const book = E.newBook('2027-01-01'), r = run([['09:15', 99, 99.5, 98.8, 99.2], ['09:20', 99.2, 101, 99, 100.8]], { book });
  const p = r.book.positions[0]; assert.equal(p.qty, 199); assert.equal(book.positions.length, 0);
  assert.ok(Math.abs(r.book.cash + p.qty * p.entry + p.fees - 1e5) < .01); assert.equal(r.book.lastSession, day); });
test('replay: very weak market or a pause means no buy', () => {
  const rows = [['09:15', 99, 101, 98.8, 100.5]];
  assert.equal(run(rows, {}, { mult: 0, level: 0 }).book.positions.length, 0); assert.equal(run(rows, { paused: true }).book.positions.length, 0);
  assert.equal(run(rows, { paused: t => t >= '15:00' }).book.positions.length, run(rows).book.positions.length); // a later pause keeps earlier buys
  assert.equal(run(rows, { marketGap: -1.5 }).book.positions.length, 0); });
test('replay: a 1-3% gap waits for the first 15 minutes', () => {
  const rows = [['09:15', 101, 101.4, 100.8, 101], ['09:20', 101, 101.6, 100.9, 101.2], ['09:25', 101.2, 101.3, 101, 101.1], ['09:30', 101.1, 101.5, 101, 101.4]];
  assert.equal(run(rows).book.positions.length, 0);
  const p = run([...rows, ['09:35', 101.4, 101.9, 101.3, 101.8]]).book.positions[0]; assert.ok(p.entry >= 101.65 && p.entry < 101.8); });
test('replay: no chasing more than 2% above the line', () => assert.equal(run([['09:15', 99, 99.9, 99, 99.9], ['09:20', 102.5, 103, 102.4, 103]]).book.positions.length, 0));
test('replay: stop loss books the loss after costs and cash reconciles', () => {
  const b = run([['09:15', 99, 100.5, 99, 100.2], ['09:20', 100, 100.1, 96, 96.5]]).book, t = b.closed[0];
  assert.equal(b.positions.length, 0); assert.equal(t.why, 'Stop loss'); assert.ok(t.pnl < 0); assert.ok(Math.abs(b.cash - 1e5 - t.pnl) < .01); });
test('replay: trail exit at 3:05 pm and exit by hand', () => {
  const pos = { id: 'AAA-x', s: 'AAA', entry: 80, stop: 80, qty: 60, partial: true, safe: true, last: 100, pnl: 0, fees: 0 };
  const book = { ...E.newBook('2027-01-01'), positions: [pos] }, sc = { orders: [] }, rows = [['09:15', 100, 100, 99, 99.5], ['15:05', 99, 99, 98, 98]];
  assert.equal(run(rows, { book, closes9: { AAA: Array(9).fill(100) } }, sc).book.closed[0].why, 'Closed below 10 SMA');
  assert.equal(run(rows, { book, closes9: { AAA: Array(9).fill(90) } }, sc).book.positions.length, 1);
  assert.equal(run(rows, { book, exits: [{ id: 'AAA-x', at: '10:00' }] }, sc).book.closed[0].why, 'Closed by you'); });
