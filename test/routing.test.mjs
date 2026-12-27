import test from 'node:test'
import assert from 'node:assert/strict'
import { createLedgerTools } from '../src/tools.js'
import { DATABASE_ROUTING_PROMPT, ROUTING_SECTION, registerDatabaseRoutingPrompt } from '../src/routing.js'

test('routing prompt is installed in the TOOLS_SDK section and disposed with its effect', () => {
  const sections = []
  const cleanups = []
  const promptCtx = {
    systemPrompt: {
      getSectionOrder(name) { assert.equal(name, 'TOOLS_SDK'); return 420 },
      section(definition) { sections.push(definition); return () => { sections.splice(sections.indexOf(definition), 1) } },
    },
    effect(fn, label) { assert.equal(label, 'dialogue-ledger: database routing prompt'); const off = fn(); cleanups.push(off); return off },
  }
  registerDatabaseRoutingPrompt(promptCtx)
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, ROUTING_SECTION)
  assert.equal(sections[0].order, 420)
  assert.equal(sections[0].text, DATABASE_ROUTING_PROMPT)
  assert.match(sections[0].text, /dsh-dialogue-ledger/)
  assert.match(sections[0].text, /先调用 ledger_catalog/)
  assert.match(sections[0].text, /不要.*没有数据库插件/)
  assert.match(sections[0].text, /ai_enabled 为 false/)
  assert.match(sections[0].text, /不要把.*插件没装|不要声称插件没装/)
  for (const off of cleanups) off()
  assert.equal(sections.length, 0)
})

test('ledger_catalog tool schema names the installed database and directs discovery before external plugins', () => {
  const tools = createLedgerTools({ ctx: {}, hub: {}, config: {} })
  const catalog = tools.find((x) => x.name === 'ledger_catalog')
  assert.ok(catalog)
  assert.match(catalog.description, /逐语数据库/)
  assert.match(catalog.description, /先调用本工具/)
  assert.match(catalog.description, /不要先查插件市场/)
  assert.equal(tools.length, 9)
})
