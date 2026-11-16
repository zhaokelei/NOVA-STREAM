<?php
/**
 * CLI worker: probe an uploaded file, remux it to HLS without re-encoding,
 * grab posters, then write the metadata back to SQLite.
 *
 *   php lib/process.php <videoId>
 *
 * Nothing here re-encodes video or audio: `-c copy` keeps the original quality
 * and runs in seconds on a single core.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("cli only\n");
}

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/tmdb.php';

$videoId = (int) ($argv[1] ?? 0);
if ($videoId <= 0) {
    fwrite(STDERR, "usage: process.php <videoId>\n");
    exit(2);
}

$jobs = nova_job_dir();
$doneFile = $jobs . '/' . $videoId . '.done';
$failFile = $jobs . '/' . $videoId . '.fail';
$progFile = $jobs . '/' . $videoId . '.prog';
@unlink($doneFile);
@unlink($failFile);
@unlink($progFile);

function log_line(string $msg): void
{
    fwrite(STDOUT, '[' . date('H:i:s') . '] ' . $msg . "\n");
    fflush(STDOUT);
}

function fail_job(int $id, string $msg, string $failFile): void
{
    log_line('FAILED: ' . $msg);
    @file_put_contents($failFile, $msg);
    nova_db()->prepare("UPDATE videos SET status = 'failed', error = ?, progress = 0 WHERE id = ?")
        ->execute([mb_substr($msg, 0, 400), $id]);
    exit(1);
}

function sh(string $cmd): array
{
    $out = [];
    $rc = 0;
    @exec($cmd . ' 2>&1', $out, $rc);
    return [$rc, implode("\n", $out)];
}

/* ------------------------------------------------------------------ row -- */
$stmt = nova_db()->prepare('SELECT * FROM videos WHERE id = ?');
$stmt->execute([$videoId]);
$row = $stmt->fetch();
if (!$row) {
    fail_job($videoId, 'video row not found', $failFile);
}

$slug = $row['slug'];
$srcRel = (string) $row['src_mp4'];
$src = NOVA_ROOT . '/' . $srcRel;
if ($srcRel === '' || !is_file($src)) {
    fail_job($videoId, 'source file missing: ' . $srcRel, $failFile);
}

$size = (int) filesize($src);
log_line(sprintf('source %s (%s)', $srcRel, nova_human_bytes($size)));

$free = nova_free_bytes();
if ($free < $size * 1.2 + NOVA_DISK_RESERVE) {
    fail_job($videoId, 'not enough disk space for HLS output', $failFile);
}

/* ---------------------------------------------------------------- probe -- */
[$rc, $raw] = sh('ffprobe -v error -print_format json -show_format -show_streams ' . escapeshellarg($src));
if ($rc !== 0) {
    fail_job($videoId, 'ffprobe failed: ' . mb_substr($raw, 0, 200), $failFile);
}
$meta = json_decode($raw, true);
if (!is_array($meta)) {
    fail_job($videoId, 'unreadable probe output', $failFile);
}

$duration = (float) ($meta['format']['duration'] ?? 0);
$totalBitrate = (int) ($meta['format']['bit_rate'] ?? 0);
$vStream = null;
$aStream = null;
foreach (($meta['streams'] ?? []) as $s) {
    if ($vStream === null && ($s['codec_type'] ?? '') === 'video'
        && empty($s['disposition']['attached_pic'])) {
        $vStream = $s;
    } elseif ($aStream === null && ($s['codec_type'] ?? '') === 'audio') {
        $aStream = $s;
    }
}
if (!$vStream) {
    fail_job($videoId, 'no video stream found', $failFile);
}

$width = (int) ($vStream['width'] ?? 0);
$height = (int) ($vStream['height'] ?? 0);

/** RFC 6381 style codec string, e.g. avc1.64001f / mp4a.40.2 */
function codec_string(?array $v, ?array $a): string
{
    $parts = [];
    if ($v) {
        $name = (string) ($v['codec_name'] ?? '');
        if ($name === 'h264') {
            $profiles = [
                'Constrained Baseline' => 0x42, 'Baseline' => 0x42, 'Main' => 0x4D,
                'Extended' => 0x58, 'High' => 0x64, 'High 10' => 0x6E,
                'High 4:2:2' => 0x7A, 'High 4:4:4' => 0xF4,
            ];
            $p = $profiles[(string) ($v['profile'] ?? '')] ?? 0x64;
            $lvl = (int) ($v['level'] ?? 0);
            $parts[] = sprintf('avc1.%02x00%02x', $p, $lvl > 0 ? $lvl : 0x1F);
        } elseif ($name === 'hevc') {
            $parts[] = 'hvc1';
        } elseif ($name === 'vp9') {
            $parts[] = 'vp09';
        } elseif ($name === 'av1') {
            $parts[] = 'av01';
        } else {
            $parts[] = (string) ($v['codec_tag_string'] ?? $name ?: 'video');
        }
    }
    if ($a) {
        $name = (string) ($a['codec_name'] ?? '');
        if ($name === 'aac') {
            $parts[] = 'mp4a.40.2';
        } elseif ($name === 'mp3') {
            $parts[] = 'mp4a.40.34';
        } elseif ($name === 'opus') {
            $parts[] = 'opus';
        } elseif ($name === 'ac3') {
            $parts[] = 'ac-3';
        } elseif ($name !== '') {
            $parts[] = (string) ($a['codec_tag_string'] ?? $name);
        }
    }
    return implode(' / ', $parts);
}

$codec = codec_string($vStream, $aStream);
$kbps = $totalBitrate > 0 ? (int) round($totalBitrate / 1000) : 0;
log_line(sprintf('%dx%d %.1fs %s %d kbps', $width, $height, $duration, $codec, $kbps));

/* ------------------------------------------------------------------ HLS -- */
$hlsDir = NOVA_HLS . '/' . $slug;
if (!is_dir($hlsDir) && !@mkdir($hlsDir, 0775, true)) {
    fail_job($videoId, 'cannot create hls directory', $failFile);
}
foreach (glob($hlsDir . '/*') ?: [] as $old) {
    @unlink($old);
}

$vName = (string) ($vStream['codec_name'] ?? '');
$bsf = '';
if ($vName === 'h264') {
    $bsf = '-bsf:v h264_mp4toannexb';
} elseif ($vName === 'hevc') {
    $bsf = '-bsf:v hevc_mp4toannexb';
}

$manifest = $hlsDir . '/index.m3u8';
$segments = $hlsDir . '/seg-%05d.ts';
$cmd = sprintf(
    'ffmpeg -hide_banner -nostdin -y -i %s -c copy %s -f hls -hls_time 10 -hls_list_size 0 '
    . '-hls_playlist_type vod -hls_segment_filename %s -progress %s -nostats %s',
    escapeshellarg($src),
    $bsf,
    escapeshellarg($segments),
    escapeshellarg($progFile),
    escapeshellarg($manifest)
);
log_line('ffmpeg -c copy -> ' . $hlsDir);
[$rc, $out] = sh($cmd);
if ($rc !== 0) {
    fail_job($videoId, 'ffmpeg failed: ' . mb_substr(trim($out), -300), $failFile);
}
if (!is_file($manifest)) {
    fail_job($videoId, 'no playlist produced', $failFile);
}
$segCount = count(glob($hlsDir . '/seg-*.ts') ?: []);
if ($segCount < 1) {
    fail_job($videoId, 'no segments produced', $failFile);
}
log_line('hls ok: ' . $segCount . ' segments');
@chmod($manifest, 0644);

/* -------------------------------------------------------------- posters -- */
$base = NOVA_POSTERS . '/' . $slug;
if (!is_dir(NOVA_POSTERS)) {
    @mkdir(NOVA_POSTERS, 0775, true);
}
$mainPoster = $base . '.jpg';
$posterRel = 'posters/' . $slug . '.jpg';
$wideRel = 'posters/' . $slug . '-wide.jpg';

if (!is_file($mainPoster)) {
    // Pick a frame 25% in, but always inside the clip: a fixed 8s offset would
    // seek past the end of short clips and produce no frame at all.
    $at = 0.0;
    if ($duration > 0) {
        $at = min(max(0.5, $duration * 0.25), max(0.5, $duration - 1.0));
    }
    $grabbed = false;
    // Second pass seeks to 0 (first frame) — some files have no keyframe near $at.
    foreach ([$at, 0.0] as $try) {
        $grab = sprintf(
            'ffmpeg -hide_banner -nostdin -y -ss %.2f -i %s -frames:v 1 -vf %s -q:v 3 %s',
            $try,
            escapeshellarg($src),
            escapeshellarg('scale=1280:-2'),
            escapeshellarg($mainPoster)
        );
        [$grc, $gout] = sh($grab);
        if ($grc === 0 && is_file($mainPoster) && filesize($mainPoster) > 1024) {
            log_line('poster grabbed at ' . round($try) . 's');
            $grabbed = true;
            break;
        }
        @unlink($mainPoster);
    }
    if (!$grabbed) {
        log_line('poster grab failed, continuing without one');
    }
}
if (is_file($mainPoster)) {
    @chmod($mainPoster, 0644);
    $made = nova_derived_images($mainPoster, $base);
    foreach ($made as $f) {
        @chmod($f, 0644);
    }
}

/* --------------------------------------------------------------- finish -- */
$hasPoster = is_file($mainPoster);
nova_db()->prepare(
    "UPDATE videos SET
        duration = ?, width = ?, height = ?, codec = ?, kbps = ?, size_bytes = ?,
        hls_path = ?, poster = ?, poster_wide = ?, progress = 100, error = '',
        status = CASE WHEN status = 'published' THEN 'published' ELSE 'draft' END
      WHERE id = ?"
)->execute([
    $duration > 0 ? $duration : null,
    $width ?: null,
    $height ?: null,
    $codec !== '' ? $codec : null,
    $kbps ?: null,
    $size,
    'hls/' . $slug . '/index.m3u8',
    $hasPoster ? $posterRel : $row['poster'],
    $hasPoster ? $wideRel : $row['poster_wide'],
    $videoId,
]);

foreach (glob($hlsDir . '/*') ?: [] as $f) {
    @chmod($f, 0644);
}

/* --------------------------------------------------------- scraper auto -- */
// Best-effort metadata match via the configured source (TMDB / TVmaze /
// OMDb / AI); a failure here must never fail the job.
try {
    require_once NOVA_ROOT . '/lib/scraper.php';
    $src = nova_scraper_settings()['scraper_source'];
    $hit = nova_scraper_autoid_any($videoId);
    if ($hit > 0) {
        log_line('scraper auto-match source=' . $src . ' ref ok');
    } elseif ($hit === -1) {
        log_line('scraper auto-match source=ai enriched');
    }
} catch (Throwable $e) {
    log_line('scraper auto-match skipped: ' . $e->getMessage());
}

@file_put_contents($doneFile, (string) time());
log_line('done');
exit(0);
