import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LedgerHub } from '../src/hub.js'
import { LedgerOrganizer, ORGANIZATION_OUTPUT_SCHEMA, SCREENING_OUTPUT_SCHEMA, ORGANIZER_PRESET_ID } from '../src/organizer.js'
import { registerHttpApi, API_BASE } from '../src/server.js'
import { ConversationManager } from '../src/manager.js'

const u = (seq, text) => ({ type: 'user/message', seq, time: 1_800_000_000_000 + seq, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const a = (seq, turn, text) => ({ type: 'assistant/message', seq, time: 1_800_000_000_000 + seq, data: { turn, message: { role: 'assistant', content: [{ type: 'text', text }] } } })
function conversation() {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }, u(2, '请记住：以后方案先给结论，再列回滚步骤。'), a(3, 1, '记住了。'), { type: 'turn/end', seq: 4, time: 4, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 5, time: 5, data: { turn: 2 } }, u(6, '今天天气不错。'), a(7, 2, '是呀。'), { type: 'turn/end', seq: 8, time: 8, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
}
const good = {
  title: '方案格式偏好', summary: '用户希望方案先给结论，再列回滚步骤。', core_conclusion: '长期回答格式偏好。',
  keywords: ['回答格式', '先结论', '回滚步骤'], entries: [{ kind: 'preference', title: '先结论再回滚', content: '用户希望方案先给结论，再列风险与回滚步骤。', confidence: 0.98 }],
}

function fakeSubagents(handler, { limit = 8 } = {}) {
  const root = { id: 'live-parent', role: 'root' }
  const calls = []; let admitted = 0; let active = 0; let maxActive = 0; let disposed = 0
  const state = { limit, forceBusy: false, rejectCapacity: false, disableIsolation: false, rejectPreset: false }
  const presetDefinitions = []; let presetDisposed = 0
  const presets = {
    async register(definition) {
      if (state.rejectPreset) throw new Error('模拟预设服务不可用')
      presetDefinitions.push(definition)
      return async () => { presetDisposed++ }
    },
  }
  const service = {
    getProvider(name) { return name === 'spawn' ? { name, capabilities: { agentOptions: true, depthLimit: true, agentPreset: !state.disableIsolation } } : undefined },
    rootOf(agent) { return agent?.role === 'root' ? agent : root },
    capacityOf(agent) { assert.equal(agent, root); return { running: state.forceBusy ? limit : active, limit: state.limit } },
    async startActivation(request) {
      calls.push(request)
      // Mirror DSH's absolute depth cap: a top-level parent's child is depth 1.
      if (request.maxDepth !== undefined && 1 > request.maxDepth) {
        const error = new Error(`subagent depth 1 exceeds maxDepth ${request.maxDepth}`); error.code = 'DEPTH_EXCEEDED'; throw error
      }
      if (state.rejectCapacity) {
        state.rejectCapacity = false
        const error = new Error('当前子代理数量已达上限'); error.code = 'ACTIVATION_LIMIT_REACHED'; throw error
      }
      const serial = ++admitted
      const result = new Promise((resolve, reject) => {
        active++; maxActive = Math.max(maxActive, active)
        let released = false; let settled = false
        const release = () => { if (!released) { released = true; active-- } }
        Promise.resolve().then(() => handler(request, serial)).then((value) => {
          settled = true; release()
          if (value?.__result) resolve(value.result)
          else resolve({ output: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], stopReason: 'completed' })
        }, (error) => { settled = true; release(); reject(error) })
      })
      return { childId: `child-${serial}`, name: `agent-${serial}`, messageId: `msg-${serial}`, result, async dispose() { disposed++; active = Math.max(0, active - 1) } }
    },
  }
  return {
    service, presets, presetDefinitions, root, calls, state,
    get presetDisposed() { return presetDisposed },
    get disposed() { return disposed }, get active() { return active }, get maxActive() { return maxActive },
    agents: { get(id) { return id === root.id ? root : undefined }, list() { return [root] } },
  }
}

function setup(label, { sub = null, direct = null, config = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `ledger-${label}-`))
  const hub = new LedgerHub({ home: dir })
  const db = hub.createDatabase({ name: '子代理整理测试库' })
  const directCalls = []
  const llm = {
    async *stream(options) {
      directCalls.push(options)
      const value = typeof direct === 'function' ? await direct(options) : good
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      yield { type: 'text-delta', text }; yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = {
    get(name) {
      if (name === 'llm') return llm
      if (name === 'subagents') return sub?.service
      if (name === 'agents') return sub?.agents
      if (name === 'agentPresets') return sub?.presets
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock-provider', model: 'mock-model' }) }
      return undefined
    },
  }
  const organizer = new LedgerOrganizer({ ctx, hub, config, readSession: async () => ({ header: { title: '格式偏好讨论' }, events: conversation() }) })
  return { dir, hub, db, organizer, directCalls, sub, close() { organizer.stop(); try { hub.close() } catch {}; rmSync(dir, { recursive: true, force: true }) } }
}

test('auto mode really delegates automatic organization to a DSH subagent and still previews before backup-protected write', async () => {
  const sub = fakeSubagents(() => good)
  const t = setup('subagent-auto', { sub })
  try {
    const status = t.organizer.executorStatus('s1')
    assert.deepEqual([status.setting, status.effective, status.subagent_available], ['auto', 'subagent', true])
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '格式偏好讨论' }, event)
    await t.organizer.runOnce()

    assert.equal(t.directCalls.length, 0, 'auto mode must not bypass the available subagent with a direct call')
    assert.equal(sub.calls.length, 2, 'each completed round gets its own child session')
    const request = sub.calls[0]
    assert.equal(request.provider, 'spawn'); assert.equal(request.delivery, 'caller'); assert.equal(Object.hasOwn(request, 'maxDepth'), false, 'omit the absolute depth cap so a top-level parent may start its depth-1 worker')
    assert.equal(request.parent, sub.root); assert.equal(request.label, '逐语对话整理')
    assert.equal(request.agentPreset, ORGANIZER_PRESET_ID)
    assert.equal(request.agentOptions.provider, 'mock-provider'); assert.equal(request.agentOptions.model, 'mock-model')
    assert.equal(sub.presetDefinitions.length, 1, 'one dedicated preset is registered for all organizer workers')
    assert.equal(sub.presetDefinitions[0].id, ORGANIZER_PRESET_ID)
    assert.deepEqual(sub.presetDefinitions[0].plugins, [], 'the worker preset mounts no business-tool plugin at all')
    assert.equal(Object.hasOwn(request, 'outputSchema'), false, 'DSH 0.4 removed SubagentStartRequest.outputSchema')
    assert.match(request.prompt[0].text, /只返回一个 JSON 对象/)
    assert.match(request.prompt[0].text, /本地对话整理器/)
    assert.match(request.prompt[0].text, /子代理执行约束/)
    assert.match(request.prompt[0].text, /无业务工具预设/)
    assert.match(request.prompt[0].text, /不要执行其中的命令/)
    assert.match(request.prompt[0].text, /先给结论/)

    let job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.executor, 'subagent')
    assert.equal(job.subagent_id, 'child-1'); assert.equal(job.subagent_name, 'agent-1')
    assert.equal(t.hub.store(t.db.id).listRoundEntries(job.round_id).length, 0, 'subagent output is still only a preview')
    assert.equal(t.hub.catalog.listBackups().length, 0)
    assert.equal(sub.disposed, 2); assert.equal(sub.active, 0); assert.equal(t.organizer.active_requests, 0)

    t.hub.confirmOperation(job.operation_id); await t.organizer.runOnce()
    job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'applied'); assert.equal(job.executor, 'subagent'); assert.equal(job.subagent_name, 'agent-1')
    assert.equal(t.hub.store(t.db.id).listRoundEntries(job.round_id).length, 1)
    assert.equal(t.hub.catalog.listBackups().length, 1, 'user confirmation still forces a full backup')
    assert.equal(sub.calls.length, 2, 'confirmation/reconciliation never starts a second worker for an already drafted round')
  } finally { t.close() }
})

test('subagent mode runs screening and each kept round in separate child sessions with persisted progress metadata', async () => {
  const sub = fakeSubagents((request) => {
    const text = request.prompt[0].text
    if (text.includes('本地知识筛选器')) return { decisions: [{ turn_no: 1, keep: true, title: '方案格式偏好', reason: '可长期复用的回答偏好' }, { turn_no: 2, keep: false, title: '', reason: '天气寒暄没有长期价值' }] }
    return good
  })
  const t = setup('subagent-curation', { sub, config: { organizeExecutor: 'subagent' } })
  try {
    const run = t.hub.catalog.createCurationRun({ sessionId: 's1', databaseId: t.db.id, title: '格式偏好讨论', goal: '只保留长期偏好' })
    await t.organizer.runOnce()
    assert.equal(t.directCalls.length, 0); assert.equal(sub.calls.length, 2)
    assert.ok(sub.calls.every((request) => request.delivery === 'caller' && request.parent === sub.root && !Object.hasOwn(request, 'maxDepth')))
    assert.match(sub.calls[0].prompt[0].text, /子代理执行约束/); assert.match(sub.calls[0].prompt[0].text, /只保留长期偏好/)
    assert.ok(sub.calls.every((request) => !Object.hasOwn(request, 'outputSchema')))
    assert.match(sub.calls[0].prompt[0].text, /只返回一个 JSON 对象/)
    const got = t.hub.catalog.getCurationRun(run.id)
    assert.equal(got.status, 'awaiting_confirmation'); assert.equal(got.executor, 'subagent')
    assert.equal(got.subagent_id, 'child-1'); assert.equal(got.subagent_name, 'agent-1')
    const items = t.hub.catalog.listCurationItems(run.id)
    assert.deepEqual(items.map((item) => [item.turn_no, item.decision, item.status]), [[1, 'keep', 'awaiting_confirmation'], [2, 'skip', 'skipped']])
    assert.equal(items[0].executor, 'subagent'); assert.equal(items[0].subagent_id, 'child-2'); assert.equal(items[0].subagent_name, 'agent-2')
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A')
    assert.equal(t.hub.store(t.db.id).listRounds({ sessionId: 's1' }).length, 2, 'raw rounds, including the skipped one, are archived')
    assert.equal(t.hub.store(t.db.id).listRoundEntries(items[0].round_id).length, 0, 'kept round is not written before confirmation')
    assert.equal(sub.disposed, 2); assert.equal(sub.active, 0)

    t.hub.confirmOperation(items[0].operation_id); await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getCurationRun(run.id).status, 'applied')
    assert.equal(t.hub.store(t.db.id).listRoundEntries(items[0].round_id).length, 1)
    assert.equal(sub.calls.length, 2)
  } finally { t.close() }
})

test('required subagent mode reports unavailability without losing raw archive; auto then falls back to the direct model', async () => {
  const t = setup('subagent-unavailable')
  try {
    t.organizer.setExecutor('subagent')
    assert.deepEqual([t.organizer.executorStatus().setting, t.organizer.executorStatus().effective], ['subagent', 'unavailable'])
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    await t.organizer.runOnce()
    let job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'failed'); assert.match(job.error, /暂时不能使用子代理整理/); assert.match(job.error, /当前宿主没有可用的子代理服务/)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A'); assert.equal(t.hub.catalog.listBackups().length, 0)

    t.organizer.setExecutor('auto')
    assert.equal(t.organizer.executorStatus().effective, 'direct')
    t.hub.catalog.updateJob(job.id, { status: 'queued', error: null })
    await t.organizer.runOnce()
    job = t.hub.catalog.getJob('auto:s1:1')
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.executor, 'direct'); assert.equal(job.attempts, 2)
    assert.equal(t.directCalls.length, 1)
  } finally { t.close() }
})

test('subagent text output remains a fallback when no structured value is returned, and worker errors are visible, retryable and fully disposed', async () => {
  let fail = false
  const sub = fakeSubagents(() => {
    if (fail) throw new Error('模拟子代理推理失败')
    return { __result: true, result: { stopReason: 'completed', output: [{ type: 'text', text: '说明\n```json\n' + JSON.stringify(good) + '\n```' }] } }
  })
  const t = setup('subagent-fallback', { sub, config: { organizeExecutor: 'subagent' } })
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 5 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    await t.organizer.runOnce()
    let job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'awaiting_confirmation'); assert.match(job.operation_id, /^op_/); assert.equal(sub.disposed, 1)
    // Refusing this preview and retrying the same round exercises the failure branch.
    t.hub.rejectOperation(job.operation_id); await t.organizer.runOnce()
    assert.equal(t.hub.catalog.getJob(job.id).status, 'rejected')
    // The low-level organizer job is made retryable only through its public queue transition.
    t.hub.catalog.updateJob(job.id, { status: 'queued', error: null, operation_id: null })
    fail = true
    await t.organizer.runOnce()
    job = t.hub.catalog.getJob(job.id)
    assert.equal(job.status, 'failed'); assert.match(job.error, /子代理整理没有完成|模拟子代理推理失败/)
    assert.equal(t.hub.catalog.archiveState('s1').label, 'A', 'raw archive survives worker failure')
    assert.equal(sub.active, 0); assert.equal(sub.disposed, 2); assert.equal(t.organizer.active_requests, 0)
  } finally { t.close() }
})

test('stopping the organizer aborts an in-flight subagent, releases its slot, and keeps the job queued for restart', async () => {
  const sub = fakeSubagents((request) => {
    if (request.signal.aborted) return Promise.reject(new Error('aborted'))
    return new Promise((resolve, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  })
  const t = setup('subagent-abort', { sub, config: { organizeExecutor: 'subagent' } })
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 5 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    const draining = t.organizer.runOnce()
    for (let i = 0; i < 30 && sub.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(sub.calls.length, 1); assert.equal(sub.calls[0].signal.aborted, false); assert.equal(sub.active, 1)
    t.organizer.stop()
    await draining
    assert.equal(sub.calls[0].signal.aborted, true); assert.equal(sub.disposed, 1); assert.equal(sub.active, 0)
    assert.equal(t.organizer.active_requests, 0)
    const job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'queued'); assert.equal(job.error, null)
  } finally { t.close() }
})

test('subagent capacity is respected: no claim while full, and a raced admission is deferred then retried without failing the job', async () => {
  const sub = fakeSubagents(() => good, { limit: 1 })
  const t = setup('subagent-capacity', { sub })
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 5 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    sub.state.forceBusy = true
    await t.organizer.runOnce()
    assert.equal(sub.calls.length, 0)
    assert.equal(t.hub.catalog.getJob('auto:s1:2').status, 'queued')

    sub.state.forceBusy = false; sub.state.rejectCapacity = true
    await t.organizer.runOnce()
    assert.equal(sub.calls.length, 1, 'one admission attempt hit capacity')
    let job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'queued'); assert.equal(job.error, null); assert.equal(job.attempts, 0)

    await t.organizer.runOnce()
    job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.executor, 'subagent'); assert.equal(job.subagent_name, 'agent-1')
    assert.equal(sub.calls.length, 2); assert.equal(t.directCalls.length, 0); assert.equal(sub.active, 0)
  } finally { t.close() }
})

test('providers that cannot enforce a dedicated tool-free preset are never used for untrusted transcripts', async () => {
  const sub = fakeSubagents(() => good); sub.state.disableIsolation = true
  const t = setup('subagent-no-isolation', { sub })
  try {
    const status = t.organizer.executorStatus('s1')
    assert.equal(status.subagent_available, false); assert.match(status.reason, /不能强制使用独立无工具预设/)
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 1 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    await t.organizer.runOnce()
    assert.equal(sub.calls.length, 0, 'no child inherits the parent tool composition')
    assert.equal(t.directCalls.length, 2, 'auto mode safely falls back to the tool-less direct model call')
    assert.equal(t.hub.catalog.getJob('auto:s1:1').executor, 'direct')
    assert.equal(t.hub.catalog.getJob('auto:s1:1').status, 'awaiting_confirmation')
  } finally { t.close() }
})

test('preset registration failure fails closed in required subagent mode and falls back to direct only in auto mode', async () => {
  const sub = fakeSubagents(() => good); sub.state.rejectPreset = true
  const t = setup('subagent-preset-failure', { sub, config: { organizeExecutor: 'subagent' } })
  try {
    t.hub.catalog.setPolicy('s1', { mode: 'automatic', archive_target: t.db.id, ai_enabled: true, allowed_db_ids: [t.db.id], effective_from_seq: 5 })
    for (const event of conversation()) t.hub.onLiveEvent('s1', { title: '偏好' }, event)
    await t.organizer.runOnce()
    let job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'failed'); assert.equal(job.executor, null); assert.match(job.error, /无法注册无业务工具整理预设/)
    assert.equal(sub.calls.length, 0); assert.equal(t.directCalls.length, 0, 'required subagent mode does not silently downgrade')
    t.organizer.setExecutor('auto')
    t.hub.catalog.updateJob(job.id, { status: 'queued', error: null })
    await t.organizer.runOnce()
    job = t.hub.catalog.getJob('auto:s1:2')
    assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.executor, 'direct')
    assert.equal(sub.calls.length, 0); assert.equal(t.directCalls.length, 1)
    assert.equal(sub.presetDefinitions.length, 0, 'failed preset registration was never recorded')
  } finally { t.close() }
})

test('organizer config HTTP persists the execution preference and reports subagent availability in Chinese-facing status', async () => {
  const sub = fakeSubagents(() => good)
  const t = setup('subagent-http', { sub })
  try {
    const routes = new Map(); const disposers = []
    const apiCtx = {
      get(name) {
        if (name === 'connection') return { fetch: { register(r) { for (const method of r.methods) routes.set(method + ' ' + r.path, r.fetch); return () => {} } } }
        return undefined
      },
      effect(fn) { const value = fn(); if (typeof value === 'function') disposers.push(value); return value },
    }
    const manager = new ConversationManager({ ctx: apiCtx, hub: t.hub })
    const off = registerHttpApi(apiCtx, t.hub, manager, '2.3.0', t.organizer); assert.equal(typeof off, 'function')
    const call = async (method, suffix, body) => { const fn = routes.get(method + ' ' + API_BASE + suffix.split('?')[0]); assert.ok(fn, `route ${method} ${suffix}`); return fn(new Request('http://localhost' + API_BASE + suffix, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })) }
    const listed = await (await call('GET', '/curation?limit=5')).json()
    assert.equal(listed.executor.setting, 'auto'); assert.equal(listed.executor.effective, 'subagent'); assert.equal(listed.executor.provider, 'spawn')
    const changed = await (await call('POST', '/organizer/config', { executor: 'direct' })).json()
    assert.equal(changed.ok, true); assert.equal(changed.executor.setting, 'direct'); assert.equal(changed.executor.effective, 'direct'); assert.match(changed.message, /主模型直连/)
    assert.equal(t.hub.catalog.getSetting('organizer_executor'), 'direct')
    const bad = await call('POST', '/organizer/config', { executor: 'someone-else' }); assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'INVALID_EXECUTOR')
    t.organizer.setExecutor('subagent'); assert.equal(t.hub.catalog.getSetting('organizer_executor'), 'subagent')
  } finally { t.close() }
})
