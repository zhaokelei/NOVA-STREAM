<?php
/**
 * 灰度版 · 播放页（剧集 / 单片共用）
 *
 * 与旧版 templates/watch.php 是同一套播放内核：DOM id 全部保持一致
 * （#player-frame / #art / #episode-list / #sub-select …），所以 assets/player.js
 * 一行不用改就能接管；差别只在外面这层皮换成了 v2 的卡片式布局。
 */
$mode      = $data['mode'] ?? 'video';
$isSeries  = $mode === 'series';
$episodes  = $data['episodes'] ?? [];
$first     = $episodes[0] ?? null;
$row       = $isSeries ? ($data['series'] ?? []) : ($data['video'] ?? []);
$slug      = (string) ($row['slug'] ?? '');
$title     = (string) ($data['title'] ?? '');
$overview  = (string) ($data['overview'] ?? '');
$res       = ($first && !empty($first['width'])) ? $first['width'] . '×' . $first['height'] : '';
$showYear  = (int) ($row['year'] ?? 0);
$showRating = trim((string) ($row['rating'] ?? ''));
$genres    = array_values(array_filter(array_map(
    'trim',
    preg_split('/[\/,、|]/u', (string) ($row['genres'] ?? '')) ?: []
)));

// 当前播放的集（用于标题下方的「第 N 集 · 集名」）
$curEpN    = (int) ($data['startEp'] ?? 1);
$curEpName = '';
foreach ($episodes as $e) {
    if ((int) ($e['n'] ?? 0) === $curEpN) { $curEpName = trim((string) ($e['title'] ?? '')); break; }
}

$watchCfg = [
    'mode'     => $mode,
    'title'    => $title,
    'slug'     => $slug,
    'ambiguous'=> false,
    'startEp'  => (int) ($data['startEp'] ?? 1),
    'episodes' => $episodes,
    'labels'   => [
        'episode'   => t('watch.episodeN', ['n' => '%N%']),
        'available' => t('watch.available'),
        'continue'  => t('watch.continueAt', ['t' => '%T%', 'p' => '%P%']),
        'next'      => t('watch.next'),
        'resume'    => t('watch.resume', ['t' => '%T%']),
    ],
];
$watchJson = json_encode($watchCfg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
?>
<section class="v2-watch px-1 pb-6" id="main">

  <div class="mb-3 flex items-center gap-3">
    <a href="<?= h(nova_url(($isSeries ? 'v2/info/s/' : 'v2/info/v/') . $slug)) ?>"
       class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm transition-colors">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7"/></svg>
      <?= h(t('watch.details')) ?>
    </a>
  </div>

  <?php if ($episodes): ?>

  <!-- 播放器：严格 16:9，宽度跟着视口高度走（见 v2.css .v2-watch #player-shell），
       不再用 max-h 硬压高度——那样会把容器压扁、视频左右留黑边 -->
  <div class="relative mx-auto aspect-video w-full overflow-hidden rounded-lg bg-black" id="player-shell">
    <div class="relative h-full w-full" id="player-frame">
      <div id="art" class="absolute inset-0"></div>

      <!-- 当前集名放在播放器外面（页面标题下方），画面里不再压任何文字 -->

      <!-- 续播提示（贴左下、控制条上方；样式全在 v2.css，不依赖工具类） -->
      <div id="resume-toast" role="status" aria-live="polite" class="v2-toast">
        <span id="resume-text"></span>
        <button type="button" id="resume-restart"><?= h(t('watch.startOver')) ?></button>
        <button type="button" id="resume-dismiss" aria-label="×">✕</button>
      </div>

      <!-- 错误层 -->
      <div id="error-layer" role="alert"
           class="v2-overlay hidden absolute inset-0 z-30 flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
        <span class="text-sm text-white/80" id="error-msg"><?= h(t('player.error')) ?></span>
        <button id="retry-btn" type="button"
                class="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-black transition-transform hover:scale-105"><?= h(t('player.retry')) ?></button>
      </div>
    </div>
  </div>

  <!-- 播放器控制条 -->
  <div class="mt-3 flex flex-wrap items-center gap-2">
    <label class="sr-only" for="sub-select"><?= h(t('watch.subtitles')) ?></label>
    <select id="sub-select"
            class="bg-card border-border text-foreground h-8 rounded-md border px-2 text-xs outline-none">
      <option value="off"><?= h(t('watch.off')) ?></option>
    </select>
    <button type="button" id="restart-btn"
            class="bg-card border-border hover:bg-muted h-8 rounded-md border px-3 text-xs font-medium transition-colors"><?= h(t('watch.startOver')) ?></button>
    <button type="button" id="next-btn" hidden
            class="bg-card border-border hover:bg-muted h-8 rounded-md border px-3 text-xs font-medium transition-colors"><?= h(t('watch.next')) ?> →</button>
    <span class="text-muted-foreground ml-auto inline-flex items-center gap-1.5 text-xs" id="status">
      <i class="bg-muted-foreground inline-block size-1.5 rounded-full"></i>
      <span id="status-text"><?= h(t('watch.loading')) ?></span>
    </span>
  </div>

  <!-- 标题与元信息 -->
  <div class="mt-5">
    <h1 class="text-xl font-semibold tracking-tight sm:text-2xl" id="watch-title"><?= h($title) ?></h1>
    <?php if ($isSeries): ?>
      <!-- 当前剧集：原来压在画面左上角，遮住画面又和集名重叠，现在落到标题下面 -->
      <p class="text-muted-foreground mt-1 text-sm" id="watch-now">
        <span class="text-foreground font-medium"><?= h(t('watch.episodeN', ['n' => $curEpN])) ?></span><?php if ($curEpName !== ''): ?><span> · <?= h($curEpName) ?></span><?php endif; ?>
      </p>
    <?php endif; ?>
    <div class="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" id="watch-meta">
      <span class="bg-muted text-foreground rounded px-1.5 py-0.5 font-medium"><?= h($isSeries ? t('home.series') : t('card.film')) ?></span>
      <?php if ($isSeries): ?>
        <span><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
      <?php elseif ($first && !empty($first['minutes'])): ?>
        <span><?= h(nova_fmt_duration((float) ($first['dur'] ?? 0))) ?></span>
      <?php endif; ?>
      <?php if ($res): ?><span>·</span><span><?= h($res) ?></span><?php endif; ?>
      <?php if ($showYear): ?><span>·</span><span><?= h((string) $showYear) ?></span><?php endif; ?>
      <span>·</span><span>HLS</span>
      <?php foreach (array_slice($genres, 0, 3) as $g): ?>
        <span class="border-border rounded-full border px-1.5 py-0.5"><?= h($g) ?></span>
      <?php endforeach; ?>
      <?php if ($showRating !== ''): ?><span class="text-yellow-500">★ <?= h($showRating) ?></span><?php endif; ?>
    </div>
    <?php if ($overview !== ''): ?>
      <p class="text-muted-foreground mt-3 max-w-3xl text-sm leading-relaxed"><?= h($overview) ?></p>
    <?php endif; ?>
  </div>

  <?php if ($isSeries): ?>
  <div class="mt-6">
    <div class="mb-3 flex items-center justify-between">
      <h2 class="text-lg font-semibold"><?= h(t('watch.episodes')) ?></h2>
      <span class="text-muted-foreground text-xs"><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
    </div>
    <div id="episode-list" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3"></div>
  </div>
  <?php endif; ?>

  <?php else: ?>
  <!-- 没有分集时不再 404：给个提示卡片 -->
  <div class="border-border bg-card mt-4 flex flex-col items-center gap-3 rounded-lg border px-6 py-14 text-center">
    <span class="border-border text-muted-foreground grid size-12 place-items-center rounded-full border">
      <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.5 15 12l-5 2.5z"/></svg>
    </span>
    <p class="text-muted-foreground text-sm"><?= h(t('watch.noEpisodes')) ?></p>
    <a href="<?= h(nova_url('/v2')) ?>" class="bg-primary text-primary-foreground rounded-full px-4 py-1.5 text-sm font-medium"><?= h(t('watch.back')) ?></a>
  </div>
  <?php endif; ?>

</section>

<script>window.NOVA = Object.assign(window.NOVA || {}, {watch: <?= $watchJson ?>});</script>
