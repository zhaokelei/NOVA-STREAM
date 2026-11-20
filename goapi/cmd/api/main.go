// Command api 是 Go 版后端的唯一入口。
//
// 装配顺序：配置 → 数据库 → 队列 → 转码 worker → HTTP 服务。
// 关停时先停 worker（等当前 ffmpeg 收尾），再优雅关闭 HTTP。
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/zhaokelei/nova-stream/goapi/internal/app"
	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/transcode"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/user"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/database"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/queue"
)

func main() {
	cfg := config.Load()

	level := slog.LevelInfo
	if !cfg.IsProduction() {
		level = slog.LevelDebug
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: level})))
	slog.Info("starting nova goapi", "env", cfg.Env, "addr", cfg.Addr, "db", cfg.DBPath, "readonly", cfg.ReadOnlyDB)

	db, err := database.Open(cfg.DBPath, cfg.ReadOnlyDB)
	if err != nil {
		slog.Error("open database failed", "err", err)
		os.Exit(1)
	}

	// 首次部署自动建后台账号（已有账号则跳过）
	userSvc := user.NewService(user.NewRepository(db), cfg)
	if !cfg.ReadOnlyDB {
		if err := userSvc.EnsureSeed(context.Background()); err != nil {
			slog.Warn("seed admin failed", "err", err)
		}
	}

	q := queue.New(cfg.RedisURL, cfg.QueueKey)
	defer q.Close()

	// 转码 worker：即使队列为空也常驻，是独立的 goroutine 池
	videoRepo := video.NewRepository(db)
	worker := transcode.NewWorker(cfg, q, videoRepo)
	worker.Start(context.Background())
	defer worker.Stop()

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           app.New(app.Deps{Cfg: cfg, DB: db, Q: q}),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}

	go func() {
		slog.Info("http listening", "addr", cfg.Addr, "version", httpx.Version)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("http server stopped", "err", err)
			os.Exit(1)
		}
	}()

	// 等信号
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	slog.Info("shutting down")

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	worker.Stop()
	if err := srv.Shutdown(ctx); err != nil {
		slog.Warn("graceful shutdown failed", "err", err)
	}
	slog.Info("bye")
}
