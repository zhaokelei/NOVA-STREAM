// Package config 集中读取环境变量，给出一份显式配置结构。
//
// 刻意不用 viper 之类的库：这个服务只有十来个开关，环境变量 + 默认值足够了，
// 少一个依赖就少一处升级风险。
package config

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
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
//
// 安全相关的两项没有默认值：
//   - GOAPI_JWT_SECRET 缺失时随机生成（重启后所有会话失效，但绝不会用弱密钥）
//   - GOAPI_ADMIN_PASS 缺失时不创建管理员，后台登录直接不可用
//
// 早先这两个都有硬编码默认值（一个固定 JWT 密钥、一个固定后台密码），
// 并且随代码推到了公开仓库 —— 等于把后台口令公开了。
func Load() Config {
	return Config{
		Addr:          env("GOAPI_ADDR", "0.0.0.0:8082"),
		Env:           env("GOAPI_ENV", "development"),
		DBPath:        env("GOAPI_DB", "/var/www/streaming/data/nova.db"),
		ReadOnlyDB:    envBool("GOAPI_DB_READONLY", false),
		AssetBase:     strings.TrimRight(env("GOAPI_ASSET_BASE", ""), "/"),
		RedisURL:      env("GOAPI_REDIS", "redis://127.0.0.1:6379/0"),
		QueueKey:      env("GOAPI_QUEUE", "nova:transcode:jobs"),
		JWTSecret:     jwtSecret(),
		JWTExpireHour: envInt("GOAPI_JWT_HOURS", 72),
		AdminUser:     env("GOAPI_ADMIN_USER", "admin"),
		AdminPass:     env("GOAPI_ADMIN_PASS", ""),
		MediaRoot:     env("GOAPI_MEDIA_ROOT", "/var/www/streaming"),
		FFmpegBin:     env("GOAPI_FFMPEG", "ffmpeg"),
		FFprobeBin:    env("GOAPI_FFPROBE", "ffprobe"),
		MaxChunkSize:  int64(envInt("GOAPI_CHUNK_MAX", 16*1024*1024)),
		Workers:       envInt("GOAPI_WORKERS", 1),
	}
}

/* jwtSecret 优先用环境变量；没配就随机生成一个并打告警。
 *
 * 随机值意味着每次重启都会让已签发的 token 失效（用户需重新登录），
 * 这是有意的取舍：宁可不方便，也不用一个人人皆知的默认密钥。 */
func jwtSecret() string {
	if v := strings.TrimSpace(env("GOAPI_JWT_SECRET", "")); v != "" {
		return v
	}
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		// crypto/rand 失败极罕见；此时拒绝启动比用可预测密钥安全
		panic("无法生成 JWT 密钥: " + err.Error())
	}
	slog.Warn("GOAPI_JWT_SECRET 未配置，已生成临时随机密钥；重启后所有登录会话将失效")
	return hex.EncodeToString(b[:])
}

// IsProduction 供日志/调试开关使用。
func (c Config) IsProduction() bool { return c.Env == "production" }
