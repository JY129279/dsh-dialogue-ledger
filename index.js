/**
 * 逐语 · 对话知识台账 v2 — host half.
 *
 * Independent implementation on DSH's public plugin seams and Node's built-in
 * SQLite. The unified conversation manager builds on the vendored MIT-licensed
 * dsh-chat-prune host code; attribution and changes are in vendor/.
 */
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LedgerHub } from './src/hub.js'
import { createLedgerTools, readHostSession } from './src/tools.js'
import { registerHttpApi } from './src/server.js'
import { ConversationManager } from './src/manager.js'
import { LedgerOrganizer } from './src/organizer.js'
import { registerDatabaseRoutingPrompt } from './src/routing.js'

const here = dirname(fileURLToPath(import.meta.url))
export const name = 'dialogue-ledger'
// The embedded conversation-maintenance runtime binds host persistence,
// workspace registry and session services during construction. Declare them
// here so Cordis waits for those services before applying the plugin; actively
// reading an uninjected service throws on the live host.
export const inject = ['tools', 'connection', 'workspaceRegistry', 'sessions', 'sessionPersistence', 'agents']
export const version = '2.6.4'

function resolveDbPath(config) {
  let configured = typeof config.dbPath === 'string' ? config.dbPath.trim() : ''
  if (configured.startsWith('~')) configured = join(homedir(), configured.slice(1))
  if (configured) return resolve(configured)
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'dialogue-ledger', 'ledger.sqlite3')
}

export function apply(ctx, config = {}) {
  const settings = { dbPath: '', capture: true, ...config }
  const defaultPath = resolveDbPath(settings)
  const hub = new LedgerHub({ home: dirname(defaultPath), config: { ...settings, dbPath: defaultPath } })
  const manager = new ConversationManager({ ctx, hub })
  const organizer = new LedgerOrganizer({ ctx, hub, config: settings, readSession: (id) => readHostSession(ctx, id) })
  const disposers = []
  const cleanup = () => { try { organizer.stop() } catch {} ; try { manager.stop() } catch {} ; for (const dispose of disposers.reverse()) { try { dispose() } catch {} } ; hub.close() }
  // Register teardown before any observable side effect. If a later registration
  // throws, Cordis can therefore remove every route and restore persistence.
  if (typeof ctx.effect === 'function') ctx.effect(() => cleanup, 'dialogue-ledger')
  else disposers.push(cleanup)
  if (settings.maintenance !== false) manager.startRuntime()

  if (settings.capture !== false) {
    const off = ctx.on('session/event', (session, event) => {
      try {
        const id = session?.id ?? session?.header?.id
        if (!id || !event) return
        // v2 deliberately does not mirror every conversation. Only a per-session
        // automatic policy (chosen by the user) writes raw events here.
        hub.onLiveEvent(id, session.header ?? {}, event)
        organizer.noteLiveEvent(id, event)
      } catch (error) {
        console.error(`[dialogue-ledger] 自动归档失败：${String(error?.message ?? error)}`)
      }
    })
    if (typeof off === 'function') disposers.push(off)
  }

  // New conversations start with database access when the user turned on the
  // global default. Background subagent sessions are not user conversations and
  // are skipped; `createdAt` keeps pre-existing conversations from being re-enabled.
  const offCreated = ctx.on('session/created', (session) => {
    try {
      const header = session?.header ?? {}
      const id = session?.id ?? header.id
      if (!id || header.origin === 'subagent') return
      const createdAt = Number(header.createdAt)
      if (!Number.isFinite(createdAt)) return
      hub.applyNewSessionDefault(String(id), createdAt)
    } catch (error) {
      console.error(`[dialogue-ledger] 新对话默认访问应用失败：${String(error?.message ?? error)}`)
    }
  })
  if (typeof offCreated === 'function') disposers.push(offCreated)

  for (const definition of createLedgerTools({ ctx, hub, config: settings })) {
    const off = ctx.tools.register(definition)
    if (typeof off === 'function') disposers.push(off)
  }
  // Tool schemas alone can be skimmed past, especially by low-reasoning models.
  // A compact system-prompt section makes the already-installed database
  // discoverable and points to ledger_catalog, the authoritative live policy.
  if (typeof ctx.inject === 'function') ctx.inject(['systemPrompt'], (promptCtx) => registerDatabaseRoutingPrompt(promptCtx, { hub }))
  const offHttp = registerHttpApi(ctx, hub, manager, version, organizer)
  if (typeof offHttp === 'function') disposers.push(offHttp)
  if (settings.organize !== false) organizer.start()

}
