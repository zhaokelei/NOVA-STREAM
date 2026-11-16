<?php
/**
 * Multi-source metadata scraper with DeepSeek (OpenAI-compatible) fallback.
 *
 * Sources (settings.scraper_source):
 *   tmdb   — default, full i18n + cast + artwork (lib/tmdb.php)
 *   tvmaze — no key, TV only, English metadata, wide artwork + cast
 *   omdb   — IMDb data, needs a free key (settings.omdb_key), English only
 *   ai     — DeepSeek chat completion that infers metadata from a filename
 *            (only used when settings.ai_enabled === '1')
 *
 * Search results share one shape: {id,type,title,original,year,overview,poster,rating}.
 */

require_once __DIR__ . '/tmdb.php';

function nova_scraper_settings(): array
{
    static $cache = null;
    if ($cache !== null) {
        return $cache;
    }
    $out = [
        'scraper_source' => 'tmdb',
        'omdb_key'       => '',
        'ai_enabled'     => '0',
        'ai_key'         => '',
        'ai_base'        => 'https://api.deepseek.com',
        'ai_model'       => 'deepseek-flash',
    ];
    try {
        $keys = array_keys($out);
        $ph = implode(',', array_fill(0, count($keys), '?'));
        $stmt = nova_db()->prepare("SELECT k, v FROM settings WHERE k IN ($ph)");
        $stmt->execute($keys);
        foreach ($stmt->fetchAll(PDO::FETCH_KEY_PAIR) as $k => $v) {
            $v = trim((string) $v);
            if ($v !== '') {
                $out[$k] = $v;
            }
        }
    } catch (Throwable $e) {
        // settings table missing — defaults only
    }
    $out['scraper_source'] = in_array($out['scraper_source'], ['tmdb', 'tvmaze', 'omdb', 'ai'], true)
        ? $out['scraper_source'] : 'tmdb';
    return $cache = $out;
}

function nova_scraper_http_json(string $url, array $httpOpts = []): ?array
{
    $ctx = stream_context_create(['http' => array_merge([
        'timeout' => 20,
        'header'  => "User-Agent: nova-stream/1.0\r\nAccept: application/json\r\n",
        'ignore_errors' => true,
    ], $httpOpts)]);
    $raw = @file_get_contents($url, false, $ctx);
    if ($raw === false) {
        return null;
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

/** Merge a per-language value map into a row's *_i18n JSON column. */
function nova_scraper_merge_i18n(array $row, string $field, array $values, bool $overwrite): string
{
    $map = json_decode((string) ($row[$field . '_i18n'] ?? ''), true) ?: [];
    foreach ($values as $lang => $v) {
        $v = trim((string) $v);
        if ($v === '') {
            continue;
        }
        if ($overwrite || !isset($map[$lang]) || trim((string) $map[$lang]) === '') {
            $map[$lang] = $v;
        }
    }
    return json_encode($map, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/** Download any remote image into the local posters tree. */
function nova_scraper_download(string $url, string $destAbs): bool
{
    if (!preg_match('#^https?://#', $url)) {
        return false;
    }
    if (is_file($destAbs) && filesize($destAbs) > 2048) {
        return true;
    }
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

function nova_scraper_search(string $query, string $type, int $year = 0): array
{
    $src = nova_scraper_settings()['scraper_source'];
    $type = $type === 'movie' ? 'movie' : 'tv';
    if ($src === 'tmdb') {
        return nova_tmdb_search($query, $type, $year);
    }
    if ($src === 'tvmaze') {
        if ($type !== 'tv') {
            return []; // TVmaze is television-only
        }
        $data = nova_scraper_http_json(
            'https://api.tvmaze.com/search/shows?q=' . rawurlencode($query)
        );
        $out = [];
        foreach (($data ?: []) as $hit) {
            $show = $hit['show'] ?? [];
            if (!$show) {
                continue;
            }
            $out[] = [
                'id'       => (int) $show['id'],
                'type'     => 'tv',
                'title'    => (string) ($show['name'] ?? ''),
                'original' => (string) ($show['name'] ?? ''),
                'year'     => (int) substr((string) ($show['premiered'] ?? ''), 0, 4),
                'overview' => trim(strip_tags((string) ($show['summary'] ?? ''))),
                'poster'   => (string) ($show['image']['medium'] ?? ($show['image']['original'] ?? '')),
                'rating'   => (string) round((float) ($show['rating']['average'] ?? 0), 1),
                'popularity' => 0,
            ];
        }
        return $out;
    }
    if ($src === 'omdb') {
        $key = nova_scraper_settings()['omdb_key'];
        if ($key === '') {
            return [];
        }
        $params = ['apikey' => $key, 's' => $query, 'type' => $type === 'movie' ? 'movie' : 'series'];
        if ($year > 0) {
            $params['y'] = (string) $year;
        }
        $data = nova_scraper_http_json('https://www.omdbapi.com/?' . http_build_query($params));
        $out = [];
        foreach ((($data['Search'] ?? []) ?: []) as $r) {
            $out[] = [
                'id'       => (string) ($r['imdbID'] ?? ''),   // imdb id as the reference
                'type'     => $type,
                'title'    => (string) ($r['Title'] ?? ''),
                'original' => (string) ($r['Title'] ?? ''),
                'year'     => (int) substr((string) ($r['Year'] ?? ''), 0, 4),
                'overview' => '',
                'poster'   => (string) ($r['Poster'] ?? ''),
                'rating'   => '',
                'popularity' => 0,
            ];
        }
        return $out;
    }
    return []; // 'ai' has no searchable catalog
}

/* ------------------------------------------------------------------ tvmaze */

function nova_tvmaze_apply_video(int $videoId, int $showId, int $season, int $episode, bool $overwrite): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $show = nova_scraper_http_json("https://api.tvmaze.com/shows/$showId?embed=cast");
    if (!$show) {
        return ['ok' => false, 'error' => 'tvmaze fetch failed'];
    }

    $titleI18n = nova_scraper_merge_i18n($row, 'title', ['en' => $show['name'] ?? ''], $overwrite);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', ['en' => trim(strip_tags((string) ($show['summary'] ?? '')))], $overwrite);

    $wideRel = $row['poster_wide'];
    $img = (string) ($show['image']['original'] ?? ($show['image']['medium'] ?? ''));
    if (($overwrite || $wideRel === '' || $wideRel === null) && $img !== '') {
        $dest = NOVA_POSTERS . '/' . $row['slug'] . '-wide.jpg';
        if (nova_scraper_download($img, $dest)) {
            $wideRel = 'posters/' . $row['slug'] . '-wide.jpg';
        }
    }

    // Episode title/summary (English).
    $epOv = [];
    $epT = [];
    if ($season > 0 && $episode > 0) {
        $ep = nova_scraper_http_json('https://api.tvmaze.com/shows/' . $showId
            . '/episodebynumber?' . http_build_query(['season' => $season, 'number' => $episode]));
        if ($ep) {
            $epT = ['en' => (string) ($ep['name'] ?? '')];
            $epOv = ['en' => trim(strip_tags((string) ($ep['summary'] ?? '')))];
        }
    }

    // Cast: strip slug chars from person ids to stay filename-safe.
    $cast = [];
    $dir = NOVA_ROOT . '/media/cast';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    foreach ((($show['_embedded']['cast'] ?? []) ?: []) as $i => $c) {
        if ($i >= 14) {
            break;
        }
        $imgRel = '';
        $pimg = (string) ($c['person']['image']['medium'] ?? '');
        $pid = (int) ($c['person']['id'] ?? 0);
        if ($pimg !== '' && $pid > 0) {
            $dest = $dir . '/tvmaze' . $showId . '_' . $pid . '.jpg';
            if (nova_scraper_download($pimg, $dest)) {
                $imgRel = 'media/cast/' . basename($dest);
            }
        }
        $cast[] = [
            'name'      => (string) ($c['person']['name'] ?? ''),
            'character' => (string) ($c['character']['name'] ?? ''),
            'img'       => $imgRel,
        ];
    }

    $pdo->prepare(
        "UPDATE videos SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), rating = COALESCE(NULLIF(?, ''), rating),
            genres = COALESCE(NULLIF(?, ''), genres), tmdb_id = ?, tmdb_type = 'tv',
            cast_json = ?, poster_wide = ? WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) substr((string) ($show['premiered'] ?? ''), 0, 4),
        (string) round((float) ($show['rating']['average'] ?? 0), 1),
        implode(', ', array_map(static fn ($g) => (string) $g['name'], ($show['genres'] ?? []) ?: [])),
        $showId,
        json_encode($cast, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $wideRel,
        $videoId,
    ]);

    // Also back-fill the parent series when it has no metadata yet.
    if (!empty($row['series_id'])) {
        nova_tvmaze_apply_series((int) $row['series_id'], $showId, false);
    }
    return ['ok' => true, 'episode' => $epT['en'] ?? '', 'episodeOverview' => $epOv['en'] ?? ''];
}

function nova_tvmaze_apply_series(int $seriesId, int $showId, bool $overwrite): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM series WHERE id = ?');
    $stmt->execute([$seriesId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $show = nova_scraper_http_json("https://api.tvmaze.com/shows/$showId?embed=cast");
    if (!$show) {
        return ['ok' => false, 'error' => 'tvmaze fetch failed'];
    }
    $titleI18n = nova_scraper_merge_i18n($row, 'title', ['en' => $show['name'] ?? ''], $overwrite);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', ['en' => trim(strip_tags((string) ($show['summary'] ?? '')))], $overwrite);

    $backRel = $row['backdrop'];
    $img = (string) ($show['image']['original'] ?? ($show['image']['medium'] ?? ''));
    if (($overwrite || $backRel === '' || $backRel === null) && $img !== '') {
        $dest = NOVA_POSTERS . '/series-' . $row['slug'] . '-back.jpg';
        if (nova_scraper_download($img, $dest)) {
            $backRel = 'posters/series-' . $row['slug'] . '-back.jpg';
        }
    }

    $cast = [];
    $dir = NOVA_ROOT . '/media/cast';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    foreach ((($show['_embedded']['cast'] ?? []) ?: []) as $i => $c) {
        if ($i >= 14) {
            break;
        }
        $imgRel = '';
        $pimg = (string) ($c['person']['image']['medium'] ?? '');
        $pid = (int) ($c['person']['id'] ?? 0);
        if ($pimg !== '' && $pid > 0) {
            $dest = $dir . '/tvmaze' . $showId . '_' . $pid . '.jpg';
            if (nova_scraper_download($pimg, $dest)) {
                $imgRel = 'media/cast/' . basename($dest);
            }
        }
        $cast[] = [
            'name'      => (string) ($c['person']['name'] ?? ''),
            'character' => (string) ($c['character']['name'] ?? ''),
            'img'       => $imgRel,
        ];
    }

    $pdo->prepare(
        "UPDATE series SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), rating = COALESCE(NULLIF(?, ''), rating),
            genres = COALESCE(NULLIF(?, ''), genres), tmdb_id = ?, tmdb_type = 'tv',
            cast_json = ?, backdrop = ? WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) substr((string) ($show['premiered'] ?? ''), 0, 4),
        (string) round((float) ($show['rating']['average'] ?? 0), 1),
        implode(', ', array_map(static fn ($g) => (string) $g['name'], ($show['genres'] ?? []) ?: [])),
        $showId,
        json_encode($cast, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $backRel,
        $seriesId,
    ]);
    return ['ok' => true, 'title' => (string) ($show['name'] ?? ''), 'year' => (int) substr((string) ($show['premiered'] ?? ''), 0, 4)];
}

/* -------------------------------------------------------------------- omdb */

function nova_omdb_apply_video(int $videoId, string $imdbId, int $season, int $episode, bool $overwrite): array
{
    $pdo = nova_db();
    $key = nova_scraper_settings()['omdb_key'];
    if ($key === '') {
        return ['ok' => false, 'error' => 'omdb key missing'];
    }
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }

    $isEpisode = $season > 0 && $episode > 0;
    $params = $isEpisode
        ? ['apikey' => $key, 'i' => '', 'Season' => (string) $season, 'Episode' => (string) $episode]
        : ['apikey' => $key, 'i' => $imdbId, 'plot' => 'full'];
    if ($isEpisode) {
        // OMDb wants the series title or its imdb id when fetching an episode.
        $params['i'] = $imdbId;
        unset($params['plot']);
    }
    $d = nova_scraper_http_json('https://www.omdbapi.com/?' . http_build_query($params));
    if (!$d || ($d['Response'] ?? 'True') !== 'True') {
        return ['ok' => false, 'error' => 'omdb fetch failed'];
    }

    $titleI18n = nova_scraper_merge_i18n($row, 'title', ['en' => (string) ($d['Title'] ?? '')], $overwrite);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', ['en' => (string) ($d['Plot'] ?? '')], $overwrite);

    $posterRel = $row['poster'];
    $img = (string) ($d['Poster'] ?? '');
    if (($overwrite || $posterRel === '' || $posterRel === null) && preg_match('#^https://#', $img)) {
        $dest = NOVA_POSTERS . '/' . $row['slug'] . '.jpg';
        if (nova_scraper_download($img, $dest)) {
            $posterRel = 'posters/' . $row['slug'] . '.jpg';
        }
    }

    // "Actor1, Actor2, ..." — no portrait images available on OMDb.
    $cast = [];
    foreach (array_slice(array_map('trim', explode(',', (string) ($d['Actors'] ?? ''))), 0, 14) as $name) {
        if ($name !== '') {
            $cast[] = ['name' => $name, 'character' => '', 'img' => ''];
        }
    }

    $isMovie = ($d['Type'] ?? 'movie') !== 'series';
    $pdo->prepare(
        "UPDATE videos SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), rating = COALESCE(NULLIF(?, ''), rating),
            genres = COALESCE(NULLIF(?, ''), genres), tmdb_id = ?, tmdb_type = ?,
            cast_json = ?, poster = ? WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) substr((string) ($d['Year'] ?? ''), 0, 4),
        (string) ($d['imdbRating'] ?? ''),
        (string) ($d['Genre'] ?? ''),
        $imdbId !== '' && ctype_digit($imdbId) ? (int) $imdbId : 0,
        $isMovie ? 'movie' : 'tv',
        json_encode($cast, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $posterRel,
        $videoId,
    ]);
    return ['ok' => true, 'episode' => (string) ($d['Title'] ?? ''), 'episodeOverview' => (string) ($d['Plot'] ?? '')];
}

function nova_omdb_apply_series(int $seriesId, string $imdbId, bool $overwrite): array
{
    $pdo = nova_db();
    $key = nova_scraper_settings()['omdb_key'];
    if ($key === '') {
        return ['ok' => false, 'error' => 'omdb key missing'];
    }
    $stmt = $pdo->prepare('SELECT * FROM series WHERE id = ?');
    $stmt->execute([$seriesId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $d = nova_scraper_http_json('https://www.omdbapi.com/?' . http_build_query([
        'apikey' => $key, 'i' => $imdbId, 'plot' => 'full',
    ]));
    if (!$d || ($d['Response'] ?? 'True') !== 'True') {
        return ['ok' => false, 'error' => 'omdb fetch failed'];
    }
    $titleI18n = nova_scraper_merge_i18n($row, 'title', ['en' => (string) ($d['Title'] ?? '')], $overwrite);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', ['en' => (string) ($d['Plot'] ?? '')], $overwrite);

    $posterRel = $row['poster'];
    $img = (string) ($d['Poster'] ?? '');
    if (($overwrite || $posterRel === '' || $posterRel === null) && preg_match('#^https://#', $img)) {
        $dest = NOVA_POSTERS . '/series-' . $row['slug'] . '.jpg';
        if (nova_scraper_download($img, $dest)) {
            $posterRel = 'posters/series-' . $row['slug'] . '.jpg';
        }
    }

    $cast = [];
    foreach (array_slice(array_map('trim', explode(',', (string) ($d['Actors'] ?? ''))), 0, 14) as $name) {
        if ($name !== '') {
            $cast[] = ['name' => $name, 'character' => '', 'img' => ''];
        }
    }

    $pdo->prepare(
        "UPDATE series SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), rating = COALESCE(NULLIF(?, ''), rating),
            genres = COALESCE(NULLIF(?, ''), genres), tmdb_id = ?, tmdb_type = 'tv',
            cast_json = ?, poster = ? WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) substr((string) ($d['Year'] ?? ''), 0, 4),
        (string) ($d['imdbRating'] ?? ''),
        (string) ($d['Genre'] ?? ''),
        $imdbId !== '' && ctype_digit($imdbId) ? (int) $imdbId : 0,
        json_encode($cast, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $posterRel,
        $seriesId,
    ]);
    return ['ok' => true, 'title' => (string) ($d['Title'] ?? ''), 'year' => (int) substr((string) ($d['Year'] ?? ''), 0, 4)];
}

/* ---------------------------------------------------------------------- ai */

/** Fetch the live model list from the configured OpenAI-compatible endpoint. */
function nova_ai_models(): array
{
    $s = nova_scraper_settings();
    if ($s['ai_key'] === '') {
        return [];
    }
    $base = rtrim($s['ai_base'] !== '' ? $s['ai_base'] : 'https://api.deepseek.com', '/');
    $ctx = stream_context_create(['http' => [
        'method'  => 'GET',
        'header'  => "Authorization: Bearer " . $s['ai_key'] . "\r\n",
        'timeout' => 15,
        'ignore_errors' => true,
    ]]);
    $raw = @file_get_contents($base . '/models', false, $ctx);
    if ($raw === false) {
        return [];
    }
    $d = json_decode($raw, true);
    $out = [];
    foreach ((array) ($d['data'] ?? []) as $m) {
        $id = trim((string) ($m['id'] ?? ''));
        if ($id === '') {
            continue;
        }
        $name = trim((string) ($m['name'] ?? ''));
        $out[] = ['id' => $id, 'name' => $name !== '' && $name !== $id ? $name : ''];
    }
    return $out;
}

/** One DeepSeek (OpenAI-compatible) chat completion. $force skips the enabled check (admin "test" button). */
function nova_ai_chat(string $userPrompt, string $systemPrompt, bool $force = false): array
{
    $s = nova_scraper_settings();
    if ((!$force && $s['ai_enabled'] !== '1') || $s['ai_key'] === '') {
        return ['error' => 'AI 未开启或未配置密钥'];
    }
    $body = json_encode([
        'model'       => $s['ai_model'] ?: 'deepseek-flash',
        'messages'    => [
            ['role' => 'system', 'content' => $systemPrompt],
            ['role' => 'user',   'content' => $userPrompt],
        ],
        'temperature' => 0.3,
        'max_tokens'  => 2000,
    ], JSON_UNESCAPED_UNICODE);
    $ctx = stream_context_create(['http' => [
        'method'  => 'POST',
        'header'  => "Content-Type: application/json\r\n"
                   . "Authorization: Bearer " . $s['ai_key'] . "\r\n",
        'content' => $body,
        'timeout' => 90,
        'ignore_errors' => true,
    ]]);
    $raw = @file_get_contents(rtrim($s['ai_base'], '/') . '/chat/completions', false, $ctx);
    if ($raw === false) {
        return ['error' => '请求失败（网络或密钥错误）'];
    }
    $data = json_decode($raw, true);
    $txt = (string) ($data['choices'][0]['message']['content'] ?? '');
    if ($txt === '') {
        return ['error' => 'AI 返回为空', 'raw' => mb_substr($raw, 0, 300)];
    }
    return ['ok' => true, 'text' => $txt];
}

/** Ask the model for structured metadata, return the decoded JSON array. */
function nova_ai_enrich(string $filename): array
{
    $langs = 'zh, en, ja, ko, es, fr, de, ru, fil';
    $sys = "You are a film/TV metadata assistant. Given a video release filename, "
         . "identify the work and return STRICT JSON only (no markdown fences):\n"
         . '{"type":"tv|movie","year":1990,"original":"Original English title",'
         . '"title":{"zh":"","en":"","ja":"","ko":"","es":"","fr":"","de":"","ru":"","fil":""},'
         . '"overview":{"zh":"","en":"","ja":"","ko":"","es":"","fr":"","de":"","ru":"","fil":""},'
         . '"genres":["Drama"]}\n'
         . "Rules: title/overview objects must contain exactly these keys: $langs. "
         . "Overview 60-120 words each, write naturally per language (fil = Filipino). "
         . "If unsure about the exact work, still give your best guess and keep the filename's title hint. "
         . "No commentary outside the JSON.";
    $r = nova_ai_chat('Filename: ' . $filename, $sys);
    if (empty($r['ok'])) {
        return $r;
    }
    if (!preg_match('/\{.*\}/s', $r['text'], $m)) {
        return ['error' => 'AI 返回无法解析'];
    }
    $data = json_decode($m[0], true);
    if (!is_array($data) || !isset($data['title']['en'])) {
        return ['error' => 'AI 返回缺少 title.en'];
    }
    return ['ok' => true, 'data' => $data];
}

/** Apply AI-inferred metadata to a video row (and its parent series). */
function nova_ai_apply_video(int $videoId, string $filename = ''): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    $filename = $filename !== '' ? $filename : (string) $row['title_en'];
    $r = nova_ai_enrich(nova_tmdb_clean_filename($filename));
    if (empty($r['ok'])) {
        return $r;
    }
    $d = $r['data'];

    $titleI18n = nova_scraper_merge_i18n($row, 'title', (array) ($d['title'] ?? []), true);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', (array) ($d['overview'] ?? []), true);
    $type = ($d['type'] ?? 'movie') === 'tv' ? 'tv' : 'movie';
    $pdo->prepare(
        "UPDATE videos SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), genres = COALESCE(NULLIF(?, ''), genres),
            tmdb_type = COALESCE(NULLIF(tmdb_type, ''), ?) WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) ($d['year'] ?? 0),
        implode(', ', array_map('strval', (array) ($d['genres'] ?? []))),
        $type,
        $videoId,
    ]);

    // Give the parent series the same title/overview when it looks bare.
    if (!empty($row['series_id'])) {
        nova_ai_apply_series((int) $row['series_id'], $d);
    }
    return ['ok' => true, 'title' => (string) ($d['title']['en'] ?? ''), 'year' => (int) ($d['year'] ?? 0)];
}

function nova_ai_apply_series(int $seriesId, array $d = null, string $titleHint = ''): array
{
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM series WHERE id = ?');
    $stmt->execute([$seriesId]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['ok' => false, 'error' => 'not found'];
    }
    if ($d === null) {
        $r = nova_ai_enrich($titleHint !== '' ? $titleHint : (string) $row['title_en']);
        if (empty($r['ok'])) {
            return $r;
        }
        $d = $r['data'];
    }
    $titleI18n = nova_scraper_merge_i18n($row, 'title', (array) ($d['title'] ?? []), false);
    $ovI18n = nova_scraper_merge_i18n($row, 'overview', (array) ($d['overview'] ?? []), false);
    $pdo->prepare(
        "UPDATE series SET title_i18n = ?, overview_i18n = ?,
            year = COALESCE(NULLIF(?, 0), year), genres = COALESCE(NULLIF(?, ''), genres) WHERE id = ?"
    )->execute([
        $titleI18n, $ovI18n,
        (int) ($d['year'] ?? 0),
        implode(', ', array_map('strval', (array) ($d['genres'] ?? []))),
        $seriesId,
    ]);
    return ['ok' => true];
}

/* ------------------------------------------------------- unified dispatch */

function nova_scraper_apply_video(int $videoId, $ref, string $type = '', int $season = 1, int $episode = 0, bool $overwrite = false): array
{
    $src = nova_scraper_settings()['scraper_source'];
    switch ($src) {
        case 'tvmaze':
            return nova_tvmaze_apply_video($videoId, (int) $ref, $season, $episode, $overwrite);
        case 'omdb':
            return nova_omdb_apply_video($videoId, (string) $ref, $season, $episode, $overwrite);
        case 'ai':
            return nova_ai_apply_video($videoId);
        default:
            return nova_tmdb_apply_video($videoId, (int) $ref, $type ?: 'tv', $season, $episode, $overwrite);
    }
}

function nova_scraper_apply_series(int $seriesId, $ref, bool $overwrite = false): array
{
    $src = nova_scraper_settings()['scraper_source'];
    switch ($src) {
        case 'tvmaze':
            return nova_tvmaze_apply_series($seriesId, (int) $ref, $overwrite);
        case 'omdb':
            return nova_omdb_apply_series($seriesId, (string) $ref, $overwrite);
        case 'ai':
            return nova_ai_apply_series($seriesId, null, (string) $ref);
        default:
            return nova_tmdb_apply_series($seriesId, (int) $ref, $overwrite);
    }
}

/** Post-transcode auto match, dispatched by the configured source.
 *  Returns >0 = catalog hit applied, -1 = AI enriched, 0 = nothing matched. */
function nova_scraper_autoid_any(int $videoId): int
{
    $src = nova_scraper_settings()['scraper_source'];
    if ($src === 'tmdb') {
        return nova_tmdb_autoid_video($videoId);
    }
    $pdo = nova_db();
    $stmt = $pdo->prepare('SELECT * FROM videos WHERE id = ?');
    $stmt->execute([$videoId]);
    $row = $stmt->fetch();
    if (!$row) {
        return 0;
    }
    $parts = nova_tmdb_split_year(nova_tmdb_clean_filename((string) $row['title_en']));
    $query = trim((string) $row['title_en']) ?: $parts['title'];
    $year = $parts['year'];
    if ($query === '') {
        return 0;
    }
    $type = preg_match('/\bS\d{1,2}\s?E\d{1,3}\b/i', (string) $row['title_en']) ? 'tv' : 'movie';
    $hits = nova_scraper_search($query, $type, $year);
    if (!$hits) {
        // AI fallback when enabled and the catalog search came up empty.
        if ($src !== 'ai' && nova_scraper_settings()['ai_enabled'] === '1') {
            return !empty(nova_ai_apply_video($videoId)['ok']) ? -1 : 0;
        }
        return 0;
    }
    $hit = $hits[0];
    $season = 1;
    $episode = (int) ($row['episode_no'] ?? 0);
    if (preg_match('/\bS(\d{1,2})\s?E(\d{1,3})\b/i', (string) $row['title_en'], $m)) {
        $season = (int) $m[1];
        $episode = (int) $m[2];
    }
    $r = nova_scraper_apply_video($videoId, $hit['id'], $type, $season, $episode, false);
    return !empty($r['ok']) ? 1 : 0;
}
