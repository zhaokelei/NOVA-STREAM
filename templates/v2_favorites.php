<?php
/**
 * 灰度版 · 收藏夹（/v2/favorites）
 *
 * 没有后端账号，收藏存在 localStorage（nova:v2-favs，元素形如 "series:slug"），
 * 页面把全部可浏览内容压成一份 {kind:slug → card} 的 JSON，前端按收藏列表取用。
 * 这样收藏顺序、添加时间都由前端掌控，服务端不用多开接口。
 */
$cards = $data['cards'] ?? [];
$map = [];
foreach ($cards as $c) {
    $map[$c['kind'] . ':' . $c['slug']] = $c;
}
?>
<script type="application/json" id="v2-cards"><?= json_encode($map, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?></script>

<div class="flex flex-col gap-5">
  <div class="flex flex-wrap items-center justify-between gap-2 px-1">
    <div class="flex items-end gap-3">
      <h1 class="text-2xl font-bold"><?= h(t('v2.favTitle')) ?></h1>
      <p class="text-muted-foreground pb-0.5 text-sm" id="v2-fav-count"></p>
    </div>
    <button type="button" id="v2-fav-clear"
            class="text-muted-foreground hover:text-foreground hidden h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors">
      <?= h(t('v2.clearAll')) ?>
    </button>
  </div>

  <div id="v2-fav-grid" class="grid grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"></div>

  <div id="v2-fav-empty" class="hidden px-1 py-20 text-center">
    <div class="mx-auto mb-4 grid size-14 place-items-center rounded-full border">
      <svg class="text-muted-foreground size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
        <path d="m12 3 2.7 5.9 6.3.7-4.7 4.3 1.3 6.1L12 16.8 6.4 20l1.3-6.1L3 9.6l6.3-.7Z"/>
      </svg>
    </div>
    <p class="text-sm font-medium"><?= h(t('v2.favEmpty')) ?></p>
    <p class="text-muted-foreground mt-1 text-sm"><?= h(t('v2.favEmptyHint')) ?></p>
    <a href="<?= h(nova_url('v2/list')) ?>"
       class="bg-primary text-primary-foreground mt-4 inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold"><?= h(t('v2.browseAll')) ?></a>
  </div>
</div>
