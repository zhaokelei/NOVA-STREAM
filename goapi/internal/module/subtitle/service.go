package subtitle

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Service 处理字幕文件落盘与入库。
//
// 文件命名沿用站点约定：subtitles/<slug>.<lang>.vtt（srt 会原样保存，扩展名保持上传时的后缀，
// 播放器按 path 请求，nginx 的 location 已按扩展名给 default_type）。
type Service struct {
	repo *Repository
	vids *video.Repository
	cfg  config.Config
}

// NewService 构造。
func NewService(repo *Repository, vids *video.Repository, cfg config.Config) *Service {
	return &Service{repo: repo, vids: vids, cfg: cfg}
}

// Upload 保存字幕。lang 用 ISO 短码（zh/en/ja…），与前端 subNames 对应。
func (s *Service) Upload(ctx context.Context, videoID int64, lang, filename string, r io.Reader) (*Row, error) {
	lang = strings.ToLower(strings.TrimSpace(lang))
	if !validLang(lang) {
		return nil, httpx.ErrBadRequest("lang 不支持（zh/en/ja/ko/es/fr/de/ru/fil）")
	}
	ext := strings.ToLower(filepath.Ext(filename))
	if ext != ".vtt" && ext != ".srt" {
		return nil, httpx.ErrBadRequest("只接受 .vtt 或 .srt")
	}
	v, err := s.vids.ByID(ctx, videoID)
	if err != nil || v == nil {
		return nil, httpx.ErrNotFound("影片")
	}

	rel := filepath.ToSlash(filepath.Join("subtitles", fmt.Sprintf("%s.%s%s", v.Slug, lang, ext)))
	dst := filepath.Join(s.cfg.MediaRoot, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return nil, err
	}
	f, err := os.Create(dst)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	n, err := io.Copy(f, io.LimitReader(r, 8<<20))
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, httpx.ErrBadRequest("文件为空")
	}
	if err := s.repo.Upsert(ctx, videoID, lang, rel); err != nil {
		return nil, err
	}
	return &Row{VideoID: videoID, Lang: lang, Path: rel}, nil
}

// List 列出某集字幕。
func (s *Service) List(ctx context.Context, videoID int64) ([]Row, error) {
	return s.repo.List(ctx, videoID)
}

// Delete 删除字幕记录（文件保留，避免误删后无法恢复）。
func (s *Service) Delete(ctx context.Context, id int64) error {
	return s.repo.Delete(ctx, id)
}

func validLang(l string) bool {
	switch l {
	case "zh", "en", "ja", "ko", "es", "fr", "de", "ru", "fil":
		return true
	}
	return false
}
