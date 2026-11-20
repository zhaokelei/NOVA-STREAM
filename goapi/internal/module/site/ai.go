package site

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// AIProbe 负责「测试 AI 连接」与「读取模型列表」，实现与 PHP 后台对应按钮一致。
type AIProbe struct {
	http *http.Client
}

// NewAIProbe 构造。
func NewAIProbe() *AIProbe { return &AIProbe{http: &http.Client{Timeout: 20 * time.Second}} }

type aiConf struct {
	Base  string
	Key   string
	Model string
}

func (s *Service) aiConf(ctx context.Context, override map[string]string) (aiConf, error) {
	all, err := s.repo.All(ctx)
	if err != nil {
		return aiConf{}, err
	}
	base := strings.TrimRight(strings.TrimSpace(override["ai_base"]), "/")
	if base == "" {
		base = strings.TrimRight(strings.TrimSpace(all["ai_base"]), "/")
	}
	if base == "" {
		base = "https://api.deepseek.com"
	}
	key := strings.TrimSpace(override["ai_key"])
	if key == "" {
		key = strings.TrimSpace(all["ai_key"])
	}
	model := strings.TrimSpace(override["ai_model"])
	if model == "" {
		model = strings.TrimSpace(all["ai_model"])
	}
	if model == "" {
		model = "deepseek-chat"
	}
	return aiConf{Base: base, Key: key, Model: model}, nil
}

// Test 发一条最小请求验证 key + base 可用。
func (p *AIProbe) Test(ctx context.Context, c aiConf) error {
	if c.Key == "" {
		return fmt.Errorf("未配置 AI Key")
	}
	body, _ := json.Marshal(map[string]interface{}{
		"model":      c.Model,
		"messages":   []map[string]string{{"role": "user", "content": "ping"}},
		"max_tokens": 1,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Base+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Key)
	resp, err := p.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
	return fmt.Errorf("AI 返回 %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
}

// Models 读 /models，返回可用模型 id 列表。
func (p *AIProbe) Models(ctx context.Context, c aiConf) ([]string, error) {
	if c.Key == "" {
		return nil, fmt.Errorf("未配置 AI Key")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.Base+"/models", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.Key)
	resp, err := p.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("读取模型列表失败 %d", resp.StatusCode)
	}
	var out struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(out.Data))
	for _, d := range out.Data {
		if d.ID != "" {
			ids = append(ids, d.ID)
		}
	}
	return ids, nil
}

// TestAI / ModelsAI 给 handler 用的包装（从 settings 取配置）。
func (s *Service) TestAI(ctx context.Context, override map[string]string) error {
	c, err := s.aiConf(ctx, override)
	if err != nil {
		return err
	}
	return NewAIProbe().Test(ctx, c)
}

// ModelsAI 读模型列表。
func (s *Service) ModelsAI(ctx context.Context, override map[string]string) ([]string, error) {
	c, err := s.aiConf(ctx, override)
	if err != nil {
		return nil, err
	}
	return NewAIProbe().Models(ctx, c)
}
