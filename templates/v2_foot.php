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
    <div class="flex items-center justify-between px-1">
      <a class="flex items-center gap-2" href="<?= h(nova_url('v2')) ?>">
        <span class="bg-primary text-primary-foreground grid size-7 place-items-center rounded-md" aria-hidden="true">
          <?php if ($siteIcon !== ''): ?>
          <img src="<?= h($siteIcon) ?>" alt="" class="size-full rounded-md object-cover" />
          <?php else: ?>
          <svg class="size-3.5 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
          <?php endif; ?>
        </span>
        <p class="text-accent-foreground text-lg font-bold whitespace-nowrap"><?= h(nova_site_title()) ?></p>
      </a>
      <button type="button" data-drawer-close aria-label="Close"
              class="hover:bg-sidebar-accent flex size-7 items-center justify-center rounded-md transition-colors">
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>

    <p class="text-sidebar-foreground/70 mt-1 flex h-8 items-center rounded-md px-2 text-xs font-medium"><?= h(t('v2.mainMenu')) ?></p>

    <div class="v2-dmenu">
      <?php foreach ($navItems as [$key, $href, $active, $label, $path]): ?>
      <a href="<?= h($href) ?>"
         class="hover:bg-sidebar-accent relative flex h-10 items-center gap-2 overflow-hidden rounded-md p-2 text-sm transition-colors <?= $active ? 'is-current' : '' ?>">
        <span class="v2-sel bg-sidebar-primary absolute top-0 left-0 z-0 h-full w-full rounded-md opacity-0" data-sel="<?= $active ? '1' : '0' ?>" aria-hidden="true"></span>
        <svg class="z-1 size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><?= $path ?></svg>
        <span class="z-1 truncate"><?= h($label) ?></span>
      </a>
      <?php endforeach; ?>
    </div>

    <div class="border-sidebar-border mt-auto flex flex-col gap-2 border-t pt-2">
      <?php [$fKey, $fHref, $fActive, $fLabel, $fPath] = $navFooter; ?>
      <a href="<?= h($fHref) ?>"
         class="hover:bg-sidebar-accent relative flex h-10 items-center gap-2 overflow-hidden rounded-md p-2 text-sm transition-colors <?= $fActive ? 'is-current' : '' ?>">
        <span class="v2-sel bg-sidebar-primary absolute top-0 left-0 z-0 h-full w-full rounded-md opacity-0" data-sel="<?= $fActive ? '1' : '0' ?>" aria-hidden="true"></span>
        <svg class="z-1 size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><?= $fPath ?></svg>
        <span class="z-1 flex w-full items-center justify-between">
          <span><?= h($fLabel) ?></span>
          <span class="text-muted-foreground text-xs">v2.0.5</span>
        </span>
      </a>
      <a href="<?= h(nova_url('/')) ?>" class="hover:bg-sidebar-accent text-muted-foreground flex h-10 items-center gap-2 rounded-md p-2 text-sm transition-colors">
        <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        <?= h(t('v2.backOld')) ?>
      </a>
    </div>
  </div>
</div>

<!-- 移动端“最近搜索”下拉（body 级 fixed，避开顶栏 overflow-hidden 裁剪，对应原版 Popover portal） -->
<div id="v2-mhist" hidden class="bg-popover border-border fixed z-50 rounded-lg border p-1 shadow-md"
     style="left:88px;right:16px;top:56px">
  <p class="text-muted-foreground px-3 py-2 text-xs font-medium"><?= h(t('v2.recentSearch')) ?></p>
  <div id="v2-mhist-list"></div>
</div>

<button type="button" id="v2-totop" aria-label="Top"
        class="bg-card border-border fixed right-5 bottom-5 z-40 hidden size-9 place-items-center rounded-full border shadow-md transition-all hover:-translate-y-0.5">
  <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 19V6M5.5 12.5 12 6l6.5 6.5"/></svg>
</button>

<script src="<?= h(nova_url('assets/v2/embla.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<script src="<?= h(nova_url('assets/v2/embla-autoplay.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<script src="<?= h(nova_url('assets/v2.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<?php if ($view === 'v2_watch'): ?>
<script src="<?= h(nova_url('assets/player.js')) ?>?v=<?= h(NOVA_ASSET_VER) ?>"></script>
<?php endif; ?>
</body>
</html>
