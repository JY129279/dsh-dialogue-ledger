import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub, summarizeEvents } from '../src/hub.js'
import { ConversationManager } from '../src/manager.js'
import { createLedgerTools } from '../src/tools.js'
import { registerHttpApi, API_BASE } from '../src/server.js'

const temp = (label) => mkdtempSync(join(tmpdir(), `ledger-${label}-`))
const u = (seq, text, time = 1_800_000_000_000 + seq) => ({ type: 'user/message', seq, time, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const a = (seq, turn, blocks, time = 1_800_000_000_000 + seq) => ({ type: 'assistant/message', seq, time, data: { turn, message: { role: 'assistant', content: blocks } } })
function conversation() {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    u(2, '请分析项目怎样部署，并查一下官方文档。', 1001),
    a(3, 1, [{ type: 'reasoning', text: '先查官方文档，再比较部署方式。' }, { type: 'tool-call', id: 'call_1', name: 'web_fetch', arguments: '{"url":"https://docs.example.test/deploy"}' }], 1002),
    { type: 'tool/call', seq: 4, time: 1003, data: { turn: 1, callId: 'call_1', name: 'web_fetch', arguments: '{"url":"https://docs.example.test/deploy"}' } },
    { type: 'tool/result', seq: 5, time: 1004, data: { turn: 1, message: { role: 'tool', toolCallId: 'call_1', isError: false, content: [{ type: 'text', text: 'Official docs: use Docker Compose.' }] } } },
    a(6, 1, [{ type: 'text', text: '结论：官方文档推荐用 Docker Compose 部署。' }], 1005),
    { type: 'turn/end', seq: 7, time: 1006, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 8, time: 2001, data: { turn: 2 } },
    u(9, '谢谢，顺便记住我喜欢简洁回答。', 2002),
    a(10, 2, [{ type: 'reasoning', text: '这是偏好，应该记住。' }, { type: 'text', text: '好的，记住你喜欢简洁回答。' }], 2003),
    { type: 'turn/end', seq: 11, time: 2004, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
}
function setup(label = 'hub') {
  const dir = temp(label)
  const hub = new LedgerHub({ home: dir })
  return { dir, hub, close() { try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}

test('multiple independent SQLite databases and virtual folders; drag only changes catalog', () => {
  const t = setup('catalog')
  try {
    const root = t.hub.catalog.createFolder({ name: '学习', description: '长期学习资料' })
    const child = t.hub.catalog.createFolder({ name: '项目 A', parentId: root.id })
    const db = t.hub.createDatabase({ name: '项目 A 访谈', description: '访谈归档', folderId: child.id, keywords: ['访谈'] })
    assert.notEqual(db.db_path, t.hub.catalog.getDatabase(t.hub.defaultId).db_path)
    assert.equal(existsSync(db.db_path), true)
    assert.equal(t.hub.catalog.tree().folders[0].children[0].databases[0].code, db.code)
    const before = statSync(db.db_path).ino
    t.hub.catalog.moveNode('database', db.id, root.id)
    assert.equal(t.hub.catalog.getDatabase(db.id).folder_id, root.id)
    assert.equal(statSync(db.db_path).ino, before)
    assert.throws(() => t.hub.catalog.moveNode('folder', root.id, child.id), /自身或自己的子目录/)
    const custom = join(t.dir, 'elsewhere', 'custom.sqlite3'); mkdirSync(join(t.dir, 'elsewhere'))
    const moved = t.hub.relocateDatabase(db.id, custom)
    assert.equal(moved.db_path, custom); assert.equal(existsSync(custom), true); assert.equal(existsSync(db.db_path), true)
    t.hub.refresh(db.id)
    assert.equal(t.hub.store(db.id).getStats().schema_version, 2)
  } finally { t.close() }
})

test('per-conversation AI access is default-off and allowed databases are invisible in other conversations', () => {
  const t = setup('access')
  try {
    const a1 = t.hub.createDatabase({ name: '公开笔记' })
    const a2 = t.hub.createDatabase({ name: '私人日记' })
    assert.equal(t.hub.guide('s1').ai_enabled, false)
    // search with no allowed DB simply returns nothing; writes/browsing a real code are denied.
    assert.equal(t.hub.search('s1', { query: 'anything' }).count, 0)
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [a1.id] })
    t.hub.catalog.setPolicy('s2', { ai_enabled: true, allowed_db_ids: [a2.id] })
    const g1 = t.hub.guide('s1')
    assert.deepEqual(g1.allowed_database_codes, [a1.code])
    assert.equal(JSON.stringify(g1).includes(a1.db_path), false)
    assert.equal(JSON.stringify(g1).includes(a2.code), false)
    assert.deepEqual(t.hub.guide('s2').allowed_database_codes, [a2.code])
    assert.throws(() => t.hub.browse('s1', { code: a2.code }), (e) => e.code === 'ACCESS_OR_CODE_DENIED')
    assert.throws(() => t.hub.proposeOrganize('s1', { database_code: a2.code, round_id: 'rd_x', entries: [] }), (e) => e.code === 'AI_ACCESS_DENIED')
    t.hub.catalog.setPolicy('s1', { ai_enabled: false })
    assert.equal(t.hub.guide('s1').ai_enabled, false)
    assert.equal(t.hub.catalog.getPolicy('s2').ai_enabled, true)
  } finally { t.close() }
})

test('complete-process archive: real reasoning, tool arguments/result, final answer and raw events survive', async () => {
  const t = setup('archive')
  try {
    const db = t.hub.createDatabase({ name: '部署档案' })
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const events = conversation()
    assert.deepEqual(summarizeEvents(events).map((r) => r.turn_no), [1, 2])
    const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1], title: '部署方案' })
    const saved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: { title: '部署讨论' }, events }))
    assert.equal(saved.inserted_events, 7); assert.equal(saved.rounds.length, 1); assert.equal(saved.label, 'A')
    const rid = saved.rounds[0].id
    const summary = t.hub.readRound('s1', rid, ['summary'])
    assert.equal('user_text' in summary, false); assert.equal('tools' in summary, false); assert.equal('reasoning' in summary, false)
    const body = t.hub.readRound('s1', rid, ['body'])
    assert.match(body.user_text, /分析项目怎样部署/); assert.match(body.assistant_text, /Docker Compose/); assert.equal('reasoning' in body, false)
    const reasoning = t.hub.readRound('s1', rid, ['reasoning'])
    assert.match(reasoning.reasoning, /先查官方文档/); assert.equal('tools' in reasoning, false)
    const tools = t.hub.readRound('s1', rid, ['tools_summary', 'tools'])
    assert.deepEqual(tools.tools_summary, [{ name: 'web_fetch', status: 'success', is_error: false, result_chars: 34 }])
    assert.match(tools.tools[0].arguments, /docs\.example\.test/); assert.match(tools.tools[0].result, /Docker Compose/)
    const raw = t.hub.readRound('s1', rid, ['raw'])
    assert.equal(raw.raw_events.length, 7); assert.ok(raw.raw_events.some((e) => e.type === 'tool/call')); assert.ok(raw.raw_events.some((e) => e.type === 'tool/result'))
    // Turn 2 was not selected.
    assert.equal(t.hub.search('s1', { query: '简洁回答' }).count, 0)
    // Replaying the request is idempotent and cannot duplicate the raw archive or the round.
    const again = t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events }))
    await assert.rejects(again, /已经是 archived/)
  } finally { t.close() }
})

test('A/B labels, new-content detection, pending/failed caution, and DSH archive independence', async () => {
  const t = setup('risk')
  try {
    const events = conversation()
    const db = t.hub.createDatabase({ name: '留存库' })
    const ctx = { get(name) { if (name === 'sessionQuery') return { readSession: async () => ({ header: { title: 'x' }, events }) }; return undefined } }
    const manager = new ConversationManager({ ctx, hub: t.hub })
    let r = await manager.riskFor('s1'); assert.equal(r.label, 'B'); assert.equal(r.level, 'never'); assert.equal(r.requires_ack, true)
    const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] })
    r = await manager.riskFor('s1'); assert.equal(r.level, 'uncertain'); assert.equal(r.code, 'ARCHIVE_PENDING')
    await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events }))
    r = await manager.riskFor('s1'); assert.equal(r.label, 'A'); assert.equal(r.level, 'new_content'); assert.equal(r.code, 'NEW_CONTENT_AFTER_SAVE'); assert.equal(r.last_saved_seq, 7); assert.equal(r.last_seq, 10)
    // Saving the remaining selected turn moves the saved position, after which nothing is newer.
    const req2 = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [2] }); await t.hub.archiveRequest('s1', req2.id, async () => ({ header: {}, events }))
    r = await manager.riskFor('s1'); assert.equal(r.label, 'A'); assert.equal(r.level, 'safe'); assert.equal(r.requires_ack, false)
    // DSH archive/pin metadata is not part of the activity log we read here.
    assert.ok(!events.some((e) => /^workspace\/(archive|pin)/.test(e.type)))
    // A failed request makes an apparently archived conversation uncertain.
    const failed = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [3] }); t.hub.catalog.updateSaveRequest(failed.id, { status: 'failed', error: 'simulated' })
    r = await manager.riskFor('s1'); assert.equal(r.label, 'A'); assert.equal(r.level, 'uncertain'); assert.equal(r.code, 'ARCHIVE_FAILED')
  } finally { t.close() }
})

test('organize/write is preview-only until user confirms, then force-backs up and applies atomically', async () => {
  const t = setup('write')
  try {
    const db = t.hub.createDatabase({ name: '项目资料' }); const other = t.hub.createDatabase({ name: '别的库' })
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id, other.id] })
    const events = conversation(); const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] })
    const saved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events })); const rid = saved.rounds[0].id
    const args = { database_code: db.code, round_id: rid, title: '项目部署方式', summary: '查询官方文档后确认采用 Docker Compose。', core_conclusion: 'Docker Compose', keywords: ['部署', 'Docker Compose'], entries: [{ kind: 'method', title: '部署方案', content: '根据官方文档，使用 Docker Compose 部署。' }, { kind: 'decision', title: '采用 Docker Compose', content: '最终结论是采用 Docker Compose。' }], reason: '把这一轮沉淀成可复用方法' }
    const proposed = t.hub.proposeOrganize('s1', args)
    assert.equal(proposed.applied, false); assert.equal(proposed.requires_confirmation, true)
    assert.equal(t.hub.readRound('s1', rid, ['summary']).annotated, false)
    assert.equal(t.hub.store(db.id).listRoundEntries(rid).length, 0)
    assert.equal(t.hub.catalog.listBackups().length, 0)
    assert.equal(proposed.operation.preview.changes.filter((x) => x.collection === 'knowledge_entry').length, 2)
    const applied = t.hub.confirmOperation(proposed.operation.id, { trustMode: false })
    assert.equal(applied.status, 'applied'); assert.ok(applied.backup_id)
    assert.equal(t.hub.catalog.getPolicy('s1').trust_mode, false)
    const backup = t.hub.catalog.listBackups().find((b) => b.id === applied.backup_id)
    assert.equal(existsSync(backup.path), true)
    assert.equal(createHash('sha256').update(readFileSync(backup.path)).digest('hex'), backup.checksum)
    assert.equal(t.hub.readRound('s1', rid, ['summary']).annotated, true)
    assert.equal(t.hub.store(db.id).listRoundEntries(rid).length, 2)
    assert.equal(t.hub.catalog.listSaveRequests({ sessionId: 's1', status: 'organized' }).length, 1)
    // Repeating the same organize produces an update, not duplicate entries.
    const again = t.hub.proposeOrganize('s1', { ...args, summary: '修订后的摘要' }); assert.equal(again.applied, false)
    assert.ok(again.operation.preview.changes.some((c) => c.type === 'update' && c.collection === 'round_card'))
    assert.equal(t.hub.confirmOperation(again.operation.id).status, 'applied')
    assert.equal(t.hub.store(db.id).listRoundEntries(rid).filter((e) => e.status === 'active').length, 2)
  } finally { t.close() }
})

test('trust mode is per conversation, backs up every automatic write, and rejects delete from another conversation', async () => {
  const t = setup('trust')
  try {
    const db = t.hub.createDatabase({ name: '信任测试' }); const events = conversation()
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    t.hub.catalog.setPolicy('s2', { ai_enabled: true, allowed_db_ids: [db.id] })
    const req1 = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] }); const saved = await t.hub.archiveRequest('s1', req1.id, async () => ({ header: {}, events }))
    const req2 = t.hub.createSaveRequest('s2', { databaseId: db.id, turns: [2] }); await t.hub.archiveRequest('s2', req2.id, async () => ({ header: {}, events }))
    const rid = saved.rounds[0].id
    const first = t.hub.proposeOrganize('s1', { database_code: db.code, round_id: rid, title: '部署', summary: '摘要', keywords: ['部署'], entries: [{ kind: 'fact', title: '方式', content: '用 Docker Compose' }] })
    const confirmed = t.hub.confirmOperation(first.operation.id, { trustMode: true })
    assert.equal(confirmed.status, 'applied'); assert.equal(t.hub.catalog.getPolicy('s1').trust_mode, true); assert.equal(t.hub.catalog.getPolicy('s2').trust_mode, false)
    const before = t.hub.catalog.listBackups().length
    const auto = t.hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: [{ round_id: rid, kind: 'fact', title: '部署工具', content: 'Docker Compose 是编排工具' }], reason: '补充事实' })
    assert.equal(auto.applied, true); assert.equal(auto.trusted_mode, true); assert.equal(auto.operation.backup_id != null, true)
    assert.equal(t.hub.catalog.listBackups().length, before + 1)
    const entries = t.hub.store(db.id).listRoundEntries(rid); assert.equal(entries.filter((e) => e.status === 'active').length, 2)
    // A different conversation cannot soft-delete entries created from s1.
    assert.throws(() => t.hub.proposeWrite('s2', { database_code: db.code, action: 'delete', entry_ids: [entries[0].id] }), (e) => e.code === 'CROSS_SESSION_DELETE')
    const del = t.hub.proposeWrite('s1', { database_code: db.code, action: 'delete', entry_ids: [entries[0].id], reason: '不再需要此条' })
    assert.equal(del.applied, true)
    const after = t.hub.store(db.id).listRoundEntries(rid).find((e) => e.id === entries[0].id)
    assert.equal(after.status, 'archived') // soft delete, original content and archive remain
    // Trust does not grant access to a database outside this conversation's allow-list.
    const forbidden = t.hub.createDatabase({ name: '禁止访问' })
    assert.throws(() => t.hub.proposeWrite('s1', { database_code: forbidden.code, action: 'upsert', entries: [] }), (e) => e.code === 'AI_ACCESS_DENIED')
  } finally { t.close() }
})

test('verified backup restore recovers previous database state and keeps current file', async () => {
  const t = setup('restore')
  try {
    const db = t.hub.createDatabase({ name: '恢复测试' }); const events = conversation()
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] }); const saved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events })); const rid = saved.rounds[0].id
    const op = t.hub.proposeOrganize('s1', { database_code: db.code, round_id: rid, title: '新标题', summary: '新摘要', keywords: ['新'], entries: [{ kind: 'fact', title: '新条目', content: '写入的内容' }] })
    const done = t.hub.confirmOperation(op.operation.id); assert.equal(done.status, 'applied')
    const restored = t.hub.restoreBackup(done.backup_id)
    assert.equal(restored.ok, true); assert.equal(existsSync(restored.previous_file), true)
    assert.equal(t.hub.readRound('s1', rid, ['summary']).title, '请分析项目怎样部署，并查一下官方文档。')
    assert.equal(t.hub.store(db.id).listRoundEntries(rid).length, 0)
  } finally { t.close() }
})

test('automatic mode only archives events at/after its per-session effective position', () => {
  const t = setup('auto')
  try {
    const db = t.hub.createDatabase({ name: '自动归档目标' })
    t.hub.catalog.setPolicy('s-auto', { mode: 'automatic', archive_target: db.id, effective_from_seq: 5 })
    t.hub.catalog.setPolicy('s-manual', { mode: 'manual', archive_target: db.id })
    for (const e of conversation().slice(0, 6)) {
      t.hub.onLiveEvent('s-auto', { title: 'auto' }, e); t.hub.onLiveEvent('s-manual', { title: 'manual' }, e)
    }
    // No event before seq 5 was written, even though mode was already automatic.
    const raw = t.hub.store(db.id).db.prepare('SELECT seq FROM raw_events ORDER BY seq').all().map((x) => x.seq)
    assert.deepEqual(raw, [5, 6]); assert.equal(t.hub.catalog.archiveState('s-auto').last_saved_seq, 6)
    assert.equal(t.hub.catalog.archiveState('s-manual').label, 'B')
  } finally { t.close() }
})

test('HTTP API is same-origin registered, enforces confirm/trust backup, and keeps browser user search unrestricted', async () => {
  const t = setup('http')
  try {
    const routes = new Map(); const disposers = []
    const ctx = {
      get(name) {
        if (name === 'connection') return { fetch: { register(r) { for (const m of r.methods) routes.set(m + ' ' + r.path, r.fetch); return () => {} } } }
        if (name === 'sessionQuery') return { readSession: async () => ({ header: {}, events: conversation() }) }
        return undefined
      },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    }
    const manager = new ConversationManager({ ctx, hub: t.hub })
    const off = registerHttpApi(ctx, t.hub, manager, '2.0.0'); assert.equal(typeof off, 'function')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix.split('?')[0]); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const j = async (...a) => (await call(...a)).json()
    assert.equal((await j('GET', '/health')).activeBackend, true)
    const health = await call('GET', '/health'); assert.equal(health.headers.get('cache-control'), 'no-store')
    const db = (await j('POST', '/databases', { action: 'create', name: 'HTTP 库', description: 'x' })).database
    const pol = await j('POST', '/policy', { session_id: 's1', ai_enabled: true, allowed_db_ids: [db.id] }); assert.equal(pol.policy.ai_enabled, true)
    const req = (await j('POST', '/requests', { session_id: 's1', database_id: db.id, turns: [1] })).request
    const hubSaved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events: conversation() })); const rid = hubSaved.rounds[0].id
    const op = t.hub.proposeOrganize('s1', { database_code: db.code, round_id: rid, title: 'HTTP 整理', summary: '通过接口确认', keywords: ['HTTP'], entries: [{ kind: 'fact', title: '条目', content: '来自界面确认写入' }] })
    assert.equal((await j('POST', '/operations/confirm', { id: op.operation.id, trust_mode: false })).operation.status, 'applied')
    const catalog = await j('GET', '/catalog?session_id=s1'); assert.equal(catalog.session.archive.label, 'A'); assert.ok(catalog.backups.length >= 1)
    // Browser user search works even with no AI access; AI tools remain gated.
    t.hub.catalog.setPolicy('s1', { ai_enabled: false })
    assert.equal((await j('GET', '/search?q=HTTP')).hits.length >= 1, true)
    assert.equal(t.hub.guide('s1').ai_enabled, false)
    const rr = await j('GET', '/round?database_id=' + encodeURIComponent(db.id) + '&round_id=' + rid + '&layers=summary,body'); assert.match(rr.user_text, /部署/)
    const tools = createLedgerTools({ ctx, hub: t.hub, config: {} }); assert.deepEqual(tools.map((x) => x.name), ['ledger_catalog', 'ledger_browse', 'ledger_read', 'ledger_search', 'ledger_requests', 'ledger_archive_request', 'ledger_organize', 'ledger_write', 'ledger_status'])
    const readDenied = JSON.parse((await tools.find((x) => x.name === 'ledger_read').execute({ round_id: rid, layers: ['body'] }, { agent: { session: { id: 's1' } } })).text)
    assert.equal(readDenied.ok, false)
  } finally { t.close() }
})
