package upload

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
)

/* BUG-11 回归：slug 冲突不能再用分钟级时间戳。
 * 早先同一分钟内传两个同名文件，第二个必撞 UNIQUE → 建库失败，
 * 但磁盘上已经留下孤儿 media/*.mp4。 */
func TestUniqueSlug(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	s := &Service{cfg: config.Config{MediaRoot: root}}

	// 未被占用：原样返回
	if got := s.uniqueSlug("movie"); got != "movie" {
		t.Fatalf("空闲 slug 应原样返回，得到 %q", got)
	}

	// 占用一个，再连续要 5 个，必须互不相同
	if err := os.WriteFile(filepath.Join(root, "media", "movie.mp4"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{"movie": true}
	for i := 0; i < 5; i++ {
		got := s.uniqueSlug("movie")
		if seen[got] {
			t.Fatalf("第 %d 次生成了重复 slug %q（分钟级时间戳的老毛病）", i+1, got)
		}
		seen[got] = true
		// 模拟真实落盘：下一轮必须能看见它
		if err := os.WriteFile(filepath.Join(root, "media", got+".mp4"), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestSlugify(t *testing.T) {
	cases := map[string]string{
		"Final Destination Bloodlines.mp4": "final-destination-bloodlines",
		"死神来了6.mp4":                       "6", // 非 ASCII 被丢掉，只剩数字
		"":                                 "video",
		"---.mp4":                          "video",
	}
	for in, want := range cases {
		if got := slugify(in); got != want {
			t.Errorf("slugify(%q) = %q，期望 %q", in, got, want)
		}
	}
}
