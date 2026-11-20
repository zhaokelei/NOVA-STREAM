package user

import (
	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Register 挂登录相关路由；/auth/me 走 JWT 中间件。
func Register(g *gin.RouterGroup, h *Handler, secret string) {
	g.POST("/auth/login", h.Login)

	auth := g.Group("/auth")
	auth.Use(httpx.Auth(secret))
	auth.GET("/me", h.Me)
	auth.POST("/password", h.ChangePassword)
}
