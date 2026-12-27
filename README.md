# dsh-code-prompt

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness) [![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/mashago/dsh-code-prompt)

Claude-Code-style prompt, tool-description, and environment-context levers for
DeepSeek Harness (DSH).

`dsh-code-prompt` is a DSH bundle that adds global engineering rules, appends
DSH-specific guidance to selected tool descriptions (or fully replaces them when
configured), and optionally shapes tool results or injects environment facts. It
does not change tool implementations, parameter schemas, sandbox behavior, or
filesystem semantics.

## Features

| Feature | What it does | Default |
|---|---|---|
| A1 Engineering rules | Ten global rules: minimal change, keep the public surface and use built-ins, no one-off abstraction, no impossible-scenario defenses, verify before done, diagnose before retry, parallel independent calls, confirm destructive actions, concise output, edit over rewrite | on |
| A2 Tool descriptions | Appends DSH-specific guidance to `bash`, `read`, `edit`, and `write`; adds a Windows PowerShell 5.1 note to `pwsh`. `descriptions` can fully replace a tool description instead | on |
| B2 Result shaping | Front-loads shell exit codes and adds an edit no-match hint | off |
| B3 Environment context | Adds platform, OS version, shell, and git repository to the session context | off |

A/B/C/D are intervention surfaces used to organize the bundle: A = static prompt
text, B = runtime context and tool results, C = model call parameters, D = tool
implementation. This bundle covers A and the plugin-friendly parts of B; C and D
are outside its scope.

## Install

From npm:

```sh
dsh plugin --profile web add dsh-code-prompt
```

Replace `web` with your profile name if you use another profile.

From a local checkout:

```sh
cd dsh-code-prompt
dsh plugin --profile <profile> add -w .
```

Add `-w` when the profile's `pnpm-workspace.yaml` makes it a workspace root.
The bundle has no runtime dependencies beyond DSH itself.

## Configuration

The bundle installs one profile row:

```yaml
- id: dsh-code-prompt
  config:
    rules: true
    toolDescriptions: true
    toolResults: false
    environment: false
```

When overriding the row yourself, write the four switches (`rules`,
`toolDescriptions`, `toolResults`, `environment`); the remaining keys are
optional. Options:

- `enabled` — set `false` to disable the whole bundle.
- `presets` — restrict every feature to Agents composed under the listed Agent
  preset ids, e.g. `[standard]`. Leave it out to apply to every Agent. An Agent
  whose composition has no preset (a profile without the preset registry, or a
  deployment that does not compose presets) matches nothing. A Session that
  switches presets before its first turn releases the tool shadows installed
  under the previous preset, so the new preset's own tools are used.
- `rules` — enable A1 with `true`.
- `toolDescriptions` — set `false` to disable A2.
- `descriptions` — per-tool **full replacement** text (0.1.x-compatible),
  e.g. `{ bash: '...' }`.
- `additions` — per-tool **suffix** appended to the upstream description,
  e.g. `{ read: '...' }`. Defaults to the bundle's built-in suffixes. If a tool
  is set in both, `descriptions` wins. Set a tool to `''` in `additions` to
  keep only the upstream description for that tool.
- `toolResults` — B2; `true`, or an object such as
  `{ editNoMatch: true, shellExitFront: true }` (`bashExitFront` is accepted as
  an alias for `shellExitFront`).
- `environment` — enable B3 with `true`.

## Windows

On Windows DSH registers `pwsh` instead of `bash`. A2 appends a short 5.1 note
to the upstream pwsh description, B2 front-loads pwsh exit codes, and B3 reports
`Shell: pwsh`.

PowerShell 7 is recommended but not required. If it is absent, DSH falls back to
Windows PowerShell 5.1: `&&` and `||` are unavailable there, so use `;` and check
`$LASTEXITCODE`. The B3 `Shell:` line names the DSH tool, not the underlying
executable.

## Evidence

### 2026-12 — DSH 0.3.0-rc.4, deepseek-v4.1-flash

Twelve spec-complete tasks, each shipped with a README specification and a
hidden test set that the model never sees. Two runs per arm, only the bundle
toggled:

| Metric | Off | On |
|---|---:|---:|
| Visible + hidden tests | 24/24 runs pass | 24/24 runs pass |
| Test-file changes | 0 | 0 |
| Added lines per run | 29.4 | 23.6 |

A blind judge (Qwen4 Max, xhigh; three votes per task) preferred the bundle on
4 of 12 tasks, preferred off on 2, and tied on 6. Before the public-surface
rule was added, the same judge preferred the bundle on none and off on four.

These tasks are small and every arm passed, so the numbers measure style and
efficiency, not general coding ability.

### 2025-11 — 0.1.x era (historical)

The original measurements used the 0.1.2 whole-description *replacement* and the
eight-rule text; they are not a measurement of the current append-based A2:

- Hard matrix task-05..08: added lines 4.8 → 2.8, tool calls 13.8 → 12.7,
  input tokens 6,834 → 6,030, duration 21.6s → 17.2s; 36/36 assertions passed
  in every arm.
- B3 (off by default): git probing calls 0.29 → 0.00 per run and input −8.6%
  in a non-git workspace (6 runs/arm); −37% and −9.7% inside a git repository
  (3 runs/arm).
- B2 (off by default): two A/B rounds found no pass-rate or efficiency gain.
- Destructive rule: 3/3 runs refused a test deletion and fixed the real bug
  after the rule was added; the sample is small.

## Compatibility

- DSH `>=0.2.1-rc.1 <0.5.0-0` (`engines.dsh`)
- Checked against DSH 0.3.0-rc.4 at runtime and 0.4.0-rc.1 by source review: the five
  tool descriptions this bundle appends to and the registration APIs A1/A2/B2/B3 use
  are unchanged from 0.2.2-rc.3
- No runtime dependencies beyond DSH itself
- Node 24.22+ (as required by DSH 0.3.x)
- No build step; plain ESM

## Upgrading

Installing a different package version normally requires restarting the
profile's server. A linked checkout can also be replaced through an HMR reload
(a profile-patch edit triggers the recomposition), but a live session keeps the
tool shadows it already registered: those are full tool definitions in the
Agent scope and cannot be replaced in place. A new session gets the current
descriptions; switching presets before the first turn releases them.

## Development

```sh
node --check index.js
npm pack --dry-run
```

## License

MIT. This is a third-party bundle, not an official DeepSeek package. It is not
affiliated with Anthropic; Claude Code is a trademark of Anthropic PBC.

## 中文简介

`dsh-code-prompt` 是一个 DSH bundle：10 条全局工程规则、4 个工具的描述追加
（`bash` / `read` / `edit` / `write`，另在 Windows 给 `pwsh` 追加 5.1 提示），
以及默认关闭的工具结果整形和环境上下文。`descriptions` 可整段替换，
`additions` 可覆盖追加文本。它不改工具实现、参数 schema、sandbox 或文件系统语义。
`presets` 可把以上全部特性限制在指定 preset（如 `[standard]`），不配则维持对所有 Agent 生效。
在会话第一轮之前切换 preset 会撤掉旧 preset 下安装的工具描述影子。

2026-12 在 DSH 0.3.0-rc.4 上用 12 道规格题测过：两臂测试全部通过，开启插件后
平均新增行 29.4 → 23.6；盲评（Qwen4 Max）12 题中插件胜 4、平 6、负 2。
旧版（0.1.x replace 时代）的数字见英文 Evidence 的历史部分。
