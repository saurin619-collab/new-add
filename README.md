# India breadth desk

A daily market-breadth app for Indian stocks, built from NSE files back to 2012.

- `app/` is the page (plain HTML and JavaScript). `app/data/` is generated and not committed.
- `data/hist/` is the stored history: market, group and index rows per day.
- `data/meta.json` holds NSE's sector, industry and index labels. `data/fii_dii.csv` holds institutional flows.
- `data/reasons.json` holds news reasons, each with its source. Only add what a named report says.
- `data/adjustment_log.csv` lists price gaps the build adjusted on its own judgement, or left alone.

## Evening update

    pip install pandas numpy
    python3 pipeline/daily.py --cache /tmp/nse     # downloads about 560 sessions, appends new days, rebuilds app/data
    python3 -m http.server -d app 8000             # look at it

## Full rebuild (needs every session since 2011)

    python3 pipeline/fetch.py --cache /tmp/nse --start 2011-01-01
    python3 pipeline/build.py --cache /tmp/nse --full && python3 pipeline/export.py

Tests: `python3 pipeline/test_build.py`

Known limits: index and industry history uses today's members, rights issues are not adjusted, and NSE's P/E
moved from standalone to consolidated earnings on 31 March 2021. Study material, not investment advice.
