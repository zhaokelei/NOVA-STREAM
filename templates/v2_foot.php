        </div><!-- /#v2-scroll -->
      </div><!-- /frame -->
    </div><!-- /p-2 -->
  </main>
  </div><!-- /flex-1 -->
</div><!-- /#v2-app -->

<!-- 移动端抽屉侧栏（对应它的 Sidebar → Sheet） -->
<div class="v2-drawer" id="v2-drawer" aria-hidden="true">
  <div class="v2-drawer-veil" data-drawer-close></div>
  <div class="v2-drawer-panel" role="dialog" aria-label="Menu">
    <div class="flex items-center justify-between px-1 pb-2">
      <p class="text-lg font-bold"><?= h(nova_site_title()) ?></p>
      <button type="button" data-drawer-close
              class="hover:bg-sidebar-accent flex size-8 items-center justify-center rounded-md transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>
    <div class="flex flex-col gap-1">
      <a href="<?= h(nova_url('v2')) ?>" class="hover:bg-sidebar-accent flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 10.6 12 3l9 7.6"/><path d="M5.5 9.6V21h13V9.6"/></svg>
        <?= h(t('nav.home')) ?>
      </a>
      <a href="#" data-focus-search class="hover:bg-sidebar-accent flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7.5"/><path d="M16.6 16.6 21 21"/></svg>
        <?= h(t('nav.search')) ?>
      </a>
      <a href="<?= h(nova_url('v2') . '#rail-series') ?>" class="hover:bg-sidebar-accent flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="2.5" y="6" width="19" height="13.5" rx="2.5"/><path d="M8 3.2 12 6l4-2.8"/></svg>
        <?= h(t('home.series')) ?>
      </a>
      <a href="<?= h(nova_url('v2') . '#rail-films') ?>" class="hover:bg-sidebar-accent flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="2.5" y="5" width="19" height="14.5" rx="2.5"/><path d="M10 9.4 15.6 12 10 14.6z"/></svg>
        <?= h(t('home.videos')) ?>
      </a>
      <a href="<?= h(nova_url('admin')) ?>" class="hover:bg-sidebar-accent flex h-9 items-center gap-2 rounded-md px-2 text-sm transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3"/><path d="M4 12a8 8 0 0 1 .6-3M12 4a8 8 0 0 1 3 .6M20 12a8 8 0 0 1-.6 3M12 20a8 8 0 0 1-3-.6"/></svg>
        <?= h(t('nav.admin')) ?>
      </a>
    </div>
  </div>
</div>

<button type="button" id="v2-totop" aria-label="Top"
        class="bg-card border-border fixed right-5 bottom-5 z-40 hidden size-9 place-items-center rounded-full border shadow-md transition-all hover:-translate-y-0.5">
  <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 19V6M5.5 12.5 12 6l6.5 6.5"/></svg>
</button>

<script src="<?= h(nova_url('assets/v2/embla.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<script src="<?= h(nova_url('assets/v2/embla-autoplay.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<script src="<?= h(nova_url('assets/v2.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
</body>
</html>
