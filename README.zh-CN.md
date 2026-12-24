<div align="center">

# Paseo Plus

多主机会话树、团队看板、会话用量统计、自动配置注入、项目内 Worktree 与模型指纹检测。

[English](README.md) | **简体中文**

[![版本：v0.2.0](https://img.shields.io/badge/version-v0.2.0-2563eb?style=flat-square)](https://github.com/YatsukiRenka/paseo-plus/tags)
[![Paseo：>=0.21.3](https://img.shields.io/badge/Paseo-%3E%3D0.21.3-2563eb?style=flat-square)](https://paseo.sh/)
[![许可证：MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-64748b?style=flat-square)](LICENSE)

</div>

## 截图

界面支持英文与简体中文，并跟随 Paseo 的语言设置。所有截图均由离线 demo 合成样例数据渲染，不包含真实主机名或用户数据。

**侧边栏会话树与团队看板**

![侧边栏会话树与团队看板](assets/sidebar-dashboard-zh-CN.png)

**侧边栏右键菜单**

![侧边栏右键菜单](assets/sidebar-context-menu-zh-CN.png)

**会话用量统计**

![会话用量统计](assets/usage-stats-zh-CN.png)

**代理配置文件视图**

![代理配置文件视图](assets/profiles-view-zh-CN.png)

**模型指纹检测工作台**

![模型指纹检测工作台](assets/fingerprint-workbench-zh-CN.png)

**模型指纹运行中的实时进度**

![模型指纹运行中的实时进度](assets/fingerprint-running-zh-CN.png)

**模型指纹历史记录**

![模型指纹历史记录](assets/fingerprint-history-zh-CN.png)

**模型指纹设置**

![模型指纹设置](assets/fingerprint-settings-zh-CN.png)

## 功能

- **多主机侧边栏会话树与团队看板：** 支持按主机、项目、工作区和子代理折叠，活动项上浮，置顶会话树，桌面右键菜单与移动端长按归档菜单。
- **团队看板：** 按主机、项目与工作区分组浏览会话，支持状态筛选，并查看各会话的用量摘要。
- **实时会话与项目用量统计：** 读取 Antigravity、Claude Code、Codex、OpenCode 与 Pi 的用量，在会话输入框下方显示当前会话与项目用量胶囊。
- **自动配置注入与记忆：** 为新建交互式会话应用默认或上次主动选择的代理配置文件，在输入框工具栏显示当前配置，并将子代理、CLI 运行和定时任务与界面默认配置隔离。
- **侧边栏快捷键与项目内 Worktree：** 可选启用单键侧边栏快捷键用于置顶与归档操作；可选将新建 Git Worktree 放在 `<仓库根目录>/.worktree/` 并写入本地 `.git/info/exclude`。
- **模型指纹检测工作台：** 基于 `lmfpd-sdk` / Dubias，支持 Paseo 已接入 Provider 模型、配置文件免密检测与外部 4 协议 API 直测；支持 1/3 轮快捷切换、实时样本进度、5 语种挑战展开、6 态统计判定、在线主源/镜像/本地缓存/自定义离线目录参考库、历史比对与脱敏 JSON 导出，以及可选 6h/12h/24h 后台串行定时体检、原生通知与未读角标。

## 规格概览

| 项目 | 内容 |
| --- | --- |
| 版本 | `0.2.0` |
| Paseo 要求 | `>=0.21.3` |
| Node 要求 | `>=22` |
| 支持的客户端 | 桌面端、Web、iOS、Android |
| 运行时依赖 | `lmfpd-sdk@^0.4.0` |
| 构建步骤 | `npm ci --omit=dev --ignore-scripts` |
| 许可证 | [MITNC-1.0](LICENSE) |

## 安装

需要 Paseo `>=0.21.3`，在主机的“设置 → 插件”中启用插件；模型指纹检测需要 Node `>=22`。Paseo 的构建步骤通过 `npm ci --omit=dev --ignore-scripts` 安装 `lmfpd-sdk`。

从 Git 安装：

```bash
paseo plugin add git:YatsukiRenka/paseo-plus
```

更新已安装的插件：

```bash
paseo plugin update paseo-plus
```

## 配置

在“设置 → 插件 → Paseo Plus”中配置侧边栏、配置文件、快捷键与 Worktree 相关选项；在“模型指纹”工作台的“设置”标签页配置参考库、定时体检与异常告警。

| 区域 | 设置项 | 默认值 | 行为 |
| --- | --- | --- | --- |
| Paseo Plus | 自动配置注入 | 开启 | 为新建交互式会话应用默认或上次主动选择的配置文件；仍可通过工具栏手动切换。 |
| Paseo Plus | 默认配置文件 | 上次主动选择的配置文件 | 选择新建会话使用的配置文件。尚无记忆记录或目标配置已删除时不应用默认配置。 |
| Paseo Plus | 折叠默认值 | 仅当前设备 | 设置侧栏与看板中子代理、主机和项目的默认折叠状态。 |
| Paseo Plus | 侧边栏快捷键 | 关闭 | 开启后在侧边栏会话标题聚焦时可按单键执行置顶、归档会话与归档工作区；按键可自定义且仅保存在当前设备。 |
| Paseo Plus | Worktree 放入 `.worktree/` | 关闭 | 将新建 Git Worktree 放到 `<仓库根目录>/.worktree/<名称>`。 |
| Paseo Plus | 自动写入 `.git/info/exclude` | 开启 | 仅在启用项目内 Worktree 时生效；写入本地 exclude 条目，不修改仓库 `.gitignore`。 |
| 模型指纹 · 设置 | 加载模式 | 在线 | 在线模式使用主源/镜像/本地缓存，在线加载失败时回退到已配置的离线目录；离线模式只使用本地目录。 |
| 模型指纹 · 设置 | 离线目录 | 空 | 包含 `unified_bank.json` 和 `shared_detector.bin` 的本地目录，带“检查目录”操作。 |
| 模型指纹 · 设置 | 自动更新参考库 | 开启 | 每日检查参考库更新；关闭后仅使用本地缓存。 |
| 模型指纹 · 设置 | 启用定时体检 | 关闭 | 按 6/12/24 小时间隔（默认 24 小时）串行执行标准 3 轮默认思考检测；开启后立即执行到期目标。可多选 Paseo 模型、配置文件与外部预设，已删除目标标记为缺失。 |
| 模型指纹 · 设置 | 静音系统通知 / 告警判定 | 未静音；同家族疑似降级与跨家族疑似替换 | 定时检测命中选中判定时告警并增加未读角标；静音时不弹系统通知，但仍计入未读。 |

## 工作原理与隐私

客户端提供侧边栏会话树、团队看板、输入框配置控件与用量胶囊，以及模型指纹工作台。服务端注册新建交互式会话的配置注入钩子（`agent.create.before`）与 Worktree 目录钩子（`worktree.create.before`），并处理本地用量解析与模型指纹 RPC。

插件读写的数据文件位于 `<PASEO_HOME>/plugin-data/paseo-plus/` 下（未设置 `PASEO_HOME` 时根目录为 `~/.paseo`）：

- `auto-profile.json` 保存上次主动选择的配置文件 ID；旧版 `plugin-data/auto-profile/state.json` 作为读取回退。
- `fingerprint/presets.json` 保存外部 API 预设；`fingerprint/history.json` 保存检测历史；`fingerprint/state.json` 保存未读数、上次告警时间与定时运行记录；`fingerprint/bank-cache.bin` 保存 `lmfpd-sdk` 参考库缓存；`fingerprint/sandbox/` 是 Paseo 指纹探测代理的固定工作目录。
- 主机级或设备级插件设置（自动配置、折叠默认值、侧边栏快捷键、Worktree 目录、模型指纹）通过 Paseo 设置 API 保存。

用量统计只读取本地会话日志，不修改原文件：

- Pi：`PI_CODING_AGENT_DIR` 或 `~/.pi/agent/sessions`
- Codex：`CODEX_HOME` 或 `~/.codex/sessions`
- Claude Code：`CLAUDE_CONFIG_DIR` 或 `~/.claude/projects`
- Antigravity：`~/.gemini/antigravity-cli/conversations/<session-id>.db`
- OpenCode：`$XDG_DATA_HOME/opencode/opencode.db` 或 `~/.local/share/opencode/opencode.db`

配置文件推断还会读取 `<PASEO_HOME>/agents/` 下的 Paseo 代理启动记录。Worktree 钩子只将目标路径改为 `<仓库根目录>/.worktree/<名称>`，并可选向 `.git/info/exclude` 追加 `.worktree/`。

出站网络访问：

- 模型指纹在线模式使用 `lmfpd-sdk` 默认地址 `https://lm.ikale.io/data/` 与 `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/` 下载参考库；离线模式不请求参考库，自定义离线目录仅本地读取。
- 外部 API 指纹检测与自动协议探测只请求用户配置的 API Base URL；Paseo 目标通过 Paseo 后台代理执行，不直接调用提供方 API。
- 插件不发送遥测或其他外部数据；系统通知通过 Paseo 通知 API 发送。

凭据与隐私：

- 预设密钥只保存为 `env:` 环境变量引用或 Windows CurrentUser DPAPI 密文（`ProtectedData`，明文经 stdin 传入），客户端永远拿不到密文。
- 一次性外部 API Key 仅存在于本次运行内存中，入队后清空；预设 Base URL 拒绝内嵌凭据、查询串与片段。
- 历史、导出与错误信息在保存、显示或 JSON 导出前脱敏；导出使用 `stripSecrets`，短 API Key 仅作用于指定文本字段，不改写结构元数据。
- Paseo 插件作为受信任代码运行，能够访问主机资源；`lmfpd-sdk` 运行时依赖由 Paseo 构建步骤 `npm ci --omit=dev --ignore-scripts` 安装。

## 已知限制

- **Paseo 指纹模式注意事项：** Paseo 目标通过编码代理运行，即使禁用工具，代理仍自带系统提示词和工具环境，输出分布可能偏离直连 API，可信度低于外部 API 直测。
- **仅统计排序：** 指纹判定是相对于 Dubias 参考库的闭集统计排序，不是模型身份的密码学证明；参考库外的模型无法可靠识别。
- **仅 Windows 支持 DPAPI：** 加密保存预设密钥依赖 Windows CurrentUser DPAPI；非 Windows 平台只能使用 `env:` 引用或一次性外部 API Key。
- **输入框草稿可见性：** 输入框控件仅在打开模型菜单时挂载，Paseo 输入框 API 不会在发送前暴露草稿的 `systemPrompt` 或内置选择器选中配置。手机与窄窗口草稿需先打开菜单以初始化默认配置；内置选择器选中的配置在首条消息发送后才显示。

## 开发

在项目目录执行：

```bash
npm run typecheck
npm test
npm --prefix dev run capture
```

首次安装本地目录，修改后重新加载：

```bash
paseo plugin install <absolute-path>
paseo plugin reload paseo-plus
```

Paseo 直接编译插件并提供宿主库；开发依赖用于本地检查、测试与截图捕获。测试临时数据存放在 `.temp/`，截图输出到 `.temp/details-check/`。

```text
assets/   文档截图
client/   侧栏、看板、输入框控件、设置与模型指纹工作台
server/   用量解析、钩子、存储与模型指纹运行时
shared/   设置、RPC 契约与纯函数
test/     单元与回归测试
dev/      预览桩、样例数据与 Playwright 截图脚本
```

## 致谢

- [`NightWatcher314/paseo-tree-sidebar`](https://github.com/NightWatcher314/paseo-tree-sidebar)（MIT License）——侧栏会话树构建与紧凑行/连接线约定改编自 `tree-sidebar`，完整许可声明保留在 [shared/tree-sidebar-LICENSE.txt](shared/tree-sidebar-LICENSE.txt)。
- [`Ikaleio/dubias`](https://github.com/Ikaleio/dubias) / [`lmfpd-sdk`](https://www.npmjs.com/package/lmfpd-sdk)（MIT License）——统计模型指纹检测 SDK 与参考库。
- [`MyRemme/magpie-fingerprint`](https://github.com/MyRemme/magpie-fingerprint) ——模型指纹工作台的产品流程灵感来源（面向 Paseo 独立实现）。

## 许可证

MIT + NO CLAUDE (MITNC-1.0) © 2026 YatsukiRenka。详见 [LICENSE](LICENSE)。
