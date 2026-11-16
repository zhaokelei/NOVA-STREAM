/* NOVA STREAM — shared browser runtime: i18n, language switch, home rails. */
(function () {
  "use strict";

  var N = window.NOVA || {};
  var DICT = N.i18n || {};
  var BASE = N.base || "";

  /** Translate a key; {placeholders} are substituted from `vars`. */
  function t(key, vars) {
    var s = DICT[key];
    if (s === undefined) { s = key; }
    if (vars) {
      for (var k in vars) {
        if (Object.prototype.hasOwnProperty.call(vars, k)) {
          s = String(s).split("{" + k + "}").join(String(vars[k]));
        }
      }
    }
    return s;
  }

  window.nv = { t: t, base: BASE, lang: N.lang || "en" };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text !== undefined && text !== null) { node.textContent = String(text); }
    return node;
  }

  /* ------------------------------------------------------ language switch */
  Array.prototype.forEach.call(document.querySelectorAll("[data-lang-switch]"), function (sel) {
    sel.addEventListener("change", function () {
      var url;
      try {
        url = new URL(window.location.href);
        url.searchParams.set("lang", sel.value);
        window.location.href = url.toString();
      } catch (e) {
        window.location.href = sel.value;
      }
    });
  });

  /* ----------------------------------------------------- continue watching */
  var RECENT_KEY = "nova:recent";

  function readRecent() {
    try {
      var raw = window.localStorage.getItem(RECENT_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeRecent(list) {
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 24)));
    } catch (e) { /* storage full or blocked — the player still works */ }
  }

  function renderRecent() {
    var section = document.getElementById("continue");
    var track = document.getElementById("continue-track");
    if (!section || !track) { return; }

    var items = readRecent().filter(function (it) {
      return it && it.url && isFinite(it.p) && isFinite(it.d) && it.d > 0 && it.p > 15 && it.p < it.d - 15;
    });
    if (!items.length) {
      section.classList.add("is-hidden");
      return;
    }

    items.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    track.innerHTML = "";

    items.slice(0, 10).forEach(function (it) {
      var card = el("a", "card");
      card.href = it.url;

      var thumb = el("span", "card-thumb");
      if (it.poster) {
        var img = el("img");
        img.src = it.poster;
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        thumb.appendChild(img);
      } else {
        thumb.appendChild(el("span", "card-ph", (it.title || "?").charAt(0)));
      }
      var pct = Math.max(2, Math.min(100, Math.round(it.p / it.d * 100)));
      thumb.appendChild(el("span", "card-badge", pct + "%"));
      var play = el("span", "card-play");
      play.setAttribute("aria-hidden", "true");
      play.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>';
      thumb.appendChild(play);
      card.appendChild(thumb);

      var body = el("span", "card-body");
      body.appendChild(el("span", "card-title", it.title || ""));
      var meta = el("span", "card-meta", it.subtitle || "");
      body.appendChild(meta);
      var line = el("span", "progress-line");
      var fill = el("span");
      fill.style.width = pct + "%";
      line.appendChild(fill);
      body.appendChild(line);
      card.appendChild(body);

      track.appendChild(card);
    });

    section.classList.remove("is-hidden");
  }

  var clearBtn = document.querySelector("[data-clear-recent]");
  if (clearBtn) {
    clearBtn.addEventListener("click", function () {
      writeRecent([]);
      renderRecent();
    });
  }

  window.nv.remember = function (entry) {
    var list = readRecent().filter(function (it) { return it && it.url !== entry.url; });
    entry.at = Date.now();
    list.unshift(entry);
    writeRecent(list);
  };
  window.nv.recent = readRecent;
  window.nv.forget = function (url) {
    writeRecent(readRecent().filter(function (it) { return it && it.url !== url; }));
  };

  renderRecent();

  /* -------------------------------------------------------------- search */
  /* The field sits in the header. On the homepage it filters the grid live;
     everywhere else Enter submits the form to /?q=… and the home page picks
     the query up on load (see applyFilter() below). */
  var search = document.getElementById("search");
  var grid = document.getElementById("video-grid");
  if (search && grid) {
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".card"));
    var none = document.getElementById("no-results");
    var counter = document.getElementById("library-count");
    var form = search.form;

    var applyFilter = function () {
      var q = search.value.trim().toLowerCase();
      var shown = 0;
      cards.forEach(function (card) {
        var hit = !q || (card.getAttribute("data-title") || "").indexOf(q) !== -1;
        card.classList.toggle("is-hidden", !hit);
        if (hit) { shown++; }
      });
      if (counter) { counter.textContent = q ? shown + " / " + cards.length : cards.length; }
      if (none) { none.classList.toggle("is-hidden", shown > 0 || !q); }
    };

    search.addEventListener("input", applyFilter);
    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        applyFilter();
        var lib = document.getElementById("library");
        if (lib) { lib.scrollIntoView({ behavior: "smooth", block: "start" }); }
        try {
          var u = new URL(location.href);
          if (search.value.trim()) { u.searchParams.set("q", search.value.trim()); }
          else { u.searchParams.delete("q"); }
          history.replaceState(null, "", u.pathname + (u.search || "") + "#library");
        } catch (err) {}
      });
    }
    // Deep link: /?q=… prefills and filters immediately.
    if (search.value.trim()) { applyFilter(); }
  }

  /* ------------------------------------------------- featured hero carousel */
  (function () {
    var hero = document.getElementById("hero");
    if (!hero) { return; }
    var slides = hero.querySelectorAll(".hero-slide");
    var copies = hero.querySelectorAll(".hero-copy");
    var dots = hero.querySelectorAll("[data-hero-dot]");
    if (slides.length < 2) { return; }
    var idx = 0;
    var timer = null;
    function show(n) {
      idx = (n + slides.length) % slides.length;
      slides.forEach(function (el, i) { el.classList.toggle("active", i === idx); });
      copies.forEach(function (el, i) {
        el.classList.toggle("active", i === idx);
        el.hidden = i !== idx;
      });
      dots.forEach(function (el, i) { el.classList.toggle("active", i === idx); });
    }
    function play() {
      if (timer) { clearInterval(timer); }
      timer = setInterval(function () { show(idx + 1); }, 8000);
    }
    dots.forEach(function (el, i) {
      el.addEventListener("click", function () { show(i); play(); });
    });
    // Pause while the pointer rests on the hero, resume on leave.
    hero.addEventListener("mouseenter", function () { if (timer) { clearInterval(timer); } });
    hero.addEventListener("mouseleave", play);
    play();
  })();

  /* --------------------------------------------- keep ?ep= links scrollable */
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (!a) { return; }
    var id = a.getAttribute("href").slice(1);
    if (!id) { return; }
    var target = document.getElementById(id);
    if (!target) { return; }
    e.preventDefault();
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    try { history.replaceState(null, "", "#" + id); } catch (err) {}
  });
})();
