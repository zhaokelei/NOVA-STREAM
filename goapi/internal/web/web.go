// Package web 把前端产物打进二进制。
//
// 生产部署只需要一个可执行文件：/api/* 走接口，其余路径交给 embed 里的静态资源，
// 找不到文件时回落到 index.html（前端是 hash 路由，刷新不会 404）。
package web

import (
	"bytes"
	"embed"
	"io"
	"io/fs"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

//go:embed all:dist
var dist embed.FS

// Assets 返回去掉 dist 前缀的子文件系统。
func Assets() fs.FS {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return sub
}

// Register 注册静态资源路由。
func Register(r *gin.Engine) {
	assets := Assets()

	r.NoRoute(func(c *gin.Context) {
		path := strings.TrimPrefix(c.Request.URL.Path, "/")
		if path == "" || strings.HasSuffix(path, "/") {
			path += "index.html"
		}

		// 只有「确实是文件」才直接下发。
		// 必须排除目录：fs.Stat 对目录也返回 nil，早先版本直接把 "admin" 交给
		// ServeContent 去读目录 → panic → 兜成 500（/admin 无尾斜杠时必现）。
		if st, err := fs.Stat(assets, path); err == nil && !st.IsDir() {
			serveFile(c, assets, path)
			return
		}

		// 后台是一套独立页面，别被前台 SPA 的回落吃掉。
		// 这里按「路径分段」判断而不是前缀字符串：旧的 strings.HasPrefix(path, "admin")
		// 会把 /adminX、/administrator 之类也当成后台。
		if path == "admin" || strings.HasPrefix(path, "admin/") {
			serveFile(c, assets, "admin/index.html")
			return
		}
		serveFile(c, assets, "index.html") // SPA 回落
	})
}

func serveFile(c *gin.Context, assets fs.FS, name string) {
	f, err := assets.Open(name)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}

	setCacheHeaders(c, name)

	/* index.html 下发前注入版本号。
	 *
	 * 早先前端 gray.js 里硬编码了一份 '2026.11.19-go'，和 httpx.Version 是
	 * 两个必须手工保持一致的字符串 —— 改一处忘另一处，设置页显示的版本
	 * 就和接口响应里的不一致，排查时误导人。
	 * 现在只保留 httpx.Version 一个来源，这里把它注入到页面里。 */
	if name == "index.html" {
		data, err := io.ReadAll(f)
		if err != nil {
			c.Status(http.StatusInternalServerError)
			return
		}
		data = injectVersion(data)
		http.ServeContent(c.Writer, c.Request, name, stat.ModTime(), bytes.NewReader(data))
		return
	}

	// embed 里的文件天然实现 io.ReadSeeker；兜底也支持只能顺序读的实现
	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(c.Writer, c.Request, name, stat.ModTime(), rs)
		return
	}
	data, err := io.ReadAll(f)
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	http.ServeContent(c.Writer, c.Request, name, stat.ModTime(), bytes.NewReader(data))
}

// injectVersion 把 httpx.Version 塞进 <head>，供前端读取。
// 注入点是 index.html 里已有的 window.__NOVA_ASSET 那一行，避免额外解析 HTML。
func injectVersion(html []byte) []byte {
	tag := []byte(`<script>window.__NOVA_VERSION="` + httpx.Version + `";</script>`)
	marker := []byte(`window.__NOVA_ASSET=`)
	i := bytes.Index(html, marker)
	if i < 0 {
		// 找不到锚点就插在 </head> 前，保证仍然生效
		if j := bytes.Index(html, []byte("</head>")); j >= 0 {
			out := make([]byte, 0, len(html)+len(tag))
			out = append(out, html[:j]...)
			out = append(out, tag...)
			out = append(out, html[j:]...)
			return out
		}
		return html
	}
	// 找到该 <script> 的结束标签，插在它后面
	end := bytes.Index(html[i:], []byte("</script>"))
	if end < 0 {
		return html
	}
	at := i + end + len("</script>")
	out := make([]byte, 0, len(html)+len(tag))
	out = append(out, html[:at]...)
	out = append(out, tag...)
	out = append(out, html[at:]...)
	return out
}

/* 缓存策略
 *
 * 踩过的坑：早先一行缓存头都不发，全靠 index.html 里的 ?v= 手写版本号控制。
 * 那天改了 gray.js 却忘了 bump，结果浏览器一直用旧文件 —— 后端明明更新了，
 * 页面上却什么变化都没有，白排查很久。
 *
 * 现在的规则：
 *   HTML         → no-store（永远拿最新的壳，壳里带着带版本的资源地址）
 *   带 ?v= 的资源 → 长缓存（URL 变了就是新文件，可以放心缓存）
 *   不带 ?v= 的资源 → no-cache（每次用 ETag/Last-Modified 回源校验）
 * 这样即使某次忘了 bump，也不会出现「代码上线了但用户看不到」。 */
func setCacheHeaders(c *gin.Context, name string) {
	n := strings.ToLower(name)
	if strings.HasSuffix(n, ".html") {
		c.Header("Cache-Control", "no-store, must-revalidate")
		return
	}
	if c.Query("v") != "" || c.Query("t") != "" {
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		return
	}
	c.Header("Cache-Control", "no-cache")
}
