/* NOVA STREAM — player engine.
 * Driven entirely by window.NOVA.watch, so the same code serves a 13-episode
 * series and a single uploaded film. Self-hosted ArtPlayer + hls.js only. */
(function () {
  "use strict";

  var cfg = (window.NOVA || {}).watch;
  if (!cfg || !cfg.episodes || !cfg.episodes.length) { return; }

  var t = window.nv.t;
  var BASE = window.nv.base || "";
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
  function renderEpisodes() {
    if (!listEl) { return; }
    listEl.innerHTML = "";
    EPS.forEach(function (ep) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "ep-card" + (ep.n === cur.n ? " current" : "");
      card.setAttribute("data-ep", String(ep.n));

      var thumb = document.createElement("span");
      thumb.className = "ep-thumb";
      if (ep.n === cur.n) {
        thumb.innerHTML = '<span class="play-mini"><svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg></span>';
      } else if (ep.poster) {
        var img = document.createElement("img");
        img.src = ep.poster;
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        thumb.appendChild(img);
      } else {
        thumb.innerHTML = '<span class="num">' + pad(ep.n) + "</span>";
      }
      card.appendChild(thumb);

      var info = document.createElement("span");
      info.className = "ep-info";
      var num = document.createElement("span");
      num.className = "ep-num";
      num.textContent = epLabel(ep.n);
      var name = document.createElement("span");
      name.className = "ep-name";
      name.textContent = ep.title || ep.titleEn || "";
      var meta = document.createElement("span");
      meta.className = "ep-meta";
      var dur = document.createElement("span");
      dur.className = "ep-duration";
      dur.textContent = ep.minutes ? ep.minutes + " min" : "—";
      var dot = document.createElement("span");
      dot.textContent = "·";
      var st = document.createElement("span");
      st.className = "ep-status";
      st.textContent = LABELS.available || "";
      meta.appendChild(dur);
      meta.appendChild(dot);
      meta.appendChild(st);
      info.appendChild(num);
      info.appendChild(name);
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
      live.innerHTML = "<b>" + t("watch.nowPlaying") + "</b>" +
        (IS_SERIES ? " &nbsp;/&nbsp; " + epLabel(cur.n) : "");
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
        if (active) {
          thumb.innerHTML = '<span class="play-mini"><svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg></span>';
        } else if (ep && ep.poster) {
          thumb.innerHTML = "";
          var img = document.createElement("img");
          img.src = ep.poster;
          img.alt = "";
          img.loading = "lazy";
          thumb.appendChild(img);
        } else {
          thumb.innerHTML = '<span class="num">' + pad(n) + "</span>";
        }
      });
    }

    try {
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
        el.textContent = LABELS.available || "";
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
      el.textContent = LABELS.available || "";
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
    panel.innerHTML = VI_ROWS.map(function (row) {
      return '<div class="vi-row"><span class="vi-k">' + row[0]() +
        '</span><span class="vi-v" data-vi="' + row[1] + '">—</span></div>';
    }).join("");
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
    viEls.date.textContent = new Date().toString();
  }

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
      if (el) { el.textContent = LABELS.available || ""; }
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
    if (el) { el.textContent = LABELS.available || ""; }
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
