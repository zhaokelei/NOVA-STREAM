<?php
/**
 * Admin JSON API. Every action except login/logout requires a valid session
 * cookie plus the X-NOVA-CSRF header that the admin UI keeps in memory.
 */

require_once dirname(__DIR__) . '/lib/bootstrap.php';
require_once dirname(__DIR__) . '/lib/library.php';
require_once dirname(__DIR__) . '/lib/tmdb.php';
require_once dirname(__DIR__) . '/lib/scraper.php';

$action = (string) ($_GET['a'] ?? '');

/* ---------------------------------------------------------------- login -- */
if ($action === 'login') {
    $in = nova_post_json();
    $user = trim((string) ($in['username'] ?? ''));
    $pass = (string) ($in['password'] ?? '');
    if ($user === '' || $pass === '') {
        nova_json(['error' => 'empty'], 400);
    }
    // Cheap brute-force brake: 400 ms per failed attempt.
    $ok = nova_login($user, $pass);
    if (!$ok) {
        usleep(400000);
        nova_json(['error' => 'bad'], 401);
    }
    nova_json(['ok' => true, 'user' => $ok['username'], 'csrf' => $ok['csrf']]);
}

if ($action === 'logout') {
    nova_logout();
    nova_json(['ok' => true]);
}

if ($action === 'ping') {
    $a = nova_current_admin();
    nova_json(['ok' => (bool) $a]);
}

$admin = nova_require_admin();

/* -------------------------------------------------------------- helpers -- */
function nova_chunk_dir(): string
{
    $dir = NOVA_DATA . '/chunks';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

function nova_safe_id(string $id): bool
{
    return (bool) preg_match('/^[a-f0-9]{12,40}$/', $id);
}

function nova_admin_video(array $r): array
{
    return [
        'id'         => (int) $r['id'],
        'slug'       => $r['slug'],
        'title'      => $r['title_en'],
        'titleNative'=> (string) $r['title_native'],
        'overview'   => (string) $r['overview_en'],
        'seriesId'   => $r['series_id'] !== null ? (int) $r['series_id'] : 0,
        'seriesName' => (string) ($r['series_name'] ?? ''),
        'episodeNo'  => $r['episode_no'] !== null ? (int) $r['episode_no'] : 0,
        'poster'     => $r['poster_wide'] ? nova_url($r['poster_wide']) : ($r['poster'] ? nova_url($r['poster']) : ''),
        'status'     => $r['status'],
        'progress'   => (int) $r['progress'],
        'duration'   => $r['duration'] ? (float) $r['duration'] : 0,
        'width'      => (int) $r['width'],
        'height'     => (int) $r['height'],
        'codec'      => (string) $r['codec'],
        'kbps'       => (int) $r['kbps'],
        'size'       => (int) $r['size_bytes'],
        'views'      => (int) $r['views'],
        'error'      => (string) $r['error'],
        'featured'   => (int) ($r['featured'] ?? 0),
        'createdAt'  => (int) $r['created_at'],
        'hasHls'     => (bool) $r['hls_path'],
        'watchUrl'   => nova_url('watch/v/' . $r['slug']),
        'tmdbId'     => $r['tmdb_id'] !== null ? (int) $r['tmdb_id'] : 0,
        'tmdbType'   => (string) ($r['tmdb_type'] ?? ''),
        'year'       => $r['year'] !== null ? (int) $r['year'] : 0,
        'rating'     => (string) ($r['rating'] ?? ''),
    ];
}

/** Best-effort 16:9 crop + resize lives in bootstrap (`nova_derived_images`). */

/** Videos currently queued for / running through the transcode worker. */
function nova_admin_queue(): array
{
    $rows = nova_db()->query(
        "SELECT id, slug, title_en, status, progress, error, created_at
           FROM videos WHERE status IN ('processing','queued')
          ORDER BY id ASC"
    )->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $prog = nova_job_progress((int) $r['id']);
        $out[] = [
            'id'      => (int) $r['id'],
            'title'   => $r['title_en'],
            'state'   => $prog['state'],
            'percent' => (int) $prog['percent'],
            'error'   => (string) ($prog['error'] ?? $r['error']),
        ];
    }
    return $out;
}

/** Remove a video row together with every file it produced. */
function nova_delete_video(int $id): bool
{
    $stmt = nova_db()->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        return false;
    }
    nova_db()->prepare('DELETE FROM videos WHERE id = ?')->execute([$id]);

    $slug = (string) $row['slug'];
    if ($row['src_mp4'] && is_file(NOVA_ROOT . '/' . $row['src_mp4'])) {
        @unlink(NOVA_ROOT . '/' . $row['src_mp4']);
    }
    foreach (glob(NOVA_POSTERS . '/' . $slug . '*') ?: [] as $f) {
        @unlink($f);
    }
    foreach (glob(NOVA_SUBS . '/' . $slug . '.*') ?: [] as $f) {
        @unlink($f);
    }
    $hlsDir = NOVA_HLS . '/' . $slug;
    if (is_dir($hlsDir)) {
        foreach (glob($hlsDir . '/*') ?: [] as $f) {
            @unlink($f);
        }
        @rmdir($hlsDir);
    }
    foreach (glob(nova_job_dir() . '/' . $id . '.*') ?: [] as $f) {
        @unlink($f);
    }
    return true;
}

/* --------------------------------------------------------------- actions -- */
switch ($action) {

    case 'me':
        nova_json([
            'ok' => true,
            'user' => $admin['username'],
            'csrf' => $admin['csrf'],
            'storage' => ['free' => nova_free_bytes(), 'total' => (int) @disk_total_space(NOVA_ROOT)],
        ]);
        break;

    case 'videos':
        $q      = trim((string) ($_GET['q'] ?? ''));
        $status = (string) ($_GET['status'] ?? 'all');
        $sort   = (string) ($_GET['sort'] ?? 'new');
        $page   = max(1, (int) ($_GET['page'] ?? 1));
        $per    = min(60, max(5, (int) ($_GET['per'] ?? 12)));

        $where = ['1 = 1'];
        $args  = [];
        if ($q !== '') {
            $where[] = '(v.title_en LIKE ? OR v.slug LIKE ? OR s.title_en LIKE ?)';
            $like = '%' . $q . '%';
            array_push($args, $like, $like, $like);
        }
        if ($status === 'processing') {
            // "Processing" filter also covers rows still waiting in the queue.
            $where[] = "v.status IN ('processing', 'queued')";
        } elseif (in_array($status, ['published', 'draft', 'failed'], true)) {
            $where[] = 'v.status = ?';
            $args[]  = $status;
        }
        $orders = [
            'new'   => 'v.created_at DESC, v.id DESC',
            'old'   => 'v.created_at ASC, v.id ASC',
            'views' => 'v.views DESC, v.id DESC',
            'title' => 'v.title_en COLLATE NOCASE ASC',
            'size'  => 'v.size_bytes DESC, v.id DESC',
            'dur'   => 'v.duration DESC, v.id DESC',
        ];
        $order = $orders[$sort] ?? $orders['new'];
        $sqlWhere = implode(' AND ', $where);

        $countStmt = nova_db()->prepare(
            'SELECT COUNT(*) FROM videos v LEFT JOIN series s ON s.id = v.series_id WHERE ' . $sqlWhere
        );
        $countStmt->execute($args);
        $total = (int) $countStmt->fetchColumn();

        $offset = ($page - 1) * $per;
        $stmt = nova_db()->prepare(
            'SELECT v.*, s.title_en AS series_name
               FROM videos v LEFT JOIN series s ON s.id = v.series_id
              WHERE ' . $sqlWhere . '
              ORDER BY ' . $order . '
              LIMIT ' . $per . ' OFFSET ' . $offset
        );
        $stmt->execute($args);
        $rows = $stmt->fetchAll();

        // Live transcode progress: the DB column is only a mirror, so pull the
        // real percentage from the worker's .prog file for in-flight rows.
        foreach ($rows as &$r) {
            if (!in_array($r['status'], ['processing', 'queued'], true)) { continue; }
            $p = nova_job_progress((int) $r['id']);
            if (($p['state'] ?? '') !== 'running' && ($p['state'] ?? '') !== 'queued') { continue; }
            $pct = (int) ($p['percent'] ?? 0);
            if ($pct !== (int) $r['progress']) {
                nova_db()->prepare('UPDATE videos SET progress = ? WHERE id = ?')
                    ->execute([$pct, (int) $r['id']]);
                $r['progress'] = $pct;
            }
        }
        unset($r);

        nova_json([
            'videos' => array_map('nova_admin_video', $rows),
            'total'  => $total,
            'page'   => $page,
            'pages'  => max(1, (int) ceil($total / $per)),
            'per'    => $per,
        ]);
        break;

    case 'video_bulk':
        $in  = nova_post_json();
        $ids = array_values(array_filter(array_map('intval', (array) ($in['ids'] ?? [])), static fn($v) => $v > 0));
        $op  = (string) ($in['op'] ?? '');
        if (!$ids) {
            nova_json(['error' => 'no ids'], 400);
        }
        $done = 0;
        $skipped = 0;
        if ($op === 'delete') {
            foreach ($ids as $id) {
                if (nova_delete_video($id)) {
                    $done++;
                }
            }
        } elseif ($op === 'publish' || $op === 'unpublish') {
            $on = $op === 'publish';
            foreach ($ids as $id) {
                $stmt = nova_db()->prepare('SELECT hls_path FROM videos WHERE id = ?');
                $stmt->execute([$id]);
                $hls = $stmt->fetchColumn();
                if ($on && !$hls) {
                    $skipped++;
                    continue;
                }
                nova_db()->prepare(
                    "UPDATE videos SET status = ?, published_at = CASE
                        WHEN ? = 'published' AND published_at IS NULL THEN ? ELSE published_at END
                      WHERE id = ?"
                )->execute([$on ? 'published' : 'draft', $on ? 'published' : 'draft', time(), $id]);
                $done++;
            }
        } else {
            nova_json(['error' => 'unknown op'], 400);
        }
        nova_json(['ok' => true, 'done' => $done, 'skipped' => $skipped]);
        break;

    case 'series_list':
        $rows = nova_db()->query(
            "SELECT s.*,
                    (SELECT COUNT(*) FROM videos v WHERE v.series_id = s.id) AS ep_count,
                    (SELECT COUNT(*) FROM videos v WHERE v.series_id = s.id AND v.status = 'published') AS pub_count
               FROM series s ORDER BY s.sort_order DESC, s.id DESC"
        )->fetchAll();
        nova_json(['series' => array_map(static fn($r) => [
            'id'       => (int) $r['id'],
            'slug'     => $r['slug'],
            'title'    => $r['title_en'],
            'overview' => (string) $r['overview_en'],
            'year'     => (int) $r['year'],
            'rating'   => (string) $r['rating'],
            'genres'   => (string) $r['genres'],
            'poster'   => $r['poster'] ? nova_url($r['poster']) : '',
            'backdrop' => $r['backdrop'] ? nova_url($r['backdrop']) : '',
            'status'   => $r['status'],
            'episodes' => (int) $r['ep_count'],
            'published'=> (int) $r['pub_count'],
            'featured' => (int) ($r['featured'] ?? 0),
            'url'      => nova_url('info/s/' . $r['slug']),
            'tmdbId'   => $r['tmdb_id'] !== null ? (int) $r['tmdb_id'] : 0,
            'tmdbType' => (string) ($r['tmdb_type'] ?? ''),
        ], $rows)]);
        break;

    case 'series_get':
        $id = (int) ($_GET['id'] ?? 0);
        $stmt = nova_db()->prepare('SELECT * FROM series WHERE id = ?');
        $stmt->execute([$id]);
        $r = $stmt->fetch();
        if (!$r) {
            nova_json(['error' => 'not found'], 404);
        }
        nova_json([
            'id'       => (int) $r['id'],
            'slug'     => $r['slug'],
            'title'    => $r['title_en'],
            'overview' => (string) $r['overview_en'],
            'year'     => (int) $r['year'],
            'rating'   => (string) $r['rating'],
            'genres'   => (string) $r['genres'],
            'status'   => $r['status'],
            'tmdbId'   => $r['tmdb_id'] !== null ? (int) $r['tmdb_id'] : 0,
            'tmdbType' => (string) ($r['tmdb_type'] ?? ''),
        ]);
        break;

    case 'series_save':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $title = trim((string) ($in['title'] ?? ''));
        if ($title === '') {
            nova_json(['error' => 'title'], 400);
        }
        $overview = (string) ($in['overview'] ?? '');
        $year     = (int) ($in['year'] ?? 0);
        $rating   = trim((string) ($in['rating'] ?? ''));
        $genres   = trim((string) ($in['genres'] ?? ''));
        $sort     = (int) ($in['sortOrder'] ?? 0);

        $pdo = nova_db();
        if ($id > 0) {
            $pdo->prepare(
                'UPDATE series SET title_en = ?, overview_en = ?, year = ?, rating = ?, genres = ?, sort_order = ?
                  WHERE id = ?'
            )->execute([$title, $overview, $year ?: null, $rating, $genres, $sort, $id]);
        } else {
            $slug = nova_unique_slug('series', nova_slugify($title, 'series'));
            $pdo->prepare(
                'INSERT INTO series (slug, title_en, overview_en, year, rating, genres, status,
                                     sort_order, created_at, published_at)
                 VALUES (?,?,?,?,?,?,\'draft\',?,?,NULL)'
            )->execute([$slug, $title, $overview, $year ?: null, $rating, $genres, $sort, time()]);
            $id = (int) $pdo->lastInsertId();
        }
        nova_json(['ok' => true, 'id' => $id]);
        break;

    case 'series_delete':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $pdo = nova_db();
        $stmt = $pdo->prepare('SELECT slug FROM series WHERE id = ?');
        $stmt->execute([$id]);
        $slug = (string) $stmt->fetchColumn();
        $pdo->prepare('UPDATE videos SET series_id = NULL WHERE series_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM series WHERE id = ?')->execute([$id]);
        if ($slug !== '') {
            foreach (glob(NOVA_POSTERS . '/series-' . $slug . '*') ?: [] as $f) {
                @unlink($f);
            }
        }
        nova_json(['ok' => true]);
        break;

    case 'series_publish':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $on = !empty($in['publish']);
        nova_db()->prepare("UPDATE series SET status = ?, published_at = COALESCE(published_at, ?) WHERE id = ?")
            ->execute([$on ? 'published' : 'draft', time(), $id]);
        nova_json(['ok' => true]);
        break;

    case 'featured_toggle':
        $in = nova_post_json();
        $kind = ($in['kind'] ?? '') === 'series' ? 'series' : 'video';
        $id = (int) ($in['id'] ?? 0);
        $on = !empty($in['featured']);
        if ($id <= 0) {
            nova_json(['error' => 'no id'], 400);
        }
        $table = $kind === 'series' ? 'series' : 'videos'; // whitelisted, not user input
        nova_db()->prepare("UPDATE {$table} SET featured = ? WHERE id = ?")->execute([$on ? 1 : 0, $id]);
        nova_json(['ok' => true, 'featured' => $on ? 1 : 0]);
        break;

    case 'video_update':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $stmt = nova_db()->prepare('SELECT * FROM videos WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        $title = trim((string) ($in['title'] ?? $row['title_en']));
        $overview = (string) ($in['overview'] ?? $row['overview_en']);
        $seriesId = (int) ($in['seriesId'] ?? 0);
        $epNo = (int) ($in['episodeNo'] ?? 0);
        nova_db()->prepare(
            'UPDATE videos SET title_en = ?, overview_en = ?, series_id = ?, episode_no = ? WHERE id = ?'
        )->execute([
            $title !== '' ? $title : $row['title_en'],
            $overview,
            $seriesId > 0 ? $seriesId : null,
            $epNo > 0 ? $epNo : null,
            $id,
        ]);
        nova_json(['ok' => true]);
        break;

    case 'video_publish':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $on = !empty($in['publish']);
        $stmt = nova_db()->prepare('SELECT status, hls_path FROM videos WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        if ($on && !$row['hls_path']) {
            nova_json(['error' => 'not ready'], 409);
        }
        nova_db()->prepare(
            "UPDATE videos SET status = ?, published_at = CASE WHEN ? = 'published' AND published_at IS NULL
                THEN ? ELSE published_at END WHERE id = ?"
        )->execute([$on ? 'published' : 'draft', $on ? 'published' : 'draft', time(), $id]);
        nova_json(['ok' => true]);
        break;

    case 'video_delete':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        if (!nova_delete_video($id)) {
            nova_json(['error' => 'not found'], 404);
        }
        nova_json(['ok' => true]);
        break;

    /* ------------------------------------------------------------ upload */
    case 'upload_init':
        $in = nova_post_json();
        $name = basename((string) ($in['name'] ?? ''));
        $size = (int) ($in['size'] ?? 0);
        $sig = preg_replace('/[^a-f0-9]/', '', strtolower((string) ($in['sig'] ?? '')));
        $ext = strtolower((string) pathinfo($name, PATHINFO_EXTENSION));

        if (!in_array($ext, NOVA_VIDEO_EXT, true)) {
            nova_json(['error' => 'type', 'message' => 'Unsupported file type'], 422);
        }
        if ($size <= 0) {
            nova_json(['error' => 'size'], 422);
        }
        // A transcode roughly duplicates the source; refuse when space is tight.
        if (nova_free_bytes() < $size * 2.2 + NOVA_DISK_RESERVE) {
            nova_json(['error' => 'disk', 'message' => 'Not enough disk space'], 507);
        }

        $id = $sig !== '' ? substr(hash('sha1', $sig . '|' . $size), 0, 24) : bin2hex(random_bytes(12));
        $dir = nova_chunk_dir();
        $metaFile = $dir . '/' . $id . '.json';
        $partFile = $dir . '/' . $id . '.part';
        $received = is_file($partFile) ? (int) filesize($partFile) : 0;

        if (is_file($metaFile)) {
            $meta = json_decode((string) @file_get_contents($metaFile), true) ?: [];
            if ((int) ($meta['size'] ?? 0) !== $size) {
                @unlink($partFile);
                $received = 0;
            }
        }
        if ($received > $size) {
            @unlink($partFile);
            $received = 0;
        }
        @file_put_contents($metaFile, json_encode([
            'name' => $name, 'size' => $size, 'ext' => $ext,
            'received' => $received, 'at' => time(),
        ]));

        nova_json(['ok' => true, 'uploadId' => $id, 'received' => $received, 'chunkMax' => NOVA_CHUNK_MAX]);
        break;

    case 'upload_chunk':
        $id = (string) ($_SERVER['HTTP_X_NOVA_UPLOAD'] ?? '');
        if (!nova_safe_id($id)) {
            nova_json(['error' => 'id'], 400);
        }
        $dir = nova_chunk_dir();
        $metaFile = $dir . '/' . $id . '.json';
        if (!is_file($metaFile)) {
            nova_json(['error' => 'unknown upload'], 404);
        }
        $meta = json_decode((string) @file_get_contents($metaFile), true) ?: [];
        $body = file_get_contents('php://input');
        $len = $body === false ? 0 : strlen($body);
        if ($len === 0) {
            nova_json(['error' => 'empty chunk'], 400);
        }
        if ($len > NOVA_CHUNK_MAX) {
            nova_json(['error' => 'chunk too large'], 413);
        }
        $part = $dir . '/' . $id . '.part';
        $fh = @fopen($part, 'ab');
        if (!$fh) {
            nova_json(['error' => 'write failed'], 500);
        }
        $written = fwrite($fh, $body);
        fclose($fh);
        if ($written === false) {
            nova_json(['error' => 'write failed'], 500);
        }
        $received = (int) filesize($part);
        $meta['received'] = $received;
        @file_put_contents($metaFile, json_encode($meta));
        nova_json(['ok' => true, 'received' => $received, 'total' => (int) $meta['size']]);
        break;

    case 'upload_finish':
        $in = nova_post_json();
        $id = (string) ($in['uploadId'] ?? '');
        if (!nova_safe_id($id)) {
            nova_json(['error' => 'id'], 400);
        }
        $dir = nova_chunk_dir();
        $metaFile = $dir . '/' . $id . '.json';
        $part = $dir . '/' . $id . '.part';
        if (!is_file($metaFile) || !is_file($part)) {
            nova_json(['error' => 'unknown upload'], 404);
        }
        $meta = json_decode((string) @file_get_contents($metaFile), true) ?: [];
        $size = (int) ($meta['size'] ?? 0);
        $got = (int) filesize($part);
        if ($size <= 0 || $got !== $size) {
            nova_json(['error' => 'incomplete', 'received' => $got, 'total' => $size], 409);
        }

        $title = trim((string) ($in['title'] ?? ''));
        if ($title === '') {
            $title = (string) pathinfo($meta['name'] ?? 'video', PATHINFO_FILENAME);
        }
        $ext = (string) ($meta['ext'] ?? 'mp4');
        $slug = nova_unique_slug('videos', nova_slugify($title, 'video'));
        $destRel = 'media/' . $slug . '.' . $ext;
        $destAbs = NOVA_ROOT . '/' . $destRel;
        if (!is_dir(NOVA_MEDIA)) {
            @mkdir(NOVA_MEDIA, 0775, true);
        }
        if (!@rename($part, $destAbs)) {
            nova_json(['error' => 'move failed'], 500);
        }
        @chmod($destAbs, 0644);

        $seriesId = (int) ($in['seriesId'] ?? 0);
        $epNo = (int) ($in['episodeNo'] ?? 0);
        $pdo = nova_db();
        if ($seriesId > 0 && $epNo <= 0) {
            $stmt = $pdo->prepare('SELECT COALESCE(MAX(episode_no), 0) FROM videos WHERE series_id = ?');
            $stmt->execute([$seriesId]);
            $epNo = (int) $stmt->fetchColumn() + 1;
        }

        $pdo->prepare(
            "INSERT INTO videos (slug, series_id, episode_no, title_en, title_native, overview_en,
                                 src_mp4, size_bytes, status, created_at)
             VALUES (?,?,?,?,'',? ,?,?,'processing',?)"
        )->execute([
            $slug,
            $seriesId > 0 ? $seriesId : null,
            $epNo > 0 ? $epNo : null,
            $title,
            (string) ($in['overview'] ?? ''),
            $destRel,
            $got,
            time(),
        ]);
        $videoId = (int) $pdo->lastInsertId();

        @unlink($metaFile);
        nova_spawn_transcode($videoId);

        nova_json(['ok' => true, 'id' => $videoId, 'slug' => $slug]);
        break;

    case 'job':
        $id = (int) ($_GET['id'] ?? 0);
        $stmt = nova_db()->prepare('SELECT id, status, progress, error, duration, width, height, codec, kbps FROM videos WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        $prog = nova_job_progress($id);
        // Mirror the file-based progress into the row so a page reload keeps up.
        if ($prog['state'] === 'running' && (int) $prog['percent'] !== (int) $row['progress']) {
            nova_db()->prepare('UPDATE videos SET progress = ? WHERE id = ?')
                ->execute([(int) $prog['percent'], $id]);
        }
        nova_json([
            'id' => $id,
            'state' => $row['status'],
            'jobState' => $prog['state'],
            'percent' => (int) $prog['percent'],
            'error' => (string) ($prog['error'] ?? $row['error']),
            'log' => nova_job_log($id, 12),
            'duration' => (float) $row['duration'],
        ]);
        break;

    case 'retry_job':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        nova_db()->prepare("UPDATE videos SET status = 'processing', progress = 0, error = '' WHERE id = ?")
            ->execute([$id]);
        nova_spawn_transcode($id);
        nova_json(['ok' => true]);
        break;

    /* ------------------------------------------------------------ assets */
    case 'poster_upload':
        // ?target=series&kind=poster|backdrop uploads artwork for a series;
        // the default (no target) replaces a video's poster.
        $target = (string) ($_GET['target'] ?? 'video');
        $kind = ((string) ($_GET['kind'] ?? 'poster')) === 'backdrop' ? 'backdrop' : 'poster';
        $id = (int) ($_GET['id'] ?? 0);

        $table = $target === 'series' ? 'series' : 'videos';
        $stmt = nova_db()->prepare('SELECT * FROM ' . $table . ' WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        $body = file_get_contents('php://input');
        if ($body === false || strlen($body) < 64) {
            nova_json(['error' => 'empty'], 400);
        }
        if (strlen($body) > 12 * 1024 * 1024) {
            nova_json(['error' => 'too large'], 413);
        }
        $tmp = NOVA_DATA . '/poster-' . $target . '-' . $id . '.tmp';
        @file_put_contents($tmp, $body);
        $info = @getimagesize($tmp);
        if (!$info) {
            @unlink($tmp);
            nova_json(['error' => 'not an image'], 422);
        }
        if (!is_dir(NOVA_POSTERS)) {
            @mkdir(NOVA_POSTERS, 0775, true);
        }

        if ($target === 'series') {
            $suffix = $kind === 'backdrop' ? '-backdrop' : '-poster';
            $rel = 'posters/series-' . $row['slug'] . $suffix . '.jpg';
            $main = NOVA_ROOT . '/' . $rel;
            $im = @imagecreatefromstring($body);
            if ($im) {
                @imagejpeg($im, $main, 88);
                imagedestroy($im);
            } else {
                @rename($tmp, $main);
            }
            @unlink($tmp);
            @chmod($main, 0644);
            nova_db()->prepare('UPDATE series SET `' . $kind . '` = ? WHERE id = ?')->execute([$rel, $id]);
            nova_json(['ok' => true, 'url' => nova_url($rel)]);
        }

        $base = NOVA_POSTERS . '/' . $row['slug'];
        $main = $base . '.jpg';
        // Normalise everything to JPEG so the grid stays light.
        $im = @imagecreatefromstring($body);
        if ($im) {
            @imagejpeg($im, $main, 88);
            imagedestroy($im);
        } else {
            @rename($tmp, $main);
        }
        @unlink($tmp);
        $made = nova_derived_images($main, $base);
        $wide = isset($made['-wide.jpg']) ? 'posters/' . $row['slug'] . '-wide.jpg' : 'posters/' . $row['slug'] . '.jpg';
        nova_db()->prepare('UPDATE videos SET poster = ?, poster_wide = ? WHERE id = ?')
            ->execute(['posters/' . $row['slug'] . '.jpg', $wide, $id]);
        nova_json(['ok' => true, 'poster' => nova_url('posters/' . $row['slug'] . '.jpg')]);
        break;

    case 'sub_upload':
        $id = (int) ($_GET['id'] ?? 0);
        $lang = preg_replace('/[^a-z\-]/', '', strtolower((string) ($_GET['lang'] ?? 'und')));
        if ($lang === '') {
            $lang = 'und';
        }
        $stmt = nova_db()->prepare('SELECT * FROM videos WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        $body = file_get_contents('php://input');
        if ($body === false || strlen($body) < 20) {
            nova_json(['error' => 'empty'], 400);
        }
        $ext = strtolower((string) ($_SERVER['HTTP_X_NOVA_EXT'] ?? 'vtt'));
        if (!in_array($ext, NOVA_SUB_EXT, true)) {
            $ext = 'vtt';
        }
        if (!is_dir(NOVA_SUBS)) {
            @mkdir(NOVA_SUBS, 0775, true);
        }
        $rel = 'subtitles/' . $row['slug'] . '.' . $lang . '.' . $ext;
        @file_put_contents(NOVA_ROOT . '/' . $rel, $body);
        @chmod(NOVA_ROOT . '/' . $rel, 0644);
        nova_db()->prepare(
            'INSERT INTO subtitles (video_id, lang, path) VALUES (?,?,?)
             ON CONFLICT(video_id, lang) DO UPDATE SET path = excluded.path'
        )->execute([$id, $lang, $rel]);
        nova_json(['ok' => true, 'path' => $rel]);
        break;

    case 'sub_list':
        $id = (int) ($_GET['id'] ?? 0);
        $stmt = nova_db()->prepare('SELECT id, lang, path FROM subtitles WHERE video_id = ? ORDER BY lang');
        $stmt->execute([$id]);
        nova_json(['subtitles' => array_map(static fn($r) => [
            'id'   => (int) $r['id'],
            'lang' => $r['lang'],
            'path' => $r['path'],
        ], $stmt->fetchAll())]);
        break;

    case 'sub_delete':
        $in = nova_post_json();
        $id = (int) ($in['id'] ?? 0);
        $stmt = nova_db()->prepare('SELECT * FROM subtitles WHERE id = ?');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            nova_json(['error' => 'not found'], 404);
        }
        nova_db()->prepare('DELETE FROM subtitles WHERE id = ?')->execute([$id]);
        if (is_file(NOVA_ROOT . '/' . $row['path'])) {
            @unlink(NOVA_ROOT . '/' . $row['path']);
        }
        nova_json(['ok' => true]);
        break;

    /* ------------------------------------------------------------- tmdb */
    case 'tmdb_search':
        $q = trim((string) ($_GET['q'] ?? ''));
        $type = ($_GET['type'] ?? 'tv') === 'movie' ? 'movie' : 'tv';
        if ($q === '') {
            nova_json(['results' => []]);
        }
        nova_json(['results' => nova_tmdb_search($q, $type)]);
        break;

    case 'tmdb_apply':
        $in = nova_post_json();
        $target = ($in['target'] ?? 'video') === 'series' ? 'series' : 'video';
        $id = (int) ($in['id'] ?? 0);
        $tmdbId = (int) ($in['tmdbId'] ?? 0);
        $type = ($in['type'] ?? 'tv') === 'movie' ? 'movie' : 'tv';
        $season = max(1, (int) ($in['season'] ?? 1));
        $episode = max(0, (int) ($in['episode'] ?? 0));
        $overwrite = !empty($in['overwrite']);
        if ($id <= 0 || $tmdbId <= 0) {
            nova_json(['error' => 'bad params'], 400);
        }
        $r = $target === 'series'
            ? nova_tmdb_apply_series($id, $tmdbId, $overwrite)
            : nova_tmdb_apply_video($id, $tmdbId, $type, $season, $episode, $overwrite);
        nova_json($r, $r['ok'] ? 200 : 502);
        break;

    case 'settings_get':
        try {
            $tok = trim((string) nova_db()->query("SELECT v FROM settings WHERE k = 'tmdb_token'")->fetchColumn());
        } catch (Throwable $e) {
            $tok = '';
        }
        $site = nova_site_settings();
        $sc = nova_scraper_settings();
        nova_json([
            'hasToken'    => $tok !== '',
            'masked'      => $tok !== '' ? substr($tok, 0, 12) . '…' . substr($tok, -6) : '',
            'siteTitle'   => $site['site_title'],
            'siteTagline' => $site['site_tagline'],
            'siteAccent'  => $site['site_accent'],
            'siteIcon'    => $site['site_icon'],
            'scraperSource' => $sc['scraper_source'],
            'omdbKey'     => $sc['omdb_key'],
            'aiEnabled'   => $sc['ai_enabled'] === '1',
            'aiKeySet'    => $sc['ai_key'] !== '',
            'aiBase'      => $sc['ai_base'],
            'aiModel'     => $sc['ai_model'],
        ]);
        break;

    case 'settings_save':
        $in = nova_post_json();
        $tok = trim((string) ($in['tmdbToken'] ?? ''));
        if ($tok !== '') {
            if (strlen($tok) < 20) {
                nova_json(['error' => 'bad token'], 422);
            }
            nova_db()->prepare(
                "INSERT INTO settings (k, v) VALUES ('tmdb_token', ?)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v"
            )->execute([$tok]);
        } elseif (!empty($in['clear'])) {
            nova_db()->prepare("DELETE FROM settings WHERE k = 'tmdb_token'")->execute();
        }

        // Site identity. '' means "unset" for text fields; the icon is only
        // touched when the request carries a siteIcon key ('' = reset to default).
        $upsert = static function (string $k, string $v) {
            nova_db()->prepare(
                "INSERT INTO settings (k, v) VALUES (?, ?)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v"
            )->execute([$k, $v]);
        };
        $title = trim((string) ($in['siteTitle'] ?? ''));
        if ($title !== '' && mb_strlen($title) <= 60) {
            $upsert('site_title', $title);
        }
        $tagline = trim((string) ($in['siteTagline'] ?? ''));
        if (mb_strlen($tagline) <= 120) {
            if ($tagline === '') {
                nova_db()->prepare("DELETE FROM settings WHERE k = 'site_tagline'")->execute();
            } else {
                $upsert('site_tagline', $tagline);
            }
        }
        $accent = trim((string) ($in['siteAccent'] ?? ''));
        if ($accent !== '' && preg_match('/^#[0-9a-fA-F]{6}$/', $accent) && strtolower($accent) !== '#ff4757') {
            $upsert('site_accent', strtolower($accent));
        } elseif ($accent !== '' && strtolower($accent) === '#ff4757') {
            nova_db()->prepare("DELETE FROM settings WHERE k = 'site_accent'")->execute();
        }
        if (array_key_exists('siteIcon', $in)) {
            $icon = (string) $in['siteIcon'];
            if ($icon === '') {
                nova_db()->prepare("DELETE FROM settings WHERE k = 'site_icon'")->execute();
            } elseif (strlen($icon) <= 150000
                && preg_match('#^data:image/(png|jpeg|jpg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,#', $icon)) {
                $upsert('site_icon', $icon);
            } else {
                nova_json(['error' => 'bad icon'], 422);
            }
        }

        // Scraper source + AI enrichment.
        $src = (string) ($in['scraperSource'] ?? '');
        if ($src !== '') {
            if (in_array($src, ['tmdb', 'tvmaze', 'omdb', 'ai'], true)) {
                $upsert('scraper_source', $src);
            } else {
                nova_json(['error' => 'bad source'], 422);
            }
        }
        $omdb = trim((string) ($in['omdbKey'] ?? ''));
        if (array_key_exists('omdbKey', $in)) {
            if ($omdb === '') {
                nova_db()->prepare("DELETE FROM settings WHERE k = 'omdb_key'")->execute();
            } else {
                $upsert('omdb_key', $omdb);
            }
        }
        if (array_key_exists('aiEnabled', $in)) {
            if (!empty($in['aiEnabled'])) {
                $upsert('ai_enabled', '1');
            } else {
                nova_db()->prepare("DELETE FROM settings WHERE k = 'ai_enabled'")->execute();
            }
        }
        $aiKey = trim((string) ($in['aiKey'] ?? ''));
        if (array_key_exists('aiKey', $in)) {
            if ($aiKey === '') {
                nova_db()->prepare("DELETE FROM settings WHERE k = 'ai_key'")->execute();
            } else {
                $upsert('ai_key', $aiKey);
            }
        }
        $aiBase = trim((string) ($in['aiBase'] ?? ''));
        if ($aiBase !== '' && filter_var($aiBase, FILTER_VALIDATE_URL)) {
            $upsert('ai_base', rtrim($aiBase, '/'));
        }
        $aiModel = trim((string) ($in['aiModel'] ?? ''));
        if ($aiModel !== '' && preg_match('/^[\w.\-]{1,60}$/', $aiModel)) {
            $upsert('ai_model', $aiModel);
        }
        nova_json(['ok' => true]);
        break;

    case 'ai_models':
        nova_json(['models' => nova_ai_models()]);
        break;

    case 'scraper_search':
        $q = trim((string) ($_GET['q'] ?? ''));
        $type = (string) ($_GET['type'] ?? 'tv');
        $year = (int) ($_GET['year'] ?? 0);
        if ($q === '') {
            nova_json(['results' => [], 'source' => nova_scraper_settings()['scraper_source']]);
        }
        nova_json([
            'source'  => nova_scraper_settings()['scraper_source'],
            'results' => nova_scraper_search($q, $type, $year),
        ]);
        break;

    case 'scraper_apply':
        $in = nova_post_json();
        $target = ($in['target'] ?? '') === 'series' ? 'series' : 'video';
        $id = (int) ($in['id'] ?? 0);
        if ($id <= 0) {
            nova_json(['error' => 'no id'], 400);
        }
        $overwrite = !empty($in['overwrite']);
        $r = $target === 'series'
            ? nova_scraper_apply_series($id, (string) ($in['ref'] ?? ''), $overwrite)
            : nova_scraper_apply_video($id, (string) ($in['ref'] ?? ''),
                (string) ($in['type'] ?? 'tv'), (int) ($in['season'] ?? 1),
                (int) ($in['episode'] ?? 0), $overwrite);
        nova_json($r, !empty($r['ok']) ? 200 : 502);
        break;

    case 'ai_test':
        $r = nova_ai_chat('Reply with exactly: OK', 'You are a connection test. Reply with exactly: OK', true);
        nova_json($r, !empty($r['ok']) ? 200 : 502);
        break;

    case 'password':
        $in = nova_post_json();
        $cur = (string) ($in['current'] ?? '');
        $next = (string) ($in['next'] ?? '');
        if (strlen($next) < 8) {
            nova_json(['error' => 'short'], 422);
        }
        $stmt = nova_db()->prepare('SELECT pass_hash FROM admins WHERE id = ?');
        $stmt->execute([(int) $admin['id']]);
        $hash = (string) $stmt->fetchColumn();
        if (!password_verify($cur, $hash)) {
            nova_json(['error' => 'bad'], 403);
        }
        nova_db()->prepare('UPDATE admins SET pass_hash = ? WHERE id = ?')
            ->execute([password_hash($next, PASSWORD_DEFAULT), (int) $admin['id']]);
        // Keep this browser signed in, drop every other session.
        nova_db()->prepare('DELETE FROM sessions WHERE admin_id = ? AND token <> ?')
            ->execute([(int) $admin['id'], $admin['token']]);
        nova_json(['ok' => true]);
        break;

    case 'stats':
        $pdo = nova_db();
        $sum = static function (string $sql): float {
            $v = nova_db()->query($sql)->fetchColumn();
            return $v === null || $v === false ? 0.0 : (float) $v;
        };
        $total = (int) @disk_total_space(NOVA_ROOT);
        $free = nova_free_bytes();
        $recent = $pdo->query(
            "SELECT v.*, s.title_en AS series_name
               FROM videos v LEFT JOIN series s ON s.id = v.series_id
              ORDER BY v.created_at DESC, v.id DESC LIMIT 5"
        )->fetchAll();
        $topViews = $pdo->query(
            "SELECT id, slug, title_en, views, poster, status FROM videos
              WHERE status = 'published' ORDER BY views DESC, id DESC LIMIT 8"
        )->fetchAll();

        // Uploads per day over the last 14 days.
        $byDay = [];
        $minDay = strtotime('today') - 13 * 86400;
        for ($i = 0; $i < 14; $i++) {
            $byDay[] = ['day' => date('m-d', $minDay + $i * 86400), 'n' => 0];
        }
        foreach ($pdo->query('SELECT created_at FROM videos')->fetchAll(PDO::FETCH_COLUMN) as $ts) {
            $idx = (int) floor(((int) $ts - $minDay) / 86400);
            if ($idx >= 0 && $idx < 14) {
                $byDay[$idx]['n']++;
            }
        }

        nova_json([
            'videos'     => nova_count('videos'),
            'published'  => nova_count('videos', "status = 'published'"),
            'draft'      => nova_count('videos', "status = 'draft'"),
            'processing' => nova_count('videos', "status IN ('processing','queued')"),
            'failed'     => nova_count('videos', "status = 'failed'"),
            'series'     => nova_count('series'),
            'views'      => (int) $sum('SELECT SUM(views) FROM videos'),
            'seconds'    => (int) $sum('SELECT SUM(duration) FROM videos'),
            'bytes'      => (int) $sum('SELECT SUM(size_bytes) FROM videos'),
            'storage'    => ['free' => $free, 'total' => $total, 'used' => max(0, $total - $free)],
            'queue'      => nova_admin_queue(),
            'recent'     => array_map('nova_admin_video', $recent),
            'byDay'      => $byDay,
            'top'        => array_map(static fn($r) => [
                'id'     => (int) $r['id'],
                'title'  => $r['title_en'],
                'views'  => (int) $r['views'],
                'poster' => $r['poster'] ? nova_url($r['poster']) : '',
                'url'    => nova_url('watch/v/' . $r['slug']),
            ], $topViews),
        ]);
        break;

    case 'server_stats':
        // CPU: two /proc/stat samples 250ms apart, overall + per-core.
        $cpuSample = static function (): array {
            $txt = (string) @file_get_contents('/proc/stat');
            $total = ['idle' => 0, 'total' => 0];
            $cores = [];
            if (preg_match('/^cpu\s+(.*)$/m', $txt, $m)) {
                $v = array_map('intval', preg_split('/\s+/', trim($m[1])));
                $total['idle'] = (int) ($v[3] ?? 0) + (int) ($v[4] ?? 0); // idle + iowait
                $total['total'] = array_sum($v);
            }
            if (preg_match_all('/^cpu(\d+)\s+(.*)$/m', $txt, $ms, PREG_SET_ORDER)) {
                foreach ($ms as $mm) {
                    $v = array_map('intval', preg_split('/\s+/', trim($mm[2])));
                    $cores[(int) $mm[1]] = [
                        'idle'  => (int) ($v[3] ?? 0) + (int) ($v[4] ?? 0),
                        'total' => array_sum($v),
                    ];
                }
                ksort($cores);
            }
            return ['total' => $total, 'cores' => $cores];
        };
        // Network: two /proc/net/dev samples, physical interfaces only.
        $netSample = static function (): array {
            $rx = $tx = 0;
            foreach (file('/proc/net/dev') ?: [] as $line) {
                if (preg_match('/^\s*([\w@.\-]+):\s*(\d+)\s+\d+(?:\s+\d+){6}\s+(\d+)/', $line, $m)
                    && $m[1] !== 'lo') {
                    $rx += (int) $m[2];
                    $tx += (int) $m[3];
                }
            }
            return ['rx' => $rx, 'tx' => $tx, 't' => microtime(true)];
        };
        $c1 = $cpuSample();
        $n1 = $netSample();
        usleep(250000);
        $c2 = $cpuSample();
        $n2 = $netSample();
        $cpuDt = max(1, $c2['total']['total'] - $c1['total']['total']);
        $cpu = max(0.0, min(100.0, round(100 * (1 - ($c2['total']['idle'] - $c1['total']['idle']) / $cpuDt), 1)));
        $perCore = [];
        foreach ($c2['cores'] as $i => $cv) {
            if (!isset($c1['cores'][$i])) { continue; }
            $dt = max(1, $cv['total'] - $c1['cores'][$i]['total']);
            $perCore[] = max(0.0, min(100.0, round(100 * (1 - ($cv['idle'] - $c1['cores'][$i]['idle']) / $dt), 1)));
        }
        $netDt = max(0.05, $n2['t'] - $n1['t']);

        // Memory (full meminfo breakdown for the detail popup).
        $mi = (string) @file_get_contents('/proc/meminfo');
        $memGet = static function (string $key) use ($mi): int {
            return preg_match('/^' . $key . ':\s+(\d+) kB/m', $mi, $mm) ? (int) $mm[1] * 1024 : 0;
        };
        $memTotal = $memGet('MemTotal');
        $memAvail = $memGet('MemAvailable');
        $memUsed = max(0, $memTotal - $memAvail);
        $memExtra = [
            'free'    => $memGet('MemFree'),
            'shared'  => $memGet('Shmem'),
            'buffers' => $memGet('Buffers'),
            'cached'  => $memGet('Cached') + $memGet('SReclaimable'),
            'swapTotal' => $memGet('SwapTotal'),
            'swapFree'  => $memGet('SwapFree'),
        ];

        // CPU identity: model + physical/logical core counts.
        $ci = (string) @file_get_contents('/proc/cpuinfo');
        $cpuModel = '';
        if (preg_match('/^model name\s*:\s*(.+)$/m', $ci, $m)) {
            $cpuModel = trim($m[1]);
        }
        $coresLogical = substr_count($ci, 'processor') ?: 1;
        $coresPhysical = 0;
        if (preg_match_all('/^physical id\s*:\s*(\d+)$/m', $ci, $ps)
            && preg_match_all('/^core id\s*:\s*(\d+)$/m', $ci, $cs)
            && count($ps[1]) === count($cs[1])) {
            $pairs = [];
            foreach ($ps[1] as $i => $p) {
                $pairs[$p . ':' . $cs[1][$i]] = 1;
            }
            $coresPhysical = count($pairs);
        }
        if ($coresPhysical < 1) { $coresPhysical = $coresLogical; }

        // Load average detail: runnable / total processes.
        $la = preg_split('/\s+/', trim((string) @file_get_contents('/proc/loadavg')));
        $procs = ['running' => 0, 'total' => 0];
        if (isset($la[3]) && strpos($la[3], '/') !== false) {
            [$run, $tot] = explode('/', $la[3]);
            $procs = ['running' => (int) $run, 'total' => (int) $tot];
        }

        $total = (int) @disk_total_space(NOVA_ROOT);
        $free = nova_free_bytes();
        $load = sys_getloadavg();
        $uptime = (float) strtok((string) @file_get_contents('/proc/uptime'), ' ');

        // Mount info for the partition that holds NOVA_ROOT (longest prefix match).
        $best = null;
        $bestLen = 0;
        foreach (file('/proc/mounts') ?: [] as $line) {
            $f = preg_split('/\s+/', trim($line));
            if (count($f) < 3) { continue; }
            $mp = str_replace('\\040', ' ', $f[1]);
            if ($mp !== '' && $mp[0] === '/' && str_starts_with(NOVA_ROOT, $mp) && strlen($mp) > $bestLen) {
                $bestLen = strlen($mp);
                $best = ['device' => $f[0], 'fstype' => $f[2], 'mount' => $mp];
            }
        }
        if (!$best) {
            $best = ['device' => '', 'fstype' => '', 'mount' => '/'];
        }

        nova_json([
            'cpu'    => $cpu,
            'perCore' => $perCore,
            'cores'  => $coresLogical,
            'coresPhysical' => $coresPhysical,
            'cpuModel' => $cpuModel,
            'mem'    => [
                'total' => $memTotal,
                'used'  => $memUsed,
                'pct'   => $memTotal > 0 ? round(100 * $memUsed / $memTotal, 1) : 0,
            ] + $memExtra,
            'load'   => array_map(static fn ($v) => round((float) $v, 2), is_array($load) ? $load : [0, 0, 0]),
            'procs'  => $procs,
            'uptime' => (int) $uptime,
            'disk'   => [
                'total' => $total,
                'free'  => $free,
                'used'  => max(0, $total - $free),
                'pct'   => $total > 0 ? round(100 * ($total - $free) / $total, 1) : 0,
                'device' => $best['device'],
                'fstype' => $best['fstype'],
                'mount'  => $best['mount'],
            ],
            'net'    => [
                'rxRate'  => max(0, (int) round(($n2['rx'] - $n1['rx']) / $netDt)),
                'txRate'  => max(0, (int) round(($n2['tx'] - $n1['tx']) / $netDt)),
                'rxTotal' => $n2['rx'],
                'txTotal' => $n2['tx'],
            ],
        ]);
        break;

    case 'jobs':
        nova_json(['jobs' => nova_admin_queue()]);
        break;

    default:
        nova_json(['error' => 'unknown action'], 404);
}
