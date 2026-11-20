package video

import (
	"context"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
)

// 写操作集中在 video 模块：upload / transcode 都通过这里改库，
// 保证「谁负责这张表」这件事只有一个答案。

// CreateDraft 建一条待转码的影片记录（status=draft，progress=0），返回新行 id。
func (r *Repository) CreateDraft(ctx context.Context, v *Video) (int64, error) {
	if v.CreatedAt == 0 {
		v.CreatedAt = time.Now().Unix()
	}
	if v.Status == "" {
		v.Status = "draft"
	}
	err := r.db.WithContext(ctx).Exec(`
		INSERT INTO videos (slug, series_id, episode_no, title_en, title_native, overview_en,
		                    poster, poster_wide, src_mp4, status, progress, sort_order, created_at, published_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL)`,
		v.Slug, v.SeriesID, v.EpisodeNo, v.TitleEN, v.TitleNative, v.OverviewEN,
		v.Poster, v.PosterWide, v.SrcMP4, v.Status, v.CreatedAt).Error
	if err != nil {
		return 0, err
	}
	var id int64
	if err := r.db.WithContext(ctx).Raw("SELECT id FROM videos WHERE slug = ?", v.Slug).Scan(&id).Error; err != nil {
		return 0, err
	}
	v.ID = id
	return id, nil
}

// MarkReady 转码成功：回填播放地址、封面、探测参数并发布。
func (r *Repository) MarkReady(ctx context.Context, id int64, hls, poster, wide string, dur float64, w, h, kbps, size int64, codec string) error {
	return r.db.WithContext(ctx).Exec(`
		UPDATE videos
		   SET hls_path = ?, poster = ?, poster_wide = ?, duration = ?, width = ?, height = ?,
		       kbps = ?, size_bytes = ?, codec = ?, status = 'published',
		       progress = 100, error = NULL, published_at = ?
		 WHERE id = ?`,
		hls, poster, wide, dur, w, h, kbps, size, codec, time.Now().Unix(), id).Error
}

// MarkFailed 转码失败：记录错误，保持 draft，后台能看到原因。
func (r *Repository) MarkFailed(ctx context.Context, id int64, msg string) error {
	if len(msg) > 500 {
		msg = msg[:500]
	}
	return r.db.WithContext(ctx).Exec(
		"UPDATE videos SET status = 'draft', error = ?, progress = 0 WHERE id = ?", msg, id).Error
}

// SetProgress 更新转码进度（0-100）。
func (r *Repository) SetProgress(ctx context.Context, id int64, percent int64) error {
	return r.db.WithContext(ctx).Exec("UPDATE videos SET progress = ? WHERE id = ?", percent, id).Error
}

// ByID 按主键取视频（transcode 需要拿原始行）。
func (r *Repository) ByID(ctx context.Context, id int64) (*Video, error) {
	var v Video
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&v).Error; err != nil {
		return nil, err
	}
	return &v, nil
}

// AdminList 后台列表：可按状态与关键词过滤，分页。
func (r *Repository) AdminList(ctx context.Context, status, q string, page, size int, seriesID int64) ([]Video, int64, error) {
	tx := r.db.WithContext(ctx).Model(&Video{})
	if status != "" {
		tx = tx.Where("status = ?", status)
	}
	if seriesID > 0 {
		tx = tx.Where("series_id = ?", seriesID)
	}
	if strings.TrimSpace(q) != "" {
		like := "%" + strings.TrimSpace(q) + "%"
		tx = tx.Where("title_en LIKE ? OR title_native LIKE ? OR slug LIKE ?", like, like, like)
	}
	var total int64
	// Count() 会改写 tx.Statement（SELECT * → SELECT count(*)）。GORM 内部会
	// 保存/恢复，但这是已知脆弱点：升级版本、或将来给 tx 加 Select()/Joins()
	// 之后极易静默出错（典型症状：总数对、列表为空）。用 Session 隔出独立
	// 的 statement 副本，两条查询互不影响。
	if err := tx.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Video
	err := tx.Session(&gorm.Session{}).Order("id DESC").Offset((page - 1) * size).Limit(size).Find(&rows).Error
	return rows, total, err
}

// DeleteByID 删一条视频记录（不动磁盘文件）。
// 供上传流程在建库后、落位失败时回滚使用。
func (r *Repository) DeleteByID(ctx context.Context, id int64) error {
	return r.db.WithContext(ctx).Exec("DELETE FROM videos WHERE id = ?", id).Error
}

// SetPublished 手动发布/下架。
func (r *Repository) SetPublished(ctx context.Context, id int64, published bool) error {
	if published {
		return r.db.WithContext(ctx).Exec(
			"UPDATE videos SET status = 'published', published_at = COALESCE(published_at, ?) WHERE id = ?",
			time.Now().Unix(), id).Error
	}
	return r.db.WithContext(ctx).Exec("UPDATE videos SET status = 'draft' WHERE id = ?", id).Error
}

// MetaPatch 是"只更新给定字段"的补丁结构，nil 表示不动该列。
// TMDB 套用与后台表单共用这一套，避免出现「保存一次把别的字段清空」的经典事故。
type MetaPatch struct {
	TitleEN        *string
	TitleNative    *string
	OverviewEN     *string
	OverviewNative *string
	Poster         *string
	Backdrop       *string
	PosterWide     *string
	Year           *int64
	Rating         *string
	Genres         *string
	CastJSON       *string
	TmdbID         *int64
	TmdbType       *string
	TitleI18n      *string
	OverviewI18n   *string
	Slug           *string
	EpisodeNo      *int64
	SeriesID       *int64
}

func (p MetaPatch) apply(m map[string]interface{}) map[string]interface{} {
	add := func(col string, v interface{}) { m[col] = v }
	if p.TitleEN != nil {
		add("title_en", *p.TitleEN)
	}
	if p.TitleNative != nil {
		add("title_native", *p.TitleNative)
	}
	if p.OverviewEN != nil {
		add("overview_en", *p.OverviewEN)
	}
	if p.OverviewNative != nil {
		add("overview_native", *p.OverviewNative)
	}
	if p.Poster != nil {
		add("poster", *p.Poster)
	}
	if p.Backdrop != nil {
		add("backdrop", *p.Backdrop)
	}
	if p.PosterWide != nil {
		add("poster_wide", *p.PosterWide)
	}
	if p.Year != nil {
		add("year", *p.Year)
	}
	if p.Rating != nil {
		add("rating", *p.Rating)
	}
	if p.Genres != nil {
		add("genres", *p.Genres)
	}
	if p.CastJSON != nil {
		add("cast_json", *p.CastJSON)
	}
	if p.TmdbID != nil {
		add("tmdb_id", *p.TmdbID)
	}
	if p.TmdbType != nil {
		add("tmdb_type", *p.TmdbType)
	}
	if p.TitleI18n != nil {
		add("title_i18n", *p.TitleI18n)
	}
	if p.OverviewI18n != nil {
		add("overview_i18n", *p.OverviewI18n)
	}
	if p.Slug != nil {
		add("slug", *p.Slug)
	}
	if p.EpisodeNo != nil {
		add("episode_no", *p.EpisodeNo)
	}
	if p.SeriesID != nil {
		add("series_id", *p.SeriesID)
	}
	return m
}

// PatchSeries 局部更新剧集。
func (r *Repository) PatchSeries(ctx context.Context, id int64, p MetaPatch) error {
	m := p.apply(map[string]interface{}{})
	if len(m) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&Series{}).Where("id = ?", id).Updates(m).Error
}

// PatchVideo 局部更新影片/分集。
func (r *Repository) PatchVideo(ctx context.Context, id int64, p MetaPatch) error {
	m := p.apply(map[string]interface{}{})
	if len(m) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&Video{}).Where("id = ?", id).Updates(m).Error
}

// SeriesByID 后台编辑用（不限状态）。
func (r *Repository) SeriesByID(ctx context.Context, id int64) (*Series, error) {
	var s Series
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&s).Error; err != nil {
		return nil, err
	}
	return &s, nil
}

// AdminSeriesList 后台剧集列表。
func (r *Repository) AdminSeriesList(ctx context.Context, q string, page, size int) ([]Series, int64, error) {
	tx := r.db.WithContext(ctx).Model(&Series{})
	if strings.TrimSpace(q) != "" {
		like := "%" + strings.TrimSpace(q) + "%"
		tx = tx.Where("title_en LIKE ? OR title_native LIKE ? OR slug LIKE ?", like, like, like)
	}
	var total int64
	// 同 AdminList：Count 与 Find 各自用独立的 statement 副本。
	if err := tx.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Series
	err := tx.Session(&gorm.Session{}).Order("id DESC").Offset((page - 1) * size).Limit(size).Find(&rows).Error
	return rows, total, err
}

// CreateSeries 新建剧集。
func (r *Repository) CreateSeries(ctx context.Context, s *Series) (int64, error) {
	if s.CreatedAt == 0 {
		s.CreatedAt = time.Now().Unix()
	}
	if s.Status == "" {
		s.Status = "published"
	}
	err := r.db.WithContext(ctx).Exec(`
		INSERT INTO series (slug, title_en, title_native, overview_en, poster, backdrop, year, rating,
		                    genres, status, sort_order, created_at, published_at, title_i18n, overview_i18n,
		                    tmdb_id, tmdb_type, cast_json, featured)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0)`,
		s.Slug, s.TitleEN, s.TitleNative, s.OverviewEN, s.Poster, s.Backdrop, s.Year, s.Rating,
		s.Genres, s.Status, s.CreatedAt, s.CreatedAt, s.TitleI18n, s.OverviewI18n,
		s.TmdbID, s.TmdbType, s.CastJSON).Error
	if err != nil {
		return 0, err
	}
	var id int64
	err = r.db.WithContext(ctx).Raw("SELECT id FROM series WHERE slug = ?", s.Slug).Scan(&id).Error
	return id, err
}

// SetSeriesStatus 发布/下架剧集。
func (r *Repository) SetSeriesStatus(ctx context.Context, id int64, status string) error {
	return r.db.WithContext(ctx).Exec("UPDATE series SET status = ? WHERE id = ?", status, id).Error
}

// ReorderEpisodes 按给定 id 顺序重排分集：第 i 个的 episode_no 写成 i+1。
func (r *Repository) ReorderEpisodes(ctx context.Context, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for i, id := range ids {
			if err := tx.Exec("UPDATE videos SET episode_no = ?, sort_order = ? WHERE id = ?",
				int64(i+1), int64(len(ids)-i), id).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// BatchPublish 批量发布/下架。
func (r *Repository) BatchPublish(ctx context.Context, ids []int64, published bool) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	if published {
		res := r.db.WithContext(ctx).Exec(
			"UPDATE videos SET status = 'published', published_at = COALESCE(published_at, ?) WHERE id IN ?",
			time.Now().Unix(), ids)
		return res.RowsAffected, res.Error
	}
	res := r.db.WithContext(ctx).Exec("UPDATE videos SET status = 'draft' WHERE id IN ?", ids)
	return res.RowsAffected, res.Error
}

// BatchDelete 批量删除记录（媒体文件保留，避免误删后无法恢复）。
func (r *Repository) BatchDelete(ctx context.Context, ids []int64) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	res := r.db.WithContext(ctx).Exec("DELETE FROM videos WHERE id IN ?", ids)
	return res.RowsAffected, res.Error
}

// DeleteSeries 删剧集，并把它的分集转成独立影片（不删文件）。
//
// 注意：schema 里 videos.series_id 是 ON DELETE CASCADE，且连接开了 foreign_keys(1)。
// 也就是说一旦「先解除关联」这一步被跳过（运维手工 SQL、将来新加的批量删除等），
// 删 series 会连带把整部剧的分集物理删掉 —— 而这里的约定是「只解绑，不删文件」。
// 所以删之前断言一次，宁可回滚也不静默丢数据。
func (r *Repository) DeleteSeries(ctx context.Context, id int64) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("UPDATE videos SET series_id = NULL, episode_no = NULL WHERE series_id = ?", id).Error; err != nil {
			return err
		}
		var remaining int64
		if err := tx.Raw("SELECT COUNT(*) FROM videos WHERE series_id = ?", id).Scan(&remaining).Error; err != nil {
			return err
		}
		if remaining > 0 {
			return fmt.Errorf("仍有 %d 个分集未解除关联，拒绝删除剧集（防止 ON DELETE CASCADE 连带删除）", remaining)
		}
		return tx.Exec("DELETE FROM series WHERE id = ?", id).Error
	})
}
