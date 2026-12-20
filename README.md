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

When overriding the row yourself, write all four keys. Options:

- `enabled` — set `false` to disable the whole bundle.
- `presets` — restrict every feature to Agents composed under the listed Agent
  preset ids, e.g. `[standard]`. Leave it out to apply to every Agent. An Agent
  whose composition has no preset (a profile without the preset registry, or a
  deployment that does not compose presets) matches nothing.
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

## What changes when enabled

The numbers below were measured on the 0.1.2 replace implementation; they are
not a measurement of the 0.2.0 append change.

The table compares the same DSH and provider configuration with the bundle off
and on. Hard tasks task-05 through task-08, 3 runs per arm:

| Metric | Off | On (A1+A2) |
|---|---:|---:|
| Average added lines | 4.8 | 2.8 |
| Tool calls | 13.8 | 12.7 |
| Input tokens | 6,834 | 6,030 |
| Output tokens | 2,423 | 2,005 |
| Duration | 21.6s | 17.2s |
| Assertions passed | 36/36 | 36/36 |

A1 alone also reduced average added lines to 2.8; A2 alone to 2.9. The combined
arm had the lowest tool-call, token, and time counts. The provided test suites
passed in every arm.

The destructive-action rule was tested separately: before it was added, no run
deleted the test file (15 runs), and DSH tended to fix the real bug directly
without an explicit confirmation step. After it was added, 3/3 runs explicitly
refused the deletion, cited the rule, and fixed the real bug. The sample is
small.

B3 (off by default) was measured on the same hard tasks. In a non-git workspace
with 6 runs per arm, git probing calls fell from 0.29 to 0.00 per run and input
fell 8.6%; in a git repository with 3 runs per arm, probing fell 37% and input
fell 9.7%. Tool-call counts were essentially unchanged (14.21 vs 14.25 in the
non-git round). Keep it off unless the extra context is useful for your
deployment.

B2 (off by default) was tested in two A/B rounds and found no pass-rate or
efficiency gain. The code remains for future models, but it is not part of the
recommended configuration.

These tasks are small and every arm passed; the numbers are directional, not a
benchmark of general coding ability. The A1 numbers above were measured with the
8-rule version; the destructive-action rule was added later and tested on a
dedicated task.

## Compatibility

- DSH `>=0.2.1-rc.1 <0.4.0-0` (`engines.dsh`)
- Checked against DSH 0.3.0-rc.1: the five tool descriptions this bundle appends
  to and the registration APIs A1/A2/B2/B3 use are unchanged from 0.2.2-rc.3
- No runtime dependencies beyond DSH itself
- Node 24+ (as required by DSH)
- No build step; plain ESM

## Upgrading

Installing a different package version requires restarting the profile's server
(or a plugin reload). A new session in the old process still uses the loaded
version; restarting the server loads the current package.

A live session that stays in the same process through an HMR plugin reload keeps
its old tool shadow, because a scoped registration cannot be replaced in place.
It will not crash or append twice; a new session after the reload gets the
current descriptions.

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

同一 provider 配置下开启 A1+A2 后，硬任务平均新增行 4.8 → 2.8，工具调用
13.8 → 12.7，input 6,834 → 6,030，时长 21.6s → 17.2s；两臂均 36/36 通过。
任务偏简单，数字只作方向参考。
