package i18n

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

// Translator 调用站点自己配置的 AI（settings 里的 ai_base / ai_key / ai_model）。
// 这里刻意不写死供应商：只要兼容 OpenAI 的 /chat/completions 就能用。
type Translator struct {
	Base  string
	Key   string
	Model string
	http  *http.Client
}

// NewTranslator 构造。
func NewTranslator(base, key, model string) *Translator {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		base = "https://api.deepseek.com"
	}
	if model == "" {
		model = "deepseek-chat"
	}
	return &Translator{Base: base, Key: key, Model: model, http: &http.Client{Timeout: 60 * time.Second}}
}

// Configured 是否可用。
func (t *Translator) Configured() bool { return strings.TrimSpace(t.Key) != "" }

// Translate 把一段文本翻译成多个语言，返回 lang → 译文。
//
// 一次请求翻所有目标语言：省配额，也避免多请求之间的用词不一致。
func (t *Translator) Translate(ctx context.Context, text string, targets []string) (map[string]string, error) {
	if !t.Configured() {
		return nil, fmt.Errorf("未配置 AI Key（后台设置 ai_key）")
	}
	if strings.TrimSpace(text) == "" {
		return map[string]string{}, nil
	}
	if len(targets) == 0 {
		targets = []string{"en", "ja", "ko"}
	}
	prompt := fmt.Sprintf(
		"把下面这段影视简介翻译成这些语言：%s。只返回一个 JSON 对象，键是语言代码，值是译文，不要任何解释、不要 markdown 代码块。\n\n原文：\n%s",
		strings.Join(targets, ", "), text)

	body, _ := json.Marshal(map[string]interface{}{
		"model": t.Model,
		"messages": []map[string]string{
			{"role": "system", "content": "你是影视资料翻译，译文简洁自然，保留人名与专有名词的通用译法。"},
			{"role": "user", "content": prompt},
		},
		"temperature": 0.3,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.Base+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+t.Key)

	resp, err := t.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("AI %d: %s", resp.StatusCode, string(raw[:min(len(raw), 200)]))
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Choices) == 0 {
		return nil, fmt.Errorf("AI 返回无法解析")
	}
	content := strings.TrimSpace(out.Choices[0].Message.Content)
	content = strings.TrimPrefix(content, "```json")
	content = strings.TrimPrefix(content, "```")
	content = strings.TrimSuffix(content, "```")
	content = strings.TrimSpace(content)

	var result map[string]string
	if err := json.Unmarshal([]byte(content), &result); err != nil {
		return nil, fmt.Errorf("AI 返回不是 JSON: %s", content[:min(len(content), 160)])
	}
	return result, nil
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
