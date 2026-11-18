<?php
/**
 * 灰度版 · 列表页（/v2/list）
 * 类型与排序都走 URL 参数，服务端渲染，方便直接分享某个筛选视图。
 */
$items = $data['items'] ?? [];
$total = (int) ($data['total'] ?? 0);
$type  = (string) ($data['type'] ?? '');
$sort  = (string) ($data['sort'] ?? 'latest');

$mkUrl = static function (array $override) use ($type, $sort): string {
    $q = array_merge(['type' => $type, 'sort' => $sort], $override);
    $q = array_filter($q, static fn($v) => $v !== '' && $v !== null);
    return nova_url('v2/list') . ($q ? '?' . http_build_query($q) : '');
};

$typeTabs = [
    ''       => t('v2.all'),
    'series' => t('home.series'),
    'video'  => t('home.videos'),
];
$sortTabs = [
    'latest' => t('v2.sortLatest'),
    'rating' => t('v2.sortRating'),
    'views'  => t('v2.sortViews'),
    'title'  => t('v2.sortTitle'),
];
$chipOn  = 'bg-primary text-primary-foreground border-transparent';
$chipOff = 'border-border text-muted-foreground hover:text-foreground hover:bg-accent';
?>
<div class="flex flex-col gap-5">

  <div class="flex flex-col gap-3 px-1">
    <div class="flex flex-wrap items-end justify-between gap-2">
      <h1 class="text-2xl font-bold"><?= h(t('v2.listTitle')) ?></h1>
      <p class="text-muted-foreground text-sm"><?= h(t('v2.countItems', ['n' => $total])) ?></p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <?php foreach ($typeTabs as $key => $label): ?>
      <a href="<?= h($mkUrl(['type' => $key])) ?>"
         class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors <?= $type === $key ? $chipOn : $chipOff ?>"><?= h($label) ?></a>
      <?php endforeach; ?>

      <span class="bg-border mx-1 h-4 w-px"></span>

      <?php foreach ($sortTabs as $key => $label): ?>
      <a href="<?= h($mkUrl(['sort' => $key])) ?>"
         class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors <?= $sort === $key ? $chipOn : $chipOff ?>"><?= h($label) ?></a>
      <?php endforeach; ?>
    </div>
  </div>

  <?php if (!$items): ?>
  <div class="px-1 py-16 text-center">
    <p class="text-muted-foreground text-sm"><?= h(t('v2.emptyList')) ?></p>
  </div>
  <?php else: ?>
  <div class="grid grid-cols-2 gap-4 px-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
    <?php foreach ($items as $c): ?>
    <div><?php $extraBadge = ''; require NOVA_TPL . '/v2_card.php'; ?></div>
    <?php endforeach; ?>
  </div>
  <?php endif; ?>

</div>
