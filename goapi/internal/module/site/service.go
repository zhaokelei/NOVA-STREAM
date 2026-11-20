package site

import (
	"context"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Service 站点级信息（站点名、可用语言等），给前端初始化用。
type Service struct {
	repo *Repository
}

// NewService 构造。
func NewService(repo *Repository) *Service { return &Service{repo: repo} }

// 前端支持的语言，与 web/i18n/*.json 对齐。
var Langs = []string{"zh", "en", "ja", "ko", "es", "fr", "de", "ru", "fil"}

// Meta 返回站点信息 + 语言列表。
func (s *Service) Meta(ctx context.Context, lang string) (map[string]interface{}, error) {
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, err
	}
	title := all["site_title"]
	if title == "" {
		title = "NOVA STREAM"
	}
	return map[string]interface{}{
		"title":   title,
		"tagline": all["site_tagline"],
		"icon":    all["site_icon"],
		"lang":    lang,
		"langs":   Langs,
	}, nil
}

// Settings 管理端读取（脱敏：token/key 只回显是否已配置）。
func (s *Service) Settings(ctx context.Context) (map[string]string, error) {
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(all))
	for k, v := range all {
		switch k {
		case "tmdb_token", "ai_key", "omdb_key":
			if v != "" {
				out[k] = "已配置"
			} else {
				out[k] = ""
			}
		default:
			out[k] = v
		}
	}
	return out, nil
}

// SaveSettings 批量写入，只接受白名单键，避免前端把任意字段塞进库。
func (s *Service) SaveSettings(ctx context.Context, in map[string]string) error {
	allowed := map[string]bool{
		"site_title": true, "site_tagline": true, "site_icon": true,
		"tmdb_token": true, "scraper_source": true, "ai_base": true, "ai_model": true, "ai_key": true,
	}
	n := 0
	for k, v := range in {
		if !allowed[k] {
			continue
		}
		if err := s.repo.Set(ctx, k, v); err != nil {
			return err
		}
		n++
	}
	if n == 0 {
		return httpx.ErrBadRequest("没有可写入的设置项")
	}
	return nil
}
