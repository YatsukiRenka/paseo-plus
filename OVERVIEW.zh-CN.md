Paseo Plus 为 Paseo 增加多主机会话树与团队看板、会话与项目用量统计、自动代理配置文件注入、可选项目内 Git Worktree 放置，以及模型指纹检测工作台。侧边栏按主机、项目、工作区与子代理列出会话，支持折叠、活动上浮、置顶与归档操作。团队看板按主机、项目与工作区分组展示会话与用量摘要。输入框控件显示当前配置文件与会话、项目用量胶囊。模型指纹工作台支持 Paseo 已接入 Provider 模型与配置文件的免密检测、外部 4 种协议 API 直测、实时样本进度、历史比对、脱敏 JSON 导出与可选定时体检。界面支持英文与简体中文，并跟随 Paseo 的语言设置。

客户端通过 Paseo 插件客户端 API 注册页面、侧边栏项、输入框项与命令中心操作。新建交互式会话时，服务端的 `agent.create.before` 钩子为输入框控件标记的草稿应用所选代理配置文件的提供方、模型、模式、思考选项、提供方选项与 `systemPrompt`。通过 `create_agent` 创建的子代理、CLI 运行与定时任务没有该标记，因此保持不变。`worktree.create.before` 钩子可将新建 Git Worktree 改到 `<仓库根目录>/.worktree/<名称>`，并可选向 `.git/info/exclude` 追加 `.worktree/`。用量统计读取 Pi、Codex、Claude Code、Antigravity 与 OpenCode 的本地会话日志。模型指纹检测基于 `lmfpd-sdk` / Dubias：Paseo 目标通过禁用工具的后台 Paseo 代理执行，外部目标直接向配置的 API 端点和协议发送请求。参考库加载使用在线主源与镜像、本地缓存或配置的离线目录。

## 设置与要求

需要 Paseo 0.21.3 或更高版本并在主机上启用插件；模型指纹检测需要 Node 22 或更高版本，因为 `lmfpd-sdk` 要求 Node 22。Paseo 的插件构建步骤会执行 `npm ci --omit=dev --ignore-scripts` 安装声明的运行时依赖 `lmfpd-sdk@^0.4.0`。侧边栏、团队看板、用量统计与自动配置功能无需额外账号或令牌；外部 API 指纹目标需要各自的 API Key 或环境变量引用，Paseo 指纹目标使用主机已有提供商。

## 设置与数据访问

- “设置 > 插件 > Paseo Plus”：自动配置注入与默认配置文件、仅当前设备的子代理/主机/项目折叠默认值、可选侧边栏单键快捷键（默认关闭）、可选项目内 `.worktree/` 放置与本地 `.git/info/exclude` 条目（放置默认关闭，exclude 默认开启）。
- 模型指纹工作台“设置”标签页：参考库加载模式（在线或离线）、包含 `unified_bank.json` 与 `shared_detector.bin` 的本地离线目录、每日自动更新参考库、手动刷新与状态、带 6/12/24 小时间隔和目标选择的定时体检、告警判定选择与通知静音。

主机与设备设置通过 Paseo 设置 API 保存。插件本地数据保存在 `<PASEO_HOME>/plugin-data/paseo-plus/`；未设置 `PASEO_HOME` 时根目录为 `~/.paseo`。`auto-profile.json` 保存上次主动选择的配置文件 ID，并保留旧版 `plugin-data/auto-profile/state.json` 的读取回退。`fingerprint/presets.json` 保存外部 API 预设，`fingerprint/history.json` 保存检测历史，`fingerprint/state.json` 保存未读数、上次告警时间与定时运行记录，`fingerprint/bank-cache.bin` 保存 `lmfpd-sdk` 参考库缓存，`fingerprint/sandbox/` 是 Paseo 指纹探测代理的固定工作目录。

用量统计只读取本地会话日志，不修改原文件：Pi 位于 `PI_CODING_AGENT_DIR` 或 `~/.pi/agent/sessions`，Codex 位于 `CODEX_HOME` 或 `~/.codex/sessions`，Claude Code 位于 `CLAUDE_CONFIG_DIR` 或 `~/.claude/projects`，Antigravity 位于 `~/.gemini/antigravity-cli/conversations/<session-id>.db`，OpenCode 位于 `$XDG_DATA_HOME/opencode/opencode.db` 或 `~/.local/share/opencode/opencode.db`。配置文件推断还会读取 `<PASEO_HOME>/agents/` 下的 Paseo 代理启动记录。启用项目内 Worktree 放置时，插件写入目标路径选择，并可选向 `<仓库根目录>/.git/info/exclude` 追加 `.worktree/`。

出站网络访问仅限模型指纹功能：在线参考库加载使用 `lmfpd-sdk` 默认地址 `https://lm.ikale.io/data/` 与 `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/`；离线模式不请求参考库；外部 API 指纹运行与协议探测只请求配置的 API Base URL；Paseo 指纹运行通过主机使用 Paseo 后台代理；通知通过 Paseo 通知 API 发送。插件不发送遥测或其他外部数据。

预设密钥只保存为 `env:` 环境变量引用或 Windows CurrentUser DPAPI 密文，客户端永远拿不到密文。一次性外部 API Key 仅存在于本次运行内存中，入队后清空。预设 Base URL 拒绝内嵌凭据、查询串与片段。历史、JSON 导出与错误文本在保存或输出前脱敏。Paseo 插件作为受信任代码运行，能够访问主机与上述本地文件。

## 限制

Paseo 指纹目标通过编码代理运行，即使禁用工具，代理仍自带系统提示词和工具环境，输出分布可能偏离直连 API，可信度低于外部 API 直测。指纹判定是相对于 Dubias 参考库的闭集统计排序，不是模型身份的密码学证明，参考库外模型无法可靠识别。加密预设存储依赖 Windows CurrentUser DPAPI；非 Windows 平台只能使用 `env:` 引用或一次性外部 API Key。输入框控件仅在打开模型菜单时挂载，Paseo 输入框 API 不会在发送前暴露草稿的 `systemPrompt` 或内置选择器选中配置；通过内置选择器选择匹配配置后显示在首条消息发送后更新，通过插件选择器选择则立即更新。Paseo 指纹定时体检中的 Paseo 模型或配置文件目标需要已连接的 Paseo 主机。插件界面支持英文与简体中文，并跟随 Paseo 的语言设置。
