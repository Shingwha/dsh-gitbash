import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const CLIENT = fileURLToPath(new URL('../client.js', import.meta.url))

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  Fragment: 'fragment',
  useId: () => 'id',
}

function loadClient() {
  let definition
  const previous = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: value => { definition = value } } }
  new Function(readFileSync(CLIENT, 'utf8'))()
  globalThis.window = previous

  let capturedSpecs
  const UI = {
    SettingsFormModel: class {
      constructor(_scope, specs) {
        capturedSpecs = specs
      }
      bind(fn) { return { getSnapshot: fn, subscribe: () => () => {} } }
      shell() { return { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false } }
      field(name) { return { text: name === 'promptHint' ? 'true' : '', overridden: false, invalid: false } }
      actions() { return { edit: () => {}, resetField: () => {}, save: () => {}, discard: () => {} } }
      dispose() {}
    },
    settingsTextField: field => ({ field, format: v => String(v ?? ''), parse: t => (t.trim() === '' ? { kind: 'clear' } : { kind: 'set', value: t.trim() }) }),
    settingsNumberField: field => ({ field, format: v => (typeof v === 'number' ? String(v) : ''), parse: t => ({ kind: 'set', value: Number(t) }) }),
    SettingsForm: props => ({ type: 'SettingsForm', props, children: props.children }),
    SettingsValueField: props => ({ type: 'SettingsValueField', props, children: [] }),
    Switch: props => ({ type: 'Switch', props, children: [] }),
  }

  const registrations = []
  const ctx = {
    locale: { register: () => () => {} },
    configForms: {
      get: () => ({}),
      whileServed: (_ids, cb) => cb(),
    },
    slots: {
      inject: (_name, cb) => cb(),
      register: (registration, component) => {
        registrations.push({ registration, component })
        return () => {}
      },
    },
    effect: fn => { fn() },
  }

  const plugin = definition.factory(id => (id === 'react' ? React : UI))
  plugin.apply(ctx)
  return { registrations, capturedSpecs }
}

function collectTypes(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, out)
    return out
  }
  if (typeof node.type === 'function') {
    const children = node.children.length === 0 ? undefined : node.children.length === 1 ? node.children[0] : node.children
    return collectTypes(node.type(children === undefined ? node.props : { ...node.props, children }), out)
  }
  out.push({ type: node.type, props: node.props })
  for (const child of node.children ?? []) collectTypes(child, out)
  return out
}

test('registers plugins.bundle.config with bashPath, timeoutMs, maxOutputBytes, and promptHint', () => {
  const { registrations, capturedSpecs } = loadClient()
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].registration.name, 'plugins.bundle.config')
  assert.equal(registrations[0].registration.key, 'dsh-gitbash')
  assert.deepEqual(capturedSpecs.map(s => s.field), ['bashPath', 'timeoutMs', 'maxOutputBytes', 'promptHint'])

  // Positive number validation on timeoutMs and maxOutputBytes
  const outputSpec = capturedSpecs.find(s => s.field === 'maxOutputBytes')
  assert.deepEqual(outputSpec.parse(''), { kind: 'clear' })
  assert.deepEqual(outputSpec.parse('128000'), { kind: 'set', value: 128000 })
  assert.equal(outputSpec.parse('0'), undefined)
  assert.equal(outputSpec.parse('-5'), undefined)
  assert.equal(outputSpec.parse('abc'), undefined)

  const Panel = registrations[0].component
  const t = key => key
  assert.equal(Panel({ t, view: 'summary' }), 'summary')

  const state = {
    available: true,
    writable: true,
    dirty: false,
    invalid: false,
    saving: false,
    failed: false,
    bashPath: { text: '', overridden: false, invalid: false },
    timeoutMs: { text: '120000', overridden: false, invalid: false },
    maxOutputBytes: { text: '64000', overridden: false, invalid: false },
    promptHint: { text: 'true', overridden: false, invalid: false },
  }
  const nodes = collectTypes(Panel({
    t,
    view: 'page',
    useGitbashSettings: fn => fn(state),
    edit: () => {},
    resetField: () => {},
    save: () => {},
    discard: () => {},
  }))
  const valueFields = nodes.filter(n => n.type === 'SettingsValueField').map(n => n.props.label)
  assert.deepEqual(valueFields, ['bashPath', 'timeoutMs', 'maxOutputBytes'])
  assert.ok(nodes.some(n => n.type === 'Switch' && n.props.checked === true))
})
