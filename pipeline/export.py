#!/usr/bin/env python3
"""Stored history + today's snapshot -> the JSON files the app reads (app/data)."""
import gzip, json, os, shutil, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import stored, norm, ROOT
OUT = f'{ROOT}/app/data'
pct = lambda a, b: (100 * a / b.where(b > 0)).astype(float)
def L(s, n=1): return [None if not np.isfinite(x) else (int(x) if n == 0 else round(float(x), n)) for x in np.asarray(s, float)]
def J(name, o):
    p = f'{OUT}/{name}'; os.makedirs(os.path.dirname(p), exist_ok=True); json.dump(o, open(p, 'w'), separators=(',', ':'), ensure_ascii=False, allow_nan=False)
def rank_now(s):
    s = s.dropna(); return round(float((s < s.iloc[-1]).mean() * 50 + (s <= s.iloc[-1]).mean() * 50), 0) if len(s) > 60 else None
def expanding_rank(s, warm=252):
    """Percentile of each value among values known up to that day (no look-ahead)."""
    import bisect; seen = []; out = []
    for x in s:
        if not np.isfinite(x): out.append(np.nan); continue
        bisect.insort(seen, x); out.append(100 * (bisect.bisect_left(seen, x) + bisect.bisect_right(seen, x)) / 2 / len(seen) if len(seen) >= warm else np.nan)
    return pd.Series(out, s.index)

def market_series():
    m = stored('market').drop_duplicates('d', keep='last').set_index('d'); s = pd.DataFrame(index=m.index)
    for k in (20, 50, 100, 200): s[f'p{k}'] = pct(m[f'a{k}'], m[f'n{k}'])
    s['adr'] = (m.aa / m.ad.where(m.ad > 0)).clip(upper=20); s['advp'] = pct(m.aa, m.aa + m.ad)
    net = 1000 * (m.adv - m.dec) / (m.adv + m.dec); e = lambda x, n: x.ewm(alpha=2 / (n + 1), adjust=False).mean()
    s['mco'] = net.ewm(alpha=.10, adjust=False).mean() - net.ewm(alpha=.05, adjust=False).mean(); s['mcsi'] = s.mco.cumsum()
    s['adl'] = (net / 10).cumsum(); s['zbt'] = 100 * (m.adv / (m.adv + m.dec)).ewm(alpha=2 / 11, adjust=False).mean()
    s['trin'] = ((m.adv / m.dec.where(m.dec > 0)) / (m.uv / m.dv.where(m.dv > 0))).clip(upper=10)
    s['uvp'] = pct(m.uv, m.uv + m.dv); s['uvp10'] = s.uvp.rolling(10).mean()
    s['nh'] = pct(m.nh, m.n52); s['nl'] = pct(m.nl, m.n52); s['nhnl'] = s.nh - s.nl; s['nhnl10'] = s.nhnl.rolling(10).mean()
    s['h5'] = pct(m.h5, m.n52); s['l5'] = pct(m.l5, m.n52); s['ob'] = pct(m.ob, m.n); s['os'] = pct(m.os, m.n)
    s['u4'] = pct(m.u4, m.n); s['d4'] = pct(m.d4, m.n)
    parts = dict(p20=s.p20, p50=s.p50, p200=s.p200, nhnl10=s.nhnl10, mco=s.mco, zbt=s.zbt, uvp10=s.uvp10, rsi=s.ob - s.os)
    s['score'] = pd.concat([expanding_rank(v) for v in parts.values()], axis=1).mean(axis=1, skipna=False).rolling(3).mean()
    return m, s

def fwd(c, h): return c.shift(-h) / c - 1

def analogues(s, px):
    f = pd.DataFrame(dict(a=s.p20, b=s.p50, c=s.p200, d=s.nhnl10, e=100 * (px / px.shift(21) - 1), g=100 * (px / px.rolling(252, min_periods=150).max() - 1))).dropna()
    z = (f - f.mean()) / f.std(); dist = np.sqrt(((z - z.iloc[-1]) ** 2).mean(axis=1)); dist = dist.iloc[:-63]; pos = {d: i for i, d in enumerate(px.index)}; pick = []
    for d in dist.sort_values().index:
        if all(abs(pos[d] - pos[q]) >= 21 for q in pick): pick.append(d)
        if len(pick) == 15: break
    F = {k: fwd(px, h) for k, h in dict(m1=21, m3=63, m6=126, y1=252).items()}
    return [dict(d=int(d), dist=round(float(dist[d]), 2), p20=round(s.p20[d], 1), p50=round(s.p50[d], 1), p200=round(s.p200[d], 1), dd=round(f.g[d], 1), **{k: (None if not np.isfinite(v[d]) else round(100 * float(v[d]), 1)) for k, v in F.items()}) for d in pick]

SKIP = ('GSEC', 'INVERSE', 'LEVERAGE', 'ARBITRAGE', 'DIVIDENDPOINTS', 'FUTURES', 'RATEINDEX', 'USD', 'VIX', 'DEFTY', 'BHARATBOND', 'SDL', 'AAA')
BROAD = ['NIFTY 50', 'NIFTY NEXT 50', 'NIFTY 100', 'NIFTY 200', 'NIFTY 500', 'NIFTY 1000', 'NIFTY TOTAL MARKET', 'NIFTY LARGEMIDCAP 250', 'NIFTY MIDCAP SELECT', 'NIFTY MIDCAP 50', 'NIFTY MIDCAP 100', 'NIFTY MIDCAP 150', 'NIFTY SMALLCAP 50', 'NIFTY SMALLCAP 100', 'NIFTY SMALLCAP 250', 'NIFTY SMALLCAP 500', 'NIFTY MIDSMALLCAP 400', 'NIFTY MICROCAP 250', 'NIFTY NEXT 100']
SECT = ['AUTO', 'BANK', 'FINANCIAL SERVICES', 'FINANCIAL SERVICES 25/50', 'FINANCIAL SERVICES EX-BANK', 'FMCG', 'HEALTHCARE INDEX', 'IT', 'MEDIA', 'METAL', 'PHARMA', 'PRIVATE BANK', 'PSU BANK', 'REALTY', 'CONSUMER DURABLES', 'OIL & GAS', 'CAPITAL GOODS', 'CHEMICALS', 'CEMENT', 'ENERGY', 'POWER', 'TELECOMMUNICATIONS', 'NBFC', 'CONSTRUCTION', 'CONSUMER SERVICES', 'HOSPITALS', 'CAPITAL MARKETS', 'SERVICES SECTOR', 'INFRASTRUCTURE', 'COMMODITIES', 'REITS & REALTY', 'INSURANCE']
FACTOR = ('MOMENTUM', 'QUALITY', 'VALUE', 'ALPHA', 'VOLATILITY', 'BETA', 'EQUAL', 'DIVIDEND', 'GROWTH', 'LIQUID', 'MULTIFACTOR', 'MULTICAP', '50:50', 'TOP 1', 'TOP 2')
def family(n):
    if n in BROAD: return 'Broad'
    if n.replace('NIFTY ', '') in SECT: return 'Sector'
    return 'Factor' if any(x in n for x in FACTOR) else 'Theme'
def title(n):
    keep = {'IT', 'FMCG', 'PSU', 'CPSE', 'MNC', 'PSE', 'ESG', 'NBFC', 'EV', 'AI', 'IPO', 'FPI', 'MQVLV', '(MAATR)', 'REITS'}
    return ' '.join(w if w in keep else ('Nifty' + w[5:] if w.startswith('NIFTY') and w != 'NIFTY' else w.capitalize() if not w.startswith('(') else w) for w in n.split()).replace('Reits', 'REITs').replace('REITS', 'REITs').replace('Ex-bank', 'ex-Bank').replace(' Index', '').replace('Low-volatility', 'Low-Volatility')

def main():
    shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT + '/ix')
    m, s = market_series(); ix = stored('index').drop_duplicates(['d', 'k'], keep='last'); gr = stored('groups').drop_duplicates(['d', 'k'], keep='last'); snap = json.load(gzip.open(f'{ROOT}/data/latest.json.gz'))
    ref = json.load(open(f'{ROOT}/data/reasons.json')) if os.path.exists(f'{ROOT}/data/reasons.json') else {}
    piv = {c: ix.pivot(index='d', columns='k', values=c) for c in ('c', 'pe', 'pb', 'dy', 'chg')}; dates = s.index; assert dates[-1] == snap['date'], (dates[-1], snap['date'])
    for c in piv: piv[c] = piv[c].reindex(dates)
    px = piv['c']; n500 = px['NIFTY500'].ffill(limit=3); n50 = px['NIFTY50'].ffill(limit=3); vix = px.get('INDIAVIX')
    fii = pd.read_csv(f'{ROOT}/data/fii_dii.csv'); fii['d'] = fii.date.str.replace('-', '').astype(int); fii = fii.drop_duplicates('d', keep='last').set_index('d').reindex(dates)
    # --- core.json: daily market series ---
    ser = {k: L(s[k], 2 if k in ('adr', 'trin') else 0 if k in ('mcsi', 'adl') else 1) for k in s}
    ser.update(n50=L(n50, 1), n500=L(n500, 1), mid=L(px['NIFTYMIDCAP100'], 0), sml=L(px['NIFTYSMALLCAP100'], 0), vix=L(vix, 2), pe=L(piv['pe']['NIFTY50'], 2), pb=L(piv['pb']['NIFTY50'], 2), dy=L(piv['dy']['NIFTY50'], 2), fii=L(fii.fii_net_cr, 0), dii=L(fii.dii_net_cr, 0), aa=L(m.aa, 0), ad=L(m.ad, 0), med=L(m.med, 2), ew=L(m.ew, 2))
    base = {k: [None if not np.isfinite(q) else round(100 * q, 1) for q in fwd(n500, h).dropna().quantile([.5, .1, .9])] + [round(100 * float((fwd(n500, h).dropna() > 0).mean()), 0)] for k, h in dict(m1=21, m3=63, m6=126, y1=252).items()}
    last = m.iloc[-1]; med = {k: (None if s[k].dropna().empty else round(float(s[k].median()), 2)) for k in s}; rk = {k: rank_now(s[k]) for k in s}
    J('core.json', dict(date=snap['date'], dates=[int(d) for d in dates], s=ser, med=med, rank=rk, counts={k: int(last[k]) for k in ('n', 'adv', 'dec', 'aa', 'ad', 'au', 'nh', 'nl', 'n52', 'h5', 'l5', 'u4', 'd4', 'ob', 'os')}, base=base, like=analogues(s, n500), reasons=ref))
    # --- indices ---
    G = {k: g.set_index('d').reindex(dates) for k, g in gr.groupby('k')}; rows = []; packs = [{} for _ in range(12)]   # index histories, 12 files so a publish names few files
    for k, name in snap['labels'].items():
        if k not in G or any(x in k for x in SKIP): continue
        g = G[k]; p = {n: pct(g[f'a{n}'], g[f'n{n}']) for n in (20, 50, 200)}; c = px.get(k); pe, pb, dy = (piv[x].get(k) for x in ('pe', 'pb', 'dy'))
        if g.n.iloc[-1] != g.n.iloc[-1]: continue
        def r(n): return None if c is None or c.dropna().shape[0] <= n or not np.isfinite(c.iloc[-1 - n]) or not np.isfinite(c.iloc[-1]) else round(100 * (c.iloc[-1] / c.iloc[-1 - n] - 1), 1)
        def val(v): v = None if v is None else v.where(v > 0); return [None] * 3 if v is None or v.dropna().empty or not np.isfinite(v.iloc[-1]) else [round(float(v.iloc[-1]), 2), round(float(v.median()), 2), rank_now(v)]
        hi = None if c is None or not np.isfinite(c.iloc[-1]) else round(100 * (c.iloc[-1] / c.max() - 1), 1); hh = pct(g.nh - g.nl, g.n)
        b = len(rows) % 12; rows.append(dict(k=k, b=b, n=title(name), f=family(name), sz=int(g.n.iloc[-1]), c=None if c is None or not np.isfinite(c.iloc[-1]) else round(float(c.iloc[-1]), 1), d=None if c is None or not np.isfinite(piv['chg'][k].iloc[-1]) else round(float(piv['chg'][k].iloc[-1]), 2), w=r(5), m=r(21), q=r(63), y=r(252), y3=r(756), y5=r(1260), ath=hi,
            adv=int(g.adv.iloc[-1]), dec=int(g.dec.iloc[-1]), ob=int(g.ob.iloc[-1]), os=int(g.os.iloc[-1]), nh=int(g.nh.iloc[-1]), nl=int(g.nl.iloc[-1]),
            **{f'p{n}': (None if not np.isfinite(v.iloc[-1]) else round(float(v.iloc[-1]), 1)) for n, v in p.items()}, **{f'm{n}': round(float(v.median()), 1) for n, v in p.items()}, **{f'r{n}': rank_now(v) for n, v in p.items()}, pe=val(pe), pb=val(pb), dy=val(dy), since=int(p[200].first_valid_index() or 0)))
        packs[b][k] = dict(p20=L(p[20], 0), p50=L(p[50], 0), p200=L(p[200], 0), c=[] if c is None else L(c, 1), pe=[] if pe is None else L(pe, 1), pb=[] if pb is None else L(pb, 2), mem=snap['members'][k])
    J('indices.json', rows)
    for i, x in enumerate(packs): J(f'ix{i}.json', x)
    # --- sectors and industries: breadth now, versus median, and rotation ---
    ew = (1 + m.ew / 100).cumprod(); gs = []
    for k, g in G.items():
        if k[:2] not in ('S:', 'I:') or not np.isfinite(g.n.iloc[-1]): continue
        p = {n: pct(g[f'a{n}'], g[f'n{n}']) for n in (20, 50, 200)}; v = (1 + g.ew.fillna(0) / 100).cumprod(); rel = v / ew; ratio = 100 * rel / rel.rolling(126, min_periods=60).mean(); ratio = ratio.ewm(span=10, adjust=False).mean(); mom = 100 + (ratio - ratio.shift(10))
        ret = lambda n: round(100 * (v.iloc[-1] / v.iloc[-1 - n] - 1), 1)
        gs.append(dict(k=k[2:], t=k[0], n=int(g.n.iloc[-1]), d=round(float(g.ew.iloc[-1]), 2), w=ret(5), m=ret(21), q=ret(63), h=ret(126), y=ret(252), adv=int(g.adv.iloc[-1]), dec=int(g.dec.iloc[-1]), nh=int(g.nh.iloc[-1]), nl=int(g.nl.iloc[-1]), ob=int(g.ob.iloc[-1]), os=int(g.os.iloc[-1]),
            **{f'p{n}': (None if not np.isfinite(x.iloc[-1]) else round(float(x.iloc[-1]), 1)) for n, x in p.items()}, **{f'm{n}': (None if x.dropna().empty else round(float(x.median()), 1)) for n, x in p.items()}, r200=rank_now(p[200]), r50=rank_now(p[50]), rot=[[round(float(ratio.iloc[-1 - 5 * i]), 2), round(float(mom.iloc[-1 - 5 * i]), 2)] for i in range(5, -1, -1)], h200=L(p[200].iloc[-505::5], 0)))
    J('industries.json', dict(rows=gs, dates=[int(d) for d in dates[-505::5]]))
    J('stocks.json', dict(cols=snap['cols'], rows=snap['stocks'], weak=snap['weak_days'], members={k: v for k, v in snap['members'].items() if k in {r['k'] for r in rows}}))
    J('spark.json', dict(dates=snap['spark_dates'], s=snap['spark']))
    size = sum(os.path.getsize(os.path.join(a, f)) for a, _, fs in os.walk(OUT) for f in fs); print('app data', round(size / 1e6, 1), 'MB,', len(rows), 'indices,', len(gs), 'groups; date', snap['date'], 'score', round(float(s.score.iloc[-1]), 1))
if __name__ == '__main__': main()
