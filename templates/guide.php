<?php
/** Standalone welcome / language landing page — funnels into the library. */
$lang    = nova_lang();
$hero    = $data['hero'] ?? null;
$spart   = $data['spartacus'] ?? null;
$art     = $hero['poster'] ?? ($spart['backdrop'] ? nova_url($spart['backdrop']) : '');
$target  = $spart ? nova_url('info/s/' . $spart['slug']) : nova_url('/');
?>
<div class="guide">
  <?php if ($art): ?>
  <div class="guide-art" style="background-image:url('<?= h($art) ?>')" aria-hidden="true"></div>
  <?php endif; ?>
  <div class="guide-veil" aria-hidden="true"></div>

  <div class="wrap guide-inner">
    <div class="guide-top">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>
      </span>
      <span class="brand-name">NOVA<span>STREAM</span></span>
    </div>

    <div class="guide-lang" role="group" aria-labelledby="lang-title">
      <div class="guide-lang-head">
        <span id="lang-title"><?= h(t('guide.langTitle')) ?></span>
        <small><?= h(t('guide.langHint')) ?></small>
      </div>
      <div class="lang-grid">
        <?php foreach (nova_langs() as $code => $m): ?>
        <a class="lang-pill<?= $code === $lang ? ' is-active' : '' ?>"
           href="?lang=<?= h($code) ?>" hreflang="<?= h($m['html']) ?>"
           <?= $code === $lang ? 'aria-current="true"' : '' ?>>
          <?= h($m['native']) ?>
        </a>
        <?php endforeach; ?>
      </div>
    </div>

    <div class="guide-copy">
      <span class="eyebrow"><span class="dot"></span> <?= h(t('guide.badge')) ?></span>
      <h1 class="guide-title"><?= h(t('guide.title')) ?></h1>
      <p class="guide-sub"><?= h(t('guide.sub')) ?></p>

      <div class="guide-actions">
        <a class="btn-primary lg" href="<?= h($target) ?>">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 L20 12 L7 20 Z"/></svg>
          <?= h(t('guide.spartacus')) ?>
        </a>
        <a class="btn-ghost lg" href="<?= h(nova_url('/')) ?>?home=1"><?= h(t('guide.browse')) ?></a>
      </div>
    </div>

    <ul class="guide-feats">
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.5 15 12l-5 2.5z"/></svg>
        <b><?= h(t('guide.f1t')) ?></b><span><?= h(t('guide.f1s')) ?></span>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>
        <b><?= h(t('guide.f2t')) ?></b><span><?= h(t('guide.f2s')) ?></span>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>
        <b><?= h(t('guide.f3t')) ?></b><span><?= h(t('guide.f3s')) ?></span>
      </li>
    </ul>
  </div>
</div>
