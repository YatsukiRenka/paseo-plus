# Paseo Plus

Paseo Plus 是 Paseo 的插件，提供多主机会话管理、团队看板、会话用量统计、自动配置注入、Worktree 目录管理与模型指纹检测。

- 要求 Paseo `>=0.21.3`。
- 模型指纹检测依赖 `lmfpd-sdk`，需要 Node `>=22`。

## 功能

- **多主机侧边栏会话树与团队看板**：支持主机、项目、工作区与子代理折叠，活动项上浮与置顶，桌面右键菜单与移动端长按归档菜单。
- **实时会话与项目用量统计**：支持 Antigravity、Claude Code、Codex、OpenCode、Pi，提供会话输入框下方的用量胶囊。
- **新建交互式会话自动配置文件注入与记忆**：通过 `auto-profile` 自动匹配并注入配置文件，同时记忆最近选择。
- **侧边栏单键快捷键与 Worktree 目录放置**：快捷键默认关闭并可自定义；可选将新建 worktree 放入项目内 `.worktree/` 目录。
- **模型指纹检测工作台**：基于 `lmfpd-sdk` / Dubias 参考库，支持 Paseo 已接入 Provider、模型与配置文件免密检测，以及外部 4 种协议 API 直测；提供 1/3 轮快捷切换、实时样本进度与 5 语种挑战展开、6 态统计判定、在线主源/镜像/本地缓存/自定义离线目录双保险参考库、历史比对与脱敏 JSON 导出，以及可选 6h/12h/24h 后台串行定时体检、异常通知与未读角标。

## 安全与隐私

- 预设密钥只保存 `env:` 环境变量引用或 Windows CurrentUser DPAPI 密文。
- 一次性外部 API Key 仅存在于本次检测内存中。
- 导出内容与日志在落盘或输出前会脱敏。
- `lmfpd-sdk` 运行时依赖通过 `paseo-plugin.json` 的 `build` 步骤安装。

## 安装与更新

```bash
paseo plugin install git:https://github.com/YatsukiRenka/paseo-plus.git
paseo plugin update paseo-plus
```

## 本地开发

```bash
npm run typecheck
npm test
npm --prefix dev run capture
```
