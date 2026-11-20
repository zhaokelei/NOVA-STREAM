package video

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// AdminHandler 是后台写接口（列表 / 发布 / 下架）。
// 依赖 JWT 中间件注入的 uid，不做额外的角色判断 —— 这个站只有一个管理员账号。
type AdminHandler struct {
	repo *Repository
}

// NewAdminHandler 构造。
func NewAdminHandler(repo *Repository) *AdminHandler { return &AdminHandler{repo: repo} }

// List GET /api/admin/videos?status=&q=&page=&size=
func (h *AdminHandler) List(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	sid, _ := strconv.ParseInt(c.Query("series_id"), 10, 64)
	rows, total, err := h.repo.AdminList(c.Request.Context(), c.Query("status"), c.Query("q"), page, size, sid)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	// 分集自己的 slug 是 spartacus-13 这种，播放要用「剧集 slug + ep」，所以补一次 series slug
	seriesSlug := map[int64]string{}
	for _, v := range rows {
		if v.SeriesID == nil {
			continue
		}
		if _, ok := seriesSlug[*v.SeriesID]; ok {
			continue
		}
		if sr, err := h.repo.SeriesByID(c.Request.Context(), *v.SeriesID); err == nil && sr != nil {
			seriesSlug[sr.ID] = sr.Slug
		}
	}

	items := make([]gin.H, 0, len(rows))
	for _, v := range rows {
		items = append(items, gin.H{
			"id": v.ID, "slug": v.Slug, "title": v.TitleEN,
			"status": v.Status, "progress": v.Progress,
			"hls": v.HlsPath, "duration": v.Duration,
			"size_bytes": v.SizeBytes, "year": v.Year, "rating": v.Rating, "genres": v.Genres,
			"tmdb_id": v.TmdbID,
			"views": v.Views, "error": v.Error,
			"series_id": v.SeriesID, "episode_no": v.EpisodeNo,
			"series_slug": seriesSlug[derefInt(v.SeriesID)],
			"created_at": v.CreatedAt,
		})
	}
	httpx.OK(c, gin.H{"items": items, "total": total, "page": page, "size": size}, nil)
}

// Publish POST /api/admin/videos/:id/publish  body: {"published":true}
func (h *AdminHandler) Publish(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("id 非法"))
		return
	}
	var in struct {
		Published bool `json:"published"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 published 布尔值"))
		return
	}
	if err := h.repo.SetPublished(c.Request.Context(), id, in.Published); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"id": id, "published": in.Published}, nil)
}


// Reorder PUT /api/admin/series/:id/order  body {ids:[...]}
func (h *AdminHandler) Reorder(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in struct {
		IDs []int64 `json:"ids" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || len(in.IDs) == 0 {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 ids 数组"))
		return
	}
	// 只允许排自己名下的分集，防止误把别的剧的集拖进来
	eps, err := h.repo.Episodes(c.Request.Context(), id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	owned := map[int64]bool{}
	for _, e := range eps {
		owned[e.ID] = true
	}
	for _, vid := range in.IDs {
		if !owned[vid] {
			httpx.Fail(c, httpx.ErrBadRequest("存在不属于该剧集的分集 id"))
			return
		}
	}
	if err := h.repo.ReorderEpisodes(c.Request.Context(), in.IDs); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"series_id": id, "ordered": len(in.IDs)}, nil)
}

// Batch POST /api/admin/videos/batch  body {action, ids}
func (h *AdminHandler) Batch(c *gin.Context) {
	var in struct {
		Action string  `json:"action" binding:"required"`
		IDs    []int64 `json:"ids" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || len(in.IDs) == 0 {
		httpx.Fail(c, httpx.ErrBadRequest("请求体需要 action 与 ids"))
		return
	}
	if len(in.IDs) > 200 {
		httpx.Fail(c, httpx.ErrBadRequest("一次最多 200 条"))
		return
	}
	switch in.Action {
	case "publish", "unpublish":
		n, err := h.repo.BatchPublish(c.Request.Context(), in.IDs, in.Action == "publish")
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		httpx.OK(c, gin.H{"action": in.Action, "affected": n}, nil)
	case "delete":
		n, err := h.repo.BatchDelete(c.Request.Context(), in.IDs)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		httpx.OK(c, gin.H{"action": "delete", "affected": n}, nil)
	default:
		httpx.Fail(c, httpx.ErrBadRequest("action 只能是 publish / unpublish / delete"))
	}
}

// SeriesDelete DELETE /api/admin/series/:id
// 语义与 PHP 版一致：分集不删，只把 series_id 置空变成独立影片。
func (h *AdminHandler) SeriesDelete(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.repo.DeleteSeries(c.Request.Context(), id); err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"deleted": id}, nil)
}
