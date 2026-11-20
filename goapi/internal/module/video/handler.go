package video

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Handler 是 api 层：只做参数校验与响应包装，业务都在 Service 里。
type Handler struct {
	svc *Service
}

// NewHandler 构造。
func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

var langs = map[string]bool{"zh": true, "en": true, "ja": true, "ko": true, "es": true, "fr": true, "de": true, "ru": true, "fil": true}

// lang 取 ?lang= → Accept-Language → zh，非法值退回默认语言。
func lang(c *gin.Context) string {
	if v := strings.ToLower(strings.TrimSpace(c.Query("lang"))); langs[v] {
		return v
	}
	al := strings.ToLower(c.GetHeader("Accept-Language"))
	if len(al) >= 2 {
		if code := al[:2]; langs[code] {
			return code
		}
	}
	return "zh"
}

// Home GET /api/home
func (h *Handler) Home(c *gin.Context) {
	data, err := h.svc.Home(c.Request.Context(), lang(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// List GET /api/list?type=&sort=
func (h *Handler) List(c *gin.Context) {
	kind := ParseKind(c.Query("type"))
	if raw := c.Query("type"); raw != "" && kind == "" {
		httpx.Fail(c, httpx.ErrBadRequest("type 只能是 series / video"))
		return
	}
	data, err := h.svc.List(c.Request.Context(), kind, c.DefaultQuery("sort", "latest"), lang(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// Search GET /api/search?q=&type=
func (h *Handler) Search(c *gin.Context) {
	q := strings.TrimSpace(c.Query("q"))
	if len([]rune(q)) > 80 {
		httpx.Fail(c, httpx.ErrBadRequest("搜索词过长"))
		return
	}
	kind := ParseKind(c.Query("type"))
	data, err := h.svc.Search(c.Request.Context(), q, kind, lang(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, data, nil)
}

// Info GET /api/info/:kind/:slug
func (h *Handler) Info(c *gin.Context) {
	kind := ParseKind(c.Param("kind"))
	if kind == "" {
		httpx.Fail(c, httpx.ErrBadRequest("kind 只能是 series / video"))
		return
	}
	slug := strings.TrimSpace(c.Param("slug"))
	if slug == "" {
		httpx.Fail(c, httpx.ErrBadRequest("slug 不能为空"))
		return
	}
	data, err := h.svc.Detail(c.Request.Context(), kind, slug, lang(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if data == nil {
		httpx.Fail(c, httpx.ErrNotFound("内容"))
		return
	}
	httpx.OK(c, data, nil)
}

// Watch GET /api/watch/:kind/:slug?ep=N
func (h *Handler) Watch(c *gin.Context) {
	kind := ParseKind(c.Param("kind"))
	if kind == "" {
		httpx.Fail(c, httpx.ErrBadRequest("kind 只能是 series / video"))
		return
	}
	data, err := h.svc.Watch(c.Request.Context(), kind, c.Param("slug"), ParseEp(c.Query("ep")), lang(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if data == nil {
		httpx.Fail(c, httpx.ErrNotFound("内容"))
		return
	}
	httpx.OK(c, data, nil)
}

// Health GET /api/health —— 给部署脚本与前端探测用。
func (h *Handler) Health(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"ok":      true,
		"backend": "go",
		"version": httpx.Version,
	})
}
