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

async function activityFor(ctx, sessionId) {
  try {
    const snap = await readHostSession(ctx, sessionId)
    let lastSeq = -1; let lastTime = 0; let lastType = ''
    for (const e of snap.events ?? []) {
      if (!ACTIVE_EVENT.has(e?.type)) continue
      if (e.type === 'user/message' && e.data?.source?.kind !== 'user') continue
      if (!Number.isSafeInteger(e.seq)) continue
      if (e.seq >= lastSeq) { lastSeq = e.seq; lastType = e.type }
      if (Number.isFinite(e.time)) lastTime = Math.max(lastTime, e.time)
    }
    return { readable: true, last_seq: lastSeq, last_activity_at: lastTime || null, last_type: lastType || null }
  } catch (e) { return { readable: false, error: e.message } }
}

export class ConversationManager {
  constructor({ ctx, hub }) { this.ctx = ctx; this.hub = hub }

  async riskFor(sessionId, activity = null) {
    const archive = this.hub.catalog.archiveState(sessionId)
    const act = activity ?? await activityFor(this.ctx, sessionId)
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

  async list({ includeArchived = true } = {}) {
    let rows
    try { rows = await prune.listSessions(this.ctx) } catch (e) { throw new LedgerError('MANAGER_LIST_FAILED', `无法读取会话存储：${e.message}`, 500) }
    const out = []
    for (const row of rows) {
      if (!includeArchived && row.archived) continue
      const risk = await this.riskFor(row.id)
      out.push({ id: row.id, title: row.title || '未命名对话', workspace: row.workspace, archived: row.archived === true, pinned: row.pinned === true, running: row.running === true, bytes: row.bytes ?? 0, mtime: row.mtime ?? null, compressed: row.compressed === true, risk })
    }
    return out
  }

  async delete(sessionId, { acknowledged = false, backup = true, allowRunning = false } = {}) {
    const risk = await this.riskFor(sessionId)
    if (risk.requires_ack && acknowledged !== true) {
      return { ok: false, requires_acknowledgement: true, deleted: false, risk, choices: [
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
}
