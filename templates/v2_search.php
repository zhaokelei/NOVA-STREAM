<?php
/**
 * 灰度版 · 搜索中心（/v2/search）
 * 关键词语义：按空格拆分，全部命中才算（AND）；标题、简介、类型、演员都在匹配范围内。
 * 空关键词时不报错，直接给一份「全部内容」当浏览入口。
 */
$q     = (string) ($data['q'] ?? '');
$type  = (string) ($data['type'] ?? '');
$items = $data['items'] ?? [];
$total = (int) ($data['total'] ?? 0);
$cards = $data['cards'] ?? $items;

$mkUrl = static function (array $override) use ($q, $type): string {
    $p = array_merge(['q' => $q, 'type' => $type], $override);
    $p = array_filter($p, static fn($v) => $v !== '' && $v !== null);
    return nova_url('v2/search') . ($p ? '?' . http_build_query($p) : '');
};

$typeTabs = [
    ''       => t('v2.all'),
    'series' => t('home.series'),
    'video'  => t('home.videos'),
];
$chipOn  = 'bg-primary text-primary-foreground border-transparent';
$chipOff = 'border-border text-muted-foreground hover:text-foreground hover:bg-accent';

// 空关键词时展示的内容：按播放量取前 18，够填满一屏
$browse = $q === '' ? $cards : [];
if ($browse) {
    usort($browse, static fn($a, $b) => $b['views'] <=> $a['views']);
    $browse = array_slice($browse, 0, 18);
}
?>
<div class="flex flex-col gap-5">

  <div class="flex flex-col gap-4 px-1">
    <h1 class="text-2xl font-bold"><?= h(t('v2.searchTitle')) ?></h1>

    <form class="relative flex w-full max-w-xl" role="search" action="<?= h(nova_url('v2/search')) ?>" method="get">
      <svg class="text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" style="width:18px;height:18px"
           viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
      </svg>
      <input type="search" name="q" value="<?= h($q) ?>" autocomplete="off" autofocus
             placeholder="<?= h(t('nav.searchPh')) ?>" aria-label="<?= h(t('nav.search')) ?>"
             class="focus:ring-ring/50 bg-muted/70 focus:bg-muted h-10 w-full min-w-0 rounded-full rounded-r-none border-0 pr-8 pl-10 text-sm outline-none transition-[color,box-shadow] focus:ring-1" />
      <?php if ($type !== ''): ?>
      <input type="hidden" name="type" value="<?= h($type) ?>" />
      <?php endif; ?>
      <button type="submit" aria-label="<?= h(t('nav.search')) ?>"
              class="text-primary dark:bg-accent dark:hover:bg-accent flex h-10 w-24 shrink-0 items-center justify-center rounded-full rounded-l-none bg-gray-200 transition-colors hover:bg-accent">
        <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/>
        </svg>
      </button>
    </form>

    <div class="flex flex-wrap items-center gap-2">
      <?php foreach ($typeTabs as $key => $label): ?>
      <a href="<?= h($mkUrl(['type' => $key])) ?>"
         class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors <?= $type === $key ? $chipOn : $chipOff ?>"><?= h($label) ?></a>
      <?php endforeach; ?>
      <?php if ($q !== ''): ?>
      <p class="text-muted-foreground ml-1 text-sm"><?= h(t('v2.countItems', ['n' => $total])) ?></p>
      <?php endif; ?>
    </div>
  </div>

  <?php if ($q !== '' && !$items): ?>
  <div class="px-1 py-16 text-center">
    <p class="text-sm font-medium"><?= h(t('v2.noResult')) ?></p>
    <p class="text-muted-foreground mt-1 text-sm"><?= h(t('v2.noResultHint')) ?></p>
  </div>
  <?php elseif ($q !== ''): ?>
  <div class="grid grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
    <?php foreach ($items as $c): ?>
    <div><?php $extraBadge = ''; require NOVA_TPL . '/v2_card.php'; ?></div>
    <?php endforeach; ?>
  </div>
  <?php elseif ($browse): ?>
  <div class="flex flex-col gap-3">
    <h2 class="text-primary px-1 text-xl font-semibold"><?= h(t('v2.popular')) ?></h2>
    <div class="grid grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      <?php foreach ($browse as $c): ?>
      <div><?php $extraBadge = ''; require NOVA_TPL . '/v2_card.php'; ?></div>
      <?php endforeach; ?>
    </div>
  </div>
  <?php else: ?>
  <div class="px-1 py-16 text-center">
    <p class="text-muted-foreground text-sm"><?= h(t('v2.emptyList')) ?></p>
  </div>
  <?php endif; ?>

</div>
