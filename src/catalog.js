import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const now = () => Date.now()
const id = (prefix) => `${prefix}_${randomBytes(6).toString('hex')}`
const clean = (v, max = 240) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const json = (v) => JSON.stringify(v ?? null)
const parse = (v, fallback) => { try { return v == null ? fallback : JSON.parse(v) } catch { return fallback } }

export class LedgerError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message)
    this.name = 'LedgerError'
    this.code = code
    this.status = status
    this.details = details
  }
}

/**
 * Control-plane registry. Every managed knowledge database keeps its own
 * independent SQLite file and archive; this catalog only stores navigation,
 * per-conversation consent, queued user selections, previews and backups.
 */
export class LedgerCatalog {
  constructor(path) {
    this.path = path
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA foreign_keys = ON')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY, parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', code TEXT NOT NULL UNIQUE,
        keywords_json TEXT NOT NULL DEFAULT '[]', sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS databases (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        code TEXT NOT NULL UNIQUE, db_path TEXT NOT NULL UNIQUE,
        folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        keywords_json TEXT NOT NULL DEFAULT '[]', sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, refreshed_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS session_policies (
        session_id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual','automatic')),
        ai_enabled INTEGER NOT NULL DEFAULT 0, archive_target TEXT, trust_mode INTEGER NOT NULL DEFAULT 0,
        effective_from_seq INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_access (
        session_id TEXT NOT NULL, database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL, PRIMARY KEY (session_id, database_id)
      );
      CREATE TABLE IF NOT EXISTS save_requests (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT '', turns_json TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','validating','archived','organized','failed','cancelled')),
        error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_requests_session ON save_requests(session_id, status, created_at);
      CREATE TABLE IF NOT EXISTS operations (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, summary TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
        preview_json TEXT NOT NULL, payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','rejected','failed')),
        result_json TEXT, backup_id TEXT, error TEXT, created_at INTEGER NOT NULL, applied_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_operations_session ON operations(session_id, status, created_at);
      CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY, database_id TEXT NOT NULL, operation_id TEXT, session_id TEXT,
        reason TEXT NOT NULL DEFAULT '', path TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0,
        checksum TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_progress (
        session_id TEXT NOT NULL, database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
        last_saved_seq INTEGER NOT NULL, last_saved_at INTEGER NOT NULL, rounds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, database_id)
      );
      CREATE TABLE IF NOT EXISTS session_notes (
        session_id TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
      );
    `)
  }

  close() { try { this.db.close() } catch {} }

  getSetting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? parse(row.value, fallback) : fallback
  }
  setSetting(key, value) {
    this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, json(value))
  }

  listFolders() {
    return this.db.prepare('SELECT * FROM folders ORDER BY parent_id IS NOT NULL, parent_id, sort_order, name').all().map((r) => ({ ...r, keywords: parse(r.keywords_json, []) }))
  }
  listDatabases() {
    return this.db.prepare('SELECT * FROM databases ORDER BY sort_order, name').all().map((r) => ({ ...r, keywords: parse(r.keywords_json, []) }))
  }
  getDatabase(idOrCode) {
    return this.db.prepare('SELECT * FROM databases WHERE id = ? OR code = ?').get(String(idOrCode ?? ''), String(idOrCode ?? '')) ?? null
  }
  getFolder(idOrCode) {
    return this.db.prepare('SELECT * FROM folders WHERE id = ? OR code = ?').get(String(idOrCode ?? ''), String(idOrCode ?? '')) ?? null
  }

  registerDatabase({ id: wantedId, name, description = '', path, code, folderId = null, keywords = [], refreshedAt = null }) {
    if (!path) throw new LedgerError('DATABASE_PATH_REQUIRED', '数据库需要有效的存放位置')
    const duplicate = this.db.prepare('SELECT id FROM databases WHERE db_path = ?').get(path)
    if (duplicate) return this.getDatabase(duplicate.id)
    const t = now()
    const dbId = wantedId || id('db')
    const c = code || dbId.replace(/^db_/, 'DB-').toUpperCase()
    this.db.prepare(`INSERT INTO databases(id,name,description,code,db_path,folder_id,keywords_json,sort_order,created_at,updated_at,refreshed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(dbId, clean(name) || '未命名数据库', clean(description, 1000), c, path, folderId, json(keywords), t, t, t, refreshedAt)
    return this.getDatabase(dbId)
  }

  updateDatabase(idOrCode, patch) {
    const db = this.getDatabase(idOrCode)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    const name = patch.name !== undefined ? clean(patch.name) : db.name
    if (!name) throw new LedgerError('NAME_REQUIRED', '数据库名称不能为空')
    let folderId = patch.folderId !== undefined ? patch.folderId || null : db.folder_id
    if (folderId && !this.getFolder(folderId)) throw new LedgerError('FOLDER_NOT_FOUND', '目标目录不存在', 404)
    const keywords = Array.isArray(patch.keywords) ? patch.keywords.map((x) => clean(x, 80)).filter(Boolean).slice(0, 30) : parse(db.keywords_json, [])
    this.db.prepare('UPDATE databases SET name=?, description=?, folder_id=?, keywords_json=?, updated_at=? WHERE id=?').run(name,
      patch.description !== undefined ? clean(patch.description, 1000) : db.description, folderId, json(keywords), now(), db.id)
    return this.getDatabase(db.id)
  }
  touchDatabase(idOrCode) {
    this.db.prepare('UPDATE databases SET refreshed_at = ? WHERE id = ?').run(now(), this.getDatabase(idOrCode)?.id ?? '')
  }
  removeDatabase(idOrCode) {
    const db = this.getDatabase(idOrCode)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    this.db.prepare('DELETE FROM databases WHERE id = ?').run(db.id)
    return { id: db.id, removed_from_catalog: true, file_kept: true }
  }

  createFolder({ name, parentId = null, description = '', keywords = [] }) {
    name = clean(name)
    if (!name) throw new LedgerError('NAME_REQUIRED', '目录名称不能为空')
    if (parentId && !this.getFolder(parentId)) throw new LedgerError('FOLDER_NOT_FOUND', '上级目录不存在', 404)
    const t = now(); const fid = id('dir')
    const code = `DIR-${randomBytes(4).toString('hex').toUpperCase()}`
    this.db.prepare('INSERT INTO folders(id,parent_id,name,description,code,keywords_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(fid, parentId, name, clean(description, 1000), code, json(keywords), t, t, t)
    return this.getFolder(fid)
  }
  updateFolder(idOrCode, patch) {
    const folder = this.getFolder(idOrCode)
    if (!folder) throw new LedgerError('FOLDER_NOT_FOUND', '目录不存在', 404)
    let parentId = patch.parentId !== undefined ? patch.parentId || null : folder.parent_id
    if (parentId) {
      if (!this.getFolder(parentId)) throw new LedgerError('FOLDER_NOT_FOUND', '目标目录不存在', 404)
      let cur = this.getFolder(parentId)
      while (cur) { if (cur.id === folder.id) throw new LedgerError('FOLDER_CYCLE', '不能把目录移动到自身或自己的子目录中'); cur = cur.parent_id ? this.getFolder(cur.parent_id) : null }
    }
    const name = patch.name !== undefined ? clean(patch.name) : folder.name
    if (!name) throw new LedgerError('NAME_REQUIRED', '目录名称不能为空')
    const keywords = Array.isArray(patch.keywords) ? patch.keywords.map((x) => clean(x, 80)).filter(Boolean).slice(0, 30) : parse(folder.keywords_json, [])
    this.db.prepare('UPDATE folders SET parent_id=?, name=?, description=?, keywords_json=?, sort_order=?, updated_at=? WHERE id=?')
      .run(parentId, name, patch.description !== undefined ? clean(patch.description, 1000) : folder.description, json(keywords), Number.isFinite(Number(patch.sortOrder)) ? Number(patch.sortOrder) : folder.sort_order, now(), folder.id)
    return this.getFolder(folder.id)
  }
  removeFolder(idOrCode) {
    const folder = this.getFolder(idOrCode)
    if (!folder) throw new LedgerError('FOLDER_NOT_FOUND', '目录不存在', 404)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('UPDATE folders SET parent_id = ? WHERE parent_id = ?').run(folder.parent_id, folder.id)
      this.db.prepare('UPDATE databases SET folder_id = ? WHERE folder_id = ?').run(folder.parent_id, folder.id)
      this.db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id)
      this.db.exec('COMMIT')
    } catch (e) { try { this.db.exec('ROLLBACK') } catch {}; throw e }
    return { id: folder.id, removed: true }
  }

  /** Drag-and-drop is virtual only: change parent references; never move the SQLite file. */
  moveNode(kind, nodeId, targetFolderId = null) {
    if (kind === 'folder') return this.updateFolder(nodeId, { parentId: targetFolderId })
    if (kind === 'database') return this.updateDatabase(nodeId, { folderId: targetFolderId })
    throw new LedgerError('BAD_NODE_KIND', '只能拖动目录或数据库')
  }

  tree() {
    const folders = this.listFolders().map((f) => ({ ...f, kind: 'folder', children: [], databases: [] }))
    const byId = new Map(folders.map((f) => [f.id, f]))
    const roots = []
    for (const f of folders) {
      const parent = f.parent_id ? byId.get(f.parent_id) : null
      if (parent) parent.children.push(f); else roots.push(f)
    }
    const databases = this.listDatabases()
    for (const db of databases) {
      const parent = db.folder_id ? byId.get(db.folder_id) : null
      if (parent) parent.databases.push(db)
    }
    return { folders: roots, unfiled: databases.filter((db) => !db.folder_id || !byId.has(db.folder_id)) }
  }

  getPolicy(sessionId) {
    const row = this.db.prepare('SELECT * FROM session_policies WHERE session_id = ?').get(sessionId)
    const allowed = this.db.prepare('SELECT s.database_id, d.code, d.name FROM session_access s JOIN databases d ON d.id = s.database_id WHERE s.session_id = ? ORDER BY d.name').all(sessionId)
    return {
      session_id: sessionId, mode: row?.mode ?? 'manual', ai_enabled: row?.ai_enabled === 1, archive_target: row?.archive_target ?? null,
      trust_mode: row?.trust_mode === 1, effective_from_seq: row?.effective_from_seq ?? 0, updated_at: row?.updated_at ?? null,
      allowed_databases: allowed,
    }
  }
  /** User-only endpoint calls this. AI tools never expose it. */
  setPolicy(sessionId, patch = {}) {
    const old = this.getPolicy(sessionId)
    const mode = patch.mode === undefined ? old.mode : patch.mode
    if (!['manual', 'automatic'].includes(mode)) throw new LedgerError('BAD_MODE', '存储模式只能是 manual 或 automatic')
    const enabled = patch.ai_enabled === undefined ? old.ai_enabled : patch.ai_enabled === true
    const trust = patch.trust_mode === undefined ? old.trust_mode : patch.trust_mode === true
    const target = patch.archive_target !== undefined ? patch.archive_target || null : old.archive_target
    if (target && !this.getDatabase(target)) throw new LedgerError('DATABASE_NOT_FOUND', '归档目标数据库不存在', 404)
    let effective = old.effective_from_seq
    if (patch.mode !== undefined && patch.mode !== old.mode) effective = Math.max(0, Number(patch.effective_from_seq) || 0)
    const t = now()
    this.db.prepare(`INSERT INTO session_policies(session_id,mode,ai_enabled,archive_target,trust_mode,effective_from_seq,updated_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET mode=excluded.mode,ai_enabled=excluded.ai_enabled,archive_target=excluded.archive_target,trust_mode=excluded.trust_mode,effective_from_seq=excluded.effective_from_seq,updated_at=excluded.updated_at`)
      .run(sessionId, mode, enabled ? 1 : 0, target, trust ? 1 : 0, effective, t)
    if (Array.isArray(patch.allowed_db_ids)) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.prepare('DELETE FROM session_access WHERE session_id = ?').run(sessionId)
        for (const raw of [...new Set(patch.allowed_db_ids.map(String))]) {
          const db = this.getDatabase(raw)
          if (!db) throw new LedgerError('DATABASE_NOT_FOUND', `数据库 ${raw} 不存在`, 404)
          this.db.prepare('INSERT OR IGNORE INTO session_access(session_id,database_id,created_at) VALUES (?,?,?)').run(sessionId, db.id, t)
        }
        this.db.exec('COMMIT')
      } catch (e) { try { this.db.exec('ROLLBACK') } catch {}; throw e }
    }
    return this.getPolicy(sessionId)
  }

  allowedDatabases(sessionId) {
    const p = this.getPolicy(sessionId)
    if (!p.ai_enabled) return []
    return p.allowed_databases.map((x) => this.getDatabase(x.database_id)).filter(Boolean)
  }
  assertAiAccess(sessionId, dbRef) {
    const db = this.getDatabase(dbRef)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    if (!this.allowedDatabases(sessionId).some((x) => x.id === db.id)) throw new LedgerError('AI_ACCESS_DENIED', '当前对话未开启对此数据库的访问权限', 403)
    return db
  }

  createSaveRequest(sessionId, { databaseId, turns = [], title = '', note = '' }) {
    const db = this.getDatabase(databaseId)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '归档目标数据库不存在', 404)
    if (!Array.isArray(turns) || !turns.length) throw new LedgerError('TURNS_REQUIRED', '请至少选择一轮对话')
    const rid = id('req'); const t = now()
    this.db.prepare('INSERT INTO save_requests(id,session_id,database_id,title,turns_json,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(rid, sessionId, db.id, clean(title) || '手动选取的对话', json(turns), clean(note, 1000), t, t)
    return this.getSaveRequest(rid)
  }
  getSaveRequest(rid) {
    const r = this.db.prepare('SELECT * FROM save_requests WHERE id = ?').get(String(rid ?? ''))
    return r ? { ...r, turns: parse(r.turns_json, []), turns_json: undefined } : null
  }
  listSaveRequests({ sessionId = null, status = null, databaseId = null, limit = 50 } = {}) {
    const where = []; const params = []
    if (sessionId) { where.push('r.session_id = ?'); params.push(sessionId) }
    if (status) { where.push('r.status = ?'); params.push(status) }
    if (databaseId) { where.push('r.database_id = ?'); params.push(databaseId) }
    const rows = this.db.prepare(`SELECT r.*, d.name AS database_name, d.code AS database_code FROM save_requests r JOIN databases d ON d.id = r.database_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.created_at DESC LIMIT ?`)
      .all(...params, Math.max(1, Math.min(Number(limit) || 50, 200)))
    return rows.map((r) => ({ ...r, turns: parse(r.turns_json, []), turns_json: undefined }))
  }
  updateSaveRequest(rid, patch) {
    const r = this.getSaveRequest(rid)
    if (!r) throw new LedgerError('REQUEST_NOT_FOUND', '找不到保存请求', 404)
    const status = patch.status ?? r.status
    if (!['pending', 'validating', 'archived', 'organized', 'failed', 'cancelled'].includes(status)) throw new LedgerError('BAD_STATUS', '无效的请求状态')
    this.db.prepare('UPDATE save_requests SET status=?, error=?, updated_at=? WHERE id=?').run(status, patch.error === undefined ? r.error : String(patch.error ?? '').slice(0, 2000), now(), r.id)
    return this.getSaveRequest(r.id)
  }

  createOperation({ sessionId, databaseId, kind, summary, reason = '', preview, payload }) {
    const oid = id('op'); const t = now()
    this.db.prepare('INSERT INTO operations(id,session_id,database_id,kind,summary,reason,preview_json,payload_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(oid, sessionId, databaseId, kind, clean(summary, 1000), clean(reason, 2000), JSON.stringify(preview ?? null), JSON.stringify(payload ?? null), t)
    return this.getOperation(oid)
  }
  getOperation(oid) {
    const r = this.db.prepare('SELECT o.*, d.name AS database_name, d.code AS database_code FROM operations o JOIN databases d ON d.id=o.database_id WHERE o.id=?').get(String(oid ?? ''))
    return r ? { ...r, preview: parse(r.preview_json, null), payload: parse(r.payload_json, null), result: parse(r.result_json, null), preview_json: undefined, payload_json: undefined, result_json: undefined } : null
  }
  getOperationRaw(oid) {
    const r = this.db.prepare('SELECT * FROM operations WHERE id=?').get(String(oid ?? ''))
    return r ? { ...r, preview: parse(r.preview_json, null), payload: parse(r.payload_json, null), result: parse(r.result_json, null) } : null
  }
  listOperations({ sessionId = null, status = null, limit = 50 } = {}) {
    const where = []; const params = []
    if (sessionId) { where.push('o.session_id = ?'); params.push(sessionId) }
    if (status) { where.push('o.status = ?'); params.push(status) }
    const rows = this.db.prepare(`SELECT o.id, o.session_id, o.database_id, o.kind, o.summary, o.reason, o.status, o.error, o.backup_id, o.created_at, o.applied_at, d.name AS database_name, d.code AS database_code FROM operations o JOIN databases d ON d.id=o.database_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.created_at DESC LIMIT ?`).all(...params, Math.max(1, Math.min(Number(limit) || 50, 200)))
    return rows
  }
  finishOperation(oid, { status, result = null, error = null, backupId = null, appliedAt = null }) {
    this.db.prepare('UPDATE operations SET status=?, result_json=?, error=?, backup_id=COALESCE(?,backup_id), applied_at=COALESCE(?,applied_at) WHERE id=?')
      .run(status, json(result), error == null ? null : String(error).slice(0, 2000), backupId, appliedAt, oid)
    return this.getOperation(oid)
  }

  listBackups({ databaseId = null, limit = 100 } = {}) {
    return databaseId
      ? this.db.prepare('SELECT * FROM backups WHERE database_id = ? ORDER BY created_at DESC LIMIT ?').all(databaseId, Math.min(Number(limit) || 100, 500))
      : this.db.prepare('SELECT * FROM backups ORDER BY created_at DESC LIMIT ?').all(Math.min(Number(limit) || 100, 500))
  }
  addBackup(entry) {
    this.db.prepare('INSERT INTO backups(id,database_id,operation_id,session_id,reason,path,bytes,checksum,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(entry.id, entry.database_id, entry.operation_id ?? null, entry.session_id ?? null, entry.reason ?? '', entry.path, entry.bytes ?? 0, entry.checksum ?? null, entry.created_at ?? now())
    return this.db.prepare('SELECT * FROM backups WHERE id=?').get(entry.id)
  }

  markArchived(sessionId, databaseId, seq, at = now(), rounds = 1) {
    this.db.prepare(`INSERT INTO archive_progress(session_id,database_id,last_saved_seq,last_saved_at,rounds) VALUES (?,?,?,?,?)
      ON CONFLICT(session_id,database_id) DO UPDATE SET last_saved_seq=MAX(last_saved_seq,excluded.last_saved_seq),last_saved_at=MAX(last_saved_at,excluded.last_saved_at),rounds=MAX(rounds,excluded.rounds)`).run(sessionId, databaseId, seq, at, rounds)
  }
  archiveState(sessionId) {
    const rows = this.db.prepare(`SELECT p.*, d.name AS database_name, d.code AS database_code FROM archive_progress p JOIN databases d ON d.id=p.database_id WHERE p.session_id=? ORDER BY p.last_saved_at DESC`).all(sessionId)
    // `archived` means the raw full-process record is already safely in a
    // database and only optional AI card organization is still pending.
    const pending = this.db.prepare("SELECT COUNT(*) AS n FROM save_requests WHERE session_id=? AND status IN ('pending','validating')").get(sessionId).n
    const failed = this.db.prepare("SELECT COUNT(*) AS n FROM save_requests WHERE session_id=? AND status='failed'").get(sessionId).n
    const lastSavedAt = rows.reduce((m, r) => Math.max(m, r.last_saved_at), 0) || null
    const lastSavedSeq = rows.reduce((m, r) => Math.max(m, r.last_saved_seq), -1)
    return { label: rows.length ? 'A' : 'B', ever_saved: rows.length > 0, last_saved_at: lastSavedAt, last_saved_seq: rows.length ? lastSavedSeq : null, targets: rows, pending, failed }
  }
  noteText(sessionId) { return this.db.prepare('SELECT note FROM session_notes WHERE session_id=?').get(sessionId)?.note ?? '' }
  setNote(sessionId, note) { this.db.prepare('INSERT INTO session_notes(session_id,note,updated_at) VALUES (?,?,?) ON CONFLICT(session_id) DO UPDATE SET note=excluded.note,updated_at=excluded.updated_at').run(sessionId, clean(note, 2000), now()) }
}
