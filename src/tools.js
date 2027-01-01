import { ENTRY_KINDS, ROUND_LAYERS } from './store.js'

function sessionIdFrom(exec) {
  return exec?.agent?.session?.id ?? exec?.session?.id ?? exec?.agent?.sessionId ?? null
}

function asText(value, maxChars = 24000) {
  let text
  try { text = JSON.stringify(value, null, 2) } catch { text = String(value) }
  if (text == null) text = String(value)
  const cap = Math.max(1024, Math.min(Number(maxChars) || 24000, 120000))
  if (text.length > cap) return `${text.slice(0, cap)}\n…[输出已截断：完整序列化共 ${text.length} 字符。请减少 layers、缩小 limit 或分页。]`
  return text
}

const OUTPUT = {
  schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  render(_args, value) { return [{ type: 'text', text: value && typeof value.text === 'string' ? value.text : String(value) }] },
}

function tool(name, description, parameters, handler, defaultMaxChars = 24000) {
  return {
    name, description,
    parameters: { type: 'object', properties: parameters, additionalProperties: false },
    host: 'independent', output: OUTPUT,
    async execute(args = {}, exec) {
      try {
        if (!args || typeof args !== 'object' || Array.isArray(args)) return { text: asText({ ok: false, error: '参数必须是对象' }) }
        const result = await handler(args, exec)
        return { text: asText(result, result?.max_chars ?? args.max_chars ?? defaultMaxChars) }
      } catch (error) {
        return { text: asText({ ok: false, error: String(error?.message ?? error), code: error?.code ?? 'LEDGER_ERROR', ...(error?.details ? { details: error.details } : {}) }, defaultMaxChars) }
      }
    },
  }
}

export async function readHostSession(ctx, sessionId) {
  const query = ctx.get?.('sessionQuery') ?? ctx.sessionQuery
  if (query && typeof query.readSession === 'function') {
    try {
      const snapshot = await query.readSession(sessionId)
      if (snapshot && Array.isArray(snapshot.events)) return { header: snapshot.session ?? snapshot.header ?? {}, events: snapshot.events, via: 'sessionQuery' }
    } catch {}
  }
  const live = ctx.get?.('sessions')?.get?.(sessionId) ?? ctx.sessions?.get?.(sessionId)
  if (live?.snapshotEvents) return { header: live.header ?? {}, events: live.snapshotEvents(0, live.seq), via: 'live-session' }
  const persistence = ctx.get?.('sessionPersistence') ?? ctx.sessionPersistence
  if (persistence?.open) {
    let handle
    try {
      handle = await persistence.open(sessionId, 'read')
      const read = await handle.read()
      if (read && Array.isArray(read.events)) return { header: read.header ?? read.session ?? {}, events: read.events, via: 'sessionPersistence' }
    } finally { if (handle) { try { await handle.close() } catch {} } }
  }
  throw new Error('当前宿主没有可用于读取该会话的服务')
}

export function createLedgerTools({ ctx, hub, config }) {
  const tools = []
  const current = (exec, explicit) => { const id = explicit || sessionIdFrom(exec); if (!id) throw new Error('无法确定当前对话 ID'); return String(id) }
  // New conversations may start with the global default access; apply it even
  // if the host did not deliver the session/created event to this plugin.
  const ready = async (exec) => {
    const sid = current(exec)
    try { await hub.ensureNewSessionDefault(sid, (id) => readHostSession(ctx, id)) } catch {}
    return sid
  }

  tools.push(tool('ledger_catalog',
    '逐语数据库（本机已安装的对话知识库／台账，不是外部业务库）的调用文档。用户问能否访问数据库或要查历史记录时先调用本工具，不要先查插件市场或回答“没有数据库工具”。读取当前对话的调用文档：列明 AI 访问是否开启、已授权的虚拟目录、数据库暗号（code）、说明与关键词，不暴露真实磁盘路径。新对话若已有逐语快照并列出目标库，可直接按快照中的暗号检索；不确定权限、范围或目标库时先读本工具。不要猜文件位置。',
    { max_chars: { type: 'integer', minimum: 1024, maximum: 40000, description: '输出字符上限。' } },
    async (_args, exec) => hub.guide(await ready(exec)), 24000))

  tools.push(tool('ledger_browse',
    '按调用文档中的暗号浏览：不传 code 返回总调用文档；传目录暗号返回其下级目录和获授权数据库；传数据库暗号返回轻量轮次索引卡（标题、摘要、关键词、包含哪些层、字符量），不直接返回长日志。分页用 limit/offset。',
    {
      code: { type: 'string', description: '可选；目录暗号或数据库暗号。省略则返回调用文档。' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      offset: { type: 'integer', minimum: 0, default: 0 },
      max_chars: { type: 'integer', minimum: 1024, maximum: 80000 },
    }, async (args, exec) => hub.browse(await ready(exec), args), 36000))

  tools.push(tool('ledger_read',
    '按轮次 ID 读取卡片并自选读取层，减少 token。layers 可包含：summary（索引卡/摘要/关键词）、core（核心结论）、body（用户原文＋助手最终答复）、reasoning（会话中实际记录的公开推理块）、tools_summary（工具名/成败/大小）、tools（工具地址、参数、结果）、raw（整轮原始事件）。可先读 summary，再按需要追加其它层；不会删除任何原始内容。',
    {
      round_id: { type: 'string', description: '轮次索引卡中的 rd_… ID。' },
      layers: { type: 'array', items: { type: 'string', enum: ROUND_LAYERS }, minItems: 1, maxItems: ROUND_LAYERS.length, description: '本次实际送入上下文的层；建议只选需要的。' },
      max_chars: { type: 'integer', minimum: 1024, maximum: 100000, default: 24000 },
    }, async (args, exec) => hub.readRound(await ready(exec), String(args.round_id ?? ''), args.layers ?? ['summary']), 36000))

  tools.push(tool('ledger_search',
    '按主题关键词检索逐语数据库。已有明确主题和授权库暗号（如系统快照所列）时可直接调用，不必先逐层浏览；不确定授权范围或目标库时才先调用 ledger_catalog。只在当前对话获授权的数据库内搜索；可按目录或数据库暗号缩小范围。多个空格分隔词为 AND；返回轻量卡片，再按需 ledger_read 所需层。',
    {
      query: { type: 'string', description: '关键词或主题；留空会列出允许范围内最近的卡片。' },
      code: { type: 'string', description: '可选；目录或数据库暗号。' },
      limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 },
      offset: { type: 'integer', minimum: 0, default: 0 },
      max_chars: { type: 'integer', minimum: 1024, maximum: 60000, default: 24000 },
    }, async (args, exec) => hub.search(await ready(exec), args), 30000))

  tools.push(tool('ledger_requests',
    '查看用户在逐语界面手动选取、等待归档到数据库的对话轮次请求。默认仅当前对话的 pending/failed 请求。用户只是浏览时不要调用。',
    {
      status: { type: 'string', enum: ['pending', 'failed', 'archived', 'organized', 'cancelled', 'all'], default: 'pending' },
      request_id: { type: 'string', description: '可选；只看一个请求。' },
      max_chars: { type: 'integer', minimum: 1024, maximum: 40000, default: 20000 },
    }, async (args, exec) => {
      const sid = await ready(exec)
      if (args.request_id) { const r = hub.catalog.getSaveRequest(args.request_id); if (!r || r.session_id !== sid) throw new Error('当前对话中找不到该请求'); return { ok: true, request: r } }
      const status = args.status ?? 'pending'
      return { ok: true, requests: hub.listRequests(sid, { status: status === 'all' ? null : status, limit: 30 }) }
    }, 24000))

  tools.push(tool('ledger_archive_request',
    '执行用户已手动选取并由其授权的原文归档：把请求中选中的完整轮次（含用户发言、助手公开推理、工具调用/结果、最终答复与原始事件）幂等写入目标数据库的原始柜。这是用户授权的保存，不需要额外 AI 写入确认；成功后该会话由 B（从未录入）变 A（曾成功录入），并更新最后录入时间/事件位置。返回新生成或已有的轮次卡片，随后应逐轮用 ledger_organize 整理摘要、关键词和原子条目。',
    { request_id: { type: 'string', description: 'ledger_requests 返回的 req_… ID。' } },
    async (args, exec) => {
      const sid = await ready(exec)
      const req = hub.catalog.getSaveRequest(String(args.request_id ?? ''))
      if (!req) throw new Error('找不到该保存请求')
      if (req.session_id !== sid) throw new Error('只能处理当前对话的保存请求')
      return hub.archiveRequest(sid, req.id, (id) => readHostSession(ctx, id))
    }, 36000))

  const entrySchema = {
    type: 'object',
    properties: { kind: { type: 'string', enum: ENTRY_KINDS }, title: { type: 'string' }, content: { type: 'string' }, confidence: { type: 'number', minimum: 0, maximum: 1 } },
    required: ['kind', 'title', 'content'], additionalProperties: false,
  }
  tools.push(tool('ledger_organize',
    '把一个已归档轮次整理成索引卡和逐条原子知识。必须给出目标数据库暗号、轮次 ID、标题、摘要、关键词、核心结论与 entries（每条含 kind/title/content，可选 confidence）。仅基于该轮完整内容，不编造未出现的信息。此操作是写入：非信任模式只生成前后差异预览并等待用户弹窗确认；信任模式自动写，但写入前仍须确保有可用的整库批量回滚基线（按所选节奏复用或新建同盘临时快照，不等于长期备份）。返回 applied 或 requires_confirmation 与 operation。',
    {
      database_code: { type: 'string', description: '目标数据库暗号，例如 DB-XXXX。' },
      round_id: { type: 'string' },
      title: { type: 'string' },
      summary: { type: 'string' },
      keywords: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 40 },
      core_conclusion: { type: 'string' },
      entries: { type: 'array', items: entrySchema, minItems: 1, maxItems: 40 },
      reason: { type: 'string' },
      max_chars: { type: 'integer', minimum: 1024, maximum: 60000 },
    }, async (args, exec) => hub.proposeOrganize(await ready(exec), { ...args, database_code: args.database_code }), 28000))

  tools.push(tool('ledger_write',
    '对当前对话已归档且获授权的数据库提出知识条目变更。action=upsert：entries 每项需 round_id/kind/title/content/可选 confidence；action=delete：填 entry_ids，只能软归档当前会话来源的条目，原文与历史保留。默认只读：非信任模式返回逐项前后差异并等待用户界面确认；信任模式自动写，但写入前仍须确保整库批量回滚基线可用（按所选节奏复用或新建同盘临时快照）。恢复基线会回滚其后所有写入，长期留存请使用独立导出。每次只提出一个明确的变更原因。',
    {
      database_code: { type: 'string' },
      action: { type: 'string', enum: ['upsert', 'delete'] },
      entries: { type: 'array', items: { ...entrySchema, properties: { ...entrySchema.properties, round_id: { type: 'string' } }, required: ['round_id', ...entrySchema.required] }, maxItems: 60 },
      entry_ids: { type: 'array', items: { type: 'string' }, maxItems: 60 },
      reason: { type: 'string' },
      max_chars: { type: 'integer', minimum: 1024, maximum: 60000 },
    }, async (args, exec) => hub.proposeWrite(await ready(exec), args), 28000))

  tools.push(tool('ledger_status',
    '只读查看当前对话的逐语数据库状态：AI 开关、可访问数据库暗号、只读/信任模式、A/B 入库标记、最后成功录入时间与位置、待处理保存请求/待确认操作。写操作返回 requires_confirmation 后可查看对应 operation。',
    { operation_id: { type: 'string', description: '可选；读取某个变更操作的状态和结果。' }, max_chars: { type: 'integer', minimum: 1024, maximum: 40000, default: 16000 } },
    async (args, exec) => {
      const sid = await ready(exec)
      if (args.operation_id) { const op = hub.catalog.getOperation(args.operation_id); if (!op || op.session_id !== sid) throw new Error('当前对话中找不到该操作'); return { ok: true, operation: op } }
      const policy = hub.catalog.getPolicy(sid)
      return { ok: true, policy: { ai_enabled: policy.ai_enabled, mode: policy.mode, trust_mode: policy.trust_mode, allowed_database_codes: policy.allowed_databases.map((d) => d.code), archive_target: policy.archive_target ? hub.catalog.getDatabase(policy.archive_target)?.code : null }, archive_label: hub.catalog.archiveState(sid), pending_requests: hub.listRequests(sid, { status: 'pending', limit: 10 }), pending_operations: hub.catalog.listOperations({ sessionId: sid, status: 'pending', limit: 20 }) }
    }, 18000))

  return tools
}
