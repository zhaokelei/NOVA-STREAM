package user

import (
	"context"
	"time"

	"gorm.io/gorm"
)

// Repository 只碰 admins 表。
type Repository struct {
	db *gorm.DB
}

// NewRepository 构造。
func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }

// ByUsername 按用户名取账号。
func (r *Repository) ByUsername(ctx context.Context, name string) (*Admin, error) {
	var a Admin
	err := r.db.WithContext(ctx).Where("username = ?", name).First(&a).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

// ByID 按主键取账号（改密码时校验旧密码用）。
func (r *Repository) ByID(ctx context.Context, id int64) (*Admin, error) {
	var a Admin
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&a).Error; err != nil {
		return nil, err
	}
	return &a, nil
}

// Count 账号数量，用于首次启动初始化。
func (r *Repository) Count(ctx context.Context) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&Admin{}).Count(&n).Error
	return n, err
}

// Create 新增账号（密码哈希由 service 生成）。
func (r *Repository) Create(ctx context.Context, name, hash string) error {
	return r.db.WithContext(ctx).Exec(
		"INSERT INTO admins (username, pass_hash, created_at) VALUES (?, ?, ?)",
		name, hash, time.Now().Unix()).Error
}

// UpdatePassword 改密码。
func (r *Repository) UpdatePassword(ctx context.Context, id int64, hash string) error {
	return r.db.WithContext(ctx).Exec("UPDATE admins SET pass_hash = ? WHERE id = ?", hash, id).Error
}
