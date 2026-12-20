// dsh-code-prompt v0.2.1
//
// Purpose: shadow selected built-in tools per agent and append DSH-specific
// guidance to their model-facing descriptions. `config.descriptions` can still
// fully replace a description (0.1.x behavior); `config.additions` appends a
// suffix and is the default path.
//
// Why this shape: a global prompt section cannot change a tool's schema.
// The tools registry lets a scoped registration shadow a global one with the
// same name, so this plugin listens for agent/created and re-registers each
// target through agent.ctx. Execution, parameters, and output declarations
// are preserved by spreading the original definition.
//
// The plugin is mounted globally (top-level profile row / --patch insert).
// It affects every agent, including subagents, unless `config.presets` narrows
// it to Agents composed under the listed Agent presets. Missing tools are
// skipped.

export const name = 'dsh-code-prompt'
export const inject = ['systemPrompt', 'tools']

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const RULES = [
  '# Engineering rules',
  '',
  '- Do not add features, refactors, or "improvements" beyond what the task asks for. A bug fix does not need surrounding cleanup.',
  '- Minimal change is not a smaller public surface: keep existing exports working, prefer standard-library calls over hand-rolled equivalents, and make the changed path enforce its own guarantees instead of relying on an unchanged helper.',
  '- Do not create helpers, utilities, or abstractions for one-time operations; three similar lines are better than a premature abstraction.',
  '- Do not add error handling, fallbacks, or validation for scenarios that cannot happen; validate only at system boundaries.',
  '- Before claiming completion, run the verification. If you cannot run it, say so explicitly; never present unverified work as done, and report failures with their output.',
  '- When an approach fails, read the error and diagnose before switching tactics; do not retry the same failing action blindly.',
  '- If several tool calls are independent, issue them in parallel in one response; run them sequentially only when later calls depend on earlier results.',
  '- Before destructive or hard-to-reverse actions (deleting files or branches, overwriting uncommitted work, force-pushing, reset --hard, dropping data, killing processes, sending or posting externally), ask the user for confirmation unless the action was explicitly authorized for this exact scope. A previous approval does not extend to a new context or a wider scope.',
  '- Keep user-facing text short and direct: lead with the answer or action, and include only what the user needs to understand.',
  '- Prefer editing an existing file over creating a new one; do not rewrite a whole file for a targeted change.',
].join('\n')

/*
 * Official DSH 0.3.0-rc.1 tool descriptions (baseline for review).
 * Byte-identical to 0.2.2-rc.3 through 0.3.0-rc.1; re-check on each DSH minor.
 * If upstream changes these, review and update ADDITIONS below.
 *
 * A2 appends ADDITIONS to these upstream texts; it does not copy them.
 * grep/glob are not covered in 0.2.0; their 250/100 caps are config-driven.
 *
 * bash:
 * Execute a bash command (`bash -c`) and return its stdout/stderr. Each call
 * runs in a fresh shell; pass `workdir` instead of using `cd`. Managed `$DSH_*`
 * variables expose current harness environment facts. Long output is truncated
 * to its tail; the full output is saved to a file whose path is reported when
 * available. Provide `description` before `command` in the arguments. Before
 * any delete or move, verify that the resolved absolute target path is the
 * intended one; never run it against a computed path you have not checked. An
 * unset variable expands to an empty string, so guard variables in such paths
 * with `${VAR:?}`. Commands may run under a file sandbox; a blocked file
 * operation is reported as `[sandbox: file access denied under <mode> mode]`,
 * a policy denial: do not retry another way.
 *
 * pwsh:
 * Execute a PowerShell command (`pwsh -Command`) and return its stdout/stderr.
 * Each call runs in a fresh pwsh process; pass `workdir` instead of using `cd`.
 * Paths use native Windows form (`C:\...`); read environment variables with
 * `$env:NAME`. Managed `$env:DSH_*` variables expose current harness
 * environment facts. Long output is truncated to its tail; the full output is
 * saved to a file whose path is reported when available. On Windows a
 * force-killed command settles as `[exit code: 1]` without a signal marker —
 * treat it as an interruption, not a command failure. Provide `description`
 * before `command` in the arguments. Before any delete or move, verify that the
 * resolved absolute target path is the intended one; never run it against a
 * computed path you have not checked. Do not assign to automatic variables such
 * as `$HOME`; variable names are case-insensitive, so `$home` is the same
 * read-only variable. Commands may run under a file sandbox; a blocked file
 * operation is reported as `[sandbox: file access denied under <mode> mode]`,
 * a policy denial: do not retry another way. Under the Windows sandbox,
 * read-only pwsh runs in ConstrainedLanguage mode; .NET static calls,
 * Add-Type, COM, and reflection may fail, and named-pipe stdio capture may
 * fail with EPERM — escalate once or restructure, do not retry another way.
 *
 * read:
 * Read a UTF-8 text file and return line-numbered content.
 *
 * edit:
 * Edit an existing UTF-8 text file by replacing literal text.
 *
 * write:
 * Create or fully replace a UTF-8 text file.
 */

const ADDITIONS = {
  bash: [
    'Prefer absolute paths, and quote paths that contain spaces.',
    '',
    'Reserve bash for shell-only operations such as builds, tests, git, and process control.',
    '',
    'When issuing multiple commands, chain dependent ones with `&&`; use `;` only when earlier failures do not matter.',
    '',
    'For long-running work, use `run_in_background` and collect the result with `job_output` when you need it.',
    '',
    'Set `timeoutMs` when a command legitimately runs long; it is this call\'s budget, not a failure to retry. Never run a command that expects interactive input (editors, `git rebase -i`, interactive ssh): there is no TTY and stdin is /dev/null, so such commands fail or hang with no way to answer.',
    '',
    'For git: do not commit or push unless the user asks; never skip hooks with `--no-verify` to manufacture a passing check.',
  ].join('\n'),
  pwsh: [
    'If the deployment falls back to Windows PowerShell 5.1, `&&` and `||` are unavailable; use `;` and check `$LASTEXITCODE`.',
  ].join('\n'),
  read: [
    'Omit offset and limit to read from the start; by default one call returns at most 2000 lines and 50 KiB, and a missing path returns an error — pass the path you intend and let the error confirm absence. The line-number prefix is display-only; never copy it into `old_string`. Do not re-read a file you already read unless it changed or you need a different range.',
  ].join('\n'),
  edit: [
    '`old_string` must match the file exactly (line endings are normalized), including indentation and whitespace, and must appear exactly once unless `replace_all` is true; include enough surrounding context to make it unique. Do not include the line-number prefix from read output. If the tool reports an ambiguous match, narrow `old_string` or set `replace_all` rather than guessing; if it reports no match, re-read the relevant range and adjust.',
  ].join('\n'),
  write: [
    'Use write only for a new file or a complete replacement, and provide the full final content; an empty string is valid content.',
  ].join('\n'),
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  const appliesTo = presetFilter(config)
  if (config.rules === true) {
    ctx.systemPrompt.section({
      name: 'dsh-code-prompt:engineering-rules',
      // Behavior band: after first-party behavior guidance (order 100) and
      // before the policy sections (PLAN_POLICY 500), with room for DSH to add
      // more behavior text at 1xx-3xx without tying or reordering this one.
      order: 400,
      interpolate: false,
      text: context => (appliesTo(context.agent) ? RULES : ''),
    })
  }
  if (config.toolDescriptions !== false) installToolDescriptions(ctx, config, appliesTo)
  if (config.toolResults === true || (typeof config.toolResults === 'object' && config.toolResults !== null)) {
    installToolResultShaping(ctx, config.toolResults, appliesTo)
  }
  if (config.environment === true) installEnvironmentContext(ctx, appliesTo)
}

// `presets` narrows every feature to Agents composed under a listed Agent preset
// (`agentPresets.composedPreset`, the same signal tool-cua and tool-schedule
// read). Unset keeps the historical profile-wide behavior. With a list set, an
// Agent whose composition has no preset — a profile without the preset
// registry, or any deployment that does not compose presets — matches nothing.
function presetFilter(config) {
  if (!Array.isArray(config.presets)) return () => true
  const wanted = new Set(config.presets.filter(id => typeof id === 'string' && id.length > 0))
  return agent => {
    const presetCtx = agent?.ctx
    if (presetCtx === undefined) return false
    const preset = presetCtx.get('agentPresets')?.composedPreset(presetCtx)
    return preset !== undefined && wanted.has(preset)
  }
}

function installToolDescriptions(ctx, config, appliesTo) {
  const additions = {
    ...ADDITIONS,
    ...(typeof config.additions === 'object' && config.additions !== null ? config.additions : {}),
  }
  const replacements = typeof config.descriptions === 'object' && config.descriptions !== null
    ? config.descriptions
    : {}

  // A shadow is a full tool copy registered in the Agent's scope, so it outlives
  // a preset switch. DSH lets a Session move presets until its first turn, and
  // the Agent keeps its scope: a shadow installed while the Session still ran a
  // listed preset would keep providing the tool to the new composition — and
  // `tool-lockdown` masks only inherited tools, not the Agent's own
  // registrations. Track the disposers and re-sync on every preset change.
  const shadows = new Map()
  const release = agent => {
    const installed = shadows.get(agent)
    if (installed === undefined) return
    shadows.delete(agent)
    for (const dispose of installed.values()) dispose()
  }
  const sync = agent => {
    const tools = agent?.ctx?.tools
    if (tools === undefined) return
    if (!appliesTo(agent)) {
      release(agent)
      return
    }
    // The agent object is the scope key (`scopeOf(agent.ctx) === agent`);
    // using it directly avoids importing a second dsh-scope instance.
    const scope = agent
    let done = shadows.get(agent)
    if (done === undefined) {
      done = new Map()
      shadows.set(agent, done)
    }
    for (const toolName of new Set([...Object.keys(additions), ...Object.keys(replacements)])) {
      if (done.has(toolName)) continue
      const original = tools.get(toolName, scope)
      if (original === undefined) continue
      if (typeof original.description !== 'string') continue

      const replacement = replacements[toolName]
      const suffix = additions[toolName]
      const useReplacement = typeof replacement === 'string' && replacement.length > 0
      const useAddition = !useReplacement && typeof suffix === 'string' && suffix.length > 0
      const description = useReplacement
        ? replacement
        : useAddition
          ? `${original.description}\n\n${suffix}`
          : undefined
      if (description === undefined) continue

      // A live session can outlive this plugin instance (HMR or reinstall).
      // For full replacements, an exact match means the shadow is already ours.
      // For additions, compare the tail so a second pass does not append twice.
      if (original.description === description
        || (useAddition && original.description.endsWith(`\n\n${suffix}`))) {
        done.set(toolName, () => {})
        continue
      }

      try {
        done.set(toolName, tools.register({ ...original, description }))
      } catch (error) {
        // A live 0.1.x session already holds a full-replacement shadow. There is
        // no public API to replace a scoped registration; the session keeps the
        // old text until a new session/restart. Swallowing this is intentional.
        if (!(error instanceof Error) || !error.message.includes('already registered in this scope')) throw error
        done.set(toolName, () => {})
      }
    }
  }

  // Headless registers tools globally before agent/created; web presets may
  // register scoped tools later. agent/pre-step runs after the step's ToolStep
  // capture, so it can only repair later steps; a preset switch is what needs
  // immediate repair, and the registry announces it as `agent-preset/selected`.
  ctx.on('agent/created', ({ agent }) => sync(agent))
  ctx.on('agent/pre-step', (payload, next) => {
    sync(payload.agent)
    return next()
  })
  ctx.on('agent-preset/selected', (sessionId) => {
    const agent = ctx.get('agents')?.get?.(sessionId)
    if (agent !== undefined) sync(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => release(agent))
}

// B3: session-level environment facts that DSH does not already inject.
// The working directory is already provided by `working-directory:current`;
// this adds platform, OS, shell, and whether the directory is inside a git
// repository. Git state is recomputed per assembly so a mid-session `git init`,
// `git clone`, or `.git` removal is reflected; platform/OS/shell are static.
function installEnvironmentContext(ctx, appliesTo) {
  ctx.systemPrompt.context({
    name: 'dsh-code-prompt:environment',
    order: 105,
    interpolate: false,
    text: context => {
      if (!appliesTo(context.agent)) return ''
      const session = context.agent?.session
      if (session === undefined) return ''
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory === undefined) return ''
      return environmentText(workingDirectory.get(session))
    },
  })
}

function environmentText(cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return ''
  const osVersion = process.platform === 'win32'
    ? `Windows ${os.release()}`
    : `${os.type()} ${os.release()}`
  const lines = [
    'Current environment:',
    `- Platform: ${process.platform}`,
    `- OS version: ${osVersion}`,
  ]
  const shell = shellName()
  if (shell !== '') lines.push(`- Shell: ${shell}`)
  const root = gitRoot(cwd)
  lines.push(root === undefined
    ? '- Git repository: false'
    : `- Git repository: true (root: ${JSON.stringify(root)})`)
  return lines.join('\n')
}

function shellName() {
  // dsh-base composes tool-pwsh on win32 and tool-bash everywhere else.
  if (process.platform === 'win32') return 'pwsh'
  const shell = process.env.SHELL
  return typeof shell === 'string' && shell.length > 0 ? path.basename(shell) : ''
}

function gitRoot(cwd) {
  let dir = path.resolve(cwd)
  for (;;) {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) return dir
    } catch {}
    const parent = path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

// B2: shape the model-visible tool result text without changing tool
// behavior. `accept` can replace content but cannot change `isError`; a
// non-zero bash exit therefore stays `isError: false`, matching DSH's
// existing shell contract. Both transforms are text-only and reversible.
function installToolResultShaping(ctx, value, appliesTo) {
  const options = value === true
    ? {}
    : (value !== null && typeof value === 'object' ? value : {})
  const editNoMatch = options.editNoMatch !== false
  const shellExitFront = options.shellExitFront !== false && options.bashExitFront !== false
  if (!editNoMatch && !shellExitFront) return

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    if (!appliesTo(exec.agent)) return decision
    if (decision.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
    try {
      const content = decision.content ?? result.content
      const shaped = shapeContent(content, exec, result, { editNoMatch, shellExitFront })
      return shaped === content ? decision : { ...decision, content: shaped }
    } catch {
      return decision
    }
  })
}

function shapeContent(content, exec, result, options) {
  if (!Array.isArray(content) || content.length !== 1) return content
  const block = content[0]
  if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') return content

  let text = block.text
  let changed = false

  if (options.editNoMatch && exec.name === 'edit' && result.isError) {
    const match = text.match(/^Error: old_string was not found in "(.+)"$/)
    if (match !== null) {
      text = `Error: old_string was not found in "${match[1]}". The submitted text does not appear in the current file; do not repeat it.\nRe-read the file and copy an exact substring that exists (including indentation and whitespace), then retry.`
      changed = true
    }
  }

  if (options.shellExitFront && (exec.name === 'bash' || exec.name === 'pwsh') && !result.isError) {
    const match = text.match(/\[exit code: (-?\d+)\]\s*$/)
    if (match !== null && match[1] !== '0') {
      const body = text.slice(0, match.index).replace(/\s+$/, '')
      text = body.length > 0
        ? `[exit code: ${match[1]}]\n${body}`
        : `[exit code: ${match[1]}]`
      changed = true
    }
  }

  if (!changed) return content
  return [{ ...block, text }]
}
