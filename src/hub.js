import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { LedgerCatalog, LedgerError } from './catalog.js'
import { LedgerStore, ROUND_LAYERS, ENTRY_KINDS } from './store.js'

const now = () => Date.now()
export const BACKUP_RETENTION_MS = 24 * 60 * 60 * 1000
const BACKUP_RETRY_MS = 60 * 1000
const MAX_TIMER_MS = 2 ** 31 - 1
const one = (text, max = 240) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const safeFile = (name) => String(name || 'database').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'database'

/** Build lightweight selectable cards from durable DSH events without touching the source log. */
export function summarizeEvents(events = []) {
  const rounds = new Map()
  let current = 0
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const data = event.data ?? {}
    if (event.type === 'turn/start' && Number.isSafeInteger(data.turn)) current = data.turn
    const turn = Number.isSafeInteger(data.turn) ? data.turn : current
    if (!Number.isSafeInteger(turn) || turn <= 0) continue
    if (!rounds.has(turn)) rounds.set(turn, { turn_no: turn, start_seq: event.seq, end_seq: event.seq, user: [], answers: [], reasoningChars: 0, tools: [], lastTime: null, userSource: null })
    const r = rounds.get(turn)
    r.start_seq = Math.min(r.start_seq, event.seq); r.end_seq = Math.max(r.end_seq, event.seq)
    if (Number.isFinite(event.time)) r.lastTime = Math.max(r.lastTime ?? 0, event.time)
    if (event.type === 'user/message') {
      const text = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n').trim()
      if (text && data.source?.kind === 'user') { r.user.push(text); r.userSource = data.source?.kind }
      else if (text && data.source?.kind === 'compact-checkpoint') r.compacted = true
    } else if (event.type === 'assistant/message') {
      for (const b of Array.isArray(data.message?.content) ? data.message.content : []) {
        if (b?.type === 'text' && b.text?.trim()) r.answers.push(b.text.trim())
        else if (b?.type === 'reasoning') r.reasoningChars += (b.text?.length ?? 0)
        else if (b?.type === 'tool-call') r.tools.push(b.name ?? 'unknown')
      }
    } else if (event.type === 'tool/call') r.tools.push(data.name ?? 'unknown')
  }
  return [...rounds.values()].filter((r) => r.userSource === 'user' && r.user.length).map((r) => ({
    turn_no: r.turn_no, start_seq: r.start_seq, end_seq: r.end_seq, title: one(r.user[0], 72),
    preview: one(r.answers.at(-1) ?? r.user[0], 180), user_chars: r.user.join('\n').length,
    assistant_chars: r.answers.join('\n').length, reasoning_chars: r.reasoningChars,
    tools: r.tools, tool_count: r.tools.length, last_time: r.lastTime, compacted: r.compacted === true,
  }))
}

export class LedgerHub {
  constructor({ home, config = {}, backupRetentionMs = BACKUP_RETENTION_MS }) {
    if (!Number.isFinite(backupRetentionMs) || backupRetentionMs <= 0) throw new TypeError('backupRetentionMs 必须是正数')
    this.home = resolve(home)
    this.config = config
    this.backupsDir = join(this.home, 'backups')
    this.databasesDir = join(this.home, 'databases')
    this.backupRetentionMs = backupRetentionMs
    this.backupTimer = null
    this.closed = false
    mkdirSync(this.home, { recursive: true })
    this.catalog = new LedgerCatalog(join(this.home, 'catalog.sqlite3'))
    this.stores = new Map()
    this.defaultChecked = new Set()
    this.defaultId = 'db_default'
    const defaultPath = resolve(config.dbPath || join(this.home, 'ledger.sqlite3'))
    const existingDefault = this.catalog.getDatabase(this.defaultId)
    if (!existingDefault) {
      this.catalog.registerDatabase({ id: this.defaultId, code: 'DB-DEFAULT', name: '默认台账', description: '逐语默认的长期对话与知识数据库。', path: defaultPath, folderId: null, keywords: ['默认', '对话', '知识'] })
    } else if (existingDefault.db_path !== defaultPath && config.dbPath) {
      this.catalog.db.prepare('UPDATE databases SET db_path=? WHERE id=?').run(defaultPath, this.defaultId)
      this.#closeStore(this.defaultId)
    }
    this.store(this.defaultId)
    for (const db of this.catalog.listDatabases()) { try { this.store(db.id) } catch (e) { console.error(`[dialogue-ledger] 无法打开数据库 ${db.code}: ${e.message}`) } }
    // Backups are recovery points, not permanent archives. Sweep stale files
    // immediately (including anything that expired while DSH was not running),
    // then arm a timer for the oldest remaining backup's exact expiry.
    try { this.purgeExpiredBackups() } catch (e) { console.error(`[dialogue-ledger] 启动清理过期备份失败：${e.message}`); this.#scheduleBackupCleanup(BACKUP_RETRY_MS) }
  }

  close() {
    this.closed = true
    if (this.backupTimer) { clearTimeout(this.backupTimer); this.backupTimer = null }
    for (const id of [...this.stores.keys()]) this.#closeStore(id)
    this.catalog.close()
  }
  #closeStore(id) { const s = this.stores.get(id); if (s) { try { s.close() } catch {}; this.stores.delete(id) } }
  store(ref) {
    const db = this.catalog.getDatabase(ref)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    let store = this.stores.get(db.id)
    if (!store || store.closed) { store = new LedgerStore(db.db_path); this.stores.set(db.id, store) }
    return store
  }
  refresh(ref = null) {
    const targets = ref ? [this.catalog.getDatabase(ref)] : this.catalog.listDatabases()
    if (ref && !targets[0]) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    for (const db of targets) {
      if (!db) continue
      this.#closeStore(db.id)
      try { this.store(db.id); this.catalog.touchDatabase(db.id) } catch (e) { if (ref) throw e; console.error(`[dialogue-ledger] 刷新 ${db.code} 失败: ${e.message}`) }
    }
    return this.catalogSnapshot(null)
  }

  createDatabase({ name, description = '', path = null, folderId = null, keywords = [] }) {
    name = one(name)
    if (!name) throw new LedgerError('NAME_REQUIRED', '数据库名称不能为空')
    const rawId = `db_${randomBytes(5).toString('hex')}`
    let target
    if (typeof path === 'string' && path.trim()) {
      target = path.trim().startsWith('~') ? join(process.env.USERPROFILE || process.env.HOME || this.home, path.trim().slice(1)) : path.trim()
      if (!isAbsolute(target)) throw new LedgerError('ABSOLUTE_PATH_REQUIRED', '自定义存放位置必须是绝对路径')
      target = resolve(target)
      if (!/\.(sqlite3?|db)$/i.test(target)) throw new LedgerError('BAD_DATABASE_EXTENSION', '数据库文件请使用 .sqlite3 扩展名')
    } else target = join(this.databasesDir, `${safeFile(name)}-${rawId.slice(3)}.sqlite3`)
    const db = this.catalog.registerDatabase({ id: rawId, name, description, path: target, folderId, keywords })
    try {
      this.#closeStore(db.id); this.store(db.id); this.catalog.touchDatabase(db.id)
      return this.catalogSnapshot(null).databases.find((d) => d.id === db.id)
    } catch (e) {
      this.catalog.removeDatabase(db.id)
      throw new LedgerError('DATABASE_OPEN_FAILED', `无法打开或初始化数据库：${e.message}`, 400)
    }
  }

  /** Copy a consistent snapshot to a new path, then point the catalog at it. Old file is left untouched. */
  relocateDatabase(ref, newPath) {
    const db = this.catalog.getDatabase(ref)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到该数据库', 404)
    if (typeof newPath !== 'string' || !isAbsolute(newPath)) throw new LedgerError('ABSOLUTE_PATH_REQUIRED', '新的存放位置必须是绝对路径')
    const dest = resolve(newPath)
    if (!/\.(sqlite3?|db)$/i.test(dest)) throw new LedgerError('BAD_DATABASE_EXTENSION', '新位置需包含完整文件名，并以 .sqlite3、.sqlite 或 .db 结尾')
    const previous = resolve(db.db_path)
    if (process.platform === 'win32' ? dest.toLowerCase() === previous.toLowerCase() : dest === previous) return db
    if (existsSync(dest)) throw new LedgerError('RELOCATION_TARGET_EXISTS', '目标位置已存在同名文件，拒绝覆盖；当前数据库未改动。', 409)
    try { this.store(db.id).backupTo(dest) } catch (e) {
      throw new LedgerError('RELOCATION_FAILED', `无法复制数据库快照：${e.message}；当前数据库未改动。`, 400)
    }
    try {
      this.#closeStore(db.id)
      this.catalog.db.prepare('UPDATE databases SET db_path=?, updated_at=?, refreshed_at=? WHERE id=?').run(dest, now(), now(), db.id)
      this.store(db.id)
    } catch (e) {
      // Never leave the catalog pointing at a file the host could not reopen.
      try {
        this.#closeStore(db.id)
        this.catalog.db.prepare('UPDATE databases SET db_path=?, updated_at=?, refreshed_at=? WHERE id=?').run(previous, now(), now(), db.id)
        this.store(db.id)
      } catch {}
      throw new LedgerError('RELOCATION_FAILED', `切换到新位置失败，仍保留原位置：${e.message}`, 500)
    }
    return this.catalog.getDatabase(db.id)
  }

  /**
   * Produce a portable, consistent SQLite file for long-term safekeeping.
   * Unlike a rollback baseline this is not catalog-bound, not auto-deleted and
   * contains no paths or credentials; it can be stored on another disk/device.
   */
  exportDatabase(ref) {
    const db = this.catalog.getDatabase(ref)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '找不到要导出的数据库', 404)
    mkdirSync(this.backupsDir, { recursive: true })
    const tmp = join(this.backupsDir, `.portable-export-${db.id}-${randomBytes(6).toString('hex')}.tmp.sqlite3`)
    try {
      this.store(db.id).backupTo(tmp)
      const data = readFileSync(tmp)
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
      return {
        ok: true, database: { id: db.id, code: db.code, name: db.name }, filename: `${safeFile(db.name)}-${stamp}.sqlite3`,
        bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), exported_at: now(), format: 'sqlite3', base64: data.toString('base64'),
      }
    } finally { try { unlinkSync(tmp) } catch {} }
  }

  /**
   * Restore a portable export as a NEW independent database. Existing databases
   * are never overwritten. The uploaded bytes must be a complete SQLite file
   * passing integrity_check with the raw archive tables, and a supplied digest
   * must match before anything is registered.
   */
  importDatabase({ name = '', base64 = '', sha256: expected = '' } = {}) {
    if (typeof base64 !== 'string' || !base64.trim()) throw new LedgerError('MISSING_PACKAGE', '请选择逐语导出的 SQLite 文件')
    const clean = base64.trim().replace(/^data:[^,]*,/, '')
    if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new LedgerError('BAD_PACKAGE', '导入内容不是有效的 Base64 SQLite 包')
    const data = Buffer.from(clean, 'base64')
    const maxBytes = 128 * 1024 * 1024
    if (data.length < 100 || data.length > maxBytes) throw new LedgerError('PACKAGE_TOO_LARGE', '导入的 SQLite 文件须在 100 字节到 128 MiB 之间', 413)
    if (data.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new LedgerError('BAD_PACKAGE', '导入文件不是有效的 SQLite 3 数据库')
    const digest = createHash('sha256').update(data).digest('hex')
    if (expected && String(expected).toLowerCase() !== digest) throw new LedgerError('EXPORT_CHECKSUM_MISMATCH', '导入文件的 SHA-256 与导出时不一致，拒绝导入')
    const rawId = `db_${randomBytes(5).toString('hex')}`
    const target = join(this.databasesDir, `imported-${rawId.slice(3)}.sqlite3`)
    mkdirSync(this.databasesDir, { recursive: true })
    let checkDb = null
    try {
      writeFileSync(target, data, { flag: 'wx' })
      try {
        // Validate a private, not-yet-registered copy. Opening a random SQLite
        // file through LedgerStore would create missing tables; this probe is
        // read-only and requires the real archive schema to already exist.
        checkDb = new DatabaseSync(target, { readOnly: true })
        const integrity = checkDb.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0])
        if (integrity.length !== 1 || integrity[0] !== 'ok') throw new Error('integrity_check 未通过')
        const tables = new Set(checkDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name))
        for (const required of ['rounds', 'raw_events', 'round_entries', 'messages']) if (!tables.has(required)) throw new Error(`缺少逐语数据表 ${required}`)
      } catch (error) {
        throw new LedgerError('INVALID_DATABASE_EXPORT', `导入文件未通过完整性校验：${error.message}`)
      } finally { try { checkDb?.close() } catch {} }
      const importedName = one(name, 160) || `导入的数据库-${rawId.slice(3, 9)}`
      const db = this.catalog.registerDatabase({ id: rawId, name: importedName, description: `从可携带 SQLite 导出恢复的独立数据库（导出文件 SHA-256：${digest.slice(0, 16)}…）`, path: target, folderId: null, keywords: ['导入', '恢复'] })
      this.#closeStore(db.id); const store = this.store(db.id); this.catalog.touchDatabase(db.id)
      return { ok: true, database: this.databaseView(db), restored_sha256: digest, rounds: store.db.prepare('SELECT COUNT(*) AS n FROM rounds').get().n }
    } catch (e) {
      try { unlinkSync(target) } catch {}
      try { if (this.catalog.getDatabase(rawId)) this.catalog.removeDatabase(rawId) } catch {}
      if (e instanceof LedgerError) { if (e.code === 'INVALID_DATABASE_EXPORT') { try { unlinkSync(target) } catch {} }; throw e }
      throw new LedgerError('IMPORT_FAILED', `导入恢复失败：${e.message}`, 400)
    }
  }

  databaseView(db) {
    let stats = null; let error = null
    try {
      const s = this.store(db.id); const raw = s.getStats(null)
      stats = { messages: raw.messages.total, entries: raw.entries.active, sessions: raw.sessions }
      const rounds = s.db.prepare('SELECT COUNT(*) AS n FROM rounds').get().n
      stats.rounds = rounds
    } catch (e) { error = e.message }
    let bytes = 0; try { bytes = readFileSync(db.db_path).length } catch {}
    return { ...db, stats, bytes, error }
  }

  catalogSnapshot(sessionId = null) {
    const tree = this.catalog.tree()
    const decorate = (db) => {
      const view = this.databaseView(db)
      if (sessionId) view.archive = this.catalog.archiveStateFor?.(sessionId, db.id) ?? null
      return view
    }
    const walk = (folder) => ({ ...folder, databases: folder.databases.map(decorate), children: folder.children.map(walk) })
    const result = { ok: true, home: this.home, backup_retention_ms: this.backupRetentionMs, backup_policy: this.catalog.getBackupPolicy(), new_session_access: this.catalog.getNewSessionAccess(), folders: tree.folders.map(walk), unfiled: tree.unfiled.map(decorate), databases: this.catalog.listDatabases().map(decorate), backups: this.catalog.listBackups({ limit: 40 }).map((b) => ({ ...b, usage: this.catalog.backupUsage(b.id), expires_at: b.created_at + this.backupRetentionMs })) }
    if (sessionId) {
      result.session = { policy: this.catalog.getPolicy(sessionId), archive: this.catalog.archiveState(sessionId), note: this.catalog.noteText(sessionId) }
    }
    return result
  }

  /** Generated invocation document. It contains navigation codes and cards, never secret file paths. */
  guide(sessionId) {
    const allowed = this.catalog.allowedDatabases(sessionId)
    const policy = this.catalog.getPolicy(sessionId)
    if (!policy.ai_enabled) return { ok: true, ai_enabled: false, text: '当前对话未开启数据库访问。仅在用户通过界面打开此对话的数据库开关并选择范围后，才可调用逐语数据库工具。', codes: [] }
    const byId = new Map(allowed.map((db) => [db.id, db]))
    const keep = new Set()
    for (const db of allowed) { if (db.folder_id) { let f = this.catalog.getFolder(db.folder_id); while (f) { if (keep.has(f.id)) break; keep.add(f.id); f = f.parent_id ? this.catalog.getFolder(f.parent_id) : null } } }
    const folders = this.catalog.listFolders().filter((f) => keep.has(f.id))
    const describeFolder = (f) => {
      const children = folders.filter((x) => x.parent_id === f.id)
      const dbs = allowed.filter((d) => d.folder_id === f.id)
      return { code: f.code, name: f.name, description: f.description, keywords: f.keywords, child_folders: children.map((c) => ({ code: c.code, name: c.name })), databases: dbs.map((d) => ({ code: d.code, name: d.name, description: d.description, keywords: d.keywords })) }
    }
    const roots = folders.filter((f) => !f.parent_id || !keep.has(f.parent_id)).map(describeFolder)
    const unfiled = allowed.filter((d) => !d.folder_id || !keep.has(d.folder_id)).map((d) => ({ code: d.code, name: d.name, description: d.description, keywords: d.keywords }))
    return {
      ok: true, ai_enabled: true, mode: policy.mode, trust_mode: policy.trust_mode,
      usage: [
        '先读本调用文档，不要猜数据库文件位置。暗号（code）由插件解析。',
        '按需调用 ledger_browse(code)：不带 code 读总目录；目录暗号返回下级目录和数据库；数据库暗号返回该库的轻量轮次卡片。',
        '已有明确主题和授权库暗号时，可直接 ledger_search(query, code?) 定位；不确定范围或没有找到目标库时先读本调用文档，再逐层 ledger_browse。',
        '先读卡片摘要；需要时用 ledger_read(round_id, layers) 自选 summary / core / body / reasoning / tools_summary / tools / raw，只取必要层以节省 token。',
        '默认只读。整理或修改须调用 ledger_organize / ledger_write 生成变更预览；非信任模式等待用户在弹窗确认；信任模式也先确保整库批量回滚基线可用再写入。基线是同盘临时快照，不是长期备份。',
        '用户手动选取的保存请求用 ledger_requests 查看，再 ledger_archive_request 原样归档；归档后逐轮整理并标注关键词。',
      ],
      roots, unfiled_databases: unfiled, allowed_database_codes: allowed.map((d) => d.code),
    }
  }

  /**
   * Compact, session-scoped directory data for a prompt snapshot. Only return
   * the databases this conversation may currently read, and never expose the
   * real file path. Descriptions and keywords are directory metadata, not
   * instructions; routing.js bounds and serializes them as data.
   */
  routingSnapshot(sessionId) {
    const policy = this.catalog.getPolicy(sessionId)
    if (!policy.ai_enabled) return { ai_enabled: false, total: 0, databases: [], truncated: false }
    const allowed = this.catalog.allowedDatabases(sessionId)
    const limit = 20
    const databases = allowed.slice(0, limit).map((db) => ({
      code: one(db.code, 80),
      name: one(db.name, 100),
      description: one(db.description, 280),
      keywords: (Array.isArray(db.keywords) ? db.keywords : []).map((word) => one(word, 60)).filter(Boolean).slice(0, 12),
    }))
    return { ai_enabled: true, total: allowed.length, databases, truncated: allowed.length > limit }
  }

  /**
   * Apply the "new conversations start enabled" default to one conversation.
   * Only conversations created at/after the switch was turned on qualify, and
   * an existing policy row always wins (the user may have narrowed it before).
   */
  applyNewSessionDefault(sessionId, createdAt) {
    const setting = this.catalog.getNewSessionAccess()
    if (!setting.enabled || !Number.isFinite(setting.since)) return false
    const created = Number(createdAt)
    if (!Number.isFinite(created) || created < setting.since) return false
    if (this.catalog.hasSessionPolicy(sessionId)) return false
    const ids = this.catalog.listDatabases().map((db) => db.id)
    this.catalog.setPolicy(sessionId, { ai_enabled: true, allowed_db_ids: ids })
    return true
  }

  /**
   * Fallback for hosts where the creation event was missed: read the session
   * header once and apply the default from its creation time.
   */
  async ensureNewSessionDefault(sessionId, readSession) {
    const setting = this.catalog.getNewSessionAccess()
    if (!setting.enabled || this.catalog.hasSessionPolicy(sessionId)) return false
    if (this.defaultChecked.has(sessionId)) return false
    this.defaultChecked.add(sessionId)
    let createdAt = NaN
    try { const snap = await readSession(sessionId); createdAt = snap?.header?.createdAt ?? NaN } catch {}
    return this.applyNewSessionDefault(sessionId, createdAt)
  }

  /** Compact state for the conversation-level direct switch above the composer. */
  sessionSwitchState(sessionId) {
    const policy = this.catalog.getPolicy(sessionId)
    return {
      ok: true, session_id: sessionId,
      enabled: policy.ai_enabled === true,
      allowed_databases: policy.allowed_databases.length,
      total_databases: this.catalog.listDatabases().length,
      trust_mode: policy.trust_mode === true,
    }
  }

  /**
   * Direct per-conversation on/off for the ledger's AI database access.
   * Turning on without a chosen scope grants every currently registered
   * database (read-only by default); a narrowed scope the user saved earlier
   * is kept. Turning off also drops trust mode so a later switch-on starts
   * read-only again. Conversation archive mode is not touched.
   */
  setSessionSwitch(sessionId, enabled) {
    const on = enabled === true
    const before = this.catalog.getPolicy(sessionId)
    const patch = on
      ? { ai_enabled: true, ...(before.allowed_databases.length === 0 ? { allowed_db_ids: this.catalog.listDatabases().map((db) => db.id) } : {}) }
      : { ai_enabled: false, trust_mode: false }
    this.catalog.setPolicy(sessionId, patch)
    const state = this.sessionSwitchState(sessionId)
    const message = on
      ? state.total_databases === 0
        ? '已启用：但还没有登记任何数据库，AI 暂时读不到内容。'
        : `已启用：AI 可读取 ${state.allowed_databases} 个数据库（默认只读），可在「逐语台账」页调整范围。`
      : '已关闭：本对话的逐语数据库访问已停用，已有数据不变。'
    return { ...state, message }
  }

  browse(sessionId, { code = null, limit = 30, offset = 0 } = {}) {
    if (!code) return this.guide(sessionId)
    const allowed = this.catalog.allowedDatabases(sessionId)
    const db = allowed.find((d) => d.code === code || d.id === code)
    if (db) {
      const cards = this.store(db.id).listRounds({ limit, offset })
      return { ok: true, kind: 'database', code: db.code, name: db.name, description: db.description, keywords: db.keywords, total: this.store(db.id).db.prepare('SELECT COUNT(*) AS n FROM rounds').get().n, count: cards.length, offset: Number(offset) || 0, has_more: (Number(offset) || 0) + cards.length < this.store(db.id).db.prepare('SELECT COUNT(*) AS n FROM rounds').get().n, rounds: cards }
    }
    const folder = this.catalog.getFolder(code)
    // A folder is visible only if it is on the path to at least one allowed database.
    const reachable = new Set()
    for (const d of allowed) { let f = d.folder_id ? this.catalog.getFolder(d.folder_id) : null; while (f) { if (reachable.has(f.id)) break; reachable.add(f.id); f = f.parent_id ? this.catalog.getFolder(f.parent_id) : null } }
    if (!folder || !reachable.has(folder.id)) throw new LedgerError('ACCESS_OR_CODE_DENIED', '该暗号不存在，或当前对话没有访问它的权限', code ? 403 : 400)
    const children = this.catalog.listFolders().filter((f) => f.parent_id === folder.id && reachable.has(f.id)).map((f) => ({ code: f.code, name: f.name, description: f.description, keywords: f.keywords }))
    const dbs = allowed.filter((d) => d.folder_id === folder.id).map((d) => ({ code: d.code, name: d.name, description: d.description, keywords: d.keywords }))
    return { ok: true, kind: 'folder', code: folder.code, name: folder.name, description: folder.description, keywords: folder.keywords, child_folders: children, databases: dbs, next: '用子目录或数据库暗号继续 ledger_browse；没有合适的再用 ledger_search。' }
  }

  #locateRound(sessionId, roundId) {
    for (const db of this.catalog.allowedDatabases(sessionId)) {
      const store = this.store(db.id); const row = store.getRound(roundId)
      if (row) return { db, store, row }
    }
    return null
  }

  readRound(sessionId, roundId, layers = ['summary']) {
    const found = this.#locateRound(sessionId, roundId)
    if (!found) throw new LedgerError('ROUND_NOT_FOUND_OR_DENIED', '找不到该轮次，或当前对话没有访问其数据库的权限', 404)
    const data = found.store.readRound(roundId, layers)
    return { ok: true, database: { code: found.db.code, name: found.db.name }, ...data, entries: found.store.listRoundEntries(roundId) }
  }

  /** Human UI browsing is not governed by the per-conversation AI switch. */
  userReadRound(databaseRef, roundId, layers = ['summary', 'core', 'body']) {
    const db = this.catalog.getDatabase(databaseRef)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '数据库不存在', 404)
    const store = this.store(db.id); const row = store.getRound(roundId)
    if (!row) throw new LedgerError('ROUND_NOT_FOUND', '该轮次不存在', 404)
    return { ok: true, database: { id: db.id, code: db.code, name: db.name }, ...store.readRound(roundId, layers), entries: store.listRoundEntries(roundId) }
  }

  userSearch({ query = '', databaseId = null, folderId = null, channel = 'all', limit = 40, offset = 0 } = {}) {
    const terms = String(query ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 12)
    let dbs = this.catalog.listDatabases()
    if (databaseId) { const db = this.catalog.getDatabase(databaseId); if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '数据库不存在', 404); dbs = [db] }
    else if (folderId) {
      const scope = new Set([folderId]); let grew = true; const all = this.catalog.listFolders()
      while (grew) { grew = false; for (const f of all) if (f.parent_id && scope.has(f.parent_id) && !scope.has(f.id)) { scope.add(f.id); grew = true } }
      dbs = dbs.filter((d) => scope.has(d.folder_id))
    }
    let hits = []
    for (const db of dbs) {
      const store = this.store(db.id)
      if (channel === 'knowledge') {
        for (const e of store.listAllRoundEntries(500)) {
          const hay = `${e.title}\n${e.content}\n${e.kind}`.toLowerCase()
          if (terms.every((t) => hay.includes(t.toLowerCase()))) hits.push({ channel: 'knowledge', id: e.id, round_id: e.round_id, database_id: db.id, database_code: db.code, database_name: db.name, title: e.title, summary: e.content, kind: e.kind, session_id: e.session_id, turn_no: e.turn_no, updated_at: e.updated_at })
        }
      } else {
        const found = store.searchRoundCards({ terms: channel === 'messages' ? [] : terms, limit: 1000 })
        for (const r of found.rounds) {
          if (channel === 'messages' && terms.length) {
            const full = store.getRound(r.id) ?? {}
            const hay = `${r.session_id}\n${r.title}\n${full.user_text ?? ''}\n${full.body_text ?? ''}\n${r.summary}`.toLowerCase()
            if (!terms.every((t) => hay.includes(t.toLowerCase()))) continue
          }
          hits.push({ channel: 'round', id: r.id, database_id: db.id, database_code: db.code, database_name: db.name, title: r.title, summary: r.summary, keywords: r.keywords, session_id: r.session_id, turn_no: r.turn_no, annotated: r.annotated, chars: r.chars, contains: r.contains, updated_at: r.updated_at })
        }
      }
    }
    hits.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0))
    const lim = Math.max(1, Math.min(Number(limit) || 40, 100)); const off = Math.max(0, Number(offset) || 0)
    return { ok: true, query: terms, total: hits.length, offset: off, count: hits.slice(off, off + lim).length, hits: hits.slice(off, off + lim) }
  }

  search(sessionId, { query = '', code = null, limit = 20, offset = 0 } = {}) {
    const terms = String(query ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 12)
    let allowed = this.catalog.allowedDatabases(sessionId)
    if (code) {
      const db = allowed.find((d) => d.code === code || d.id === code)
      if (db) allowed = [db]
      else {
        const folder = this.catalog.getFolder(code)
        if (!folder) throw new LedgerError('CODE_DENIED', '该暗号不存在或无权访问', 403)
        const allowedIds = new Set(allowed.map((d) => d.id))
        const scope = new Set([folder.id]); let grew = true; const all = this.catalog.listFolders()
        while (grew) { grew = false; for (const f of all) if (f.parent_id && scope.has(f.parent_id) && !scope.has(f.id)) { scope.add(f.id); grew = true } }
        allowed = allowed.filter((d) => allowedIds.has(d.id) && scope.has(d.folder_id))
      }
    }
    const hits = []
    for (const db of allowed) {
      const result = this.store(db.id).searchRoundCards({ terms, limit: Math.min(Number(limit) || 20, 100), offset: Number(offset) || 0 })
      for (const r of result.rounds) hits.push({ ...r, database_code: db.code, database_name: db.name })
    }
    hits.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0))
    return { ok: true, query: terms, scope: code || 'all_allowed', searched_databases: allowed.map((d) => d.code), count: hits.length, rounds: hits.slice(0, Math.max(1, Math.min(Number(limit) || 20, 100))), note: '这是关键词兜底结果。先用 ledger_read 读卡片/所需层，再决定是否展开原文。' }
  }

  /** Live automatic archive writes only when the per-conversation policy says automatic. */
  onLiveEvent(sessionId, header, event) {
    const policy = this.catalog.getPolicy(sessionId)
    if (!policy.ai_enabled && policy.mode !== 'automatic') return null // archive mode is independent from AI read switch
    if (policy.mode !== 'automatic' || !policy.archive_target) return null
    if (!Number.isSafeInteger(event?.seq) || event.seq < policy.effective_from_seq) return null
    const db = this.catalog.getDatabase(policy.archive_target)
    if (!db) return null
    try {
      const result = this.store(db.id).ingestEvent(sessionId, header ?? {}, event, 'live-auto')
      if (result.raw_inserted || result.inserted) {
        const rounds = this.store(db.id).db.prepare('SELECT COUNT(*) AS n FROM rounds WHERE session_id = ?').get(sessionId).n
        this.catalog.markArchived(sessionId, db.id, event.seq, now(), rounds)
        this.recordTurnCoverage(sessionId, db.id, result.turn_no, 'live-auto')
      }
      return result
    } catch (e) { console.error(`[dialogue-ledger] 自动归档失败：${e.message}`); return { error: e.message } }
  }

  createSaveRequest(sessionId, input) { return this.catalog.createSaveRequest(sessionId, input) }
  listRequests(sessionId, opts = {}) { return this.catalog.listSaveRequests({ sessionId, ...opts }) }

  /** Record proofs only after recomputing them from the raw rows actually present in the target DB. */
  recordTurnCoverage(sessionId, databaseId, turnNo, origin) {
    const store = this.store(databaseId)
    const proof = store.archiveCoverageForTurn(sessionId, Number(turnNo))
    if (!proof) return null
    this.catalog.recordArchiveCoverage(sessionId, databaseId, proof, origin)
    return proof
  }

  /**
   * Verify every manifest row against both the source log proof and a fresh
   * hash of the stored raw events. Only exact (turn, seq range, count, digest)
   * matches count as coverage; a missing DB, missing row or edited content does not.
   */
  verifyArchiveCoverage(sessionId, sourceTurns) {
    const verified = new Set(); let manifestRows = 0; let invalidRows = 0; let tampered = 0
    const wanted = new Map((sourceTurns ?? []).map((t) => [t.turn_no, t]))
    for (const row of this.catalog.listArchiveCoverage(sessionId)) {
      manifestRows++
      const source = wanted.get(row.turn_no)
      if (!source || source.start_seq !== row.start_seq || source.end_seq !== row.end_seq || source.event_count !== row.event_count || source.digest !== row.digest) { invalidRows++; continue }
      let proof
      try { proof = this.store(row.database_id).archiveCoverageForTurn(sessionId, row.turn_no) } catch { tampered++; continue }
      if (!proof || proof.start_seq !== row.start_seq || proof.end_seq !== row.end_seq || proof.event_count !== row.event_count || proof.digest !== row.digest || proof.digest !== source.digest) { tampered++; continue }
      verified.add(row.turn_no)
    }
    return { verified, manifest_rows: manifestRows, invalid_rows: invalidRows, tampered }
  }

  /**
   * User-triggered AI curation first puts the selected native conversation's
   * real user rounds into the chosen content DB. This is the same raw archive
   * guarantee as manual selection; it does not annotate or write knowledge.
   */
  archiveForCuration(sessionId, databaseId, snap) {
    const db = this.catalog.getDatabase(databaseId)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '目标数据库不存在', 404)
    const events = Array.isArray(snap?.events) ? snap.events : []
    if (!events.length) throw new Error('DSH 没有返回该会话的持久事件')
    const wanted = new Set(summarizeEvents(events).map((r) => r.turn_no).filter(Number.isSafeInteger))
    if (!wanted.size) throw new Error('该会话没有真实用户轮次，无法交给 AI 筛选')
    const store = this.store(db.id); let inserted = 0; let maxSeq = 0; let current = 0
    for (const e of events) {
      const d = e?.data ?? {}
      if (e.type === 'turn/start' && Number.isSafeInteger(d.turn)) current = d.turn
      const turn = Number.isSafeInteger(d.turn) ? d.turn : current
      if (!wanted.has(turn)) continue
      const r = store.ingestEvent(sessionId, snap.header ?? {}, e, 'manual', turn)
      if (r.inserted || r.raw_inserted) inserted++
      maxSeq = Math.max(maxSeq, Number.isSafeInteger(e.seq) ? e.seq : 0)
    }
    const roundIds = []
    for (const t of wanted) { const row = store.db.prepare('SELECT id FROM rounds WHERE session_id=? AND turn_no=?').get(sessionId, t); if (row) roundIds.push(row.id) }
    if (!roundIds.length) throw new Error('该会话没有形成可整理的轮次')
    this.catalog.markArchived(sessionId, db.id, maxSeq, now(), roundIds.length)
    for (const turnNo of wanted) this.recordTurnCoverage(sessionId, db.id, turnNo, 'curation')
    return { inserted_events: inserted, total_rounds: roundIds.length, round_ids: roundIds }
  }

  /** Archive exact raw events from user-selected turns. This is the user's authorized save, not an AI graph write. */
  async archiveRequest(sessionId, requestId, readSession) {
    const request = this.catalog.getSaveRequest(requestId)
    if (!request) throw new LedgerError('REQUEST_NOT_FOUND', '找不到保存请求', 404)
    if (request.session_id !== sessionId) throw new LedgerError('WRONG_SESSION', '只能处理当前对话的保存请求', 403)
    if (!['pending', 'failed', 'validating'].includes(request.status)) throw new LedgerError('REQUEST_ALREADY_DONE', `该请求已经是 ${request.status} 状态`, 409)
    const db = this.catalog.getDatabase(request.database_id)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '目标数据库不存在', 404)
    this.catalog.updateSaveRequest(request.id, { status: 'validating', error: '' })
    try {
      const snap = await readSession(sessionId)
      const events = Array.isArray(snap?.events) ? snap.events : []
      if (!events.length) throw new Error('DSH 没有返回该会话的持久事件')
      const wantedTurns = new Set(request.turns.map((t) => Number(typeof t === 'object' ? t.turn_no ?? t.turn : t)).filter(Number.isSafeInteger))
      if (!wantedTurns.size) throw new Error('没有选择有效的轮次')
      // Map events without explicit turn to the latest turn/start, same rule as durable logs.
      let current = 0; const selected = []
      for (const e of events) {
        const d = e?.data ?? {}
        if (e.type === 'turn/start' && Number.isSafeInteger(d.turn)) current = d.turn
        const t = Number.isSafeInteger(d.turn) ? d.turn : current
        if (wantedTurns.has(t)) selected.push({ event: e, turn: t })
      }
      if (!selected.length) throw new Error('选中的轮次在会话日志里不存在')
      const store = this.store(db.id); let inserted = 0; let maxSeq = 0
      for (const { event: e, turn } of selected) { const r = store.ingestEvent(sessionId, snap.header ?? {}, e, 'manual', turn); if (r.inserted || r.raw_inserted) inserted++; maxSeq = Math.max(maxSeq, e.seq ?? 0) }
      const roundIds = []
      for (const t of wantedTurns) { const row = store.db.prepare('SELECT id FROM rounds WHERE session_id = ? AND turn_no = ?').get(sessionId, t); if (row) roundIds.push(row.id) }
      if (!roundIds.length) throw new Error('选中轮次没有形成可用的对话记录')
      this.catalog.markArchived(sessionId, db.id, maxSeq, now(), roundIds.length)
      // Publish only proofs derived from the exact rows now committed to the content DB.
      for (const t of wantedTurns) this.recordTurnCoverage(sessionId, db.id, t, 'manual')
      const updated = this.catalog.updateSaveRequest(request.id, { status: 'archived', error: '' })
      const cards = roundIds.map((rid) => ({ ...store.listRounds({ limit: 500 }).find((x) => x.id === rid), database_code: db.code })).filter((x) => x.id)
      return { ok: true, request: updated, database: { code: db.code, name: db.name }, inserted_events: inserted, rounds: cards, label: this.catalog.archiveState(sessionId).label, next: '原文与完整过程已归档。请逐轮决定是否整理：对每一轮调用 ledger_organize，填入摘要、关键词、核心结论与原子条目；写入按确认/信任规则执行。' }
    } catch (e) {
      this.catalog.updateSaveRequest(request.id, { status: 'failed', error: e.message })
      throw new LedgerError('ARCHIVE_FAILED', `归档失败：${e.message}`, 500)
    }
  }

  proposeOrganize(sessionId, args, { curationRunId = null, deferApply = false } = {}) {
    let db
    if (curationRunId) {
      // Curation is a user's explicit one-off reading request. It does not turn
      // on the conversation's standing AI read switch. The active run pins the
      // source session and target DB; model output still only creates a preview.
      const run = this.catalog.getCurationRun(curationRunId)
      if (!run || run.session_id !== sessionId) throw new LedgerError('CURATION_NOT_FOUND', 'AI 筛选任务不存在或不属于该对话', 404)
      if (run.status === 'cancelled' || run.status === 'rejected') throw new LedgerError('CURATION_INACTIVE', '该 AI 筛选任务已取消或已拒绝', 409)
      db = this.catalog.getDatabase(run.database_id)
      if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '整理任务的目标数据库已不存在', 404)
      if (args.database_code && args.database_code !== db.code && args.database_code !== db.id) throw new LedgerError('CURATION_TARGET_MISMATCH', '整理结果的目标库与筛选任务不一致', 403)
    } else db = this.catalog.assertAiAccess(sessionId, args.database_code || args.database_code === '' ? args.database_code : args.db_code)
    const store = this.store(db.id); const row = store.getRound(args.round_id)
    if (!row) throw new LedgerError('ROUND_NOT_FOUND', '该轮次不在目标数据库中', 404)
    const payload = { round_id: row.id, title: args.title ?? row.title, summary: args.summary ?? row.summary, core_conclusion: args.core_conclusion ?? row.core_conclusion, keywords: args.keywords ?? JSON.parse(row.keywords_json || '[]'), entries: [] }
    if (payload.title.trim().length === 0) throw new LedgerError('TITLE_REQUIRED', '整理结果需要非空标题')
    if (!Array.isArray(args.entries) || args.entries.length === 0) throw new LedgerError('ENTRIES_REQUIRED', '请逐条给出整理出的原子条目；确实没有可保留知识时至少保留本轮摘要并说明。')
    if (args.entries.length > 40) throw new LedgerError('TOO_MANY_ENTRIES', '单轮最多 40 个条目，请合并重复内容')
    const changes = []
    const beforeRound = { title: row.title, summary: row.summary, core_conclusion: row.core_conclusion, keywords: JSON.parse(row.keywords_json || '[]') }
    const afterRound = { title: payload.title, summary: payload.summary, core_conclusion: payload.core_conclusion, keywords: payload.keywords }
    if (JSON.stringify(beforeRound) !== JSON.stringify(afterRound)) changes.push({ type: 'update', collection: 'round_card', id: row.id, title: payload.title, before: beforeRound, after: afterRound })
    for (const raw of args.entries) {
      const kind = String(raw.kind ?? ''); const title = one(raw.title); const content = String(raw.content ?? '').trim()
      if (!ENTRY_KINDS.includes(kind)) throw new LedgerError('BAD_ENTRY_KIND', `kind 必须是 ${ENTRY_KINDS.join(' / ')} 之一`)
      if (!title || !content) throw new LedgerError('BAD_ENTRY', '每个条目的 title 和 content 都不能为空')
      const confidence = raw.confidence == null ? 0.85 : Number(raw.confidence)
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new LedgerError('BAD_CONFIDENCE', 'confidence 必须在 0 到 1 之间')
      payload.entries.push({ round_id: row.id, kind, title: title.slice(0, 240), content, confidence })
      const old = store.db.prepare('SELECT * FROM round_entries WHERE round_id=? AND kind=? AND title=?').get(row.id, kind, title.slice(0, 240))
      changes.push({ type: old ? 'update' : 'create', collection: 'knowledge_entry', id: old?.id ?? null, title: title.slice(0, 240), before: old ? { kind: old.kind, title: old.title, content: old.content, status: old.status, confidence: old.confidence } : null, after: { kind, title: title.slice(0, 240), content, status: 'active', confidence } })
    }
    if (!changes.length) throw new LedgerError('NO_CHANGES', '没有产生任何变更，无需写入')
    return this.#propose(sessionId, db, 'organize', `整理轮次《${one(payload.title, 48)}》：${changes.filter((c) => c.collection === 'knowledge_entry').length} 条知识，1 张索引卡`, args.reason ?? '', { changes, database: db.code }, payload, { deferApply })
  }

  proposeWrite(sessionId, args) {
    const db = this.catalog.assertAiAccess(sessionId, args.database_code || args.db_code)
    const store = this.store(db.id); const action = args.action
    if (action === 'delete') {
      const ids = [...new Set((Array.isArray(args.entry_ids) ? args.entry_ids : []).map(String))]
      if (!ids.length) throw new LedgerError('IDS_REQUIRED', '删除需要 entry_ids')
      const changes = []
      for (const eid of ids) {
        const old = store.db.prepare('SELECT e.*, r.session_id, r.title AS round_title FROM round_entries e JOIN rounds r ON r.id=e.round_id WHERE e.id=?').get(eid)
        if (!old) throw new LedgerError('ENTRY_NOT_FOUND', `条目 ${eid} 不存在于 ${db.code}`, 404)
        if (old.session_id !== sessionId) throw new LedgerError('CROSS_SESSION_DELETE', '只能删除当前对话归档记录中的条目', 403)
        if (old.status !== 'active') continue
        changes.push({ type: 'delete', collection: 'knowledge_entry', id: old.id, title: old.title, before: { kind: old.kind, content: old.content, status: old.status }, after: { status: 'archived' } })
      }
      if (!changes.length) throw new LedgerError('NO_CHANGES', '这些条目已经归档，没有可应用的变更')
      return this.#propose(sessionId, db, 'delete', `归档 ${changes.length} 条知识条目（软删除，可追溯）`, args.reason ?? '', { changes, database: db.code }, { entry_ids: changes.map((c) => c.id) })
    }
    if (action !== 'upsert') throw new LedgerError('BAD_ACTION', 'action 必须是 upsert 或 delete')
    const entries = Array.isArray(args.entries) ? args.entries : []
    if (!entries.length || entries.length > 60) throw new LedgerError('BAD_ENTRIES', 'upsert.entries 需要 1 到 60 项')
    const changes = []; const payloadEntries = []
    for (const raw of entries) {
      const row = store.getRound(raw.round_id); if (!row) throw new LedgerError('ROUND_NOT_FOUND', `轮次 ${raw.round_id} 不在 ${db.code}`, 404)
      const kind = String(raw.kind ?? ''); const title = one(raw.title); const content = String(raw.content ?? '').trim()
      if (!ENTRY_KINDS.includes(kind)) throw new LedgerError('BAD_ENTRY_KIND', `kind 必须是 ${ENTRY_KINDS.join(' / ')} 之一`)
      if (!title || !content) throw new LedgerError('BAD_ENTRY', '每个条目的 title 和 content 都不能为空')
      const confidence = raw.confidence == null ? 0.85 : Number(raw.confidence); if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new LedgerError('BAD_CONFIDENCE', 'confidence 必须在 0 到 1 之间')
      payloadEntries.push({ round_id: row.id, kind, title: title.slice(0, 240), content, confidence })
      const old = store.db.prepare('SELECT * FROM round_entries WHERE round_id=? AND kind=? AND title=?').get(row.id, kind, title.slice(0, 240))
      changes.push({ type: old ? 'update' : 'create', collection: 'knowledge_entry', id: old?.id ?? null, title: title.slice(0, 240), round_id: row.id, before: old ? { kind: old.kind, title: old.title, content: old.content, status: old.status, confidence: old.confidence } : null, after: { kind, title: title.slice(0, 240), content, status: 'active', confidence } })
    }
    return this.#propose(sessionId, db, 'upsert', `写入或更新 ${changes.length} 条知识条目到 ${db.name}`, args.reason ?? '', { changes, database: db.code }, { entries: payloadEntries })
  }

  #propose(sessionId, db, kind, summary, reason, preview, payload, { deferApply = false } = {}) {
    const op = this.catalog.createOperation({ sessionId, databaseId: db.id, kind, summary, reason, preview, payload })
    const policy = this.catalog.getPolicy(sessionId)
    if (policy.trust_mode && !deferApply) {
      const applied = this.applyOperation(op.id, { trusted: true })
      return { ok: true, applied: applied.status === 'applied', trusted_mode: true, operation: applied, message: applied.status === 'applied' ? '信任模式：已在批量回滚基线保障下写入（同盘临时快照，不是长期备份）。' : `写入失败：${applied.error}` }
    }
    return { ok: true, applied: false, requires_confirmation: true, trusted_mode: false, operation: op, message: '变更尚未写入。已生成逐项前后预览；必须由用户在弹窗中确认（可同时决定是否开启本对话信任模式）。' }
  }

  /**
   * Recovery points are deliberately batched by the user's chosen cadence:
   * one per conversation and database, or one for every 20 knowledge writes.
   * Reusing a point never skips the pre-write backup on the first write of a
   * new scope. A missing file is never treated as a reusable recovery point.
   */
  #backupForOperation(db, op, trusted, automatic) {
    const policy = this.catalog.getBackupPolicy()
    const cadence = policy.mode === 'conversation' ? '每个对话一份备份' : `每累计 ${policy.entry_batch} 条知识一份备份`
    // Only recovery points created for this cadence are reusable. Legacy
    // snapshots from the old once-per-write scheme (or the other cadence) stay
    // visible until normal expiry/manual removal, but a new write never links
    // itself to a baseline with different semantics.
    const candidates = this.catalog.listBackups({ databaseId: db.id, limit: 500 }).filter((b) => String(b.reason ?? '').startsWith(cadence))
    let reusable = null
    if (policy.mode === 'conversation') {
      reusable = candidates.find((b) => b.session_id === op.session_id && existsSync(b.path)) ?? null
    } else {
      const latest = candidates[0]
      if (latest && existsSync(latest.path) && this.catalog.backupUsage(latest.id).entries < policy.entry_batch) reusable = latest
    }
    if (reusable) return { backup: reusable, reused: true }
    const ts = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
    const path = join(this.backupsDir, `${safeFile(db.code)}_${ts}_${op.id}_${randomBytes(2).toString('hex')}.sqlite3`)
    const written = this.store(db.id).backupTo(path)
    const checksum = createHash('sha256').update(readFileSync(path)).digest('hex')
    const backup = this.catalog.addBackup({
      id: `bk_${randomBytes(6).toString('hex')}`, database_id: db.id, operation_id: op.id, session_id: op.session_id,
      reason: `${cadence} · ${trusted ? '信任模式自动写入' : automatic ? '一键入库自动写入（AI已审核查重）' : '用户确认写入'}：${op.summary}`,
      path, bytes: written.bytes, checksum,
    })
    this.#scheduleBackupCleanup()
    return { backup, reused: false }
  }

  applyOperation(opId, { trusted = false, confirmedByUser = false, automatic = false } = {}) {
    const op = this.catalog.getOperationRaw(opId)
    if (!op) throw new LedgerError('OPERATION_NOT_FOUND', '找不到变更操作', 404)
    if (op.status !== 'pending') throw new LedgerError('OPERATION_NOT_PENDING', `该操作已是 ${op.status} 状态`, 409)
    const db = this.catalog.getDatabase(op.database_id)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '目标数据库不存在', 404)
    let backup = null
    try {
      backup = this.#backupForOperation(db, op, trusted, automatic).backup
      const store = this.store(db.id)
      let result
      if (op.kind === 'organize') {
        result = store.applyRoundAnnotation(op.payload.round_id, op.payload, trusted ? 'agent-trusted' : 'agent-confirmed')
        for (const req of this.catalog.listSaveRequests({ sessionId: op.session_id, databaseId: db.id, status: 'archived', limit: 100 })) {
          if (!req.turns.length) continue
          const ids = req.turns.map((t) => Number(typeof t === 'object' ? t.turn_no ?? t.turn : t)).filter(Number.isSafeInteger)
          const all = ids.length > 0 && ids.every((t) => { const r = store.db.prepare('SELECT annotated_at FROM rounds WHERE session_id=? AND turn_no=?').get(op.session_id, t); return r?.annotated_at != null })
          if (all) this.catalog.updateSaveRequest(req.id, { status: 'organized' })
        }
      } else if (op.kind === 'upsert') result = store.upsertRoundEntries(op.payload.entries, 'agent')
      else if (op.kind === 'delete') result = store.deleteRoundEntries(op.payload.entry_ids)
      else throw new Error(`未知操作类型 ${op.kind}`)
      return this.catalog.finishOperation(op.id, { status: 'applied', result: { ...result, backup_id: backup.id }, backupId: backup.id, appliedAt: now() })
    } catch (e) {
      return this.catalog.finishOperation(op.id, { status: 'failed', error: e.message, backupId: backup?.id ?? null })
    }
  }

  confirmOperation(opId, { trustMode = false } = {}) {
    const op = this.catalog.getOperationRaw(opId)
    if (!op) throw new LedgerError('OPERATION_NOT_FOUND', '找不到变更操作', 404)
    if (op.status !== 'pending') throw new LedgerError('OPERATION_NOT_PENDING', `该操作已是 ${op.status} 状态`, 409)
    if (trustMode === true) this.catalog.setPolicy(op.session_id, { trust_mode: true })
    return this.applyOperation(op.id, { confirmedByUser: true })
  }

  /**
   * One user confirmation for several already-previewed operations belonging
   * to the same conversation. Every operation still gets its own consistent
   * pre-write snapshot and its own applied/failed result. Operations are applied
   * in creation order; repeated/concurrent clicks cannot write an operation
   * twice because a non-pending row is returned as skipped, never re-applied.
   *
   * The SQLite driver is synchronous, so this method deliberately does not
   * pretend to run writes on one database file in parallel. The whole batch is
   * handled in this one call, which removes per-item confirmations and round
   * trips while keeping same-database writes safely serialized by SQLite.
   */
  confirmOperations(sessionId, ids, { trustMode = false } = {}) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) throw new LedgerError('MISSING_PARAMETER', '缺少参数：session_id')
    if (!Array.isArray(ids)) throw new LedgerError('IDS_REQUIRED', '批量确认需要操作 ID 列表 ids')
    const wanted = [...new Set(ids.map((id) => typeof id === 'string' ? id.trim() : '').filter(Boolean))]
    if (!wanted.length) throw new LedgerError('IDS_REQUIRED', '请选择至少一个待确认写入')
    if (wanted.length > 100) throw new LedgerError('TOO_MANY_OPERATIONS', '一次最多确认 100 个写入，请分批处理', 400)
    // Validate the whole selection before the first side effect: a stale tab or
    // a foreign session ID must not partially confirm anything.
    const byId = new Map()
    for (const id of wanted) {
      const op = this.catalog.getOperationRaw(id)
      if (!op) throw new LedgerError('OPERATION_NOT_FOUND', `找不到变更操作：${id}`, 404)
      if (op.session_id !== sessionId) throw new LedgerError('WRONG_SESSION', '只能确认当前对话中的待写入操作', 403)
      byId.set(id, op)
    }
    const pending = wanted.map((id) => byId.get(id)).filter((op) => op.status === 'pending').sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
    if (trustMode === true && pending.length) this.catalog.setPolicy(sessionId, { trust_mode: true })
    const outcomes = new Map()
    for (const op of pending) {
      try {
        const result = this.applyOperation(op.id, { confirmedByUser: true })
        outcomes.set(op.id, {
          id: op.id, summary: op.summary, status: result.status, applied: result.status === 'applied', skipped: false,
          error: result.error ?? null, backup_id: result.backup_id ?? null,
        })
      } catch (e) {
        // applyOperation normally converts write failures into a stored failed
        // operation. Keep going if an unexpected guard fails, leaving that row
        // untouched so it can still be inspected or retried.
        outcomes.set(op.id, { id: op.id, summary: op.summary, status: 'error', applied: false, skipped: false, error: String(e?.message ?? e), backup_id: null })
      }
    }
    const results = wanted.map((id) => {
      if (outcomes.has(id)) return outcomes.get(id)
      const op = byId.get(id)
      return {
        id, summary: op.summary, status: op.status, applied: op.status === 'applied', skipped: true,
        error: op.error ?? null, backup_id: op.backup_id ?? null,
      }
    })
    const applied = results.filter((r) => !r.skipped && r.applied).length
    const failed = results.filter((r) => !r.skipped && !r.applied).length
    return {
      ok: true, session_id: sessionId, total: results.length, applied, failed,
      skipped: results.filter((r) => r.skipped).length, results,
      message: `批量确认完成：新写入 ${applied} 项${results.some((r) => r.skipped) ? `，已处理跳过 ${results.filter((r) => r.skipped).length} 项` : ''}${failed ? `，失败 ${failed} 项（原因已保留）` : ''}。`,
    }
  }
  rejectOperation(opId) {
    const op = this.catalog.getOperationRaw(opId)
    if (!op) throw new LedgerError('OPERATION_NOT_FOUND', '找不到变更操作', 404)
    if (op.status !== 'pending') throw new LedgerError('OPERATION_NOT_PENDING', `该操作已是 ${op.status} 状态`, 409)
    this.catalog.finishOperation(op.id, { status: 'rejected' }); return this.catalog.getOperation(op.id)
  }

  /** Restore a verified backup. The current file is retained beside it, never discarded. */
  restoreBackup(backupId) {
    const b = this.catalog.getBackup(backupId)
    if (!b) throw new LedgerError('BACKUP_NOT_FOUND', '找不到该备份', 404)
    const db = this.catalog.getDatabase(b.database_id)
    if (!db) throw new LedgerError('DATABASE_NOT_FOUND', '备份对应的数据库已不在目录中', 404)
    if (!existsSync(b.path)) throw new LedgerError('BACKUP_MISSING', '备份文件已不存在', 404)
    const sum = createHash('sha256').update(readFileSync(b.path)).digest('hex')
    if (b.checksum && sum !== b.checksum) throw new LedgerError('BACKUP_CHECKSUM_MISMATCH', '备份校验失败，文件可能已损坏或被改动', 409)
    this.#closeStore(db.id)
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
    if (existsSync(db.db_path)) renameSync(db.db_path, `${db.db_path}.before-restore-${stamp}`)
    for (const suffix of ['-wal', '-shm']) { try { rmSync(db.db_path + suffix, { force: true }) } catch {} }
    copyFileSync(b.path, db.db_path)
    this.store(db.id); this.catalog.touchDatabase(db.id)
    return { ok: true, restored_backup: b.id, database: db.code, previous_file: `${db.db_path}.before-restore-${stamp}` }
  }

  #isManagedBackupPath(path) {
    if (typeof path !== 'string' || !path.trim()) return false
    const rel = relative(resolve(this.backupsDir), resolve(path))
    return rel !== '' && dirname(rel) === '.' && !isAbsolute(rel) && rel !== '..'
  }

  #deleteBackupFile(backup) {
    const path = resolve(String(backup.path ?? ''))
    // The catalog is local state too: never unlink an arbitrary path if its
    // backup row was tampered with, or if a database was mistakenly registered.
    if (!this.#isManagedBackupPath(path)) throw new LedgerError('BACKUP_PATH_UNMANAGED', '该备份路径不在逐语的受管备份目录中，拒绝删除', 409)
    try {
      const info = lstatSync(path)
      if (!info.isFile() && !info.isSymbolicLink()) throw new LedgerError('BACKUP_NOT_A_FILE', '备份路径不是普通快照文件，拒绝删除', 409)
      unlinkSync(path)
      return true
    } catch (e) {
      if (e?.code === 'ENOENT') return false
      if (e instanceof LedgerError) throw e
      throw new LedgerError('BACKUP_DELETE_FAILED', `删除备份文件失败：${e.message}`, 500)
    }
  }

  /** Permanently remove one recovery point. Current databases and written data are untouched. */
  deleteBackup(backupId) {
    const id = typeof backupId === 'string' ? backupId.trim() : ''
    const backup = this.catalog.getBackup(id)
    if (!backup) throw new LedgerError('BACKUP_NOT_FOUND', '找不到该备份，可能已被自动或手动删除', 404)
    const fileDeleted = this.#deleteBackupFile(backup)
    this.catalog.removeBackup(backup.id)
    this.#scheduleBackupCleanup()
    return {
      ok: true, id: backup.id, database_id: backup.database_id, file_deleted: fileDeleted,
      message: fileDeleted ? '已手动删除该备份；当前数据库与已写入的数据不受影响。' : '该备份文件已不存在，已清理失效的备份记录。',
    }
  }

  /**
   * Remove every recovery point whose retention window has elapsed. A file
   * that cannot be removed keeps its catalog row so the failure stays visible
   * and the sweep can retry; successful removals drop both file and metadata.
   */
  purgeExpiredBackups(at = now()) {
    if (this.closed) return { ok: true, deleted: [], failed: [], checked: 0 }
    const rows = this.catalog.listExpiredBackups(at - this.backupRetentionMs)
    const deleted = []; const failed = []
    for (const backup of rows) {
      try {
        const fileDeleted = this.#deleteBackupFile(backup)
        this.catalog.removeBackup(backup.id)
        deleted.push({ id: backup.id, database_id: backup.database_id, file_deleted: fileDeleted })
      } catch (e) {
        failed.push({ id: backup.id, error: String(e?.message ?? e) })
      }
    }
    this.#scheduleBackupCleanup()
    return { ok: failed.length === 0, deleted, failed, checked: rows.length }
  }

  #scheduleBackupCleanup(retryInMs = null) {
    if (this.backupTimer) { clearTimeout(this.backupTimer); this.backupTimer = null }
    if (this.closed) return
    let delay = retryInMs
    if (delay == null) {
      const oldest = this.catalog.oldestBackupCreatedAt()
      if (oldest == null) return
      const untilExpiry = oldest + this.backupRetentionMs - now()
      // An overdue row survived the last sweep (for example, a file is locked).
      // Retry later instead of spinning on a zero-delay timer.
      delay = untilExpiry > 0 ? untilExpiry : BACKUP_RETRY_MS
    }
    this.backupTimer = setTimeout(() => {
      this.backupTimer = null
      try { this.purgeExpiredBackups() } catch (e) {
        console.error(`[dialogue-ledger] 自动清理过期备份失败：${e.message}`)
        this.#scheduleBackupCleanup(BACKUP_RETRY_MS)
      }
    }, Math.max(1, Math.min(Math.trunc(delay) || 1, MAX_TIMER_MS)))
    this.backupTimer.unref?.()
  }
}

export { LedgerError, ROUND_LAYERS }
