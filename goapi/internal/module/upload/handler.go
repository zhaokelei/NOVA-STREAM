package upload

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是 api 层：只做参数校验与响应包装。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

type initReq struct {
	Filename  string `json:"filename" binding:"required"`
	Title     string `json:"title"`
	Kind      string `json:"kind"`
	SeriesID  *int64 `json:"series_id"`
	EpisodeNo *int64 `json:"episode_no"`
}

// Init POST /api/upload/init
func (h *Handler) Init(c *gin.Context) {
	var in initReq
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 filename"))
		return
	}
	sess, err := h.svc.Init(c.Request.Context(), in.Filename, in.Title, in.Kind, in.SeriesID, in.EpisodeNo)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{
		"upload_id":  sess.ID,
		"slug":       sess.Slug,
		"chunk_size": h.svc.cfg.MaxChunkSize,
	}, nil)
}

// Chunk POST /api/upload/chunk?upload_id=&index=
func (h *Handler) Chunk(c *gin.Context) {
	id := c.Query("upload_id")
	idx, err := strconv.Atoi(c.DefaultQuery("index", "0"))
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("index 必须是数字"))
		return
	}
	if err := h.svc.SaveChunk(id, idx, c.Request.Body, c.Request.ContentLength); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"received": idx}, nil)
}

// Complete POST /api/upload/complete
func (h *Handler) Complete(c *gin.Context) {
	var in struct {
		UploadID string `json:"upload_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 upload_id"))
		return
	}
	data, err := h.svc.Complete(c.Request.Context(), in.UploadID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// Progress GET /api/upload/progress/:videoID
func (h *Handler) Progress(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("videoID"), 10, 64)
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("videoID 非法"))
		return
	}
	httpx.OK(c, h.svc.Progress(id), nil)
}
