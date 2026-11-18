<?php
/**
 * 灰度版 · 观看记录（/v2/history）
 *
 * 数据来自播放器自己写的 localStorage：「nova:recent」，元素含
 * {url, title, poster, p（当前秒）, d（总秒）, at（时间戳）}。
 * 所以灰度版不重新记一份，避免和旧播放页各存一套、进度对不上。
 */
?>
<div class="flex flex-col gap-5">
  <div class="flex flex-wrap items-center justify-between gap-2 px-1">
    <div class="flex items-end gap-3">
      <h1 class="text-2xl font-bold"><?= h(t('v2.historyTitle')) ?></h1>
      <p class="text-muted-foreground pb-0.5 text-sm" id="v2-hist-count"></p>
    </div>
    <button type="button" id="v2-hist-clear"
            class="text-muted-foreground hover:text-foreground hidden h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors">
      <?= h(t('v2.clearAll')) ?>
    </button>
  </div>

  <div id="v2-hist-list" class="flex flex-col gap-2 px-1"></div>

  <div id="v2-hist-empty" class="hidden px-1 py-20 text-center">
    <div class="mx-auto mb-4 grid size-14 place-items-center rounded-full border">
      <svg class="text-muted-foreground size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4.5l3 1.8"/>
      </svg>
    </div>
    <p class="text-sm font-medium"><?= h(t('v2.histEmpty')) ?></p>
    <p class="text-muted-foreground mt-1 text-sm"><?= h(t('v2.histEmptyHint')) ?></p>
    <a href="<?= h(nova_url('v2/list')) ?>"
       class="bg-primary text-primary-foreground mt-4 inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold"><?= h(t('v2.browseAll')) ?></a>
  </div>
</div>
