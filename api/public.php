<?php
/** Public JSON endpoints used by the site itself. */

require_once dirname(__DIR__) . '/lib/bootstrap.php';
require_once dirname(__DIR__) . '/lib/library.php';

$action = $_GET['a'] ?? '';

switch ($action) {
    case 'view':
        // Count at most one view per browser per video per hour.
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
            nova_json(['error' => 'method'], 405);
        }
        $id = (int) ($_GET['id'] ?? 0);
        if ($id <= 0) {
            nova_json(['error' => 'id'], 400);
        }
        $cookie = 'nova_v' . $id;
        if (isset($_COOKIE[$cookie])) {
            nova_json(['ok' => true, 'counted' => false]);
        }
        $stmt = nova_db()->prepare("UPDATE videos SET views = views + 1 WHERE id = ? AND status = 'published'");
        $stmt->execute([$id]);
        setcookie($cookie, '1', [
            'expires' => time() + 3600, 'path' => '/',
            'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
            'httponly' => true, 'samesite' => 'Lax',
        ]);
        nova_json(['ok' => true, 'counted' => $stmt->rowCount() > 0]);
        break;

    case 'list':
        nova_json([
            'series' => array_map('nova_card_series', nova_list_series(40)),
            'videos' => array_map('nova_card_video', nova_list_videos(80)),
        ]);
        break;

    case 'search':
        $q = trim((string) ($_GET['q'] ?? ''));
        if ($q === '') {
            nova_json(['results' => []]);
        }
        $like = '%' . $q . '%';
        $stmt = nova_db()->prepare(
            "SELECT * FROM videos
              WHERE status = 'published' AND (title_en LIKE ? OR title_native LIKE ?)
              ORDER BY published_at DESC LIMIT 40"
        );
        $stmt->execute([$like, $like]);
        $out = [];
        foreach ($stmt->fetchAll() as $row) {
            $out[] = [
                'slug'  => $row['slug'],
                'title' => nova_field($row, 'title'),
                'url'   => nova_url('info/v/' . $row['slug']),
                'poster'=> $row['poster_wide'] ? nova_url($row['poster_wide']) : '',
            ];
        }
        nova_json(['results' => $out]);
        break;

    default:
        nova_json(['error' => 'unknown action'], 404);
}
