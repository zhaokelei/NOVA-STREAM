// Package transcode 是后台转码流水线。
//
// 为什么必须是独立 worker：宝塔的 PHP-FPM 禁了 exec/proc_open，Web 进程里压根起不来
// ffmpeg；Go 版延续同样的拓扑 —— API 只入队，worker 用 goroutine 消费 Redis 队列。
package transcode

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// ProbeInfo 是 ffprobe 的关键参数。
type ProbeInfo struct {
	Duration float64
	Width    int64
	Height   int64
	Codec    string
	Kbps     int64
}

// Pipeline 封装三条 ffmpeg 命令：切片 / 抽封面 / 派生 16:9 图。
type Pipeline struct {
	FFmpeg  string
	FFprobe string
}

// Probe 读时长、分辨率、编码、码率。
func (p Pipeline) Probe(ctx context.Context, input string) (ProbeInfo, error) {
	out, err := exec.CommandContext(ctx, p.FFprobe,
		"-v", "error",
		"-select_streams", "v:0",
		"-show_entries", "stream=width,height,codec_name,bit_rate:format=duration,bit_rate",
		"-of", "json", input).Output()
	if err != nil {
		return ProbeInfo{}, fmt.Errorf("ffprobe: %w", err)
	}
	var raw struct {
		Streams []struct {
			Width    int    `json:"width"`
			Height   int    `json:"height"`
			CodecName string `json:"codec_name"`
			BitRate  string `json:"bit_rate"`
		} `json:"streams"`
		Format struct {
			Duration string `json:"duration"`
			BitRate  string `json:"bit_rate"`
		} `json:"format"`
	}
	if err := json.Unmarshal(out, &raw); err != nil {
		return ProbeInfo{}, err
	}
	info := ProbeInfo{}
	if len(raw.Streams) > 0 {
		info.Width = int64(raw.Streams[0].Width)
		info.Height = int64(raw.Streams[0].Height)
		info.Codec = raw.Streams[0].CodecName
		if v, err := strconv.ParseInt(raw.Streams[0].BitRate, 10, 64); err == nil {
			info.Kbps = v / 1000
		}
	}
	if v, err := strconv.ParseFloat(raw.Format.Duration, 64); err == nil {
		info.Duration = v
	}
	if info.Kbps == 0 {
		if v, err := strconv.ParseInt(raw.Format.BitRate, 10, 64); err == nil {
			info.Kbps = v / 1000
		}
	}
	return info, nil
}

// SliceHLS 用 -c copy 切片：不重编码、不掉画质，CPU 占用极低。
// onPercent 回调 0-100，由调用方换算成整体进度。
func (p Pipeline) SliceHLS(ctx context.Context, input, outDir string, onPercent func(int)) error {
	/* 先清空输出目录再切。
	 *
	 * -y 只覆盖同名文件，不会删掉上次失败留下的片段：如果这次生成的 seg 比
	 * 上次少，多出来的旧 seg_*.ts 会留在目录里，既占磁盘又被 DirSize 算进
	 * size_bytes（体积虚高）。整目录重建最干净。 */
	if err := os.RemoveAll(outDir); err != nil {
		return err
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return err
	}
	args := []string{
		"-y", "-hide_banner", "-loglevel", "error",
		"-i", input,
		"-c", "copy",
		"-start_number", "0",
		"-hls_time", "6",
		"-hls_list_size", "0",
		"-hls_segment_filename", filepath.Join(outDir, "seg_%04d.ts"),
		"-progress", "pipe:1", "-nostats",
		filepath.Join(outDir, "index.m3u8"),
	}
	cmd := exec.CommandContext(ctx, p.FFmpeg, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	buf := make([]byte, 4096)
	acc := ""
	for {
		n, rerr := stdout.Read(buf)
		if n > 0 {
			acc += string(buf[:n])
			// ffmpeg -progress 输出 key=value 行，out_time_ms 可估算进度
			if i := strings.LastIndex(acc, "out_time_ms="); i >= 0 {
				line := acc[i+len("out_time_ms="):]
				if j := strings.IndexByte(line, '\n'); j > 0 {
					if ms, err := strconv.ParseInt(strings.TrimSpace(line[:j]), 10, 64); err == nil && onPercent != nil {
						onPercent(int(ms / 1000))
					}
				}
			}
			if len(acc) > 8192 {
				acc = acc[len(acc)-2048:]
			}
		}
		if rerr != nil {
			break
		}
	}
	if err := cmd.Wait(); err != nil {
		return fmt.Errorf("ffmpeg hls: %w", err)
	}
	return nil
}

// Poster 在 25% 处截一帧做封面，再派生 1280×720 的 wide 图。
// 抽帧失败时回退首帧，保证封面非空。
func (p Pipeline) Poster(ctx context.Context, input, outBase string, duration float64) (string, string, error) {
	if err := os.MkdirAll(filepath.Dir(outBase), 0o755); err != nil {
		return "", "", err
	}
	ss := duration * 0.25
	if ss < 1 {
		ss = 0
	}
	poster := outBase + ".jpg"
	wide := outBase + "-wide.jpg"

	shot := func(at float64) error {
		return exec.CommandContext(ctx, p.FFmpeg,
			"-y", "-hide_banner", "-loglevel", "error",
			"-ss", strconv.FormatFloat(at, 'f', 2, 64),
			"-i", input, "-frames:v", "1", "-q:v", "2", poster).Run()
	}
	if err := shot(ss); err != nil || fileSize(poster) == 0 {
		if err := shot(0); err != nil {
			return "", "", fmt.Errorf("封面截帧失败: %w", err)
		}
	}

	// 16:9 派生图（等比放大后居中裁切）
	_ = exec.CommandContext(ctx, p.FFmpeg,
		"-y", "-hide_banner", "-loglevel", "error",
		"-i", poster,
		"-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
		"-q:v", "3", wide).Run()

	return poster, wide, nil
}

func fileSize(path string) int64 {
	st, err := os.Stat(path)
	if err != nil {
		return 0
	}
	return st.Size()
}

// DirSize 统计输出目录总大小（写入 size_bytes）。
func DirSize(dir string) int64 {
	var total int64
	_ = filepath.Walk(dir, func(_ string, info os.FileInfo, err error) error {
		if err == nil && info != nil && !info.IsDir() {
			total += info.Size()
		}
		return nil
	})
	return total
}
