/**
 * Preset-aware tool visibility, prompt suppression, and MSYS2/Cygwin sandbox
 * failure classification for `dsh-gitbash`. Pure helpers with zero DSH package
 * imports so they can be exercised directly by `node --test`.
 */

/** Presets that never expect host-plane `tool-bash` when inspection is unavailable (legacy DSH). */
const NON_GITBASH_PRESETS = new Set(['chat', 'minimal'])

const TOOL_PWSH_MODULE = '@deepseek-ai/dsh-tool-pwsh'
const TOOL_BASH_MODULE = '@deepseek-ai/dsh-tool-bash'

export const PWSH_GUARD_REASON =
  'pwsh is superseded by the Git Bash plugin (dsh-gitbash): this composition runs shell commands through Git Bash. Use the bash tool, or disable the dsh-gitbash bundle to restore PowerShell.'

export const BASH_HIDDEN_GUARD_REASON =
  'bash is not enabled for this agent preset.'

/**
 * Cygwin/MSYS2 DLL initialization creates both a kernel object directory under
 * `\BaseNamedObjects\msys-...` (DSH 0.3.0+ with token default-DACL grants) and
 * a POSIX signal named pipe (`couldn't create signal pipe` on earlier builds).
 * The confined Windows Low-integrity `WRITE_RESTRICTED` token denies both,
 * terminating `bash.exe` with STATUS_DLL_INIT_FAILED before any command runs.
 */
export const CYGWIN_SANDBOX_EXIT_CODE = 3221225794 // 0xC0000142 STATUS_DLL_INIT_FAILED
export const CYGWIN_SANDBOX_MESSAGE = /couldn't create signal pipe|NtCreateDirectoryObject\([^)]*\\BaseNamedObjects\\/i
export const CYGWIN_SANDBOX_GUIDANCE =
  'Git Bash (MSYS2/Cygwin) cannot initialize under the confined Windows Low-integrity token (denied \\BaseNamedObjects / named pipe). Use the built-in file tools (read/write/edit/apply_patch) for workspace edits, retry this exact bash command with sandbox_permissions "danger-full-access" and a one-sentence justification, or run the session in Full Access or Auto permission mode'

export const GITBASH_HINT = [
  'The bash tool runs Git Bash (MSYS2) locally on this Windows host.',
  'Windows paths (C:\\dir) and POSIX paths (/c/dir) both work; convert between forms with cygpath -w and cygpath -u when a program needs one shape.',
  'Core utilities live under /usr/bin. When invoking native Windows programs from bash, arguments that start with / can be rewritten by MSYS path conversion — prefix the command with MSYS_NO_PATHCONV=1 or double the leading slash for flags.',
  'Under the confined Windows permission presets (read-only, workspace-write), Git Bash (MSYS2) cannot start because the Low-integrity restricted token denies Cygwin kernel objects and named pipes. Prefer the built-in file tools (read, write, edit, apply_patch, glob, grep) for workspace file operations; when a bash call reports that sandbox limitation, retry the exact command once with sandbox_permissions "danger-full-access" and a short justification when approval prompts are enabled. Full-access and Auto permission sessions need no retry.',
].join('\n')

export const GITBASH_HINT_RETIREMENT =
  'The Git Bash plugin is no longer active; its Windows Git Bash guidance no longer applies.'

/** Whether a settled confined run failed because MSYS2/Cygwin could not initialize under Windows ACL confinement. */
export function isCygwinSandboxFailure(exitCode, stderr) {
  const text = typeof stderr === 'string' ? stderr : ''
  if (CYGWIN_SANDBOX_MESSAGE.test(text)) return true
  return exitCode === CYGWIN_SANDBOX_EXIT_CODE && /bash|msys|cygwin/i.test(text)
}

/**
 * Determine how `dsh-gitbash` governs one Agent's shell tools:
 * - `'replace-pwsh'` — keep host-plane `bash`, deny `pwsh` and suppress `tool:pwsh` prompt guidance.
 * - `'keep-preset-bash'` — preset mounts `tool-bash` itself; keep `bash`, no `pwsh` suppression needed.
 * - `'hide-bash'` — preset has no `ctx.shell` tool (e.g. `chat` has no shell; `minimal` owns PTY-backed `persistent-pwsh`),
 *   so hide host-plane `bash`, leave any preset-owned tool untouched, and omit `gitbash-hint`.
 */
export function classifyAgentMode(ctx, agent) {
  const presets = ctx?.get?.('agentPresets')
  if (presets === undefined || agent === undefined) return 'replace-pwsh'

  if (typeof presets.inspectCompositions === 'function' && agent.ctx !== undefined) {
    try {
      const inspected = presets.inspectCompositions(agent.ctx)
      if (Array.isArray(inspected) && inspected.length > 0) {
        const modules = new Set(inspected[0].modules.map(item => item.moduleName))
        if (modules.has(TOOL_PWSH_MODULE)) return 'replace-pwsh'
        if (modules.has(TOOL_BASH_MODULE)) return 'keep-preset-bash'
        return 'hide-bash'
      }
    } catch {}
  }

  let presetId
  try {
    presetId = presets.composedPreset?.(agent.ctx)
    if (presetId === undefined && agent.session !== undefined) {
      presetId = presets.presetForSession?.(agent.session) ?? undefined
    }
  } catch {}
  if (typeof presetId === 'string' && NON_GITBASH_PRESETS.has(presetId)) return 'hide-bash'
  return 'replace-pwsh'
}

/** Whether one Session is currently targeting a non-local execution host (e.g. SSH). */
export function isRemoteExecHost(ctx, session) {
  if (ctx === undefined || session === undefined) return false
  try {
    const wdHost = ctx.get?.('workingDirectory')?.host?.(session)
    if (wdHost !== undefined && wdHost !== null) return true
  } catch {}
  try {
    const selected = ctx.get?.('toolExecHosts')?.selectionOf?.(session)
    if (selected !== undefined && selected !== null) return true
  } catch {}
  return false
}

/** Suppress residual `tool:pwsh` system prompt section in one Agent's scope (DSH 0.2.2-rc.5+). */
export function suppressPwshPrompt(agent) {
  let prompt
  try {
    prompt = agent?.ctx?.get?.('systemPrompt') ?? agent?.ctx?.systemPrompt
  } catch {
    return undefined
  }
  if (typeof prompt?.section !== 'function') return undefined
  const order = typeof prompt.getSectionOrder === 'function'
    ? (prompt.getSectionOrder('TOOL_PWSH') ?? 1010)
    : 1010
  try {
    const dispose = prompt.section({
      name: 'tool:pwsh',
      order,
      interpolate: false,
      text: '',
      replacement: 'The pwsh tool is no longer available. Its guidance no longer applies.',
    })
    return typeof dispose === 'function' ? dispose : undefined
  } catch {
    return undefined
  }
}

/**
 * Manage per-agent tool visibility, guards, and prompt suppression for `dsh-gitbash`.
 * Keeps preset boundaries intact (`chat` stays shell-free, `minimal` keeps its
 * persistent PTY `pwsh`) while seamlessly replacing `tool-pwsh` with Git Bash
 * in `standard`, `cordis`, `ptc`, custom `tool-pwsh` presets, and non-preset compositions.
 */
export function createAgentController(ctx) {
  const HIDE_RETRY_LIMIT = 100
  const agents = new Map()

  const clearRecord = (record) => {
    record.stopRetry?.()
    record.stopRetry = undefined
    if (record.unrestrict !== undefined) {
      try {
        record.unrestrict()
      } catch {}
      record.unrestrict = undefined
    }
    if (record.releasePrompt !== undefined) {
      try {
        record.releasePrompt()
      } catch {}
      record.releasePrompt = undefined
    }
  }

  const applyRestriction = (agent, record, denyName) => {
    if (agents.get(agent) !== record) return true
    try {
      record.unrestrict = agent.ctx.tools.restrict({ deny: [denyName] })
      record.applied = true
      record.stopRetry?.()
      record.stopRetry = undefined
      return true
    } catch (error) {
      if (!/unknown (?:global|inherited) tool/.test(String(error))) {
        ctx.logger?.warn?.(`gitbash: cannot remove ${denyName} for an agent: ${String(error)}`)
        record.applied = true
        return true
      }
      if (record.stopRetry !== undefined) return false
      let attempts = 0
      const onChange = () => {
        attempts += 1
        if (agents.get(agent) !== record || attempts > HIDE_RETRY_LIMIT || applyRestriction(agent, record, denyName)) {
          record.stopRetry?.()
          record.stopRetry = undefined
        }
      }
      record.stopRetry = ctx.on('tools/change', onChange)
      return false
    }
  }

  const reconcile = (agent, record) => {
    if (agents.get(agent) !== record) return
    clearRecord(record)
    const mode = classifyAgentMode(ctx, agent)
    record.mode = mode
    record.applied = false
    if (mode === 'replace-pwsh') {
      record.releasePrompt = suppressPwshPrompt(agent)
      applyRestriction(agent, record, 'pwsh')
    } else if (mode === 'hide-bash') {
      applyRestriction(agent, record, 'bash')
    } else {
      record.applied = true
    }
  }

  const admit = (agent) => {
    if (agents.has(agent)) return
    const record = { mode: 'replace-pwsh', applied: false, unrestrict: undefined, releasePrompt: undefined, stopRetry: undefined }
    agents.set(agent, record)
    reconcile(agent, record)
  }

  const release = (agent) => {
    const record = agents.get(agent)
    if (record === undefined) return
    clearRecord(record)
    agents.delete(agent)
  }

  const resyncAll = () => {
    for (const [agent, record] of agents) reconcile(agent, record)
  }

  const modeOf = (agent) => {
    if (agent === undefined) return 'replace-pwsh'
    const record = agents.get(agent)
    return record !== undefined ? record.mode : classifyAgentMode(ctx, agent)
  }

  const stopGuard = ctx.tools.guard((exec) => {
    if (exec.name === 'pwsh') {
      return modeOf(exec.agent) === 'replace-pwsh' ? PWSH_GUARD_REASON : undefined
    }
    if (exec.name === 'bash' && exec.agent !== undefined && modeOf(exec.agent) === 'hide-bash') {
      return BASH_HIDDEN_GUARD_REASON
    }
    return undefined
  })

  const listens = [
    ctx.on('agent/created', ({ agent }) => admit(agent)),
    ctx.on('agent/disposed', ({ agent }) => release(agent)),
    ctx.on('agent-preset/selected', (sessionId) => {
      const agent = ctx.agents.get?.(sessionId)
      if (agent === undefined) return
      const record = agents.get(agent)
      if (record !== undefined) reconcile(agent, record)
    }),
    ctx.on('app-boot/config-reload', resyncAll),
  ]

  for (const agent of ctx.agents.list()) admit(agent)

  return {
    modeOf,
    hasAgent: agent => agents.has(agent),
    dispose() {
      for (const dispose of listens) {
        try {
          dispose()
        } catch {}
      }
      try {
        stopGuard()
      } catch {}
      for (const record of agents.values()) clearRecord(record)
      agents.clear()
    },
  }
}
