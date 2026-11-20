// Package tmdb 是 TMDB 元数据客户端。
//
// 与 PHP 版行为对齐：query 里带年份会搜出 0 结果，所以年份必须拆成独立的 year 参数；
// 结果落盘缓存（data/tmdb_cache/<hash>.json），图片下载到本地 posters/ 与 media/cast/。
package tmdb

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Client 持有 token 与缓存目录。
type Client struct {
	token   string
	cacheDir string
	mediaRoot string
	http    *http.Client
}

// New 构造。token 为空时所有调用都会返回"未配置"错误。
func New(token, cacheDir, mediaRoot string) *Client {
	return &Client{
		token:    strings.TrimSpace(token),
		cacheDir: cacheDir,
		mediaRoot: mediaRoot,
		http:     &http.Client{Timeout: 12 * time.Second},
	}
}

// Configured 是否可用。
func (c *Client) Configured() bool { return c.token != "" }

// ErrNoToken 未配置 token。
var ErrNoToken = fmt.Errorf("未配置 TMDB Token（后台设置里填 tmdb_token）")

func (c *Client) get(ctx context.Context, path string, params url.Values, out interface{}) error {
	if !c.Configured() {
		return ErrNoToken
	}
	if params == nil {
		params = url.Values{}
	}
	if params.Get("language") == "" {
		params.Set("language", "zh-CN")
	}
	full := "https://api.themoviedb.org/3" + path + "?" + params.Encode()

	// 缓存：同一 URL 24h 内直接读盘（TMDB 有速率限制，缓存能省配额）
	key := sha1.Sum([]byte(full))
	cacheFile := filepath.Join(c.cacheDir, hex.EncodeToString(key[:])+".json")
	if st, err := os.Stat(cacheFile); err == nil && time.Since(st.ModTime()) < 24*time.Hour {
		if raw, err := os.ReadFile(cacheFile); err == nil {
			return json.Unmarshal(raw, out)
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, full, nil)
	if err != nil {
		return err
	}
	// v4 read token 用 Bearer；v3 api_key 走 query
	if strings.HasPrefix(c.token, "eyJ") {
		req.Header.Set("Authorization", "Bearer "+c.token)
	} else {
		q := req.URL.Query()
		q.Set("api_key", c.token)
		req.URL.RawQuery = q.Encode()
	}
	req.Header.Set("Accept", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("TMDB %d: %s", resp.StatusCode, truncate(string(body), 160))
	}
	if err := os.MkdirAll(c.cacheDir, 0o755); err == nil {
		_ = os.WriteFile(cacheFile, body, 0o644)
	}
	return json.Unmarshal(body, out)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

// SearchItem 是搜索结果里前端需要的字段。
type SearchItem struct {
	ID        int64   `json:"id"`
	Kind      string  `json:"kind"` // movie / tv
	Title     string  `json:"title"`
	TitleOrig string  `json:"original_title"`
	Year      string  `json:"year"`
	Overview  string  `json:"overview"`
	Poster    string  `json:"poster"`   // 完整 URL
	Backdrop  string  `json:"backdrop"` // 完整 URL
	Rating    float64 `json:"rating"`
}

type searchResp struct {
	Results []struct {
		ID           int64   `json:"id"`
		Title        string  `json:"title"`
		Name         string  `json:"name"`
		OriginalTitle string `json:"original_title"`
		OriginalName  string `json:"original_name"`
		Overview     string  `json:"overview"`
		PosterPath   string  `json:"poster_path"`
		BackdropPath string  `json:"backdrop_path"`
		VoteAverage  float64 `json:"vote_average"`
		ReleaseDate  string  `json:"release_date"`
		FirstAirDate string  `json:"first_air_date"`
	} `json:"results"`
}

// Search 搜索。kind: movie / tv / multi。
func (c *Client) Search(ctx context.Context, q, kind, year string) ([]SearchItem, error) {
	q = strings.TrimSpace(q)
	if q == "" {
		return nil, fmt.Errorf("搜索词不能为空")
	}
	if kind != "movie" && kind != "tv" {
		kind = "movie"
	}
	params := url.Values{}
	params.Set("query", q)
	if year != "" {
		// 注意：把年份拼进 query 会 0 结果，必须单独传
		if kind == "movie" {
			params.Set("year", year)
		} else {
			params.Set("first_air_date_year", year)
		}
	}
	var raw searchResp
	if err := c.get(ctx, "/search/"+kind, params, &raw); err != nil {
		return nil, err
	}
	out := make([]SearchItem, 0, len(raw.Results))
	for _, r := range raw.Results {
		title := r.Title
		orig := r.OriginalTitle
		if kind == "tv" {
			title, orig = r.Name, r.OriginalName
		}
		yearOf := func(s string) string {
			if len(s) >= 4 {
				return s[:4]
			}
			return ""
		}
		out = append(out, SearchItem{
			ID:        r.ID,
			Kind:      kind,
			Title:     title,
			TitleOrig: orig,
			Year:      firstNonEmpty(yearOf(r.ReleaseDate), yearOf(r.FirstAirDate)),
			Overview:  r.Overview,
			Poster:    imgURL(r.PosterPath, "w500"),
			Backdrop:  imgURL(r.BackdropPath, "w1280"),
			Rating:    r.VoteAverage,
		})
	}
	return out, nil
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

func imgURL(path, size string) string {
	if path == "" {
		return ""
	}
	return "https://image.tmdb.org/t/p/" + size + path
}

// Detail 是套用所需的结构化元数据。
type Detail struct {
	ID          int64        `json:"id"`
	Kind        string       `json:"kind"`
	Title       string       `json:"title"`
	TitleEn     string       `json:"title_en"`
	Overview    string       `json:"overview"`
	OverviewEn  string       `json:"overview_en"`
	Year        int64        `json:"year"`
	Rating      string       `json:"rating"`
	Genres      []string     `json:"genres"`
	PosterURL   string       `json:"poster_url"`
	BackdropURL string       `json:"backdrop_url"`
	Cast        []CastItem   `json:"cast"`

	// 详情页「基础信息 / 剧集补充信息」用的字段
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

// CastItem 演员。
type CastItem struct {
	PersonID  int64  `json:"person_id"`
	Name      string `json:"name"`
	Character string `json:"character"`
	ProfileURL string `json:"profile_url"`
}

type detailResp struct {
	ID           int64   `json:"id"`
	Title        string  `json:"title"`
	Name         string  `json:"name"`
	OriginalTitle string `json:"original_title"`
	OriginalName  string `json:"original_name"`
	Overview     string  `json:"overview"`
	PosterPath   string  `json:"poster_path"`
	BackdropPath string  `json:"backdrop_path"`
	VoteAverage      float64  `json:"vote_average"`
	VoteCount        int64    `json:"vote_count"`
	Popularity       float64  `json:"popularity"`
	OriginalLanguage string   `json:"original_language"`
	OriginCountry    []string `json:"origin_country"`
	NumberOfSeasons  int64    `json:"number_of_seasons"`
	NumberOfEpisodes int64    `json:"number_of_episodes"`
	InProduction     bool     `json:"in_production"`
	Adult            bool     `json:"adult"`
	Type             string   `json:"type"`
	Status           string   `json:"status"`
	LastAirDate      string   `json:"last_air_date"`
	NextEpisodeToAir *struct {
		AirDate       string `json:"air_date"`
		SeasonNumber  int64  `json:"season_number"`
		EpisodeNumber int64  `json:"episode_number"`
		Name          string `json:"name"`
	} `json:"next_episode_to_air"`
	ReleaseDate  string  `json:"release_date"`
	FirstAirDate string  `json:"first_air_date"`
	Genres       []struct {
		Name string `json:"name"`
	} `json:"genres"`
	Credits struct {
		Cast []struct {
			ID          int64  `json:"id"`
			Name        string `json:"name"`
			Character   string `json:"character"`
			ProfilePath string `json:"profile_path"`
		} `json:"cast"`
	} `json:"credits"`
}

// GetDetail 取详情（含演员），额外抓一份英文标题用于 title_en。
func (c *Client) GetDetail(ctx context.Context, kind string, id int64) (*Detail, error) {
	if kind != "movie" && kind != "tv" {
		kind = "movie"
	}
	params := url.Values{}
	params.Set("append_to_response", "credits")
	var raw detailResp
	if err := c.get(ctx, fmt.Sprintf("/%s/%d", kind, id), params, &raw); err != nil {
		return nil, err
	}

	// 英文版标题/简介：中文库常常缺 title_en，单独再查一次
	en := url.Values{}
	en.Set("language", "en-US")
	var rawEN detailResp
	_ = c.get(ctx, fmt.Sprintf("/%s/%d", kind, id), en, &rawEN)

	title, orig := raw.Title, raw.OriginalTitle
	nameEN := rawEN.Title
	if kind == "tv" {
		title, orig = raw.Name, raw.OriginalName
		nameEN = rawEN.Name
	}
	enTitle := firstNonEmpty(nameEN, orig, title)
	yearStr := firstNonEmpty(raw.ReleaseDate, raw.FirstAirDate)
	var year int64
	if len(yearStr) >= 4 {
		if v, err := strconv.ParseInt(yearStr[:4], 10, 64); err == nil {
			year = v
		}
	}
	genres := make([]string, 0, len(raw.Genres))
	for _, g := range raw.Genres {
		if g.Name != "" {
			genres = append(genres, g.Name)
		}
	}
	cast := make([]CastItem, 0, 14)
	for _, p := range raw.Credits.Cast {
		if len(cast) >= 14 {
			break
		}
		cast = append(cast, CastItem{
			PersonID:   p.ID,
			Name:       p.Name,
			Character:  p.Character,
			ProfileURL: imgURL(p.ProfilePath, "w185"),
		})
	}
	nextAir, nextLabel := "", ""
	if raw.NextEpisodeToAir != nil {
		nextAir = raw.NextEpisodeToAir.AirDate
		if raw.NextEpisodeToAir.SeasonNumber > 0 {
			nextLabel = fmt.Sprintf("S%dE%d", raw.NextEpisodeToAir.SeasonNumber, raw.NextEpisodeToAir.EpisodeNumber)
			if raw.NextEpisodeToAir.Name != "" {
				nextLabel += " " + raw.NextEpisodeToAir.Name
			}
		}
	}
	return &Detail{
		ID:          raw.ID,
		Kind:        kind,
		Title:       title,
		TitleEn:     enTitle,
		Overview:    raw.Overview,
		OverviewEn:  rawEN.Overview,
		Year:        year,
		Rating:      strconv.FormatFloat(raw.VoteAverage, 'f', 1, 64),
		Genres:      genres,
		PosterURL:   imgURL(raw.PosterPath, "w500"),
		BackdropURL: imgURL(raw.BackdropPath, "w1280"),
		Cast:        cast,

		FirstAirDate:     raw.FirstAirDate,
		LastAirDate:      raw.LastAirDate,
		VoteCount:        raw.VoteCount,
		Popularity:       raw.Popularity,
		OriginalLanguage: raw.OriginalLanguage,
		OriginCountry:    raw.OriginCountry,
		Seasons:          raw.NumberOfSeasons,
		EpisodesTotal:    raw.NumberOfEpisodes,
		InProduction:     raw.InProduction,
		Adult:            raw.Adult,
		Type:             raw.Type,
		Status:           raw.Status,
		NextAirDate:      nextAir,
		NextAirLabel:     nextLabel,
	}, nil
}

// Download 把远程图片存进媒体目录，返回相对路径（与库里其他图片一致，不带前导斜杠）。
func (c *Client) Download(ctx context.Context, remote, relPath string) (string, error) {
	if remote == "" {
		return "", nil
	}
	dst := filepath.Join(c.mediaRoot, filepath.FromSlash(relPath))
	if st, err := os.Stat(dst); err == nil && st.Size() > 1024 {
		return relPath, nil // 已有就不重复下
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, remote, nil)
	if err != nil {
		return "", err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("下载图片失败 %d", resp.StatusCode)
	}
	f, err := os.Create(dst)
	if err != nil {
		return "", err
	}
	defer f.Close()
	if _, err := io.Copy(f, io.LimitReader(resp.Body, 12<<20)); err != nil {
		return "", err
	}
	return relPath, nil
}
