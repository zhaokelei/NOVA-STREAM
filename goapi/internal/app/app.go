// Package app 负责把所有模块装到同一个 gin.Engine 上。
//
// 这里是唯一知道「有哪些模块」的地方：加新模块只要在这里 Register 一行。
package app

import (
	"context"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/admin"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/i18n"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/site"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/subtitle"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/tmdb"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/upload"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/user"
	"github.com/zhaokelei/nova-stream/goapi/internal/module/video"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/asset"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/queue"
	"github.com/zhaokelei/nova-stream/goapi/internal/web"
)

// Deps 是装配所需的依赖集合。
type Deps struct {
	Cfg config.Config
	DB  *gorm.DB
	Q   *queue.Queue
}

// New 构造完整的 HTTP 引擎。
func New(d Deps) *gin.Engine {
	if d.Cfg.IsProduction() {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.New()
	r.Use(httpx.Recover(), httpx.AccessLog(), httpx.CORS())
	r.MaxMultipartMemory = 32 << 20

	as := asset.NewWithRoot(d.Cfg.AssetBase, d.Cfg.MediaRoot)

	videoRepo := video.NewRepository(d.DB)
	videoSvc := video.NewService(videoRepo, as)
	videoHandler := video.NewHandler(videoSvc)

	siteRepo := site.NewRepository(d.DB)
	siteSvc := site.NewService(siteRepo)
	siteHandler := site.NewHandler(siteSvc)

	userSvc := user.NewService(user.NewRepository(d.DB), d.Cfg)
	userHandler := user.NewHandler(userSvc)
	videoAdmin := video.NewAdminHandler(videoRepo)

	uploadSvc := upload.NewService(d.Cfg, d.Q, videoRepo)
	uploadHandler := upload.NewHandler(uploadSvc)

	// TMDB：token 存在 settings 里，服务每次调用前刷新，改完不用重启
	tmdbCli := tmdb.New("", d.Cfg.MediaRoot+"/data/tmdb_cache", d.Cfg.MediaRoot)
	// 详情页要用 TMDB 补「基础信息」字段；这里做一层适配，避免 video ↔ tmdb 包互相 import。
	// 必须走 tmdb.Service：它每次调用前会从 settings 刷新 token（裸 client 的 token 一直是空的，
	// Configured() 会返回 false，表现为 meta 永远为 null）。
	tmdbSvc := tmdb.NewService(tmdbCli, videoRepo, siteRepo)
	videoSvc.SetTMDB(tmdbDetailAdapter{svc: tmdbSvc})
	tmdbHandler := tmdb.NewHandler(tmdbSvc)

	subtitleHandler := subtitle.NewHandler(subtitle.NewService(subtitle.NewRepository(d.DB), videoRepo, d.Cfg))
	i18nHandler := i18n.NewHandler(i18n.NewService(i18n.NewRepository(d.DB), siteRepo))
	adminHandler := admin.NewHandler(admin.NewService(d.DB, d.Q, d.Cfg.MediaRoot))

	api := r.Group("/api")
	video.Register(api, videoHandler)
	site.Register(api, siteHandler)
	user.Register(api, userHandler, d.Cfg.JWTSecret)
	upload.Register(api, uploadHandler, d.Cfg.JWTSecret)

	// 后台：统一一个 /admin 组，所有写接口都挂这里
	adminGroup := api.Group("/admin", httpx.Auth(d.Cfg.JWTSecret))
	video.RegisterAdmin(adminGroup, videoAdmin)
	site.RegisterAdmin(adminGroup, siteHandler)
	tmdb.Register(adminGroup, tmdbHandler)
	subtitle.Register(adminGroup, subtitleHandler)
	i18n.Register(adminGroup, i18nHandler)
	admin.Register(adminGroup, adminHandler)

	// 嵌入式前端：/api 之外的路径都走静态资源
	web.Register(r)
	return r
}

// tmdbDetailAdapter 把 tmdb.Service 适配成 video.TMDBClient。
type tmdbDetailAdapter struct{ svc *tmdb.Service }

func (a tmdbDetailAdapter) Configured() bool { return a.svc.Configured() }

func (a tmdbDetailAdapter) FetchDetail(ctx context.Context, kind string, id int64) (*video.MetaInfo, error) {
	d, err := a.svc.Preview(ctx, kind, id)
	if err != nil || d == nil {
		return nil, err
	}
	return &video.MetaInfo{
		FirstAirDate:     d.FirstAirDate,
		LastAirDate:      d.LastAirDate,
		VoteCount:        d.VoteCount,
		Popularity:       d.Popularity,
		OriginalLanguage: d.OriginalLanguage,
		OriginCountry:    d.OriginCountry,
		Seasons:          d.Seasons,
		EpisodesTotal:    d.EpisodesTotal,
		InProduction:     d.InProduction,
		Adult:            d.Adult,
		Type:             d.Type,
		Status:           d.Status,
		NextAirDate:      d.NextAirDate,
		NextAirLabel:     d.NextAirLabel,
	}, nil
}
