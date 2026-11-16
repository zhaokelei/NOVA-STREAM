<?php
/**
 * Idempotent seed: creates the first admin account, then imports the existing
 * Spartacus Season 1 files into the library so the new site is not empty.
 *
 *   php lib/seed.php [adminPassword]
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("cli only\n");
}

require_once __DIR__ . '/bootstrap.php';

$pdo = nova_db();

/* ----------------------------------------------------------------- admin -- */
$hasAdmin = (int) $pdo->query('SELECT COUNT(*) FROM admins')->fetchColumn();
if ($hasAdmin === 0) {
    $pass = $argv[1] ?? bin2hex(random_bytes(8));
    $pdo->prepare('INSERT INTO admins (username, pass_hash, created_at) VALUES (?,?,?)')
        ->execute(['admin', password_hash($pass, PASSWORD_DEFAULT), time()]);
    @file_put_contents(NOVA_DATA . '/initial_password.txt', "admin / {$pass}\n");
    @chmod(NOVA_DATA . '/initial_password.txt', 0600);
    echo "admin created    : admin / {$pass}\n";
} else {
    echo "admin exists     : skipped\n";
}

/* --------------------------------------------------------------- spartacus */
$LOC = require __DIR__ . '/seed_i18n.php';
$TITLES = [];
for ($n = 1; $n <= 13; $n++) {
    $TITLES[$n] = $LOC['episodes'][$n]['en'];
}
$json = static fn(array $map): string => json_encode(
    $map,
    JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
);

$series = $pdo->query("SELECT * FROM series WHERE slug = 'spartacus'")->fetch();
if (!$series) {
    $pdo->prepare(
        'INSERT INTO series (slug, title_en, title_native, overview_en, overview_native,
                             title_i18n, overview_i18n,
                             poster, backdrop, year, rating, genres, status, sort_order,
                             created_at, published_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    )->execute([
        'spartacus',
        $LOC['series']['en'],
        $LOC['series']['zh'],
        $LOC['overview']['en'],
        $LOC['overview']['zh'],
        $json($LOC['series']),
        $json($LOC['overview']),
        'posters/episode-01.jpg',
        'posters/episode-01-wide.jpg',
        2010,
        '8.5',
        'Drama, Action, History',
        'published',
        10,
        time(),
        time(),
    ]);
    $series = $pdo->query("SELECT * FROM series WHERE slug = 'spartacus'")->fetch();
    echo "series created   : spartacus\n";
} else {
    echo "series exists    : spartacus\n";
}
$seriesId = (int) $series['id'];

// Repair pass: refresh the localisation maps even for rows seeded earlier.
$pdo->prepare('UPDATE series SET title_i18n = ?, overview_i18n = ? WHERE id = ?')
    ->execute([$json($LOC['series']), $json($LOC['overview']), $seriesId]);

/* --------------------------------------------------------------- durations */
$durations = [];
$durationsFile = NOVA_ROOT . '/durations.json';
if (is_file($durationsFile)) {
    $durations = json_decode((string) @file_get_contents($durationsFile), true) ?: [];
}

/* ---------------------------------------------------------------- episodes */
$imported = 0;
$skipped = 0;
foreach ($TITLES as $no => $title) {
    $nn = str_pad((string) $no, 2, '0', STR_PAD_LEFT);
    $mp4Rel = 'media/episode-' . $nn . '.mp4';
    if (!is_file(NOVA_ROOT . '/' . $mp4Rel)) {
        echo "episode {$nn}      : source missing, skipped\n";
        continue;
    }

    $slug = 'spartacus-' . $nn;
    $exists = $pdo->prepare('SELECT id FROM videos WHERE slug = ?');
    $exists->execute([$slug]);
    $existing = $exists->fetch();
    if ($existing) {
        // Keep the localisation maps current on every deploy.
        $pdo->prepare('UPDATE videos SET title_i18n = ? WHERE id = ?')
            ->execute([$json($LOC['episodes'][$no]), (int) $existing['id']]);
        $skipped++;
        continue;
    }

    $meta = $durations[$nn] ?? [];
    $posterRel = is_file(NOVA_POSTERS . '/episode-' . $nn . '.jpg')
        ? 'posters/episode-' . $nn . '.jpg' : null;
    $wideRel = null;
    if ($posterRel) {
        $made = nova_derived_images(NOVA_POSTERS . '/episode-' . $nn . '.jpg', NOVA_POSTERS . '/episode-' . $nn);
        if (isset($made['-wide.jpg'])) {
            $wideRel = 'posters/episode-' . $nn . '-wide.jpg';
        }
    }

    $hlsRel = is_file(NOVA_HLS . '/episode-' . $nn . '/index.m3u8')
        ? 'hls/episode-' . $nn . '/index.m3u8' : null;

    $insert = $pdo->prepare(
        'INSERT INTO videos
           (slug, series_id, episode_no, title_en, title_native, title_i18n, overview_en,
            poster, poster_wide, src_mp4, hls_path, duration, width, height,
            codec, kbps, size_bytes, status, progress, views, sort_order,
            created_at, published_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    );
    $insert->execute([
        $slug,
        $seriesId,
        $no,
        $title,
        $LOC['episodes'][$no]['zh'],
        $json($LOC['episodes'][$no]),
        '',
        $posterRel,
        $wideRel,
        $mp4Rel,
        $hlsRel,
        isset($meta['seconds']) ? (float) $meta['seconds'] : null,
        isset($meta['width']) ? (int) $meta['width'] : null,
        isset($meta['height']) ? (int) $meta['height'] : null,
        isset($meta['codec']) ? (string) $meta['codec'] : null,
        isset($meta['kbps']) ? (int) $meta['kbps'] : null,
        (int) filesize(NOVA_ROOT . '/' . $mp4Rel),
        'published',
        100,
        0,
        100 - $no,
        time(),
        time(),
    ]);
    $videoId = (int) $pdo->lastInsertId();

    // Bilingual WebVTT tracks that already sit in /subtitles.
    foreach (['en', 'zh'] as $lang) {
        $subRel = 'subtitles/episode-' . $nn . '.' . $lang . '.vtt';
        if (is_file(NOVA_ROOT . '/' . $subRel)) {
            $pdo->prepare(
                'INSERT INTO subtitles (video_id, lang, path) VALUES (?,?,?)
                 ON CONFLICT(video_id, lang) DO UPDATE SET path = excluded.path'
            )->execute([$videoId, $lang, $subRel]);
        }
    }
    $imported++;
    echo "episode {$nn}      : imported ({$title})\n";
}

echo "\nimported {$imported}, already present {$skipped}\n";
echo 'videos in db     : ' . (int) $pdo->query('SELECT COUNT(*) FROM videos')->fetchColumn() . "\n";
