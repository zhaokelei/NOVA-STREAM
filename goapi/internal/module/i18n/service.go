package i18n

import (
	"context"
	"encoding/json"

	"github.com/zhaokelei/nova-stream/goapi/internal/module/site"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// 支持的语言，与前端 i18n 字典一致。
var Langs = []string{"zh", "en", "ja", "ko", "es", "fr", "de", "ru", "fil"}

// Service 负责把两列 JSON 读成 map、写回字符串，并驱动 AI 翻译。
type Service struct {
	repo *Repository
	site *site.Repository
}

// NewService 构造。
func NewService(repo *Repository, siteRepo *site.Repository) *Service {
	return &Service{repo: repo, site: siteRepo}
}

// Bundle 是编辑器需要的全部信息。
type Bundle struct {
	Target   string            `json:"target"`
	ID       int64             `json:"id"`
	Langs    []string          `json:"langs"`
	Title    map[string]string `json:"title"`
	Overview map[string]string `json:"overview"`
}

func parseMap(raw *string) map[string]string {
	out := map[string]string{}
	if raw == nil || *raw == "" {
		return out
	}
	_ = json.Unmarshal([]byte(*raw), &out)
	return out
}

// Get 读出某条内容的翻译表。
func (s *Service) Get(ctx context.Context, target string, id int64) (*Bundle, error) {
	if target != "series" && target != "video" {
		return nil, httpx.ErrBadRequest("target 只能是 series / video")
	}
	t, o, err := s.repo.Load(ctx, target, id)
	if err != nil {
		return nil, err
	}
	return &Bundle{Target: target, ID: id, Langs: Langs, Title: parseMap(t), Overview: parseMap(o)}, nil
}

// Save 保存翻译表（前端传完整 map，这里只做 JSON 序列化与写库）。
func (s *Service) Save(ctx context.Context, target string, id int64, title, overview map[string]string) error {
	if target != "series" && target != "video" {
		return httpx.ErrBadRequest("target 只能是 series / video")
	}
	tj, err := json.Marshal(clean(title))
	if err != nil {
		return err
	}
	oj, err := json.Marshal(clean(overview))
	if err != nil {
		return err
	}
	return s.repo.Save(ctx, target, id, string(tj), string(oj))
}

func clean(in map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range in {
		k = trim(k)
		if k == "" || trim(v) == "" {
			continue
		}
		out[k] = trim(v)
	}
	return out
}

/* trim 只去掉半角空格与常见换行/制表符。
 * 刻意不用 strings.TrimSpace：后者还会吞掉全角空格 U+3000、不换行空格 U+00A0
 * 等 Unicode 空白，而 AI 返回的译文里偶尔保留全角空格是有意义的。 */
func trim(s string) string {
	start, end := 0, len(s)
	for start < end && (s[start] == ' ' || s[start] == '\n' || s[start] == '\t' || s[start] == '\r') {
		start++
	}
	for end > start && (s[end-1] == ' ' || s[end-1] == '\n' || s[end-1] == '\t' || s[end-1] == '\r') {
		end--
	}
	return s[start:end]
}

// Translator 从 settings 里取 AI 配置，构造翻译器（每次取，后台改完即时生效）。
func (s *Service) Translator(ctx context.Context) (*Translator, error) {
	all, err := s.site.All(ctx)
	if err != nil {
		return nil, err
	}
	return NewTranslator(all["ai_base"], all["ai_key"], all["ai_model"]), nil
}

// Translate 翻译一段文本到指定语言。
func (s *Service) Translate(ctx context.Context, text string, targets []string) (map[string]string, error) {
	tr, err := s.Translator(ctx)
	if err != nil {
		return nil, err
	}
	out, err := tr.Translate(ctx, text, targets)
	if err != nil {
		return nil, httpx.E(502, "ai_error", err.Error())
	}
	return out, nil
}
