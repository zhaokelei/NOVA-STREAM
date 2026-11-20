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

  /* 播放内核（assets/player.js）依赖 window.nv.t / window.nv.base，这两个原本由旧站的
     app.js 提供。v2 页面不加载 app.js，所以在这里用 boot 数据补一份等价实现；
     已有 window.nv 时不覆盖，避免将来共存时互相打架。 */
  if (!window.nv) {
    var _NOVA = window.NOVA || {};
    var _DICT = _NOVA.i18n || {};
    window.nv = {
      base: _NOVA.base || '',
      lang: _NOVA.lang || 'en',
      t: function (key, vars) {
        // 每次取词都读当前字典：切语言时 gray.js 会替换 NOVA.i18n，
        // 闭包里缓存旧对象的话，播放器侧文案（如「流媒体 · HLS」）永远不跟着变。
        var dict = (window.NOVA && window.NOVA.i18n) || _DICT;
        var s = dict[key];
        if (s === undefined) { s = key; }
        if (vars) {
          for (var k in vars) {
            if (Object.prototype.hasOwnProperty.call(vars, k)) {
              s = String(s).split('{' + k + '}').join(String(vars[k]));
            }
          }
        }
        return s;
      },
      // 播放器内核（player.js）会调这两个写观看记录，旧站由 app.js 实现；
      // v2 不加载 app.js，这里直接落同一份 localStorage，免得灰度版看完不进历史
      remember: function (entry) {
        if (!entry || !entry.url) { return; }
        var list = [];
        try { list = JSON.parse(window.localStorage.getItem('nova:recent') || '[]') || []; } catch (e) { list = []; }
        if (!Array.isArray(list)) { list = []; }
        list = list.filter(function (it) { return it && it.url !== entry.url; });
        entry.at = Date.now();
        list.unshift(entry);
        try { window.localStorage.setItem('nova:recent', JSON.stringify(list.slice(0, 24))); } catch (e) {}
      },
      forget: function (url) {
        var list = [];
        try { list = JSON.parse(window.localStorage.getItem('nova:recent') || '[]') || []; } catch (e) { list = []; }
        if (!Array.isArray(list)) { list = []; }
        try { window.localStorage.setItem('nova:recent', JSON.stringify(list.filter(function (it) { return it && it.url !== url; }))); } catch (e) {}
      },
      recent: function () {
        try { return JSON.parse(window.localStorage.getItem('nova:recent') || '[]') || []; } catch (e) { return []; }
      }
    };
  }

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

  /* ------------------------------------------------------------ 主题切换
     三种模式：light / dark 是手动选择（写库，永远优先）；库为空或 'system'
     时自动——设备报了深色模式就跟设备，否则按本地时间算日出日落。
     算法与 templates/v2_head.php 的首帧内联脚本保持一致。 */
  var THEME_SYSTEM = 'system';

  function themeMode() {
    try {
      var m = localStorage.getItem(THEME_KEY);
      return (m === 'light' || m === 'dark') ? m : THEME_SYSTEM;
    } catch (e) { return THEME_SYSTEM; }
  }

  // 日出日落近似：太阳赤纬 + 中纬度 35°，误差在十几分钟内，够判断白天黑夜。
  function novaAutoDark() {
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (mq && mq.matches) { return true; }          // 设备明确是夜间模式
    var d = new Date();
    var lat = 35 * Math.PI / 180;
    var n = Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5) + 1;
    var dec = 23.44 * Math.PI / 180 * Math.sin(2 * Math.PI * (284 + n) / 365);
    var c = -Math.tan(lat) * Math.tan(dec);
    c = Math.max(-1, Math.min(1, c));
    var half = Math.acos(c) * 12 / Math.PI;
    var h = d.getHours() + d.getMinutes() / 60;
    return h < 12 - half || h >= 12 + half;          // 日出前、日落后算夜
  }

  var themeBtn = document.getElementById('v2-theme');
  function isDark() { return document.documentElement.classList.contains('dark'); }

  // silent = 自动切换（不写库、不走扩散动画），避免把用户的手动选择冲掉
  function applyTheme(dark, x, y, silent) {
    var root = document.documentElement;
    if (!silent) {
      try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (e) {}
    }
    root.style.colorScheme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', dark ? '#0a0a0a' : '#ffffff'); }

    if (silent || typeof document.startViewTransition !== 'function') {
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
      // 点一下就是手动选择（写库），从此不再跟随设备/时间
      applyTheme(!isDark(), x, y);
    });
  }

  // 自动模式跨过日出/日落时静默切换；手动选过的直接跳过。
  // 每分钟看一次，另外页面重新可见时立刻补一次（手机切回来不用等）。
  (function autoThemeWatch() {
    var tick = function () {
      if (themeMode() !== THEME_SYSTEM) { return; }
      var want = novaAutoDark();
      if (want !== isDark()) { applyTheme(want, 0, 0, true); }
    };
    setInterval(tick, 60 * 1000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { tick(); }
    });
  })();

  /* ------------------------------------------- 滚动时收起顶栏 / 侧栏
     对应 useScrollChromeVisibility + computeNextScrollChromeState。
     注意：原版 system.isScrollChromeAnimationEnabled 默认 false，也就是
     顶栏与侧栏**常驻**；只有用户在设置里手动打开「滚动时收起导航」才生效。
     我们照这个默认值走（SCROLL_HIDE_KEY='1' 才启用），否则一进首页下滑
     导航就飞走，和原版观感完全不同。 */
  if (scrollEl && navwrap && navinner && side && app) {
    var HIDE = 24, SHOW = 16, TOP_REVEAL = 8;
    var st = { last: 0, anchor: 0, dir: 'none', visible: true };
    var hideEnabled = false;
    try { hideEnabled = localStorage.getItem('nova:v2-scroll-hide') === '1'; } catch (e) {}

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

    if (!hideEnabled) {
      // 常驻：清掉上一轮可能留下的隐藏类，滚动监听也不用绑
      setChrome(true);
    } else {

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
    }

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
      // 桌面对应原版 collapsible=icon 的开关：icon ↔ 展开（16rem）
      if (window.matchMedia('(min-width: 768px)').matches && side) {
        var collapsed = side.getAttribute('data-collapsible') === 'icon';
        side.setAttribute('data-collapsible', collapsed ? '' : 'icon');
        side.setAttribute('data-state', collapsed ? 'expanded' : 'collapsed');
        return;
      }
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

  /* -------------------------------------- 移动端搜索（对齐原版 SearchBox 手机模式）
     收起态只有一个放大镜按钮；点开后是「返回箭头 + 输入框 + 搜索按钮」，
     焦点在空输入框时弹出「最近搜索」历史（localStorage 持久化，可逐条删除）。 */
  (function () {
    var btn = document.getElementById('v2-msearch-btn');
    var panel = document.getElementById('v2-msearch');
    var backBtn = document.getElementById('v2-msearch-back');
    var input = document.getElementById('v2-mq');
    var goBtn = document.getElementById('v2-mgo');
    var clearBtn = document.querySelector('[data-v2-mclear]');
    var hist = document.getElementById('v2-mhist');
    var histList = document.getElementById('v2-mhist-list');
    if (!btn || !panel || !input) return;

    var KEY = 'nova:v2-search-history';
    var form = document.querySelector('form[role="search"]');
    var action = form ? form.getAttribute('action') : '/v2/search';

    function esc(v) {
      return String(v).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
    function readHist() {
      try {
        var a = JSON.parse(localStorage.getItem(KEY) || '[]');
        return Array.isArray(a) ? a.filter(function (x) { return x && x.c; }) : [];
      } catch (e) { return []; }
    }
    function writeHist(a) {
      try { localStorage.setItem(KEY, JSON.stringify(a.slice(0, 10))); } catch (e) {}
    }
    function saveHist(q) {
      q = String(q || '').trim();
      if (!q) return;
      var a = readHist().filter(function (x) { return x.c !== q; });
      a.unshift({ c: q, at: Date.now() });
      writeHist(a);
    }
    function place() {
      if (!hist) return;
      var r = panel.getBoundingClientRect();
      hist.style.top = Math.round(r.bottom + 8) + 'px';
      hist.style.left = Math.round(r.left + 40) + 'px';
      hist.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
    }
    function renderHist() {
      if (!hist || !histList) return;
      var a = readHist();
      if (!a.length) { hist.hidden = true; histList.innerHTML = ''; return; }
      histList.innerHTML = a.map(function (x, i) {
        return '<div class="hover:bg-accent flex items-center rounded-lg pl-3">' +
          '<svg class="text-muted-foreground mr-3 size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v5l3 2"/></svg>' +
          '<button type="button" class="min-w-0 flex-1 truncate py-2 text-left text-sm" data-hq="' + i + '">' + esc(x.c) + '</button>' +
          '<button type="button" class="text-muted-foreground hover:text-foreground mr-1 grid size-8 shrink-0 place-items-center rounded-md" data-hd="' + i + '" aria-label="Delete">' +
          '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10L18 6"/></svg></button></div>';
      }).join('');
      place();
      hist.hidden = false;
    }
    function open() {
      panel.hidden = false;
      navinner.classList.add('is-msearch');
      input.value = '';
      if (clearBtn) clearBtn.hidden = true;
      renderHist();
      setTimeout(function () { input.focus(); }, 40);
    }
    function close() {
      panel.hidden = true;
      hist.hidden = true;
      navinner.classList.remove('is-msearch');
      input.blur();
    }
    function submit() {
      var q = input.value.trim();
      if (!q) return;
      saveHist(q);
      location.href = action + (action.indexOf('?') < 0 ? '?' : '&') + 'q=' + encodeURIComponent(q);
    }

    btn.addEventListener('click', open);
    backBtn && backBtn.addEventListener('click', close);
    goBtn && goBtn.addEventListener('click', submit);
    clearBtn && clearBtn.addEventListener('click', function () {
      input.value = '';
      clearBtn.hidden = true;
      renderHist();
      input.focus();
    });
    input.addEventListener('input', function () {
      if (clearBtn) clearBtn.hidden = !input.value;
      // 有内容时收起历史（原版此时展示的是搜索建议，本站在服务端搜索，无需建议）
      if (input.value.trim()) { hist.hidden = true; } else { renderHist(); }
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      if (e.key === 'Escape') close();
    });
    histList && histList.addEventListener('click', function (e) {
      var del = e.target.closest('[data-hd]');
      if (del) {
        var a = readHist();
        a.splice(parseInt(del.getAttribute('data-hd'), 10), 1);
        writeHist(a);
        renderHist();
        return;
      }
      var pick = e.target.closest('[data-hq]');
      if (pick) {
        var arr = readHist();
        var item = arr[parseInt(pick.getAttribute('data-hq'), 10)];
        if (item) { input.value = item.c; submit(); }
      }
    });
    document.addEventListener('click', function (e) {
      if (hist.hidden) return;
      if (e.target.closest('#v2-msearch') || e.target.closest('#v2-mhist') || e.target.closest('#v2-msearch-btn')) return;
      hist.hidden = true;
    });
    window.addEventListener('resize', function () { if (!hist.hidden) place(); });
  })();

  /* ------------------------------------------------- 搜索框的清除按钮
     有内容才显示叉号，对应原版 SearchBox 里 inputContent.length > 0 的分支。 */
  var searchBox = document.getElementById('v2-q');
  var searchClear = document.querySelector('[data-search-clear]');
  if (searchBox && searchClear) {
    var syncClear = function () {
      searchClear.classList.toggle('hidden', searchBox.value.trim() === '');
    };
    searchBox.addEventListener('input', syncClear);
    searchBox.addEventListener('change', syncClear);
    syncClear();
    searchClear.addEventListener('click', function () {
      searchBox.value = '';
      syncClear();
      searchBox.focus();
    });
  }

  /* ----------------------------------------------------------- 语言切换 */
  var langSel = document.querySelector('[data-v2-lang]');
  if (langSel) {
    langSel.addEventListener('change', function () {
      // 灰度路由版（gray.js）接管时应当原地切换：整页跳转会丢掉 #/watch/... 的 hash，
      // 用户点了语言就莫名其妙回到首页。
      if (typeof window.__novaSetLang === 'function') {
        window.__novaSetLang(langSel.value);
        return;
      }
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

  /* =========================================================================
     收藏 / 观看记录 / 设置
     全部落 localStorage，与参考站一致的「无账号、本机保存」策略。
     ========================================================================= */

  function T(key, fallback) {
    var dict = (window.NOVA && window.NOVA.i18n) || {};
    var s = dict[key];
    return (typeof s === 'string' && s) ? s : (fallback || key);
  }

  /* -------------------------------------------------------------- 收藏 */
  var FAV_KEY = 'nova:v2-favs';

  function readFavs() {
    try {
      var list = JSON.parse(window.localStorage.getItem(FAV_KEY) || '[]');
      return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }

  function writeFavs(list) {
    try { window.localStorage.setItem(FAV_KEY, JSON.stringify(list.slice(0, 300))); } catch (e) {}
  }

  function favKeyOf(el) {
    var k = el.getAttribute('data-kind') || '';
    var s = el.getAttribute('data-slug') || '';
    return k && s ? k + ':' + s : '';
  }

  /** 详情页的「加入收藏」按钮：切换文案、心形填充、aria-pressed。 */
  var favToggle = document.querySelector('[data-fav-toggle]');
  if (favToggle) {
    var favKey = favKeyOf(favToggle);
    var favLabel = favToggle.querySelector('[data-fav-label]');
    var favHeart = favToggle.querySelector('svg');

    var paintFav = function (on) {
      favToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (favLabel) { favLabel.textContent = on ? T('v2.favAdded', '已加入收藏') : T('v2.favAdd', '加入收藏'); }
      if (favHeart) {
        favHeart.classList.toggle('fill-rose-500', on);
        favHeart.classList.toggle('text-rose-500', on);
      }
    };
    paintFav(readFavs().indexOf(favKey) > -1);

    favToggle.addEventListener('click', function () {
      var list = readFavs();
      var i = list.indexOf(favKey);
      if (i > -1) { list.splice(i, 1); } else { list.unshift(favKey); }
      writeFavs(list);
      paintFav(i === -1);
    });
  }

  /* ------------------------------------------------------ 收藏夹页面渲染 */
  var favGrid = document.getElementById('v2-fav-grid');
  if (favGrid) {
    var cardsEl = document.getElementById('v2-cards');
    var CARD_MAP = {};
    try { CARD_MAP = JSON.parse(cardsEl ? cardsEl.textContent : '{}') || {}; } catch (e) { CARD_MAP = {}; }

    var favEmpty = document.getElementById('v2-fav-empty');
    var favCount = document.getElementById('v2-fav-count');
    var favClear = document.getElementById('v2-fav-clear');

    var buildFavCard = function (key) {
      var c = CARD_MAP[key];
      if (!c) { return null; }

      var wrap = document.createElement('div');
      wrap.className = 'relative';

      var a = document.createElement('a');
      a.href = c.url;
      a.innerHTML =
        '<div class="group cursor-pointer">' +
          '<div class="relative overflow-hidden rounded-lg">' +
            '<div class="v2-poster-ar bg-muted relative w-full">' +
              (c.poster
                ? '<img class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110" src="' + c.poster + '" alt="" loading="lazy" decoding="async" />'
                : '<div class="bg-muted flex h-full w-full items-center justify-center"><span class="text-muted-foreground text-sm">No Image</span></div>') +
              '<div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100">' +
                '<div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">' +
                  '<svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="mt-2 px-0.5"><p class="text-primary line-clamp-1 text-sm font-medium">' + c.title + '</p></div>' +
          '</div>' +
        '</div>';

      var del = document.createElement('button');
      del.type = 'button';
      del.setAttribute('aria-label', T('v2.remove', '移除'));
      del.className = 'absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full text-white/90 transition-colors';
      del.style.background = 'rgba(0,0,0,.55)';
      del.innerHTML = '<svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      del.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var list = readFavs();
        var i = list.indexOf(key);
        if (i > -1) { list.splice(i, 1); writeFavs(list); }
        renderFavs();
      });

      wrap.appendChild(a);
      wrap.appendChild(del);
      return wrap;
    };

    var renderFavs = function () {
      var list = readFavs();
      favGrid.innerHTML = '';
      var shown = 0;
      list.forEach(function (key) {
        var node = buildFavCard(key);
        if (node) { favGrid.appendChild(node); shown++; }
      });

      if (favEmpty) { favEmpty.classList.toggle('hidden', shown > 0); }
      if (favCount) { favCount.textContent = shown ? T('v2.favCount', '{n} favorites').replace('{n}', shown) : ''; }
      if (favClear) { favClear.classList.toggle('hidden', shown === 0); favClear.classList.toggle('inline-flex', shown > 0); }
    };

    renderFavs();

    if (favClear) {
      favClear.addEventListener('click', function () {
        writeFavs([]);
        renderFavs();
      });
    }
  }

  /* ----------------------------------------------------- 观看记录页面渲染 */
  var histList = document.getElementById('v2-hist-list');
  if (histList) {
    var histEmpty = document.getElementById('v2-hist-empty');
    var histCount = document.getElementById('v2-hist-count');
    var histClear = document.getElementById('v2-hist-clear');

    var relTime = function (ts) {
      var diff = Math.max(0, Date.now() - (ts || 0)) / 1000;
      if (diff < 60) { return T('v2.justNow', '刚刚'); }
      if (diff < 3600) { return Math.floor(diff / 60) + T('v2.minAgo', ' 分钟前'); }
      if (diff < 86400) { return Math.floor(diff / 3600) + T('v2.hourAgo', ' 小时前'); }
      return Math.floor(diff / 86400) + T('v2.dayAgo', ' 天前');
    };

    var paintHist = function () {
      var items = readRecent().filter(function (it) {
        return it && it.url && isFinite(it.p) && isFinite(it.d) && it.d > 0;
      }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });

      histList.innerHTML = '';

      items.forEach(function (it) {
        var pct = Math.max(2, Math.min(100, Math.round(it.p / it.d * 100)));
        var row = document.createElement('div');
        row.className = 'border-border bg-sidebar flex items-center gap-3 rounded-lg border p-2 shadow-sm transition-colors hover:bg-accent';

        var a = document.createElement('a');
        // 记录是播放器在旧站路径下写的（/watch/s/xxx），点开要留在灰度版里
        a.href = String(it.url).replace(/^\/watch\//, '/v2/watch/');
        a.className = 'flex min-w-0 flex-1 items-center gap-3';
        a.innerHTML =
          '<div class="bg-muted w-24 shrink-0 overflow-hidden rounded-md sm:w-32">' +
            '<div class="relative w-full" style="aspect-ratio:16/9">' +
              (it.poster ? '<img class="h-full w-full object-cover" src="' + it.poster + '" alt="" loading="lazy" />' : '') +
            '</div>' +
          '</div>' +
          '<div class="min-w-0 flex-1">' +
            '<p class="truncate text-sm font-medium">' + (it.title || it.url) + '</p>' +
            '<div class="bg-muted mt-2 h-1 w-full overflow-hidden rounded-full"><span class="bg-primary block h-full rounded-full" style="width:' + pct + '%"></span></div>' +
            '<p class="text-muted-foreground mt-1 text-xs">' + pct + '% · ' + relTime(it.at) + '</p>' +
          '</div>';

        var del = document.createElement('button');
        del.type = 'button';
        del.setAttribute('aria-label', T('v2.remove', '移除'));
        del.className = 'text-muted-foreground hover:text-foreground shrink-0 p-2 transition-colors';
        del.innerHTML = '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
        del.addEventListener('click', function () {
          var list = readRecent().filter(function (x) { return x.url !== it.url; });
          try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) {}
          paintHist();
        });

        row.appendChild(a);
        row.appendChild(del);
        histList.appendChild(row);
      });

      if (histEmpty) { histEmpty.classList.toggle('hidden', items.length > 0); }
      if (histCount) { histCount.textContent = items.length ? T('v2.histCount', '{n} entries').replace('{n}', items.length) : ''; }
      if (histClear) { histClear.classList.toggle('hidden', items.length === 0); histClear.classList.toggle('inline-flex', items.length > 0); }
    };

    paintHist();

    if (histClear) {
      histClear.addEventListener('click', function () {
        try { window.localStorage.removeItem(RECENT_KEY); } catch (e) {}
        paintHist();
      });
    }
  }

  /* -------------------------------------------------------- 设置页交互 */
  var themeGroup = document.querySelectorAll('[data-theme-mode]');
  if (themeGroup.length) {
    var paintThemeModes = function () {
      var cur = 'light';
      try {
        var saved = window.localStorage.getItem(THEME_KEY);
        cur = (saved === 'dark' || saved === 'light' || saved === 'system') ? saved : 'system';
      } catch (e) {}
      Array.prototype.forEach.call(themeGroup, function (b) {
        var on = b.getAttribute('data-theme-mode') === cur;
        b.classList.toggle('bg-primary', on);
        b.classList.toggle('text-primary-foreground', on);
        b.classList.toggle('shadow-sm', on);
        b.classList.toggle('text-muted-foreground', !on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    };

    var resolveDark = function (mode) {
      if (mode === 'dark') { return true; }
      if (mode === 'light') { return false; }
      return novaAutoDark();
    };

    Array.prototype.forEach.call(themeGroup, function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-theme-mode');
        try { window.localStorage.setItem(THEME_KEY, mode); } catch (e) {}
        var dark = resolveDark(mode);
        var r = btn.getBoundingClientRect();
        // silent 传给 applyTheme，避免它把库里的 'system' 改写成 light/dark
        applyTheme(dark, r.left + r.width / 2, r.top + r.height / 2, mode === THEME_SYSTEM);
        paintThemeModes();
      });
    });

    paintThemeModes();
  }

  var scrollToggle = document.getElementById('v2-scrollhide-toggle');
  if (scrollToggle) {
    var paintScrollToggle = function () {
      var on = false;
      try { on = window.localStorage.getItem('nova:v2-scroll-hide') === '1'; } catch (e) {}
      scrollToggle.setAttribute('aria-checked', on ? 'true' : 'false');
      scrollToggle.classList.toggle('bg-primary', on);
      scrollToggle.classList.toggle('bg-muted', !on);
      var knob = scrollToggle.querySelector('span');
      if (knob) {
        // translate-x-5 这类工具类不在产物 CSS 里，直接用内联位移最稳
        knob.style.transform = on ? 'translateX(20px)' : 'translateX(0)';
      }
    };
    paintScrollToggle();
    scrollToggle.addEventListener('click', function () {
      var on = scrollToggle.getAttribute('aria-checked') === 'true';
      try { window.localStorage.setItem('nova:v2-scroll-hide', on ? '0' : '1'); } catch (e) {}
      paintScrollToggle();
    });
  }

  var settingsFavCount = document.querySelector('[data-settings-fav-count]');
  var settingsHistCount = document.querySelector('[data-settings-hist-count]');
  if (settingsFavCount) {
    var refreshCounts = function () {
      var f = readFavs().length;
      var h = readRecent().filter(function (it) { return it && it.url; }).length;
      settingsFavCount.textContent = T('v2.favCount', '{n} favorites').replace('{n}', f);
      settingsHistCount.textContent = T('v2.histCount', '{n} entries').replace('{n}', h);
    };
    refreshCounts();

    Array.prototype.forEach.call(document.querySelectorAll('[data-settings-clear]'), function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('data-settings-clear') === 'fav') {
          writeFavs([]);
        } else {
          try { window.localStorage.removeItem(RECENT_KEY); } catch (e) {}
        }
        refreshCounts();
        btn.textContent = T('v2.cleared', '已清空');
        setTimeout(function () { btn.textContent = T('v2.clearAll', '清空'); }, 1400);
      });
    });
  }

})();
