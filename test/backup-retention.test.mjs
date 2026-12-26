import assert from 'node:assert/strict'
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
