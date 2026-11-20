package site

import (
	"context"

	"gorm.io/gorm"
)

// Repository 只碰 settings 表。
type Repository struct {
	db *gorm.DB
}

// NewRepository 构造。
func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }

// All 读出全部设置。
func (r *Repository) All(ctx context.Context) (map[string]string, error) {
	var rows []Setting
	if err := r.db.WithContext(ctx).Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[string]string, len(rows))
	for _, s := range rows {
		out[s.K] = s.V
	}
	return out, nil
}

// Set 写入单条（upsert）。
func (r *Repository) Set(ctx context.Context, k, v string) error {
	return r.db.WithContext(ctx).Exec(
		"INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v).Error
}
