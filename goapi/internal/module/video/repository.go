package video

import (
	"context"

	"gorm.io/gorm"
)

// Repository 是所有 SQL 的唯一出口。service 层不直接碰 gorm.DB。
type Repository struct {
	db *gorm.DB
}

// NewRepository 构造。
func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }

// ListSeries 已发布剧集 + 集数/首集封面/首集时长（子查询与 PHP 版 SQL 一致）。
func (r *Repository) ListSeries(ctx context.Context, limit int) ([]Series, error) {
	var out []Series
	err := r.db.WithContext(ctx).Raw(`
		SELECT s.*,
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
		 LIMIT ?`, limit).Scan(&out).Error
	return out, err
}

// ListFilms 已发布的独立影片（series_id IS NULL）。
func (r *Repository) ListFilms(ctx context.Context, limit int) ([]Video, error) {
	var out []Video
	err := r.db.WithContext(ctx).
		Where("status = ? AND series_id IS NULL", "published").
		Order("sort_order DESC, published_at DESC, id DESC").
		Limit(limit).Find(&out).Error
	return out, err
}

// SeriesBySlug 按 slug 取已发布剧集。
func (r *Repository) SeriesBySlug(ctx context.Context, slug string) (*Series, error) {
	var s Series
	err := r.db.WithContext(ctx).Where("slug = ? AND status = ?", slug, "published").First(&s).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// 详情页需要 ep_count / first_*，单独补齐
	var agg struct {
		EpCount       int64    `gorm:"column:ep_count"`
		FirstPoster   *string  `gorm:"column:first_poster"`
		FirstDuration *float64 `gorm:"column:first_duration"`
	}
	if err := r.db.WithContext(ctx).Raw(`
		SELECT COUNT(*) AS ep_count,
		       (SELECT poster FROM videos WHERE series_id = ? AND status='published' ORDER BY episode_no LIMIT 1) AS first_poster,
		       (SELECT duration FROM videos WHERE series_id = ? AND status='published' ORDER BY episode_no LIMIT 1) AS first_duration
		  FROM videos WHERE series_id = ? AND status='published'`, s.ID, s.ID, s.ID).Scan(&agg).Error; err == nil {
		s.EpCount = agg.EpCount
		s.FirstPoster = agg.FirstPoster
		s.FirstDuration = agg.FirstDuration
	}
	return &s, nil
}

// FilmBySlug 按 slug 取已发布单片。
func (r *Repository) FilmBySlug(ctx context.Context, slug string) (*Video, error) {
	var v Video
	err := r.db.WithContext(ctx).Where("slug = ? AND status = ?", slug, "published").First(&v).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &v, nil
}

// Episodes 剧集下所有已发布分集，按集号排序。
func (r *Repository) Episodes(ctx context.Context, seriesID int64) ([]Video, error) {
	var out []Video
	err := r.db.WithContext(ctx).
		Where("series_id = ? AND status = ?", seriesID, "published").
		Order("episode_no IS NULL, episode_no, id").Find(&out).Error
	return out, err
}

// Subs 取某集的字幕列表（表可能为空，出错就当没有）。
func (r *Repository) Subs(ctx context.Context, videoID int64) map[string]string {
	var rows []Subtitle
	if err := r.db.WithContext(ctx).Where("video_id = ?", videoID).Find(&rows).Error; err != nil {
		return map[string]string{}
	}
	out := make(map[string]string, len(rows))
	for _, s := range rows {
		out[s.Lang] = s.Path
	}
	return out
}

// Search 走 LIKE 的多词 AND 匹配（与 PHP 版行为一致，数据量小，不需要 FTS）。
func (r *Repository) Search(ctx context.Context, needle string, limit int) ([]Series, []Video, error) {
	like := "%" + needle + "%"
	var series []Series
	if err := r.db.WithContext(ctx).
		Where("status = ? AND (title_en LIKE ? OR title_native LIKE ? OR title_i18n LIKE ? OR genres LIKE ?)",
			"published", like, like, like, like).
		Limit(limit).Find(&series).Error; err != nil {
		return nil, nil, err
	}
	var films []Video
	if err := r.db.WithContext(ctx).
		Where("status = ? AND series_id IS NULL AND (title_en LIKE ? OR title_native LIKE ? OR title_i18n LIKE ? OR genres LIKE ?)",
			"published", like, like, like, like).
		Limit(limit).Find(&films).Error; err != nil {
		return nil, nil, err
	}
	return series, films, nil
}

// IncView 播放计数 +1（PHP 版由旧站做，这里保留同样语义）。
func (r *Repository) IncView(ctx context.Context, videoID int64) error {
	return r.db.WithContext(ctx).Exec("UPDATE videos SET views = views + 1 WHERE id = ?", videoID).Error
}
