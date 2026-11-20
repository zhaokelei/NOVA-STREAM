package transcode

import (
	"context"
	"log/slog"
	"path/filepath"
	"time"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/queue"
)

// Worker 消费 Redis 队列，串行跑 ffmpeg。
//
// Workers > 1 时会并行起多个 goroutine；1 核机器建议就用 1，否则切片互相抢 IO。
type Worker struct {
	cfg    config.Config
	q      *queue.Queue
	vids   *video.Repository
	pipe   Pipeline
	cancel context.CancelFunc
}

// NewWorker 构造。
func NewWorker(cfg config.Config, q *queue.Queue, vids *video.Repository) *Worker {
	return &Worker{
		cfg:  cfg,
		q:    q,
		vids: vids,
		pipe: Pipeline{FFmpeg: cfg.FFmpegBin, FFprobe: cfg.FFprobeBin},
	}
}

// Start 起 N 个消费协程，返回后立刻继续（不阻塞调用方）。
func (w *Worker) Start(parent context.Context) {
	ctx, cancel := context.WithCancel(parent)
	w.cancel = cancel
	n := w.cfg.Workers
	if n < 1 {
		n = 1
	}
	for i := 0; i < n; i++ {
		go w.loop(ctx, i)
	}
	slog.Info("transcode worker started", "goroutines", n, "queue", w.cfg.QueueKey)
}

// Stop 停止消费（正在跑的 ffmpeg 会被 ctx 取消）。
func (w *Worker) Stop() {
	if w.cancel != nil {
		w.cancel()
	}
}

func (w *Worker) loop(ctx context.Context, idx int) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		job, err := w.q.Pop()
		if err != nil {
			continue // 空队列 / 瞬时错误，继续拉
		}
		if err := w.handle(ctx, job); err != nil {
			slog.Error("transcode failed", "video", job.VideoID, "slug", job.Slug, "err", err)
			_ = w.vids.MarkFailed(ctx, job.VideoID, err.Error())
			w.q.SetProgress(job.VideoID, "failed", 0, err.Error())
		}
	}
}

// handle 单个任务的完整流水线：probe → 切片 → 封面 → 回写。
func (w *Worker) handle(ctx context.Context, job queue.Job) error {
	start := time.Now()
	w.q.SetProgress(job.VideoID, "running", 1, "读取媒体信息")

	info, err := w.pipe.Probe(ctx, job.Input)
	if err != nil {
		return err
	}

	// 0-80% 归切片，80-95% 归封面，最后落库
	last := -1
	err = w.pipe.SliceHLS(ctx, job.Input, job.Output, func(second int) {
		if info.Duration <= 0 {
			return
		}
		p := int(float64(second) / info.Duration * 80)
		if p > 80 {
			p = 80
		}
		if p != last {
			last = p
			w.q.SetProgress(job.VideoID, "running", p, "切片中")
			_ = w.vids.SetProgress(ctx, job.VideoID, int64(p))
		}
	})
	if err != nil {
		return err
	}

	w.q.SetProgress(job.VideoID, "running", 88, "生成封面")
	posterAbs, wideAbs, err := w.pipe.Poster(ctx, job.Input, job.Poster, info.Duration)
	if err != nil {
		return err
	}

	// 库里存相对路径（与 PHP 版一致：不带前导斜杠）
	rel := func(abs string) string {
		if abs == "" {
			return ""
		}
		r, err := filepath.Rel(w.cfg.MediaRoot, abs)
		if err != nil {
			return abs
		}
		return filepath.ToSlash(r)
	}

	// hls 路径存目录 + index.m3u8
	hlsRel := rel(filepath.Join(job.Output, "index.m3u8"))
	size := DirSize(job.Output) + fileSize(posterAbs) + fileSize(wideAbs)

	w.q.SetProgress(job.VideoID, "running", 96, "回写数据库")
	if err := w.vids.MarkReady(ctx, job.VideoID, hlsRel, rel(posterAbs), rel(wideAbs),
		info.Duration, info.Width, info.Height, info.Kbps, size, info.Codec); err != nil {
		return err
	}

	w.q.SetProgress(job.VideoID, "done", 100, "完成")
	slog.Info("transcode done",
		"video", job.VideoID, "slug", job.Slug,
		"hls", hlsRel, "codec", info.Codec, "kbps", info.Kbps,
		"sec", int(time.Since(start).Seconds()))
	return nil
}

// Ctx 让外部能停掉正在跑的 ffmpeg。
func (w *Worker) Ctx() context.Context {
	return context.Background()
}
