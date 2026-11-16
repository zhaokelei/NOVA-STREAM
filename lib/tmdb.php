<?php
/**
 * TMDB integration: search, metadata, cast and artwork.
 *
 * Everything fetched from TMDB is cached on disk (data/tmdb_cache) and all
 * images are downloaded into the local media tree, so visitors never hit an
 * external CDN. Content titles/overviews are merged into the existing
 * *_i18n JSON columns; cast is stored as JSON on the row it belongs to.
 */

require_once __DIR__ . '/config.php';

const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';

/** Site languages → TMDB locales. Filipino has no official TMDB translations. */
function nova_tmdb_locales(): array
{
    return [
        'en'  => 'en-US',
        'zh'  => 'zh-CN',
        'ja'  => 'ja-JP',
        'ko'  => 'ko-KR',
        'es'  => 'es-ES',
        'fr'  => 'fr-FR',
        'de'  => 'de-DE',
        'ru'  => 'ru-RU',
        // 'fil' intentionally absent → falls back to en-US below.
    ];
}

function nova_tmdb_locale(string $lang): string
{
    $m = nova_tmdb_locales();
    return $m[$lang] ?? 'en-US';
}

function nova_tmdb_cache_dir(): string
{
    $dir = NOVA_DATA . '/tmdb_cache';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

/** TMDB token: admin-configured value wins, config.php constant is the fallback. */
function nova_tmdb_token(): string
{
    static $tok = null;
    if ($tok !== null) {
        return $tok;
    }
    try {
        $stmt = nova_db()->prepare("SELECT v FROM settings WHERE k = 'tmdb_token'");
        $stmt->execute();
        $v = trim((string) $stmt->fetchColumn());
        if ($v !== '') {
            return $tok = $v;
        }
    } catch (Throwable $e) {
        // settings table missing — fall through to the constant
    }
    return $tok = (string) NOVA_TMDB_TOKEN;
}

/** GET an API path with disk caching. $ttl in seconds (0 = no cache). */
function nova_tmdb_get(string $path, array $params = [], int $ttl = 604800): ?array
{
    $url = TMDB_API . $path . '?' . http_build_query($params);
    $key = sha1($url);
    $file = nova_tmdb_cache_dir() . '/' . $key . '.json';
    if ($ttl > 0 && is_file($file) && time() - (int) filemtime($file) < $ttl) {
        $data = json_decode((string) @file_get_contents($file), true);
        if (is_array($data)) {
            return $data;
        }
    }
    $raw = nova_tmdb_http($url);
    if ($raw === null) {
        return null;
    }
    $data = json_decode($raw, true);
    if (!is_array($data) || (isset($data['success']) && $data['success'] === false)) {
        return null;
    }
    if ($ttl > 0) {
        @file_put_contents($file, $raw);
    }
    return $data;
}

/** Low-level HTTP GET with the bearer token. */
function nova_tmdb_http(string $url): ?string
{
    $ctx = stream_context_create([
        'http' => [
            'method'  => 'GET',
            'header'  => "Authorization: Bearer " . nova_tmdb_token() . "\r\n"
                       . "Accept: application/json\r\n"
                       . "User-Agent: nova-stream/1.0\r\n",
            'timeout' => 15,
            'ignore_errors' => true,
        ],
    ]);
    $raw = @file_get_contents($url, false, $ctx);
    return $raw === false ? null : $raw;
}

/** Download a TMDB image into the local tree. True on success / already there. */
function nova_tmdb_download_image(string $imgPath, string $destAbs, string $size = 'w342'): bool
{
    if ($imgPath === '' || $imgPath[0] !== '/') {
        return false;
    }
    if (is_file($destAbs) && filesize($destAbs) > 2048) {
        return true; // already there
    }
    $url = TMDB_IMG . '/' . $size . $imgPath;
    $raw = @file_get_contents($url, false, stream_context_create([
        'http' => ['timeout' => 20, 'header' => "User-Agent: nova-stream/1.0\r\n"],
    ]));
    if ($raw === false || strlen($raw) < 2048) {
        return false;
    }
    @file_put_contents($destAbs, $raw);
    @chmod($destAbs, 0644);
    return is_file($destAbs);
}

/* ------------------------------------------------------------------ search */

function nova_tmdb_search(string $query, string $type, int $year = 0): array
{
    $type = $type === 'movie' ? 'movie' : 'tv';
    $params = ['query' => $query, 'language' => 'en-US', 'include_adult' => 'false'];
    if ($year > 0) {
        $params[$type === 'movie' ? 'year' : 'first_air_date_year'] = $year;
    }
    $data = nova_tmdb_get('/search/' . $type, $params, 86400);
    $out = [];
    foreach ((($data['results'] ?? []) ?: []) as $r) {
        $out[] = [
            'id'       => (int) $r['id'],
            'type'     => $type,
            'title'    => (string) ($r['name'] ?? $r['title'] ?? ''),
            'original' => (string) ($r['original_name'] ?? $r['original_title'] ?? ''),
            'year'     => (int) substr((string) ($r['first_air_date'] ?? $r['release_date'] ?? ''), 0, 4),
            'overview' => (string) ($r['overview'] ?? ''),
            'poster'   => $r['poster_path'] ?? '',
            'rating'   => (string) round((float) ($r['vote_average'] ?? 0), 1),
            'popularity'=> (float) ($r['popularity'] ?? 0),
        ];
    }
    return $out;
}

/** Fetch detail + credits for one TMDB id, merged across all site languages. */
function nova_tmdb_detail(string $type, int $id): ?array
{
    $type = $type === 'movie' ? 'movie' : 'tv';
    $base = nova_tmdb_get('/' . $type . '/' . $id, ['language' => 'en-US']);
    if (!$base) {
        return null;
    }
    $titleI18n = [];
    $ovI18n = [];
    foreach (['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'fil'] as $lang) {
        $loc = nova_tmdb_locale($lang);
        if ($lang !== 'en') {
            $d = nova_tmdb_get('/' . $type . '/' . $id, ['language' => $loc]);
            if (!$d) {
                continue;
            }
        } else {
            $d = $base;
        }
        $t = trim((string) ($d['name'] ?? $d['title'] ?? ''));
        $o = trim((string) ($d['overview'] ?? ''));
        if ($t !== '') {
            $titleI18n[$lang] = $t;
        }
        if ($o !== '') {
            $ovI18n[$lang] = $o;
        }
    }
    // Filipino: copy from Spanish if TMDB has nothing local, else English.
    if (empty($titleI18n['fil']) && !empty($titleI18n['es'])) {
        $titleI18n['fil'] = $titleI18n['es'];
    }
    if (empty($ovI18n['fil']) && !empty($ovI18n['es'])) {
        $ovI18n['fil'] = $ovI18n['es'];
    }

    $genres = array_map(static fn ($g) => (string) $g['name'], $base['genres'] ?? []);

    return [
        'type'     => $type,
        'tmdbId'   => (int) $base['id'],
        'titleI18n'=> $titleI18n,
        'ovI18n'   => $ovI18n,
        'titleEn'  => $titleI18n['en'] ?? '',
        'year'     => (int) substr((string) ($base['first_air_date'] ?? $base['release_date'] ?? ''), 0, 4),
        'rating'   => (string) round((float) ($base['vote_average'] ?? 0), 1),
        'genres'   => implode(', ', $genres),
        'poster'   => $base['poster_path'] ?? '',
        'backdrop' => $base['backdrop_path'] ?? '',
        'runtime'  => (int) ($base['episode_run_time'][0] ?? $base['runtime'] ?? 0),
        'seasons'  => (int) ($base['number_of_seasons'] ?? 0),
    ];
}

/** Download the top cast into media/cast and return the JSON payload. */
function nova_tmdb_cast_json(string $type, int $id, int $limit = 14): string
{
    $credits = nova_tmdb_get('/' . ($type === 'movie' ? 'movie' : 'tv') . '/' . $id . '/credits', ['language' => 'en-US']);
    $dir = NOVA_ROOT . '/media/cast';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    $out = [];
    foreach ((($credits['cast'] ?? []) ?: []) as $i => $c) {
        if ($i >= $limit) {
            break;
        }
        $imgRel = '';
        $pp = (string) ($c['profile_path'] ?? '');
        if ($pp !== '') {
            $dest = $dir . '/' . $id . '_' . (int) $c['id'] . '.jpg';
            if (!is_file($dest) || filesize($dest) < 1024) {
                $raw = @file_get_contents(TMDB_IMG . '/w185' . $pp, false, stream_context_create([
                    'http' => ['timeout' => 20, 'header' => "User-Agent: nova-stream/1.0\r\n"],
                ]));
                if ($raw !== false && strlen($raw) > 1024) {
                    @file_put_contents($dest, $raw);
                    @chmod($dest, 0644);
                }
            }
            if (is_file($dest)) {
                $imgRel = 'media/cast/' . basename($dest);
            }
        }
        $out[] = [
            'name'      => (string) ($c['name'] ?? ''),
            'character' => (string) ($c['character'] ?? ''),
            'img'       => $imgRel,
        ];
    }
    return json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/* ------------------------------------------------------- merge into a row */

/**
 * Merge TMDB metadata into a series row. Only empty fields are filled unless
 * $overwrite is set; posters are downloaded when the column is empty.
 */
function nova_tmdb_apply_series(int $seriesId, int $tmdbId, bool $overwrite = false): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM series WHERE id = ?');
    $stmt->execute([$seriesId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $det = nova_tmdb_detail('tv', $tmdbId);
    if (!$det) {
        return ['ok' => false, 'error' => 'tmdb fetch failed'];
    }

    $titleI18n = json_decode((string) $row['title_i18n'], true) ?: [];
    $ovI18n = json_decode((string) $row['overview_i18n'], true) ?: [];
    if ($overwrite || !array_filter($titleI18n)) {
        foreach ($det['titleI18n'] as $k => $v) {
            $titleI18n[$k] = $v;
        }
    }
    if ($overwrite || !array_filter($ovI18n)) {
        foreach ($det['ovI18n'] as $k => $v) {
            $ovI18n[$k] = $v;
        }
    }

    $posterRel = $row['poster'];
    $backRel = $row['backdrop'];
    if ($overwrite || $backRel === '' || $backRel === null) {
        if ($det['backdrop'] !== '') {
            $base = NOVA_POSTERS . '/series-' . $row['slug'] . '-back.jpg';
            if (nova_tmdb_download_image($det['backdrop'], $base, 'w1280')) {
                $backRel = 'posters/series-' . $row['slug'] . '-back.jpg';
            }
        }
    }
    if ($overwrite || $posterRel === '' || $posterRel === null) {
        if ($det['poster'] !== '') {
            $base = NOVA_POSTERS . '/series-' . $row['slug'] . '.jpg';
            nova_tmdb_download_image($det['poster'], $base, 'w342');
            if (is_file($base)) {
                $posterRel = 'posters/series-' . $row['slug'] . '.jpg';
            }
        }
    }

    $pdo->prepare(
        'UPDATE series SET title_i18n = ?, overview_i18n = ?, year = COALESCE(NULLIF(?, 0), year),
            rating = ?, genres = ?, tmdb_id = ?, tmdb_type = ?, cast_json = ?, poster = ?, backdrop = ?
          WHERE id = ?'
    )->execute([
        json_encode($titleI18n, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        json_encode($ovI18n, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $det['year'],
        $det['rating'] !== '0.0' ? $det['rating'] : $row['rating'],
        $det['genres'] !== '' ? $det['genres'] : $row['genres'],
        $tmdbId,
        'tv',
        nova_tmdb_cast_json('tv', $tmdbId),
        $posterRel,
        $backRel,
        $seriesId,
    ]);
    return ['ok' => true, 'title' => $det['titleEn'], 'year' => $det['year'], 'rating' => $det['rating']];
}

/**
 * Merge TMDB metadata into a video row. For 'tv' type, also back-fills the
 * per-episode title/overview from the season data, and matches the parent
 * series when it has no TMDB id yet.
 */
function nova_tmdb_apply_video(int $videoId, int $tmdbId, string $type = '', int $season = 1, int $episode = 0, bool $overwrite = false): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $type = $type === 'movie' ? 'movie' : 'tv';

    $epTitleI18n = [];
    $epOvI18n = [];
    $seriesApplied = null;

    if ($type === 'tv') {
        $ep = $episode > 0 ? $episode : (int) ($row['episode_no'] ?? 0);
        if ($ep <= 0) {
            $ep = 1;
        }
        foreach (['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'fil'] as $lang) {
            $d = nova_tmdb_get(
                "/tv/{$tmdbId}/season/{$season}/episode/{$ep}",
                ['language' => nova_tmdb_locale($lang)]
            );
            if (!$d) {
                continue;
            }
            if (trim((string) ($d['name'] ?? '')) !== '') {
                $epTitleI18n[$lang] = trim((string) $d['name']);
            }
            if (trim((string) ($d['overview'] ?? '')) !== '') {
                $epOvI18n[$lang] = trim((string) $d['overview']);
            }
        }
        if (empty($epTitleI18n['fil']) && !empty($epTitleI18n['es'])) {
            $epTitleI18n['fil'] = $epTitleI18n['es'];
        }
        if (empty($epOvI18n['fil']) && !empty($epOvI18n['es'])) {
            $epOvI18n['fil'] = $epOvI18n['es'];
        }
        // Parent series metadata
        if (!empty($row['series_id'])) {
            $ps = $pdo->prepare('SELECT tmdb_id FROM series WHERE id = ?');
            $ps->execute([(int) $row['series_id']]);
            $sid = $ps->fetchColumn();
            if (!$sid) {
                $seriesApplied = nova_tmdb_apply_series((int) $row['series_id'], $tmdbId, $overwrite);
            }
        }
    }

    $titleI18n = json_decode((string) $row['title_i18n'], true) ?: [];
    $ovI18n = json_decode((string) $row['overview_i18n'], true) ?: [];
    if ($type === 'movie') {
        $det = nova_tmdb_detail('movie', $tmdbId);
        if (!$det) {
            return ['ok' => false, 'error' => 'tmdb fetch failed'];
        }
        if ($overwrite || !array_filter($titleI18n)) {
            foreach ($det['titleI18n'] as $k => $v) {
                $titleI18n[$k] = $v;
            }
        }
        if ($overwrite || !array_filter($ovI18n)) {
            foreach ($det['ovI18n'] as $k => $v) {
                $ovI18n[$k] = $v;
            }
        }
        $posterRel = $row['poster'];
        $wideRel = $row['poster_wide'];
        if ($overwrite || $wideRel === '' || $wideRel === null) {
            if ($det['backdrop'] !== '') {
                $base = NOVA_POSTERS . '/' . $row['slug'] . '-wide.jpg';
                nova_tmdb_download_image($det['backdrop'], $base, 'w1280');
                if (is_file($base)) {
                    $wideRel = 'posters/' . $row['slug'] . '-wide.jpg';
                }
            }
        }
        if ($overwrite || $posterRel === '' || $posterRel === null) {
            if ($det['poster'] !== '') {
                $base = NOVA_POSTERS . '/' . $row['slug'] . '.jpg';
                nova_tmdb_download_image($det['poster'], $base, 'w342');
                if (is_file($base)) {
                    $posterRel = 'posters/' . $row['slug'] . '.jpg';
                }
            }
        }
        $castJson = nova_tmdb_cast_json('movie', $tmdbId);
        $year = $det['year'];
        $rating = $det['rating'];
    } else {
        if (!array_filter($epTitleI18n)) {
            return ['ok' => false, 'error' => 'episode not found on tmdb'];
        }
        foreach ($epTitleI18n as $k => $v) {
            $titleI18n[$k] = $v;
        }
        foreach ($epOvI18n as $k => $v) {
            $ovI18n[$k] = $v;
        }
        $posterRel = $row['poster'];
        $wideRel = $row['poster_wide'];
        $castJson = $row['cast_json'];
        $year = null;
        $rating = null;
    }

    $pdo->prepare(
        "UPDATE videos SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(?, year), rating = COALESCE(?, rating),
            tmdb_id = ?, tmdb_type = ?, cast_json = ?, poster = ?, poster_wide = ?
          WHERE id = ?"
    )->execute([
        json_encode($titleI18n, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        json_encode($ovI18n, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $year,
        $rating,
        $tmdbId,
        $type,
        $castJson,
        $posterRel,
        $wideRel,
        $videoId,
    ]);

    return ['ok' => true, 'series' => $seriesApplied, 'episode' => $epTitleI18n['en'] ?? ''];
}

/* ------------------------------------------------------------ auto match */

/** Strip release tags from an upload filename so TMDB search finds the title. */
function nova_tmdb_clean_filename(string $name): string
{
    $n = $name;
    $n = preg_replace('/\.(mkv|mp4|m4v|mov|avi|webm|ts)$/i', '', $n);
    $n = preg_replace('/[\[\{].*?[\]\}]/', ' ', $n);
    $n = preg_replace('/\bS\d{1,2}\s?E\d{1,3}\b/i', ' ', $n);
    $n = preg_replace('/\b(season|series)\s*\d+\b/i', ' ', $n);
    $n = preg_replace('/\b(2160|1080|720|480)[pi]\b/i', ' ', $n);
    $n = preg_replace('/\b(x264|x265|h\.?264|h\.?265|hevc|aac|ac3|ddp?5?\.?1|web-?dl|webrip|bluray|bdrip|brrip|dvdrip|hdtv|remux|hdr|10bit)\b/i', ' ', $n);
    $n = preg_replace('/[-_. ]+[A-Za-z0-9]{1,16}$/u', '', $n); // trailing release group
    $n = preg_replace('/[\s._\-]{2,}+/', ' ', $n);
    return trim($n);
}

/** Split "Inception.2010.1080p-GRP" → ['title' => 'Inception', 'year' => 2010]. */
function nova_tmdb_split_year(string $cleaned): array
{
    if (preg_match('/^(.*?)[\s._(-]*\b((19|20)\d{2})\b/u', $cleaned, $m) && trim($m[1]) !== '') {
        return ['title' => trim(preg_replace('/[\s._\-]+$/', '', $m[1])), 'year' => (int) $m[2]];
    }
    return ['title' => $cleaned, 'year' => 0];
}

/**
 * Best-effort auto match after a transcode. Returns the TMDB id it matched,
 * or 0. Never overwrites fields an admin already filled.
 */
function nova_tmdb_autoid_video(int $videoId): int
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return 0;
    }
    if (!empty($row['tmdb_id'])) {
        return (int) $row['tmdb_id'];
    }

    $inSeries = !empty($row['series_id']);
    $rawTitle = (string) $row['title_en'];
    $isEp = $inSeries && (int) ($row['episode_no'] ?? 0) > 0;

    if ($isEp) {
        // Series episode: match the series, then back-fill the episode row.
        $ps = $pdo->prepare('SELECT * FROM series WHERE id = ?');
        $ps->execute([(int) $row['series_id']]);
        $ser = $ps->fetch();
        $query = trim((string) ($ser['title_en'] ?? '')) ?: nova_tmdb_clean_filename($rawTitle);
        $hits = nova_tmdb_search($query, 'tv');
        if (!$hits) {
            return 0;
        }
        $tmdbId = (int) $hits[0]['id'];
        $r = nova_tmdb_apply_video($videoId, $tmdbId, 'tv', 1, (int) $row['episode_no'], false);
        return $r['ok'] ? $tmdbId : 0;
    }

    // Standalone video: guess movie vs tv by looking for episode markers.
    $parts = nova_tmdb_split_year(nova_tmdb_clean_filename($rawTitle));
    $query = $parts['title'];
    $year = $parts['year'];
    if ($query === '') {
        return 0;
    }
    $looksLikeEpisode = (bool) preg_match('/\bS\d{1,2}\s?E\d{1,3}\b/i', $rawTitle);
    if ($looksLikeEpisode) {
        $hits = nova_tmdb_search($query, 'tv', $year);
        if ($hits) {
            $tmdbId = (int) $hits[0]['id'];
            if (preg_match('/\bS(\d{1,2})\s?E(\d{1,3})\b/i', $rawTitle, $m)) {
                $r = nova_tmdb_apply_video($videoId, $tmdbId, 'tv', (int) $m[1], (int) $m[2], false);
                return $r['ok'] ? $tmdbId : 0;
            }
        }
    }
    $hits = nova_tmdb_search($query, 'movie', $year);
    if ($hits) {
        $tmdbId = (int) $hits[0]['id'];
        $r = nova_tmdb_apply_video($videoId, $tmdbId, 'movie', 0, 0, false);
        return $r['ok'] ? $tmdbId : 0;
    }
    return 0;
}
