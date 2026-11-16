<?php
/** Shared <head>, shell header and JSON bootstrap. */
$lang  = nova_lang();
$meta  = nova_langs()[$lang];
$lname = $meta['native'];
$siteTitle = nova_site_title();
$siteIcon  = nova_site_icon();

switch ($view) {
    case 'home':
        $pageTitle = $siteTitle . ' — ' . nova_site_tagline();
        $pageDesc  = nova_site_tagline();
        break;
    case 'guide':
        $pageTitle = t('guide.title') . ' — ' . $siteTitle;
        $pageDesc  = t('guide.sub');
        break;
    case 'watch':
    case 'info':
        $pageTitle = ($data['title'] ?? $siteTitle) . ' — ' . $siteTitle;
        $pageDesc  = (string) ($data['overview'] ?? '');
        break;
    case 'admin':
        $pageTitle = t('admin.title') . ' — ' . $siteTitle;
        $pageDesc  = '';
        break;
    default:
        $pageTitle = t('err.notfound') . ' — ' . $siteTitle;
        $pageDesc  = t('err.notfoundSub');
}
$pageDesc = mb_substr(trim(preg_replace('/\s+/u', ' ', $pageDesc)), 0, 180);

$boot = [
    'base'   => NOVA_BASE,
    'lang'   => $lang,
    'art'    => $meta['art'],
    'artLang'=> nova_art_lang(),
    'art18n' => nova_art_i18n(),
    'view'   => $view,
    'subNames' => array_map(static fn($m) => $m['native'], nova_langs()),
    'i18n'   => nova_i18n_payload(),
];
$bootJson = json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
?>
<!DOCTYPE html>
<html lang="<?= h($meta['html']) ?>">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#080b13" />
<meta name="color-scheme" content="dark" />
<title><?= h($pageTitle) ?></title>
<meta name="description" content="<?= h($pageDesc) ?>" />
<meta property="og:type" content="video.other" />
<meta property="og:title" content="<?= h($pageTitle) ?>" />
<meta property="og:description" content="<?= h($pageDesc) ?>" />
<meta property="og:site_name" content="<?= h($siteTitle) ?>" />
<?php if (!empty($data['featured']['poster']) || !empty($data['episodes'][0]['wide'])): ?>
<meta property="og:image" content="<?= h($data['featured']['poster'] ?? $data['episodes'][0]['wide']) ?>" />
<?php endif; ?>
<?php if (nova_site_accent() !== '#ff4757'): ?>
<style>:root { --accent: <?= h(nova_site_accent()) ?>; }</style>
<?php endif; ?>
<link rel="stylesheet" href="<?= h(nova_url('assets/app.css')) ?>?v=<?= h(NOVA_ASSET_VER) ?>" />
<link rel="icon" href="<?= h($siteIcon !== '' ? $siteIcon : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%23ff4757'/%3E%3Cpath d='M25 18 L48 32 L25 46 Z' fill='%23fff'/%3E%3C/svg%3E") ?>" />
<script>window.NOVA = <?= $bootJson ?>;</script>
</head>
<body class="view-<?= h($view) ?>">

<a class="skip-link" href="#main"><?= h(t('nav.home')) ?></a>

<?php if ($view !== 'admin'): ?>
<header class="site-head">
  <div class="wrap nav">
    <a class="brand" href="<?= h(nova_url('/')) ?>" aria-label="<?= h($siteTitle) ?>">
      <span class="brand-mark" aria-hidden="true">
        <?php if ($siteIcon !== ''): ?>
        <img src="<?= h($siteIcon) ?>" alt="" />
        <?php else: ?>
        <svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>
        <?php endif; ?>
      </span>
      <?php $bw = preg_split('/\s+/u', trim($siteTitle)) ?: [$siteTitle]; ?>
      <span class="brand-name"><?= h((string) array_shift($bw)) ?><?= $bw ? '<span>' . h(implode(' ', $bw)) . '</span>' : '' ?></span>
    </a>

    <nav class="nav-links" aria-label="Main">
      <a href="<?= h(nova_url('/')) ?>"<?= $view === 'home' ? ' class="active" aria-current="page"' : '' ?>><?= h(t('nav.home')) ?></a>
      <a href="<?= h(nova_url('guide')) ?>"<?= $view === 'guide' ? ' class="active" aria-current="page"' : '' ?>><?= h(t('nav.guide')) ?></a>
      <?php if ($view === 'watch'): ?>
      <a href="<?= h(nova_url('/')) ?>#library"><?= h(t('watch.back')) ?></a>
      <?php else: ?>
      <a href="<?= h(nova_url('/')) ?>#library"><?= h(t('home.all')) ?></a>
      <?php endif; ?>
    </nav>

    <form class="search nav-search" role="search" action="<?= h(nova_url('/')) ?>" method="get">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5 21 21"/></svg>
      <input type="search" id="search" name="q" placeholder="<?= h(t('nav.searchPh')) ?>" aria-label="<?= h(t('nav.search')) ?>" autocomplete="off" value="<?= h((string) ($_GET['q'] ?? '')) ?>" />
    </form>

    <div class="nav-right">
      <label class="lang-pick">
        <span class="sr-only"><?= h(t('nav.lang')) ?></span>
        <svg class="globe" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7">
          <circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 3 2.6 15 0 18M12 3c-2.6 3-2.6 15 0 18"/>
        </svg>
        <select data-lang-switch aria-label="<?= h(t('nav.lang')) ?>">
          <?php foreach (nova_langs() as $code => $m): ?>
          <option value="<?= h($code) ?>"<?= $code === $lang ? ' selected' : '' ?>><?= h($m['native']) ?></option>
          <?php endforeach; ?>
        </select>
      </label>
      <a class="btn-ghost" href="<?= h(nova_url('admin')) ?>"><?= h(t('nav.admin')) ?></a>
    </div>
  </div>
</header>
<?php endif; ?>

<main id="main">
