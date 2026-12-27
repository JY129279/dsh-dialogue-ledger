/**
 * Unified conversation manager built on the vendored, MIT-licensed
 * dsh-chat-prune 0.6.1 host code (see vendor/.../LICENSE and MODIFICATIONS).
 *
 * Every destructive path exposed by 逐语 goes through riskFor() first. The
 * vendored filesystem deletion routine remains the last line of defence for
 * write ownership, running-session checks, backups and registry cleanup.
 */
import * as prune from '../vendor/dsh-chat-prune-upstream/lib/index.js'
import { readHostSession } from './tools.js'
import { LedgerError } from './catalog.js'

const ACTIVE_EVENT = new Set(['user/message', 'assistant/message', 'tool/call', 'tool/result'])
const ACTIVITY_CONCURRENCY = 4
const ACTIVITY_CACHE_LIMIT = 1000
const UNCHECKED_ACTIVITY = Object.freeze({ readable: null, last_seq: null, last_activity_at: null, last_type: null })

function liveSessionFor(ctx, sessionId) {
  try {
    return (ctx.get?.('sessions') ?? ctx.sessions)?.get?.(sessionId) ?? null
  } catch { return null }
}

function foldActivity(events) {
  let lastSeq = -1; let lastTime = 0; let lastType = ''
  for (const e of events ?? []) {
    if (!ACTIVE_EVENT.has(e?.type)) continue
    if (e.type === 'user/message' && e.data?.source?.kind !== 'user') continue
    if (!Number.isSafeInteger(e.seq)) continue
    if (e.seq >= lastSeq) { lastSeq = e.seq; lastType = e.type }
    if (Number.isFinite(e.time)) lastTime = Math.max(lastTime, e.time)
  }
  return { readable: true, last_seq: lastSeq, last_activity_at: lastTime || null, last_type: lastType || null }
}

async function activityFor(ctx, sessionId, live = liveSessionFor(ctx, sessionId)) {
  try {
    // A loaded session already exposes a reusable immutable snapshot. Prefer it
    // over sessionQuery.readSession(), which reads, replays and deep-clones the
    // whole log (including every tool result) just to tell us the last activity.
    if (live && typeof live.snapshotEvents === 'function' && Number.isSafeInteger(live.seq)) return foldActivity(live.snapshotEvents(0, live.seq))
    const snap = await readHostSession(ctx, sessionId)
    return foldActivity(snap.events)
  } catch (e) { return { readable: false, error: e.message } }
}

export class ConversationManager {
  constructor({ ctx, hub }) {
    this.ctx = ctx; this.hub = hub
    // Bound copies of the vendored upstream services. No upstream route, script
    // or browser overlay is registered: the unified ledger UI owns all entries.
    this.runtime = prune.createEmbeddedRuntime(ctx, { backup: true })
    this.stopRuntime = () => {}
    // Activity is a pure fold over the immutable event log. Cold logs only need
    // rereading when their footprint revision changes; loaded logs are keyed by
    // the host's monotonic event count, so an appended event is never hidden by
    // a stale on-disk mtime. Failures are not cached and remain retryable.
    this.activityCache = new Map()
    this.diagnostics = { activity_reads: 0, activity_cache_hits: 0 }
  }

  /** Install compressed-read interception, automatic scheduling and agent lifecycle tracking. */
  startRuntime() { this.stopRuntime = this.runtime.start?.() ?? (() => {}); return this.stopRuntime }
  stop() { try { this.stopRuntime() } finally { this.stopRuntime = () => {} } }

  async #activity(sessionId, revision) {
    const live = liveSessionFor(this.ctx, sessionId)
    const token = live
      ? (Number.isSafeInteger(live.seq) ? `live:${live.seq}` : null)
      : (typeof revision === 'string' && revision ? `file:${revision}` : null)
    const cached = token ? this.activityCache.get(sessionId) : null
    if (cached?.token === token) {
      this.activityCache.delete(sessionId); this.activityCache.set(sessionId, cached)
      this.diagnostics.activity_cache_hits++
      return cached.activity
    }
    this.diagnostics.activity_reads++
    const activity = await activityFor(this.ctx, sessionId, live)
    if (token && activity.readable === true) {
      this.activityCache.delete(sessionId)
      this.activityCache.set(sessionId, { token, activity })
      if (this.activityCache.size > ACTIVITY_CACHE_LIMIT) this.activityCache.delete(this.activityCache.keys().next().value)
    }
    return activity
  }

  async riskFor(sessionId, activity = null, revision = null) {
    const archive = this.hub.catalog.archiveState(sessionId)
    // Only an apparently clean A record needs the expensive event-log check.
    // B, pending and failed records are already classified by the catalog;
    // opening every native conversation here previously made first paint
    // scale with the total size of all local logs rather than with saved ones.
    const needsActivity = archive.ever_saved && archive.failed === 0 && archive.pending === 0
    const act = activity ?? (needsActivity ? await this.#activity(sessionId, revision) : UNCHECKED_ACTIVITY)
    let level = 'safe'; let code = 'SAFE_ARCHIVED'; let reason = '该会话曾成功录入，上次录入后未发现新的对话内容。'
    if (archive.failed > 0) { level = 'uncertain'; code = 'ARCHIVE_FAILED'; reason = `有 ${archive.failed} 个保存请求失败，原始会话删除后这些内容可能无法恢复。` }
    else if (archive.pending > 0) { level = 'uncertain'; code = 'ARCHIVE_PENDING'; reason = `有 ${archive.pending} 个保存请求尚未完成，不能视为已安全留存。` }
    else if (!archive.ever_saved) { level = 'never'; code = 'NEVER_ARCHIVED'; reason = '该会话从未成功录入逐语数据库。删除 DSH 原生会话后，其中的内容将无法再从原生日志恢复。' }
    else if (!act.readable) { level = 'uncertain'; code = 'ACTIVITY_UNKNOWN'; reason = '无法读取该会话的持久日志来确认是否有新增内容，请先归档或明确确认后再删除。' }
    else if ((archive.last_saved_seq != null && act.last_seq > archive.last_saved_seq) || (archive.last_saved_at && act.last_activity_at && act.last_activity_at > archive.last_saved_at)) {
      level = 'new_content'; code = 'NEW_CONTENT_AFTER_SAVE'; reason = '该会话曾经录入（仍是 A），但最后一次成功录入之后还有新的对话活动，新增部分可能尚未保存。'
    }
    return { ...archive, ...act, level, code, reason, requires_ack: level !== 'safe', default_action: level === 'safe' ? 'allow' : 'warn' }
  }

  async #rows() {
    let rows
    try { rows = await prune.listSessions(this.ctx) } catch (e) { throw new LedgerError('MANAGER_LIST_FAILED', `无法读取会话存储：${e.message}`, 500) }
    return rows
  }

  async #listFromRows(rows, includeArchived) {
    const wanted = rows.filter((row) => includeArchived || !row.archived)
    const out = new Array(wanted.length)
    let cursor = 0
    const worker = async () => {
      while (cursor < wanted.length) {
        const index = cursor++; const row = wanted[index]
        const risk = await this.riskFor(row.id, null, row.revision ?? null)
        out[index] = { id: row.id, title: row.title || '未命名对话', workspace: row.workspace, archived: row.archived === true, pinned: row.pinned === true, running: row.running === true, bytes: row.bytes ?? 0, mtime: row.mtime ?? null, compressed: row.compressed === true, risk }
      }
    }
    // Bounded: only clean A records need the activity check, and at most a few
    // cold logs are decoded at once. Result order remains the storage listing order.
    await Promise.all(Array.from({ length: Math.min(ACTIVITY_CONCURRENCY, wanted.length) }, worker))
    return out
  }

  async list({ includeArchived = true } = {}) {
    return this.#listFromRows(await this.#rows(), includeArchived)
  }

  /** One filesystem listing feeds both the shared UI inventory and maintenance. */
  async inventory({ includeArchived = true } = {}) {
    const started = performance.now()
    const rows = await this.#rows()
    const [sessions, maintenance] = await Promise.all([
      this.#listFromRows(rows, includeArchived),
      this.maintenanceOverview(rows),
    ])
    return { sessions, maintenance, diagnostics: { ...this.diagnostics, total: rows.length, duration_ms: Math.round(performance.now() - started) } }
  }

  async delete(sessionId, { acknowledged = false, backup = true, allowRunning = false } = {}) {
    const risk = await this.riskFor(sessionId)
    if (risk.requires_ack && acknowledged !== true) {
      // 提醒是已成功处理的业务回执，不是接口错误；宿主传输层用 ok:false
      // 表示失败，所以这里保留 ok:true，并用 requires_acknowledgement 表明尚未删除。
      return { ok: true, requires_acknowledgement: true, deleted: false, risk, choices: [
        { id: 'cancel', label: '取消删除' },
        { id: 'archive_first', label: '先保存到数据库，完成后再删除' },
        { id: 'delete_anyway', label: risk.level === 'new_content' ? '仍只保留旧记录并删除原生会话' : '不保存仍然删除' },
      ] }
    }
    const result = await prune.deleteSession(this.ctx, sessionId, { backup, allowRunning })
    return { ...result, deleted: true, risk, message: result.alreadyGone ? '会话原生记录已不存在。' : '原生会话已删除；逐语数据库中的记录、标签和来源编号保留。' }
  }

  async manage(sessionId, action) {
    if (!['archive', 'unarchive', 'pin', 'unpin'].includes(action)) throw new LedgerError('BAD_ACTION', '支持 archive / unarchive / pin / unpin')
    return prune.manageSession(this.ctx, sessionId, action)
  }

  /** Preview a mixed batch. Only rows whose risk is safe are eligible for one-click cleanup. */
  async batchPreview(sessionIds) {
    const unique = [...new Set(sessionIds.map(String))]
    const items = []
    for (const id of unique) items.push({ id, risk: await this.riskFor(id) })
    return { items, safe_ids: items.filter((x) => x.risk.level === 'safe').map((x) => x.id), blocked_ids: items.filter((x) => x.risk.level !== 'safe').map((x) => x.id), note: '未录入、录入后有新内容、失败或无法确认的项目一律列为 blocked，不能随批量一起静默删除。' }
  }

  // ── Built-in storage maintenance / migration / restart ───────────────────
  // These methods are direct adapters to the vendored MIT code. They are kept
  // separate from delete/archive/pin, whose only public path is the guarded
  // manager above. All advanced local calls use the same per-home mutation
  // queue as deletion, so a compression cannot race a guarded delete.
  async maintenanceOverview(localRows = null) {
    const runtime = this.runtime
    const [local, settings, remote, restart] = await Promise.all([
      localRows ?? prune.listSessions(this.ctx),
      runtime.maintenance.settings(),
      runtime.sources.list(),
      runtime.restart.status(),
    ])
    return {
      compression: { afterDays: settings.afterDays, lastRun: runtime.maintenance.status() },
      local: local.map((row) => ({
        id: row.id, key: row.id, sourceId: 'local', sourceName: '当前 DSH 数据目录',
        title: row.title || row.id, workspace: row.workspace || '', bytes: row.bytes ?? 0,
        mtime: row.mtime ?? null, running: row.running === true, pinned: row.pinned === true,
        archived: row.archived === true, compressed: row.compressed === true, missing: row.missing === true,
      })),
      remote: { sources: remote.sources, sessions: remote.sessions },
      restart: { supported: restart.supported === true, restarting: restart.restarting === true, running: local.filter((row) => row.running).length },
      capabilities: { compression: runtime.cfg && typeof runtime.maintenance.action === 'function', packages: true, sources: true, restart: restart.supported === true },
    }
  }

  async saveCompressionSettings(afterDays) {
    if (!Number.isInteger(afterDays)) throw new LedgerError('BAD_RETENTION', '自动压缩天数须为 0–36500 的整数；0 表示关闭')
    return this.runtime.maintenance.saveSettings({ afterDays })
  }

  async runCompression() { return this.runtime.maintenance.runAutomatic() }

  async conversationAction(sessionId, action) {
    if (!['compress', 'decompress'].includes(action)) throw new LedgerError('BAD_ACTION', '存储动作只支持 compress / decompress')
    if (typeof sessionId !== 'string' || !/^session-[A-Za-z0-9-]{1,192}$/.test(sessionId)) throw new LedgerError('BAD_SESSION', '会话 ID 格式无效')
    return this.runtime.maintenance.action(sessionId, action)
  }

  async exportConversations(sessionIds) {
    if (!Array.isArray(sessionIds) || !sessionIds.length || sessionIds.length > 1000 || new Set(sessionIds).size !== sessionIds.length) {
      throw new LedgerError('BAD_SELECTION', '请选择 1–1000 条不同的本地会话')
    }
    const archive = await this.runtime.maintenance.exportSessions(sessionIds)
    return { filename: 'dsh-conversations.dsh-chat.gz', bytes: archive.length, archive: archive.toString('base64') }
  }

  async importConversations(base64) {
    if (typeof base64 !== 'string' || !base64.trim()) throw new LedgerError('MISSING_PACKAGE', '请选择逐语会话包')
    const clean = base64.trim().replace(/^data:[^,]*,/, '')
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(clean)) throw new LedgerError('BAD_PACKAGE', '会话包不是有效的 Base64 数据')
    const archive = Buffer.from(clean, 'base64')
    if (archive.length < 1 || archive.length > 64 * 1024 * 1024) throw new LedgerError('PACKAGE_TOO_LARGE', '会话包解压前大小须不超过 64 MiB', 413)
    return this.runtime.maintenance.importSessions(archive)
  }

  async addSource(input) { return this.runtime.sources.add(input) }
  async removeSource(sourceId) { return this.runtime.sources.remove(sourceId) }

  async restartStatus() {
    const state = await this.runtime.restart.status()
    let running = 0
    if (state.supported) { try { running = (await prune.listSessions(this.ctx)).filter((row) => row.running).length } catch {} }
    return { ...state, running }
  }
  async restartDesktop() { return this.runtime.restart.restart() }
}
