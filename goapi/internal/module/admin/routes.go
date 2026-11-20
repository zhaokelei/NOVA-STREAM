package admin

import "github.com/gin-gonic/gin"

// Register 挂到 admin 组下。
func Register(g *gin.RouterGroup, h *Handler) {
	g.GET("/stats", h.Stats)
	g.GET("/server", h.Server)
	g.GET("/server/detail", h.ServerDetail)
	g.GET("/stats/uploads", h.Uploads)
}
