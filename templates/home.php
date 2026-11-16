<?php
/**
 * Video site homepage.
 *
 * One compact billboard plus a single poster grid: every card leads straight to
 * its detail + player page (/watch/s/… for a series, /watch/v/… for a one-off).
 * Keeping one grid (not one section per kind) is what makes the header search
 * able to filter everything at once.
 */
$featured    = $data['featured'] ?? null;
$all         = $data['all'] ?? [];
$isEmpty     = !$all;
$heroSlides  = array_values($data['featuredList'] ?? []);
if (!$heroSlides && $featured) {
    $heroSlides = [$featured]; // fallback: single auto-picked hero
}
$heroArt = $heroSlides ? (string) ($heroSlides[0]['poster'] ?? '') : '';

/** One hero copy block (text + actions) for the given featured card. */
$heroCopy = function (array $f, int $i) {
    $active = $i === 0 ? ' active' : '';
    ?>
    <div class="wrap hero-inner hero-copy<?= $active ?>" data-hero-copy="<?= $i ?>"<?= $i ? ' hidden' : '' ?>>
      <div class="eyebrow"><span class="dot"></span> <?= h(t('hero.featured')) ?></div>
      <h1 class="hero-title"><?= h($f['title']) ?></h1>
      <?php if ($f['overview'] !== ''): ?>
      <?php $excerpt = mb_substr($f['overview'], 0, 220); ?>
      <p class="hero-sub"><?= h($excerpt) ?><?= mb_strlen($f['overview']) > 220 ? '…' : '' ?></p>
      <?php endif; ?>
      <div class="hero-meta">
        <?php if ($f['rating'] !== ''): ?><span class="rating">★ <?= h($f['rating']) ?></span><span class="sep"></span><?php endif; ?>
        <?php if (!empty($f['year'])): ?><span><?= h((string) $f['year']) ?></span><span class="sep"></span><?php endif; ?>
        <?php if ($f['kind'] === 'series'): ?>
        <span><?= h(t('home.episodes', ['n' => $f['count']])) ?></span>
        <?php elseif (!empty($f['minutes'])): ?>
        <span><?= h(nova_fmt_duration($f['minutes'] * 60)) ?></span>
        <?php endif; ?>
        <span class="pill">HD</span>
      </div>
      <div class="hero-actions">
        <a class="btn-primary" href="<?= h($f['url']) ?>">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 L20 12 L7 20 Z"/></svg>
          <?= h(t('hero.play')) ?>
        </a>
        <a class="btn-ghost" href="<?= h($f['url']) ?>"><?= h(t('hero.info')) ?></a>
      </div>
    </div>
    <?php
};
?>
<section class="hero<?= $heroArt !== '' ? ' has-img' : '' ?>" id="hero">
  <?php foreach ($heroSlides as $i => $f):
      $art = (string) ($f['poster'] ?? '');
      if ($art === '') { continue; } ?>
  <div class="hero-slide<?= $i === 0 ? ' active' : '' ?>" aria-hidden="true">
    <div class="hero-img" style="background-image:url('<?= h($art) ?>')"></div>
    <div class="hero-shade"></div>
  </div>
  <?php endforeach; ?>
  <?php if ($featured): ?>
    <?php foreach ($heroSlides as $i => $f) { $heroCopy($f, $i); } ?>
  <?php else: ?>
  <div class="wrap hero-inner hero-copy active">
    <h1 class="hero-title"><?= h(nova_site_title()) ?></h1>
    <p class="hero-sub"><?= h(t('site.tagline')) ?></p>
    <div class="hero-actions">
      <a class="btn-primary" href="<?= h(nova_url('guide')) ?>"><?= h(t('guide.browse')) ?></a>
    </div>
  </div>
  <?php endif; ?>
  <?php if (count($heroSlides) > 1): ?>
  <div class="hero-dots" role="tablist" aria-label="<?= h(t('hero.featured')) ?>">
    <?php foreach ($heroSlides as $i => $f): ?>
    <button type="button" class="<?= $i === 0 ? 'active' : '' ?>" data-hero-dot="<?= $i ?>"
            aria-label="<?= h($f['title']) ?>"></button>
    <?php endforeach; ?>
  </div>
  <?php endif; ?>
</section>

<section class="wrap rail is-hidden" id="continue" aria-labelledby="continue-h">
  <div class="rail-head">
    <h2 id="continue-h"><?= h(t('home.continue')) ?></h2>
    <button type="button" class="link-btn" data-clear-recent><?= h(t('home.clear')) ?></button>
  </div>
  <div class="rail-track" id="continue-track"></div>
</section>

<?php if ($isEmpty): ?>
<section class="wrap rail">
  <div class="empty-state">
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.5 15 12l-5 2.5z"/></svg>
    <p><?= h(t('home.empty')) ?></p>
    <a class="btn-ghost" href="<?= h(nova_url('admin')) ?>"><?= h(t('nav.admin')) ?></a>
  </div>
</section>
<?php else: ?>
<section class="wrap rail" id="library" aria-labelledby="library-h">
  <div class="rail-head">
    <h2 id="library-h"><?= h(t('home.allTitles')) ?></h2>
    <span class="rail-count" id="library-count"><?= count($all) ?></span>
  </div>
  <div class="grid" id="video-grid">
    <?php foreach ($all as $item): ?>
    <a class="card" href="<?= h($item['url']) ?>" data-title="<?= h(mb_strtolower(trim($item['title'] . ' ' . ($item['titleEn'] ?? '') . ' ' . ($item['original'] ?? '')))) ?>">
      <span class="card-thumb">
        <?php if ($item['poster']): ?>
        <img src="<?= h($item['poster']) ?>" alt="" loading="lazy" decoding="async" />
        <?php else: ?>
        <span class="card-ph"><?= h(mb_substr($item['title'], 0, 1)) ?></span>
        <?php endif; ?>
        <?php if ($item['kind'] === 'series'): ?>
        <span class="card-badge"><?= h(t('home.episodes', ['n' => $item['count']])) ?></span>
        <?php elseif (!empty($item['minutes'])): ?>
        <span class="card-badge"><?= h(nova_fmt_duration($item['minutes'] * 60)) ?></span>
        <?php endif; ?>
        <span class="card-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg></span>
      </span>
      <span class="card-body">
        <span class="card-title"><?= h($item['title']) ?></span>
        <span class="card-meta">
          <?php if ($item['kind'] === 'series'): ?>
          <?= $item['year'] ? h((string) $item['year']) . ' · ' : '' ?><?= h(t('card.series')) ?>
          <?php else: ?>
          <?= $item['year'] ? h((string) $item['year']) . ' · ' : '' ?><?= h(t('card.film')) ?>
          <?php endif; ?>
        </span>
      </span>
    </a>
    <?php endforeach; ?>
  </div>
  <p class="no-results is-hidden" id="no-results"><?= h(t('home.empty')) ?></p>
</section>
<?php endif; ?>
