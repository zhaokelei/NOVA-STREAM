// Package database 负责打开 SQLite、设置 PRAGMA，并做一次轻量结构校验。
//
// 用 glebarez/sqlite（纯 Go 驱动）而不是 mattn/go-sqlite3：
// 前者不需要 CGO，本地 Windows 也能直接交叉编译出 linux/amd64 单文件。
package database

import (
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// Open 打开数据库。readOnly 为 true 时用只读模式连接，写操作会直接报错。
func Open(path string, readOnly bool) (*gorm.DB, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("数据库文件不可读 %s: %w", path, err)
	}

	dsn := path
	if readOnly {
		// mode=ro：内核层拒绝写入，比应用层判断更可靠
		dsn = path + "?mode=ro&_pragma=busy_timeout(5000)"
	} else {
		dsn = path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)"
	}

	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Warn),
		NowFunc: func() time.Time { return time.Now().UTC() },
	})
	if err != nil {
		return nil, err
	}

	sqlDB, err := db.DB()
	if err != nil {
		return nil, err
	}
	// SQLite 单写多读：连接池不要开太大，避免 busylock
	sqlDB.SetMaxOpenConns(4)
	sqlDB.SetMaxIdleConns(2)
	sqlDB.SetConnMaxLifetime(time.Hour)

	dir := filepath.Dir(path)
	slog.Info("database opened", "path", path, "readonly", readOnly, "dir", dir)
	return db, nil
}
