package subtitle

import "github.com/gin-gonic/gin"

// Register 挂到 admin 组下。
func Register(g *gin.RouterGroup, h *Handler) {
	g.POST("/videos/:id/subtitles", h.Upload)
	g.GET("/videos/:id/subtitles", h.List)
	g.DELETE("/subtitles/:id", h.Delete)
}
