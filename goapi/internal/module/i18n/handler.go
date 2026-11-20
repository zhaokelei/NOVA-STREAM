package i18n

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是 api 层。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func idOf(c *gin.Context) (int64, error) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, httpx.ErrBadRequest("id 非法")
	}
	return id, nil
}

// Get GET /api/admin/i18n/:target/:id
func (h *Handler) Get(c *gin.Context) {
	id, err := idOf(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	data, err := h.svc.Get(c.Request.Context(), c.Param("target"), id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// Put PUT /api/admin/i18n/:target/:id  body {title:{}, overview:{}}
func (h *Handler) Put(c *gin.Context) {
	id, err := idOf(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in struct {
		Title    map[string]string `json:"title"`
		Overview map[string]string `json:"overview"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 title / overview 两个对象"))
		return
	}
	if err := h.svc.Save(c.Request.Context(), c.Param("target"), id, in.Title, in.Overview); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"saved": true}, nil)
}

// Translate POST /api/admin/translate  body {text, targets:[]}
func (h *Handler) Translate(c *gin.Context) {
	var in struct {
		Text    string   `json:"text" binding:"required"`
		Targets []string `json:"targets"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 text"))
		return
	}
	out, err := h.svc.Translate(c.Request.Context(), in.Text, in.Targets)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"result": out}, nil)
}
