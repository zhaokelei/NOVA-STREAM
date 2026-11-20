package video

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

/* BUG-08 回归：Count() 与 Find() 必须用各自独立的 statement 副本。
 *
 * GORM 的 Count() 会改写 Statement（SELECT * → SELECT count(*)）。1.25.12 内部
 * 会保存/恢复，所以现在"看起来正常"，但这是已知脆弱点：升级、或给 tx 加
 * Select()/Joins() 之后极易静默出错（总数对、列表空）。用 Session 隔离后，
 * 两条查询互不影响，下面同时验证「总数」和「分页内容」都正确。
 */
func newTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	// 测试结束前必须关掉底层连接，否则 Windows 上临时目录删不掉
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	if err := db.Exec(`CREATE TABLE videos (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		slug TEXT UNIQUE NOT NULL,
		title_en TEXT, title_native TEXT,
		status TEXT NOT NULL DEFAULT 'draft',
		series_id INTEGER, episode_no INTEGER,
		created_at INTEGER NOT NULL DEFAULT 0,
		published_at INTEGER
	)`).Error; err != nil {
		t.Fatalf("建表失败: %v", err)
	}
	return db
}

// seed 插入 n 条，slug 带前缀避免多次调用撞 UNIQUE。
func seed(t *testing.T, db *gorm.DB, prefix string, n int, status string) {
	t.Helper()
	for i := 1; i <= n; i++ {
		if err := db.Exec(
			`INSERT INTO videos (slug, title_en, status, created_at) VALUES (?, ?, ?, ?)`,
			fmt.Sprintf("%s%03d", prefix, i), fmt.Sprintf("%s Title %d", prefix, i), status, 1000+i).Error; err != nil {
			t.Fatalf("插入失败: %v", err)
		}
	}
}

func TestAdminListCountAndFindIndependent(t *testing.T) {
	db := newTestDB(t)
	seed(t, db, "pub", 5, "published")
	seed(t, db, "drf", 3, "draft") // 共 8 条，其中 published 5 条
	r := NewRepository(db)

	rows, total, err := r.AdminList(context.Background(), "published", "", 1, 2, 0)
	if err != nil {
		t.Fatalf("AdminList 报错: %v", err)
	}
	if total != 5 {
		t.Fatalf("总数应为 5，得到 %d", total)
	}
	if len(rows) != 2 {
		t.Fatalf("第一页应为 2 条，得到 %d 条", len(rows))
	}

	// 再翻一页，确认 Offset 没被 Count 污染
	rows2, total2, err := r.AdminList(context.Background(), "published", "", 3, 2, 0)
	if err != nil {
		t.Fatalf("第二页报错: %v", err)
	}
	if total2 != 5 {
		t.Fatalf("第二页总数应为 5，得到 %d", total2)
	}
	if len(rows2) != 1 {
		t.Fatalf("第 3 页应只剩 1 条，得到 %d 条", len(rows2))
	}
	if rows2[0].ID == rows[0].ID {
		t.Error("两页返回了同一条记录，Offset 被 Count 污染")
	}
}

func TestAdminListNoFilter(t *testing.T) {
	db := newTestDB(t)
	seed(t, db, "all", 4, "published")
	r := NewRepository(db)

	rows, total, err := r.AdminList(context.Background(), "", "", 1, 10, 0)
	if err != nil {
		t.Fatalf("报错: %v", err)
	}
	if total != 4 || len(rows) != 4 {
		t.Fatalf("无过滤时应返回全部 4 条，得到 total=%d rows=%d", total, len(rows))
	}
}
