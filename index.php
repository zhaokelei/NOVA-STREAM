<?php
/**
 * NOVA STREAM — front controller.
 *
 * Routes
 *   /                     video site homepage
 *   /guide                standalone welcome / language landing page
 *   /info/s/<slug>        series detail page (metadata, cast, episodes)
 *   /info/v/<slug>        single video detail page
 *   /watch/s/<slug>       series player  (?ep=N)
 *   /watch/v/<slug>       single video player
 *   /spartacus            legacy link -> /info/s/spartacus
 *   /admin                library admin (session protected)
 *   /api/*.php            JSON endpoints (real files, served directly)
 */

require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/library.php';
require_once __DIR__ . '/lib/v2.php';

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = '/' . trim(preg_replace('#/+#', '/', $path), '/');

$view = '404';
$data = ['path' => $path];

/** Remember that a visitor has already seen the welcome page. */
function nova_mark_seen(): void
{
    if (headers_sent() || isset($_COOKIE['nova_seen'])) {
        return;
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    setcookie('nova_seen', '1', [
        'expires' => time() + 31536000, 'path' => '/',
        'secure' => $https, 'httponly' => true, 'samesite' => 'Lax',
    ]);
}

// First-time visitors get the guide; ?home=1 (or the cookie) goes straight in.
if ($path === '/' && !isset($_COOKIE['nova_seen']) && !isset($_GET['home'])) {
    nova_mark_seen();
    nova_redirect(nova_url('guide'), 302);
}
if (isset($_GET['home'])) {
    nova_mark_seen();
}

if ($path === '/') {
    $series = nova_list_series(24);
    $videos = nova_list_videos(60);
    $all = array_merge(
        array_map('nova_card_series', $series),
        array_map('nova_card_video', $videos)
    );

    // Hero: admin-starred "featured" items make the carousel (max 6);
    // fall back to the most recent published thing, series first.
    $featuredList = array_values(array_filter($all, static fn ($c) => !empty($c['featured'])));
    $featuredList = array_slice($featuredList, 0, 6);
    $featured = null;
    if ($featuredList) {
        $featured = $featuredList[0];
    } elseif ($series) {
        $featured = nova_card_series($series[0]);
        $featured['kind'] = 'series';
        $featured['hasSeries'] = true;
    } elseif ($videos) {
        $featured = nova_card_video($videos[0]);
    }

    $view = 'home';
    $data += [
        'series'   => array_map('nova_card_series', $series),
        'videos'   => array_map('nova_card_video', $videos),
        'all'      => $all,
        'featured' => $featured,
        'featuredList' => $featuredList,
    ];
} elseif ($path === '/guide' || $path === '/welcome') {
    $series = nova_list_series(1);
    $view = 'guide';
    $data += [
        'hero'     => $series ? nova_card_series($series[0]) : null,
        'spartacus'=> nova_get_series('spartacus'),
    ];
} elseif (preg_match('#^/watch/s/([a-z0-9\-]+)$#', $path, $m)) {
    $series = nova_get_series($m[1]);
    if (!$series) {
        http_response_code(404);
        $view = '404';
    } else {
        // A published series with no episodes yet still gets a detail page
        // (title, synopsis) instead of a 404 — the admin "Preview" link needs it.
        $episodes = nova_series_episodes((int) $series['id']);
        $startEp = isset($_GET['ep']) ? (int) $_GET['ep'] : (int) ($episodes[0]['episode_no'] ?? 1);
        $view = 'watch';
        $data += [
            'mode'     => 'series',
            'series'   => $series,
            'title'    => nova_field($series, 'title'),
            'overview' => nova_field($series, 'overview'),
            'episodes' => array_map(
                static fn($v, $i) => nova_episode_payload($v, $i + 1),
                $episodes,
                array_keys($episodes)
            ),
            'startEp'  => $startEp,
        ];
    }
} elseif (preg_match('#^/watch/v/([a-z0-9\-]+)$#', $path, $m)) {
    $video = nova_get_video($m[1]);
    if (!$video) {
        http_response_code(404);
        $view = '404';
    } else {
        $view = 'watch';
        $data += [
            'mode'     => 'video',
            'video'    => $video,
            'title'    => nova_field($video, 'title'),
            'overview' => nova_field($video, 'overview'),
            'episodes' => [nova_episode_payload($video, 1)],
            'startEp'  => 1,
        ];
    }
} elseif (preg_match('#^/info/s/([a-z0-9\-]+)$#', $path, $m)) {
    // Detail page (kyoo style): metadata, cast, episodes → player on click.
    $series = nova_get_series($m[1]);
    if (!$series) {
        http_response_code(404);
        $view = '404';
    } else {
        $episodes = nova_series_episodes((int) $series['id']);
        $view = 'info';
        $data += [
            'mode'     => 'series',
            'row'      => $series,
            'title'    => nova_field($series, 'title'),
            'overview' => nova_field($series, 'overview'),
            'episodes' => array_map(
                static fn($v, $i) => nova_episode_payload($v, $i + 1),
                $episodes,
                array_keys($episodes)
            ),
            'playUrl'  => nova_url('watch/s/' . $series['slug']),
        ];
    }
} elseif (preg_match('#^/info/v/([a-z0-9\-]+)$#', $path, $m)) {
    $video = nova_get_video($m[1]);
    if (!$video) {
        http_response_code(404);
        $view = '404';
    } else {
        $view = 'info';
        $data += [
            'mode'     => 'video',
            'row'      => $video,
            'title'    => nova_field($video, 'title'),
            'overview' => nova_field($video, 'overview'),
            'episodes' => [nova_episode_payload($video, 1)],
            'playUrl'  => nova_url('watch/v/' . $video['slug']),
        ];
    }
} elseif ($path === '/v2') {
    // ---------------------------------------------------------------------
    // 灰度版（V2）：独立的布局试验，原有 / 、/info 、/watch 一律不动。
    // 播放按钮仍然跳到 /watch/…，播放器逻辑没有任何改动。
    // ---------------------------------------------------------------------
    header('X-Robots-Tag: noindex');
    $view = 'v2_home';
    $data += nova_v2_home_data();
} elseif ($path === '/v2/list') {
    header('X-Robots-Tag: noindex');
    $view = 'v2_list';
    $data += nova_v2_list_data((string) ($_GET['type'] ?? ''), (string) ($_GET['sort'] ?? 'latest'));
} elseif ($path === '/v2/search') {
    header('X-Robots-Tag: noindex');
    $view = 'v2_search';
    $data += nova_v2_search_data((string) ($_GET['q'] ?? ''), (string) ($_GET['type'] ?? ''));
} elseif ($path === '/v2/favorites') {
    header('X-Robots-Tag: noindex');
    $view = 'v2_favorites';
    $data += ['mode' => 'favorites', 'cards' => nova_v2_all_cards()];
} elseif ($path === '/v2/history') {
    header('X-Robots-Tag: noindex');
    $view = 'v2_history';
    $data += ['mode' => 'history'];
} elseif ($path === '/v2/settings') {
    header('X-Robots-Tag: noindex');
    $view = 'v2_settings';
    $data += ['mode' => 'settings'];
} elseif (preg_match('#^/v2/watch/([sv])/([a-z0-9\-]+)$#', $path, $m)) {
    $isSeries = $m[1] === 's';
    $row = $isSeries ? nova_get_series($m[2]) : nova_get_video($m[2]);
    if (!$row) {
        http_response_code(404);
        $view = '404';
    } else {
        $episodes = $isSeries ? nova_series_episodes((int) $row['id']) : [$row];
        $startEp  = isset($_GET['ep']) ? (int) $_GET['ep'] : (int) ($episodes[0]['episode_no'] ?? 1);
        $view = 'v2_watch';
        $data += [
            'mode'     => $isSeries ? 'series' : 'video',
            'series'   => $row,
            'video'    => $row,
            'title'    => nova_field($row, 'title'),
            'overview' => nova_field($row, 'overview'),
            'episodes' => array_map(
                static fn($v, $i) => nova_episode_payload($v, $i + 1),
                $episodes,
                array_keys($episodes)
            ),
            'startEp'  => $startEp,
        ];
    }
} elseif (preg_match('#^/v2/info/s/([a-z0-9\-]+)$#', $path, $m)) {
    header('X-Robots-Tag: noindex');
    $series = nova_get_series($m[1]);
    if (!$series) {
        http_response_code(404);
        $view = '404';
    } else {
        $view = 'v2_info';
        $data += nova_v2_detail_data('series', $series);
    }
} elseif (preg_match('#^/v2/info/v/([a-z0-9\-]+)$#', $path, $m)) {
    header('X-Robots-Tag: noindex');
    $video = nova_get_video($m[1]);
    if (!$video) {
        http_response_code(404);
        $view = '404';
    } else {
        $view = 'v2_info';
        $data += nova_v2_detail_data('video', $video);
    }
} elseif ($path === '/spartacus') {
    nova_redirect(nova_url('info/s/spartacus'), 302);
} elseif ($path === '/admin') {
    header('Cache-Control: no-store');
    $view = 'admin';
    $data += ['admin' => nova_current_admin()];
} else {
    http_response_code(404);
    $view = '404';
}

if ($view !== 'admin') {
    header('Content-Type: text/html; charset=utf-8');
}

// 灰度版自带完整 HTML 外壳（独立 CSS/JS），不走共享的 head/foot。
if (strpos($view, 'v2_') === 0) {
    require NOVA_TPL . '/v2_head.php';
    require NOVA_TPL . '/' . $view . '.php';
    require NOVA_TPL . '/v2_foot.php';
    exit;
}

require NOVA_TPL . '/head.php';
require NOVA_TPL . '/' . $view . '.php';
require NOVA_TPL . '/foot.php';
