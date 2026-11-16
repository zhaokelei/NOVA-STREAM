<?php
/**
 * Detail page (kyoo style): metadata, cast and the full episode list.
 * Clicking through leads to the /watch player page.
 */
$mode     = $data['mode'] ?? 'video';
$row      = $data['row'] ?? [];
$episodes = $data['episodes'] ?? [];
$playUrl  = $data['playUrl'] ?? '';
$title    = $data['title'] ?? '';
$overview = $data['overview'] ?? '';
$isSeries = $mode === 'series';

$art = $isSeries
    ? ($row['backdrop'] ? nova_url($row['backdrop']) : ($row['poster'] ? nova_url($row['poster']) : ''))
    : ($row['poster_wide'] ? nova_url($row['poster_wide']) : ($row['poster'] ? nova_url($row['poster']) : ''));
$posterArt = !empty($row['poster']) ? nova_url($row['poster']) : '';
$castJson = json_decode((string) ($row['cast_json'] ?? ''), true) ?: [];
$genres = array_values(array_filter(array_map('trim', explode(',', (string) ($row['genres'] ?? '')))));
$year = (int) ($row['year'] ?? 0);
$rating = trim((string) ($row['rating'] ?? ''));
$res = ($episodes && $episodes[0]['width']) ? $episodes[0]['width'] . '×' . $episodes[0]['height'] : '';
$firstMin = $episodes ? ($episodes[0]['minutes'] ?? 0) : 0;
$avgMin = $episodes ? (int) round(array_sum(array_map(static fn ($e) => (int) ($e['minutes'] ?? 0), $episodes)) / max(1, count($episodes))) : 0;

// Original title (usually the English one) — hidden when identical to the display title.
$ti = json_decode((string) ($row['title_i18n'] ?? ''), true) ?: [];
$origTitle = trim((string) ($ti['en'] ?? $row['title_en'] ?? ''));
if ($origTitle !== '' && strcasecmp($origTitle, (string) $title) === 0) {
    $origTitle = '';
}
?>
<section class="wrap info">
  <nav class="crumbs">
    <a href="<?= h(nova_url('/')) ?>">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5 8 12l7 7"/></svg>
      <?= h(t('watch.back')) ?>
    </a>
  </nav>

  <div class="info-hero">
    <?php if ($art): ?>
    <div class="info-back" style="background-image:url('<?= h($art) ?>')" aria-hidden="true"></div>
    <div class="info-veil" aria-hidden="true"></div>
    <?php endif; ?>
    <div class="info-head">
      <div class="info-poster">
        <?php if ($posterArt): ?>
        <img src="<?= h($posterArt) ?>" alt="" loading="lazy" />
        <?php else: ?>
        <span aria-hidden="true">🎬</span>
        <?php endif; ?>
      </div>
      <div class="info-main">
        <h1 class="info-title"><?= h($title) ?></h1>
        <?php if ($origTitle !== ''): ?>
        <p class="info-orig"><?= h(t('watch.original')) ?>: <?= h($origTitle) ?></p>
        <?php endif; ?>
        <div class="watch-meta">
          <?php if ($isSeries): ?>
          <span class="pill accent"><?= h(t('home.series')) ?></span>
          <span><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
          <?php if ($avgMin): ?><span class="sep"></span><span><?= h(t('watch.runtime', ['n' => $avgMin])) ?></span><?php endif; ?>
          <?php else: ?>
          <span class="pill accent"><?= h(t('card.film')) ?></span>
          <?php if ($firstMin): ?><span><?= h(nova_fmt_duration($episodes[0]['dur'] ?: 0)) ?></span><?php endif; ?>
          <?php endif; ?>
          <?php if ($year): ?><span class="sep"></span><span><?= h($year) ?></span><?php endif; ?>
          <?php if ($res): ?><span class="sep"></span><span><?= h($res) ?></span><?php endif; ?>
          <?php foreach ($genres as $g): ?><span class="pill soft"><?= h($g) ?></span><?php endforeach; ?>
          <?php if ($rating !== ''): ?><span class="pill">★ <?= h($rating) ?></span><?php endif; ?>
        </div>
        <?php if ($overview !== ''): ?>
        <p class="info-ov"><?= nl2br(h($overview)) ?></p>
        <?php endif; ?>
        <div class="info-actions">
          <a class="btn-primary lg" href="<?= h($playUrl) ?>">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 L20 12 L7 20 Z"/></svg>
            <?= h(t('hero.play')) ?>
          </a>
        </div>
      </div>
    </div>
  </div>

  <?php if ($castJson): ?>
  <section class="cast-wrap" aria-labelledby="cast-h">
    <div class="rail-head">
      <h2 id="cast-h"><?= h(t('watch.cast')) ?></h2>
      <span class="rail-count"><?= count($castJson) ?></span>
    </div>
    <div class="cast-rail">
      <?php foreach ($castJson as $c): ?>
      <div class="cast-card">
        <div class="cast-face">
          <?php if (!empty($c['img'])): ?>
          <img src="<?= h(nova_url($c['img'])) ?>" alt="" loading="lazy" />
          <?php else: ?>
          <span><?= h(mb_substr((string) ($c['name'] ?? '?'), 0, 1)) ?></span>
          <?php endif; ?>
        </div>
        <p class="cast-name"><?= h($c['name'] ?? '') ?></p>
        <p class="cast-role"><?= h($c['character'] ?? '') ?></p>
      </div>
      <?php endforeach; ?>
    </div>
  </section>
  <?php endif; ?>

  <?php if ($isSeries && $episodes): ?>
  <section class="info-eps" aria-labelledby="ieps-h">
    <div class="rail-head">
      <h2 id="ieps-h"><?= h(t('watch.episodes')) ?></h2>
      <span class="rail-count"><?= h(t('home.episodes', ['n' => count($episodes)])) ?></span>
    </div>
    <div class="ep-grid">
      <?php foreach ($episodes as $ep): ?>
      <a class="ep-card" href="<?= h(nova_url('watch/s/' . $row['slug'] . '?ep=' . (int) $ep['n'])) ?>">
        <span class="ep-thumb">
          <?php if ($ep['wide']): ?>
          <img src="<?= h($ep['wide']) ?>" alt="" loading="lazy" />
          <?php else: ?>
          <span class="num"><?= (int) $ep['n'] ?></span>
          <?php endif; ?>
          <span class="play-mini"><svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg></span>
        </span>
        <span class="ep-info">
          <span class="ep-num"><?= h(t('watch.episodeN', ['n' => (string) $ep['n']])) ?></span>
          <?php if ($ep['minutes']): ?><span class="ep-min"><?= h(t('watch.runtime', ['n' => (int) $ep['minutes']])) ?></span><?php endif; ?>
          <span class="ep-name"><?= h($ep['title']) ?></span>
          <?php if ($ep['overview']): ?><span class="ep-ov"><?= h(mb_substr($ep['overview'], 0, 110)) ?></span><?php endif; ?>
        </span>
      </a>
      <?php endforeach; ?>
    </div>
  </section>
  <?php endif; ?>
</section>
