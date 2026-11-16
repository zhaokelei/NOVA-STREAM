# NOVA STREAM

自托管影视流媒体站：PHP 8.2 + SQLite（WAL）零框架实现，支持剧集/单片管理、MP4 原画质 HLS 切片队列转码、多语言（9 种）、TMDB / TVmaze / OMDb / DeepSeek AI 多刮削源、ArtPlayer 自托管播放器与企业级管理后台。

## 功能总览

- **前台**：语言引导页 → 真视频站首页（精选轮播 hero + 搜索）→ kyoo 式详情页（`/info/s|v/<slug>`，TMDB 海报/背景/演员表/分集网格）→ 播放页（`/watch/s|v/<slug>`，ArtPlayer + YouTube 风格统计面板）
- **后台**（`/admin`）：总览仪表盘（服务器 CPU/内存/磁盘/负载/网络实时监控 + SVG 折线图）、视频/剧集管理、分片上传、HLS 转码队列、TMDB/刮削源手动匹配、站点信息设置（标题/副标题/主题色/图标）、精选轮播标记
- **刮削**：TMDB（默认）/ TVmaze / OMDb / DeepSeek AI（后台可切换，AI 默认关闭，支持读取真实模型列表），转码完成自动识别，失败可手动匹配
- **转码**：`ffmpeg -c copy` 原画质切片 + 封面抓取 + ffprobe 回填，systemd 服务 `nova-worker` 串行消费队列（PHP-FPM 禁 exec，上传只写队列文件）
- **多语言**：zh/en/ja/ko/es/fr/de/ru/fil；UI 文案由 `tools/make_i18n.py` 生成到 `i18n/*.json`；内容标题/简介存数据库 `*_i18n` JSON 列（9 语言）

## 技术栈

| 层 | 选型 |
|---|---|
| 后端 | PHP 8.2（无框架，前端控制器 `index.php`） |
| 数据库 | SQLite（WAL 模式，单文件 `data/nova.db`，幂等迁移） |
| 播放器 | ArtPlayer 5.4.0 + hls.js（全部自托管，零 CDN） |
| 转码 | ffmpeg（copy 切片）+ systemd worker |
| Web | nginx + php-fpm（宝塔环境） |

## 目录结构

```
index.php          # 前端控制器：路由 / guide / home / info / watch / admin
api/admin.php      # 后台 API（登录+CSRF，40+ action）
api/public.php     # 前台 API
lib/
  bootstrap.php    # 装载、DB、schema 迁移、i18n、站点设置
  library.php      # 卡片/列表数据
  tmdb.php         # TMDB 集成（缓存/搜索/应用/自动识别）
  scraper.php      # 多刮削源抽象 + DeepSeek AI
  process.php      # 转码任务处理
  worker.sh        # systemd worker 入口
  seed.php         # 演示数据
templates/         # head/foot/guide/home/info/watch/admin/404
assets/            # app.css / app.js / admin.js / ArtPlayer / hls.js
i18n/              # 生成的 9 语言 JSON（勿手改，跑 make_i18n.py）
tools/make_i18n.py # UI 文案唯一来源与校验器
```

## 部署要求

- PHP 8.2 + php-fpm、nginx、ffmpeg、systemd（worker 用）
- `data/` 目录可写（SQLite WAL、缓存、上传分片、队列）
- TMDB token 在后台「设置」里配置（存 settings 表；`config.php` 常量仅兜底，勿提交真实值）

## 约定与注意事项

- 改 CSS/JS 后必须 bump `lib/config.php` 的 `NOVA_ASSET_VER`，否则浏览器缓存旧资源
- 改迁移内容必须 bump `bootstrap.php` 里的 schema 版本号
- 新增 UI 文案改 `tools/make_i18n.py` 后重新生成，不要手改 `i18n/*.json`
- 改 PHP 上线前跑 `deploy_web.py`（含 lint）；每次任务完成后同步更新 `HANDOVER.md` 并推送
