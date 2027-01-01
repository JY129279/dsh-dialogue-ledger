import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub, summarizeEvents } from '../src/hub.js'
import { LedgerStore } from '../src/store.js'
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

test('database settings update in place; relocation copies a live archive, refuses overwrite, and survives restart', async () => {
  const t = setup('settings-relocate')
  let reopened = null
  try {
    const db = t.hub.createDatabase({ name: '旧名称', description: '旧说明', keywords: ['原关键词', '台账'] })
    const folder = t.hub.catalog.createFolder({ name: '归档目录' })
    const originalPath = db.db_path
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const request = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1], title: '迁移前存档' })
    const saved = await t.hub.archiveRequest('s1', request.id, async () => ({ header: { title: '迁移测试' }, events: conversation() }))
    const roundId = saved.rounds[0].id
    const beforeStats = t.hub.store(db.id).getStats(null)

    // The edit dialog sends only display metadata. Identity, location, keywords and content remain intact.
    const updated = t.hub.catalog.updateDatabase(db.id, { name: '新名称', description: '新说明', folderId: folder.id })
    assert.equal(updated.id, db.id); assert.equal(updated.code, db.code); assert.equal(updated.name, '新名称')
    assert.equal(updated.description, '新说明'); assert.equal(updated.folder_id, folder.id); assert.equal(updated.db_path, originalPath)
    assert.deepEqual(updated.keywords, ['原关键词', '台账'])
    assert.equal(t.hub.readRound('s1', roundId, ['body']).user_text, '请分析项目怎样部署，并查一下官方文档。')

    // Relocation creates missing parent directories, keeps the old file, and switches reads to the new snapshot.
    const target = join(t.dir, 'new', 'nested', 'relocated.sqlite3')
    const moved = t.hub.relocateDatabase(db.id, target)
    assert.equal(moved.db_path, target); assert.equal(moved.name, '新名称'); assert.equal(existsSync(target), true); assert.equal(existsSync(originalPath), true)
    assert.equal(t.hub.store(db.id).getStats(null).schema_version, beforeStats.schema_version)
    assert.equal(t.hub.readRound('s1', roundId, ['body']).user_text, '请分析项目怎样部署，并查一下官方文档。')
    assert.equal(t.hub.search('s1', { query: 'Docker Compose' }).count >= 1, true)

    // Existing destinations are never overwritten, and the live database stays usable at its current path.
    const occupied = join(t.dir, 'occupied.db'); writeFileSync(occupied, 'do-not-touch')
    assert.throws(() => t.hub.relocateDatabase(db.id, occupied), (e) => e.code === 'RELOCATION_TARGET_EXISTS' && /拒绝覆盖/.test(e.message))
    assert.equal(readFileSync(occupied, 'utf8'), 'do-not-touch'); assert.equal(t.hub.catalog.getDatabase(db.id).db_path, target)
    assert.throws(() => t.hub.relocateDatabase(db.id, 'relative.sqlite3'), (e) => e.code === 'ABSOLUTE_PATH_REQUIRED')
    assert.throws(() => t.hub.relocateDatabase(db.id, join(t.dir, 'new', 'not-a-database.txt')), (e) => e.code === 'BAD_DATABASE_EXTENSION')
    assert.equal(t.hub.relocateDatabase(db.id, target).db_path, target)
    assert.equal(t.hub.readRound('s1', roundId, ['body']).id, roundId)
    // The old file is a real, independently readable snapshot rather than a renamed or deleted source.
    const oldSnapshot = new LedgerStore(originalPath)
    try {
      assert.equal(oldSnapshot.getStats(null).schema_version, beforeStats.schema_version)
      assert.equal(oldSnapshot.readRound(roundId, ['body']).user_text, '请分析项目怎样部署，并查一下官方文档。')
    } finally { oldSnapshot.close() }

    // A fresh host process discovers the edited metadata and relocated database from the catalog.
    t.hub.close()
    reopened = new LedgerHub({ home: t.dir })
    const persisted = reopened.catalog.getDatabase(db.id)
    assert.equal(persisted.name, '新名称'); assert.equal(persisted.description, '新说明'); assert.equal(persisted.db_path, target)
    assert.equal(persisted.folder_id, folder.id); assert.deepEqual(persisted.keywords, ['原关键词', '台账'])
    assert.equal(reopened.readRound('s1', roundId, ['body']).user_text, '请分析项目怎样部署，并查一下官方文档。')
    assert.equal(reopened.store(db.id).getStats(null).schema_version, beforeStats.schema_version)
    assert.equal(existsSync(originalPath), true)
  } finally {
    try { reopened?.close() } catch {}
    try { t.hub.close() } catch {}
    rmSync(t.dir, { recursive: true, force: true })
  }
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

test('risk scan reads only clean A logs, reuses verified activity, and never hides a newly appended live event', async () => {
  const t = setup('risk-fast')
  try {
    const events = conversation()
    const db = t.hub.createDatabase({ name: '快速盘点库' })
    let coldReads = 0; let liveReads = 0; let live = null; let coldFailure = false
    const ctx = { get(name) {
      if (name === 'sessions') return { get: (id) => id === 's1' || id === 's2' ? live : null }
      if (name === 'sessionQuery') return { readSession: async (id) => { coldReads++; if (coldFailure || id === 'broken') throw new Error('模拟读取失败'); return { header: {}, events } } }
      return undefined
    } }
    const manager = new ConversationManager({ ctx, hub: t.hub })
    // Never saved: no reason to open its (possibly enormous) native log.
    assert.equal((await manager.riskFor('s1', null, 'rev-b')).code, 'NEVER_ARCHIVED')
    let failed = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [3] }); t.hub.catalog.updateSaveRequest(failed.id, { status: 'failed', error: '模拟失败' })
    assert.equal((await manager.riskFor('s1', null, 'rev-failed')).code, 'ARCHIVE_FAILED')
    t.hub.catalog.updateSaveRequest(failed.id, { status: 'cancelled' })
    let pending = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] })
    assert.equal((await manager.riskFor('s1', null, 'rev-p')).code, 'ARCHIVE_PENDING')
    assert.equal(coldReads, 0, 'B / failed / pending must not decode native logs')
    // Saving the first turn makes it A. First verification reads once; repeated
    // refreshes against the same storage revision reuse that pure result.
    await t.hub.archiveRequest('s1', pending.id, async () => ({ header: {}, events }))
    let r = await manager.riskFor('s1', null, 'rev-1'); assert.equal(r.code, 'NEW_CONTENT_AFTER_SAVE'); assert.equal(coldReads, 1)
    r = await manager.riskFor('s1', null, 'rev-1'); assert.equal(r.last_seq, 10); assert.equal(coldReads, 1)
    assert.equal(manager.diagnostics.activity_cache_hits, 1)
    // A new physical revision must be checked again, not served from cache.
    await manager.riskFor('s1', null, 'rev-2'); assert.equal(coldReads, 2)
    // Readable live state: one fold per event count, including newly appended events.
    const second = conversation()
    const archived = t.hub.createSaveRequest('s2', { databaseId: db.id, turns: [1] })
    await t.hub.archiveRequest('s2', archived.id, async () => ({ header: {}, events: second }))
    const liveEvents = [...second]
    live = { get seq() { return liveEvents.length }, snapshotEvents() { liveReads++; return liveEvents } }
    const before = coldReads
    r = await manager.riskFor('s2'); assert.equal(r.last_seq, 10); assert.equal(liveReads, 1)
    r = await manager.riskFor('s2'); assert.equal(r.last_seq, 10); assert.equal(liveReads, 1, 'unchanged live sequence is cached')
    liveEvents.push({ type: 'assistant/message', seq: 11, time: Date.now() + 60000 })
    r = await manager.riskFor('s2'); assert.equal(r.last_seq, 11); assert.equal(r.code, 'NEW_CONTENT_AFTER_SAVE'); assert.equal(liveReads, 2, 'append invalidates via live seq, not stale disk mtime')
    assert.equal(coldReads, before, 'live event view avoids cold full-log decoding')
    // An uncertain read is retryable, never cached as a clean result.
    const broken = t.hub.createSaveRequest('broken', { databaseId: db.id, turns: [1] })
    await t.hub.archiveRequest('broken', broken.id, async () => ({ header: {}, events: second }))
    coldFailure = true
    r = await manager.riskFor('broken', null, 'rev-x'); assert.equal(r.code, 'ACTIVITY_UNKNOWN')
    r = await manager.riskFor('broken', null, 'rev-x'); assert.equal(r.code, 'ACTIVITY_UNKNOWN'); assert.equal(coldReads, before + 2)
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

test('trust mode is per conversation, reuses that conversation recovery point, and rejects delete from another conversation', async () => {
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
    assert.equal(t.hub.catalog.listBackups().length, before)
    assert.equal(auto.operation.backup_id, confirmed.backup_id, 'later automatic writes reuse the conversation baseline')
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

test('one batch confirmation applies multiple pending writes under one verified conversational recovery point', async () => {
  const t = setup('batch')
  try {
    const db = t.hub.createDatabase({ name: '批量确认库' })
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const events = conversation()
    const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1, 2] })
    await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events }))
    const rounds = t.hub.store(db.id).db.prepare('SELECT id, turn_no FROM rounds WHERE session_id=? ORDER BY turn_no').all('s1')
    assert.equal(rounds.length, 2)
    const r1 = rounds[0].id; const r2 = rounds[1].id
    const organize1 = t.hub.proposeOrganize('s1', {
      database_code: db.code, round_id: r1, title: '部署方案', summary: '采用 Docker Compose 部署。', core_conclusion: 'Docker Compose', keywords: ['部署', 'Compose'],
      entries: [{ kind: 'method', title: '部署工具', content: '使用 Docker Compose。' }, { kind: 'fact', title: '官方建议', content: '官方文档建议使用 Docker Compose。' }],
    })
    const organize2 = t.hub.proposeOrganize('s1', {
      database_code: db.code, round_id: r2, title: '回答偏好', summary: '用户喜欢简洁回答。', core_conclusion: '保持简洁', keywords: ['偏好', '简洁'],
      entries: [{ kind: 'preference', title: '回答简洁', content: '用户希望回答简洁。' }],
    })
    const add = t.hub.proposeWrite('s1', {
      database_code: db.code, action: 'upsert', reason: '补充一条事实',
      entries: [{ round_id: r1, kind: 'fact', title: '补充事实', content: '这条由批量确认写入。' }],
    })
    const ids = [add.operation.id, organize1.operation.id, organize2.operation.id]
    assert.ok(ids.every((id) => t.hub.catalog.getOperation(id).status === 'pending'))
    assert.equal(t.hub.catalog.listBackups().length, 0)
    assert.equal(t.hub.store(db.id).listRoundEntries(r1).length + t.hub.store(db.id).listRoundEntries(r2).length, 0)

    // Validation covers the entire selection before writing anything.
    assert.throws(() => t.hub.confirmOperations('s2', [ids[0]]), (e) => e.code === 'WRONG_SESSION' && e.status === 403)
    assert.throws(() => t.hub.confirmOperations('s1', [ids[0], 'op_missing']), (e) => e.code === 'OPERATION_NOT_FOUND' && e.status === 404)
    assert.throws(() => t.hub.confirmOperations('s1', []), (e) => e.code === 'IDS_REQUIRED')
    assert.ok(ids.every((id) => t.hub.catalog.getOperation(id).status === 'pending'))
    assert.equal(t.hub.catalog.listBackups().length, 0)

    // A duplicated ID in the same click is de-duplicated; every item reports its own result.
    const done = t.hub.confirmOperations('s1', [ids[0], ids[1], ids[0], ids[2]])
    assert.deepEqual({ total: done.total, applied: done.applied, failed: done.failed, skipped: done.skipped }, { total: 3, applied: 3, failed: 0, skipped: 0 })
    assert.deepEqual(done.results.map((r) => r.id), ids)
    assert.ok(done.results.every((r) => r.applied === true && r.status === 'applied' && r.skipped === false && r.backup_id))
    assert.equal(new Set(done.results.map((r) => r.backup_id)).size, 1)
    const backups = t.hub.catalog.listBackups()
    assert.equal(backups.length, 1)
    for (const result of done.results) {
      const backup = backups.find((b) => b.id === result.backup_id)
      assert.ok(backup); assert.equal(existsSync(backup.path), true)
      assert.equal(createHash('sha256').update(readFileSync(backup.path)).digest('hex'), backup.checksum)
      assert.equal(t.hub.catalog.getOperation(result.id).status, 'applied')
      assert.equal(t.hub.catalog.getOperation(result.id).backup_id, result.backup_id)
    }
    assert.equal(t.hub.readRound('s1', r1, ['summary']).title, '部署方案')
    assert.equal(t.hub.readRound('s1', r2, ['summary']).title, '回答偏好')
    assert.equal(t.hub.store(db.id).listRoundEntries(r1).length, 3)
    assert.equal(t.hub.store(db.id).listRoundEntries(r2).length, 1)

    // Clicking again or replaying a stale tab is harmless: applied rows are skipped, never rewritten.
    const late = t.hub.proposeWrite('s1', {
      database_code: db.code, action: 'upsert', reason: '第二批',
      entries: [{ round_id: r2, kind: 'fact', title: '第二批事实', content: '第二批也只需确认一次。' }],
    }).operation
    const again = t.hub.confirmOperations('s1', [ids[0], late.id])
    assert.deepEqual({ total: again.total, applied: again.applied, failed: again.failed, skipped: again.skipped }, { total: 2, applied: 1, failed: 0, skipped: 1 })
    assert.equal(again.results[0].id, ids[0]); assert.equal(again.results[0].skipped, true); assert.equal(again.results[0].applied, true)
    assert.equal(again.results[1].id, late.id); assert.equal(again.results[1].applied, true)
    assert.equal(t.hub.catalog.getOperation(ids[0]).backup_id, done.results.find((r) => r.id === ids[0]).backup_id)
    assert.equal(t.hub.catalog.listBackups().length, 1)
    assert.equal(t.hub.store(db.id).listRoundEntries(r2).length, 2)

    // Turning on per-conversation trust as part of a batch affects only that conversation and still backs up.
    const trusted = t.hub.proposeWrite('s1', {
      database_code: db.code, action: 'upsert', reason: '信任批次',
      entries: [{ round_id: r2, kind: 'fact', title: '信任批次事实', content: '确认本批时开启信任模式。' }],
    }).operation
    const trustedBatch = t.hub.confirmOperations('s1', [trusted.id], { trustMode: true })
    assert.equal(trustedBatch.applied, 1); assert.equal(t.hub.catalog.getPolicy('s1').trust_mode, true)
    assert.equal(t.hub.catalog.getPolicy('s2').trust_mode, false)
    const automatic = t.hub.proposeWrite('s1', {
      database_code: db.code, action: 'upsert', reason: '信任后的自动写入',
      entries: [{ round_id: r2, kind: 'fact', title: '信任后的自动事实', content: '之后仍先备份再写入。' }],
    })
    assert.equal(automatic.applied, true); assert.equal(automatic.trusted_mode, true); assert.ok(automatic.operation.backup_id)
    assert.equal(t.hub.catalog.listBackups().length, 1)
  } finally { t.close() }
})

test('a failed item in a batch keeps its shared recovery-point link and error without rolling back successful writes', async () => {
  const t = setup('batch-partial')
  try {
    const db = t.hub.createDatabase({ name: '部分失败库' })
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const req = t.hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] })
    const saved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events: conversation() }))
    const rid = saved.rounds[0].id
    const first = t.hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: [{ round_id: rid, kind: 'fact', title: '先写的好条目', content: '应该成功。' }] }).operation
    const bad = t.hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: [{ round_id: rid, kind: 'fact', title: '原本有效', content: '稍后模拟失效的轮次引用。' }] }).operation
    const last = t.hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: [{ round_id: rid, kind: 'fact', title: '后写的好条目', content: '也应成功。' }] }).operation
    t.hub.catalog.db.prepare('UPDATE operations SET payload_json=? WHERE id=?').run(JSON.stringify({ entries: [{ round_id: 'rd_missing', kind: 'fact', title: '坏引用', content: '无法应用。' }] }), bad.id)
    const report = t.hub.confirmOperations('s1', [first.id, bad.id, last.id])
    assert.deepEqual({ applied: report.applied, failed: report.failed, skipped: report.skipped }, { applied: 2, failed: 1, skipped: 0 })
    assert.equal(report.results.find((r) => r.id === first.id).status, 'applied')
    assert.equal(report.results.find((r) => r.id === last.id).status, 'applied')
    const failed = report.results.find((r) => r.id === bad.id)
    assert.equal(failed.status, 'failed'); assert.equal(failed.applied, false); assert.match(failed.error, /rd_missing|不存在/)
    assert.ok(failed.backup_id)
    const stored = t.hub.catalog.getOperation(bad.id)
    assert.equal(stored.status, 'failed'); assert.equal(stored.backup_id, failed.backup_id); assert.match(stored.error, /rd_missing|不存在/)
    const backups = t.hub.catalog.listBackups()
    assert.equal(backups.length, 1)
    assert.ok(report.results.every((r) => r.backup_id === failed.backup_id), 'one conversation shares one baseline')
    assert.ok(backups.every((b) => existsSync(b.path)))
    const titles = t.hub.store(db.id).listRoundEntries(rid).map((e) => e.title).sort()
    assert.deepEqual(titles, ['先写的好条目', '后写的好条目'])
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

test('HTTP batch confirmation checks session ownership and applies all selected writes in one request', async () => {
  const t = setup('http-batch')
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
    registerHttpApi(ctx, t.hub, manager, '2.0.2')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix.split('?')[0]); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const j = async (...a) => (await call(...a)).json()
    const db = (await j('POST', '/databases', { action: 'create', name: 'HTTP 批量库' })).database
    await j('POST', '/policy', { session_id: 's1', ai_enabled: true, allowed_db_ids: [db.id] })
    const req = (await j('POST', '/requests', { session_id: 's1', database_id: db.id, turns: [1] })).request
    const saved = await t.hub.archiveRequest('s1', req.id, async () => ({ header: {}, events: conversation() })); const rid = saved.rounds[0].id
    const op1 = t.hub.proposeOrganize('s1', { database_code: db.code, round_id: rid, title: 'HTTP 批量整理', summary: '一次确认批量写入。', core_conclusion: '批量确认', keywords: ['批量'], entries: [{ kind: 'fact', title: '整理条目', content: '通过批量接口写入。' }] }).operation
    const op2 = t.hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: [{ round_id: rid, kind: 'fact', title: '追加条目', content: '也在同一批。' }] }).operation
    const denied = await call('POST', '/operations/confirm-batch', { session_id: 'other-session', ids: [op1.id, op2.id] })
    assert.equal(denied.status, 403); assert.equal((await denied.json()).error.code, 'WRONG_SESSION')
    assert.equal(t.hub.catalog.getOperation(op1.id).status, 'pending'); assert.equal(t.hub.catalog.getOperation(op2.id).status, 'pending')
    const answer = await j('POST', '/operations/confirm-batch', { session_id: 's1', ids: [op1.id, op2.id], trust_mode: false })
    assert.equal(answer.ok, true); assert.equal(answer.applied, 2); assert.equal(answer.failed, 0); assert.equal(answer.results.length, 2)
    assert.ok(answer.results.every((r) => r.status === 'applied' && r.backup_id))
    assert.equal(t.hub.catalog.listBackups().length, 1)
    assert.equal(t.hub.store(db.id).listRoundEntries(rid).length, 2)
    const replay = await j('POST', '/operations/confirm-batch', { session_id: 's1', ids: [op1.id, op2.id] })
    assert.equal(replay.applied, 0); assert.equal(replay.skipped, 2)
    assert.equal(t.hub.catalog.listBackups().length, 1)
  } finally { t.close() }
})

test('new-session default: switch applies to conversations created after it was turned on, keeps existing policies, and never re-enables revoked ones', async () => {
  const t = setup('new-session-default')
  try {
    const db = t.hub.createDatabase({ name: '默认授权库', description: '默认范围应包含它' })
    const allIds = t.hub.catalog.listDatabases().map((x) => x.id).sort()
    assert.deepEqual(t.hub.catalog.getNewSessionAccess(), { enabled: false, since: null })
    assert.equal(t.hub.applyNewSessionDefault('off-session', Date.now()), false)

    // The default only applies to conversations created after the switch is on.
    const before = Date.now()
    const setting = t.hub.catalog.setNewSessionAccess(true)
    assert.equal(setting.enabled, true)
    assert.ok(Number.isFinite(setting.since))
    assert.equal(t.hub.applyNewSessionDefault('old-session', setting.since - 1), false)
    assert.equal(t.hub.catalog.getPolicy('old-session').ai_enabled, false)

    assert.equal(t.hub.applyNewSessionDefault('fresh-session', setting.since + 1), true)
    const fresh = t.hub.catalog.getPolicy('fresh-session')
    assert.equal(fresh.ai_enabled, true)
    assert.equal(fresh.mode, 'manual')
    assert.equal(fresh.trust_mode, false)
    assert.deepEqual(fresh.allowed_databases.map((x) => x.database_id).sort(), allIds)
    assert.equal(t.hub.guide('fresh-session').ai_enabled, true)

    // A conversation the user explicitly configured keeps its own policy.
    t.hub.catalog.setPolicy('narrow-session', { ai_enabled: false })
    assert.equal(t.hub.applyNewSessionDefault('narrow-session', setting.since + 5), false)
    assert.equal(t.hub.catalog.getPolicy('narrow-session').ai_enabled, false)

    // Fallback path reads the header once and uses createdAt for the decision.
    let reads = 0
    const read = async () => { reads += 1; return { header: { createdAt: setting.since + 10 }, events: [] } }
    assert.equal(await t.hub.ensureNewSessionDefault('late-session', read), true)
    assert.equal(t.hub.catalog.getPolicy('late-session').ai_enabled, true)
    assert.equal(await t.hub.ensureNewSessionDefault('late-session', read), false)
    assert.equal(reads, 1)
    assert.equal(t.hub.catalog.getPolicy('late-session').allowed_databases.length, allIds.length)
    assert.equal(before <= setting.since, true)

    // The switch survives a restart.
    const home = t.dir
    t.hub.close()
    const reopened = new LedgerHub({ home })
    try {
      const persisted = reopened.catalog.getNewSessionAccess()
      assert.deepEqual(persisted, setting)
      assert.equal(reopened.applyNewSessionDefault('after-restart', persisted.since + 1), true)
      assert.equal(reopened.catalog.getPolicy('after-restart').ai_enabled, true)
    } finally { try { reopened.close() } catch {} }
  } finally { t.close() }
})

test('HTTP new-session-access switch validates input and reports its state', async () => {
  const t = setup('http-new-session')
  try {
    const routes = new Map(); const disposers = []
    const ctx = {
      get(name) {
        if (name === 'connection') return { fetch: { register(r) { for (const m of r.methods) routes.set(m + ' ' + r.path, r.fetch); return () => {} } } }
        return undefined
      },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    }
    registerHttpApi(ctx, t.hub, null, '2.6.0')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const bad = await call('POST', '/new-session-access', { enabled: 'yes' })
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'BAD_ENABLED')
    const on = await (await call('POST', '/new-session-access', { enabled: true })).json()
    assert.equal(on.ok, true); assert.equal(on.new_session_access.enabled, true); assert.match(on.message, /之后新建的对话/)
    const catalog = await (await call('GET', '/catalog')).json()
    assert.equal(catalog.new_session_access.enabled, true)
    const off = await (await call('POST', '/new-session-access', { enabled: false })).json()
    assert.equal(off.new_session_access.enabled, false)
  } finally { t.close() }
})

test('session switch: direct on grants all databases when no scope was chosen, keeps a narrowed scope, and off drops trust', () => {
  const t = setup('session-switch')
  try {
    const db1 = t.hub.createDatabase({ name: '库一' })
    const db2 = t.hub.createDatabase({ name: '库二' })
    const allIds = t.hub.catalog.listDatabases().map((x) => x.id).sort()
    assert.equal(t.hub.sessionSwitchState('sw').enabled, false)
    assert.equal(t.hub.sessionSwitchState('sw').total_databases, allIds.length)

    const on = t.hub.setSessionSwitch('sw', true)
    assert.equal(on.enabled, true)
    assert.equal(on.allowed_databases, allIds.length)
    const policy = t.hub.catalog.getPolicy('sw')
    assert.equal(policy.ai_enabled, true)
    assert.equal(policy.trust_mode, false)
    assert.deepEqual(policy.allowed_databases.map((x) => x.database_id).sort(), allIds)
    assert.equal(t.hub.guide('sw').ai_enabled, true)

    // 用户收窄范围并开启信任后：初次关闭同时清掉信任，重新打开保留已选范围，不再扩大到全部库
    t.hub.catalog.setPolicy('sw', { allowed_db_ids: [db1.id], trust_mode: true })
    const off = t.hub.setSessionSwitch('sw', false)
    assert.equal(off.enabled, false)
    assert.equal(t.hub.catalog.getPolicy('sw').trust_mode, false)
    assert.equal(t.hub.guide('sw').ai_enabled, false)

    const again = t.hub.setSessionSwitch('sw', true)
    assert.equal(again.enabled, true)
    assert.equal(again.allowed_databases, 1)
    assert.deepEqual(t.hub.catalog.getPolicy('sw').allowed_databases.map((x) => x.database_id), [db1.id])
    assert.equal(t.hub.guide('sw').ai_enabled, true)
    assert.equal(db2.id.length > 0, true)
  } finally { t.close() }
})

test('HTTP session-switch reads and toggles the conversation switch', async () => {
  const t = setup('http-session-switch')
  try {
    t.hub.createDatabase({ name: '登记库' })
    const routes = new Map(); const disposers = []
    const ctx = {
      get(name) {
        if (name === 'connection') return { fetch: { register(r) { for (const m of r.methods) routes.set(m + ' ' + r.path, r.fetch); return () => {} } } }
        return undefined
      },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    }
    registerHttpApi(ctx, t.hub, null, '2.6.0')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix.split('?')[0]); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const initial = await (await call('GET', '/session-switch?session_id=http-sw')).json()
    assert.equal(initial.ok, true); assert.equal(initial.enabled, false); assert.equal(initial.total_databases, 2)
    const missing = await call('GET', '/session-switch')
    assert.equal(missing.status, 400)
    const bad = await call('POST', '/session-switch', { session_id: 'http-sw', enabled: 'yes' })
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'BAD_ENABLED')
    assert.equal((await call('POST', '/session-switch', { enabled: true })).status, 400)
    const on = await (await call('POST', '/session-switch', { session_id: 'http-sw', enabled: true })).json()
    assert.equal(on.ok, true); assert.equal(on.enabled, true); assert.equal(on.allowed_databases, 2)
    assert.equal((await (await call('GET', '/session-switch?session_id=http-sw')).json()).enabled, true)
    const off = await (await call('POST', '/session-switch', { session_id: 'http-sw', enabled: false })).json()
    assert.equal(off.enabled, false)
  } finally { t.close() }
})
