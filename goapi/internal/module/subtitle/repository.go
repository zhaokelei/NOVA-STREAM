package subtitle

import (
	"context"

	"gorm.io/gorm"
)

// Row 对应 subtitles 表。
type Row struct {
	ID      int64  `gorm:"column:id;primaryKey" json:"id"`
	VideoID int64  `gorm:"column:video_id" json:"video_id"`
	Lang    string `gorm:"column:lang" json:"lang"`
	Path    string `gorm:"column:path" json:"path"`
}

// TableName 固定表名。
func (Row) TableName() string { return "subtitles" }

// Repository 字幕表的读写。
type Repository struct {
	db *gorm.DB
}

// NewRepository 构造。
func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }

// List 某集的字幕。
func (r *Repository) List(ctx context.Context, videoID int64) ([]Row, error) {
	var rows []Row
	err := r.db.WithContext(ctx).Where("video_id = ?", videoID).Order("lang").Find(&rows).Error
	return rows, err
}

// Upsert 同一语言只保留一条（表上有 UNIQUE(video_id, lang)）。
func (r *Repository) Upsert(ctx context.Context, videoID int64, lang, path string) error {
	return r.db.WithContext(ctx).Exec(`
		INSERT INTO subtitles (video_id, lang, path) VALUES (?, ?, ?)
		ON CONFLICT(video_id, lang) DO UPDATE SET path = excluded.path`,
		videoID, lang, path).Error
}

// Delete 删除一条。
func (r *Repository) Delete(ctx context.Context, id int64) error {
	return r.db.WithContext(ctx).Exec("DELETE FROM subtitles WHERE id = ?", id).Error
}
