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

test('数据库页保留独立滚动，其余三个子页统一进入可纵向滚动的弹性内容区', () => {
  const overlay = functionSource('LedgerOverlay', 'LedgerSidebarAction')
  assert.match(overlay, /tab === 'databases' \? h\('div', \{ style: \{ display: 'contents' \} \}/)
  assert.match(overlay, /h\('div', \{ key: tab, className: 'dlx-tabbody', role: 'tabpanel'/)
  assert.match(overlay, /tab === 'curation' \? h\(CurationPanel[^\n]+tab === 'sessions' \? h\(SessionMaintenancePanel[^\n]+: h\(BackupPanel\)\)/)
  assert.doesNotMatch(overlay, /\bSessionsPanel\b|\bMaintenancePanel\b|\[['"]maintenance['"]/)

  const database = functionSource('DatabasePanel', 'BackupPanel')
  assert.match(database, /className: 'dlx-overbody'/)
  assert.match(rule('.dlx-overbody'), /overflow:auto/)

  for (const [name, next] of [['BackupPanel', 'SessionMaintenancePanel'], ['SessionMaintenancePanel', 'CurationPanel'], ['CurationPanel', 'LedgerOverlay']]) {
    const panel = functionSource(name, next)
    assert.match(panel, name === 'SessionMaintenancePanel' ? /className: 'dlx-list dlx-tabcontent'/ : /className: 'dlx-tabcontent'/, `${name} 应使用统一内容区`)
    assert.doesNotMatch(panel, /return h\('div', \{ style: \{ padding: 16, overflow: 'auto' \} \}/, `${name} 不应再依赖自身 inline overflow`)
  }
  const unified = functionSource('SessionMaintenancePanel', 'CurationPanel')
  assert.equal((unified.match(/className: 'dlx-list dlx-tabcontent'/g) || []).length, 2, '加载态与正常态都应带内边距')
})

test('四个子页把会话留存与存储维护合成一个入口、一份列表', () => {
  const overlay = functionSource('LedgerOverlay', 'LedgerSidebarAction')
  assert.ok(overlay.includes("[['databases', '数据库目录与主动搜索'], ['curation', 'AI 整理选取入库'], ['sessions', '会话管理与存储维护'], ['backups', '回滚基线与完整导出']]"), '四个子页按新顺序排列，备份页名称准确反映批量回滚基线与可带走导出')

  const unified = functionSource('SessionMaintenancePanel', 'CurationPanel')
  assert.match(unified, /const inventory = await api\('\/inventory'\)/, '一次宿主盘点同时取得 A/B 留存与存储状态')
  assert.doesNotMatch(unified, /api\('\/sessions'\)|api\('\/maintenance'\)/, '刷新不再分别扫两遍会话目录')
  assert.equal((unified.match(/rows\.map\(\(r\) =>/g) || []).length, 1, '原生会话只显示一份列表')
  assert.doesNotMatch(unified, /local\.map\(|picked\.set|\bpicked\b/, '不再保留第二份本地会话列表和独立勾选集')
  for (const action of ['检查所选留存', '导出所选', '压缩记录', '自动压缩旧会话', '跨设备迁移包', '其他本地 DSH 来源', '桌面重启辅助', '先保存到数据库']) {
    assert.ok(unified.includes(action), `合并后的操作入口不应丢失：${action}`)
  }
  assert.match(unified, /已压缩/, '压缩状态直接显示在同一会话行')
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

test('主动搜索重试时清除上一次的请求错误', () => {
  const database = functionSource('DatabasePanel', 'BackupPanel')
  const runSearch = database.match(/const runSearch = useCallback\(async \(opts\) => \{([^\n]+)\}, \[q, channel, sel\]\)/)?.[1]
  assert.ok(runSearch, '应能定位主动搜索函数')
  assert.match(runSearch, /setSearching\(true\); setError\(''\); try /, '开始搜索时清除旧的错误提示')
})

test('新对话界面的新会话行提供逐语数据库的小拨钮', () => {
  const sw = functionSource('LedgerHeroSwitch', 'LedgerConversationView')
  assert.match(sw, /api\('\/session-switch\?session_id='/)
  assert.match(sw, /api\('\/session-switch', \{ method: 'POST'/)
  assert.match(sw, /small: true/, '只渲染一个小开关，不渲染整行说明')
  assert.match(sw, /label: '逐语数据库：在此对话启用'/)
  assert.match(source, /ctx\.slots\.inject\('conversation\.hero\.options'/)
  assert.match(source, /id: 'dialogue-ledger-session-switch'/)
  assert.match(source, /LedgerHeroSwitch/)
  assert.ok(!source.includes('conversation.input.dock'), '不再占用输入框上方的整行')
  assert.ok(!source.includes('.dlx-dock'), '旧的常驻条样式已移除')
  assert.match(rule('.dlx-switch.mini'), /width:26px;height:15px/)
})
