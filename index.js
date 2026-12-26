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
import { createLedgerTools } from './src/tools.js'
import { registerHttpApi } from './src/server.js'
import { ConversationManager } from './src/manager.js'

const here = dirname(fileURLToPath(import.meta.url))
export const name = 'dialogue-ledger'
export const inject = ['tools']
export const version = '2.0.0'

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
  const disposers = []

  if (settings.capture !== false) {
    const off = ctx.on('session/event', (session, event) => {
      try {
        const id = session?.id ?? session?.header?.id
        if (!id || !event) return
        // v2 deliberately does not mirror every conversation. Only a per-session
        // automatic policy (chosen by the user) writes raw events here.
        hub.onLiveEvent(id, session.header ?? {}, event)
      } catch (error) {
        console.error(`[dialogue-ledger] 自动归档失败：${String(error?.message ?? error)}`)
      }
    })
    if (typeof off === 'function') disposers.push(off)
  }

  for (const definition of createLedgerTools({ ctx, hub, config: settings })) {
    const off = ctx.tools.register(definition)
    if (typeof off === 'function') disposers.push(off)
  }
  const offHttp = registerHttpApi(ctx, hub, manager, version)
  if (typeof offHttp === 'function') disposers.push(offHttp)

  const cleanup = () => { for (const dispose of disposers.reverse()) { try { dispose() } catch {} } ; hub.close() }
  if (typeof ctx.effect === 'function') ctx.effect(() => cleanup, 'dialogue-ledger')
  else disposers.push(cleanup)
}
