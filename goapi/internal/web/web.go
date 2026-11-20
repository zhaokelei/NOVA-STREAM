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
