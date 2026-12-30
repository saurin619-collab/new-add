#!/usr/bin/env python3
"""Raw NSE files -> breadth history (data/hist) + today's snapshot (data/latest.json.gz).

  python3 pipeline/build.py --cache RAW --full     # recompute every date in the cache
  python3 pipeline/build.py --cache RAW            # daily: append only dates newer than the stored history

Definitions
  Universe   the 1,000 most-traded NSE companies of each month (median daily value over the prior 63 sessions),
             picked with data known at that time, so delisted companies stay in the history.
  Averages   exponential, on prices adjusted for splits, bonuses and demergers.
  52-week    highest high / lowest low of the previous 252 sessions.
"""
import argparse, csv, glob, gzip, io, json, multiprocessing, os, re, warnings, zipfile, datetime as dt
from concurrent.futures import ProcessPoolExecutor
import numpy as np, pandas as pd
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
HIST = os.path.join(ROOT, 'data', 'hist')
N_UNIV = 1000
warnings.filterwarnings('ignore', category=RuntimeWarning)  # all-NaN columns are expected for unlisted dates
norm = lambda s: re.sub(r'[^A-Z0-9]', '', s.upper())

# ---------- 1. read raw files ----------
def read_eq(f):
    try:
        z = zipfile.ZipFile(f); d = pd.read_csv(io.BytesIO(z.read(z.namelist()[0])), low_memory=False)
    except Exception as e: raise RuntimeError(f'{f}: {e}')
    d.columns = [c.strip() for c in d.columns]
    if 'TckrSymb' in d: d = d.rename(columns=dict(TckrSymb='SYMBOL', SctySrs='SERIES', OpnPric='OPEN', HghPric='HIGH', LwPric='LOW', ClsPric='CLOSE', PrvsClsgPric='PREVCLOSE', TtlTrfVal='TOTTRDVAL'))
    if 'ISIN' not in d: d['ISIN'] = ''
    d['SERIES'] = d.SERIES.astype(str).str.strip(); d = d[d.SERIES.isin(['EQ', 'BE', 'BZ'])].copy()
    d['ISIN'] = d.ISIN.fillna('').astype(str).str.strip(); d = d[((d.ISIN == '') | d.ISIN.str.startswith('INE')) & ~d.SYMBOL.astype(str).str.contains(r'-RE\d*$')]  # companies only: no ETFs or rights entitlements
    d['o'] = d.SERIES.map(dict(EQ=0, BE=1, BZ=2)); d = d.sort_values('o').drop_duplicates('SYMBOL')
    d = d[['SYMBOL', 'ISIN', 'OPEN', 'HIGH', 'LOW', 'CLOSE', 'PREVCLOSE', 'TOTTRDVAL']]; d['D'] = int(os.path.basename(f)[:8]); return d[d.CLOSE > 0]

def load(cache):
    fs = sorted(glob.glob(cache + '/eq/*.zip'))
    with ProcessPoolExecutor(4) as ex: return pd.concat(ex.map(read_eq, fs, chunksize=25), ignore_index=True)

# ---------- 2. company identity across symbol / ISIN changes ----------
def identity(df):
    p = {}
    def find(x):
        while p.setdefault(x, x) != x: p[x] = p[p[x]]; x = p[x]
        return x
    pairs = df[df.ISIN != ''][['SYMBOL', 'ISIN']].drop_duplicates()
    for s, i in pairs.itertuples(index=False): p[find('S' + s)] = find('I' + i)
    df['ID'] = df.SYMBOL.map({s: find('S' + s) for s in df.SYMBOL.unique()})
    return df.sort_values(['D', 'TOTTRDVAL'], ascending=[True, False]).drop_duplicates(['D', 'ID'])

# ---------- 3. corporate-action factors ----------
def parse_factor(t):
    t = t.lower(); f = 1.0; kind = None
    m = re.search(r'bonus[^0-9]{0,20}(\d+)\s*:\s*(\d+)', t)
    if m and not re.search(r'bonus\s*(deb|pref|ncrps)', t): a, b = int(m[1]), int(m[2]); f *= b / (a + b); kind = 'bonus'
    if re.search(r'split|sub-?\s?division|consolidation|fv ?s?plt', t):
        m = re.search(r'(?:from|frm)?[^0-9]*?r[se]\.?\s*([\d.]+).{0,40}?to\s*r?[se]?\.?\s*([\d.]+)', t.split('bonus')[-1] if 'split' not in t.split('bonus')[0] else t)
        if m and float(m[1].strip('.')) > 0: f *= float(m[2].strip('.')) / float(m[1].strip('.')); kind = 'split'
    if kind is None and re.search(r'demerger|spin|scheme of arr|capital reduction', t): return None, 'demerger'
    return (f, kind) if kind else (1.0, None)

def actions(cache):
    out = {}
    for f in glob.glob(cache + '/ca/*.json'):
        for r in json.load(open(f)):
            if (r.get('series') or 'EQ') not in ('EQ', 'BE', 'BZ'): continue
            k = parse_factor(r['subject'] or '')
            if k[1] is None: continue
            try: d = int(dt.datetime.strptime(r['exDate'], '%d-%b-%Y').strftime('%Y%m%d'))
            except ValueError: continue
            out.setdefault((r['symbol'], r.get('isin') or '', d), []).append((k[0], k[1], r['subject'].strip()))
    return out

def adjust(df, cache):
    """factor f on ex-date: every earlier price is multiplied by f."""
    ca = actions(cache); df['F'] = 1.0; log = []
    df = df.sort_values(['ID', 'D']).reset_index(drop=True)
    pc = df.groupby('ID').CLOSE.shift(); gap = (df.OPEN / pc).to_numpy(); cg = (df.CLOSE / pc).to_numpy()
    prev_isin = df.groupby('ID').ISIN.shift().fillna('').to_numpy()
    idx = {(s, d): i for i, (s, d) in enumerate(zip(df.ID, df.D))}; who = {}   # NSE lists actions under today's symbol, so match by company
    for s, i, x in df[['SYMBOL', 'ISIN', 'ID']].drop_duplicates().itertuples(index=False): who[s] = x; who[i or s] = x
    F = np.ones(len(df)); done = set(); days = np.sort(df.D.unique())
    ca2 = {}
    for (s, i, d), items in ca.items():
        if who.get(i, who.get(s)): ca2.setdefault((who.get(i, who.get(s)), d), []).extend(items)
    for (s, d), items in ca2.items():
        j = np.searchsorted(days, d); i = None
        for q in range(j, min(j + 4, len(days))):      # ex-date can fall on a holiday or a no-trade day
            i = idx.get((s, int(days[q])));
            if i is not None: break
        if i is None or not np.isfinite(gap[i]): continue
        f = 1.0; dem = False
        for x, k, _ in {(a, b, '') for a, b, _ in items}:
            if k == 'demerger': dem = True
            else: f *= x
        if dem and f == 1.0: f = gap[i] if 0.05 < gap[i] < 0.97 else 1.0
        # keep the action only if the price really moved by it (guards against misparsed or shifted dates)
        elif f != 1.0 and not (0.6 < cg[i] / f < 1.67):
            log.append((s[1:], d, round(f, 4), round(cg[i], 4), 'price disagrees; ignored')); f = 1.0
        F[i] = f; done.add(i)
    # unlisted actions: a new ISIN plus a large gap is a split/consolidation/demerger
    isin = df.ISIN.to_numpy(); sym = df.SYMBOL.to_numpy(); D = df.D.to_numpy()
    for i in np.where((np.isfinite(gap)) & ((cg < 0.62) | (cg > 1.6)))[0]:
        if i in done and F[i] != 1.0: continue
        new = prev_isin[i] and isin[i] and prev_isin[i] != isin[i]
        simple = [r for r in (.5, 1/3, .25, .2, .1, .05, .01, 2, 5, 10, 100) if abs(gap[i] / r - 1) < .12]
        if new or (simple and (gap[i] < .55 or gap[i] > 1.9) and sym[i] != 'YESBANK' and pc.iloc[i] > 2):
            F[i] = simple[0] if simple else gap[i]; log.append((sym[i], int(D[i]), round(F[i], 4), round(cg[i], 4), 'new ISIN' if new else 'ratio gap'))
        else: log.append((sym[i], int(D[i]), 1.0, round(cg[i], 4), 'left as a real move'))
    df['F'] = F; return df, log

# ---------- 4. price matrices and indicators ----------
def matrices(df):
    days = np.sort(df.D.unique()); ids = np.sort(df.ID.unique()); di = np.searchsorted(days, df.D); ii = pd.Index(ids).get_indexer(df.ID)
    def M(c, fill=np.nan, t=np.float32): a = np.full((len(days), len(ids)), fill, t); a[di, ii] = df[c]; return a
    F = M('F', 1.0, np.float64); adj = np.ones_like(F); adj[:-1] = np.cumprod(F[::-1], 0)[::-1][1:]
    C, H, L = (M(c) * adj for c in ('CLOSE', 'HIGH', 'LOW')); V = M('TOTTRDVAL', 0.0)
    return days, ids, C.astype(np.float32), H.astype(np.float32), L.astype(np.float32), V

def ffill(C, lim=10):
    X = C.copy(); age = np.where(np.isnan(C[0]), 999, 0)
    for t in range(1, len(C)):
        nan = np.isnan(C[t]); age = np.where(nan, age + 1, 0); use = nan & (age <= lim); X[t, use] = X[t - 1, use]
    return X

def ema(X, n):
    k = 2 / (n + 1); e = np.full_like(X, np.nan); cnt = np.zeros(X.shape[1], int); cur = np.full(X.shape[1], np.nan)
    for t in range(len(X)):
        x = X[t]; ok = ~np.isnan(x); start = ok & np.isnan(cur); cur = np.where(start, x, np.where(ok, cur + k * (x - cur), cur)); cnt += ok
        e[t] = np.where(ok & (cnt >= n), cur, np.nan)
    return e

def rsi(X, n=14):
    r = np.full_like(X, np.nan); g = np.full(X.shape[1], np.nan); l = g.copy(); c = np.zeros(X.shape[1], int)
    for t in range(1, len(X)):
        d = X[t] - X[t - 1]; ok = ~np.isnan(d); u = np.maximum(d, 0); w = np.maximum(-d, 0); s = ok & np.isnan(g)
        g = np.where(s, u, np.where(ok, (g * (n - 1) + u) / n, g)); l = np.where(s, w, np.where(ok, (l * (n - 1) + w) / n, l)); c += ok
        with np.errstate(divide='ignore', invalid='ignore'): r[t] = np.where(ok & (c > 4 * n), 100 - 100 / (1 + g / l), np.nan)
    return r

def universe(days, X, V):
    U = np.zeros(X.shape, bool); mon = days // 100; cur = None
    for t in range(len(days)):
        if t < 63: continue
        if cur is None or mon[t] != mon[t - 1]:
            med = np.median(V[t - 63:t], 0); live = (~np.isnan(X[t - 1])); med[~live] = 0
            cur = np.zeros(X.shape[1], bool); cur[np.argsort(-med)[:N_UNIV]] = True; cur &= med > 0
        U[t] = cur & ~np.isnan(X[t])
    return U

RENAME = {norm(a): b for a, b in {'S&P CNX Nifty': 'Nifty 50', 'CNX Nifty': 'Nifty 50', 'CNX Nifty Junior': 'Nifty Next 50', 'CNX 100': 'Nifty 100', 'CNX 200': 'Nifty 200',
  'S&P CNX 500': 'Nifty 500', 'CNX 500': 'Nifty 500', 'CNX Midcap': 'Nifty Midcap 100', 'Nifty Free Float Midcap 100': 'Nifty Midcap 100', 'CNX Smallcap': 'Nifty Smallcap 100',
  'Nifty Free Float Smallcap 100': 'Nifty Smallcap 100', 'CNX Finance': 'Nifty Financial Services', 'CNX Consumption': 'Nifty India Consumption', 'CNX Service Sector': 'Nifty Services Sector',
  'S&P CNX Nifty Shariah': 'Nifty50 Shariah', 'CNX Nifty Shariah': 'Nifty50 Shariah', 'S&P CNX 500 Shariah': 'Nifty500 Shariah', 'CNX 500 Shariah': 'Nifty500 Shariah',
  'CNX Low Volatility': 'Nifty Low Volatility 50', 'CNX Alpha Index': 'Nifty Alpha 50', 'CNX High Beta': 'Nifty High Beta 50', 'CNX 100 Equal Weight': 'Nifty100 Equal Weight',
  'LIX 15': 'Nifty100 Liquid 15', 'CPSE': 'Nifty CPSE', 'NV 20': 'Nifty50 Value 20', 'LIX15 Midcap': 'Nifty Midcap Liquid 15', 'CNX Shariah25': 'Nifty Shariah 25', 'NI15': 'Nifty Growth Sectors 15',
  'NSE Quality 30': 'Nifty100 Quality 30', 'Nifty Quality 30': 'Nifty100 Quality 30', 'CNX Dividend Opportunities': 'Nifty Dividend Opportunities 50'}.items()}
for x in 'Auto Bank Energy FMCG IT Media Metal MNC Pharma Realty Commodities Infrastructure PSE'.split() + ['PSU Bank']: RENAME[norm('CNX ' + x)] = 'Nifty ' + x

def index_levels(cache, start=0):
    rows = []
    for f in sorted(glob.glob(cache + '/ix/*.csv')):
        d = int(os.path.basename(f)[:8])
        if d <= start: continue
        for r in csv.DictReader(open(f, errors='replace')):
            r = {k.strip(): (v or '').strip() for k, v in r.items() if k}; n = RENAME.get(norm(r['Index Name']), r['Index Name'])
            g = lambda c: pd.to_numeric(r.get(c, '').replace(',', ''), errors='coerce')
            rows.append((d, norm(n), g('Open Index Value'), g('High Index Value'), g('Low Index Value'), g('Closing Index Value'), g('Change(%)'), g('P/E'), g('P/B'), g('Div Yield')))
    return pd.DataFrame(rows, columns='d k o h l c chg pe pb dy'.split()).drop_duplicates(['d', 'k'])

# ---------- 5. store ----------
def store(name, df, start):
    os.makedirs(HIST, exist_ok=True); y = dt.date.today().year; df = df[df.d > start]
    for key, g in df.groupby(df.d.map(lambda d: str(d // 10000) if start == 0 and d // 10000 < y else f'{d // 10000}-{d // 100 % 100:02d}')):
        p = f'{HIST}/{name}_{key}.csv.gz'
        if os.path.exists(p) and start: g = pd.concat([pd.read_csv(p), g]).drop_duplicates(['d', 'k'] if 'k' in g else ['d'], keep='last')
        with open(p, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as z: z.write(g.to_csv(index=False).encode())

def stored(name):
    fs = sorted(glob.glob(f'{HIST}/{name}_*.csv.gz')); return pd.concat([pd.read_csv(f) for f in fs], ignore_index=True).sort_values('d', kind='stable') if fs else pd.DataFrame()

def _group(k):
    with np.errstate(all='ignore'): return group_rows(k)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--cache', required=True); ap.add_argument('--full', action='store_true'); a = ap.parse_args()
    meta = json.load(open(f'{ROOT}/data/meta.json')); start = 0
    if not a.full:
        m = stored('market')
        if m.empty: raise SystemExit('no stored history: run with --full first')
        start = int(m.d.max())
    elif glob.glob(HIST + '/*'):
        for f in glob.glob(HIST + '/*_*.csv.gz'): os.remove(f)
    df, log = adjust(identity(load(a.cache)), a.cache)
    days, ids, C, H, L, V = matrices(df)
    if not a.full and len(days) < 300: raise SystemExit(f'only {len(days)} sessions cached: averages need 300+')
    X = ffill(C); P = np.vstack([np.full((1, X.shape[1]), np.nan, np.float32), X[:-1]]); traded = ~np.isnan(C) & ~np.isnan(P)
    R = np.where(traded, C / P - 1, np.nan); E = {n: ema(X, n) for n in (20, 50, 100, 200)}; RS = rsi(X)
    hh = pd.DataFrame(H).rolling(252, min_periods=200).max().shift(1).to_numpy(np.float32); ll = pd.DataFrame(L).rolling(252, min_periods=200).min().shift(1).to_numpy(np.float32)
    U = universe(days, X, V)
    first = 252 if a.full else 0; sel = [t for t in range(first, len(days)) if days[t] > start]
    if not sel: print('no new session since', start, '(holiday, or NSE has not posted the file yet)'); return
    def stats(t, M, val=False):
        """Breadth counts of the companies in mask M on session t."""
        r = R[t][M]; ok = ~np.isnan(r); x = X[t][M]; n = int(M.sum()); o = dict(n=n, adv=int((r > 0.00005).sum()), dec=int((r < -0.00005).sum()), unc=int((ok & (np.abs(r) <= 0.00005)).sum()))
        for k in (20, 50, 100, 200): e = E[k][t][M]; v = ~np.isnan(e); o[f'n{k}'] = int(v.sum()); o[f'a{k}'] = int((x[v] > e[v]).sum())
        h, l = hh[t][M], ll[t][M]; o['nh'] = int((H[t][M] >= h).sum()); o['nl'] = int((L[t][M] <= l).sum()); o['n52'] = int((~np.isnan(h)).sum())
        o['h5'] = int((x >= .95 * np.fmax(h, H[t][M])).sum()); o['l5'] = int((x <= 1.05 * np.fmin(l, L[t][M])).sum())
        q = RS[t][M]; o['ob'] = int((q >= 70).sum()); o['os'] = int((q <= 30).sum()); o['ew'] = round(float(np.nanmean(np.clip(r, -.3, .3))) * 100, 3) if ok.any() else np.nan
        if val: v = V[t][M]; o['uv'] = round(float(v[r > 0].sum()) / 1e7, 1); o['dv'] = round(float(v[r < 0].sum()) / 1e7, 1); o['u4'] = int((r >= .04).sum()); o['d4'] = int((r <= -.04).sum()); o['med'] = round(float(np.nanmedian(r)) * 100, 3)
        return o
    rows = []
    for t in sel:
        if U[t].sum() < 500: continue
        o = stats(t, U[t], True); r = R[t]; o.update(d=int(days[t]), aa=int((r > .00005).sum()), ad=int((r < -.00005).sum()), au=int((np.abs(r) <= .00005).sum())); rows.append(o)
    mk = pd.DataFrame(rows)
    # groups: every NSE equity index (today's members), plus NSE sectors and industries (point-in-time universe)
    last_sym = df.sort_values('D').groupby('ID').SYMBOL.last(); col = {s: j for j, s in enumerate(last_sym.reindex(ids))}
    G = {}; label = {}
    for s, v in meta.items():
        if s not in col: continue
        for i in v['idx']: G.setdefault(norm(i), []).append(col[s]); label[norm(i)] = i
        if v['sector']: G.setdefault('S:' + v['sector'], []).append(col[s])
        if v['ind']: G.setdefault('I:' + v['ind'], []).append(col[s])
    alive = ~np.isnan(X); global group_rows
    def group_rows(k):
        mem = np.array(G[k]); mask = np.zeros(X.shape[1], bool); mask[mem] = True; grp = k[:2] in ('S:', 'I:'); out = []
        for t in sel:
            m = mask & (U[t] if grp else alive[t])
            if m.sum() >= 5 and U[t].any(): o = stats(t, m); o.update(d=int(days[t]), k=k); out.append(o)
        return out
    with multiprocessing.get_context('fork').Pool(4) as pool: gr = [o for x in pool.imap(_group, [k for k in G if len(G[k]) >= 5], chunksize=4) for o in x]
    gr = pd.DataFrame(gr)[['d', 'k', 'n', 'adv', 'dec', 'a20', 'n20', 'a50', 'n50', 'a200', 'n200', 'nh', 'nl', 'ob', 'os', 'ew']] if gr else pd.DataFrame()
    ix = index_levels(a.cache, start)
    store('market', mk, start); store('groups', gr, start); store('index', ix, start)
    # ---------- today's stock table ----------
    T = len(days) - 1; back = lambda n: X[max(T - n, 0)]; bi = {'n5': 'NIFTY500'}; rec = []; ret = {k: X[T] / back(n) - 1 for k, n in dict(w=5, m=21, q=63, h=126, n=189, y=252).items()}
    m2 = mk.tail(63) if a.full else stored('market').tail(63); worst = m2.assign(r=m2.adv / (m2.adv + m2.dec)).nsmallest(10, 'r').d.tolist(); wt = [int(np.searchsorted(days, d)) for d in worst]
    mr = np.array([np.nanmean(np.clip(R[t][U[t]], -.3, .3)) for t in wt]); weak = np.nanmean(R[wt] - mr[:, None], 0); nw = (~np.isnan(R[wt])).sum(0); down = np.nanmean(R[wt], 0)
    comp = .4 * ret['q'] + .2 * ret['h'] + .2 * ret['n'] + .2 * ret['y']; part = np.where(np.isnan(comp), .6 * ret['q'] + .4 * ret['m'], comp)
    pool = U[T] & ~np.isnan(part); rk = lambda v: np.where(np.isnan(v), np.nan, np.searchsorted(np.sort(v[pool]), v) / pool.sum() * 100)
    rs = rk(part); rs_m = rk(np.where(True, ret['m'], np.nan)); hi = np.fmax(hh[T], H[T]); lo = np.fmin(ll[T], L[T]); av = np.median(V[T - 20:T + 1], 0) / 1e7; f = lambda x, n=2: None if not np.isfinite(x) else round(float(x), n)
    wk = [T - 5 * i for i in range(51, -1, -1) if T - 5 * i >= 0]; spark = {}
    for s, j in col.items():
        v = meta.get(s)
        if not v or np.isnan(X[T, j]) or np.isnan(C[T, j]): continue
        rec.append([s, v['n'], v['sector'], v['ind'], v['basic'], f(X[T, j]), f(X[T, j] * (v['sh'] or np.nan) / 1e7, 0), v['pe'], *(f(100 * R[T, j]) if k == 'd' else f(100 * ret[k][j], 1) for k in 'dwmqhy'),
                    f(100 * (X[T, j] / hi[j] - 1), 1), f(100 * (X[T, j] / lo[j] - 1), 1), f(RS[T, j], 0), *(None if np.isnan(E[n][T, j]) else f(100 * (X[T, j] / E[n][T, j] - 1), 1) for n in (20, 50, 200)),
                    f(rs[j], 0), f(rs_m[j], 0), f(100 * weak[j]) if nw[j] >= 8 else None, f(100 * down[j]) if nw[j] >= 8 else None, f(av[j], 1), int(U[T, j]), int(H[T, j] >= hh[T, j]), int(L[T, j] <= ll[T, j])])
        if U[T, j]: spark[s] = [f(x, 1 if x and x > 100 else 2) for x in X[wk, j]]
    cols = 's n sec ind bas c mc pe d w m q h y fh fl rsi e20 e50 e200 rs rsm wk wd val u nh nl'.split()
    snap = dict(date=int(days[T]), cols=cols, stocks=rec, weak_days=sorted(worst), spark=spark, spark_dates=[int(days[t]) for t in wk], labels=label, members={k: [last_sym[ids[j]] for j in v] for k, v in G.items() if k[:2] not in ('S:', 'I:')})
    with open(f'{ROOT}/data/latest.json.gz', 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as z: z.write(json.dumps(snap, separators=(',', ':'), ensure_ascii=False).encode())
    pd.DataFrame(log, columns='symbol date factor close_ratio note'.split()).sort_values('date').to_csv(f'{ROOT}/data/adjustment_log.csv', index=False) if a.full else None
    print('sessions', len(days), 'companies', len(ids), 'new market rows', len(mk), 'group rows', len(gr), 'stocks', len(rec), 'latest', days[T]); print(mk.tail(1).to_dict('records'))
if __name__ == '__main__': main()
