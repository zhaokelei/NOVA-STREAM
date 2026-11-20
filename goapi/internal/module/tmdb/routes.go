package tmdb

import "github.com/gin-gonic/gin"

// Register 挂到 /api/admin/tmdb 下（JWT 由上层 admin 组统一加）。
func Register(g *gin.RouterGroup, h *Handler) {
	g.POST("/tmdb/search", h.Search)
	g.GET("/tmdb/preview", h.Preview)
	g.POST("/tmdb/apply", h.Apply)
}
