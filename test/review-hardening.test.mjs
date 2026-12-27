import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub } from '../src/hub.js'
import { ConversationManager } from '../src/manager.js'
import { LedgerOrganizer, buildDedupInput, normalizeDedup } from '../src/organizer.js'

const u = (seq, text) => ({ type: 'user/message', seq, time: 1_800_000_000_000 + seq, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const a = (seq, turn, text) => ({ type: 'assistant/message', seq, time: 1_800_000_000_000 + seq, data: { turn, message: { role: 'assistant', content: [{ type: 'text', text }] } } })
const end = (seq, turn) => ({ type: 'turn/end', seq, time: 1_800_000_000_000 + seq, data: { turn, reason: { kind: 'completed' } } })
function conversation() {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }, u(2, '第一轮：以后方案先给结论。'), a(3, 1, '记住了。'), end(4, 1),
    { type: 'turn/start', seq: 5, time: 5, data: { turn: 2 } }, u(6, '第二轮：今天多云。'), a(7, 2, '是的，今天多云。'), end(8, 2),
  ]
}

function archiveFixture(label, events = conversation()) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir })
  const db = hub.createDatabase({ name: '完整性测试库' })
  const ctx = { get(name) { if (name === 'sessionQuery') return { readSession: async () => ({ header: { title: '测试' }, events }) }; return undefined } }
  const manager = new ConversationManager({ ctx, hub })
  const save = async (sid, turns) => {
    const req = hub.createSaveRequest(sid, { databaseId: db.id, turns })
    return hub.archiveRequest(sid, req.id, async () => ({ header: {}, events }))
  }
  return { dir, hub, db, manager, events, save, close() { try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}

test('coverage proof: saving only the last selected turn never marks a two-turn conversation safe', async () => {
  const t = archiveFixture('coverage-hole')
  try {
    await t.save('s1', [2])
    const raw = t.hub.store(t.db.id).db.prepare('SELECT seq FROM raw_events WHERE session_id=? ORDER BY seq').all('s1').map((r) => r.seq)
    assert.deepEqual(raw, [5, 6, 7, 8], 'only the selected second round is stored')
    assert.equal(t.hub.catalog.archiveState('s1').last_saved_seq, 8, 'old high-water progress still reaches the end')
    const risk = await t.manager.riskFor('s1')
    assert.equal(risk.label, 'A')
    assert.equal(risk.level, 'uncertain'); assert.equal(risk.code, 'PARTIAL_ARCHIVE'); assert.equal(risk.requires_ack, true)
    assert.deepEqual([risk.coverage.verified_turns, risk.coverage.total_turns], [1, 2])
    assert.match(risk.reason, /仅 1\/2 轮|第 1 轮/)
    const preview = await t.manager.batchPreview(['s1'])
    assert.deepEqual(preview.safe_ids, []); assert.deepEqual(preview.blocked_ids, ['s1'])
    const refused = await t.manager.delete('s1', { acknowledged: false })
    assert.equal(refused.requires_acknowledgement, true); assert.equal(refused.deleted, false)
    // Closing the hole establishes a proof for every native turn, including tools and turn boundaries.
    await t.save('s1', [1])
    const safe = await t.manager.riskFor('s1')
    assert.equal(safe.level, 'safe'); assert.equal(safe.code, 'SAFE_ARCHIVED'); assert.equal(safe.requires_ack, false)
    assert.deepEqual([safe.coverage.verified_turns, safe.coverage.total_turns], [2, 2])
    assert.deepEqual((await t.manager.batchPreview(['s1'])).safe_ids, ['s1'])
  } finally { t.close() }
})

test('coverage proof: legacy A progress is downgraded, later native content is detected, and stored-row tampering is not trusted', async () => {
  const t = archiveFixture('coverage-legacy-tamper')
  try {
    await t.save('legacy', [1, 2])
    // Simulate a v2.4.x catalog: progress row exists, but no proof manifest did.
    t.hub.catalog.db.prepare('DELETE FROM archive_coverage WHERE session_id=?').run('legacy')
    let risk = await t.manager.riskFor('legacy')
    assert.equal(risk.label, 'A'); assert.equal(risk.ever_saved, true)
    assert.equal(risk.level, 'uncertain'); assert.equal(risk.code, 'PARTIAL_ARCHIVE'); assert.equal(risk.requires_ack, true)
    assert.match(risk.reason, /旧版保存进度/)
    assert.deepEqual((await t.manager.batchPreview(['legacy'])).safe_ids, [])

    let native = conversation()
    const live = archiveFixture('coverage-new-content', native)
    try {
      await live.save('s2', [1, 2])
      assert.equal((await live.manager.riskFor('s2')).level, 'safe')
      native.push({ type: 'turn/start', seq: 9, time: 9, data: { turn: 3 } }, u(10, '第三轮新增内容。'), a(11, 3, '已收到。'), end(12, 3))
      risk = await live.manager.riskFor('s2')
      assert.equal(risk.level, 'new_content'); assert.equal(risk.code, 'NEW_CONTENT_AFTER_SAVE'); assert.equal(risk.requires_ack, true)
      assert.match(risk.reason, /新增或变化内容/)
      assert.deepEqual((await live.manager.batchPreview(['s2'])).safe_ids, [])
    } finally { live.close() }

    const tampered = t.hub.store(t.db.id)
    const changed = tampered.db.prepare("UPDATE raw_events SET raw_json=REPLACE(raw_json,'今天多云','今天暴雨') WHERE session_id='legacy' AND seq=7").run()
    assert.equal(changed.changes, 1)
    risk = await t.manager.riskFor('legacy')
    // Even if progress-only manifests are restored, a modified stored event cannot pass proof verification.
    t.hub.catalog.db.prepare(`INSERT INTO archive_coverage(session_id,database_id,turn_no,start_seq,end_seq,event_count,digest,origin,verified_at)
      SELECT 'legacy', ?, 1, 1, 4, 4, '${'0'.repeat(64)}', 'manual', 1`).run(t.db.id)
    // Rebuild a genuine proof for both turns in a separate intact DB, then tamper only its content rows.
    const intact = archiveFixture('coverage-tamper-real')
    try {
      await intact.save('s3', [1, 2])
      assert.equal((await intact.manager.riskFor('s3')).level, 'safe')
      intact.hub.store(intact.db.id).db.prepare("UPDATE raw_events SET raw_json=REPLACE(raw_json,'今天多云','今天暴雨') WHERE session_id='s3' AND seq=7").run()
      const bad = await intact.manager.riskFor('s3')
      assert.equal(bad.level, 'uncertain'); assert.equal(bad.code, 'ARCHIVE_UNVERIFIED'); assert.equal(bad.requires_ack, true)
      assert.ok(bad.coverage.tampered_rows >= 1)
      assert.deepEqual((await intact.manager.batchPreview(['s3'])).safe_ids, [])
    } finally { intact.close() }
  } finally { t.close() }
})

test('coverage proof: automatic archive enabled mid-conversation cannot cover or silently delete unarchived history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-coverage-auto-'))
  const hub = new LedgerHub({ home: dir })
  try {
    const db = hub.createDatabase({ name: '自动归档目标' })
    const events = conversation()
    hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: db.id, ai_enabled: true, allowed_db_ids: [db.id], effective_from_seq: 5 })
    for (const e of events) hub.onLiveEvent('s1', {}, e)
    const manager = new ConversationManager({ ctx: { get(name) { if (name === 'sessionQuery') return { readSession: async () => ({ events }) }; return undefined } }, hub })
    const risk = await manager.riskFor('s1')
    assert.equal(risk.label, 'A'); assert.equal(risk.coverage.verified_turns, 1); assert.equal(risk.coverage.total_turns, 2)
    assert.equal(risk.level, 'uncertain'); assert.equal(risk.code, 'PARTIAL_ARCHIVE')
    assert.deepEqual((await manager.batchPreview(['s1'])).safe_ids, [])
  } finally { hub.close(); rmSync(dir, { recursive: true, force: true }) }
})

const entries = (prefix, n) => Array.from({ length: n }, (_, i) => ({ draftId: `${prefix}:${i}`, kind: 'fact', title: `${prefix} 标题 ${i}`, content: `${prefix} 正文 ${i}` }))
const draft = (turnNo, list) => ({ turnNo, entries: list })

test('dedup normalization accepts only explicit boolean decisions and marks omissions, wrong types and duplicates unresolved', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const got = normalizeDedup({ decisions: [
    { draft_id: 'a', keep: true, reason: '新事实' },
    { draft_id: 'b', keep: 'false', reason: '错误类型' },
    { draft_id: 'c', keep: null, reason: '错误类型' },
    { draft_id: 'd', keep: 0, reason: '错误类型' },
    { draft_id: 'e', keep: 'true', reason: '错误类型' },
    { draft_id: 'f', keep: false, reason: '明确重复' },
    { draft_id: 'g', keep: true }, { draft_id: 'g', keep: 'true' },
  ] }, ids)
  assert.equal(got.get('a')?.keep, true)
  assert.equal(got.get('f')?.keep, false)
  for (const id of ['b', 'c', 'd', 'e', 'g']) assert.equal(got.has(id), false, `${id} is unresolved, never coerced`)
})

test('dedup packet includes every active knowledge entry and every draft untruncated, and refuses over-budget input without partial lists', () => {
  const existing = Array.from({ length: 500 }, (_, i) => ({ id: `E${i}`, kind: 'fact', title: `已有知识 ${i}`, content: `已有知识正文 ${i} ${'内容'.repeat(20)}` }))
  const drafts = Array.from({ length: 24 }, (_, i) => draft(i + 1, entries(`R${i}`, 12))) // 288 drafts, as in the review reproduction
  assert.throws(() => buildDedupInput(drafts, existing, { maxChars: 48000 }), (error) => {
    assert.equal(error.code, 'DEDUP_INPUT_OVER_BUDGET')
    assert.equal(error.details.existing_count, 500); assert.equal(error.details.draft_count, 288)
    assert.ok(error.details.chars > 48000)
    return true
  })
  const all = buildDedupInput(drafts, existing, { maxChars: 10_000_000 })
  for (const e of existing) assert.ok(all.includes(`[${e.id}] (${e.kind}) ${e.title} — ${e.content}`), `complete existing entry ${e.id}`)
  for (const e of drafts.flatMap((d) => d.entries)) assert.ok(all.includes(`[${e.draftId}]`), `complete draft entry ${e.draftId}`)
  assert.doesNotMatch(all, /未列出|未列出的草稿|请保守保留|预算已用完/)
  const long = '完整正文不应被截断'.repeat(1000)
  const one = draft(1, [{ draftId: 'long:0', kind: 'fact', title: '长正文', content: long }])
  assert.ok(buildDedupInput([one], [], { maxChars: 100_000 }).includes(long))
})

const card2 = {
  title: '两项待审内容', summary: '用于检查不完整查重决定。', core_conclusion: '两项草稿。', keywords: ['查重', '审核', '待审'],
  entries: [
    { kind: 'fact', title: '第一条新事实', content: '第一条独立事实正文。', confidence: 0.95 },
    { kind: 'fact', title: '第二条新事实', content: '第二条独立事实正文。', confidence: 0.95 },
  ],
}

function fakeModel(handler) {
  const calls = []
  const llm = {
    async *stream(options) {
      calls.push(options); const out = await handler(options)
      yield { type: 'text-delta', text: typeof out === 'string' ? out : JSON.stringify(out) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { get(name) { if (name === 'llm') return llm; if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-curator' }) }; return undefined } }
  return { calls, ctx }
}
function oneClickFixture(label, handler) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir }); const db = hub.createDatabase({ name: '查重测试库' })
  const fake = fakeModel(handler)
  const organizer = new LedgerOrganizer({ ctx: fake.ctx, hub, readSession: async () => ({ header: { title: '测试' }, events: conversation() }) })
  return { dir, hub, db, fake, organizer, close() { organizer.stop(); try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}

for (const [label, badDecision] of [['missing', null], ['string-false', { draft_id: null, keep: 'false', reason: '错误类型' }], ['null', { draft_id: null, keep: null, reason: '错误类型' }], ['zero', { draft_id: null, keep: 0, reason: '错误类型' }]]) {
  test(`one-click fails closed on ${label} decision: no false duplicates dropped and no unreviewed entry written`, async () => {
    const t = oneClickFixture(`dedup-${label}`, (options) => {
      if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '两项事实', reason: '待整理' }, { turn_no: 2, keep: false, title: '', reason: '寒暄' }] }
      if (options.system.includes('独立审核员')) {
        const text = options.messages[0].content[0].text; const ids = [...text.split('【本次待审核草稿】')[1].matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1])
        return { decisions: [{ draft_id: ids[0], keep: true, reason: '第一条确实新' }, ...(badDecision ? [{ ...badDecision, draft_id: ids[1] }] : [])] }
      }
      return card2
    })
    try {
      const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, autoApply: true })
      await t.organizer.runOnce()
      const got = t.hub.catalog.getCurationRun(run.id); const item = t.hub.catalog.listCurationItems(run.id).find((i) => i.turn_no === 1)
      assert.equal(got.status, 'awaiting_confirmation'); assert.match(got.error, /自动查重未自动放行/)
      assert.equal(item.status, 'awaiting_confirmation'); assert.equal(item.error, null)
      assert.match(item.reason, /AI 查重决定不完整：1\/2 条/)
      const op = t.hub.catalog.getOperationRaw(item.operation_id)
      assert.equal(op.status, 'pending'); assert.equal(op.payload.entries.length, 2, 'neither the explicit-true nor the unresolved entry was auto-applied or dropped')
      const store = t.hub.store(t.db.id)
      assert.equal(store.listAllActiveRoundEntries().length, 0); assert.equal(store.listRounds({ sessionId: 's1' }).find((r) => r.turn_no === 1).annotated, false)
      assert.equal(t.hub.catalog.listBackups({ databaseId: t.db.id }).length, 0)
    } finally { t.close() }
  })
}

test('one-click over-budget audit never calls the reviewer and holds every generated draft intact for manual review', async () => {
  const hugeEntries = Array.from({ length: 7 }, (_, i) => ({ kind: 'fact', title: `大条目 ${i}`, content: `大条目正文${i}：` + '完整内容'.repeat(2000), confidence: 0.9 }))
  const hugeCard = { ...card2, entries: hugeEntries }
  const t = oneClickFixture('dedup-budget', (options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '大草稿', reason: '待整理' }, { turn_no: 2, keep: false, title: '', reason: '寒暄' }] }
    if (options.system.includes('独立审核员')) throw new Error('超出预算时不应调用审核模型')
    return hugeCard
  })
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, autoApply: true })
    await t.organizer.runOnce()
    const got = t.hub.catalog.getCurationRun(run.id); const item = t.hub.catalog.listCurationItems(run.id).find((i) => i.turn_no === 1)
    assert.equal(t.fake.calls.filter((c) => c.system.includes('独立审核员')).length, 0)
    assert.equal(got.status, 'awaiting_confirmation'); assert.match(got.error, /超过本次自动审核上限/)
    assert.equal(item.status, 'awaiting_confirmation'); assert.match(item.reason, /超出自动查重输入预算/)
    const op = t.hub.catalog.getOperationRaw(item.operation_id)
    assert.equal(op.status, 'pending'); assert.equal(op.payload.entries.length, 7)
    assert.equal(t.hub.store(t.db.id).listAllActiveRoundEntries().length, 0)
    assert.equal(t.hub.catalog.listBackups({ databaseId: t.db.id }).length, 0)
  } finally { t.close() }
})

test('an auto audit held for incomplete decisions can retry only the review and then apply the explicit complete result', async () => {
  let audits = 0
  const t = oneClickFixture('dedup-retry-held', (options) => {
    if (options.system.includes('知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '两项事实', reason: '待整理' }, { turn_no: 2, keep: false, title: '', reason: '寒暄' }] }
    if (options.system.includes('独立审核员')) {
      audits++
      const ids = [...options.messages[0].content[0].text.split('【本次待审核草稿】')[1].matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1])
      return { decisions: audits === 1 ? [{ draft_id: ids[0], keep: true, reason: '明确保留' }] : [{ draft_id: ids[0], keep: true, reason: '明确保留' }, { draft_id: ids[1], keep: true, reason: '补全明确保留' }] }
    }
    return card2
  })
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, autoApply: true })
    await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'awaiting_confirmation'); assert.equal(audits, 1)
    const retried = t.organizer.retryCuration(run.id)
    assert.equal(retried.status, 'organizing'); assert.equal(retried.review_started_at, null)
    await t.organizer.runOnce()
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'applied'); assert.equal(got.error, null); assert.equal(audits, 2)
    assert.equal(t.fake.calls.filter((c) => c.system.includes('本地对话整理器')).length, 1, 'draft generation is reused, not repeated')
    assert.equal(t.fake.calls.filter((c) => c.system.includes('知识筛选器')).length, 1, 'screening is not repeated')
    const store = t.hub.store(t.db.id)
    assert.deepEqual(store.listAllActiveRoundEntries().map((e) => e.title).sort(), ['第一条新事实', '第二条新事实'])
    assert.equal(t.hub.catalog.listBackups({ databaseId: t.db.id }).length, 1)
  } finally { t.close() }
})

test('portable knowledge DB export can be taken away, hash-verified, and restored as a new independent database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-portable-export-'))
  const hub = new LedgerHub({ home: dir })
  try {
    const db = hub.createDatabase({ name: '长期备份演练库' })
    const events = conversation()
    const saved = await hub.archiveRequest('s1', hub.createSaveRequest('s1', { databaseId: db.id, turns: [1, 2] }).id, async () => ({ header: {}, events }))
    hub.catalog.setPolicy('s1', { ai_enabled: true, allowed_db_ids: [db.id] })
    const proposed = hub.proposeOrganize('s1', { database_code: db.code, round_id: saved.rounds[0].id, ...card2 })
    assert.equal(hub.confirmOperation(proposed.operation.id).status, 'applied')
    const exported = hub.exportDatabase(db.id)
    const bytes = Buffer.from(exported.base64, 'base64')
    assert.equal(bytes.length, exported.bytes); assert.match(exported.filename, /\.sqlite3$/)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), exported.sha256); assert.equal(exported.sha256, createHash('sha256').update(bytes).digest('hex'))
    // A portable export is just the content DB. It stays usable even if the original is later changed or deleted.
    hub.store(db.id).upsertRoundEntries([{ round_id: saved.rounds[0].id, kind: 'fact', title: '导出后新增', content: '仅存在于正在使用的原库。', confidence: 0.9 }], 'agent')
    hub.catalog.removeDatabase(db.id)
    assert.throws(() => hub.importDatabase({ name: '被篡改', base64: exported.base64, sha256: '0'.repeat(64) }), (error) => error.code === 'EXPORT_CHECKSUM_MISMATCH')
    const before = hub.catalog.listDatabases().length
    assert.throws(() => hub.importDatabase({ name: '坏文件', base64: Buffer.from('not a database '.repeat(20)).toString('base64') }), (error) => error.code === 'BAD_PACKAGE')
    assert.equal(hub.catalog.listDatabases().length, before)
    const restored = hub.importDatabase({ name: '恢复演练副本', base64: exported.base64, sha256: exported.sha256 })
    assert.equal(restored.ok, true); assert.equal(restored.rounds, 2); assert.equal(restored.restored_sha256, exported.sha256); assert.notEqual(restored.database.id, db.id)
    const store = hub.store(restored.database.id)
    assert.deepEqual(store.listAllActiveRoundEntries().map((e) => e.title).sort(), ['第一条新事实', '第二条新事实'])
    assert.equal(store.readRound(saved.rounds[0].id, ['raw']).raw_events.length, 4)
    assert.equal(store.readRound(saved.rounds[1].id, ['raw']).raw_events.length, 4)
    assert.equal(hub.catalog.listDatabases().length, before + 1, 'restore registers one new independent library and overwrites nothing')
  } finally { hub.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('local-only privacy gate stops before sending transcript or knowledge to a non-local provider and permits a declared local route', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-privacy-gate-'))
  const hub = new LedgerHub({ home: dir }); const db = hub.createDatabase({ name: '隐私测试库' })
  let route = { provider: 'cloud-provider', model: 'cloud-model' }
  const llmCalls = []
  const ctx = { get(name) { if (name === 'llm') return { async *stream(options) { llmCalls.push(options); yield { type: 'text-delta', text: '{}' }; yield { type: 'finish', reason: { kind: 'stop' } } } }; if (name === 'agentDefaultModel') return { currentSelection: () => route }; return undefined } }
  const organizer = new LedgerOrganizer({ ctx, hub, readSession: async () => ({ header: {}, events: conversation() }) })
  try {
    let status = organizer.privacyStatus('s1')
    assert.equal(status.setting, 'configured'); assert.equal(status.provider, 'cloud-provider'); assert.equal(status.model, 'cloud-model'); assert.equal(status.local_provider, false); assert.equal(status.effective, true)
    assert.ok(status.categories.organization.some((x) => /推理块/.test(x))); assert.ok(status.categories.review.some((x) => /全部有效知识/.test(x)))
    organizer.setPrivacy('local-only'); status = organizer.privacyStatus('s1')
    assert.equal(status.local_only, true); assert.equal(status.effective, false); assert.match(status.reason, /不在仅本地允许/)
    assert.throws(() => organizer.setPrivacy('arbitrary'), (error) => error.code === 'INVALID_PRIVACY_MODE')
    const run = hub.catalog.createCurationRun({ sessionId: 's1', databaseId: db.id })
    await organizer.runOnce()
    assert.equal(llmCalls.length, 0, 'gate fires before any screening/organization call')
    const failed = hub.catalog.getCurationRun(run.id)
    assert.equal(failed.status, 'failed'); assert.match(failed.error, /仅本地推理已开启/)
    assert.equal(hub.store(db.id).listRounds({ sessionId: 's1' }).length, 2, 'only the local raw archive happened; no knowledge was inferred or sent')
    route = { provider: 'ollama', model: 'qwen-local' }; status = organizer.privacyStatus('s1')
    assert.equal(status.local_provider, true); assert.equal(status.effective, true)
  } finally { organizer.stop(); hub.close(); rmSync(dir, { recursive: true, force: true }) }
})
