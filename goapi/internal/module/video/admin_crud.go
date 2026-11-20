package video

import (
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// 后台表单用的 payload。指针字段 = 没传就不改。
type seriesPayload struct {
	Slug           *string `json:"slug"`
	TitleEN        *string `json:"title_en"`
	TitleNative    *string `json:"title_native"`
	OverviewEN     *string `json:"overview_en"`
	OverviewNative *string `json:"overview_native"`
	Poster         *string `json:"poster"`
	Backdrop       *string `json:"backdrop"`
	Year           *int64  `json:"year"`
	Rating         *string `json:"rating"`
	Genres         *string `json:"genres"`
	Status         *string `json:"status"`
}

type videoPayload struct {
	Slug           *string `json:"slug"`
	SeriesID       *int64  `json:"series_id"`
	EpisodeNo      *int64  `json:"episode_no"`
	TitleEN        *string `json:"title_en"`
	TitleNative    *string `json:"title_native"`
	OverviewEN     *string `json:"overview_en"`
	OverviewNative *string `json:"overview_native"`
	Year           *int64  `json:"year"`
	Rating         *string `json:"rating"`
	Genres         *string `json:"genres"`
	Status         *string `json:"status"`
}

func (p seriesPayload) patch() MetaPatch {
	return MetaPatch{
		Slug: p.Slug, TitleEN: p.TitleEN, TitleNative: p.TitleNative,
		OverviewEN: p.OverviewEN, OverviewNative: p.OverviewNative,
		Poster: p.Poster, Backdrop: p.Backdrop,
		Year: p.Year, Rating: p.Rating, Genres: p.Genres,
	}
}

func (p videoPayload) patch() MetaPatch {
	return MetaPatch{
		Slug: p.Slug, SeriesID: p.SeriesID, EpisodeNo: p.EpisodeNo,
		TitleEN: p.TitleEN, TitleNative: p.TitleNative,
		OverviewEN: p.OverviewEN, OverviewNative: p.OverviewNative,
		Year: p.Year, Rating: p.Rating, Genres: p.Genres,
	}
}

// SeriesList GET /api/admin/series
func (h *AdminHandler) SeriesList(c *gin.Context) {
	page, size := paging(c)
	rows, total, err := h.repo.AdminSeriesList(c.Request.Context(), c.Query("q"), page, size)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	items := make([]gin.H, 0, len(rows))
	for _, s := range rows {
		items = append(items, gin.H{
			"id": s.ID, "slug": s.Slug, "title": s.TitleEN, "title_native": s.TitleNative,
			"status": s.Status, "year": s.Year, "rating": s.Rating,
			"poster": s.Poster, "tmdb_id": s.TmdbID, "created_at": s.CreatedAt,
		})
	}
	httpx.OK(c, gin.H{"items": items, "total": total, "page": page, "size": size}, nil)
}

// SeriesCreate POST /api/admin/series
func (h *AdminHandler) SeriesCreate(c *gin.Context) {
	var in seriesPayload
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体格式不对"))
		return
	}
	slug := ""
	if in.Slug != nil {
		slug = strings.TrimSpace(*in.Slug)
	}
	if slug == "" {
		httpx.Fail(c, httpx.ErrBadRequest("slug 必填"))
		return
	}
	titleEN := ""
	if in.TitleEN != nil {
		titleEN = *in.TitleEN
	}
	s := &Series{
		Slug: slug, TitleEN: titleEN, TitleNative: in.TitleNative, OverviewEN: in.OverviewEN,
		Poster: in.Poster, Backdrop: in.Backdrop, Year: in.Year, Rating: in.Rating, Genres: in.Genres,
	}
	if in.Status != nil {
		s.Status = *in.Status
	}
	id, err := h.repo.CreateSeries(c.Request.Context(), s)
	if err != nil {
		httpx.Fail(c, httpx.E(400, "create_failed", err.Error()))
		return
	}
	httpx.OK(c, gin.H{"id": id, "slug": slug}, nil)
}

// SeriesUpdate PUT /api/admin/series/:id
func (h *AdminHandler) SeriesUpdate(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in seriesPayload
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体格式不对"))
		return
	}
	if err := h.repo.PatchSeries(c.Request.Context(), id, in.patch()); err != nil {
		httpx.Fail(c, err)
		return
	}
	if in.Status != nil {
		_ = h.repo.SetSeriesStatus(c.Request.Context(), id, *in.Status)
	}
	httpx.OK(c, gin.H{"id": id, "saved": true}, nil)
}

// VideoCreate POST /api/admin/videos
func (h *AdminHandler) VideoCreate(c *gin.Context) {
	var in videoPayload
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体格式不对"))
		return
	}
	slug := ""
	if in.Slug != nil {
		slug = strings.TrimSpace(*in.Slug)
	}
	titleEN := ""
	if in.TitleEN != nil {
		titleEN = *in.TitleEN
	}
	if slug == "" || titleEN == "" {
		httpx.Fail(c, httpx.ErrBadRequest("slug 与 title_en 必填"))
		return
	}
	v := &Video{
		Slug: slug, TitleEN: titleEN, SeriesID: in.SeriesID, EpisodeNo: in.EpisodeNo,
		TitleNative: in.TitleNative, OverviewEN: in.OverviewEN,
		Year: in.Year, Rating: in.Rating, Genres: in.Genres,
	}
	id, err := h.repo.CreateDraft(c.Request.Context(), v)
	if err != nil {
		httpx.Fail(c, httpx.E(400, "create_failed", err.Error()))
		return
	}
	if in.Status != nil && *in.Status == "published" {
		_ = h.repo.SetPublished(c.Request.Context(), id, true)
	}
	httpx.OK(c, gin.H{"id": id, "slug": slug}, nil)
}

// VideoUpdate PUT /api/admin/videos/:id
func (h *AdminHandler) VideoUpdate(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in videoPayload
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.Fail(c, httpx.ErrBadRequest("请求体格式不对"))
		return
	}
	if err := h.repo.PatchVideo(c.Request.Context(), id, in.patch()); err != nil {
		httpx.Fail(c, err)
		return
	}
	if in.Status != nil {
		_ = h.repo.SetPublished(c.Request.Context(), id, *in.Status == "published")
	}
	httpx.OK(c, gin.H{"id": id, "saved": true}, nil)
}

// VideoDetail GET /api/admin/videos/:id
func (h *AdminHandler) VideoDetail(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	v, err := h.repo.ByID(c.Request.Context(), id)
	if err != nil || v == nil {
		httpx.Fail(c, httpx.ErrNotFound("影片"))
		return
	}
	httpx.OK(c, v, nil)
}

// SeriesDetail GET /api/admin/series/:id
func (h *AdminHandler) SeriesDetail(c *gin.Context) {
	id, err := idParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	s, err := h.repo.SeriesByID(c.Request.Context(), id)
	if err != nil || s == nil {
		httpx.Fail(c, httpx.ErrNotFound("剧集"))
		return
	}
	httpx.OK(c, s, nil)
}
