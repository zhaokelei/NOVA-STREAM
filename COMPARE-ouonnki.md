# Go 版前端 vs 参考站 OuonnkiTV 差异清单

参考站源码：`ref_ouonnki/`（本地已跑通 http://localhost:3000，pnpm dev）
我方前端：`gray/frontend/gray.js` + `gray/goapi/internal/web/dist/{index.html,assets/*}`

## 一、已对齐（我方已有）

| 模块 | 说明 |
|---|---|
| 顶栏 / 侧栏 / 移动端抽屉 | 结构与参考站一致（抽屉靠 `.v2-drawer.is-open` 控制，跳转后自动收起） |
| 首页 | hero 轮播 + 卡片网格 |
| 搜索 / 收藏夹 / 观看记录 | 均已实现 |
| 详情页 | hero + 概览/分集/演员表 三个 tab |
| 播放器 | ArtPlayer + HLS + 字幕 + 画中画 + 吸顶浮窗 |

## 二、本轮已补

| 项 | 参考站实现 | 我方实现 |
|---|---|---|
| 路由切换过渡 | `AnimatedOutlet` + `pageVariants`：opacity 0→1、y 8→0、blur 4→0、300ms `cubic-bezier(.25,.46,.45,.94)` | `#gray-view.v2-page-in` 同参数 CSS 动画，route() 每次触发 |
| 回到顶部 | `BackToTopButton`：滚动超阈值淡入 + 上移 8px | `#v2-backtop`，>400px 显示，ChevronUp 图标，平滑滚顶 |

## 三、待补（按优先级）

1. **骨架屏** —— 参考站 `ui/skeleton.tsx`（`animate-pulse` + `bg-muted`）。我方 `.v2-skeleton` 样式已备，未接入各视图加载态。
2. **首屏加载动画** —— 参考站 `LoadingFallback`：Logo + 站名 + 进度条（`progress-indeterminate` 1.5s）。
3. **更新提示弹窗** —— `UpdateModal.tsx` + `changelog`，版本更新时弹出更新说明。
4. **图标体系** —— 参考站用 `@phosphor-icons/react` + `lucide-react`；我方是零散内联 SVG，需统一（chevron / search / heart / history / settings / close / back）。
5. **设置页拆分** —— 参考站 5 个子页：`/settings/source`、`/playback`、`/system`、`/personal`、`/about`；我方是单页合并。
6. **详情页字段** —— 参考站基础信息含：发布日期、首播日期、评分人数、热度、原始语言、原产国家、剧集形式、成人内容、季数、集数、制作中、下一待播集。我方目前只有：发布日期、评分、类型、画质、形式、集数（缺的字段需后端补 TMDB 字段）。
7. **播放器细节** —— `UnifiedPlayer`：多源切换、选集抽屉、手势（双击快进、长按倍速）。
8. **空状态组件** —— 参考站「暂无视频源 / 添加视频源」那种空态卡片。
