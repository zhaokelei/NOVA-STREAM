package tmdb

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是后台 TMDB 接口。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

// Search POST /api/admin/tmdb/search  body {q, kind, year}
func (h *Handler) Search(c *gin.Context) {
	var in struct {
		Q    string `json:"q" binding:"required"`
		Kind string `json:"kind"`
		Year string `json:"year"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 q"))
		return
	}
	items, err := h.svc.Search(c.Request.Context(), in.Q, in.Kind, in.Year)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"items": items, "total": len(items)}, nil)
}

// Preview GET /api/admin/tmdb/preview?kind=movie&id=46296
func (h *Handler) Preview(c *gin.Context) {
	id, err := strconv.ParseInt(c.Query("id"), 10, 64)
	if err != nil || id <= 0 {
		httpx.Fail(c, httpx.ErrBadRequest("id 非法"))
		return
	}
	d, err := h.svc.Preview(c.Request.Context(), c.DefaultQuery("kind", "movie"), id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, d, nil)
}

// Apply POST /api/admin/tmdb/apply  body {target, target_id, kind, tmdb_id}
func (h *Handler) Apply(c *gin.Context) {
	var in struct {
		Target   string `json:"target" binding:"required"`
		TargetID int64  `json:"target_id" binding:"required"`
		Kind     string `json:"kind"`
		TmdbID   int64  `json:"tmdb_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 target / target_id / tmdb_id"))
		return
	}
	res, err := h.svc.Apply(c.Request.Context(), in.Target, in.TargetID, in.Kind, in.TmdbID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, res, nil)
}
