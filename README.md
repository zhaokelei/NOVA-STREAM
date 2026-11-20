# NOVA STREAM

自托管影视流媒体站。**Go 单体二进制**：后端 API + 前端 SPA + 管理后台全部打进一个可执行文件，零运行时依赖（除 ffmpeg 与 Redis）。

## 技术栈

| 层 | 选型 |
|---|---|
| 后端 | Go 1.24 + Gin + GORM |
| 数据库 | SQLite（WAL 模式，单文件 `data/nova.db`） |
| 前端 | 原生 JS SPA（hash 路由），无构建步骤 |
| 播放器 | ArtPlayer 5.4.0 + hls.js（自托管，零 CDN） |
| 转码 | ffmpeg（`-c copy` 切片）+ Redis 队列 worker |
| 部署 | 单个二进制 + systemd，nginx 仅做反代 |

## 目录结构

```
goapi/
  cmd/api/main.go              # 入口
  internal/
    app/app.go                 # 依赖装配与路由注册
    config/config.go           # 环境变量配置
    module/
      video/                   # 视频/剧集：列表、详情、播放清单、后台 CRUD
      upload/                  # 分片上传（init → chunk → complete）
      transcode/               # ffmpeg 切片流水线 + 队列 worker
      tmdb/                    # TMDB 元数据抓取
      i18n/                    # 多语言翻译（含 AI 增补）
      site/                    # 站点设置（标题/主题色/图标）
      user/                    # 管理员登录、JWT
      admin/                   # 服务器指标（CPU/内存/磁盘/网络）
      subtitle/                # 字幕管理
    platform/
      asset/                   # 媒体路径解析（含图片 mtime 版本号）
      database/                # SQLite 连接与 pragma
      httpx/                   # 统一响应、错误、中间件
      queue/                   # Redis 队列（内存降级）
    web/
      web.go                   # embed 静态资源 + SPA 回落
      dist/                    # 前端产物（embed 进二进制）
        index.html
        gray.js                # SPA 主逻辑
        assets/player.js       # 播放内核
        assets/v2.css          # 样式
        i18n/*.json            # 9 种语言字典
        admin/                 # 管理后台
```

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `GOAPI_ADDR` | `0.0.0.0:8082` | 监听地址 |
| `GOAPI_ENV` | `development` | `production` 时关闭调试输出 |
| `GOAPI_DB` | `/var/www/streaming/data/nova.db` | SQLite 路径 |
| `GOAPI_DB_READONLY` | `false` | 只读模式（灰度对比用） |
| `GOAPI_MEDIA_ROOT` | `/var/www/streaming` | 媒体根目录 |
| `GOAPI_REDIS` | `redis://127.0.0.1:6379/0` | 队列；连不上降级为内存队列 |
| `GOAPI_QUEUE` | `nova:transcode:jobs` | 队列 key |
| `GOAPI_JWT_SECRET` | **（无默认）** | 缺失时随机生成，重启后会话失效 |
| `GOAPI_ADMIN_USER` | `admin` | 首次启动建号用 |
| `GOAPI_ADMIN_PASS` | **（无默认）** | 缺失时拒绝建号并报错 |
| `GOAPI_FFMPEG` / `GOAPI_FFPROBE` | `ffmpeg` / `ffprobe` | 二进制路径 |
| `GOAPI_WORKERS` | `1` | 转码并发数 |

> **安全提示**：`GOAPI_JWT_SECRET` 与 `GOAPI_ADMIN_PASS` 没有硬编码默认值。
> 前者缺失会随机生成（重启使所有登录失效），后者缺失会拒绝创建管理员。
> 这是刻意的：宁可启动失败，也不用一个人人皆知的弱口令。

## 构建与运行

```bash
cd goapi

# 本机
go build -o bin/nova-goapi ./cmd/api
./bin/nova-goapi

# 交叉编译到 Linux
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
  go build -trimpath -ldflags "-s -w" -o bin/nova-goapi-linux ./cmd/api
```

前端产物在 `internal/web/dist/`，通过 `//go:embed` 打进二进制，**改完前端必须重新编译**。

## 测试

```bash
cd goapi
go vet ./...
go test ./...
```

覆盖：排序键、meta 缓存淘汰与并发、后台分页独立性、slug 唯一性、HLS 残留清理、配置安全默认值、版本注入、i18n trim。

## 部署

systemd 单元（`/etc/systemd/system/nova-goapi.service`）：

```ini
[Unit]
Description=NOVA Go API
After=network.target redis-server.service

[Service]
Environment=GOAPI_ADDR=127.0.0.1:8082
Environment=GOAPI_ENV=production
Environment=GOAPI_DB=/var/www/streaming/data/nova.db
Environment=GOAPI_MEDIA_ROOT=/var/www/streaming
Environment=GOAPI_REDIS=redis://127.0.0.1:6379/0
Environment=GOAPI_JWT_SECRET=<强随机值>
Environment=GOAPI_ADMIN_USER=admin
Environment=GOAPI_ADMIN_PASS=<强密码>
ExecStart=/usr/local/bin/nova-goapi
Restart=always

[Install]
WantedBy=multi-user.target
```

更新：

```bash
systemctl stop nova-goapi
cp nova-goapi-linux /usr/local/bin/nova-goapi.new
chmod 755 /usr/local/bin/nova-goapi.new
mv -f /usr/local/bin/nova-goapi.new /usr/local/bin/nova-goapi
systemctl start nova-goapi
```

> 直接 `cp` 覆盖正在运行的可执行文件会报 `ETXTBSY`，必须先停服务或用上面的 rename 方式。

nginx 只需把全部请求反代给 Go：

```nginx
location / {
    proxy_pass http://127.0.0.1:8082;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## 路由

前端是 **hash 路由**，服务端只做 SPA 回落：

| URL | 说明 |
|---|---|
| `/` | 首页（hero + 海报网格） |
| `/#/info/s/<slug>`、`/#/info/v/<slug>` | 详情页 |
| `/#/watch/s/<slug>`、`/#/watch/v/<slug>` | 播放页 |
| `/#/list`、`/#/search`、`/#/favorites`、`/#/history`、`/#/settings` | 列表/搜索/收藏/历史/设置 |
| `/admin/` | 管理后台 |

旧 PHP 链接（`/watch/v/x`、`/info/s/x`、`/guide`、`/v2/*`）由 nginx 301 到对应的 hash 路由，历史收藏不会失效。

接口前缀 `/api`：`/health`、`/home`、`/list`、`/search`、`/info/:kind/:slug`、`/watch/:kind/:slug`，后台在 `/api/admin/*`（需 JWT）。

## 缓存策略

- **HTML** → `no-store`，永远拿最新壳
- **带 `?v=` 的资源** → 长缓存 `immutable`
- **无版本号的资源** → `no-cache`，每次回源校验
- **图片** → URL 自动带文件 mtime 版本号，换图后缓存自动失效

## 多语言

9 种：`zh` / `en` / `ja` / `ko` / `es` / `fr` / `de` / `ru` / `fil`。

- UI 文案：`internal/web/dist/i18n/*.json`，共 463 个键
- 内容标题/简介：数据库 `*_i18n` JSON 列
- 播放器界面：`assets/art-i18n.js`
- 字典加载优先用服务端注入的 `window.__NOVA_ASSET`，**不要用站点根 `/i18n/`**（那是旧 PHP 站目录）

## 许可

私有项目。
