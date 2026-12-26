import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerStore, messageFromEvent } from '../src/store.js'

const temp = () => mkdtempSync(join(tmpdir(), 'dialogue-ledger-'))
const user = (seq, text, id = `u${seq}`, extra = {}) => ({
  type: 'user/message', seq, time: 1_800_000_000_000 + seq,
  data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }], ...extra },
})
const assistant = (seq, text, id = `a${seq}`) => ({
  type: 'assistant/message', seq, time: 1_800_000_000_000 + seq,
  data: { id, role: 'assistant', source: { kind: 'model', provider: 'fake', model: 'fake' }, content: [{ type: 'text', text }] },
})
const header = { id: 's-demo', title: '演示会话', cwd: 'E:\\demo' }

test('messageFromEvent keeps only visible dialogue and filters runtime/tool noise', () => {
  assert.equal(messageFromEvent(user(1, '你好')).content, '你好')
  assert.equal(messageFromEvent({ ...user(2, '注入'), data: { ...user(2, '注入').data, source: { kind: 'runtime-context' } } }), null)
  assert.equal(messageFromEvent(assistant(3, '答复')).role, 'assistant')
  assert.equal(messageFromEvent({ ...assistant(4, ''), data: { role: 'assistant', content: [{ type: 'tool-call', name: 'x' }] } }), null)
  const placeholder = messageFromEvent({ ...user(5, ''), data: { ...user(5, '').data, content: [{ type: 'image', attachmentId: 'x' }] } })
  assert.equal(placeholder.content, '[非文本用户消息：image]')
})

test('automatic ingestion is idempotent and survives reopen', () => {
  const dir = temp()
  try {
    const path = join(dir, 'ledger.sqlite3')
    let store = new LedgerStore(path)
    assert.equal(store.ingestEvent('s-demo', header, user(1, '我更喜欢本地数据库。')).inserted, true)
    assert.equal(store.ingestEvent('s-demo', header, user(1, '我更喜欢本地数据库。')).inserted, false)
    assert.equal(store.ingestEvent('s-demo', header, assistant(2, '本地优先可以避免云端依赖。')).inserted, true)
    assert.equal(store.getStats('s-demo').messages.total, 2)
    const firstIds = store.getMessages({ sessionId: 's-demo' }).messages.map((m) => m.id)
    assert.equal(firstIds.length, 2)
    assert.deepEqual(store.getStats('s-demo').current_session.pending_ids, firstIds)
    store.close()
    store = new LedgerStore(path)
    const page = store.getMessages({ sessionId: 's-demo', status: 'pending' })
    assert.equal(page.count, 2)
    assert.equal(page.messages[1].content, '本地优先可以避免云端依赖。')
    const raw = store.runReadOnly('SELECT raw_json FROM messages WHERE id = ?', [1])
    assert.equal(JSON.parse(raw.rows[0].raw_json).type, 'user/message')
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('commit validates exact quotes, stores atomic entries and returns evidence', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '我更喜欢本地数据库，因为离线也能用；另外我住在苏州。'))
    store.ingestEvent('s-demo', header, assistant(2, '可以先用 SQLite。'))
    const result = store.commitResults('s-demo', [
      {
        message_id: 1, disposition: 'extracted', items: [
          { kind: 'preference', title: '偏好本地数据库', content: '用户更喜欢本地数据库，因为离线也能使用。', quote: '我更喜欢本地数据库，因为离线也能用', subject: '用户', confidence: 0.95 },
          { kind: 'fact', title: '用户住在苏州', content: '用户住在苏州。', quote: '我住在苏州', subject: '用户', fact_key: '用户.居住城市', confidence: 1 },
        ],
      },
      { message_id: 2, disposition: 'no_knowledge', reason: '仅是根据上文给出的简短建议，没有新增可独立保存的用户事实。' },
    ])
    assert.equal(result.processed, 1)
    assert.equal(result.no_knowledge, 1)
    assert.equal(result.entries_created, 2)
    assert.equal(result.rejected, 0)
    const all = store.searchEntries({ query: '苏州' })
    assert.equal(all.total, 1)
    assert.equal(all.entries[0].title, '用户住在苏州')
    assert.equal(all.entries[0].evidence_count, 1)
    const detail = store.getEntry(all.entries[0].id)
    assert.equal(detail.evidence[0].quote, '我住在苏州')
    assert.equal(detail.evidence[0].role, 'user')
    assert.equal(detail.evidence[0].message_content.slice(detail.evidence[0].start_offset, detail.evidence[0].end_offset), '我住在苏州')
    assert.equal(store.getStats('s-demo').messages.pending, 0)
    assert.equal(store.getStats('s-demo').messages.extracted, 1)
    assert.equal(store.getStats('s-demo').messages.no_knowledge, 1)
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('fabricated or altered quote rolls back the whole message and can be retried', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '部署端口是 8123，不要用默认端口。'))
    const bad = store.commitResults('s-demo', [{
      message_id: 1, disposition: 'extracted', items: [
        { kind: 'fact', title: '服务端口', content: '服务端口是 8123。', quote: '部署端口是 8123' },
        { kind: 'decision', title: '不用默认端口', content: '不使用默认端口。', quote: '请不要使用默认端口' },
      ],
    }])
    assert.equal(bad.rejected, 1)
    assert.equal(bad.entries_created, 0)
    assert.equal(store.getStats('s-demo').entries.total, 0)
    assert.equal(store.getStats('s-demo').messages.failed, 1)
    assert.match(store.getMessage(1).last_error, /逐字子串/)
    const repaired = store.commitResults('s-demo', [{
      message_id: 1, disposition: 'extracted', items: [{ kind: 'fact', title: '服务端口', content: '服务端口是 8123。', quote: '部署端口是 8123' }],
    }])
    assert.equal(repaired.entries_created, 1)
    assert.equal(store.getMessage(1).last_error, null)
    assert.equal(store.getStats('s-demo').messages.extracted, 1)
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('duplicate content merges evidence; processed messages are immutable', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '项目用 SQLite。'))
    store.ingestEvent('s-demo', header, assistant(2, '确认一下，项目采用 SQLite。'))
    for (const [id, quote] of [[1, '项目用 SQLite'], [2, '项目采用 SQLite']]) {
      const result = store.commitResults('s-demo', [{ message_id: id, disposition: 'extracted', items: [{ kind: 'decision', title: '项目使用 SQLite', content: '项目使用 SQLite。', quote }] }])
      assert.equal(result.entries_created + result.entries_merged, 1)
    }
    const found = store.searchEntries({ query: 'SQLite' })
    assert.equal(found.total, 1)
    assert.equal(found.entries[0].evidence_count, 2)
    assert.equal(store.commitResults('s-demo', [{ message_id: 1, disposition: 'no_knowledge', reason: '试图覆盖' }]).skipped, 1)
    assert.equal(store.getStats('s-demo').messages.extracted, 2)
    assert.equal(store.getMessage(1).status, 'extracted')
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('stable fact keys and explicit ids soft-supersede old facts', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '我的常驻城市是南京。'))
    store.ingestEvent('s-demo', header, user(2, '我搬到杭州了，现在常驻杭州。'))
    const first = store.commitResults('s-demo', [{ message_id: 1, disposition: 'extracted', items: [{ kind: 'fact', title: '用户常驻南京', content: '用户常驻南京。', quote: '我的常驻城市是南京', fact_key: '用户.常驻城市' }] }])
    const oldId = first.results[0].entries[0].id
    const second = store.commitResults('s-demo', [{ message_id: 2, disposition: 'extracted', items: [{ kind: 'fact', title: '用户常驻杭州', content: '用户已搬到杭州并常驻杭州。', quote: '我搬到杭州了，现在常驻杭州', fact_key: '用户.常驻城市' }] }])
    const newId = second.results[0].entries[0].id
    assert.equal(store.getEntry(newId).entry.supersedes_id, oldId)
    const old = store.getEntry(oldId)
    assert.equal(old.entry.status, 'superseded')
    assert.ok(old.entry.valid_to >= old.entry.valid_from)
    assert.equal(old.replaced_by[0].id, newId)
    assert.equal(store.searchEntries({ query: '常驻' }).total, 1)
    assert.equal(store.searchEntries({ query: '常驻', status: 'all' }).total, 2)
    store.ingestEvent('s-demo', header, user(3, '其实我现在常驻上海。'))
    const third = store.commitResults('s-demo', [{ message_id: 3, disposition: 'extracted', items: [{ kind: 'fact', title: '用户常驻上海', content: '用户现在常驻上海。', quote: '其实我现在常驻上海', supersedes_id: newId }] }])
    assert.equal(store.getEntry(third.results[0].entries[0].id).entry.supersedes_id, newId)
    assert.equal(store.getEntry(newId).entry.status, 'superseded')
    assert.equal(store.searchEntries({ status: 'active' }).total, 1)
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('no_knowledge requires a reason and invalid fields leave message retryable', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '嗯嗯'))
    let result = store.commitResults('s-demo', [{ message_id: 1, disposition: 'no_knowledge', reason: '' }])
    assert.equal(result.rejected, 1)
    assert.equal(store.getMessage(1).status, 'failed')
    result = store.commitResults('s-demo', [{ message_id: 1, disposition: 'extracted', items: [{ kind: 'nonsense', title: 'x', content: 'y', quote: '嗯嗯' }] }])
    assert.equal(result.rejected, 1)
    assert.equal(store.getStats().entries.total, 0)
    result = store.commitResults('s-demo', [{ message_id: 1, disposition: 'no_knowledge', reason: '纯确认语气词，无事实或观点增量' }])
    assert.equal(result.no_knowledge, 1)
    assert.equal(store.getMessage(1).status_note, '纯确认语气词，无事实或观点增量')
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('read-only SQL returns rows, blocks writes and rejects multiple statements', () => {
  const dir = temp()
  try {
    const store = new LedgerStore(join(dir, 'ledger.sqlite3'))
    store.ingestEvent('s-demo', header, user(1, '测试只读 SQL。'))
    const counted = store.runReadOnly('SELECT COUNT(*) AS n FROM messages WHERE role = ?', ['user'])
    assert.equal(counted.rows[0].n, 1)
    assert.throws(() => store.runReadOnly("DELETE FROM messages"), /只允许单条只读/)
    assert.throws(() => store.runReadOnly('SELECT 1; DROP TABLE messages'), /只允许单条语句/)
    assert.throws(() => store.runReadOnly('WITH x AS (SELECT 1) DELETE FROM messages'), /readonly|read-only|read only/i)
    assert.equal(store.getStats().messages.total, 1)
    assert.equal(store.runReadOnly('SELECT COUNT(*) AS n FROM v_message_coverage').rows[0].n, 1)
    store.close()
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})
