/* NOVA STREAM 后台（原生 JS，无框架）
 *
 * 分区对齐 PHP 版后台：总览 / 上传 / 视频 / 剧集 / 设置。
 * 接口前缀按部署形态推导：/go/admin/ → /go/api，/admin/ → /api。
 * 移动端：侧栏变顶部横向 tab，表格行变卡片（CSS 用 data-label 实现）。
 */
(function () {
  'use strict';

  var API = window.__NOVA_API || ((location.pathname.split('/admin')[0] || '') + '/api');
  var TOKEN_KEY = 'nova:go-admin-token';
  var token = '';
  var state = {
    view: 'dash',
    page: 1, q: '', status: '', sort: 'new',
    seriesPage: 1, seriesQ: ''
  };
  var LANGS = [['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어'], ['es', 'Español'],
               ['fr', 'Français'], ['de', 'Deutsch'], ['ru', 'Русский'], ['fil', 'Filipino']];

  /* ---------------------------------------------------------------- 工具 */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function el(tag, attrs, html) {
    var n = document.createElement(tag);
    if (attrs) { Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); }); }
    if (html != null) { n.innerHTML = html; }
    return n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, isErr) {
    var t = el('div', { class: 'toast' + (isErr ? ' err' : '') }, esc(msg));
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3400);
  }
  function fmtBytes(n) {
    if (!n) { return '0 B'; }
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
  }
  function fmtDur(sec) {
    if (!sec) { return '-'; }
    var m = Math.round(sec / 60);
    if (m < 60) { return m + ' 分钟'; }
    return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
  }
  function ago(ts) {
    if (!ts) { return '-'; }
    var d = Math.floor(Date.now() / 1000 - ts);
    if (d < 60) { return '刚刚'; }
    if (d < 3600) { return Math.floor(d / 60) + ' 分钟前'; }
    if (d < 86400) { return Math.floor(d / 3600) + ' 小时前'; }
    return Math.floor(d / 86400) + ' 天前';
  }
  function fmtUptime(sec) {
    if (!sec) { return '-'; }
    var d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return (d ? d + ' 天 ' : '') + h + ' 小时 ' + m + ' 分';
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    if (token) { headers.Authorization = 'Bearer ' + token; }
    var body = opts.body;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(API + path, { method: opts.method || 'GET', headers: headers, body: body })
      .then(function (r) {
        if (r.status === 401) { logout(); throw new Error('登录已过期'); }
        return r.json().then(function (j) {
          if (!r.ok) { throw new Error((j.error && j.error.message) || ('HTTP ' + r.status)); }
          return j.data;
        });
      });
  }

  /* ---------------------------------------------------------------- 登录 */
  function login() {
    var u = $('#lg-user').value.trim();
    var p = $('#lg-pass').value;
    $('#lg-btn').disabled = true;
    fetch(API + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u, password: p })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.data || !j.data.token) { throw new Error((j.error && j.error.message) || '登录失败'); }
      token = j.data.token;
      localStorage.setItem(TOKEN_KEY, token);
      showApp();
    }).catch(function (e) { toast(e.message, true); })
      .then(function () { $('#lg-btn').disabled = false; });
  }

  function logout() {
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
  }

  function showApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    render();
  }

  /* ---------------------------------------------------------------- 路由 */
  function render() {
    $$('#side a[data-view]').forEach(function (a) {
      a.classList.toggle('on', a.dataset.view === state.view);
    });
    if (state.view === 'dash') { renderDash(); }
    else if (state.view === 'upload') { renderUpload(); }
    else if (state.view === 'videos') { renderVideos(); }
    else if (state.view === 'series') { renderSeries(); }
    else { renderSettings(); }
  }

  /* ---------------------------------------------------------------- 总览 */
  /* ------------------------------------------------------------ 小图形 */
  var hist = { cpu: [], mem: [], rx: [], tx: [] };
  var HIST_MAX = 200;                       // 最多留 200 点（约 10 分钟）
  var chartPref = { win: 60, cpu: true, mem: true, rx: true, tx: true };  // 自定义：窗口与曲线显隐
  var POLL_KEY = 'nova:admin:poll';
  var pollMs = (function () {
    try {
      var v = Number(localStorage.getItem(POLL_KEY));
      if ([1000, 3000, 10000, 30000, 60000, 300000].indexOf(v) >= 0) { return v; }
    } catch (e) {}
    return 3000;
  })();

  // 圆环：pct 0~100，点击可打开详情
  function ring(id, label, pct, sub) {
    var r = 26, c = 2 * Math.PI * r;
    var off = c - (Math.max(0, Math.min(100, pct)) / 100) * c;
    return '<button type="button" class="ring" id="' + id + '" data-ring="' + id + '">' +
      '<svg viewBox="0 0 64 64" aria-hidden="true">' +
        '<circle class="ring-bg" cx="32" cy="32" r="' + r + '"/>' +
        '<circle class="ring-fg" cx="32" cy="32" r="' + r + '" ' +
          'stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
      '</svg>' +
      '<span class="ring-v" id="' + id + '-v">' + Math.round(pct) + '%</span>' +
      '<span class="ring-l">' + esc(label) + '</span>' +
      (sub ? '<span class="ring-s" id="' + id + '-s">' + esc(sub) + '</span>' : '') +
    '</button>';
  }

  // 折线图：series = [{pts:[0..max], cls}]
  function spark(series, max, h) {
    h = h || 56;
    var w = 300;
    var lines = series.map(function (sr) {
      var pts = sr.pts;
      if (!pts.length) { return ''; }
      var d = pts.map(function (v, i) {
        var x = pts.length === 1 ? w : (i / (pts.length - 1)) * w;
        var y = h - Math.max(0, Math.min(1, v / (max || 1))) * (h - 4) - 2;
        return (i ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      return '<path class="' + (sr.cls || '') + '" d="' + d + '"/>';
    }).join('');
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' + lines + '</svg>';
  }

  // 柱状图（每日上传量）
  function bars(items) {
    if (!items || !items.length) { return '<p class="empty">还没有数据</p>'; }
    var max = Math.max.apply(null, items.map(function (i) { return i.count; })) || 1;
    return '<div class="bars">' + items.map(function (i, idx) {
      var hh = Math.round((i.count / max) * 100);
      return '<div class="bar" title="' + i.date + ' · ' + i.count + ' 个">' +
        '<span style="height:' + Math.max(3, hh) + '%"></span>' +
        '<em>' + (idx % 2 === 0 ? i.date.slice(5) : '') + '</em></div>';
    }).join('') + '</div>';
  }

  function renderDash() {
    var main = $('#main');
    main.innerHTML = '<div class="head"><h2>总览</h2><span class="stat" id="dsub">加载中…</span>' +
      '<span class="spacer"></span><button id="drefresh">刷新</button></div><div id="dbody"></div>';
    $('#drefresh').onclick = renderDash;

    Promise.all([
      api('/admin/stats'),
      api('/admin/stats/uploads?days=14')
    ]).then(function (res) {
      var d = res[0], ups = res[1];
      $('#dsub').textContent = '共 ' + d.videos + ' 个视频 · ' + d.series + ' 部剧集';
      var s = d.server;
      var memPct = s.mem_total ? Math.round((s.mem_total - s.mem_avail) / s.mem_total * 100) : 0;
      var diskPct = s.disk_total ? Math.round(s.disk_used / s.disk_total * 100) : 0;
      var loadPct = s.cores ? Math.min(100, Math.round(s.load1 / s.cores * 100)) : 0;

      // 首次加载先铺 12 个当前值：图不会空白一片，之后每 3 秒把新点接在后面
      hist.cpu = fill(s.cpu_percent);
      hist.mem = fill(memPct);
      hist.rx = fill(s.net_rx || 0);
      hist.tx = fill(s.net_tx || 0);

      $('#dbody').innerHTML =
        '<div class="kpis">' +
          kpi('视频总数', d.videos) +
          kpi('已发布', d.published, 'ok') +
          kpi('草稿', d.draft) +
          kpi('转码中', d.processing, d.processing ? 'warn' : '') +
          kpi('总播放', d.views) +
          kpi('库内体积', fmtBytes(d.storage)) +
        '</div>' +

        '<section class="card"><div class="card-h"><h3>服务器状态</h3>' +
          pollSwitch() +
          '<button class="link" id="d-detail">查看详情 →</button></div><div class="card-b">' +
          '<div class="rings">' +
            ring('r-cpu', 'CPU', s.cpu_percent, s.cores + ' 核') +
            ring('r-mem', '内存', memPct, fmtBytes(s.mem_total)) +
            (s.disk_total ? ring('r-disk', '磁盘', diskPct, fmtBytes(s.disk_total)) : '') +
            ring('r-load', '负载', loadPct, s.load1.toFixed(2)) +
          '</div>' +
          '<div class="kv"><span>运行时间</span><span id="kv-uptime">' + esc(fmtUptime(s.uptime_sec)) + '</span></div>' +
          '<div class="kv"><span>网络（下载 / 上传）</span><span id="kv-net">' +
            esc(fmtRate(s.net_rx) + ' / ' + fmtRate(s.net_tx)) + '</span></div>' +
          '<div class="kv"><span>Go 服务内存</span><span id="kv-gor">' + esc(fmtBytes(s.go_rss || 0)) + '</span></div>' +
          '<div class="kv"><span>转码队列</span><span id="kv-queue">' + d.queue_depth + ' 个待处理</span></div>' +
        '</div></section>' +

        '<div class="cols">' +
          '<section class="card"><div class="card-h"><h3>CPU / 内存</h3>' + winSwitch() + '</div>' +
            '<div class="card-b"><div id="chart-sys">' + drawSys() + '</div>' +
            '<div class="legend">' +
              '<button class="legend-b lg-cpu' + (chartPref.cpu ? '' : ' off') + '" data-series="cpu">CPU</button>' +
              '<button class="legend-b lg-mem' + (chartPref.mem ? '' : ' off') + '" data-series="mem">内存</button>' +
            '</div></div></section>' +

          '<section class="card"><div class="card-h"><h3>网络速率</h3><span class="stat" id="chart-net-h">下载 / 上传</span></div>' +
            '<div class="card-b"><div id="chart-net">' + drawNet() + '</div>' +
            '<div class="legend">' +
              '<button class="legend-b lg-rx" id="lg-rx" data-series="rx">下载 0 B/s</button>' +
              '<button class="legend-b lg-tx" id="lg-tx" data-series="tx">上传 0 B/s</button>' +
            '</div></div></section>' +
        '</div>' +

        '<div class="cols">' +
          '<section class="card"><div class="card-h"><h3>最近上传</h3>' +
            '<button class="link" data-goto="videos">全部 →</button></div>' +
            '<div class="card-b tight">' + miniList(d.recent) + '</div></section>' +
          '<section class="card"><div class="card-h"><h3>近 14 天上传量</h3>' +
            '<span class="stat">共 ' + ups.items.reduce(function (a, b) { return a + b.count; }, 0) + ' 个</span></div>' +
            '<div class="card-b">' + bars(ups.items) + '</div></section>' +
        '</div>' +

        '<section class="card"><div class="card-h"><h3>播放最多</h3></div>' +
          '<div class="card-b tight">' + miniList(d.top_viewed, true) + '</div></section>';

      $$('[data-win-v]').forEach(function (b) {
        b.onclick = function () {
          chartPref.win = Number(b.dataset.winV);
          $$('[data-win-v]').forEach(function (x) { x.classList.toggle('on', x === b); });
          updateCharts();
        };
      });
      $$('[data-series]').forEach(function (b) {
        b.onclick = function () {
          var k = b.dataset.series;
          chartPref[k] = !chartPref[k];
          b.classList.toggle('off', !chartPref[k]);
          updateCharts();
        };
      });
      $('#d-detail').onclick = openServerSheet;
      var ps = document.getElementById('poll-sel');
      if (ps) {
        ps.value = String(pollMs);
        ps.onchange = function () {
          pollMs = Number(ps.value) || 3000;
          try { localStorage.setItem(POLL_KEY, String(pollMs)); } catch (e) {}
          startServerPoll();
          updateCharts();
          toast('刷新间隔已设为 ' + pollLabel(pollMs));
        };
      }
      $$('[data-ring]').forEach(function (b) { b.onclick = openServerSheet; });
      $$('[data-goto]').forEach(function (b) {
        b.onclick = function () { state.view = b.dataset.goto; render(); };
      });
      startServerPoll();
    }).catch(function (e) {
      $('#dsub').textContent = e.message;
      toast(e.message, true);
    });

    var POLL_OPTS = [[1000, '1 秒'], [3000, '3 秒'], [10000, '10 秒'], [30000, '30 秒'], [60000, '1 分钟'], [300000, '5 分钟']];

  function pollLabel(ms) {
    for (var i = 0; i < POLL_OPTS.length; i++) {
      if (POLL_OPTS[i][0] === ms) { return POLL_OPTS[i][1]; }
    }
    return ms + ' 毫秒';
  }

  function pollSwitch() {
    return '<select id="poll-sel" class="mini-sel" aria-label="刷新间隔">' +
      POLL_OPTS.map(function (o) {
        return '<option value="' + o[0] + '">' + o[1] + '</option>';
      }).join('') + '</select>';
  }

  function winSwitch() {
    return '<div class="seg" role="group" aria-label="时间窗口">' +
      [['60', '1 分'], ['180', '3 分'], ['600', '10 分']].map(function (o) {
        return '<button type="button" data-win-v="' + o[0] + '"' +
          (chartPref.win === Number(o[0]) ? ' class="on"' : '') + '>' + o[1] + '</button>';
      }).join('') + '</div>';
  }

  function kpi(label, value, tone) {
      return '<div class="kpi ' + (tone || '') + '"><span class="k">' + esc(label) + '</span>' +
        '<strong class="v">' + esc(value) + '</strong></div>';
    }
    function row(k, v, id) {
      return '<div class="kv"><span>' + esc(k) + '</span><span' + (id ? ' id="' + id + '"' : '') + '>' + esc(v) + '</span></div>';
    }
    function miniList(items, withViews) {
      if (!items || !items.length) { return '<p class="empty">还没有数据</p>'; }
      return items.map(function (v) {
        return '<div class="mini"><div class="mini-t">' +
          '<a href="' + watchHref(v) + '" target="_blank">' + esc(v.title || v.slug) + '</a>' +
          '<span class="sub">' + (v.series_id > 0 ? '第 ' + (v.episode_no || '?') + ' 集 · ' : '') + esc(v.slug) + '</span></div>' +
          '<div class="mini-m">' + (v.status === 'published' ? '已发布' : '草稿') + ' · ' + fmtDur(v.duration) + ' · ' +
          fmtBytes(v.size) + (withViews ? ' · ' + v.views + ' 次播放' : ' · ' + ago(v.created_at)) + '</div></div>';
      }).join('');
    }
  }

  function winPoints() {
    return Math.max(2, Math.round(chartPref.win / (pollMs / 1000)));
  }

  function drawSys() {
    var n = winPoints();
    return spark([
      { pts: chartPref.cpu ? hist.cpu.slice(-n) : [], cls: 'k-cpu' },
      { pts: chartPref.mem ? hist.mem.slice(-n) : [], cls: 'k-mem' }
    ], 100);
  }

  function drawNet() {
    var n = winPoints();
    var rx = chartPref.rx ? hist.rx.slice(-n) : [];
    var tx = chartPref.tx ? hist.tx.slice(-n) : [];
    var max = Math.max(1, Math.max.apply(null, rx.concat(tx, [1])));
    return spark([{ pts: rx, cls: 'k-rx' }, { pts: tx, cls: 'k-tx' }], max);
  }

  function updateCharts() {
    var hint = document.getElementById('poll-hint');
    if (hint) { hint.textContent = '每 ' + pollLabel(pollMs) + ' 采样'; }
    var a = document.getElementById('chart-sys');
    var b = document.getElementById('chart-net');
    if (a) { a.innerHTML = drawSys(); }
    if (b) { b.innerHTML = drawNet(); }
  }

  function fill(v) {
    var a = [];
    for (var i = 0; i < 12; i++) { a.push(v); }
    return a;
  }

  function fmtRate(bps) {
    if (!bps) { return '0 B/s'; }
    return fmtBytes(bps) + '/s';
  }

  /* 服务器详情弹层（点击圆环或「查看详情」打开） */
  function openServerSheet() {
    var w = sheet('服务器状态 · 详情', '<div id="srv-body"><p class="empty">采样中…</p></div>', true);
    api('/admin/server/detail').then(function (d) {
      var memPct = d.mem_total ? Math.round((d.mem_total - d.mem_avail) / d.mem_total * 100) : 0;
      var coreBars = (d.per_core || []).map(function (v, i) {
        return '<div class="core"><span class="core-l">#' + i + '</span>' +
          '<div class="core-b"><i style="width:' + Math.round(v) + '%"></i></div>' +
          '<span class="core-v">' + Math.round(v) + '%</span></div>';
      }).join('');
      var mounts = (d.mounts || []).map(function (m) {
        var used = m.total - m.free;
        var pct = m.total ? Math.round(used / m.total * 100) : 0;
        return '<div class="kv"><span>' + esc(m.path) + '</span><span>' +
          fmtBytes(used) + ' / ' + fmtBytes(m.total) + '（' + pct + '%）</span></div>';
      }).join('');

      w.querySelector('#srv-body').innerHTML =
        '<div class="cols">' +
          '<section><h4>基础信息</h4>' +
            kv('运行时间', fmtUptime(d.uptime_sec)) +
            kv('CPU 型号', d.cpu_model || '-') +
            kv('核心数', d.cores + ' 核') +
            kv('负载（1/5/15）', d.load1.toFixed(2) + ' / ' + d.load5.toFixed(2) + ' / ' + d.load15.toFixed(2)) +
            kv('活动进程 / 总进程', d.procs_run + ' / ' + d.procs_total) +
          '</section>' +
          '<section><h4>内存</h4>' +
            kv('总量', fmtBytes(d.mem_total)) +
            kv('已用', fmtBytes(d.mem_total - d.mem_avail) + '（' + memPct + '%）') +
            kv('空闲', fmtBytes(d.mem_free)) +
            kv('buff/cache', fmtBytes(d.mem_buffers + d.mem_cached)) +
            kv('交换分区', d.swap_total ? fmtBytes(d.swap_total - d.swap_free) + ' / ' + fmtBytes(d.swap_total) : '未启用') +
          '</section>' +
        '</div>' +
        '<section style="margin-top:14px"><h4>网络</h4>' +
          kv('下载速率', fmtRate(d.net_rx)) + kv('上传速率', fmtRate(d.net_tx)) +
        '</section>' +
        '<section style="margin-top:14px"><h4>磁盘</h4>' + mounts + '</section>' +
        (coreBars ? '<section style="margin-top:14px"><h4>各核心使用率</h4>' + coreBars + '</section>' : '');

      function kv(k, v) {
        return '<div class="kv"><span>' + esc(k) + '</span><span>' + esc(v) + '</span></div>';
      }
    }).catch(function (e) {
      w.querySelector('#srv-body').innerHTML = '<p class="empty">' + esc(e.message) + '</p>';
    });
  }

  /* 服务器指标每 3 秒采样一次（与 PHP 后台的节奏一致），只更新数字不重建 DOM */
  var pollTimer = null;
  function startServerPoll() {
    stopServerPoll();
    pollTimer = setInterval(function () {
      if (state.view !== 'dash' || !document.getElementById('r-cpu')) { stopServerPoll(); return; }
      api('/admin/server').then(function (s) {
        var memPct = s.mem_total ? Math.round((s.mem_total - s.mem_avail) / s.mem_total * 100) : 0;
        var diskPct = s.disk_total ? Math.round(s.disk_used / s.disk_total * 100) : 0;
        var loadPct = s.cores ? Math.min(100, Math.round(s.load1 / s.cores * 100)) : 0;

        setRing('r-cpu', s.cpu_percent);
        setRing('r-mem', memPct);
        setRing('r-disk', diskPct);
        setRing('r-load', loadPct, s.load1.toFixed(2));
        setText('kv-uptime', fmtUptime(s.uptime_sec));
        setText('kv-net', fmtRate(s.net_rx) + ' / ' + fmtRate(s.net_tx));
        setText('kv-gor', fmtBytes(s.go_rss || 0));

        push(hist.cpu, s.cpu_percent);
        push(hist.mem, memPct);
        push(hist.rx, s.net_rx || 0);
        push(hist.tx, s.net_tx || 0);

        updateCharts();
        var rxn = document.getElementById('lg-rx');
        var txn = document.getElementById('lg-tx');
        if (rxn) { rxn.textContent = '下载 ' + fmtRate(s.net_rx); }
        if (txn) { txn.textContent = '上传 ' + fmtRate(s.net_tx); }
      }).catch(function () {});
    }, pollMs);
  }
  function push(arr, v) {
    arr.push(v);
    if (arr.length > HIST_MAX) { arr.shift(); }
  }
  function setRing(id, pct, sub) {
    var r = 26, c = 2 * Math.PI * r;
    var el2 = document.getElementById(id);
    if (!el2) { return; }
    var fg = el2.querySelector('.ring-fg');
    var p = Math.max(0, Math.min(100, pct));
    if (fg) { fg.setAttribute('stroke-dashoffset', (c - (p / 100) * c).toFixed(1)); }
    setText(id + '-v', Math.round(p) + '%');
    if (sub != null) { setText(id + '-s', sub); }
  }
  function stopServerPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
  function setText(id, v) {
    var n = document.getElementById(id);
    if (n) { n.textContent = v; }
  }

  function watchHref(v) {
    if (!(v.series_id > 0)) {
      return '../#/watch/v/' + encodeURIComponent(v.series_slug || v.slug);
    }
    return '../#/watch/s/' + encodeURIComponent(v.series_slug || v.slug) + '?ep=' + (v.episode_no || 1);
  }

  /* ---------------------------------------------------------------- 上传 */
  function renderUpload() {
    var main = $('#main');
    main.innerHTML = '<div class="head"><h2>上传视频</h2><span class="stat">MP4 / MOV / MKV · 上传后自动转码入队</span></div>' +
      '<div class="card"><div class="card-b">' +
        '<div id="drop" class="drop">把文件拖到这里，或点击选择<input type="file" id="pick" accept="video/*" multiple class="hidden"></div>' +
        '<div class="grid2" style="margin-top:14px">' +
          '<div class="row"><label>归属剧集</label><select id="up-series"><option value="">独立视频</option></select></div>' +
          '<div class="row"><label>集号（仅剧集需要）</label><input id="up-ep" type="number" min="1"></div>' +
        '</div>' +
        '<div class="row"><label>标题（留空用文件名）</label><input id="up-title" placeholder="例如 第 01 集 红色毒蛇"></div>' +
        '<div id="up-list" class="uplist"></div>' +
      '</div></div>';

    var queue = [];
    var drop = $('#drop'), pick = $('#pick');
    drop.onclick = function () { pick.click(); };
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault(); drop.classList.remove('over');
      Array.prototype.forEach.call(e.dataTransfer.files || [], addFile);
    });
    pick.onchange = function () {
      Array.prototype.forEach.call(pick.files || [], addFile);
      pick.value = '';
    };

    api('/admin/series?size=100').then(function (d) {
      var sel = $('#up-series');
      d.items.forEach(function (s) {
        sel.appendChild(el('option', { value: s.id }, esc(s.title_native || s.title || s.slug)));
      });
    }).catch(function () {});

    function addFile(f) {
      if (!f) { return; }
      if (!/^video\//.test(f.type || '') && !/\.(mp4|mov|mkv)$/i.test(f.name)) {
        toast('只支持视频文件', true); return;
      }
      queue.push({ file: f, state: '待上传', pct: 0 });
      paint();
    }

    function paint() {
      var box = $('#up-list');
      if (!box) { return; }
      box.innerHTML = queue.map(function (it, i) {
        return '<div class="upitem"><div class="up-t">' + esc(it.file.name) +
          ' <span class="sub">' + fmtBytes(it.file.size) + '</span></div>' +
          '<div class="up-b"><div class="up-bar" style="width:' + it.pct + '%"></div></div>' +
          '<div class="up-row"><span class="up-s">' + esc(it.state) + (it.pct ? ' · ' + it.pct + '%' : '') + '</span>' +
          (it.state.indexOf('已入队') >= 0 ? '' : '<button data-cancel="' + i + '">移除</button>') + '</div></div>';
      }).join('') + (queue.length ? '<div class="acts"><button class="primary" id="up-go">开始上传</button></div>' : '');
      var go = $('#up-go');
      if (go) { go.onclick = run; }
      $$('[data-cancel]').forEach(function (b) {
        b.onclick = function () { queue.splice(Number(b.dataset.cancel), 1); paint(); };
      });
    }

    async function run() {
      var seriesID = $('#up-series').value;
      var ep = $('#up-ep').value;
      var title = $('#up-title').value.trim();
      for (var i = 0; i < queue.length; i++) {
        var it = queue[i];
        if (it.state !== '待上传') { continue; }
        try {
          it.state = '初始化'; paint();
          var init = await api('/upload/init', {
            method: 'POST',
            body: {
              filename: it.file.name,
              title: title || it.file.name.replace(/\.[^.]+$/, ''),
              kind: seriesID ? 'series' : 'video',
              series_id: seriesID ? Number(seriesID) : null,
              episode_no: ep ? Number(ep) : null
            }
          });
          var chunk = init.chunk_size || 8 * 1024 * 1024;
          var total = Math.ceil(it.file.size / chunk);
          for (var c = 0; c < total; c++) {
            var blob = it.file.slice(c * chunk, Math.min(it.file.size, (c + 1) * chunk));
            var res = await fetch(API + '/upload/chunk?upload_id=' + init.upload_id + '&index=' + c, {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' },
              body: blob
            });
            if (!res.ok) { throw new Error('分片上传失败'); }
            it.pct = Math.round((c + 1) / total * 100);
            it.state = '上传中'; paint();
          }
          it.state = '合并并入队'; paint();
          await api('/upload/complete', { method: 'POST', body: { upload_id: init.upload_id } });
          it.state = '已入队（转码中）'; it.pct = 100; paint();
        } catch (e) {
          it.state = '失败：' + e.message; paint();
          toast(e.message, true);
        }
      }
      toast('已提交，转码进度见「视频」里的进度列');
    }

    paint();
  }

  /* ---------------------------------------------------------------- 视频 */
  function renderVideos() {
    var main = $('#main');
    main.innerHTML =
      '<div class="head"><h2>视频</h2><span class="stat" id="vstat"></span><span class="spacer"></span>' +
      '<input id="vq" placeholder="搜索标题 / slug" value="' + esc(state.q) + '">' +
      '<select id="vstatus">' +
        [['', '全部状态'], ['published', '已发布'], ['draft', '草稿/转码中']].map(function (o) {
          return '<option value="' + o[0] + '"' + (state.status === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select>' +
      '<select id="vsort">' +
        [['new', '最新优先'], ['old', '最早优先'], ['views', '播放最多'], ['title', '标题 A→Z'], ['size', '体积最大']].map(function (o) {
          return '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select>' +
      '<button id="vsearch">查询</button><button class="primary" id="vnew">新建</button></div>' +
      '<div id="vbulk" class="bulk hidden"><span id="vbulk-count"></span>' +
        '<button id="vbulk-pub">批量发布</button><button id="vbulk-unpub">批量下架</button>' +
        '<button class="danger" id="vbulk-del">批量删除</button>' +
        '<span class="stat">删除只删库记录，媒体文件保留</span></div>' +
      '<table class="rtable"><thead><tr><th class="c-box"><input type="checkbox" id="vcheck-all"></th>' +
        '<th class="c-id">ID</th><th>标题 / slug</th><th>状态</th>' +
        '<th class="c-dur">时长</th><th class="c-size">体积</th><th>操作</th></tr></thead>' +
      '<tbody id="vrows"></tbody></table><div class="pager" id="vpager"></div>';

    $('#vsearch').onclick = function () {
      state.q = $('#vq').value.trim();
      state.status = $('#vstatus').value;
      state.sort = $('#vsort').value;
      state.page = 1;
      renderVideos();
    };
    $('#vq').addEventListener('keydown', function (e) { if (e.key === 'Enter') { $('#vsearch').click(); } });
    $('#vnew').onclick = function () { openVideoSheet(null); };

    api('/admin/videos?page=' + state.page + '&size=20&q=' + encodeURIComponent(state.q) + '&status=' + state.status)
      .then(function (d) {
        var items = sortItems(d.items.slice(), state.sort);
        $('#vstat').textContent = '共 ' + d.total + ' 条';
        var tbody = $('#vrows');
        if (!items.length) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty">没有内容</td></tr>';
          $('#vpager').innerHTML = '';
          return;
        }
        tbody.innerHTML = items.map(function (v) {
          var pill = v.status === 'published'
            ? '<span class="pill ok">已发布</span>'
            : '<span class="pill ' + (v.progress > 0 ? 'warn' : '') + '">' +
              (v.progress > 0 ? '转码 ' + v.progress + '%' : '草稿') + '</span>';
          return '<tr>' +
            '<td class="c-box"><input type="checkbox" class="vcheck" value="' + v.id + '"></td>' +
            '<td class="c-id" data-label="ID">' + v.id + '</td>' +
            '<td data-label="标题"><div class="title">' + esc(v.title || v.slug) + '</div>' +
              '<div class="sub">' + esc(v.slug) + (v.series_id ? ' · 第 ' + (v.episode_no || '?') + ' 集' : '') +
              (v.error ? ' · <span class="err-text">' + esc(v.error) + '</span>' : '') + '</div></td>' +
            '<td data-label="状态">' + pill + '</td>' +
            '<td class="c-dur" data-label="时长">' + fmtDur(v.duration) + '</td>' +
            '<td class="c-size" data-label="体积">' + fmtBytes(v.size_bytes) + '</td>' +
            '<td><div class="acts">' +
              '<button data-edit="' + v.id + '">编辑</button>' +
              '<button data-sub="' + v.id + '">字幕</button>' +
              '<button data-i18n="' + v.id + '">翻译</button>' +
              '<button data-pub="' + v.id + '" data-on="' + (v.status === 'published') + '">' +
                (v.status === 'published' ? '下架' : '发布') + '</button>' +
            '</div></td></tr>';
        }).join('');

        bindBulk();
        $$('[data-edit]').forEach(function (b) { b.onclick = function () { openVideoSheet(Number(b.dataset.edit)); }; });
        $$('[data-sub]').forEach(function (b) { b.onclick = function () { openSubtitleSheet(Number(b.dataset.sub)); }; });
        $$('[data-i18n]').forEach(function (b) { b.onclick = function () { openI18nSheet('video', Number(b.dataset.i18n)); }; });
        $$('[data-pub]').forEach(function (b) {
          b.onclick = function () {
            var on = b.dataset.on !== 'true';
            api('/admin/videos/' + b.dataset.pub + '/publish', { method: 'POST', body: { published: on } })
              .then(function () { toast(on ? '已发布' : '已下架'); renderVideos(); })
              .catch(function (e) { toast(e.message, true); });
          };
        });

        var pages = Math.max(1, Math.ceil(d.total / 20));
        $('#vpager').innerHTML = '<button ' + (state.page <= 1 ? 'disabled' : '') + ' data-pg="' + (state.page - 1) + '">上一页</button>' +
          '<span class="stat">第 ' + state.page + ' / ' + pages + ' 页</span>' +
          '<button ' + (state.page >= pages ? 'disabled' : '') + ' data-pg="' + (state.page + 1) + '">下一页</button>';
        $$('[data-pg]').forEach(function (b) {
          b.onclick = function () { state.page = Number(b.dataset.pg); renderVideos(); };
        });
      }).catch(function (e) { toast(e.message, true); });

    function sortItems(list, mode) {
      if (mode === 'views') { return list.sort(function (a, b) { return (b.views || 0) - (a.views || 0); }); }
      if (mode === 'title') { return list.sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); }); }
      if (mode === 'size') { return list.sort(function (a, b) { return (b.size_bytes || 0) - (a.size_bytes || 0); }); }
      if (mode === 'old') { return list.slice().reverse(); }
      return list;
    }
  }

  /* ---------------------------------------------------------------- 批量 */
  function selectedIds() {
    return $$('.vcheck:checked').map(function (c) { return Number(c.value); });
  }
  function refreshBulk() {
    var bar = $('#vbulk');
    if (!bar) { return; }
    var ids = selectedIds();
    bar.classList.toggle('hidden', !ids.length);
    $('#vbulk-count').textContent = '已选 ' + ids.length + ' 项';
    var all = $('#vcheck-all'), boxes = $$('.vcheck');
    if (all) { all.checked = boxes.length > 0 && ids.length === boxes.length; }
  }
  function runBatch(action) {
    var ids = selectedIds();
    if (!ids.length) { return; }
    if (action === 'delete' && !confirm('确认删除选中的 ' + ids.length + ' 条记录？\n（只删库记录，媒体文件保留）')) { return; }
    api('/admin/videos/batch', { method: 'POST', body: { action: action, ids: ids } })
      .then(function (r) { toast('已处理 ' + r.affected + ' 条'); renderVideos(); })
      .catch(function (e) { toast(e.message, true); });
  }
  function bindBulk() {
    var all = $('#vcheck-all');
    if (all) {
      all.onclick = function () {
        $$('.vcheck').forEach(function (c) { c.checked = all.checked; });
        refreshBulk();
      };
    }
    $$('.vcheck').forEach(function (c) { c.onclick = refreshBulk; });
    var a = $('#vbulk-pub'), b = $('#vbulk-unpub'), c = $('#vbulk-del');
    if (a) { a.onclick = function () { runBatch('publish'); }; }
    if (b) { b.onclick = function () { runBatch('unpublish'); }; }
    if (c) { c.onclick = function () { runBatch('delete'); }; }
    refreshBulk();
  }

  /* ---------------------------------------------------------------- 剧集 */
  function renderSeries() {
    var main = $('#main');
    main.innerHTML = '<div class="head"><h2>剧集</h2><span class="stat" id="sstat"></span><span class="spacer"></span>' +
      '<input id="sq" placeholder="搜索剧集" value="' + esc(state.seriesQ) + '">' +
      '<button id="ssearch">查询</button><button class="primary" id="snew">新建剧集</button></div>' +
      '<table class="rtable"><thead><tr><th class="c-id">ID</th><th>标题 / slug</th><th>状态</th>' +
      '<th class="c-dur">年份</th><th class="c-size">TMDB</th><th>操作</th></tr></thead><tbody id="srows"></tbody></table>';

    $('#snew').onclick = function () { openSeriesSheet(null); };
    $('#ssearch').onclick = function () { state.seriesQ = $('#sq').value.trim(); renderSeries(); };

    api('/admin/series?page=' + state.seriesPage + '&size=20&q=' + encodeURIComponent(state.seriesQ))
      .then(function (d) {
        $('#sstat').textContent = '共 ' + d.total + ' 条';
        var tbody = $('#srows');
        if (!d.items.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty">还没有剧集</td></tr>';
          return;
        }
        tbody.innerHTML = d.items.map(function (s) {
          return '<tr>' +
            '<td class="c-id" data-label="ID">' + s.id + '</td>' +
            '<td data-label="标题"><div class="title">' + esc(s.title_native || s.title || s.slug) + '</div>' +
              '<div class="sub">' + esc(s.slug) + '</div></td>' +
            '<td data-label="状态">' + (s.status === 'published' ? '<span class="pill ok">已发布</span>' : '<span class="pill">草稿</span>') + '</td>' +
            '<td class="c-dur" data-label="年份">' + (s.year || '-') + '</td>' +
            '<td class="c-size" data-label="TMDB">' + (s.tmdb_id || '-') + '</td>' +
            '<td><div class="acts">' +
              '<button data-sedit="' + s.id + '">编辑</button>' +
              '<button data-si18n="' + s.id + '">翻译</button>' +
              '<button class="danger" data-sdel="' + s.id + '">删除</button>' +
            '</div></td></tr>';
        }).join('');

        $$('[data-sedit]').forEach(function (b) { b.onclick = function () { openSeriesSheet(Number(b.dataset.sedit)); }; });
        $$('[data-si18n]').forEach(function (b) { b.onclick = function () { openI18nSheet('series', Number(b.dataset.si18n)); }; });
        $$('[data-sdel]').forEach(function (b) {
          b.onclick = function () {
            if (!confirm('删除这个剧集？\n其中的分集会变成独立视频（不会删文件）。')) { return; }
            api('/admin/series/' + b.dataset.sdel, { method: 'DELETE' })
              .then(function () { toast('已删除'); renderSeries(); })
              .catch(function (e) { toast(e.message, true); });
          };
        });
      }).catch(function (e) { toast(e.message, true); });
  }

  /* ---------------------------------------------------------------- 设置 */
  function renderSettings() {
    var main = $('#main');
    main.innerHTML = '<div class="head"><h2>设置</h2></div>' +
      '<div class="cols">' +
        '<section class="card"><div class="card-h"><h3>站点</h3></div><div class="card-b">' +
          '<div class="row"><label>站点标题</label><input id="st-title"></div>' +
          '<div class="row"><label>副标题</label><input id="st-tagline"></div>' +
          '<div class="row"><label>刮削源</label><select id="st-scraper">' +
            [['tmdb', 'TMDB — 多语言 + 演员 + 海报'], ['tvmaze', 'TVMaze — 免密钥'], ['omdb', 'OMDb / IMDb'], ['ai', 'AI 生成']].map(function (o) {
              return '<option value="' + o[0] + '">' + o[1] + '</option>';
            }).join('') + '</select></div>' +
          '<div class="row"><label>TMDB Token（v4 Bearer）</label><input id="st-tmdb" placeholder="留空表示不修改"></div>' +
          '<div class="row"><label>OMDb Key</label><input id="st-omdb" placeholder="留空表示不修改"></div>' +
          '<div class="acts"><button class="primary" id="st-save">保存站点设置</button></div>' +
        '</div></section>' +

        '<section class="card"><div class="card-h"><h3>AI（翻译 / 补全）</h3></div><div class="card-b">' +
          '<div class="row"><label>API 地址</label><input id="st-aibase" placeholder="https://api.deepseek.com"></div>' +
          '<div class="row"><label>模型</label><input id="st-aimodel" list="ai-models" placeholder="deepseek-chat">' +
            '<datalist id="ai-models"></datalist></div>' +
          '<div class="row"><label>API Key</label><input id="st-aikey" placeholder="留空表示不修改"></div>' +
          '<div class="acts"><button id="st-aitest">测试连接</button>' +
            '<button id="st-aimodels">读取模型列表</button>' +
            '<button class="primary" id="st-aisave">保存 AI 设置</button></div>' +
          '<p class="stat" id="ai-hint" style="margin-top:10px">「翻译」弹层里的 AI 就用的这里的配置</p>' +
        '</div></section>' +
      '</div>' +

      '<section class="card"><div class="card-h"><h3>账号</h3></div><div class="card-b">' +
        '<div class="grid2">' +
          '<div class="row"><label>当前密码</label><input id="pw-cur" type="password" autocomplete="current-password"></div>' +
          '<div class="row"><label>新密码（至少 8 位）</label><input id="pw-new" type="password" autocomplete="new-password"></div>' +
        '</div>' +
        '<div class="acts"><button class="primary" id="pw-save">修改密码</button>' +
          '<button id="st-logout">退出登录</button></div>' +
      '</div></section>';

    api('/admin/settings').then(function (d) {
      $('#st-title').value = d.site_title || '';
      $('#st-tagline').value = d.site_tagline || '';
      $('#st-scraper').value = d.scraper_source || 'tmdb';
      $('#st-tmdb').placeholder = d.tmdb_token ? '已配置（留空保持不变）' : '未配置';
      $('#st-omdb').placeholder = d.omdb_key ? '已配置（留空保持不变）' : '未配置';
      $('#st-aibase').value = d.ai_base || '';
      $('#st-aimodel').value = d.ai_model || '';
      $('#st-aikey').placeholder = d.ai_key ? '已配置（留空保持不变）' : '未配置';
    }).catch(function (e) { toast(e.message, true); });

    function aiBody() {
      var b = {};
      if ($('#st-aibase').value.trim()) { b.ai_base = $('#st-aibase').value.trim(); }
      if ($('#st-aimodel').value.trim()) { b.ai_model = $('#st-aimodel').value.trim(); }
      if ($('#st-aikey').value.trim()) { b.ai_key = $('#st-aikey').value.trim(); }
      return b;
    }

    $('#st-save').onclick = function () {
      var body = {
        site_title: $('#st-title').value.trim(),
        site_tagline: $('#st-tagline').value.trim(),
        scraper_source: $('#st-scraper').value
      };
      if ($('#st-tmdb').value.trim()) { body.tmdb_token = $('#st-tmdb').value.trim(); }
      if ($('#st-omdb').value.trim()) { body.omdb_key = $('#st-omdb').value.trim(); }
      api('/admin/settings', { method: 'PUT', body: body })
        .then(function () { toast('已保存'); })
        .catch(function (e) { toast(e.message, true); });
    };

    $('#st-aisave').onclick = function () {
      var b = aiBody();
      if (!Object.keys(b).length) { toast('没有要保存的内容', true); return; }
      api('/admin/settings', { method: 'PUT', body: b })
        .then(function () { toast('AI 设置已保存'); })
        .catch(function (e) { toast(e.message, true); });
    };
    $('#st-aitest').onclick = function () {
      $('#ai-hint').textContent = '测试中…';
      api('/admin/ai/test', { method: 'POST', body: aiBody() })
        .then(function () { $('#ai-hint').textContent = '✓ 连接成功'; })
        .catch(function (e) { $('#ai-hint').textContent = '✗ ' + e.message; });
    };
    $('#st-aimodels').onclick = function () {
      $('#ai-hint').textContent = '读取模型列表…';
      api('/admin/ai/models').then(function (d) {
        $('#ai-models').innerHTML = d.models.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('');
        $('#ai-hint').textContent = '✓ 读到 ' + d.total + ' 个模型，输入框里可直接选';
      }).catch(function (e) { $('#ai-hint').textContent = '✗ ' + e.message; });
    };

    $('#pw-save').onclick = function () {
      var cur = $('#pw-cur').value, next = $('#pw-new').value;
      if (!cur || !next) { toast('两个密码都要填', true); return; }
      api('/auth/password', { method: 'POST', body: { current: cur, next: next } })
        .then(function () { toast('密码已更新'); $('#pw-cur').value = ''; $('#pw-new').value = ''; })
        .catch(function (e) { toast(e.message, true); });
    };
    $('#st-logout').onclick = logout;
  }

  /* ---------------------------------------------------------------- 弹层 */
  function sheet(title, bodyHtml, wide) {
    var wrap = el('div', { id: 'modal' });
    wrap.innerHTML = '<div class="sheet' + (wide ? ' wide' : '') + '">' +
      '<div class="sheet-h"><h3>' + esc(title) + '</h3><button class="x" aria-label="关闭">✕</button></div>' +
      bodyHtml + '</div>';
    document.body.appendChild(wrap);
    wrap.querySelector('.x').onclick = function () { wrap.remove(); };
    wrap.addEventListener('click', function (e) { if (e.target === wrap) { wrap.remove(); } });
    return wrap;
  }

  function bindTabs(w, onOrder) {
    var tabs = $$('[data-tab]', w);
    tabs.forEach(function (b) {
      b.onclick = function () {
        tabs.forEach(function (x) { x.classList.toggle('on', x === b); });
        $$('[data-panel]', w).forEach(function (p) {
          p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab);
        });
        if (b.dataset.tab === 'order' && onOrder) { onOrder(); }
      };
    });
  }

  function tmdbPane(prefix) {
    return '<div class="grid3">' +
      '<div class="row"><label>类型</label><select id="' + prefix + '-kind">' +
        '<option value="movie">电影</option><option value="tv">剧集</option></select></div>' +
      '<div class="row"><label>关键词（别带年份）</label><input id="' + prefix + '-q"></div>' +
      '<div class="row"><label>年份（可选）</label><input id="' + prefix + '-year"></div></div>' +
      '<div class="acts"><button id="' + prefix + '-go">搜索 TMDB</button></div>' +
      '<div class="results" id="' + prefix + '-res" style="margin-top:12px"></div>' +
      '<p class="stat" id="' + prefix + '-hint" style="margin-top:10px"></p>';
  }

  function bindTmdb(w, prefix, target, getID, after) {
    var go = w.querySelector('#' + prefix + '-go');
    if (!go) { return; }
    go.onclick = function () {
      var q = w.querySelector('#' + prefix + '-q').value.trim();
      if (!q) { toast('先填关键词', true); return; }
      var hint = w.querySelector('#' + prefix + '-hint');
      hint.textContent = '搜索中…';
      api('/admin/tmdb/search', {
        method: 'POST',
        body: {
          q: q,
          kind: w.querySelector('#' + prefix + '-kind').value,
          year: w.querySelector('#' + prefix + '-year').value.trim()
        }
      }).then(function (d) {
        hint.textContent = '找到 ' + d.total + ' 条，点一条即套用';
        var box = w.querySelector('#' + prefix + '-res');
        box.innerHTML = '';
        d.items.forEach(function (it) {
          var row = el('div', { class: 'item' },
            (it.poster ? '<img src="' + esc(it.poster) + '" alt="">' : '<div class="ph"></div>') +
            '<div style="flex:1;min-width:0"><div>' + esc(it.title) +
              (it.year ? ' <span class="sub">(' + it.year + ')</span>' : '') + '</div>' +
            '<div class="sub">' + esc(it.title_orig || '') + ' · ★' + (it.rating || 0) + ' · TMDB ' + it.id + '</div></div>');
          row.onclick = function () {
            var id = getID();
            if (!id) { toast('先保存再套用', true); return; }
            hint.textContent = '套用中（下载海报与演员头像）…';
            api('/admin/tmdb/apply', {
              method: 'POST',
              body: { target: target, target_id: id, kind: it.kind, tmdb_id: it.id }
            }).then(function (r) {
              toast('已套用：' + r.title + '（演员 ' + r.cast + ' 位）');
              w.remove();
              after && after();
            }).catch(function (e) { toast(e.message, true); });
          };
          box.appendChild(row);
        });
      }).catch(function (e) { hint.textContent = e.message; });
    };
  }

  function openVideoSheet(id) {
    var isNew = !id;
    var w = sheet(isNew ? '新建视频' : '编辑视频 #' + id,
      '<div class="tabs"><button class="on" data-tab="base">基本信息</button>' +
      '<button data-tab="tmdb">TMDB 套用</button></div>' +
      '<div data-panel="base">' +
        '<div class="grid2"><div class="row"><label>slug</label><input id="f-slug"></div>' +
        '<div class="row"><label>状态</label><select id="f-status">' +
          '<option value="draft">草稿</option><option value="published">已发布</option></select></div></div>' +
        '<div class="grid2"><div class="row"><label>标题（中文）</label><input id="f-native"></div>' +
        '<div class="row"><label>标题（英文）</label><input id="f-en"></div></div>' +
        '<div class="row"><label>简介（中文）</label><textarea id="f-ovnative"></textarea></div>' +
        '<div class="row"><label>简介（英文）</label><textarea id="f-oven"></textarea></div>' +
        '<div class="grid3"><div class="row"><label>年份</label><input id="f-year" type="number"></div>' +
        '<div class="row"><label>评分</label><input id="f-rating"></div>' +
        '<div class="row"><label>类型（斜杠分隔）</label><input id="f-genres"></div></div>' +
        '<div class="grid2"><div class="row"><label>所属剧集 ID</label>' +
          '<input id="f-series" type="number" placeholder="留空=独立影片"></div>' +
        '<div class="row"><label>集号</label><input id="f-ep" type="number"></div></div>' +
        '<div class="acts"><button class="primary" id="f-save">保存</button></div>' +
      '</div>' +
      '<div data-panel="tmdb" class="hidden">' + tmdbPane('t') + '</div>');

    bindTabs(w);
    bindTmdb(w, 't', 'video', function () { return id; }, function () { renderVideos(); });

    if (!isNew) {
      api('/admin/videos/' + id).then(function (v) {
        w.querySelector('#f-slug').value = v.slug || '';
        w.querySelector('#f-status').value = v.status === 'published' ? 'published' : 'draft';
        w.querySelector('#f-native').value = v.title_native || '';
        w.querySelector('#f-en').value = v.title_en || '';
        w.querySelector('#f-ovnative').value = v.overview_native || '';
        w.querySelector('#f-oven').value = v.overview_en || '';
        w.querySelector('#f-year').value = v.year || '';
        w.querySelector('#f-rating').value = v.rating || '';
        w.querySelector('#f-genres').value = v.genres || '';
        w.querySelector('#f-series').value = v.series_id || '';
        w.querySelector('#f-ep').value = v.episode_no || '';
      }).catch(function (e) { toast(e.message, true); });
    }

    w.querySelector('#f-save').onclick = function () {
      var body = {
        slug: w.querySelector('#f-slug').value.trim() || undefined,
        status: w.querySelector('#f-status').value,
        title_native: w.querySelector('#f-native').value,
        title_en: w.querySelector('#f-en').value || w.querySelector('#f-native').value,
        overview_native: w.querySelector('#f-ovnative').value,
        overview_en: w.querySelector('#f-oven').value,
        genres: w.querySelector('#f-genres').value,
        rating: w.querySelector('#f-rating').value
      };
      var y = w.querySelector('#f-year').value, sid = w.querySelector('#f-series').value, ep = w.querySelector('#f-ep').value;
      if (y) { body.year = Number(y); }
      if (sid) { body.series_id = Number(sid); }
      if (ep) { body.episode_no = Number(ep); }
      var req = isNew
        ? api('/admin/videos', { method: 'POST', body: body })
        : api('/admin/videos/' + id, { method: 'PUT', body: body });
      req.then(function () { toast('已保存'); w.remove(); renderVideos(); })
        .catch(function (e) { toast(e.message, true); });
    };
  }

  function openSeriesSheet(id) {
    var isNew = !id;
    var w = sheet(isNew ? '新建剧集' : '编辑剧集 #' + id,
      '<div class="tabs"><button class="on" data-tab="base">基本信息</button>' +
      '<button data-tab="tmdb">TMDB 套用</button><button data-tab="order">分集排序</button></div>' +
      '<div data-panel="base">' +
        '<div class="grid2"><div class="row"><label>slug</label><input id="s-slug"></div>' +
        '<div class="row"><label>状态</label><select id="s-status">' +
          '<option value="published">已发布</option><option value="draft">草稿</option></select></div></div>' +
        '<div class="grid2"><div class="row"><label>标题（中文）</label><input id="s-native"></div>' +
        '<div class="row"><label>标题（英文）</label><input id="s-en"></div></div>' +
        '<div class="row"><label>简介（中文）</label><textarea id="s-ovnative"></textarea></div>' +
        '<div class="grid3"><div class="row"><label>年份</label><input id="s-year" type="number"></div>' +
        '<div class="row"><label>评分</label><input id="s-rating"></div>' +
        '<div class="row"><label>类型</label><input id="s-genres"></div></div>' +
        '<div class="acts"><button class="primary" id="s-save">保存</button></div>' +
      '</div>' +
      '<div data-panel="tmdb" class="hidden">' + tmdbPane('st') + '</div>' +
      '<div data-panel="order" class="hidden">' +
        '<p class="stat" style="margin-bottom:10px">拖动调整顺序，保存后集号会按新顺序重写</p>' +
        '<div id="ep-order" class="results" style="max-height:52vh"></div>' +
        '<div class="acts"><button class="primary" id="ep-save">保存顺序</button></div>' +
      '</div>', true);

    function loadOrder() {
      var box = w.querySelector('#ep-order');
      if (!id) { box.innerHTML = '<p class="empty">先保存剧集，再排分集</p>'; return; }
      api('/admin/videos?series_id=' + id + '&size=100').then(function (d) {
        if (!d.items.length) { box.innerHTML = '<p class="empty">这部剧还没有分集</p>'; return; }
        box.innerHTML = '';
        d.items.slice().sort(function (a, b) {
          return (a.episode_no || 9999) - (b.episode_no || 9999);
        }).forEach(function (v) {
          var row = el('div', { class: 'item', draggable: 'true', 'data-id': v.id },
            '<span class="epno">第' + (v.episode_no || '?') + '集</span>' +
            '<div style="flex:1;min-width:0"><div>' + esc(v.title || v.slug) + '</div>' +
            '<div class="sub">' + esc(v.slug) + ' · ' + (v.status === 'published' ? '已发布' : '草稿') + '</div></div>' +
            '<span class="grab">≡</span>');
          box.appendChild(row);
        });
        var dragEl = null;
        $$('[draggable]', box).forEach(function (row) {
          row.addEventListener('dragstart', function () { dragEl = row; row.classList.add('dragging'); });
          row.addEventListener('dragend', function () { row.classList.remove('dragging'); dragEl = null; });
          row.addEventListener('dragover', function (e) {
            e.preventDefault();
            if (!dragEl || dragEl === row) { return; }
            var r = row.getBoundingClientRect();
            box.insertBefore(dragEl, (e.clientY - r.top) > r.height / 2 ? row.nextSibling : row);
          });
        });
      }).catch(function (e) { box.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
    }

    bindTabs(w, loadOrder);
    bindTmdb(w, 'st', 'series', function () { return id; }, function () { renderSeries(); });

    w.querySelector('#ep-save').onclick = function () {
      var ids = $$('#ep-order [data-id]', w).map(function (n) { return Number(n.dataset.id); });
      if (!ids.length) { return; }
      api('/admin/series/' + id + '/order', { method: 'PUT', body: { ids: ids } })
        .then(function (r) { toast('已重排 ' + r.ordered + ' 集'); loadOrder(); })
        .catch(function (e) { toast(e.message, true); });
    };

    if (!isNew) {
      api('/admin/series/' + id).then(function (s) {
        w.querySelector('#s-slug').value = s.slug || '';
        w.querySelector('#s-status').value = s.status || 'published';
        w.querySelector('#s-native').value = s.title_native || '';
        w.querySelector('#s-en').value = s.title_en || '';
        w.querySelector('#s-ovnative').value = s.overview_native || '';
        w.querySelector('#s-year').value = s.year || '';
        w.querySelector('#s-rating').value = s.rating || '';
        w.querySelector('#s-genres').value = s.genres || '';
      }).catch(function (e) { toast(e.message, true); });
    }

    w.querySelector('#s-save').onclick = function () {
      var body = {
        slug: w.querySelector('#s-slug').value.trim() || undefined,
        status: w.querySelector('#s-status').value,
        title_native: w.querySelector('#s-native').value,
        title_en: w.querySelector('#s-en').value || w.querySelector('#s-native').value,
        overview_native: w.querySelector('#s-ovnative').value,
        genres: w.querySelector('#s-genres').value,
        rating: w.querySelector('#s-rating').value
      };
      var y = w.querySelector('#s-year').value;
      if (y) { body.year = Number(y); }
      var req = isNew
        ? api('/admin/series', { method: 'POST', body: body })
        : api('/admin/series/' + id, { method: 'PUT', body: body });
      req.then(function () { toast('已保存'); w.remove(); renderSeries(); })
        .catch(function (e) { toast(e.message, true); });
    };
  }

  function openSubtitleSheet(videoID) {
    var w = sheet('字幕 #' + videoID,
      '<div class="grid2"><div class="row"><label>语言</label><select id="sub-lang">' +
        LANGS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="row"><label>文件（.vtt / .srt）</label><input id="sub-file" type="file" accept=".vtt,.srt"></div></div>' +
      '<div class="acts"><button class="primary" id="sub-up">上传</button></div>' +
      '<table class="rtable" style="margin-top:14px"><thead><tr><th>语言</th><th>路径</th><th></th></tr></thead>' +
      '<tbody id="sub-rows"></tbody></table>');

    function load() {
      api('/admin/videos/' + videoID + '/subtitles').then(function (d) {
        var tb = w.querySelector('#sub-rows');
        tb.innerHTML = d.items.length ? d.items.map(function (r) {
          return '<tr><td data-label="语言">' + esc(r.lang) + '</td>' +
            '<td data-label="路径" class="sub">' + esc(r.path) + '</td>' +
            '<td><button class="danger" data-del="' + r.id + '">删除</button></td></tr>';
        }).join('') : '<tr><td colspan="3" class="empty">还没有字幕</td></tr>';
        $$('[data-del]', tb).forEach(function (b) {
          b.onclick = function () {
            api('/admin/subtitles/' + b.dataset.del, { method: 'DELETE' }).then(load)
              .catch(function (e) { toast(e.message, true); });
          };
        });
      }).catch(function (e) { toast(e.message, true); });
    }
    w.querySelector('#sub-up').onclick = function () {
      var f = w.querySelector('#sub-file').files[0];
      if (!f) { toast('先选文件', true); return; }
      var fd = new FormData();
      fd.append('file', f);
      fd.append('lang', w.querySelector('#sub-lang').value);
      api('/admin/videos/' + videoID + '/subtitles', { method: 'POST', body: fd })
        .then(function () { toast('已上传'); load(); })
        .catch(function (e) { toast(e.message, true); });
    };
    load();
  }

  function openI18nSheet(target, id) {
    var w = sheet('翻译 · ' + (target === 'series' ? '剧集' : '视频') + ' #' + id,
      '<div class="tabs"><button class="on" data-tab="title">标题</button>' +
      '<button data-tab="overview">简介</button></div>' +
      '<div data-panel="title" id="i-title"></div>' +
      '<div data-panel="overview" class="hidden" id="i-overview"></div>' +
      '<div class="acts"><button class="primary" id="i-save">保存</button>' +
        '<button id="i-ai">AI 翻译缺失语言</button></div>' +
      '<p class="stat" id="i-hint" style="margin-top:10px">AI 用的是设置里的 ai_base / ai_key / ai_model</p>', true);

    var data = { title: {}, overview: {} };
    bindTabs(w);

    function paint() {
      ['title', 'overview'].forEach(function (field) {
        w.querySelector('#i-' + field).innerHTML = LANGS.map(function (l) {
          return '<div class="lang-row"><span>' + l[1] + '</span>' +
            '<textarea data-field="' + field + '" data-lang="' + l[0] + '">' + esc(data[field][l[0]] || '') + '</textarea></div>';
        }).join('');
      });
    }

    api('/admin/i18n/' + target + '/' + id).then(function (d) {
      data.title = d.title || {};
      data.overview = d.overview || {};
      paint();
    }).catch(function (e) { toast(e.message, true); });

    w.querySelector('#i-save').onclick = function () {
      ['title', 'overview'].forEach(function (field) {
        data[field] = {};
        $$('[data-field="' + field + '"]', w).forEach(function (t) {
          if (t.value.trim()) { data[field][t.dataset.lang] = t.value.trim(); }
        });
      });
      api('/admin/i18n/' + target + '/' + id, { method: 'PUT', body: data })
        .then(function () { toast('已保存'); })
        .catch(function (e) { toast(e.message, true); });
    };

    w.querySelector('#i-ai').onclick = function () {
      var miss = LANGS.filter(function (l) { return !data.title[l[0]] || !data.overview[l[0]]; })
        .map(function (l) { return l[0]; });
      if (!miss.length) { toast('九种语言都齐了'); return; }
      var st = data.title.zh || data.title.en;
      var so = data.overview.zh || data.overview.en;
      if (!st && !so) { toast('先填中文或英文', true); return; }
      w.querySelector('#i-hint').textContent = 'AI 翻译中（' + miss.length + ' 种）…';
      var tasks = [];
      if (st) {
        tasks.push(api('/admin/translate', { method: 'POST', body: { text: st, targets: miss } })
          .then(function (r) { Object.assign(data.title, r.result); }));
      }
      if (so) {
        tasks.push(api('/admin/translate', { method: 'POST', body: { text: so, targets: miss } })
          .then(function (r) { Object.assign(data.overview, r.result); }));
      }
      Promise.all(tasks).then(function () {
        paint();
        w.querySelector('#i-hint').textContent = '已填充，确认后点保存';
      }).catch(function (e) { w.querySelector('#i-hint').textContent = e.message; });
    };
  }

  /* ---------------------------------------------------------------- 启动 */
  function boot() {
    $('#lg-btn').onclick = login;
    $('#lg-pass').addEventListener('keydown', function (e) { if (e.key === 'Enter') { login(); } });
    // 只拦分页按钮；「返回前台」是真链接，不能 preventDefault
    $$('#side a[data-view]').forEach(function (a) {
      a.onclick = function (e) { e.preventDefault(); state.view = a.dataset.view; render(); };
    });
    $$('#side a:not([data-view])').forEach(function (a) {
      a.onclick = null;
    });
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.classList.add('dark');
    }
    token = localStorage.getItem(TOKEN_KEY) || '';
    if (!token) { return; }
    api('/auth/me').then(showApp).catch(function () { logout(); });
  }

  boot();
})();
