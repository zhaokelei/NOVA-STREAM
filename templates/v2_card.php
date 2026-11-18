<?php
/**
 * 灰度版 · 海报卡（共享 partial）
 *
 * 调用方先 set 好 $c（nova_v2_card_series / nova_v2_card_video 的产物），
 * 需要额外角标（如收藏页的删除按钮）时传 $extraBadge 片段。
 * 结构与样式对齐原版 MediaPosterCard：2:3、hover 放大 + 黑色遮罩 + 白色圆形播放键。
 */
$c = $c ?? [];
$extraBadge = $extraBadge ?? '';
?>
<a href="<?= h($c['url'] ?? '#') ?>" data-title="<?= h(mb_strtolower((string) ($c['title'] ?? ''))) ?>"
   data-fav="<?= h(($c['kind'] ?? '') . ':' . ($c['slug'] ?? '')) ?>">
  <div class="group cursor-pointer">
    <div class="relative overflow-hidden rounded-lg">
      <div class="v2-poster-ar bg-muted relative w-full">
        <?php if (!empty($c['poster'])): ?>
        <img class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110"
             src="<?= h($c['poster']) ?>" alt="<?= h((string) $c['title']) ?>" loading="lazy" decoding="async" />
        <?php else: ?>
        <div class="bg-muted flex h-full w-full items-center justify-center">
          <span class="text-muted-foreground text-sm">No Image</span>
        </div>
        <?php endif; ?>

        <div class="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent transition-opacity duration-300 group-hover:opacity-0"></div>

        <?php if (!empty($c['year'])): ?>
        <div class="absolute top-1 left-1 flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium text-white/90 transition-opacity duration-300 group-hover:opacity-0"><?= h((string) $c['year']) ?></div>
        <?php endif; ?>

        <?php if (($c['rating'] ?? '') !== '' && (float) $c['rating'] > 0): ?>
        <div class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-yellow-400 transition-opacity duration-300 group-hover:opacity-0">
          <span>★</span><span><?= h(number_format((float) $c['rating'], 1)) ?></span>
        </div>
        <?php endif; ?>

        <?php if (($c['kind'] ?? '') === 'series' && !empty($c['count'])): ?>
        <div style="background-color:rgb(250,204,21);color:rgb(120,53,15)"
             class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">
          <?= h(t('home.episodes', ['n' => (int) $c['count']])) ?>
        </div>
        <?php elseif (!empty($c['minutes'])): ?>
        <div style="background-color:rgb(250,204,21);color:rgb(120,53,15)"
             class="absolute top-0 right-0 rounded-tr-lg rounded-bl-md px-2 py-0.5 text-[10px] font-medium shadow-sm transition-opacity duration-300 group-hover:opacity-0">
          <?= h(nova_fmt_duration($c['minutes'] * 60)) ?>
        </div>
        <?php endif; ?>

        <?= $extraBadge ?>
      </div>

      <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
        <div class="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
          <svg class="size-6 fill-current" viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z"/></svg>
        </div>
      </div>
    </div>

    <div class="mt-2 px-1">
      <p class="text-primary line-clamp-1 text-sm font-medium"><?= h((string) ($c['title'] ?? '')) ?></p>
    </div>
  </div>
</a>
