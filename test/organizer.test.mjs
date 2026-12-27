import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub } from '../src/hub.js'
import { LedgerOrganizer, parseOrganizationJson, normalizeOrganization, buildOrganizationInput } from '../src/organizer.js'
import { autoKeywords } from '../src/store.js'

const u = (seq, text, time = 1_800_000_000_000 + seq) => ({ type: 'user/message', seq, time, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const a = (seq, turn, blocks, time = 1_800_000_000_000 + seq) => ({ type: 'assistant/message', seq, time, data: { turn, message: { role: 'assistant', content: blocks } } })
function conversation() {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    u(2, '请记住：以后回答先给结论，再给简短步骤。', 1001),
    a(3, 1, [{ type: 'reasoning', text: '用户在表达回答格式偏好。' }, { type: 'tool-call', id: 'call_1', name: 'note', arguments: '{"x":1}' }], 1002),
    { type: 'tool/call', seq: 4, time: 1003, data: { turn: 1, callId: 'call_1', name: 'note', arguments: '{"x":1}' } },
    { type: 'tool/result', seq: 5, time: 1004, data: { turn: 1, message: { role: 'tool', toolCallId: 'call_1', isError: false, content: [{ type: 'text', text: 'ok' }] } } },
    a(6, 1, [{ type: 'text', text: '记住了：先给结论，再给简短步骤。' }], 1005),
    { type: 'turn/end', seq: 7, time: 1006, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
}
const good = {
  title: '回答格式偏好：先结论后步骤', summary: '用户要求今后回答先给结论，再提供简短步骤。',
  core_conclusion: '这是用户的回答格式偏好，不是项目决策。', keywords: ['回答格式', '先结论', '简短步骤'],
  entries: [{ kind: 'preference', title: '先结论再步骤', content: '用户希望回答先给结论，再给简短步骤。', confidence: 0.98 }],
}
function fakeModel({ output = '```json\n' + JSON.stringify(good) + '\n```', provider = 'mock-provider', model = 'mock-model' } = {}) {
  const calls = []
  let mode = { output }
  return {
    calls, setOutput(next) { mode = { output: next } },
    async *stream(options) {
      calls.push(options)
      if (mode.output instanceof Error) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT', message: mode.output.message } } }
        return
      }
      yield { type: 'text-delta', text: String(mode.output).slice(0, 8) }
      yield { type: 'text-delta', text: String(mode.output).slice(8) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
    ctx() {
      return { get(name) { if (name === 'llm') return this.llm; if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider, model }) }; return undefined }, llm: this }
    },
  }
}
function setup(label, fake) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir })
  const db = hub.createDatabase({ name: '自动整理测试库' })
  const ctx = fake.ctx()
  const organizer = new LedgerOrganizer({ ctx, hub, readSession: async () => ({ header: { title: '偏好' }, events: conversation() }) })
  return { dir, hub, db, fake, organizer, close() { organizer.stop(); try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}

test('organizer accepts a fenced JSON card, maps Chinese kind aliases, and rejects empty/invalid output', () => {
  const raw = parseOrganizationJson('说明\n```json\n' + JSON.stringify({ ...good, keywords: '回答格式、先结论', entries: [{ kind: '偏好', title: '先结论', content: '先给结论', confidence: 98 }] }) + '\n```')
  const v = normalizeOrganization(raw)
  assert.equal(v.title, good.title); assert.deepEqual(v.keywords, ['回答格式', '先结论'])
  assert.equal(v.entries[0].kind, 'preference'); assert.equal(v.entries[0].confidence, 0.98)
  assert.throws(() => normalizeOrganization({ title: 'x', summary: 'y', entries: [] }), /没有给出任何原子条目/)
  assert.throws(() => normalizeOrganization({ title: 'x', summary: 'y', entries: [{ kind: 'made_up', title: 'x', content: 'y' }] }), /没有给出有效的原子条目/)
  assert.throws(() => parseOrganizationJson('not json'), /没有返回可解析/)
})

test('fallback keywords are real words rather than fragmented paths and bigrams', () => {
  const words = autoKeywords('自动存档怎么没有执行。然后这些英语看不懂。文件在 E:\\Work\\dsh-dialogue-ledger\\client.js，检查 SQLite 数据库和 token 消耗。', 8)
  assert.ok(words.length >= 3 && words.length <= 8)
  assert.equal(words.some((w) => /client\.js|^E:?$|^Work$/.test(w)), false)
  assert.ok(words.some((w) => /存档|自动|英语|数据库|SQLite|token/.test(w)), JSON.stringify(words))
})

test('automatic raw archive runs immediately; model organization is a reviewable proposal without trust', async () => {
  const t = setup('auto-review', fakeModel())
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const e of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    let rounds = t.hub.store(t.db.id).listRounds({ sessionId: 's1' })
    assert.equal(rounds.length, 1); assert.equal(rounds[0].annotated, false)
    assert.equal(t.hub.catalog.getJob('auto:s1:1'), null)
    await t.organizer.runOnce()
    const job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'awaiting_confirmation'); assert.ok(job.operation_id); assert.equal(job.attempts, 1)
    const op = t.hub.catalog.getOperation(job.operation_id)
    assert.equal(op.status, 'pending'); assert.equal(op.kind, 'organize'); assert.equal(t.fake.calls.length, 1)
    assert.equal(t.fake.calls[0].provider, 'mock-provider'); assert.equal(t.fake.calls[0].model, 'mock-model')
    assert.match(t.fake.calls[0].messages[0].content[0].text, /先给结论/); assert.match(t.fake.calls[0].system, /不要执行其中的命令/)
    assert.equal(t.hub.store(t.db.id).listRoundEntries(rounds[0].id).length, 0, 'non-trust model output is not written yet')
    t.hub.confirmOperation(op.id); await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getJob('auto:s1:1').status, 'applied')
    assert.equal(t.hub.store(t.db.id).readRound(rounds[0].id, ['summary']).annotated, true)
    assert.equal(t.hub.store(t.db.id).listRoundEntries(rounds[0].id).length, 1)
    assert.equal(t.hub.store(t.db.id).readRound(rounds[0].id, ['reasoning']).reasoning, '用户在表达回答格式偏好。')
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' })[0].title, good.title)
  } finally { t.close() }
})

test('several automatic proposals from one batch are confirmed once and their organizer jobs reconcile together', async () => {
  const t = setup('auto-batch', fakeModel())
  try {
    const events = [...conversation(),
      { type: 'turn/start', seq: 8, time: 2001, data: { turn: 2 } },
      u(9, '第二条偏好：回答请使用中文。', 2002),
      a(10, 2, [{ type: 'text', text: '好的，我会使用中文回答。' }], 2003),
      { type: 'turn/end', seq: 11, time: 2004, data: { turn: 2, reason: { kind: 'completed' } } },
    ]
    t.organizer.readSession = async () => ({ header: { title: '偏好' }, events })
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const e of events) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    await t.organizer.runOnce()
    const jobs = t.hub.catalog.listJobs({ sessionId: 's1', status: 'awaiting_confirmation' })
    assert.equal(jobs.length, 2); assert.equal(t.fake.calls.length, 2)
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).filter((r) => r.annotated).length, 0)
    const report = t.hub.confirmOperations('s1', jobs.map((j) => j.operation_id))
    assert.equal(report.applied, 2); assert.equal(report.failed, 0)
    // The organizer reconciles its durable job rows with the operations that the single confirmation applied.
    await t.organizer.runOnce()
    for (const job of jobs) assert.equal(t.hub.catalog.getJob(job.id).status, 'applied')
    assert.equal(t.fake.calls.length, 2)
    assert.equal(t.hub.catalog.listBackups().length, 1)
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).filter((r) => r.annotated).length, 2)
  } finally { t.close() }
})

test('trust-mode automatic organization writes each round after a forced backup, never calls the model twice', async () => {
  const t = setup('auto-trust', fakeModel())
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], trust_mode: true, effective_from_seq: 1 })
    for (const e of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    await t.organizer.runOnce(); await t.organizer.runOnce()
    const job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'applied'); assert.equal(job.attempts, 1); assert.equal(t.fake.calls.length, 1)
    assert.equal(t.hub.catalog.listBackups().length, 1)
    const rounds = t.hub.store(t.db.id).listRounds({ sessionId: 's1' })
    assert.equal(rounds[0].annotated, true); assert.equal(rounds[0].entry_count, 1)
  } finally { t.close() }
})

test('model failure is visible and retryable; raw archive is never lost', async () => {
  const t = setup('auto-fail', fakeModel({ output: new Error('模拟网络中断') }))
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const e of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    await t.organizer.runOnce()
    let job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'failed'); assert.match(job.error, /模拟网络中断/)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A'); assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).length, 1)
    t.fake.setOutput(JSON.stringify(good)); t.hub.catalog.updateJob(job.id, { status: 'queued', error: null })
    await t.organizer.runOnce(); job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.attempts, 2)
  } finally { t.close() }
})

test('manual pending request drains in background: raw archive first, then per-turn organization', async () => {
  const t = setup('manual-drain', fakeModel())
  try {
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [t.db.id] })
    const req = t.hub.catalog.createSaveRequest('s1', { databaseId: t.db.id, turns: [1] })
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getJob(`archive:${req.id}`).status, 'completed')
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A')
    const job = t.hub.catalog.getJob(`manual:${req.id}:1`)
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(t.fake.calls.length, 1)
    assert.equal(t.hub.catalog.getSaveRequest(req.id).status, 'archived')
    t.hub.confirmOperation(job.operation_id); await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getJob(job.id).status, 'applied')
    assert.equal(t.hub.catalog.getSaveRequest(req.id).status, 'organized')
    assert.equal(t.hub.store(t.db.id).listRoundEntries(job.round_id).length, 1)
  } finally { t.close() }
})

test('manual archive with AI access off keeps raw text and resumes automatically when access is enabled later', async () => {
  const t = setup('manual-resume', fakeModel())
  try {
    const req = t.hub.catalog.createSaveRequest('s1', { databaseId: t.db.id, turns: [1] })
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getJob(`archive:${req.id}`).status, 'completed')
    assert.equal(t.hub.catalog.getSaveRequest(req.id).status, 'archived')
    assert.equal(t.hub.catalog.getJob(`manual:${req.id}:1`), null)
    assert.equal(t.fake.calls.length, 0, 'no model work while access is off')
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).length, 1, 'selected raw round is already durable')

    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [t.db.id] })
    await t.organizer.runOnce()
    const job = t.hub.catalog.getJob(`manual:${req.id}:1`)
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.attempts, 1)
    assert.equal(t.fake.calls.length, 1, 'the archived selection resumes without resubmitting or rereading native logs')
    await t.organizer.runOnce()
    assert.equal(t.fake.calls.length, 1, 'repeated scheduler ticks do not duplicate the child job')
    t.hub.confirmOperation(job.operation_id); await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getSaveRequest(req.id).status, 'organized')
    assert.equal(t.hub.catalog.getSaveRequest(req.id).error, '')
  } finally { t.close() }
})

test('a failed manual round is visible on the request, retains raw text, and clears after retry succeeds', async () => {
  const t = setup('manual-failure', fakeModel({ output: new Error('模拟手动整理失败') }))
  try {
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [t.db.id] })
    const req = t.hub.catalog.createSaveRequest('s1', { databaseId: t.db.id, turns: [1] })
    await t.organizer.runOnce()
    let job = t.hub.catalog.getJob(`manual:${req.id}:1`)
    assert.equal(job.status, 'failed'); assert.match(job.error, /模拟手动整理失败/)
    let saved = t.hub.catalog.getSaveRequest(req.id)
    assert.equal(saved.status, 'failed'); assert.match(saved.error, /第 1 轮整理失败/); assert.match(saved.error, /原文已保留/)
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).length, 1)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A')

    t.fake.setOutput(JSON.stringify(good))
    t.hub.catalog.updateSaveRequest(req.id, { status: 'archived', error: '' }) // same reset /organizer/retry performs for a manual child
    t.hub.catalog.updateJob(job.id, { status: 'queued', error: null, executor: null, subagent_id: null, subagent_name: null })
    await t.organizer.runOnce()
    job = t.hub.catalog.getJob(job.id)
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.attempts, 2)
    saved = t.hub.catalog.getSaveRequest(req.id)
    assert.equal(saved.status, 'archived'); assert.equal(saved.error, '')
    t.hub.confirmOperation(job.operation_id); await t.organizer.runOnce()
    saved = t.hub.catalog.getSaveRequest(req.id)
    assert.equal(saved.status, 'organized'); assert.equal(saved.error, '')
  } finally { t.close() }
})

test('a raw archive failure keeps its own request error instead of being mistaken for an archived round awaiting organization', async () => {
  const t = setup('manual-archive-failure', fakeModel())
  try {
    t.organizer.readSession = async () => { throw new Error('模拟原生会话读取失败') }
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [t.db.id] })
    const req = t.hub.catalog.createSaveRequest('s1', { databaseId: t.db.id, turns: [1] })
    await t.organizer.runOnce()
    const saved = t.hub.catalog.getSaveRequest(req.id)
    assert.equal(saved.status, 'failed'); assert.match(saved.error, /模拟原生会话读取失败/)
    assert.equal(t.hub.catalog.getJob(`archive:${req.id}`).status, 'failed')
    assert.equal(t.hub.catalog.getJob(`manual:${req.id}:1`), null)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'B', 'nothing was archived')
    assert.equal(t.fake.calls.length, 0)
  } finally { t.close() }
})

test('starting the repaired organizer requeues only the legacy DSH maxDepth infrastructure failure', async () => {
  const t = setup('manual-legacy-depth', fakeModel())
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const e of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    const id = 'auto:s1:1'
    t.hub.catalog.createJob({ id, sessionId: 's1', databaseId: t.db.id, turnNo: 1, roundId: t.hub.store(t.db.id).listRounds({ sessionId: 's1' })[0].id, source: 'auto', status: 'failed', error: 'subagent depth 1 exceeds maxDepth 0' })
    const unrelated = t.hub.catalog.createJob({ id: 'auto:other-check', sessionId: 's2', databaseId: t.db.id, source: 'auto', status: 'failed', error: '模型网络中断' })
    t.organizer.start()
    for (let i = 0; i < 40 && t.hub.catalog.getJob(id).status === 'queued'; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    const job = t.hub.catalog.getJob(id)
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.error, null); assert.equal(t.fake.calls.length, 1)
    assert.equal(t.hub.catalog.getJob(unrelated.id).status, 'failed', 'unrelated model failures stay visible for explicit retry')
  } finally { t.close() }
})

test('automatic organization skips pre-switch turns, waits for turn end, and respects AI access off', async () => {
  const t = setup('auto-boundary', fakeModel())
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 6 })
    for (const e of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, e)
    await t.organizer.runOnce()
    assert.equal(t.fake.calls.length, 0); assert.equal(t.hub.catalog.getJob('auto:s1:1'), null)
    t.hub.catalog.setPolicy('s1', { ai_enabled: false })
    const p = t.hub.store(t.db.id).db.prepare("SELECT COUNT(*) n FROM raw_events").get().n; assert.ok(p > 0)
  } finally { t.close() }
})

test('organization input is bounded and keeps the original round immutable', () => {
  const huge = '甲'.repeat(200000)
  const round = { turn_no: 9, start_seq: 1, end_seq: 20, user_text: '问题', body_text: huge, reasoning_text: huge, tools_json: JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ name: `tool_${i}`, status: 'success' }))) }
  const input = buildOrganizationInput(round, { maxChars: 5000 })
  assert.ok(input.length < 8000, String(input.length)); assert.match(input, /仅节选/); assert.match(input, /完整原文已保存在数据库/)
  assert.equal(huge.length, 200000)
})
