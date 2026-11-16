<?php
/**
 * Read helpers shared by the front controller and the public API.
 * Everything here only ever exposes *published* rows to visitors.
 */

require_once __DIR__ . '/bootstrap.php';

function nova_get_series(string $slug): ?array
{
    $stmt = nova_db()->prepare("SELECT * FROM series WHERE slug = ? AND status = 'published'");
    $stmt->execute([$slug]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function nova_get_video(string $slug): ?array
{
    $stmt = nova_db()->prepare("SELECT * FROM videos WHERE slug = ? AND status = 'published'");
    $stmt->execute([$slug]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function nova_series_episodes(int $seriesId): array
{
    $stmt = nova_db()->prepare(
        "SELECT * FROM videos
          WHERE series_id = ? AND status = 'published'
          ORDER BY episode_no IS NULL, episode_no, id"
    );
    $stmt->execute([$seriesId]);
    return $stmt->fetchAll();
}

function nova_video_subs(int $videoId): array
{
    $stmt = nova_db()->prepare('SELECT lang, path FROM subtitles WHERE video_id = ? ORDER BY lang');
    $stmt->execute([$videoId]);
    $out = [];
    foreach ($stmt->fetchAll() as $row) {
        $out[$row['lang']] = nova_url($row['path']);
    }
    return $out;
}

/** One episode, in the shape the player expects. */
function nova_episode_payload(array $row, int $fallbackNo = 1): array
{
    $no = $row['episode_no'] !== null ? (int) $row['episode_no'] : $fallbackNo;
    return [
        'id'      => (int) $row['id'],
        'n'       => $no,
        'slug'    => $row['slug'],
        'title'   => nova_field($row, 'title'),
        'titleEn' => $row['title_en'],
        'overview'=> nova_field($row, 'overview'),
        'poster'  => $row['poster'] ? nova_url($row['poster']) : '',
        'wide'    => $row['poster_wide'] ? nova_url($row['poster_wide']) : ($row['poster'] ? nova_url($row['poster']) : ''),
        'hls'     => $row['hls_path'] ? nova_url($row['hls_path']) : '',
        'mp4'     => $row['src_mp4'] ? nova_url($row['src_mp4']) : '',
        'dur'     => $row['duration'] ? (float) $row['duration'] : 0,
        'minutes' => nova_minutes($row['duration'] ? (float) $row['duration'] : 0),
        'width'   => (int) $row['width'],
        'height'  => (int) $row['height'],
        'codec'   => (string) $row['codec'],
        'kbps'    => (int) $row['kbps'],
        'views'   => (int) $row['views'],
        'subs'    => nova_video_subs((int) $row['id']),
    ];
}

/** Published series with their episode counts, newest first. */
function nova_list_series(int $limit = 40): array
{
    $sql = "SELECT s.*,
                   (SELECT COUNT(*) FROM videos v
                     WHERE v.series_id = s.id AND v.status = 'published') AS ep_count,
                   (SELECT v.poster FROM videos v
                     WHERE v.series_id = s.id AND v.status = 'published'
                     ORDER BY v.episode_no LIMIT 1) AS first_poster,
                   (SELECT v.duration FROM videos v
                     WHERE v.series_id = s.id AND v.status = 'published'
                     ORDER BY v.episode_no LIMIT 1) AS first_duration
              FROM series s
             WHERE s.status = 'published'
             ORDER BY s.sort_order DESC, s.published_at DESC, s.id DESC
             LIMIT ?";
    $stmt = nova_db()->prepare($sql);
    $stmt->bindValue(1, $limit, PDO::PARAM_INT);
    $stmt->execute();
    return $stmt->fetchAll();
}

/** Published standalone videos (not part of a series), newest first. */
function nova_list_videos(int $limit = 60): array
{
    $stmt = nova_db()->prepare(
        "SELECT * FROM videos
          WHERE status = 'published' AND series_id IS NULL
          ORDER BY sort_order DESC, published_at DESC, id DESC
          LIMIT ?"
    );
    $stmt->bindValue(1, $limit, PDO::PARAM_INT);
    $stmt->execute();
    return $stmt->fetchAll();
}

function nova_card_series(array $row): array
{
    $ti = json_decode((string) $row['title_i18n'], true) ?: [];
    return [
        'kind'    => 'series',
        'slug'    => $row['slug'],
        'title'   => nova_field($row, 'title'),
        'titleEn' => (string) ($ti['en'] ?? $row['title_en']),
        'original'=> (string) $row['title_native'],
        'overview'=> nova_field($row, 'overview'),
        'poster'  => $row['backdrop'] ? nova_url($row['backdrop'])
            : ($row['poster'] ? nova_url($row['poster'])
            : ($row['first_poster'] ? nova_url($row['first_poster']) : '')),
        'count'   => (int) $row['ep_count'],
        'year'    => (int) $row['year'],
        'rating'  => (string) $row['rating'],
        'featured'=> (int) ($row['featured'] ?? 0),
        'url'     => nova_url('info/s/' . $row['slug']),
    ];
}

function nova_card_video(array $row): array
{
    $ti = json_decode((string) $row['title_i18n'], true) ?: [];
    return [
        'kind'    => 'video',
        'id'      => (int) $row['id'],
        'slug'    => $row['slug'],
        'title'   => nova_field($row, 'title'),
        'titleEn' => (string) ($ti['en'] ?? $row['title_en']),
        'original'=> (string) $row['title_native'],
        'overview'=> nova_field($row, 'overview'),
        'poster'  => $row['poster_wide'] ? nova_url($row['poster_wide'])
            : ($row['poster'] ? nova_url($row['poster']) : ''),
        'count'   => 0,
        'minutes' => nova_minutes($row['duration'] ? (float) $row['duration'] : 0),
        'year'    => $row['published_at'] ? (int) date('Y', (int) $row['published_at']) : 0,
        'rating'  => '',
        'featured'=> (int) ($row['featured'] ?? 0),
        'url'     => nova_url('info/v/' . $row['slug']),
    ];
}

function nova_trending(int $limit = 12): array
{
    $stmt = nova_db()->prepare(
        "SELECT * FROM videos WHERE status = 'published'
          ORDER BY views DESC, published_at DESC LIMIT ?"
    );
    $stmt->bindValue(1, $limit, PDO::PARAM_INT);
    $stmt->execute();
    return $stmt->fetchAll();
}

function nova_series_first_episode(int $seriesId): ?array
{
    $eps = nova_series_episodes($seriesId);
    return $eps[0] ?? null;
}

function nova_count(string $table, string $where = '1=1'): int
{
    $stmt = nova_db()->query("SELECT COUNT(*) FROM {$table} WHERE {$where}");
    return (int) $stmt->fetchColumn();
}
