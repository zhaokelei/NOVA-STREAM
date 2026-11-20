package upload

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/queue"
)

// Service 负责分片上传：init 建目录 → chunk 落盘 → complete 合并并投递转码任务。
//
// 分片目录放在 data/chunks/<uploadID>/，与 PHP 版约定一致（同一块盘，运维不用记两套路径）。
type Service struct {
	cfg  config.Config
	q    *queue.Queue
	vids *video.Repository
}

// NewService 构造。
func NewService(cfg config.Config, q *queue.Queue, vids *video.Repository) *Service {
	return &Service{cfg: cfg, q: q, vids: vids}
}

// Session 是分片会话元数据。
type Session struct {
	ID       string `json:"id"`
	Filename string `json:"filename"`
	Slug     string `json:"slug"`
	Title    string `json:"title"`
	Size     int64  `json:"size"`
	Kind     string `json:"kind"`
	SeriesID *int64 `json:"series_id"`
	Episode  *int64 `json:"episode_no"`
	Created  int64  `json:"created_at"`
}

func (s *Service) chunkDir(id string) string {
	return filepath.Join(s.cfg.MediaRoot, "data", "chunks", id)
}

// slugify 只保留字母数字与短横线，避免拼出奇怪的文件名。
//
// 中文/日文等非 ASCII 文件名会被整个丢掉：早先「死神来了6.mp4」只剩下 "6"，
// 生成一个纯数字的 URL。纯数字 slug 既难看，也容易和年份/集数混淆。
// 现在只要结果里没有任何字母（全是数字或空），就退化成 "video-<纳秒36进制>"。
func slugify(raw string) string {
	base := strings.ToLower(strings.TrimSuffix(raw, filepath.Ext(raw)))
	var b strings.Builder
	for _, r := range base {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '-' || r == '_' || r == ' ':
			b.WriteRune('-')
		}
	}
	out := strings.Trim(b.String(), "-")
	if len(out) > 60 {
		out = out[:60]
	}
	// 没有任何字母 = 中文名被丢光了（只剩数字）或整个为空，用随机串兜底。
	// 不能只用纳秒时间戳：Windows 时钟精度约 15ms，同一时刻并发上传会撞。
	if !strings.ContainsFunc(out, func(r rune) bool { return r >= 'a' && r <= 'z' }) {
		out = "video-" + randomSuffix()
	}
	return out
}

// randomSuffix 返回 8 字符随机十六进制串，用于无字母文件名。
func randomSuffix() string {
	var b [4]byte
	if _, err := rand.Read(b[:]); err != nil {
		// 退化到时间戳（几乎不会发生）
		return strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	return hex.EncodeToString(b[:])
}

// Init 建会话目录并写 meta.json。
func (s *Service) Init(ctx context.Context, filename, title, kind string, seriesID, episode *int64) (*Session, error) {
	if strings.TrimSpace(filename) == "" {
		return nil, httpx.ErrBadRequest("缺少文件名")
	}
	if s.cfg.ReadOnlyDB {
		return nil, httpx.E(503, "readonly", "当前为只读灰度模式，未开启写入")
	}
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return nil, err
	}
	sess := &Session{
		ID:       hex.EncodeToString(buf),
		Filename: filename,
		Slug:     slugify(filename),
		Title:    strings.TrimSpace(title),
		Kind:     kind,
		SeriesID: seriesID,
		Episode:  episode,
		Created:  time.Now().Unix(),
	}
	if sess.Title == "" {
		sess.Title = sess.Slug
	}
	dir := s.chunkDir(sess.ID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	body, _ := json.Marshal(sess)
	if err := os.WriteFile(filepath.Join(dir, "meta.json"), body, 0o644); err != nil {
		return nil, err
	}
	return sess, nil
}

// readSession 读回会话。
func (s *Service) readSession(id string) (*Session, error) {
	if id == "" || strings.ContainsAny(id, `/\`) {
		return nil, httpx.ErrBadRequest("upload_id 非法")
	}
	raw, err := os.ReadFile(filepath.Join(s.chunkDir(id), "meta.json"))
	if err != nil {
		return nil, httpx.ErrNotFound("上传会话")
	}
	var sess Session
	if err := json.Unmarshal(raw, &sess); err != nil {
		return nil, httpx.ErrInternal()
	}
	return &sess, nil
}

// SaveChunk 保存一个分片。index 从 0 开始，文件名补零保证字典序稳定。
func (s *Service) SaveChunk(id string, index int, r io.Reader, size int64) error {
	if _, err := s.readSession(id); err != nil {
		return err
	}
	if size > s.cfg.MaxChunkSize {
		return httpx.ErrBadRequest(fmt.Sprintf("分片超过上限 %d MB", s.cfg.MaxChunkSize/1024/1024))
	}
	if index < 0 || index > 100000 {
		return httpx.ErrBadRequest("index 非法")
	}
	dst := filepath.Join(s.chunkDir(id), fmt.Sprintf("%06d.part", index))
	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer f.Close()
	n, err := io.Copy(f, r)
	if err != nil {
		return err
	}
	if size > 0 && n != size {
		return httpx.ErrBadRequest("分片字节数不符")
	}
	return nil
}

// uniqueSlug 返回一个在 media/ 下不冲突的 slug。
//
// 首选原 slug；已被占用时追加随机后缀，仍留一层递增兜底。
// 早先用「分钟级」时间戳，同一分钟内传两个同名文件必撞；后来改纳秒，
// 但 Windows 时钟精度约 15ms，并发上传仍会撞 —— 所以用随机串。
func (s *Service) uniqueSlug(base string) string {
	dir := filepath.Join(s.cfg.MediaRoot, "media")
	free := func(slug string) bool {
		_, err := os.Stat(filepath.Join(dir, slug+".mp4"))
		return os.IsNotExist(err)
	}
	if free(base) {
		return base
	}
	for i := 0; i < 8; i++ {
		cand := base + "-" + randomSuffix()
		if i > 0 {
			cand += strconv.Itoa(i)
		}
		if free(cand) {
			return cand
		}
	}
	return base + "-" + randomSuffix() + randomSuffix()
}

// Complete 合并分片 → media/<slug>.mp4，建 draft 记录，投递转码任务。
func (s *Service) Complete(ctx context.Context, id string) (map[string]interface{}, error) {
	sess, err := s.readSession(id)
	if err != nil {
		return nil, err
	}
	dir := s.chunkDir(id)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	parts := make([]string, 0, len(entries))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".part") {
			parts = append(parts, filepath.Join(dir, e.Name()))
		}
	}
	if len(parts) == 0 {
		return nil, httpx.ErrBadRequest("没有任何分片")
	}
	sort.Strings(parts)

	// slug 若已存在则加后缀，避免覆盖线上正在播的片子。
	// 早先用「分钟级」时间戳，同一分钟内传两个同名文件必撞 UNIQUE —— 第二个
	// 建库失败，磁盘上却留下一个孤儿 media/*.mp4。现在用纳秒 + 递增探测。
	slug := s.uniqueSlug(sess.Slug)
	final := filepath.Join(s.cfg.MediaRoot, "media", slug+".mp4")
	if err := os.MkdirAll(filepath.Dir(final), 0o755); err != nil {
		return nil, err
	}

	/* 先写 .tmp 再原子 rename。
	 *
	 * 早先是直接 os.Create(final) 逐片追加，然后才 CreateDraft。两个问题：
	 *  - CreateDraft 失败（slug 撞 UNIQUE 等）时，media/<slug>.mp4 已经落盘，
	 *    成了孤儿文件，下次同 slug 上传还会因为 os.Stat 命中而再加后缀，越积越多。
	 *  - 合并中途失败会留下半个 mp4。
	 * 现在合并进 .tmp；建库成功后才 rename 到正式路径，任何一步失败都删掉 .tmp。 */
	tmp := final + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return nil, err
	}
	var total int64
	cleanup := func() { _ = out.Close(); _ = os.Remove(tmp) }
	for _, p := range parts {
		in, err := os.Open(p)
		if err != nil {
			cleanup()
			return nil, err
		}
		n, err := io.Copy(out, in)
		in.Close()
		if err != nil {
			cleanup()
			return nil, err
		}
		total += n
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(tmp)
		return nil, err
	}

	// 建库记录：标题没给就用 slug
	rec := &video.Video{
		Slug:      slug,
		SeriesID:  sess.SeriesID,
		EpisodeNo: sess.Episode,
		TitleEN:   sess.Title,
		SrcMP4:    strPtr("media/" + slug + ".mp4"),
		Status:    "draft",
	}
	videoID, err := s.vids.CreateDraft(ctx, rec)
	if err != nil {
		_ = os.Remove(tmp)
		return nil, err
	}

	// 建库成功 → 原子落位。失败则回滚库记录并删掉 .tmp，不留半成品。
	if err := os.Rename(tmp, final); err != nil {
		_ = os.Remove(tmp)
		_ = s.vids.DeleteByID(ctx, videoID)
		return nil, err
	}

	// 投递转码任务（Redis 队列；Redis 不可用时降级内存队列）
	job := queue.Job{
		VideoID: videoID,
		Slug:    slug,
		Input:   final,
		Output:  filepath.Join(s.cfg.MediaRoot, "hls", slug),
		Poster:  filepath.Join(s.cfg.MediaRoot, "posters", slug),
		Kind:    sess.Kind,
	}
	if err := s.q.Push(job); err != nil {
		return nil, err
	}
	s.q.SetProgress(videoID, "queued", 0, "已入队")

	// 分片目录用完即删，省磁盘
	_ = os.RemoveAll(dir)

	return map[string]interface{}{
		"video_id": videoID,
		"slug":     slug,
		"size":     total,
		"status":   "queued",
	}, nil
}

// Progress 查询转码进度。
func (s *Service) Progress(videoID int64) map[string]string {
	return s.q.Progress(videoID)
}

func strPtr(s string) *string { return &s }
