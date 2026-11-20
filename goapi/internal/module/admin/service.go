package admin

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/queue"
)

// Service 汇总总览页需要的数据。
//
// 刻意不走 video.Repository：这里是跨表聚合（计数 + 极端值 + 队列），
// 用几条直白 SQL 比往业务仓库里塞统计方法更清楚。
type Service struct {
	db   *gorm.DB
	q    *queue.Queue
	root string
}

// NewService 构造。root 是媒体根目录，用来算磁盘与存储占用。
func NewService(db *gorm.DB, q *queue.Queue, root string) *Service {
	return &Service{db: db, q: q, root: root}
}

// Stats 是总览页载荷。
type Stats struct {
	Videos     int64      `json:"videos"`
	Published  int64      `json:"published"`
	Draft      int64      `json:"draft"`
	Processing int64      `json:"processing"`
	Views      int64      `json:"views"`
	Storage    int64      `json:"storage"` // 库内 size_bytes 之和
	Series     int64      `json:"series"`
	QueueDepth int64      `json:"queue_depth"`
	Server     ServerInfo `json:"server"`
	Recent     []Recent   `json:"recent"`
	TopViewed  []Recent   `json:"top_viewed"`
}

// Recent 是总览里的小卡片行。
type Recent struct {
	ID         int64  `json:"id"`
	Slug       string `json:"slug"`
	SeriesSlug string `json:"series_slug"`
	Title    string `json:"title"`
	Status   string `json:"status"`
	Views    int64  `json:"views"`
	Size     int64  `json:"size"`
	Duration int64  `json:"duration"`
	Created  int64  `json:"created_at" gorm:"column:created_at"`
	SeriesID int64  `json:"series_id" gorm:"column:series_id"`
	Episode  int64  `json:"episode_no" gorm:"column:episode_no"`
}

// Overview 聚合 KPI、服务器状态、最近上传、播放排行、队列深度。
func (s *Service) Overview(ctx context.Context) (*Stats, error) {
	db := s.db
	var st Stats

	row := struct {
		Videos     int64
		Published  int64
		Draft      int64
		Processing int64
		Views      int64
		Storage    int64
		Series     int64
	}{}
	if err := db.WithContext(ctx).Raw(`
		SELECT COUNT(*) AS videos,
		       SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,
		       SUM(CASE WHEN status='draft' AND COALESCE(progress,0)=0 THEN 1 ELSE 0 END) AS draft,
		       SUM(CASE WHEN status='draft' AND COALESCE(progress,0)>0 THEN 1 ELSE 0 END) AS processing,
		       COALESCE(SUM(views),0) AS views,
		       COALESCE(SUM(size_bytes),0) AS storage,
		       (SELECT COUNT(*) FROM series) AS series
		  FROM videos`).Scan(&row).Error; err != nil {
		return nil, err
	}
	st.Videos, st.Published, st.Draft, st.Processing = row.Videos, row.Published, row.Draft, row.Processing
	st.Views, st.Storage, st.Series = row.Views, row.Storage, row.Series
	st.QueueDepth = s.q.Depth()

	var recent []Recent
	_ = db.WithContext(ctx).Raw(`
		SELECT v.id, v.slug, COALESCE(s.slug,'') AS series_slug, v.title_en AS title, v.status, v.views,
		       COALESCE(v.size_bytes,0) AS size, COALESCE(CAST(v.duration AS INTEGER),0) AS duration,
		       v.created_at, COALESCE(v.series_id,0) AS series_id, COALESCE(v.episode_no,0) AS episode_no
		  FROM videos v LEFT JOIN series s ON s.id = v.series_id
		 ORDER BY v.id DESC LIMIT 6`).Scan(&recent).Error
	if recent == nil {
		recent = []Recent{}
	}
	st.Recent = recent

	var top []Recent
	_ = db.WithContext(ctx).Raw(`
		SELECT v.id, v.slug, COALESCE(s.slug,'') AS series_slug, v.title_en AS title, v.status, v.views,
		       COALESCE(v.size_bytes,0) AS size, COALESCE(CAST(v.duration AS INTEGER),0) AS duration,
		       v.created_at, COALESCE(v.series_id,0) AS series_id, COALESCE(v.episode_no,0) AS episode_no
		  FROM videos v LEFT JOIN series s ON s.id = v.series_id
		 WHERE v.views > 0 ORDER BY v.views DESC LIMIT 6`).Scan(&top).Error
	if top == nil {
		top = []Recent{}
	}
	st.TopViewed = top

	st.Server = readServer(s.root, true)
	return &st, nil
}

// DailyUpload 是柱状图的一根柱子。
type DailyUpload struct {
	Date  string `json:"date"`
	Count int64  `json:"count"`
	Bytes int64  `json:"bytes"`
}

// DailyUploads 按天统计最近 N 天的上传数量（没有记录的日期补 0，保证柱子连续）。
func (s *Service) DailyUploads(ctx context.Context, days int) ([]DailyUpload, error) {
	type row struct {
		Day   string `gorm:"column:day"`
		Count int64  `gorm:"column:count"`
		Bytes int64  `gorm:"column:bytes"`
	}
	var rows []row
	err := s.db.WithContext(ctx).Raw(`
		SELECT date(created_at, 'unixepoch', 'localtime') AS day,
		       COUNT(*) AS count, COALESCE(SUM(size_bytes),0) AS bytes
		  FROM videos
		 WHERE created_at >= strftime('%s','now') - ?
		 GROUP BY day`, days*86400).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	byDay := map[string]row{}
	for _, r := range rows {
		byDay[r.Day] = r
	}
	out := make([]DailyUpload, 0, days)
	now := time.Now()
	for i := days - 1; i >= 0; i-- {
		d := now.AddDate(0, 0, -i).Format("2006-01-02")
		it := DailyUpload{Date: d}
		if r, ok := byDay[d]; ok {
			it.Count, it.Bytes = r.Count, r.Bytes
		}
		out = append(out, it)
	}
	return out, nil
}
