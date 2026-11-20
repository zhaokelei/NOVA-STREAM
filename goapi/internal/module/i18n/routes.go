package i18n

import "github.com/gin-gonic/gin"

// Register 挂到 admin 组下。
//
// 路径刻意写成 /i18n/:target/:id 而不是 /:target/:id/i18n：
// 后者会和 /videos/:id、/series/:id 这些静态前缀路由抢同一层，Gin 的树会冲突。
func Register(g *gin.RouterGroup, h *Handler) {
	g.GET("/i18n/:target/:id", h.Get)
	g.PUT("/i18n/:target/:id", h.Put)
	g.POST("/translate", h.Translate)
}
