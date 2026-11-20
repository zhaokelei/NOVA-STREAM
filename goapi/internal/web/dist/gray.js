/* 灰度分离版前端
 *
 * 设计原则：**不新增任何视觉**。
 * 外壳（顶栏 / 侧栏 / 抽屉 / 主题）直接取自线上 /v2 的真实 HTML，CSS 全部是
 * /assets/v2/base.css + /assets/v2.css 原文件；这里生成的 DOM 也照抄
 * templates/v2_home.php、v2_card.php、v2_info.php、v2_watch.php 的类名，
 * 唯一的变化是数据从「服务端渲染」改成 fetch /api。
 */
(function () {
  'use strict';

  // 由服务端 index.html 注入（/go/api 或 /api），没有注入时按老规则探测
  var API = window.__NOVA_API || '/lg/api';
  var FIXED = /[?&]api=/.test(location.search);
  if (FIXED) {
    API = new URLSearchParams(location.search).get('api').replace(/\/$/, '');
  } else {
    try {
      var saved = localStorage.getItem('gray:api');
      if (saved) { API = saved.replace(/\/$/, ''); }
    } catch (e) {}
  }

  var BOOT = window.NOVA || {};
  // 抓下来的静态壳里 lang 固定成抓取时的 Accept-Language，这里按访客实际偏好重算
  var LANGS = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'fil'];
  // 语言优先级：?lang= → localStorage（用户手动选过）→ 浏览器 Accept-Language → zh
  // 注意不能拿 documentElement.lang 当依据：静态壳是抓取时渲染的中文快照，
  // 用它做第二优先级会把所有访客都钉成中文（之前"按访问信息适配"失效就是这个原因）。
  var LANG = (function () {
    var q = '';
    try { q = String(new URLSearchParams(location.search).get('lang') || '').toLowerCase(); } catch (e) {}
    if (q && LANGS.indexOf(q) >= 0) { return q; }
    try {
      var saved = localStorage.getItem('nova:v2-lang');
      if (saved && LANGS.indexOf(saved) >= 0) { return saved; }
    } catch (e) {}
    var list = [navigator.language].concat(navigator.languages || []);
    for (var i = 0; i < list.length; i++) {
      var c = String(list[i] || '').toLowerCase().slice(0, 2);
      if (LANGS.indexOf(c) >= 0) { return c; }
    }
    return 'zh';
  })();
  var T = {};
  var VIEW = document.getElementById('gray-view');
  var BAR = document.getElementById('v2-bar-status') || null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* t(key)            → 字典值，缺失时回退成 key
   * t(key, {n: 1})    → 顺带做 {n} 插值
   * t(key, '兜底文案') → 缺失时用第二个参数兜底（之前这里把字符串当 vars，
   *                     结果新加的键全渲染成 v2.xxx 这种原始 key） */
  function t(key, vars, dflt) {
    var s = T[key];
    if (typeof vars === 'string') { dflt = vars; vars = null; }
    if (s === undefined || s === null || s === '') {
      s = (dflt !== undefined && dflt !== null) ? dflt : key;
    }
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = String(s).split('{' + k + '}').join(String(vars[k]));
      });
    }
    return s;
  }

  function api(path, params) {
    var url = API + path;
    var qs = new URLSearchParams();
    /* 逐个塞参数并跳过 null/undefined。
     * 早先是 new URLSearchParams(params || {}) —— 遇到 undefined 会产出
     * 字面量 "undefined"，后端拿到就当成真实值。 */
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v === undefined || v === null) { return; }
      qs.set(k, v);
    });
    qs.set('lang', LANG);
    url += (url.indexOf('?') >= 0 ? '&' : '?') + qs.toString();
    // cache: 'no-store' 必须加：接口响应一旦被浏览器缓存，
    // 后端新增的字段（比如详情页的 meta）永远看不到，排查时会误判成后端没返回。
    return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) { throw new Error('HTTP ' + r.status); } return r.json(); })
      .then(function (json) {
        if (BAR) { BAR.textContent = (json.backend || 'api') + ' · ' + API; }
        return json.data !== undefined ? json.data : json;
      });
  }

  function boom(err) {
    VIEW.innerHTML = '<div class="px-2 py-16 text-center text-sm text-muted-foreground">' +
      esc(t('v2.requestFailed', '接口请求失败：')) +
      esc(err.message) + '<br><span class="text-xs">' + esc(API) + '</span></div>';
  }

  /* 时长角标：按小时+分钟显示（2 小时 3 分），不再一律折算成「160 分」。
   * 各语言的单位与语序都走字典，别在代码里拼中文。 */
  function durationLabel(min) {
    var total = Math.round(Number(min) || 0);
    if (total <= 0) { return ''; }
    var h = Math.floor(total / 60);
    var m = total % 60;
    if (h > 0 && m > 0) { return t('dur.hm', { h: h, m: m }, h + ' h ' + m + ' min'); }
    if (h > 0) { return t('dur.h', { h: h }, h + ' h'); }
    return t('dur.m', { m: m }, m + ' min');
  }

  /* ---------------------------------------------------------- 卡片（照抄 v2_card.php） */
  function card(c) {
    var kindChar = c.kind === 'series' ? 's' : 'v';
    var href = '#/info/' + kindChar + '/' + encodeURIComponent(c.slug);
    var badge = '';
    if (c.kind === 'series' && c.count) {
      badge = '<div style="background-color:rgb(250,204,21);color:rgb(120,53,15)" class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">' + esc(t('home.episodes', { n: c.count })) + '</div>';
    } else if (c.minutes) {
      badge = '<div style="background-color:rgb(250,204,21);color:rgb(120,53,15)" class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">' + esc(durationLabel(c.minutes)) + '</div>';
    }
    return '' +
      '<a href="' + href + '" data-title="' + esc(String(c.title).toLowerCase()) + '" data-fav="' + esc(c.kind + ':' + c.slug) + '">' +
        '<div class="group cursor-pointer">' +
          '<div class="relative overflow-hidden rounded-lg">' +
            '<div class="v2-poster-ar bg-muted relative w-full">' +
              (c.poster
                ? '<img class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110" src="' + esc(c.poster) + '" alt="' + esc(c.title) + '" loading="lazy" decoding="async" />'
                : '<div class="bg-muted flex h-full w-full items-center justify-center"><span class="text-muted-foreground text-sm">' + esc(t('v2.noImage', '暂无图片')) + '</span></div>') +
              '<div class="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>' +
              '<div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>' +
              (c.year ? '<div class="absolute top-1 left-1 flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium text-white/90 transition-opacity duration-300 group-hover:opacity-0">' + esc(c.year) + '</div>' : '') +
              (c.rating && parseFloat(c.rating) > 0
                ? '<div class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-yellow-400 transition-opacity duration-300 group-hover:opacity-0"><span>★</span><span>' + esc(parseFloat(c.rating).toFixed(1)) + '</span></div>'
                : '') +
              badge +
            '</div>' +
            '<div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100">' +
              '<div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">' +
                '<svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="mt-2 px-1"><p class="text-primary line-clamp-1 text-sm font-medium">' + esc(c.title) + '</p></div>' +
        '</div>' +
      '</a>';
  }

  function grid(items, cols) {
    if (!items || !items.length) {
      return '<div class="px-1 py-16 text-center"><p class="text-muted-foreground text-sm">' + esc(t('v2.emptyList', '暂无内容')) + '</p></div>';
    }
    return '<div class="grid ' + (cols || 'grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6') + '">' +
      items.map(function (c) { return '<div>' + card(c) + '</div>'; }).join('') + '</div>';
  }

  /* ---------------------------------------------------------- 首页（照抄 v2_home.php） */
  function renderHome(d) {
    var hero = d.hero || [];
    var rails = d.rails || [];
    var railLinks = { latest: '#/list?sort=latest', series: '#/list?type=series', films: '#/list?type=video', top: '#/list?sort=views', rated: '#/list?sort=rating' };
    var html = '<div class="flex flex-col gap-6">';

    if (hero.length) {
      // hero 轮播：结构照抄 v2_home.php，embla 就绪就轮播，没加载到就退化成静态首帧
      var slides = hero.slice(0, 5).map(function (s, i) {
        var kc = s.kind === 'series' ? 's' : 'v';
        var play = '#/watch/' + kc + '/' + encodeURIComponent(s.slug);
        var info = '#/info/' + kc + '/' + encodeURIComponent(s.slug);
        var on = i === 0;
        var copyBase = 'transition-opacity duration-500 ease-out ' + (on ? 'opacity-100' : 'opacity-0');
        var inner = on ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0';
        return '<div class="h-fit shrink-0 grow-0 basis-full rounded-lg pl-0" data-slide="' + i + '">' +
          '<div class="v2-hero-ar bg-muted relative overflow-hidden rounded-lg">' +
            (s.backdrop ? '<img class="absolute inset-0 h-full w-full rounded-lg object-cover object-center md:object-top-right" src="' + esc(s.backdrop) + '" alt="' + esc(s.title) + '"' + (i ? ' loading="lazy"' : '') + ' decoding="async" />' : '') +
            '<div class="absolute inset-0 flex min-h-0 flex-col justify-end rounded-lg bg-gradient-to-t from-black/90 via-black/50 via-60% to-transparent px-6 pt-4 pb-6 md:px-8 md:pb-8 lg:hidden ' + copyBase + '" data-copy-mobile="' + i + '">' +
              '<div class="mb-3 flex shrink-0 items-end transition-all delay-100 duration-500 ease-out md:mb-4 ' + inner + '"><h2 class="text-xl font-bold text-white md:text-2xl">' + esc(s.title) + '</h2></div>' +
              (s.overview ? '<p class="mb-2 line-clamp-2 min-h-0 shrink text-xs text-white/80 transition-all delay-150 duration-500 ease-out md:mb-4 md:line-clamp-3 md:max-w-md md:text-sm ' + inner + '">' + esc(s.overview) + '</p>' : '') +
              '<div class="shrink-0 transition-all delay-200 duration-500 ease-out ' + inner + '"><div class="flex items-center gap-2">' +
                '<a href="' + play + '" class="inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-[#E50914] px-2.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#ca0812]">' +
                  '<svg class="size-3.5 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>' + esc(t('hero.play', '播放')) + '</a>' +
                '<a href="' + info + '" class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-white/30 px-2.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/40">' +
                  '<svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>' + esc(t('hero.info', '详情')) + '</a>' +
              '</div></div>' +
            '</div>' +
            '<div class="absolute inset-0 hidden flex-col justify-end rounded-lg bg-gradient-to-r from-black/90 via-black/50 via-40% to-transparent px-16 pt-25 pb-16 lg:flex ' + copyBase + '" data-copy-desktop="' + i + '">' +
              '<div class="mb-8 flex h-35 items-end transition-all delay-100 duration-500 ease-out ' + inner + '"><h2 class="text-2xl font-bold text-white md:text-4xl lg:text-5xl">' + esc(s.title) + '</h2></div>' +
              (s.overview ? '<p class="mb-5 line-clamp-3 max-w-xl text-[0.7rem] text-white/80 transition-all delay-150 duration-500 ease-out md:max-w-2xl md:text-base ' + inner + '">' + esc(s.overview) + '</p>' : '') +
              '<div class="flex flex-wrap gap-3 transition-all delay-200 duration-500 ease-out ' + inner + '">' +
                '<a href="' + play + '" class="inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold whitespace-nowrap text-black transition-colors hover:bg-white/90">' +
                  '<svg class="size-4 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>' + esc(t('hero.play', '播放')) + '</a>' +
                '<a href="' + info + '" class="inline-flex h-9 items-center gap-2 rounded-full bg-white/30 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/40">' +
                  '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>' + esc(t('hero.info', '详情')) + '</a>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');

      html += '<div><div class="relative h-fit rounded-lg" data-carousel="hero"><div class="overflow-hidden"><div class="flex" id="hero-track">' +
        slides +
      '</div></div></div></div>';
    }

    rails.forEach(function (rail) {
      html += '<div class="group/carousel" id="rail-' + esc(rail.key) + '">' +
        '<div class="px-1"><div class="flex items-center justify-between gap-2">' +
          '<h2 class="text-primary text-xl font-semibold">' + esc(t(rail.title, rail.title)) + '</h2>' +
          '<a href="' + (railLinks[rail.key] || '#/list') + '" class="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs transition-colors">' +
            esc(t('v2.watchAll', '全部')) +
            '<svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>' +
          '</a>' +
        '</div></div>' +
        '<div class="pt-2"><div class="relative" data-carousel="rail"><div class="overflow-x-auto overflow-y-hidden">' +
          '<div class="flex -ml-4">' +
            (rail.items || []).map(function (c) {
              return '<div class="h-fit min-w-0 shrink-0 grow-0 basis-1/3 pl-4 md:basis-1/4 lg:basis-1/6">' + card(c) + '</div>';
            }).join('') +
          '</div>' +
        '</div></div></div>' +
      '</div>';
    });

    html += '</div>';
    VIEW.innerHTML = html;
    initHero(hero.length > 1);
  }

  /* hero 轮播：embla + autoplay（脚本在静态壳里已引入），失败就停在首帧 */
  function initHero(auto) {
    var track = document.getElementById('hero-track');
    if (!auto || !track || typeof window.EmblaCarousel !== 'function') { return; }
    var opts = { loop: true };
    var embla = window.EmblaCarousel(track.parentElement, opts);
    var copyEls = track.querySelectorAll('[data-copy-mobile], [data-copy-desktop]');
    var innerEls = track.querySelectorAll('[data-copy-mobile] > *, [data-copy-desktop] > *');
    embla.on('select', function () {
      var idx = embla.selectedScrollSnap();
      Array.prototype.forEach.call(copyEls, function (el) {
        var on = Number(el.getAttribute('data-copy-mobile') || el.getAttribute('data-copy-desktop')) === idx;
        el.classList.toggle('opacity-100', on);
        el.classList.toggle('opacity-0', !on);
      });
      Array.prototype.forEach.call(innerEls, function (el) {
        var parent = el.parentElement;
        var on = Number(parent.getAttribute('data-copy-mobile') || parent.getAttribute('data-copy-desktop')) === idx;
        el.classList.toggle('translate-y-0', on);
        el.classList.toggle('opacity-100', on);
        el.classList.toggle('translate-y-4', !on);
        el.classList.toggle('opacity-0', !on);
      });
    });
    if (typeof window.EmblaCarouselAutoplay === 'function') {
      try { window.EmblaCarouselAutoplay(embla, { delay: 6000, stopOnInteraction: false }); } catch (e) {}
    }
  }

  /* ---------------------------------------------------------- 列表 / 搜索 */
  function renderList(d, params) {
    var type = params.get('type') || '';
    var sort = params.get('sort') || 'latest';
    var chipOn = 'bg-primary text-primary-foreground border-transparent';
    var chipOff = 'border-border text-muted-foreground hover:text-foreground hover:bg-accent';
    var typeTabs = [['', t('v2.all', '全部')], ['series', t('home.series', '剧集')], ['video', t('home.videos', '影片')]];
    var sortTabs = [['latest', t('v2.sortLatest', '最新')], ['rating', t('v2.sortRating', '评分')], ['views', t('v2.sortViews', '最热')], ['title', t('v2.sortTitle', '名称')]];

    VIEW.innerHTML = '<div class="flex flex-col gap-5">' +
      '<div class="flex flex-col gap-3 px-1">' +
        '<div class="flex flex-wrap items-end justify-between gap-2">' +
          '<h1 class="text-2xl font-bold">' + esc(t('v2.listTitle', '全部内容')) + '</h1>' +
          '<p class="text-muted-foreground text-sm">' + esc(t('v2.countItems', { n: d.total || 0 })) + '</p>' +
        '</div>' +
        '<div class="flex flex-wrap items-center gap-2">' +
          typeTabs.map(function (x) {
            return '<a href="#/list?type=' + x[0] + '&sort=' + sort + '" class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors ' + (type === x[0] ? chipOn : chipOff) + '">' + esc(x[1]) + '</a>';
          }).join('') +
          '<span class="bg-border mx-1 h-4 w-px"></span>' +
          sortTabs.map(function (x) {
            return '<a href="#/list?type=' + type + '&sort=' + x[0] + '" class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors ' + (sort === x[0] ? chipOn : chipOff) + '">' + esc(x[1]) + '</a>';
          }).join('') +
        '</div>' +
      '</div>' +
      grid(d.items) +
    '</div>';
  }

  function renderSearch(d, q) {
    VIEW.innerHTML = '<div class="flex flex-col gap-5">' +
      '<div class="flex flex-col gap-3 px-1">' +
        '<div class="flex flex-wrap items-end justify-between gap-2">' +
          '<h1 class="text-2xl font-bold">' + esc(t('v2.searchTitle', '搜索结果')) + '</h1>' +
          '<p class="text-muted-foreground text-sm">“' + esc(q) + '” · ' + esc(t('v2.countItems', { n: d.total || 0 })) + '</p>' +
        '</div>' +
      '</div>' + grid(d.items) +
    '</div>';
  }

  /* ---------------------------------------------------------- 详情（照抄 v2_info.php） */
  function renderInfo(d) {
    var kindChar = d.kind === 'series' ? 's' : 'v';
    var isSeries = d.kind === 'series';
    var eps = d.episodes || [];
    var cast = d.cast || [];
    var related = d.related || [];
    var playHref = '#/watch/' + kindChar + '/' + encodeURIComponent(d.slug);
    var starSvg = '<svg class="size-3 fill-current text-amber-300" viewBox="0 0 24 24"><path d="m12 2 3 6.9 7.5.6-5.7 5 1.7 7.3L12 17.8 5.5 21.8l1.7-7.3-5.7-5L9 8.9Z"/></svg>';

    var badges = '';
    if (d.year) { badges += '<span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white">' + d.year + '</span>'; }
    if (d.rating) { badges += '<span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white">' + starSvg + esc(parseFloat(d.rating).toFixed(1)) + '</span>'; }
    if (d.res) { badges += '<span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white">' + esc(d.res) + '</span>'; }
    if (isSeries && eps.length) { badges += '<span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white">' + esc(t('home.episodes', { n: eps.length })) + '</span>'; }

    var epCards = eps.map(function (e) {
      return '<a href="' + playHref + '?ep=' + e.n + '" class="group/ep flex items-center gap-3 rounded-lg border border-border bg-card p-2 transition-colors hover:bg-accent">' +
        '<span class="relative block w-28 shrink-0 overflow-hidden rounded-md bg-muted" style="aspect-ratio:16/9">' +
          (e.thumb ? '<img class="h-full w-full object-cover" src="' + esc(e.thumb) + '" alt="" loading="lazy" />' : '') +
          '<span class="absolute inset-0 flex items-center justify-center bg-black/25"><span class="flex size-7 items-center justify-center rounded-full bg-white/90"><svg class="size-3 fill-black" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg></span></span>' +
        '</span>' +
        '<span class="min-w-0 flex-1"><span class="text-muted-foreground block text-[11px]">' + esc(t('watch.episodeN', { n: e.n })) + '</span>' +
        '<span class="block truncate text-sm font-medium">' + esc(e.title || '') + '</span></span>' +
      '</a>';
    }).join('');

    var castCards = cast.map(function (p) {
      return '<div class="flex flex-col items-center gap-1.5 text-center">' +
        '<div class="border-border/40 bg-muted/30 size-20 overflow-hidden rounded-full border md:size-24">' +
          (p.img ? '<img src="' + esc(p.img) + '" alt="' + esc(p.name) + '" class="size-full object-cover" loading="lazy" />' : '') +
        '</div>' +
        '<p class="line-clamp-1 text-sm font-medium">' + esc(p.name) + '</p>' +
        (p.character ? '<p class="text-muted-foreground line-clamp-1 text-xs">' + esc(p.character) + '</p>' : '') +
      '</div>';
    }).join('');

    /* 基础信息 / 剧集补充信息：对齐参考站排版（小号灰标签 + 加粗值，三列）。
     * 数据来自后端 meta（TMDB），没有 meta 时只显示库里本来就有的几项。 */
    /* 题材 / 语言 / 国家 / 剧集形式 的名字全部走 i18n 字典。
     * 之前这几张表是写死的中文对象，切到 ja/ko/en 之后依然显示中文 —— 就是这个原因。
     * 现在改名只发生在渲染层：字典里查不到就原样输出，绝不丢数据。
     *
     * 库里既可能是 TMDB 返回的英文题材（Horror），也可能是手工录入的中文（恐怖），
     * 所以先把中文/英文都归一到 TMDB 的英文 key，再查字典。 */
    var GENRE_ALIAS = {
      '动作': 'Action', '冒险': 'Adventure', '动画': 'Animation', '喜剧': 'Comedy',
      '犯罪': 'Crime', '纪录': 'Documentary', '纪录片': 'Documentary', '剧情': 'Drama',
      '家庭': 'Family', '奇幻': 'Fantasy', '历史': 'History', '恐怖': 'Horror',
      '音乐': 'Music', '悬疑': 'Mystery', '爱情': 'Romance', '科幻': 'Science Fiction',
      '电视电影': 'TV Movie', '惊悚': 'Thriller', '战争': 'War', '西部': 'Western',
      '动作冒险': 'Action & Adventure', '儿童': 'Kids', '新闻': 'News', '真人秀': 'Reality',
      '科幻奇幻': 'Sci-Fi & Fantasy', '肥皂剧': 'Soap', '脱口秀': 'Talk', '战争与政治': 'War & Politics'
    };
    var genreName = function (g) {
      var raw = String(g || '').trim();
      if (!raw) { return ''; }
      var key = GENRE_ALIAS[raw] || raw;
      var hit = T['genre.' + key];
      return (hit === undefined || hit === '') ? raw : hit;
    };
    var langName = function (code) {
      if (!code) { return ''; }
      var c = String(code).toLowerCase();
      var hit = T['langName.' + c];
      return (hit === undefined || hit === '') ? String(code).toUpperCase() : hit;
    };
    var countryName = function (list) {
      if (!list || !list.length) { return ''; }
      return list.map(function (c) {
        var k = String(c).toUpperCase();
        var hit = T['countryName.' + k];
        return (hit === undefined || hit === '') ? k : hit;
      }).join(' / ');
    };
    var showTypeName = function (type) {
      if (!type) { return ''; }
      var hit = T['showType.' + type];
      return (hit === undefined || hit === '') ? type : hit;
    };

    var infoItem = function (label, value) {
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) { return ''; }
      return '<div class="border-border/60 flex flex-col gap-1.5 border-b py-3 sm:border-b-0 sm:py-2.5">' +
        '<dt class="text-muted-foreground text-xs leading-none">' + esc(label) + '</dt>' +
        '<dd class="text-sm leading-tight font-semibold">' + esc(String(value)) + '</dd>' +
      '</div>';
    };
    var m = d.meta || null;

    var basicItems = [
      infoItem(t('v2.releaseDate', '发布日期'), d.year),
      infoItem(t('v2.firstAirDate', '首播日期'), m && m.first_air_date),
      infoItem(t('v2.voteCount', '评分人数'), m && m.vote_count),
      infoItem(t('v2.popularity', '热度'), m && m.popularity ? m.popularity.toFixed(1) : ''),
      infoItem(t('v2.originalLanguage', '原始语言'), m ? langName(m.original_language) : ''),
      infoItem(t('v2.originCountry', '原产国家'), m ? countryName(m.origin_country) : ''),
      infoItem(t('v2.showType', '剧集形式'), m ? showTypeName(m.type) : (isSeries ? t('v2.formSeries', '剧集') : t('v2.formMovie', '单片'))),
      infoItem(t('v2.adult', '成人内容'), m ? (m.adult ? '18+' : 'SFW') : ''),
      infoItem(t('v2.quality', '画质'), d.res)
    ].join('');

    var seasonItems = m ? [
      infoItem(t('v2.seasons', '季数'), m.seasons),
      infoItem(t('v2.episodesTotal', '集数'), m.episodes_total || (isSeries ? eps.length : '')),
      infoItem(t('v2.inProduction', '制作中'), m.status === 'Returning Series' ? t('v2.yes', '是') : t('v2.no', '否')),
      infoItem(t('v2.lastAirDate', '最近播出'), m.last_air_date),
      infoItem(t('v2.nextEpisode', '下一待播集'), m.next_air_label || (m.next_air_date || ''))
    ].join('') : '';

    var genrePills = (d.genres || []).length
      ? '<div class="mb-3 flex flex-wrap gap-2">' + d.genres.map(function (g) {
          return '<span class="border-border text-muted-foreground inline-flex h-7 items-center rounded-full border px-2.5 text-xs">' + esc(genreName(g)) + '</span>';
        }).join('') + '</div>'
      : '';

    VIEW.innerHTML = '<div class="flex flex-col gap-6">' +
      '<section class="relative overflow-hidden rounded-lg">' +
        (d.backdrop ? '<img src="' + esc(d.backdrop) + '" alt="' + esc(d.title) + '" class="absolute inset-0 h-full w-full object-cover" />' : '<div class="absolute inset-0 bg-gradient-to-br from-zinc-800 to-zinc-950"></div>') +
        '<div class="absolute inset-0 bg-gradient-to-r from-black/90 via-black/65 via-50% to-black/20"></div>' +
        '<div class="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent"></div>' +
        '<a href="#/" class="absolute top-4 left-4 z-20 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-sm text-white/90 transition-colors hover:text-white sm:h-9 sm:px-3">' +
          '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>' +
          esc(t('watch.back', '返回')) + '</a>' +
        '<div class="relative z-10 flex min-h-[420px] flex-col justify-end gap-5 p-4 sm:min-h-[460px] sm:p-5 md:min-h-[620px] md:gap-6 md:p-8 lg:flex-row lg:items-end lg:justify-between">' +
          '<div class="flex flex-col gap-4 md:max-w-2xl">' +
            '<h1 class="text-3xl leading-tight font-bold text-white md:text-5xl">' + esc(d.title) + '</h1>' +
            '<div class="hidden flex-wrap items-center gap-2 text-sm md:flex">' + badges + '</div>' +
            '<p class="line-clamp-2 text-sm leading-6 text-white/85 md:line-clamp-4 md:text-base">' + esc(d.overview || t('v2.noSynopsis', '暂无简介')) + '</p>' +
            '<div class="flex flex-wrap gap-3">' +
              '<a href="' + playHref + '" class="inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold whitespace-nowrap text-black shadow-lg transition-colors hover:bg-white/90">' +
                '<svg class="size-4 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>' + esc(t('hero.play', '播放')) + '</a>' +
              (isSeries && eps.length
                ? '<button type="button" data-goto-tab="playlist" class="inline-flex h-9 items-center gap-2 rounded-full border border-white/35 bg-white/12 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/20">' +
                  '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M8 3.5 12 6l4-2.5"/></svg>' + esc(t('watch.episodes', '选集')) + '</button>'
                : '') +
              '<button type="button" data-fav-toggle data-kind="' + (isSeries ? 'series' : 'video') + '" data-slug="' + esc(d.slug) + '" aria-pressed="false" class="inline-flex h-9 items-center gap-2 rounded-full border border-white/35 bg-white/12 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/20">' +
                '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1l1.7 1.7L12 21.5l7.1-7.1 1.7-1.7a5 5 0 0 0 0-7.1z"/></svg>' +
                '<span data-fav-label>' + esc(t('v2.favAdd', '加入收藏')) + '</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div class="hidden w-36 shrink-0 overflow-hidden rounded-lg border border-white/20 shadow-xl lg:block">' +
            (d.poster ? '<img src="' + esc(d.poster) + '" alt="' + esc(d.title) + '" class="h-full w-full object-cover" />' : '') +
          '</div>' +
        '</div>' +
      '</section>' +

      '<div class="flex flex-col gap-4">' +
        '<div class="flex gap-4 overflow-x-auto px-1">' +
          '<button type="button" data-tab="overview" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-foreground">' + esc(t('v2.overview', '概览')) + '</span></button>' +
          (eps.length ? '<button type="button" data-tab="playlist" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-muted-foreground">' + esc(t('watch.episodes', '选集')) + '</span></button>' : '') +
          (cast.length ? '<button type="button" data-tab="cast" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-muted-foreground">' + esc(t('watch.cast', '演员表')) + '</span></button>' : '') +
        '</div>' +
        '<div data-panel="overview" class="px-1">' +
          (d.genres && d.genres.length ? '<div class="mb-3 flex flex-wrap gap-2">' + d.genres.map(function (g) {
            return '<span class="border-border text-muted-foreground inline-flex h-7 items-center rounded-full border px-2.5 text-xs">' + esc(genreName(g)) + '</span>';
          }).join('') + '</div>' : '') +
          '<p class="text-muted-foreground max-w-3xl text-sm leading-relaxed">' + esc(d.overview || t('v2.noSynopsis', '暂无简介')) + '</p>' +
        '</div>' +
        '<div data-panel="playlist" class="px-1" hidden><div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">' + epCards + '</div></div>' +
        '<div data-panel="cast" class="px-1" hidden><div class="grid grid-cols-3 gap-4 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">' + castCards + '</div></div>' +
      '</div>' +

      '<section class="border-border bg-sidebar rounded-lg border p-4 md:p-5">' +
        '<h2 class="mb-2 text-base font-semibold">' + esc(t('v2.basicInfo', '基础信息')) + '</h2>' +
        genrePills +
        '<div class="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">' + basicItems + '</div>' +
        (seasonItems
          ? '<h2 class="border-border/60 mt-5 mb-2 border-t pt-4 text-base font-semibold">' + esc(t('v2.seasonInfo', '剧集补充信息')) + '</h2>' +
            '<div class="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">' + seasonItems + '</div>'
          : '') +
      '</section>' +

      (related.length
        ? '<div class="flex flex-col gap-3"><h2 class="text-primary px-1 text-xl font-semibold">' + esc(t('v2.related', '相关推荐')) + '</h2>' + grid(related) + '</div>'
        : '') +
    '</div>';

    bindTabs();

    /* TMDB 补充信息首次请求要 2-5 秒（服务器在国内），接口会先返回库里的数据。
     * 这里 1.5 秒后补拉一次，拿到 meta 就重渲染这一页（带防重入标记，只补一次）。 */
    if (!d.meta && !renderInfo.__metaRetry) {
      renderInfo.__metaRetry = true;
      var tries = 0;
      var retry = function () {
        tries++;
        api('/info/' + (isSeries ? 'series' : 'video') + '/' + encodeURIComponent(d.slug))
          .then(function (d2) {
            if (d2 && d2.meta) {
              renderInfo(d2);
              renderInfo.__metaRetry = false;
              return;
            }
            if (tries < 3) { setTimeout(retry, 2500); } else { renderInfo.__metaRetry = false; }
          })
          .catch(function () {
            if (tries < 3) { setTimeout(retry, 2500); } else { renderInfo.__metaRetry = false; }
          });
      };
      setTimeout(retry, 1500);
    }
    bindFav();
  }

  /* 收藏（写 nova:v2-favs，与正式版共用） */
  function bindFav() {
    var btn = VIEW.querySelector('[data-fav-toggle]');
    if (!btn) { return; }
    var kind = btn.getAttribute('data-kind') || '';
    var slug = btn.getAttribute('data-slug') || '';
    var key = kind && slug ? kind + ':' + slug : '';
    var label = btn.querySelector('[data-fav-label]');
    var heart = btn.querySelector('svg');
    function paint(on) {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (label) { label.textContent = on ? t('v2.favAdded', '已加入收藏') : t('v2.favAdd', '加入收藏'); }
      if (heart) {
        heart.classList.toggle('fill-rose-500', on);
        heart.classList.toggle('text-rose-500', on);
      }
    }
    paint(readFavs().indexOf(key) >= 0);
    btn.addEventListener('click', function () {
      var list = readFavs();
      var on = list.indexOf(key) < 0;
      list = on ? [key].concat(list) : list.filter(function (x) { return x !== key; });
      try { localStorage.setItem(FAV_KEY, JSON.stringify(list.slice(0, 300))); } catch (e) {}
      paint(on);
    });
  }

  function bindTabs() {
    var tabs = VIEW.querySelectorAll('[data-tab]');
    var panels = VIEW.querySelectorAll('[data-panel]');
    function show(name) {
      Array.prototype.forEach.call(tabs, function (b) {
        var on = b.getAttribute('data-tab') === name;
        var span = b.querySelector('span');
        if (span) { span.className = on ? 'text-foreground' : 'text-muted-foreground'; }
      });
      Array.prototype.forEach.call(panels, function (p) {
        p.hidden = p.getAttribute('data-panel') !== name;
      });
    }
    Array.prototype.forEach.call(tabs, function (b) {
      b.addEventListener('click', function () { show(b.getAttribute('data-tab')); });
    });
    Array.prototype.forEach.call(VIEW.querySelectorAll('[data-goto-tab]'), function (b) {
      b.addEventListener('click', function () { show(b.getAttribute('data-goto-tab')); });
    });
  }

  /* ---------------------------------------------------------- 播放（照抄 v2_watch.php） */
  function renderWatch(d, params) {
    var kindChar = d.mode === 'series' ? 's' : 'v';
    var ep = Number(params.get('ep') || 0) || d.startEp || 1;
    var cur = (d.episodes || []).filter(function (e) { return e.n === ep; })[0] || (d.episodes || [])[0];
    var isSeries = d.mode === 'series';

    VIEW.innerHTML =
      '<section class="v2-watch px-1 pb-6">' +
        '<div class="mb-3 flex items-center gap-3">' +
          '<a href="#/info/' + kindChar + '/' + encodeURIComponent(d.slug) + '" class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm transition-colors">' +
            '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7"/></svg>' +
            esc(t('watch.details', '详情')) + '</a>' +
        '</div>' +
        /* 左右两栏：左边播放器 + 信息，右边选集面板。
         * 选集面板在桌面端是固定高度、独立滚动的一列；窄屏时退化到播放器下方
         * （见 v2.css 的 .v2-watch-layout 媒体查询）。 */
        '<div class="v2-watch-layout">' +
          '<div class="v2-watch-main">' +
            '<div class="relative mx-auto aspect-video w-full overflow-hidden rounded-lg bg-black" id="player-shell">' +
              '<div class="relative h-full w-full" id="player-frame">' +
                '<div id="art" class="absolute inset-0"></div>' +
                '<div id="resume-toast" role="status" aria-live="polite" class="v2-toast">' +
                  '<span id="resume-text"></span>' +
                  '<button type="button" id="resume-restart">' + esc(t('watch.startOver', '从头播放')) + '</button>' +
                  '<button type="button" id="resume-dismiss" aria-label="×">✕</button>' +
                '</div>' +
                '<div id="error-layer" role="alert" class="v2-overlay hidden absolute inset-0 z-30 flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">' +
                  '<span class="text-sm text-white/80" id="error-msg">' + esc(t('player.error', '播放失败')) + '</span>' +
                  '<button id="retry-btn" type="button" class="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-black transition-transform hover:scale-105">' + esc(t('player.retry', '重试')) + '</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="mt-3 flex flex-wrap items-center gap-2" id="player-bar">' +
              '<button type="button" id="next-btn" hidden class="bg-card border-border hover:bg-muted h-8 rounded-md border px-3 text-xs font-medium transition-colors">' + esc(t('watch.next', '下一集')) + ' →</button>' +
              /* 手机端：设置项做成原生下拉框（.v2-setting-field 只在窄屏显示）。
               * 选中即生效，不再弹出 Artplayer 的黑色面板。
               * 可选项与播放器内的一致（倍速 0.5–2.0、画面比例、字幕、开关项）。 */
              (function () {
                var rates = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];
                var rateOpts = rates.map(function (r) {
                  var label = r === 1 ? t('v2.rateNormal', '正常') : String(r);
                  return '<option value="' + r + '"' + (r === 1 ? ' selected' : '') + '>' + esc(label) + '</option>';
                }).join('');
                var ratioOpts = [['default', t('v2.ratioDefault', '默认')], ['4:3', '4:3'], ['16:9', '16:9']]
                  .map(function (p) { return '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>'; }).join('');
                var onOff = '<option value="off" selected>' + esc(t('watch.off', '关闭')) + '</option>' +
                            '<option value="on">' + esc(t('watch.on', '开启')) + '</option>';
                var subOpts = '<option value="off" selected>' + esc(t('watch.off', '关闭')) + '</option>' +
                  Object.keys((cur && cur.subs) || {}).map(function (code) {
                    return '<option value="' + esc(code) + '">' + esc(code.toUpperCase()) + '</option>';
                  }).join('');
                var hasSubs = !!(cur && cur.subs && Object.keys(cur.subs).length);

                function field(key, icon, label, body) {
                  // 只有一个「关闭」选项时整格隐藏，别占位置
                  var empty = key === 'subtitles' && !hasSubs;
                  return '<label class="v2-setting-field' + (empty ? ' is-empty' : '') + '">' +
                    '<span class="v2-setting-field-head">' +
                      '<svg class="size-3.5" viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>' +
                      '<span>' + esc(label) + '</span>' +
                    '</span>' +
                    '<select data-setting="' + esc(key) + '" class="v2-setting-select" aria-label="' + esc(label) + '">' + body + '</select>' +
                  '</label>';
                }
                return '<div class="v2-setting-bar" id="setting-bar">' +
                  field('playback-rate', '<path d="M12 20a8 8 0 1 0-8-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 8v4l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', t('v2.playSpeed', '播放速度'), rateOpts) +
                  field('aspect-ratio', '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>', t('v2.aspectRatio', '画面比例'), ratioOpts) +
                  field('subtitles', '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 10h3m-3 3h6m3 0h1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', t('watch.subtitles', '字幕'), subOpts) +
                  field('nova-info', '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v5m0-8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', t('watch.videoInfo', '视频信息'), onOff) +
                  field('nova-float', '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="12" y="11" width="6" height="5" rx="1" fill="currentColor"/>', t('v2.pinOnScroll', '自动吸顶'), onOff) +
                '</div>';
              })() +
              '<span class="text-muted-foreground ml-auto inline-flex items-center gap-1.5 text-xs" id="status">' +
                '<i class="bg-muted-foreground inline-block size-1.5 rounded-full"></i>' +
                '<span id="status-text">' + esc(t('watch.loading', '加载中')) + '</span>' +
              '</span>' +
            '</div>' +
            '<div class="mt-5">' +
              '<h1 class="text-xl font-semibold tracking-tight sm:text-2xl" id="watch-title">' + esc(d.title) + '</h1>' +
              (isSeries && cur
                ? '<p class="text-muted-foreground mt-1 text-sm" id="watch-now"><span class="text-foreground font-medium">' + esc(t('watch.episodeN', { n: cur.n })) + '</span>' + (cur.title ? '<span> · ' + esc(cur.title) + '</span>' : '') + '</p>'
                : '') +
            '</div>' +
          '</div>' +
          ((d.episodes || []).length > 1
            ? '<aside class="v2-ep-panel" id="ep-panel">' +
                '<div class="v2-ep-panel-head">' +
                  '<h2 class="v2-ep-panel-title">' + esc(t('watch.episodes', '选集')) + '</h2>' +
                  '<span class="v2-ep-panel-count">' + esc(t('home.episodes', { n: (d.episodes || []).length })) + '</span>' +
                '</div>' +
                '<div id="episode-list" class="v2-ep-grid"></div>' +
              '</aside>'
            : '') +
        '</div>' +
      '</section>';

    window.NOVA = window.NOVA || {};
    window.NOVA.watch = {
      mode: d.mode,
      title: d.title,
      slug: d.slug,
      ambiguous: false,
      startEp: ep,
      episodes: d.episodes,
      labels: {
        episode: t('watch.episodeN', { n: '%N%' }),
        available: t('watch.available', '可播放'),
        continue: t('watch.continueAt', { t: '%T%', p: '%P%' }),
        next: t('watch.next', '下一集'),
        resume: t('watch.resume', { t: '%T%' })
      }
    };
    window.NOVA.subNames = BOOT.subNames || {};

    // 播放内核是普通脚本，只能「插入即执行」一次；重复进入播放页时先把旧节点摘掉，
    // 让内核针对新 DOM 重新初始化（不要 reload，否则会把路由重置回首页）。
    var old = document.getElementById('gray-player');
    if (old) { old.remove(); }
    var s = document.createElement('script');
    s.id = 'gray-player';
    // 从本服务自己的 assets 取：/assets/player.js 是 PHP 站点的那份（旧逻辑会把
    // hash 路由的地址改写成 /?ep=N，导致切语言后回首页）。
    s.src = (window.__NOVA_ASSET || '/go') + '/assets/player.js?t=' + Date.now();
    document.body.appendChild(s);
  }

  /* ---------------------------------------------------------- 收藏 / 历史 / 设置
   * 与 v2 共用同一份 localStorage：nova:v2-favs（"series:slug" 数组）、
   * nova:recent（player.js 写入的观看记录）、nova:v2-theme、nova:v2-lang。
   * 这样灰度版和正式版之间切来切去，收藏与进度是通的。
   */
  var FAV_KEY = 'nova:v2-favs';
  var RECENT_KEY = 'nova:recent';
  var THEME_KEY = 'nova:v2-theme';

  function readFavs() {
    try {
      var l = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      return Array.isArray(l) ? l.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }

  function readRecentRaw() {
    try {
      var l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(l) ? l.filter(function (x) { return x && x.url; }) : [];
    } catch (e) { return []; }
  }

  // 同一集的「内容键」：剧集/单片 + slug + 集号，忽略 URL 里的其它参数
  function recentKey(it) {
    var m = String((it && it.url) || '').match(/\/watch\/(s|v)\/([^?#]+)(?:\?[^#]*?ep=(\d+))?/);
    if (!m) { return (it.title || '') + '|' + (it.url || ''); }
    return m[1] + ':' + decodeURIComponent(m[2]) + ':' + (m[3] ? String(Number(m[3])) : '');
  }

  function dedupeRecent(list) {
    var seen = {};
    var out = [];
    list.slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).forEach(function (it) {
      var k = recentKey(it);
      if (seen[k]) { return; }
      seen[k] = 1;
      out.push(it);
    });
    return out;
  }

  // 读到重复就顺手把脏数据清掉，避免设置页的计数也跟着虚高
  function readRecent() {
    var raw = readRecentRaw();
    var uniq = dedupeRecent(raw);
    if (uniq.length !== raw.length) {
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(uniq)); } catch (e) {}
    }
    return uniq;
  }

  // player.js 通过 NOVA.remember 记账，这里换成按内容键去重的版本，
  // 否则同一集换个 URL 参数就会在历史里出现好几条。
  function patchRemember() {
    if (!window.NOVA || typeof window.NOVA.remember !== 'function') { return; }
    window.NOVA.remember = function (entry) {
      if (!entry || !entry.url) { return; }
      entry.at = Date.now();
      var key = recentKey(entry);
      var rest = readRecentRaw().filter(function (it) {
        return it.url !== entry.url && recentKey(it) !== key;
      });
      var list = [entry].concat(rest).slice(0, 24);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) {}
    };
    if (typeof window.NOVA.forget === 'function') {
      window.NOVA.forget = function (url) {
        var key = recentKey({ url: url });
        try {
          localStorage.setItem(RECENT_KEY, JSON.stringify(
            readRecentRaw().filter(function (it) { return it.url !== url && recentKey(it) !== key; })
          ));
        } catch (e) {}
      };
    }
  }

  function emptyState(kind) {
    var fav = kind === 'fav';
    return '<div class="px-1 py-20 text-center">' +
      '<div class="mx-auto mb-4 grid size-14 place-items-center rounded-full border">' +
        '<svg class="text-muted-foreground size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">' +
          (fav
            ? '<path d="m12 3 2.7 5.9 6.3.7-4.7 4.3 1.3 6.1L12 16.8 6.4 20l1.3-6.1L3 9.6l6.3-.7Z"/>'
            : '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4.5l3 1.8"/>') +
        '</svg>' +
      '</div>' +
      '<p class="text-sm font-medium">' + esc(t(fav ? 'v2.favEmpty' : 'v2.histEmpty', fav ? '还没有收藏' : '还没有观看记录')) + '</p>' +
      '<p class="text-muted-foreground mt-1 text-sm">' + esc(t(fav ? 'v2.favEmptyHint' : 'v2.histEmptyHint', '')) + '</p>' +
      '<a href="#/list" class="bg-primary text-primary-foreground mt-4 inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold">' + esc(t('v2.browseAll', '浏览全部')) + '</a>' +
    '</div>';
  }

  function renderFavorites() {
    VIEW.innerHTML = '<div class="px-2 py-16 text-center text-sm text-muted-foreground">' + esc(t('v2.loading', '加载中…')) + '</div>';
    api('/list', { sort: 'latest' }).then(function (d) {
      var map = {};
      (d.items || []).forEach(function (c) { map[c.kind + ':' + c.slug] = c; });
      var favs = readFavs();
      var items = favs.map(function (k) { return map[k]; }).filter(Boolean);

      var html = '<div class="flex flex-col gap-5">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 px-1">' +
          '<div class="flex items-end gap-3">' +
            '<h1 class="text-2xl font-bold">' + esc(t('v2.favTitle', '收藏夹')) + '</h1>' +
            '<p class="text-muted-foreground pb-0.5 text-sm">' + items.length + '</p>' +
          '</div>' +
          (items.length
            ? '<button type="button" id="fav-clear" class="text-muted-foreground hover:text-foreground h-8 rounded-full border px-3 text-xs font-medium transition-colors">' + esc(t('v2.clearAll', '清空')) + '</button>'
            : '') +
        '</div>';

      if (items.length) {
        html += '<div class="grid grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">' +
          items.map(function (c) {
            return '<div class="relative">' + card(c) +
              '<button type="button" data-unfav="' + esc(c.kind + ':' + c.slug) + '" aria-label="' + esc(t('v2.remove', '移除')) + '" ' +
              'class="bg-background/90 border-border hover:bg-background absolute top-1 right-1 z-10 grid size-6 place-items-center rounded-full border text-[10px]">✕</button>' +
              '</div>';
          }).join('') +
        '</div>';
      } else {
        html += emptyState('fav');
      }
      html += '</div>';
      VIEW.innerHTML = html;

      Array.prototype.forEach.call(VIEW.querySelectorAll('[data-unfav]'), function (b) {
        b.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          var k = b.getAttribute('data-unfav');
          try {
            localStorage.setItem(FAV_KEY, JSON.stringify(readFavs().filter(function (x) { return x !== k; })));
          } catch (err) {}
          renderFavorites();
        });
      });
      var clr = document.getElementById('fav-clear');
      if (clr) {
        clr.addEventListener('click', function () {
          try { localStorage.setItem(FAV_KEY, '[]'); } catch (err) {}
          renderFavorites();
        });
      }
    }).catch(boom);
  }

  function relTime(ts) {
    var diff = Math.max(0, Date.now() - (ts || 0)) / 1000;
    if (diff < 60) { return t('v2.justNow', '刚刚'); }
    if (diff < 3600) { return Math.floor(diff / 60) + t('v2.minAgo', ' 分钟前'); }
    if (diff < 86400) { return Math.floor(diff / 3600) + t('v2.hourAgo', ' 小时前'); }
    return Math.floor(diff / 86400) + t('v2.dayAgo', ' 天前');
  }

  function renderHistory() {
    var items = readRecent().filter(function (it) {
      return it && it.url;
    }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });

    var rows = items.map(function (it) {
      var pct = Math.max(2, Math.min(100, Math.round(((it.p || 0) / (it.d || 1)) * 100)));
      var m = String(it.url).match(/\/watch\/(s|v)\/([^?]+)(?:\?(?:.*&)?ep=(\d+))?/);
      var href = m
        ? '#/watch/' + m[1] + '/' + encodeURIComponent(m[2]) + (m[3] ? '?ep=' + m[3] : '')
        : '#/';
      return '<div class="border-border bg-sidebar flex items-center gap-3 rounded-lg border p-2 shadow-sm transition-colors hover:bg-accent">' +
        '<a href="' + href + '" class="flex min-w-0 flex-1 items-center gap-3">' +
          '<div class="bg-muted w-24 shrink-0 overflow-hidden rounded-md sm:w-32">' +
            '<div class="relative w-full" style="aspect-ratio:16/9">' +
              (it.poster ? '<img class="h-full w-full object-cover" src="' + esc(it.poster) + '" alt="" loading="lazy" />' : '') +
            '</div>' +
          '</div>' +
          '<div class="min-w-0 flex-1">' +
            '<p class="truncate text-sm font-medium">' + esc(it.title || it.url) + '</p>' +
            '<div class="bg-muted mt-2 h-1 w-full overflow-hidden rounded-full"><span class="bg-primary block h-full rounded-full" style="width:' + pct + '%"></span></div>' +
            '<p class="text-muted-foreground mt-1 text-xs">' + pct + '% · ' + esc(relTime(it.at)) + '</p>' +
          '</div>' +
        '</a>' +
        '<button type="button" data-del-hist="' + esc(it.url) + '" aria-label="' + esc(t('v2.remove', '移除')) + '" ' +
        'class="text-muted-foreground hover:text-foreground shrink-0 p-2 transition-colors">' +
          '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
        '</button>' +
      '</div>';
    }).join('');

    VIEW.innerHTML = '<div class="flex flex-col gap-5">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 px-1">' +
        '<div class="flex items-end gap-3">' +
          '<h1 class="text-2xl font-bold">' + esc(t('v2.historyTitle', '观看记录')) + '</h1>' +
          '<p class="text-muted-foreground pb-0.5 text-sm">' + items.length + '</p>' +
        '</div>' +
        (items.length
          ? '<button type="button" id="hist-clear" class="text-muted-foreground hover:text-foreground h-8 rounded-full border px-3 text-xs font-medium transition-colors">' + esc(t('v2.clearAll', '清空')) + '</button>'
          : '') +
      '</div>' +
      (items.length ? '<div class="flex flex-col gap-2 px-1">' + rows + '</div>' : emptyState('hist')) +
    '</div>';

    Array.prototype.forEach.call(VIEW.querySelectorAll('[data-del-hist]'), function (b) {
      b.addEventListener('click', function () {
        var u = b.getAttribute('data-del-hist');
        try {
          localStorage.setItem(RECENT_KEY, JSON.stringify(readRecent().filter(function (x) { return x && x.url !== u; })));
        } catch (e) {}
        renderHistory();
      });
    });
    var clr = document.getElementById('hist-clear');
    if (clr) {
      clr.addEventListener('click', function () {
        try { localStorage.setItem(RECENT_KEY, '[]'); } catch (e) {}
        renderHistory();
      });
    }
  }

  function currentTheme() {
    var v = '';
    try { v = localStorage.getItem(THEME_KEY) || ''; } catch (e) {}
    return v === 'light' || v === 'dark' ? v : 'system';
  }

  function setTheme(mode) {
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) {}
    var dark;
    if (mode === 'system') {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches ||
        (new Date().getHours() < 7 || new Date().getHours() >= 18);
    } else {
      dark = mode === 'dark';
    }
    document.documentElement.classList.toggle('dark', dark);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', dark ? '#0a0a0a' : '#ffffff'); }
    renderSettings();
  }

  function scrollHideOn() {
    try { return localStorage.getItem('nova:v2-scroll-hide') === '1'; } catch (e) { return false; }
  }

  function renderSettings() {
    var theme = currentTheme();
    var seg = 'text-muted-foreground hover:text-foreground h-7 rounded-full px-3 text-xs font-medium transition-colors';
    var segOn = 'bg-background text-foreground h-7 rounded-full px-3 text-xs font-medium shadow-sm';
    var opts = [['light', t('v2.themeLight', '浅色')], ['dark', t('v2.themeDark', '深色')], ['system', t('v2.themeSystem', '自动（日夜）')]];
    var langs = [['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['ru', 'Русский'], ['fil', 'Filipino']];
    var favCount = readFavs().length;
    var histCount = readRecent().length;
    var hide = scrollHideOn();
    var themeName = { light: t('v2.themeLight', '浅色'), dark: t('v2.themeDark', '深色'), system: t('v2.themeSystem', '自动（日夜）') }[theme];
    var sw = 'bg-muted ring-border relative shrink-0 rounded-full ring-1 transition-colors';
    var swOn = 'bg-primary ring-border relative shrink-0 rounded-full ring-1 transition-colors';
    var knob = 'bg-background absolute rounded-full shadow transition-transform';

    VIEW.innerHTML = '<div class="flex flex-col gap-5 pb-8">' +
      '<div class="px-1"><h1 class="text-2xl font-bold">' + esc(t('v2.settingsTitle', '设置')) + '</h1></div>' +

      // 外观
      '<section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">' +
        '<div class="mb-4 flex items-center gap-2">' +
          '<svg class="size-4 lucide lucide-settings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>' +
            '<circle cx="12" cy="12" r="3"/>' +
          '</svg>' +
          '<h2 class="text-base font-semibold">' + esc(t('v2.groupAppearance', '外观')) + '</h2>' +
        '</div>' +
        '<div class="flex flex-wrap items-center justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<p class="text-sm font-medium">' + esc(t('v2.themeLabel', '主题')) + '</p>' +
            '<p class="text-muted-foreground text-xs">' + esc(t('v2.themeHint', '')) + '</p>' +
          '</div>' +
          '<div class="bg-muted flex items-center gap-1 rounded-full p-1" role="group">' +
            opts.map(function (o) {
              return '<button type="button" data-theme-set="' + o[0] + '" class="' + (theme === o[0] ? segOn : seg) + '">' + esc(o[1]) + '</button>';
            }).join('') +
          '</div>' +
        '</div>' +
        '<div class="border-border mt-4 hidden border-t pt-4 md:block"></div>' +
        '<div class="mt-4 flex flex-wrap items-center justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<p class="text-sm font-medium">' + esc(t('v2.scrollHideLabel', '滚动时收起导航')) + '</p>' +
            '<p class="text-muted-foreground text-xs">' + esc(t('v2.scrollHideHint', '')) + '</p>' +
          '</div>' +
          '<button type="button" id="set-hide" role="switch" aria-checked="' + (hide ? 'true' : 'false') + '" ' +
            'class="' + (hide ? swOn : sw) + '" style="width:44px;height:24px">' +
            '<span class="' + knob + '" style="width:20px;height:20px;top:2px;left:2px;transform:translateX(' + (hide ? '20px' : '0') + ')"></span>' +
          '</button>' +
        '</div>' +
      '</section>' +

      // 语言
      '<section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">' +
        '<div class="mb-4 flex items-center gap-2">' +
          '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/>' +
          '</svg>' +
          '<h2 class="text-base font-semibold">' + esc(t('v2.groupLanguage', '语言')) + '</h2>' +
        '</div>' +
        '<div class="flex flex-wrap items-center justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<p class="text-sm font-medium">' + esc(t('v2.langLabel', '界面语言')) + '</p>' +
            '<p class="text-muted-foreground text-xs">' + esc(t('v2.langHint', '')) + '</p>' +
          '</div>' +
          '<select id="set-lang" class="border-border bg-background focus:ring-ring/50 h-9 cursor-pointer rounded-md border px-3 text-sm outline-none focus:ring-1">' +
            langs.map(function (l) {
              return '<option value="' + l[0] + '"' + (LANG === l[0] ? ' selected' : '') + '>' + esc(l[1]) + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
      '</section>' +

      // 本机数据
      '<section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">' +
        '<div class="mb-4 flex items-center gap-2">' +
          '<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>' +
          '</svg>' +
          '<h2 class="text-base font-semibold">' + esc(t('v2.groupData', '本机数据')) + '</h2>' +
        '</div>' +
        '<div class="flex flex-wrap items-center justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<p class="text-sm font-medium">' + esc(t('v2.favTitle', '收藏夹')) + '</p>' +
            '<p class="text-muted-foreground text-xs">' + esc(t('v2.favCount', '{n} 个收藏').replace('{n}', favCount)) + '</p>' +
          '</div>' +
          '<button type="button" id="clear-favs" ' + (favCount ? '' : 'disabled ') +
            'class="border-border h-8 rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-40">' + esc(t('v2.clearAll', '清空')) + '</button>' +
        '</div>' +
        '<div class="border-border mt-4 hidden border-t pt-4 md:block"></div>' +
        '<div class="mt-4 flex flex-wrap items-center justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<p class="text-sm font-medium">' + esc(t('v2.historyTitle', '观看记录')) + '</p>' +
            '<p class="text-muted-foreground text-xs">' + esc(t('v2.histCount', '{n} 条记录').replace('{n}', histCount)) + '</p>' +
          '</div>' +
          '<button type="button" id="clear-hist" ' + (histCount ? '' : 'disabled ') +
            'class="border-border h-8 rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-40">' + esc(t('v2.clearAll', '清空')) + '</button>' +
        '</div>' +
      '</section>' +

      // 关于
      '<section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">' +
        '<div class="mb-4 flex items-center gap-2"><h2 class="text-base font-semibold">' + esc(t('v2.groupAbout', '关于')) + '</h2></div>' +
        '<div class="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">' +
          '<span class="text-muted-foreground">' + esc(t('v2.aboutSite', '站点')) + '</span>' +
          '<span class="font-medium">NOVA STREAM</span></div>' +
        '<div class="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">' +
          '<span class="text-muted-foreground">' + esc(t('v2.aboutVersion', '资源版本')) + '</span>' +
          '<span class="font-mono text-xs">' + esc(VERSION) + '</span></div>' +
        '<div class="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">' +
          '<span class="text-muted-foreground">' + esc(t('v2.aboutSkin', '当前外观')) + '</span>' +
          '<span class="font-medium">' + esc(themeName) + '</span></div>' +
        '<div class="flex items-center justify-between gap-3 py-2 text-sm">' +
          '<span class="text-muted-foreground">' + esc(t('nav.admin', '后台')) + '</span>' +
          '<a class="text-sm font-medium" href="' + esc(ADMIN_HREF) + '">' + esc(t('v2.openAdmin', '打开后台')) + '</a></div>' +

      '</section>' +
    '</div>';

    Array.prototype.forEach.call(VIEW.querySelectorAll('[data-theme-set]'), function (b) {
      b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme-set')); });
    });

    var sel = document.getElementById('set-lang');
    if (sel) {
      sel.addEventListener('change', function () {
        try { localStorage.setItem('nova:v2-lang', sel.value); } catch (e) {}
        // 语言影响的不只是文案：字典、<html lang>、API 的 lang 参数都要重取
        // 用 setLang 原地重载，避免整页刷新（reload 虽然保 hash，但会打断播放）
        setLang(sel.value);
      });
    }

    var hideBtn = document.getElementById('set-hide');
    if (hideBtn) {
      hideBtn.addEventListener('click', function () {
        var on = !scrollHideOn();
        try { localStorage.setItem('nova:v2-scroll-hide', on ? '1' : '0'); } catch (e) {}
        location.reload();
      });
    }

    var cf = document.getElementById('clear-favs');
    if (cf) {
      cf.addEventListener('click', function () {
        try { localStorage.setItem(FAV_KEY, '[]'); } catch (e) {}
        renderSettings();
      });
    }
    var ch = document.getElementById('clear-hist');
    if (ch) {
      ch.addEventListener('click', function () {
        try { localStorage.setItem(RECENT_KEY, '[]'); } catch (e) {}
        renderSettings();
      });
    }
  }


  /* ---------------------------------------------------------- 静态壳多语言
   * index.html 是从 v2 抓下来的中文快照，顶栏/侧栏文案是死文本。
   * 这里用字典替换关键节点；节点只处理一次，避免语言下拉重绘时反复替换。
   */
  /* 版本号只有一个来源：服务端在 index.html 里注入的 window.__NOVA_VERSION，
   * 取自 httpx.Version（每个接口响应也会带同一个值）。
   * 早先前端硬编码一份字符串，改后端忘了改前端就会两边不一致，
   * 排查时非常误导。这里取不到就显示「—」，绝不自己编一个。 */
  var VERSION = (function () {
    var v = window.__NOVA_VERSION;
    return (typeof v === 'string' && v) ? v : '—';
  })();
  var ADMIN_HREF = (function () {
    var seg = location.pathname.split('/').filter(Boolean)[0] || '';
    return (seg ? '/' + seg : '') + '/admin/';
  })();

  var SHELL_MAP = {
    home: 'nav.home',
    search: 'v2.searchCenter',
    favs: 'v2.favTitle',
    hist: 'v2.historyTitle',
    settings: 'v2.settingsTitle'
  };

  /* 把静态壳里写死的一段文案换成字典值。
   *
   * 踩过的坑：早先写的是「找文本等于『主菜单』的节点，替换成 t(key)」——
   * 一旦切成英文，节点文本就变成 "Main menu"，再切回中文时按「主菜单」
   * 再也匹配不到，于是永远停在上一次的语言。现在第一次替换前把原文记到
   * data-i18n-src 上，之后每次都从「原文」出发重新取词，来回切都正确。 */
  function swapTextNodes(exact, key, selector) {
    var nodes = [];
    if (selector) {
      Array.prototype.forEach.call(document.querySelectorAll(selector), function (el) {
        nodes.push(el);
      });
    }
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    while (walker.nextNode()) { nodes.push(walker.currentNode); }

    nodes.forEach(function (n) {
      var isEl = n.nodeType === 1;
      var cur = isEl ? (n.textContent || '').trim() : (n.nodeValue || '').trim();
      var src = isEl ? n.getAttribute('data-i18n-src') : n.__i18nSrc;
      if (src === undefined || src === null) {
        // 只在文本仍是「原文」时认领，避免把别处已翻译好的内容误当源串
        if (cur !== exact) { return; }
        src = cur;
        if (isEl) { n.setAttribute('data-i18n-src', src); } else { n.__i18nSrc = src; }
      }
      var out = t(key, src);
      if (cur !== out) {
        if (isEl) { n.textContent = out; } else { n.nodeValue = out; }
      }
    });
  }

  function applyShellI18n() {
    document.documentElement.setAttribute('lang', LANG === 'zh' ? 'zh-CN' : LANG);

    var q = document.getElementById('v2-q');
    if (q) { q.setAttribute('placeholder', t('nav.searchPh', '搜索视频…')); }

    Array.prototype.forEach.call(document.querySelectorAll('a[data-nav-key]'), function (a) {
      var key = SHELL_MAP[a.getAttribute('data-nav-key')];
      if (!key) { return; }
      var label = a.querySelector('.v2-menu-label .truncate') ||
                  a.querySelector('.v2-menu-label span') ||
                  a.querySelector('span.z-1.truncate');
      if (label) {
        label.textContent = t(key, label.textContent);
        a.setAttribute('title', label.textContent);
      }
    });

    Array.prototype.forEach.call(document.querySelectorAll('.v2-dmenu a[href], #v2-dmenu a[href]'), function (a) {
      var href = a.getAttribute('href') || '';
      var key = href.indexOf('#/search') >= 0 ? 'v2.searchCenter'
        : href === '#/' ? 'nav.home'
        : href.indexOf('#/favorites') >= 0 ? 'v2.favTitle'
        : href.indexOf('#/history') >= 0 ? 'v2.historyTitle'
        : href.indexOf('#/settings') >= 0 ? 'v2.settingsTitle' : '';
      if (!key) { return; }
      var sp = a.querySelector('span.z-1.truncate') || a.querySelector('span.truncate');
      if (sp) { sp.textContent = t(key, sp.textContent); }
    });

    swapTextNodes('主菜单', 'v2.mainMenu');
    removeLegacyLinks();   // 「返回旧版」整块删掉，不再翻译成一样的中文留着

    // 顶栏语言下拉的 change 统一由 boot() 里的捕获监听处理（原地切换），
    // 这里只把当前语言回填到下拉，别再挂第二个 reload 监听。
  }

  /* ---------------------------------------------------------- 滚动收起导航
   * 与 v2.js 同一套语义：nova:v2-scroll-hide=1 生效，下滚 24px 收起、上滚 16px 展开。
   */
  function setupScrollHide() {
    var app = document.getElementById('v2-app');
    var wrap = document.getElementById('v2-navwrap');
    var inner = document.getElementById('v2-navinner');
    var side = document.querySelector('[data-slot="sidebar-container"]');
    var scrollEl = document.getElementById('v2-scroll');
    if (!app || !wrap || !inner || !scrollEl) { return; }

    var st = { last: 0, anchor: 0, dir: 'none', visible: true };
    var enabled = false;
    try { enabled = localStorage.getItem('nova:v2-scroll-hide') === '1'; } catch (e) {}

    function setChrome(on) {
      st.visible = on;
      if (on) {
        wrap.style.height = '4rem';
        inner.classList.remove('-translate-y-2', 'opacity-0', 'pointer-events-none');
        if (side) { side.classList.remove('v2-side-off'); }
        app.style.setProperty('--sidebar-top', '4rem');
      } else {
        wrap.style.height = '0rem';
        inner.classList.add('-translate-y-2', 'opacity-0', 'pointer-events-none');
        if (side) { side.classList.add('v2-side-off'); }
        app.style.setProperty('--sidebar-top', '0rem');
      }
    }

    setChrome(true);
    if (!enabled || setupScrollHide.bound) { return; }
    setupScrollHide.bound = true;

    var ticking = false;
    scrollEl.addEventListener('scroll', function () {
      if (ticking) { return; }
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        var top = Math.max(0, scrollEl.scrollTop);
        var delta = top - st.last;
        var dir = delta > 0 ? 'down' : (delta < 0 ? 'up' : st.dir);
        if (top <= 8) {
          st.anchor = top; st.last = top; st.dir = dir;
          if (!st.visible) { setChrome(true); }
          return;
        }
        if (dir !== st.dir && delta !== 0 && st.dir !== 'none') { st.anchor = top; }
        if (dir === 'down' && st.visible && top - st.anchor >= 24) { setChrome(false); }
        if (dir === 'up' && !st.visible && st.anchor - top >= 16) { setChrome(true); }
        st.last = top; st.dir = dir;
      });
    }, { passive: true });
  }

  /* 侧栏 / 品牌 / 抽屉里的站内链接全部改走灰度内部路由。
   *
   * 三类来源：
   *   1) 桌面侧栏带 data-nav-key（home/search/favs/hist/settings）
   *   2) 移动抽屉那套是同一批 href 的克隆，没有 data-nav-key
   *   3) 顶栏与抽屉的站名 logo 也指向 /v2
   * 唯一要保留跳转的是「返回旧版 / Classic view」，它 href 同样是 /v2，所以按文案排除。
   * 改写 href 之外再挂一个捕获阶段委托：万一 v2.js 重建了导航节点，点击也不会漏。 */
  var NAV_BY_KEY = { home: '#/', search: '#/search', favs: '#/favorites', hist: '#/history', settings: '#/settings' };
  var NAV_BY_HREF = {
    '/v2': '#/', '/v2/': '#/',
    '/v2/search': '#/search',
    '/v2/list': '#/list',
    '/v2/favorites': '#/favorites',
    '/v2/history': '#/history',
    '/v2/settings': '#/settings'
  };
  var NAV_SKIP = /返回旧版|classic/i;

  function navTargetOf(a) {
    var t = NAV_BY_KEY[a.getAttribute('data-nav-key')];
    if (t) { return t; }
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) === '#' || href.indexOf('http') === 0) { return ''; }
    if (NAV_SKIP.test(a.textContent || '')) { return ''; }
    return NAV_BY_HREF[href] || '';
  }

  function hookNav() {
    Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
      var t = navTargetOf(a);
      if (t) { a.setAttribute('href', t); }
    });
    if (hookNav.bound) { return; }
    hookNav.bound = true;
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) { return; }
      var t = navTargetOf(a);
      if (!t) { return; }
      e.preventDefault();
      location.hash = t;
      // 移动端菜单是覆盖层，跳转后必须收起来，否则会盖住目标页面
      setTimeout(closeNavOverlays, 0);
    }, true);
  }

  /* 关闭移动端导航抽屉。
   * 抽屉本身就是 index.html 里写好的 #v2-drawer，靠 .is-open 控制 display，
   * 点菜单项跳转后没人去摘这个 class，于是抽屉一直盖在新页面上。
   * 这里在每次站内跳转后统一摘掉，并把打开时可能加的滚动锁一并复原。 */
  function closeNavOverlays() {
    var drawer = document.getElementById('v2-drawer');
    if (drawer && drawer.classList.contains('is-open')) {
      drawer.classList.remove('is-open');
      try { document.body.style.overflow = ''; } catch (e) {}
    }
    // 兼容其它可能的覆盖层（Radix 系的 sheet/dialog）
    Array.prototype.forEach.call(document.querySelectorAll('[data-state="open"]'), function (el) {
      var role = (el.getAttribute('role') || '').toLowerCase();
      var slot = el.getAttribute('data-slot') || '';
      if (!/dialog|sheet|drawer/.test(role + ' ' + slot)) { return; }
      var close = el.querySelector('[data-slot="sheet-close"], [data-slot="dialog-close"], [data-drawer-close]');
      if (close) { close.click(); }
    });
  }

  /* ---------------------------------------------------------- 路由 */
  function parse() {
    var raw = location.hash.replace(/^#/, '') || '/';
    var qi = raw.indexOf('?');
    return {
      path: qi >= 0 ? raw.slice(0, qi) : raw,
      params: new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '')
    };
  }

  /* 首屏加载层：第一份数据渲染完就收起来（对应参考站的 LoadingFallback） */
  function hideSplash() {
    var el = document.getElementById('v2-splash');
    if (!el || el.classList.contains('is-hidden')) { return; }
    el.classList.add('is-hidden');
    setTimeout(function () { if (el.parentNode) { el.parentNode.removeChild(el); } }, 400);
  }

  /* 等第一份「真实数据」渲染完再收起首屏（骨架屏不算）。
   * 兜底 8 秒强制收起，避免接口挂了让用户卡在加载页。 */
  function setupSplash() {
    if (!VIEW || !document.getElementById('v2-splash')) { return; }
    var done = false;
    var finish = function () { if (!done) { done = true; hideSplash(); } };
    try {
      var mo = new MutationObserver(function () {
        if (!VIEW.children.length) { return; }
        if (VIEW.querySelector('.v2-skeleton')) { return; }   // 还是骨架，继续等
        finish();
        mo.disconnect();
      });
      mo.observe(VIEW, { childList: true });
    } catch (e) {}
    setTimeout(finish, 8000);
  }

  /* 骨架屏：参考站 ui/skeleton（bg-accent + animate-pulse），
   * 轮播/网格在等接口时先铺占位，避免白屏。 */
  function skeletonGrid(n) {
    var one = '<div class="flex flex-col gap-2">' +
      '<div class="v2-skeleton" style="aspect-ratio:2/3"></div>' +
      '<div class="v2-skeleton h-3.5" style="width:78%"></div>' +
      '<div class="v2-skeleton h-3" style="width:45%"></div>' +
    '</div>';
    var out = '';
    for (var i = 0; i < (n || 6); i++) { out += one; }
    return '<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">' + out + '</div>';
  }

  function renderSkeleton(withHero) {
    if (!VIEW) { return; }
    VIEW.innerHTML = '<div class="flex flex-col gap-6 p-1">' +
      (withHero ? '<div class="v2-skeleton" style="height:clamp(260px,38vh,420px)"></div>' : '') +
      '<div class="flex flex-col gap-2"><div class="v2-skeleton h-5" style="width:120px"></div>' + skeletonGrid(6) + '</div>' +
      '<div class="flex flex-col gap-2"><div class="v2-skeleton h-5" style="width:96px"></div>' + skeletonGrid(6) + '</div>' +
    '</div>';
  }

  /* 每次渲染完内容播一遍入场动画，对应参考站的 AnimatedOutlet
   * （淡入 + 上移 8px + 4px 模糊，300ms）。先摘 class 再强制回流，否则动画只播第一次。
   *
   * 动画一结束必须把 class 摘掉：animation-fill-mode:both 会让 #gray-view 永久保留
   * transform/filter，而带 transform 的元素会成为后代 position:fixed 的包含块 ——
   * 播放器吸顶后会按 #gray-view 定位而不是视口，实测跑到视口外（top=-600）。 */
  function playPageTransition() {
    if (!VIEW) { return; }
    VIEW.classList.remove('v2-page-in');
    void VIEW.offsetWidth;
    VIEW.classList.add('v2-page-in');
    // 只挂一次监听；动画结束后摘 class，恢复成不含 transform 的普通容器
    if (!VIEW.__novaAnimBound) {
      VIEW.__novaAnimBound = true;
      VIEW.addEventListener('animationend', function (e) {
        if (e.animationName === 'v2-page-in') { VIEW.classList.remove('v2-page-in'); }
      });
    }
  }

  /* 全局回到顶部：对应 BackToTopButton —— 主滚动容器滚过 400px 后出现
   *
   * 注意：静态壳里已经有一个 #v2-totop（由 assets/v2.js 接管），这里再建一个
   * 就会出现两个按钮、还互相叠住。只有壳里没有时才自己补一个。 */
  function setupBackToTop() {
    if (document.getElementById('v2-totop') || document.getElementById('v2-backtop')) { return; }
    var btn = document.createElement('button');
    btn.id = 'v2-backtop';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Back to top');
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="m18 15-6-6-6 6"/></svg>';
    btn.addEventListener('click', function () {
      var sc = document.getElementById('v2-scroll');
      if (sc) { sc.scrollTo({ top: 0, behavior: 'smooth' }); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.body.appendChild(btn);

    var sc = document.getElementById('v2-scroll');
    var tick = function () {
      var y = Math.max(window.pageYOffset || 0, sc ? sc.scrollTop : 0);
      btn.classList.toggle('is-visible', y > 400);
    };
    if (sc) { sc.addEventListener('scroll', tick, { passive: true }); }
    window.addEventListener('scroll', tick, { passive: true });
    tick();
  }

  function route() {
    var r = parse();
    setTimeout(playPageTransition, 0);
    var m;
    closeNavOverlays();                     // 路由一变就收起抽屉，别让它盖住新页面
    var scroll = document.getElementById('v2-scroll');
    if (scroll) { scroll.scrollTop = 0; }

    if (r.path === '/' || r.path === '') { renderSkeleton(true); api('/home').then(renderHome).catch(boom); return; }
    if (r.path === '/list') {
      renderSkeleton(false);
      api('/list', { type: r.params.get('type') || '', sort: r.params.get('sort') || 'latest' })
        .then(function (d) { renderList(d, r.params); }).catch(boom);
      return;
    }
    if (r.path === '/search') {
      var q = r.params.get('q') || '';
      if (q) { renderSkeleton(false); }
      api('/search', { q: q, type: r.params.get('type') || '' })
        .then(function (d) { renderSearch(d, q); }).catch(boom);
      return;
    }
    if (r.path === '/favorites') { renderFavorites(); return; }
    if (r.path === '/history') { renderHistory(); return; }
    if (r.path === '/settings') { renderSettings(); return; }
    if ((m = r.path.match(/^\/info\/([sv])\/([^/]+)$/))) {
      api('/info/' + (m[1] === 's' ? 'series' : 'video') + '/' + encodeURIComponent(m[2])).then(renderInfo).catch(boom);
      return;
    }
    if ((m = r.path.match(/^\/watch\/([sv])\/([^/]+)$/))) {
      api('/watch/' + (m[1] === 's' ? 'series' : 'video') + '/' + encodeURIComponent(m[2]), { ep: r.params.get('ep') || 0 })
        .then(function (d) { renderWatch(d, r.params); }).catch(boom);
      return;
    }
    VIEW.innerHTML = '<div class="px-2 py-16 text-center text-sm text-muted-foreground">404</div>';
  }

  /* ---------------------------------------------------------- 顶栏搜索接管 */
  function hookSearch() {
    var form = document.getElementById('v2-search') || document.querySelector('form[role="search"]');
    var input = document.getElementById('v2-q');
    if (form) {
      form.setAttribute('action', 'javascript:void(0)');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var q = input ? input.value.trim() : '';
        location.hash = '#/search?q=' + encodeURIComponent(q);
      }, true);
    }
  }

  /* ---------------------------------------------------------- 启动 */
  /* 视图切换动画：v2 是整页导航触发 View Transition，灰度版是 hash 路由，
   * 所以监听容器子节点变化，重放同一条「淡入 + 上移 + 模糊」曲线。 */
  /* 正式版只保留灰度前端：把抓取快照里带回旧版的入口（顶栏、抽屉、设置页）清掉 */
  /* 静态壳是从 /v2 抓下来的，侧栏菜单还写着 /v2/search 这类真实路径。
   * Go 版是 hash 路由，点这些链接会离开本应用跑到 PHP 的 /v2 页面上。
   * 启动时统一改写成 #/xxx，保证整站只在一个应用里跑。 */
  function rewriteLegacyLinks() {
    var exact = {
      '/': '#/', '/v2': '#/',
      '/v2/search': '#/search',
      '/v2/favorites': '#/favorites',
      '/v2/history': '#/history',
      '/v2/settings': '#/settings'
    };
    Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
      var h = a.getAttribute('href');
      if (!h) { return; }
      if (exact[h]) { a.setAttribute('href', exact[h]); return; }
      if (/^\/v2\/(info|watch)\//.test(h)) { a.setAttribute('href', '#' + h.slice(3)); }
    });
  }

  /* 删除所有「返回旧版 / 经典版」入口。
   * 注意不能再看 href：rewriteLegacyLinks 已经把 /v2 改成了 #/，
   * 老写法（href === '/' || /^\/v2/）会全部漏掉，导致按钮留在页面上。 */
  function removeLegacyLinks() {
    var re = /返回旧版|旧版入口|经典版|classic view|exit ?old/i;
    Array.prototype.forEach.call(document.querySelectorAll('a, button'), function (el) {
      var txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 24) { return; }   // 长文本是容器，跳过
      if (re.test(txt)) { el.remove(); }
    });
  }

  function stripOldVersionLinks() { removeLegacyLinks(); }

  function setupViewAnimation() {
    if (!VIEW) { return; }
    var reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (reduce) { return; }
    var mo = new MutationObserver(function () {
      // 挂在渲染出来的第一个子节点上：容器自身的 class 会被各视图重写，内联动画不会
      var first = VIEW.firstElementChild;
      if (!first) { return; }
      first.style.animation = 'none';
      void first.offsetWidth; // 强制回流，保证动画能重放
      first.style.animation = 'nova-view-in .3s cubic-bezier(.25, .46, .45, .94) both';
      /* 播完立刻清掉内联 animation。
       * both 会让该节点永久保有 transform/filter，而带 transform 的元素是后代
       * position:fixed 的包含块 —— 播放器吸顶会因此按这个节点定位（实测跑到
       * 视口外 top=-600）。清掉后节点恢复普通布局，fixed 才相对视口工作。 */
      if (!first.__novaAnimBound) {
        first.__novaAnimBound = true;
        first.addEventListener('animationend', function (ev) {
          if (ev.animationName === 'nova-view-in') { first.style.animation = ''; }
        });
      }
    });
    mo.observe(VIEW, { childList: true });
  }

  /* 字典地址：按可信度排序依次尝试。
   *
   * 踩过的坑：早先只看 location.pathname 的第一段推导部署前缀，但这个站是
   * hash 路由（#/watch/...），pathname 永远是 "/"，seg 恒为空 → 只剩
   * ["/i18n/zh.json"]。而站点根 /i18n/ 是旧 PHP 站的静态目录，返回的是
   * 几千字节的旧字典（没有新加的键），于是所有新文案都静默回退成中文 ——
   * 表现就是「切到日语，界面还是中文」。
   *
   * 现在优先用服务端注入的 __NOVA_ASSET（index.html 里已写好 "/go"），
   * 再回落到从脚本自身 src 推导，最后才是站点的 /i18n/。 */
  function loadDict(done) {
    var urls = [];
    var asset = String(window.__NOVA_ASSET || '').replace(/\/$/, '');
    if (asset) { urls.push(asset + '/i18n/' + LANG + '.json'); }
    try {
      var me = document.currentScript;
      if (!me) {
        var all = document.getElementsByTagName('script');
        for (var k = all.length - 1; k >= 0; k--) {
          if (/gray\.js/.test(all[k].src || '')) { me = all[k]; break; }
        }
      }
      if (me && me.src) {
        var dir = me.src.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '');
        if (dir && urls.indexOf(dir + '/i18n/' + LANG + '.json') < 0) {
          urls.push(dir + '/i18n/' + LANG + '.json');
        }
      }
    } catch (e) {}
    var seg = location.pathname.split('/').filter(Boolean)[0] || '';
    if (seg) { urls.push('/' + seg + '/i18n/' + LANG + '.json'); }
    urls.push('/i18n/' + LANG + '.json');

    (function loadAt(i) {
      if (i >= urls.length) { T = {}; done(); return; }
      fetch(urls[i], { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('404')); })
        .then(function (json) {
          // 旧站那份字典很小且缺键；拿它当兜底只会让新文案静默变中文，
          // 所以空对象也继续往下试。
          if (!json || !Object.keys(json).length) { throw new Error('empty'); }
          T = json;
          done();
        })
        .catch(function () { loadAt(i + 1); });
    })(0);
  }

  /* 播放内核（player.js）用的是 window.nv.t → window.NOVA.i18n，
   * ArtPlayer 自己的界面则看 NOVA.artLang / NOVA.art18n（内置只有 en + zh-cn）。
   * 每次切语言都要把这三样一起换掉，否则会出现「页面是日文、播放器还是中文」，
   * 以及「流媒体 · HLS」这类播放器侧文案不跟着变。 */
  function syncNova() {
    var N = window.NOVA || (window.NOVA = {});
    N.lang = LANG;
    N.i18n = T;
    N.artLang = LANG === 'zh' ? 'zh-cn' : LANG;
    var tab = window.__ART_I18N && window.__ART_I18N[LANG];
    if (tab) {
      var bag = {};
      bag[LANG] = tab;
      N.art18n = bag;
    } else {
      N.art18n = {};
    }
    try { document.documentElement.lang = LANG; } catch (e) {}
    Array.prototype.forEach.call(document.querySelectorAll('[data-v2-lang]'), function (sel) {
      try { sel.value = LANG; } catch (e) {}
    });
  }

  /* 原地切换语言：不跳转、不丢 hash。v2 的静态壳用的是 <a href="?lang=xx">，
   * 那会把 /#/watch/... 冲掉回到首页（用户反馈的就是这个）。 */
  function setLang(code) {
    if (LANGS.indexOf(code) < 0) { return; }
    LANG = code;
    try { localStorage.setItem('nova:v2-lang', code); } catch (e) {}
    try { document.cookie = 'nova_lang=' + code + ';path=/;max-age=31536000;samesite=lax'; } catch (e) {}
    loadDict(function () {
      syncNova();
      applyShellI18n();
      route();
    });
  }


  function boot() {
    window.addEventListener('hashchange', route);
    window.__novaSetLang = setLang;   // v2.js 的语言下拉会先调它

    // 语言选择器：capture 阶段先拿到，阻止 v2.js 的 location.href 跳转（它会丢 hash）
    document.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.getAttribute || !el.getAttribute('data-v2-lang')) { return; }
      e.stopImmediatePropagation();
      setLang(String(el.value || ''));
    }, true);
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('[data-v2-lang]') : null;
      if (!a || a.tagName !== 'A') { return; }
      var v = a.getAttribute('data-lang') || '';
      if (LANGS.indexOf(v) >= 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setLang(v);
      }
    }, true);
    loadDict(function () {
      syncNova();
      start();
    });

    function start() {
      try {
        rewriteLegacyLinks();
        stripOldVersionLinks();
        applyShellI18n();
        setupScrollHide();
        setupViewAnimation();
        patchRemember();
      } catch (err) {
        window.__novaErr = String(err && err.stack || err);
        try {
          var bar = document.createElement('div');
          bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#c62828;color:#fff;font:12px/1.6 monospace;padding:6px 10px;white-space:pre-wrap';
          bar.textContent = 'NOVA startup error: ' + window.__novaErr.split('\n').slice(0, 3).join(' | ');
          document.body.appendChild(bar);
        } catch (e2) {}
      }
        if (!FIXED) {
          /* 接口地址解析顺序：服务端注入 → 部署前缀 → 兜底探测。
           *
           * 关键教训（曾经的 bug）：index.html 已经用 window.__NOVA_API 明确写好了
           * 正确地址，但旧代码无条件用探测结果覆盖它。而探测只看 r.ok ——
           * /lg/api/health（Laravel 旧后端）和 /go/api/health（Go 后端）都返回 200，
           * 于是永远锁定排在前面的 /lg/api。页面看着能用（两套只读接口同构），
           * 实际一直在用**没有 meta 字段**的旧后端：详情页的 TMDB 补充信息
           * （评分人数/季数/原始语言/原产国家…）永远拿不到，而且还被误诊成
           * 「前端拿不到后端已经返回的字段」。
           *
           * 现在：注入值排第一；其次按部署路径首段；兜底才探测，且 /go/api
           * 必须排在 /lg/api 之前（Go 后端功能是完整的那个）。 */
          var seg = location.pathname.split('/').filter(Boolean)[0] || '';
          var injected = String(window.__NOVA_API || '').replace(/\/$/, '');

          var ordered = [];
          if (injected) { ordered.push(injected); }          // 服务端明确告知，最可信
          if (seg) { ordered.push('/' + seg + '/api'); }     // 由部署路径推导
          ordered.push('/go/api', '/lg/api', '/api');        // 兜底：Go 优先于 Laravel

          var candidates = [];
          ordered.forEach(function (u) {
            if (u && candidates.indexOf(u) < 0) { candidates.push(u); }
          });

          (function probe(i) {
            if (i >= candidates.length) { return finish(); }
            fetch(candidates[i] + '/health', { cache: 'no-store' }).then(function (r) {
              if (r.ok) { API = candidates[i]; return finish(); }
              probe(i + 1);
            }).catch(function () { probe(i + 1); });
          })(0);
          function finish() { hookSearch(); hookNav(); setupBackToTop(); setupSplash(); route(); }
        } else {
          hookSearch();
          hookNav();
          route();
        }
    }
  }

  boot();
})();
