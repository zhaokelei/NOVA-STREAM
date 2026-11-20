# NOVA STREAM 代码审核报告（Go 版 + 灰度前端）

> 审核时间：2026-11-19
> 审核范围：`server_deploy/gray/goapi/**`（全部 Go 源码，17 包 49 文件）、`gray/frontend/gray.js`、`gray/goapi/internal/web/dist/{index.html, gray.js, gray.css, assets/player.js, assets/v2.js, assets/v2.css, admin/*}`
> 未纳入：`web/`（旧 PHP 站，交接文档明确"不要动"）、`ref_ouonnki/`（参考站）
> 验证手段：`go build ./...`、`go vet ./...`、`go test ./...`、临时程序实测 SQL/JSON/路由行为（已删除）、线上 `curl` 取证

---

## 0. 结论摘要

编译通过、vet 干净、43 条路由全部正常注册。**但这个项目"没有自动化测试"这件事正在产生实际代价**：本次审核确认了 **5 个高危缺陷**，其中 3 个已在线上生效（不是理论风险），另外 2 个是"改一次就炸"的地雷。

最要紧的一条：**交接文档「已知问题 2」里那个"API 拿到了 meta 但前端看不见、原因未查明"的谜团，根因已经定位** —— 不是缓存、不是变量遮蔽，而是**前端探测到了 Laravel 后端**，见 BUG-01。

| 编号 | 严重度 | 问题 | 状态 |
|---|---|---|---|
| BUG-01 | **高危** | 前端 API 探测顺序把 `/lg/api`（Laravel）排在 `/go/api` 前面，导致拿到的是没有 meta 的旧后端 | 线上生效中 |
| BUG-02 | **高危** | `/go/admin`（无尾斜杠）返回 500；`/adminX` 会把后台上传出去 | 线上生效中 |
| BUG-03 | **高危** | `sizeIt` 作用域错误**且从未被调用** → 手机端吸顶 resize 自愈完全失效 | 线上生效中 |
| BUG-04 | **高危** | JWT 密钥、默认管理员密码硬编码在仓库里 | 安全风险 |
| BUG-05 | **高危** | `DeleteSeries` 与 schema 的 `ON DELETE CASCADE` 冲突，删剧集时行为与注释不符 | 数据风险 |
| BUG-06 | 中 | `NoRoute` 把目录当文件下发（`/go/admin` 500 的真实来源） | 已实证 |
| BUG-07 | 中 | `/go/assets/gray.js` 返回 HTML（200），脚本静默失效 | 已实证 |
| BUG-08 | 中 | `AdminList` 的 `tx.Count()` 复用同一 tx，`Offset` 语义被污染风险 | 当前无害，脆弱 |
| BUG-09 | 中 | `cardTS` 排序键 O(n²)，首页/列表每次请求约 270 万次字符串比较 | 性能 |
| BUG-10 | 中 | `loadMeta` 缓存无淘汰 + 初始化处数据竞争 | 内存/并发 |
| BUG-11 | 中 | `upload.Complete` 先合并文件再建库，失败留下孤儿文件；slug 冲突用分钟级时间戳 | 数据 |
| BUG-12 | 中 | `transcode` 失败不清理半成品 HLS 目录，`size_bytes` 会偏大 | 数据 |
| BUG-13 | 低 | `queue.Pop` 用字符串匹配判断空队列；`loop()` 把所有错误静默 continue → Redis 挂掉时 CPU 空转 | 健壮性 |
| BUG-14 | 低 | `i18n.trim()` 里 `make([]rune...)` 是死代码，每次调用白分配 | 代码质量 |
| BUG-15 | 低 | `ServerDetail` 嵌入 `ServerInfo` 后同名字段 JSON 被覆盖为 0，且重复采样污染 `netRate` | 已实证 |
| BUG-16 | 低 | `worker.Ctx()` 返回 `context.Background()`，注释承诺的"停掉 ffmpeg"完全无效 | 死代码/误导 |
| BUG-17 | 低 | 前端 `VERSION` 与 `httpx.Version` 两处硬编码，易失配 | 维护性 |
| BUG-18 | 低 | `api()` 的 `params` 无法传空串，`lang` 永远被全局覆盖 | 设计 |

---

## 1. 高危缺陷详解

### BUG-01 前端 API 探测顺序导致连到 Laravel 后端（"meta 消失"的真正原因）

**位置**：`gray/frontend/gray.js:1481-1491`（等价 `dist/gray.js` 同处）

```js
var seg = location.pathname.split('/').filter(Boolean)[0] || '';
var candidates = [];
if (seg) { candidates.push('/' + seg + '/api'); }
candidates.push('/lg/api', '/go/api', '/api');   // ← /lg/api 在前
(function probe(i) {
  if (i >= candidates.length) { return finish(); }
  fetch(candidates[i] + '/health').then(function (r) {
    if (r.ok) { API = candidates[i]; return finish(); }   // ← Laravel 的 /health 也是 200
    probe(i + 1);
  })...
})(0);
```

**为什么交接文档里的现象成立**：文档说"页面里直接 `fetch` 同一 URL 会返回 meta，但 `api()` 拿到的不带 meta"。原因是**这两个请求打到了不同的后端**：

| 请求 | 实际后端 | 带 meta |
|---|---|---|
| `fetch('/go/api/info/series/spartacus')`（手写绝对路径） | Go | ✅ 15 个键 |
| `api('/info/series/spartacus')`（走 `API` 变量） | **Laravel** | ❌ 14 个键 |

**线上已验证**（本次审核实测）：

```
https://tv.5t.pw/lg/api/health  -> 200  {"backend":"laravel","version":"2026.11.18-laravel"}
https://tv.5t.pw/go/api/health  -> 200  {"backend":"go",     "version":"2026.11.19-go"}

https://tv.5t.pw/lg/api/info/series/spartacus?lang=zh -> data 键 14 个，无 meta
https://tv.5t.pw/go/api/info/series/spartacus?lang=zh -> data 键 15 个，meta 完整
                                                          vote_count=3122 / seasons=3 / origin_country=["US"]
```

而 `GrayController::info()` → `NovaRepo::detail()` 里根本没有 meta 逻辑（grep `meta` 在 NovaRepo 只有一处 `public function meta()` 与 detail 无关），所以 Laravel 侧**永远**不会返回 meta —— 这与文档里"14 个键"完全吻合。

**为什么没触发"页面全炸"**：根路径 `location = /` 反代到 Go 的 8082，`location.pathname` 是 `/`，`seg` 为空 → 不 push 第一项 → 从 `/lg/api` 开始探测 → `/lg/api/health` 200 → **直接锁定 Laravel**。而 Laravel 的只读接口和 Go 是同构的（同样有 home/list/info/watch），所以页面能正常显示，只是**悄悄少了一批字段**。这解释了为什么现象"看着能用、就是少字段"。

**注意**：`index.html:58` 其实已经注入了正确值 `window.__NOVA_API="/go/api"`，`API` 变量初值是对的 —— 但 `boot()` 里的探测逻辑无条件覆盖了它（只在 `FIXED`（带 `?api=`）时才跳过）。**注入被探测覆盖，这是设计冲突**。

**修复**：`window.__NOVA_API` 有值时直接信任，不再探测。

```js
// boot() 里
if (window.__NOVA_API) {
  API = window.__NOVA_API;          // 服务端已明确告知，不用猜
} else if (!FIXED) {
  /* 原有探测，但把 /go/api 排到 /lg/api 之前 */
}
```

另外建议把顺序改成按部署形态精确匹配：根路径部署 → `/go/api`；`/gray/` → `/lg/api`。**不要靠 `/health` 猜**，两个后端都有 `/health`，这个探测信号没有区分度。

---

### BUG-02 后台路径无尾斜杠 500，且 `/adminX` 被当后台

**位置**：`internal/web/web.go:34-49`

```go
r.NoRoute(func(c *gin.Context) {
    path := strings.TrimPrefix(c.Request.URL.Path, "/")
    if path == "" || strings.HasSuffix(path, "/") { path += "index.html" }
    if _, err := fs.Stat(assets, path); err != nil {
        if strings.HasPrefix(path, "admin") {          // ← 前缀匹配，不是路径匹配
            serveFile(c, assets, "admin/index.html"); return
        }
        serveFile(c, assets, "index.html"); return
    }
    serveFile(c, assets, path)     // ← 目录也走这里
})
```

**两个独立缺陷**：

1. **`/admin`（无斜杠）返回 500**。`fs.Stat(assets, "admin")` 对目录**成功**（err == nil），于是走 `serveFile(c, assets, "admin")`，`assets.Open("admin")` 也成功（返回目录），`io.ReadSeeker` 类型断言成功，`http.ServeContent` 拿目录去读 → panic → 被 `Recover` 兜成 500。

   实测（本地起 gin + `web.Register`）：

   ```
   /admin          status=500 len=0        ← 目录被当文件
   /admin/         status=200 len=1298     ← 正常
   ```

   线上实测一致：`https://tv.5t.pw/go/admin -> 500`。用户手打 `/admin` 会看到 500 而不是后台。`server_bootstrap.sh:82` 有 `location = /admin { return 301 /admin/; }` 兜住了根路径这一处，**但 `/go/admin` 没兜住**（`^~ /go/` 直接透传）。

2. **`/adminX`、`/administrator`、`/admin-panel` 全部返回后台页面**。前缀匹配把任何 `admin` 开头的路径都当后台。实测 `/adminX -> 200 len=1298`（admin/index.html）。

**修复**：

```go
path := strings.TrimPrefix(c.Request.URL.Path, "/")
if path == "" || strings.HasSuffix(path, "/") { path += "index.html" }

if st, err := fs.Stat(assets, path); err == nil && !st.IsDir() {   // ← 关键：排除目录
    serveFile(c, assets, path)
    return
}
// 目录或不存在：按精确前缀分派
if path == "admin" || strings.HasPrefix(path, "admin/") {
    serveFile(c, assets, "admin/index.html")
    return
}
serveFile(c, assets, "index.html")
```

---

### BUG-03 `sizeIt` 作用域错误 + 从未被调用 → 手机端吸顶自愈完全失效

**位置**：`dist/assets/player.js:612-658`（`enterFloat`）、`:814/818/837`（引用点）

这是**双重缺陷**，也是本次审核最值得警惕的一条。

**缺陷 A：`sizeIt` 定义在 `enterFloat()` 内部，且从未被调用**

```js
function enterFloat() {          // 612
  ...
  var isNarrow = function () { ... };   // 642
  var sizeIt = function () {            // 645  ← 局部变量，定义后无人调用
    var w = ...; var h = ...;
    if (!floatState.savedCss) { floatState.savedCss = el.getAttribute("style") || ""; }
    el.setAttribute("style", css);
  };                                    // 656
  applyFloatPos(el);                    // 657  ← 唯一被调用的
}                                       // 658 ← sizeIt 随作用域消失
```

实测 `enterFloat` 函数体内 `sizeIt` **只出现 1 次（就是定义处）**，没有任何调用点：

```
=== enterFloat 函数体内所有 sizeIt 出现次数 ===
  行645: var sizeIt = function () {
  合计: 1 次（只算定义处则说明从未被调用）
```

**缺陷 B：外部三处调用它，必然 ReferenceError**

`setupAutoFloat()`（746-890）里：

```js
var floatGuard = new MutationObserver(function () {
  if (!floatState.on || !floatState.el) { return; }
  if (getComputedStyle(floatState.el).position !== "fixed") { sizeIt(); }   // 814 ← ReferenceError
});
inst.on("resize", function () { if (floatState.on) { sizeIt(); } });       // 818 ← ReferenceError
if (floatState.on && getComputedStyle(el).position !== "fixed") { sizeIt(); }  // 837 ← ReferenceError
```

**最小复现**（结构照抄原文件，node 实跑）：

```
  enterFloat 被调用
  守卫处抛错: ReferenceError: sizeIt is not defined
  check 处抛错: ReferenceError: sizeIt is not defined
结论: sizeIt 是否被成功执行?  否 —— 双重缺陷
```

**为什么"看起来能用"**：`v2.css:346` 有 `.art-video-player.nova-float { position: fixed !important; ... }` 的完整规则，`enterFloat` 里 `el.classList.add("nova-float")`（634 行）会触发它 —— **首次吸顶靠 CSS 生效**，不依赖 `sizeIt`。所以肉眼验证"滚下去吸顶了 ✅"会通过。

**为什么实际上坏了**（这正是交接文档 9.1「坑 1」要解决的场景）：

- 手机滚动 → 地址栏收起 → ArtPlayer 触发 `resize` → 重写播放器 `style` 覆盖 `position:fixed`（这是文档亲口记录的真机现象）
- `floatGuard` / `inst.on('resize')` 想补回来 → 调 `sizeIt()` → **ReferenceError** → 补不回
- `check()`（837）在 600ms 定时器里跑，一旦 `floatState.on` 为真**每次都抛**，持续报错
- 副作用：`floatState.savedCss` 只在 `sizeIt` 里赋值，所以它**永远是 null** → `exitFloat()` 走 `else` 分支的 `clearFloatPos()` 而不是还原原始 style。目前勉强能恢复（因为 class 被移除），但意味着"完整还原 style"的设计意图从未生效

**为什么历次检查都没抓到**：`sizeIt` 确实有定义、语法完全合法，所以 `new Function(js)`、`node --check`、`grep 'var sizeIt'` **全部通过** —— 比交接文档第 13 节坑 3 记的 `enterPip` 那次更隐蔽（那次是"定义没插进去"，grep 能抓到；这次定义在，只是作用域错 + 没调用）。

**修复**：`sizeIt` 提到模块级，并在 `enterFloat` 里真正调用一次。

```js
// 模块级（放在 floatState 定义之后即可）
function sizeIt(el) {
  el = el || floatState.el;
  if (!el) { return; }
  var narrow = window.matchMedia("(max-width: 640px)").matches;
  var w = narrow ? Math.max(200, window.innerWidth - 16) : 240;
  var h = Math.round(w * 9 / 16);
  if (!floatState.savedCss) { floatState.savedCss = el.getAttribute("style") || ""; }
  var css = "position:fixed!important;top:8px!important;" +
    (narrow ? "left:8px!important;right:8px!important;width:auto!important;"
            : "left:auto!important;right:24px!important;width:240px!important;") +
    "bottom:auto!important;height:" + h + "px!important;max-height:none!important;" +
    "margin:0!important;max-width:none!important;z-index:2147482000!important;" +
    "border-radius:8px!important;overflow:hidden!important;box-shadow:0 6px 24px rgba(0,0,0,.5)!important;";
  el.setAttribute("style", css);
}

// enterFloat 内：把 `var sizeIt = function(){...};` 整段删掉，改成
sizeIt(el);
applyFloatPos(el);
```

**顺带**：交接文档第 14 节把"吸顶 ✅ / 吸顶恢复 ✅ / 吸顶不闪烁 ✅"列为已验证。这些用例**都会通过**（因为只验证了首次进入和退出，没验证 resize 后的自愈），所以文档不算写错，但**结论过于乐观** —— 该场景目前是坏的。

---

### BUG-04 凭据硬编码进仓库

**位置**：`internal/config/config.go:65,68`、`goapi/server_bootstrap.sh:54`

```go
JWTSecret: env("GOAPI_JWT_SECRET", "nova-goapi-dev-secret-change-me"),
AdminPass: env("GOAPI_ADMIN_PASS", "969595288aA@"),
```

```bash
# server_bootstrap.sh
Environment=GOAPI_JWT_SECRET=nova-goapi-2026-prod-secret
```

问题：

1. **生产 JWT 密钥写死在脚本里**，且这个脚本随 `gray/` 目录分发（虽然目前 `gray/` 不在 git，但一旦按建议纳入版本管理就会泄露）。拿到密钥可伪造任意管理员 token —— 后台接口全部只校验签名，没有额外的 uid 白名单校验。
2. **默认管理员密码（一个真实密码，不是占位符）作为 fallback 写在源码里**。`EnsureSeed` 在 `admins` 表为空时会用它建号，任何拿到源码的人都能进全新部署的后台。
3. 交接文档强调"本文件不含任何密码 / 凭据单独放 `HANDOVER-SECRET.md` 并 gitignore"—— **但源码里就有密码，这个努力被抵消了**。

**修复**：
- `config.go`：`AdminPass` 默认值改成空串，为空时 `EnsureSeed` 直接报错退出并提示必须设置 `GOAPI_ADMIN_PASS`；`JWTSecret` 为空时同理，**不要给"看起来像密钥"的默认值**。
- `server_bootstrap.sh`：从 `/etc/nova/goapi.env`（600 权限）读取，或部署时由 `deploy_go.py` 传环境变量，不要 `cat >` 写死。
- 已泄露的那个 JWT 密钥**应立即轮换**（现有 token 全部作废）。

---

### BUG-05 `DeleteSeries` 与 schema 的 CASCADE 冲突

**位置**：`internal/module/video/write.go:299-307`

```go
// DeleteSeries 删剧集，并把它的分集转成独立影片（不删文件）。
func (r *Repository) DeleteSeries(ctx context.Context, id int64) error {
    return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
        if err := tx.Exec("UPDATE videos SET series_id = NULL, episode_no = NULL WHERE series_id = ?", id).Error; err != nil {
            return err
        }
        return tx.Exec("DELETE FROM series WHERE id = ?", id).Error
    })
}
```

看起来对。但 schema 里（`web/lib/bootstrap.php:287`）：

```sql
series_id INTEGER REFERENCES series(id) ON DELETE CASCADE
```

而 `database.go:30` 打开了外键：

```go
dsn = path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)"
```

**`ON DELETE CASCADE` + `foreign_keys(1)`**：一旦有任何代码路径漏掉先 `UPDATE ... SET series_id = NULL`（比如将来有人直接写 `DELETE FROM series`），整部剧的分集会被**级联物理删除**，而代码注释承诺的是"分集不删，只把 series_id 置空变成独立影片"。

当前 `DeleteSeries` 在同一个事务里先 UPDATE 再 DELETE，所以**功能上是对的**。风险在于：

1. 这个约定只存在于一行注释里，**任何绕过 `DeleteSeries` 的删除**（运维手工 SQL、将来的批量删除、`BatchDelete` 扩展）都会静默丢数据。
2. `BatchDelete`（`write.go:291`）删 `videos` 时 `subtitles` 有 `ON DELETE CASCADE`，字幕记录会被删（文件保留）—— 这个是有意的，但同样是隐式行为。

**修复**：把 `DeleteSeries` 里那句注释升级成代码级防护 —— 事务内先断言分集已全部解除关联，否则回滚：

```go
var remaining int64
tx.Model(&Video{}).Where("series_id = ?", id).Count(&remaining)
if remaining > 0 {
    return fmt.Errorf("仍有 %d 个分集未解除关联，拒绝删除（防止级联丢数据）", remaining)
}
```

---

## 2. 中危缺陷

### BUG-06 / BUG-07 静态资源路径处理（`web.go` 两个表现）

见 BUG-02 的源码分析。另外单独一条：

**`/go/assets/gray.js` 返回 HTML**（实测线上）：

```
/go/assets/gray.js   200  len=35509  ct=text/html   ← 应为 39783 字节的 JS
/go/gray.js          200  len=78803  ct=text/javascript   ← 实际路径
```

`index.html:349` 引用的是 `/go/gray.js`（不是 `/go/assets/gray.js`），所以**当前线上没坏**。但 `HANDOVER-AI.md` 第 14 节的冒烟测试表里写的是 `/go/assets/gray.js 200 / 39783B` —— **文档与线上实际不符**，说明那一行的验证要么是旧数据，要么路径记错了。任何人照文档去 curl 这个路径，会拿到 35KB 的 HTML 且状态码 200，**看起来"正常"但内容是错的**。这是最危险的一类"静默失败"。

**修复**：`index.html` 里的引用与 `HANDOVER-AI.md` 的验证清单必须对齐；建议在 `serveFile` 里对 `.js`/`.css` 扩展名做 Content-Type 断言，静态资源被回落到 `index.html` 时返回 404 而不是 200。

---

### BUG-08 `AdminList` / `AdminSeriesList` 复用 tx 的 Count-then-Find

**位置**：`video/write.go:74-93`、`:215-228`

```go
tx := r.db.WithContext(ctx).Model(&Video{})
if status != "" { tx = tx.Where("status = ?", status) }
...
var total int64
if err := tx.Count(&total).Error; err != nil { return nil, 0, err }
var rows []Video
err := tx.Order("id DESC").Offset((page-1)*size).Limit(size).Find(&rows).Error
```

GORM 的 `Count()` 会修改 `tx.Statement`（把 `SELECT *` 改成 `SELECT count(*)`）。实测当前 GORM 版本（1.25.12）行为正常：

```
[2] Count=3 随后 Find: err=<nil> 行数=2 rows=[{ID:3 Slug:c Title:C} {ID:2 Slug:b Title:B}]
```

**当前无害，但这是 GORM 的已知脆弱点** —— 依赖 `Count()` 内部对 Statement 的保存/恢复。升级 GORM 或加了 `Select()`/`Joins()` 后极易静默出错（典型症状：分页总数对但列表为空，或反过来）。业界通行写法是 `Session(&gorm.Session{})` 隔离：

```go
var total int64
if err := tx.Session(&gorm.Session{}).Count(&total).Error; err != nil { ... }
err := tx.Session(&gorm.Session{}).Order(...).Find(&rows).Error
```

---

### BUG-09 `cardTS` 是 O(n²)，首页每请求扫两遍全表

**位置**：`video/service.go:294-319`

```go
sort.SliceStable(out, func(i, j int) bool {
    return cardTS(out[i], series, films) > cardTS(out[j], series, films)
})

func cardTS(c Card, series []Series, films []Video) int64 {
    for _, r := range series {          // ← 每次比较都线性扫
        if r.Slug == c.Slug && c.Kind == "series" { ... }
    }
    for _, r := range films { ... }     // ← 再扫一遍
    return 0
}
```

`AllCards` 各取 200 条 → `out` 最多 400 项 → 排序约 400×log2(400)≈3400 次比较 → 每次比较 2 次 `cardTS` → 每次 `cardTS` 扫 400 行 → **约 270 万次字符串比较**。而且 `Home()`、`Detail()`（取 related）、`List()`、`Search()` **全都调 `AllCards`**，所以首页/详情/列表/搜索每个请求都付这个代价。

详情页最糟：`Detail()` 里先取单条，然后为了 12 条 related **把全库 400 条重新算一遍**。

**修复**：排序键在构建 `Card` 时就带上（`Card` 加一个不导出的 `ts int64`），`sort` 里直接读字段：

```go
type Card struct { ...; ts int64 `json:"-"` }
// cardOfSeries / cardOfFilm 里填 ts
sort.SliceStable(out, func(i, j int) bool { return out[i].ts > out[j].ts })
```

`related` 也一样：不用 `AllCards`，直接按 `sort_order DESC, published_at DESC` 取 13 条（排除自己）。

---

### BUG-10 `loadMeta` 缓存无淘汰

**位置**：`video/service.go:125-150`

```go
s.metaMu.RLock()
if e, ok := s.metaCache[key]; ok && time.Since(e.at) < metaTTL {   // 只在读时判断过期
    ...
}
...
s.metaCache[key] = metaCacheEntry{meta: m, at: time.Now()}         // 只增不减
```

TTL 只在**读命中时**判断，**从不主动删除**。库里有多少条 `tmdb_id`，缓存就会长出多少个 key，条目本身还不小（14 个字段 + `origin_country` 数组）。当前只有 1 部剧所以无感，但这是个"数据量一上来就慢慢涨"的泄漏。

另外 `if s.metaCache == nil { s.metaCache = map[...]{} }` 这行写在 `RLock` 释放之后、`Lock` 之前（145 行），**存在数据竞争**：两个 goroutine 同时首次访问时都会写 `s.metaCache`。

**修复**：

```go
s.metaMu.Lock()
defer s.metaMu.Unlock()
if s.metaCache == nil { s.metaCache = map[string]metaCacheEntry{} }
// 顺手清理过期条目（一次遍历，量小）
for k, v := range s.metaCache {
    if time.Since(v.at) >= metaTTL { delete(s.metaCache, k) }
}
if e, ok := s.metaCache[key]; ok { return e.meta }
```

注意**不要在持锁时发 HTTP 请求**（会串行化所有详情请求），所以结构应该是"加锁读 → 解锁请求 → 加锁写"，但初始化和淘汰都要在锁内。

---

### BUG-11 上传合并的原子性

**位置**：`upload/service.go:154-246`

```go
out, err := os.Create(final)
...
for _, p := range parts {
    n, err := io.Copy(out, in)      // 逐片追加
}
if err := out.Close(); err != nil { return nil, err }

rec := &video.Video{ ... SrcMP4: strPtr("media/" + slug + ".mp4"), Status: "draft" }
videoID, err := s.vids.CreateDraft(ctx, rec)
if err != nil { return nil, err }   // ← 库没建成，但 final 文件已经躺在 media/ 了
```

两个问题：

1. **先落盘再建库**。若 `CreateDraft` 失败（比如 slug 撞了 `UNIQUE`），`media/<slug>.mp4` 成为孤儿文件，且下次同 slug 上传会因为 `os.Stat(final)` 命中而**再加一个时间后缀**，孤儿越积越多。
2. **slug 冲突用分钟级时间戳**：`slug + "-" + time.Now().Format("200601021504")`。同一分钟内传两个同名文件 → 第二个仍然撞 `UNIQUE` → 建库失败 → 又留下一个孤儿 `media/xxx.mp4`，且**用户看到一个失败提示，但磁盘上多了个文件**。

另外 `Complete` 里 `slug` 撞了之后，`rec.TitleEN` 还是 `sess.Title`（不带后缀），`SrcMP4` 用的是加过后缀的 slug —— 这个是对的，但**同一分钟内重复操作必失败**。

**修复**：`CreateDraft` 提到文件合并之前（先占 slug，失败再回滚），或用纳秒/随机后缀。最稳的是把 `media/<slug>.mp4` 写成 `.tmp` 再 `os.Rename` 原子落位，并且建库成功后才 rename。

---

### BUG-12 转码失败不清理半成品

**位置**：`transcode/pipeline.go:80-130`、`worker.go:67-71`

```go
func (p Pipeline) SliceHLS(ctx context.Context, input, outDir string, onPercent func(int)) error {
    if err := os.MkdirAll(outDir, 0o755); err != nil { return err }
    args := []string{ ..., "-y", ... }     // ← -y 只是覆盖同名文件
```

若 ffmpeg 切到一半失败（磁盘满、输入损坏），`outDir` 里已有部分 `seg_*.ts`。worker 失败后只调 `MarkFailed` 把库里置回 draft，**不动磁盘**。用户重试 → 新任务用同一个 `job.Output` → `-y` 覆盖已生成的 seg，但**如果这次生成的 seg 数量比上次少**，多出来的旧 `seg_*.ts` 会留在目录里被写进 `index.m3u8` 之外 —— `DirSize` 也会把旧文件算进去，`size_bytes` 偏大。

更隐蔽的问题：`-hls_list_size 0` 生成的 `index.m3u8` 引用 `seg_0000.ts`…，如果上次失败留下的 `seg_0007.ts` 恰好落在本次的编号范围内但内容不对，理论上会被本次的 `-y` 覆盖（所以不会内容错），但**编号超出范围的残留**会一直占磁盘且计入 size。

**修复**：`handle()` 开头或 `SliceHLS` 开头先清空 `outDir`：

```go
if err := os.RemoveAll(outDir); err != nil { return err }
if err := os.MkdirAll(outDir, 0o755); err != nil { return err }
```

---

## 3. 低危 / 代码质量

### BUG-13 `queue.Pop` 用字符串匹配判断空队列

`queue/queue.go:86`：

```go
if strings.Contains(err.Error(), "redis: nil") { return j, ErrEmpty }
```

应使用 `errors.Is(err, redis.Nil)`。字符串匹配在 redis 客户端升级改文案后会失效，导致空队列被当成真实错误 → `worker.loop` 里 `continue`（行为上没差别，但日志会被 `continue` 吞掉，真正的错误也一起消失了）。

**顺带**：`loop()` 里 `if err != nil { continue }` 把**所有**错误都当成"空队列"静默忽略。如果 Redis 挂了，worker 会以最高速度空转（`Pop` 立刻返回错误 → `continue` → 再 `Pop`），**CPU 打满且无任何日志**。

**修复**：

```go
job, err := w.q.Pop()
if err != nil {
    if errors.Is(err, queue.ErrEmpty) { continue }
    slog.Error("queue pop failed", "err", err)
    time.Sleep(2 * time.Second)   // ← 必须有退避
    continue
}
```

### BUG-14 `i18n.trim()` 死代码

`i18n/service.go:84-92`：

```go
func trim(s string) string {
    out := make([]rune, 0, len(s))    // ← 分配了但从未写入
    start, end := 0, len(s)
    for start < end && (... ) { start++ }
    for end > start && (...) { end-- }
    return string(out) + s[start:end]  // ← string(out) 永远是 ""
}
```

功能正确（`string(out)` 恒为空串），但每次调用都白分配一次切片。直接 `return s[start:end]`，或者干脆用 `strings.TrimSpace`（注意原实现只 trim 空格/\n/\t/\r，不含全角空格，行为有微妙差别 —— 建议明确保留语义并注释）。

### BUG-15 `ServerDetail` 同名字段 JSON 覆盖

`admin/metrics.go:25-39`：

```go
type ServerDetail struct {
    ServerInfo                  // ← 内嵌，含 NetRx/NetTx json:"net_rx"/"net_tx"
    NetRx      float64 `json:"net_rx"`   // ← 同名字段，外层优先
    NetTx      float64 `json:"net_tx"`
    ...
}
```

Go 的 JSON 编码对同名 tag：外层字段遮蔽内嵌的。实测：

```
[3] ServerDetail JSON: {"net_rx":0,"net_tx":0}
```

`readDetail()` 里 `ServerInfo: base` 传入的 `base.NetRx`（`readServer` 里已算过一次 `netRate()`）**被外层的 0 覆盖**，然后外层又调一次 `netRate()` 赋值 —— 结果碰巧对，但 `readServer` 里那次 `netRate()` 调用**纯属浪费，而且污染了 `netRate` 的全局采样状态**（`netLast` 被更新两次），导致 `/api/admin/server/detail` 返回的速率是"相对于上一次 detail 调用"而非"相对于上一次 server 调用"，两次调用间隔越近数值越不准。

**修复**：`readDetail` 里不要调 `readServer`（它内部会调 `netRate`/`cpuPercent`，各有 200ms sleep 和全局状态），改成只取不依赖采样差分的字段，或者给 `readServer` 加个 `skipNet bool` 参数。

### BUG-16 `worker.Ctx()` 是假的

`transcode/worker.go:141-144`：

```go
// Ctx 让外部能停掉正在跑的 ffmpeg。
func (w *Worker) Ctx() context.Context {
    return context.Background()   // ← 返回一个永远不取消的 ctx
}
```

注释说"让外部能停掉正在跑的 ffmpeg"，实现返回的 ctx **永远不会取消**。真要用它停 ffmpeg 会完全无效。目前没有任何调用点（grep 无引用），属于**会误导下一个接手人的死代码**。删掉，或改成返回 `w.ctx`（需要把 `Start` 里的 ctx 存到 struct）。

### BUG-17 版本号两处硬编码

- `httpx/response.go:16`：`const Version = "2026.11.19-go"`
- `frontend/gray.js:999`：`var VERSION = '2026.11.19-go'`

两处必须手工保持一致（前端设置页「关于」里显示 `VERSION`，接口响应里带 `httpx.Version`）。改一处忘另一处 → 页面显示的版本和接口不一致，排查时会误导。

建议：`index.html` 里已有的 `window.NOVA` 注入块加一个 `version` 字段，前端读它。

### BUG-18 `api()` 的参数覆盖

`gray.js:73-86`：

```js
function api(path, params) {
  var qs = new URLSearchParams(params || {});
  qs.set('lang', LANG);      // ← 无条件覆盖，调用方无法自定义 lang
```

`qs.set('lang', LANG)` 会覆盖调用方传的 `lang`。当前所有调用点都期望用全局 `LANG`，所以**不是 bug**，但 `URLSearchParams` 对 `undefined`/`null` 会产出字面量 `"undefined"`，若将来有可选参数直接透传会有隐患。建议 `Object.keys(params).forEach(k => params[k] != null && qs.set(k, params[k]))`。

---

## 4. 交接文档需要修正的地方

审核中发现文档与事实不符的几处，建议直接改，否则下一个接手人会被误导：

| 文档位置 | 文档说的 | 实际 |
|---|---|---|
| 已知问题 2 | 「同一页面同一 URL，`api()` 拿到的响应却和直接 `fetch()` 不同，原因未查明」；建议「把 meta 拆成独立接口」 | **根因是 BUG-01**：`api()` 打到 Laravel，`fetch()` 打到 Go。不需要拆接口，改探测顺序即可 |
| 第 14 节冒烟表 | `/go/assets/gray.js 200 / 39783B` | 线上该路径返回 **35KB HTML**；真实 JS 在 `/go/gray.js`（78803B） |
| 第 14 节 | 「手机吸顶 ✅」 | BUG-03 使 `resize` 后的自愈失效；首屏进入/退出仍会通过，所以该用例"不算写错但结论过于乐观" |
| 第 9.1 节坑 1 | 「用 MutationObserver 守 style 属性」 | 守了，但守的动作调的是作用域外的 `sizeIt`（且 `sizeIt` 在 `enterFloat` 里压根没被调用过），一调用就 ReferenceError |
| 第 11 节已知问题 1 | 「建议尽快把 gray/ 纳入版本管理」 | 措辞对，但需补一句：**纳入前必须先处理 BUG-04**（否则密钥/密码进 git 历史） |
| 第 9.1 节坑 1 | 「用 MutationObserver 守 style 属性」 | 守了，但守的动作调的是作用域外的 `sizeIt`，一调用就 ReferenceError |

---

## 5. 建议的修复顺序

**第一批（线上正在出错，当天修）**

1. BUG-01 探测顺序 —— 一行改动，直接让详情页 meta 生效（也就是交接文档里那个"最需要接手的未解问题"）
2. BUG-03 `sizeIt` 作用域 —— 手机端吸顶目前是坏的
3. BUG-02 `/admin` 500 + `/adminX` 误判 —— `web.go` 三行改动

**第二批（安全，一周内）**

4. BUG-04 密钥/密码外置 + **轮换已泄露的 JWT secret**
5. BUG-13 `loop()` 加错误退避（Redis 挂掉时 CPU 打满）

**第三批（数据安全）**

6. BUG-05 `DeleteSeries` 加防护断言
7. BUG-11 上传原子性
8. BUG-12 转码前清空输出目录

**第四批（性能/质量）**

9. BUG-09 `cardTS` 预计算
10. BUG-10 meta 缓存淘汰 + 数据竞争
11. BUG-15/16 删死代码、去掉重复采样

**贯穿全程**

- **补最小回归测试**。本次 5 个高危里有 3 个（BUG-01/02/03）都是"语法正确、逻辑错误、无测试可发现"的类型。优先补三类：
  - `web.go` 的路径分派表驱动测试（`/admin`、`/admin/`、`/adminX`、`/assets/*.js`）
  - `player.js` 的**标识符作用域检查**：不能只 `node --check`（BUG-03 语法完全合法、`grep 'var sizeIt'` 也能通过），需要做静态引用分析 —— 遍历每个函数的函数体，检查它引用的每个标识符是否能在自身或外层作用域找到定义，并额外检查"定义了但从未调用的函数"。
  - `readDetail` 的 JSON 输出断言（能直接抓到 BUG-15）

---

## 6. 附：本次审核执行的验证命令与结果

```
$ go build ./...       -> BUILD_OK
$ go vet ./...         -> 无输出（0 告警）
$ go test ./...        -> 17 包全部 "no test files"（无测试，既有状态）

# 路由注册（起 gin + app.New，打印 engine.Routes()）
routes registered: 43   （GET 22 / POST 6 / PUT 4 / DELETE 2，与预期一致）

# 静态分派实测（httptest）
/admin                500 len=0            ← BUG-02
/admin/               200 len=1298
/adminX               200 len=1298         ← BUG-02 前缀误判
/assets/gray.js       200 len=39783 ct=text/html   ← BUG-07 静默失败
/i18n/zh.json         200 len=13919 ct=application/json

# 线上取证
/go/api/health        -> backend=go       version=2026.11.19-go
/lg/api/health        -> backend=laravel  version=2026.11.18-laravel   ← BUG-01 证据
/lg/api/info/series/spartacus -> data 14 键，无 meta
/go/api/info/series/spartacus -> data 15 键，meta 完整
/go/admin             -> 500
/go/assets/gray.js    -> 200 35509B text/html    （应为 JS）
/go/gray.js           -> 200 78803B text/javascript

# SQL 占位符校验（CreateSeries，防误报）
SQL 中 ? 占位符数量 = 17 / 传入参数 = 17 / 执行成功  → 无缺陷（确认不误报）

# JSON 同名标签（ServerDetail）
{"net_rx":0,"net_tx":0}  → 外层字段遮蔽内嵌  ← BUG-15

# player.js 作用域分析（BUG-03 双重缺陷确证）
enterFloat 行范围: 612-658 / setupAutoFloat 行范围: 746-890   → sizeIt 定义在内层、调用在外层
enterFloat 体内 sizeIt 出现次数 = 1（仅定义处，无调用点）
最小复现: 守卫处 ReferenceError: sizeIt is not defined
          check 处 ReferenceError: sizeIt is not defined
```
