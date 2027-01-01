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
async function body(req, maxBytes = 1024 * 1024) {
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > maxBytes) throw new LedgerError('REQUEST_TOO_LARGE', '请求正文过大', 413)
  const text = await req.text()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new LedgerError('REQUEST_TOO_LARGE', '请求正文过大', 413)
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
export function registerHttpApi(ctx, hub, manager, version = '2.6.0', organizer = null) {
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
        if (sid) { try { await hub.ensureNewSessionDefault(sid, (id) => readHostSessionForUi(ctx, id)) } catch {} }
        return json(hub.catalogSnapshot(sid))
      })
      route('/new-session-access', ['POST'], async (req) => {
        const b = await body(req)
        if (typeof b.enabled !== 'boolean') throw new LedgerError('BAD_ENABLED', 'enabled 必须是 true 或 false')
        const setting = hub.catalog.setNewSessionAccess(b.enabled)
        return json({
          ok: true, new_session_access: setting,
          message: setting.enabled
            ? '已开启：之后新建的对话会自动开启数据库访问（默认只读）并允许读取全部数据库；已有对话的权限不变，每个对话仍可单独关闭或调整范围。'
            : '已关闭：之后新建的对话默认不开启数据库访问。已有对话的权限不变。',
        })
      })
      route('/session-switch', ['GET', 'POST'], async (req) => {
        if (req.method === 'GET') {
          const sid = need(query(req).get('session_id'), 'session_id')
          try { await hub.ensureNewSessionDefault(sid, (id) => readHostSessionForUi(ctx, id)) } catch {}
          return json(hub.sessionSwitchState(sid))
        }
        const b = await body(req)
        if (typeof b.enabled !== 'boolean') throw new LedgerError('BAD_ENABLED', 'enabled 必须是 true 或 false')
        const sid = need(b.session_id, 'session_id')
        try { await hub.ensureNewSessionDefault(sid, (id) => readHostSessionForUi(ctx, id)) } catch {}
        const state = hub.setSessionSwitch(sid, b.enabled)
        organizer?.kick()
        return json(state)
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
      route('/databases/export', ['POST'], async (req) => {
        const b = await body(req); return json(hub.exportDatabase(need(b.database_id, 'database_id')))
      })
      route('/databases/import', ['POST'], async (req) => {
        const b = await body(req, 180 * 1024 * 1024)
        return json(hub.importDatabase({ name: b.name ?? '', base64: b.base64 ?? '', sha256: b.sha256 ?? '' }))
      })
      route('/session', ['GET'], async (req) => {
        const sid = need(query(req).get('session_id'), 'session_id')
        try { await hub.ensureNewSessionDefault(sid, (id) => readHostSessionForUi(ctx, id)) } catch {}
        let rounds = []; let error = null
        try { const snap = await readHostSessionForUi(ctx, sid); rounds = summarizeEvents(snap.events) } catch (e) { error = e.message }
        return json({ ok: true, session_id: sid, policy: hub.catalog.getPolicy(sid), archive: hub.catalog.archiveState(sid), note: hub.catalog.noteText(sid), rounds, jobs: hub.catalog.listJobs({ sessionId: sid, limit: 100 }), organizer: organizer ? { active: !organizer.stopped, model_running: Boolean(organizer.abort), active_requests: organizer.active_requests ?? 0, concurrency: organizer.concurrency ?? 1, executor: organizer.executorStatus(sid), privacy: organizer.privacyStatus(sid) } : null, error })
      })
      route('/policy', ['POST'], async (req) => {
        const b = await body(req); const sid = need(b.session_id, 'session_id')
        try { await hub.ensureNewSessionDefault(sid, (id) => readHostSessionForUi(ctx, id)) } catch {}
        const old = hub.catalog.getPolicy(sid)
        const patch = {}
        for (const k of ['mode', 'ai_enabled', 'trust_mode', 'archive_target', 'allowed_db_ids']) if (Object.hasOwn(b, k)) patch[k] = b[k]
        if (b.mode !== undefined && b.mode !== old.mode) {
          if (b.mode === 'automatic') {
            let seq = int(b.effective_from_seq, NaN)
            if (!Number.isSafeInteger(seq)) { try { const snap = await readHostSessionForUi(ctx, sid); seq = snap.events.reduce((m, e) => Math.max(m, Number.isSafeInteger(e?.seq) ? e.seq : -1), -1) + 1 } catch { seq = 0 } }
            patch.effective_from_seq = seq
          } else patch.effective_from_seq = int(b.effective_from_seq, 0)
        }
        const policy = hub.catalog.setPolicy(sid, patch)
        organizer?.kick()
        return json({ ok: true, policy, message: '切换只记录生效位置，不会自动回追归档切换前的内容。' })
      })
      route('/note', ['POST'], async (req) => { const b = await body(req); const sid = need(b.session_id, 'session_id'); hub.catalog.setNote(sid, b.note ?? ''); return json({ ok: true, note: hub.catalog.noteText(sid) }) })
      route('/requests', ['GET', 'POST'], async (req) => {
        if (req.method === 'GET') { const sid = query(req).get('session_id'); return json({ ok: true, requests: hub.catalog.listSaveRequests({ sessionId: sid || null, status: query(req).get('status') || null, limit: 100 }) }) }
        const b = await body(req)
        const request = hub.createSaveRequest(need(b.session_id, 'session_id'), { databaseId: need(b.database_id, 'database_id'), turns: b.turns, title: b.title ?? '', note: b.note ?? '' })
        organizer?.kick()
        const policy = hub.catalog.getPolicy(request.session_id)
        return json({ ok: true, request, message: policy.ai_enabled ? '已手动标记并加入后台队列：先保存所选轮次的完整原文，再由 AI 整理索引卡。不会自动回追其它轮次。' : '已加入后台队列：先保存所选轮次的完整原文。当前对话的 AI 访问关闭，原文保存后整理会暂停；开启访问后会自动继续，不会自动回追其它轮次。' })
      })
      route('/requests/cancel', ['POST'], async (req) => { const b = await body(req); const r = hub.catalog.getSaveRequest(need(b.id, 'id')); if (!r) throw new LedgerError('REQUEST_NOT_FOUND', '找不到保存请求', 404); if (!['pending', 'failed'].includes(r.status)) throw new LedgerError('REQUEST_NOT_PENDING', '只有待处理或失败的请求可以取消', 409); const request = hub.catalog.updateSaveRequest(r.id, { status: 'cancelled' }); organizer?.kick(); return json({ ok: true, request }) })
      route('/organizer/retry', ['POST'], async (req) => {
        const b = await body(req); const job = hub.catalog.getJob(need(b.id, 'id')); if (!job) throw new LedgerError('JOB_NOT_FOUND', '找不到整理任务', 404)
        if (!['failed', 'cancelled'].includes(job.status)) throw new LedgerError('JOB_NOT_RETRYABLE', '只有失败或已取消的任务可以重试', 409)
        if (job.source === 'manual_archive' && job.request_id) {
          const r = hub.catalog.getSaveRequest(job.request_id)
          if (!r || !['failed', 'pending', 'validating'].includes(r.status)) throw new LedgerError('REQUEST_NOT_RETRYABLE', '该存档请求已不在可重试状态', 409)
          hub.catalog.updateSaveRequest(r.id, { status: 'pending', error: '' })
        }
        if (job.source === 'manual_round' && job.request_id) {
          const r = hub.catalog.getSaveRequest(job.request_id)
          if (r?.status === 'failed') hub.catalog.updateSaveRequest(r.id, { status: 'archived', error: '' })
        }
        const updated = hub.catalog.updateJob(job.id, { status: 'queued', error: null, executor: null, subagent_id: null, subagent_name: null })
        organizer?.kick(); return json({ ok: true, job: updated })
      })
      route('/curation', ['GET', 'POST'], async (req) => {
        if (req.method === 'GET') {
          organizer?.reconcileCuration?.()
          const q = query(req)
          return json({ ok: true, runs: hub.catalog.listCurationRuns({ sessionId: q.get('session_id') || null, databaseId: q.get('database_id') || null, limit: int(q.get('limit'), 50) }), concurrency: organizer?.concurrency ?? 1, max_kept_rounds: organizer?.maxKeptRounds ?? 24, executor: organizer?.executorStatus?.(q.get('session_id') || null) ?? null, privacy: organizer?.privacyStatus?.(q.get('session_id') || null) ?? null })
        }
        const b = await body(req)
        const databaseId = need(b.database_id, 'database_id'); const db = hub.catalog.getDatabase(databaseId)
        if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '目标数据库不存在', 404)
        const ids = [...new Set((Array.isArray(b.session_ids) ? b.session_ids : [b.session_id]).filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean))]
        if (!ids.length) throw new LedgerError('SESSION_REQUIRED', '请至少选择一个要交给 AI 筛选的对话')
        if (ids.length > 30) throw new LedgerError('TOO_MANY_CONVERSATIONS', '一次最多提交 30 个对话，请分批交给 AI 筛选', 400)
        // Validate every candidate before creating the first run, so a stale
        // active duplicate cannot leave half a batch behind.
        const active = hub.catalog.db.prepare("SELECT session_id FROM curation_runs WHERE database_id=? AND status IN ('queued','screening','organizing','awaiting_confirmation')").all(db.id)
        const busy = new Set(active.map((x) => x.session_id)); const conflict = ids.filter((id) => busy.has(id))
        if (conflict.length) throw new LedgerError('CURATION_ACTIVE', `所选对话中有 ${conflict.length} 项正在筛选、整理或等待确认；请先处理或取消后再提交。`, 409)
        const titles = b.titles && typeof b.titles === 'object' && !Array.isArray(b.titles) ? b.titles : {}
        const runs = ids.map((id) => hub.catalog.createCurationRun({ sessionId: id, databaseId: db.id, title: typeof titles[id] === 'string' ? titles[id] : '', goal: typeof b.goal === 'string' ? b.goal : '' }))
        organizer?.kick()
        const executor = organizer?.executorStatus?.()
        const worker = executor?.effective === 'subagent' ? '独立子代理' : '当前主模型'
        return json({ ok: true, runs, message: `已把 ${runs.length} 个对话交给${worker}并行筛选（最多同时 ${organizer?.concurrency ?? 1} 个任务）。先把所选对话原文安全归档，再由 AI 选择值得留存的轮次并逐轮整理；不会仅凭“已归档”就全部写入知识。` })
      })
      route('/curation/one-click', ['POST'], async (req) => {
        if (!organizer) throw new LedgerError('ORGANIZER_UNAVAILABLE', '后台 AI 整理器未启用', 503)
        const b = await body(req); const sid = need(b.session_id, 'session_id'); const databaseId = need(b.database_id, 'database_id')
        const db = hub.catalog.getDatabase(databaseId); if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '目标数据库不存在', 404)
        const run = hub.catalog.createCurationRun({ sessionId: sid, databaseId: db.id, title: typeof b.title === 'string' ? b.title : '', goal: typeof b.goal === 'string' ? b.goal : '', autoApply: true })
        organizer.kick()
        return json({ ok: true, run, message: '已提交一键入库：先保存完整原文，AI 筛选值得留存的轮次并整理，再做一次独立查重审核。只有完整审核包未超预算、每条草稿都有明确布尔决定且确认不重复时才自动写入；缺项、错项或超预算整轮停在待审。写入前确保有批量回滚基线（同盘临时快照，默认保留 24 小时），模型数据范围与目标提供方见本页披露。' })
      })
      route('/organizer/config', ['POST'], async (req) => {
        if (!organizer) throw new LedgerError('ORGANIZER_UNAVAILABLE', '后台 AI 整理器未启用', 503)
        const b = await body(req)
        const executor = organizer.setExecutor(b.executor)
        const mode = executor.setting === 'auto' ? '自动选择（子代理可用时优先使用子代理）' : executor.setting === 'subagent' ? '子代理（必须使用）' : '主模型直连'
        return json({ ok: true, executor, message: `整理执行方式已设为：${mode}。${executor.setting === 'subagent' && !executor.subagent_available ? ` 当前子代理不可用：${executor.reason}。新任务会等待你打开可用对话或切换执行方式。` : executor.effective === 'subagent' ? ' 新开始的筛选和整理任务会由独立子代理完成；已经在运行的任务不变。' : ' 新开始的任务由主模型直接完成。'}` })
      })
      route('/organizer/privacy', ['GET', 'POST'], async (req) => {
        if (!organizer) throw new LedgerError('ORGANIZER_UNAVAILABLE', '后台 AI 整理器未启用', 503)
        if (req.method === 'GET') return json({ ok: true, privacy: organizer.privacyStatus(query(req).get('session_id') || null) })
        const b = await body(req); const privacy = organizer.setPrivacy(b.mode)
        return json({ ok: true, privacy, message: privacy.setting === 'local-only' ? `已开启仅本地推理：只允许 ${privacy.allowed_local_providers.join('、')} 等本地允许清单中的提供方。${privacy.effective ? `当前路线 ${privacy.provider}/${privacy.model} 可用。` : privacy.reason}` : `已恢复为使用当前配置的提供方：${privacy.provider || '未找到'}/${privacy.model || '未找到'}。` })
      })
      route('/curation/cancel', ['POST'], async (req) => {
        const b = await body(req); if (!organizer) throw new LedgerError('ORGANIZER_UNAVAILABLE', '后台 AI 整理器未启用', 503)
        const run = organizer.cancelCuration(need(b.id, 'id')); if (!run) throw new LedgerError('CURATION_NOT_FOUND', '找不到 AI 筛选任务', 404)
        organizer.kick(); return json({ ok: true, run })
      })
      route('/curation/retry', ['POST'], async (req) => {
        const b = await body(req); if (!organizer) throw new LedgerError('ORGANIZER_UNAVAILABLE', '后台 AI 整理器未启用', 503)
        const found = hub.catalog.getCurationRun(need(b.id, 'id')); if (!found) throw new LedgerError('CURATION_NOT_FOUND', '找不到 AI 筛选任务', 404)
        const heldAudit = found.auto_apply === 1 && found.status === 'awaiting_confirmation' && /自动查重未自动放行/.test(found.error ?? '')
        if (!['failed', 'partial', 'rejected'].includes(found.status) && !heldAudit) throw new LedgerError('CURATION_NOT_RETRYABLE', '只有失败、部分失败、被拒绝或因自动查重不完整而停在待审的 AI 筛选任务可以重试', 409)
        const run = organizer.retryCuration(found.id); return json({ ok: true, run })
      })
      route('/operations', ['GET'], async (req) => {
        const q = query(req); const id = q.get('id')
        if (id) { const op = hub.catalog.getOperation(id); if (!op) throw new LedgerError('OPERATION_NOT_FOUND', '找不到该操作', 404); return json({ ok: true, operation: op }) }
        return json({ ok: true, operations: hub.catalog.listOperations({ sessionId: q.get('session_id') || null, status: q.get('status') || null, limit: 100 }) })
      })
      route('/operations/confirm', ['POST'], async (req) => { const b = await body(req); const operation = hub.confirmOperation(need(b.id, 'id'), { trustMode: b.trust_mode === true }); organizer?.kick(); return json({ ok: true, operation }) })
      route('/operations/confirm-batch', ['POST'], async (req) => {
        const b = await body(req)
        const result = hub.confirmOperations(need(b.session_id, 'session_id'), b.ids, { trustMode: b.trust_mode === true })
        organizer?.kick()
        return json(result)
      })
      route('/operations/reject', ['POST'], async (req) => { const b = await body(req); const operation = hub.rejectOperation(need(b.id, 'id')); organizer?.kick(); return json({ ok: true, operation }) })
      route('/search', ['GET'], async (req) => {
        const q = query(req)
        return json(hub.userSearch({ query: q.get('q') ?? '', databaseId: q.get('database_id') || null, folderId: q.get('folder_id') || null, channel: q.get('channel') || 'all', limit: int(q.get('limit'), 40), offset: int(q.get('offset'), 0) }))
      })
      route('/round', ['GET'], async (req) => {
        const q = query(req); return json(hub.userReadRound(need(q.get('database_id'), 'database_id'), need(q.get('round_id'), 'round_id'), layersFrom(q.get('layers'))))
      })
      route('/backups/restore', ['POST'], async (req) => { const b = await body(req); return json(hub.restoreBackup(need(b.id, 'id'))) })
      route('/backups/delete', ['POST'], async (req) => { const b = await body(req); return json(hub.deleteBackup(need(b.id, 'id'))) })
      route('/backups/policy', ['POST'], async (req) => {
        const b = await body(req); const policy = hub.catalog.setBackupPolicy({ mode: need(b.mode, 'mode') })
        return json({ ok: true, backup_policy: policy, message: policy.mode === 'conversation' ? '备份方式已改为每个对话在每个目标库最多共用一份写入前快照。' : `备份方式已改为每累计 ${policy.entry_batch} 条知识写入一份快照；下一批写入前生效。` })
      })
      route('/inventory', ['GET'], async (req) => json({ ok: true, ...(await manager.inventory({ includeArchived: query(req).get('include_archived') !== '0' })) }))
      route('/sessions', ['GET'], async (req) => {
        const sessions = await manager.list({ includeArchived: query(req).get('include_archived') !== '0' })
        // The one-click list needs each row's real destination before the user clicks it.
        if (organizer) for (const row of sessions) { try { row.ai_privacy = organizer.privacyStatus(row.id) } catch { row.ai_privacy = null } }
        return json({ ok: true, sessions })
      })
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
      // Built-in conversation maintenance, migrated from the vendored MIT host.
      // None of these endpoints exposes the unguarded upstream delete route.
      route('/maintenance', ['GET'], async () => json({ ok: true, ...(await manager.maintenanceOverview()) }))
      route('/maintenance/compression', ['POST'], async (req) => {
        const b = await body(req)
        if (!Number.isInteger(b.after_days)) throw new LedgerError('BAD_RETENTION', 'after_days 须为整数')
        return json({ ok: true, ...(await manager.saveCompressionSettings(b.after_days)) })
      })
      route('/maintenance/compression/run', ['POST'], async () => json({ ok: true, ...(await manager.runCompression()) }))
      route('/maintenance/action', ['POST'], async (req) => {
        const b = await body(req)
        return json({ ok: true, ...(await manager.conversationAction(need(b.session_id, 'session_id'), need(b.action, 'action'))) })
      })
      route('/maintenance/export', ['POST'], async (req) => {
        const b = await body(req)
        return json({ ok: true, ...(await manager.exportConversations(b.session_ids)) })
      })
      route('/maintenance/import', ['POST'], async (req) => {
        const b = await body(req, 90 * 1024 * 1024)
        return json({ ok: true, ...(await manager.importConversations(b.archive)) })
      })
      route('/maintenance/sources', ['POST'], async (req) => {
        const b = await body(req)
        if (b.action === 'add') return json({ ok: true, source: await manager.addSource({ home: b.home, endpoint: b.endpoint ?? '', name: b.name ?? '' }) })
        if (b.action === 'remove') { await manager.removeSource(need(b.source_id, 'source_id')); return json({ ok: true }) }
        throw new LedgerError('BAD_ACTION', 'action 必须是 add / remove')
      })
      route('/maintenance/restart', ['GET', 'POST'], async (req) =>
        req.method === 'GET' ? json({ ok: true, ...(await manager.restartStatus()) }) : json(await manager.restartDesktop()))
    } catch (e) {
      for (const d of disposers) { try { Promise.resolve(d()).catch(() => {}) } catch {} }
      throw e
    }
    return () => Promise.all(disposers.map((d) => Promise.resolve(d()).catch(() => {}))).then(() => undefined)
  }, 'dialogue-ledger.http-api')
}
