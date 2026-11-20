package transcode

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

/* BUG-12 回归：SliceHLS 必须先把输出目录清空。
 * 早先 -y 只覆盖同名文件，上次失败留下的多余 seg_*.ts 会一直占磁盘，
 * 还会被 DirSize 算进 size_bytes（体积虚高）。 */
func TestSliceHLSClearsOutputDir(t *testing.T) {
	out := t.TempDir()
	// 造出「上次失败留下的残留」
	stale := []string{"seg_0099.ts", "seg_0100.ts", "index.m3u8", "garbage.tmp"}
	for _, name := range stale {
		if err := os.WriteFile(filepath.Join(out, name), []byte("stale"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	p := Pipeline{FFmpeg: "definitely-not-a-real-ffmpeg-binary"}
	// 用不存在的 ffmpeg：cmd.Start 会失败，但清目录发生在它之前
	_ = p.SliceHLS(context.Background(), "/nonexistent/input.mp4", out, nil)

	for _, name := range stale {
		if _, err := os.Stat(filepath.Join(out, name)); err == nil {
			t.Errorf("残留文件 %q 没有被清掉", name)
		}
	}
	// 目录本身应该还在（MkdirAll 重建）
	if st, err := os.Stat(out); err != nil || !st.IsDir() {
		t.Error("输出目录应在清理后重建")
	}
}
