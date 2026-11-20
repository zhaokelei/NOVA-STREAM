package video

import (
	"context"
	"strconv"
	"strings"
)

// PlayEpisode 是播放器直接消费的一集数据（字段名与 PHP 版 nova_episode_payload 一致）。
type PlayEpisode struct {
	ID       int64             `json:"id"`
	N        int64             `json:"n"`
	Slug     string            `json:"slug"`
	Title    string            `json:"title"`
	TitleEn  string            `json:"titleEn"`
	Overview string            `json:"overview"`
	Poster   string            `json:"poster"`
	Wide     string            `json:"wide"`
	HLS      string            `json:"hls"`
	MP4      string            `json:"mp4"`
	Dur      float64           `json:"dur"`
	Minutes  int64             `json:"minutes"`
	Width    int64             `json:"width"`
	Height   int64             `json:"height"`
	Codec    string            `json:"codec"`
	Kbps     int64             `json:"kbps"`
	Views    int64             `json:"views"`
	Subs     map[string]string `json:"subs"`
}

// PlayPayload 是 /api/watch 的返回体。
type PlayPayload struct {
	Mode     string        `json:"mode"`
	Kind     string        `json:"kind"`
	Slug     string        `json:"slug"`
	Title    string        `json:"title"`
	StartEp  int64         `json:"startEp"`
	Episodes []PlayEpisode `json:"episodes"`
}

func (s *Service) playEpisodeOf(ctx context.Context, v Video, fallbackNo int64, lang string) PlayEpisode {
	n := fallbackNo
	if v.EpisodeNo != nil {
		n = *v.EpisodeNo
	}
	poster := s.as.URL(v.Poster)
	wide := s.as.URL(v.PosterWide)
	if wide == "" {
		wide = poster
	}
	var dur float64
	if v.Duration != nil {
		dur = *v.Duration
	}
	subs := map[string]string{}
	for code, path := range s.repo.Subs(ctx, v.ID) {
		p := path
		subs[code] = s.as.URL(&p)
	}
	return PlayEpisode{
		ID:       v.ID,
		N:        n,
		Slug:     v.Slug,
		Title:    localized(v.TitleI18n, lang, deref(v.TitleNative), v.TitleEN),
		TitleEn:  v.TitleEN,
		Overview: localized(v.OverviewI18n, lang, deref(v.OverviewNative), deref(v.OverviewEN)),
		Poster:   poster,
		Wide:     wide,
		HLS:      s.as.URL(v.HlsPath),
		MP4:      s.as.URL(v.SrcMP4),
		Dur:      dur,
		Minutes:  minutes(dur),
		Width:    derefInt(v.Width),
		Height:   derefInt(v.Height),
		Codec:    deref(v.Codec),
		Kbps:     derefInt(v.Kbps),
		Views:    v.Views,
		Subs:     subs,
	}
}

// Watch 组装播放页数据。ep <= 0 时从第一集开始。
func (s *Service) Watch(ctx context.Context, kind, slug string, ep int64, lang string) (*PlayPayload, error) {
	isSeries := kind == "series"
	var rows []Video
	var title string

	if isSeries {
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
		title = localized(row.TitleI18n, lang, deref(row.TitleNative), row.TitleEN)
	} else {
		row, err := s.repo.FilmBySlug(ctx, slug)
		if err != nil {
			return nil, err
		}
		if row == nil {
			return nil, nil
		}
		rows = []Video{*row}
		title = localized(row.TitleI18n, lang, deref(row.TitleNative), row.TitleEN)
	}

	out := &PlayPayload{
		Kind:     kind,
		Slug:     slug,
		Title:    title,
		Mode:     "video",
		Episodes: make([]PlayEpisode, 0, len(rows)),
	}
	if isSeries {
		out.Mode = "series"
	}
	for i, v := range rows {
		out.Episodes = append(out.Episodes, s.playEpisodeOf(ctx, v, int64(i+1), lang))
	}
	out.StartEp = 1
	if len(out.Episodes) > 0 {
		out.StartEp = out.Episodes[0].N
	}
	if ep > 0 {
		out.StartEp = ep
	}
	// 播放计数：仅在能定位到具体分集时 +1，失败不阻塞播放
	for _, pe := range out.Episodes {
		if pe.N == out.StartEp {
			_ = s.repo.IncView(ctx, pe.ID)
			break
		}
	}
	return out, nil
}

// ParseKind 把 URL 里的 s/v 归一成 series/video。
func ParseKind(raw string) string {
	switch strings.ToLower(raw) {
	case "s", "series":
		return "series"
	case "v", "video":
		return "video"
	}
	return ""
}

// ParseEp 容错解析 ?ep=
func ParseEp(raw string) int64 {
	if raw == "" {
		return 0
	}
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil && n > 0 {
		return n
	}
	return 0
}
