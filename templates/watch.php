<?php
/**
 * Player page — one template for both a series and a single film.
 * episodes[] carries everything the player needs; no extra requests.
 */
$mode     = $data['mode'] ?? 'video';
$isSeries = $mode === 'series';
$episodes = $data['episodes'] ?? [];
$first    = $episodes[0] ?? null;
$row      = $isSeries ? ($data['series'] ?? []) : ($data['video'] ?? []);
$title    = $data['title'] ?? '';
$overview = $data['overview'] ?? '';
$res      = ($first && $first['width']) ? $first['width'] . '×' . $first['height'] : '';
$published = !empty($row['published_at']) ? date('Y-m-d', (int) $row['published_at']) : '';
$castJson = json_decode((string) ($row['cast_json'] ?? ''), true) ?: [];
$genres = array_values(array_filter(array_map('trim', explode(',', (string) ($row['genres'] ?? '')))));
$showYear = (int) ($row['year'] ?? 0);
$showRating = trim((string) ($row['rating'] ?? ''));

$watchCfg = [
    'mode'     => $mode,
    'title'    => $title,
    'slug'     => $row['slug'] ?? '',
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
<section class="wrap watch">
  <nav class="crumbs">
    <a href="<?= h(nova_url(($isSeries ? 'info/s/' : 'info/v/') . ($row['slug'] ?? ''))) ?>">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5 8 12l7 7"/></svg>
      <?= h(t('watch.details')) ?>
    </a>
  </nav>

  <div class="watch-head">
    <h1 class="watch-title" id="watch-title"><?= h($title) ?></h1>
    <div class="watch-meta" id="watch-meta">
      <?php if ($isSeries): ?>
        <span class="pill accent"><?= h(t('home.series')) ?></span>
        <span><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
      <?php else: ?>
        <span class="pill accent"><?= h(t('card.film')) ?></span>
        <?php if ($first && !empty($first['minutes'])): ?><span><?= h(nova_fmt_duration((float) ($first['dur'] ?? 0))) ?></span><?php endif; ?>
      <?php endif; ?>
      <?php if ($res): ?><span class="sep"></span><span><?= h($res) ?></span><?php endif; ?>
      <?php if ($showYear): ?><span class="sep"></span><span><?= h($showYear) ?></span><?php endif; ?>
      <span class="sep"></span><span class="pill">HLS</span>
      <?php foreach ($genres as $g): ?><span class="pill soft"><?= h($g) ?></span><?php endforeach; ?>
      <?php if ($showRating !== ''): ?><span class="pill">★ <?= h($showRating) ?></span><?php endif; ?>
    </div>
  </div>

  <?php if ($episodes): ?>
  <div class="player-shell" id="player-shell">
    <div class="player-frame" id="player-frame">
      <div class="art-container" id="art"></div>

      <div class="player-top" id="player-top">
        <span class="live"><b><?= h(t('watch.nowPlaying')) ?></b></span>
        <span class="ep-tag" id="player-ep-tag"></span>
      </div>

      <div class="resume-toast" id="resume-toast" role="status" aria-live="polite">
        <span id="resume-text"></span>
        <button type="button" id="resume-restart"><?= h(t('watch.startOver')) ?></button>
        <button type="button" class="dismiss" id="resume-dismiss" aria-label="×">✕</button>
      </div>

      <div class="frame-overlay hidden" id="error-layer" role="alert">
        <span class="overlay-msg" id="error-msg"><?= h(t('player.error')) ?></span>
        <button class="retry-btn" id="retry-btn" type="button"><?= h(t('player.retry')) ?></button>
      </div>
    </div>

    <div class="player-bar">
      <span class="bar-label"><?= h(t('watch.subtitles')) ?></span>
      <select class="mini-select" id="sub-select" aria-label="<?= h(t('watch.subtitles')) ?>">
        <option value="off"><?= h(t('watch.off')) ?></option>
      </select>
      <button class="chip" type="button" id="restart-btn"><?= h(t('watch.startOver')) ?></button>
      <button class="chip" type="button" id="next-btn" hidden><?= h(t('watch.next')) ?> →</button>
      <span class="bar-spacer"></span>
      <span class="status" id="status"><i></i> <span id="status-text"><?= h(t('watch.loading')) ?></span></span>
    </div>
  </div>

  <?php if ($isSeries): ?>
  <section class="watch-eps" id="episodes" aria-labelledby="eps-h">
    <div class="rail-head">
      <h2 id="eps-h"><?= h(t('watch.episodes')) ?></h2>
      <span class="rail-count"><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
    </div>
    <div class="ep-grid" id="episode-list"></div>
  </section>
  <?php endif; ?>
  <?php else: ?>
  <div class="panel empty-state" style="margin-top:18px">
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.5 15 12l-5 2.5z"/></svg>
    <p><?= h(t('watch.noEpisodes')) ?></p>
    <a class="btn-ghost" href="<?= h(nova_url('/')) ?>"><?= h(t('watch.back')) ?></a>
  </div>
  <?php endif; ?>
</section>

<script>window.NOVA = Object.assign(window.NOVA || {}, {watch: <?= $watchJson ?>});</script>
