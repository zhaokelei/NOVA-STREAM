package i18n

import "testing"

/* BUG-14 回归：trim 早先分配了 make([]rune) 却从未写入，返回 string(out)+...
 * 功能正确但每次白分配。现在直接切片返回，行为必须完全一致。
 *
 * 注意 trim 刻意只处理半角空白（见函数注释）：全角空格 U+3000 会保留，
 * 因为 AI 返回的译文里保留它是合理的。 */
func TestTrim(t *testing.T) {
	cases := map[string]string{
		"  hello  ":     "hello",
		"\n\thello\r\n": "hello",
		"hello":         "hello",
		"":              "",
		"   ":           "",
		"  a b  ":       "a b",
		"中文":            "中文",
		// 全角空格不在 trim 范围内，应原样保留
		"　中文　": "　中文　",
	}
	for in, want := range cases {
		if got := trim(in); got != want {
			t.Errorf("trim(%q) = %q，期望 %q", in, got, want)
		}
	}
}

// 确认只 trim 首尾，不动中间
func TestTrimKeepsInner(t *testing.T) {
	in := "  a  b  "
	if got := trim(in); got != "a  b" {
		t.Errorf("trim(%q) = %q，中间的空格不应被处理", in, got)
	}
}
