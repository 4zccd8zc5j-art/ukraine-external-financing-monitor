#!/usr/bin/env python3
"""Daily data refresh for the Ukraine External Financing Monitor.

Pulls every series from the National Bank of Ukraine (NBU) open data API,
applies the transformations described in the README, and writes:

  docs/data/data.json                         everything the page draws
  docs/data/ukraine_monthly_indicators.csv    tidy monthly file for download
  docs/data/ukraine_daily_exchange_rate.csv   daily official UAH/USD rate
  docs/data/two_wars_comparison.csv           2014 war vs 2022 war, by month
  docs/data/refresh_log.csv                   one row per refresh attempt

Standard library only. If anything fails, the existing data files are left
untouched, a "failed" row is added to the log, and the script exits 1.
"""
import csv
import datetime as dt
import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "data")
STAT = "https://bank.gov.ua/NBUStatService/v1/statdirectory"
FX_URL = ("https://bank.gov.ua/NBU_Exchange/exchange_site?start={start}&end={end}"
          "&valcode=usd&sort=exchangedate&order=asc&json")
USER_AGENT = ("ukraine-external-financing-monitor (class project; "
              "github.com/4zccd8zc5j-art/ukraine-external-financing-monitor)")

HISTORY_START = "2010-01"      # daily exchange rate history starts here (covers both wars)
MONTHLY_CSV_START = "2010-01"  # first month of the monthly balance of payments feed
DASHBOARD_START = "2019-01"    # section 1 sample period
WARS = {"w2014": {"label": "2014 war", "start": "2014-02", "horizon": 60},
        "w2022": {"label": "2022 war", "start": "2022-02", "horizon": None}}
EVENTS = [
    {"date": "2022-02-24", "label": "Full-scale invasion", "short": "Invasion"},
    {"date": "2022-07-21", "label": "Devaluation to 36.57", "short": "Devaluation"},
    {"date": "2023-10-03", "label": "Managed flexibility", "short": "Managed float"},
]
MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
               "August", "September", "October", "November", "December"]

# Balance of payments lines (monthly, USD millions, analytical presentation).
BOP_IDS = {
    "G_S": "Goods and services balance",
    "Pr_income": "Primary income balance",
    "Sec_income_GG": "Secondary income, general government (transfers to the government)",
    "Sec_income_FNC": "Secondary income, private sectors",
    "Cap_acc": "Capital account balance",
    "Gov_an_sec": "Financial account, government (negative = net borrowing from abroad)",
    "PS_an_sec": "Financial account, private sector incl. errors and omissions",
    "Rez_Loans_IMF_L_an": "Credit and loans with the IMF (net)",
    "SDR": "IMF special drawing rights allocation (only August 2021 is non-zero)",
    "RA": "Reserve assets (change, balance of payments basis)",
}


# ---------------------------------------------------------------- helpers

def fetch(url, tries=4):
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            began = time.time()
            with urllib.request.urlopen(req, timeout=(20, 40, 60, 90)[attempt]) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            print("  pulled %-70s %5.1fs" % (url.split("bank.gov.ua")[1][:70], time.time() - began), flush=True)
            return payload
        except Exception as exc:  # retry on any network or parse error
            last = exc
            print("  retrying after attempt %d failed: %s" % (attempt + 1, exc), flush=True)
            time.sleep(3 * (attempt + 1))
    raise RuntimeError("request failed after %d tries: %s (%s)" % (tries, url, last))


def month_add(month, k):
    y, m = int(month[:4]), int(month[5:7])
    n = y * 12 + (m - 1) + k
    return "%04d-%02d" % (n // 12, n % 12 + 1)


def month_range(first, last):
    out, cur = [], first
    while cur <= last:
        out.append(cur)
        cur = month_add(cur, 1)
    return out


def ref_month(feed_date):
    """The feed stamps monthly data with the first day of the FOLLOWING month
    (for example 20261101 is October 2026). Return the month the data refers to."""
    if len(feed_date) != 8 or feed_date[6:] != "01":
        raise ValueError("unexpected monthly date stamp: %r" % feed_date)
    return month_add(feed_date[:4] + "-" + feed_date[4:6], -1)


def month_label(month):
    return "%s %s" % (MONTH_NAMES[int(month[5:7]) - 1], month[:4])


def month_end(month):
    first_next = dt.date(int(month_add(month, 1)[:4]), int(month_add(month, 1)[5:7]), 1)
    return (first_next - dt.timedelta(days=1)).isoformat()


def bn(value_mn, digits=1):
    return round(value_mn / 1000.0, digits)


def money(value_mn):
    """USD millions -> '$4.2B' style text (always positive; sign handled by caller)."""
    return "$%.1fB" % (abs(value_mn) / 1000.0)


# ---------------------------------------------------------------- pulls

def pull_fx(today):
    rows = fetch(FX_URL.format(start=HISTORY_START.replace("-", "") + "01",
                               end=today.strftime("%Y%m%d")))
    daily = {}
    for r in rows:
        d = r["exchangedate"]
        iso = "%s-%s-%s" % (d[6:10], d[3:5], d[0:2])
        daily[iso] = float(r["rate_per_unit"])
    if len(daily) < 4000:
        raise RuntimeError("exchange rate history too short: %d rows" % len(daily))
    return dict(sorted(daily.items()))


def pull_reserves():
    rows = fetch(STAT + "/res?json")
    out = {}
    for r in rows:
        if r.get("id_api") == "RES_OffReserveAssets":
            out[ref_month(r["dt"])] = float(r["value"])
    return dict(sorted(out.items()))


def pull_key_rate():
    rows = fetch(STAT + "/key?json")
    daily = {}
    for r in rows:
        if r.get("id_api") == "KEY_PolicyRate":
            d = r["dt"]
            daily["%s-%s-%s" % (d[:4], d[4:6], d[6:8])] = float(r["value"])
    return dict(sorted(daily.items()))


def pull_cpi():
    rows = fetch(STAT + "/inflation?period=m&id_api=prices_price_cpi_"
                        "&mcrd081=Total&tzep=PCCM_&json")
    out = {}
    for r in rows:
        if (r.get("id_api") == "prices_price_cpi_" and r.get("mcrd081") == "Total"
                and r.get("ku") is None and r.get("tzep") == "PCCM_"):
            m = ref_month(r["dt"])
            if m in out and out[m] != float(r["value"]):
                raise RuntimeError("conflicting CPI rows for %s" % m)
            out[m] = float(r["value"])
    return dict(sorted(out.items()))


def pull_bop(id_api):
    rows = fetch(STAT + "/balanceofpayments?period=m&id_api=%s&json" % id_api)
    out = {}
    for r in rows:
        if r.get("id_api") != id_api or r.get("tzep") != "D021USD_7":
            continue
        if r.get("freq") != "M" or r.get("s181") not in (None, "0"):
            continue
        if r.get("t023") not in ("total", "#"):
            continue
        m = ref_month(r["dt"])
        if m in out and out[m] != float(r["value"]):
            raise RuntimeError("conflicting rows for %s in %s" % (id_api, m))
        out[m] = float(r["value"])
    if not out:
        raise RuntimeError("no rows for balance of payments line %s" % id_api)
    return dict(sorted(out.items()))


# ---------------------------------------------------------------- build

def build(today):
    fx = pull_fx(today)
    reserves = pull_reserves()
    key_daily = pull_key_rate()
    cpi = pull_cpi()
    bop = {k: pull_bop(k) for k in BOP_IDS}

    # monthly views of the daily series
    fx_eom, fx_sum, fx_n = {}, {}, {}
    for d, v in fx.items():
        m = d[:7]
        fx_eom[m] = v
        fx_sum[m] = fx_sum.get(m, 0.0) + v
        fx_n[m] = fx_n.get(m, 0) + 1
    fx_avg = {m: fx_sum[m] / fx_n[m] for m in fx_sum}
    key_eom = {}
    for d, v in key_daily.items():
        key_eom[d[:7]] = v
    current_month = today.strftime("%Y-%m")

    # derived balance of payments indicators (USD millions)
    bop_months = sorted(set.intersection(*[set(v) for v in bop.values()]))
    official, private, identity_gap, imf = {}, {}, {}, {}
    for m in bop_months:
        # IMF money = net loans plus the one-off SDR allocation of August 2021
        imf[m] = bop["Rez_Loans_IMF_L_an"][m] + bop["SDR"][m]
        official[m] = bop["Sec_income_GG"][m] - bop["Gov_an_sec"][m] + imf[m]
        private[m] = (bop["Pr_income"][m] + bop["Sec_income_FNC"][m] + bop["Cap_acc"][m]
                      - bop["PS_an_sec"][m])
        identity_gap[m] = bop["G_S"][m] + official[m] + private[m] - bop["RA"][m]
    worst = max(abs(identity_gap[m]) for m in bop_months if m >= DASHBOARD_START)
    if worst > 5:
        raise RuntimeError("reserve accounting no longer adds up (largest gap %.0f USD mn); "
                           "the feed's structure may have changed" % worst)

    latest = {
        "fx": max(fx), "reserves": max(reserves), "bop": bop_months[-1],
        "cpi": max(cpi), "key_rate": max(key_daily),
    }
    if (today - dt.date.fromisoformat(latest["fx"])).days > 10:
        raise RuntimeError("exchange rate feed is stale: latest %s" % latest["fx"])

    # ---- section 1 arrays (2019 onward)
    months = month_range(DASHBOARD_START, max(latest["reserves"], latest["bop"], latest["cpi"]))
    def col(src, scale=1.0, digits=3):
        return [None if src.get(m) is None else round(src[m] * scale, digits) for m in months]
    monthly = {
        "months": months,
        "reserves_bn": col(reserves, 0.001),
        "trade_bn": col(bop["G_S"], 0.001),
        "official_bn": col(official, 0.001),
        "official_transfers_bn": col(bop["Sec_income_GG"], 0.001),
        "official_borrowing_bn": [None if bop["Gov_an_sec"].get(m) is None
                                  else round(-bop["Gov_an_sec"][m] / 1000.0, 3) for m in months],
        "official_imf_bn": col(imf, 0.001),
        "private_bn": col(private, 0.001),
        "reserve_change_bn": col(bop["RA"], 0.001),
        "cpi_yoy": col(cpi, 1.0, 1),
    }
    fx_daily = [[d, v] for d, v in fx.items() if d >= DASHBOARD_START + "-01"]
    key_steps, prev = [], None
    for d, v in key_daily.items():
        if d < DASHBOARD_START + "-01":
            prev = v
            continue
        if not key_steps:
            key_steps.append([DASHBOARD_START + "-01", prev if prev is not None else v])
        if v != key_steps[-1][1]:
            key_steps.append([d, v])
    key_steps.append([latest["key_rate"], key_daily[latest["key_rate"]]])

    # ---- headline numbers
    last12 = bop_months[-12:]
    s = lambda src: sum(src[m] for m in last12)
    trade12, official12, private12, change12 = s(bop["G_S"]), s(official), s(private), s(bop["RA"])
    avg_gap = -trade12 / 12.0
    res_latest = reserves[latest["reserves"]]
    runway = res_latest / avg_gap if avg_gap > 0 else None
    lm = bop_months[-1]
    change = bop["RA"][lm]
    summary = ("In %s, Ukraine's goods and services gap was %s. Official money coming in was %s "
               "and private money flows %s %s, so reserves %s by %s on a balance of payments basis."
               % (month_label(lm), money(bop["G_S"][lm]), money(official[lm]),
                  "added" if private[lm] >= 0 else "took out", money(private[lm]),
                  "rose" if change >= 0 else "fell", money(change)))
    kpis = {
        "window": "%s to %s" % (month_label(last12[0]), month_label(last12[-1])),
        "trade12_bn": bn(trade12), "official12_bn": bn(official12),
        "private12_bn": bn(private12), "change12_bn": bn(change12),
        "official_share_of_gap_pct": round(100.0 * official12 / -trade12, 0) if trade12 < 0 else None,
        "reserves_bn": bn(res_latest), "reserves_month": latest["reserves"],
        "avg_monthly_gap_bn": bn(avg_gap, 2),
        "runway_months": None if runway is None else round(runway, 1),
        "fx_latest": fx[latest["fx"]], "fx_date": latest["fx"],
        "key_rate": key_daily[latest["key_rate"]],
        "cpi_yoy": cpi[latest["cpi"]], "cpi_month": latest["cpi"],
        "summary": summary, "summary_month": lm,
    }

    # ---- section 2: the two wars, lined up by months since each started
    wars = {}
    for key, w in WARS.items():
        base = month_add(w["start"], -1)
        last_k = w["horizon"]
        if last_k is None:
            last_k = (int(current_month[:4]) * 12 + int(current_month[5:7])
                      - int(w["start"][:4]) * 12 - int(w["start"][5:7]))
        ks = list(range(-1, last_k + 1))
        ms = [month_add(w["start"], k) for k in ks]
        def idx(src, complete_only=False):
            out = []
            for m in ms:
                if src.get(m) is None or (complete_only and m == current_month):
                    out.append(None)
                else:
                    out.append(round(100.0 * src[m] / src[base], 1))
            return out
        def lvl(src, complete_only=False):
            return [None if (src.get(m) is None or (complete_only and m == current_month))
                    else round(src[m], 2) for m in ms]
        wars[key] = {
            "label": w["label"], "start": w["start"], "base_month": base,
            "k": ks, "months": ms,
            "fx_index": idx(fx_eom, True), "fx_level": lvl(fx_eom, True),
            "reserves_index": idx(reserves), "reserves_bn": [None if v is None else round(v / 1000.0, 2)
                                                             for v in lvl(reserves)],
            "cpi_yoy": lvl(cpi), "key_rate": lvl(key_eom, True),
        }

    series_info = build_series_info(latest, fx, reserves, bop, official, private, cpi, key_daily)

    # ---- CSV tables
    csv_months = month_range(MONTHLY_CSV_START, months[-1])
    monthly_rows = []
    for m in csv_months:
        complete = m != current_month
        monthly_rows.append({
            "month": m,
            "uah_per_usd_month_end": round(fx_eom[m], 4) if (m in fx_eom and complete) else "",
            "uah_per_usd_month_average": round(fx_avg[m], 4) if (m in fx_avg and complete) else "",
            "official_reserves_usd_mn": reserves.get(m, ""),
            "goods_services_balance_usd_mn": bop["G_S"].get(m, ""),
            "transfers_to_government_usd_mn": bop["Sec_income_GG"].get(m, ""),
            "government_net_borrowing_usd_mn": -bop["Gov_an_sec"][m] if m in bop["Gov_an_sec"] else "",
            "imf_loans_net_usd_mn": imf.get(m, ""),
            "official_money_in_usd_mn": official.get(m, ""),
            "private_money_flows_usd_mn": private.get(m, ""),
            "change_in_reserves_bop_usd_mn": bop["RA"].get(m, ""),
            "cpi_inflation_yoy_pct": cpi.get(m, ""),
            "nbu_key_policy_rate_month_end_pct": key_eom[m] if (m in key_eom and complete) else "",
        })
    war_rows = []
    for key, w in wars.items():
        for i, k in enumerate(w["k"]):
            war_rows.append({
                "war": w["label"], "months_since_start": k, "calendar_month": w["months"][i],
                "uah_per_usd_month_end": w["fx_level"][i] if w["fx_level"][i] is not None else "",
                "uah_per_usd_index_prewar_100": w["fx_index"][i] if w["fx_index"][i] is not None else "",
                "official_reserves_usd_bn": w["reserves_bn"][i] if w["reserves_bn"][i] is not None else "",
                "official_reserves_index_prewar_100": w["reserves_index"][i] if w["reserves_index"][i] is not None else "",
                "cpi_inflation_yoy_pct": w["cpi_yoy"][i] if w["cpi_yoy"][i] is not None else "",
                "nbu_key_policy_rate_month_end_pct": w["key_rate"][i] if w["key_rate"][i] is not None else "",
            })

    data = {
        "series": series_info, "kpis": kpis, "events": EVENTS,
        "sample_start": DASHBOARD_START, "monthly": monthly, "fx_daily": fx_daily,
        "key_steps": key_steps, "wars": wars,
        "accounting_check_max_gap_usd_mn": round(worst, 1),
    }
    tables = {
        "ukraine_monthly_indicators.csv": monthly_rows,
        "ukraine_daily_exchange_rate.csv": [{"date": d, "uah_per_usd_official": v} for d, v in fx.items()],
        "two_wars_comparison.csv": war_rows,
    }
    return data, tables, latest


def build_series_info(latest, fx, reserves, bop, official, private, cpi, key_daily):
    nbu, sssu = "National Bank of Ukraine", "State Statistics Service of Ukraine"
    bop_note = ("Monthly balance of payments, analytical presentation. Monthly figures are "
                "preliminary and are revised when quarterly data come out.")
    lb = latest["bop"]
    return {
        "fx": {
            "label": "Hryvnia exchange rate", "units": "Hryvnia per US dollar (UAH per USD)",
            "frequency": "Daily", "publisher": nbu, "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/markets/exchangerates",
            "latest_obs": latest["fx"], "latest_value": fx[latest["fx"]],
            "transformation": "None. Official NBU rate as published. Quoted as hryvnia per one US "
                              "dollar, so a higher number means a weaker hryvnia.",
        },
        "reserves": {
            "label": "Official reserves", "units": "USD billions, end of month",
            "frequency": "Monthly", "publisher": nbu, "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/markets/international-reserves-allinfo",
            "latest_obs": latest["reserves"], "latest_value": bn(reserves[latest["reserves"]], 2),
            "transformation": "Converted from USD millions to billions. The feed stamps each month "
                              "with the first day of the next month; relabelled to the month the "
                              "figure refers to.",
        },
        "trade": {
            "label": "Goods and services balance", "units": "USD billions per month",
            "frequency": "Monthly", "publisher": nbu, "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/statistic/sector-external",
            "latest_obs": lb, "latest_value": bn(bop["G_S"][lb], 2),
            "transformation": "Converted from USD millions to billions. Negative = imports exceed "
                              "exports (the trade gap). " + bop_note,
        },
        "official": {
            "label": "Official money coming in", "units": "USD billions per month",
            "frequency": "Monthly", "publisher": nbu, "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/statistic/sector-external",
            "latest_obs": lb, "latest_value": bn(official[lb], 2),
            "transformation": "Sum of three balance of payments lines: transfers to the government "
                              "(secondary income, general government), plus the government's net "
                              "borrowing from abroad (financial account, government line, sign "
                              "reversed), plus net IMF loans (including the one-off IMF "
                              "special drawing rights allocation of August 2021). " + bop_note,
        },
        "private": {
            "label": "Private money flows", "units": "USD billions per month",
            "frequency": "Monthly", "publisher": nbu, "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/statistic/sector-external",
            "latest_obs": lb, "latest_value": bn(private[lb], 2),
            "transformation": "Everything in the balance of payments that is neither trade nor "
                              "official money: primary income, private transfers and the capital "
                              "account, minus the private sector's financial account (which "
                              "includes errors and omissions). Positive = money coming in. "
                              + bop_note,
        },
        "key_rate": {
            "label": "NBU key policy rate", "units": "Percent per year",
            "frequency": "Daily (changes at policy meetings)", "publisher": nbu,
            "via": "NBU open data API",
            "source_url": "https://bank.gov.ua/en/monetary/archive-rish",
            "latest_obs": latest["key_rate"], "latest_value": key_daily[latest["key_rate"]],
            "transformation": "None. Drawn as a step line that changes on the day a new rate takes "
                              "effect.",
        },
        "cpi": {
            "label": "CPI inflation", "units": "Percent change from the same month a year earlier",
            "frequency": "Monthly", "publisher": sssu, "via": "NBU open data API",
            "source_url": "https://stat.gov.ua/en",
            "latest_obs": latest["cpi"], "latest_value": cpi[latest["cpi"]],
            "transformation": "Year-over-year growth rate as published (consumer price index, "
                              "all items). Relabelled to the month the figure refers to.",
        },
    }


# ---------------------------------------------------------------- output

LOG_FIELDS = ["refresh_utc", "status", "trigger", "run_id", "exchange_rate_latest",
              "reserves_latest", "balance_of_payments_latest", "inflation_latest",
              "key_rate_latest", "new_data", "seconds", "message"]


def write_csv(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def append_log(row):
    path = os.path.join(OUT, "refresh_log.csv")
    new = not os.path.exists(path)
    with open(path, "a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=LOG_FIELDS)
        if new:
            w.writeheader()
        w.writerow(row)


def main():
    os.makedirs(OUT, exist_ok=True)
    started = time.time()
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    trigger = os.environ.get("GITHUB_EVENT_NAME", "local")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    run_url = ""
    if run_id and os.environ.get("GITHUB_REPOSITORY"):
        run_url = "%s/%s/actions/runs/%s" % (os.environ.get("GITHUB_SERVER_URL", "https://github.com"),
                                             os.environ["GITHUB_REPOSITORY"], run_id)
    base_row = {"refresh_utc": stamp, "trigger": trigger, "run_id": run_id}
    data_path = os.path.join(OUT, "data.json")
    try:
        data, tables, latest = build(now.date())
        previous = {}
        if os.path.exists(data_path):
            with open(data_path, encoding="utf-8") as f:
                previous = {k: v.get("latest_obs") for k, v in json.load(f).get("series", {}).items()}
        changed = ["%s to %s" % (info["label"], info["latest_obs"])
                   for key, info in data["series"].items()
                   if previous and previous.get(key) != info["latest_obs"]]
        new_data = "; ".join(changed) if changed else ("first run" if not previous else "no new data")
        data["meta"] = {"last_successful_refresh_utc": stamp, "trigger": trigger,
                        "run_id": run_id, "run_url": run_url, "new_data": new_data}
        for name, rows in tables.items():
            write_csv(os.path.join(OUT, name), rows)
        with open(data_path, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
        append_log(dict(base_row, status="success",
                        exchange_rate_latest=latest["fx"], reserves_latest=latest["reserves"],
                        balance_of_payments_latest=latest["bop"], inflation_latest=latest["cpi"],
                        key_rate_latest=latest["key_rate"], new_data=new_data,
                        seconds=round(time.time() - started, 1), message="all series retrieved"))
        print("REFRESH OK", stamp, "| trigger:", trigger, "| new data:", new_data)
        for key, info in data["series"].items():
            print("  %-28s latest %-10s value %s" % (info["label"], info["latest_obs"], info["latest_value"]))
        return 0
    except Exception as exc:
        traceback.print_exc()
        append_log(dict(base_row, status="failed", seconds=round(time.time() - started, 1),
                        message=str(exc)[:300]))
        print("REFRESH FAILED", stamp, "|", exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())
