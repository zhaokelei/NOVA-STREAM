# NOVA STREAM · 交接文档（面向接手的 AI / 工程师）

> 最后更新：2026-11-19 09:30 (CST)
> 编写背景：Go 版后端 + 灰度前端上线后，进入与参考站 OuonnkiTV 的逐项对齐阶段。本文件是**唯一权威的现状说明**，接手前请完整读一遍再动手。

---

## 1. 项目背景

NOVA STREAM 是一个自托管影视站。历史上是 PHP 单体（`web/` 目录，线上 `/v2/*` 与 `/admin`），后来重写为 **Go 后端 + 内嵌前端**（线上 `/go/*`，域名根路径 `https://tv.5t.pw/` 已切到 Go 版）。

- 站点：https://tv.5t.pw/
- Go 版入口：`https://tv.5t.pw/`（根路径，nginx `location = /` 反代到 8082）
- 旧 PHP 版：仍保留在 `https://tv.5t.pw/v2/*`（灰度对照用，**不要动**）
- 内容形式：自有媒体库（SQLite + 转码产物 HLS），元数据来自 TMDB 刮削
- 参考站：https://tv.ouonnki.com/（源码 https://github.com/ouonnki/OuonnkiTV，前端为 React + Vite + shadcn）。
  **注意**：OuonnkiTV 是"聚合播放器"（对接 MacCMS 采集源，自己没内容）；我们是"自有媒体库"。两者**只对齐 UI/交互，不对齐数据模型**。

## 2. 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Go 1.2x、gin、gorm、SQLite（`data/nova.db`）、redis 队列（转码任务） |
| 前端 | **手写 JS**（`gray/frontend/gray.js`，无框架、无构建）+ 静态壳 `dist/index.html`（从 /v2 抓取的 shadcn HTML 快照）+ Tailwind 生成的 `assets/v2.css` |
| 播放器 | ArtPlayer 5.x + hls.js，配置在 `dist/assets/player.js` |
| 后台 | `dist/admin/admin.js`（原生 JS） |
| 部署 | 单二进制（前端 `go:embed` 打进去），systemd 托管 `nova-goapi.service`，nginx 反代 |
| 图标 | 内联 SVG（**未**引入 phosphor/lucide，详见「未完成」） |

## 3. 目录结构

```
server_deploy/
├─ deploy_go.py              # 部署脚本（交叉编译 + scp + systemctl restart）
├─ sshkit.py                 # SSH 封装（密码走 SSH_PASS 环境变量）
├─ remote.py                 # 在服务器跑任意 shell（本次调试用的临时工具）
├─ _shot_url.js              # Playwright 截图/EVAL 工具（本地验证用）
├─ _shots/                   # 截图产物
├─ web/                      # ← git 仓库根在这（git@github.com:zhaokelei/NOVA-STREAM）
│   ├─ HANDOVER.md           # 历次改动流水账（很长的历史记录，可查旧决策）
│   └─ COMPARE-ouonnki.md    # 与参考站的差异清单（进度看这个）
├─ ref_ouonnki/              # ← 参考站源码（已 pnpm install，可 pnpm dev 跑 :3000）
└─ gray/                     # ← Go 版全部代码（**不在 git 仓库内**，见「已知问题 1」）
    ├─ frontend/gray.js      # 前端源码（唯一手写源，改这个）
    └─ goapi/
        ├─ cmd/api/main.go   # 入口
        ├─ internal/
        │   ├─ app/app.go    # 装配（唯一知道有哪些模块的地方）
        │   ├─ config/       # 环境变量
        │   ├─ module/{video,tmdb,upload,transcode,subtitle,site,user,i18n,admin}/
        │   ├─ platform/{httpx,database,queue,asset}/
        │   └─ web/          # go:embed 的静态资源
        │       └─ dist/
        │           ├─ index.html        # 静态壳（改完必须 bump 资源版本号）
        │           ├─ gray.js           # ← 由 frontend/gray.js 拷贝而来
        │           └─ assets/{v2.css, player.js, admin/admin.js}
        └─ bin/nova-goapi-linux  # 交叉编译产物
```

## 4. 环境依赖

**本地（Windows + Git Bash）**
- Go：`C:\Users\Administrator\tools\go`（`export PATH="/c/Users/Administrator/tools/go/bin:$PATH"`）
- GOPATH/GOCACHE：`/c/Users/Administrator/tools/gopath`、`/c/Users/Administrator/tools/gocache`
- Node 22（截图工具、参考站 dev）
- 参考站：`npx pnpm@10.15.1`（npm registry 已设 npmmirror）

**服务器（130.94.53.180，CentOS + 宝塔）**
- nginx 1.2x（配置 `/www/server/panel/vhost/nginx/tv.5t.pw.conf`）
- systemd 服务 `nova-goapi.service`
- ffmpeg（转码）、redis（队列）
- 运行目录 `/var/www/streaming`，DB `/var/www/streaming/data/nova.db`

## 5. 启动与测试命令

**后端编译（Windows 交叉编译）**
```bash
cd server_deploy/gray/goapi
export PATH="/c/Users/Administrator/tools/go/bin:$PATH"
GOPROXY=https://goproxy.cn,direct \
GOPATH=/c/Users/Administrator/tools/gopath \
GOCACHE=/c/Users/Administrator/tools/gocache \
GOFLAGS=-mod=mod CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
go build -trimpath -ldflags "-s -w" -o bin/nova-goapi-linux ./cmd/api
```

**测试**
```bash
cd server_deploy/gray/goapi
export PATH="/c/Users/Administrator/tools/go/bin:$PATH"
GOPROXY=https://goproxy.cn,direct GOPATH=... GOCACHE=... GOFLAGS=-mod=mod \
go vet ./...       # 当前：无告警
go test ./...      # 当前：全部 "no test files"（项目没有单元测试，见「测试结果」）
```

**部署**
```bash
cd server_deploy
SSH_PASS='<见 HANDOVER-SECRET.md>' python deploy_go.py --local   # 用本地已编译产物
SSH_PASS='<见 HANDOVER-SECRET.md>' python deploy_go.py          # 编译 + 部署一条龙
```

**前端改动标准流程（务必按顺序）**
1. 改 `gray/frontend/gray.js`
2. `cp gray/frontend/gray.js gray/goapi/internal/web/dist/gray.js`
3. 在 `dist/index.html` 里 **bump 版本号**：`gray.js?v=YYYYMMDDxx`、`v2.css?v=YYYYMMDDxx`
4. 编译 + 部署
5. 验证：`_shot_url.js` 截图 / `?novafloat=1` 调试面板 / curl 接口

**参考站本地跑**
```bash
cd server_deploy/ref_ouonnki
npx --yes pnpm@10.15.1 dev     # http://localhost:3000
```

**截图验证工具**
```bash
node _shot_url.js "https://tv.5t.pw/#/info/s/spartacus" out.png 1440 900
# 支持 WAIT/EVAL/EVAL_WAIT 环境变量注入 JS 并在页面里断言
```

## 6. 部署说明

- 二进制落到 `/usr/local/bin/nova-goapi`，systemd 重启
- 前端全部 `go:embed`（`internal/web/dist`），**改前端必须重新编译二进制**
- nginx：`location = /` 与 `^~ /go/` 反代到 `127.0.0.1:8082`
- 媒体：`/posters/`、HLS（`.m3u8`/`.ts`）由 nginx 直接发（带 anti-leech `valid_referers`）
- 回滚：`git -C server_deploy/web log` 查 HANDOVER 记录；二进制无备份，回滚需重新编译旧 commit 的 gray（注意 gray 不在 git，见「已知问题 1」）

## 7. 已完成功能

**前台（灰度前端 `/`）**
- 顶部导航 + 桌面侧栏 + 移动端抽屉（`.v2-drawer.is-open`，跳转后自动收起）
- 首页：hero 大图 + 卡片网格（`/api/home`）
- 搜索 / 收藏夹 / 观看记录 / 列表页
- 详情页：hero + 概览/分集/演员表 tabs + **基础信息 / 剧集补充信息**（TMDB）
- 播放页：ArtPlayer + HLS + 多语言字幕 + 画中画按钮 + **滚走自动吸顶/画中画**
- 设置页（单页：外观/语言/本机数据/关于）
- 9 语言 i18n（`/i18n/*.json`，go:embed）
- 首屏加载动画、路由切换过渡、回到顶部按钮、骨架屏（首页/列表/搜索）

**后台（`/admin`）**
- 总览（4 圆环 + CPU/内存/网络/上传量图表）、上传（分片/拖拽/字幕）、视频管理（批量/行内编辑/翻译）、剧集管理（分集拖拽排序）、设置（站点/TMDB/OMDb/AI/改密码）

**后端**
- 视频/剧集 CRUD、TMDB 刮削（search/preview/apply）、转码队列（ffmpeg → HLS）、字幕管理、上传分片、i18n、站点配置、JWT 用户

## 8. 本次改动（2026-11-19）

| # | 改动 | 位置 | 说明 |
|---|---|---|---|
| 1 | 移动端抽屉跳转后不收起 | `gray/frontend/gray.js` `closeNavOverlays()` | 抽屉靠 `.v2-drawer.is-open` 控制 display，跳转只改 hash 没人摘 class → 遮挡目标页。现在点击 + `route()` 都调用。实测 `afterClick=closed` |
| 2 | 页面切换过渡动画 | 同上 `playPageTransition()` + `v2.css` `@keyframes v2-page-in` | 对齐参考站 `AnimatedOutlet`/`pageVariants`：opacity 0→1、y 8→0、blur 4→0、300ms `cubic-bezier(.25,.46,.45,.94)` |
| 3 | 回到顶部按钮 | 同上 `setupBackToTop()` + `#v2-backtop` | 对齐 `BackToTopButton`：>400px 淡入 + 上移 8px，ChevronUp，平滑滚顶，active 缩放 .94 |
| 4 | 首屏加载动画 | `dist/index.html` `#v2-splash` + `setupSplash()` | 对齐 `LoadingFallback`：Logo + 站名 + `progress-indeterminate` 1.5s 无限进度条；第一份**真实数据**渲染完才收起（骨架屏不触发），8 秒兜底 |
| 5 | 骨架屏 | `renderSkeleton()` / `skeletonGrid()` + `.v2-skeleton` | 对齐 `ui/skeleton.tsx`（`animate-pulse`）；已接首页/列表/搜索 |
| 6 | 详情页基础信息 / 剧集补充信息 | 前端 `renderInfo()`；后端 `tmdb/client.go`、`video/service.go`、`app/app.go` | 12 字段对齐参考站；数据来自 TMDB（详见第 9 节） |
| 7 | `t()` 兜底失效 | `t(key, vars, dflt)` | 原第二参数被当插值对象，新键渲染成 `v2.basicInfo` 原样 key；现在字符串参数走兜底 |
| 8 | 播放浮窗 → 吸顶 | `player.js` `setupAutoFloat()` | 手机（≤640px）滚过 120px 吸顶整宽；桌面滚走用系统画中画（`requestPictureInPicture`）。详见第 9 节 |
| 9 | 播放器设置面板被裁 | `player.js` `fitSettingPanel()` + `v2.css` | 手机端 6 项设置撑出 187px 播放器；改为打开时给播放器加 `.nova-panel-open` 让它 `overflow: visible`，面板按原高度溢出显示 |
| 10 | Nginx 缓存禁用 | 见第 15 节 | 根路径 + `/go/*` 全部 no-cache/no-store |
| 11 | `api()` 加 `cache: 'no-store'` | `gray.js` `api()` | 接口响应被浏览器缓存后，后端新增字段永远看不到，排查时会误判成后端没返回 |
| 12 | TMDB meta 服务端加固 | `video/service.go` `loadMeta()` | 8 秒超时 × 2 次重试 + 10 分钟进程内缓存（国内直连 TMDB 抖动明显） |

## 9. 关键实现逻辑

### 9.1 播放器「自动吸顶 / 画中画」（`dist/assets/player.js`）

**手机（`max-width: 640px`）**
- 判据只有一条：`max(window.pageYOffset, #v2-scroll.scrollTop)`，`> 120px` 且正在播放 → 吸顶；`<= 60px` → 恢复；200ms 防抖
- 吸顶 = 给 `.art-video-player` **整段覆盖 `style` 属性**（`setAttribute("style", css)`，全部 `!important`）：`position:fixed; top:8px; left:8px; right:8px; width:auto; height:计算值`
- 退出时把原始 `style` 原样还原（`floatState.savedCss`）
- **必须知道的两个坑**：
  1. ArtPlayer 在窗口 resize（手机滚动时地址栏收起）会重写播放器 style，把 fixed 顶掉 → 用 `MutationObserver` 守 `style` 属性，`position !== fixed` 就补回
  2. 若用「播放器自身可见比例」判定，吸顶后元素永远在视口内 → 反复 enter/exit 闪烁 → 改用滚动位置判定，彻底绕开
- 开关：播放器设置菜单「自动吸顶 / Auto dock」，值存 `localStorage['nova:auto-float']`（`0` 关闭）

**桌面**
- 滚过 120px → `video.requestPictureInPicture()`；回到 ≤60px → `document.exitPictureInPicture()`
- **Chrome 限制**：`requestPictureInPicture` 需要 transient user activation（约 5 秒），滚动不算。第一次常能成功（沾着点播放的手势余温），之后会被拒 → 已加补偿：被拒后监听下一次 `pointerdown`/`keydown`，播放器仍在视口外就补调一次
- `pipBlocked` 防重试风暴；用户手动关画中画也置位，回到视口才复位

### 9.2 详情页 TMDB 字段链路

```
GET /api/info/:kind/:slug
  → video.Service.Detail()
      → 库里取 series/video（含 tmdb_id）
      → loadMeta(ctx, tmdbKind, tmdbID)   ← 10 分钟进程内缓存
          → TMDBClient.FetchDetail()       ← video 包自定义接口，避免 video↔tmdb 包循环依赖
              → app.tmdbDetailAdapter → tmdb.Service.Preview()  ← 每次调用前从 settings 刷 token
                  → tmdb.Client.GetDetail() → TMDB /tv|/movie/{id}
```

**为什么这么绕**：`tmdb` 包 import 了 `video`（视频仓库），反向 import 会成环，所以 video 里定义自己的 `MetaInfo` + `TMDBClient` 接口，由 `app` 层适配。**不要**试图让 video 直接 import tmdb。

**必须走 `tmdb.Service` 而不是裸 `tmdb.Client`**：token 存在 settings 表里，`service.ensureToken()` 每次调用前刷新；裸 client 的 token 一直是空串，`Configured()` 会返回 false，表现为 meta 永远 null（踩过）。

**前端**：`renderInfo()` 若 `!d.meta`，1.5 秒后自动补拉一次（`renderInfo.__metaRetry` 防重入），拿到就重渲染 —— 因为首次 TMDB 请求要 2-6 秒，接口会先返回库里数据。

### 9.3 静态壳与路由

- `dist/index.html` 是从 `/v2` 抓下来的 shadcn HTML 快照，导航/侧栏/抽屉是**死 HTML**，交互全靠 `gray.js` 接管
- 路由是 hash：`#/`、`#/search`、`#/list`、`#/favorites`、`#/history`、`#/settings`、`#/info/:k/:slug`、`#/watch/:k/:slug`
- `hookNav()` 把静态壳里的 `/v2/*` 链接改写成 `#/*` 并拦截点击
- 视图容器 `#gray-view`，滚动容器 `#v2-scroll`

## 10. 接口与数据约定

**公开接口（`/api`，Go 版挂 `/go/api`）**

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/home?lang=` | 首页（hero + 分组卡片） |
| GET | `/api/list?type=&sort=&lang=` | 列表 |
| GET | `/api/search?q=&lang=` | 搜索 |
| GET | `/api/info/:kind/:slug?lang=` | 详情（含 `meta`、`episodes`、`cast`、`related`） |
| GET | `/api/watch/:kind/:slug?ep=N&lang=` | 播放清单（HLS 地址 + 字幕轨） |
| GET | `/api/config` | 站点配置 |

- `:kind` ∈ `series` | `video`
- 所有接口统一包一层：`{ ok, data, error }`，前端 `api()` 取 `json.data`
- 语言参数 `lang`（zh/en/ja/ko/es/fr/de/ru/fil），决定标题/简介取哪个 i18n 字段

**详情返回的关键字段**
```jsonc
{
  "kind": "series", "isSeries": true, "slug": "spartacus",
  "title": "...", "overview": "...", "poster": "/posters/...", "backdrop": "...",
  "year": 2010, "rating": "8.0", "genres": ["Drama"], "res": "1024×576",
  "cast": [...], "episodes": [{"n":1,"title":"...","thumb":"...","minutes":56}],
  "related": [...],
  "meta": {                        // ← TMDB，无 tmdb_id / 未配 token 时为 null
    "first_air_date": "2010-01-22", "last_air_date": "2013-04-12",
    "vote_count": 3122, "popularity": 52.83,
    "original_language": "en", "origin_country": ["US"],
    "seasons": 3, "episodes_total": 33, "in_production": false,
    "adult": false, "type": "Scripted", "status": "Ended",
    "next_air_date": "", "next_air_label": ""
  }
}
```

**数据库关键表**
- `series`（剧集）/ `videos`（影片或分集）：`slug`、`tmdb_id`、`tmdb_type`、`title_i18n`、`overview_i18n`、`poster`、`backdrop`/`poster_wide`、`year`、`rating`、`genres`、`cast_json`、`episode_no`、`width/height`、`duration`
- `settings(k, v)`：`tmdb_token`、站点标题、主题等
- `jobs`：转码任务队列

## 11. 已知问题

1. **`server_deploy/gray/` 不在 git 仓库内**（仓库根是 `server_deploy/web`）。前端/后端源码改动只随 rsync 部署，**没有版本记录**。建议尽快把 gray 纳入版本管理或单独建仓。
2. **详情页 TMDB 字段（meta）前端暂未渲染** —— 这是**当前最需要接手处理的未解问题**，接口层已完全就绪：
   - 已验证：`curl 'https://tv.5t.pw/go/api/info/series/spartacus?lang=zh'` 稳定返回 `meta`（`vote_count=3122 / seasons=3 / origin_country=["US"]` 等 14 个字段），连续 3 次成功
   - 已验证：在页面内 `fetch()` 同一 URL 也返回 `keys=15`（含 meta）
   - 但 `renderInfo(d)` 收到的 `d` 只有 14 个键、没有 `meta` —— **同一页面、同一 URL，`api()` 拿到的响应却和直接 `fetch()` 不同**，原因未查明
   - 已排除：变量遮蔽、浏览器 HTTP 缓存（`api()` 已加 `cache: 'no-store'`）、服务端未返回（已加 8 秒 ×2 次重试 + 10 分钟缓存）、路由分支错误
   - 建议排查方向：拦 `api()` 里的 `fetch` 看真实 response body；对比 `api()` 与裸 `fetch()` 的**请求头差异**（`Accept: application/json`）；或干脆把 meta 拆成独立接口 `/api/meta/:kind/:slug` 让前端单独拉，绕开这条链路
   - 影响：详情页「基础信息」只显示 发布日期/剧集形式/画质 三项，首播日期、评分人数、热度、原始语言、原产国家、成人内容、季数、集数、制作中、下一待播集都不显示
3. **PC 画中画第二次需点击**：Chrome 手势限制，滚动触发会被 `NotAllowedError` 拒。已做「下一次点击自动补调」。
4. **iOS 全屏走原生播放器**：iOS Safari 不支持 `screen.orientation.lock`，DOM 全屏锁不了横屏，所以 iOS 上全屏按钮改调 `video.webkitEnterFullscreen()`（系统自动横屏），代价是丢自定义控制条。
5. **设置面板在手机上是溢出显示**：播放器只有 187px 高、6 个设置项要 228px，面板会溢出到播放器上方覆盖页面内容（临时菜单，点外部关闭）。彻底解决需要把面板 DOM 移到 body 下。
6. **无自动化测试**：见「测试结果」。
7. **`/` 的 no-store 会被宝塔面板覆盖**：宝塔若重新生成 vhost 配置，`location = /` 里的 `expires -1` / `add_header` 可能丢失，需要复查（第 15 节有验证命令）。

## 12. 未完成事项（按优先级）

| # | 事项 | 参考站对应 | 备注 |
|---|---|---|---|
| 1 | 设置页拆 5 个子页 | `/settings/{source,playback,system,personal,about}` | 我们现在是单页合并 |
| 2 | 图标体系统一 | `@phosphor-icons/react` + `lucide-react` | 现在是零散内联 SVG，尺寸/线宽不统一 |
| 3 | 选集抽屉 + 手势增强 | `PlayerEpisodePanel.tsx` | ArtPlayer `gesture: true` 已开（双击快进/长按倍速），抽屉式选集未做；**多源切换明确不做** |
| 4 | 空状态组件 | 「暂无视频源 / 添加视频源」卡片 | 现在空数据是白屏 |
| 5 | 更新提示弹窗 | `UpdateModal.tsx` + changelog | 版本更新说明 |
| 6 | 继续观看卡片 | `ContinueWatching.tsx` | 首页有 hero + 网格，没做「继续观看」横滑 |
| 7 | 骨架屏接入剩余视图 | — | 详情页/播放页还没接 |
| 8 | 单元测试 | — | 见第 14 节 |

进度跟踪看 `web/COMPARE-ouonnki.md`。

## 13. 注意事项（踩过的坑，别再踩）

1. **改前端必须 bump 版本号**（`index.html` 里 `gray.js?v=` / `v2.css?v=`），否则浏览器拿旧文件。虽然 nginx 现在已禁缓存，但 shell 缓存/CDN 仍可能命中。
2. **不要把 `gray/frontend/gray.js` 和 `dist/gray.js` 搞混**：前者是源码，后者是部署用的副本，改完必须 `cp`。
3. **`new Function(js)` 只能查语法，查不出未定义变量**。本次 `enterPip` 定义没插进去但语法通过，运行时 ReferenceError 把吸顶一起搞挂了。改完用 `grep 'var enterPip'` 之类确认定义在。
4. **区间替换（slice by index）很危险**：曾把同位置刚插入的 `applyShellI18n`/`setupScrollHide`/`VERSION` 一起覆盖掉，导致首页永远「加载中」+ 链接跳 `/v2`。改大段代码优先用 `replace(唯一锚点, ...)`，并 `assert anchor in s`。
5. **`t(key, '文案')` 的第二个参数**现在兼作兜底，但历史上被当插值对象。新增 i18n key 最好直接写进 `i18n/*.json`。
6. **手机端判定一律用滚动位置，不要用元素可见比例**（见 9.1 坑 2）。
7. **ArtPlayer 会重写 style**（见 9.1 坑 1），任何给播放器改布局的方案都要考虑自愈。
8. **`^~ /go/` 是 proxy_pass**，nginx 的正则 location（`\.js$`）管不到它，缓存头必须在 `^~ /go/` 块里加。
9. **TMDB 必须走 `tmdb.Service`**，不要直接注入 `tmdb.Client`（token 是空的）。
10. **不要动 `/v2/*`**（旧 PHP 版灰度对照）。

## 14. 测试结果（2026-11-19 09:30 执行）

**Go 静态检查**
```
$ go vet ./...
（无输出，0 告警）
```

**Go 单元测试**
```
$ go test ./...
?   .../cmd/api                     [no test files]
?   .../internal/app                [no test files]
?   .../internal/config             [no test files]
?   .../internal/module/admin       [no test files]
?   .../internal/module/i18n        [no test files]
?   .../internal/module/site        [no test files]
?   .../internal/module/subtitle    [no test files]
?   .../internal/module/tmdb        [no test files]
?   .../internal/module/transcode   [no test files]
?   .../internal/module/upload      [no test files]
?   .../internal/module/user        [no test files]
?   .../internal/module/video       [no test files]
?   .../internal/platform/{asset,database,httpx,queue}  [no test files]
?   .../internal/web                [no test files]
```
**结论**：项目**没有任何单元测试文件**，`go test` 全部返回 `no test files`，无失败项。这是既存状态，不是本次改动引入。

**接口冒烟测试（线上，全部通过）**

| 路径 | 结果 |
|---|---|
| `/` | 200 / 32520B |
| `/go/api/health` | 200 / 52B |
| `/go/api/home?lang=zh` | 200 / 4989B |
| `/go/api/list?type=&sort=latest&lang=zh` | 200 / 1410B |
| `/go/api/search?q=spartacus&lang=zh` | 200 / 587B |
| `/go/api/info/series/spartacus?lang=zh` | 200 / 12329B（含 meta） |
| `/go/api/watch/series/spartacus?ep=1&lang=zh` | 200 / 13755B |
| `/go/assets/gray.js` | 200 / 39783B |
| `/go/assets/v2.css` | 200 / 24953B |
| `/i18n/zh.json` | 200 / 13919B |

**前端行为验证（Playwright 注入 JS 断言）**

| 用例 | 断言 | 结果 |
|---|---|---|
| 移动端抽屉点菜单项 | `#v2-drawer` 的 `is-open` 被移除 | `afterClick=closed` ✅ |
| 路由切换 | `#gray-view` 带 `v2-page-in` | `anim=true` ✅ |
| 回到顶部 | 滚 900px 后按钮 `is-visible` | `visible=true` ✅ |
| 手机吸顶 | 390 视口滚动后 `position:fixed` / `rect=8,8 374×210` | ✅ |
| 吸顶恢复 | 滚回顶部 `position:relative` / `rect=29,113 332×187` | ✅ |
| 吸顶不闪烁 | 下拉 1200→1800，class 切换次数 | 1 次 ✅ |
| 桌面画中画 | 滚走后 `requestPictureInPicture` 调用计数 | 1 ✅ |
| 详情页 meta | `/api/info/...` 返回 `meta.vote_count=3122` | ✅ |
| 详情页渲染 | 页面出现「基础信息」区块 | ✅（仅 3 项，meta 字段未渲染 —— 见已知问题 2） |
| 详情 meta 接口 | `curl /api/info/...` 连续 3 次 | 均返回 meta ✅ |
| 回归：首页/列表/播放接口 | 200 | ✅ |

**未覆盖**：真实 iOS / Android 真机（只能在浏览器 device mode 验证）、转码/上传链路、后台批量操作。

## 15. Nginx 缓存处理情况

**目标**：改版后浏览器（尤其 iOS Safari、微信内置浏览器）不能再拿旧 HTML/CSS/JS。

**改动位置**：`/www/server/panel/vhost/nginx/tv.5t.pw.conf`

| 位置 | 改动 | 生效范围 |
|---|---|---|
| `location = /` | `expires -1;` + `add_header Cache-Control "no-cache, no-store, must-revalidate" always;` | 首页 HTML（缓存源头） |
| `location ^~ /go/` | `add_header Cache-Control "no-cache, must-revalidate" always;` | `/go/assets/*`（gray.js、v2.css、player.js）与全部 `/go/api/*` |
| `location ~* \.(css\|js)$`（新增，替换原 `\.(css\|js\|svg\|ico\|jpg…)$` 合并规则） | `expires -1;` + `add_header Cache-Control "no-cache, no-store, must-revalidate" always;` | 非 `/go/` 路径下的 css/js |
| `location ~* \.(svg\|ico\|jpg\|jpeg\|png\|webp\|woff2?)$` | 保持 `expires 7d` | 图片/字体（体积大、内容不变，保留缓存） |
| `location ~* \.m3u8$` | 保持 `expires -1` + `no-store`（原有） | HLS 播放列表 |
| `location ~* \.ts$` / `^/posters/` / `\.(mp4\|m4v\|webm)$` | 保持 `expires 7d`（原有） | 视频分片、海报 |

**为什么 `/go/` 要单独加**：`^~ /go/` 是 `proxy_pass` 到 Go，nginx 的正则 location（`\.js$`）**不会**命中它，缓存头只能在这个块里加。

**验证方式（服务器上执行）**
```bash
nginx -t && systemctl reload nginx
for u in / /go/assets/gray.js /go/assets/v2.css /go/api/home /posters/series-spartacus.jpg; do
  printf "%-32s " "$u"
  curl -s -k -m 12 -D - -o /dev/null "https://tv.5t.pw$u" | grep -i "cache-control" | tr -d '\r' | tr '\n' ' '
  echo
done
```

**验证结果（2026-11-19 09:30）**
```
/go/assets/gray.js             cache-control: no-cache, must-revalidate
/go/assets/v2.css              cache-control: no-cache, must-revalidate
/go/api/home                   cache-control: no-cache, must-revalidate
/                              cache-control: no-cache
                               cache-control: no-cache, no-store, must-revalidate
/posters/series-spartacus.jpg  expires: Thu, 26 Nov 2026 …  cache-control: max-age=604800  cache-control: public
```
✅ 前端资源与 API 全部禁用缓存；媒体文件保持 7 天缓存。

**注意**：宝塔面板若重新生成 vhost 配置，`location = /` 里那两行可能被覆盖，改完站点配置后请重跑上面的验证。

## 16. 服务器连接与部署信息

| 项 | 值 |
|---|---|
| 服务器 IP | `130.94.53.180` |
| SSH | `root` / 密码见 `HANDOVER-SECRET.md`（22 端口） |
| 站点域名 | `tv.5t.pw`（另有 `5t.pw` 别名） |
| nginx vhost | `/www/server/panel/vhost/nginx/tv.5t.pw.conf` |
| 服务 | `nova-goapi.service`（systemd，`systemctl {status,restart,logs} nova-goapi`） |
| 二进制 | `/usr/local/bin/nova-goapi` |
| 运行目录 | `/var/www/streaming` |
| 数据库 | `/var/www/streaming/data/nova.db`（SQLite） |
| 媒体目录 | `/var/www/streaming/media`（HLS = `/var/www/streaming/media/hls`，海报 = `/posters/`） |
| TMDB 缓存 | `/var/www/streaming/data/tmdb_cache` |
| 监听端口 | `8082`（仅本机，nginx 反代） |
| 环境变量文件 | `/etc/systemd/system/nova-goapi.service` 的 `Environment=` 段 |
| 部署脚本 | `server_deploy/deploy_go.py`（`SSH_PASS=<密码，见 HANDOVER-SECRET.md> python deploy_go.py [--local]`） |
| 远端命令 | `server_deploy/remote.py`（`echo '<cmd>' | SSH_PASS=<密码，见 HANDOVER-SECRET.md> python remote.py`） |
| 代码仓库 | `git@github.com:zhaokelei/NOVA-STREAM`（只含 `web/`，**不含 `gray/`**） |
| 参考站源码 | `server_deploy/ref_ouonnki/`（github.com/ouonnki/OuonnkiTV） |

> 本文件不含任何密码：连接凭据单独放在 `HANDOVER-SECRET.md`（已加入 `.gitignore`，不随仓库推送）。

---

## 附：接手第一小时建议动作

1. `cd server_deploy && SSH_PASS=... python remote.py` 跑一下 `systemctl status nova-goapi` 确认服务正常
2. `curl https://tv.5t.pw/go/api/health` 确认接口活着
3. 打开 `web/COMPARE-ouonnki.md` 看进度，挑第 12 节优先级最高的一项
4. 参考站 `cd ref_ouonnki && npx pnpm@10.15.1 dev` 起 :3000，对照截图
5. 改前端 → 记得 `cp` + bump 版本号 + 编译 + 部署 + 截图验证
6. **强烈建议**：第一件事是把 `gray/` 纳入 git，否则任何改动都没有回滚点
