package site

import (
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是 api 层。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func langOf(c *gin.Context) string {
	if v := strings.ToLower(strings.TrimSpace(c.Query("lang"))); v != "" {
		return v
	}
	return "zh"
}

// Meta GET /api/meta
func (h *Handler) Meta(c *gin.Context) {
	data, err := h.svc.Meta(c.Request.Context(), langOf(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// GetSettings GET /api/admin/settings
func (h *Handler) GetSettings(c *gin.Context) {
	data, err := h.svc.Settings(c.Request.Context())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// PutSettings PUT /api/admin/settings
func (h *Handler) PutSettings(c *gin.Context) {
	var in map[string]string
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 JSON 键值对"))
		return
	}
	if err := h.svc.SaveSettings(c.Request.Context(), in); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"saved": true}, nil)
}

// AITest POST /api/admin/ai/test
func (h *Handler) AITest(c *gin.Context) {
	var in map[string]string
	_ = c.ShouldBindJSON(&in)
	if err := h.svc.TestAI(c.Request.Context(), in); err != nil {
		httpx.Fail(c, httpx.E(400, "ai_test_failed", err.Error()))
		return
	}
	httpx.OK(c, gin.H{"ok": true}, nil)
}

// AIModels GET /api/admin/ai/models
func (h *Handler) AIModels(c *gin.Context) {
	ids, err := h.svc.ModelsAI(c.Request.Context(), nil)
	if err != nil {
		httpx.Fail(c, httpx.E(400, "ai_models_failed", err.Error()))
		return
	}
	httpx.OK(c, gin.H{"models": ids, "total": len(ids)}, nil)
}
