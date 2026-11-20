// Package video 管剧集 / 影片 / 分集的模型与读取。
//
// 表结构沿用 PHP 版的 nova.db，不做任何迁移：GORM 只做映射，
// AutoMigrate 一次都不调用，避免两套后端抢着改别人家的 schema。
package video

// Series 对应 series 表。
type Series struct {
	ID             int64   `gorm:"column:id;primaryKey" json:"id"`
	Slug           string  `gorm:"column:slug" json:"slug"`
	TitleEN        string  `gorm:"column:title_en" json:"title_en"`
	TitleNative    *string `gorm:"column:title_native" json:"title_native"`
	OverviewEN     *string `gorm:"column:overview_en" json:"overview_en"`
	OverviewNative *string `gorm:"column:overview_native" json:"overview_native"`
	Poster         *string `gorm:"column:poster" json:"poster"`
	Backdrop       *string `gorm:"column:backdrop" json:"backdrop"`
	Year           *int64  `gorm:"column:year" json:"year"`
	Rating         *string `gorm:"column:rating" json:"rating"`
	Genres         *string `gorm:"column:genres" json:"genres"`
	Status         string  `gorm:"column:status" json:"status"`
	SortOrder      int64   `gorm:"column:sort_order" json:"sort_order"`
	CreatedAt      int64   `gorm:"column:created_at" json:"created_at"`
	PublishedAt    *int64  `gorm:"column:published_at" json:"published_at"`
	TitleI18n      *string `gorm:"column:title_i18n" json:"title_i18n"`
	OverviewI18n   *string `gorm:"column:overview_i18n" json:"overview_i18n"`
	TmdbID         *int64  `gorm:"column:tmdb_id" json:"tmdb_id"`
	TmdbType       *string `gorm:"column:tmdb_type" json:"tmdb_type"`
	CastJSON       *string `gorm:"column:cast_json" json:"cast_json"`
	Featured       int64   `gorm:"column:featured" json:"featured"`

	// 以下字段来自 SQL 子查询，不是表列
	EpCount       int64    `gorm:"column:ep_count;->" json:"ep_count"`
	FirstPoster   *string  `gorm:"column:first_poster;->" json:"first_poster"`
	FirstDuration *float64 `gorm:"column:first_duration;->" json:"first_duration"`
}

// TableName 固定表名。
func (Series) TableName() string { return "series" }

// Video 对应 videos 表（剧集的一集，或一部独立影片）。
type Video struct {
	ID             int64    `gorm:"column:id;primaryKey" json:"id"`
	Slug           string   `gorm:"column:slug" json:"slug"`
	SeriesID       *int64   `gorm:"column:series_id" json:"series_id"`
	EpisodeNo      *int64   `gorm:"column:episode_no" json:"episode_no"`
	TitleEN        string   `gorm:"column:title_en" json:"title_en"`
	TitleNative    *string  `gorm:"column:title_native" json:"title_native"`
	OverviewEN     *string  `gorm:"column:overview_en" json:"overview_en"`
	OverviewNative *string  `gorm:"column:overview_native" json:"overview_native"`
	Poster         *string  `gorm:"column:poster" json:"poster"`
	PosterWide     *string  `gorm:"column:poster_wide" json:"poster_wide"`
	SrcMP4         *string  `gorm:"column:src_mp4" json:"src_mp4"`
	HlsPath        *string  `gorm:"column:hls_path" json:"hls_path"`
	Duration       *float64 `gorm:"column:duration" json:"duration"`
	Width          *int64   `gorm:"column:width" json:"width"`
	Height         *int64   `gorm:"column:height" json:"height"`
	Codec          *string  `gorm:"column:codec" json:"codec"`
	Kbps           *int64   `gorm:"column:kbps" json:"kbps"`
	SizeBytes      *int64   `gorm:"column:size_bytes" json:"size_bytes"`
	Status         string   `gorm:"column:status" json:"status"`
	Progress       int64    `gorm:"column:progress" json:"progress"`
	Error          *string  `gorm:"column:error" json:"error"`
	Views          int64    `gorm:"column:views" json:"views"`
	SortOrder      int64    `gorm:"column:sort_order" json:"sort_order"`
	CreatedAt      int64    `gorm:"column:created_at" json:"created_at"`
	PublishedAt    *int64   `gorm:"column:published_at" json:"published_at"`
	TitleI18n      *string  `gorm:"column:title_i18n" json:"title_i18n"`
	OverviewI18n   *string  `gorm:"column:overview_i18n" json:"overview_i18n"`
	TmdbID         *int64   `gorm:"column:tmdb_id" json:"tmdb_id"`
	TmdbType       *string  `gorm:"column:tmdb_type" json:"tmdb_type"`
	CastJSON       *string  `gorm:"column:cast_json" json:"cast_json"`
	Year           *int64   `gorm:"column:year" json:"year"`
	Rating         *string  `gorm:"column:rating" json:"rating"`
	Genres         *string  `gorm:"column:genres" json:"genres"`
	Featured       int64    `gorm:"column:featured" json:"featured"`
}

// TableName 固定表名。
func (Video) TableName() string { return "videos" }

// Subtitle 对应 subtitles 表。
type Subtitle struct {
	ID      int64  `gorm:"column:id;primaryKey" json:"id"`
	VideoID int64  `gorm:"column:video_id" json:"video_id"`
	Lang    string `gorm:"column:lang" json:"lang"`
	Path    string `gorm:"column:path" json:"path"`
}

// TableName 固定表名。
func (Subtitle) TableName() string { return "subtitles" }
