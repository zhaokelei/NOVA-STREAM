package tmdb

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/zhaokelei/nova-stream/goapi/internal/module/site"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Service 把 TMDB 数据落到本地：下载海报/头像、写多语言 JSON、回填影片行。
type Service struct {
	cli  *Client
	vids *video.Repository
	site *site.Repository
}

// NewService 构造。
func NewService(cli *Client, vids *video.Repository, siteRepo *site.Repository) *Service {
	return &Service{cli: cli, vids: vids, site: siteRepo}
}

// ensureToken 每次调用前从 settings 读 token：
// 后台改完 token 立即生效，不用重启服务。
func (s *Service) ensureToken(ctx context.Context) {
	if s.cli.Configured() && s.site == nil {
		return
	}
	all, err := s.site.All(ctx)
	if err != nil {
		return
	}
	token := all["tmdb_token"]
	if token != "" {
		s.cli.token = token
	}
}

// Configured 报告是否配置了 TMDB token（详情页据此决定要不要发请求）。
// 先刷一次 token，否则裸 client 的 token 是空的，永远返回 false。
func (s *Service) Configured() bool {
	s.ensureToken(context.Background())
	return s.cli.Configured()
}

// Search 代理搜索。
func (s *Service) Search(ctx context.Context, q, kind, year string) ([]SearchItem, error) {
	s.ensureToken(ctx)
	if !s.cli.Configured() {
		return nil, httpx.E(400, "no_token", ErrNoToken.Error())
	}
	items, err := s.cli.Search(ctx, q, kind, year)
	if err != nil {
		return nil, httpx.E(502, "tmdb_error", err.Error())
	}
	return items, nil
}

// Preview 只取详情不写库，后台先看再决定套用。
func (s *Service) Preview(ctx context.Context, kind string, id int64) (*Detail, error) {
	s.ensureToken(ctx)
	if !s.cli.Configured() {
		return nil, httpx.E(400, "no_token", ErrNoToken.Error())
	}
	d, err := s.cli.GetDetail(ctx, kind, id)
	if err != nil {
		return nil, httpx.E(502, "tmdb_error", err.Error())
	}
	return d, nil
}

// ApplyResult 套用结果摘要。
type ApplyResult struct {
	Target   string `json:"target"`
	TargetID int64  `json:"target_id"`
	Title    string `json:"title"`
	Poster   string `json:"poster"`
	Backdrop string `json:"backdrop"`
	Cast     int    `json:"cast"`
}

// Apply 把 TMDB 元数据套用到某条 series / video 上。
//
// 图片下载到本地（posters/<slug>.jpg、posters/<slug>-back.jpg、media/cast/<tmdb>_<person>.jpg），
// 库里存相对路径 —— 与 PHP 版入库习惯保持一致，前端 asset.URL 会补斜杠。
func (s *Service) Apply(ctx context.Context, target string, targetID int64, kind string, tmdbID int64) (*ApplyResult, error) {
	if target != "series" && target != "video" {
		return nil, httpx.ErrBadRequest("target 只能是 series / video")
	}
	s.ensureToken(ctx)
	if !s.cli.Configured() {
		return nil, httpx.E(400, "no_token", ErrNoToken.Error())
	}
	d, err := s.cli.GetDetail(ctx, kind, tmdbID)
	if err != nil {
		return nil, httpx.E(502, "tmdb_error", err.Error())
	}

	// 取 slug（下载文件名要用）
	slug := ""
	if target == "series" {
		row, err := s.vids.SeriesByID(ctx, targetID)
		if err != nil || row == nil {
			return nil, httpx.ErrNotFound("剧集")
		}
		slug = row.Slug
	} else {
		row, err := s.vids.ByID(ctx, targetID)
		if err != nil || row == nil {
			return nil, httpx.ErrNotFound("影片")
		}
		slug = row.Slug
	}

	patch := video.MetaPatch{}
	// 标题 / 简介（中文进 *_en 列会被语言回退逻辑吃掉，所以中文放 native）
	titleEN := firstNonEmpty(d.TitleEn, d.Title)
	titleZH := d.Title
	patch.TitleEN = &titleEN
	patch.TitleNative = &titleZH
	if d.OverviewEn != "" {
		patch.OverviewEN = &d.OverviewEn
	}
	if d.Overview != "" {
		patch.OverviewNative = &d.Overview
	}
	patch.Year = &d.Year
	if d.Rating != "" {
		r := d.Rating
		patch.Rating = &r
	}
	if len(d.Genres) > 0 {
		g := strings.Join(d.Genres, "/")
		patch.Genres = &g
	}
	patch.TmdbID = &d.ID
	t := d.Kind
	patch.TmdbType = &t

	// 多语言 map：至少把中英写进去，其余语言留给"翻译"按钮
	titleMap, _ := json.Marshal(map[string]string{"zh": titleZH, "en": titleEN})
	titleMapStr := string(titleMap)
	patch.TitleI18n = &titleMapStr
	if d.Overview != "" || d.OverviewEn != "" {
		om, _ := json.Marshal(map[string]string{"zh": d.Overview, "en": firstNonEmpty(d.OverviewEn, d.Overview)})
		oms := string(om)
		patch.OverviewI18n = &oms
	}

	// 海报
	posterRel, err := s.cli.Download(ctx, d.PosterURL, filepath.ToSlash(filepath.Join("posters", slug+".jpg")))
	if err != nil {
		return nil, httpx.E(502, "download_failed", "海报下载失败: "+err.Error())
	}
	if posterRel != "" {
		patch.Poster = &posterRel
	}
	backName := slug + "-back.jpg"
	if target == "video" {
		backName = slug + "-wide.jpg"
		patch.PosterWide = nil
	}
	backRel, err := s.cli.Download(ctx, d.BackdropURL, filepath.ToSlash(filepath.Join("posters", backName)))
	if err == nil && backRel != "" {
		if target == "video" {
			patch.PosterWide = &backRel
		} else {
			patch.Backdrop = &backRel
		}
	}

	// 演员头像（失败不影响整体）
	castRows := make([]map[string]string, 0, len(d.Cast))
	for _, p := range d.Cast {
		imgRel := ""
		if p.ProfileURL != "" {
			name := fmt.Sprintf("media/cast/%d_%d.jpg", d.ID, p.PersonID)
			if rel, err := s.cli.Download(ctx, p.ProfileURL, name); err == nil {
				imgRel = rel
			}
		}
		castRows = append(castRows, map[string]string{
			"name": p.Name, "character": p.Character, "img": imgRel,
		})
	}
	if len(castRows) > 0 {
		raw, _ := json.Marshal(castRows)
		s := string(raw)
		patch.CastJSON = &s
	}

	if target == "series" {
		err = s.vids.PatchSeries(ctx, targetID, patch)
	} else {
		err = s.vids.PatchVideo(ctx, targetID, patch)
	}
	if err != nil {
		return nil, err
	}
	return &ApplyResult{
		Target: target, TargetID: targetID, Title: titleZH,
		Poster: posterRel, Backdrop: backRel, Cast: len(castRows),
	}, nil
}

