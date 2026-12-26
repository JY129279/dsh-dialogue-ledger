import { LedgerError } from './catalog.js'
import { ROUND_LAYERS } from './store.js'
import { summarizeEvents } from './hub.js'
import { readHostSession } from './tools.js'
const readHostSessionForUi = readHostSession

export const API_BASE = '/api/dialogue-ledger'
const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
const json = (value, status = 200) => new Response(JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v), { status, headers: HEADERS })
const fail = (error) => json({ ok: false, error: { code: error?.code ?? 'INTERNAL_ERROR', message: String(error?.message ?? error).slice(0, 1600), details: error?.details ?? null } }, Number.isInteger(error?.status) ? error.status : 500)
const need = (v, name) => { if (typeof v !== 'string' || !v.trim()) throw new LedgerError('MISSING_PARAMETER', `缺少参数：${name}`); return v.trim() }
function query(req) { return new URL(req.url, 'http://localhost').searchParams }
async function body(req) {
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > 1024 * 1024) throw new LedgerError('REQUEST_TOO_LARGE', '请求正文过大', 413)
  const text = await req.text()
  if (Buffer.byteLength(text, 'utf8') > 1024 * 1024) throw new LedgerError('REQUEST_TOO_LARGE', '请求正文过大', 413)
  if (!text.trim()) return {}
  let v; try { v = JSON.parse(text) } catch { throw new LedgerError('INVALID_JSON', '请求正文不是有效 JSON') }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new LedgerError('INVALID_JSON', '请求正文必须是对象')
  return v
}
const int = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d }
const bool = (v, d = false) => v === undefined ? d : v === true
function layersFrom(v, fallback = ['summary', 'core', 'body']) {
  if (v == null || v === '') return fallback
  const arr = Array.isArray(v) ? v : String(v).split(',').map((x) => x.trim()).filter(Boolean)
  const bad = arr.find((x) => !ROUND_LAYERS.includes(x)); if (bad) throw new LedgerError('BAD_LAYER', `未知读取层：${bad}`)
  return arr
}

/** Authenticated same-origin DSH Host API for the browser half and its HTTP tests. */
export function registerHttpApi(ctx, hub, manager, version = '2.0.0') {
  const connection = ctx.get?.('connection') ?? ctx.connection
  if (!connection?.fetch || typeof connection.fetch.register !== 'function') {
    console.warn('[dialogue-ledger] Host fetch API unavailable; UI routes were not registered')
    return () => {}
  }
  return ctx.effect(() => {
    const disposers = []
    const route = (suffix, methods, handler) => {
      disposers.push(connection.fetch.register({
        path: `${API_BASE}${suffix}`, methods, requestBody: 'buffered',
        fetch: async (request) => { try { return await handler(request) } catch (e) { return fail(e) } },
      }))
    }
    try {
      route('/health', ['GET'], async () => json({ ok: true, name: 'dialogue-ledger', version, activeBackend: true }))
      route('/catalog', ['GET'], async (req) => {
        const sid = query(req).get('session_id') || null
        return json(hub.catalogSnapshot(sid))
      })
      route('/refresh', ['POST'], async (req) => { const b = await body(req); return json({ ok: true, ...hub.refresh(b.database_id || b.database_code || null) }) })
      route('/folders', ['POST'], async (req) => {
        const b = await body(req); const action = need(b.action, 'action')
        if (action === 'create') return json({ ok: true, folder: hub.catalog.createFolder({ name: b.name, parentId: b.parent_id || null, description: b.description ?? '', keywords: b.keywords ?? [] }) })
        if (action === 'update') return json({ ok: true, folder: hub.catalog.updateFolder(need(b.id, 'id'), { name: b.name, parent_id: undefined, parentId: b.parent_id, description: b.description, keywords: b.keywords }) })
        if (action === 'delete') return json({ ok: true, ...hub.catalog.removeFolder(need(b.id, 'id')) })
        throw new LedgerError('BAD_ACTION', 'action 必须是 create / update / delete')
      })
      route('/move', ['POST'], async (req) => { const b = await body(req); return json({ ok: true, node: hub.catalog.moveNode(need(b.kind, 'kind'), need(b.id, 'id'), b.target_folder_id || null) }) })
      route('/databases', ['POST'], async (req) => {
        const b = await body(req); const action = need(b.action, 'action')
        if (action === 'create') return json({ ok: true, database: hub.createDatabase({ name: b.name, description: b.description ?? '', path: b.path || null, folderId: b.folder_id || null, keywords: b.keywords ?? [] }) })
        if (action === 'update') return json({ ok: true, database: hub.catalog.updateDatabase(need(b.id, 'id'), { name: b.name, description: b.description, folderId: b.folder_id, keywords: b.keywords }) })
        if (action === 'relocate') return json({ ok: true, database: hub.relocateDatabase(need(b.id, 'id'), need(b.path, 'path')) })
        if (action === 'remove') return json({ ok: true, ...hub.catalog.removeDatabase(need(b.id, 'id')) })
        throw new LedgerError('BAD_ACTION', 'action 必须是 create / update / relocate / remove')
      })
      route('/session', ['GET'], async (req) => {
        const sid = need(query(req).get('session_id'), 'session_id')
        let rounds = []; let error = null
        try { const snap = await readHostSessionForUi(ctx, sid); rounds = summarizeEvents(snap.events) } catch (e) { error = e.message }
        return json({ ok: true, session_id: sid, policy: hub.catalog.getPolicy(sid), archive: hub.catalog.archiveState(sid), note: hub.catalog.noteText(sid), rounds, error })
      })
      route('/policy', ['POST'], async (req) => {
        const b = await body(req); const sid = need(b.session_id, 'session_id'); const old = hub.catalog.getPolicy(sid)
        const patch = {}
        for (const k of ['mode', 'ai_enabled', 'trust_mode', 'archive_target', 'allowed_db_ids']) if (Object.hasOwn(b, k)) patch[k] = b[k]
        if (b.mode !== undefined && b.mode !== old.mode) {
          if (b.mode === 'automatic') {
            let seq = int(b.effective_from_seq, NaN)
            if (!Number.isSafeInteger(seq)) { try { const snap = await readHostSessionForUi(ctx, sid); seq = snap.events.reduce((m, e) => Math.max(m, Number.isSafeInteger(e?.seq) ? e.seq : -1), -1) + 1 } catch { seq = 0 } }
            patch.effective_from_seq = seq
          } else patch.effective_from_seq = int(b.effective_from_seq, 0)
        }
        return json({ ok: true, policy: hub.catalog.setPolicy(sid, patch), message: '切换只记录生效位置，不会自动回追归档切换前的内容。' })
      })
      route('/note', ['POST'], async (req) => { const b = await body(req); const sid = need(b.session_id, 'session_id'); hub.catalog.setNote(sid, b.note ?? ''); return json({ ok: true, note: hub.catalog.noteText(sid) }) })
      route('/requests', ['GET', 'POST'], async (req) => {
        if (req.method === 'GET') { const sid = query(req).get('session_id'); return json({ ok: true, requests: hub.catalog.listSaveRequests({ sessionId: sid || null, status: query(req).get('status') || null, limit: 100 }) }) }
        const b = await body(req)
        return json({ ok: true, request: hub.createSaveRequest(need(b.session_id, 'session_id'), { databaseId: need(b.database_id, 'database_id'), turns: b.turns, title: b.title ?? '', note: b.note ?? '' }), message: '已手动标记。下一步由当前对话的 AI 读取这些轮次并归档、整理；不会自动回追其它轮次。' })
      })
      route('/requests/cancel', ['POST'], async (req) => { const b = await body(req); const r = hub.catalog.getSaveRequest(need(b.id, 'id')); if (!r) throw new LedgerError('REQUEST_NOT_FOUND', '找不到保存请求', 404); if (!['pending', 'failed'].includes(r.status)) throw new LedgerError('REQUEST_NOT_PENDING', '只有待处理或失败的请求可以取消', 409); return json({ ok: true, request: hub.catalog.updateSaveRequest(r.id, { status: 'cancelled' }) }) })
      route('/operations', ['GET'], async (req) => {
        const q = query(req); const id = q.get('id')
        if (id) { const op = hub.catalog.getOperation(id); if (!op) throw new LedgerError('OPERATION_NOT_FOUND', '找不到该操作', 404); return json({ ok: true, operation: op }) }
        return json({ ok: true, operations: hub.catalog.listOperations({ sessionId: q.get('session_id') || null, status: q.get('status') || null, limit: 100 }) })
      })
      route('/operations/confirm', ['POST'], async (req) => { const b = await body(req); return json({ ok: true, operation: hub.confirmOperation(need(b.id, 'id'), { trustMode: b.trust_mode === true }) }) })
      route('/operations/reject', ['POST'], async (req) => { const b = await body(req); return json({ ok: true, operation: hub.rejectOperation(need(b.id, 'id')) }) })
      route('/search', ['GET'], async (req) => {
        const q = query(req)
        return json(hub.userSearch({ query: q.get('q') ?? '', databaseId: q.get('database_id') || null, folderId: q.get('folder_id') || null, channel: q.get('channel') || 'all', limit: int(q.get('limit'), 40), offset: int(q.get('offset'), 0) }))
      })
      route('/round', ['GET'], async (req) => {
        const q = query(req); return json(hub.userReadRound(need(q.get('database_id'), 'database_id'), need(q.get('round_id'), 'round_id'), layersFrom(q.get('layers'))))
      })
      route('/backups/restore', ['POST'], async (req) => { const b = await body(req); return json(hub.restoreBackup(need(b.id, 'id'))) })
      route('/sessions', ['GET'], async (req) => json({ ok: true, sessions: await manager.list({ includeArchived: query(req).get('include_archived') !== '0' }) }))
      route('/risk', ['GET'], async (req) => json({ ok: true, risk: await manager.riskFor(need(query(req).get('session_id'), 'session_id')) }))
      route('/sessions/manage', ['POST'], async (req) => { const b = await body(req); return json(await manager.manage(need(b.session_id, 'session_id'), need(b.action, 'action'))) })
      route('/sessions/delete', ['POST'], async (req) => { const b = await body(req); return json(await manager.delete(need(b.session_id, 'session_id'), { acknowledged: bool(b.acknowledged), backup: bool(b.backup, true), allowRunning: bool(b.allow_running) })) })
      route('/sessions/batch-preview', ['POST'], async (req) => { const b = await body(req); return json({ ok: true, ...(await manager.batchPreview(Array.isArray(b.session_ids) ? b.session_ids : [])) }) })
      route('/sessions/batch-delete', ['POST'], async (req) => {
        const b = await body(req); const ids = [...new Set((Array.isArray(b.session_ids) ? b.session_ids : []).map(String))]
        const acked = new Set((Array.isArray(b.acknowledged_ids) ? b.acknowledged_ids : []).map(String)); const results = []
        for (const id of ids) {
          try { const r = await manager.delete(id, { acknowledged: acked.has(id), backup: bool(b.backup, true), allowRunning: false }); results.push({ id, ...r }) }
          catch (e) { results.push({ id, ok: false, deleted: false, error: e.message }) }
        }
        return json({ ok: results.every((r) => r.deleted || r.requires_acknowledgement), results, deleted: results.filter((r) => r.deleted).length, blocked: results.filter((r) => r.requires_acknowledgement).map((r) => r.id) })
      })
    } catch (e) {
      for (const d of disposers) { try { Promise.resolve(d()).catch(() => {}) } catch {} }
      throw e
    }
    return () => Promise.all(disposers.map((d) => Promise.resolve(d()).catch(() => {}))).then(() => undefined)
  }, 'dialogue-ledger.http-api')
}
