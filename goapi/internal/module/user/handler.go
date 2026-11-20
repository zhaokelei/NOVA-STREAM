package user

import (
	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是 api 层。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

type loginReq struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// Login POST /api/auth/login
func (h *Handler) Login(c *gin.Context) {
	var in loginReq
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 username 与 password"))
		return
	}
	res, err := h.svc.Login(c.Request.Context(), in.Username, in.Password)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, res, nil)
}

// Me GET /api/auth/me —— 验证 token 是否还有效。
func (h *Handler) Me(c *gin.Context) {
	httpx.OK(c, gin.H{
		"uid":      c.GetInt64("uid"),
		"username": c.GetString("user"),
	}, nil)
}

// ChangePassword POST /api/auth/password  body {current, next}
func (h *Handler) ChangePassword(c *gin.Context) {
	var in struct {
		Current string `json:"current" binding:"required"`
		Next    string `json:"next" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 current 与 next"))
		return
	}
	if err := h.svc.ChangePassword(c.Request.Context(), c.GetInt64("uid"), in.Current, in.Next); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"changed": true}, nil)
}
