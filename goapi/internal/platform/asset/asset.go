// Package asset 把库里存的相对媒体路径变成可访问地址。
//
// PHP 版入库时存的是不带前导斜杠的 "posters/x.jpg"（旧模板自己拼了斜杠），
// 这里统一补齐；生产同域时返回 /posters/x.jpg，本地开发把 AssetBase 指到线上域名，
// 就能不拉 9G 视频也验证播放。
package asset

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Resolver 持有前缀配置。
type Resolver struct {
	Base string
	// Root 是静态媒体的本地根目录（MediaRoot）。为空时不做版本号。
	Root string
}

// New 构造。
func New(base string) *Resolver { return &Resolver{Base: strings.TrimRight(base, "/")} }

// NewWithRoot 构造带本地根目录的解析器：能读到文件时给出 ?v=<修改时间>，
// 这样 TMDB 重下海报（文件名不变）后浏览器不会继续用 7 天前的旧图。
func NewWithRoot(base, root string) *Resolver {
	return &Resolver{Base: strings.TrimRight(base, "/"), Root: strings.TrimRight(root, "/")}
}

/* stamp 返回图片的版本号（文件修改时间，秒级）。
 *
 * 为什么需要它：nginx 对 /posters/*.jpg 发的是 cache-control: max-age=604800，
 * 而海报文件名是固定的（posters/<slug>.jpg）。换图时内容变了、URL 没变，
 * 浏览器和 CDN 会继续用缓存里的旧图 —— 用户看到的就是「换了封面却没更新」。
 * 把 mtime 拼进查询串，URL 随文件内容变化，缓存自然失效。 */
func (r *Resolver) stamp(rel string) string {
	if r.Root == "" {
		return ""
	}
	full := filepath.Join(r.Root, filepath.FromSlash(strings.TrimLeft(rel, "/")))
	st, err := os.Stat(full)
	if err != nil {
		return ""
	}
	t := st.ModTime()
	if t.IsZero() {
		return ""
	}
	return strconv.FormatInt(t.Unix(), 36) + "-" + strconv.FormatInt(int64(t.Nanosecond())/int64(time.Millisecond), 36)
}

// URL 返回可直接塞进 <img src> 的地址。
func (r *Resolver) URL(p *string) string {
	if p == nil {
		return ""
	}
	s := strings.TrimSpace(*p)
	if s == "" {
		return ""
	}
	if strings.HasPrefix(s, "http") || strings.HasPrefix(s, "//") {
		return s
	}
	rel := "/" + strings.TrimLeft(s, "/")

	/* 只对图片类资源加版本号：视频分片（.ts/.m3u8/.mp4）走的是另一套缓存策略，
	 * 加查询串会让 hls.js 的按相对路径解析失效。 */
	switch strings.ToLower(filepath.Ext(s)) {
	case ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".svg":
		if v := r.stamp(rel); v != "" {
			rel += "?v=" + v
		}
	}

	if r.Base == "" {
		return rel
	}
	return r.Base + rel
}
