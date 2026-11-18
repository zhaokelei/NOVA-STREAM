<?php
/**
 * 灰度版 · 设置（/v2/settings）
 * 分组排布照原版 SettingsLayout：左侧标题 + 右侧说明的分区卡片。
 * 所有开关都落在 localStorage，纯前端生效，不发请求。
 */
$siteTitle   = $siteTitle ?? 'NOVA STREAM';
$assetVer    = defined('NOVA_ASSET_VER') ? NOVA_ASSET_VER : '';
$lang        = $lang ?? 'zh';
$themeModes  = ['light' => t('v2.themeLight'), 'dark' => t('v2.themeDark'), 'system' => t('v2.themeSystem')];
$scrollHide  = false;
?>
<div class="flex flex-col gap-5 pb-8">

  <div class="px-1">
    <h1 class="text-2xl font-bold"><?= h(t('v2.settingsTitle')) ?></h1>
  </div>

  <!-- 外观 -->
  <section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">
    <div class="mb-4 flex items-center gap-2">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="12" cy="12" r="9"/><path d="M12 3v18"/>
      </svg>
      <h2 class="text-base font-semibold"><?= h(t('v2.groupAppearance')) ?></h2>
    </div>

    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium"><?= h(t('v2.themeLabel')) ?></p>
          <p class="text-muted-foreground text-xs"><?= h(t('v2.themeHint')) ?></p>
        </div>
        <div class="bg-muted flex items-center gap-1 rounded-full p-1" role="group" aria-label="<?= h(t('v2.themeLabel')) ?>">
          <?php foreach ($themeModes as $key => $label): ?>
          <button type="button" data-theme-mode="<?= h($key) ?>"
                  class="v2-seg text-muted-foreground hover:text-foreground h-7 rounded-full px-3 text-xs font-medium transition-colors"><?= h($label) ?></button>
          <?php endforeach; ?>
        </div>
      </div>

      <div class="border-border hidden border-t pt-4 md:block"></div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium"><?= h(t('v2.scrollHideLabel')) ?></p>
          <p class="text-muted-foreground text-xs"><?= h(t('v2.scrollHideHint')) ?></p>
        </div>
        <button type="button" id="v2-scrollhide-toggle" role="switch" aria-checked="false"
                class="bg-muted ring-border relative shrink-0 rounded-full ring-1 transition-colors" style="width:44px;height:24px">
          <span class="bg-background absolute rounded-full shadow transition-transform" style="width:20px;height:20px;top:2px;left:2px"></span>
        </button>
      </div>
    </div>
  </section>

  <!-- 语言 -->
  <section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">
    <div class="mb-4 flex items-center gap-2">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
        <circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 3 2.6 15 0 18M12 3c-2.6 3-2.6 15 0 18"/>
      </svg>
      <h2 class="text-base font-semibold"><?= h(t('v2.groupLanguage')) ?></h2>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-sm font-medium"><?= h(t('v2.langLabel')) ?></p>
        <p class="text-muted-foreground text-xs"><?= h(t('v2.langHint')) ?></p>
      </div>
      <select data-v2-lang aria-label="<?= h(t('v2.langLabel')) ?>"
              class="border-border bg-background focus:ring-ring/50 h-9 cursor-pointer rounded-md border px-3 text-sm outline-none focus:ring-1">
        <?php foreach (nova_langs() as $code => $m): ?>
        <option value="<?= h($code) ?>"<?= $code === $lang ? ' selected' : '' ?>><?= h($m['native']) ?></option>
        <?php endforeach; ?>
      </select>
    </div>
  </section>

  <!-- 数据 -->
  <section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">
    <div class="mb-4 flex items-center gap-2">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6M4 11.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>
      </svg>
      <h2 class="text-base font-semibold"><?= h(t('v2.groupData')) ?></h2>
    </div>
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium"><?= h(t('v2.favTitle')) ?></p>
          <p class="text-muted-foreground text-xs" data-settings-fav-count></p>
        </div>
        <button type="button" data-settings-clear="fav"
                class="border-border hover:bg-accent h-8 shrink-0 rounded-full border px-3 text-xs font-medium transition-colors"><?= h(t('v2.clearAll')) ?></button>
      </div>
      <div class="border-border border-t"></div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium"><?= h(t('v2.historyTitle')) ?></p>
          <p class="text-muted-foreground text-xs" data-settings-hist-count></p>
        </div>
        <button type="button" data-settings-clear="hist"
                class="border-border hover:bg-accent h-8 shrink-0 rounded-full border px-3 text-xs font-medium transition-colors"><?= h(t('v2.clearAll')) ?></button>
      </div>
    </div>
  </section>

  <!-- 关于 -->
  <section class="border-border bg-sidebar rounded-lg border p-4 shadow-sm md:p-5">
    <div class="mb-4 flex items-center gap-2">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>
      </svg>
      <h2 class="text-base font-semibold"><?= h(t('v2.groupAbout')) ?></h2>
    </div>
    <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      <div class="flex items-center justify-between gap-3">
        <dt class="text-muted-foreground"><?= h(t('v2.aboutSite')) ?></dt>
        <dd class="font-medium"><?= h($siteTitle) ?></dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-muted-foreground"><?= h(t('v2.aboutVersion')) ?></dt>
        <dd class="font-medium"><?= h((string) $assetVer) ?></dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-muted-foreground"><?= h(t('v2.aboutSkin')) ?></dt>
        <dd class="font-medium"><?= h(t('v2.skinV2')) ?></dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-muted-foreground"><?= h(t('nav.admin')) ?></dt>
        <dd><a href="<?= h(nova_url('admin')) ?>" class="text-primary hover:underline"><?= h(t('v2.openAdmin')) ?></a></dd>
      </div>
    </dl>
    <div class="border-border mt-4 flex flex-wrap gap-2 border-t pt-4">
      <a href="<?= h(nova_url('/')) ?>"
         class="border-border hover:bg-accent inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors">
        <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        <?= h(t('v2.backOld')) ?>
      </a>
    </div>
  </section>

</div>
