// Package queue 是对 Redis 的薄封装：任务入队 / 出队 + 进度缓存。
//
// Redis 不可用时降级成"直接内存队列"（channel），保证单机也能跑通转码，
// 只是重启会丢未处理任务 —— 灰度阶段够用。
package queue

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"
)

// Job 是一个转码任务。
type Job struct {
	VideoID int64  `json:"video_id"`
	Slug    string `json:"slug"`
	Input   string `json:"input"`  // 原片绝对路径
	Output  string `json:"output"` // HLS 输出目录
	Poster  string `json:"poster"` // 封面输出路径
	Kind    string `json:"kind"`   // series / video
}

// Queue 抽象队列；redis 为 nil 时走内存通道。
type Queue struct {
	rdb  *redis.Client
	key  string
	mem  chan Job
	stop chan struct{}
}

// New 连接 Redis；连不上就用内存队列并打印告警。
func New(url, key string) *Queue {
	q := &Queue{key: key, mem: make(chan Job, 64), stop: make(chan struct{})}
	opt, err := redis.ParseURL(url)
	if err != nil {
		slog.Warn("redis url invalid, fallback to memory queue", "err", err)
		return q
	}
	rdb := redis.NewClient(opt)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := rdb.Ping(ctx).Err(); err != nil {
		slog.Warn("redis unavailable, fallback to memory queue", "err", err)
		_ = rdb.Close()
		return q
	}
	q.rdb = rdb
	slog.Info("redis connected", "key", key)
	return q
}

// Push 入队。
func (q *Queue) Push(j Job) error {
	if q.rdb == nil {
		select {
		case q.mem <- j:
			return nil
		default:
			return errFull
		}
	}
	body, err := json.Marshal(j)
	if err != nil {
		return err
	}
	return q.rdb.RPush(context.Background(), q.key, body).Err()
}

// Pop 阻塞取一个任务（BRPOP 5s 超时，避免关停时卡住）。
func (q *Queue) Pop() (Job, error) {
	var j Job
	if q.rdb == nil {
		select {
		case job := <-q.mem:
			return job, nil
		case <-time.After(2 * time.Second):
			return j, ErrEmpty
		}
	}
	res, err := q.rdb.BRPop(context.Background(), 5*time.Second, q.key).Result()
	if err != nil {
		// 必须用 errors.Is 判断：早先是 strings.Contains(err.Error(), "redis: nil")，
		// 客户端一改文案就失效，空队列会被当成真实错误。
		if errors.Is(err, redis.Nil) {
			return j, ErrEmpty
		}
		return j, err
	}
	if len(res) < 2 {
		return j, ErrEmpty
	}
	if err := json.Unmarshal([]byte(res[1]), &j); err != nil {
		return j, err
	}
	return j, nil
}

// SetProgress 记录进度，供后台轮询（HSET 单键，字段少，不用额外结构）。
func (q *Queue) SetProgress(videoID int64, state string, percent int, note string) {
	if q.rdb == nil {
		return
	}
	key := "nova:transcode:" + itoa(videoID)
	q.rdb.HSet(context.Background(), key, map[string]interface{}{
		"state":   state,
		"percent": percent,
		"note":    note,
		"at":      time.Now().Unix(),
	})
	q.rdb.Expire(context.Background(), key, 12*time.Hour)
}

// Progress 读进度。
func (q *Queue) Progress(videoID int64) map[string]string {
	if q.rdb == nil {
		return map[string]string{}
	}
	return q.rdb.HGetAll(context.Background(), "nova:transcode:"+itoa(videoID)).Val()
}

// Depth 队列积压长度，/api/health 里用。
func (q *Queue) Depth() int64 {
	if q.rdb == nil {
		return int64(len(q.mem))
	}
	return q.rdb.LLen(context.Background(), q.key).Val()
}

// Close 释放连接。
func (q *Queue) Close() {
	if q.rdb != nil {
		_ = q.rdb.Close()
	}
}

func itoa(v int64) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}
