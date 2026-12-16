# Paseo Plus 本地预览

在包含 `index.client.tsx`、`client/` 和 `shared/` 的项目根目录运行。使用 Node.js 22.21、已安装的 Edge 或 Chrome，浏览器无需下载。在 Git Bash 中执行以下命令。

```bash
mkdir -p .temp/preview
export TMP="$PWD/.temp/preview" TEMP="$PWD/.temp/preview" TMPDIR="$PWD/.temp/preview" npm_config_cache="$PWD/.temp/preview/npm-cache"
npm --prefix dev ci
npm --prefix dev run capture
```

截图命令启动本机 Vite 和无头浏览器，结束时关闭二者。`.temp/details-check/` 存放看板截图，`roles/` 和 `stats/` 子目录分别存放角色与用量截图。脚本检查控制台、筛选计数、后台助手、跳转参数、紧凑详情往返、1 秒内状态刷新、配置订阅、提示词展开与收起、重试及空态。断言失败时命令返回非零退出码。

用 `npm --prefix dev run dev` 手动查看。可在地址后加 `?theme=dark&case=sidebar`。`case` 支持 `sidebar`、`host-empty`、`profiles-empty`、`profiles-error`、`loading`、`no-state`、`no-navigation`。开发者控制台可运行 `window.preview.finishLayout()` 或 `window.preview.renameProfile()` 模拟更新。配置错误场景下执行 `window.preview.recover()` 后点击“重试”。

## 项目汇总与会话用量

- 用 `?case=stats` 查看两个项目和三级嵌套会话。切换状态或搜索“配色校验”，核对各项目只汇总匹配的会话。点击会话查看“会话用量”，窄屏可从详情页返回列表。截图覆盖 390、880、960、1440、1920 像素及深浅主题。
- 用 `stats-boundaries` 检查同名项目分别汇总、重复会话去重和“工作区不可用”分组。打开后台助手开关，查看“海图工作室”的汇总变化。
- `stats-partial` 显示 `2/3` 覆盖率，点击“配色校验”查看无记录状态。`stats-unknown` 模拟全部未知。`stats-loading` 和 `stats-error` 可用 `window.preview.usage.resume()` 放行请求或恢复服务。

## 输入框下方的统计按钮

- 用 `?case=stats-composer` 点击“会话统计”和“Token 用量”按钮切换面板。重复点击、点击外部或移开焦点可关闭面板，按 Escape 关闭并恢复按钮焦点。
- 用 `stats-composer-dock-single` 在 320×568 下从活动切到 Token 再切回活动，检查面板未遮挡任一按钮。在“布局设计”的活动面板打开时执行 `window.preview.usage.refresh()`，下一次轮询后计时输出从 `4,200 / 240,512` 变为 `4,200 / 260,512`，面板保持打开。
- `stats-composer-split` 在两台模拟主机上打开相同 ID 的会话。`stats-composer-dock` 模拟分屏 ComposerDock，插件轨道和消息输入框位于相邻的独立分支。切换标签、切换主机或关闭会话，检查各窗格的读数和面板状态。
- `stats-composer-unknown` 显示“暂无用量数据”。在有数据的场景执行 `window.preview.usage.fail()` 可模拟读取失败，执行 `window.preview.usage.resume()` 恢复。`stats-composer-delay` 暂停首次请求，切换标签后运行 `window.preview.usage.resume()` 可检查旧响应是否影响当前会话。

## 预览环境

预览调用插件默认入口，渲染注册的页面、侧栏和输入框贡献项。数据、主题和主机导航均为本地模拟，提供商图标使用示意图。跳转参数只保存在当前页面的 `window.preview.visits` 中。刷新页面可恢复初始数据。
