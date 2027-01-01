import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, access, realpath } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import zlib from 'node:zlib'
import { ConversationManager } from '../src/manager.js'
import { readSessionTitle } from '../vendor/dsh-chat-prune-upstream/lib/index.js'

/**
 * A small public-interface persistence double. It deliberately does NOT mock
 * upstream maintenance: real gzip packaging, filesystem snapshots, read/write
 * ownership checks, queueing, restore, import and automatic policy all run.
 */
async function fixture(t, id = 'session-fixture-001') {
  const root = await mkdtemp(join(tmpdir(), 'dlx-maintenance-'))
  const home = join(root, 'dsh-home'); const dir = join(home, 'sessions', 'ws', id)
  await mkdir(dir, { recursive: true })
  const events = Array.from({ length: 900 }, (_, i) => ({ type: i % 2 ? 'assistant/message' : 'user/message', seq: i, time: 1700000000000 + i, data: { text: `对话内容 ${i} ${'可压缩资料 '.repeat(18)}` } }))
  const log = join(dir, 'session.v1.jsonl')
  const content = Buffer.from(events.map((event) => JSON.stringify(event)).join('\n') + '\n')
  await writeFile(log, content); const old = new Date(Date.now() - 3 * 86400000); await import('node:fs/promises').then((fs) => fs.utimes(log, old, old))
  const readers = new Map([[id, events]])
  const registry = { workspaces: [], pinnedSessionIds: [], archivedSessionIds: [], attached: [], archived: [],
    list() { return this.workspaces },
    async create(path, title) { const ws = { id: `ws-${this.workspaces.length + 1}`, title, record: { sessionIds: [] }, attachSession: async (sid) => { this.attached.push(sid); ws.record.sessionIds.push(sid) } }; this.workspaces.push(ws); return ws },
    async archiveSession(sid) { this.archived.push(sid) }, async pinSession() {}, async unpinSession() {}, async unarchiveSession() {} }
  const originalOpen = async (sid, mode) => ({
    header: { id: sid, title: '可压缩测试对话' }, inheritedEventCount: 0,
    async read() { return { events: readers.get(sid) || [] } }, async close() {},
  })
  const persistence = {
    open: originalOpen,
    async list() { return [] }, async stat(sid) { return { header: { id: sid }, revision: 'original' } },
    locate(header) { return { kind: 'jsonl', path: join(home, 'sessions', 'imported-ws', header.id, 'session.v1.jsonl') } },
    async create(header, { inheritedEventCount } = {}) {
      const captured = []; const path = join(home, 'sessions', 'imported-ws', header.id, 'session.v1.jsonl')
      return { append: async (items) => { captured.push(...items) }, flush: async () => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, captured.map((e) => JSON.stringify(e)).join('\n') + '\n'); readers.set(header.id, captured) }, close: async () => {} }
    },
  }
  const ctx = { profileContext: { home }, get(name) { return name === 'sessionPersistence' ? persistence : name === 'workspaceRegistry' ? registry : undefined }, logger: { warn() {} }, on() { return () => {} }, inject() {} }
  const manager = new ConversationManager({ ctx, hub: {} }); manager.startRuntime()
  t.after(async () => { manager.stop(); await rm(root, { recursive: true, force: true }) })
  return { root, home, dir, id, log, content, events, registry, manager, readers, ctx }
}

test('vendored maintenance: settings, manual/automatic compress, decompress, package export/import', async (t) => {
  const a = await fixture(t)
  await assert.rejects(() => a.manager.saveCompressionSettings(1.5), /整数/)
  assert.deepEqual(await a.manager.saveCompressionSettings(1), { ok: true, afterDays: 1 })
  const initial = await a.manager.maintenanceOverview()
  assert.equal(initial.compression.afterDays, 1); assert.equal(initial.local.length, 1); assert.equal(initial.local[0].compressed, false)
  assert.equal(initial.restart.supported, false)
  const manual = await a.manager.conversationAction(a.id, 'compress')
  assert.equal(manual.ok, true); assert.ok(manual.savedBytes > 0, 'real archive should save space')
  await assert.rejects(() => access(a.log)); await access(join(a.dir, '.dsh-conversation.gz'))
  let overview = await a.manager.maintenanceOverview()
  assert.equal(overview.local[0].compressed, true)
  // Export while compressed must carry logical events so another installation can migrate them.
  const pack = await a.manager.exportConversations([a.id])
  assert.ok(pack.bytes > 0); assert.equal(pack.filename, 'dsh-conversations.dsh-chat.gz')
  assert.ok(Buffer.from(pack.archive, 'base64').subarray(0, 2).equals(Buffer.from([0x1f, 0x8b])))
  const restored = await a.manager.conversationAction(a.id, 'decompress')
  assert.equal(restored.ok, true)
  assert.ok((await readFile(a.log)).equals(a.content)); await assert.rejects(() => access(join(a.dir, '.dsh-conversation.gz')))
  // Accessing/decompressing touches the access marker, so this just-restored
  // conversation is fresh and must not be recompressed immediately.
  assert.equal((await a.manager.runCompression()).compressed, 0)
  // Automatic selection uses persisted age on an untouched old record, while
  // a fresh record is skipped even when automatic compression is enabled.
  const old = await fixture(t, 'session-old-auto-003'); await old.manager.saveCompressionSettings(1)
  const automatic = await old.manager.runCompression()
  assert.equal(automatic.compressed, 1, JSON.stringify(automatic)); assert.deepEqual(automatic.errors, [])
  assert.equal((await old.manager.maintenanceOverview()).local[0].compressed, true)
  const b = await fixture(t, 'session-fresh-002'); await b.manager.saveCompressionSettings(30)
  assert.equal((await b.manager.runCompression()).compressed, 0)
  await assert.rejects(() => a.manager.conversationAction(a.id, 'run-arbitrary'), /compress \/ decompress/)
  await assert.rejects(() => a.manager.importConversations('not base64!'), /Base64|有效/)
  // Cross-install import of the real exported package.
  const target = { root: await mkdtemp(join(tmpdir(), 'dlx-import-')) }
  t.after(() => rm(target.root, { recursive: true, force: true }))
  const registry = { workspaces: [], pinnedSessionIds: [], archivedSessionIds: [], async create(path, title) { const ws = { id: 'ws-import', title, record: { sessionIds: [] }, attachSession: async (sid) => { ws.record.sessionIds.push(sid) } }; this.workspaces.push(ws); return ws }, list() { return this.workspaces }, async archiveSession() {}, async pinSession() {}, async unpinSession() {}, async unarchiveSession() {} }
  const readers = new Map()
  const originalOpen = async (sid) => ({ header: { id: sid }, inheritedEventCount: 0, read: async () => ({ events: readers.get(sid) || [] }), close: async () => {} })
  const targetHome = join(target.root, 'dsh-home')
  const persistence = { open: originalOpen, list: async () => [], locate: (header) => ({ kind: 'jsonl', path: join(targetHome, 'sessions', 'imported-ws', header.id, 'session.v1.jsonl') }), create: async (header) => { const captured = []; const path = join(targetHome, 'sessions', 'imported-ws', header.id, 'session.v1.jsonl'); return { append: async (items) => { captured.push(...items) }, flush: async () => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, captured.map((e) => JSON.stringify(e)).join('\n') + '\n'); readers.set(header.id, captured) }, close: async () => {} } } }
  const targetCtx = { profileContext: { home: targetHome }, get(name) { return name === 'sessionPersistence' ? persistence : name === 'workspaceRegistry' ? registry : undefined }, logger: { warn() {} }, inject() {} }
  const importer = new ConversationManager({ ctx: targetCtx, hub: {} }); importer.startRuntime(); t.after(() => importer.stop())
  const imported = await importer.importConversations(pack.archive)
  assert.deepEqual(imported.imported, [a.id]); assert.deepEqual(registry.workspaces[0].record.sessionIds, [a.id])
  assert.deepEqual(readers.get(a.id), a.events)
  await assert.rejects(() => importer.importConversations(pack.archive), /已存在/)
})

test('vendored maintenance: absent local source is not silently accepted; removal never deletes data', async (t) => {
  const a = await fixture(t)
  await assert.rejects(() => a.manager.addSource({ home: join(a.root, 'missing'), name: 'missing' }), /不存在|无法读取/)
  const other = join(a.root, 'other-dsh'); await mkdir(join(other, 'sessions'), { recursive: true }); await writeFile(join(other, 'sentinel.txt'), 'keep')
  const source = await a.manager.addSource({ home: other, name: '历史档案' })
  assert.equal(source.connected, false); assert.equal(source.home, await realpath(other))
  const overview = await a.manager.maintenanceOverview()
  assert.ok(overview.remote.sources.some((s) => s.id === source.id && s.name === '历史档案'))
  await a.manager.removeSource(source.id)
  assert.equal((await a.manager.maintenanceOverview()).remote.sources.length, 0)
  assert.equal(await readFile(join(other, 'sentinel.txt'), 'utf8'), 'keep'); await stat(join(other, 'sessions'))
})

test('guarded delete returns a normal acknowledgement receipt and never silently removes unsaved data', async (t) => {
  const a = await fixture(t, 'session-unsaved-004')
  a.manager.hub = { catalog: { archiveState: () => ({ label: 'B', ever_saved: false, failed: 0, pending: 0, last_saved_at: null, last_saved_seq: null }) } }
  const preview = await a.manager.batchPreview([a.id])
  assert.deepEqual(preview.safe_ids, [])
  assert.deepEqual(preview.blocked_ids, [a.id])
  assert.equal(preview.items[0].risk.code, 'NEVER_ARCHIVED')
  const receipt = await a.manager.delete(a.id, { acknowledged: false, backup: true })
  // The HTTP client treats top-level ok:false as an error. A warning receipt is
  // therefore ok:true with requires_acknowledgement:true and deleted:false.
  assert.equal(receipt.ok, true)
  assert.equal(receipt.requires_acknowledgement, true)
  assert.equal(receipt.deleted, false)
  assert.equal(receipt.risk.label, 'B')
  assert.deepEqual(receipt.choices.map((c) => c.id), ['cancel', 'archive_first', 'delete_anyway'])
  await access(a.log)
  assert.equal((await a.manager.riskFor(a.id)).level, 'never')
  // Only the explicit acknowledgement branch reaches the vendored deletion,
  // which still makes its own backup before removing the native session.
  const deleted = await a.manager.delete(a.id, { acknowledged: true, backup: true })
  assert.equal(deleted.ok, true)
  assert.equal(deleted.deleted, true)
  assert.match(deleted.message, /原生会话已删除/)
  assert.ok(deleted.backupDir)
  await assert.rejects(() => access(a.log))
  await stat(deleted.backupDir)
})

test('guarded delete: an idle loaded conversation whose agent handle was never tracked is still released', async (t) => {
  const a = await fixture(t, 'session-idle-loaded-005')
  a.manager.hub = { catalog: { archiveState: () => ({ label: 'B', ever_saved: false, failed: 0, pending: 0, last_saved_at: null, last_saved_seq: null }) } }
  const live = new Map([[a.id, { id: a.id, status: 'idle' }]])
  const sessions = { get: (id) => (id === a.id ? { id: a.id } : undefined) }
  const released = []
  // What dsh-agent-loop registers on the caller's Cordis fiber when it starts
  // the agent. No AgentHandle was retained by the ledger for this agent (it
  // predates tracking, e.g. plugin reload).
  const lifecycle = async () => { released.push(a.id); live.delete(a.id) }
  lifecycle[Symbol.for('cordis.effect')] = { label: `agentLoop.lifecycle(${a.id})`, children: [] }
  const callerFiber = { _disposables: new Set([lifecycle]) }
  const agents = {
    get: (id) => live.get(id),
    ctx: { fiber: { _disposables: new Set() }, registry: { _internal: new Map([['sessionController', { fibers: [callerFiber] }]]) } },
  }
  const originalGet = a.ctx.get.bind(a.ctx)
  a.ctx.get = (name) => name === 'agents' ? agents : name === 'sessions' ? sessions : originalGet(name)

  const deleted = await a.manager.delete(a.id, { acknowledged: true, backup: true })
  assert.equal(deleted.deleted, true)
  assert.deepEqual(released, [a.id])
  await assert.rejects(() => access(a.log))
})

test('vendored title scan reads compressed logs without blocking on synchronous zstd', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dlx-title-zstd-'))
  const dir = join(root, 'session-title-test')
  await mkdir(dir, { recursive: true })
  const frames = [
    zlib.zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'user/message', seq: 1, data: { text: '第一帧' } })}\n`)),
    zlib.zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'session/title', seq: 2, data: { title: '异步解压标题' } })}\n`)),
  ]
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))

  const original = zlib.zstdDecompressSync
  zlib.zstdDecompressSync = () => { throw new Error('title scan called synchronous zstd') }
  syncBuiltinESMExports()
  try {
    assert.equal(await readSessionTitle(dir), '异步解压标题')
  } finally {
    zlib.zstdDecompressSync = original
    syncBuiltinESMExports()
    await rm(root, { recursive: true, force: true })
  }
})

test('guarded delete: a running loaded conversation is still refused', async (t) => {
  const a = await fixture(t, 'session-idle-loaded-006')
  a.manager.hub = { catalog: { archiveState: () => ({ label: 'B', ever_saved: false, failed: 0, pending: 0, last_saved_at: null, last_saved_seq: null }) } }
  const sessions = { get: (id) => (id === a.id ? { id: a.id } : undefined) }
  const agents = { get: (id) => (id === a.id ? { id: a.id, status: 'running' } : undefined) }
  const originalGet = a.ctx.get.bind(a.ctx)
  a.ctx.get = (name) => name === 'agents' ? agents : name === 'sessions' ? sessions : originalGet(name)
  await assert.rejects(() => a.manager.delete(a.id, { acknowledged: true, backup: true }), /正在运行或仍被宿主加载/)
  await access(a.log)
})
