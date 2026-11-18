<?php
/**
 * NOVA STREAM — site configuration.
 *
 * The site is served from the document root, so every path below is absolute
 * on disk (never relative to the request) to keep includes predictable.
 */

define('NOVA_ROOT', dirname(__DIR__));            // /var/www/streaming
define('NOVA_DATA', NOVA_ROOT . '/data');         // private: sqlite, chunks, job logs
define('NOVA_LIB', NOVA_ROOT . '/lib');
define('NOVA_I18N', NOVA_ROOT . '/i18n');
define('NOVA_TPL', NOVA_ROOT . '/templates');

define('NOVA_MEDIA', NOVA_ROOT . '/media');       // source MP4 (playback fallback)
define('NOVA_HLS', NOVA_ROOT . '/hls');           // generated HLS trees
define('NOVA_POSTERS', NOVA_ROOT . '/posters');
define('NOVA_SUBS', NOVA_ROOT . '/subtitles');    // <slug>.<lang>.vtt|srt

define('NOVA_DB', NOVA_DATA . '/nova.db');

define('NOVA_TITLE', 'NOVA STREAM');
define('NOVA_ACCENT', '#ff4757');
/** Bumped on deploy so browsers re-fetch the stylesheet and player bundle. */
define('NOVA_ASSET_VER', '20261118-30');

/** Absolute URL path prefix (the site lives at the root of its vhost). */
define('NOVA_BASE', '');

/** Uploads are streamed in chunks; PHP's own limit stays untouched. */
define('NOVA_CHUNK_MAX', 16 * 1024 * 1024);       // hard ceiling per request
define('NOVA_VIDEO_EXT', ['mp4', 'm4v', 'mov', 'webm', 'mkv']);
define('NOVA_SUB_EXT', ['vtt', 'srt']);
define('NOVA_IMAGE_EXT', ['jpg', 'jpeg', 'png', 'webp']);

/** Refuse a transcode when the disk is this close to full. */
define('NOVA_DISK_RESERVE', 1500 * 1024 * 1024);

/** TMDB read-only access token (metadata auto-matching and cast info).
 *  Prefer configuring it in the admin panel (Settings → TMDB token, stored
 *  in the DB); this constant is only a fallback. Never commit a real token. */
define('NOVA_TMDB_TOKEN', '');
