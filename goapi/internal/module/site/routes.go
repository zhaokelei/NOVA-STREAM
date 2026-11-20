package site

import "github.com/gin-gonic/gin"

// Register 注册站点信息与后台设置。
func Register(g *gin.RouterGroup, h *Handler) {
	g.GET("/meta", h.Meta)
}

// RegisterAdmin 后台设置（外部传已带鉴权的 /admin 组）。
func RegisterAdmin(admin *gin.RouterGroup, h *Handler) {
	admin.GET("/settings", h.GetSettings)
	admin.PUT("/settings", h.PutSettings)
	admin.POST("/ai/test", h.AITest)
	admin.GET("/ai/models", h.AIModels)
}
