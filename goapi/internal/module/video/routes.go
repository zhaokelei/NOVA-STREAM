package video

import "github.com/gin-gonic/gin"

// Register 把本模块的公开路由挂到 /api 下。
// 路径与 Laravel 灰度版完全一致，前端 gray.js 不用改。
func Register(g *gin.RouterGroup, h *Handler) {
	g.GET("/health", h.Health)
	g.GET("/home", h.Home)
	g.GET("/list", h.List)
	g.GET("/search", h.Search)
	g.GET("/info/:kind/:slug", h.Info)
	g.GET("/watch/:kind/:slug", h.Watch)
}

// RegisterAdmin 挂后台写接口（需要 JWT）。
func RegisterAdmin(admin *gin.RouterGroup, h *AdminHandler) {
	admin.GET("/videos", h.List)
	admin.GET("/videos/:id", h.VideoDetail)
	admin.POST("/videos", h.VideoCreate)
	admin.PUT("/videos/:id", h.VideoUpdate)
	admin.POST("/videos/:id/publish", h.Publish)
	admin.POST("/videos/batch", h.Batch)
	admin.PUT("/series/:id/order", h.Reorder)
	admin.GET("/series", h.SeriesList)
	admin.GET("/series/:id", h.SeriesDetail)
	admin.POST("/series", h.SeriesCreate)
	admin.PUT("/series/:id", h.SeriesUpdate)
	admin.DELETE("/series/:id", h.SeriesDelete)
}
