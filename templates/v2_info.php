<?php
/**
 * 灰度详情页 —— 结构照抄 OuonnkiTV 的 DetailHeroSection / DetailTabNav /
 * DetailOverviewTab / DetailPlaylistTab / DetailCastTab。
 * Tab 指示条的位置动画由 v2.js 用弹簧曲线驱动（对应它的 layoutId + spring 420/38/0.35）。
 */
$d        = $data;
$isSeries = !empty($d['isSeries']);
$eps      = $d['episodes'] ?? [];
$cast     = $d['cast'] ?? [];
// 演员头像存的是不带斜杠的相对路径，这里补成站内绝对地址（否则详情页多级路径下 404）
foreach ($cast as &$castMember) {
    $castMember['img'] = nova_v2_media((string) ($castMember['img'] ?? ''));
}
unset($castMember);
$related  = $d['related'] ?? [];
$genres   = $d['genres'] ?? [];
$epCount  = $isSeries ? count($eps) : 0;
?>
<div class="flex flex-col gap-6">

  <!-- ============================ DetailHeroSection ============================ -->
  <section class="relative overflow-hidden rounded-lg">
    <?php if (($d['backdrop'] ?? '') !== ''): ?>
    <img src="<?= h($d['backdrop']) ?>" alt="<?= h($d['title']) ?>" class="absolute inset-0 h-full w-full object-cover" />
    <?php else: ?>
    <div class="absolute inset-0 bg-gradient-to-br from-zinc-800 to-zinc-950"></div>
    <?php endif; ?>

    <div class="absolute inset-0 bg-gradient-to-r from-black/90 via-black/65 via-50% to-black/20"></div>
    <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent"></div>

    <a href="<?= h(nova_url('v2')) ?>"
       class="absolute top-4 left-4 z-20 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-sm text-white/90 transition-colors hover:text-white sm:h-9 sm:px-3">
      <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      <?= h(t('watch.back')) ?>
    </a>

    <div class="relative z-10 flex min-h-[420px] flex-col justify-end gap-5 p-4 sm:min-h-[460px] sm:p-5 md:min-h-[620px] md:gap-6 md:p-8 lg:flex-row lg:items-end lg:justify-between">

      <div class="flex flex-col gap-4 md:max-w-2xl">
        <div class="space-y-3">
          <h1 class="text-3xl leading-tight font-bold text-white md:text-5xl"><?= h($d['title']) ?></h1>
        </div>

        <!-- 徽标 · 移动端 -->
        <div class="flex items-center gap-1.5 overflow-hidden text-xs md:hidden">
          <span class="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-white/20 px-2 text-[10px] leading-none text-white">
            <?= $isSeries ? h(t('card.series')) : h(t('card.film')) ?>
          </span>
          <?php if (!empty($d['year'])): ?>
          <span class="inline-flex h-6 shrink-0 items-center rounded-md bg-white/20 px-2 text-[10px] leading-none text-white"><?= h((string) $d['year']) ?></span>
          <?php endif; ?>
          <?php if (($d['rating'] ?? '') !== ''): ?>
          <span class="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-white/20 px-2 text-[10px] leading-none text-white">
            <svg class="size-3 fill-current text-amber-300" viewBox="0 0 24 24"><path d="m12 2 3 6.9 7.5.6-5.7 5 1.7 7.3L12 17.8 5.5 21.8l1.7-7.3-5.7-5L9 8.9Z"/></svg>
            <?= h(number_format((float) $d['rating'], 1)) ?>
          </span>
          <?php endif; ?>
        </div>

        <!-- 徽标 · 桌面端 -->
        <div class="hidden flex-wrap items-center gap-2 text-sm md:flex">
          <span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white transition-colors hover:bg-white/30">
            <?= $isSeries ? h(t('card.series')) : h(t('card.film')) ?>
          </span>
          <?php if (!empty($d['year'])): ?>
          <span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white transition-colors hover:bg-white/30"><?= h((string) $d['year']) ?></span>
          <?php endif; ?>
          <?php if (($d['rating'] ?? '') !== ''): ?>
          <span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white transition-colors hover:bg-white/30">
            <svg class="size-3.5 fill-current text-amber-300" viewBox="0 0 24 24"><path d="m12 2 3 6.9 7.5.6-5.7 5 1.7 7.3L12 17.8 5.5 21.8l1.7-7.3-5.7-5L9 8.9Z"/></svg>
            <?= h(number_format((float) $d['rating'], 1)) ?>
          </span>
          <?php endif; ?>
          <?php if (($d['res'] ?? '') !== ''): ?>
          <span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white transition-colors hover:bg-white/30"><?= h($d['res']) ?></span>
          <?php endif; ?>
          <?php if ($isSeries && $epCount): ?>
          <span class="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/20 px-2.5 text-xs leading-none text-white transition-colors hover:bg-white/30"><?= h(t('home.episodes', ['n' => $epCount])) ?></span>
          <?php endif; ?>
        </div>

        <p class="line-clamp-2 text-sm leading-6 text-white/85 md:line-clamp-4 md:text-base"><?= h($d['overview'] !== '' ? $d['overview'] : '暂无简介') ?></p>

        <div class="flex flex-wrap gap-3">
          <a href="<?= h($d['playUrl']) ?>"
             class="inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold whitespace-nowrap text-black shadow-lg transition-colors hover:bg-white/90">
            <svg class="size-4 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
            <?= h(t('hero.play')) ?>
          </a>
          <?php if ($isSeries && $epCount): ?>
          <button type="button" data-goto-tab="playlist"
                  class="inline-flex h-9 items-center gap-2 rounded-full border border-white/35 bg-white/12 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/20">
            <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M8 3.5 12 6l4-2.5"/></svg>
            <?= h(t('watch.episodes')) ?>
          </button>
          <?php endif; ?>
          <button type="button" data-fav-toggle data-kind="<?= $isSeries ? 'series' : 'video' ?>" data-slug="<?= h((string) ($d['slug'] ?? '')) ?>"
                  aria-pressed="false"
                  class="inline-flex h-9 items-center gap-2 rounded-full border border-white/35 bg-white/12 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/20">
            <svg class="size-4 transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round">
              <path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1l1.7 1.7L12 21.5l7.1-7.1 1.7-1.7a5 5 0 0 0 0-7.1z"/>
            </svg>
            <span data-fav-label><?= h(t('v2.favAdd')) ?></span>
          </button>
        </div>
      </div>

      <div class="hidden w-36 shrink-0 overflow-hidden rounded-lg border border-white/20 shadow-xl lg:block">
        <?php if (($d['poster'] ?? '') !== ''): ?>
        <img src="<?= h($d['poster']) ?>" alt="<?= h($d['title']) ?>" class="h-full w-full object-cover" />
        <?php else: ?>
        <div class="bg-muted text-muted-foreground flex aspect-[2/3] items-center justify-center text-xs">无海报</div>
        <?php endif; ?>
      </div>
    </div>
  </section>

  <!-- ============================== DetailTabNav ============================== -->
  <section class="relative -mt-px px-2 md:flex md:justify-center md:px-0">
    <div class="scrollbar-hide overflow-x-auto md:overflow-visible">
      <div class="relative flex min-w-max items-center gap-4 md:gap-6" id="v2-tablist">
        <button type="button" data-tab="overview" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-foreground"><?= h(t('v2.overview')) ?></span></button>
        <?php if ($isSeries && $epCount): ?>
        <button type="button" data-tab="playlist" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-muted-foreground"><?= h(t('v2.playlist')) ?></span></button>
        <?php endif; ?>
        <?php if ($cast): ?>
        <button type="button" data-tab="cast" class="relative shrink-0 px-1 py-3 text-sm font-medium whitespace-nowrap"><span class="text-muted-foreground"><?= h(t('watch.cast')) ?></span></button>
        <?php endif; ?>
        <div id="v2-tabind" class="bg-primary pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full" style="width:0"></div>
      </div>
    </div>
  </section>

  <!-- ============================== 概览 ============================== -->
  <div data-panel="overview" class="space-y-5">
    <div class="space-y-3">
      <h2 class="text-lg font-semibold"><?= h(t('watch.details')) ?></h2>
      <div class="flex flex-wrap items-center gap-2">
        <?php if ($genres): ?>
          <?php foreach ($genres as $g): ?>
          <span class="border-border text-foreground inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium"><?= h($g) ?></span>
          <?php endforeach; ?>
        <?php endif; ?>
      </div>
    </div>

    <div class="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
      <?php
      $facts = [];
      if (!empty($d['year']))   $facts[] = [t('v2.year'), (string) $d['year']];
      if (($d['rating'] ?? '') !== '') $facts[] = [t('v2.rating'), number_format((float) $d['rating'], 1)];
      if (($d['res'] ?? '') !== '')    $facts[] = [t('v2.resolution'), $d['res']];
      $facts[] = [t('v2.type'), $isSeries ? t('card.series') : t('card.film')];
      if ($isSeries) $facts[] = [t('v2.episodeCount'), (string) $epCount];
      foreach ($facts as [$label, $value]):
      ?>
      <dl class="border-border/40 border-b py-2">
        <dt class="text-muted-foreground text-xs"><?= h($label) ?></dt>
        <dd class="pt-1 text-sm font-medium break-all"><?= h($value) ?></dd>
      </dl>
      <?php endforeach; ?>
    </div>

    <?php if ($related): ?>
    <section class="space-y-3">
      <h2 class="text-lg font-semibold"><?= h(t('v2.related')) ?></h2>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        <?php foreach ($related as $c): ?>
        <a href="<?= h($c['url']) ?>">
          <div class="group cursor-pointer">
            <div class="relative overflow-hidden rounded-lg">
              <div class="v2-poster-ar bg-muted relative w-full">
                <?php if (($c['poster'] ?? '') !== ''): ?>
                <img class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110"
                     src="<?= h($c['poster']) ?>" alt="<?= h($c['title']) ?>" loading="lazy" decoding="async" />
                <?php else: ?>
                <div class="bg-muted flex h-full w-full items-center justify-center"><span class="text-muted-foreground text-sm">No Image</span></div>
                <?php endif; ?>
                <div class="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>
                <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>
                <?php if (!empty($c['year'])): ?>
                <div class="absolute top-1 left-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-white/90 transition-opacity duration-300 group-hover:opacity-0"><?= h((string) $c['year']) ?></div>
                <?php endif; ?>
                <?php if (($c['rating'] ?? '') !== '' && (float) $c['rating'] > 0): ?>
                <div class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-yellow-400 transition-opacity duration-300 group-hover:opacity-0">
                  <span>★</span><span><?= h(number_format((float) $c['rating'], 1)) ?></span>
                </div>
                <?php endif; ?>
              </div>
              <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                <div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
                  <svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
                </div>
              </div>
            </div>
            <div class="mt-2 px-0.5"><p class="text-primary line-clamp-1 text-sm font-medium"><?= h($c['title']) ?></p></div>
          </div>
        </a>
        <?php endforeach; ?>
      </div>
    </section>
    <?php endif; ?>
  </div>

  <!-- ============================== 播放列表 ============================== -->
  <?php if ($isSeries && $epCount): ?>
  <div data-panel="playlist" class="space-y-2" hidden>
    <?php foreach ($eps as $ep): ?>
    <a href="<?= h($ep['playUrl']) ?>"
       class="hover:bg-muted/60 flex items-center gap-3 rounded-lg p-2 transition-colors">
      <div class="border-border/40 bg-muted/30 size-14 shrink-0 overflow-hidden rounded-md border">
        <?php if (($ep['thumb'] ?? '') !== ''): ?>
        <img src="<?= h($ep['thumb']) ?>" alt="" class="h-full w-full object-cover" loading="lazy" />
        <?php endif; ?>
      </div>
      <div class="min-w-0 flex-1 space-y-1">
        <p class="line-clamp-1 text-sm font-semibold">
          <?= h(t('watch.episodeN', ['n' => $ep['n']])) ?><?= $ep['title'] !== '' ? ' · ' . h($ep['title']) : '' ?>
        </p>
        <div class="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          <?php if (!empty($ep['minutes'])): ?>
          <span><?= h(nova_fmt_duration($ep['minutes'] * 60)) ?></span>
          <?php endif; ?>
        </div>
      </div>
      <svg class="text-muted-foreground size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
    </a>
    <?php endforeach; ?>
  </div>
  <?php endif; ?>

  <!-- ============================== 演员 ============================== -->
  <?php if ($cast): ?>
  <div data-panel="cast" class="-mx-1 space-y-4 md:-mx-2" hidden>
    <div class="grid grid-cols-3 gap-4 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
      <?php foreach ($cast as $p): ?>
      <div class="flex flex-col items-center gap-1.5 text-center">
        <div class="border-border/40 bg-muted/30 size-20 overflow-hidden rounded-full border md:size-24">
          <?php if (!empty($p['img'])): ?>
          <img src="<?= h($p['img']) ?>" alt="<?= h($p['name']) ?>" class="size-full object-cover" loading="lazy" />
          <?php else: ?>
          <div class="text-muted-foreground flex size-full items-center justify-center text-[10px]">暂无</div>
          <?php endif; ?>
        </div>
        <div class="space-y-0.5">
          <p class="line-clamp-1 text-sm font-medium"><?= h($p['name']) ?></p>
          <?php if (!empty($p['character'])): ?>
          <p class="text-muted-foreground line-clamp-1 text-xs"><?= h($p['character']) ?></p>
          <?php endif; ?>
        </div>
      </div>
      <?php endforeach; ?>
    </div>
  </div>
  <?php endif; ?>

</div>
