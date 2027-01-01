import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const ENTRY_KINDS = [
  'fact', 'preference', 'decision', 'event', 'method', 'goal',
  'question', 'commitment', 'relation', 'opinion', 'other',
]

export const ENTRY_STATUSES = ['active', 'superseded', 'disputed', 'archived']
export const MESSAGE_STATUSES = ['pending', 'extracted', 'no_knowledge', 'failed']
export const ROUND_LAYERS = ['summary', 'core', 'body', 'reasoning', 'tools_summary', 'tools', 'raw']

const nowMs = () => Date.now()
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()
// The raw-JSON repair scans and parses the complete archive. Once this revision
// has completed successfully on a database, repeating it on every plugin reload
// only re-reads hundreds of megabytes before the host can serve its session
// list. Keep the public method unconditional; only the startup call is cached.
const TURN_REPAIR_META = 'turn_assignment_repair'
const TURN_REPAIR_REVISION = 'raw-json-v1-20270102'

/** Stable representation used both when an event is stored and when archived coverage is recomputed. */
export function archiveEventText(event) {
  return JSON.stringify(event, (_key, item) => typeof item === 'bigint' ? item.toString() : item)
}

/**
 * Content proof for an ordered list of raw events. Sequence numbers and the
 * complete serialized events are both bound into the digest, so matching only
 * a high-water mark can never pass this check.
 */
export function digestArchiveRows(rows) {
  const hash = createHash('sha256')
  for (const row of rows) {
    hash.update(String(row.seq), 'utf8'); hash.update('\0', 'utf8')
    hash.update(String(row.raw_json), 'utf8'); hash.update('\n', 'utf8')
  }
  return hash.digest('hex')
}

function jsonSafe(value) {
  try {
    return archiveEventText(value)
  } catch {
    try { return JSON.stringify({ unavailable: true, type: typeof value }) } catch { return '{}' }
  }
}

/**
 * Extract the human-visible text of one durable DSH session event.
 * Only real human user messages and non-empty assistant text are conversational rows.
 * Runtime-context/time-context/plugin/agent messages are deliberately excluded.
 */
export function messageFromEvent(event) {
  if (!event || typeof event !== 'object' || !event.data || typeof event.data !== 'object') return null
  let role = null
  if (event.type === 'user/message') {
    if (event.data.source?.kind !== 'user') return null
    role = 'user'
  } else if (event.type === 'assistant/message') {
    role = 'assistant'
  } else {
    return null
  }
  if (!Number.isSafeInteger(event.seq) || event.seq < 0) return null

  const blocks = Array.isArray(event.data.content) ? event.data.content : []
  const texts = []
  const otherTypes = []
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      if (block.text.length > 0) texts.push(block.text)
    } else if (block && typeof block.type === 'string') {
      otherTypes.push(block.type)
    }
  }
  let content = texts.join('\n')
  if (!content && role === 'user') {
    content = otherTypes.length > 0
      ? `[非文本用户消息：${[...new Set(otherTypes)].join('、')}]`
      : '[空用户消息]'
  }
  if (!content) return null // assistant tool-call-only steps are not visible dialogue
  content = content.replace(/\r\n/g, '\n')
  const sourceKind = role === 'user' ? 'user' : (event.data.source?.kind ?? 'model')
  const eventTime = Number.isFinite(event.time) ? Math.trunc(event.time) : null
  return {
    seq: event.seq,
    role,
    sourceKind,
    content,
    contentHash: sha256(`${role}\n${content}`),
    eventTime,
    rawJson: jsonSafe(event),
  }
}

function validateItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('每个 item 必须是对象')
  const kind = String(raw.kind ?? '').trim()
  if (!ENTRY_KINDS.includes(kind)) throw new Error(`kind 必须是 ${ENTRY_KINDS.join(' / ')} 之一`)
  const title = oneLine(raw.title)
  const content = oneLine(raw.content)
  const quote = typeof raw.quote === 'string' ? raw.quote.trim() : ''
  if (!title) throw new Error('title 不能为空')
  if (title.length > 240) throw new Error('title 超过 240 字符，请压缩为一句短标题')
  if (!content) throw new Error('content 不能为空')
  if (content.length > 6000) throw new Error('content 超过 6000 字符，请拆成多条原子信息')
  if (!quote) throw new Error('quote 不能为空：每条信息必须附来源消息中的原文引句')
  if (quote.length > 6000) throw new Error('quote 超过 6000 字符，请摘取支撑该条目的关键原文')
  const subject = raw.subject == null ? null : oneLine(raw.subject) || null
  const factKey = raw.fact_key == null ? null : oneLine(raw.fact_key) || null
  if (subject && subject.length > 160) throw new Error('subject 超过 160 字符')
  if (factKey && factKey.length > 160) throw new Error('fact_key 超过 160 字符')
  const confidence = raw.confidence == null ? 0.85 : Number(raw.confidence)
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error('confidence 必须在 0 到 1 之间')
  let supersedesId = raw.supersedes_id == null ? null : String(raw.supersedes_id).trim() || null
  return { kind, title, content, contentHash: sha256(oneLine(content)), quote, subject, factKey, confidence, supersedesId }
}

/**
 * Cheap deterministic fallback keywords for an unorganized card. This is not
 * the final curation: the model's 3–10 search terms replace these after it runs.
 * Word segmentation avoids the old raw-bigram soup (and drops paths/file noise).
 */
export function autoKeywords(text, max = 12) {
  const clean = String(text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const stopZh = new Set(['我们', '你们', '他们', '这个', '那个', '这些', '那些', '然后', '现在', '因为', '所以', '但是', '如果', '就是', '已经', '没有', '一个', '不是', '还是', '可以', '需要', '使用', '进行', '时候', '什么', '怎么', '以及', '或者', '可能', '应该', '直接', '自己', '一下', '这里', '那里', '完全', '并且', '对于', '关于', '通过', '以及', '其中', '之后', '之前', '的话', '来说', '只有', '不会', '不能', '这种', '那种', '一下', '一下子', '是不是', '有没有'])
  const stopEn = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'have', 'will', 'are', 'was', 'were', 'you', 'but', 'not', 'into', 'then', 'when', 'there', 'their', 'they', 'its', 'our', 'your', 'has', 'had', 'can', 'could', 'should', 'would', 'about', 'which', 'what', 'also', 'more', 'only', 'just', 'true', 'false', 'null', 'const', 'return', 'async', 'await', 'function', 'error', 'string', 'number', 'length', 'client', 'work', 'png', 'jpg', 'json', 'text', 'plain', 'type', 'value', 'name'])
  const first = new Map()
  let order = 0
  const consider = (raw) => {
    const w = raw.trim(); const low = w.toLowerCase()
    if (w.length < 2 || /^[\d\W_]+$/.test(w)) return
    if (/^[A-Za-z]/.test(w)) {
      if (!/^[A-Za-z][A-Za-z0-9_+-]*$/.test(w) || w.length > 32 || (w.length < 3 && w !== 'AI')) return
      if (stopEn.has(low)) return
    } else if (/^[\u3400-\u9fff]+$/.test(w)) {
      if (stopZh.has(w)) return
    } else return
    const prev = first.get(low)
    if (prev) prev.count++
    else first.set(low, { word: w, count: 1, order: order++ })
  }
  try {
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
    for (const part of segmenter.segment(clean)) if (part.isWordLike) consider(part.segment)
  } catch {
    for (const m of clean.matchAll(/[\u3400-\u9fff]{2,}|[A-Za-z][A-Za-z0-9_+-]{1,}/g)) consider(m[0])
  }
  return [...first.values()].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, Math.max(1, max)).map((x) => x.word)
}

function roundCard(row) {
  let keywords = []
  try { keywords = JSON.parse(row.keywords_json || '[]') } catch {}
  let tools = []
  try { tools = JSON.parse(row.tools_json || '[]') } catch {}
  return {
    id: row.id, session_id: row.session_id, session_title: row.session_title ?? '', turn_no: row.turn_no,
    start_seq: row.start_seq, end_seq: row.end_seq, title: row.title, summary: row.summary,
    core_conclusion: row.core_conclusion, keywords, annotated: row.annotated_at != null,
    chars: { user: row.user_text.length, assistant: row.body_text.length, reasoning: row.reasoning_text.length, raw: row.raw_bytes },
    contains: { reasoning: row.reasoning_text.length > 0, tools: tools.length > 0, tool_count: tools.length, raw_events: row.end_seq - row.start_seq >= 0 ? undefined : 0 },
    entry_count: row.entry_count ?? undefined, updated_at: row.updated_at,
  }
}

export class LedgerStore {
  constructor(dbPath) {
    this.dbPath = dbPath
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.closed = false
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA foreign_keys = ON')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.#migrate()
    this.repairTurnAssignments({ startupCheck: true })
  }

  #migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        cwd TEXT,
        created_at INTEGER,
        updated_at INTEGER,
        last_seq INTEGER,
        message_count INTEGER NOT NULL DEFAULT 0,
        origin TEXT NOT NULL DEFAULT 'live',
        imported_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        source_kind TEXT,
        content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        event_time INTEGER,
        raw_json TEXT NOT NULL,
        captured_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'extracted', 'no_knowledge', 'failed')),
        status_note TEXT,
        processed_at INTEGER,
        extraction_source TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        UNIQUE (session_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq);
      CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status, id);
      CREATE INDEX IF NOT EXISTS idx_messages_session_status ON messages(session_id, status, id);
      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        subject TEXT,
        fact_key TEXT,
        confidence REAL NOT NULL DEFAULT 0.85 CHECK (confidence >= 0 AND confidence <= 1),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded', 'disputed', 'archived')),
        supersedes_id TEXT REFERENCES entries(id),
        valid_from INTEGER,
        valid_to INTEGER,
        source_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        extraction_source TEXT NOT NULL DEFAULT 'agent',
        content_hash TEXT NOT NULL,
        UNIQUE (session_id, content_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_entries_session_status ON entries(session_id, status);
      CREATE INDEX IF NOT EXISTS idx_entries_kind ON entries(kind);
      CREATE INDEX IF NOT EXISTS idx_entries_fact_key ON entries(session_id, fact_key, status);
      CREATE TABLE IF NOT EXISTS entry_evidence (
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        quote TEXT NOT NULL,
        start_offset INTEGER NOT NULL,
        end_offset INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (entry_id, message_id, start_offset, end_offset)
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_message ON entry_evidence(message_id);
      DROP VIEW IF EXISTS v_message_coverage;
      CREATE VIEW v_message_coverage AS
        SELECT m.id AS message_id, m.session_id, m.seq, m.role, m.status, m.status_note,
               m.event_time, m.processed_at, m.extraction_source, m.last_error,
               (SELECT COUNT(DISTINCT ev.entry_id) FROM entry_evidence ev WHERE ev.message_id = m.id) AS entry_count
        FROM messages m;
      CREATE VIEW IF NOT EXISTS v_entries_with_evidence AS
        SELECT e.*, COUNT(ev.message_id) AS evidence_count
        FROM entries e LEFT JOIN entry_evidence ev ON ev.entry_id = e.id
        GROUP BY e.id;
      -- v2: full-process archive. One round = one real user turn, including public
      -- reasoning blocks, tool calls/results and the final visible answer.
      CREATE TABLE IF NOT EXISTS raw_events (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        turn_no INTEGER,
        type TEXT NOT NULL,
        event_time INTEGER,
        raw_json TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        PRIMARY KEY (session_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_raw_turn ON raw_events(session_id, turn_no, seq);
      CREATE TABLE IF NOT EXISTS rounds (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_no INTEGER NOT NULL,
        start_seq INTEGER NOT NULL,
        end_seq INTEGER NOT NULL,
        user_text TEXT NOT NULL DEFAULT '',
        body_text TEXT NOT NULL DEFAULT '',
        reasoning_text TEXT NOT NULL DEFAULT '',
        tools_json TEXT NOT NULL DEFAULT '[]',
        raw_bytes INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        core_conclusion TEXT NOT NULL DEFAULT '',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        annotated_at INTEGER,
        annotated_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (session_id, turn_no)
      );
      CREATE INDEX IF NOT EXISTS idx_rounds_session ON rounds(session_id, turn_no);
      CREATE TABLE IF NOT EXISTS round_entries (
        id TEXT PRIMARY KEY,
        round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','archived')),
        confidence REAL NOT NULL DEFAULT 0.85,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (round_id, kind, title)
      );
      CREATE INDEX IF NOT EXISTS idx_round_entries_round ON round_entries(round_id, status);
    `)
    const cols = this.db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name)
    if (!cols.includes('last_turn')) this.db.exec('ALTER TABLE sessions ADD COLUMN last_turn INTEGER')
    this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', '2')
  }

  close() {
    if (this.closed) return
    this.closed = true
    try { this.db.close() } catch {}
  }

  #ensureSession(id, header = {}, now = nowMs(), origin = 'live') {
    const existing = this.db.prepare('SELECT id FROM sessions WHERE id = ?').get(id)
    const title = oneLine(header.title)
    const cwd = typeof header.cwd === 'string' ? header.cwd : null
    const createdAt = Number.isFinite(header.createdAt) ? Math.trunc(header.createdAt)
      : Number.isFinite(header.created_at) ? Math.trunc(header.created_at) : null
    if (!existing) {
      this.db.prepare(`
        INSERT INTO sessions(id, title, cwd, created_at, updated_at, last_seq, message_count, origin, imported_at)
        VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)
      `).run(id, title, cwd, createdAt, now, origin, now)
    } else if (title || cwd) {
      this.db.prepare(`
        UPDATE sessions SET title = CASE WHEN ? <> '' THEN ? ELSE title END,
          cwd = COALESCE(?, cwd), created_at = COALESCE(created_at, ?) WHERE id = ?
      `).run(title, title, cwd, createdAt, id)
    }
  }

  /**
   * Idempotently archive one committed session event. Every event (including
   * tool traffic) goes to raw_events; only real visible dialogue goes to
   * messages. `rounds` is a derived, indexed view of the raw archive.
   * Never writes to the DSH log.
   */
  ingestEvent(sessionId, header, event, origin = 'live', turnOverride = null) {
    const now = nowMs()
    const message = messageFromEvent(event)
    if (!event || typeof event !== 'object' || !Number.isSafeInteger(event.seq) || event.seq < 0) return { inserted: false, irrelevant: true }
    this.#ensureSession(sessionId, header ?? {}, now, origin)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      // Manual backfill knows the exact selected turn. Live events normally
      // carry data.turn; a few bookkeeping events do not, so they inherit the
      // latest live turn. Backfilling old turns must never lower that cursor.
      const explicitTurn = Number.isSafeInteger(turnOverride) ? turnOverride : (Number.isSafeInteger(event.data?.turn) ? event.data.turn : null)
      let turnNo = explicitTurn
      if (turnNo == null) turnNo = this.db.prepare('SELECT last_turn FROM sessions WHERE id = ?').get(sessionId)?.last_turn ?? null
      if (explicitTurn != null) {
        this.db.prepare('UPDATE sessions SET last_turn = MAX(COALESCE(last_turn, 0), ?) WHERE id = ?').run(explicitTurn, sessionId)
      }
      const raw = jsonSafe(event)
      const rawResult = this.db.prepare(`
        INSERT OR IGNORE INTO raw_events(session_id, seq, turn_no, type, event_time, raw_json, bytes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, event.seq, turnNo, String(event.type ?? 'unknown'), Number.isFinite(event.time) ? Math.trunc(event.time) : null, raw, Buffer.byteLength(raw, 'utf8'))
      const rawInserted = Number(rawResult.changes) > 0
      let inserted = false
      if (message) {
        const result = this.db.prepare(`
          INSERT OR IGNORE INTO messages
            (session_id, seq, role, source_kind, content, content_hash, event_time, raw_json, captured_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(sessionId, message.seq, message.role, message.sourceKind, message.content, message.contentHash,
          message.eventTime, message.rawJson, now)
        inserted = Number(result.changes) > 0
      }
      if (inserted && message) {
        const stem = sha256(`${sessionId}\n${turnNo ?? `s${message.seq}`}`).slice(0, 12)
        this.db.prepare(`
          INSERT OR IGNORE INTO rounds(id, session_id, turn_no, start_seq, end_seq, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(`rd_${stem}`, sessionId, turnNo ?? event.seq, event.seq, event.seq, now, now)
      }
      if (rawInserted && turnNo != null) {
        // Only an assistant message can close a visible answer, but tool/call,
        // tool/result and later assistant/message events all change the round.
        if (!message || event.type === 'assistant/message' || event.type === 'user/message' || event.type === 'turn/end') this.#refreshRound(sessionId, turnNo)
      }
      this.db.prepare(`
        UPDATE sessions SET last_seq = MAX(COALESCE(last_seq, -1), ?), updated_at = MAX(COALESCE(updated_at, 0), ?),
          message_count = message_count + ? WHERE id = ?
      `).run(event.seq, message?.eventTime ?? (Number.isFinite(event.time) ? Math.trunc(event.time) : now), inserted ? 1 : 0, sessionId)
      this.db.exec('COMMIT')
      return { inserted, raw_inserted: rawInserted, irrelevant: !message, role: message?.role, seq: event.seq, turn_no: turnNo }
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch {}
      throw error
    }
  }

  /**
   * Recompute the proof from the authoritative raw rows in this content DB.
   * Coverage manifests are never accepted on the strength of a catalog row alone.
   */
  archiveCoverageForTurn(sessionId, turnNo) {
    if (!Number.isSafeInteger(turnNo) || turnNo <= 0) return null
    const rows = this.db.prepare('SELECT seq, raw_json FROM raw_events WHERE session_id = ? AND turn_no = ? ORDER BY seq ASC').all(sessionId, turnNo)
    if (!rows.length) return null
    return { turn_no: turnNo, start_seq: rows[0].seq, end_seq: rows[rows.length - 1].seq, event_count: rows.length, digest: digestArchiveRows(rows) }
  }

  /** Rebuild one indexed round from its authoritative raw events. Must run inside a transaction. */
  #refreshRound(sessionId, turnNo, resetBounds = false) {
    const events = this.db.prepare('SELECT seq, type, event_time, raw_json, bytes FROM raw_events WHERE session_id = ? AND turn_no = ? ORDER BY seq ASC').all(sessionId, turnNo)
    if (!events.length) return null
    const users = []
    const answers = []
    const reasoning = []
    let hasRealUser = false
    const calls = new Map()
    const order = []
    let rawBytes = 0
    for (const row of events) {
      rawBytes += row.bytes
      let event
      try { event = JSON.parse(row.raw_json) } catch { continue }
      const data = event?.data
      if (row.type === 'user/message') {
        if (data?.source?.kind === 'user') {
          hasRealUser = true
          const t = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n').trim()
          if (t) users.push(t)
        }
      } else if (row.type === 'assistant/message') {
        const blocks = Array.isArray(data?.message?.content) ? data.message.content : []
        for (const b of blocks) {
          if (b?.type === 'text' && b.text?.trim()) answers.push(b.text.trim())
          else if (b?.type === 'reasoning' && b.text?.trim()) reasoning.push(b.text.trim())
          else if (b?.type === 'tool-call' && b.id) {
            if (!calls.has(b.id)) { calls.set(b.id, { id: b.id, name: b.name ?? 'unknown', arguments: b.arguments ?? '', status: 'called', embedded: true }); order.push(b.id) }
          }
        }
      } else if (row.type === 'tool/call') {
        const id = data?.callId
        if (id) {
          calls.set(id, { id, name: data.name ?? 'unknown', arguments: typeof data.arguments === 'string' ? data.arguments : jsonSafe(data.arguments), status: 'called', embedded: false })
          if (!order.includes(id)) order.push(id)
        }
      } else if (row.type === 'tool/result') {
        const id = data?.message?.toolCallId ?? data?.message?.source?.callId ?? data?.callId
        const text = (Array.isArray(data?.message?.content) ? data.message.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
        const isError = data?.message?.isError === true || data?.isError === true
        if (id && calls.has(id)) {
          const c = calls.get(id)
          c.result = text
          c.is_error = isError
          c.status = isError ? 'error' : 'success'
          c.result_chars = text.length
        } else if (id) {
          calls.set(id, { id, name: data?.message?.name ?? 'unknown', arguments: '', result: text, is_error: isError, status: isError ? 'error' : 'success', result_chars: text.length })
          order.push(id)
        }
      }
    }
    if (!hasRealUser) return null
    const userText = users.join('\n\n')
    const bodyText = answers.join('\n\n')
    const reasoningText = reasoning.join('\n\n')
    const tools = order.map((id) => calls.get(id)).filter(Boolean)
    const first = events[0]
    const last = events[events.length - 1]
    const now = nowMs()
    const id = `rd_${sha256(`${sessionId}\n${turnNo}`).slice(0, 12)}`
    const existing = this.db.prepare('SELECT * FROM rounds WHERE session_id = ? AND turn_no = ?').get(sessionId, turnNo)
    const autoTitle = oneLine(userText.split('\n')[0] || `第 ${turnNo} 轮`).slice(0, 72)
    const autoSummary = oneLine((answers.length ? answers.at(-1) : userText)).slice(0, 360)
    if (!existing) {
      this.db.prepare(`
        INSERT INTO rounds(id, session_id, turn_no, start_seq, end_seq, user_text, body_text, reasoning_text, tools_json, raw_bytes, title, summary, keywords_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, sessionId, turnNo, first.seq, last.seq, userText, bodyText, reasoningText, jsonSafe(tools), rawBytes, autoTitle, autoSummary, jsonSafe(autoKeywords(`${userText}\n${bodyText}`)), now, now)
    } else {
      this.db.prepare(`
        UPDATE rounds SET start_seq = ${resetBounds ? '?' : 'MIN(start_seq, ?)'}, end_seq = ${resetBounds ? '?' : 'MAX(end_seq, ?)'}, user_text = ?, body_text = ?, reasoning_text = ?, tools_json = ?, raw_bytes = ?,
          title = CASE WHEN annotated_at IS NULL THEN ? ELSE title END,
          summary = CASE WHEN annotated_at IS NULL THEN ? ELSE summary END,
          keywords_json = CASE WHEN annotated_at IS NULL THEN ? ELSE keywords_json END,
          updated_at = ? WHERE id = ?
      `).run(first.seq, last.seq, userText, bodyText, reasoningText, jsonSafe(tools), rawBytes, autoTitle, autoSummary, jsonSafe(autoKeywords(`${userText}\n${bodyText}`)), now, existing.id)
    }
    return id
  }

  /**
   * Repair turn attribution for archives written by older builds, then rebuild
   * only the affected projections. Raw JSON is authoritative: data.turn wins;
   * bookkeeping events without it inherit the latest preceding turn. This is
   * idempotent and is a no-op on a healthy archive.
   */
  repairTurnAssignments({ startupCheck = false } = {}) {
    const remember = () => this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(TURN_REPAIR_META, TURN_REPAIR_REVISION)
    if (startupCheck) {
      const done = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(TURN_REPAIR_META)
      if (done?.value === TURN_REPAIR_REVISION) return { repaired_events: 0, rebuilt_rounds: 0 }
    }
    const rows = this.db.prepare('SELECT session_id, seq, turn_no, raw_json, bytes FROM raw_events ORDER BY session_id ASC, seq ASC').all()
    if (!rows.length) { remember(); return { repaired_events: 0, rebuilt_rounds: 0 } }
    const changed = []
    const affected = new Map()
    const spans = new Map()
    let session = null; let currentTurn = null
    for (const row of rows) {
      if (row.session_id !== session) { session = row.session_id; currentTurn = null }
      let event = null; try { event = JSON.parse(row.raw_json) } catch {}
      const dataTurn = event?.data?.turn
      if (Number.isSafeInteger(dataTurn) && dataTurn > 0) currentTurn = dataTurn
      else if (event?.type === 'turn/start' && Number.isSafeInteger(dataTurn)) currentTurn = dataTurn
      const computed = Number.isSafeInteger(currentTurn) ? currentTurn : null
      if (computed != null) {
        if (!spans.has(row.session_id)) spans.set(row.session_id, new Map())
        const byTurn = spans.get(row.session_id)
        const span = byTurn.get(computed)
        if (span) { span.end = row.seq; span.bytes += row.bytes || 0 }
        else byTurn.set(computed, { start: row.seq, end: row.seq, bytes: row.bytes || 0 })
      }
      if (computed == null || computed === row.turn_no) continue
      changed.push({ session_id: row.session_id, seq: row.seq, from: row.turn_no, to: computed })
      if (!affected.has(row.session_id)) affected.set(row.session_id, new Set())
      if (row.turn_no != null) affected.get(row.session_id).add(row.turn_no)
      affected.get(row.session_id).add(computed)
    }
    // Also rebuild projections whose cached bounds/byte count disagree with the
    // authoritative raw rows (for example after raw turn numbers were repaired).
    const projections = this.db.prepare('SELECT session_id, turn_no, start_seq, end_seq, raw_bytes FROM rounds').all()
    for (const round of projections) {
      const span = spans.get(round.session_id)?.get(round.turn_no)
      if (!span) continue
      if (span.start !== round.start_seq || span.end !== round.end_seq || span.bytes !== round.raw_bytes) {
        if (!affected.has(round.session_id)) affected.set(round.session_id, new Set())
        affected.get(round.session_id).add(round.turn_no)
      }
    }
    if (!changed.length && !affected.size) { remember(); return { repaired_events: 0, rebuilt_rounds: 0 } }
    let rebuilt = 0
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const update = this.db.prepare('UPDATE raw_events SET turn_no = ? WHERE session_id = ? AND seq = ?')
      for (const fix of changed) update.run(fix.to, fix.session_id, fix.seq)
      for (const [sid, turns] of affected) {
        for (const turn of [...turns].sort((a, b) => a - b)) {
          const remaining = this.db.prepare('SELECT COUNT(*) AS n FROM raw_events WHERE session_id = ? AND turn_no = ?').get(sid, turn).n
          if (!remaining) {
            const existing = this.db.prepare('SELECT annotated_at FROM rounds WHERE session_id = ? AND turn_no = ?').get(sid, turn)
            if (existing && existing.annotated_at == null) this.db.prepare('DELETE FROM rounds WHERE session_id = ? AND turn_no = ?').run(sid, turn)
            continue
          }
          if (this.#refreshRound(sid, turn, true)) rebuilt++
        }
        this.db.prepare('UPDATE sessions SET last_turn = (SELECT MAX(turn_no) FROM raw_events WHERE session_id = ?), updated_at = MAX(COALESCE(updated_at, 0), ?) WHERE id = ?').run(sid, Date.now(), sid)
      }
      this.db.exec('COMMIT')
    } catch (error) { try { this.db.exec('ROLLBACK') } catch {}; throw error }
    remember()
    return { repaired_events: changed.length, rebuilt_rounds: rebuilt }
  }

  /** Return a bounded raw JSONL export; used for migration and verification. */
  getRawEvents(sessionId, fromSeq = 0, toSeq = Number.MAX_SAFE_INTEGER) {
    return this.db.prepare('SELECT seq, turn_no, type, event_time, raw_json, bytes FROM raw_events WHERE session_id = ? AND seq >= ? AND seq <= ? ORDER BY seq ASC').all(sessionId, fromSeq, toSeq)
      .map((r) => ({ ...r, event: JSON.parse(r.raw_json), raw_json: undefined }))
  }

  listRounds({ sessionId = null, limit = 100, offset = 0 } = {}) {
    const where = sessionId ? 'WHERE r.session_id = ?' : ''
    const params = sessionId ? [sessionId] : []
    return this.db.prepare(`
      SELECT r.*, s.title AS session_title,
        (SELECT COUNT(*) FROM round_entries e WHERE e.round_id = r.id AND e.status = 'active') AS entry_count
      FROM rounds r LEFT JOIN sessions s ON s.id = r.session_id ${where}
      ORDER BY r.updated_at DESC, r.id DESC LIMIT ? OFFSET ?
    `).all(...params, Math.max(1, Math.min(Number(limit) || 100, 500)), Math.max(0, Number(offset) || 0)).map(roundCard)
  }

  getRound(id) {
    return this.db.prepare('SELECT r.*, s.title AS session_title FROM rounds r LEFT JOIN sessions s ON s.id = r.session_id WHERE r.id = ?').get(id) ?? null
  }

  /** Read only the layers the caller chose. The raw archive is never altered by this projection. */
  readRound(id, layers = ['summary']) {
    const row = this.getRound(id)
    if (!row) return null
    const wanted = new Set(Array.isArray(layers) ? layers : [layers])
    if (wanted.size === 0) wanted.add('summary')
    const valid = [...wanted].filter((x) => ROUND_LAYERS.includes(x))
    if (!valid.length) throw new Error(`layers 必须是 ${ROUND_LAYERS.join(' / ')} 的子集`)
    const tools = JSON.parse(row.tools_json || '[]')
    const out = { ...roundCard(row), layers: valid, available_layers: ROUND_LAYERS.filter((x) => x === 'summary' || x === 'core' || (x === 'body' && (row.user_text || row.body_text)) || (x === 'reasoning' && row.reasoning_text) || (x === 'tools_summary' && tools.length) || (x === 'tools' && tools.length) || (x === 'raw' && row.raw_bytes)) }
    if (wanted.has('summary')) { out.title = row.title; out.summary = row.summary; out.keywords = out.keywords ?? [] }
    if (wanted.has('core')) out.core_conclusion = row.core_conclusion || row.summary
    if (wanted.has('body')) { out.user_text = row.user_text; out.assistant_text = row.body_text; out.body = [row.user_text && `用户：\n${row.user_text}`, row.body_text && `助手：\n${row.body_text}`].filter(Boolean).join('\n\n') }
    if (wanted.has('reasoning')) out.reasoning = row.reasoning_text
    if (wanted.has('tools_summary')) out.tools_summary = tools.map((t) => ({ name: t.name, status: t.status, is_error: t.is_error === true, result_chars: t.result_chars ?? (t.result?.length ?? 0) }))
    if (wanted.has('tools')) out.tools = tools
    if (wanted.has('raw')) out.raw_events = this.db.prepare('SELECT seq, type, event_time, raw_json FROM raw_events WHERE session_id = ? AND seq BETWEEN ? AND ? ORDER BY seq').all(row.session_id, row.start_seq, row.end_seq).map((r) => { try { return { seq: r.seq, type: r.type, time: r.event_time, event: JSON.parse(r.raw_json) } } catch { return r } })
    return out
  }

  listRoundEntries(roundId) {
    return this.db.prepare("SELECT id, round_id, kind, title, content, status, confidence, created_at, updated_at FROM round_entries WHERE round_id = ? ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at ASC").all(roundId)
  }

  listAllRoundEntries(limit = 100) {
    return this.db.prepare(`
      SELECT e.*, r.session_id, r.turn_no, r.title AS round_title FROM round_entries e JOIN rounds r ON r.id = e.round_id
      WHERE e.status = 'active' ORDER BY e.updated_at DESC LIMIT ?
    `).all(Math.max(1, Math.min(Number(limit) || 100, 500)))
  }

  /** Complete active knowledge set. Used where a truncated prefix would be unsafe (automatic dedup). */
  listAllActiveRoundEntries() {
    return this.db.prepare(`
      SELECT e.*, r.session_id, r.turn_no, r.title AS round_title FROM round_entries e JOIN rounds r ON r.id = e.round_id
      WHERE e.status = 'active' ORDER BY e.updated_at DESC, e.id DESC
    `).all()
  }

  /** Keyword fallback across cards and archived text. Terms are ANDed; literal, case-insensitive. */
  searchRoundCards({ terms = [], limit = 20, offset = 0 } = {}) {
    const where = []
    const params = []
    for (const raw of terms.slice(0, 12)) {
      const pat = `%${String(raw).replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      where.push(`(r.title LIKE ? ESCAPE '\\' OR r.summary LIKE ? ESCAPE '\\' OR r.core_conclusion LIKE ? ESCAPE '\\' OR r.keywords_json LIKE ? ESCAPE '\\' OR r.user_text LIKE ? ESCAPE '\\' OR r.body_text LIKE ? ESCAPE '\\' OR r.reasoning_text LIKE ? ESCAPE '\\' OR r.tools_json LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM round_entries e WHERE e.round_id=r.id AND e.status='active' AND (e.title LIKE ? ESCAPE '\\' OR e.content LIKE ? ESCAPE '\\')))`)
      params.push(pat, pat, pat, pat, pat, pat, pat, pat, pat, pat)
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const safe = Math.max(1, Math.min(Number(limit) || 20, 100))
    const off = Math.max(0, Number(offset) || 0)
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM rounds r ${w}`).get(...params).n
    const rows = this.db.prepare(`SELECT r.*, s.title AS session_title FROM rounds r LEFT JOIN sessions s ON s.id=r.session_id ${w} ORDER BY r.updated_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, safe, off).map(roundCard)
    return { total, count: rows.length, offset: off, has_more: off + rows.length < total, rounds: rows }
  }

  upsertRoundEntries(entries, source = 'agent') {
    if (!Array.isArray(entries) || !entries.length) throw new Error('entries 必须是非空数组')
    return this.#upsertOnly(entries, source)
  }
  #upsertOnly(entries, source) {
    const now = nowMs(); const ids = []
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const item of entries) {
        if (!this.getRound(item.round_id)) throw new Error(`轮次 ${item.round_id} 不存在`)
        const kind = String(item.kind ?? '').trim()
        if (!ENTRY_KINDS.includes(kind)) throw new Error(`条目的 kind 必须是 ${ENTRY_KINDS.join(' / ')} 之一`)
        const title = oneLine(item.title).slice(0, 240); const content = String(item.content ?? '').trim()
        if (!title || !content) throw new Error('条目的 title 和 content 不能为空')
        const old = this.db.prepare('SELECT id FROM round_entries WHERE round_id=? AND kind=? AND title=?').get(item.round_id, kind, title)
        if (old) { this.db.prepare("UPDATE round_entries SET content=?, status='active', confidence=?, updated_at=? WHERE id=?").run(content, Number(item.confidence ?? 0.85), now, old.id); ids.push(old.id) }
        else { const id = `re_${randomBytes(6).toString('hex')}`; this.db.prepare('INSERT INTO round_entries(id,round_id,kind,title,content,confidence,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id, item.round_id, kind, title, content, Number(item.confidence ?? 0.85), now, now); ids.push(id) }
      }
      this.db.exec('COMMIT'); return { entry_ids: ids, source }
    } catch (e) { try { this.db.exec('ROLLBACK') } catch {}; throw e }
  }

  /** Apply an already-previewed organize operation atomically. */
  applyRoundAnnotation(roundId, payload, source = 'agent') {
    const row = this.getRound(roundId)
    if (!row) throw new Error('轮次记录不存在')
    const now = nowMs()
    const title = payload.title == null ? row.title : oneLine(payload.title).slice(0, 240)
    const summary = payload.summary == null ? row.summary : String(payload.summary).trim().slice(0, 4000)
    const core = payload.core_conclusion == null ? row.core_conclusion : String(payload.core_conclusion).trim().slice(0, 8000)
    const keywords = payload.keywords == null ? JSON.parse(row.keywords_json || '[]') : [...new Set(payload.keywords.map(oneLine).filter(Boolean))].slice(0, 40)
    if (!title) throw new Error('title 不能为空')
    const entries = Array.isArray(payload.entries) ? payload.entries : []
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('UPDATE rounds SET title = ?, summary = ?, core_conclusion = ?, keywords_json = ?, annotated_at = ?, annotated_by = ?, updated_at = ? WHERE id = ?')
        .run(title, summary, core, jsonSafe(keywords), now, source, now, roundId)
      const ids = []
      for (const item of entries) {
        const kind = String(item.kind ?? '').trim()
        if (!ENTRY_KINDS.includes(kind)) throw new Error(`条目的 kind 必须是 ${ENTRY_KINDS.join(' / ')} 之一`)
        const t = oneLine(item.title).slice(0, 240)
        const c = String(item.content ?? '').trim()
        if (!t || !c) throw new Error('条目的 title 和 content 不能为空')
        const existing = this.db.prepare('SELECT id FROM round_entries WHERE round_id = ? AND kind = ? AND title = ?').get(roundId, kind, t)
        if (existing) {
          this.db.prepare("UPDATE round_entries SET content = ?, status = 'active', confidence = ?, updated_at = ? WHERE id = ?").run(c, Number(item.confidence ?? 0.85), now, existing.id)
          ids.push(existing.id)
        } else {
          const id = `re_${randomBytes(6).toString('hex')}`
          this.db.prepare('INSERT INTO round_entries(id, round_id, kind, title, content, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, roundId, kind, t, c, Number(item.confidence ?? 0.85), now, now)
          ids.push(id)
        }
      }
      this.db.exec('COMMIT')
      return { round_id: roundId, title, summary, keywords, entry_ids: ids, annotated_at: now }
    } catch (error) { try { this.db.exec('ROLLBACK') } catch {}; throw error }
  }

  deleteRoundEntries(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))]
    if (!list.length) return { deleted: 0 }
    const stmt = this.db.prepare("UPDATE round_entries SET status = 'archived', updated_at = ? WHERE id = ? AND status <> 'archived'")
    let n = 0
    this.db.exec('BEGIN IMMEDIATE')
    try { for (const id of list) n += Number(stmt.run(nowMs(), id).changes); this.db.exec('COMMIT') } catch (error) { try { this.db.exec('ROLLBACK') } catch {}; throw error }
    return { deleted: n }
  }

  /** Consistent single-file SQLite backup. */
  backupTo(destination) {
    mkdirSync(dirname(destination), { recursive: true })
    if (existsSync(destination)) throw new Error('备份文件已存在，拒绝覆盖')
    this.db.exec(`VACUUM INTO '${String(destination).replaceAll("'", "''")}'`)
    return { path: destination, bytes: statSync(destination).size }
  }

  #recordMessageFailure(messageId, error) {
    this.db.prepare(`
      UPDATE messages SET status = 'failed', attempts = attempts + 1, last_error = ?, processed_at = NULL
      WHERE id = ? AND status IN ('pending', 'failed')
    `).run(String(error?.message ?? error).slice(0, 2000), messageId)
  }

  recordFailure(messageId, error) {
    this.#recordMessageFailure(messageId, error)
  }

  /**
   * Commit per-message extraction results. Each result is one transaction; a malformed
   * result never leaves partial entries behind and never marks its message as covered.
   */
  commitResults(sessionId, results, source = 'agent') {
    const summary = {
      session_id: sessionId, processed: 0, no_knowledge: 0, entries_created: 0,
      entries_merged: 0, skipped: 0, rejected: 0, results: [],
    }
    if (!Array.isArray(results) || results.length === 0) {
      summary.rejected++
      summary.results.push({ ok: false, code: 'EMPTY_RESULTS', error: 'results 必须是非空数组，每项对应一条消息' })
      return summary
    }
    for (const raw of results.slice(0, 100)) {
      const messageId = Number(raw?.message_id)
      if (!Number.isSafeInteger(messageId) || messageId <= 0) {
        summary.rejected++
        summary.results.push({ ok: false, message_id: raw?.message_id, code: 'INVALID_MESSAGE_ID', error: 'message_id 必须是正整数' })
        continue
      }
      const outcome = this.#commitOne(sessionId, messageId, raw, source)
      if (outcome.ok) {
        if (outcome.action === 'no_knowledge') summary.no_knowledge++
        else {
          summary.processed++
          summary.entries_created += outcome.entries.filter((e) => e.action === 'created').length
          summary.entries_merged += outcome.entries.filter((e) => e.action === 'merged').length
        }
        summary.results.push(outcome)
      } else if (outcome.code === 'ALREADY_PROCESSED') {
        summary.skipped++
        summary.results.push(outcome)
      } else {
        summary.rejected++
        summary.results.push(outcome)
      }
    }
    if (results.length > 100) {
      summary.rejected += results.length - 100
      summary.results.push({ ok: false, code: 'BATCH_TOO_LARGE', error: '单次最多 100 条结果，其余未处理' })
    }
    return summary
  }

  #commitOne(sessionId, messageId, raw, source) {
    const now = nowMs()
    const message = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)
    if (!message) return { ok: false, message_id: messageId, code: 'MESSAGE_NOT_FOUND', error: '该消息不在台账中' }
    if (sessionId && message.session_id !== sessionId) {
      return { ok: false, message_id: messageId, code: 'WRONG_SESSION', error: `消息 ${messageId} 属于其他会话，不属于 ${sessionId}` }
    }
    if (message.status === 'extracted' || message.status === 'no_knowledge') {
      return { ok: false, message_id: messageId, seq: message.seq, code: 'ALREADY_PROCESSED', status: message.status, error: '该消息已经完成整理，未重复写入' }
    }
    const disposition = raw.disposition
    if (disposition !== 'extracted' && disposition !== 'no_knowledge') {
      const error = 'disposition 必须是 extracted 或 no_knowledge'
      this.#recordMessageFailure(messageId, error)
      return { ok: false, message_id: messageId, code: 'INVALID_DISPOSITION', error }
    }
    if (disposition === 'no_knowledge') {
      const reason = oneLine(raw.reason).slice(0, 1000)
      if (!reason) {
        const error = 'no_knowledge 必须给出 reason，说明为什么这条消息没有可入库知识'
        this.#recordMessageFailure(messageId, error)
        return { ok: false, message_id: messageId, code: 'MISSING_REASON', error }
      }
      this.db.prepare(`
        UPDATE messages SET status = 'no_knowledge', status_note = ?, processed_at = ?, extraction_source = ?, last_error = NULL
        WHERE id = ?
      `).run(reason, now, source, messageId)
      return { ok: true, message_id: messageId, seq: message.seq, action: 'no_knowledge', reason }
    }
    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      const error = 'extracted 必须带至少一个 item；没有可入库信息请用 no_knowledge 并写明理由'
      this.#recordMessageFailure(messageId, error)
      return { ok: false, message_id: messageId, code: 'MISSING_ITEMS', error }
    }
    if (raw.items.length > 40) {
      const error = '单条消息最多拆成 40 个条目，请合并真正重复的内容'
      this.#recordMessageFailure(messageId, error)
      return { ok: false, message_id: messageId, code: 'TOO_MANY_ITEMS', error }
    }

    let validated
    try {
      validated = raw.items.map((item) => {
        const value = validateItem(item)
        const start = message.content.indexOf(value.quote)
        if (start < 0) throw new Error(`引句不是消息 #${messageId} 原文的逐字子串，拒绝入库`)
        return { ...value, start, end: start + value.quote.length }
      })
    } catch (error) {
      this.#recordMessageFailure(messageId, error)
      return { ok: false, message_id: messageId, seq: message.seq, code: 'INVALID_ITEM', error: String(error.message ?? error) }
    }

    this.db.exec('BEGIN IMMEDIATE')
    try {
      const entries = []
      for (const item of validated) {
        let existing = this.db.prepare('SELECT * FROM entries WHERE session_id = ? AND content_hash = ?').get(message.session_id, item.contentHash)
        if (existing) {
          this.db.prepare(`
            INSERT OR IGNORE INTO entry_evidence(entry_id, message_id, quote, start_offset, end_offset, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(existing.id, messageId, item.quote, item.start, item.end, now)
          entries.push({ id: existing.id, action: 'merged', title: existing.title, kind: existing.kind, status: existing.status })
          continue
        }

        let supersedesId = null
        const targets = new Set()
        if (item.supersedesId) {
          const target = this.db.prepare('SELECT id, session_id, status FROM entries WHERE id = ?').get(item.supersedesId)
          if (!target || target.session_id !== message.session_id) {
            throw new Error(`supersedes_id ${item.supersedesId} 不存在，或不属于当前会话`)
          }
          supersedesId = target.id
          if (target.status === 'active') targets.add(target.id)
        }
        if (item.factKey) {
          const olds = this.db.prepare(`
            SELECT id, updated_at FROM entries WHERE session_id = ? AND fact_key = ? AND status = 'active' ORDER BY updated_at DESC, id DESC
          `).all(message.session_id, item.factKey)
          for (const old of olds) targets.add(old.id)
          if (!supersedesId && olds.length > 0) supersedesId = olds[0].id
        }

        const id = `dl_${randomBytes(6).toString('hex')}`
        const validFrom = message.event_time ?? now
        this.db.prepare(`
          INSERT INTO entries
            (id, session_id, kind, title, content, subject, fact_key, confidence, status, supersedes_id,
             valid_from, valid_to, source_message_id, created_at, updated_at, extraction_source, content_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, ?, ?, ?, ?, ?)
        `).run(id, message.session_id, item.kind, item.title, item.content, item.subject, item.factKey,
          item.confidence, supersedesId, validFrom, messageId, now, now, source, item.contentHash)
        this.db.prepare(`
          INSERT INTO entry_evidence(entry_id, message_id, quote, start_offset, end_offset, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(id, messageId, item.quote, item.start, item.end, now)
        for (const oldId of targets) {
          this.db.prepare(`
            UPDATE entries SET status = 'superseded', valid_to = MAX(?, COALESCE(valid_from, ?)), updated_at = ?
            WHERE id = ? AND status = 'active'
          `)
            .run(now, now, now, oldId)
        }
        entries.push({ id, action: 'created', title: item.title, kind: item.kind, status: 'active', supersedes: supersedesId })
      }
      this.db.prepare(`
        UPDATE messages SET status = 'extracted', status_note = ?, processed_at = ?, extraction_source = ?, last_error = NULL
        WHERE id = ?
      `).run(`${entries.length} 条：${entries.map((e) => e.action).join(' / ')}`, now, source, messageId)
      this.db.exec('COMMIT')
      return { ok: true, message_id: messageId, seq: message.seq, action: 'extracted', entries }
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch {}
      this.#recordMessageFailure(messageId, error)
      return { ok: false, message_id: messageId, seq: message.seq, code: 'COMMIT_FAILED', error: String(error.message ?? error) }
    }
  }

  getStats(sessionId = null) {
    const counts = (table, extra = '') => this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${extra}`).get().n
    const stats = {
      schema_version: 2,
      db_path: this.dbPath,
      db_bytes: (() => { try { return statSync(this.dbPath).size } catch { return null } })(),
      sessions: counts('sessions'),
      messages: {
        total: counts('messages'),
        pending: counts('messages', `WHERE status = 'pending'`),
        extracted: counts('messages', `WHERE status = 'extracted'`),
        no_knowledge: counts('messages', `WHERE status = 'no_knowledge'`),
        failed: counts('messages', `WHERE status = 'failed'`),
      },
      entries: {
        total: counts('entries'),
        active: counts('entries', `WHERE status = 'active'`),
        superseded: counts('entries', `WHERE status = 'superseded'`),
        disputed: counts('entries', `WHERE status = 'disputed'`),
        archived: counts('entries', `WHERE status = 'archived'`),
        evidence_links: counts('entry_evidence'),
      },
    }
    if (sessionId) {
      const session = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
      stats.current_session = session ? {
        ...session,
        pending_ids: this.db.prepare(`SELECT id FROM messages WHERE session_id = ? AND status = 'pending' ORDER BY id LIMIT 200`).all(sessionId).map((r) => r.id),
        failed_ids: this.db.prepare(`SELECT id FROM messages WHERE session_id = ? AND status = 'failed' ORDER BY id LIMIT 200`).all(sessionId).map((r) => r.id),
      } : null
    }
    return stats
  }

  listSessions(limit = 30) {
    return this.db.prepare(`
      SELECT s.id, s.title, s.cwd, s.last_seq, s.message_count, s.origin, s.updated_at,
        SUM(CASE WHEN m.status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN m.status = 'extracted' THEN 1 ELSE 0 END) AS extracted,
        SUM(CASE WHEN m.status = 'no_knowledge' THEN 1 ELSE 0 END) AS no_knowledge,
        SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END) AS failed
      FROM sessions s LEFT JOIN messages m ON m.session_id = s.id
      GROUP BY s.id ORDER BY COALESCE(s.updated_at, 0) DESC LIMIT ?
    `).all(Math.max(1, Math.min(Number(limit) || 30, 200)))
  }

  getMessages({ sessionId = null, status = 'any', role = 'any', afterId = 0, limit = 20, contains = '', maxChars = 6000 } = {}) {
    const where = ['m.id > ?']
    const params = [Number.isSafeInteger(Number(afterId)) ? Number(afterId) : 0]
    if (sessionId) { where.push('m.session_id = ?'); params.push(sessionId) }
    if (status && status !== 'any') { where.push('m.status = ?'); params.push(status) }
    if (role && role !== 'any') { where.push('m.role = ?'); params.push(role) }
    if (contains) { where.push(`m.content LIKE ? ESCAPE '\\'`); params.push(`%${String(contains).replace(/[\\%_]/g, (c) => `\\${c}`)}%`) }
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100))
    params.push(safeLimit + 1)
    const rows = this.db.prepare(`
      SELECT m.id, m.session_id, m.seq, m.role, m.source_kind, m.content, m.event_time, m.status,
             m.status_note, m.processed_at, m.extraction_source, m.attempts, m.last_error,
             (SELECT COUNT(DISTINCT ev.entry_id) FROM entry_evidence ev WHERE ev.message_id = m.id) AS entry_count
      FROM messages m WHERE ${where.join(' AND ')} ORDER BY m.id ASC LIMIT ?
    `).all(...params)
    const hasMore = rows.length > safeLimit
    if (hasMore) rows.pop()
    const cap = Math.max(100, Math.min(Number(maxChars) || 6000, 30000))
    const messages = rows.map((row) => ({
      ...row,
      content: row.content.length > cap ? `${row.content.slice(0, cap)}…[已截断，共 ${row.content.length} 字符；原始内容保存在 raw_json]` : row.content,
    }))
    return { count: messages.length, has_more: hasMore, next_after_id: hasMore ? messages.at(-1)?.id : null, messages }
  }

  pendingForExtraction(sessionId, limit = 12) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 12, 60))
    return this.db.prepare(`
      SELECT id, seq, role, content, event_time, attempts, last_error FROM messages
      WHERE session_id = ? AND status IN ('pending', 'failed') ORDER BY id ASC LIMIT ?
    `).all(sessionId, safeLimit)
  }

  getMessage(id) {
    return this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) ?? null
  }

  searchEntries({ query = '', sessionId = null, kind = null, status = 'active', limit = 20, offset = 0 } = {}) {
    const where = []
    const params = []
    if (sessionId) { where.push('e.session_id = ?'); params.push(sessionId) }
    if (kind) { where.push('e.kind = ?'); params.push(kind) }
    if (status && status !== 'all') { where.push('e.status = ?'); params.push(status) }
    const terms = String(query ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 12)
    for (const term of terms) {
      where.push(`(e.title LIKE ? ESCAPE '\\' OR e.content LIKE ? ESCAPE '\\' OR COALESCE(e.subject, '') LIKE ? ESCAPE '\\' OR COALESCE(e.fact_key, '') LIKE ? ESCAPE '\\' OR e.kind LIKE ? ESCAPE '\\')`)
      const pat = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      params.push(pat, pat, pat, pat, pat)
    }
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100))
    const safeOffset = Math.max(0, Number(offset) || 0)
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM entries e ${whereSql}`).get(...params).n
    const rows = this.db.prepare(`
      SELECT e.id, e.session_id, e.kind, e.title, e.content, e.subject, e.fact_key, e.confidence,
             e.status, e.supersedes_id, e.valid_from, e.valid_to, e.source_message_id, e.created_at, e.updated_at,
             s.title AS session_title, s.cwd,
             (SELECT COUNT(*) FROM entry_evidence ev WHERE ev.entry_id = e.id) AS evidence_count
      FROM entries e JOIN sessions s ON s.id = e.session_id ${whereSql}
      ORDER BY e.updated_at DESC, e.id DESC LIMIT ? OFFSET ?
    `).all(...params, safeLimit, safeOffset)
    return { total, count: rows.length, offset: safeOffset, has_more: safeOffset + rows.length < total, entries: rows }
  }

  getEntry(id) {
    const entry = this.db.prepare(`
      SELECT e.*, s.title AS session_title, s.cwd FROM entries e JOIN sessions s ON s.id = e.session_id WHERE e.id = ?
    `).get(id)
    if (!entry) return null
    const evidence = this.db.prepare(`
      SELECT ev.message_id, ev.quote, ev.start_offset, ev.end_offset, m.session_id, m.seq, m.role,
             m.event_time, m.status AS message_status, m.content AS message_content
      FROM entry_evidence ev JOIN messages m ON m.id = ev.message_id
      WHERE ev.entry_id = ? ORDER BY m.id ASC, ev.start_offset ASC
    `).all(id)
    const replacedBy = this.db.prepare(`SELECT id, title, status, created_at FROM entries WHERE supersedes_id = ? ORDER BY created_at DESC`).all(id)
    return { entry, evidence, replaced_by: replacedBy }
  }

  /** Execute exactly one read-only SELECT on a separate read-only SQLite handle. */
  runReadOnly(sql, params = [], maxRows = 100) {
    const text = String(sql ?? '').trim()
    if (!text) throw new Error('sql 不能为空')
    if (text.length > 16000) throw new Error('SQL 超过 16000 字符')
    if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(text)) throw new Error('只允许单条只读 SELECT / WITH / EXPLAIN 查询')
    if (text.includes(';') && !/;\s*$/.test(text)) throw new Error('只允许单条语句，不能在中间出现分号')
    const clean = text.replace(/;\s*$/, '')
    if (!Array.isArray(params)) throw new Error('params 必须是按 ? 顺序排列的数组')
    if (params.length > 100) throw new Error('最多 100 个绑定参数')
    for (const p of params) {
      if (!(p === null || typeof p === 'string' || typeof p === 'number' || typeof p === 'boolean')) {
        throw new Error('params 只接受字符串、数字、布尔值或 null')
      }
    }
    const limit = Math.max(1, Math.min(Number(maxRows) || 100, 500))
    const db = new DatabaseSync(this.dbPath, { readOnly: true })
    try {
      db.exec('PRAGMA query_only = ON')
      const stmt = db.prepare(clean)
      const rows = []
      let truncated = false
      for (const row of stmt.iterate(...params)) {
        if (rows.length >= limit) { truncated = true; break }
        rows.push({ ...row })
      }
      return { row_count: rows.length, truncated, rows }
    } finally {
      try { db.close() } catch {}
    }
  }
}
