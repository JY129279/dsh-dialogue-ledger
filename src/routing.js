/**
 * Always-on routing guidance for the host agents.
 *
 * Tool schemas alone were not enough: a low-reasoning model looked at the
 * plugin name, treated "ledger" as unrelated to databases, and told the user
 * that no database tool was installed even though all nine tools were in its
 * provider request. Keep this section short, factual, and leave permissions
 * to the tool result instead of duplicating policy here.
 */
export const ROUTING_SECTION = 'dialogue-ledger:database-routing'

export const DATABASE_ROUTING_PROMPT = [
  '逐语数据库（dsh-dialogue-ledger）是本机已安装的对话知识库／台账插件，也是本会话内置的数据库读取工具；工具名以 ledger_ 开头，不是外部业务数据库，也不只是无关的聊天归档摆设。',
  '当用户提到数据库、知识库、台账、逐语、查历史记录或归档时，先调用 ledger_catalog 读取当前对话的调用文档，不要先查插件市场，也不要因为工具名是 ledger_* 就回答“没有数据库插件／没有数据库查询工具”或推荐安装其它数据库插件。它只访问逐语中获授权的对话数据。',
  '以 ledger_catalog 的结果为准：若 ai_enabled 为 false，说明插件已安装但当前对话的 AI 访问尚未开启，请用户在对话旁的「库 · A/B」开关中打开并勾选数据库；不要声称插件没装。若为 true，则按文档里的目录／数据库暗号逐层调用 ledger_browse、ledger_read，找不到才用 ledger_search。默认只读，写入只能走带确认与备份规则的工具。',
].join('\n')

/** Register on a context that already provides `systemPrompt`. */
export function registerDatabaseRoutingPrompt(promptCtx) {
  return promptCtx.effect(() => {
    const service = promptCtx.systemPrompt
    const order = typeof service.getSectionOrder === 'function' ? service.getSectionOrder('TOOLS_SDK') : 9000
    return service.section({ name: ROUTING_SECTION, order, text: DATABASE_ROUTING_PROMPT })
  }, 'dialogue-ledger: database routing prompt')
}
