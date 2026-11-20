package upload

import (
	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Register 上传相关路由全部要求登录（避免被人白嫖磁盘）。
func Register(g *gin.RouterGroup, h *Handler, secret string) {
	up := g.Group("/upload")
	up.Use(httpx.Auth(secret))
	up.POST("/init", h.Init)
	up.POST("/chunk", h.Chunk)
	up.POST("/complete", h.Complete)
	up.GET("/progress/:videoID", h.Progress)
}
