<?php
/**
 * 灰度首页 —— 结构照抄 OuonnkiTV 的 HomeView / FeaturedCarousel / MediaCarousel / MediaPosterCard。
 * 轮播用 embla（与它同款库），hero 文案的入场用它的 translate-y-4 → 0 + 位移延迟序列。
 */
$hero  = $data['hero'] ?? [];
$rails = $data['rails'] ?? [];
$total = (int) ($data['total'] ?? 0);
?>
<div class="flex flex-col gap-6">

<?php if ($hero): ?>
<!-- ============================ FeaturedCarousel ============================ -->
<div>
  <div class="relative h-fit rounded-lg" data-carousel="hero">
    <div class="overflow-hidden">
      <div class="flex">
        <?php foreach ($hero as $i => $s): [$active] = [$i === 0]; ?>
        <div class="h-fit shrink-0 grow-0 basis-full rounded-lg pl-0" data-slide="<?= $i ?>">
          <div class="v2-hero-ar bg-muted relative overflow-hidden rounded-lg">
            <img class="absolute inset-0 h-full w-full rounded-lg object-cover object-center md:object-top-right"
                 src="<?= h($s['backdrop']) ?>" alt="<?= h($s['title']) ?>" <?= $i ? 'loading="lazy"' : '' ?> decoding="async" />

            <!-- 遮罩层 · 移动/平板：自下而上 -->
            <div class="absolute inset-0 flex min-h-0 flex-col justify-end rounded-lg bg-gradient-to-t from-black/90 via-black/50 via-60% to-transparent px-6 pt-4 pb-6 transition-opacity duration-500 ease-out md:px-8 md:pb-8 lg:hidden <?= $active ? 'opacity-100' : 'opacity-0' ?>"
                 data-copy-mobile="<?= $i ?>">
              <div class="mb-3 flex shrink-0 items-end transition-all delay-100 duration-500 ease-out md:mb-4 <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <h2 class="text-xl font-bold text-white md:text-2xl"><?= h($s['title']) ?></h2>
              </div>
              <?php if ($s['overview'] !== ''): ?>
              <p class="mb-2 line-clamp-2 min-h-0 shrink text-xs text-white/80 transition-all delay-150 duration-500 ease-out md:mb-4 md:line-clamp-3 md:max-w-md md:text-sm <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <?= h($s['overview']) ?>
              </p>
              <?php endif; ?>
              <div class="shrink-0 transition-all delay-200 duration-500 ease-out <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <div class="flex items-center gap-2">
                  <a href="<?= h($s['playUrl']) ?>"
                     class="inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-[#E50914] px-2.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#ca0812]">
                    <svg class="size-3.5 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
                    <?= h(t('hero.play')) ?>
                  </a>
                  <a href="<?= h($s['url']) ?>"
                     class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-white/30 px-2.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/40">
                    <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
                    <?= h(t('hero.info')) ?>
                  </a>
                </div>
              </div>
            </div>

            <!-- 遮罩层 · 桌面：从左到右（Netflix 式） -->
            <div class="absolute inset-0 hidden flex-col justify-end rounded-lg bg-gradient-to-r from-black/90 via-black/50 via-40% to-transparent px-16 pt-25 pb-16 transition-opacity duration-500 ease-out lg:flex <?= $active ? 'opacity-100' : 'opacity-0' ?>"
                 data-copy-desktop="<?= $i ?>">
              <div class="mb-8 flex h-35 items-end transition-all delay-100 duration-500 ease-out <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <h2 class="text-2xl font-bold text-white md:text-4xl lg:text-5xl"><?= h($s['title']) ?></h2>
              </div>
              <?php if ($s['overview'] !== ''): ?>
              <p class="mb-5 line-clamp-3 max-w-xl text-[0.7rem] text-white/80 transition-all delay-150 duration-500 ease-out md:max-w-2xl md:text-base <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <?= h($s['overview']) ?>
              </p>
              <?php endif; ?>
              <div class="flex flex-wrap gap-3 transition-all delay-200 duration-500 ease-out <?= $active ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0' ?>">
                <a href="<?= h($s['playUrl']) ?>"
                   class="inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold whitespace-nowrap text-black transition-colors hover:bg-white/90">
                  <svg class="size-4 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
                  <?= h(t('hero.play')) ?>
                </a>
                <a href="<?= h($s['url']) ?>"
                   class="inline-flex h-9 items-center gap-2 rounded-full bg-white/30 px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/40">
                  <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
                  <?= h(t('hero.info')) ?>
                </a>
              </div>
            </div>
          </div>
        </div>
        <?php endforeach; ?>
      </div>
    </div>
  </div>
</div>
<?php endif; ?>

<!-- ============================ 继续观看 ============================ -->
<div class="group/carousel" id="v2-continue" hidden>
  <div class="px-1">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-primary text-xl font-semibold"><?= h(t('home.continue')) ?></h2>
      <button type="button" data-v2-clear
              class="text-muted-foreground hover:text-foreground text-xs transition-colors"><?= h(t('home.clear')) ?></button>
    </div>
  </div>
  <div class="pt-2">
    <div class="relative" data-carousel="continue">
      <div class="overflow-hidden">
        <div class="flex -ml-4" id="v2-continue-track"></div>
      </div>
    </div>
  </div>
</div>

<!-- ============================ 海报行 ============================ -->
<?php if (!$rails): ?>
<div class="px-1 py-16 text-center">
  <p class="text-muted-foreground text-sm"><?= h(t('home.empty')) ?></p>
  <a href="<?= h(nova_url('admin')) ?>"
     class="bg-primary text-primary-foreground mt-4 inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold"><?= h(t('nav.admin')) ?></a>
</div>
<?php endif; ?>

<?php
$railLinks = [
    'latest' => nova_url('v2/list') . '?sort=latest',
    'series' => nova_url('v2/list') . '?type=series',
    'films'  => nova_url('v2/list') . '?type=video',
    'top'    => nova_url('v2/list') . '?sort=views',
    'rated'  => nova_url('v2/list') . '?sort=rating',
];
?>
<?php foreach ($rails as $rail): ?>
<div class="group/carousel" id="rail-<?= h($rail['key']) ?>">
  <div class="px-1">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-primary text-xl font-semibold"><?= h($rail['title']) ?></h2>
      <a href="<?= h($railLinks[$rail['key']] ?? nova_url('v2/list')) ?>"
         class="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs transition-colors">
        <?= h(t('v2.watchAll')) ?>
        <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>
      </a>
    </div>
  </div>
  <div class="pt-2">
    <div class="relative" data-carousel="rail">
      <div class="overflow-hidden">
        <div class="flex -ml-4">
          <?php foreach ($rail['items'] as $c): ?>
          <div class="h-fit min-w-0 shrink-0 grow-0 basis-1/3 pl-4 md:basis-1/4 lg:basis-1/6">
            <a href="<?= h($c['url']) ?>" data-title="<?= h(mb_strtolower($c['title'])) ?>">
              <div class="group cursor-pointer">
                <div class="relative overflow-hidden rounded-lg">
                  <div class="v2-poster-ar bg-muted relative w-full">
                    <?php if ($c['poster'] !== ''): ?>
                    <img class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110"
                         src="<?= h($c['poster']) ?>" alt="<?= h($c['title']) ?>" loading="lazy" decoding="async" />
                    <?php else: ?>
                    <div class="bg-muted flex h-full w-full items-center justify-center">
                      <span class="text-muted-foreground text-sm">No Image</span>
                    </div>
                    <?php endif; ?>

                    <div class="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>
                    <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>

                    <?php if ($c['year']): ?>
                    <div class="absolute top-1 left-1 flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium text-white/90 transition-opacity duration-300 group-hover:opacity-0"><?= h((string) $c['year']) ?></div>
                    <?php endif; ?>

                    <?php if ($c['rating'] !== '' && (float) $c['rating'] > 0): ?>
                    <div class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-yellow-400 transition-opacity duration-300 group-hover:opacity-0">
                      <span>★</span><span><?= h(number_format((float) $c['rating'], 1)) ?></span>
                    </div>
                    <?php endif; ?>

                    <?php if ($c['kind'] === 'series' && $c['count']): ?>
                    <div style="background-color:rgb(250,204,21);color:rgb(120,53,15)"
                         class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">
                      <?= h(t('home.episodes', ['n' => $c['count']])) ?>
                    </div>
                    <?php elseif ($c['minutes']): ?>
                    <div style="background-color:rgb(250,204,21);color:rgb(120,53,15)"
                         class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">
                      <?= h(nova_fmt_duration($c['minutes'] * 60)) ?>
                    </div>
                    <?php endif; ?>
                  </div>

                  <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                    <div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
                      <svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
                    </div>
                  </div>
                </div>

                <div class="mt-2 px-0.5">
                  <p class="text-primary line-clamp-1 text-sm font-medium"><?= h($c['title']) ?></p>
                </div>
              </div>
            </a>
          </div>
          <?php endforeach; ?>
        </div>
      </div>
    </div>
  </div>
</div>
<?php endforeach; ?>

</div>
