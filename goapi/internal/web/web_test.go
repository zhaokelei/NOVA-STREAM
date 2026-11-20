package web

import (
	"bytes"
	"strings"
	"testing"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

/* BUG-17 回归：版本号只能有一个来源（httpx.Version）。
 * 服务端在 index.html 下发前注入 window.__NOVA_VERSION，前端读它。
 * 早先前端另硬编码一份，两边会不一致。 */
func TestInjectVersion(t *testing.T) {
	html := []byte(`<html><head><script>window.__NOVA_ASSET="/go";</script></head><body></body></html>`)
	out := injectVersion(html)

	if !bytes.Contains(out, []byte(`window.__NOVA_VERSION="`+httpx.Version+`"`)) {
		t.Fatalf("没有注入版本号；输出:\n%s", out)
	}
	// 注入点应在 __NOVA_ASSET 那个 script 之后
	iAsset := bytes.Index(out, []byte("__NOVA_ASSET"))
	iVer := bytes.Index(out, []byte("__NOVA_VERSION"))
	if iVer < iAsset {
		t.Error("版本号应注入在 __NOVA_ASSET 之后")
	}
	// 原内容不能被破坏
	if !bytes.Contains(out, []byte(`window.__NOVA_ASSET="/go"`)) {
		t.Error("原有内容被破坏了")
	}
}

// 找不到锚点时退化成插在 </head> 前，而不是不注入
func TestInjectVersionFallback(t *testing.T) {
	html := []byte(`<html><head><title>x</title></head><body></body></html>`)
	out := injectVersion(html)
	if !strings.Contains(string(out), "window.__NOVA_VERSION") {
		t.Fatalf("没有回退注入；输出:\n%s", out)
	}
	if bytes.Index(out, []byte("__NOVA_VERSION")) > bytes.Index(out, []byte("</head>")) {
		t.Error("回退注入应在 </head> 之前")
	}
}

// 连 </head> 都没有：原样返回，不能崩
func TestInjectVersionNoAnchor(t *testing.T) {
	html := []byte(`<div>no head</div>`)
	out := injectVersion(html)
	if !bytes.Equal(out, html) {
		t.Error("无锚点时应原样返回")
	}
}
