// Package config 集中读取环境变量，给出一份显式配置结构。
//
// 刻意不用 viper 之类的库：这个服务只有十来个开关，环境变量 + 默认值足够了，
// 少一个依赖就少一处升级风险。
package config

import (
	"os"
	"strconv"
	"strings"
)

// Config 是整份运行时配置。
type Config struct {
	Addr          string // 监听地址，默认 0.0.0.0:8082
	Env           string // development / production
	DBPath        string // SQLite 文件路径（与 PHP 站共用 nova.db）
	ReadOnlyDB    bool   // 灰度只读开关：true 时拒绝所有写库操作
	AssetBase     string // 媒体地址前缀；生产留空表示同域
	RedisURL      string // redis://127.0.0.1:6379/0
	QueueKey      string // 转码任务队列名
	JWTSecret     string
	JWTExpireHour int
	AdminUser     string
	AdminPass     string
	MediaRoot     string // 原片/切片根目录，worker 用
	FFmpegBin     string
	FFprobeBin    string
	MaxChunkSize  int64 // 单片上限（字节）
	Workers       int   // 转码并发
}

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envBool(key string, def bool) bool {
	v := strings.ToLower(env(key, ""))
	if v == "" {
		return def
	}
	return v == "1" || v == "true" || v == "yes" || v == "on"
}

func envInt(key string, def int) int {
	if v, err := strconv.Atoi(env(key, "")); err == nil {
		return v
	}
	return def
}

// Load 从环境变量装配配置。
func Load() Config {
	return Config{
		Addr:          env("GOAPI_ADDR", "0.0.0.0:8082"),
		Env:           env("GOAPI_ENV", "development"),
		DBPath:        env("GOAPI_DB", "/var/www/streaming/data/nova.db"),
		ReadOnlyDB:    envBool("GOAPI_DB_READONLY", false),
		AssetBase:     strings.TrimRight(env("GOAPI_ASSET_BASE", ""), "/"),
		RedisURL:      env("GOAPI_REDIS", "redis://127.0.0.1:6379/0"),
		QueueKey:      env("GOAPI_QUEUE", "nova:transcode:jobs"),
		JWTSecret:     env("GOAPI_JWT_SECRET", "nova-goapi-dev-secret-change-me"),
		JWTExpireHour: envInt("GOAPI_JWT_HOURS", 72),
		AdminUser:     env("GOAPI_ADMIN_USER", "admin"),
		AdminPass:     env("GOAPI_ADMIN_PASS", "969595288aA@"),
		MediaRoot:     env("GOAPI_MEDIA_ROOT", "/var/www/streaming"),
		FFmpegBin:     env("GOAPI_FFMPEG", "ffmpeg"),
		FFprobeBin:    env("GOAPI_FFPROBE", "ffprobe"),
		MaxChunkSize:  int64(envInt("GOAPI_CHUNK_MAX", 16*1024*1024)),
		Workers:       envInt("GOAPI_WORKERS", 1),
	}
}

// IsProduction 供日志/调试开关使用。
func (c Config) IsProduction() bool { return c.Env == "production" }
