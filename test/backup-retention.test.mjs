import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BACKUP_RETENTION_MS, LedgerHub } from '../src/hub.js'
import { ConversationManager } from '../src/manager.js'
import { API_BASE, registerHttpApi } from '../src/server.js'

const temp = (label) => mkdtempSync(join(tmpdir(), `ledger-${label}-`))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Add a real consistent SQLite snapshot and its catalog row at a chosen timestamp. */
function snapshot(hub, { at = Date.now(), name = 'snapshot' } = {}) {
  mkdirSync(hub.backupsDir, { recursive: true })
  const id = `bk_${name}`
  const path = join(hub.backupsDir, `${name}.sqlite3`)
  const written = hub.store(hub.defaultId).backupTo(path)
  return hub.catalog.addBackup({ id, database_id: hub.defaultId, reason: '保留策略测试', path, bytes: written.bytes, created_at: at })
}

function cleanup(hub, dir) { try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) }

test('backup retention defaults to 24 hours and removes only snapshots at or past expiry', () => {
  assert.equal(BACKUP_RETENTION_MS, 86_400_000)
  const dir = temp('retention-boundary')
  const hub = new LedgerHub({ home: dir, backupRetentionMs: 1000 })
  try {
    const base = Date.now() + 2000
    const current = hub.catalog.getDatabase(hub.defaultId)
    const expired = snapshot(hub, { at: base - 1000, name: 'expired' })
    const retained = snapshot(hub, { at: base - 999, name: 'retained' })
    const listed = hub.catalogSnapshot().backups
    assert.equal(hub.catalogSnapshot().backup_retention_ms, 1000)
    assert.equal(listed.find((b) => b.id === expired.id).expires_at, expired.created_at + 1000)

    const result = hub.purgeExpiredBackups(base)
    assert.deepEqual(result.deleted.map((b) => b.id), [expired.id])
    assert.deepEqual(result.failed, [])
    assert.equal(result.deleted[0].file_deleted, true)
    assert.equal(existsSync(expired.path), false)
    assert.equal(hub.catalog.getBackup(expired.id), null)

    // The newer recovery point and the live database are untouched and usable.
    assert.equal(existsSync(retained.path), true)
    assert.ok(hub.catalog.getBackup(retained.id))
    assert.equal(existsSync(current.db_path), true)
    assert.ok(hub.store(hub.defaultId).getStats(null).sessions >= 0)
  } finally { cleanup(hub, dir) }
})

test('manual deletion removes the snapshot and its record without changing the current database', async () => {
  const dir = temp('retention-manual')
  const hub = new LedgerHub({ home: dir })
  let manager = null
  try {
    const b = snapshot(hub, { name: 'manual' })
    const current = hub.catalog.getDatabase(hub.defaultId)
    const routes = new Map(); const disposers = []
    const ctx = {
      get(name) { return name === 'connection' ? { fetch: { register(r) { for (const m of r.methods) routes.set(m + ' ' + r.path, r.fetch); return () => {} } } } : undefined },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    }
    manager = new ConversationManager({ ctx, hub })
    const off = registerHttpApi(ctx, hub, manager, '2.1.0')
    const call = (method, suffix, body) => routes.get(method + ' ' + API_BASE + suffix)(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }))
    const response = await call('POST', '/backups/delete', { id: b.id })
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.ok, true); assert.equal(result.file_deleted, true)
    assert.match(result.message, /已手动删除/)
    assert.equal(existsSync(b.path), false)
    assert.equal(hub.catalog.getBackup(b.id), null)
    assert.equal(hub.catalog.listBackups().length, 0)
    assert.equal(existsSync(current.db_path), true)
    assert.ok(hub.store(hub.defaultId).getStats(null))
    assert.throws(() => hub.restoreBackup(b.id), (e) => e.code === 'BACKUP_NOT_FOUND' && e.status === 404)

    const missing = await call('POST', '/backups/delete', { id: b.id })
    assert.equal(missing.status, 404)
    assert.equal((await missing.json()).error.code, 'BACKUP_NOT_FOUND')
    const policy = await call('POST', '/backups/policy', { mode: 'entries' })
    assert.equal(policy.status, 200)
    assert.deepEqual((await policy.json()).backup_policy, { mode: 'entries', entry_batch: 20 })
    const invalidPolicy = await call('POST', '/backups/policy', { mode: 'every-write' })
    assert.equal(invalidPolicy.status, 400)
    assert.equal((await invalidPolicy.json()).error.code, 'BAD_BACKUP_POLICY')
    off?.(); for (const d of disposers.reverse()) d?.()
  } finally { try { manager?.stop() } catch {}; cleanup(hub, dir) }
})

test('a missing snapshot file can be cleaned up, while unmanaged or non-file paths are refused', () => {
  const dir = temp('retention-safety')
  const hub = new LedgerHub({ home: dir })
  try {
    const missing = snapshot(hub, { at: Date.now() - BACKUP_RETENTION_MS - 10, name: 'already-missing' })
    rmSync(missing.path)
    const swept = hub.purgeExpiredBackups()
    assert.deepEqual(swept.deleted, [{ id: missing.id, database_id: hub.defaultId, file_deleted: false }])
    assert.equal(hub.catalog.getBackup(missing.id), null)

    const outside = join(dir, 'outside.sqlite3')
    writeFileSync(outside, 'sentinel-outside')
    const forged = hub.catalog.addBackup({ id: 'bk_forged', database_id: hub.defaultId, reason: 'tampered', path: join(hub.backupsDir, '..', 'outside.sqlite3'), created_at: Date.now() - BACKUP_RETENTION_MS - 10 })
    assert.throws(() => hub.deleteBackup(forged.id), (e) => e.code === 'BACKUP_PATH_UNMANAGED' && e.status === 409)
    assert.equal(readFileSync(outside, 'utf8'), 'sentinel-outside')
    assert.ok(hub.catalog.getBackup(forged.id), 'failed deletion keeps its metadata visible')
    const refused = hub.purgeExpiredBackups()
    assert.equal(refused.ok, false); assert.deepEqual(refused.failed.map((x) => x.id), [forged.id])
    assert.equal(readFileSync(outside, 'utf8'), 'sentinel-outside')
    hub.catalog.removeBackup(forged.id)

    mkdirSync(hub.backupsDir, { recursive: true })
    const directoryPath = join(hub.backupsDir, 'not-a-snapshot.sqlite3')
    mkdirSync(directoryPath)
    const directoryRow = hub.catalog.addBackup({ id: 'bk_directory', database_id: hub.defaultId, reason: 'not a file', path: directoryPath, created_at: Date.now() })
    assert.throws(() => hub.deleteBackup(directoryRow.id), (e) => e.code === 'BACKUP_NOT_A_FILE' && e.status === 409)
    assert.equal(existsSync(directoryPath), true)
    assert.ok(hub.catalog.getBackup(directoryRow.id))
  } finally { cleanup(hub, dir) }
})

test('the running host deletes expired backups automatically and a restart sweeps downtime expiry', async () => {
  const dir = temp('retention-timer')
  let hub = new LedgerHub({ home: dir, backupRetentionMs: 160 })
  try {
    const b = snapshot(hub, { name: 'timer' })
    assert.equal(typeof hub.purgeExpiredBackups().deleted.length, 'number')
    assert.ok(hub.backupTimer, 'the oldest backup expiry armed a timer')
    for (let i = 0; i < 80 && hub.catalog.getBackup(b.id); i++) await sleep(25)
    assert.equal(hub.catalog.getBackup(b.id), null, 'timer removed catalog row')
    assert.equal(existsSync(b.path), false, 'timer removed snapshot file')

    hub.close()
    hub = new LedgerHub({ home: dir })
    const old = snapshot(hub, { at: Date.now() - BACKUP_RETENTION_MS - 1000, name: 'downtime-old' })
    const fresh = snapshot(hub, { at: Date.now() - 1000, name: 'downtime-fresh' })
    hub.close()
    hub = new LedgerHub({ home: dir })
    assert.equal(hub.catalog.getBackup(old.id), null)
    assert.equal(existsSync(old.path), false)
    assert.ok(hub.catalog.getBackup(fresh.id))
    assert.equal(existsSync(fresh.path), true)
    assert.ok(hub.backupTimer, 'retained backup re-armed the timer after restart')
  } finally { cleanup(hub, dir) }
})

const turnEvents = () => [
  { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
  { type: 'user/message', seq: 2, time: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请记住这个项目决定。' }] } },
  { type: 'assistant/message', seq: 3, time: 3, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '已经记住。' }] } } },
  { type: 'turn/end', seq: 4, time: 4, data: { turn: 1, reason: { kind: 'completed' } } },
]
const facts = (roundId, count, prefix) => Array.from({ length: count }, (_, i) => ({
  round_id: roundId, kind: 'fact', title: `${prefix} ${i + 1}`, content: `${prefix} 的第 ${i + 1} 条独立事实。`, confidence: 0.9,
}))

test('conversation backup mode reuses one verified baseline per conversation and database', async () => {
  const dir = temp('backup-conversation')
  const hub = new LedgerHub({ home: dir })
  try {
    assert.deepEqual(hub.catalogSnapshot().backup_policy, { mode: 'conversation', entry_batch: 20 })
    const dbA = hub.createDatabase({ name: '备份范围 A' }); const dbB = hub.createDatabase({ name: '备份范围 B' })
    for (const sid of ['s1', 's2']) hub.catalog.setPolicy(sid, { ai_enabled: true, allowed_db_ids: [dbA.id, dbB.id] })
    const read = async () => ({ header: { title: '备份测试' }, events: turnEvents() })
    const archive = async (sid, db) => (await hub.archiveRequest(sid, hub.createSaveRequest(sid, { databaseId: db.id, turns: [1] }).id, read)).rounds[0].id
    const ridA1 = await archive('s1', dbA); const ridA2 = await archive('s2', dbA); const ridB1 = await archive('s1', dbB)
    const write = (sid, db, rid, n, prefix) => hub.proposeWrite(sid, { database_code: db.code, action: 'upsert', entries: facts(rid, n, prefix), reason: '备份节奏测试' })

    const legacyPath = join(hub.backupsDir, 'legacy-per-write.sqlite3')
    const legacyBytes = hub.store(dbA.id).backupTo(legacyPath)
    const legacy = hub.catalog.addBackup({ id: 'bk_legacy_per_write', database_id: dbA.id, session_id: 's1', operation_id: 'op_old', reason: '用户确认写入：旧版逐次备份', path: legacyPath, bytes: legacyBytes.bytes, created_at: Date.now() - 10 })
    const first = write('s1', dbA, ridA1, 1, '甲一').operation
    const baselineA = hub.confirmOperation(first.id)
    assert.equal(baselineA.status, 'applied'); assert.ok(baselineA.backup_id)
    assert.notEqual(baselineA.backup_id, legacy.id, 'a legacy once-per-write snapshot is not silently re-labelled as a conversational baseline')
    hub.deleteBackup(legacy.id)
    const row = hub.catalog.getBackup(baselineA.backup_id)
    assert.match(row.reason, /每个对话一份备份/)
    assert.equal(createHash('sha256').update(readFileSync(row.path)).digest('hex'), row.checksum, 'the shared baseline remains a real verified snapshot')
    const second = hub.confirmOperation(write('s1', dbA, ridA1, 1, '甲二').operation.id)
    assert.equal(second.backup_id, baselineA.backup_id, 'same conversation and DB reuses its baseline')
    assert.equal(hub.catalog.listBackups({ databaseId: dbA.id }).length, 1)
    assert.deepEqual(hub.catalog.backupUsage(baselineA.backup_id), { operations: 2, entries: 2 })

    const another = hub.confirmOperation(write('s2', dbA, ridA2, 1, '乙一').operation.id)
    assert.notEqual(another.backup_id, baselineA.backup_id, 'another conversation gets its own recovery point')
    const anotherDb = hub.confirmOperation(write('s1', dbB, ridB1, 1, '丙一').operation.id)
    assert.notEqual(anotherDb.backup_id, baselineA.backup_id, 'another target database gets its own recovery point')
    assert.equal(hub.catalog.listBackups({ databaseId: dbA.id }).length, 2)
    assert.equal(hub.catalog.listBackups({ databaseId: dbB.id }).length, 1)

    hub.deleteBackup(baselineA.backup_id)
    const rebuilt = hub.confirmOperation(write('s1', dbA, ridA1, 1, '甲三').operation.id)
    assert.notEqual(rebuilt.backup_id, baselineA.backup_id, 'a missing or expired baseline is never reused')
    assert.equal(existsSync(hub.catalog.getBackup(rebuilt.backup_id).path), true)
    assert.equal(hub.catalog.listBackups({ databaseId: dbA.id }).length, 2)
  } finally { cleanup(hub, dir) }
})

test('twenty-entry backup mode rotates only before the write after 20 successful knowledge entries', async () => {
  const dir = temp('backup-twenty')
  const hub = new LedgerHub({ home: dir })
  try {
    const db = hub.createDatabase({ name: '二十条批次' })
    hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const rid = (await hub.archiveRequest('s1', hub.createSaveRequest('s1', { databaseId: db.id, turns: [1] }).id, async () => ({ header: {}, events: turnEvents() }))).rounds[0].id
    assert.equal(hub.catalog.setBackupPolicy({ mode: 'entries' }).entry_batch, 20)
    const write = (n, prefix) => hub.confirmOperation(hub.proposeWrite('s1', { database_code: db.code, action: 'upsert', entries: facts(rid, n, prefix) }).operation.id)
    const first = write(12, '批一'); assert.ok(first.backup_id)
    const firstBackup = first.backup_id
    assert.match(hub.catalog.getBackup(firstBackup).reason, /每累计 20 条知识一份备份/)
    assert.equal(write(5, '批二').backup_id, firstBackup, '12 + 5 is still below 20')
    assert.equal(write(4, '批三').backup_id, firstBackup, 'the operation that crosses 20 keeps the same pre-write baseline')
    assert.deepEqual(hub.catalog.backupUsage(firstBackup), { operations: 3, entries: 21 })
    const rotated = write(1, '批四')
    assert.notEqual(rotated.backup_id, firstBackup, 'the next write gets a fresh recovery point')
    assert.deepEqual(hub.catalog.backupUsage(rotated.backup_id), { operations: 1, entries: 1 })
    assert.equal(hub.catalog.listBackups({ databaseId: db.id }).length, 2)
    assert.equal(write(1, '批五').backup_id, rotated.backup_id)
    assert.deepEqual(hub.catalog.backupUsage(rotated.backup_id), { operations: 2, entries: 2 })
    assert.equal(hub.catalog.getBackup(firstBackup).bytes > 0, true)
    assert.equal(existsSync(hub.catalog.getBackup(firstBackup).path), true)
  } finally { cleanup(hub, dir) }
})
