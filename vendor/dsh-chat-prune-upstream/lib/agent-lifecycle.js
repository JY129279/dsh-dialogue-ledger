// Tracks AgentHandle ownership at the registry boundary. The agents service
// discards the handle returned to ordinary consumers (the session controller
// keeps only `.agent`), so an idle conversation can only be torn down cleanly
// if the handle is retained here until its owner (or this module) disposes it.

const STATE = Symbol.for('dsh-dialogue-ledger.agent-handles')
const originalSymbol = Symbol.for('cordis.original')
const effectSymbol = Symbol.for('cordis.effect')
const rootSymbol = Symbol.for('cordis.root')
const originalObject = (value) => value?.[originalSymbol] ?? value

// The controller discards AgentHandle after create/resume, and forked or
// imported conversations use createFromData. Retain every public handle at
// the registry boundary so idle deletion can use its complete teardown.
const HANDLE_METHODS = ['create', 'createFromData', 'resume']

export function trackAgentHandles(registry) {
  registry = originalObject(registry)
  if (!registry || typeof registry.create !== 'function' || typeof registry.resume !== 'function') return () => {}
  // The tracking state lives on the registry itself. A plugin reload, a
  // second module instance, or a disable→enable cycle must find the handles
  // recorded before it; a module-local WeakMap would forget live agents and
  // report their idle sessions as "still loaded", which blocks deletion.
  if (registry[STATE]) return subscription(registry, registry[STATE])
  const state = { handles: new Map(), wrappers: new Map() }
  for (const method of HANDLE_METHODS) {
    const original = registry[method]
    if (typeof original !== 'function') continue
    const wrapper = async function (...args) {
      const handle = await Reflect.apply(original, this, args)
      rememberHandle(state, handle)
      return handle
    }
    state.wrappers.set(method, wrapper)
    registry[method] = wrapper
  }
  Object.defineProperty(registry, STATE, { value: state, configurable: false, enumerable: false })
  return subscription(registry, state)
}

function rememberHandle(state, handle) {
  if (typeof handle?.dispose !== 'function' || !handle.agent?.id) return
  const id = handle.agent.id
  const originalDispose = handle.dispose
  let disposal
  const tracked = {
    agent: handle.agent,
    dispose() {
      return disposal ??= Promise.resolve(Reflect.apply(originalDispose, handle, [])).then(() => {
        if (state.handles.get(id) === tracked) state.handles.delete(id)
      })
    },
  }
  handle.dispose = tracked.dispose
  state.handles.set(id, tracked)
}

function subscription(registry, state) {
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    // Wrappers and recorded handles deliberately stay for the registry's
    // lifetime. Restoring the original methods on plugin unload would drop
    // agents that are still live, and an idle loaded session would then be
    // rejected as "running or still loaded" forever (until a full restart).
  }
}

const liveAgent = (registry, id) => {
  try { return originalObject(registry.get?.(id)) } catch { return undefined }
}

/**
 * Locate the Cordis effect that owns one agent loop lifecycle. It is the same
 * teardown a tracked handle would run, and is the only path left for agents
 * whose handle predates tracking (plugin loaded late, reloaded, or created by
 * an older build). The effect label is the one dsh-agent-loop registers per
 * agent. Any other runtime layout simply reports "not releasable".
 */
function findLifecycleDisposer(registry, id) {
  const label = `agentLoop.lifecycle(${id})`
  const seen = new Set()
  const search = (fiber) => {
    if (!fiber || seen.has(fiber)) return null
    seen.add(fiber)
    const disposables = fiber._disposables
    if (!disposables || typeof disposables[Symbol.iterator] !== 'function') return null
    for (const dispose of disposables) {
      if (typeof dispose !== 'function') continue
      let meta
      try { meta = dispose[effectSymbol] } catch { continue }
      if (meta?.label === label) return dispose
    }
    return null
  }
  const ctx = registry?.ctx
  const direct = search(ctx?.fiber)
  if (direct) return direct
  const root = ctx?.[rootSymbol] ?? ctx
  const fromRoot = root?.fiber && root.fiber !== ctx?.fiber ? search(root.fiber) : null
  if (fromRoot) return fromRoot
  // The lifecycle effect belongs to the context that called create/resume
  // (typically the session controller), not to the agents registry context.
  const internals = originalObject(ctx?.registry)?._internal
  if (internals && typeof internals.values === 'function') {
    for (const runtime of internals.values()) {
      const fibers = runtime?.fibers
      if (!fibers || typeof fibers[Symbol.iterator] !== 'function') continue
      for (const fiber of fibers) {
        const found = search(fiber)
        if (found) return found
      }
    }
  }
  return null
}

export function canReleaseAgent(registry, id) {
  registry = originalObject(registry)
  try {
    const live = liveAgent(registry, id)
    if (!live || live.status !== 'idle') return false
    const handle = registry[STATE]?.handles.get(id)
    if (handle && originalObject(handle.agent) === live) return true
    return findLifecycleDisposer(registry, id) !== null
  } catch {
    // A failing registry cannot establish safe lifecycle ownership.
    return false
  }
}

export async function releaseIdleAgent(registry, id) {
  registry = originalObject(registry)
  if (!canReleaseAgent(registry, id)) return false
  const live = liveAgent(registry, id)
  const state = registry[STATE]
  const handle = state?.handles.get(id)
  if (handle && originalObject(handle.agent) === live) {
    await handle.dispose()
    if (state.handles.get(id) === handle) state.handles.delete(id)
  } else {
    const dispose = findLifecycleDisposer(registry, id)
    if (!dispose) return false
    // No await between the status check and invoking the lifecycle disposer.
    if (liveAgent(registry, id)?.status !== 'idle') return false
    await dispose()
  }
  if (registry.get(id)) throw new Error('宿主尚未释放会话，请刷新后重试')
  return true
}
