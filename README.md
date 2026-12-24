<div align="center">

# Paseo Plus

Multi-host session tree, team dashboard, session usage analytics, auto-profile injection, in-project worktrees, and model fingerprint detection.

**English** | [简体中文](README.zh-CN.md)

[![Version: v0.2.0](https://img.shields.io/badge/version-v0.2.0-2563eb?style=flat-square)](https://github.com/YatsukiRenka/paseo-plus/tags)
[![Paseo: >=0.21.3](https://img.shields.io/badge/Paseo-%3E%3D0.21.3-2563eb?style=flat-square)](https://paseo.sh/)
[![License: MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-64748b?style=flat-square)](LICENSE)

</div>

## Screenshots

The interface supports English and Simplified Chinese, following Paseo's language setting. All screenshots are rendered from synthetic offline demo fixtures and contain no real hostnames or user data.

**Sidebar session tree and team dashboard**

![Sidebar session tree and team dashboard](assets/sidebar-dashboard-en.png)

**Sidebar context menu**

![Sidebar context menu](assets/sidebar-context-menu-en.png)

**Session usage statistics**

![Session usage statistics](assets/usage-stats-en.png)

**Agent profiles view**

![Agent profiles view](assets/profiles-view-en.png)

**Model fingerprint workbench**

![Model fingerprint workbench](assets/fingerprint-workbench-en.png)

**Model fingerprint running progress**

![Model fingerprint running progress](assets/fingerprint-running-en.png)

**Model fingerprint history**

![Model fingerprint history](assets/fingerprint-history-en.png)

**Model fingerprint settings**

![Model fingerprint settings](assets/fingerprint-settings-en.png)

## Features

- **Multi-host sidebar session tree and team dashboard:** fold hosts, projects, workspaces and subagents; sort active work first; pin session trees; use right-click menus on desktop and long-press archive menus on mobile.
- **Team dashboard:** browse sessions grouped by host, project and workspace, filter by status, and inspect per-session usage summaries.
- **Real-time session and project usage analytics:** read usage for Antigravity, Claude Code, Codex, OpenCode and Pi, and show the active session and project usage in the composer footer pills.
- **Auto-profile injection and memory:** apply a default or last-selected agent profile to new interactive chats, show the active profile in the composer toolbar, and keep subagents, CLI runs and scheduled agents isolated.
- **Sidebar shortcuts and in-project worktrees:** optionally enable single-key sidebar shortcuts for pinning and archive actions, and optionally place new Git worktrees under `<repo>/.worktree/` with a local `.git/info/exclude` entry.
- **Model fingerprint workbench:** use `lmfpd-sdk` / Dubias to test Paseo provider models and profiles without keys or external APIs with four protocols; switch between one and three rounds, watch live sample progress, expand five-language challenges, review six statistical verdicts, use the online primary/mirror/local cache/custom offline reference bank, compare history, export redacted JSON, and run optional 6h/12h/24h serial scheduled checks with native notifications and an unread badge.

## Overview

| Specification | Value |
| --- | --- |
| Version | `0.2.0` |
| Paseo requirement | `>=0.21.3` |
| Node requirement | `>=22` |
| Supported clients | Desktop, Web, iOS, Android |
| Runtime dependencies | `lmfpd-sdk@^0.4.0` |
| Build step | `npm ci --omit=dev --ignore-scripts` |
| License | [MITNC-1.0](LICENSE) |

## Installation

Requires Paseo `>=0.21.3`, plugins enabled on the host under **Settings → Plugins**, and Node `>=22` for model fingerprint detection. The Paseo build step installs `lmfpd-sdk` with `npm ci --omit=dev --ignore-scripts`.

Install from Git:

```bash
paseo plugin add git:YatsukiRenka/paseo-plus
```

Update an installed copy:

```bash
paseo plugin update paseo-plus
```

## Configuration

Open **Settings → Plugins → Paseo Plus** for sidebar, profile, shortcut and worktree settings. Open the **Model Fingerprint** workbench and its **Settings** tab for reference bank, scheduled check and alert settings.

| Area | Setting | Default | Behavior |
| --- | --- | --- | --- |
| Paseo Plus | Auto-profile injection | On | Applies the default or last-selected profile to new interactive chats. Manual selector choices remain available. |
| Paseo Plus | Default profile | Last manually selected profile | Chooses the host profile used for new chats. With no remembered profile or a deleted target, no default is applied. |
| Paseo Plus | Collapse defaults | Device-local | Sets default collapsed state for subagents, hosts and projects in the sidebar and dashboard. |
| Paseo Plus | Sidebar shortcuts | Off | Enables single-key pin, archive-session and archive-workspace shortcuts when a sidebar session title has focus. Keys are configurable and device-local. |
| Paseo Plus | Worktree in `.worktree/` | Off | Places new Git worktrees at `<repoRoot>/.worktree/<name>`. |
| Paseo Plus | Add `.worktree/` to `.git/info/exclude` | On | Writes a local exclude entry without editing `.gitignore`; only active when in-project worktrees are enabled. |
| Model Fingerprint · Settings | Loading mode | Online | Online primary/mirror/cache loading with fallback to the configured offline directory when online loading fails; offline mode uses only the local directory. |
| Model Fingerprint · Settings | Offline directory | Empty | Local directory containing `unified_bank.json` and `shared_detector.bin`; includes a directory check action. |
| Model Fingerprint · Settings | Automatically update reference bank | On | Checks for reference bank updates daily; when off, only local cache is used. |
| Model Fingerprint · Settings | Enable scheduled checks | Off | Runs standard three-round default-thinking checks at 6, 12 or 24 hour intervals (default 24h). Enabling runs due targets immediately, serially. Targets are multi-selected from Paseo models, profiles and external presets; deleted targets are marked missing. |
| Model Fingerprint · Settings | Mute system notifications / Alert verdicts | Unmuted; same-family downgrade and cross-family substitution | Scheduled runs raise alerts and unread badge counts for selected verdicts; muting suppresses system notifications but still counts unread alerts. |

## How it works & privacy

The client contributes the sidebar session tree, team dashboard, composer profile control and usage pills, and the fingerprint workbench. The server registers hooks for new interactive chat profile injection (`agent.create.before`) and worktree placement (`worktree.create.before`), plus local usage parsing and fingerprint RPC handlers.

Local files read and written by the plugin live under `<PASEO_HOME>/plugin-data/paseo-plus/` (when `PASEO_HOME` is unset, `<PASEO_HOME>` is `~/.paseo`):

- `auto-profile.json` stores the remembered last selected profile ID. A legacy `plugin-data/auto-profile/state.json` is read as a fallback.
- `fingerprint/presets.json` stores external API presets; `fingerprint/history.json` stores detection history; `fingerprint/state.json` stores unread count, last alert time and scheduled run metadata; `fingerprint/bank-cache.bin` stores the `lmfpd-sdk` reference bank cache; `fingerprint/sandbox/` is the fixed working directory for Paseo fingerprint probe agents.
- Host plugin settings (auto-profile, disclosure, sidebar shortcuts, worktree placement and fingerprint settings) are stored through Paseo's settings API.

Usage analytics reads local session logs without modifying them:

- Pi: `PI_CODING_AGENT_DIR` or `~/.pi/agent/sessions`
- Codex: `CODEX_HOME` or `~/.codex/sessions`
- Claude Code: `CLAUDE_CONFIG_DIR` or `~/.claude/projects`
- Antigravity: `~/.gemini/antigravity-cli/conversations/<session-id>.db`
- OpenCode: `$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db`

Profile inference also reads Paseo agent launch records under `<PASEO_HOME>/agents/`. The worktree hook only changes the worktree target path to `<repoRoot>/.worktree/<name>` and optionally appends `.worktree/` to `.git/info/exclude`.

Outbound network access:

- Model fingerprint reference bank download uses the default `lmfpd-sdk` URLs `https://lm.ikale.io/data/` and `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/` when online mode is used. Offline mode makes no reference bank requests. A user-configured offline directory is read locally.
- External API fingerprint runs and automatic protocol probes send requests only to the configured API Base URL. Paseo fingerprint targets run through Paseo background agents instead of direct provider calls.
- The plugin sends no telemetry or other outbound data. Notifications are sent through Paseo's notification API.

Credentials and privacy:

- Saved preset keys are stored only as `env:` environment variable references or Windows CurrentUser DPAPI ciphertext (`ProtectedData`, plaintext passed over stdin). The client never receives ciphertext.
- One-off external API keys live only in memory for the run and are cleared after the run is queued. Preset Base URLs reject embedded credentials, query strings and fragments.
- History, exports and error messages are redacted before persistence, display or JSON export. Export uses `stripSecrets`, and short API keys are applied only to targeted text fields rather than structural metadata.
- Paseo plugins run as trusted code with access to the host. `lmfpd-sdk` runtime dependency installation is performed by the Paseo build step `npm ci --omit=dev --ignore-scripts`.

## Known limitations

- **Paseo fingerprint mode caveat:** Paseo targets run through Paseo coding agents, which carry their own system prompts and tool environment even with tools denied. Their output distribution may differ from direct API calls, so confidence is lower than direct external API testing.
- **Statistical ranking only:** fingerprint verdicts are closed-set statistical rankings against the Dubias reference bank, not cryptographic proof of model identity. Models outside the reference bank cannot be identified reliably.
- **Windows-only DPAPI:** encrypted preset storage uses Windows CurrentUser DPAPI. On non-Windows platforms only `env:` references or one-off external API keys are available.
- **Composer draft visibility:** composer controls mount when the model menu is opened, and Paseo's composer API does not expose a draft's `systemPrompt` or built-in picker selection before sending. Opening the menu initializes profile defaults on mobile and compact drafts; built-in picker selections appear after the first message.

## Development

From the project directory:

```bash
npm run typecheck
npm test
npm --prefix dev run capture
```

Install the local folder once, then reload it after edits:

```bash
paseo plugin install <absolute-path>
paseo plugin reload paseo-plus
```

Paseo compiles the plugin and provides host libraries. Development dependencies support local checks, tests and screenshot capture. Tests store temporary data in `.temp/`, and capture screenshots are written to `.temp/details-check/`.

```text
assets/    Documentation screenshots
client/    Sidebar, dashboard, composer controls, settings and fingerprint workbench
server/    Usage parsers, hooks, storage and fingerprint runtime
shared/    Settings, RPC contracts and pure helpers
test/      Unit and regression tests
dev/       Preview stubs, fixtures and Playwright capture scripts
```

## Acknowledgments

- [`NightWatcher314/paseo-tree-sidebar`](https://github.com/NightWatcher314/paseo-tree-sidebar) (MIT License) — sidebar tree building and compact row/connector conventions adapted from `tree-sidebar`; the full notice is preserved in [shared/tree-sidebar-LICENSE.txt](shared/tree-sidebar-LICENSE.txt).
- [`Ikaleio/dubias`](https://github.com/Ikaleio/dubias) / [`lmfpd-sdk`](https://www.npmjs.com/package/lmfpd-sdk) (MIT License) — statistical model fingerprint detection SDK and reference bank.
- [`MyRemme/magpie-fingerprint`](https://github.com/MyRemme/magpie-fingerprint) — product workflow inspiration for the model fingerprint workbench (independently implemented for Paseo).

## License

MIT + NO CLAUDE (MITNC-1.0) © 2026 YatsukiRenka. See [LICENSE](LICENSE).
