</main>

<?php if ($view !== 'admin'): ?>
<footer class="site-foot">
  <div class="wrap foot-inner">
    <div class="foot-brand">
      <span class="brand-mark small" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>
      </span>
      <span><?= h(nova_site_title()) ?> · <?= h(t('footer.note')) ?></span>
    </div>
    <div class="foot-links">
      <a href="<?= h(nova_url('/')) ?>"><?= h(t('nav.home')) ?></a>
      <a href="<?= h(nova_url('guide')) ?>"><?= h(t('nav.guide')) ?></a>
      <a href="<?= h(nova_url('admin')) ?>"><?= h(t('nav.admin')) ?></a>
      <a href="#main"><?= h(t('footer.top')) ?></a>
    </div>
    <div class="foot-copy">© <?= date('Y') ?> <?= h(nova_site_title()) ?></div>
  </div>
</footer>
<?php endif; ?>

<script src="<?= h(nova_url('assets/app.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" defer></script>
<?php if ($view === 'watch'): ?>
<script src="<?= h(nova_url('assets/player.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" defer></script>
<?php elseif ($view === 'admin'): ?>
<script src="<?= h(nova_url('assets/admin.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" defer></script>
<?php endif; ?>
</body>
</html>
