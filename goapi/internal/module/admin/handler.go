package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是总览相关接口。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

// Stats GET /api/admin/stats
func (h *Handler) Stats(c *gin.Context) {
	data, err := h.svc.Overview(c.Request.Context())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// Server GET /api/admin/server —— 只要机器指标（总览页轮询用，比 stats 轻）
func (h *Handler) Server(c *gin.Context) {
	httpx.OK(c, readServer(h.svc.root, true), nil)
}

// ServerDetail GET /api/admin/server/detail —— 圆环点开后的完整指标
func (h *Handler) ServerDetail(c *gin.Context) {
	httpx.OK(c, readDetail(h.svc.root), nil)
}

// Uploads GET /api/admin/stats/uploads?days=14 —— 每日上传量（柱状图）
func (h *Handler) Uploads(c *gin.Context) {
	days := 14
	if n, err := strconv.Atoi(c.DefaultQuery("days", "14")); err == nil && n > 0 && n <= 60 {
		days = n
	}
	rows, err := h.svc.DailyUploads(c.Request.Context(), days)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"items": rows, "days": days}, nil)
}
