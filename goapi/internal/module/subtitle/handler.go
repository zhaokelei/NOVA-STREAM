package subtitle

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

// Upload POST /api/admin/videos/:id/subtitles  multipart: file + lang
func (h *Handler) Upload(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("id 非法"))
		return
	}
	fh, err := c.FormFile("file")
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("需要 file 字段"))
		return
	}
	if fh.Size > 8<<20 {
		httpx.Fail(c, httpx.ErrBadRequest("字幕文件超过 8MB"))
		return
	}
	f, err := fh.Open()
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer f.Close()

	row, err := h.svc.Upload(c.Request.Context(), id, c.PostForm("lang"), fh.Filename, f)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, row, nil)
}

// List GET /api/admin/videos/:id/subtitles
func (h *Handler) List(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("id 非法"))
		return
	}
	rows, err := h.svc.List(c.Request.Context(), id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"items": rows, "total": len(rows)}, nil)
}

// Delete DELETE /api/admin/subtitles/:id
func (h *Handler) Delete(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("id 非法"))
		return
	}
	if err := h.svc.Delete(c.Request.Context(), id); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"deleted": id}, nil)
}
