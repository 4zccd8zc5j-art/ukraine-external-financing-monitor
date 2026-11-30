# Ukraine External Financing Monitor

**Live dashboard:** https://4zccd8zc5j-art.github.io/ukraine-external-financing-monitor/

**The question:** who is paying for Ukraine's trade gap, and how long would reserves last if that money slowed down?

Ukraine imports far more than it exports, yet its foreign exchange reserves have held up through the war. This dashboard follows the money that fills the gap, month by month, using the National Bank of Ukraine's own data. It refreshes itself every day.

## What it shows

**Section 1, January 2019 to the latest data**

1. Hryvnia per US dollar, official rate, daily, with the February 2022 invasion, the July 2022 devaluation and the October 2023 move to managed flexibility marked.
2. Official reserves, monthly.
3. The goods and services balance (the trade gap), monthly.
4. Official money coming in each month against the trade gap.
5. What moved reserves each month: the trade gap, official money in and private money flows.
6. The NBU key policy rate against CPI inflation.

Plus one number: how many months reserves would last at the recent trade gap if the official money stopped.

**Section 2** compares the 2014 war with the 2022 war on the same indicators, lined up by months since each one started.

## Indicators and sources

Everything is retrieved from the [NBU open data API](https://bank.gov.ua/en/open-data/api-dev). Each series is labelled with the institution that originally publishes it.

| Indicator | Units | Frequency | Original publisher | Transformation |
|---|---|---|---|---|
| Hryvnia exchange rate | UAH per USD | Daily | National Bank of Ukraine | None. Up means a weaker hryvnia. |
| Official reserves | USD billions, end of month | Monthly | National Bank of Ukraine | Millions to billions. |
| Goods and services balance | USD billions per month | Monthly | National Bank of Ukraine | Millions to billions. |
| Official money coming in | USD billions per month | Monthly | National Bank of Ukraine | Sum of three balance of payments lines (below). |
| Private money flows | USD billions per month | Monthly | National Bank of Ukraine | Sum of four balance of payments lines (below). |
| NBU key policy rate | Percent per year | Daily | National Bank of Ukraine | None. |
| CPI inflation | Percent, year over year | Monthly | State Statistics Service of Ukraine | Year-over-year growth rate as published. |

### The accounting

All flows come from the monthly balance of payments (analytical presentation, USD millions). For every month:

```
change in reserves = trade gap + official money in + private money flows
```

- **Trade gap** = goods and services balance (`G_S`).
- **Official money in** = transfers to the government (`Sec_income_GG`) + the government's net borrowing from abroad (`Gov_an_sec`, sign reversed) + net IMF loans (`Rez_Loans_IMF_L_an`, plus the one-off August 2021 SDR allocation, `SDR`).
- **Private money flows** = primary income (`Pr_income`) + private transfers (`Sec_income_FNC`) + the capital account (`Cap_acc`) − the private sector's financial account including errors and omissions (`PS_an_sec`).
- **Change in reserves** = reserve assets in the balance of payments (`RA`).

The refresh job checks this identity for every month since 2019 and fails if it is off by more than USD 5 million, which would mean the feed's structure changed.

### Other transformations

- **Month labels.** The feed stamps monthly figures with the first day of the following month (for example `20261101` is October 2026). The dashboard relabels each figure to the month it describes.
- **Months of reserves.** Latest reserves divided by the average monthly goods and services gap over the last 12 months. A what-if with official money and private flows set to zero, not a forecast.
- **Two-wars indexes.** The exchange rate and reserves are rebased so the month before each war equals 100 (January 2014 and January 2022). Inflation and the policy rate are not rebased.

## How the refresh works

`.github/workflows/refresh.yml` runs on GitHub's servers every day at 16:37 UTC, and again at 19:37 and 22:37 in case GitHub skips a run. It can also be started by hand. Each run:

1. runs `scripts/refresh.py`, which pulls every series again from the NBU;
2. checks the accounting identity and that the exchange rate is not stale;
3. rewrites `docs/data/data.json` and the CSV files;
4. adds a row to `docs/data/refresh_log.csv` (time, result, what started it, the latest observation in each series, and whether anything new arrived);
5. republishes the page (a second job, which tries twice if GitHub's page service is slow to see the new files).

If a pull fails, the data files are left as they were, the failure is logged, and the page keeps showing the last good data. The page shows the time of the last successful refresh separately from each series' latest observation date.

To run it yourself: `python3 scripts/refresh.py` (Python 3.9 or later, standard library only), then serve the `docs` folder with any static web server.

## Files

- `scripts/refresh.py` — the data job.
- `docs/index.html`, `docs/assets/` — the page. Charts are drawn in plain SVG with no outside libraries.
- `docs/data/ukraine_monthly_indicators.csv` — one row per month from January 2010.
- `docs/data/ukraine_daily_exchange_rate.csv` — the official rate for every day from January 2010.
- `docs/data/two_wars_comparison.csv` — the Section 2 comparison.
- `docs/data/refresh_log.csv` — every refresh attempt.
- `docs/data/source_checks.json` — one observation per series checked by hand against the original publisher's website.

## What this does not show

The dashboard describes how the numbers moved together. It does not show that official money caused the hryvnia or reserves to hold. Capital controls, interest rates, central bank intervention and export receipts all matter and are not separated here. Monthly balance of payments figures are preliminary and get revised. The change in reserves in the balance of payments leaves out valuation changes, so it differs from the change in the reserve stock. Wartime statistics exclude some occupied territories.

Built with an AI coding agent (Claude Code) as a class project for an international finance course.
