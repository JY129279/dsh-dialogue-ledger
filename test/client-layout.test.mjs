import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function rule(selector) {
  const start = source.indexOf(`${selector}{`)
  assert.notEqual(start, -1, `缺少样式规则 ${selector}`)
  const end = source.indexOf('}', start)
  assert.notEqual(end, -1, `样式规则 ${selector} 没有结束`)
  return source.slice(start, end + 1)
}

function functionSource(name, nextName) {
  const start = source.indexOf(`function ${name}(`)
  const end = source.indexOf(`function ${nextName}(`, start + 1)
  assert.notEqual(start, -1, `缺少组件 ${name}`)
  assert.notEqual(end, -1, `缺少组件边界 ${nextName}`)
  return source.slice(start, end)
}

test('宽面板把剩余高度交给独立滚动区，不再由 overflow:hidden 裁掉内容', () => {
  const wide = rule('.dlx-panel.wide')
  assert.match(wide, /display:flex/)
  assert.match(wide, /flex-direction:column/)
  assert.match(wide, /width:min\(1280px,100%\)/)
  assert.match(wide, /min-width:0/)
  assert.match(wide, /overflow:hidden/)

  const body = rule('.dlx-tabbody')
  assert.match(body, /flex:1 1 auto/)
  assert.match(body, /min-height:0/)
  assert.match(body, /min-width:0/)
  assert.match(body, /overflow:auto/)
  assert.match(body, /overscroll-behavior:contain/)
})

test('数据库页保留独立滚动，其余四个子页统一进入可纵向滚动的弹性内容区', () => {
  const overlay = functionSource('LedgerOverlay', 'LedgerSidebarAction')
  assert.match(overlay, /tab === 'databases' \? h\('div', \{ style: \{ display: 'contents' \} \}/)
  assert.match(overlay, /h\('div', \{ key: tab, className: 'dlx-tabbody', role: 'tabpanel'/)
  assert.match(overlay, /tab === 'curation' \? h\(CurationPanel[^\n]+tab === 'sessions' \? h\(SessionsPanel[^\n]+tab === 'backups' \? h\(BackupPanel\) : h\(MaintenancePanel\)/)

  const database = functionSource('DatabasePanel', 'BackupPanel')
  assert.match(database, /className: 'dlx-overbody'/)
  assert.match(rule('.dlx-overbody'), /overflow:auto/)

  for (const [name, next] of [['BackupPanel', 'SessionsPanel'], ['SessionsPanel', 'MaintenancePanel'], ['CurationPanel', 'LedgerOverlay']]) {
    const panel = functionSource(name, next)
    assert.match(panel, /className: 'dlx-tabcontent'/, `${name} 应使用统一内容区`)
    assert.doesNotMatch(panel, /return h\('div', \{ style: \{ padding: 16, overflow: 'auto' \} \}/, `${name} 不应再依赖自身 inline overflow`)
  }
  const maintenance = functionSource('MaintenancePanel', 'CurationPanel')
  assert.equal((maintenance.match(/className: 'dlx-list dlx-tabcontent'/g) || []).length, 2, '加载态与正常态都应带内边距')
})

test('子页与窄屏不会把操作按钮挤出面板', () => {
  const tabs = rule('.dlx-tabs')
  assert.match(tabs, /flex:none/)
  assert.match(tabs, /min-width:0/)
  assert.match(tabs, /overflow-x:auto/)
  assert.match(rule('.dlx-tab'), /white-space:nowrap/)
  assert.match(rule('.dlx-list'), /min-width:0/)
  assert.match(rule('.dlx-list>*'), /min-width:0/)
  assert.match(rule('.dlx-tabcontent'), /min-width:0/)
})
