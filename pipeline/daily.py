"""One command for the evening update: python3 pipeline/daily.py --cache DIR
Downloads the recent sessions NSE publishes, appends new days to data/hist and rebuilds app/data."""
import argparse, os, subprocess, sys
a = argparse.ArgumentParser(); a.add_argument('--cache', required=True); a.add_argument('--sessions', default='560'); a = a.parse_args(); H = os.path.dirname(os.path.abspath(__file__))
def run(name, *args, soft=False):
    r = subprocess.run([sys.executable, '-I', os.path.join(H, name), *args])
    if r.returncode and not soft: sys.exit(f'{name} failed; nothing further was changed')
    if r.returncode: print(f'WARNING: {name} failed; continuing with the figures already stored')
os.makedirs(a.cache, exist_ok=True)
run('fetch.py', '--cache', a.cache, '--sessions', a.sessions)
run('fetch_meta.py', '--cache', a.cache, soft=True)
run('fii.py', soft=True)
run('build.py', '--cache', a.cache)
run('export.py')
