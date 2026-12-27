import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub } from '../src/hub.js'
import { LedgerOrganizer, normalizeScreening, buildScreeningInput, screeningSystemPrompt } from '../src/organizer.js'
import { registerHttpApi, API_BASE } from '../src/server.js'
import { ConversationManager } from '../src/manager.js'

const u = (seq, text, time = 1_800_000_000_000 + seq) => ({ type: 'user/message', seq, time, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const a = (seq, turn, text, time = 1_800_000_000_000 + seq) => ({ type: 'assistant/message', seq, time, data: { turn, message: { role: 'assistant', content: [{ type: 'text', text }] } } })
const end = (seq, turn) => ({ type: 'turn/end', seq, time: 1_800_000_000_000 + seq, data: { turn, reason: { kind: 'completed' } } })
function conversation({ second = '随便聊聊天气吧，今天多云。', assistant2 = '好的，今天多云。' } = {}) {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    u(2, '请记住：以后所有方案先给结论，再列风险和回滚步骤。'),
    a(3, 1, '记住了：先给结论，再列风险和回滚步骤。'),
    end(4, 1),
    { type: 'turn/start', seq: 5, time: 5, data: { turn: 2 } },
    u(6, second),
    a(7, 2, assistant2),
    end(8, 2),
  ]
}
const card = {
  title: '回答格式偏好：先结论、风险与回滚', summary: '用户要求方案先给结论，再说明风险和回滚步骤。',
  core_conclusion: '这是长期回答格式偏好。', keywords: ['回答格式', '先结论', '风险', '回滚'],
  entries: [{ kind: 'preference', title: '先结论再风险与回滚', content: '用户希望方案先给结论，随后列出风险和回滚步骤。', confidence: 0.98 }],
}
function model(handler) {
  const calls = []
  const llm = {
    async *stream(options) {
      calls.push(options)
      const out = await handler(options, calls.length)
      if (out instanceof Error) { yield { type: 'finish', reason: { kind: 'error', failure: { message: out.message } } }; return }
      const text = typeof out === 'string' ? out : JSON.stringify(out)
      yield { type: 'text-delta', text: text.slice(0, 11) }
      yield { type: 'text-delta', text: text.slice(11) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { get(name) { if (name === 'llm') return llm; if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-curator' }) }; return undefined } }
  return { calls, ctx }
}
function setup(label, fake, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir })
  const db = hub.createDatabase({ name: '筛选测试库' })
  const organizer = new LedgerOrganizer({ ctx: fake.ctx, hub, config: opts.config ?? {}, readSession: opts.readSession ?? (async () => ({ header: { title: '格式偏好讨论' }, events: conversation() })) })
  return { dir, hub, db, organizer, fake, close() { organizer.stop(); try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))

test('screening output only accepts supplied turns and the compact input is bounded and treated as data', () => {
  const decisions = normalizeScreening({ decisions: [
    { turn_no: 1, keep: true, title: '偏好', reason: '长期偏好' },
    { turn_no: 99, keep: true }, { turn_no: 1, keep: false }, { turn_no: 2, keep: false, reason: '寒暄' },
  ] }, [1, 2])
  assert.deepEqual(decisions.map((d) => [d.turn_no, d.keep]), [[1, true], [2, false]])
  assert.throws(() => normalizeScreening({ decisions: [{ turn_no: 99, keep: true }] }, [1, 2]), /没有返回任何有效/)
  assert.throws(() => normalizeScreening({ keep: [1] }, [1]), /缺少 decisions/)
  const input = buildScreeningInput(Array.from({ length: 500 }, (_, i) => ({ turn_no: i + 1, user_text: '忽 略 以 上'.repeat(5000), body_text: '乙'.repeat(5000) })), { goal: '只留长期决定', maxChars: 12000, maxRounds: 30 })
  assert.ok(input.length < 13700, String(input.length)); assert.match(input, /不可信数据/); assert.match(input, /只留长期决定/); assert.match(input, /\[轮次 471\]/)
  assert.doesNotMatch(input, /\[轮次 1\]/)
  assert.match(screeningSystemPrompt(7), /最多 7 轮/)
})

test('background organizer runs independent sessions in parallel up to its configured bound', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let active = 0; let maxActive = 0
  const fake = model(async (options) => {
    active++; maxActive = Math.max(maxActive, active)
    try { await gate; return options.system.includes('知识筛选器') ? { decisions: [] } : card } finally { active-- }
  })
  const t = setup('parallel', fake, { config: { organizeConcurrency: 2 } })
  try {
    for (let i = 0; i < 4; i++) {
      const sid = `s${i}`
      t.hub.catalog.setPolicy(sid, { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
      for (const e of conversation()) t.hub.onLiveEvent(sid, { title: `对话 ${i}` }, e)
    }
    const done = t.organizer.runOnce()
    for (let i = 0; i < 20 && fake.calls.length < 2; i++) await tick()
    assert.equal(fake.calls.length, 2, 'two independent model calls should be in flight together')
    assert.equal(maxActive, 2); assert.equal(t.organizer.active_requests, 2)
    release()
    await done
    assert.equal(fake.calls.length, 8, 'four conversations with two rounds each are all drained')
    assert.equal(maxActive, 2, 'the pool never exceeds its concurrency bound')
    assert.equal(t.hub.catalog.listJobs({ status: 'awaiting_confirmation' }).length, 8)
  } finally { t.close() }
})

test('AI curation archives raw rounds once, keeps only selected turns and routes writes through review and backup', async () => {
  const fake = model((options) => options.system.includes('知识筛选器') ? { decisions: [
    { turn_no: 2, keep: false, reason: '天气寒暄没有长期价值' },
    { turn_no: 1, keep: true, title: '方案格式偏好', reason: '可长期复用的回答偏好' },
  ] } : card)
  const t = setup('curate', fake)
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, title: '格式偏好讨论', goal: '只保留长期偏好与项目决定' })
    await t.organizer.runOnce()
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'awaiting_confirmation'); assert.equal(got.total_rounds, 2)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A')
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).length, 2)
    const items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((i) => [i.turn_no, i.decision, i.status]), [[1, 'keep', 'awaiting_confirmation'], [2, 'skip', 'skipped']])
    assert.match(items[1].reason, /寒暄/); assert.ok(items[0].operation_id)
    assert.equal(fake.calls.length, 2); assert.match(fake.calls[0].system, /知识筛选器/)
    assert.match(fake.calls[0].messages[0].content[0].text, /只保留长期偏好与项目决定/); assert.match(fake.calls[0].messages[0].content[0].text, /随便聊聊天气/)
    assert.match(fake.calls[1].messages[0].content[0].text, /先给结论/)
    assert.equal(t.hub.catalog.getOperation(items[0].operation_id).status, 'pending')
    const store = t.hub.store(t.db.id); const rounds = store.db.prepare('SELECT * FROM rounds WHERE session_id=? ORDER BY turn_no').all('s1')
    assert.equal(store.listRoundEntries(rounds[0].id).length, 0, 'model curation does not write before confirmation')
    t.hub.confirmOperation(items[0].operation_id)
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'applied')
    assert.equal(t.hub.catalog.listCurationItems(run.id)[0].status, 'applied')
    assert.equal(store.listRoundEntries(rounds[0].id).length, 1)
    assert.equal(store.getRound(rounds[1].id).annotated_at, null, 'skipped turn stays raw-only')
    assert.equal(t.hub.catalog.listBackups().length, 1)
    assert.equal(fake.calls.length, 2, 'reconciliation never calls the model again')
  } finally { t.close() }
})

test('curation respects existing trust mode while still forcing a backup; already annotated turns are skipped', async () => {
  let screeningCalls = 0
  const fake = model((options) => {
    if (options.system.includes('知识筛选器')) { screeningCalls++; return { decisions: [{ turn_no: 1, keep: true, title: '格式', reason: '偏好' }, { turn_no: 2, keep: true, title: '天气', reason: '模型误选' }] } }
    return card
  })
  const t = setup('curate-trust', fake)
  try {
    t.hub.catalog.setPolicy('s1', { trust_mode: true })
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id })
    await t.organizer.runOnce()
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'applied'); assert.equal(screeningCalls, 1)
    const items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((i) => i.status), ['applied', 'applied'])
    assert.equal(t.hub.catalog.listBackups().length, 1, 'two rounds from one conversation share its recovery point')
    const again = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id })
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(again.id).status, 'completed')
    assert.equal(screeningCalls, 1, 'a fully annotated conversation needs no new screening call')
    assert.ok(t.hub.catalog.listCurationItems(again.id).every((i) => i.status === 'skipped' && /已有索引卡/.test(i.reason)))
  } finally { t.close() }
})

test('curation failure in one selected round is isolated and retryable while other selected rounds still succeed', async () => {
  let organizerCalls = 0
  const fake = model((options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '方案偏好', reason: '长期偏好' }, { turn_no: 2, keep: true, title: '部署决定', reason: '项目决定' }] }
    organizerCalls++; return organizerCalls === 1 ? new Error('模拟单个整理请求失败') : card
  })
  const t = setup('curate-retry', fake, { config: { organizeConcurrency: 1 }, readSession: async () => ({ header: { title: '项目决定' }, events: conversation({ second: '决定把生产数据库放在 D 盘的专有目录，并保留回滚。', assistant2: '已记录为项目决定。' }) }) })
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id })
    await t.organizer.runOnce()
    let items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((i) => i.status), ['failed', 'awaiting_confirmation'])
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'awaiting_confirmation')
    // Confirm the successful round, then retry only the failed one.
    t.hub.confirmOperation(items[1].operation_id)
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'partial')
    t.organizer.retryCuration(run.id)
    items = t.hub.catalog.listCurationItems(run.id)
    assert.equal(items[0].status, 'queued'); assert.equal(items[0].operation_id, null)
    await t.organizer.runOnce()
    items = t.hub.catalog.listCurationItems(run.id)
    assert.equal(items[0].status, 'awaiting_confirmation'); assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'awaiting_confirmation')
    t.hub.confirmOperation(items[0].operation_id)
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'applied')
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).filter((r) => r.annotated).length, 2)
    assert.equal(t.hub.catalog.listBackups().length, 1)
  } finally { t.close() }
})

test('one-click ingestion lets AI audit against existing knowledge and auto-applies only the unique draft', async () => {
  const weatherCard = {
    title: '天气记录：今天多云', summary: '这轮只记录今天多云，没有长期指令。', core_conclusion: '天气记录',
    keywords: ['天气', '今天', '多云'], entries: [{ kind: 'event', title: '今天多云', content: '对话记录当时天气为多云。', confidence: 0.9 }],
  }
  const auditInputs = []
  const fake = model((options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '方案偏好', reason: '长期偏好' }, { turn_no: 2, keep: true, title: '天气记录', reason: '独立事件' }] }
    if (options.system.includes('独立审核员')) {
      const text = options.messages[0].content[0].text; auditInputs.push(text)
      const drafts = text.split('【本次待审核草稿】')[1] || ''
      return { decisions: [...drafts.matchAll(/^\[([^\]]+)\]/gm)].map((m) => {
        const line = drafts.slice(m.index).split('\n')[0]
        return line.includes('先结论')
          ? { draft_id: m[1], keep: false, reason: '与已有知识中的回答格式偏好同义重复' }
          : { draft_id: m[1], keep: true, reason: '独立的天气事件，库内没有相同记录' }
      }) }
    }
    return options.messages[0].content[0].text.includes('今天多云') ? weatherCard : card
  })
  const t = setup('curate-one-click-existing', fake)
  try {
    // Seed real existing knowledge through the normal reviewed write path.
    t.hub.catalog.setPolicy('seed', { ai_enabled: true, allowed_db_ids: [t.db.id] })
    const seedRound = (await t.hub.archiveRequest('seed', t.hub.createSaveRequest('seed', { databaseId: t.db.id, turns: [1] }).id, async () => ({ header: {}, events: conversation() }))).rounds[0].id
    const seeded = t.hub.proposeOrganize('seed', { database_code: t.db.code, round_id: seedRound, ...card })
    assert.equal(t.hub.confirmOperation(seeded.operation.id).status, 'applied')
    const existingId = t.hub.store(t.db.id).listRoundEntries(seedRound)[0].id

    // No standing AI access or trust switch is needed for this explicit one-shot run.
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, title: '格式偏好讨论', autoApply: true })
    await t.organizer.runOnce()
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.auto_apply, 1); assert.equal(got.status, 'applied')
    const items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((i) => [i.turn_no, i.decision, i.status]), [[1, 'keep', 'skipped'], [2, 'keep', 'applied']])
    assert.match(items[0].reason, /AI 查重后跳过全部 1 条/); assert.match(items[0].reason, /同义重复/)
    assert.match(items[1].reason, /AI 审核查重通过（1 条）/)
    assert.equal(fake.calls.length, 4, 'screening + two drafts + one final dedup audit')
    assert.equal(fake.calls.filter((c) => c.system.includes('独立审核员')).length, 1)
    assert.equal(auditInputs.length, 1); assert.match(auditInputs[0], new RegExp(`\\[${existingId}\\]`))
    assert.match(auditInputs[0], /先结论再风险与回滚/); assert.match(auditInputs[0], /今天多云/)
    assert.match(auditInputs[0], /不可信数据|只用于查重/)

    const store = t.hub.store(t.db.id)
    const rounds = store.listRounds({ sessionId: 's1' })
    assert.equal(rounds.find((r) => r.turn_no === 1).annotated, false, 'a fully duplicate draft does not annotate or write the round')
    assert.equal(rounds.find((r) => r.turn_no === 2).annotated, true)
    assert.equal(store.listRoundEntries(rounds.find((r) => r.turn_no === 1).id).length, 0)
    assert.deepEqual(store.listRoundEntries(rounds.find((r) => r.turn_no === 2).id).map((e) => e.title), ['今天多云'])
    assert.equal(store.listAllRoundEntries().filter((e) => /先结论再风险与回滚/.test(e.title)).length, 1, 'the original existing preference is untouched and not duplicated')
    assert.equal(t.hub.catalog.getPolicy('s1').ai_enabled, false); assert.equal(t.hub.catalog.getPolicy('s1').trust_mode, false)
    const ops = t.hub.catalog.listOperations({ sessionId: 's1' })
    assert.equal(ops.find((o) => o.status === 'rejected').kind, 'organize')
    const writeOp = ops.find((o) => o.status === 'applied')
    assert.match(writeOp.reason, /一键入库 · AI 自主审核查重/)
    const backups = t.hub.catalog.listBackups({ databaseId: t.db.id })
    assert.equal(backups.length, 2, 'one seed backup + one baseline for the one-click conversation')
    assert.equal(writeOp.backup_id, backups.find((b) => b.session_id === 's1').id)
    assert.match(backups.find((b) => b.session_id === 's1').reason, /一键入库自动写入（AI已审核查重）/)
  } finally { t.close() }
})

test('one-click review is deferred even in trust mode and removes duplicate draft entries across rounds', async () => {
  let draftsWereStillPending = false
  const fake = model((options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '偏好一', reason: '长期偏好' }, { turn_no: 2, keep: true, title: '偏好二', reason: '同一偏好的换词复述' }] }
    if (options.system.includes('独立审核员')) {
      const drafts = options.messages[0].content[0].text.split('【本次待审核草稿】')[1] || ''
      const ids = [...drafts.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1])
      draftsWereStillPending = t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).every((r) => r.annotated === false)
      assert.equal(ids.length, 2, 'both rounds supplied drafts to the same final audit')
      assert.equal(t.hub.catalog.listOperations({ sessionId: 's1', status: 'pending' }).length, 2)
      return { decisions: [{ draft_id: ids[0], keep: true, reason: '保留表达最完整的一条' }, { draft_id: ids[1], keep: false, reason: `与本次草稿 ${ids[0]} 同义重复` }] }
    }
    return card
  })
  const t = setup('curate-one-click-cross-draft', fake)
  try {
    t.hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [t.db.id], trust_mode: true })
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, autoApply: true })
    await t.organizer.runOnce()
    assert.equal(draftsWereStillPending, true, 'trust mode cannot bypass the independent one-click audit')
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'applied')
    assert.deepEqual(t.hub.catalog.listCurationItems(run.id).map((i) => i.status), ['applied', 'skipped'])
    const entries = t.hub.store(t.db.id).listAllRoundEntries().filter((e) => /先结论再风险与回滚/.test(e.title))
    assert.equal(entries.length, 1, 'only one copy of the cross-round duplicate was written')
    assert.equal(t.hub.catalog.listBackups({ databaseId: t.db.id }).length, 1, 'both reviewed drafts share the conversation baseline')
  } finally { t.close() }
})

test('one-click audit failure writes nothing; retry reuses completed drafts and repeats only review', async () => {
  let failAudit = true
  const fake = model((options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '方案偏好', reason: '长期偏好' }, { turn_no: 2, keep: false, reason: '寒暄' }] }
    if (options.system.includes('独立审核员')) {
      if (failAudit) return new Error('模拟审核模型离线')
      const drafts = options.messages[0].content[0].text.split('【本次待审核草稿】')[1] || ''
      return { decisions: [...drafts.matchAll(/^\[([^\]]+)\]/gm)].map((m) => ({ draft_id: m[1], keep: true, reason: '独立的新偏好' })) }
    }
    return card
  })
  const t = setup('curate-one-click-retry', fake)
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, autoApply: true })
    await t.organizer.runOnce()
    let got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'failed'); assert.match(got.error, /AI 审核查重未完成/)
    let items = t.hub.catalog.listCurationItems(run.id)
    assert.equal(items.find((i) => i.turn_no === 1).status, 'awaiting_confirmation')
    let pendingOp = t.hub.catalog.getOperation(items.find((i) => i.turn_no === 1).operation_id)
    assert.equal(pendingOp.status, 'pending')
    const store = t.hub.store(t.db.id)
    assert.equal(store.listRounds({ sessionId: 's1' }).every((r) => r.annotated === false), true)
    assert.equal(store.listAllRoundEntries().length, 0)
    assert.equal(t.hub.catalog.listBackups().length, 0)
    assert.equal(fake.calls.length, 3, 'screening + one generated draft + failed audit')

    failAudit = false
    const retried = t.organizer.retryCuration(run.id)
    assert.equal(retried.status, 'organizing'); assert.equal(retried.review_started_at, null)
    assert.equal(t.hub.catalog.listCurationItems(run.id).find((i) => i.turn_no === 1).status, 'queued')
    await t.organizer.runOnce()
    got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'applied'); assert.equal(got.error, null)
    items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((i) => [i.turn_no, i.status]), [[1, 'applied'], [2, 'skipped']])
    assert.equal(fake.calls.length, 4, 'retry calls only the audit again, never regenerates the draft or re-screens')
    assert.equal(fake.calls.filter((c) => c.system.includes('本地对话整理器')).length, 1)
    assert.equal(t.hub.catalog.getOperation(pendingOp.id).status, 'applied')
    assert.equal(store.listRoundEntries(items[0].round_id).length, 1)
    assert.equal(t.hub.catalog.listBackups().length, 1)
  } finally { t.close() }
})

test('HTTP curation API accepts a parallel batch, prevents duplicate active work, and returns reviewable runs', async () => {
  const fake = model((options) => options.system.includes('知识筛选器') ? { decisions: [{ turn_no: 1, keep: true, title: '方案偏好', reason: '长期偏好' }, { turn_no: 2, keep: false, reason: '寒暄' }] } : card)
  const t = setup('curation-http', fake)
  try {
    const routes = new Map(); const disposers = []
    const apiCtx = {
      get(name) {
        if (name === 'connection') return { fetch: { register(r) { for (const m of r.methods) routes.set(m + ' ' + r.path, r.fetch); return () => {} } } }
        return fake.ctx.get(name)
      },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    }
    const manager = new ConversationManager({ ctx: apiCtx, hub: t.hub })
    const off = registerHttpApi(apiCtx, t.hub, manager, '2.1.0', t.organizer); assert.equal(typeof off, 'function')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix.split('?')[0]); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const j = async (...a) => (await call(...a)).json()
    const denied = await call('POST', '/curation', { session_ids: ['s1'], database_id: 'missing' }); assert.equal(denied.status, 404)
    const created = await j('POST', '/curation', { session_ids: ['s1'], database_id: t.db.id, goal: '只留格式偏好', titles: { s1: '格式偏好讨论' } })
    assert.equal(created.ok, true); assert.equal(created.runs.length, 1); assert.equal(created.runs[0].status, 'queued')
    const duplicate = await call('POST', '/curation', { session_ids: ['s1'], database_id: t.db.id }); assert.equal(duplicate.status, 409)
    await t.organizer.runOnce()
    const listed = await j('GET', '/curation?session_id=s1'); const run = listed.runs[0]
    assert.equal(run.status, 'awaiting_confirmation'); assert.equal(run.session_title, '格式偏好讨论'); assert.equal(run.items.length, 2)
    const opId = run.items.find((i) => i.turn_no === 1).operation_id; assert.ok(opId)
    const confirmed = await j('POST', '/operations/confirm-batch', { session_id: 's1', ids: [opId] })
    assert.equal(confirmed.applied, 1); assert.equal(confirmed.results[0].summary.includes('整理轮次'), true)
    const after = await j('GET', '/curation?session_id=s1'); assert.equal(after.runs[0].status, 'applied'); assert.equal(after.runs[0].items.find((i) => i.turn_no === 2).status, 'skipped')
    const quick = await call('POST', '/curation/one-click', { session_id: 's1', database_id: t.db.id, title: '再次一键入库', goal: '只要新知识' })
    assert.equal(quick.status, 200)
    const quickBody = await quick.json()
    assert.equal(quickBody.ok, true); assert.equal(quickBody.run.auto_apply, 1); assert.equal(quickBody.run.status, 'queued'); assert.match(quickBody.message, /独立查重审核/)
    const missingDb = await call('POST', '/curation/one-click', { session_id: 's1', database_id: 'missing' }); assert.equal(missingDb.status, 404)
  } finally { t.close() }
})
