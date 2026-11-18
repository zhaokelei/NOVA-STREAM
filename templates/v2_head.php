<?php
/**
 * 灰度版外壳 —— 结构一比一对照 OuonnkiTV 的 MainLayout / Navigation / SideBar：
 *   顶栏 = h-16 容器里浮一条 rounded-lg 卡片
 *   侧栏 = shadcn Sidebar(floating, icon 折叠)：gap 占位 + fixed container + inner 卡片
 *   内容 = SidebarInset > p-2 md:pl-1 > 圆角描边画框 > ScrollArea
 * 所有 class 名直接取自它的组件源码，样式由 assets/v2/base.css（它的 Tailwind 产物）提供。
 */
$lang      = nova_lang();
$meta      = nova_langs()[$lang];
$siteTitle = nova_site_title();
$siteIcon  = nova_site_icon();
$isDetail  = in_array($view, ['v2_info', 'v2_watch'], true);
$pageTitle = $isDetail
    ? (string) ($data['title'] ?? $siteTitle) . ' — ' . $siteTitle
    : $siteTitle . ' — ' . nova_site_tagline();
$pageDesc  = $isDetail
    ? mb_substr(trim(preg_replace('/\s+/u', ' ', (string) ($data['overview'] ?? ''))), 0, 180)
    : nova_site_tagline();

$boot = [
    'base'    => NOVA_BASE,
    'lang'    => $lang,
    'art'     => $meta['art'],
    'artLang' => nova_art_lang(),
    'art18n'  => nova_art_i18n(),
    'view'    => $view,
    'subNames'=> array_map(static fn ($m) => $m['native'], nova_langs()),
    'i18n'    => nova_i18n_payload(),
];
$bootJson = json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);

/** 侧栏菜单项 —— 与 OuonnkiTV SideBar 的 items.content 一致：
 *  主页 / 搜索中心 / 收藏夹 / 观看记录，底部单独一项「设置」。 */
$navItems = [
    ['home',   nova_url('v2'),           $view === 'v2_home',      t('nav.home'),
     '<path d="M3 10.6 12 3l9 7.6"/><path d="M5.5 9.6V21h13V9.6"/>'],
    ['search', nova_url('v2/search'),    $view === 'v2_search',    t('v2.searchCenter'),
     '<circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>'],
    ['favs',   nova_url('v2/favorites'), $view === 'v2_favorites', t('v2.favTitle'),
     '<path d="m12 3 2.7 5.9 6.3.7-4.7 4.3 1.3 6.1L12 16.8 6.4 20l1.3-6.1L3 9.6l6.3-.7Z"/>'],
    ['hist',   nova_url('v2/history'),   $view === 'v2_history',   t('v2.historyTitle'),
     '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4.5l3 1.8"/>'],
];
$navFooter = ['settings', nova_url('v2/settings'), $view === 'v2_settings', t('v2.settingsTitle'),
     '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3" />'];
?>
<!DOCTYPE html>
<html lang="<?= h($meta['html']) ?>">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#ffffff" />
<meta name="color-scheme" content="light dark" />
<meta name="robots" content="noindex" />
<title><?= h($pageTitle) ?></title>
<meta name="description" content="<?= h($pageDesc) ?>" />
<script>
/* 主题必须在首屏绘制前落定，否则会闪。
   优先级：手动选择 > 设备深色模式 > 日出日落。
   - 手动（localStorage 为 light/dark）：永远以它为准；
   - 设备报了深色模式：跟设备；
   - 设备没报深色（绝大多数桌面浏览器默认就是 light，等于"没设夜间偏好"）：
     按本地时间算日出日落，日落后到日出前用深色。
   算法与 assets/v2.js 里的 novaAutoDark() 必须保持一致。 */
(function () {
  var K = 'nova:v2-theme', dark = false;
  function byTime() {
    var d = new Date();
    var lat = 35 * Math.PI / 180;                      // 中纬度近似，宁可用不到也不引地理权限
    var n = Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5) + 1;
    var dec = 23.44 * Math.PI / 180 * Math.sin(2 * Math.PI * (284 + n) / 365);
    var c = -Math.tan(lat) * Math.tan(dec);
    c = Math.max(-1, Math.min(1, c));
    var half = Math.acos(c) * 12 / Math.PI;            // 半昼长（小时）
    var h = d.getHours() + d.getMinutes() / 60;
    return h < 12 - half || h >= 12 + half;
  }
  try {
    var q = new URLSearchParams(location.search).get('theme');
    if (q === 'dark' || q === 'light') {
      dark = q === 'dark';
      localStorage.setItem(K, q);
    } else {
      var saved = localStorage.getItem(K);
      if (saved === 'dark' || saved === 'light') {
        dark = saved === 'dark';
      } else {
        var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
        dark = (mq && mq.matches) ? true : byTime();
      }
    }
  } catch (e) {}
  if (dark) { document.documentElement.classList.add('dark'); }
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  // 手机浏览器地址栏配色，跟着首次落定的主题走（applyTheme 之后会再更新）
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) { meta.setAttribute('content', dark ? '#0a0a0a' : '#ffffff'); }
})();
</script>
<link rel="stylesheet" href="<?= h(nova_url('assets/v2/base.css')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" />
<link rel="stylesheet" href="<?= h(nova_url('assets/v2.css')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" />
<link rel="icon" href="<?= h($siteIcon !== '' ? $siteIcon : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%23ff4757'/%3E%3Cpath d='M25 18 L48 32 L25 46 Z' fill='%23fff'/%3E%3C/svg%3E") ?>" />
<script>window.NOVA = <?= $bootJson ?>;</script>
</head>
<body>

<div id="v2-app" class="flex h-dvh flex-col overflow-hidden" style="--sidebar-top:4rem">

  <!-- ============================ Navigation ============================ -->
  <div id="v2-navwrap" class="sticky top-0 z-50 w-full overflow-hidden transition-[height] duration-200 ease-out" style="height:4rem">
    <div id="v2-navinner" class="flex w-full justify-center transition-[opacity,transform] duration-200 ease-out">
      <div class="h-16 w-full px-2 pt-2">
        <nav class="border-border bg-sidebar relative flex h-full items-center justify-between rounded-lg border px-2 shadow-sm backdrop-blur-md sm:px-3">

          <div class="v2-brand flex flex-none items-center gap-2">
            <button type="button" id="v2-trigger" aria-label="Toggle Sidebar"
                    class="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex size-7 items-center justify-center rounded-md transition-colors">
              <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
            </button>
            <a class="flex items-center gap-2" href="<?= h(nova_url('v2')) ?>">
              <span class="bg-primary text-primary-foreground grid size-7 place-items-center rounded-md" aria-hidden="true">
                <?php if ($siteIcon !== ''): ?>
                <img src="<?= h($siteIcon) ?>" alt="" class="size-full rounded-md object-cover" />
                <?php else: ?>
                <svg class="size-3.5 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
                <?php endif; ?>
              </span>
              <p class="v2-brand-name text-accent-foreground text-base font-bold whitespace-nowrap sm:text-lg"><?= h($siteTitle) ?></p>
            </a>
          </div>

          <div class="flex flex-1 items-center justify-center gap-2">
            <div class="flex-1"></div>

            <div class="hidden max-w-[420px] flex-auto items-center sm:flex">
              <form class="relative flex w-full" role="search" action="<?= h(nova_url('v2/search')) ?>" method="get">
                <svg class="text-muted-foreground pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style="width:18px;height:18px"
                     viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
                </svg>
                <input type="search" name="q" id="v2-q" autocomplete="off"
                       placeholder="<?= h(t('nav.searchPh')) ?>" aria-label="<?= h(t('nav.search')) ?>"
                       class="focus:ring-ring/50 bg-muted/70 focus:bg-muted h-9 w-full min-w-0 rounded-full rounded-r-none border-0 pr-8 pl-10 text-sm outline-none transition-[color,box-shadow] focus:ring-1" />
                <button type="button" data-search-clear aria-label="Clear"
                        class="text-muted-foreground hover:text-foreground absolute top-1/2 hidden -translate-y-1/2 transition-colors" style="right:88px">
                  <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
                </button>
                <button type="submit" aria-label="<?= h(t('nav.search')) ?>"
                        class="text-primary dark:bg-accent dark:hover:bg-accent flex h-9 w-20 shrink-0 items-center justify-center rounded-full rounded-l-none bg-gray-200 transition-colors hover:bg-accent">
                  <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
                  </svg>
                </button>
              </form>
            </div>

            <!-- 移动端：未展开时只是一个放大镜图标按钮（对齐原版 size-7 ghost + text-primary） -->
            <button type="button" id="v2-msearch-btn" aria-label="<?= h(t('nav.search')) ?>"
                    class="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground text-primary flex size-7 shrink-0 items-center justify-center rounded-md transition-colors sm:hidden">
              <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
              </svg>
            </button>

            <div class="v2-tools flex flex-1 items-center justify-end gap-1">
              <button type="button" id="v2-theme" aria-label="Theme"
                      class="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex size-7 items-center justify-center rounded-md transition-colors">
                <svg class="size-4 dark:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>
                </svg>
                <svg class="hidden size-4 dark:block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>
                </svg>
              </button>

              <label class="text-muted-foreground hover:text-foreground relative flex items-center transition-colors">
                <span class="sr-only"><?= h(t('nav.lang')) ?></span>
                <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <!-- 翻译图标（A/文），比地球更贴合「切换语言」 -->
                  <path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/>
                  <path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>
                </svg>
                <select data-v2-lang aria-label="<?= h(t('nav.lang')) ?>"
                        class="cursor-pointer appearance-none bg-transparent pl-1 text-xs outline-none">
                  <?php foreach (nova_langs() as $code => $m): ?>
                  <option value="<?= h($code) ?>"<?= $code === $lang ? ' selected' : '' ?>><?= h($m['native']) ?></option>
                  <?php endforeach; ?>
                </select>
              </label>

              <a href="<?= h(nova_url('/')) ?>" title="<?= h(t('v2.exitOld')) ?>"
                 class="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1 text-xs whitespace-nowrap transition-colors sm:px-2">
                <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 5 4 12l5 7M4 12h11"/><path d="M19 5v14"/></svg>
                <span class="hidden sm:inline"><?= h(t('v2.exitOld')) ?></span>
              </a>
            </div>
          </div>

          <!-- 移动端搜索展开层（返回箭头 + 输入框 + 最近搜索下拉） -->
          <div id="v2-msearch" hidden class="bg-sidebar absolute z-20 flex items-center gap-1 rounded-lg sm:hidden"
               style="top:6px;bottom:6px;left:48px;right:16px">
            <button type="button" id="v2-msearch-back" aria-label="<?= h(t('v2.back')) ?>"
                    class="hover:bg-sidebar-accent text-primary flex size-9 shrink-0 items-center justify-center rounded-md transition-colors">
              <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m12 19-7-7 7-7M19 12H5"/></svg>
            </button>
            <div class="relative flex min-w-0 flex-1 items-center">
              <svg class="text-muted-foreground pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style="width:18px;height:18px"
                   viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
              </svg>
              <input type="search" id="v2-mq" autocomplete="off"
                     placeholder="<?= h(t('nav.searchPh')) ?>" aria-label="<?= h(t('nav.search')) ?>"
                     class="bg-muted/70 focus:bg-muted h-9 w-full min-w-0 rounded-full rounded-r-none border-0 pr-9 pl-10 text-sm outline-none" />
              <button type="button" data-v2-mclear aria-label="Clear"
                      class="text-muted-foreground hover:text-foreground absolute top-1/2 hidden -translate-y-1/2 transition-colors" style="right:56px">
                <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
              <button type="button" id="v2-mgo" aria-label="<?= h(t('nav.search')) ?>"
                      class="text-primary dark:bg-accent flex h-9 w-12 shrink-0 items-center justify-center rounded-full rounded-l-none bg-gray-200">
                <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
                </svg>
              </button>
            </div>
          </div>
        </nav>
      </div>
    </div>
  </div>

  <div class="flex flex-1 overflow-hidden">

    <!-- ============================== Sidebar =============================
         variant=floating / collapsible=icon / state=collapsed（与截图一致） -->
    <div id="v2-side" data-state="collapsed" data-collapsible="icon" data-variant="floating" data-side="left"
         class="group peer text-sidebar-foreground hidden md:block"
         style="--sidebar-width:16rem;--sidebar-width-icon:3rem">

      <div data-slot="sidebar-gap"
           class="relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"></div>

      <div data-slot="sidebar-container"
           class="fixed bottom-0 z-10 hidden w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear md:flex top-(--sidebar-top) left-0 p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]">
        <div data-slot="sidebar-inner"
             class="bg-sidebar border-sidebar-border flex h-full w-full flex-col rounded-lg border shadow-sm">

          <div data-slot="sidebar-content" class="flex min-h-0 flex-1 flex-col gap-2 overflow-auto group-data-[collapsible=icon]:overflow-hidden">
            <div data-slot="sidebar-group" class="relative flex w-full min-w-0 flex-col p-2">
              <div data-slot="sidebar-group-label"
                   class="text-sidebar-foreground/70 flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium transition-[margin,opacity] duration-200 group-data-[collapsible=icon]:pointer-events-none group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0"><?= h(t('v2.mainMenu')) ?></div>
              <div class="flex w-full min-w-0 flex-col gap-2">
                <?php foreach ($navItems as [$key, $href, $active, $label, $path]): ?>
                <a href="<?= h($href) ?>" title="<?= h($label) ?>" data-nav-key="<?= h($key) ?>"
                   class="peer/menu-button group/menu-item hover:bg-sidebar-accent hover:text-sidebar-accent-foreground relative flex h-10 w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm outline-hidden transition-[width,height,padding] group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! <?= $active ? 'is-current' : '' ?>">
                  <span class="v2-sel bg-sidebar-primary absolute left-0 top-0 z-0 h-full w-full rounded-md opacity-0" data-sel="<?= $active ? '1' : '0' ?>" aria-hidden="true"></span>
                  <svg class="z-1 size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><?= $path ?></svg>
                  <span class="v2-menu-label z-1 truncate whitespace-nowrap"><?= h($label) ?></span>
                </a>
                <?php endforeach; ?>
              </div>
            </div>
          </div>

          <div data-slot="sidebar-footer" class="flex flex-col gap-2 p-2">
            <?php [$fKey, $fHref, $fActive, $fLabel, $fPath] = $navFooter; ?>
            <a href="<?= h($fHref) ?>" title="<?= h($fLabel) ?>" data-nav-key="<?= h($fKey) ?>"
               class="peer/menu-button group/menu-item hover:bg-sidebar-accent hover:text-sidebar-accent-foreground relative flex h-10 w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm outline-hidden transition-[width,height,padding] group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! <?= $fActive ? 'is-current' : '' ?>">
              <span class="v2-sel bg-sidebar-primary absolute left-0 top-0 z-0 h-full w-full rounded-md opacity-0" data-sel="<?= $fActive ? '1' : '0' ?>" aria-hidden="true"></span>
              <svg class="z-1 size-4 shrink-0 lucide lucide-settings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><?= $fPath ?></svg>
              <span class="v2-menu-label z-1 flex w-full items-center justify-between">
                <span class="truncate"><?= h($fLabel) ?></span>
                <span class="text-muted-foreground z-1 text-xs">v2.0.5</span>
              </span>
            </a>
          </div>

        </div>
      </div>
    </div>

    <!-- =========================== SidebarInset =========================== -->
    <main class="bg-background relative flex h-full w-full flex-1 flex-col overflow-hidden">
      <div class="h-full p-2 md:pl-1">
        <div class="border-border bg-sidebar relative h-full rounded-lg border py-2 shadow-sm">
          <div id="v2-scroll" data-main-scroll-area class="h-full overflow-y-auto overflow-x-hidden rounded-lg px-2">
