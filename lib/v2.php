<?php
/**
 * 灰度版（V2）数据整理。
 *
 * 只在 /v2 路由下使用：把数据库行整理成「竖版海报卡 + 横版 hero」两种形态。
 * 原有 nova_card_* 不能改（旧首页依赖它），所以这里单独一套。
 */

require_once __DIR__ . '/library.php';

/** 竖版海报：优先 2:3 的 poster，再退横版，最后退剧集首集封面。 */
function nova_v2_poster(array $row): string
{
    foreach (['poster', 'poster_wide', 'first_poster'] as $k) {
        if (!empty($row[$k])) {
            return nova_url((string) $row[$k]);
        }
    }
    return '';
}

/** 横版大图：给 hero / 详情页背景用。 */
function nova_v2_backdrop(array $row, bool $isSeries = false): string
{
    $order = $isSeries
        ? ['backdrop', 'poster', 'first_poster']
        : ['poster_wide', 'poster'];
    foreach ($order as $k) {
        if (!empty($row[$k])) {
            return nova_url((string) $row[$k]);
        }
    }
    return '';
}

/** 剧集 → 卡片。 */
function nova_v2_card_series(array $row): array
{
    return [
        'kind'     => 'series',
        'slug'     => (string) $row['slug'],
        'title'    => nova_field($row, 'title'),
        'poster'   => nova_v2_poster($row),
        'backdrop' => nova_v2_backdrop($row, true),
        'overview' => nova_field($row, 'overview'),
        'year'     => (int) $row['year'],
        'rating'   => trim((string) $row['rating']),
        'count'    => (int) ($row['ep_count'] ?? 0),
        'minutes'  => nova_minutes((float) ($row['first_duration'] ?? 0)),
        'views'    => (int) ($row['views'] ?? 0),
        'featured' => (int) ($row['featured'] ?? 0),
        'url'      => nova_url('v2/info/s/' . $row['slug']),
        'playUrl'  => nova_url('v2/watch/s/' . $row['slug']),
        'ts'       => (int) ($row['published_at'] ?: $row['created_at']),
    ];
}

/** 单片 → 卡片。 */
function nova_v2_card_video(array $row): array
{
    return [
        'kind'     => 'video',
        'slug'     => (string) $row['slug'],
        'title'    => nova_field($row, 'title'),
        'poster'   => nova_v2_poster($row),
        'backdrop' => nova_v2_backdrop($row),
        'overview' => nova_field($row, 'overview'),
        'year'     => (int) ($row['year'] ?? 0),
        'rating'   => trim((string) ($row['rating'] ?? '')),
        'count'    => 0,
        'minutes'  => nova_minutes((float) ($row['duration'] ?? 0)),
        'views'    => (int) $row['views'],
        'featured' => (int) ($row['featured'] ?? 0),
        'url'      => nova_url('v2/info/v/' . $row['slug']),
        'playUrl'  => nova_url('v2/watch/v/' . $row['slug']),
        'ts'       => (int) ($row['published_at'] ?: $row['created_at']),
    ];
}

/**
 * 首页数据：hero 轮播 + 若干横向分区。
 * 分区为空就不渲染，所以数据少时页面不会出现空壳。
 */
function nova_v2_home_data(): array
{
    $seriesRows = nova_list_series(40);
    $videoRows  = nova_list_videos(60);

    $series = array_map('nova_v2_card_series', $seriesRows);
    $films  = array_map('nova_v2_card_video', $videoRows);
    $all    = array_merge($series, $films);

    usort($all, static fn ($a, $b) => $b['ts'] <=> $a['ts']);

    // hero：先取管理员加星的，再用最新的补齐（最多 5 张）
    $hero = array_values(array_filter($all, static fn ($c) => $c['featured'] === 1 && $c['backdrop'] !== ''));
    foreach ($all as $c) {
        if (count($hero) >= 5) {
            break;
        }
        if ($c['backdrop'] === '' || in_array($c['slug'], array_column($hero, 'slug'), true)) {
            continue;
        }
        $hero[] = $c;
    }
    if (!$hero) {
        $hero = array_slice(array_values(array_filter($all, static fn ($c) => $c['backdrop'] !== '')), 0, 5);
    }

    $mostViewed = $all;
    usort($mostViewed, static fn ($a, $b) => $b['views'] <=> $a['views']);
    $mostViewed = array_values(array_filter($mostViewed, static fn ($c) => $c['views'] > 0));

    $topRated = array_values(array_filter($all, static fn ($c) => $c['rating'] !== ''));
    usort($topRated, static fn ($a, $b) => (float) $b['rating'] <=> (float) $a['rating']);

    $rails = [];
    $rails[] = ['key' => 'latest', 'title' => t('home.latest'), 'items' => array_slice($all, 0, 18)];
    if ($series) {
        $rails[] = ['key' => 'series', 'title' => t('home.series'), 'items' => $series];
    }
    if ($films) {
        $rails[] = ['key' => 'films', 'title' => t('home.videos'), 'items' => $films];
    }
    if ($mostViewed) {
        $rails[] = ['key' => 'top', 'title' => t('admin.topViewed'), 'items' => array_slice($mostViewed, 0, 18)];
    }
    if ($topRated) {
        $rails[] = ['key' => 'rated', 'title' => t('v2.topRated'), 'items' => array_slice($topRated, 0, 18)];
    }

    // 去掉与前一个完全重复的分区（数据少时很常见）
    $seen = [];
    $rails = array_values(array_filter($rails, static function ($r) use (&$seen) {
        $sig = implode(',', array_column($r['items'], 'slug'));
        if ($sig === '' || isset($seen[$sig])) {
            return false;
        }
        $seen[$sig] = true;
        return true;
    }));

    return [
        'hero'  => $hero,
        'rails' => $rails,
        'total' => count($all),
    ];
}

/** 详情页数据：元信息 + 分集 + 演员 + 相关推荐。 */
function nova_v2_detail_data(string $mode, array $row): array
{
    $isSeries = $mode === 'series';
    $episodes = $isSeries ? nova_series_episodes((int) $row['id']) : [$row];

    $cast = json_decode((string) ($row['cast_json'] ?? ''), true) ?: [];
    // TMDB 的类型串有时是 "Drama / Action" 这种带斜杠分隔的形式，统一按 / 和 , 切开，
    // 否则页面上会出现 "/Drama" 这种带前导斜杠的脏标签。
    $genres = array_values(array_filter(array_map(
        static fn($g) => trim((string) $g, " \t\n\r\0\x0B/,|"),
        preg_split('~[/,|]~', (string) ($row['genres'] ?? '')) ?: []
    ), static fn($g) => $g !== ''));

    $firstWidth = (int) ($episodes[0]['width'] ?? 0);
    $firstHeight = (int) ($episodes[0]['height'] ?? 0);

    $eps = [];
    foreach ($episodes as $i => $v) {
        $eps[] = [
            'n'        => $v['episode_no'] !== null ? (int) $v['episode_no'] : $i + 1,
            'title'    => nova_field($v, 'title'),
            'overview' => nova_field($v, 'overview'),
            'thumb'    => !empty($v['poster_wide']) ? nova_url($v['poster_wide']) : nova_v2_poster($v),
            'minutes'  => nova_minutes((float) ($v['duration'] ?? 0)),
            'views'    => (int) $v['views'],
            'playUrl'  => $isSeries
                ? nova_url('v2/watch/s/' . $row['slug'] . '?ep=' . ($v['episode_no'] !== null ? (int) $v['episode_no'] : $i + 1))
                : nova_url('v2/watch/v/' . $row['slug']),
        ];
    }

    // 相关推荐：其它已发布内容，同类型优先，最多 12 个
    $others = [];
    $seriesRows = nova_list_series(24);
    $videoRows = nova_list_videos(40);
    foreach ($seriesRows as $r) {
        if ($isSeries && (int) $r['id'] === (int) $row['id']) {
            continue;
        }
        $others[] = nova_v2_card_series($r);
    }
    foreach ($videoRows as $r) {
        if (!$isSeries && (int) $r['id'] === (int) $row['id']) {
            continue;
        }
        $others[] = nova_v2_card_video($r);
    }

    return [
        'mode'     => $mode,
        'isSeries' => $isSeries,
        'slug'     => (string) $row['slug'],
        'title'    => nova_field($row, 'title'),
        'overview' => nova_field($row, 'overview'),
        'backdrop' => nova_v2_backdrop($row, $isSeries),
        'poster'   => nova_v2_poster($row),
        'year'     => (int) ($row['year'] ?? 0),
        'rating'   => trim((string) ($row['rating'] ?? '')),
        'genres'   => $genres,
        'cast'     => $cast,
        'res'      => ($firstWidth && $firstHeight) ? $firstWidth . '×' . $firstHeight : '',
        'episodes' => $eps,
        'related'  => array_slice($others, 0, 12),
        'playUrl'  => $isSeries ? nova_url('v2/watch/s/' . $row['slug']) : nova_url('v2/watch/v/' . $row['slug']),
    ];
}

/* =========================================================================
 * 浏览类页面（搜索中心 / 列表 / 收藏 / 观看记录）共用的数据整理
 *
 * 收藏与观看记录没有后端账号体系：原版也是纯前端持久化（zustand persist），
 * 所以这里只负责把「全部可浏览内容」吐成一份卡片 JSON，让页面自己按
 * localStorage 里的 slug 组装，不额外增加查询接口。
 * ========================================================================= */

/**
 * 媒体相对路径 → 站内绝对地址。
 *
 * 演员头像在库里存的是不带前导斜杠的 `media/cast/46296_934219.jpg`
 * （旧站模板自己拼了斜杠，所以一直没暴露）。放到 /v2/info/s/<slug> 这种
 * 多级路径下，浏览器会按相对地址解析成 /v2/info/s/media/cast/... → 404，
 * 头像就变成灰圆。这里统一补斜杠。
 */
function nova_v2_media(string $path): string
{
    $path = trim($path);
    if ($path === '') {
        return '';
    }
    if (preg_match('#^(?:[a-z]+:)?//#i', $path) || $path[0] === '/') {
        return $path;
    }
    return '/' . ltrim($path, '/');
}

/** 全部已发布内容，按发布时间倒序。 */
function nova_v2_all_cards(int $limit = 400): array
{
    $series = array_map('nova_v2_card_series', nova_list_series($limit));
    $films  = array_map('nova_v2_card_video', nova_list_videos($limit));
    $all    = array_merge($series, $films);
    usort($all, static fn($a, $b) => $b['ts'] <=> $a['ts']);
    return $all;
}

/** 空白页面的兜底文案（内容为空时的提示由模板负责显示）。 */
function nova_v2_blank(): array
{
    return ['mode' => '', 'kind' => '', 'total' => 0, 'items' => [], 'cards' => []];
}

/**
 * 列表页：按类型（全部/剧集/单片）与排序（最新/评分/播放量）整理。
 */
function nova_v2_list_data(string $type = '', string $sort = 'latest'): array
{
    $cards = nova_v2_all_cards();

    if ($type === 'series' || $type === 'video') {
        $cards = array_values(array_filter($cards, static fn($c) => $c['kind'] === $type));
    }

    if ($sort === 'rating') {
        usort($cards, static fn($a, $b) => (float) $b['rating'] <=> (float) $a['rating']);
    } elseif ($sort === 'views') {
        usort($cards, static fn($a, $b) => $b['views'] <=> $a['views']);
    } elseif ($sort === 'title') {
        usort($cards, static fn($a, $b) => strcmp($a['title'], $b['title']));
    }

    return [
        'mode'  => 'list',
        'type'  => $type,
        'sort'  => $sort,
        'items' => $cards,
        'total' => count($cards),
        'cards' => $cards,
    ];
}

/**
 * 搜索中心：标题（当前语言 / 英文 / 原名）、简介、类型、演员都能命中。
 * 关键词按空格拆成多个词，要求**全部命中**（AND），更接近搜索引擎的直觉。
 */
function nova_v2_search_data(string $q = '', string $type = ''): array
{
    $q = trim($q);

    $rows = [];
    foreach (nova_list_series(400) as $r) {
        $rows[] = ['kind' => 'series', 'row' => $r, 'card' => nova_v2_card_series($r)];
    }
    foreach (nova_list_videos(400) as $r) {
        $rows[] = ['kind' => 'video', 'row' => $r, 'card' => nova_v2_card_video($r)];
    }

    if ($type === 'series' || $type === 'video') {
        $rows = array_values(array_filter($rows, static fn($x) => $x['kind'] === $type));
    }

    $items  = [];
    $needle = [];
    if ($q !== '') {
        $needle = array_values(array_filter(preg_split('/\s+/u', mb_strtolower($q)) ?: [], static fn($w) => $w !== ''));
    }

    foreach ($rows as $x) {
        if ($needle) {
            $r = $x['row'];
            $hay = mb_strtolower(implode(' ', array_filter([
                (string) ($r['title_en'] ?? ''),
                (string) ($r['title_native'] ?? ''),
                (string) ($r['title_zh'] ?? ''),
                (string) ($x['card']['title'] ?? ''),
                (string) ($r['overview_en'] ?? ''),
                (string) ($r['genres'] ?? ''),
                (string) ($r['cast_json'] ?? ''),
            ])));
            $ok = true;
            foreach ($needle as $w) {
                if (mb_strpos($hay, $w) === false) {
                    $ok = false;
                    break;
                }
            }
            if (!$ok) {
                continue;
            }
        }
        $items[] = $x['card'];
    }

    return [
        'mode'  => 'search',
        'q'     => $q,
        'type'  => $type,
        'items' => $items,
        'total' => count($items),
        'cards' => array_column($rows, 'card'),
    ];
}
