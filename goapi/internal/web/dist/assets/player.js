/* NOVA STREAM — player engine.
 * Driven entirely by window.NOVA.watch, so the same code serves a 13-episode
 * series and a single uploaded film. Self-hosted ArtPlayer + hls.js only. */
(function () {
  "use strict";

  var cfg = (window.NOVA || {}).watch;
  if (!cfg || !cfg.episodes || !cfg.episodes.length) { return; }

  var t = window.nv.t;
  /* BASE 是资源前缀。优先用服务端注入的 __NOVA_ASSET（当前是 "/go"）。
   *
   * 早先只用 window.nv.base，而注入的 NOVA.base 是空串 → 拼出
   * "/assets/artplayer-5.4.0.min.js"，那是 PHP 站点的目录。PHP 下线后
   * 该路径 404，播放器直接起不来（页面其它部分都正常，很容易漏掉）。
   * 现在先取 __NOVA_ASSET，再退回 nv.base，最后才是空串。 */
  var BASE = (function () {
    var a = window.__NOVA_ASSET;
    if (typeof a === "string" && a) { return a.replace(/\/$/, ""); }
    return window.nv.base || "";
  })();
  var EPS = cfg.episodes;
  var IS_SERIES = cfg.mode === "series";
  var SUB_NAMES = (window.NOVA && window.NOVA.subNames) || {};
  var LABELS = cfg.labels || {};

  var frame = document.getElementById("player-frame");
  var listEl = document.getElementById("episode-list");
  var toast = document.getElementById("resume-toast");
  var resumeText = document.getElementById("resume-text");
  var subSel = document.getElementById("sub-select");
  var statusEl = document.getElementById("status");
  var statusText = document.getElementById("status-text");
  var errorLayer = document.getElementById("error-layer");
  var errorMsg = document.getElementById("error-msg");
  var art0 = null;

  var art = null;
  var cur = null;              // current episode payload
  var restored = false;
  var failed = false;
  var mp4Fallback = false;
  var wantPlay = false;
  var targetSeek = -1;
  var seekTries = 0;
  var saveTimer = null;
  var toastTimer = null;
  var stallTimer = null;
  var stallTries = 0;
  var subToken = 0;
  var currentSub = "off";
  var viewCounted = false;
  var mp4Tried = false;

  /* ---- live stats (YouTube "Stats for nerds" rows) ---- */
  var infoVisible = false;
  var infoTimer = null;
  var viEls = null;
  var netBytes = 0;
  var netMark = 0;
  var netRate = 0;
  var fpsValue = 0;
  var framesMark = 0;
  var framesMarkAt = 0;
  // Row order mirrors YouTube's "Stats for nerds"; the labels are localised
  // (vi.*) so the panel follows the page language like the rest of the UI.
  var VI_ROWS = [
    [function () { return t("vi.id"); }, "id"],
    [function () { return t("vi.view"); }, "view"],
    [function () { return t("vi.res"); }, "res"],
    [function () { return t("vi.vol"); }, "vol"],
    [function () { return t("vi.codec"); }, "codec"],
    [function () { return t("vi.speed"); }, "speed"],
    [function () { return t("vi.net"); }, "net"],
    [function () { return t("vi.buf"); }, "buf"],
    [function () { return t("vi.mystery"); }, "mystery"],
    [function () { return t("vi.date"); }, "date"]
  ];

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function url(p) { return p ? (p.charAt(0) === "/" ? p : BASE + "/" + p) : ""; }
  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) { return "0:00"; }
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }
  function epLabel(n) { return String(LABELS.episode || "Episode %N%").split("%N%").join(pad(n)); }
  // 分集卡状态列的默认文案：有时长显示时长，否则「可播放」。
  // 有观看进度时由 applyCardProgress 覆盖成「继续 12:34 (42%)」。
  function idleStatus(ep) {
    if (ep && ep.minutes) { return ep.minutes + " min"; }
    return LABELS.available || "";
  }
  function posKey() { return "nova:pos:" + (cur ? cur.id : 0); }
  function epByNo(n) {
    for (var i = 0; i < EPS.length; i++) { if (Number(EPS[i].n) === Number(n)) { return EPS[i]; } }
    return null;
  }

  function showError(msg) {
    failed = true;
    if (errorMsg) { errorMsg.textContent = msg || t("player.error"); }
    if (errorLayer) { errorLayer.classList.remove("hidden"); }
    if (statusEl) { statusEl.classList.add("bad"); }
    if (statusText) { statusText.textContent = "—"; }
  }
  function hideError() {
    if (errorLayer) { errorLayer.classList.add("hidden"); }
    if (statusEl) { statusEl.classList.remove("bad"); }
  }
  function setStatus(text) {
    if (statusEl) { statusEl.classList.remove("bad"); }
    if (statusText) { statusText.textContent = text; }
  }

  /* ------------------------------------------------------------ rendering */
  // 缩略图统一处理：有封面就铺封面，当前集再叠一个播放图标（不再把当前集画成纯色块）
  function fillThumb(thumb, ep, active) {
    if (!thumb) { return; }
    thumb.innerHTML = "";
    if (ep && ep.poster) {
      var img = document.createElement("img");
      img.src = ep.poster;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      thumb.appendChild(img);
    } else if (ep) {
      var num = document.createElement("span");
      num.className = "num";
      num.textContent = pad(ep.n);
      thumb.appendChild(num);
    }
    if (active) {
      var pm = document.createElement("span");
      pm.className = "play-mini";
      pm.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>';
      thumb.appendChild(pm);
    }
  }

  function renderEpisodes() {
    if (!listEl) { return; }
    listEl.innerHTML = "";
    EPS.forEach(function (ep) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "ep-card" + (ep.n === cur.n ? " current" : "");
      card.setAttribute("data-ep", String(ep.n));
      if (ep.title || ep.titleEn) { card.title = ep.title || ep.titleEn; }

      /* 竖排卡片：封面在上、文字在下（对齐参考站右侧选集面板）。
       * 集号徽标单独建，不能放进 thumb —— fillThumb 会 innerHTML="" 清空它。 */
      var thumb = document.createElement("span");
      thumb.className = "ep-thumb";
      fillThumb(thumb, ep, ep.n === cur.n);
      card.appendChild(thumb);

      var badge = document.createElement("span");
      badge.className = "ep-badge";
      badge.textContent = pad(ep.n);
      card.appendChild(badge);

      var info = document.createElement("span");
      info.className = "ep-info";
      var num = document.createElement("span");
      num.className = "ep-num";
      num.textContent = epLabel(ep.n);
      info.appendChild(num);
      if (ep.title || ep.titleEn) {
        var name = document.createElement("span");
        name.className = "ep-name";
        name.textContent = ep.title || ep.titleEn;
        info.appendChild(name);
      }
      // ep-status 必须存在：applyCardProgress / updateCardProgress / startOver 都靠它
      var meta = document.createElement("span");
      meta.className = "ep-meta";
      var st = document.createElement("span");
      st.className = "ep-status";
      st.textContent = idleStatus(ep);
      meta.appendChild(st);
      info.appendChild(meta);
      card.appendChild(info);
      listEl.appendChild(card);
    });
    updateNextButton();
    applyCardProgress();
  }

  function cardEl(sel) {
    if (!listEl) { return null; }
    var card = listEl.querySelector('.ep-card[data-ep="' + cur.n + '"]');
    return card ? card.querySelector(sel) : null;
  }

  function epNumbers() {
    if (!listEl) { return EPS.map(function (e) { return e.n; }); }
    return Array.prototype.map.call(
      listEl.querySelectorAll(".ep-card[data-ep]"),
      function (c) { return Number(c.getAttribute("data-ep")); }
    );
  }

  function updateNextButton() {
    var btn = document.getElementById("next-btn");
    if (!btn) { return; }
    var nums = epNumbers(), idx = nums.indexOf(cur.n);
    btn.hidden = !(IS_SERIES && idx >= 0 && idx < nums.length - 1);
  }

  function updateChrome() {
    var poster = url(cur.wide || cur.poster);
    if (frame && poster) { frame.style.backgroundImage = "url('" + poster + "')"; }

    var dot = cfg.title;
    document.title = IS_SERIES
      ? dot + " · " + epLabel(cur.n) + (cur.title ? " — " + cur.title : "")
      : dot;

    var live = document.querySelector("#player-top .live");
    if (live) {
      // 只留状态，集数交给右侧的 #player-ep-tag（原来两边都写"第 N 集"，重复）
      live.innerHTML = "<b>" + t("watch.nowPlaying") + "</b>";
    }
    var tag = document.getElementById("player-ep-tag");
    if (tag) { tag.textContent = cur.title ? epLabel(cur.n) + " · " + cur.title : ""; }

    var resEl = document.getElementById("d-res");
    if (resEl) { resEl.textContent = cur.width ? cur.width + "×" + cur.height : "—"; }
    var codecEl = document.getElementById("d-codec");
    if (codecEl) { codecEl.textContent = cur.codec || "—"; }
    var durEl = document.getElementById("d-dur");
    if (durEl) { durEl.textContent = cur.dur ? fmt(cur.dur) : "—"; }
    var viewsEl = document.getElementById("d-views");
    if (viewsEl) { viewsEl.textContent = String(cur.views || 0); }

    if (listEl) {
      Array.prototype.forEach.call(listEl.querySelectorAll(".ep-card[data-ep]"), function (c) {
        var n = Number(c.getAttribute("data-ep"));
        var active = n === cur.n;
        c.classList.toggle("current", active);
        var thumb = c.querySelector(".ep-thumb");
        if (!thumb) { return; }
        var ep = epByNo(n);
        fillThumb(thumb, ep, active);
      });
    }

    try {
      if (/^#\//.test(location.hash)) {
        /* hash 路由（Go 版）：集号写回 hash。
         * 这里以前照搬 PHP 版的 `pathname + ?ep=N`，在单页里等于把
         * `#/watch/s/slug?ep=N` 整个抹掉 —— 页面变成 `/?ep=1`，
         * 下次任何整页动作（比如切语言）都会落回首页。 */
        var h = location.hash;
        if (IS_SERIES) {
          h = /[?&]ep=\d+/.test(h)
            ? h.replace(/([?&])ep=\d+/, "$1ep=" + cur.n)
            : h + (h.indexOf("?") >= 0 ? "&" : "?") + "ep=" + cur.n;
        } else {
          h = h.replace(/([?&])ep=\d+&?/, "$1").replace(/[?&]$/, "");
        }
        history.replaceState(null, "", location.pathname + h);
        return;
      }
      var q = new URLSearchParams(location.search);
      if (IS_SERIES) { q.set("ep", String(cur.n)); } else { q.delete("ep"); }
      var qs = q.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : ""));
    } catch (e) {}
  }

  function applyCardProgress() {
    if (!listEl) { return; }
    EPS.forEach(function (ep) {
      var card = listEl.querySelector('.ep-card[data-ep="' + ep.n + '"]');
      if (!card) { return; }
      var el = card.querySelector(".ep-status");
      if (!el) { return; }
      var pos = parseFloat(localStorage.getItem("nova:pos:" + ep.id) || "0");
      if (!isFinite(pos) || pos < 15 || !ep.dur || pos >= ep.dur - 20) {
        el.textContent = idleStatus(ep);
        return;
      }
      el.textContent = String(LABELS.continue || "%T%")
        .split("%T%").join(fmt(pos))
        .split("%P%").join(String(Math.min(100, Math.round(pos / ep.dur * 100))));
    });
  }

  function updateCardProgress(pos, dur) {
    var el = cardEl(".ep-status");
    if (!el) { return; }
    if (!isFinite(pos) || pos < 15 || !isFinite(dur) || dur <= 0) {
      el.textContent = idleStatus(cur);
      return;
    }
    el.textContent = String(LABELS.continue || "%T%")
      .split("%T%").join(fmt(pos))
      .split("%P%").join(String(Math.min(100, Math.round(pos / dur * 100))));
  }

  /* ----------------------------------------------------------- subtitles */
  function subLabel(code) {
    if (SUB_NAMES[code]) { return SUB_NAMES[code]; }
    return code.toUpperCase();
  }

  function srtToVtt(text) {
    var body = String(text).replace(/\r/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    return /^\s*WEBVTT/.test(body) ? body : "WEBVTT\n\n" + body;
  }

  var subBlobUrls = [];
  function findSubtitle(base) {
    return fetch(base + ".vtt", { method: "HEAD", cache: "no-store" })
      .then(function (r) { if (r.ok) { return { url: base + ".vtt", type: "vtt" }; } throw new Error("no vtt"); })
      .catch(function () {
        return fetch(base + ".srt", { cache: "no-store" })
          .then(function (r) { if (!r.ok) { throw new Error("no srt"); } return r.text(); })
          .then(function (txt) {
            var u = URL.createObjectURL(new Blob([srtToVtt(txt)], { type: "text/vtt" }));
            subBlobUrls.push(u);
            return { url: u, type: "vtt" };
          })
          .catch(function () { return null; });
      });
  }

  function applySubtitle(code) {
    currentSub = code;
    if (subSel && subSel.value !== code) { subSel.value = code; }
    if (!art) { return; }
    if (code === "off") {
      try { art.subtitle.show = false; } catch (e) {}
      return;
    }
    var src = (cur.subs || {})[code];
    if (!src) {
      try { art.notice.show = t("player.noSubs"); } catch (e) {}
      return;
    }
    art.subtitle.switch(src, { name: subLabel(code), type: "vtt" })
      .then(function () { try { art.subtitle.show = true; } catch (e) {} })
      .catch(function () { try { art.notice.show = t("player.subFailed"); } catch (e) {} });
  }

  function buildSubMenu() {
    var token = ++subToken;
    if (!subSel) { return; }
    subSel.innerHTML = "";
    var off = document.createElement("option");
    off.value = "off";
    off.textContent = t("watch.off");
    subSel.appendChild(off);

    var codes = Object.keys(cur.subs || {});
    codes.forEach(function (code) {
      var opt = document.createElement("option");
      opt.value = code;
      opt.textContent = subLabel(code);
      subSel.appendChild(opt);
    });
    if (!codes.length) {
      var none = document.createElement("option");
      none.disabled = true;
      none.textContent = t("player.noSubs");
      subSel.appendChild(none);
    }
    if (token !== subToken) { return; }
    currentSub = codes.indexOf(currentSub) !== -1 ? currentSub : "off";
    subSel.value = currentSub;
    if (currentSub !== "off") { applySubtitle(currentSub); }
  }

  /* --------------------------------------------------------- info panel */
  function buildInfoPanel() {
    var host = art.template.$player;
    var panel = document.createElement("div");
    panel.className = "vi-panel";
    panel.id = "vi-panel";
    panel.innerHTML = '<div class="vi-head"><span class="vi-title">' + t("watch.videoInfo") +
      '</span><button type="button" class="vi-x" aria-label="' + (t("watch.off") || "Close") + '">✕</button></div>' +
      VI_ROWS.map(function (row) {
        return '<div class="vi-row"><span class="vi-k">' + row[0]() +
          '</span><span class="vi-v" data-vi="' + row[1] + '">—</span></div>';
      }).join("");
    var x = panel.querySelector(".vi-x");
    if (x) {
      x.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeInfo();
      });
    }
    host.appendChild(panel);
    viEls = {};
    VI_ROWS.forEach(function (row) {
      viEls[row[1]] = panel.querySelector('[data-vi="' + row[1] + '"]');
    });
  }

  function fmtBytes(bytes) {
    if (!bytes) { return "0 KB"; }
    if (bytes < 1024) { return Math.round(bytes) + " B"; }
    if (bytes < 1048576) { return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + " KB"; }
    return (bytes / 1048576).toFixed(2) + " MB";
  }

  function bufferRange() {
    var v = art.video, tm = v.currentTime || 0, b = v.buffered, out = null;
    for (var i = 0; i < b.length; i++) {
      if (b.start(i) <= tm + 0.5 && b.end(i) >= tm - 0.1) {
        out = { start: b.start(i), end: b.end(i) };
      }
    }
    return out;
  }

  function hlsLevel() {
    if (!art || !art.hls || !art.hls.levels) { return null; }
    return art.hls.levels[art.hls.currentLevel] || art.hls.levels[0] || null;
  }

  function updateInfo() {
    if (!art || !viEls) { return; }
    var v = art.video;
    var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
    var totalFrames = q ? q.totalVideoFrames : 0;
    var now = performance.now();

    if (!framesMarkAt) {
      framesMark = totalFrames;
      framesMarkAt = now;
    } else if (now - framesMarkAt > 700) {
      fpsValue = Math.round((totalFrames - framesMark) * 1000 / (now - framesMarkAt));
      framesMark = totalFrames;
      framesMarkAt = now;
    }

    netRate = Math.max(0, netBytes - netMark);
    netMark = netBytes;

    var level = hlsLevel();
    var bw = art.hls && art.hls.bandwidthEstimate ? art.hls.bandwidthEstimate : 0;
    var buf = bufferRange();
    var fpsTxt = fpsValue > 0 ? "@" + fpsValue : "";
    var curRes = (v.videoWidth || 0) + "x" + (v.videoHeight || 0);
    var optRes = (level && level.width ? level.width + "x" + level.height : "") ||
      (cur.width ? cur.width + "x" + cur.height : curRes);
    var kbps = bw ? Math.round(bw / 1000) : (level && level.bitrate ? Math.round(level.bitrate / 1000) : (cur.kbps || 0));
    var codec = (level && level.attrs && level.attrs.CODECS)
      ? String(level.attrs.CODECS).replace(/,/g, " / ")
      : (cur.codec || (mp4Fallback ? "avc1 / mp4a" : "—"));

    viEls.id.textContent = (cur.slug || "video") + " / " + (mp4Fallback ? "MP4" : "HLS");
    viEls.view.textContent = Math.round(art.width) + "x" + Math.round(art.height) + "*" +
      (Math.round((window.devicePixelRatio || 1) * 100) / 100) + " / " +
      t("vi.frames", { d: q ? q.droppedVideoFrames : 0, t: totalFrames });
    viEls.res.textContent = curRes + fpsTxt + " / " + optRes + fpsTxt;
    viEls.vol.textContent = Math.round((art.volume || 0) * 100) + "% / 100%";
    viEls.codec.textContent = codec;
    viEls.speed.textContent = kbps ? kbps + " Kbps" : "—";
    viEls.net.textContent = fmtBytes(netRate);
    viEls.buf.textContent = t("vi.seconds", {
      v: (buf ? Math.max(0, buf.end - (v.currentTime || 0)) : 0).toFixed(2)
    });
    viEls.mystery.textContent = (mp4Fallback ? "MP4" : "HLS") +
      ", s:" + (art.hls ? art.hls.currentLevel : "-") +
      " t:" + (v.currentTime || 0).toFixed(2) +
      " b:" + (buf ? buf.start.toFixed(3) + "-" + buf.end.toFixed(3) : "-") +
      " L lvl:" + (art.hls ? art.hls.currentLevel : "-") +
      " pb:" + kbps;
    viEls.date.textContent = new Date().toLocaleString(undefined, { hour12: false });
  }

  /* 调试/自动化入口：控制台里可以 __novaToggleInfo(true/false) 直接开关信息面板 */
  function exposeInfoToggle() {
    window.__novaToggleInfo = function (on) { toggleInfo(on === undefined ? !infoVisible : on); };
  }

  /* 滚动离开播放器 → 画面浮到右下角继续播；滚回原位 → 收回。
   *
   * 为什么不用系统画中画：iOS Safari 没有 pictureInPicture API，Android Chrome 的
   * requestPictureInPicture() 需要用户手势，滚动触发一定被拒 —— 手机端永远没反应。
   * 这里改成纯 CSS 浮动（position: fixed），不动 DOM、不打断播放，两端都生效，
   * 效果也和你截图里那种小窗一致。 */
  var autoFloatIO = null;
  var FLOAT_KEY = "nova:auto-float";

  function autoFloatOn() {
    try { return localStorage.getItem(FLOAT_KEY) !== "0"; } catch (e) { return true; }
  }

  function setAutoFloat(on) {
    try { localStorage.setItem(FLOAT_KEY, on ? "1" : "0"); } catch (e) {}
    if (!on && autoFloatIO) { exitFloat(); }
  }

  var floatState = { on: false, holderH: 0, el: null, holder: null, placeholder: null, savedCss: null };
  var POS_KEY = "nova:float-pos";
  var DRAG_BAND = 28;          // 窗口顶部这段高度可以拖动（避开播放控件）

  /* 位置按屏幕比例保存，换设备/横竖屏切换时也不会跑到屏幕外 */
  function savedFloatPos() {
    try {
      var raw = localStorage.getItem(POS_KEY);
      if (!raw) { return null; }
      var o = JSON.parse(raw);
      if (o && typeof o.x === "number" && typeof o.y === "number") { return o; }
    } catch (e) {}
    return null;
  }

  function applyFloatPos(el) {
    var p = savedFloatPos();
    if (!p) { return; }
    /* 刚加 .nova-float 的那一帧元素还是旧布局，offsetWidth 可能读到 0，
     * 会把"中心比例"当成左上角，位置整体偏移（实测差 90px）。等一帧再算。 */
    var run = function () {
      var w = el.offsetWidth || 179;
      var h = el.offsetHeight || Math.round(w * 9 / 16);
      var x = Math.max(4, Math.min(window.innerWidth - w - 4, p.x * window.innerWidth - w / 2));
      var y = Math.max(4, Math.min(window.innerHeight - h - 4, p.y * window.innerHeight - h / 2));
      setVarPos(el, x, y);
    };
    if (typeof requestAnimationFrame === "function") { requestAnimationFrame(run); } else { run(); }
  }

  /* 直接写 left/top（内联 important）。整段覆盖 style 之后 CSS 变量已经不起作用，
   * 所以拖拽和「记住的位置」都必须落到具体属性上。 */
  function setVarPos(el, x, y) {
    if (!el.style.getPropertyValue("width") || el.style.getPropertyValue("width") === "auto") {
      el.style.setProperty("width", Math.round(el.offsetWidth) + "px", "important");
    }
    el.style.setProperty("left", Math.round(x) + "px", "important");
    el.style.setProperty("top", Math.round(y) + "px", "important");
    el.style.setProperty("right", "auto", "important");
    el.style.setProperty("bottom", "auto", "important");
  }

  function clearFloatPos(el) {
    ["--nova-float-x", "--nova-float-y", "--nova-float-r", "--nova-float-b", "--nova-float-w", "--nova-float-h"].forEach(function (k) {
      el.style.removeProperty(k);
    });
    // 内联的吸顶样式也要清干净，否则恢复后播放器还钉在顶部
    ["position", "top", "left", "right", "bottom", "width", "height", "margin",
     "max-width", "z-index", "border-radius", "overflow", "box-shadow"].forEach(function (k) {
      el.style.removeProperty(k);
    });
  }

  function saveFloatPos(el) {
    var r = el.getBoundingClientRect();
    try {
      localStorage.setItem(POS_KEY, JSON.stringify({
        x: (r.left + r.width / 2) / window.innerWidth,
        y: (r.top + r.height / 2) / window.innerHeight
      }));
    } catch (e) {}
  }

  function enableFloatDrag(el) {
    if (el.__novaDragBound) { return; }
    el.__novaDragBound = true;
    var drag = null;

    el.addEventListener("pointerdown", function (e) {
      if (!floatState.on) { return; }
      var r = el.getBoundingClientRect();
      // 只在顶部一条带上开始拖，避免和进度条/按钮抢事件
      if (e.clientY - r.top > DRAG_BAND) { return; }
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    }, true);

    el.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) { return; }
      drag.moved = true;
      var w = el.offsetWidth, h = el.offsetHeight;
      var x = Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX - drag.dx));
      var y = Math.max(4, Math.min(window.innerHeight - h - 4, e.clientY - drag.dy));
      setVarPos(el, x, y);
      if (drag.moved) { e.preventDefault(); }
    }, true);

    function endDrag(e) {
      if (!drag) { return; }
      try { el.releasePointerCapture(drag.id); } catch (err) {}
      drag = null;
      saveFloatPos(el);
    }
    el.addEventListener("pointerup", endDrag, true);
    el.addEventListener("pointercancel", endDrag, true);
  }

  var FLOAT_LABEL = {
    zh: "自动吸顶", en: "Auto dock", ja: "自動ドック", ko: "자동 고정",
    es: "Anclar solo", fr: "Ancrage auto", de: "Auto andocken", ru: "Авто-закрепление",
    fil: "Auto dock"
  };
  var PIP_LABEL = {
    zh: "自动画中画", en: "Auto PiP", ja: "自動ピクチャー・イン", ko: "자동 PIP",
    es: "PiP automático", fr: "PiP auto", de: "Auto-PiP", ru: "Авто-PiP",
    fil: "Auto PiP"
  };
  var FLOAT_HINT = {
    zh: "滚到页面别处时，播放器吸在屏幕顶部继续播放",
    en: "Dock the player to the top when you scroll away",
    ja: "ページをスクロールしても右下で再生を続けます",
    ko: "다른 곳으로 스크롤해도 오른쪽 아래에서 계속 재생합니다",
    es: "Al desplazarte, sigue reproduciendo en una ventana pequeña",
    fr: "Continue la lecture dans une petite fenêtre en bas à droite",
    de: "Beim Scrollen läuft das Video in einer kleinen Ecke weiter",
    ru: "Видео продолжает играть в углу при прокрутке",
    fil: "Ituloy ang pag-play sa maliit na sulok kapag nag-scroll"
  };

  function uiLang() {
    var l = (window.NOVA && window.NOVA.lang) || "zh";
    return FLOAT_LABEL[l] ? l : "zh";
  }

  function floatLabel() {
    var narrow = window.matchMedia("(max-width: 640px)").matches;
    return (narrow ? FLOAT_LABEL : PIP_LABEL)[uiLang()];
  }
  function floatHint() { return FLOAT_HINT[uiLang()]; }

  /* 手机端判定：一律用视口宽度，不要用元素可见比例（见交接文档 9.1 坑 2）。 */
  function isNarrowMode() {
    return window.matchMedia("(max-width: 640px)").matches;
  }

  /* 吸顶时整段覆盖播放器的 style。
   *
   * 为什么必须这么做：
   *  - 老 iOS / 老 WebView 不支持 CSS aspect-ratio，只给 width 会渲染出 0 高，吸顶后一片空白；
   *  - ArtPlayer 会自己往元素写内联尺寸，逐条 setProperty 有时压不住，整段覆盖最可靠；
   *  - 真机上遇到过 CSS 是旧的（.nova-float 没那条规则），class 加了元素却不动 —— 内联
   *    !important 优先级最高，可以绕过资源缓存问题。
   *
   * 注意：这是一个**模块级函数**，必须放在这里而不是 enterFloat 内部。
   * 历史 bug：它原先是 enterFloat 里的局部变量，外部 floatGuard / inst.on('resize') /
   * check() 三处调用它时全都 ReferenceError，导致「resize 后 fixed 被 ArtPlayer 顶掉却
   * 补不回来」——手机端吸顶看着生效（首次靠 CSS 规则），一滚动地址栏收起就失效。
   * 而且那句 `var sizeIt = ...` 谁都没调用过，所以 grep / node --check 都查不出来。 */
  function sizeIt(el) {
    el = el || floatState.el;
    if (!el) { return; }
    var narrow = isNarrowMode();
    var w = narrow ? Math.max(200, window.innerWidth - 16) : 240;
    var h = Math.round(w * 9 / 16);
    // 只记录第一次进入吸顶前的原始 style，后续重复调用不能覆盖它
    if (!floatState.savedCss) { floatState.savedCss = el.getAttribute("style") || ""; }
    var css = "position:fixed!important;top:8px!important;" +
      (narrow ? "left:8px!important;right:8px!important;width:auto!important;"
              : "left:auto!important;right:24px!important;width:240px!important;") +
      "bottom:auto!important;height:" + h + "px!important;max-height:none!important;" +
      "margin:0!important;max-width:none!important;z-index:2147482000!important;" +
      "border-radius:8px!important;overflow:hidden!important;box-shadow:0 6px 24px rgba(0,0,0,.5)!important;";
    el.setAttribute("style", css);
  }

  function enterFloat() {
    if (floatState.on || !floatState.el || !floatState.holder) { return; }
    var el = floatState.el;
    // 全屏 / 网页全屏时不要浮（会和全屏状态打架）
    try {
      if (document.fullscreenElement || el.classList.contains("art-fullscreen-web") ||
          el.classList.contains("art-fullscreen")) { return; }
    } catch (e) {}
    // 用播放器自身高度，别用父容器：iOS 上父容器经常量到 0，
    // 老代码直接 return，于是「怎么下滑都不吸顶」。
    var h = el.getBoundingClientRect().height || el.offsetHeight || 0;
    floatState.holderH = h;
    /* 占位块留在文档流原位：吸顶后用它判断"是否滚回到播放器位置"，
     * 否则元素已经是 fixed 在顶部，永远判成可见，会 enter/exit 抖动。 */
    if (!floatState.placeholder && floatState.holder) {
      var ph = document.createElement("div");
      ph.className = "nova-float-placeholder";
      ph.style.height = (h > 0 ? h : 200) + "px";
      floatState.holder.parentNode && floatState.holder.parentNode.insertBefore(ph, floatState.holder);
      floatState.placeholder = ph;
    }
    if (floatState.holder) { floatState.holder.style.minHeight = ""; }
    el.classList.add("nova-float");
    floatState.on = true;
    enableFloatDrag(el);
    // 先落默认尺寸/定位（手机=贴顶整宽，桌面=右下小窗）
    sizeIt(el);
    /* 拖动位置只在**桌面小窗**下生效。
     *
     * 手机端吸顶的形态是「贴顶部 8px、整宽」，不是可拖的小窗；套用历史拖拽坐标
     * 会让播放器跑到视口外（实测 top=-600，等于吸顶后看不见）。
     * 桌面端用户把小窗拖到右下角后，下次吸顶才会回到他习惯的位置。 */
    if (!isNarrowMode() && savedFloatPos()) {
      applyFloatPos(el);
    }
  }

  function exitFloat() {
    if (!floatState.on) { return; }
    if (floatState.el) {
      floatState.el.classList.remove("nova-float");
      if (floatState.savedCss !== null && floatState.savedCss !== undefined) {
        floatState.el.setAttribute("style", floatState.savedCss);   // 还原被整段覆盖的 style
        floatState.savedCss = null;
      } else {
        clearFloatPos(floatState.el);
      }
    }
    if (floatState.placeholder) {
      try { floatState.placeholder.remove(); } catch (e) {}
      floatState.placeholder = null;
    }
    if (floatState.holder) { floatState.holder.style.minHeight = ""; }
    floatState.on = false;
  }

  /* 手机端设置面板 → 底部弹层（bottom sheet）。
   *
   * 背景：设置菜单是 `.art-settings` 容器，内部装着**多个** `.art-setting-panel`
   * （一级菜单 + 每一个带 selector 的子菜单各一个）。点开子菜单时 ArtPlayer 的
   * `render()` 会 `cache.get(...)` 取出**缓存的子面板**再 `appendChild` 到同一个
   * `.art-settings` 里，用 `.art-current` 决定谁可见。
   *
   * 所以**绝不能搬某一个 panel**：
   *  - 搬走了它，点一级项时 render() 又把子面板 append 回原容器（在播放器小框里），
   *    于是出现「子菜单在黑框里、点不动」。
   *  - 搬走了它，ArtPlayer 的「焦点判定」`C(e, $player)` 也会认为点击在播放器外，
   *    直接 emit('blur') 把整个菜单关掉。
   * 正确做法：**搬 `.art-settings` 容器本身**，所有子面板随容器一起走，
   * ArtPlayer 的 `appendChild` / 焦点判定 / 点外部关闭全部照旧成立。
   *
   * 另外 `.art-settings` 是 position:absolute + overflow:hidden，在手机小播放器里
   * 必然被裁；容器搬到 <body> 后用 .nova-sheet 改成 fixed 定位，尺寸由这里写。 */
  function fitSettingPanel(inst) {
    var el = inst && inst.template && inst.template.$player;
    var sheet = inst && inst.template && inst.template.$setting;
    if (!el || !sheet) { return; }

    // 面板=可见的那一个（点开子菜单后仍要拿到“当前显示”的那个来测高度）
    function activePanel() {
      var p = sheet.querySelector(".art-setting-panel.art-current");
      if (p) { return p; }
      return sheet.querySelector(".art-setting-panel");
    }

    var veil = null;
    var closeBtn = null;

    function isNarrow() {
      return window.matchMedia("(max-width: 640px)").matches;
    }
    // 「打开」的唯一判据用容器上的 class：ArtPlayer 只在显示时加 .art-setting-show
    function isOpen() {
      return el.classList.contains("art-setting-show");
    }

    /* 内容实际宽度：桌面靠 SETTING_WIDTH，手机上取容器里最宽面板的自然宽度。
     * 用 --art-setting-width（各 item 的内联 width）比读 scrollWidth 可靠。 */
    function sheetContentWidth() {
      var w = 0;
      var items = sheet.querySelectorAll(".art-setting-item");
      for (var i = 0; i < items.length; i++) {
        var iw = parseFloat(items[i].style.width) || 0;
        if (iw > w) { w = iw; }
      }
      if (!w) {
        try { w = parseFloat(getComputedStyle(el).getPropertyValue("--art-settings-item-width")) || 0; } catch (e) {}
      }
      return w || 0;
    }

    /* 把弹层贴到播放器底边（参考站形态：从播放器底部向上展开）。
     * 所有几何都写 CSS 变量，panel 只负责背景/圆角，容器负责滚动与定位。 */
    function positionSheet() {
      if (!sheet.__novaSheet || !el) { return; }
      var r = el.getBoundingClientRect();
      var vw = window.innerWidth;
      var vh = window.innerHeight;

      /* 在手机上让弹层铺满播放器所在的整列（左右各留 0），比跟着 250px 的
       * SETTING_WIDTH 走更接近参考站的「整行 tab」观感。
       * 桌面不动（本来就不进 nova-sheet 分支）。 */
      var pad = 8;
      var left = Math.max(pad, Math.round(r.left));
      var width = Math.min(vw - left - pad, Math.round(r.width) - (left - Math.round(r.left)) * 2);
      if (width < 200) {
        left = Math.max(0, Math.round(r.left));
        width = Math.min(vw, Math.round(r.width));
      }
      var bottomGap = Math.max(0, Math.round(vh - r.bottom));

      /* 向上可用空间：从播放器底边到视口顶，留 8px 余量。
       * 早先按「不超过播放器顶边」算，手机上播放器只有 ~187px，6 个设置项
       * 要滚才看得全，用户感知就是被截断。 */
      var maxH = Math.max(200, Math.round(r.bottom) - 8);

      /* 宽度同时写到容器和它里面的面板：容器若是 auto 宽度会塌成内容宽度，
       * 面板给出 100% 才能真的撑满。 */
      [sheet, veil].forEach(function (node) {
        if (!node) { return; }
        node.style.setProperty("--nova-sheet-left", left + "px");
        node.style.setProperty("--nova-sheet-width", width + "px");
        node.style.setProperty("--nova-sheet-bottom", bottomGap + "px");
        node.style.setProperty("--nova-sheet-maxh", maxH + "px");
      });
      /* ArtPlayer 的 resize() 每次都会给容器写 inline height（行数×35）与 width。
       * 我们的 padding/圆角 / 关闭按钮都会让「行数×35」不够用，子面板会被挤出
       * 容器下边界（实测子菜单 y 306~592 全在可视区外、点不到）。
       * 高度改由 CSS 的 max-height 决定，这里把 inline height 清掉；
       * inline width 也清掉，改由 --nova-sheet-width 统一控制。 */
      if (sheet.style.height) { sheet.style.removeProperty("height"); }
      if (sheet.style.width) { sheet.style.removeProperty("width"); }
      if (sheet.style.left) { sheet.style.removeProperty("left"); }
      if (sheet.style.right) { sheet.style.removeProperty("right"); }
    }

    function ensureChrome() {
      if (!veil) {
        veil = document.createElement("div");
        veil.className = "nova-sheet-veil";
        veil.addEventListener("click", closeSheet);
        veil.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
      }
      if (!veil.parentNode) { document.body.appendChild(veil); }
      if (!closeBtn) {
        closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "nova-sheet-close";
        closeBtn.setAttribute("aria-label", "关闭设置");
        closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
        closeBtn.addEventListener("click", function (e) {
          e.preventDefault();
          e.stopPropagation();
          closeSheet();
        });
      }
    }

    /* 统一关闭：走 ArtPlayer 自己的 setting 按钮，保证 class 与内部状态一致。
     * 之前缺「关闭」入口 —— 点遮罩虽然也能关，但遮罩被面板盖住时就没地方点了。 */
    function closeSheet() {
      var opener = el.querySelector(".art-control-setting");
      if (opener) { opener.click(); }
    }

    function mountSheet() {
      if (sheet.__novaSheet) { return; }
      // 记录原位置：容器在 .art-video-player 里通常就是 $player 的某个子节点
      if (!sheet.__novaHome) {
        sheet.__novaHome = { parent: sheet.parentNode, next: sheet.nextSibling };
      }
      sheet.classList.add("nova-sheet");
      document.body.appendChild(sheet);
      sheet.__novaSheet = true;
      ensureChrome();
      // 关闭按钮跟着容器走（放在容器里，定位与遮罩一致）
      if (closeBtn && closeBtn.parentNode !== sheet) { sheet.appendChild(closeBtn); }
      positionSheet();
      sheet.scrollTop = 0;
    }

    /* 点面板内部不应该触发 ArtPlayer 的「点外部收起」。
     * 容器已经在 <body> 下，但只要事件冒泡到 document，ArtPlayer 的 document:click
     * 处理器就会用 `C(e, $player)` / `C(e, $setting)` 判断 —— 前者 false、
     * 后者 true（因为容器还是 $setting 本身），所以其实**不会**被关掉。
     * 真正的问题是别的 document 级点外关闭（比如播放页自己的），这里仍然在容器上
     * 冒泡阶段拦一下，最稳。 */
    function swallow(e) { e.stopPropagation(); }
    sheet.addEventListener("pointerdown", swallow);
    sheet.addEventListener("click", swallow);

    function unmountSheet() {
      if (!sheet.__novaSheet) { return; }
      sheet.classList.remove("nova-sheet");
      sheet.__novaSheet = false;
      if (closeBtn && closeBtn.parentNode === sheet) { sheet.removeChild(closeBtn); }
      if (sheet.__novaHome && sheet.__novaHome.parent) {
        var home = sheet.__novaHome;
        if (home.next && home.next.parentNode === home.parent) {
          home.parent.insertBefore(sheet, home.next);
        } else {
          home.parent.appendChild(sheet);
        }
      }
      if (veil && veil.parentNode) { veil.parentNode.removeChild(veil); }
      // 清掉我们写的几何，避免残留影响下次原生 resize()
      ["--nova-sheet-left", "--nova-sheet-width", "--nova-sheet-bottom", "--nova-sheet-maxh"].forEach(function (k) {
        sheet.style.removeProperty(k);
      });
    }

    var syncing = false;
    function sync() {
      // 防重入：sync 内部会改 class / style，而它们又是 MutationObserver 的目标，
      // 不挡住就会自激循环（表现为风扇狂转、面板闪烁）。
      if (syncing) { return; }
      syncing = true;
      try {
        var narrow = isNarrow();
        var open = isOpen();
        if (narrow && open) {
          mountSheet();     // 已挂载时是空操作
          positionSheet();  // 但每次打开/尺寸变化都要重算贴合位置
        } else if (sheet.__novaSheet) {
          // 桌面，或面板已关闭 → 放回去
          unmountSheet();
        }
        var want = !!(narrow && open);
        if (el.classList.contains("nova-panel-open") !== want) {
          el.classList.toggle("nova-panel-open", want);
        }
      } finally {
        syncing = false;
      }
    }

    // 容器的 class（.art-setting-show）与 innerHTML 变化都要盯：
    // 点开子菜单会新增/切换面板节点
    try {
      new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ["class"] });
      new MutationObserver(sync).observe(sheet, { attributes: true, attributeFilter: ["class"], childList: true, subtree: true });
    } catch (e) {}
    window.addEventListener("resize", sync);
    // 滚动时播放器相对视口的位置会变（含吸顶切换），面板必须跟着走
    var onSheetScroll = function () { if (sheet.__novaSheet) { positionSheet(); } };
    document.addEventListener("scroll", onSheetScroll, true);
    window.addEventListener("scroll", onSheetScroll, { passive: true });
    var opener = el.querySelector(".art-control-setting");
    if (opener) { opener.addEventListener("click", function () { setTimeout(sync, 0); setTimeout(sync, 60); setTimeout(sync, 200); }); }
    sync();

    /* 手机端设置入口从播放器控制条挪到了播放器下方的独立按钮（见 gray.js）。
     * 每个功能一个按钮：点开该项的子面板，再点关闭。
     *
     * Artplayer 的 setting 内部：this.option 是「一级菜单」数组，每个一级项
     * 的 selector 就是它的子项数组。openItem(name) 的等价操作是
     *   setting.render(该一级项的 selector)   ← 进入子菜单
     *   setting.render(setting.option)        ← 回到一级菜单
     * 再配合 setting.show 控制整个面板显隐；两者都由 Artplayer 维护，
     * 比自己加 class 可靠（resize()、返回行、选中态都照旧）。 */
    function findTopLevel(name) {
      var list = (inst.setting && inst.setting.option) || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].name === name) { return list[i]; }
      }
      return null;
    }

    var openedKey = null;   // 当前从外部按钮打开的项（用于再点关闭）

    window.__novaSettingPanel = {
      isOpen: function () { return isOpen(); },
      open: function () { try { inst.setting.show = true; } catch (e) {} },
      close: function () { try { inst.setting.show = false; } catch (e) {} },
      toggle: function () {
        try { inst.setting.show = !isOpen(); } catch (e) {}
        return isOpen();
      },
      /* 打开某一项的子面板；同一个按钮再点一次就收起整个面板。
       * 已打开别的项时直接切过去，不先关再开（避免闪一下）。 */
      toggleItem: function (name) {
        try {
          if (!name) { return this.toggle(); }
          if (isOpen() && openedKey === name) {
            inst.setting.show = false;
            openedKey = null;
            return false;
          }
          var top = findTopLevel(name);
          inst.setting.show = true;
          if (top && top.selector && top.selector.length) {
            inst.setting.render(top.selector);
          } else if (top) {
            // 非 selector（range/switch/button）：留在二级菜单的同级更好用
            var parent = top.$parent;
            inst.setting.render(parent || inst.setting.option);
          } else {
            inst.setting.render(inst.setting.option);
          }
          openedKey = name;
          return true;
        } catch (e) {
          return false;
        }
      },
      current: function () { return isOpen() ? openedKey : null; }
    };

    window.__novaPanelProbe = function () {
      var p = activePanel() || sheet;
      var r = p.getBoundingClientRect();
      var sr = sheet.getBoundingClientRect();
      return { top: Math.round(r.top), h: Math.round(r.height), bottom: Math.round(r.bottom),
               left: Math.round(r.left), width: Math.round(r.width),
               sheetTop: Math.round(sr.top), sheetBottom: Math.round(sr.bottom),
               vw: window.innerWidth, vh: window.innerHeight,
               sheet: !!sheet.__novaSheet,
               open: isOpen(),
               cls: el.classList.contains("nova-panel-open"),
               items: sheet.querySelectorAll(".art-setting-item").length,
               closeBtn: !!closeBtn && closeBtn.parentNode === sheet,
               fullyVisible: r.top >= -1 && r.bottom <= window.innerHeight + 1 };
    };
  }

  /* 手机端设置：每一项 = 一个原生 <select> 下拉框。
   *
   * 之前是「点按钮 → 弹 Artplayer 的黑框面板 → 里面再选」，在手机上要处理
   * 被裁、遮罩、焦点、关闭一堆问题，体验也重。现在直接把可选项做进 select：
   * 点下拉、选中、立刻生效，再弹一条临时提示确认。
   * 桌面端仍走播放器内的齿轮面板，不受影响。 */
  function setupMobileSettingSelects() {
    var selects = document.querySelectorAll("select[data-setting]");
    if (!selects.length) { return; }

    function toast(msg) {
      var t = document.getElementById("setting-toast");
      if (!t) {
        t = document.createElement("div");
        t.id = "setting-toast";
        t.className = "v2-setting-toast";
        t.setAttribute("role", "status");
        t.setAttribute("aria-live", "polite");
        document.body.appendChild(t);
      }
      t.textContent = msg;
      t.classList.add("show");
      clearTimeout(t.__timer);
      t.__timer = setTimeout(function () { t.classList.remove("show"); }, 1800);
    }

    function reflect() {
      // 播放速度
      var rateSel = document.querySelector('select[data-setting="playback-rate"]');
      if (rateSel && art) {
        var r = String(art.playbackRate || 1);
        if (rateSel.value !== r) {
          var has = Array.prototype.some.call(rateSel.options, function (o) { return o.value === r; });
          if (has) { rateSel.value = r; }
        }
      }
      // 画面比例
      var arSel = document.querySelector('select[data-setting="aspect-ratio"]');
      if (arSel && art) {
        var asp = String((art.option && art.option.aspectRatio) || art.aspectRatio || "default");
        if (asp === "default" || asp === "" || asp === "undefined") { asp = "default"; }
        if (arSel.value !== asp) {
          var hasAr = Array.prototype.some.call(arSel.options, function (o) { return o.value === asp; });
          if (hasAr) { arSel.value = asp; }
        }
      }
      // 字幕
      var subSel = document.querySelector('select[data-setting="subtitles"]');
      if (subSel && subSel.value !== currentSub) {
        var hasSub = Array.prototype.some.call(subSel.options, function (o) { return o.value === currentSub; });
        if (hasSub) { subSel.value = currentSub; } else { subSel.value = "off"; }
      }
      // 视频信息 / 自动吸顶
      var infoSel = document.querySelector('select[data-setting="nova-info"]');
      if (infoSel) {
        var want = infoVisible ? "on" : "off";
        if (infoSel.value !== want) { infoSel.value = want; }
      }
      var floatSel = document.querySelector('select[data-setting="nova-float"]');
      if (floatSel) {
        var wantF = autoFloatOn() ? "on" : "off";
        if (floatSel.value !== wantF) { floatSel.value = wantF; }
      }
    }

    Array.prototype.forEach.call(selects, function (sel) {
      sel.addEventListener("change", function () {
        var kind = sel.getAttribute("data-setting");
        var val = sel.value;
        var label = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : val;
        switch (kind) {
          case "playback-rate":
            try { if (art) { art.playbackRate = parseFloat(val) || 1; } } catch (e) {}
            break;
          case "aspect-ratio":
            try { if (art) { art.aspectRatio = val === "default" ? "default" : val; } } catch (e) {}
            break;
          case "subtitles":
            try { applySubtitle(val); } catch (e) {}
            break;
          case "nova-info":
            try { toggleInfo(val === "on"); } catch (e) {}
            break;
          case "nova-float":
            try { setAutoFloat(val === "on"); } catch (e) {}
            break;
        }
        toast(label);
        setTimeout(reflect, 30);
      });
    });
    reflect();
    // 播放/切集后引擎可能自己改了倍速或字幕，回到这页时同步一下
    try {
      if (art) {
        art.on("video:loadedmetadata", function () { setTimeout(reflect, 80); });
        art.on("video:play", function () { setTimeout(reflect, 80); });
      }
    } catch (e) {}
  }

  /* 真机排查用：地址后面加 ?novafloat=1，屏幕右下角实时显示吸顶判定状态。
   * 手机上没法开控制台，只能把它画在页面上。 */
  function mountFloatDebug() {
    var on = false;
    try {
      // 这是 hash 路由，参数通常挂在 #/watch/...?novafloat=1 里，不能只看 location.search
      on = /[?&]novafloat=1/.test(location.search + location.hash);
    } catch (e) {}
    if (!on || document.getElementById("nova-float-debug")) { return; }
    var box = document.createElement("div");
    box.id = "nova-float-debug";
    box.style.cssText = "position:fixed;left:6px;bottom:6px;z-index:2147483000;max-width:92vw;" +
      "background:rgba(0,0,0,.86);color:#0f0;font:11px/1.5 ui-monospace,monospace;" +
      "padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre-wrap";
    document.body.appendChild(box);
    setInterval(function () {
      var v = document.querySelector("video");
      var el = document.querySelector(".art-video-player");
      var r = el ? el.getBoundingClientRect() : null;
      box.textContent = [
        "float=" + (el && el.classList.contains("nova-float")),
        "scroll=" + (window.__lastFloatRatio === undefined ? "?" : Math.round(window.__lastFloatRatio)),
        "paused=" + (v ? v.paused : "novideo"),
        "ready=" + (v ? v.readyState : "-"),
        "narrow=" + window.matchMedia("(max-width: 640px)").matches,
        "enabled=" + (function () { try { return localStorage.getItem("nova:auto-float") !== "0"; } catch (e) { return "?"; } })(),
        "pip=" + document.pictureInPictureEnabled + (window.__novaPipError ? " err=" + window.__novaPipError : ""),
        "rect=" + (r ? Math.round(r.left) + "," + Math.round(r.top) + " " + Math.round(r.width) + "x" + Math.round(r.height) : "-"),
        "wh=" + window.innerWidth + "x" + window.innerHeight
      ].join("\n");
    }, 400);
  }

  function setupAutoFloat(inst) {
    if (autoFloatIO) { try { clearInterval(autoFloatIO); } catch (e) {} autoFloatIO = null; }
    exitFloat();
    var el = inst && inst.template && inst.template.$player;
    if (!el || !el.parentElement) { return; }
    floatState.el = el;
    floatState.holder = el.parentElement;
    var v = inst.video;
    if (!v) { return; }

    /* 不再用 IntersectionObserver：iOS Safari 里当滚动发生在内部容器
     * （#v2-scroll 这种 overflow:auto）时，observer 经常一次回调都没有，
     * 表现就是「真机完全不吸顶」。改成直接算 getBoundingClientRect，
     * scroll 事件 + 600ms 兜底轮询，任何浏览器都可靠。 */

    var narrowMode = function () { return window.matchMedia("(max-width: 640px)").matches; };
    var pipBlocked = false;
    var pipExiting = false;

    /* 桌面走播放器自带的画中画（系统小窗，可拖到任意位置、切标签页也能看） */
    var enterPip = function () {
      if (!v || !document.pictureInPictureEnabled || typeof v.requestPictureInPicture !== "function") { return; }
      if (document.pictureInPictureElement === v) { return; }
      var pr = v.requestPictureInPicture();
      if (pr && pr.catch) {
        // 浏览器拒绝（缺手势/不支持）本次不再重试，回到视口再恢复
        pr.catch(function (err) {
          pipBlocked = true;
          window.__novaPipError = (err && err.name) || "error";
        });
      }
    };

    var exitPip = function () {
      if (document.pictureInPictureElement !== v) { return; }
      pipExiting = true;
      var pr = document.exitPictureInPicture();
      if (pr && pr.then) {
        pr.then(function () { pipExiting = false; }).catch(function () { pipExiting = false; });
      }
    };

    // Chrome 的 requestPictureInPicture 需要「用户手势」，滚动不算。
    // 第一次可能借了点击播放的余温成功，之后就会一直被拒。
    // 所以被拒后监听下一次点击/按键，顺手补一次 —— 用户点一下页面就能进画中画。
    var retryOnGesture = function () {
      if (!pipBlocked || pipExiting) { return; }
      if (window.matchMedia("(max-width: 640px)").matches) { return; }
      if (!v || v.paused || v.ended) { return; }
      var vis = window.__lastFloatRatio;
      if (vis !== undefined && vis > 0.2) { return; }
      pipBlocked = false;
      window.__novaPipError = "";
      enterPip();
    };
    document.addEventListener("pointerdown", retryOnGesture, true);
    document.addEventListener("keydown", retryOnGesture, true);

    v.addEventListener("leavepictureinpicture", function () {
      // 用户自己关掉的：本次滚动不再弹回来
      if (!pipExiting) { pipBlocked = true; }
    });

    /* ArtPlayer 在窗口 resize（手机滚动时地址栏收起就是）会重算尺寸并重写播放器
     * 的 style，把我们写的 fixed 顶掉 —— 真机表现就是「float=true 但 rect 还在原位」。
     * 守住 style 属性，一旦发现不是 fixed 就立刻补回来。 */
    var floatGuard = new MutationObserver(function () {
      if (!floatState.on || !floatState.el) { return; }
      if (getComputedStyle(floatState.el).position !== "fixed") { sizeIt(floatState.el); }
    });
    try { floatGuard.observe(el, { attributes: true, attributeFilter: ["style"] }); } catch (e) {}
    if (typeof inst.on === "function") {
      try { inst.on("resize", function () { if (floatState.on) { sizeIt(floatState.el); } }); } catch (e) {}
    }

    var raf = 0;
    var lastSwitch = 0;

    /* 判据就一条：页面往下滚过了播放器，就吸顶；滚回顶部就恢复。
     * 不再算可见比例 —— 真机上容器怪、ratio 不可靠，这里只看 scrollTop。 */
    var getScrollTop = function () {
      var sc = document.getElementById("v2-scroll");
      var winY = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
      var boxY = sc ? sc.scrollTop : 0;
      return Math.max(winY, boxY);
    };

    /* 判定「播放器是否已经滚出视口上方」。
     *
     * 历史：以前只读 #v2-scroll.scrollTop。播放页改成左右两栏后，播放器在
     * .v2-watch-main 里，而吸顶判据必须反映**播放器自己**离视口顶部多远，
     * 否则换个容器结构就失效（线上就是这样挂的）。
     *
     * 现在优先用播放器占位块/自身的 getBoundingClientRect().top：
     *   - top > 60  → 还在视野内，不吸顶
     *   - top <= 0  → 已完全滚出上边界，该吸顶
     * 吸顶后元素变成 fixed（top=8），此时改用占位块的位置判断「是否滚回来」，
     * 占位块留在文档流原位，不会因为 fixed 而误判。 */
    var getFloatOffset = function () {
      var ref = floatState.placeholder || el;
      if (!ref) { return getScrollTop(); }
      var r = ref.getBoundingClientRect();
      if (!r || (!r.width && !r.height && !floatState.placeholder)) {
        // 元素还没布局（display:none 等），退回滚动量
        return getScrollTop();
      }
      // 返回「已经滚过多少」：正值表示播放器顶部已越过视口顶部
      return -r.top;
    };

    var check = function () {
      if (!floatState.el) { return; }
      var st = getFloatOffset();
      window.__lastFloatRatio = st;          // 调试面板上显示的就是这个偏移量
      if (floatState.on && getComputedStyle(el).position !== "fixed") { sizeIt(floatState.el); }
      var now = Date.now();
      if (now - lastSwitch < 200) { return; }

      if (narrowMode()) {
        // 滚回播放器原来的位置（还没越过顶部）就恢复
        if (st <= 20) {
          if (floatState.on) { lastSwitch = now; exitFloat(); }
          return;
        }
        // 越过顶部 80px 才开始吸顶，留一点缓冲避免边界抖动
        if (st > 80 && !floatState.on && autoFloatOn() && !v.paused && !v.ended) {
          lastSwitch = now;
          enterFloat();
        }
        return;
      }

      // 桌面：滚走用系统画中画
      var inPip = document.pictureInPictureElement === v;
      if (st <= 20) {
        pipBlocked = false;
        if (inPip) { lastSwitch = now; exitPip(); }
        return;
      }
      if (st > 80 && autoFloatOn() && !v.paused && !v.ended && !inPip && !pipBlocked) {
        lastSwitch = now;
        enterPip();
      }
    };

    var onScroll = function () {
      if (raf) { return; }
      raf = requestAnimationFrame(function () { raf = 0; check(); });
    };

    document.addEventListener("scroll", onScroll, true);   // capture: 内部容器滚动也能收到
    window.addEventListener("scroll", onScroll, { passive: true });
    // iOS 上容器滚动的 scroll 事件有时被节流掉，touchmove 一定会来
    document.addEventListener("touchmove", onScroll, { passive: true });
    document.addEventListener("wheel", onScroll, { passive: true });
    document.addEventListener("touchend", check, { passive: true });
    window.addEventListener("resize", check);
    document.addEventListener("visibilitychange", check);
    v.addEventListener("play", check);
    v.addEventListener("playing", check);
    v.addEventListener("pause", exitFloat);
    v.addEventListener("ended", exitFloat);
    autoFloatIO = setInterval(check, 600);                 // 兜底：WebView/旧 Safari 滚动静默时也生效
    check();

    window.__novaFloatProbe = function () {
      return { on: floatState.on, ratio: window.__lastFloatRatio, enabled: autoFloatOn(),
               paused: v.paused, ratioKnown: window.__lastFloatRatio !== undefined };
    };
  }

  /* iOS 的 DOM 全屏无法锁横屏（Safari 不支持 screen.orientation.lock），
   * 全屏按钮改走原生播放器，系统会自动横屏。Android 保持 ArtPlayer 的 DOM 全屏，
   * 并在进入全屏后尝试 lock('landscape')。 */
  function setupOrientation(inst) {
    var v = inst && inst.video;
    var el = inst && inst.template && inst.template.$player;
    if (!v || !el) { return; }
    var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

    if (isIOS && typeof v.webkitEnterFullscreen === "function") {
      var btn = el.querySelector(".art-control-fullscreen");
      if (btn) {
        btn.addEventListener("click", function (e) {
          e.preventDefault();
          e.stopImmediatePropagation();
          try { v.webkitEnterFullscreen(); } catch (err) {}
        }, true);
      }
    }

    document.addEventListener("fullscreenchange", function () {
      if (!document.fullscreenElement) { return; }
      try {
        if (screen.orientation && typeof screen.orientation.lock === "function") {
          var p = screen.orientation.lock("landscape");
          if (p && p.catch) { p.catch(function () {}); }
        }
      } catch (err) {}
    });
  }

  function closeInfo() {
    toggleInfo(false);
    try {
      var items = art && art.contextmenu && art.contextmenu.items;
      if (items && items.forEach) {
        items.forEach(function (it) {
          if (it && it.name === "nova-info") { it.show = true; }
        });
      }
    } catch (e) {}
  }

  exposeInfoToggle();

  function toggleInfo(on) {
    infoVisible = !!on;
    if (!art) { return; }
    if (!viEls) { buildInfoPanel(); }
    var panel = art.template.$player.querySelector("#vi-panel");
    if (panel) { panel.classList.toggle("show", infoVisible); }
    if (frame) { frame.classList.toggle("info-on", infoVisible); }
    clearInterval(infoTimer);
    if (infoVisible) {
      netMark = netBytes;
      framesMarkAt = 0;
      updateInfo();
      infoTimer = setInterval(updateInfo, 1000);
    }
  }

  /* ------------------------------------------------------------ playback */
  function playSafe() {
    if (!art) { return; }
    var p = art.play();
    if (p && p.catch) { p.catch(function () {}); }
  }

  function destroyHls() {
    if (art && art.hls) {
      try { art.hls.destroy(); } catch (e) {}
      art.hls = null;
    }
  }

  function m3u8Loader(video, src, inst) {
    var player = inst || art;
    var Hls = window.Hls;
    destroyHls();
    // Prefer hls.js whenever MSE is usable: real bitrate/buffer telemetry and
    // recovery hooks. Native HLS stays as the iOS/Safari fallback.
    if (!Hls || !Hls.isSupported()) {
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
        return;
      }
      try { player.notice.show = t("player.hlsFallback"); } catch (e) {}
      fallbackToMp4();
      return;
    }
    var h = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      maxBufferLength: 90,
      maxMaxBufferLength: 240,
      maxBufferSize: 220 * 1000 * 1000,
      backBufferLength: 45,
      manifestLoadingMaxRetry: 5,
      levelLoadingMaxRetry: 8,
      fragLoadingMaxRetry: 10,
      fragLoadingRetryDelay: 500,
      nudgeMaxRetry: 8,
      startLevel: 0
    });
    h.on(Hls.Events.ERROR, function (evt, data) {
      if (!data || !data.fatal) { return; }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        try { h.recoverMediaError(); return; } catch (e) {}
      }
      fallbackToMp4();
    });
    h.loadSource(src);
    h.attachMedia(video);
    h.on(Hls.Events.MEDIA_ATTACHED, function () { try { h.startLoad(); } catch (e) {} });
    h.on(Hls.Events.FRAG_LOADED, function (evt, data) {
      try { netBytes += (data.frag.stats && data.frag.stats.loaded) || 0; } catch (e) {}
    });
    h.on(Hls.Events.LEVEL_LOADED, function (evt, data) {
      try { netBytes += (data.stats && data.stats.loaded) || 0; } catch (e) {}
    });
    player.hls = h;
  }

  function fallbackToMp4() {
    if (!art || mp4Fallback || !cur.mp4) {
      showError(t("player.error"));
      return;
    }
    mp4Fallback = true;
    var at = art.currentTime || 0;
    var wasPlaying = art.playing;
    destroyHls();
    setStatus(t("watch.mp4"));
    art.switchUrl(cur.mp4)
      .then(function () {
        if (at > 1) { try { art.currentTime = at; } catch (e) {} }
        if (wasPlaying) { playSafe(); }
        try { art.notice.show = t("player.hlsFallback"); } catch (e) {}
      })
      .catch(function () { showError(t("player.error")); });
  }

  function countView() {
    if (viewCounted || !cur) { return; }
    viewCounted = true;
    var url = BASE + "/api/public.php?a=view&id=" + encodeURIComponent(cur.id);
    fetch(url, { method: "POST", keepalive: true }).catch(function () {});
  }

  function createArt(src) {
    art = new window.Artplayer({
      container: "#art",
      url: src,
      poster: url(cur.wide || cur.poster),
      theme: "#ff4757",
      // ArtPlayer only ships en + zh-cn; every other locale gets a table pushed
      // in through the i18n option so menus and tooltips follow the page language.
      lang: (window.NOVA && (window.NOVA.artLang || window.NOVA.art)) || "en",
      i18n: (window.NOVA && window.NOVA.art18n) || {},
      volume: 0.9,
      autoplay: false,
      autoSize: false,
      autoMini: true,
      setting: true,
      playbackRate: true,
      aspectRatio: true,
      hotkey: true,
      pip: true,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: true,
      playsInline: true,
      lock: true,
      fastForward: true,
      autoOrientation: true,
      airplay: false,
      subtitleOffset: true,
      backdrop: true,
      gesture: true,
      screenshot: false,
      autoPlayback: false,
      moreVideoAttr: { preload: "auto" },
      cssVar: { "--art-theme": "#ff4757" },
      customType: { m3u8: m3u8Loader },
      settings: []
    });
    art0 = art;
    setupAutoFloat(art);
    fitSettingPanel(art);
    mountFloatDebug();
    setupOrientation(art);

    art.on("ready", function () { try { art.loading.show = false; } catch (e) {} });

    // Resume has to land *after* ArtPlayer's own seek-to-0 on load.
    art.on("video:loadedmetadata", function () { setTimeout(applyResume, 40); });
    art.on("video:canplay", function () { setTimeout(applyResume, 40); });

    art.on("video:play", function () {
      frame.classList.add("is-playing");
      hideError();
      countView();
    });
    art.on("video:pause", function () {
      frame.classList.remove("is-playing");
      // A paused player is not buffering; never leave the spinner spinning.
      try { art.loading.show = false; } catch (e) {}
      savePosition();
    });
    art.on("video:playing", function () {
      stallTries = 0;
      clearTimeout(stallTimer);
      try { art.loading.show = false; } catch (e) {}
      hideError();
    });
    art.on("video:waiting", function () {
      if (!art.playing || failed) { return; }
      try { art.loading.show = true; } catch (e) {}
      armStall();
    });
    art.on("video:timeupdate", scheduleSave);
    art.on("video:seeked", function () { savePosition(); });
    art.on("video:ended", function () {
      try { localStorage.removeItem(posKey()); } catch (e) {}
      var el = cardEl(".ep-status");
      if (el) { el.textContent = idleStatus(cur); }
      if (window.nv && window.nv.forget) { window.nv.forget(location.pathname + location.search); }
    });
    art.on("video:error", function () {
      if (!mp4Fallback) { fallbackToMp4(); return; }
      setTimeout(function () {
        if (art && art.video.readyState >= 2) { return; }
        showError(t("player.error"));
      }, 7000);
    });

    art.setting.add({
      name: "subtitles",
      html: t("watch.subtitles"),
      tooltip: Object.keys(cur.subs || {}).map(subLabel).join(" / ") || t("player.noSubs"),
      selector: [{ html: t("watch.off"), value: "off", default: true }].concat(
        Object.keys(cur.subs || {}).map(function (code) {
          return { html: subLabel(code), value: code };
        })
      ),
      onSelect: function (item) { applySubtitle(item.value); return item.html; }
    });

    // ArtPlayer ships a second, built-in stats panel (player version / video URL
    // / resolution …) that can be opened from its own menus. We only ever want
    // ONE info surface, so the built-in one is disabled and every menu entry is
    // wired to our panel instead.
    try { art.info.show = false; } catch (e) {}
    try { art.setting.remove("info"); } catch (e) {}
    try { art.contextmenu.remove("info"); } catch (e) {}
    try {
      art.contextmenu.add({
        name: "nova-info",
        index: 40,
        html: t("watch.videoInfo"),
        click: function (item) {
          toggleInfo(!infoVisible);
          item.show = false;
        }
      });
    } catch (e) {}

    art.setting.add({
      name: "nova-info",
      html: t("watch.videoInfo"),
      tooltip: t("watch.viHint"),
      selector: [
        { html: t("watch.off"), value: "off", default: true },
        { html: t("watch.on"), value: "on" }
      ],
      onSelect: function (item) {
        toggleInfo(item.value === "on");
        return item.html;
      }
    });

    // 自动浮起：滚到页面别处时画面缩到右下角继续播
    try {
      var floatOn = autoFloatOn();
      art.setting.add({
        name: "nova-float",
        html: floatLabel(),
        tooltip: floatHint(),
        selector: [
          { html: t("watch.on"), value: "on", default: floatOn },
          { html: t("watch.off"), value: "off", default: !floatOn }
        ],
        onSelect: function (item) {
          setAutoFloat(item.value === "on");
          return item.html;
        }
      });
    } catch (e) {}

    if (currentSub !== "off") { applySubtitle(currentSub); }
  }

  /* ------------------------------------------------------ resume + save */
  function applyResume() {
    if (!art || failed) { return; }
    var d = art.duration;
    if (!isFinite(d) || d <= 0) { return; }

    if (!restored) {
      restored = true;
      seekTries = 0;
      targetSeek = -1;
      var saved = parseFloat(localStorage.getItem(posKey()) || "0");
      if (!isFinite(saved)) { saved = 0; }
      if (saved > 15 && saved < d - 20) {
        targetSeek = saved;
        if (resumeText) {
          resumeText.textContent = String(LABELS.resume || "%T%").split("%T%").join(fmt(saved));
        }
        if (toast) {
          toast.classList.add("show");
          clearTimeout(toastTimer);
          toastTimer = setTimeout(function () { toast.classList.remove("show"); }, 11000);
        }
        wantPlay = true;
      } else {
        if (saved >= d - 20) { try { localStorage.removeItem(posKey()); } catch (e) {} }
        updateCardProgress(0, d);
      }
    }

    if (targetSeek > 0) {
      var drift = Math.abs((art.currentTime || 0) - targetSeek);
      if (drift > 6 && seekTries < 3) {
        seekTries++;
        try { art.currentTime = targetSeek; } catch (e) {}
        return;
      }
      if (drift <= 6) { targetSeek = -1; }
    }
    if (wantPlay) { wantPlay = false; playSafe(); }
  }

  function savePosition() {
    if (!art) { return; }
    var pos = art.currentTime;
    var dur = art.duration;
    if (!isFinite(pos) || pos <= 0 || !restored) { return; }
    try { localStorage.setItem(posKey(), String(pos)); } catch (e) {}
    updateCardProgress(pos, dur);

    if (window.nv && window.nv.remember && isFinite(dur) && dur > 0) {
      window.nv.remember({
        url: location.pathname + location.search,
        title: IS_SERIES ? (cfg.title + " · " + epLabel(cur.n)) : cfg.title,
        subtitle: cur.title && IS_SERIES ? cur.title : "",
        poster: cur.poster || cur.wide || "",
        p: Math.round(pos),
        d: Math.round(dur)
      });
    }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosition, 800);
  }
  window.addEventListener("pagehide", savePosition);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { savePosition(); }
  });

  function armStall() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(function () {
      if (!art || !art.playing || failed) { return; }
      if (art.video.readyState >= 3) {
        try { art.loading.show = false; } catch (e) {}
        return;
      }
      stallTries++;
      if (stallTries === 1) {
        if (art.hls) { try { art.hls.startLoad(); } catch (e) {} }
      } else if (stallTries >= 3 && !mp4Fallback) {
        fallbackToMp4();
        return;
      }
      armStall();
    }, 12000);
  }

  function startOver() {
    try { localStorage.removeItem(posKey()); } catch (e) {}
    restored = true;
    targetSeek = -1;
    wantPlay = false;
    if (toast) { toast.classList.remove("show"); }
    if (art) {
      try { art.currentTime = 0; } catch (e) {}
      playSafe();
    }
    var el = cardEl(".ep-status");
    if (el) { el.textContent = idleStatus(cur); }
  }

  function probe(src) {
    return fetch(src, { method: "HEAD", cache: "no-store" })
      .then(function (r) { return r.ok; })
      .catch(function () { return false; });
  }

  function setSource(ep, autoplay) {
    cur = ep;
    restored = false;
    failed = false;
    mp4Fallback = false;
    mp4Tried = false;
    wantPlay = !!autoplay;
    targetSeek = -1;
    seekTries = 0;
    stallTries = 0;
    viewCounted = false;
    clearTimeout(stallTimer);
    hideError();
    if (toast) { toast.classList.remove("show"); }
    if (frame) { frame.classList.remove("is-playing"); }
    updateChrome();
    buildSubMenu();
    setStatus(t("watch.loading"));

    var hlsUrl = url(ep.hls);
    var mp4Url = url(ep.mp4);

    if (!hlsUrl && !mp4Url) {
      showError(t("player.error"));
      return;
    }

    var start = function (src, isHls) {
      if (cur !== ep) { return; }
      mp4Fallback = !isHls;
      setStatus(isHls ? t("watch.hls") : t("watch.mp4"));
      if (!art) { createArt(src); return; }
      destroyHls();
      art.poster = url(ep.wide || ep.poster);
      art.switchUrl(src).catch(function () { showError(t("player.error")); });
    };

    if (hlsUrl) {
      probe(hlsUrl).then(function (ok) {
        if (cur !== ep) { return; }
        if (ok) { start(hlsUrl, true); }
        else if (mp4Url) { start(mp4Url, false); }
        else { showError(t("player.error")); }
      });
    } else {
      start(mp4Url, false);
    }
  }

  function goTo(n) {
    var ep = epByNo(n);
    if (!ep) { return; }
    setSource(ep, true);
  }
  if (window.nv) { window.nv.goTo = goTo; }

  /* -------------------------------------------------------------- wiring */
  function wire() {
    var retry = document.getElementById("retry-btn");
    if (retry) {
      retry.addEventListener("click", function () {
        if (!art) { location.reload(); return; }
        setSource(cur, true);
      });
    }
    ["restart-btn", "resume-restart"].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) { b.addEventListener("click", startOver); }
    });
    var dismiss = document.getElementById("resume-dismiss");
    if (dismiss) {
      dismiss.addEventListener("click", function () { toast.classList.remove("show"); });
    }
    if (subSel) {
      subSel.addEventListener("change", function () { applySubtitle(this.value); });
    }
    var next = document.getElementById("next-btn");
    if (next) {
      next.addEventListener("click", function () {
        var nums = epNumbers(), idx = nums.indexOf(cur.n);
        if (idx >= 0 && idx < nums.length - 1) {
          goTo(nums[idx + 1]);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    }
    /* 手机端：设置项改成原生下拉框（select），不再弹 Artplayer 的黑框面板。
     *
     * 为什么不用面板：那个面板在手机小屏上要么被裁、要么盖住半个画面，
     * 而且还得处理焦点/遮罩/关闭一堆状态。原生 <select> 直接由系统渲染，
     * 点一下就列出可选项，选完立刻生效，交互和系统的表单一致。
     * 选中后弹一条临时提示，说明改动已生效。 */
    setupMobileSettingSelects();
    if (listEl) {
      listEl.addEventListener("click", function (e) {
        var card = e.target.closest ? e.target.closest(".ep-card[data-ep]") : null;
        if (!card) { return; }
        var n = Number(card.getAttribute("data-ep"));
        if (n !== cur.n) { goTo(n); } else { playSafe(); }
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }

  /* ---------------------------------------------------------- boot chain */
  function loadScript(src, label) {
    return new Promise(function (resolve) {
      var tries = 0;
      (function attempt() {
        var s = document.createElement("script");
        s.src = src + (tries ? "?r=" + tries : "");
        s.async = true;
        s.onload = function () { resolve(true); };
        s.onerror = function () {
          tries++;
          if (tries < 4) { setTimeout(attempt, 600); }
          else { console.error("[player] failed to load " + label); resolve(false); }
        };
        document.head.appendChild(s);
      })();
    });
  }

  var startEp = Number(cfg.startEp || EPS[0].n);
  cur = epByNo(startEp) || EPS[0];

  renderEpisodes();
  updateChrome();
  wire();

  Promise.all([
    loadScript(BASE + "/assets/artplayer-5.4.0.min.js", "artplayer"),
    loadScript(BASE + "/assets/hls.light.min.js", "hls.js")
  ]).then(function (res) {
    if (!res[0]) {
      showError(t("player.libFailed"));
      return;
    }
    setSource(cur, false);
  });
})();