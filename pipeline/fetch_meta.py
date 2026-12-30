#!/usr/bin/env python3
"""Official NSE classification for every listed equity -> data/meta.json.

Per symbol: name, macro sector / sector / industry / basic industry, shares issued, P/E, index memberships.
Slow-moving data: the full refresh runs monthly; the daily job only looks up symbols it has not seen.

  python3 pipeline/fetch_meta.py --cache RAW [--all]
"""
import argparse, csv, glob, io, json, os, subprocess, tempfile, time, zipfile
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'meta.json')

def curl(url, *extra):
    return subprocess.run(['curl', '-s', '-L', '-m', '25', '-A', UA, *extra, url], capture_output=True).stdout

def main():
    p = argparse.ArgumentParser(); p.add_argument('--cache', required=True); p.add_argument('--all', action='store_true'); a = p.parse_args()
    f = sorted(glob.glob(a.cache + '/eq/*.zip'))[-1]
    z = zipfile.ZipFile(f); rows = csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode()))
    want = {}
    for r in rows:
        s, n = (r['TckrSymb'], r['SctySrs']) if 'TckrSymb' in r else (r['SYMBOL'], r['SERIES'])
        if n in ('EQ', 'BE', 'BZ') and r.get('ISIN', '').startswith('INE'): want[s] = n
    meta = json.load(open(OUT)) if os.path.exists(OUT) else {}
    todo = [s for s in want if a.all or s not in meta]
    ck = tempfile.mktemp()
    curl('https://www.nseindia.com/get-quotes/equity?symbol=RELIANCE', '-c', ck, '-o', '/dev/null')
    def one(s):
        u = f'https://www.nseindia.com/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N&series={want[s]}&symbol={quote(s)}'
        for k in range(3):
            try:
                e = json.loads(curl(u, '-b', ck))['equityResponse'][0]; q, t, m = e['secInfo'], e['tradeInfo'], e['metaData']
                try: pe = round(float(q.get('pdSymbolPe')), 2)
                except (TypeError, ValueError): pe = None
                return s, dict(n=m['companyName'], isin=m['isinCode'], macro=q.get('macro'), sector=q.get('sector'), ind=q.get('industryInfo'),
                               basic=q.get('basicIndustry'), sh=t.get('issuedSize'), ffmc=t.get('ffmc'), pe=pe if pe and pe > 0 else None, idx=q.get('indexList') or [])
            except Exception: time.sleep(1 + 2 * k)
        return s, None
    miss = []
    with ThreadPoolExecutor(5) as ex:
        for i, (s, m) in enumerate(ex.map(one, todo)):
            if m: meta[s] = m
            else: miss.append(s)
            if i % 200 == 199: print(i + 1, len(miss), flush=True); json.dump(meta, open(OUT, 'w'))
    json.dump(meta, open(OUT, 'w'), separators=(',', ':'), ensure_ascii=False)
    print('looked up', len(todo), 'missing', len(miss), miss[:20], 'total', len(meta))
if __name__ == '__main__': main()
