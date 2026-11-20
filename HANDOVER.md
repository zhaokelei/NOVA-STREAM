# NOVA STREAM — 交接文档

> 面向接手开发者的完整说明。项目已从 PHP 完全迁移到 Go，**仓库里只有 Go 代码**。

---

## 一、项目是什么

`tv.5t.pw`：自托管影视流媒体站。用户上传 MP4 → 队列转码 HLS → 前台浏览/详情/播放。

单机部署，Go 一个二进制同时提供 API、前端 SPA 和管理后台。

---

## 二、技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 后端 | Go 1.24 + Gin + GORM | 单二进制 |
| 数据库 | SQLite (WAL) | `data/nova.db`，单文件 |
| 前端 | 原生 JS SPA | hash 路由，**无构建步骤** |
| 播放器 | ArtPlayer 5.4.0 + hls.js | 自托管，零 CDN |
| 转码 | ffmpeg `-c copy` | 不重编码，CPU 占用极低 |
| 队列 | Redis | 连不上降级内存队列 |
| 部署 | systemd + nginx 反代 | nginx 只做反代 |

---

## 三、目录结构

```
goapi/
  cmd/api/main.go                入口
  internal/
    app/app.go                   依赖装配、路由注册
    config/config.go             环境变量
    module/
      video/                     ★ 核心：卡片/详情/播放清单 + 后台 CRUD
        service.go               组装前端要的形状（多语言回退、hero、related）
        repository.go            查询
        write.go                 写操作
        handler.go               HTTP 层
      upload/service.go          分片上传：init → chunk → complete
      transcode/
        pipeline.go              ffmpeg probe / 切片 / 封面
        worker.go                队列消费循环
      tmdb/client.go             TMDB 抓取与缓存
      i18n/                      翻译（含 AI 补全）
      admin/metrics.go           服务器指标（/proc 采样）
      site/ user/ subtitle/
    platform/
      asset/asset.go             媒体路径解析 + 图片 mtime 版本号
      database/database.go       SQLite 连接
      httpx/                     统一响应、错误、中间件
      queue/queue.go             Redis 队列
    web/
      web.go                     embed 静态资源 + SPA 回落 + 版本注入
      dist/                      ★ 前端产物（改完必须重新编译）
        index.html
        gray.js                  SPA 主逻辑（1400+ 行）
        assets/player.js         播放内核（1900+ 行）
        assets/v2.css            样式
        assets/artplayer-5.4.0.min.js
        assets/hls.light.min.js
        assets/art-i18n.js       播放器 9 语言
        i18n/*.json              463 个键 × 9 语言
        admin/                   管理后台
```

---

## 四、前端架构

### 4.1 路由

**hash 路由**，服务端只做 SPA 回落（`web.go` 的 `NoRoute`）。

| hash | 页面 |
|---|---|
| `#/` | 首页（hero 轮播 + 海报网格） |
| `#/info/s/<slug>`、`#/info/v/<slug>` | 详情 |
| `#/watch/s/<slug>`、`#/watch/v/<slug>` | 播放 |
| `#/list`、`#/search` | 列表 / 搜索 |
| `#/favorites`、`#/history`、`#/settings` | 收藏 / 历史 / 设置 |

旧 PHP 链接由 nginx 301 到对应 hash 路由。

### 4.2 资源路径

**统一用 `window.__NOVA_ASSET`**（当前 `/go`），不要硬编码 `/assets/`。

这个坑踩过两次：`player.js` 曾用 `window.nv.base`，而注入值是空串，结果拼出 `/assets/artplayer-5.4.0.min.js` —— 那是 PHP 站目录，PHP 下线后播放器直接 404 起不来。

### 4.3 缓存与版本号

`web.go` 的 `setCacheHeaders`：

- HTML → `no-store`
- 带 `?v=` → `immutable` 长缓存
- 无版本号 → `no-cache`

**改完 `gray.js` / `v2.css` / `player.js` 必须 bump `index.html` 里的 `?v=`**，否则浏览器一直用旧文件。这个坑也踩过两次，第二次白验证两轮才发现。

`player.js` 例外：它由 `gray.js` 用 `?t=Date.now()` 加载，不用手动 bump。

---

## 五、关键实现逻辑

### 5.1 多语言回退

`video/service.go` 的 `localized()`：

```
有 *_i18n JSON 列 → 按当前语言取 → 取不到用 en → 有翻译表就绝不回退到 native
无翻译表 → 非 en 用 native，en 用 title_en
```

题材 / 语言 / 国家名在前端渲染层翻译（`gray.js` 的 `genreName` / `langName` / `countryName`），因为库里可能存的是英文 TMDB 名，也可能是手工录入的中文。

### 5.2 时长显示

`gray.js` 的 `durationLabel(min)`：≥60 分显示「1 小时 46 分」，整点显示「2 小时」，否则「46 分」。三种键 `dur.hm` / `dur.h` / `dur.m`，9 语言各自语序不同。

### 5.3 播放器（player.js）

- 自动吸顶：滚到页面别处时画面缩到右下角继续播
- 断点续播：`localStorage` 记位置，`video:loadedmetadata` 后 seek
- HLS 失败自动回落 MP4
- 手机端设置用原生 `<select>` 下拉框（不是 ArtPlayer 的黑色面板）

**ArtPlayer 三个结构性陷阱**（详见代码注释）：

1. document 级焦点判定会关掉一切外部按钮打开的面板 → 必须 `stopPropagation`
2. setting 面板是「容器 + 多个子面板」，不能搬单个 panel
3. 容器搬到 `<body>` 后，`.art-video-player .art-settings ...` 选择器全部失效，需在 `.nova-sheet` 下补齐基础规则

### 5.4 转码流水线

```
上传分片 → 合并到 .tmp → 建库(draft) → rename 到正式路径 → 投递队列
  → probe → SliceHLS(先清空输出目录) → 抓封面 → 回写 duration/res → published
```

上传是**先建库成功再 rename**，任何一步失败都回滚，不留孤儿文件。

### 5.5 上传 slug 规则

- `slugify`：只保留字母数字短横线；**没有字母时退化成 `video-<随机8位>`**（中文名会只剩数字）
- `uniqueSlug`：冲突时加随机后缀（不用时间戳 —— Windows 时钟精度 15ms，并发会撞）

---

## 六、环境变量

见 `README.md`。重点：

- `GOAPI_JWT_SECRET` **无默认值**，缺失时随机生成（重启使会话失效）
- `GOAPI_ADMIN_PASS` **无默认值**，缺失时拒绝建号并报错

这是刻意的：宁可启动失败，也不用弱口令。

---

## 七、测试

```bash
cd goapi
go vet ./...
go test ./...
```

6 个包有测试：`config` / `i18n` / `transcode` / `upload` / `video` / `web`。

覆盖：排序键、meta 缓存淘汰与并发、后台分页独立性、slug 唯一性、HLS 残留清理、配置安全默认值、版本注入、i18n trim。

> 本机若无 gcc 则跑不了 `-race`。并发正确性靠确定性测试覆盖（64 goroutine 同时首次访问 + 读写混跑）。

---

## 八、部署

见 `README.md`。要点：

- **不要 `cp` 覆盖正在运行的二进制**（`ETXTBSY`），用「停服务 → cp 到 .new → rename → 启动」
- 前端改完必须重新编译，因为 `dist/` 是 `//go:embed` 打进二进制的
- 更新前先备份旧二进制，方便回滚

---

## 九、已知问题与注意事项

### 9.1 版本号

前端从 `window.__NOVA_VERSION` 读（服务端注入 `httpx.Version`）。**不要在前端硬编码**，改 `httpx/response.go` 一处即可。

### 9.2 图片缓存

海报 URL 自动带文件 mtime 版本号（`asset.go` 的 `stamp`），换图后浏览器自动失效。只对图片扩展名生效，视频分片不受影响。

### 9.3 数据库

- `videos.series_id` 是 `ON DELETE CASCADE`，但 `DeleteSeries` 会先解绑再删，并断言「无残留分集」才继续 —— 防止级联误删整部剧
- `subtitles` 也是 CASCADE（有意：删视频连带删字幕记录，文件保留）

### 9.4 队列

`worker.loop` 区分「队列空」和「真实错误」：空则继续，真错误记日志并退避 2 秒。**不要改成无条件 continue**，否则 Redis 挂掉时会满速空转、CPU 打满且无日志。

### 9.5 未做的事

- `slugify` 对中文名不友好（只能退化成随机串），要做得更好需要引入拼音转写
- 转码失败不会自动重试，需要后台手动重试

---

## 十、历史

本项目原本是 PHP 8.2 无框架实现 + 一个 Laravel 只读灰度后端。2026-11-20 完成迁移：

- PHP 原版与 Laravel 全部删除（备份在服务器 `/var/backups/nova/`）
- nginx 从「三套并存」改为「全部反代给 Go」
- 旧 URL 加 301 重定向到 hash 路由
- 仓库里的 PHP 代码同步删除，只保留 `goapi/`
