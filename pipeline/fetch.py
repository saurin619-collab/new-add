#!/usr/bin/env python3
"""Download raw NSE end-of-day files into a cache folder (idempotent).

  python3 pipeline/fetch.py --cache RAW --start 2011-01-01        # full history
  python3 pipeline/fetch.py --cache RAW --sessions 420            # daily refresh window

Sources (all public NSE / NSE Indices files):
  equity bhavcopy  nsearchives  cm<DD><MON><YYYY>bhav.csv.zip  (before 8 Jul 2024)
                                BhavCopy_NSE_CM_0_0_0_<YYYYMMDD>_F_0000.csv.zip (after)
  index closes     nsearchives  ind_close_all_<DDMMYYYY>.csv   (OHLC, P/E, P/B, yield)
  corporate acts   nseindia.com/api/corporates-corporateActions
  index members    niftyindices.com/IndexConstituent/*.csv
"""
import argparse, datetime as dt, os, subprocess, time
from concurrent.futures import ThreadPoolExecutor
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
A = 'https://nsearchives.nseindia.com/content'

def get(url, path, tries=4):
    """Returns 'ok', 'missing' (404) or 'fail'. Uses curl so the system proxy/CA settings apply."""
    if os.path.exists(path) and os.path.getsize(path) > 200: return 'ok'
    for k in range(tries):
        r = subprocess.run(['curl', '-s', '-L', '-m', '40', '-A', UA, '-o', f'{path}.{os.getpid()}.tmp', '-w', '%{http_code}', url], capture_output=True, text=True)
        if r.stdout == '200':
            os.replace(f'{path}.{os.getpid()}.tmp', path); return 'ok'
        if os.path.exists(f'{path}.{os.getpid()}.tmp'): os.remove(f'{path}.{os.getpid()}.tmp')
        if r.stdout == '404': return 'missing'
        time.sleep(1.5 * (k + 1))
    return 'fail'

def eq_url(d):
    if d >= dt.date(2024, 7, 8): return f'{A}/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip'
    m = f'{d:%b}'.upper()
    return f'{A}/historical/EQUITIES/{d:%Y}/{m}/cm{d:%d}{m}{d:%Y}bhav.csv.zip'

def day(cache, d):
    e = get(eq_url(d), f'{cache}/eq/{d:%Y%m%d}.zip')
    i = get(f'{A}/indices/ind_close_all_{d:%d%m%Y}.csv', f'{cache}/ix/{d:%Y%m%d}.csv') if d >= dt.date(2012, 2, 20) else 'missing'
    return d, e, i

def main():
    p = argparse.ArgumentParser(); p.add_argument('--cache', required=True); p.add_argument('--start')
    p.add_argument('--sessions', type=int, default=420); p.add_argument('--workers', type=int, default=8); a = p.parse_args()
    for s in ('eq', 'ix', 'ca'): os.makedirs(f'{a.cache}/{s}', exist_ok=True)
    today = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=5.5)).date()
    start = dt.date.fromisoformat(a.start) if a.start else today - dt.timedelta(days=int(a.sessions * 1.47))
    days = [start + dt.timedelta(n) for n in range((today - start).days + 1)]
    # NSE holds occasional weekend sessions (Budget days, Muhurat trading), so weekends are tried too
    with ThreadPoolExecutor(a.workers) as ex: res = list(ex.map(lambda d: day(a.cache, d), days))
    ok = [r for r in res if r[1] == 'ok']; bad = [str(r[0]) for r in res if 'fail' in r[1:]]
    print('equity sessions', len(ok), 'latest', ok[-1][0] if ok else None, '| index files', sum(r[2] == 'ok' for r in res), '| failures', bad[:20], len(bad))
    for y in range(start.year, today.year + 1):
        f = f'{a.cache}/ca/{y}.json'
        if y == today.year and os.path.exists(f): os.remove(f)
        print('corporate actions', y, get(f'https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=01-01-{y}&to_date=31-12-{y}', f))
    if bad: raise SystemExit(f'{len(bad)} files failed: rerun to retry')
if __name__ == '__main__': main()
