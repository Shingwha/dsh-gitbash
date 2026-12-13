import assert from 'node:assert/strict'
import test from 'node:test'
import { candidateGitBashPaths, resolveGitBashPath } from '../src/resolve.js'
import {
  CYGWIN_SANDBOX_EXIT_CODE,
  classifyAgentMode,
  createAgentController,
  isCygwinSandboxFailure,
  isRemoteExecHost,
} from '../src/policy.js'

function createBus() {
  const listeners = new Map()
  return {
    on(event, fn) {
      const set = listeners.get(event) ?? new Set()
      listeners.set(event, set)
      set.add(fn)
      return () => { set.delete(fn) }
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args)
    },
    count(event) {
      return listeners.get(event)?.size ?? 0
    },
  }
}

function makeAgent(id, { failFirstRestrict } = {}) {
  const restrictions = []
  const sections = []
  let restrictCalls = 0
  const agent = {
    id,
    session: { id },
    ctx: {
      tools: {
        restrict(filter) {
          restrictCalls += 1
          if (failFirstRestrict && restrictCalls === 1) throw new Error(failFirstRestrict)
          const entry = { filter, active: true }
          restrictions.push(entry)
          return () => { entry.active = false }
        },
      },
      systemPrompt: {
        getSectionOrder: key => (key === 'TOOL_PWSH' ? 1010 : 1000),
        section(spec) {
          const entry = { spec, active: true }
          sections.push(entry)
          return () => { entry.active = false }
        },
      },
    },
  }
  return {
    agent,
    activeRestrictions: () => restrictions.filter(r => r.active).map(r => r.filter),
    activeSections: () => sections.filter(s => s.active).map(s => s.spec),
  }
}

test('resolveGitBashPath prefers explicit bashPath, skips WindowsApps, and falls back to bash off Windows', () => {
  assert.equal(resolveGitBashPath('D:\\Custom\\bash.exe', {}, 'win32', () => false), 'D:\\Custom\\bash.exe')
  assert.equal(resolveGitBashPath('', {}, 'linux', () => false), 'bash')

  const env = {
    ProgramFiles: 'C:\\Program Files',
    PATH: 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps;D:\\PortableGit\\cmd',
  }
  const existing = new Set([
    'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe'.toLowerCase(),
    'D:\\PortableGit\\cmd\\git.exe'.toLowerCase(),
    'D:\\PortableGit\\bin\\bash.exe'.toLowerCase(),
  ])
  const exists = candidate => existing.has(candidate.toLowerCase())
  const candidates = candidateGitBashPaths(env, exists)
  assert.ok(!candidates.some(p => /windowsapps/i.test(p)), 'WindowsApps alias is excluded')
  assert.equal(resolveGitBashPath('', env, 'win32', exists), 'D:\\PortableGit\\bin\\bash.exe')

  assert.throws(() => resolveGitBashPath('', {}, 'win32', () => false), /no Git Bash/)
})

test('isCygwinSandboxFailure recognizes both 0.3.0 NtCreateDirectoryObject and legacy signal-pipe errors', () => {
  assert.equal(
    isCygwinSandboxFailure(
      CYGWIN_SANDBOX_EXIT_CODE,
      '0 [main] bash (6468) C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe: *** fatal error - NtCreateDirectoryObject(\\BaseNamedObjects\\msys-2.0S5-1888ae32e00d56aa): 0xC0000022\n',
    ),
    true,
  )
  assert.equal(isCygwinSandboxFailure(1, "fatal error - couldn't create signal pipe"), true)
  assert.equal(isCygwinSandboxFailure(CYGWIN_SANDBOX_EXIT_CODE, 'msys-2.0.dll init failed'), true)
  assert.equal(isCygwinSandboxFailure(1, 'bash: foo: command not found'), false)
  assert.equal(isCygwinSandboxFailure(0, ''), false)
})

test('classifyAgentMode inspects active preset modules on 0.3.0+ and falls back to preset ids on older DSH', () => {
  const standardAgent = { ctx: { tag: 'standard' } }
  const chatAgent = { ctx: { tag: 'chat' } }
  const minimalAgent = { ctx: { tag: 'minimal' } }
  const customBashAgent = { ctx: { tag: 'custom-bash' } }

  const moduleTable = new Map([
    [standardAgent.ctx, [{ id: 'standard', modules: [{ moduleName: '@deepseek-ai/dsh-tool-pwsh' }] }]],
    [chatAgent.ctx, [{ id: 'chat', modules: [{ moduleName: '@deepseek-ai/dsh-tool-web' }] }]],
    [minimalAgent.ctx, [{ id: 'minimal', modules: [{ moduleName: '@deepseek-ai/dsh-tool-pwsh-persistent' }] }]],
    [customBashAgent.ctx, [{ id: 'custom', modules: [{ moduleName: '@deepseek-ai/dsh-tool-bash' }] }]],
  ])
  const ctxNew = { get: key => (key === 'agentPresets' ? { inspectCompositions: c => moduleTable.get(c) ?? [] } : undefined) }

  assert.equal(classifyAgentMode(ctxNew, standardAgent), 'replace-pwsh')
  assert.equal(classifyAgentMode(ctxNew, chatAgent), 'hide-bash')
  assert.equal(classifyAgentMode(ctxNew, minimalAgent), 'hide-bash')
  assert.equal(classifyAgentMode(ctxNew, customBashAgent), 'keep-preset-bash')

  // Legacy DSH without inspectCompositions falls back to composedPreset.
  const ctxLegacy = {
    get: key => (key === 'agentPresets' ? { composedPreset: c => c.tag } : undefined),
  }
  assert.equal(classifyAgentMode(ctxLegacy, chatAgent), 'hide-bash')
  assert.equal(classifyAgentMode(ctxLegacy, minimalAgent), 'hide-bash')
  assert.equal(classifyAgentMode(ctxLegacy, standardAgent), 'replace-pwsh')

  // No agentPresets service (TUI / headless): default replace-pwsh.
  assert.equal(classifyAgentMode({ get: () => undefined }, standardAgent), 'replace-pwsh')
})

test('createAgentController isolates chat/minimal, replaces tool-pwsh in standard, and reacts to preset switches', () => {
  const bus = createBus()
  const std = makeAgent('s-std')
  const chat = makeAgent('s-chat')
  const minimal = makeAgent('s-min')

  const presetModules = new Map([
    [std.agent.ctx, [{ id: 'standard', modules: [{ moduleName: '@deepseek-ai/dsh-tool-pwsh' }] }]],
    [chat.agent.ctx, [{ id: 'chat', modules: [{ moduleName: '@deepseek-ai/dsh-tool-web' }] }]],
    [minimal.agent.ctx, [{ id: 'minimal', modules: [{ moduleName: '@deepseek-ai/dsh-tool-pwsh-persistent' }] }]],
  ])
  const liveAgents = new Map([
    [std.agent.id, std.agent],
    [chat.agent.id, chat.agent],
    [minimal.agent.id, minimal.agent],
  ])

  let guard
  const ctx = {
    tools: {
      guard(fn) {
        guard = fn
        return () => {}
      },
    },
    agents: {
      list: () => [...liveAgents.values()],
      get: id => liveAgents.get(id),
    },
    get: key => (key === 'agentPresets' ? { inspectCompositions: c => presetModules.get(c) ?? [] } : undefined),
    on: bus.on,
  }

  const controller = createAgentController(ctx)

  // standard: denies pwsh, suppresses tool:pwsh prompt, allows bash
  assert.deepEqual(std.activeRestrictions(), [{ deny: ['pwsh'] }])
  assert.deepEqual(std.activeSections().map(s => s.name), ['tool:pwsh'])
  assert.equal(std.activeSections()[0].text, '')
  assert.ok(guard({ name: 'pwsh', agent: std.agent }))
  assert.equal(guard({ name: 'bash', agent: std.agent }), undefined)

  // chat: denies host-plane bash, does not touch pwsh
  assert.deepEqual(chat.activeRestrictions(), [{ deny: ['bash'] }])
  assert.deepEqual(chat.activeSections(), [])
  assert.ok(guard({ name: 'bash', agent: chat.agent }))

  // minimal: denies host-plane bash, leaves persistent pwsh unguarded & unrestricted
  assert.deepEqual(minimal.activeRestrictions(), [{ deny: ['bash'] }])
  assert.deepEqual(minimal.activeSections(), [])
  assert.ok(guard({ name: 'bash', agent: minimal.agent }))
  assert.equal(guard({ name: 'pwsh', agent: minimal.agent }), undefined)

  // Switching chat session to standard recomputes restrictions and prompt suppression
  presetModules.set(chat.agent.ctx, [{ id: 'standard', modules: [{ moduleName: '@deepseek-ai/dsh-tool-pwsh' }] }])
  bus.emit('agent-preset/selected', chat.agent.id, 'standard')
  assert.deepEqual(chat.activeRestrictions(), [{ deny: ['pwsh'] }])
  assert.deepEqual(chat.activeSections().map(s => s.name), ['tool:pwsh'])
  assert.equal(guard({ name: 'bash', agent: chat.agent }), undefined)
  assert.ok(guard({ name: 'pwsh', agent: chat.agent }))

  controller.dispose()
  assert.deepEqual(std.activeRestrictions(), [])
  assert.deepEqual(std.activeSections(), [])
  assert.deepEqual(minimal.activeRestrictions(), [])
})

test('createAgentController retries legacy unknown global/inherited tool errors on tools/change', () => {
  const bus = createBus()
  const legacy = makeAgent('s-legacy', { failFirstRestrict: 'tools.restrict() names unknown global tool "pwsh"' })
  const ctx = {
    tools: { guard: () => () => {} },
    agents: { list: () => [legacy.agent], get: () => legacy.agent },
    get: () => undefined,
    on: bus.on,
  }
  const controller = createAgentController(ctx)
  assert.deepEqual(legacy.activeRestrictions(), [])
  bus.emit('tools/change')
  assert.deepEqual(legacy.activeRestrictions(), [{ deny: ['pwsh'] }])
  controller.dispose()
})

test('isRemoteExecHost detects remote workingDirectory.host and toolExecHosts.selectionOf', () => {
  const session = { id: 's1' }
  assert.equal(isRemoteExecHost({ get: () => undefined }, session), false)
  assert.equal(
    isRemoteExecHost({ get: key => (key === 'workingDirectory' ? { host: () => ({ id: 'ssh-1', cwd: '/srv' }) } : undefined) }, session),
    true,
  )
  assert.equal(
    isRemoteExecHost({ get: key => (key === 'toolExecHosts' ? { selectionOf: () => ({ id: 'ssh-1' }) } : undefined) }, session),
    true,
  )
  assert.equal(
    isRemoteExecHost({ get: key => (key === 'workingDirectory' ? { host: () => undefined } : undefined) }, session),
    false,
  )
})
