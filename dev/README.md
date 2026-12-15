# 团队看板本地预览

在包含 `index.client.tsx`、`client/` 和 `shared/` 的项目根目录运行。使用 Node.js 22.21、已安装的 Edge 或 Chrome，浏览器无需下载。在 Git Bash 中执行以下命令。

```bash
mkdir -p .temp/preview
export TMP="$PWD/.temp/preview" TEMP="$PWD/.temp/preview" TMPDIR="$PWD/.temp/preview" npm_config_cache="$PWD/.temp/preview/npm-cache"
npm --prefix dev ci
npm --prefix dev run capture
```

截图命令启动本机 Vite 和无头浏览器，结束时关闭二者。`.temp/shots/` 包含 11 张指定截图和 960×700 深色图。脚本检查控制台、筛选计数、后台助手、跳转参数、紧凑详情往返、1 秒内状态刷新、配置订阅、提示词展开与收起、重试及空态。断言失败时命令返回非零退出码。

用 `npm --prefix dev run dev` 手动查看。可在地址后加 `?theme=dark&case=sidebar`。`case` 支持 `sidebar`、`host-empty`、`profiles-empty`、`profiles-error`、`loading`、`no-state`、`no-navigation`。开发者控制台可运行 `window.preview.finishLayout()` 或 `window.preview.renameProfile()` 模拟更新。配置错误场景下执行 `window.preview.recover()` 后点击“重试”。

预览调用插件默认入口，渲染注册的页面和侧栏。数据、主题和主机导航均为本地模拟，提供商图标使用示意图。跳转参数只保存在当前页面的 `window.preview.visits` 中。刷新页面可恢复初始数据。
