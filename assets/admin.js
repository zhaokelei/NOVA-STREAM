/* NOVA STREAM — admin single-page app (vanilla JS, no build step). */
(function () {
  "use strict";

  var N = window.NOVA || {};
  var BASE = N.base || "";
  var t = window.nv.t;
  var CFG = N.admin || {};
  var CSRF = CFG.csrf || "";
  var CHUNK = 8 * 1024 * 1024;

  var state = {
    series: [],
    videos: [],
    page: 1,
    pages: 1,
    total: 0,
    q: "",
    status: "all",
    sort: "new",
    sel: {},
    busy: false,
    dash: null,
    queueTimer: null,
    videoTimer: null
  };

  var $ = function (id) { return document.getElementById(id); };

  /* --------------------------------------------------------------- utils */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = String(text); }
    return n;
  }

  function humanBytes(b) {
    b = Number(b) || 0;
    if (b >= 1073741824) { return (b / 1073741824).toFixed(2) + " GB"; }
    if (b >= 1048576) { return (b / 1048576).toFixed(1) + " MB"; }
    if (b >= 1024) { return Math.round(b / 1024) + " KB"; }
    return b + " B";
  }

  function fmtDur(sec) {
    sec = Number(sec) || 0;
    if (!sec) { return "—"; }
    var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? h + "h " + m + "m" : Math.max(1, m) + "m";
  }

  function tv(key, vars) { return t(key, vars); }

  var toastEl = null;
  function toast(msg, bad) {
    if (!toastEl) {
      toastEl = el("div", "toast");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.className = "toast"; }, 3600);
  }

  function handle401(res) {
    if (res.status === 401) {
      showLogin();
      throw new Error("unauthorized");
    }
  }

  /** Mutating call — POST + CSRF header. */
  function api(action, body, query) {
    var url = BASE + "/api/admin.php?a=" + encodeURIComponent(action) + (query ? "&" + query : "");
    var headers = { "X-NOVA-CSRF": CSRF, "Accept": "application/json" };
    var init = { method: "POST", headers: headers, credentials: "same-origin" };
    if (body !== undefined && body !== null) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(url, init).then(function (res) {
      handle401(res);
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.message || data.error || ("HTTP " + res.status));
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  /** Read-only call — plain GET, no CSRF needed. */
  function get(action, query) {
    var url = BASE + "/api/admin.php?a=" + encodeURIComponent(action) + (query ? "&" + query : "");
    return fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (res) {
        handle401(res);
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) { throw new Error(data.error || ("HTTP " + res.status)); }
          return data;
        });
      });
  }

  function postBinary(action, query, file, extraHeaders) {
    var headers = { "X-NOVA-CSRF": CSRF, "Content-Type": "application/octet-stream" };
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
    }
    return fetch(BASE + "/api/admin.php?a=" + action + (query ? "&" + query : ""), {
      method: "POST", credentials: "same-origin", headers: headers, body: file
    }).then(function (r) {
      return r.json().catch(function () { return {}; });
    });
  }

  function button(label, onClick, kind) {
    var b = el("button", "mini-btn" + (kind ? " " + kind : ""), label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function subLangFromName(name) {
    var m = String(name).match(/\.([a-z]{2,3}(?:-[a-z]{2,4})?)\.(vtt|srt)$/i);
    return (m && m[1] ? m[1] : "und").toLowerCase();
  }
  function subExtFromName(name) {
    var e = (String(name).split(".").pop() || "vtt").toLowerCase();
    return e === "srt" ? "srt" : "vtt";
  }

  /* ---------------------------------------------------------------- auth */
  var loginView = $("login-view");
  var appView = $("app-view");

  function showLogin() {
    if (loginView) { loginView.hidden = false; }
    if (appView) { appView.hidden = true; }
  }
  function showApp() {
    if (loginView) { loginView.hidden = true; }
    if (appView) { appView.hidden = false; }
    loadSeries();
    loadVideos();
    loadDash();
    refreshStorage();
    startServerPolling();
  }

  var loginForm = $("login-form");
  if (loginForm) {
    loginForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var err = $("login-err");
      err.classList.add("is-hidden");
      var fd = new FormData(loginForm);
      fetch(BASE + "/api/admin.php?a=login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ username: fd.get("username"), password: fd.get("password") })
      }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok) {
            err.textContent = t("admin.bad");
            err.classList.remove("is-hidden");
            return;
          }
          CSRF = res.j.csrf;
          CFG.loggedIn = true;
          showApp();
        })
        .catch(function () {
          err.textContent = t("admin.bad");
          err.classList.remove("is-hidden");
        });
    });
  }

  var logoutBtn = $("logout-btn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      api("logout", {}).then(function () { location.reload(); })
        .catch(function () { location.reload(); });
    });
  }

  /* ---------------------------------------------------------------- tabs */
  var tabs = Array.prototype.slice.call(document.querySelectorAll("[data-tab]"));
  var panels = Array.prototype.slice.call(document.querySelectorAll("[data-panel]"));

  function switchTab(name) {
    tabs.forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-tab") === name); });
    panels.forEach(function (p) { p.hidden = p.getAttribute("data-panel") !== name; });
    if (name === "dash") { loadDash(); startServerPolling(); }
    if (name === "videos") { loadVideos(); }
    if (name === "series") { loadSeries(); }
  }
  tabs.forEach(function (b) {
    b.addEventListener("click", function () { switchTab(b.getAttribute("data-tab")); });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-goto]"), function (b) {
    b.addEventListener("click", function () { switchTab(b.getAttribute("data-goto")); });
  });

  /* ------------------------------------------------------------- storage */
  function refreshStorage() {
    get("me").then(function (r) {
      var free = r.storage.free, total = r.storage.total;
      var usedPct = total ? Math.round((total - free) / total * 100) : 0;
      var pill = $("storage-pill");
      if (pill) { pill.textContent = t("admin.storage") + " " + usedPct + "%"; }
      var detail = $("storage-detail");
      if (detail) {
        detail.textContent = tv("admin.storageFree", { total: humanBytes(total), free: humanBytes(free) });
      }
      var fill = $("storage-fill");
      if (fill) { fill.style.width = usedPct + "%"; }
    }).catch(function () {});
  }

  /* ----------------------------------------------------------- dashboard */
  function kpi(label, value, suffix, accent) {
    var box = el("div", "kpi" + (accent ? " accent" : ""));
    box.appendChild(el("div", "kpi-k", label));
    var v = el("div", "kpi-v", value);
    if (suffix) { v.appendChild(el("small", "", suffix)); }
    box.appendChild(v);
    return box;
  }

  function loadDash() {
    return get("stats").then(function (s) {
      state.dash = s;
      renderDash(s);
    }).catch(function () {});
  }

  function renderDash(s) {
    var kpis = $("dash-kpis");
    if (kpis) {
      kpis.innerHTML = "";
      kpis.appendChild(kpi(t("admin.kpiVideos"), s.videos));
      kpis.appendChild(kpi(t("admin.kpiPublished"), s.published, null, true));
      kpis.appendChild(kpi(t("admin.kpiDraft"), s.draft));
      kpis.appendChild(kpi(t("admin.kpiProcessing"), s.processing));
      kpis.appendChild(kpi(t("admin.kpiViews"), s.views));
      kpis.appendChild(kpi(t("admin.kpiStorage"), humanBytes(s.bytes)));
    }

    var recent = $("dash-recent");
    if (recent) {
      recent.innerHTML = "";
      if (!s.recent.length) {
        recent.appendChild(el("p", "empty-note", t("admin.listEmpty")));
      }
      s.recent.forEach(function (v) { recent.appendChild(dashRow(v.poster, v.title, fmtDur(v.duration), String(v.views))); });
    }

    var top = $("dash-top");
    if (top) {
      top.innerHTML = "";
      if (!s.top.length) { top.appendChild(el("p", "empty-note", t("admin.listEmpty"))); }
      s.top.forEach(function (v) { top.appendChild(dashRow(v.poster, v.title, "", String(v.views))); });
    }

    renderQueue(s.queue || []);
    renderUploadsChart(s.byDay || []);
    renderTopBars(s.top || []);
  }

  function dashRow(poster, title, meta, num) {
    var row = el("div", "dash-row");
    if (poster) {
      var img = el("img");
      img.src = poster;
      img.alt = "";
      img.loading = "lazy";
      row.appendChild(img);
    } else {
      row.appendChild(el("div", "ph", (title || "?").charAt(0).toUpperCase()));
    }
    var mid = el("div");
    mid.appendChild(el("b", "", title || "—"));
    if (meta) { mid.appendChild(el("div", "muted", meta)); }
    row.appendChild(mid);
    if (num) { row.appendChild(el("span", "num", num)); }
    return row;
  }

  function renderQueue(jobs) {
    var box = $("dash-queue");
    if (!box) { return; }
    box.innerHTML = "";
    if (!jobs.length) {
      box.appendChild(el("p", "empty-note", t("admin.queueEmpty")));
      if (state.queueTimer) { clearTimeout(state.queueTimer); state.queueTimer = null; }
      return;
    }
    jobs.forEach(function (j) {
      var row = el("div", "job-row");
      row.appendChild(el("span", "", (j.title || "#" + j.id).slice(0, 24)));
      var bar = el("div", "bar");
      var fill = el("span");
      fill.style.width = (j.percent || 0) + "%";
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el("span", "", j.percent + "%"));
      box.appendChild(row);
    });
    // keep the queue fresh while something is converting
    if (state.queueTimer) { clearTimeout(state.queueTimer); }
    state.queueTimer = setTimeout(function () {
      var app = $("app-view");
      if (app && !app.hidden) { loadDash(); }
    }, 3000);
  }

  /* ================================================= server monitoring === */
  var SRV_POINTS = 60;
  var srvHist = { cpu: [], mem: [], rx: [], tx: [] };
  var srvTimer = null;

  /** Push a value into a ring buffer of fixed length. */
  function pushHist(arr, v) {
    arr.push(v);
    if (arr.length > SRV_POINTS) { arr.shift(); }
  }

  /** SVG line chart: one polyline (+soft area) per series, fixed y range or auto. */
  function renderLine(svgId, series, fixedMax, fmt) {
    var svg = $(svgId);
    if (!svg) { return; }
    var W = 600, H = 150, PAD = 8;
    var n = SRV_POINTS;
    var max = fixedMax;
    if (!max) {
      series.forEach(function (s) {
        s.data.forEach(function (v) { if (v > max) { max = v; } });
      });
      max = max <= 0 ? 1 : max * 1.15;
    }
    var parts = [];
    // grid lines (25/50/75%)
    for (var g = 1; g <= 3; g++) {
      var gy = PAD + (H - 2 * PAD) * g / 4;
      parts.push('<line x1="' + PAD + '" x2="' + (W - PAD) + '" y1="' + gy + '" y2="' + gy + '" class="gl"/>');
    }
    series.forEach(function (s) {
      var pts = [];
      for (var i = 0; i < n; i++) {
        var v = s.data[i];
        if (v === undefined || v === null) { continue; }
        var x = PAD + (W - 2 * PAD) * i / (n - 1);
        var y = PAD + (H - 2 * PAD) * (1 - Math.min(1, v / max));
        pts.push(x.toFixed(1) + "," + y.toFixed(1));
      }
      if (pts.length < 2) { return; }
      var poly = pts.join(" ");
      var area = PAD + "," + (H - PAD) + " " + poly + " " + pts[pts.length - 1].split(",")[0] + "," + (H - PAD);
      parts.push('<polygon points="' + area + '" fill="' + s.color + '" class="area"/>');
      parts.push('<polyline points="' + poly + '" fill="none" stroke="' + s.color + '" class="ln"/>');
      var last = s.data[s.data.length - 1];
      if (last !== undefined) {
        var lx = pts[pts.length - 1].split(",")[0];
        var ly = pts[pts.length - 1].split(",")[1];
        parts.push('<circle cx="' + lx + '" cy="' + ly + '" r="3" fill="' + s.color + '"/>');
      }
    });
    // current value labels
    var labels = [];
    series.forEach(function (s) {
      var last = s.data[s.data.length - 1];
      if (last !== undefined) { labels.push(s.label + " " + fmt(last)); }
    });
    svg.innerHTML = parts.join("");
    var cap = svg.parentNode.querySelector(".srv-legend");
    if (cap) { cap.setAttribute("data-live", labels.join(" · ")); }
  }

  function fmtRate(bps) {
    if (bps < 1024) { return bps + " B/s"; }
    if (bps < 1048576) { return (bps / 1024).toFixed(1) + " KB/s"; }
    return (bps / 1048576).toFixed(1) + " MB/s";
  }

  /* ---- BaoTa-style ring gauges (load / cpu / mem / disk) + detail popup ---- */

  var srvLast = null; // latest server_stats payload, read by gauge clicks

  function gaugeRing(pct, warn) {
    var cap = Math.max(0, Math.min(100, pct));
    var C = 2 * Math.PI * 30;
    var wrap = el("div", "gauge-ring");
    wrap.innerHTML = '<svg viewBox="0 0 72 72" aria-hidden="true">'
      + '<circle cx="36" cy="36" r="30" class="gr-bg"/>'
      + '<circle cx="36" cy="36" r="30" class="gr-fg' + (warn ? " warn" : "") + '" stroke-dasharray="'
      + (cap / 100 * C).toFixed(1) + " " + C.toFixed(1) + '"/></svg>'
      + '<span class="gauge-pct">' + Math.round(cap) + "<i>%</i></span>";
    return wrap;
  }

  function gaugeCard(key, label, valueHtml, pct, warn) {
    var card = el("button", "gauge-card" + (warn ? " warn" : ""));
    card.type = "button";
    card.setAttribute("data-g", key);
    card.title = tv("admin.srvClickDetail");
    var info = el("div", "gauge-info");
    info.appendChild(el("span", "gauge-label", label));
    var v = el("span", "gauge-value");
    v.innerHTML = valueHtml;
    info.appendChild(v);
    card.appendChild(info);
    card.appendChild(gaugeRing(pct, warn));
    return card;
  }

  function renderGauges(s, box) {
    box.innerHTML = "";
    var loadPct = Math.min(100, s.load[0] / Math.max(1, s.cores) * 100);
    var loadBusy = s.load[0] > s.cores * 1.5;
    box.appendChild(gaugeCard("load", t("admin.srvLoad"),
      loadBusy ? '<b class="warn">' + tv("admin.srvLoadHigh") + "</b>" : tv("admin.srvLoadOk"),
      loadPct, loadBusy));
    box.appendChild(gaugeCard("cpu", t("admin.srvCpu"),
      tv("admin.srvCoresUnit", { n: s.cores }), s.cpu, s.cpu >= 85));
    box.appendChild(gaugeCard("mem", t("admin.srvMem"),
      "<b>" + humanBytes(s.mem.used) + "</b> / " + humanBytes(s.mem.total), s.mem.pct, s.mem.pct >= 85));
    box.appendChild(gaugeCard("disk", s.disk.mount || "/",
      "<b>" + humanBytes(s.disk.used) + "</b> / " + humanBytes(s.disk.total), s.disk.pct, s.disk.pct >= 80));
  }

  function detailRow(k, v) {
    var row = el("div", "dt-row");
    row.appendChild(el("span", "dt-k", k));
    var val = el("span", "dt-v");
    val.innerHTML = v;
    row.appendChild(val);
    return row;
  }

  function openSrvDetail(kind, s) {
    var modal = $("srv-detail-modal");
    if (!modal) { return; }
    var title = $("srv-detail-title");
    var badge = $("srv-detail-badge");
    var body = $("srv-detail-body");
    if (!title || !badge || !body) { return; }
    var rows = [];
    var up = s.uptime;
    var upTxt = up >= 86400
      ? Math.floor(up / 86400) + "d " + Math.floor(up % 86400 / 3600) + "h"
      : Math.floor(up / 3600) + "h " + Math.floor(up % 3600 / 60) + "m";
    var label = "";
    if (kind === "load") {
      label = t("admin.srvLoad");
      badge.textContent = s.load.join(" / ") + " · " + tv("admin.srvCoresUnit", { n: s.cores });
      rows.push(detailRow(tv("admin.srvLoadAvg"), s.load.join(" / ")));
      rows.push(detailRow(tv("admin.srvProcs"), s.procs.running + " / " + s.procs.total));
      rows.push(detailRow(tv("admin.srvUptime"), upTxt));
      rows.push(detailRow(tv("admin.srvCoresUnit", { n: s.cores }), tv("admin.srvLoadOk")));
    } else if (kind === "cpu") {
      label = t("admin.srvCpu");
      badge.textContent = t("admin.srvUsed") + " " + s.cpu + "%";
      rows.push(detailRow(tv("admin.srvCpuModel"), (s.cpuModel || "—").replace(/</g, "&lt;")));
      rows.push(detailRow(tv("admin.srvCoresPhys"), String(s.coresPhysical)));
      rows.push(detailRow(tv("admin.srvCoresLogic"), String(s.cores)));
      var pc = (s.perCore || []).map(function (x) { return x + "%"; });
      rows.push(detailRow(tv("admin.srvPerCore"), pc.length ? pc.join(" / ") : "—"));
    } else if (kind === "mem") {
      label = t("admin.srvMem");
      badge.textContent = t("admin.srvUsed") + " " + s.mem.pct + "%";
      rows.push(detailRow(tv("admin.srvMemTotal"), humanBytes(s.mem.total)));
      rows.push(detailRow(tv("admin.srvMemUsed"), humanBytes(s.mem.used) + " (" + s.mem.pct + "%)"));
      rows.push(detailRow(tv("admin.srvMemFree"), humanBytes(s.mem.free)));
      rows.push(detailRow(tv("admin.srvMemShared"), humanBytes(s.mem.shared)));
      rows.push(detailRow(tv("admin.srvMemCache"), humanBytes((s.mem.buffers || 0) + (s.mem.cached || 0))));
      if (s.mem.swapTotal > 0) {
        rows.push(detailRow(tv("admin.srvSwap"),
          humanBytes(s.mem.swapTotal - s.mem.swapFree) + " / " + humanBytes(s.mem.swapTotal)));
      }
    } else if (kind === "disk") {
      label = t("admin.srvDisk") + (s.disk.mount && s.disk.mount !== "/" ? " · " + s.disk.mount : "");
      badge.textContent = t("admin.srvUsed") + " " + s.disk.pct + "%";
      rows.push(detailRow(tv("admin.srvMount"), (s.disk.mount || "/") + " (/)"));
      rows.push(detailRow(tv("admin.srvTotal"), humanBytes(s.disk.total)));
      rows.push(detailRow(tv("admin.srvFree"), humanBytes(s.disk.free)));
      rows.push(detailRow(tv("admin.srvUsed"), humanBytes(s.disk.used) + " (" + s.disk.pct + "%)"));
      rows.push(detailRow(tv("admin.srvDevice"), s.disk.device || "—"));
      rows.push(detailRow(tv("admin.srvFs"), (s.disk.fstype || "—")));
    }
    title.textContent = label + " · " + tv("admin.srvDetail");
    body.innerHTML = "";
    var head = el("div", "dt-head", tv("admin.srvDetailBase"));
    body.appendChild(head);
    rows.forEach(function (r) { body.appendChild(r); });
    modal.hidden = false;
  }

  function loadServer() {
    var app = $("app-view");
    if (!app || app.hidden) { return; }
    return get("server_stats").then(function (s) {
      srvLast = s;
      pushHist(srvHist.cpu, s.cpu);
      pushHist(srvHist.mem, s.mem.pct);
      pushHist(srvHist.rx, s.net.rxRate);
      pushHist(srvHist.tx, s.net.txRate);

      var gbox = $("srv-gauges");
      if (gbox) { renderGauges(s, gbox); }

      var meta = $("srv-meta");
      if (meta) {
        meta.textContent = t("admin.srvLoad") + " " + s.load.join(" / ")
          + " · ↓" + humanBytes(s.net.rxTotal) + " · ↑" + humanBytes(s.net.txTotal);
      }

      var upd = $("srv-updated");
      if (upd) { upd.textContent = new Date().toLocaleTimeString(); }

      renderLine("chart-sys", [
        { data: srvHist.cpu, color: "#ff4757", label: "CPU" },
        { data: srvHist.mem, color: "#4c8bf5", label: t("admin.srvMemShort") }
      ], 100, function (v) { return Math.round(v) + "%"; });
      renderLine("chart-net", [
        { data: srvHist.rx, color: "#2ecc71", label: "↓" },
        { data: srvHist.tx, color: "#ff9f43", label: "↑" }
      ], 0, fmtRate);
    }).catch(function () {});
  }

  function startServerPolling() {
    if (srvTimer) { clearInterval(srvTimer); }
    loadServer();
    srvTimer = setInterval(loadServer, 3000);
  }

  /** Bar chart (SVG) for uploads per day. */
  function renderUploadsChart(byDay) {
    var svg = $("chart-uploads");
    if (!svg) { return; }
    var W = 600, H = 170, PADL = 26, PADR = 8, PADB = 22, PADT = 18;
    var max = 0, total = 0;
    byDay.forEach(function (d) { total += d.n; if (d.n > max) { max = d.n; } });
    var top = max > 0 ? max : 1;
    var y0 = H - PADB;
    var span = y0 - PADT;
    var bw = (W - PADL - PADR) / Math.max(1, byDay.length);
    var parts = [];

    // Y axis: baseline, midpoint and peak (midpoint only when it stays distinct)
    var ticks = top <= 2 ? [0, 1] : [0, 0.5, 1];
    ticks.forEach(function (g) {
      var gy = PADT + span * (1 - g);
      parts.push('<line x1="' + PADL + '" x2="' + (W - PADR) + '" y1="' + gy.toFixed(1)
        + '" y2="' + gy.toFixed(1) + '" class="gl"/>');
      parts.push('<text x="' + (PADL - 6) + '" y="' + (gy + 3).toFixed(1)
        + '" text-anchor="end" class="ax">' + Math.round(top * g) + '</text>');
    });

    // Summary in the top-right corner so the scale is never ambiguous
    parts.push('<text x="' + (W - PADR) + '" y="' + (PADT - 7) + '" text-anchor="end" class="ax">'
      + tv('admin.chartSum', { n: total }) + '</text>');

    byDay.forEach(function (d, i) {
      var h = span * d.n / top;
      var x = PADL + i * bw + bw * 0.15;
      var w = bw * 0.7;
      var cx = PADL + i * bw + bw / 2;
      if (d.n > 0) {
        parts.push('<rect x="' + x.toFixed(1) + '" y="' + (y0 - h).toFixed(1)
          + '" width="' + w.toFixed(1) + '" height="' + Math.max(2, h).toFixed(1)
          + '" rx="3" fill="#ff4757" opacity=".85"><title>' + d.day + ' · ' + d.n + '</title></rect>');
        // value label above every non-empty bar
        parts.push('<text x="' + cx.toFixed(1) + '" y="' + (y0 - h - 4).toFixed(1)
          + '" text-anchor="middle" class="ax b">' + d.n + '</text>');
      }
      if (i % 2 === 0 || byDay.length <= 8) {
        parts.push('<text x="' + cx.toFixed(1) + '" y="' + (H - 6)
          + '" text-anchor="middle" class="ax">' + d.day + '</text>');
      }
    });
    svg.innerHTML = parts.join("");
  }

  /** Horizontal bars for the top-viewed list. */
  function renderTopBars(top) {
    var box = $("chart-top");
    if (!box) { return; }
    box.innerHTML = "";
    var max = 1;
    top.forEach(function (t) { if (t.views > max) { max = t.views; } });
    if (!top.length) {
      box.appendChild(el("p", "empty-note", t("admin.listEmpty")));
      return;
    }
    top.forEach(function (t) {
      var row = el("div", "top-bar-row");
      var name = el("span", "top-bar-name", (t.title || "—").slice(0, 22));
      name.title = t.title || "";
      var track = el("div", "top-bar-track");
      var fill = el("i");
      fill.style.width = Math.max(2, Math.round(100 * t.views / max)) + "%";
      track.appendChild(fill);
      var num = el("span", "top-bar-num", String(t.views));
      row.appendChild(name);
      row.appendChild(track);
      row.appendChild(num);
      box.appendChild(row);
    });
  }

  /* -------------------------------------------------------------- upload */
  var dropzone = $("dropzone");
  var fileInput = $("file-input");
  var uploadBtn = $("upload-btn");
  var progressBox = $("upload-progress");
  var progressFill = $("progress-fill");
  var progressText = $("progress-text");
  var progressPct = $("progress-pct");
  var picked = null;

  function setPicked(file) {
    picked = file || null;
    var note = $("picked");
    if (!note) { return; }
    if (!file) {
      note.hidden = true;
      note.textContent = "";
    } else {
      note.hidden = false;
      note.textContent = file.name + " · " + humanBytes(file.size);
      if (!$("f-title").value) {
        $("f-title").value = file.name.replace(/\.[^.]+$/, "").replace(/[._-]+/g, " ");
      }
    }
    if (uploadBtn) { uploadBtn.disabled = !picked || state.busy; }
  }

  if (dropzone && fileInput) {
    dropzone.addEventListener("click", function () { fileInput.click(); });
    dropzone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
    });
    ["dragenter", "dragover"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dropzone.classList.add("is-over");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dropzone.classList.remove("is-over");
      });
    });
    dropzone.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { setPicked(f); }
    });
  }
  if (fileInput) {
    fileInput.addEventListener("change", function () {
      setPicked(fileInput.files && fileInput.files[0]);
    });
  }

  function setProgress(pct, label) {
    if (!progressBox) { return; }
    progressBox.hidden = false;
    progressFill.style.width = Math.max(0, Math.min(100, pct)) + "%";
    progressPct.textContent = Math.round(pct) + "%";
    if (label) { progressText.textContent = label; }
  }

  function sigFor(file) {
    if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
      var text = file.name + "|" + file.size + "|" + (file.lastModified || 0);
      return window.crypto.subtle.digest("SHA-1", new TextEncoder().encode(text))
        .then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return ("0" + b.toString(16)).slice(-2);
          }).join("");
        })
        .catch(function () { return randomSig(file); });
    }
    return Promise.resolve(randomSig(file));
  }
  function randomSig(file) {
    var s = "";
    for (var i = 0; i < 32; i++) { s += Math.floor(Math.random() * 16).toString(16); }
    return s + String(file.size);
  }

  function uploadChunks(file, uploadId, received) {
    var offset = received;
    function step() {
      if (offset >= file.size) { return Promise.resolve(); }
      var end = Math.min(offset + CHUNK, file.size);
      var blob = file.slice(offset, end);
      return fetch(BASE + "/api/admin.php?a=upload_chunk", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "X-NOVA-UPLOAD": uploadId,
          "X-NOVA-CSRF": CSRF,
          "Content-Type": "application/octet-stream"
        },
        body: blob
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) { throw new Error(j.error || ("HTTP " + r.status)); }
          offset = Number(j.received) || end;
          setProgress(offset / file.size * 100, t("admin.uploading"));
          return step();
        });
      });
    }
    return step();
  }

  if (uploadBtn) {
    uploadBtn.addEventListener("click", function () {
      if (!picked || state.busy) { return; }
      state.busy = true;
      uploadBtn.disabled = true;
      var title = $("f-title").value.trim();
      var overview = $("f-overview").value.trim();
      var seriesId = Number($("f-series").value) || 0;
      var episodeNo = Number($("f-episode").value) || 0;
      var posterFile = ($("f-poster").files || [])[0] || null;
      var subFiles = Array.prototype.slice.call($("f-subs").files || []);
      var uploadId = "";

      setProgress(0, t("admin.uploading"));

      sigFor(picked)
        .then(function (sig) {
          return api("upload_init", { name: picked.name, size: picked.size, sig: sig });
        })
        .then(function (init) {
          uploadId = init.uploadId;
          return uploadChunks(picked, uploadId, init.received || 0);
        })
        .then(function () {
          setProgress(99, t("admin.assembling"));
          return api("upload_finish", {
            uploadId: uploadId, title: title, overview: overview,
            seriesId: seriesId, episodeNo: episodeNo
          });
        })
        .then(function (fin) {
          var id = fin.id;
          var jobs = [];
          if (posterFile) { jobs.push(postBinary("poster_upload", "id=" + id, posterFile)); }
          subFiles.forEach(function (f) {
            jobs.push(postBinary("sub_upload&id=" + id, "lang=" + encodeURIComponent(subLangFromName(f.name)),
              f, { "X-NOVA-EXT": subExtFromName(f.name) }));
          });
          return Promise.all(jobs).then(function () { return id; });
        })
        .then(function (id) {
          setProgress(100, t("admin.converting"));
          return pollJob(id, true);
        })
        .then(function () {
          toast(t("admin.ready"));
          picked = null;
          setPicked(null);
          fileInput.value = "";
          $("f-title").value = "";
          $("f-overview").value = "";
          $("f-poster").value = "";
          $("f-subs").value = "";
          progressBox.hidden = true;
          loadVideos();
          loadDash();
          switchTab("videos");
        })
        .catch(function (err) {
          progressText.textContent = "";
          toast(err.message || t("admin.failed"), true);
        })
        .then(function () {
          state.busy = false;
          uploadBtn.disabled = !picked;
        });
    });
  }

  function pollJob(id, inline) {
    return new Promise(function (resolve, reject) {
      var tries = 0;
      (function tick() {
        get("job", "id=" + id).then(function (j) {
          if (inline) {
            setProgress(j.state === "published" || j.state === "draft" ? 100 : (j.percent || 0),
              j.jobState === "running" || j.state === "processing" ? t("admin.converting") : t("admin.ready"));
          }
          if (j.state === "failed") { reject(new Error(j.error || t("admin.failed"))); return; }
          if (j.state === "draft" || j.state === "published") { resolve(j); return; }
          tries++;
          if (tries > 1800) { reject(new Error("timeout")); return; }
          setTimeout(tick, 1500);
        }).catch(reject);
      })();
    });
  }

  /* -------------------------------------------------------------- videos */
  var videoList = $("video-list");

  function statusBadge(status) {
    var key = status === "processing" || status === "failed" ? status : status;
    return el("span", "badge " + status, t("admin." + key));
  }

  function loadVideos() {
    var qs = "page=" + state.page + "&status=" + encodeURIComponent(state.status) +
      "&sort=" + encodeURIComponent(state.sort) + "&q=" + encodeURIComponent(state.q);
    return get("videos", qs).then(function (r) {
      state.videos = r.videos || [];
      state.page = r.page || 1;
      state.pages = r.pages || 1;
      state.total = r.total || 0;
      // drop selections that are no longer on screen
      var alive = {};
      state.videos.forEach(function (v) { alive[v.id] = true; });
      Object.keys(state.sel).forEach(function (id) { if (!alive[id]) { delete state.sel[id]; } });
      renderVideos();
      renderPager();
      renderBulk();
      var c = $("video-count");
      if (c) { c.textContent = tv("admin.total", { n: state.total }); }
      scheduleVideoPoll();
    }).catch(function () {});
  }

  /** Keep the video list live while a transcode is running (3s). */
  function scheduleVideoPoll() {
    if (state.videoTimer) { clearTimeout(state.videoTimer); state.videoTimer = null; }
    var busy = state.videos.some(function (v) { return v.status === "processing" || v.status === "queued"; });
    var panel = document.querySelector('[data-panel="videos"]');
    if (!busy || !panel || panel.hidden) { return; }
    state.videoTimer = setTimeout(function () { loadVideos(); }, 3000);
  }

  function renderVideos() {
    if (!videoList) { return; }
    videoList.innerHTML = "";
    if (!state.videos.length) {
      videoList.appendChild(el("p", "empty-note", t("admin.listEmpty")));
      return;
    }
    state.videos.forEach(function (v) { videoList.appendChild(videoRow(v)); });
  }

  function videoRow(v) {
    var row = el("div", "vrow");
    row.setAttribute("data-id", String(v.id));

    var check = el("label", "check");
    var cb = el("input");
    cb.type = "checkbox";
    cb.checked = !!state.sel[v.id];
    cb.addEventListener("change", function () {
      if (cb.checked) { state.sel[v.id] = true; } else { delete state.sel[v.id]; }
      renderBulk();
    });
    check.appendChild(cb);
    check.appendChild(iconCheck());

    var thumb = el("div", "vrow-thumb");
    if (v.poster) {
      var img = el("img");
      img.src = v.poster;
      img.alt = "";
      img.loading = "lazy";
      thumb.appendChild(img);
    } else {
      thumb.textContent = (v.title || "?").charAt(0).toUpperCase();
    }

    var main = el("div", "vrow-main");
    main.appendChild(el("p", "vrow-title", v.title));
    var meta = el("div", "vrow-meta");
    meta.appendChild(statusBadge(v.status));
    if (v.seriesName) {
      meta.appendChild(el("span", "", v.seriesName + (v.episodeNo ? " · EP " + v.episodeNo : "")));
      meta.appendChild(el("span", "dot"));
    }
    meta.appendChild(el("span", "", fmtDur(v.duration)));
    meta.appendChild(el("span", "dot"));
    meta.appendChild(el("span", "", humanBytes(v.size)));
    meta.appendChild(el("span", "dot"));
    meta.appendChild(el("span", "", t("admin.views") + " " + v.views));
    var busy = v.status === "processing" || v.status === "queued";
    if (busy) {
      meta.appendChild(el("span", "dot"));
      meta.appendChild(el("span", "",
        (v.status === "queued" ? t("admin.queued") : t("admin.converting")) + " " + (v.progress || 0) + "%"));
    }
    main.appendChild(meta);
    if (busy) {
      var pw = el("div", "vrow-prog");
      var pf = el("span");
      pf.style.width = Math.max(0, Math.min(100, v.progress || 0)) + "%";
      pw.appendChild(pf);
      main.appendChild(pw);
    }
    if (v.status === "failed" && v.error) {
      main.appendChild(el("p", "vrow-err", v.error));
    }

    var actions = el("div", "vrow-actions");
    if (v.status === "published") {
      actions.appendChild(button(t("admin.unpublish"), function () { setPublish(v, false); }));
    } else if (v.status === "draft") {
      actions.appendChild(button(t("admin.publish"), function () { setPublish(v, true); }, "primary"));
    } else if (v.status === "failed") {
      actions.appendChild(button(t("admin.retry"), function () { retryJob(v); }, "primary"));
    }
    if (!busy) {
      actions.appendChild(button(t("admin.edit"), function () { openVideo(v); }));
      actions.appendChild(featuredBtn("video", v));
    }
    if (v.hasHls) {
      var a = el("a", "mini-btn", t("admin.preview"));
      a.href = v.watchUrl;
      a.target = "_blank";
      a.rel = "noopener";
      actions.appendChild(a);
    }
    actions.appendChild(button(t("admin.delete"), function () { del(v); }, "danger"));

    row.appendChild(check);
    row.appendChild(thumb);
    row.appendChild(main);
    row.appendChild(actions);
    return row;
  }

  function iconCheck() {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "3");
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", "M4 12.5 9.5 18 20 6.5");
    svg.appendChild(p);
    return svg;
  }

  function renderPager() {
    var pager = $("video-pager");
    if (!pager) { return; }
    if (state.pages <= 1) { pager.hidden = true; pager.innerHTML = ""; return; }
    pager.hidden = false;
    pager.innerHTML = "";
    var prev = el("button", "", "← " + t("admin.prevPage"));
    prev.type = "button";
    prev.disabled = state.page <= 1;
    prev.addEventListener("click", function () { state.page--; loadVideos(); });
    var info = el("span", "", tv("admin.pageOf", { p: state.page, t: state.pages }));
    var next = el("button", "", t("admin.nextPage") + " →");
    next.type = "button";
    next.disabled = state.page >= state.pages;
    next.addEventListener("click", function () { state.page++; loadVideos(); });
    pager.appendChild(prev);
    pager.appendChild(info);
    pager.appendChild(next);
  }

  function renderBulk() {
    var bar = $("bulk-bar");
    if (!bar) { return; }
    var n = Object.keys(state.sel).length;
    bar.hidden = n === 0;
    var c = $("bulk-count");
    if (c) { c.textContent = tv("admin.selected", { n: n }); }
  }

  var bulkClear = $("bulk-clear");
  if (bulkClear) {
    bulkClear.addEventListener("click", function () {
      state.sel = {};
      loadVideos();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-bulk]"), function (b) {
    b.addEventListener("click", function () {
      var op = b.getAttribute("data-bulk");
      var ids = Object.keys(state.sel).map(Number);
      if (!ids.length) { return; }
      if (op === "delete" && !window.confirm(t("admin.confirmDelete") + "\n\n" + ids.length)) { return; }
      b.disabled = true;
      api("video_bulk", { ids: ids, op: op }).then(function (r) {
        toast(tv("admin.bulkDone", { n: r.done }));
        state.sel = {};
        loadVideos();
        loadDash();
        refreshStorage();
      }).catch(function (e) {
        toast(e.message, true);
      }).then(function () { b.disabled = false; });
    });
  });

  /* filter + sort wiring */
  var qInput = $("v-q");
  var statusSel = $("v-status");
  var sortSel = $("v-sort");
  var qTimer = null;

  if (qInput) {
    qInput.addEventListener("input", function () {
      clearTimeout(qTimer);
      qTimer = setTimeout(function () {
        state.q = qInput.value.trim();
        state.page = 1;
        loadVideos();
      }, 260);
    });
  }
  if (statusSel) {
    statusSel.addEventListener("change", function () {
      state.status = statusSel.value;
      state.page = 1;
      loadVideos();
    });
  }
  if (sortSel) {
    sortSel.addEventListener("change", function () {
      state.sort = sortSel.value;
      state.page = 1;
      loadVideos();
    });
  }

  function setPublish(v, on) {
    api("video_publish", { id: v.id, publish: on })
      .then(function () {
        toast(t("admin.saved"));
        loadVideos();
        loadDash();
      })
      .catch(function (e) {
        toast(e.data && e.data.error === "not ready" ? t("admin.processing") : e.message, true);
      });
  }

  /** Star/unstar a series or video as homepage featured (carousel). */
  function toggleFeatured(kind, item) {
    var on = !item.featured;
    api("featured_toggle", { kind: kind, id: item.id, featured: on ? 1 : 0 })
      .then(function (r) {
        item.featured = r.featured;
        toast(on ? t("admin.featuredOn") : t("admin.featuredOff"));
        if (kind === "series") { renderSeries(); } else { renderVideos(); }
      })
      .catch(function (e) { toast(e.message, true); });
  }

  /** Star toggle button shared by the video rows and the series cards. */
  function featuredBtn(kind, item) {
    var b = button(item.featured ? "★" : "☆", function () { toggleFeatured(kind, item); },
      "star" + (item.featured ? " on" : ""));
    b.title = t("admin.featured");
    b.setAttribute("aria-label", t("admin.featured"));
    return b;
  }

  function retryJob(v) {
    api("retry_job", { id: v.id })
      .then(function () {
        loadVideos();
        pollJob(v.id).then(function () { loadVideos(); loadDash(); })
          .catch(function () { loadVideos(); loadDash(); });
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function del(v) {
    if (!window.confirm(t("admin.confirmDelete") + "\n\n" + v.title)) { return; }
    api("video_delete", { id: v.id })
      .then(function () {
        toast(t("admin.saved"));
        loadVideos();
        loadDash();
        refreshStorage();
      })
      .catch(function (e) { toast(e.message, true); });
  }

  /* --------------------------------------------------- video edit modal */
  var videoModal = $("video-modal");
  var videoForm = $("video-form");
  var editing = null;

  /* ------------------------------------------------------- TMDB matching */
  function tmdbStatusText(v) {
    if (v && v.tmdbId) {
      return tv("admin.tmdbMatched") + " · TMDB " + v.tmdbId + " (" + (v.tmdbType || "tv").toUpperCase() + ")";
    }
    return tv("admin.tmdbNone");
  }

  /** Wire one modal's TMDB search box. getTarget() → {kind,id,episode}. */
  function tmdbBind(prefix, getTarget) {
    var qEl = $(prefix + "-tmdb-q"), btn = $(prefix + "-tmdb-search"),
        box = $(prefix + "-tmdb-results"), status = $(prefix + "-tmdb-status");
    if (!btn || !box) { return; }
    function run() {
      var q = (qEl.value || "").trim();
      var target = getTarget();
      if (!q || !target) { return; }
      btn.disabled = true;
      box.hidden = true;
      box.innerHTML = "";
      var types = target.kind === "series" ? ["tv"]
        : (target.episode ? ["tv"] : ["tv", "movie"]);
      Promise.all(types.map(function (ty) {
        return get("scraper_search", "q=" + encodeURIComponent(q) + "&type=" + ty)
          .then(function (r) { return r.results || []; })
          .catch(function () { return []; });
      })).then(function (all) {
        var results = [];
        all.forEach(function (rs) { results = results.concat(rs); });
        if (!results.length) { status.textContent = tv("admin.tmdbNoRes"); return; }
        status.textContent = "";
        results.slice(0, 8).forEach(function (it) {
          var row = el("div", "tmdb-item");
          var img = el("img", "tmdb-poster");
          if (it.poster) { img.src = "https://image.tmdb.org/t/p/w92" + it.poster; }
          img.loading = "lazy";
          img.alt = "";
          row.appendChild(img);
          var mid = el("div", "tmdb-mid");
          var name = it.title + (it.original && it.original !== it.title ? " (" + it.original + ")" : "");
          mid.appendChild(el("p", "tmdb-name", name));
          var metaParts = [];
          if (it.year) { metaParts.push(String(it.year)); }
          if (it.rating && it.rating !== "0.0") { metaParts.push("★ " + it.rating); }
          metaParts.push(it.type === "movie" ? tv("admin.tmdbMovie") : tv("admin.tmdbTv"));
          mid.appendChild(el("p", "tmdb-meta", metaParts.join(" · ")));
          row.appendChild(mid);
          row.appendChild(button(tv("admin.tmdbApply"), function () {
            Array.prototype.forEach.call(row.querySelectorAll("button"), function (b) { b.disabled = true; });
            api("scraper_apply", {
              target: target.kind,
              id: target.id,
              ref: String(it.id),
              type: it.type,
              season: 1,
              episode: target.episode || 0
            }).then(function (rr) {
              toast(tv("admin.tmdbApplied") + (rr.title ? " — " + rr.title : ""));
              status.textContent = tmdbStatusText({ tmdbId: it.id, tmdbType: it.type });
              box.hidden = true;
              if (target.kind === "video") { loadVideos(); } else { loadSeries(); }
            }).catch(function (e) {
              toast(e.message, true);
              status.textContent = "";
              Array.prototype.forEach.call(row.querySelectorAll("button"), function (b) { b.disabled = false; });
            });
          }, "primary"));
          box.appendChild(row);
        });
        box.hidden = false;
      }).then(function () { btn.disabled = false; });
    }
    btn.addEventListener("click", run);
    qEl.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); run(); } });
  }

  function fillSeriesSelect(sel, currentId) {
    if (!sel) { return; }
    sel.innerHTML = "";
    var o0 = el("option", "", t("admin.standalone"));
    o0.value = "0";
    sel.appendChild(o0);
    state.series.forEach(function (s) {
      var o = el("option", "", s.title);
      o.value = String(s.id);
      if (currentId && Number(currentId) === s.id) { o.selected = true; }
      sel.appendChild(o);
    });
    if (!currentId) { o0.selected = true; }
  }

  function openVideo(v) {
    if (!videoModal) { return; }
    editing = v;
    $("e-id").value = String(v.id);
    $("e-title").value = v.title || "";
    $("e-overview").value = v.overview || "";
    $("e-episode").value = String(v.episodeNo || 0);
    fillSeriesSelect($("e-series"), v.seriesId);
    $("e-poster").value = "";
    $("e-sub-lang").value = "";
    $("e-sub-file").value = "";
    $("video-err").classList.add("is-hidden");
    var ts = $("e-tmdb-status");
    if (ts) { ts.textContent = tmdbStatusText(v); }
    var tq = $("e-tmdb-q");
    if (tq && v.title) { tq.value = v.title; }
    var tr = $("e-tmdb-results");
    if (tr) { tr.hidden = true; tr.innerHTML = ""; }
    loadSubs(v.id);
    videoModal.hidden = false;
    $("e-title").focus();
  }

  function loadSubs(videoId) {
    var box = $("e-subs");
    if (!box) { return; }
    box.innerHTML = "";
    get("sub_list", "id=" + videoId).then(function (r) {
      box.innerHTML = "";
      if (!r.subtitles.length) {
        box.appendChild(el("p", "empty-note", t("admin.subsNone")));
        return;
      }
      r.subtitles.forEach(function (s) {
        var row = el("div", "sub-row");
        row.appendChild(el("span", "lang", s.lang));
        row.appendChild(el("span", "path", s.path));
        row.appendChild(button(t("admin.deleteSub"), function () {
          api("sub_delete", { id: s.id }).then(function () {
            toast(t("admin.subDeleted"));
            loadSubs(videoId);
          }).catch(function (e) { toast(e.message, true); });
        }, "danger"));
        box.appendChild(row);
      });
    }).catch(function () {});
  }

  var subAddBtn = $("e-sub-add");
  if (subAddBtn) {
    subAddBtn.addEventListener("click", function () {
      if (!editing) { return; }
      var file = ($("e-sub-file").files || [])[0];
      var lang = ($("e-sub-lang").value || "").trim().toLowerCase() ||
        (file ? subLangFromName(file.name) : "");
      if (!file || !lang) { toast(t("admin.subsAdd"), true); return; }
      subAddBtn.disabled = true;
      postBinary("sub_upload&id=" + editing.id, "lang=" + encodeURIComponent(lang),
        file, { "X-NOVA-EXT": subExtFromName(file.name) })
        .then(function () {
          toast(t("admin.saved"));
          $("e-sub-file").value = "";
          $("e-sub-lang").value = "";
          loadSubs(editing.id);
        })
        .catch(function (e) { toast(e.message, true); })
        .then(function () { subAddBtn.disabled = false; });
    });
  }

  tmdbBind("e", function () {
    if (!editing) { return null; }
    return { kind: "video", id: editing.id, episode: Number($("e-episode").value) || 0 };
  });

  if (videoForm) {
    videoForm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!editing) { return; }
      var id = editing.id;
      var tasks = [api("video_update", {
        id: id,
        title: $("e-title").value.trim(),
        overview: $("e-overview").value.trim(),
        seriesId: Number($("e-series").value) || 0,
        episodeNo: Number($("e-episode").value) || 0
      })];
      var pf = ($("e-poster").files || [])[0];
      if (pf) { tasks.push(postBinary("poster_upload", "id=" + id, pf)); }
      Promise.all(tasks).then(function () {
        toast(t("admin.saved"));
        videoModal.hidden = true;
        editing = null;
        loadVideos();
        loadDash();
      }).catch(function (err) {
        var box = $("video-err");
        box.textContent = err.message;
        box.classList.remove("is-hidden");
      });
    });
  }

  /* ---------------------------------------------------------------- series */
  var seriesList = $("series-list");

  function loadSeries() {
    return get("series_list").then(function (r) {
      state.series = r.series || [];
      renderSeries();
      fillSeriesSelect($("f-series"), null);
      fillSeriesSelect($("e-series"), null);
    }).catch(function () {});
  }

  function renderSeries() {
    if (!seriesList) { return; }
    seriesList.innerHTML = "";
    if (!state.series.length) {
      seriesList.appendChild(el("p", "empty-note", t("admin.seriesEmpty")));
      return;
    }
    state.series.forEach(function (s) {
      var card = el("div", "series-card");
      var art = el("div", "art");
      if (s.poster) {
        var img = el("img");
        img.src = s.poster;
        img.alt = "";
        img.loading = "lazy";
        art.appendChild(img);
      } else {
        art.textContent = (s.title || "?").charAt(0).toUpperCase();
      }
      card.appendChild(art);

      var mid = el("div", "vrow-main");
      mid.appendChild(el("p", "vrow-title", s.title));
      var meta = el("div", "vrow-meta");
      meta.appendChild(statusBadge(s.status));
      meta.appendChild(el("span", "", tv("admin.episodesCount", { n: s.episodes })));
      if (s.year) { meta.appendChild(el("span", "dot")); meta.appendChild(el("span", "", s.year)); }
      if (s.rating) { meta.appendChild(el("span", "dot")); meta.appendChild(el("span", "", "★ " + s.rating)); }
      mid.appendChild(meta);
      card.appendChild(mid);

      var actions = el("div", "vrow-actions");
      if (s.status === "published") {
        actions.appendChild(button(t("admin.unpublish"), function () { seriesPublish(s, false); }));
      } else {
        actions.appendChild(button(t("admin.publish"), function () { seriesPublish(s, true); }, "primary"));
      }
      actions.appendChild(button(t("admin.edit"), function () { openSeries(s); }));
      actions.appendChild(featuredBtn("series", s));
      var a = el("a", "mini-btn", t("admin.preview"));
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener";
      actions.appendChild(a);
      actions.appendChild(button(t("admin.delete"), function () { delSeries(s); }, "danger"));
      card.appendChild(actions);

      seriesList.appendChild(card);
    });
  }

  function seriesPublish(s, on) {
    api("series_publish", { id: s.id, publish: on })
      .then(function () { toast(t("admin.saved")); loadSeries(); })
      .catch(function (e) { toast(e.message, true); });
  }

  function delSeries(s) {
    if (!window.confirm(t("admin.confirmDeleteSeries") + "\n\n" + s.title)) { return; }
    api("series_delete", { id: s.id })
      .then(function () { toast(t("admin.saved")); loadSeries(); loadVideos(); })
      .catch(function (e) { toast(e.message, true); });
  }

  var seriesModal = $("series-modal");
  var seriesForm = $("series-form");
  var editingSeries = null;

  function openSeries(s) {
    if (!seriesModal) { return; }
    editingSeries = s || null;
    $("series-modal-title").textContent = s ? t("admin.editSeries") : t("admin.newSeries");
    $("s-id").value = s ? String(s.id) : "";
    $("s-title").value = s ? s.title : "";
    $("s-overview").value = s ? (s.overview || "") : "";
    $("s-year").value = s && s.year ? String(s.year) : "";
    $("s-rating").value = s ? (s.rating || "") : "";
    $("s-genres").value = s ? (s.genres || "") : "";
    $("s-poster").value = "";
    $("s-backdrop").value = "";
    // artwork can only be attached once the row exists
    $("s-art-fields").hidden = !s;
    $("series-err").classList.add("is-hidden");
    var stf = $("s-tmdb-fields");
    if (stf) { stf.hidden = !s; }
    var sts = $("s-tmdb-status");
    if (sts) { sts.textContent = s ? tmdbStatusText(s) : ""; }
    var stq = $("s-tmdb-q");
    if (stq) { stq.value = s ? s.title : ""; }
    var str2 = $("s-tmdb-results");
    if (str2) { str2.hidden = true; str2.innerHTML = ""; }
    seriesModal.hidden = false;
    $("s-title").focus();
  }

  var seriesNewBtn = $("series-new");
  if (seriesNewBtn) {
    seriesNewBtn.addEventListener("click", function () { openSeries(null); });
  }

  if (seriesForm) {
    seriesForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var body = {
        id: Number($("s-id").value) || 0,
        title: $("s-title").value.trim(),
        overview: $("s-overview").value.trim(),
        year: Number($("s-year").value) || 0,
        rating: $("s-rating").value.trim(),
        genres: $("s-genres").value.trim()
      };
      api("series_save", body).then(function (r) {
        var id = r.id;
        var jobs = [];
        var p = ($("s-poster").files || [])[0];
        var b = ($("s-backdrop").files || [])[0];
        if (p) { jobs.push(postBinary("poster_upload", "target=series&kind=poster&id=" + id, p)); }
        if (b) { jobs.push(postBinary("poster_upload", "target=series&kind=backdrop&id=" + id, b)); }
        return Promise.all(jobs).then(function () { return id; });
      }).then(function () {
        toast(t("admin.saved"));
        seriesModal.hidden = true;
        editingSeries = null;
        loadSeries();
      }).catch(function (err) {
        var box = $("series-err");
        box.textContent = err.message;
        box.classList.remove("is-hidden");
      });
    });
  }

  tmdbBind("s", function () {
    return editingSeries ? { kind: "series", id: editingSeries.id, episode: 0 } : null;
  });

  /* ------------------------------------------------------------ password */
  var passModal = $("pass-modal");
  var passBtn = $("pass-btn");
  if (passBtn) {
    passBtn.addEventListener("click", function () {
      passModal.hidden = false;
      $("pass-err").classList.add("is-hidden");
      $("pass-cur").value = "";
      $("pass-new").value = "";
      $("pass-cur").focus();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-close-modal]"), function (b) {
    b.addEventListener("click", function () {
      var md = b.closest(".modal");
      if (md) { md.hidden = true; }
      passModal.hidden = true;
      if (videoModal) { videoModal.hidden = true; }
      if (seriesModal) { seriesModal.hidden = true; }
      var sm2 = $("settings-modal");
      if (sm2) { sm2.hidden = true; }
    });
  });
  var srvDetailModal = $("srv-detail-modal");
  if (srvDetailModal) {
    srvDetailModal.addEventListener("click", function (e) {
      if (e.target === srvDetailModal) { srvDetailModal.hidden = true; }
    });
  }
  var gaugesBox = $("srv-gauges");
  if (gaugesBox) {
    gaugesBox.addEventListener("click", function (e) {
      var card = e.target.closest(".gauge-card");
      if (card && srvLast) { openSrvDetail(card.getAttribute("data-g"), srvLast); }
    });
  }
  [passModal, videoModal, seriesModal].forEach(function (m) {
    if (!m) { return; }
    m.addEventListener("click", function (e) {
      if (e.target === m) { m.hidden = true; }
    });
  });
  var settingsModal = $("settings-modal");
  if (settingsModal) {
    settingsModal.addEventListener("click", function (e) {
      if (e.target === settingsModal) { settingsModal.hidden = true; }
    });
  }
  var settingsBtn = $("settings-btn");
  var settingsBtn = $("settings-btn");
  var iconInput = $("set-site-icon");
  var iconData = null;
  if (iconInput) {
    iconInput.addEventListener("change", function () {
      iconData = null;
      var err = $("settings-err");
      err.classList.add("is-hidden");
      var f = iconInput.files && iconInput.files[0];
      if (!f) { $("set-icon-status").textContent = ""; return; }
      if (f.size > 64 * 1024) {
        err.textContent = t("admin.siteIconTooBig");
        err.classList.remove("is-hidden");
        iconInput.value = "";
        return;
      }
      var rd = new FileReader();
      rd.onload = function () {
        iconData = String(rd.result || "");
        $("set-icon-status").textContent = f.name;
      };
      rd.readAsDataURL(f);
    });
  }
  if (settingsBtn) {
    settingsBtn.addEventListener("click", function () {
      $("set-tmdb-token").value = "";
      $("settings-err").classList.add("is-hidden");
      iconData = null;
      if (iconInput) { iconInput.value = ""; }
      get("settings_get").then(function (r) {
        var st = $("set-tmdb-status");
        if (st) {
          st.textContent = r.hasToken
            ? tv("admin.tmdbTokenSet") + " · " + r.masked
            : tv("admin.tmdbTokenNone");
        }
        $("set-site-title").value = r.siteTitle || "";
        $("set-site-tagline").value = r.siteTagline || "";
        $("set-site-accent").value = r.siteAccent || "#ff4757";
        var ic = $("set-icon-status");
        if (ic) {
          ic.textContent = r.siteIcon ? tv("admin.siteIconSet") : tv("admin.siteIconDefault");
        }
        $("set-scraper-source").value = r.scraperSource || "tmdb";
        $("set-omdb-key").value = r.omdbKey || "";
        $("set-ai-enabled").checked = !!r.aiEnabled;
        $("set-ai-key").value = "";
        $("set-ai-key").placeholder = r.aiKeySet ? tv("admin.aiKeySet") : "sk-…";
        $("set-ai-base").value = r.aiBase || "https://api.deepseek.com";
        var aiModel = r.aiModel || "deepseek-flash";
        var modelSel = $("set-ai-model");
        var customField = $("set-ai-model-custom-field");
        var known = Array.prototype.some.call(modelSel.options, function (o) { return o.value === aiModel; });
        if (known) {
          modelSel.value = aiModel;
          if (customField) { customField.hidden = true; }
        } else {
          modelSel.value = "__custom";
          if (customField) {
            customField.hidden = false;
            $("set-ai-model-custom").value = aiModel;
          }
        }
        var ais = $("set-ai-status");
        if (ais) { ais.textContent = ""; }
      }).catch(function () {});
      settingsModal.hidden = false;
      $("set-site-title").focus();
    });
  }
  var settingsForm = $("settings-form");
  /* Effective AI model: dropdown value, or the custom name when "custom" is picked. */
  function aiModelValue() {
    var sel = $("set-ai-model");
    if (!sel) { return "deepseek-chat"; }
    return sel.value === "__custom" ? $("set-ai-model-custom").value.trim() : sel.value;
  }
  var modelSel = $("set-ai-model");
  if (modelSel) {
    modelSel.addEventListener("change", function () {
      var customField = $("set-ai-model-custom-field");
      if (customField) { customField.hidden = modelSel.value !== "__custom"; }
    });
  }
  /* "Refresh list": pull the live model list from the configured AI endpoint. */
  var modelsBtn = $("set-ai-models-btn");
  if (modelsBtn) {
    modelsBtn.addEventListener("click", function () {
      var st = $("set-ai-status");
      modelsBtn.disabled = true;
      if (st) { st.textContent = tv("admin.aiFetching"); }
      api("ai_models").then(function (r) {
        var list = r.models || [];
        if (!list.length) { throw new Error(tv("admin.aiFetchFail")); }
        var cur = modelSel.value === "__custom"
          ? $("set-ai-model-custom").value.trim()
          : modelSel.value;
        modelSel.innerHTML = "";
        var found = false;
        list.forEach(function (m) {
          var o = document.createElement("option");
          o.value = m.id;
          o.textContent = m.id + (m.name ? " — " + m.name : "");
          if (m.id === cur) { found = true; }
          modelSel.appendChild(o);
        });
        var oc = document.createElement("option");
        oc.value = "__custom";
        oc.textContent = tv("admin.aiModelCustom");
        modelSel.appendChild(oc);
        if (found) {
          modelSel.value = cur;
          $("set-ai-model-custom-field").hidden = true;
        } else {
          modelSel.value = "__custom";
          $("set-ai-model-custom-field").hidden = false;
          $("set-ai-model-custom").value = cur;
        }
        if (st) { st.textContent = tv("admin.aiFetchOk") + " (" + list.length + ")"; }
      }).catch(function (ex) {
        if (st) { st.textContent = tv("admin.aiFetchFail") + " · " + ex.message; }
      }).then(function () { modelsBtn.disabled = false; });
    });
  }
  var aiTestBtn = $("set-ai-test");
  if (aiTestBtn) {
    aiTestBtn.addEventListener("click", function () {
      var st = $("set-ai-status");
      aiTestBtn.disabled = true;
      if (st) { st.textContent = tv("admin.aiTesting"); }
      api("settings_save", {
        aiEnabled: $("set-ai-enabled").checked,
        aiKey: $("set-ai-key").value.trim(),
        aiBase: $("set-ai-base").value.trim(),
        aiModel: aiModelValue()
      }).then(function () {
        return api("ai_test", {});
      }).then(function (r) {
        if (st) { st.textContent = tv("admin.aiTestOk"); }
      }).catch(function (ex) {
        if (st) { st.textContent = (tv("admin.aiTestFail") + " · " + ex.message).slice(0, 160); }
      }).then(function () { aiTestBtn.disabled = false; });
    });
  }
  if (settingsForm) {
    settingsForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var err = $("settings-err");
      var payload = {
        tmdbToken: $("set-tmdb-token").value.trim(),
        siteTitle: $("set-site-title").value.trim(),
        siteTagline: $("set-site-tagline").value.trim(),
        siteAccent: $("set-site-accent").value,
        scraperSource: $("set-scraper-source").value,
        omdbKey: $("set-omdb-key").value.trim(),
        aiEnabled: $("set-ai-enabled").checked,
        aiBase: $("set-ai-base").value.trim(),
        aiModel: aiModelValue()
      };
      var aiKey = $("set-ai-key").value.trim();
      if (aiKey) { payload.aiKey = aiKey; }
      if (iconData) { payload.siteIcon = iconData; }
      api("settings_save", payload)
        .then(function () {
          settingsModal.hidden = true;
          toast(t("admin.saved"));
        })
        .catch(function (ex) {
          err.textContent = ex.message;
          err.classList.remove("is-hidden");
        });
    });
  }
  var passForm = $("pass-form");
  if (passForm) {
    passForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var err = $("pass-err");
      api("password", { current: $("pass-cur").value, next: $("pass-new").value })
        .then(function () {
          passModal.hidden = true;
          toast(t("admin.passChanged"));
        })
        .catch(function (ex) {
          err.textContent = ex.message;
          err.classList.remove("is-hidden");
        });
    });
  }

  /* --------------------------------------------------------------- start */
  if (CFG.loggedIn) {
    showApp();
  } else {
    showLogin();
    var u = loginForm && loginForm.querySelector('input[name="username"]');
    if (u) { u.focus(); }
  }
})();
