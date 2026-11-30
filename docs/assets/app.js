/* Ukraine External Financing Monitor — page logic. No dependencies. */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var REPO = "https://github.com/4zccd8zc5j-art/ukraine-external-financing-monitor";
  var SCHEDULE_TEXT = "every day at 16:37 UTC, and again at 19:37 and 22:37 in case GitHub skips a run";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTH_MS = 30.4375 * 864e5;
  var C = {
    official: "var(--official)", trade: "var(--trade)", priv: "var(--private)",
    inflation: "var(--inflation)", ink: "var(--ink-series)",
    w2022: "var(--war-2022)", w2014: "var(--war-2014)"
  };

  // ------------------------------------------------------------ small helpers
  function $(id) { return document.getElementById(id); }
  function h(tag, attrs) {
    var e = document.createElement(tag), i, k;
    if (attrs) for (k in attrs) {
      if (k === "class") e.className = attrs[k];
      else if (k === "text") e.textContent = attrs[k];
      else if (k === "style") e.style.cssText = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    for (i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid == null) continue;
      e.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
    }
    return e;
  }
  function sv(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag), k;
    for (k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function fmtMonth(m) { return MON[+m.slice(5, 7) - 1] + " " + m.slice(0, 4); }
  function fmtDate(d) { return MON[+d.slice(5, 7) - 1] + " " + (+d.slice(8, 10)) + ", " + d.slice(0, 4); }
  function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function money(v, signed) {
    if (v == null) return "n/a";
    return (v < 0 ? "−" : (signed ? "+" : "")) + "$" + Math.abs(v).toFixed(1) + "B";
  }
  function pct(v) { return v == null ? "n/a" : v.toFixed(1) + "%"; }
  function tickMoney(v) {
    if (v === 0) return "$0";
    var a = Math.abs(v);
    return (v < 0 ? "\u2212" : "") + "$" + (a % 1 === 0 ? a.toFixed(0) : a.toFixed(1)) + "B";
  }
  function tMid(m) { return Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 15); }
  function tEnd(m) { return Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0); }
  function tDay(d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); }
  function niceTicks(lo, hi, count) {
    if (!(hi > lo)) { hi = lo + 1; }
    var step0 = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log(step0) / Math.LN10));
    var norm = step0 / mag, step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    var a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step, t = [], v;
    for (v = a; v <= b + step * 1e-6; v += step) t.push(+v.toFixed(8));
    return t;
  }
  function parseCsv(text) {
    var rows = [], row = [], cur = "", q = false, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
      } else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    var head = rows.shift() || [];
    return rows.map(function (r) { var o = {}; head.forEach(function (k, j) { o[k] = r[j] || ""; }); return o; });
  }
  function key(color, kind) {
    return h("span", { class: kind === "line" ? "linekey" : "swatch",
      style: kind === "line" ? "border-top-color:" + color : "background:" + color });
  }
  function buildTable(table, cols, rows) {
    table.textContent = "";
    var thead = h("thead"), tr = h("tr");
    cols.forEach(function (c) { tr.appendChild(h("th", { class: c.num ? "num" : "", scope: "col", text: c.label })); });
    thead.appendChild(tr); table.appendChild(thead);
    var tbody = h("tbody");
    rows.forEach(function (r) {
      var row = h("tr");
      r.forEach(function (cell, j) {
        var td = h("td", { class: cols[j].num ? "num" : "" });
        if (cell && cell.nodeType) td.appendChild(cell); else td.textContent = cell == null ? "" : String(cell);
        row.appendChild(td);
      });
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
  }

  // ------------------------------------------------------------ chart engine
  var charts = [];
  function Chart(host, cfg) {
    var plot = h("div", { class: "plot" });
    var tip = h("div", { class: "tooltip" });
    host.appendChild(plot);
    var state = { idx: -1 };

    function valueAt(sr, x) {
      if (sr.kind === "step") {
        var v = null, i;
        for (i = 0; i < sr.pts.length; i++) { if (sr.pts[i][0] <= x) v = sr.pts[i][1]; else break; }
        return v;
      }
      var hit = sr._map.get(x);
      return hit === undefined ? null : hit;
    }

    function draw() {
      plot.textContent = "";
      var W = Math.max(260, Math.floor(plot.clientWidth)), H = cfg.height || 260;
      var hasEnd = cfg.series.some(function (s) { return s.endLabel; });
      var m = { l: 46, r: hasEnd ? 62 : 14, t: cfg.events ? 28 : 12, b: cfg.x.title ? 44 : 26 };
      var pw = W - m.l - m.r, ph = H - m.t - m.b;
      var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, height: H, role: "img", tabindex: "0",
        "aria-label": cfg.aria || "" });
      plot.appendChild(svg); plot.appendChild(tip);

      // ---- domains
      var lo = Infinity, hi = -Infinity;
      var stacks = cfg.series.filter(function (s) { return s.kind === "stack"; });
      if (stacks.length) {
        stacks[0].pts.forEach(function (_, i) {
          var p = 0, q = 0;
          stacks.forEach(function (st) { var v = st.pts[i][1]; if (v == null) return; if (v >= 0) p += v; else q += v; });
          hi = Math.max(hi, p); lo = Math.min(lo, q);
        });
      }
      cfg.series.forEach(function (s) {
        s._map = new Map(s.pts);
        if (s.kind === "stack") return;
        s.pts.forEach(function (p) {
          if (p[1] == null || p[0] < cfg.x.min || p[0] > cfg.x.max) return;
          lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]);
        });
      });
      if (cfg.y.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      var ticks = niceTicks(lo, hi, ph < 170 ? 4 : 5);
      lo = ticks[0]; hi = ticks[ticks.length - 1];
      function X(v) { return m.l + (v - cfg.x.min) / (cfg.x.max - cfg.x.min) * pw; }
      function Y(v) { return m.t + (hi - v) / (hi - lo) * ph; }

      // ---- grid and axes
      ticks.forEach(function (t) {
        sv("line", { x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t), stroke: (t === 0 && lo < 0) ? "var(--axis)" : "var(--grid)", "stroke-width": 1 }, svg);
        sv("text", { x: m.l - 8, y: Y(t) + 4, "text-anchor": "end" }, svg).textContent = cfg.y.fmt(t);
      });
      sv("line", { x1: m.l, x2: m.l + pw, y1: m.t + ph, y2: m.t + ph, stroke: "var(--axis)", "stroke-width": 1 }, svg);
      if (cfg.x.kind === "time") {
        var y0 = new Date(cfg.x.min).getUTCFullYear(), y1 = new Date(cfg.x.max).getUTCFullYear();
        var every = (pw / (y1 - y0 + 1)) < 44 ? 2 : 1, yr;
        for (yr = y0; yr <= y1; yr++) {
          var tx = Date.UTC(yr, 0, 1);
          if (tx < cfg.x.min || tx > cfg.x.max) continue;
          sv("line", { x1: X(tx), x2: X(tx), y1: m.t + ph, y2: m.t + ph + 4, stroke: "var(--axis)" }, svg);
          if ((yr - y0) % every === 0) sv("text", { x: X(tx), y: m.t + ph + 17, "text-anchor": "middle" }, svg).textContent = String(yr);
        }
      } else {
        var k;
        for (k = 0; k <= cfg.x.max; k += 12) {
          sv("line", { x1: X(k), x2: X(k), y1: m.t + ph, y2: m.t + ph + 4, stroke: "var(--axis)" }, svg);
          sv("text", { x: X(k), y: m.t + ph + 17, "text-anchor": "middle" }, svg).textContent = String(k);
        }
        if (cfg.x.title) sv("text", { x: m.l + pw / 2, y: H - 6, "text-anchor": "middle" }, svg).textContent = cfg.x.title;
      }

      // ---- event markers
      if (cfg.events) {
        var narrow = pw < 520;
        cfg.events.forEach(function (ev, i) {
          sv("line", { x1: X(ev.x), x2: X(ev.x), y1: m.t - 4, y2: m.t + ph, stroke: "var(--axis)", "stroke-width": 1 }, svg);
          var t = sv("text", { class: "event-label", y: m.t - 9,
            x: narrow ? X(ev.x) : (i === 0 ? X(ev.x) - 5 : X(ev.x) + 5),
            "text-anchor": narrow ? "middle" : (i === 0 ? "end" : "start") }, svg);
          t.textContent = narrow ? String(i + 1) : ev.label;
        });
      }

      // ---- marks
      var slotPx = cfg.slot ? (X(cfg.x.min + cfg.slot) - X(cfg.x.min)) : 0;
      var bw = Math.min(24, Math.max(1, slotPx - 2));
      function bar(x, a, b, color, roundEnd) {
        var ya = Y(a), yb = Y(b), top = Math.min(ya, yb), hgt = Math.abs(ya - yb);
        if (hgt < 0.5) return;
        var r = roundEnd ? Math.min(4, bw / 2, hgt) : 0, x0 = x - bw / 2, d;
        if (!r) d = "M" + x0 + "," + top + "h" + bw + "v" + hgt + "h" + (-bw) + "z";
        else if (b >= a) d = "M" + x0 + "," + (top + hgt) + "V" + (top + r) + "q0," + (-r) + " " + r + "," + (-r) + "h" + (bw - 2 * r) + "q" + r + ",0 " + r + "," + r + "V" + (top + hgt) + "z";
        else d = "M" + x0 + "," + top + "V" + (top + hgt - r) + "q0," + r + " " + r + "," + r + "h" + (bw - 2 * r) + "q" + r + ",0 " + r + "," + (-r) + "V" + top + "z";
        sv("path", { d: d, fill: color }, svg);
      }
      if (stacks.length) {
        stacks[0].pts.forEach(function (p0, i) {
          var pos = 0, neg = 0;
          stacks.forEach(function (st) {
            var v = st.pts[i][1];
            if (v == null || v === 0) return;
            var a = v > 0 ? pos : neg, b = a + v, gap = (hi - lo) / ph;      // one pixel in data units
            if (Math.abs(v) > 3 * gap) b -= (v > 0 ? gap : -gap);             // surface gap between segments
            bar(X(p0[0]), a, b, st.color, false);
            if (v > 0) pos += v; else neg += v;
          });
        });
      }
      cfg.series.forEach(function (s) {
        if (s.kind !== "bars") return;
        s.pts.forEach(function (p) { if (p[1] != null) bar(X(p[0]), 0, p[1], s.color, true); });
      });
      var endLabels = [];
      cfg.series.forEach(function (s) {
        if (s.kind !== "line" && s.kind !== "step") return;
        var d = "", pen = false, last = null, prevY = null;
        s.pts.forEach(function (p) {
          if (p[1] == null) { pen = false; return; }
          var px = X(p[0]).toFixed(1), py = Y(p[1]).toFixed(1);
          if (!pen) d += "M" + px + "," + py;
          else if (s.kind === "step") d += "H" + px + "V" + py;
          else d += "L" + px + "," + py;
          pen = true; last = p; prevY = py;
        });
        if (!last) return;
        if (s.area) {
          var first = s.pts.filter(function (p) { return p[1] != null; })[0];
          sv("path", { d: d + "L" + X(last[0]).toFixed(1) + "," + Y(lo) + "L" + X(first[0]).toFixed(1) + "," + Y(lo) + "z", fill: s.color, opacity: 0.1 }, svg);
        }
        sv("path", { d: d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
        if (s.endLabel) {
          sv("circle", { cx: X(last[0]), cy: Y(last[1]), r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }, svg);
          var ly = Y(last[1]) + 4;
          if (!endLabels.some(function (o) { return Math.abs(o - ly) < 14; })) {
            sv("text", { class: "end-label", x: X(last[0]) + 9, y: ly }, svg).textContent = (s.endFmt || s.fmt)(last[1], last[0]);
            endLabels.push(ly);
          }
        }
      });

      // ---- hover layer
      var xs = [];
      cfg.series.forEach(function (s) {
        if (s.snap === false) return;
        s.pts.forEach(function (p) { if (p[1] != null && p[0] >= cfg.x.min && p[0] <= cfg.x.max) xs.push(p[0]); });
      });
      xs = Array.from(new Set(xs)).sort(function (a, b) { return a - b; });
      var focus = sv("g", { "pointer-events": "none" }, svg);
      function nearest(xv) {
        var a = 0, b = xs.length - 1, mid;
        while (b - a > 1) { mid = (a + b) >> 1; if (xs[mid] < xv) a = mid; else b = mid; }
        return (Math.abs(xs[a] - xv) <= Math.abs(xs[b] - xv)) ? a : b;
      }
      function show(i) {
        if (i < 0 || i >= xs.length) return;
        state.idx = i;
        var x = xs[i], px = X(x);
        focus.textContent = "";
        if (cfg.slot) sv("rect", { x: px - slotPx / 2, y: m.t, width: slotPx, height: ph, fill: "var(--hover-band)" }, focus);
        else sv("line", { x1: px, x2: px, y1: m.t, y2: m.t + ph, stroke: "var(--text-muted)", "stroke-width": 1 }, focus);
        tip.textContent = "";
        tip.appendChild(h("div", { class: "t-head", text: cfg.tipHead(x) }));
        cfg.series.forEach(function (s) {
          var v = valueAt(s, x);
          if (v == null) return;
          if (s.kind === "line" || s.kind === "step") sv("circle", { cx: px, cy: Y(v), r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }, focus);
          tip.appendChild(h("div", { class: "t-row" },
            h("span", { class: "t-name" }, key(s.color, "line"), s.tipName ? s.tipName(x) : s.name),
            h("span", { class: "t-val", text: s.fmt(v, x) })));
        });
        (cfg.tipExtra ? cfg.tipExtra(x) : []).forEach(function (r) {
          tip.appendChild(h("div", { class: "t-row" }, h("span", { class: "t-name", text: r[0] }), h("span", { class: "t-val", text: r[1] })));
        });
        tip.style.display = "block";
        var scale = plot.clientWidth / W, left = px * scale + 14, tw = tip.offsetWidth;
        if (left + tw > plot.clientWidth - 4) left = px * scale - tw - 14;
        tip.style.left = Math.max(0, left) + "px";
      }
      function hide() { focus.textContent = ""; tip.style.display = "none"; state.idx = -1; }
      var hit = sv("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent" }, svg);
      function onMove(e) {
        var r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * (W / r.width);
        if (xs.length) show(nearest(cfg.x.min + (px - m.l) / pw * (cfg.x.max - cfg.x.min)));
      }
      hit.addEventListener("pointermove", onMove);
      hit.addEventListener("pointerdown", onMove);
      hit.addEventListener("pointerleave", hide);
      svg.addEventListener("focus", function () { if (state.idx < 0) show(xs.length - 1); });
      svg.addEventListener("blur", hide);
      svg.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft") { show(Math.max(0, state.idx - 1)); e.preventDefault(); }
        else if (e.key === "ArrowRight") { show(Math.min(xs.length - 1, state.idx + 1)); e.preventDefault(); }
        else if (e.key === "Escape") hide();
      });
    }
    draw();
    charts.push(draw);
  }
  var resizeTimer = null, lastW = window.innerWidth;
  window.addEventListener("resize", function () {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { charts.forEach(function (d) { d(); }); }, 120);
  });

  // ------------------------------------------------------------ card builder
  function card(parent, o) {
    var el = h("article", { class: "card" });
    var head = h("div", { class: "c-head" }, h("h3", { text: o.title }));
    if (o.latest) head.appendChild(h("span", { class: "c-latest" }, o.latest[0] + " ", h("b", { text: o.latest[1] })));
    el.appendChild(head);
    if (o.meta) {
      var meta = h("p", { class: "c-meta" });
      o.meta.forEach(function (t) { meta.appendChild(h("span", { text: t })); });
      el.appendChild(meta);
    }
    if (o.legend) {
      var lg = h("div", { class: "legend" });
      o.legend.forEach(function (it) { lg.appendChild(h("span", { class: "item" }, key(it.color, it.kind), it.name)); });
      el.appendChild(lg);
    }
    parent.appendChild(el);
    Chart(el, o.chart);
    if (o.caption) el.appendChild(h("p", { class: "events-caption", text: o.caption }));
    if (o.note) el.appendChild(h("p", { class: "c-note", text: o.note }));
    if (o.table) {
      var det = h("details", { class: "table-view" }, h("summary", { text: "Data table" }));
      if (o.table.hint) det.appendChild(h("p", { class: "hint", text: o.table.hint }));
      var wrap = h("div", { class: "table-wrap" }), tb = h("table");
      buildTable(tb, o.table.cols, o.table.rows);
      wrap.appendChild(tb); det.appendChild(wrap); el.appendChild(det);
    }
    return el;
  }
  function metaFor(info, latestText) {
    return ["Units: " + info.units, "Frequency: " + info.frequency, "Source: " + info.publisher,
      "Latest observation: " + latestText];
  }

  // ------------------------------------------------------------ page sections
  function renderStatus(data) {
    var box = $("status"), meta = data.meta, S = data.series;
    var when = new Date(meta.last_successful_refresh_utc);
    var utc = MON[when.getUTCMonth()] + " " + when.getUTCDate() + ", " + when.getUTCFullYear() + ", " +
      String(when.getUTCHours()).padStart(2, "0") + ":" + String(when.getUTCMinutes()).padStart(2, "0") + " UTC";
    var local = when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    box.textContent = "";
    box.appendChild(h("div", { class: "row" },
      h("span", null, h("span", { class: "label", text: "Last successful refresh: " }), h("strong", { text: utc }), " (" + local + " your time)"),
      h("span", null, h("span", { class: "label", text: "Schedule: " }), SCHEDULE_TEXT)));
    var obs = h("div", { class: "obs" }, "Latest observation in each series: ");
    [["Exchange rate", fmtDate(S.fx.latest_obs)], ["Reserves", "end of " + fmtMonth(S.reserves.latest_obs)],
      ["Trade and money flows", fmtMonth(S.trade.latest_obs)], ["Inflation", fmtMonth(S.cpi.latest_obs)],
      ["Policy rate", fmtDate(S.key_rate.latest_obs)]].forEach(function (p, i) {
      if (i) obs.appendChild(document.createTextNode(" · "));
      obs.appendChild(h("span", null, p[0] + " ", h("b", { text: p[1] })));
    });
    box.appendChild(obs);
  }

  function renderKpis(data) {
    var k = data.kpis, box = $("kpis");
    $("kpi-window").textContent = "Twelve months from " + k.window + ", the latest the balance of payments covers. Reserves are as of the end of " + fmtMonth(k.reserves_month) + ".";
    function tile(label, color, kind, value, sub, hero) {
      var lab = h("div", { class: "k-label" }, color ? key(color, kind) : null, label);
      var val = h("div", { class: "k-value", text: value });
      if (hero) val.appendChild(h("span", { class: "k-unit", text: "months" }));
      box.appendChild(h("div", { class: "kpi" + (hero ? " hero" : "") }, lab, val, h("div", { class: "k-sub", text: sub })));
    }
    tile("Months of reserves at the recent trade gap, if official money stopped", null, null,
      k.runway_months == null ? "n/a" : k.runway_months.toFixed(1),
      money(k.reserves_bn) + " of reserves ÷ " + "$" + k.avg_monthly_gap_bn.toFixed(1) + "B average monthly trade gap. A what-if with official money and private flows set to zero, not a forecast.", true);
    tile("Trade gap (goods and services)", C.trade, "bar", money(k.trade12_bn), "Imports exceeded exports by this much");
    tile("Official money coming in", C.official, "bar", money(k.official12_bn, true),
      k.official_share_of_gap_pct == null ? "" : "Equal to " + k.official_share_of_gap_pct.toFixed(0) + "% of the trade gap");
    tile("Private money flows", C.priv, "bar", money(k.private12_bn, true), "Everything that is neither trade nor official");
    tile("Change in reserves", C.ink, "line", money(k.change12_bn, true), "Trade gap + official money + private flows");
    $("summary").textContent = "Latest month: " + k.summary;
    $("acct-check").textContent = " (largest gap in the current data: $" + data.accounting_check_max_gap_usd_mn.toFixed(0) + " million)";
  }

  function renderSection1(data) {
    var root = $("section1"), M = data.monthly, S = data.series, months = M.months;
    var xMin = Date.UTC(+data.sample_start.slice(0, 4), 0, 1);
    var lastFx = data.fx_daily[data.fx_daily.length - 1];
    var xMax = Math.max(tDay(lastFx[0]), tEnd(months[months.length - 1])) + 25 * 864e5;
    var X = { kind: "time", min: xMin, max: xMax };
    var events = data.events.map(function (e) { return { x: tDay(e.date), label: e.short }; });
    var caption = data.events.map(function (e, i) { return (i + 1) + ". " + e.label + " (" + fmtDate(e.date) + ")"; }).join("   ");
    function monthHead(x) { return fmtMonth(iso(x).slice(0, 7)); }
    function pts(arr, tf) { return months.map(function (m, i) { return [tf(m), arr[i]]; }); }
    function recent(n) { var out = []; for (var i = months.length - 1; i >= 0 && out.length < n; i--) out.push(i); return out; }

    // 1. exchange rate
    var fxPts = data.fx_daily.map(function (p) { return [tDay(p[0]), p[1]]; });
    var fxEom = {};
    data.fx_daily.forEach(function (p) { fxEom[p[0].slice(0, 7)] = p; });
    card(root, {
      title: "1. Hryvnia per US dollar",
      latest: [fmtDate(S.fx.latest_obs) + ":", S.fx.latest_value.toFixed(2) + " UAH per USD"],
      meta: metaFor(S.fx, fmtDate(S.fx.latest_obs)),
      chart: { aria: "Line chart of the official hryvnia per US dollar exchange rate, daily since 2019", x: X, y: { zero: false, fmt: function (v) { return v.toFixed(0); } },
        events: events, tipHead: function (x) { return fmtDate(iso(x)); },
        series: [{ name: "UAH per USD", color: C.ink, kind: "line", pts: fxPts, endLabel: true, fmt: function (v) { return v.toFixed(2); } }] },
      caption: caption,
      note: "Quoted as hryvnia per one US dollar, so a line moving up means a weaker hryvnia. Official NBU rate, no transformation. The rate was fixed at 29.25 on the day of the invasion, devalued to 36.57 in July 2022, and has been allowed to move since October 2023.",
      table: { hint: "Month-end values, newest first. The full daily history is in ukraine_daily_exchange_rate.csv.",
        cols: [{ label: "Date" }, { label: "UAH per USD", num: true }],
        rows: Object.keys(fxEom).sort().reverse().slice(0, 48).map(function (m) { return [fmtDate(fxEom[m][0]), fxEom[m][1].toFixed(4)]; }) }
    });

    // 2. reserves
    card(root, {
      title: "2. Official reserves",
      latest: ["End of " + fmtMonth(S.reserves.latest_obs) + ":", money(S.reserves.latest_value)],
      meta: metaFor(S.reserves, "end of " + fmtMonth(S.reserves.latest_obs)),
      chart: { aria: "Line chart of official reserves in US dollar billions, monthly since 2019", x: X, y: { zero: true, fmt: tickMoney },
        tipHead: function (x) { return "End of " + monthHead(x); },
        series: [{ name: "Official reserves", color: C.ink, kind: "line", area: true, pts: pts(M.reserves_bn, tEnd), endLabel: true, fmt: function (v) { return money(v); } }] },
      note: "End-of-month stock, converted from USD millions to billions. The feed dates each figure with the first day of the following month; it is shown here against the month it describes.",
      table: { hint: "Newest first.", cols: [{ label: "End of month" }, { label: "Reserves, USD bn", num: true }],
        rows: recent(48).filter(function (i) { return M.reserves_bn[i] != null; }).map(function (i) { return [fmtMonth(months[i]), M.reserves_bn[i].toFixed(2)]; }) }
    });

    // flows: only months the balance of payments covers
    var bi = months.map(function (_, i) { return i; }).filter(function (i) { return M.trade_bn[i] != null; });
    function fpts(arr, f) { return bi.map(function (i) { return [tMid(months[i]), f ? f(arr[i]) : arr[i]]; }); }
    var bopMeta = function (info) { return metaFor(info, fmtMonth(info.latest_obs)); };

    // 3. trade gap
    card(root, {
      title: "3. Goods and services balance (the trade gap)",
      latest: [fmtMonth(S.trade.latest_obs) + ":", money(S.trade.latest_value)],
      meta: bopMeta(S.trade),
      chart: { aria: "Bar chart of the monthly goods and services balance in US dollar billions since 2019", x: X, y: { zero: true, fmt: tickMoney }, slot: MONTH_MS, tipHead: monthHead,
        series: [{ name: "Goods and services balance", color: C.trade, kind: "bars", pts: fpts(M.trade_bn), fmt: function (v) { return money(v); } }] },
      note: "Exports of goods and services minus imports, converted from USD millions to billions. Negative means Ukraine paid more for imports than it earned from exports.",
      table: { hint: "Newest first.", cols: [{ label: "Month" }, { label: "Balance, USD bn", num: true }],
        rows: bi.slice().reverse().slice(0, 48).map(function (i) { return [fmtMonth(months[i]), M.trade_bn[i].toFixed(2)]; }) }
    });

    // 4. official money vs the gap
    card(root, {
      title: "4. Official money coming in, against the trade gap",
      latest: [fmtMonth(S.official.latest_obs) + ":", money(S.official.latest_value, true) + " official money, " + money(-S.trade.latest_value) + " gap"],
      meta: bopMeta(S.official),
      legend: [{ name: "Official money coming in", color: C.official, kind: "bar" }, { name: "Trade gap (sign flipped)", color: C.trade, kind: "line" }],
      chart: { aria: "Monthly official money coming in as bars, with the trade gap as a line, in US dollar billions since 2019", x: X, y: { zero: true, fmt: tickMoney }, slot: MONTH_MS, tipHead: monthHead,
        tipExtra: function (x) {
          var i = months.indexOf(iso(x).slice(0, 7));
          return i < 0 ? [] : [["Transfers to the government", money(M.official_transfers_bn[i], true)],
            ["Government net borrowing", money(M.official_borrowing_bn[i], true)], ["IMF loans, net", money(M.official_imf_bn[i], true)]];
        },
        series: [{ name: "Official money coming in", color: C.official, kind: "bars", pts: fpts(M.official_bn), fmt: function (v) { return money(v, true); } },
          { name: "Trade gap", color: C.trade, kind: "line", pts: fpts(M.trade_bn, function (v) { return -v; }), fmt: function (v) { return money(v); } }] },
      note: "Official money coming in adds three balance of payments lines: transfers to the government, the government's net borrowing from abroad, and net IMF loans. The trade gap is the goods and services balance with its sign flipped so the two can be compared directly. Official money is negative in months when repayments were larger than new money.",
      table: { hint: "USD billions, newest first.",
        cols: [{ label: "Month" }, { label: "Transfers", num: true }, { label: "Net borrowing", num: true }, { label: "IMF, net", num: true }, { label: "Official money in", num: true }, { label: "Trade gap", num: true }],
        rows: bi.slice().reverse().slice(0, 48).map(function (i) {
          return [fmtMonth(months[i]), M.official_transfers_bn[i].toFixed(2), M.official_borrowing_bn[i].toFixed(2), M.official_imf_bn[i].toFixed(2), M.official_bn[i].toFixed(2), (-M.trade_bn[i]).toFixed(2)];
        }) }
    });

    // 5. what moved reserves
    card(root, {
      title: "5. What moved reserves each month",
      latest: [fmtMonth(S.private.latest_obs) + ":", "reserves " + money(M.reserve_change_bn[bi[bi.length - 1]], true)],
      meta: bopMeta(S.private),
      legend: [{ name: "Trade gap", color: C.trade, kind: "bar" }, { name: "Official money coming in", color: C.official, kind: "bar" },
        { name: "Private money flows", color: C.priv, kind: "bar" }, { name: "Change in reserves (the sum)", color: C.ink, kind: "line" }],
      chart: { aria: "Stacked bars of the trade gap, official money and private money flows each month, with a line for the resulting change in reserves", height: 300, x: X, y: { zero: true, fmt: tickMoney }, slot: MONTH_MS, tipHead: monthHead,
        series: [{ name: "Trade gap", color: C.trade, kind: "stack", pts: fpts(M.trade_bn), fmt: function (v) { return money(v, true); } },
          { name: "Official money coming in", color: C.official, kind: "stack", pts: fpts(M.official_bn), fmt: function (v) { return money(v, true); } },
          { name: "Private money flows", color: C.priv, kind: "stack", pts: fpts(M.private_bn), fmt: function (v) { return money(v, true); } },
          { name: "Change in reserves", color: C.ink, kind: "line", pts: fpts(M.reserve_change_bn), fmt: function (v) { return money(v, true); } }] },
      note: "Bars above zero added to reserves and bars below zero drained them. Private money flows are everything in the balance of payments that is neither trade nor official: income, private transfers, the capital account and private financial flows, including errors and omissions. The line is the change in reserves recorded in the balance of payments, which leaves out valuation changes, so it is not identical to the month-to-month change in chart 2.",
      table: { hint: "USD billions, newest first.",
        cols: [{ label: "Month" }, { label: "Trade gap", num: true }, { label: "Official money in", num: true }, { label: "Private flows", num: true }, { label: "Change in reserves", num: true }],
        rows: bi.slice().reverse().slice(0, 48).map(function (i) {
          return [fmtMonth(months[i]), M.trade_bn[i].toFixed(2), M.official_bn[i].toFixed(2), M.private_bn[i].toFixed(2), M.reserve_change_bn[i].toFixed(2)];
        }) }
    });

    // 6. policy rate vs inflation
    var keyPts = data.key_steps.map(function (p) { return [tDay(p[0]), p[1]]; });
    function keyAt(x) { var v = null; keyPts.forEach(function (p) { if (p[0] <= x) v = p[1]; }); return v; }
    card(root, {
      title: "6. NBU key policy rate against CPI inflation",
      latest: ["Latest:", "policy rate " + pct(S.key_rate.latest_value) + ", inflation " + pct(S.cpi.latest_value) + " (" + fmtMonth(S.cpi.latest_obs) + ")"],
      meta: ["Units: percent", "Frequency: policy rate daily, inflation monthly", "Sources: " + S.key_rate.publisher + " (policy rate), " + S.cpi.publisher + " (inflation)",
        "Latest observation: policy rate " + fmtDate(S.key_rate.latest_obs) + ", inflation " + fmtMonth(S.cpi.latest_obs)],
      legend: [{ name: "NBU key policy rate", color: C.ink, kind: "line" }, { name: "CPI inflation, year over year", color: C.inflation, kind: "line" }],
      chart: { aria: "The NBU key policy rate as a step line and year over year CPI inflation as a line, in percent since 2019", x: X, y: { zero: true, fmt: function (v) { return v.toFixed(0) + "%"; } },
        tipHead: function (x) { return monthHead(x) + " (policy rate at month end)"; },
        series: [{ name: "NBU key policy rate", color: C.ink, kind: "step", snap: false, pts: keyPts, endLabel: true, fmt: pct },
          { name: "CPI inflation", color: C.inflation, kind: "line", pts: pts(M.cpi_yoy, tEnd), endLabel: true, fmt: pct }] },
      note: "Inflation is the growth rate of the consumer price index over the same month a year earlier, as published by the State Statistics Service and retrieved through the NBU feed. The policy rate is drawn as a step that changes on the day each new rate takes effect.",
      table: { hint: "Percent, newest first.", cols: [{ label: "Month" }, { label: "Policy rate, month end", num: true }, { label: "CPI inflation, y/y", num: true }],
        rows: recent(48).filter(function (i) { return M.cpi_yoy[i] != null; }).map(function (i) { return [fmtMonth(months[i]), keyAt(tEnd(months[i])).toFixed(1), M.cpi_yoy[i].toFixed(1)]; }) }
    });
  }

  function renderSection2(data) {
    var root = $("section2"), A = data.wars.w2014, B = data.wars.w2022;
    var xMax = Math.max(A.k[A.k.length - 1], B.k[B.k.length - 1]);
    var lg = $("wars-legend");
    lg.appendChild(h("span", { class: "item" }, key(C.w2022, "line"), "2022 war (month 0 = February 2022)"));
    lg.appendChild(h("span", { class: "item" }, key(C.w2014, "line"), "2014 war (month 0 = February 2014)"));
    function monthOf(w, k) { var i = w.k.indexOf(k); return i < 0 ? "" : fmtMonth(w.months[i]); }
    function panel(title, field, o) {
      function series(w, color, end) {
        return { name: w.label, color: color, kind: "line", endLabel: end,
          pts: w.k.map(function (k, i) { return [k, w[field][i]]; }),
          tipName: function (k) { return w.label + ", " + monthOf(w, k); },
          endFmt: function (v) { return (o.end || o.tick)(v); },
          fmt: function (v, k) { return o.fmt(v, w, w.k.indexOf(k)); } };
      }
      var rows = [];
      for (var k = -1; k <= xMax; k++) {
        var ia = A.k.indexOf(k), ib = B.k.indexOf(k);
        var va = ia < 0 ? null : A[field][ia], vb = ib < 0 ? null : B[field][ib];
        if (va == null && vb == null) continue;
        rows.push([String(k), va == null ? "" : va.toFixed(1), vb == null ? "" : vb.toFixed(1)]);
      }
      var lastI = -1;
      B[field].forEach(function (v, i) { if (v != null) lastI = i; });
      card(root, {
        title: title, meta: o.meta.concat(["Latest observation: " + (lastI < 0 ? "n/a" : fmtMonth(B.months[lastI]) + " (month " + B.k[lastI] + " of the 2022 war)")]),
        chart: { aria: title + ", 2014 war compared with 2022 war by months since each began", height: 240,
          x: { kind: "num", min: -1, max: xMax, title: "Months since the war began" },
          y: { zero: o.zero, fmt: o.tick }, tipHead: function (k) { return k < 0 ? "Month before the war" : "Month " + k; },
          series: [series(A, C.w2014, false), series(B, C.w2022, true)] },
        note: o.note,
        table: { hint: "By months since each war began.", cols: [{ label: "Month" }, { label: "2014 war", num: true }, { label: "2022 war", num: true }], rows: rows }
      });
    }
    panel("Hryvnia per US dollar, index", "fx_index", { zero: false,
      meta: ["Units: index, month before the war = 100", "Frequency: monthly (month-end rate)", "Source: National Bank of Ukraine"],
      tick: function (v) { return v.toFixed(0); },
      fmt: function (v, w, i) { return v.toFixed(0) + (i >= 0 && w.fx_level[i] != null ? " (" + w.fx_level[i].toFixed(2) + " UAH)" : ""); },
      note: "Month-end official rate divided by the rate at the end of the month before the war, times 100. Up means a weaker hryvnia: 200 means a dollar cost twice as many hryvnias as before the war." });
    panel("Official reserves, index", "reserves_index", { zero: true,
      meta: ["Units: index, month before the war = 100", "Frequency: monthly (end of month)", "Source: National Bank of Ukraine"],
      tick: function (v) { return v.toFixed(0); },
      fmt: function (v, w, i) { return v.toFixed(0) + (i >= 0 && w.reserves_bn[i] != null ? " ($" + w.reserves_bn[i].toFixed(1) + "B)" : ""); },
      note: "End-of-month reserves divided by reserves at the end of the month before the war, times 100. Below 100 means reserves were lower than when the war started." });
    panel("CPI inflation", "cpi_yoy", { zero: true,
      meta: ["Units: percent, year over year", "Frequency: monthly", "Source: State Statistics Service of Ukraine"],
      tick: function (v) { return v.toFixed(0) + "%"; }, end: pct, fmt: function (v) { return pct(v); },
      note: "As published, no rebasing." });
    panel("NBU key policy rate", "key_rate", { zero: true,
      meta: ["Units: percent per year", "Frequency: monthly (rate in force at month end)", "Source: National Bank of Ukraine"],
      tick: function (v) { return v.toFixed(0) + "%"; }, end: pct, fmt: function (v) { return pct(v); },
      note: "The rate in force on the last day of each month." });

    // comparison sentence written from the data: both wars at the same number of months in
    function at(w, field, k) { var i = w.k.indexOf(k); return i < 0 ? null : w[field][i]; }
    function loss(ix) { return ((1 - 100 / ix) * 100).toFixed(0) + "%"; }
    var kNow = -1;
    B.k.forEach(function (k, i) { if (B.fx_index[i] != null && B.reserves_index[i] != null) kNow = k; });
    var text = "One year in, the hryvnia had lost " + loss(at(A, "fx_index", 12)) + " of its pre-war dollar value in the 2014 war and " +
      loss(at(B, "fx_index", 12)) + " in the 2022 war, and reserves stood at " + at(A, "reserves_index", 12).toFixed(0) + "% and " +
      at(B, "reserves_index", 12).toFixed(0) + "% of their pre-war levels.";
    if (kNow > 12 && at(A, "fx_index", kNow) != null) {
      text += " At month " + kNow + ", the latest for the 2022 war, the hryvnia's loss was " + loss(at(A, "fx_index", kNow)) + " in the 2014 war and " +
        loss(at(B, "fx_index", kNow)) + " in the 2022 war, with reserves at " + at(A, "reserves_index", kNow).toFixed(0) + "% and " +
        at(B, "reserves_index", kNow).toFixed(0) + "% of pre-war levels.";
    }
    $("wars-summary").textContent = text;
  }

  function renderSources(data) {
    var S = data.series, order = ["fx", "reserves", "trade", "official", "private", "key_rate", "cpi"];
    function latest(k) {
      var o = S[k].latest_obs;
      return (o.length === 10 ? fmtDate(o) : (k === "reserves" ? "End of " : "") + fmtMonth(o));
    }
    buildTable($("sources-table"),
      [{ label: "Indicator" }, { label: "Units" }, { label: "Frequency" }, { label: "Original publisher" }, { label: "Latest observation" }, { label: "Transformation" }],
      order.map(function (k) {
        return [S[k].label, S[k].units, S[k].frequency, h("a", { href: S[k].source_url, text: S[k].publisher }), latest(k), S[k].transformation];
      }));
  }

  function renderChecks(doc) {
    var table = $("checks-table");
    if (!doc || !doc.checks || !doc.checks.length) { table.appendChild(h("caption", { text: "No checks recorded yet." })); return; }
    $("checks-note").textContent = "One observation from each series, compared by hand with the figure on the original publisher's own website. Checked on " + doc.checked_on + ".";
    buildTable(table,
      [{ label: "Series" }, { label: "Observation" }, { label: "Dashboard" }, { label: "Original source" }, { label: "Result" }, { label: "Where it was checked" }, { label: "Note" }],
      doc.checks.map(function (c) {
        return [c.series, c.observation, c.dashboard, c.source,
          h("span", { class: "pill " + (c.match ? "ok" : "fail"), text: c.match ? "\u2713 Match" : "\u2717 Differs" }),
          h("a", { href: c.url, text: c.where }), c.note || ""];
      }));
  }

  function renderLog(rows) {
    var names = { schedule: "Scheduled", workflow_dispatch: "Started by hand", push: "Code update", local: "Local test" };
    $("refresh-note").textContent = "";
    $("refresh-note").appendChild(document.createTextNode("A job on GitHub's servers runs " + SCHEDULE_TEXT + ". It pulls every series again, checks that the reserve accounting adds up, rebuilds the data files and republishes this page. If a pull fails, the page keeps the last good data and the failure is recorded here. "));
    $("refresh-note").appendChild(h("a", { href: REPO + "/actions", text: "Run history on GitHub" }));
    $("refresh-note").appendChild(document.createTextNode("."));
    buildTable($("log-table"),
      [{ label: "Refresh time (UTC)" }, { label: "Result" }, { label: "Started by" }, { label: "New data" }, { label: "Exchange rate to" }, { label: "Reserves to" }, { label: "Trade and flows to" }, { label: "Inflation to" }, { label: "Seconds", num: true }],
      rows.slice().reverse().slice(0, 12).map(function (r) {
        var ok = r.status === "success";
        var when = r.refresh_utc.replace("T", " ").replace("Z", "");
        var cell = r.run_id ? h("a", { href: REPO + "/actions/runs/" + r.run_id, text: when }) : when;
        return [cell, h("span", { class: "pill " + (ok ? "ok" : "fail"), text: ok ? "✓ Success" : "✗ Failed" }),
          names[r.trigger] || r.trigger, ok ? r.new_data : r.message, r.exchange_rate_latest, r.reserves_latest, r.balance_of_payments_latest, r.inflation_latest, r.seconds];
      }));
  }

  // ------------------------------------------------------------ load
  function getJson(u) { return fetch(u, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }); }
  getJson("data/data.json").then(function (data) {
    renderStatus(data); renderKpis(data); renderSection1(data); renderSection2(data); renderSources(data);
    getJson("data/source_checks.json").then(renderChecks, function () { renderChecks(null); });
    fetch("data/refresh_log.csv", { cache: "no-store" }).then(function (r) { return r.text(); }).then(function (t) { renderLog(parseCsv(t)); });
  }).catch(function (err) {
    var box = $("status");
    box.className = "status error";
    box.textContent = "The data file could not be loaded (" + err.message + ").";
  });
})();
