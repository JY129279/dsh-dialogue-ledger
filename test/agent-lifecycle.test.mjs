import test from 'node:test'
import assert from 'node:assert/strict'
import { trackAgentHandles, canReleaseAgent, releaseIdleAgent } from '../vendor/dsh-chat-prune-upstream/lib/agent-lifecycle.js'

const EFFECT = Symbol.for('cordis.effect')
const ORIGINAL = Symbol.for('cordis.original')

function makeAgent(id, status = 'idle') { return { id, status } }

function makeRegistry() {
  const live = new Map()
  const disposed = []
  const makeHandle = (agent) => ({
    agent,
    dispose: async () => {
      disposed.push(agent.id)
      if (live.get(agent.id) === agent) live.delete(agent.id)
    },
  })
  const registry = {
    live,
    disposed,
    get: (id) => live.get(id),
    async create(options = {}) {
      const agent = makeAgent(options.sessionId ?? `created-${live.size}`)
      live.set(agent.id, agent)
      return makeHandle(agent)
    },
    async resume({ resumeSessionId }) {
      const agent = makeAgent(resumeSessionId)
      live.set(agent.id, agent)
      return makeHandle(agent)
    },
    async createFromData(data) {
      const agent = makeAgent(data.id)
      live.set(agent.id, agent)
      return makeHandle(agent)
    },
  }
  return registry
}

function effectFiber(label, onDispose) {
  const disposer = async () => { onDispose() }
  disposer[EFFECT] = { label, children: [] }
  return { _disposables: new Set([disposer]) }
}

function attachLifecycle(registry, id, onDispose) {
  const callerFiber = effectFiber(`agentLoop.lifecycle(${id})`, onDispose)
  registry.ctx = {
    fiber: { _disposables: new Set() },
    registry: { _internal: new Map([['sessionController', { fibers: [callerFiber] }]]) },
  }
  return callerFiber
}

test('agent lifecycle: tracked idle handles are releasable, running ones are not', async () => {
  const registry = makeRegistry()
  trackAgentHandles(registry)
  const resumed = await registry.resume({ resumeSessionId: 'session-a' })
  assert.equal(canReleaseAgent(registry, 'session-a'), true)
  resumed.agent.status = 'running'
  assert.equal(canReleaseAgent(registry, 'session-a'), false)
  assert.equal(await releaseIdleAgent(registry, 'session-a'), false)
  assert.equal(registry.get('session-a'), resumed.agent)
  resumed.agent.status = 'idle'
  assert.equal(await releaseIdleAgent(registry, 'session-a'), true)
  assert.equal(registry.get('session-a'), undefined)
  assert.deepEqual(registry.disposed, ['session-a'])
})

test('agent lifecycle: createFromData is tracked too', async () => {
  const registry = makeRegistry()
  trackAgentHandles(registry)
  const forked = await registry.createFromData({ id: 'session-fork' })
  assert.equal(canReleaseAgent(registry, 'session-fork'), true)
  assert.equal(await releaseIdleAgent(registry, 'session-fork'), true)
  assert.equal(registry.get('session-fork'), undefined)
  assert.deepEqual(registry.disposed, ['session-fork'])
  // The wrapped dispose is idempotent and forgets the handle exactly once.
  await forked.dispose()
  assert.deepEqual(registry.disposed, ['session-fork'])
})

test('agent lifecycle: handles survive plugin unload/reload and a fresh module instance', async () => {
  const registry = makeRegistry()
  const first = await import('../vendor/dsh-chat-prune-upstream/lib/agent-lifecycle.js')
  const second = await import(`${new URL('../vendor/dsh-chat-prune-upstream/lib/agent-lifecycle.js', import.meta.url).href}?instance=2`)
  const uninstall = first.trackAgentHandles(registry)
  await registry.resume({ resumeSessionId: 'session-live' })
  // Plugin disabled (dispose runs) while the agent stays alive, then enabled again
  // through a freshly imported module instance.
  uninstall()
  second.trackAgentHandles(registry)
  assert.equal(second.canReleaseAgent(registry, 'session-live'), true)
  assert.equal(await second.releaseIdleAgent(registry, 'session-live'), true)
  assert.equal(registry.get('session-live'), undefined)
  assert.deepEqual(registry.disposed, ['session-live'])
})

test('agent lifecycle: untracked idle agent falls back to its loop lifecycle effect', async () => {
  const registry = makeRegistry()
  const agent = makeAgent('session-stale')
  registry.live.set(agent.id, agent)
  const calls = []
  attachLifecycle(registry, agent.id, () => { calls.push(agent.id); registry.live.delete(agent.id) })
  assert.equal(canReleaseAgent(registry, 'session-stale'), true)
  assert.equal(await releaseIdleAgent(registry, 'session-stale'), true)
  assert.deepEqual(calls, ['session-stale'])
  assert.equal(registry.get('session-stale'), undefined)
})

test('agent lifecycle: untracked running agent and agents without a lifecycle effect stay protected', async () => {
  const registry = makeRegistry()
  const running = makeAgent('session-busy', 'running')
  registry.live.set(running.id, running)
  const calls = []
  attachLifecycle(registry, running.id, () => calls.push(running.id))
  assert.equal(canReleaseAgent(registry, 'session-busy'), false)
  assert.equal(await releaseIdleAgent(registry, 'session-busy'), false)
  assert.deepEqual(calls, [])

  const orphan = makeAgent('session-orphan')
  registry.live.set(orphan.id, orphan)
  registry.ctx = { fiber: { _disposables: new Set() }, registry: { _internal: new Map() } }
  assert.equal(canReleaseAgent(registry, 'session-orphan'), false)
  assert.equal(await releaseIdleAgent(registry, 'session-orphan'), false)
  assert.equal(registry.get('session-orphan'), orphan)
})

test('agent lifecycle: a Cordis traceable proxy is unwrapped to the same registry state', async () => {
  const raw = makeRegistry()
  const proxy = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === ORIGINAL) return target
      return Reflect.get(target, prop, receiver)
    },
  })
  trackAgentHandles(proxy)
  await raw.resume({ resumeSessionId: 'session-proxy' })
  assert.equal(canReleaseAgent(raw, 'session-proxy'), true)
  assert.equal(canReleaseAgent(proxy, 'session-proxy'), true)
  assert.equal(await releaseIdleAgent(raw, 'session-proxy'), true)
  assert.equal(raw.get('session-proxy'), undefined)
})
