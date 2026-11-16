<?php
/**
 * NOVA STREAM — shared bootstrap: database, i18n, auth, small helpers.
 * Everything the front controller and the JSON APIs need lives here.
 */

require_once __DIR__ . '/config.php';

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

/**
 * Supported locales. `match` lists the Accept-Language tags that map onto it;
 * `art` is the closest ArtPlayer UI locale, `html` the <html lang> value.
 */
function nova_langs(): array
{
    static $langs = null;
    if ($langs !== null) {
        return $langs;
    }
    $langs = [
        'zh' => [
            'native' => '中文', 'english' => 'Chinese', 'html' => 'zh-CN', 'art' => 'zh-cn',
            'match' => ['zh', 'zh-cn', 'zh-hans', 'zh-sg', 'zh-my', 'zh-tw', 'zh-hant', 'zh-hk', 'zh-mo'],
        ],
        'en' => [
            'native' => 'English', 'english' => 'English', 'html' => 'en', 'art' => 'en',
            'match' => ['en', 'en-us', 'en-gb', 'en-au', 'en-ca', 'en-nz', 'en-ie', 'en-ph', 'en-in'],
        ],
        'fil' => [
            'native' => 'Filipino', 'english' => 'Filipino', 'html' => 'fil', 'art' => 'en',
            'match' => ['fil', 'tl', 'fil-ph', 'tl-ph', 'phi'],
        ],
        'ja' => [
            'native' => '日本語', 'english' => 'Japanese', 'html' => 'ja', 'art' => 'ja',
            'match' => ['ja', 'jp', 'ja-jp'],
        ],
        'ko' => [
            'native' => '한국어', 'english' => 'Korean', 'html' => 'ko', 'art' => 'ko',
            'match' => ['ko', 'ko-kr', 'kr'],
        ],
        'es' => [
            'native' => 'Español', 'english' => 'Spanish', 'html' => 'es', 'art' => 'es',
            'match' => ['es', 'es-es', 'es-mx', 'es-ar', 'es-419', 'es-co', 'es-cl', 'es-pe'],
        ],
        'fr' => [
            'native' => 'Français', 'english' => 'French', 'html' => 'fr', 'art' => 'fr',
            'match' => ['fr', 'fr-fr', 'fr-ca', 'fr-be', 'fr-ch'],
        ],
        'de' => [
            'native' => 'Deutsch', 'english' => 'German', 'html' => 'de', 'art' => 'de',
            'match' => ['de', 'de-de', 'de-at', 'de-ch'],
        ],
        'ru' => [
            'native' => 'Русский', 'english' => 'Russian', 'html' => 'ru', 'art' => 'ru',
            'match' => ['ru', 'ru-ru', 'ru-by', 'ru-kz'],
        ],
    ];
    return $langs;
}

function nova_supported(): array
{
    return array_keys(nova_langs());
}

function nova_lang_cookie(string $lang): void
{
    if (headers_sent()) {
        return;
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    setcookie('nova_lang', $lang, [
        'expires'  => time() + 31536000,
        'path'     => '/',
        'secure'   => $https,
        'httponly' => false,
        'samesite' => 'Lax',
    ]);
}

/** Pick the best supported locale from an Accept-Language header. */
function nova_negotiate(string $header): string
{
    $langs = nova_langs();
    $ranked = [];
    foreach (explode(',', $header) as $part) {
        $part = trim($part);
        if ($part === '') {
            continue;
        }
        $bits = explode(';', $part);
        $tag = strtolower(trim($bits[0]));
        $q = 1.0;
        foreach (array_slice($bits, 1) as $param) {
            $param = trim($param);
            if (stripos($param, 'q=') === 0) {
                $q = (float) substr($param, 2);
            }
        }
        if ($tag === '' || $tag === '*') {
            continue;
        }
        $ranked[] = [$q, $tag];
    }
    usort($ranked, static fn($a, $b) => $b[0] <=> $a[0]);
    foreach ($ranked as [, $tag]) {
        foreach ($langs as $code => $meta) {
            if (in_array($tag, $meta['match'], true)) {
                return $code;
            }
        }
        // "pt-BR" style fallback: try the primary subtag.
        $primary = explode('-', $tag)[0];
        foreach ($langs as $code => $meta) {
            if (in_array($primary, $meta['match'], true)) {
                return $code;
            }
        }
    }
    return 'en';
}

function nova_lang(): string
{
    static $lang = null;
    if ($lang !== null) {
        return $lang;
    }
    $supported = nova_supported();
    if (isset($_GET['lang']) && in_array($_GET['lang'], $supported, true)) {
        $lang = $_GET['lang'];
        nova_lang_cookie($lang);
        return $lang;
    }
    if (isset($_COOKIE['nova_lang']) && in_array($_COOKIE['nova_lang'], $supported, true)) {
        return $lang = $_COOKIE['nova_lang'];
    }
    return $lang = nova_negotiate($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '');
}

/* ------------------------------------------------------------------ *
 * i18n
 * ------------------------------------------------------------------ */

function nova_read_json(string $file): array
{
    if (!is_file($file)) {
        return [];
    }
    $raw = @file_get_contents($file);
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function nova_dict(?string $lang = null): array
{
    static $cache = [];
    $lang = $lang ?? nova_lang();
    if (!isset($cache[$lang])) {
        $cache[$lang] = nova_read_json(NOVA_I18N . '/' . $lang . '.json');
    }
    return $cache[$lang];
}

/** Translate a key, falling back to English and finally to the key itself. */
function t(string $key, array $vars = []): string
{
    $str = nova_dict()[$key] ?? null;
    if ($str === null) {
        $str = nova_dict('en')[$key] ?? $key;
    }
    if ($vars) {
        foreach ($vars as $k => $v) {
            $str = str_replace('{' . $k . '}', (string) $v, $str);
        }
    }
    return $str;
}

/** Whole dictionary (merged over English) — handed to the browser for JS strings. */
function nova_i18n_payload(): array
{
    return array_merge(nova_dict('en'), nova_dict());
}

/**
 * ArtPlayer language code. The bundled build carries an English table and a
 * built-in "zh-cn" one, so Chinese uses that directly.
 */
function nova_art_lang(): string
{
    return nova_lang() === 'zh' ? 'zh-cn' : nova_lang();
}

/**
 * ArtPlayer `i18n` option: a map of language code => string table. Empty for
 * English (bundle default) and for Chinese (built-in table).
 *
 * @return array|object
 */
function nova_art_i18n()
{
    $lang = nova_lang();
    if ($lang === 'en' || $lang === 'zh') {
        return new stdClass(); // encodes as {} so the JS option stays an object
    }
    $tables = require NOVA_LIB . '/art_i18n.php';
    $table = $tables[$lang] ?? [];
    return $table ? [$lang => $table] : new stdClass();
}

/* ------------------------------------------------------------------ *
 * Database
 * ------------------------------------------------------------------ */

function nova_db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    if (!is_dir(NOVA_DATA)) {
        @mkdir(NOVA_DATA, 0775, true);
    }
    $pdo = new PDO('sqlite:' . NOVA_DB, null, null, [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode=WAL');
    $pdo->exec('PRAGMA busy_timeout=8000');
    $pdo->exec('PRAGMA foreign_keys=ON');
    nova_migrate($pdo);
    return $pdo;
}

function nova_migrate(PDO $pdo): void
{
    $stamp = NOVA_DATA . '/.schema';
    $version = '2026-11-17-3';
    if (is_file($stamp) && trim((string) @file_get_contents($stamp)) === $version) {
        return;
    }
    $pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS admins (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT UNIQUE NOT NULL,
    pass_hash  TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    csrf       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ua         TEXT
);
CREATE TABLE IF NOT EXISTS series (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    slug          TEXT UNIQUE NOT NULL,
    title_en      TEXT NOT NULL,
    title_native  TEXT,
    overview_en   TEXT,
    overview_native TEXT,
    title_i18n    TEXT,
    overview_i18n TEXT,
    poster        TEXT,
    backdrop      TEXT,
    year          INTEGER,
    rating        TEXT,
    genres        TEXT,
    status        TEXT NOT NULL DEFAULT 'draft',
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    published_at  INTEGER
);
CREATE TABLE IF NOT EXISTS videos (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    slug          TEXT UNIQUE NOT NULL,
    series_id     INTEGER REFERENCES series(id) ON DELETE CASCADE,
    episode_no    INTEGER,
    title_en      TEXT NOT NULL,
    title_native  TEXT,
    overview_en   TEXT,
    overview_native TEXT,
    title_i18n    TEXT,
    overview_i18n TEXT,
    poster        TEXT,
    poster_wide   TEXT,
    src_mp4       TEXT,
    hls_path      TEXT,
    duration      REAL,
    width         INTEGER,
    height        INTEGER,
    codec         TEXT,
    kbps          INTEGER,
    size_bytes    INTEGER,
    status        TEXT NOT NULL DEFAULT 'draft',
    progress      INTEGER NOT NULL DEFAULT 0,
    error         TEXT,
    views         INTEGER NOT NULL DEFAULT 0,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    published_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_videos_series ON videos(series_id, episode_no);
CREATE INDEX IF NOT EXISTS idx_videos_status ON videos(status, published_at);
CREATE TABLE IF NOT EXISTS subtitles (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    lang     TEXT NOT NULL,
    path     TEXT NOT NULL,
    UNIQUE(video_id, lang)
);
CREATE TABLE IF NOT EXISTS settings (
    k TEXT PRIMARY KEY,
    v TEXT
);
SQL
    );

    // Additive migrations for databases created by an earlier version:
    // per-language content titles live in JSON columns, so adding a language
    // never needs a schema change.
    foreach ([['series', 'title_i18n'], ['series', 'overview_i18n'],
              ['videos', 'title_i18n'], ['videos', 'overview_i18n']] as $spec) {
        [$table, $column] = $spec;
        $cols = $pdo->query('PRAGMA table_info(' . $table . ')')->fetchAll();
        if (!in_array($column, array_column($cols, 'name'), true)) {
            $pdo->exec('ALTER TABLE ' . $table . ' ADD COLUMN ' . $column . ' TEXT');
        }
    }

    // TMDB integration columns (ids, cached cast, per-video display fields).
    foreach ([['series', 'tmdb_id', 'INTEGER'], ['series', 'tmdb_type', 'TEXT'],
              ['series', 'cast_json', 'TEXT'],
              ['videos', 'tmdb_id', 'INTEGER'], ['videos', 'tmdb_type', 'TEXT'],
              ['videos', 'cast_json', 'TEXT'], ['videos', 'year', 'INTEGER'],
              ['videos', 'rating', 'TEXT'], ['videos', 'genres', 'TEXT']] as $spec) {
        [$table, $column, $ddl] = $spec;
        $cols = $pdo->query('PRAGMA table_info(' . $table . ')')->fetchAll();
        if (!in_array($column, array_column($cols, 'name'), true)) {
            $pdo->exec('ALTER TABLE ' . $table . ' ADD COLUMN ' . $column . ' ' . $ddl);
        }
    }

    // Homepage "featured" carousel flag on both content tables.
    foreach ([['series', 'featured', 'INTEGER NOT NULL DEFAULT 0'],
              ['videos', 'featured', 'INTEGER NOT NULL DEFAULT 0']] as $spec) {
        [$table, $column, $ddl] = $spec;
        $cols = $pdo->query('PRAGMA table_info(' . $table . ')')->fetchAll();
        if (!in_array($column, array_column($cols, 'name'), true)) {
            $pdo->exec('ALTER TABLE ' . $table . ' ADD COLUMN ' . $column . ' ' . $ddl);
        }
    }

    // Key/value settings store (admin-configurable TMDB token etc.).
    $pdo->exec('CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)');

    @file_put_contents($stamp, $version);
}

/* ------------------------------------------------------------------ *
 * Auth
 * ------------------------------------------------------------------ */

function nova_cookie_options(int $expires): array
{
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    return [
        'expires'  => $expires,
        'path'     => '/',
        'secure'   => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ];
}

function nova_current_admin(): ?array
{
    static $admin = false;
    if ($admin !== false) {
        return $admin;
    }
    $token = $_COOKIE['nova_sess'] ?? '';
    if ($token === '' || !preg_match('/^[a-f0-9]{64}$/', $token)) {
        return $admin = null;
    }
    $stmt = nova_db()->prepare(
        'SELECT s.token, s.csrf, s.expires_at, a.id, a.username
           FROM sessions s JOIN admins a ON a.id = s.admin_id
          WHERE s.token = ?'
    );
    $stmt->execute([$token]);
    $row = $stmt->fetch();
    if (!$row || (int) $row['expires_at'] < time()) {
        return $admin = null;
    }
    return $admin = $row;
}

function nova_login(string $username, string $password): ?array
{
    $stmt = nova_db()->prepare('SELECT * FROM admins WHERE username = ?');
    $stmt->execute([$username]);
    $row = $stmt->fetch();
    if (!$row || !password_verify($password, $row['pass_hash'])) {
        return null;
    }
    $token = bin2hex(random_bytes(32));
    $csrf  = bin2hex(random_bytes(16));
    $ttl   = 60 * 60 * 24 * 30;
    nova_db()->prepare(
        'INSERT INTO sessions (token, admin_id, csrf, created_at, expires_at, ua) VALUES (?,?,?,?,?,?)'
    )->execute([
        $token, $row['id'], $csrf, time(), time() + $ttl,
        substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200),
    ]);
    setcookie('nova_sess', $token, nova_cookie_options(time() + $ttl));
    return ['username' => $row['username'], 'csrf' => $csrf];
}

function nova_logout(): void
{
    $token = $_COOKIE['nova_sess'] ?? '';
    if ($token !== '') {
        nova_db()->prepare('DELETE FROM sessions WHERE token = ?')->execute([$token]);
    }
    setcookie('nova_sess', '', nova_cookie_options(time() - 3600));
}

function nova_require_admin(): array
{
    $admin = nova_current_admin();
    if (!$admin) {
        nova_json(['error' => 'unauthorized'], 401);
        exit;
    }
    // Read-only endpoints are exempt from CSRF: they never mutate state and stay
    // pollable with a plain GET. Everything else must echo the session token.
    $readOnly = ['me', 'videos', 'series_list', 'series_get', 'job', 'jobs', 'stats',
                 'server_stats', 'scraper_search', 'ai_models', 'sub_list'];
    $action = (string) ($_GET['a'] ?? '');
    $isRead = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && in_array($action, $readOnly, true);
    if (!$isRead) {
        $sent = $_SERVER['HTTP_X_NOVA_CSRF'] ?? '';
        if (!hash_equals($admin['csrf'], (string) $sent)) {
            nova_json(['error' => 'csrf'], 403);
            exit;
        }
    }
    return $admin;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function h($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function nova_json($data, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    // Always terminate: a JSON response must never be followed by another one.
    exit;
}

function nova_redirect(string $url, int $code = 302): void
{
    header('Location: ' . $url, true, $code);
    exit;
}

function nova_url(string $path = '/'): string
{
    return NOVA_BASE . '/' . ltrim($path, '/');
}

function nova_post_json(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function nova_slugify(string $text, string $fallback = 'video'): string
{
    $slug = strtolower(trim($text));
    $slug = preg_replace('/[^a-z0-9]+/', '-', $slug) ?? '';
    $slug = trim($slug, '-');
    if ($slug === '') {
        $slug = $fallback . '-' . substr(bin2hex(random_bytes(3)), 0, 6);
    }
    return substr($slug, 0, 60);
}

function nova_unique_slug(string $table, string $base, ?int $ignoreId = null): string
{
    $pdo = nova_db();
    $slug = $base;
    for ($i = 2; $i < 500; $i++) {
        $sql = "SELECT id FROM {$table} WHERE slug = ?" . ($ignoreId ? ' AND id <> ?' : '');
        $stmt = $pdo->prepare($sql);
        $stmt->execute($ignoreId ? [$slug, $ignoreId] : [$slug]);
        if (!$stmt->fetch()) {
            return $slug;
        }
        $slug = $base . '-' . $i;
    }
    return $base . '-' . substr(bin2hex(random_bytes(3)), 0, 6);
}

function nova_fmt_duration(?float $seconds): string
{
    if (!$seconds || $seconds <= 0) {
        return '—';
    }
    $s = (int) round($seconds);
    $h = intdiv($s, 3600);
    $m = intdiv($s % 3600, 60);
    if ($h > 0) {
        return $h . 'h ' . $m . 'm';
    }
    return max(1, $m) . 'm';
}

function nova_minutes(?float $seconds): int
{
    return $seconds ? (int) round($seconds / 60) : 0;
}

function nova_free_bytes(): int
{
    $free = @disk_free_space(NOVA_ROOT);
    return $free === false ? 0 : (int) $free;
}

function nova_human_bytes($bytes): string
{
    $b = (float) $bytes;
    if ($b >= 1073741824) {
        return number_format($b / 1073741824, 2) . ' GB';
    }
    if ($b >= 1048576) {
        return number_format($b / 1048576, 1) . ' MB';
    }
    if ($b >= 1024) {
        return number_format($b / 1024, 0) . ' KB';
    }
    return (string) (int) $b . ' B';
}

/** Localised title/overview pick: native text when the visitor reads it. */
/**
 * Resolve a localised content field (title / overview) for the active language.
 *
 * Order: exact language → English translation → legacy *_native → *_en base.
 * Content translations are stored as a JSON map in <field>_i18n, e.g.
 * {"en":"The Red Serpent","zh":"红色毒蛇","ja":"赤い蛇"}.
 */
/* ------------------------------------------------------------ site identity */

/** Admin-configurable site identity (settings table), cached per request. */
function nova_site_settings(): array
{
    static $cache = null;
    if ($cache !== null) {
        return $cache;
    }
    $out = [
        'site_title'   => NOVA_TITLE,
        'site_tagline' => '', // '' = keep the built-in i18n tagline
        'site_accent'  => '#ff4757',
        'site_icon'    => '', // data URI for favicon / brand mark
    ];
    try {
        $rows = nova_db()->query(
            "SELECT k, v FROM settings WHERE k IN ('site_title','site_tagline','site_accent','site_icon')"
        )->fetchAll(PDO::FETCH_KEY_PAIR);
    } catch (Throwable $e) {
        $rows = [];
    }
    foreach ($out as $k => $d) {
        $v = trim((string) ($rows[$k] ?? ''));
        if ($v !== '') {
            $out[$k] = $v;
        }
    }
    return $cache = $out;
}

function nova_site_title(): string
{
    return nova_site_settings()['site_title'];
}

function nova_site_tagline(): string
{
    $s = nova_site_settings();
    return $s['site_tagline'] !== '' ? $s['site_tagline'] : t('site.tagline');
}

function nova_site_accent(): string
{
    return nova_site_settings()['site_accent'];
}

function nova_site_icon(): string
{
    return nova_site_settings()['site_icon'];
}

function nova_field(array $row, string $field): string
{
    $lang = nova_lang();
    $map = [];
    $raw = (string) ($row[$field . '_i18n'] ?? '');
    if ($raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            $map = $decoded;
        }
    }
    if ($map) {
        // A translation map exists — trust it. Never leak one language's
        // legacy *_native string to a different language; fall back to English.
        if ($lang !== 'en' && isset($map[$lang]) && trim((string) $map[$lang]) !== '') {
            return (string) $map[$lang];
        }
        if (isset($map['en']) && trim((string) $map['en']) !== '') {
            return (string) $map['en'];
        }
        return (string) ($row[$field . '_en'] ?? '');
    }
    $native = (string) ($row[$field . '_native'] ?? '');
    if ($lang !== 'en' && $native !== '') {
        return $native;
    }
    return (string) ($row[$field . '_en'] ?? '');
}

/** Build the public URL for a series or a standalone video. */
function nova_watch_url(array $row, bool $isSeries, ?int $episode = null): string
{
    $url = nova_url('watch/' . ($isSeries ? 's' : 'v') . '/' . $row['slug']);
    if ($episode) {
        $url .= '?ep=' . $episode;
    }
    return $url;
}

/* ------------------------------------------------------------------ *
 * Jobs (transcode progress lives in plain files: cheap to poll)
 * ------------------------------------------------------------------ */

function nova_job_dir(): string
{
    $dir = NOVA_DATA . '/jobs';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

function nova_job_progress(int $videoId): array
{
    $dir = nova_job_dir();
    $prog = $dir . '/' . $videoId . '.prog';
    $out  = ['percent' => 0, 'state' => 'unknown'];
    if (is_file($dir . '/' . $videoId . '.done')) {
        $out['percent'] = 100;
        $out['state'] = 'done';
        return $out;
    }
    if (is_file($dir . '/' . $videoId . '.fail')) {
        $out['state'] = 'failed';
        $out['error'] = trim((string) @file_get_contents($dir . '/' . $videoId . '.fail'));
        return $out;
    }
    if (is_file($prog)) {
        $raw = (string) @file_get_contents($prog);
        if (preg_match_all('/out_time_ms=(\d+)/', $raw, $m)) {
            $done = (int) end($m[1]) / 1000000;
            $stmt = nova_db()->prepare('SELECT duration FROM videos WHERE id = ?');
            $stmt->execute([$videoId]);
            $dur = (float) ($stmt->fetchColumn() ?: 0);
            if ($dur > 0) {
                $out['percent'] = max(0, min(99, (int) floor($done / $dur * 100)));
            }
        }
        $out['state'] = 'running';
        return $out;
    }
    if (is_file(NOVA_DATA . '/queue/' . $videoId . '.job')) {
        $out['state'] = 'queued';
        return $out;
    }
    $out['state'] = 'queued';
    return $out;
}

/**
 * Hand a freshly uploaded video to the transcode queue.
 *
 * php-fpm runs with exec()/shell_exec()/proc_open() disabled by the panel's
 * hardening, so the request must never try to spawn anything. It only drops a
 * marker; nova-worker.service (systemd, running as www) picks markers up one
 * at a time and runs lib/process.php through the CLI binary.
 */
function nova_spawn_transcode(int $videoId): void
{
    $dir = nova_job_dir();
    foreach (['done', 'fail', 'prog'] as $ext) {
        @unlink($dir . '/' . $videoId . '.' . $ext);
    }
    $queue = NOVA_DATA . '/queue';
    if (!is_dir($queue)) {
        @mkdir($queue, 0775, true);
    }
    @touch($queue . '/' . $videoId . '.job');
    @file_put_contents($dir . '/' . $videoId . '.log', 'queued ' . date('c') . "\n");
    nova_db()->prepare("UPDATE videos SET status = 'processing', progress = 0, error = '' WHERE id = ? AND status <> 'published'")
        ->execute([$videoId]);
}

/**
 * Centre-crop a still to 16:9 and write 1280x720 + 640x360 JPEGs next to it.
 * Returns the paths that were actually written.
 */
function nova_derived_images(string $src, string $base): array
{
    if (!function_exists('imagecreatefromstring')) {
        return [];
    }
    $info = @getimagesize($src);
    if (!$info) {
        return [];
    }
    $w = (int) $info[0];
    $h = (int) $info[1];
    if ($w <= 0 || $h <= 0) {
        return [];
    }
    $raw = @file_get_contents($src);
    $im = $raw === false ? false : @imagecreatefromstring($raw);
    if (!$im) {
        return [];
    }
    $out = [];
    foreach ([['-wide.jpg', 1280, 720], ['-thumb.jpg', 640, 360]] as $spec) {
        [$suffix, $tw, $th] = $spec;
        $canvas = imagecreatetruecolor($tw, $th);
        $targetRatio = $tw / $th;
        $srcRatio = $w / $h;
        if ($srcRatio > $targetRatio) {
            $cropH = $h;
            $cropW = (int) round($h * $targetRatio);
            $cropX = (int) round(($w - $cropW) / 2);
            $cropY = 0;
        } else {
            $cropW = $w;
            $cropH = (int) round($w / $targetRatio);
            $cropX = 0;
            $cropY = (int) round(($h - $cropH) / 3);
        }
        imagecopyresampled($canvas, $im, 0, 0, $cropX, $cropY, $tw, $th, $cropW, $cropH);
        if (@imagejpeg($canvas, $base . $suffix, 84)) {
            $out[$suffix] = $base . $suffix;
        }
        imagedestroy($canvas);
    }
    imagedestroy($im);
    return $out;
}

function nova_job_log(int $videoId, int $lines = 40): string
{
    $file = nova_job_dir() . '/' . $videoId . '.log';
    if (!is_file($file)) {
        return '';
    }
    $raw = (string) @file_get_contents($file);
    $parts = preg_split('/\r?\n/', $raw) ?: [];
    return implode("\n", array_slice($parts, -$lines));
}
