package video

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/zhaokelei/nova-stream/goapi/internal/platform/asset"
)

// Service 负责把数据库行组装成前端要的形状（卡片 / 详情 / 播放清单）。
//
// 这一层是 PHP 版 lib/v2.php + lib/library.php 的等价物：
// 多语言字段回退、hero 去重、相关推荐剪裁这些规则都照搬，保证灰度前端零改动。
type Service struct {
	repo *Repository
	as   *asset.Resolver
	tmdb TMDBClient

	// meta 缓存：TMDB 在国内首次请求要 2-5 秒，命中后直接返回，避免详情页反复等
	metaMu    sync.RWMutex
	metaCache map[string]metaCacheEntry
}

type metaCacheEntry struct {
	meta *MetaInfo
	at   time.Time
}

const metaTTL = 10 * time.Minute

// NewService 构造。
func NewService(repo *Repository, as *asset.Resolver) *Service {
	return &Service{repo: repo, as: as}
}

// TMDBClient 是本模块依赖的最小接口。
// 注意不能直接返回 tmdb.Detail：tmdb 包已经 import 了本包（视频仓库），
// 互相引用会成环，所以这里用本包自己的 TMDBMeta，由 app 层做适配。
type TMDBClient interface {
	Configured() bool
	FetchDetail(ctx context.Context, kind string, id int64) (*MetaInfo, error)
}

// SetTMDB 注入 TMDB 客户端（未配置时详情页就不带 meta，前端自动隐藏这些字段）。
func (s *Service) SetTMDB(c TMDBClient) { s.tmdb = c }

// Card 是海报卡（列表/首页/相关推荐通用）。
type Card struct {
	Kind     string `json:"kind"`
	Slug     string `json:"slug"`
	Title    string `json:"title"`
	Poster   string `json:"poster"`
	Backdrop string `json:"backdrop"`
	Overview string `json:"overview"`
	Year     int64  `json:"year"`
	Rating   string `json:"rating"`
	Count    int64  `json:"count"`
	Minutes  int64  `json:"minutes"`
	Views    int64  `json:"views"`
	Featured int64  `json:"featured"`

	/* 排序键（发布时间，秒）。构建卡片时填好，排序直接读字段。
	 * 早先是 sort 的比较函数里回调 cardTS()，每次比较都线性扫一遍原始行：
	 * 400 张卡 ≈ 3400 次比较 × 2 次 × 扫 400 行 ≈ 270 万次字符串比较，
	 * 而 Home/Detail/List/Search 全都走 AllCards，等于每个请求都付这个代价。 */
	ts int64 `json:"-"`
}

// Episode 是分集条目（详情页选集网格）。
type Episode struct {
	N        int64  `json:"n"`
	Title    string `json:"title"`
	Overview string `json:"overview"`
	Thumb    string `json:"thumb"`
	Minutes  int64  `json:"minutes"`
	Views    int64  `json:"views"`
}

// CastMember 是演员。
type CastMember struct {
	Name      string `json:"name"`
	Character string `json:"character"`
	Img       string `json:"img"`
}

// Detail 是详情页载荷。
type Detail struct {
	Kind     string       `json:"kind"`
	IsSeries bool         `json:"isSeries"`
	Slug     string       `json:"slug"`
	Title    string       `json:"title"`
	Overview string       `json:"overview"`
	Poster   string       `json:"poster"`
	Backdrop string       `json:"backdrop"`
	Year     int64        `json:"year"`
	Rating   string       `json:"rating"`
	Genres   []string     `json:"genres"`
	Res      string       `json:"res"`
	Cast     []CastMember `json:"cast"`
	Episodes []Episode    `json:"episodes"`
	Related  []Card       `json:"related"`

	// Meta 来自 TMDB（库里有 tmdb_id 且配置了 token 时才有）
	Meta *MetaInfo `json:"meta,omitempty"`
}

// MetaInfo 是详情页「基础信息 / 剧集补充信息」用到的 TMDB 字段。
type MetaInfo struct {
	FirstAirDate     string   `json:"first_air_date"`
	LastAirDate      string   `json:"last_air_date"`
	VoteCount        int64    `json:"vote_count"`
	Popularity       float64  `json:"popularity"`
	OriginalLanguage string   `json:"original_language"`
	OriginCountry    []string `json:"origin_country"`
	Seasons          int64    `json:"seasons"`
	EpisodesTotal    int64    `json:"episodes_total"`
	InProduction     bool     `json:"in_production"`
	Adult            bool     `json:"adult"`
	Type             string   `json:"type"`
	Status           string   `json:"status"`
	NextAirDate      string   `json:"next_air_date"`
	NextAirLabel     string   `json:"next_air_label"`
}

// loadMeta 取 TMDB 补充信息，带 10 分钟进程内缓存。
//
// 缓存结构：加锁读 → 解锁发请求 → 加锁写。
// 绝不能在持锁时发 HTTP，否则所有详情请求会被串行化。
//
// 两个曾经的问题：
//  1. `if s.metaCache == nil { s.metaCache = ... }` 写在 RUnlock 之后、Lock 之前，
//     两个 goroutine 同时首次访问会同时写 map —— 数据竞争。
//  2. TTL 只在读命中时判断，过期条目从不删除：库里有几个 tmdb_id 就长几个 key，
//     只增不减。
func (s *Service) loadMeta(ctx context.Context, kind string, id int64) *MetaInfo {
	if id <= 0 || s.tmdb == nil || !s.tmdb.Configured() {
		return nil
	}
	key := kind + ":" + strconv.FormatInt(id, 10)
	now := time.Now()

	s.metaMu.Lock()
	if s.metaCache == nil {
		s.metaCache = make(map[string]metaCacheEntry)
	}
	if e, ok := s.metaCache[key]; ok {
		if now.Sub(e.at) < metaTTL {
			s.metaMu.Unlock()
			return e.meta
		}
		delete(s.metaCache, key)
	}
	// 顺手清掉别的过期条目。条目数 = 有 tmdb_id 的片数，量很小，
	// 每次 miss 走一遍不会成为瓶颈。
	for k, v := range s.metaCache {
		if now.Sub(v.at) >= metaTTL {
			delete(s.metaCache, k)
		}
	}
	s.metaMu.Unlock()

	tctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	m, err := s.tmdb.FetchDetail(tctx, kind, id)
	if err != nil || m == nil {
		return nil
	}

	s.metaMu.Lock()
	s.metaCache[key] = metaCacheEntry{meta: m, at: time.Now()}
	s.metaMu.Unlock()
	return m
}

// ---- 多语言字段解析（等价于 PHP 的 nova_field） ----

func pickLang(m map[string]string, lang string) string {
	if lang != "en" {
		if v := strings.TrimSpace(m[lang]); v != "" {
			return v
		}
	}
	if v := strings.TrimSpace(m["en"]); v != "" {
		return v
	}
	return ""
}

func localized(i18nJSON *string, lang, native, en string) string {
	if i18nJSON != nil && strings.TrimSpace(*i18nJSON) != "" {
		var m map[string]string
		if err := json.Unmarshal([]byte(*i18nJSON), &m); err == nil && len(m) > 0 {
			if v := pickLang(m, lang); v != "" {
				return v
			}
			return en // 有翻译表就绝不回退到别的语言的 native
		}
	}
	if lang != "en" && strings.TrimSpace(native) != "" {
		return native
	}
	return en
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func derefInt(p *int64) int64 {
	if p == nil {
		return 0
	}
	return *p
}

func minutes(seconds float64) int64 {
	if seconds <= 0 {
		return 0
	}
	return int64(math.Round(seconds / 60))
}

func splitGenres(raw string) []string {
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == '/' || r == ',' || r == '|' || r == '、'
	})
	out := make([]string, 0, len(parts))
	seen := map[string]bool{}
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" && !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

// ---- 卡片映射 ----

func (s *Service) cardOfSeries(row Series, lang string) Card {
	poster := s.as.URL(row.Poster)
	if poster == "" {
		poster = s.as.URL(row.FirstPoster)
	}
	backdrop := s.as.URL(row.Backdrop)
	if backdrop == "" {
		backdrop = poster
	}
	var firstDur float64
	if row.FirstDuration != nil {
		firstDur = *row.FirstDuration
	}
	return Card{
		Kind:     "series",
		Slug:     row.Slug,
		Title:    localized(row.TitleI18n, lang, deref(row.TitleNative), row.TitleEN),
		Poster:   poster,
		Backdrop: backdrop,
		Overview: localized(row.OverviewI18n, lang, deref(row.OverviewNative), deref(row.OverviewEN)),
		Year:     derefInt(row.Year),
		Rating:   strings.TrimSpace(deref(row.Rating)),
		Count:    row.EpCount,
		Minutes:  minutes(firstDur),
		Featured: row.Featured,
		ts:       publishTS(row.PublishedAt, row.CreatedAt),
	}
}

// publishTS 取发布时间，没发布过就用创建时间。
func publishTS(published *int64, created int64) int64 {
	if published != nil {
		return *published
	}
	return created
}

func (s *Service) cardOfFilm(row Video, lang string) Card {
	poster := s.as.URL(row.Poster)
	if poster == "" {
		poster = s.as.URL(row.PosterWide)
	}
	backdrop := s.as.URL(row.PosterWide)
	if backdrop == "" {
		backdrop = poster
	}
	var dur float64
	if row.Duration != nil {
		dur = *row.Duration
	}
	return Card{
		Kind:     "video",
		Slug:     row.Slug,
		Title:    localized(row.TitleI18n, lang, deref(row.TitleNative), row.TitleEN),
		Poster:   poster,
		Backdrop: backdrop,
		Overview: localized(row.OverviewI18n, lang, deref(row.OverviewNative), deref(row.OverviewEN)),
		Year:     derefInt(row.Year),
		Rating:   strings.TrimSpace(deref(row.Rating)),
		Minutes:  minutes(dur),
		Views:    row.Views,
		Featured: row.Featured,
		ts:       publishTS(row.PublishedAt, row.CreatedAt),
	}
}

// AllCards 全部可浏览内容，按发布时间倒序。
func (s *Service) AllCards(ctx context.Context, lang string) ([]Card, error) {
	series, err := s.repo.ListSeries(ctx, 200)
	if err != nil {
		return nil, err
	}
	films, err := s.repo.ListFilms(ctx, 200)
	if err != nil {
		return nil, err
	}
	out := make([]Card, 0, len(series)+len(films))
	for _, r := range series {
		out = append(out, s.cardOfSeries(r, lang))
	}
	for _, r := range films {
		out = append(out, s.cardOfFilm(r, lang))
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].ts > out[j].ts
	})
	return out, nil
}

// Home 首页：hero（5 张）+ 去重后的分区。
func (s *Service) Home(ctx context.Context, lang string) (map[string]interface{}, error) {
	cards, err := s.AllCards(ctx, lang)
	if err != nil {
		return nil, err
	}

	hero := make([]Card, 0, 5)
	for _, c := range cards {
		if c.Featured == 1 && c.Backdrop != "" {
			hero = append(hero, c)
		}
	}
	for _, c := range cards {
		if len(hero) >= 5 {
			break
		}
		if c.Backdrop == "" || containsCard(hero, c.Slug) {
			continue
		}
		hero = append(hero, c)
	}

	mostViewed := make([]Card, 0, len(cards))
	for _, c := range cards {
		if c.Views > 0 {
			mostViewed = append(mostViewed, c)
		}
	}
	sort.SliceStable(mostViewed, func(i, j int) bool { return mostViewed[i].Views > mostViewed[j].Views })

	rated := make([]Card, 0, len(cards))
	for _, c := range cards {
		if c.Rating != "" {
			rated = append(rated, c)
		}
	}
	sort.SliceStable(rated, func(i, j int) bool {
		a, _ := strconv.ParseFloat(rated[i].Rating, 64)
		b, _ := strconv.ParseFloat(rated[j].Rating, 64)
		return a > b
	})

	rails := []map[string]interface{}{{"key": "latest", "title": "home.latest", "items": cut(cards, 18)}}
	if len(cards) > 0 {
		rails = append(rails, map[string]interface{}{"key": "all", "title": "v2.listTitle", "items": cut(cards, 18)})
	}
	if len(mostViewed) > 0 {
		rails = append(rails, map[string]interface{}{"key": "top", "title": "admin.topViewed", "items": cut(mostViewed, 18)})
	}
	if len(rated) > 0 {
		rails = append(rails, map[string]interface{}{"key": "rated", "title": "v2.topRated", "items": cut(rated, 18)})
	}

	// 内容少时几个分区会完全一样，去掉重复
	seen := map[string]bool{}
	uniq := rails[:0]
	for _, r := range rails {
		items := r["items"].([]Card)
		sig := ""
		for _, c := range items {
			sig += c.Slug + ","
		}
		if sig == "" || seen[sig] {
			continue
		}
		seen[sig] = true
		uniq = append(uniq, r)
	}

	return map[string]interface{}{"hero": hero, "rails": uniq, "total": len(cards)}, nil
}

func containsCard(list []Card, slug string) bool {
	for _, c := range list {
		if c.Slug == slug {
			return true
		}
	}
	return false
}

func cut(in []Card, n int) []Card {
	if len(in) <= n {
		return in
	}
	return in[:n]
}

// Detail 详情页载荷。
func (s *Service) Detail(ctx context.Context, kind, slug, lang string) (*Detail, error) {
	isSeries := kind == "series"
	var detail Detail
	var rows []Video
	var titleI18n, overviewI18n *string
	var native, en, overviewNative, overviewEN string
	var backdrop, poster string
	var year int64
	var rating string
	var genres []string
	var castJSON *string
	var tmdbID int64
	tmdbKind := "movie"

	if isSeries {
		tmdbKind = "tv"
		row, err := s.repo.SeriesBySlug(ctx, slug)
		if err != nil {
			return nil, err
		}
		if row == nil {
			return nil, nil
		}
		eps, err := s.repo.Episodes(ctx, row.ID)
		if err != nil {
			return nil, err
		}
		rows = eps
		titleI18n, overviewI18n = row.TitleI18n, row.OverviewI18n
		native, en = deref(row.TitleNative), row.TitleEN
		overviewNative, overviewEN = deref(row.OverviewNative), deref(row.OverviewEN)
		backdrop = s.as.URL(row.Backdrop)
		poster = s.as.URL(row.Poster)
		year = derefInt(row.Year)
		rating = strings.TrimSpace(deref(row.Rating))
		genres = splitGenres(deref(row.Genres))
		castJSON = row.CastJSON
		if row.TmdbID != nil {
			tmdbID = *row.TmdbID
		}
	} else {
		row, err := s.repo.FilmBySlug(ctx, slug)
		if err != nil {
			return nil, err
		}
		if row == nil {
			return nil, nil
		}
		rows = []Video{*row}
		titleI18n, overviewI18n = row.TitleI18n, row.OverviewI18n
		native, en = deref(row.TitleNative), row.TitleEN
		overviewNative, overviewEN = deref(row.OverviewNative), deref(row.OverviewEN)
		backdrop = s.as.URL(row.PosterWide)
		if backdrop == "" {
			backdrop = s.as.URL(row.Poster)
		}
		poster = s.as.URL(row.Poster)
		year = derefInt(row.Year)
		rating = strings.TrimSpace(deref(row.Rating))
		genres = splitGenres(deref(row.Genres))
		castJSON = row.CastJSON
		if row.TmdbID != nil {
			tmdbID = *row.TmdbID
		}
	}

	detail = Detail{
		Kind:     kind,
		IsSeries: isSeries,
		Slug:     slug,
		Title:    localized(titleI18n, lang, native, en),
		Overview: localized(overviewI18n, lang, overviewNative, overviewEN),
		Poster:   poster,
		Backdrop: backdrop,
		Year:     year,
		Rating:   rating,
		Genres:   genres,
		Cast:     parseCast(castJSON, s.as),
		Episodes: make([]Episode, 0, len(rows)),
	}

	for i, v := range rows {
		n := int64(i + 1)
		if v.EpisodeNo != nil {
			n = *v.EpisodeNo
		}
		var dur float64
		if v.Duration != nil {
			dur = *v.Duration
		}
		thumb := s.as.URL(v.PosterWide)
		if thumb == "" {
			thumb = s.as.URL(v.Poster)
		}
		detail.Episodes = append(detail.Episodes, Episode{
			N:        n,
			Title:    localized(v.TitleI18n, lang, deref(v.TitleNative), v.TitleEN),
			Overview: localized(v.OverviewI18n, lang, deref(v.OverviewNative), deref(v.OverviewEN)),
			Thumb:    thumb,
			Minutes:  minutes(dur),
			Views:    v.Views,
		})
	}

	// 分辨率取首集的宽高
	if len(rows) > 0 && rows[0].Width != nil && rows[0].Height != nil {
		detail.Res = strconv.FormatInt(*rows[0].Width, 10) + "×" + strconv.FormatInt(*rows[0].Height, 10)
	}

	// TMDB 补充信息（基础信息 / 剧集补充信息）
	detail.Meta = s.loadMeta(ctx, tmdbKind, tmdbID)

	// 相关推荐：除自己以外最多 12 个
	all, err := s.AllCards(ctx, lang)
	if err != nil {
		return nil, err
	}
	related := make([]Card, 0, 12)
	for _, c := range all {
		if c.Slug == slug && c.Kind == kind {
			continue
		}
		if len(related) >= 12 {
			break
		}
		related = append(related, c)
	}
	detail.Related = related
	return &detail, nil
}

func parseCast(raw *string, as *asset.Resolver) []CastMember {
	out := []CastMember{}
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return out
	}
	var list []struct {
		Name      string `json:"name"`
		Character string `json:"character"`
		Img       string `json:"img"`
	}
	if err := json.Unmarshal([]byte(*raw), &list); err != nil {
		return out
	}
	for _, p := range list {
		img := p.Img
		out = append(out, CastMember{Name: p.Name, Character: p.Character, Img: as.URL(&img)})
	}
	return out
}

// ListPayload / SearchPayload 直接复用 map，字段名与 Laravel 版一致。
func (s *Service) List(ctx context.Context, kind, sortBy, lang string) (map[string]interface{}, error) {
	cards, err := s.AllCards(ctx, lang)
	if err != nil {
		return nil, err
	}
	if kind == "series" || kind == "video" {
		filtered := make([]Card, 0, len(cards))
		for _, c := range cards {
			if c.Kind == kind {
				filtered = append(filtered, c)
			}
		}
		cards = filtered
	}
	switch sortBy {
	case "rating":
		sort.SliceStable(cards, func(i, j int) bool {
			a, _ := strconv.ParseFloat(cards[i].Rating, 64)
			b, _ := strconv.ParseFloat(cards[j].Rating, 64)
			return a > b
		})
	case "views":
		sort.SliceStable(cards, func(i, j int) bool { return cards[i].Views > cards[j].Views })
	case "title":
		sort.SliceStable(cards, func(i, j int) bool { return cards[i].Title < cards[j].Title })
	}
	return map[string]interface{}{"type": kind, "sort": sortBy, "total": len(cards), "items": cards}, nil
}

// Search 单关键词搜索，多词按 AND 逐词过滤（在内存里做，数据量小）。
func (s *Service) Search(ctx context.Context, q, kind, lang string) (map[string]interface{}, error) {
	q = strings.TrimSpace(q)
	if q == "" {
		return s.List(ctx, kind, "latest", lang)
	}
	cards, err := s.AllCards(ctx, lang)
	if err != nil {
		return nil, err
	}
	words := strings.Fields(strings.ToLower(q))
	items := make([]Card, 0, 8)
	for _, c := range cards {
		if kind == "series" || kind == "video" {
			if c.Kind != kind {
				continue
			}
		}
		hay := strings.ToLower(c.Title + " " + c.Overview + " " + c.Slug)
		ok := true
		for _, w := range words {
			if !strings.Contains(hay, w) {
				ok = false
				break
			}
		}
		if ok {
			items = append(items, c)
		}
	}
	return map[string]interface{}{"q": q, "type": kind, "total": len(items), "items": items}, nil
}
