package i18n

import (
	"context"

	"gorm.io/gorm"
)

// Repository 只负责读写 series / videos 的两列 i18n JSON。
type Repository struct {
	db *gorm.DB
}

// NewRepository 构造。
func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }

func table(target string) (string, bool) {
	switch target {
	case "series":
		return "series", true
	case "video":
		return "videos", true
	}
	return "", false
}

// Load 读出两列原文。
func (r *Repository) Load(ctx context.Context, target string, id int64) (title, overview *string, err error) {
	tbl, ok := table(target)
	if !ok {
		return nil, nil, nil
	}
	var row struct {
		TitleI18n    *string `gorm:"column:title_i18n"`
		OverviewI18n *string `gorm:"column:overview_i18n"`
	}
	err = r.db.WithContext(ctx).Raw(
		"SELECT title_i18n, overview_i18n FROM "+tbl+" WHERE id = ?", id).Scan(&row).Error
	return row.TitleI18n, row.OverviewI18n, err
}

// Save 写回两列。
func (r *Repository) Save(ctx context.Context, target string, id int64, title, overview string) error {
	tbl, ok := table(target)
	if !ok {
		return nil
	}
	return r.db.WithContext(ctx).Exec(
		"UPDATE "+tbl+" SET title_i18n = ?, overview_i18n = ? WHERE id = ?", title, overview, id).Error
}
