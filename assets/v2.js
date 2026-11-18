/* =========================================================================
   NOVA STREAM · /v2 交互层
   动画参数与 OuonnkiTV 源码保持一致：
     · 顶栏/侧栏滚动隐藏：向下累计 24px 收起，向上累计 16px 展开，距顶 8px 内常显
     · 主题切换：View Transitions 圆形扩散，400ms ease-out / ease-in
     · hero：embla + autoplay 5000ms，hover 暂停
     · Tab 指示条：spring(420, 38, 0.35) → 用等效回弹曲线
   ========================================================================= */
(function () {
  'use strict';

  var RECENT_KEY = 'nova:recent';
  var THEME_KEY = 'nova:v2-theme';
  // ?theme=dark|light 便于分享与回归测试
  (function () {
    try {
      var q = new URLSearchParams(location.search).get('theme');
      if (q === 'dark' || q === 'light') {
        document.documentElement.classList.toggle('dark', q === 'dark');
        localStorage.setItem(THEME_KEY, q);
      }
    } catch (e) {}
  })();

  var app = document.getElementById('v2-app');
  var scrollEl = document.getElementById('v2-scroll');
  var navwrap = document.getElementById('v2-navwrap');
  var navinner = document.getElementById('v2-navinner');
  var side = document.getElementById('v2-side');

  /* ------------------------------------------------------------ 主题切换 */
  var themeBtn = document.getElementById('v2-theme');
  function isDark() { return document.documentElement.classList.contains('dark'); }

  function applyTheme(dark, x, y) {
    var root = document.documentElement;
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', dark ? '#0a0a0a' : '#ffffff'); }

    if (typeof document.startViewTransition !== 'function') {
      root.classList.toggle('dark', dark);
      return;
    }
    root.style.setProperty('--vt-x', x + 'px');
    root.style.setProperty('--vt-y', y + 'px');
    // 它：切暗色 = 新视图从点击点扩散；切亮色 = 旧视图向点击点收缩
    root.setAttribute('data-theme-transition', dark ? 'expand' : 'contract');
    var vt = document.startViewTransition(function () { root.classList.toggle('dark', dark); });
    vt.finished.finally(function () { root.removeAttribute('data-theme-transition'); });
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', function (e) {
      var r = themeBtn.getBoundingClientRect();
      var x = e.clientX || (r.left + r.width / 2);
      var y = e.clientY || (r.top + r.height / 2);
      applyTheme(!isDark(), x, y);
    });
  }

  /* ------------------------------------------- 滚动时收起顶栏 / 侧栏
     对应 useScrollChromeVisibility + computeNextScrollChromeState */
  if (scrollEl && navwrap && navinner && side && app) {
    var HIDE = 24, SHOW = 16, TOP_REVEAL = 8;
    var st = { last: 0, anchor: 0, dir: 'none', visible: true };

    function setChrome(visible) {
      st.visible = visible;
      if (visible) {
        navwrap.style.height = '4rem';
        navinner.classList.remove('-translate-y-2', 'opacity-0', 'pointer-events-none');
        side.classList.remove('v2-side-off');
        app.style.setProperty('--sidebar-top', '4rem');
      } else {
        navwrap.style.height = '0rem';
        navinner.classList.add('-translate-y-2', 'opacity-0', 'pointer-events-none');
        side.classList.add('v2-side-off');
        app.style.setProperty('--sidebar-top', '0rem');
      }
    }

    var ticking = false;
    scrollEl.addEventListener('scroll', function () {
      if (ticking) { return; }
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        var top = Math.max(0, scrollEl.scrollTop);
        var delta = top - st.last;
        var dir = delta > 0 ? 'down' : (delta < 0 ? 'up' : st.dir);

        if (top <= TOP_REVEAL) {
          st.anchor = top; st.last = top; st.dir = dir;
          if (!st.visible) { setChrome(true); }
          return;
        }
        // st.dir 为 'none' 表示页面从顶部首次滚动，此时 anchor 应保持 0，
        // 否则首屏下滑会把 anchor 重置成当前位置、位移永远差不够 HIDE，顶栏收不起来。
        if (dir !== st.dir && delta !== 0 && st.dir !== 'none') { st.anchor = top; }

        if (dir === 'down' && st.visible && top - st.anchor >= HIDE) {
          setChrome(false);
        } else if (dir === 'up' && !st.visible && st.anchor - top >= SHOW) {
          setChrome(true);
        }
        st.dir = dir; st.last = top;
      });
    }, { passive: true });

    // 回到顶部按钮
    var toTop = document.getElementById('v2-totop');
    if (toTop) {
      scrollEl.addEventListener('scroll', function () {
        var on = scrollEl.scrollTop > 400;
        toTop.classList.toggle('hidden', !on);
        toTop.classList.toggle('grid', on);
      }, { passive: true });
      toTop.addEventListener('click', function () {
        scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  /* ------------------------------------------------------- 移动端抽屉 */
  var trigger = document.getElementById('v2-trigger');
  var drawer = document.getElementById('v2-drawer');
  if (trigger && drawer) {
    trigger.addEventListener('click', function () {
      drawer.classList.add('is-open');
      drawer.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    });
    drawer.addEventListener('click', function (e) {
      if (e.target.closest('[data-drawer-close]') || e.target.tagName === 'A') {
        drawer.classList.remove('is-open');
        drawer.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
      }
    });
  }

  /* --------------------------------------------- 侧栏/抽屉里的「搜索」项
     灰度版暂无独立搜索页，就不要把人送出灰度版：就地聚焦顶栏搜索框。
     顶栏表单自己会带着 q 提交（当前仍由旧站 / 承接），链路不断。 */
  var searchBox = document.getElementById('v2-q');
  Array.prototype.forEach.call(document.querySelectorAll('[data-focus-search]'), function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      if (drawer) {
        drawer.classList.remove('is-open');
        drawer.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
      }
      if (!searchBox) return;
      // 抽屉有 240ms 滑出动画，等它收起来再聚焦，否则焦点会被动画带走
      setTimeout(function () {
        searchBox.focus();
        searchBox.select();
      }, 60);
    });
  });

  /* ----------------------------------------------------------- 语言切换 */
  var langSel = document.querySelector('[data-v2-lang]');
  if (langSel) {
    langSel.addEventListener('change', function () {
      var u = new URL(location.href);
      u.searchParams.set('lang', langSel.value);
      location.href = u.toString();
    });
  }

  /* --------------------------------------------------------------- hero */
  function initEmbla(node, opts, plugins) {
    if (!node || typeof window.EmblaCarousel !== 'function') { return null; }
    var container = node.querySelector('.overflow-hidden > .flex');
    if (!container) { return null; }
    return window.EmblaCarousel(container, opts, plugins || []);
  }

  function syncHeroCopy(i) {
    document.querySelectorAll('[data-copy-mobile], [data-copy-desktop]').forEach(function (layer) {
      var idx = parseInt(layer.getAttribute('data-copy-mobile') || layer.getAttribute('data-copy-desktop'), 10);
      var on = idx === i;
      layer.classList.toggle('opacity-100', on);
      layer.classList.toggle('opacity-0', !on);
      // 子元素位移序列：标题 100ms / 简介 150ms / 按钮 200ms
      var kids = layer.querySelectorAll(':scope > div, :scope > p');
      kids.forEach(function (k) {
        k.classList.toggle('translate-y-0', on);
        k.classList.toggle('opacity-100', on);
        k.classList.toggle('translate-y-4', !on);
        k.classList.toggle('opacity-0', !on);
      });
    });
  }

  var heroNode = document.querySelector('[data-carousel="hero"]');
  if (heroNode) {
    var heroPlugins = [];
    if (typeof window.EmblaCarouselAutoplay === 'function') {
      heroPlugins.push(window.EmblaCarouselAutoplay({
        delay: 5000,
        stopOnInteraction: false,
        stopOnMouseEnter: true
      }));
    }
    var heroApi = initEmbla(heroNode, { align: 'center', loop: true }, heroPlugins);
    if (heroApi) {
      var onSelect = function () { syncHeroCopy(heroApi.selectedScrollSnap()); };
      heroApi.on('select', onSelect);
      heroApi.on('reInit', onSelect);
      onSelect();
    }
  }

  /* -------------------------------------------------------------- 海报行 */
  document.querySelectorAll('[data-carousel="rail"], [data-carousel="continue"]').forEach(function (node) {
    var api = initEmbla(node, { watchDrag: true, align: 'start' }, []);
    if (!api) { return; }

    var wrap = document.createElement('div');
    wrap.className = 'group/carousel pointer-events-none absolute inset-0';
    var mkBtn = function (dir) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pointer-events-auto border-border bg-background hover:bg-muted absolute top-1/2 size-10 -translate-y-1/2 rounded-full border shadow-sm transition-opacity duration-300 md:size-12 lg:opacity-0 lg:group-hover/carousel:opacity-100';
      b.style[dir === 'prev' ? 'left' : 'right'] = '-1.25rem';
      b.innerHTML = dir === 'prev'
        ? '<svg class="mx-auto size-4 md:size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>'
        : '<svg class="mx-auto size-4 md:size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>';
      b.addEventListener('click', function () {
        dir === 'prev' ? api.scrollPrev() : api.scrollNext();
      });
      return b;
    };
    var prev = mkBtn('prev'), next = mkBtn('next');
    wrap.appendChild(prev); wrap.appendChild(next);
    node.appendChild(wrap);
    node.classList.add('relative');

    var sync = function () {
      var hidePrev = !api.canScrollPrev(), hideNext = !api.canScrollNext();
      prev.style.display = hidePrev ? 'none' : '';
      next.style.display = hideNext ? 'none' : '';
    };
    api.on('select', sync); api.on('reInit', sync); sync();
  });

  /* --------------------------------------------------------- 继续观看 */
  function readRecent() {
    try {
      var raw = window.localStorage.getItem(RECENT_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function renderContinue() {
    var section = document.getElementById('v2-continue');
    var track = document.getElementById('v2-continue-track');
    if (!section || !track) { return; }

    var items = readRecent().filter(function (it) {
      return it && it.url && isFinite(it.p) && isFinite(it.d) && it.d > 0 &&
        it.p > 15 && it.p < it.d - 15;
    }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });

    if (!items.length) { return; }

    track.innerHTML = '';
    items.slice(0, 12).forEach(function (it) {
      var pct = Math.max(2, Math.min(100, Math.round(it.p / it.d * 100)));

      var col = document.createElement('div');
      col.className = 'h-fit min-w-0 shrink-0 grow-0 basis-1/3 pl-4 md:basis-1/4 lg:basis-1/6';

      var a = document.createElement('a');
      a.href = it.url;

      var group = document.createElement('div');
      group.className = 'group cursor-pointer';

      var art = document.createElement('div');
      art.className = 'relative overflow-hidden rounded-lg';

      var ar = document.createElement('div');
      ar.className = 'v2-poster-ar bg-muted relative w-full';
      if (it.poster) {
        var img = document.createElement('img');
        img.src = it.poster; img.alt = ''; img.loading = 'lazy';
        img.className = 'h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110';
        ar.appendChild(img);
      } else {
        var ph = document.createElement('div');
        ph.className = 'bg-muted flex h-full w-full items-center justify-center';
        ph.innerHTML = '<span class="text-muted-foreground text-sm">No Image</span>';
        ar.appendChild(ph);
      }

      var gt = document.createElement('div');
      gt.className = 'pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0';
      var gb = document.createElement('div');
      gb.className = 'pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0';
      ar.appendChild(gt); ar.appendChild(gb);

      var badge = document.createElement('div');
      badge.className = 'absolute right-1 bottom-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white transition-opacity duration-300 group-hover:opacity-0';
      badge.textContent = pct + '%';
      ar.appendChild(badge);

      var ov = document.createElement('div');
      ov.className = 'pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100';
      ov.innerHTML = '<div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg"><svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg></div>';

      art.appendChild(ov);

      var titleWrap = document.createElement('div');
      titleWrap.className = 'mt-2 px-0.5';
      titleWrap.innerHTML = '<p class="text-primary line-clamp-1 text-sm font-medium"></p>';
      titleWrap.querySelector('p').textContent = it.title || '';

      group.appendChild(art);
      group.appendChild(titleWrap);
      a.appendChild(group);
      col.appendChild(a);
      track.appendChild(col);
    });

    section.hidden = false;
    // 内容注入后重新初始化这一行
    var node = section.querySelector('[data-carousel="continue"]');
    if (node && typeof window.EmblaCarousel === 'function') {
      var container = node.querySelector('.overflow-hidden > .flex');
      if (container) {
        var api = window.EmblaCarousel(container, { align: 'start' }, []);
        api.on('select', function () {
          var prev = node.querySelector('button');
          if (prev) { prev.style.display = api.canScrollPrev() ? '' : 'none'; }
        });
      }
    }
  }

  renderContinue();

  var clearBtn = document.querySelector('[data-v2-clear]');
  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      try { window.localStorage.removeItem(RECENT_KEY); } catch (e) {}
      var s = document.getElementById('v2-continue');
      if (s) { s.hidden = true; }
    });
  }

  /* ------------------------------------------------------- 详情页 Tab
     指示条对应它的 layoutId + spring(stiffness 420, damping 38, mass .35) */
  var tabList = document.getElementById('v2-tablist');
  if (tabList) {
    var ind = document.getElementById('v2-tabind');
    var tabs = Array.prototype.slice.call(tabList.querySelectorAll('[data-tab]'));
    var panels = document.querySelectorAll('[data-panel]');

    ind.style.transition = 'left .32s cubic-bezier(.34,1.4,.5,1), width .32s cubic-bezier(.34,1.4,.5,1)';

    function moveInd(btn, instant) {
      var label = btn.querySelector('span') || btn;
      var x = btn.offsetLeft + label.offsetLeft;
      var w = label.offsetWidth;
      if (instant) {
        ind.style.transition = 'none';
        requestAnimationFrame(function () { ind.style.transition = ''; });
      }
      ind.style.left = x + 'px';
      ind.style.width = w + 'px';
    }

    function activate(key, instant) {
      tabs.forEach(function (b) {
        var on = b.getAttribute('data-tab') === key;
        b.querySelector('span').className = on ? 'text-foreground' : 'text-muted-foreground';
        if (on) { moveInd(b, instant); }
      });
      panels.forEach(function (p) {
        p.hidden = p.getAttribute('data-panel') !== key;
      });
    }

    tabs.forEach(function (b) {
      b.addEventListener('click', function () { activate(b.getAttribute('data-tab')); });
    });

    document.querySelectorAll('[data-goto-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-goto-tab');
        activate(key);
        var el = document.querySelector('[data-panel="' + key + '"]');
        if (el && scrollEl) {
          var top = el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - 60;
          scrollEl.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
      });
    });

    activate(tabs[0].getAttribute('data-tab'), true);
    window.addEventListener('resize', function () {
      var cur = tabList.querySelector('[data-tab] span.text-foreground');
      if (cur) { moveInd(cur.parentNode, true); }
    });
  }

})();
