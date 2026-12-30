"""Append the latest FII/DII net cash figures from NSE to data/fii_dii.csv."""
import csv, datetime, json, os, subprocess
P = os.path.join(os.path.dirname(__file__), '..', 'data', 'fii_dii.csv')
r = subprocess.run(['curl', '-sS', '-L', '--proto', '=https', '--compressed', '--fail', '--max-time', '30', '-A', 'Mozilla/5.0', '-H', 'Referer: https://www.nseindia.com/', 'https://www.nseindia.com/api/fiidiiTradeReact'], capture_output=True, text=True, check=True)
d = {}
for x in json.loads(r.stdout):
    day = datetime.datetime.strptime(x['date'], '%d-%b-%Y').date().isoformat()
    d.setdefault(day, {})['dii' if x['category'].startswith('DII') else 'fii'] = round(float(x['netValue']), 2)
rows = {q[0]: q for q in csv.reader(open(P)) if q}; head = rows.pop('date')
for k, v in d.items():
    if len(v) == 2: rows[k] = [k, v['fii'], v['dii']]; print('FII/DII', k, v)
csv.writer(open(P, 'w'), lineterminator='\n').writerows([head] + [rows[k] for k in sorted(rows)])
