/* 逐语 · DSH 0.4 native Client half. Plain ModuleLoader factory; React comes from DSH. */
window.__ModuleLoader__.load({
  id: 'dsh-dialogue-ledger',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React
    const API = '/api/dialogue-ledger'
    const PACKAGE = 'dsh-dialogue-ledger'
    const C = {
      primary: 'var(--dsw-alias-label-primary)', secondary: 'var(--dsw-alias-label-secondary)', tertiary: 'var(--dsw-alias-label-caption)',
      border: 'var(--dsw-alias-border-l1)', border2: 'var(--dsw-alias-border-l2)', bg: 'var(--dsw-alias-bg-layer-1)', inset: 'var(--dsw-alias-bg-layer-2)',
      brand: 'var(--dsw-alias-brand-primary)', error: 'var(--dsw-alias-state-error-primary)', ok: 'var(--dsw-alias-state-success-primary)', warn: 'var(--dsw-alias-state-warn-primary)',
    }
    const CSS = `
    /* Local accessible accent: the host brand token is a light foreground in this theme, not a white-text button fill. */
    .dlx-root,.dlx-modal,.dlx-hero-switch{--dlx-accent:#22d3ee;--dlx-accent-fill:#0e7490;--dlx-accent-deep:#155e75;--dlx-accent-ink:#67e8f9}
.dlx-hero-switch{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 2px;font-size:11px;line-height:1;color:var(--dsw-alias-label-secondary);white-space:nowrap;user-select:none;vertical-align:middle}
.dlx-hero-switch-label{font-size:11px;line-height:1}
.dlx-hero-switch-err{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-state-error-primary);color:#fff;font-size:10px;font-weight:700;cursor:help}
.dlx-switch.mini{width:26px;height:15px}
.dlx-switch.mini:after{top:2px;left:2px;width:9px;height:9px;border-radius:50%;background:#b8c0c8}
.dlx-switch.mini[aria-checked=true]:after{left:13px;background:#f0fdff}
.dlx-chip.action{appearance:none;cursor:pointer;font:inherit;font-size:12px;line-height:inherit;color:var(--dsw-alias-label-primary)}
.dlx-chip.action:hover{border-color:var(--dlx-accent);background:color-mix(in srgb,var(--dlx-accent-fill) 22%,var(--dsw-alias-bg-layer-2));color:var(--dlx-accent-ink)}
.dlx-chip.action:focus-visible{outline:2px solid #67e8f9;outline-offset:2px}
.dlx-root{height:100%;overflow:auto;box-sizing:border-box;padding:20px 26px 64px;color:var(--dsw-alias-label-primary);font:14px/1.55 inherit;background:var(--dsw-alias-bg-layer-1);backdrop-filter:blur(24px) saturate(1.05);isolation:isolate}
.dlx-root *,.dlx-modal *{box-sizing:border-box}.dlx-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 11px;font:inherit;font-size:13px;cursor:pointer;line-height:1.35}
.dlx-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dlx-btn:disabled{opacity:.45;cursor:default}.dlx-btn.primary{background:linear-gradient(180deg,var(--dlx-accent-fill),var(--dlx-accent-deep));border-color:var(--dlx-accent);color:#fff;font-weight:700;text-shadow:0 1px 1px rgba(0,0,0,.28);box-shadow:0 1px 2px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.12)}
.dlx-btn.primary:hover:not(:disabled){background:linear-gradient(180deg,#0d7089,var(--dlx-accent-fill));border-color:#67e8f9}
.dlx-btn.primary:active:not(:disabled){background:var(--dlx-accent-deep);border-color:#22d3ee}
.dlx-btn.primary:focus-visible{outline:2px solid #67e8f9;outline-offset:2px}.dlx-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1))}.dlx-btn.sm{padding:3px 8px;font-size:12px;border-radius:6px}.dlx-btn.ghost{border-color:transparent;background:transparent}.dlx-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px}.dlx-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.dlx-grow{flex:1 1 160px;min-width:0}.dlx-sub{color:var(--dsw-alias-label-secondary);font-size:13px}.dlx-cap{color:var(--dsw-alias-label-caption);font-size:12px}.dlx-chip{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 8px;font-size:12px;background:var(--dsw-alias-bg-layer-2);white-space:nowrap}.dlx-chip.A{color:var(--dlx-accent-ink);border-color:color-mix(in srgb,var(--dlx-accent) 55%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dlx-accent-fill) 22%,var(--dsw-alias-bg-layer-2))}.dlx-chip.B{color:var(--dsw-alias-state-warn-primary)}.dlx-chip.ok{color:var(--dsw-alias-state-success-primary)}.dlx-chip.err{color:var(--dsw-alias-state-error-primary)}.dlx-input,.dlx-select,.dlx-area{width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}.dlx-area{min-height:64px;resize:vertical}.dlx-pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:10px;font:12px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;max-height:360px;overflow:auto;margin:6px 0}.dlx-modal{position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.48);display:flex;align-items:center;justify-content:center;padding:24px;color:var(--dsw-alias-label-primary);font:14px/1.55 system-ui,sans-serif}.dlx-panel{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);overflow:auto;padding:18px;box-shadow:0 20px 70px rgba(0,0,0,.35);width:560px}.dlx-panel.wide{width:min(1280px,100%);max-width:100%;min-width:0;height:88vh;max-height:100%;display:flex;flex-direction:column;padding:0;overflow:hidden}.dlx-overbody{flex:1 1 auto;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;padding:16px}
.dlx-tabbody{flex:1 1 auto;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
.dlx-tabcontent{min-width:0;padding:16px;overflow-wrap:anywhere}.dlx-tree{display:grid;gap:2px;align-content:start}.dlx-node{display:flex;align-items:center;gap:6px;border-radius:7px;padding:4px 6px;cursor:pointer;font-size:13px;user-select:none;border:1px solid transparent}.dlx-node:hover{background:var(--dsw-alias-bg-layer-2)}.dlx-node.on{background:color-mix(in srgb,var(--dlx-accent-fill) 26%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in srgb,var(--dlx-accent) 45%,var(--dsw-alias-border-l1))}.dlx-node.drop{outline:2px dashed var(--dlx-accent);outline-offset:-2px}.dlx-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-caption);flex:none}.dlx-dot.on{background:var(--dsw-alias-state-success-primary)}.dlx-tabs{display:flex;flex:none;gap:4px;min-width:0;overflow-x:auto;overflow-y:hidden;border-bottom:1px solid var(--dsw-alias-border-l1);padding:0 16px;align-items:center}.dlx-tab{flex:0 0 auto;white-space:nowrap;border:0;background:transparent;color:var(--dsw-alias-label-secondary);padding:12px 10px;font:inherit;font-size:13px;cursor:pointer;border-bottom:2px solid transparent}.dlx-tab.on{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dlx-accent);font-weight:600}.dlx-section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;margin-top:12px}.dlx-label{font-size:12px;color:var(--dsw-alias-label-secondary);display:block;margin-bottom:4px}.dlx-list{display:grid;gap:8px;min-width:0}.dlx-list>*{min-width:0}.dlx-hit{text-align:left;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:10px 12px;cursor:pointer;color:inherit;font:inherit}.dlx-hit:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}.dlx-mono{font:12px ui-monospace,Consolas,monospace}.dlx-diff{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px;margin:8px 0}.dlx-dangerbox{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1));border-radius:10px;padding:10px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,var(--dsw-alias-bg-layer-1))}.dlx-switch{width:34px;height:20px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);position:relative;padding:0;cursor:pointer;flex:none}.dlx-switch:after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-caption);transition:left .12s}.dlx-switch[aria-checked=true]{background:var(--dlx-accent-fill);border-color:var(--dlx-accent)}.dlx-switch[aria-checked=true]:after{left:16px;background:#f0fdff}.dlx-modal.has-actions{flex-direction:column;gap:12px}.dlx-modal.has-actions .dlx-panel{max-width:100%;max-height:calc(100vh - 116px);max-height:calc(100dvh - 116px)}.dlx-modal-actions{width:560px;max-width:100%;display:flex;align-items:center;justify-content:flex-end;gap:10px;flex:none;padding:0 2px}.dlx-modal-actions .dlx-btn{padding:9px 16px;font-size:14px}.dlx-role-switch{display:inline-flex;align-items:center;gap:5px;color:inherit;background:transparent;border:0;padding:2px 4px;border-radius:6px;cursor:pointer;font:inherit;font-size:11px}.dlx-role-switch:hover{background:var(--dsw-alias-bg-layer-2)}.dlx-sidebtn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:0;background:transparent;color:inherit;border-radius:8px;padding:6px 8px;cursor:pointer;font:inherit;font-size:13px}.dlx-sidebtn:hover{background:var(--dsw-alias-bg-layer-2)}.dlx-session-del{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-caption);cursor:pointer;font:inherit;font-size:12px;line-height:1;flex:none}.dlx-session-del:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 16%,transparent);color:var(--dsw-alias-state-error-primary)}.dlx-session-del:focus-visible{outline:2px solid var(--dsw-alias-state-error-primary);outline-offset:1px}.dlx-session-del:disabled{opacity:.45;cursor:default}`
    async function api(path, options) {
      const opts = options || {}
      const init = { method: opts.method || 'GET', credentials: 'same-origin', cache: 'no-store' }
      if (opts.body !== undefined) { init.headers = { 'content-type': 'application/json' }; init.body = JSON.stringify(opts.body) }
      const response = await fetch(API + path, init)
      let data = null
      try { data = await response.json() } catch {}
      // 删除前的 A/B 留存提醒是正常的业务回执（requires_acknowledgement），
      // 不是请求失败；旧的宿主版本会在该回执上带 ok:false，这里一并兼容。
      if (!response.ok || (data?.ok === false && data?.requires_acknowledgement !== true)) throw new Error(data?.error?.message || `请求失败（HTTP ${response.status}）`)
      return data
    }
    function fmtTime(value) { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('zh-CN', { hour12: false }) }
    function fmtBytes(n) { const v = Number(n) || 0; return v > 1048576 ? `${(v / 1048576).toFixed(1)} MB` : v > 1024 ? `${(v / 1024).toFixed(1)} KB` : `${v} B` }
    // Internal protocol keys stay stable for tools/tests; people only see Chinese labels.
    const LAYERS = [['summary', '摘要'], ['core', '核心结论'], ['body', '对话正文'], ['reasoning', '推理记录'], ['tools_summary', '工具摘要'], ['tools', '工具详情'], ['raw', '原始事件']]
    const LABEL = (map, key) => map[key] || '未知状态'
    const REQUEST_STATUS = { pending: '等待后台处理', validating: '正在校验原文', archived: '原文已保存 · 待整理', organized: '已整理完成', failed: '处理失败', cancelled: '已取消' }
    const JOB_STATUS = { queued: '排队中', running: 'AI 正在整理…', awaiting_confirmation: '等待你确认', applied: '已整理入库', completed: '原文已保存', rejected: '已拒绝', cancelled: '已取消', failed: '整理失败' }
    const TOOL_STATUS = { called: '已调用', success: '成功', error: '出错' }
    const ENTRY_STATUS = { active: '有效', archived: '已归档', superseded: '已被取代', disputed: '有争议' }
    const ENTRY_KIND = { fact: '事实', preference: '偏好', decision: '决定', event: '事件', method: '方法', goal: '目标', question: '问题', commitment: '承诺', relation: '关系', opinion: '观点', other: '其他' }
    const JOB_SOURCE = { auto: '自动逐条存档', manual_archive: '手动存档', manual_round: '手动选取后的逐轮整理' }
    const EXECUTOR_LABEL = { auto: '自动选择', subagent: '子代理', direct: '主模型直连', unavailable: '子代理不可用' }
    const workerLabel = (row) => row?.executor === 'subagent' ? `子代理${row.subagent_name ? ` ${row.subagent_name}` : ''}` : row?.executor === 'direct' ? '主模型直连' : ''
    function executorHint(status) {
      if (!status) return ''
      if (status.effective === 'subagent') return '当前由子代理执行：筛选、逐轮整理和一键入库的独立查重会分别启动 DSH 子代理，运行在逐语注册的专用无业务工具预设中（不装载文件、命令、网络等工具，只可提交结构化结果），完成后把结果交回逐语校验。子代理不会直接改库；普通写入等人工确认，一键入库须通过完整查重才自动写入。'
      if (status.setting === 'direct') return '当前由主模型直连执行：直接调用当前对话的模型，不创建子代理，也不给模型任何文件、命令或数据库工具。已有确认、回滚基线和权限规则不变；外发范围见下方模型路线。'
      if (status.setting === 'subagent') return `必须使用子代理，但当前不可用：${status.reason || '没有可用的子代理运行环境'}。任务会保留为待处理，待子代理恢复后再执行；也可以切换为自动选择或主模型直连。`
      return `子代理当前不可用，自动选择将回退为主模型直连：${status.reason || '没有可用的子代理运行环境'}。`
    }
    const OP_KIND = { organize: '整理索引卡与知识', delete: '软归档条目', upsert: '写入 / 更新知识' }
    const CURATION_STATUS = { queued: '排队中', screening: 'AI 正在筛选', organizing: 'AI 正在整理选中的轮次', awaiting_confirmation: '等待你确认', applied: '已整理入库', completed: '筛选完成', partial: '部分完成', rejected: '已拒绝', cancelled: '已取消', failed: '处理失败' }
    const CURATION_ITEM_STATUS = { pending: '待整理', queued: '排队整理', running: 'AI 正在整理…', awaiting_confirmation: '等待确认', applied: '已整理入库', rejected: '已拒绝', cancelled: '已取消', failed: '整理失败', skipped: '未纳入' }
    function Btn(props) { return h('button', { ...props, type: 'button', className: `dlx-btn ${props.kind || ''} ${props.small ? 'sm' : ''} ${props.ghost ? 'ghost' : ''}`.trim() }, props.children) }
    function Chip(props) {
      if (props.onClick) return h('button', { type: 'button', className: `dlx-chip action ${props.kind || ''}`, title: props.title, 'aria-label': props['aria-label'], onClick: props.onClick }, props.children)
      return h('span', { className: `dlx-chip ${props.kind || ''}`, title: props.title }, props.children)
    }
    function Switch(props) { return h('button', { type: 'button', role: 'switch', 'aria-checked': Boolean(props.checked), 'aria-label': props.label, disabled: props.disabled, className: `dlx-switch${props.small ? ' mini' : ''}`, onClick: (e) => { e.stopPropagation(); props.onChange?.(!props.checked) } }) }
    function Modal(props) {
      const shortcutDismiss = (e) => { if (e.target === e.currentTarget && props.dismissable !== false) props.onClose?.() }
      const header = props.wide ? null : h('div', { className: 'dlx-row', style: { marginBottom: 10 } }, h('strong', { style: { fontSize: 16, flex: 1 } }, props.title), props.onClose ? h(Btn, { small: true, ghost: true, onClick: props.onClose, 'aria-label': '关闭' }, '✕') : null)
      if (props.footer) return h('div', { className: 'dlx-modal has-actions', role: 'dialog', 'aria-modal': true, 'aria-label': props.title, onMouseDown: shortcutDismiss },
        h('div', { className: `dlx-panel ${props.wide ? 'wide' : ''}`, onMouseDown: (e) => e.stopPropagation() }, header, props.children),
        h('div', { className: 'dlx-modal-actions', role: 'group', 'aria-label': props.footerLabel || '对话框操作' }, props.footer))
      return h('div', { className: 'dlx-modal', role: 'presentation', onMouseDown: shortcutDismiss },
        h('div', { className: `dlx-panel ${props.wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': true, 'aria-label': props.title, onMouseDown: (e) => e.stopPropagation() }, header, props.children))
    }
    function Message(props) { return props.text ? h('div', { role: props.error ? 'alert' : 'status', style: { padding: '8px 10px', borderRadius: 8, border: `1px solid ${props.error ? 'color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1))' : 'var(--dsw-alias-border-l1)'}`, color: props.error ? C.error : C.secondary, background: C.inset, fontSize: 13, whiteSpace: 'pre-wrap' } }, props.text) : null }
    function pretty(v) { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) }

    function ConfirmDialog({ operationId, onClose, onApplied }) {
      const [op, setOp] = useState(null); const [trust, setTrust] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [done, setDone] = useState(null)
      useEffect(() => { let alive = true; api('/operations?id=' + encodeURIComponent(operationId)).then((d) => { if (alive) setOp(d.operation) }).catch((e) => alive && setError(e.message)); return () => { alive = false } }, [operationId])
      const confirm = async () => { setBusy(true); setError(''); try { const d = await api('/operations/confirm', { method: 'POST', body: { id: operationId, trust_mode: trust } }); setDone(d.operation); onApplied?.(d.operation) } catch (e) { setError(e.message) } finally { setBusy(false) } }
      const reject = async () => { setBusy(true); setError(''); try { await api('/operations/reject', { method: 'POST', body: { id: operationId } }); onApplied?.(null); onClose?.() } catch (e) { setError(e.message); setBusy(false) } }
      if (!op && !error) return h(Modal, { title: '读取变更预览…', onClose: onClose }, h('div', { className: 'dlx-sub' }, '正在核对数据库和变更内容'))
      if (!op) return h(Modal, { title: '变更无法读取', onClose: onClose }, h(Message, { text: error, error: true }))
      const changes = op.preview?.changes || []
      const actions = done
        ? h(Btn, { kind: 'primary', onClick: onClose }, '完成')
        : h(React.Fragment, null,
          h(Btn, { disabled: busy, onClick: reject }, '拒绝此次变更'),
          h(Btn, { kind: 'primary', disabled: busy, onClick: confirm }, busy ? '正在确保回滚基线并写入…' : trust ? '信任并写入（受回滚基线保护）' : '确认写入（受回滚基线保护）'))
      return h(Modal, { title: done ? (done.status === 'applied' ? '写入完成' : '写入失败') : '逐语 · 写入前确认', onClose: done ? onClose : undefined, dismissable: done != null, footer: actions, footerLabel: '变更确认操作' },
        h('div', { className: 'dlx-list' },
          h('div', { className: 'dlx-row' }, h(Chip, { kind: 'A' }, op.database_code || ''), h(Chip, null, OP_KIND[op.kind] || '写入知识')),
          h('div', { style: { fontWeight: 650 } }, op.summary),
          op.reason ? h('div', { className: 'dlx-sub' }, `AI 的理由：${op.reason}`) : null,
          done ? h(Message, { text: done.status === 'applied' ? `已写入${done.backup_id ? `，关联的批量回滚基线是 ${done.backup_id}` : ''}。可读原文、工具记录与旧版本都保留。` : `本次未完成：${done.error || '未知错误'}。错误与该次操作关联的回滚基线信息已保留。`, error: done.status !== 'applied' })
            : h(Message, { text: '以下内容尚未写入。请核对数据库、逐项修改前后内容；确认后才会执行，写入前会确保有可用的整库回滚基线。基线是同盘临时快照，默认复用会回退到更早时刻，不等于长期备份。' }),
          changes.map((c, i) => h('div', { key: c.id || i, className: 'dlx-diff' },
            h('div', { className: 'dlx-row' }, h('strong', null, c.title || c.id), h(Chip, { kind: c.type === 'delete' ? 'err' : c.type === 'create' ? 'ok' : '' }, c.type === 'create' ? '新增' : c.type === 'delete' ? '删除 / 软归档' : '修改'), c.collection ? h(Chip, null, c.collection === 'round_card' ? '索引卡' : '知识条目') : null),
            c.type !== 'create' ? h('div', null, h('span', { className: 'dlx-cap' }, '修改前'), h('pre', { className: 'dlx-pre' }, pretty(c.before))) : null,
            c.type !== 'delete' ? h('div', null, h('span', { className: 'dlx-cap' }, '修改后'), h('pre', { className: 'dlx-pre' }, pretty(c.after))) : null)),
          done ? null : h(React.Fragment, null,
            h('div', { className: 'dlx-card', style: { display: 'flex', gap: 10, alignItems: 'center' } }, h(Switch, { checked: trust, onChange: setTrust, label: '为此对话开启信任模式' }), h('div', { className: 'dlx-grow' }, h('strong', null, '信任模式（仅此对话）'), h('div', { className: 'dlx-sub' }, '打开后，本对话后续写入无需逐次确认。写入前会按所选节奏复用一份批量回滚基线，或达到轮换条件时新建一份完整 SQLite 快照；复用基线恢复时会回滚它之后的所有写入，包括其他对话对同一库的写入。快照与数据库同盘、默认保留 24 小时，不是可长期依赖的备份。关闭写入窗口即恢复只读；信任不等于可读其他数据库。'))),
            h(Message, { text: error, error: true }))))
    }

    function BatchConfirmDialog({ sessionId, operationIds, onClose, onApplied }) {
      const [ops, setOps] = useState(null); const [loadError, setLoadError] = useState(''); const [trust, setTrust] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [report, setReport] = useState(null)
      const key = operationIds.join(',')
      useEffect(() => {
        let alive = true; setOps(null); setLoadError(''); setError('')
        Promise.all(operationIds.map((id) => api('/operations?id=' + encodeURIComponent(id)).then((d) => d.operation)))
          .then((list) => { if (alive) setOps(list) })
          .catch((e) => { if (alive) setLoadError(e.message) })
        return () => { alive = false }
      }, [key])
      const confirmAll = async () => {
        if (busy || !ops?.length) return
        setBusy(true); setError('')
        try {
          const d = await api('/operations/confirm-batch', { method: 'POST', body: { session_id: sessionId, ids: ops.map((o) => o.id), trust_mode: trust } })
          setReport(d); onApplied?.(d)
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const title = report ? (report.failed ? '批量写入完成 · 有失败项' : '批量写入完成') : `逐语 · 批量写入确认（${operationIds.length} 项）`
      const actions = report
        ? h(Btn, { kind: 'primary', onClick: onClose }, '完成')
        : h(React.Fragment, null,
          h(Btn, { disabled: busy, onClick: onClose }, '暂不处理'),
          h(Btn, { kind: 'primary', disabled: busy || !ops?.length, onClick: confirmAll },
            busy ? `正在确认 ${ops?.length || operationIds.length} 项…` : trust ? '全部信任并写入（受回滚基线保护）' : `一次确认全部 ${ops?.length || operationIds.length} 项（受回滚基线保护）`))
      return h(Modal, { title, onClose: busy ? undefined : onClose, dismissable: !busy, footer: actions, footerLabel: '批量写入确认操作' },
        h('div', { className: 'dlx-list' },
          !report && !ops && !loadError ? h('div', { className: 'dlx-sub' }, '正在读取全部变更预览，请稍候…') : null,
          loadError ? h(Message, { text: loadError, error: true }) : null,
          report ? h(React.Fragment, null,
            h(Message, { text: report.message + (report.failed ? ' 失败项的错误与关联回滚基线信息均已保留，其他项不受影响。' : ' 本次写入前已按所选节奏确保整库回滚基线可用；若复用了已有基线，恢复它会一并回滚其后的全部写入。'), error: report.failed > 0 }),
            (report.results || []).map((r) => h('div', { key: r.id, className: 'dlx-card', style: { display: 'grid', gap: 5 } },
              h('div', { className: 'dlx-row' }, h(Chip, { kind: r.applied ? 'ok' : r.skipped ? 'B' : 'err' }, r.applied ? (r.skipped ? '此前已写入 · 跳过' : '已写入') : r.skipped ? '已处理 · 跳过' : '写入失败'), h('strong', { className: 'dlx-grow' }, r.summary)),
              h('div', { className: 'dlx-cap' }, r.backup_id ? `本次操作关联的批量回滚基线：${r.backup_id}` : '本次操作未关联回滚基线'),
              r.error ? h('div', { style: { color: C.error, fontSize: 12 } }, r.error) : null)))
            : ops ? h(React.Fragment, null,
              h(Message, { text: `以下 ${ops.length} 个写入都尚未执行。一次确认后提交整批；写入前按所选节奏复用已有批量回滚基线或先生成完整 SQLite 快照。复用基线的恢复会回滚它之后所有对话的写入；快照默认仅保留 24 小时且与数据库同盘，需要长期保障请另存可带走的整库导出。某项失败不会抹去其他成功项或已有基线。` }),
              ops.map((op) => h('div', { key: op.id, className: 'dlx-card', style: { display: 'grid', gap: 7 } },
                h('div', { className: 'dlx-row' }, h(Chip, { kind: 'A' }, op.database_code || ''), h(Chip, null, OP_KIND[op.kind] || '写入知识'), h('span', { className: 'dlx-cap' }, fmtTime(op.created_at))),
                h('div', { style: { fontWeight: 650 } }, op.summary),
                op.reason ? h('div', { className: 'dlx-sub' }, `AI 的理由：${op.reason}`) : null,
                (op.preview?.changes || []).map((c, i) => h('div', { key: c.id || i, className: 'dlx-diff', style: { margin: 0 } },
                  h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, c.title || c.id), h(Chip, { kind: c.type === 'delete' ? 'err' : c.type === 'create' ? 'ok' : '' }, c.type === 'create' ? '新增' : c.type === 'delete' ? '删除 / 软归档' : '修改'), c.collection ? h(Chip, null, c.collection === 'round_card' ? '索引卡' : '知识条目') : null),
                  c.type !== 'create' ? h('div', null, h('span', { className: 'dlx-cap' }, '修改前'), h('pre', { className: 'dlx-pre' }, pretty(c.before))) : null,
                  c.type !== 'delete' ? h('div', null, h('span', { className: 'dlx-cap' }, '修改后'), h('pre', { className: 'dlx-pre' }, pretty(c.after))) : null)))))
              : null,
          report ? null : h(React.Fragment, null,
            h('div', { className: 'dlx-card', style: { display: 'flex', gap: 10, alignItems: 'center' } },
              h(Switch, { checked: trust, disabled: busy, onChange: setTrust, label: '为此对话开启信任模式' }),
              h('div', { className: 'dlx-grow' }, h('strong', null, '信任模式（仅此对话）'),
                h('div', { className: 'dlx-sub' }, trust ? '确认本批后，本对话今后新生成的写入会在回滚基线保障下自动执行：按所选节奏复用基线或新建完整快照。复用基线可能回退其他对话之后的写入；快照同盘、默认保留 24 小时，不是长期备份。可随时在子页关闭信任，信任不等于可读其他数据库。' : '保持关闭：只执行本次你确认的这批写入；之后新生成的写入仍需确认。打开后仅影响当前对话；写入仍只获得同盘临时回滚基线的保护，不替代长期导出。'))),
            error ? h(Message, { text: error, error: true }) : null)))
    }

    function PermissionDialog({ sessionId, policy, onClose, onSaved }) {
      const [cat, setCat] = useState(null); const [allowed, setAllowed] = useState(new Set(policy.allowed_databases.map((d) => d.database_id))); const [target, setTarget] = useState(policy.archive_target || ''); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
      useEffect(() => { api('/catalog?session_id=' + encodeURIComponent(sessionId)).then(setCat).catch((e) => setError(e.message)) }, [sessionId])
      const toggle = (id) => setAllowed((old) => { const n = new Set(old); n.has(id) ? n.delete(id) : n.add(id); return n })
      const save = async (enable) => { setBusy(true); setError(''); try { const d = await api('/policy', { method: 'POST', body: { session_id: sessionId, ai_enabled: enable, trust_mode: enable ? undefined : false, allowed_db_ids: [...allowed], archive_target: target || null } }); onSaved?.(d.policy); onClose?.() } catch (e) { setError(e.message) } finally { setBusy(false) } }
      return h(Modal, { title: '此对话可调用哪些数据库？', onClose },
        h('div', { className: 'dlx-list' },
          h('div', { className: 'dlx-sub' }, '开关只属于当前对话。打开后仍然默认只读；请明确勾选它可访问的数据库，未勾选的数据库连目录暗号也不会显示。'),
          error ? h(Message, { text: error, error: true }) : null,
          !cat ? h('div', { className: 'dlx-sub' }, '正在读取数据库目录…') : cat.databases.map((db) => h('label', { key: db.id, className: 'dlx-card', style: { display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: allowed.has(db.id), onChange: () => toggle(db.id) }), h('div', { className: 'dlx-grow' }, h('div', { className: 'dlx-row' }, h('strong', null, db.name), h(Chip, null, db.code), db.error ? h(Chip, { kind: 'err' }, '打不开') : null), h('div', { className: 'dlx-sub' }, db.description || '暂无说明'), h('div', { className: 'dlx-cap' }, `${db.stats?.rounds ?? 0} 轮 · ${fmtBytes(db.bytes)}`)))), 
          h('label', null, h('span', { className: 'dlx-label' }, '若在“逐语”子页启用自动逐条归档，原文写入哪个数据库？'), h('select', { className: 'dlx-select', value: target, onChange: (e) => setTarget(e.target.value) }, h('option', { value: '' }, '暂不选择'), cat?.databases.map((db) => h('option', { key: db.id, value: db.id }, `${db.name} · ${db.code}`)))),
          h('div', { className: 'dlx-row', style: { justifyContent: 'space-between' } }, h(Btn, { kind: 'danger', disabled: busy, onClick: () => save(false) }, '关闭此对话的数据库访问'), h('div', { className: 'dlx-row' }, h(Btn, { onClick: onClose }, '取消'), h(Btn, { kind: 'primary', disabled: busy || allowed.size === 0, onClick: () => save(true) }, busy ? '保存中…' : '打开开关并保存范围')))))
    }

    function SidebarLedgerSwitch({ sessionId }) {
      const [info, setInfo] = useState(null); const [perm, setPerm] = useState(false); const [opIds, setOpIds] = useState(null); const [error, setError] = useState(''); const dismissed = useRef(new Set())
      const load = useCallback(async () => { if (!sessionId) return; try { const d = await api('/catalog?session_id=' + encodeURIComponent(sessionId)); setInfo(d.session || d.session === undefined ? { policy: d.session?.policy, archive: d.session?.archive } : null); const ops = await api('/operations?session_id=' + encodeURIComponent(sessionId) + '&status=pending'); const fresh = (ops.operations || []).filter((x) => !dismissed.current.has(x.id)); if (fresh.length) setOpIds((old) => old ?? fresh.map((x) => x.id)); setError('') } catch (e) { setError(e.message) } }, [sessionId])
      useEffect(() => { load(); const timer = setInterval(load, 3500); return () => clearInterval(timer) }, [load])
      const policy = info?.policy; const enabled = policy?.ai_enabled === true; const label = info?.archive?.label || 'B'
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'dlx-role-switch', title: `逐语数据库：${enabled ? '已开启（默认只读）' : '未开启'} · 会话标签 ${label}${policy?.trust_mode ? ' · 信任模式（有批量回滚基线）' : ''}`, 'aria-label': `逐语数据库开关，${enabled ? '已开启' : '未开启'}`, 'aria-pressed': enabled, onClick: (e) => { e.preventDefault(); e.stopPropagation(); setPerm(true) }, onPointerDown: (e) => e.stopPropagation() },
          h('span', { className: `dlx-dot ${enabled ? 'on' : ''}` }), h('span', null, `库 · ${label}`)),
        perm && policy ? h(PermissionDialog, { sessionId, policy, onClose: () => setPerm(false), onSaved: () => load() }) : null,
        opIds?.length ? h(BatchConfirmDialog, { key: 'sidebar-batch', sessionId, operationIds: opIds, onClose: () => { for (const id of opIds) dismissed.current.add(id); setOpIds(null); load() }, onApplied: () => load() }) : null)
    }

    // 每个对话行右侧的快捷删除：先走逐语原有的留存核验；需要确认时再弹窗说明风险。
    function SidebarQuickDelete({ sessionId }) {
      const [busy, setBusy] = useState(false); const [risk, setRisk] = useState(null); const [error, setError] = useState('')
      const request = async (e) => {
        e.preventDefault(); e.stopPropagation()
        if (busy || !sessionId) return
        setBusy(true); setError('')
        try {
          const d = await api('/sessions/delete', { method: 'POST', body: { session_id: sessionId, backup: true } })
          if (d.requires_acknowledgement) setRisk(d.risk)
        } catch (err) { setError(err.message) } finally { setBusy(false) }
      }
      const confirm = async () => {
        if (busy) return
        setBusy(true); setError('')
        try {
          await api('/sessions/delete', { method: 'POST', body: { session_id: sessionId, acknowledged: true, backup: true } })
          setRisk(null)
        } catch (err) { setError(err.message) } finally { setBusy(false) }
      }
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'dlx-session-del', disabled: busy, title: '删除此对话（原生记录）', 'aria-label': '删除此对话', onClick: request, onPointerDown: (e) => e.stopPropagation() }, busy ? '…' : '🗑'),
        risk ? h(Modal, { title: risk.level === 'never' ? '该对话从未录入数据库' : risk.level === 'new_content' ? '该对话录入后又有新内容' : '保存状态无法完全确认', onClose: busy ? undefined : () => { setRisk(null); setError('') }, dismissable: !busy },
          h('div', { className: 'dlx-list' },
            h('div', { className: 'dlx-dangerbox' }, h('div', { className: 'dlx-sub' }, risk.reason || '逐语无法确认此对话已完整录入。'), h('div', { className: 'dlx-cap', style: { marginTop: 6 } }, `标签 ${risk.label || 'B'} · 对话活动位置 ${risk.last_seq ?? '未知'} · 已成功保存到 ${risk.last_saved_seq ?? '—'}`)),
            h('div', { className: 'dlx-sub' }, '删除会移除 DSH 原生会话记录；以前成功保存到逐语的条目不会删除，尚未保存的部分会随原生日志消失。'),
            error ? h(Message, { text: error, error: true }) : null,
            h('div', { className: 'dlx-row', style: { justifyContent: 'flex-end' } },
              h(Btn, { disabled: busy, onClick: () => { setRisk(null); setError('') } }, '取消删除'),
              h(Btn, { kind: 'danger', disabled: busy, onClick: confirm }, busy ? '正在删除…' : risk.level === 'new_content' ? '仍只保留旧记录并删除' : '不保存仍然删除')))) : null,
        error && !risk ? h(Modal, { title: '删除失败', onClose: () => setError('') }, h(Message, { text: error, error: true })) : null)
    }

    // 新对话界面的小型数据库开关（conversation.hero.options，只在新会话行显示）：
    // 只有「逐语」小标签和一个小拨钮，不占整行；点击只影响当前对话。
    function LedgerHeroSwitch(props) {
      const sid = typeof props?.sessionId === 'string' ? props.sessionId : ''
      const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
      const alive = useRef(true); const currentSession = useRef(sid)
      const load = useCallback(async (quiet) => {
        if (!sid) return
        try {
          const d = await api('/session-switch?session_id=' + encodeURIComponent(sid))
          if (alive.current && currentSession.current === sid) { setInfo(d); if (!quiet) setError('') }
        } catch (e) { if (alive.current && currentSession.current === sid && !quiet) setError(e.message) }
      }, [sid])
      useEffect(() => {
        alive.current = true; currentSession.current = sid
        setInfo(null); setError(''); setBusy(false)
        if (!sid) return undefined
        load()
        const timer = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(true) }, 4000)
        return () => { clearInterval(timer) }
      }, [sid, load])
      useEffect(() => () => { alive.current = false }, [])
      if (!sid) return null
      const enabled = info?.enabled === true
      const toggle = async (next) => {
        if (busy) return
        setBusy(true); setError('')
        try {
          const d = await api('/session-switch', { method: 'POST', body: { session_id: sid, enabled: next } })
          if (alive.current && currentSession.current === sid) setInfo(d)
        } catch (e) { if (alive.current && currentSession.current === sid) setError(e.message) }
        finally { if (alive.current && currentSession.current === sid) setBusy(false) }
      }
      const tip = error
        ? `逐语数据库开关读取失败：${error}`
        : !info
          ? '逐语数据库：正在读取当前对话开关…'
          : enabled
            ? (info.allowed_databases > 0 ? `逐语数据库：本对话已启用（AI 可读取 ${info.allowed_databases} 个数据库，只读）` : '逐语数据库：本对话已启用（还没有可读的数据库）')
            : '逐语数据库：本对话未启用；打开后 AI 可使用逐语数据库（只读）。只影响当前对话，已保存内容不受影响。'
      return h('span', { className: 'dlx-hero-switch', 'data-dialogue-ledger-session-switch': enabled ? 'on' : 'off', title: tip },
        h('style', null, CSS),
        h('span', { className: 'dlx-hero-switch-label', 'aria-hidden': true }, '逐语'),
        h(Switch, { checked: enabled, small: true, disabled: busy || !info, label: '逐语数据库：在此对话启用', onChange: toggle }),
        error ? h('span', { className: 'dlx-hero-switch-err', role: 'alert', title: error }, '!') : null)
    }

    function LedgerConversationView({ sessionId }) {
      const [cat, setCat] = useState(null); const [sess, setSess] = useState(null); const [ops, setOps] = useState([]); const [requests, setRequests] = useState([]); const [selected, setSelected] = useState(new Set()); const [targetId, setTargetId] = useState(''); const [perm, setPerm] = useState(false); const [confirmIds, setConfirmIds] = useState(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState({ text: '', error: false }); const [note, setNote] = useState('')
      const reload = useCallback(async (quiet) => { if (!sessionId) return; try { const [c, s, o, r] = await Promise.all([api('/catalog?session_id=' + encodeURIComponent(sessionId)), api('/session?session_id=' + encodeURIComponent(sessionId)), api('/operations?session_id=' + encodeURIComponent(sessionId)), api('/requests?session_id=' + encodeURIComponent(sessionId))]); setCat(c); setSess(s); setNote(c.session?.note || ''); setOps(o.operations || []); setRequests(r.requests || []); setTargetId((old) => old || c.session?.policy?.archive_target || c.session?.policy?.allowed_databases?.[0]?.database_id || c.unfiled?.[0]?.id || c.databases?.[0]?.id || ''); if (!quiet) setMsg({ text: s.error ? `读取当前会话日志失败：${s.error}` : '', error: Boolean(s.error) }) } catch (e) { if (!quiet) setMsg({ text: e.message, error: true }) } }, [sessionId])
      useEffect(() => { reload(false) }, [reload]); useEffect(() => { const t = setInterval(() => reload(true), 4000); return () => clearInterval(t) }, [reload])
      const policy = sess?.policy; const archive = sess?.archive; const dbs = cat?.databases || []
      const setMode = async (mode) => { if (!policy) return; if (mode === policy.mode) return; if (mode === 'automatic' && !targetId) { setMsg({ text: '先在右侧选择自动归档要写入的目标数据库。', error: true }); return } setBusy(true); try { const d = await api('/policy', { method: 'POST', body: { session_id: sessionId, mode, archive_target: targetId || null } }); setMsg({ text: d.message, error: false }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy(false) } }
      const changeTarget = async (id) => { setTargetId(id); if (policy?.mode === 'automatic') { try { await api('/policy', { method: 'POST', body: { session_id: sessionId, archive_target: id || null } }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } } }
      const submit = async () => { const turns = [...selected]; if (!turns.length || !targetId) { setMsg({ text: '请至少勾选一轮，并选择目标数据库。', error: true }); return } setBusy(true); try { const d = await api('/requests', { method: 'POST', body: { session_id: sessionId, database_id: targetId, turns, title: `手动选取 ${turns.length} 轮` } }); setMsg({ text: d.message, error: false }); setSelected(new Set()); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy(false) } }
      const toggleTurn = (n) => setSelected((old) => { const s = new Set(old); s.has(n) ? s.delete(n) : s.add(n); return s })
      const pending = ops.filter((o) => o.status === 'pending')
      const jobs = sess?.jobs || []
      const jobsBusy = jobs.some((j) => j.status === 'queued' || j.status === 'running')
      const retryJob = async (id) => { setBusy(true); try { await api('/organizer/retry', { method: 'POST', body: { id } }); setMsg({ text: '已重新加入后台整理队列。', error: false }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy(false) } }
      const executor = sess?.organizer?.executor || null
      const changeExecutor = async (mode) => { if (!mode || mode === executor?.setting) return; setBusy(true); try { const d = await api('/organizer/config', { method: 'POST', body: { executor: mode } }); setMsg({ text: d.message, error: false }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy(false) } }
      const rootRef = useRef(null); useEffect(() => { const el = rootRef.current; if (el && typeof el.scrollTo === 'function') el.scrollTo(0, 0) }, [sessionId])
      return h('div', { className: 'dlx-root', ref: rootRef },
        h('style', null, CSS),
        h('div', { className: 'dlx-row', style: { marginBottom: 6 } }, h('strong', { style: { fontSize: 20 } }, '逐语 · 对话知识台账'), h(Chip, { kind: archive?.label || 'B', title: archive?.label === 'A' ? '曾成功录入数据库' : '从未成功录入数据库' }, archive?.label === 'A' ? 'A · 曾成功录入' : 'B · 从未录入'), policy?.ai_enabled ? h(Chip, { kind: 'ok', onClick: () => setPerm(true), title: '点击调整当前对话允许 AI 读取的数据库', 'aria-label': 'AI 可访问，默认只读；点击调整访问范围' }, 'AI 可访问（默认只读）') : h(Chip, { onClick: () => setPerm(true), title: '点击选择当前对话允许 AI 读取的数据库', 'aria-label': 'AI 访问关闭；点击设置访问范围' }, 'AI 访问关闭'), policy?.trust_mode ? h(Chip, { kind: 'B' }, '信任模式 · 有批量回滚基线') : null),
        h('div', { className: 'dlx-sub', style: { marginBottom: 12 } }, '完整原始过程先归档，再由 AI 整理索引卡与原子知识。用户可在这里主动存档；AI 是否可读由该对话独立决定。'),
        msg.text ? h(Message, { text: msg.text, error: msg.error }) : null,
        h('div', { className: 'dlx-card', style: { marginTop: 10, display: 'grid', gap: 10 } },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '本对话权限与信任'), h(Btn, { small: true, onClick: () => setPerm(true) }, '设置 AI 访问范围'), policy?.trust_mode ? h(Btn, { small: true, kind: 'danger', onClick: async () => { try { await api('/policy', { method: 'POST', body: { session_id: sessionId, trust_mode: false } }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } } }, '立即关闭信任模式') : null),
          h('div', { className: 'dlx-sub' }, policy?.ai_enabled ? `允许 AI 访问：${policy.allowed_databases.length ? policy.allowed_databases.map((d) => `${d.name}（${d.code}）`).join('、') : '尚未勾选任何数据库'}` : '此对话的 AI 数据库开关关闭；用户仍可在左下角“逐语数据库”主动查阅和搜索。'),
          h('div', { className: 'dlx-cap' }, `入库历史：最近成功保存 ${fmtTime(archive?.last_saved_at)} · 已到事件位置 #${archive?.last_saved_seq ?? '—'} · 已收录 ${archive?.targets?.reduce((m, t) => Math.max(m, Number(t.rounds) || 0), 0) ?? 0} 轮 · 待处理手动请求 ${archive?.pending ?? 0} · 失败 ${archive?.failed ?? 0}`)),
        h('div', { className: 'dlx-card', style: { marginTop: 12, display: 'grid', gap: 10 } },
          h('div', { className: 'dlx-row' }, h('strong', null, '这个对话怎样进入数据库？'), h('span', { className: 'dlx-sub' }, '两种模式同一时间只启用一种，按对话独立选择。')),
          h('div', { className: 'dlx-row' },
            h(Btn, { kind: policy?.mode === 'manual' ? 'primary' : '', disabled: busy, onClick: () => setMode('manual') }, '手动选取要保存的轮次'),
            h(Btn, { kind: policy?.mode === 'automatic' ? 'primary' : '', disabled: busy, onClick: () => setMode('automatic') }, '自动逐条归档（推荐）')),
          h('div', { 'aria-live': 'polite', className: 'dlx-sub' }, policy?.mode === 'automatic' ? `自动模式只对切换后的新内容生效：从事件位置 #${policy.effective_from_seq ?? 0} 起，实时保存用户原话、可见答复、推理记录、工具调用与原始事件。每轮结束后再由 AI 整理成索引卡和原子条目；切换前的旧对话不会自动回填。` : '手动模式：可回选窗口里已有的轮次，手动勾选并标记后，后台依次保存完整原文、生成 AI 整理预览；没有勾选的轮次不自动入库。'),
          h('label', null, h('span', { className: 'dlx-label' }, '目标数据库（手动存档用此库；自动模式写入它）'), h('select', { className: 'dlx-select', value: targetId, onChange: (e) => changeTarget(e.target.value) }, h('option', { value: '' }, '选择数据库…'), dbs.map((db) => h('option', { key: db.id, value: db.id }, `${db.name} · ${db.code} · ${db.stats?.rounds ?? 0} 轮`)))),
          policy?.mode === 'automatic' ? h('div', { className: 'dlx-sub' }, targetId ? `原文实时保存到 ${dbs.find((d) => d.id === targetId)?.name || '所选数据库'}。${!policy.ai_enabled ? 'AI 访问开关关闭：只保存原文，不调用模型整理。' : `每轮结束后会调用当前模型整理（会消耗该模型额度，并把本轮用户原话、可见答复、记录的推理块节选和工具调用概览交给当前模型提供方；详见下方模型数据范围）。${policy.trust_mode ? '信任模式：整理结果在回滚基线保障下自动写入（按所选节奏复用基线或新建快照；复用基线恢复会回滚其后所有写入）。' : '非信任模式：整理结果先列在下面等待你确认，确认前不会写入知识条目。'}整理失败也不会丢失已保存的原文。`}` : '尚未选择自动归档目标，不会写入。') : null,
          executor ? h('div', { style: { display: 'grid', gap: 6, padding: '9px 10px', border: `1px solid ${C.border}`, borderRadius: 9 } },
            h('div', { className: 'dlx-row' }, h('label', { className: 'dlx-grow' }, h('span', { className: 'dlx-label' }, 'AI 筛选与整理由谁执行（全局设置）'), h('select', { className: 'dlx-select', 'aria-label': 'AI 整理执行方式', value: executor.setting, disabled: busy, onChange: (e) => changeExecutor(e.target.value) }, [['auto', '自动选择（优先子代理）'], ['subagent', '子代理（必须使用）'], ['direct', '主模型直连']].map(([mode, label]) => h('option', { key: mode, value: mode }, label)))), h(Chip, { kind: executor.effective === 'subagent' ? 'A' : executor.effective === 'unavailable' ? 'err' : '' }, `当前：${EXECUTOR_LABEL[executor.effective] || '待命'}`)),
            h('div', { className: 'dlx-cap' }, executorHint(executor)),
            sess?.organizer?.privacy ? h('div', { className: 'dlx-card', style: { background: C.inset, display: 'grid', gap: 5 } },
              h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '模型数据范围'), h(Chip, { kind: sess.organizer.privacy.local_only ? (sess.organizer.privacy.effective ? 'ok' : 'err') : 'B' }, sess.organizer.privacy.local_only ? (sess.organizer.privacy.effective ? '仅本地提供方' : '本地路线不可用') : '当前配置的提供方')),
              h('div', { className: 'dlx-sub' }, `整理、筛选、查重将发送到 ${sess.organizer.privacy.provider || '未找到'}/${sess.organizer.privacy.model || '未找到'}。`),
              h('div', { className: 'dlx-cap' }, sess.organizer.privacy.notice),
              h('label', null, h('span', { className: 'dlx-label' }, '允许模型整理把内容发送给谁（全局设置）'), h('select', { className: 'dlx-select', 'aria-label': '模型数据范围', value: sess.organizer.privacy.setting, disabled: busy, onChange: async (e) => { const mode = e.target.value; setBusy(true); try { const d = await api('/organizer/privacy', { method: 'POST', body: { mode } }); setMsg({ text: d.message, error: false }); await reload(true) } catch (er) { setMsg({ text: er.message, error: true }) } finally { setBusy(false) } } }, [['configured', '当前配置的提供方（可能为云端）'], ['local-only', '仅本地推理提供方（不向其他路线发送）']])),
              sess.organizer.privacy.reason ? h('div', { className: 'dlx-cap', style: { color: sess.organizer.privacy.effective ? C.secondary : C.error } }, sess.organizer.privacy.reason) : null) : null) : null),
        archive?.targets?.length ? h('div', { className: 'dlx-cap' }, '已成功存入：' + archive.targets.map((t) => `${t.database_name}（${t.database_code}，共 ${t.rounds || 0} 轮，至 #${t.last_saved_seq}）`).join('；')) : null,
        h('div', { className: 'dlx-card', style: { marginTop: 12 } },
          h('div', { className: 'dlx-row', style: { justifyContent: 'space-between' } }, h('strong', null, '自动保存与 AI 整理记录'), h(Chip, { kind: jobsBusy ? 'B' : jobs.length ? 'ok' : '' }, jobsBusy ? '后台处理中…' : jobs.length ? '最近结果' : '暂无记录')),
          h('div', { className: 'dlx-cap', style: { marginTop: 4 } }, '原文由后台直接保存；AI 整理是第二步。每 4 秒自动刷新进度，整理失败可点“重试”，原文不受影响。'),
          !jobs.length ? h('div', { className: 'dlx-cap', style: { marginTop: 6 } }, '还没有后台任务。开启自动模式后的新轮次，或成功提交手动标记后，会在这里显示。') : h('div', { className: 'dlx-list', style: { marginTop: 8 } }, jobs.slice(0, 12).map((j) => h('div', { key: j.id, className: 'dlx-row', style: { alignItems: 'flex-start' } },
            h(Chip, { kind: j.status === 'failed' ? 'err' : j.status === 'applied' || j.status === 'completed' ? 'ok' : 'B' }, LABEL(JOB_STATUS, j.status)),
            h('div', { className: 'dlx-grow' }, h('div', null, `${LABEL(JOB_SOURCE, j.source)}${j.turn_no ? ` · 第 ${j.turn_no} 轮` : ''}${workerLabel(j) ? ` · ${workerLabel(j)}` : ''}`), h('div', { className: 'dlx-cap' }, `${j.status === 'running' ? `${j.executor === 'subagent' ? workerLabel(j) : '模型'}正在阅读并整理本轮…` : j.status === 'awaiting_confirmation' ? '预览已生成，请在下方“等待你审阅”中确认或拒绝。' : j.status === 'applied' ? '索引卡与原子条目已写入；完整原文仍保留。' : j.status === 'completed' ? '所选轮次的完整原文已入档。' : j.status === 'queued' ? '等待后台处理…' : `更新于 ${fmtTime(j.updated_at)}`}${j.attempts ? ` · 已尝试 ${j.attempts} 次` : ''}`), j.error ? h('div', { style: { color: C.error, fontSize: 12 } }, j.error) : null),
            ['failed', 'cancelled'].includes(j.status) ? h(Btn, { small: true, disabled: busy, onClick: () => retryJob(j.id) }, '重试') : null)))),
        pending.length ? h('div', { className: 'dlx-card', style: { marginTop: 12 } },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, `AI 正在等待你审阅 ${pending.length} 个写入`), pending.length > 1 ? h(Btn, { small: true, kind: 'primary', disabled: busy, onClick: () => setConfirmIds(pending.map((o) => o.id)) }, `查看全部差异并批量确认 ${pending.length} 项`) : null),
          h('div', { className: 'dlx-cap', style: { marginTop: 4 } }, pending.length > 1 ? '可一次核对并确认整批；写入前统一按所选节奏确保批量回滚基线，写入结果逐项列明。复用基线恢复时会回滚其后所有写入；也可只挑其中一条单独查看。' : '预览中的内容尚未写入；确认前会按所选节奏复用批量回滚基线或先生成完整快照。它是同盘、默认 24 小时有效的回滚基线，不是长期备份。'),
          pending.map((o) => h('div', { key: o.id, className: 'dlx-row', style: { marginTop: 8 } }, h('div', { className: 'dlx-grow' }, h('div', null, o.summary), h('div', { className: 'dlx-cap' }, `${o.database_code || ''} · ${fmtTime(o.created_at)}`)), h(Btn, { small: true, onClick: () => setConfirmIds([o.id]) }, '查看差异并确认')))) : null,
        policy?.mode !== 'automatic' ? h('div', { className: 'dlx-card', style: { marginTop: 12, display: 'grid', gap: 9 } },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '手动标记要保存的轮次'), h('span', { className: 'dlx-cap' }, `已选 ${selected.size} 轮`), h(Btn, { small: true, onClick: () => setSelected(new Set((sess?.rounds || []).map((r) => r.turn_no))) }, '全选'), h(Btn, { small: true, onClick: submit, kind: 'primary', disabled: busy || !selected.size || !targetId }, busy ? '提交中…' : '标记并交给 AI 保存')),
          !sess?.rounds?.length ? h('div', { className: 'dlx-sub' }, '当前 DSH 日志里还没有可选择的真实用户轮次。' + (sess?.error ? `（${sess.error}）` : '')) : sess.rounds.map((r) => h('label', { key: r.turn_no, className: 'dlx-hit', style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
            h('input', { type: 'checkbox', checked: selected.has(r.turn_no), onChange: () => toggleTurn(r.turn_no) }), h('div', { className: 'dlx-grow' }, h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, `第 ${r.turn_no} 轮 · ${r.title}`), r.compacted ? h(Chip, { kind: 'B' }, '已压缩历史') : null), h('div', { className: 'dlx-sub' }, r.preview || '（无可见回复）'), h('div', { className: 'dlx-cap' }, `事件 #${r.start_seq}–#${r.end_seq} · 用户 ${r.user_chars} 字 · 答复 ${r.assistant_chars} 字 · 公开推理 ${r.reasoning_chars} 字 · 工具调用 ${r.tool_count} 次`))))): null,
        h('div', { className: 'dlx-card', style: { marginTop: 12 } }, h('div', { className: 'dlx-row', style: { justifyContent: 'space-between' } }, h('strong', null, '本对话的手动存档请求'), h('span', { className: 'dlx-cap' }, '提交后自动在后台执行；先存原文，再由 AI 整理')), !requests.length ? h('div', { className: 'dlx-cap', style: { marginTop: 6 } }, '还没有手动存档请求。') : h('div', { className: 'dlx-list', style: { marginTop: 8 } }, requests.map((r) => h('div', { key: r.id, className: 'dlx-row', style: { alignItems: 'flex-start' } }, h(Chip, { kind: r.status === 'failed' ? 'err' : r.status === 'organized' || r.status === 'archived' ? 'ok' : r.status === 'cancelled' ? '' : 'B' }, LABEL(REQUEST_STATUS, r.status)), h('div', { className: 'dlx-grow' }, h('div', null, `${r.title} → ${r.database_name}`), h('div', { className: 'dlx-cap' }, `轮次 ${r.turns.map((t) => typeof t === 'object' ? t.turn_no : t).join('、')} · ${fmtTime(r.created_at)}`), r.error ? h('div', { style: { color: C.error, fontSize: 12 } }, r.error) : null), ['pending', 'failed'].includes(r.status) ? h(Btn, { small: true, onClick: async () => { try { await api('/requests/cancel', { method: 'POST', body: { id: r.id } }); await reload(true) } catch (e) { setMsg({ text: e.message, error: true }) } } }, '取消') : null)))),
          h('div', { className: 'dlx-row', style: { marginTop: 12, alignItems: 'flex-start' } }, h('textarea', { className: 'dlx-area dlx-grow', value: note, placeholder: '给当前对话写一条用户备注（可选）', onChange: (e) => setNote(e.target.value) }), h(Btn, { onClick: async () => { try { await api('/note', { method: 'POST', body: { session_id: sessionId, note } }); setMsg({ text: '备注已保存。', error: false }) } catch (e) { setMsg({ text: e.message, error: true }) } } }, '保存备注')),
        perm && policy ? h(PermissionDialog, { sessionId, policy, onClose: () => setPerm(false), onSaved: () => reload(true) }) : null,
        confirmIds?.length === 1 ? h(ConfirmDialog, { key: confirmIds[0], operationId: confirmIds[0], onClose: () => { setConfirmIds(null); reload(true) }, onApplied: () => reload(true) }) : null,
        confirmIds?.length > 1 ? h(BatchConfirmDialog, { key: confirmIds.join(','), sessionId, operationIds: confirmIds, onClose: () => { setConfirmIds(null); reload(true) }, onApplied: () => reload(true) }) : null)
    }

    function RecordView({ record, layers, onChangeLayer, onClose }) {
      const toggle = (layer) => onChangeLayer(layer, !layers.includes(layer))
      return h('div', { className: 'dlx-card', style: { alignSelf: 'start', display: 'grid', gap: 10, minWidth: 0, maxHeight: '100%', overflow: 'auto' } },
        h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow', style: { fontSize: 16 } }, record.title), h(Chip, null, record.database?.code), h(Chip, { kind: 'A' }, record.annotated ? '已整理' : '仅原文'), h(Btn, { small: true, ghost: true, onClick: onClose }, '✕')),
        h('div', { className: 'dlx-cap' }, `${record.session_title || record.session_id} · 第 ${record.turn_no} 轮 · 事件 #${record.start_seq}–#${record.end_seq} · ${fmtTime(record.updated_at)}`),
        h('div', { className: 'dlx-row' }, h('span', { className: 'dlx-cap' }, '选择要查看的内容（只影响本次展示，不裁剪原始存档）：'), LAYERS.map(([l, name]) => h('label', { key: l, className: 'dlx-label', style: { display: 'inline-flex', gap: 4, alignItems: 'center', cursor: 'pointer' }, title: `内部字段：${l}` }, h('input', { type: 'checkbox', checked: layers.includes(l), onChange: () => toggle(l) }), name))),
        layers.includes('summary') ? h('div', null, h('span', { className: 'dlx-label' }, '索引卡 · 摘要与关键词'), h('div', null, record.summary || '—'), h('div', { className: 'dlx-row', style: { marginTop: 5 } }, (record.keywords || []).map((k) => h(Chip, { key: k }, k)))) : null,
        layers.includes('core') ? h('div', null, h('span', { className: 'dlx-label' }, '核心结论'), h('div', null, record.core_conclusion || record.summary || '—')) : null,
        record.entries?.length ? h('div', null, h('span', { className: 'dlx-label' }, `AI 整理的原子知识（${record.entries.filter((e) => e.status === 'active').length} 条有效）`), h('div', { className: 'dlx-list' }, record.entries.map((e) => h('div', { key: e.id, style: { opacity: e.status === 'active' ? 1 : .55 } }, h('div', { className: 'dlx-row' }, h(Chip, null, LABEL(ENTRY_KIND, e.kind)), h('strong', null, e.title), e.status !== 'active' ? h(Chip, { kind: 'err' }, LABEL(ENTRY_STATUS, e.status)) : null), h('div', { className: 'dlx-sub' }, e.content))))) : null,
        layers.includes('body') ? h('div', null, h('span', { className: 'dlx-label' }, '对话正文 · 用户原话'), h('pre', { className: 'dlx-pre' }, record.user_text || '—'), h('span', { className: 'dlx-label' }, '助手最终 / 可见答复'), h('pre', { className: 'dlx-pre' }, record.assistant_text || '—')) : null,
        layers.includes('reasoning') ? h('div', null, h('span', { className: 'dlx-label' }, '会话实际记录的公开推理块'), h('pre', { className: 'dlx-pre' }, record.reasoning || '本轮没有记录推理块。')) : null,
        layers.includes('tools_summary') ? h('div', null, h('span', { className: 'dlx-label' }, '工具过程摘要'),
          !record.tools_summary?.length ? h('div', { className: 'dlx-cap' }, '本轮没有工具调用。') : h('div', { className: 'dlx-row' }, record.tools_summary.map((t, i) => h(Chip, { key: i, kind: t.is_error ? 'err' : 'ok' }, `${t.name} · ${t.is_error ? '失败' : LABEL(TOOL_STATUS, t.status)} · ${t.result_chars} 字符`)))) : null,
        layers.includes('tools') ? h('div', null, h('span', { className: 'dlx-label' }, '工具调用细节 · 地址 / 参数 / 结果'),
          !record.tools?.length ? h('div', { className: 'dlx-cap' }, '没有工具细节。') : record.tools.map((t, i) => h('div', { key: i, className: 'dlx-diff' },
            h('div', { className: 'dlx-row' }, h('strong', null, t.name), h(Chip, { kind: t.is_error ? 'err' : 'ok' }, t.is_error ? '失败' : LABEL(TOOL_STATUS, t.status)), h('span', { className: 'dlx-cap' }, t.id)),
            h('span', { className: 'dlx-label' }, '参数 / 地址'), h('pre', { className: 'dlx-pre' }, t.arguments || '—'),
            h('span', { className: 'dlx-label' }, '结果'), h('pre', { className: 'dlx-pre' }, t.result || '（尚无结果）')))) : null,
        layers.includes('raw') ? h('div', null, h('span', { className: 'dlx-label' }, `原始事件（${record.raw_events?.length ?? 0} 条，包含完整流式记录）`), h('pre', { className: 'dlx-pre', style: { maxHeight: 480 } }, pretty(record.raw_events || []))) : null)
    }

    function DatabasePanel({ onChanged }) {
      const [cat, setCat] = useState(null); const [expanded, setExpanded] = useState(new Set()); const [sel, setSel] = useState(null); const [drop, setDrop] = useState(null); const [q, setQ] = useState(''); const [channel, setChannel] = useState('all'); const [hits, setHits] = useState([]); const [searching, setSearching] = useState(false); const [record, setRecord] = useState(null); const [layers, setLayers] = useState(['summary', 'core', 'body']); const [dialog, setDialog] = useState(null); const [error, setError] = useState(''); const [msg, setMsg] = useState(''); const [defaultBusy, setDefaultBusy] = useState(false)
      const load = useCallback(async () => { try { const d = await api('/catalog'); setCat(d); setError('') } catch (e) { setError(e.message) } }, [])
      useEffect(() => { load() }, [load])
      const allDbs = cat?.databases || []
      const runSearch = useCallback(async (opts) => { setSearching(true); setError(''); try { const o = opts || {}; const databaseId = o.databaseId !== undefined ? o.databaseId : sel?.kind === 'database' ? sel.id : ''; const query = o.q !== undefined ? o.q : q; const ch = o.channel !== undefined ? o.channel : channel; const params = new URLSearchParams({ q: query, channel: ch, limit: '80' }); if (databaseId) params.set('database_id', databaseId); else if (sel?.kind === 'folder') params.set('folder_id', sel.id); const d = await api('/search?' + params); setHits(d.hits || []) } catch (e) { setError(e.message) } finally { setSearching(false) } }, [q, channel, sel])
      useEffect(() => { if (cat) runSearch({ q: '', databaseId: sel?.kind === 'database' ? sel.id : '', channel: 'all' }) }, [cat, sel?.id])
      const openRecord = async (hit, nextLayers) => { try { const ls = nextLayers || layers; const d = await api(`/round?database_id=${encodeURIComponent(hit.database_id)}&round_id=${encodeURIComponent(hit.round_id || hit.id)}&layers=${encodeURIComponent(ls.join(','))}`); setRecord({ ...d, layers: ls, _database_id: hit.database_id }); if (!nextLayers) setLayers(ls) } catch (e) { setError(e.message) } }
      const changeLayers = (layer, on) => { const next = on ? [...new Set([...layers, layer])] : layers.filter((x) => x !== layer); setLayers(next); if (record) openRecord({ database_id: record._database_id, round_id: record.id }, next) }
      const action = async (fn, okText) => { setError(''); try { const d = await fn(); if (okText) setMsg(okText); await load(); onChanged?.(); return d } catch (e) { setError(e.message) } }
      const toggleDefaultAccess = async (on) => {
        if (defaultBusy) return
        setDefaultBusy(true); setError(''); setMsg('')
        try { const d = await api('/new-session-access', { method: 'POST', body: { enabled: on } }); setMsg(d.message); await load(); onChanged?.() } catch (e) { setError(e.message) } finally { setDefaultBusy(false) }
      }
      const dropOn = async (kind, target) => { const raw = drop; setDrop(null); if (!raw) return; try { await api('/move', { method: 'POST', body: { kind: raw.kind, id: raw.id, target_folder_id: target } }); setMsg('已在虚拟目录中移动；磁盘上的数据库文件没有移动。'); await load(); onChanged?.() } catch (e) { setError(e.message) } }
      const renderFolder = (f, depth) => h(React.Fragment, { key: f.id },
        h('div', { className: `dlx-node ${sel?.kind === 'folder' && sel.id === f.id ? 'on' : ''}`, style: { paddingLeft: 6 + depth * 16, ...(drop === 'FOLDER' ? {} : {}) }, draggable: true, onClick: () => setSel({ kind: 'folder', id: f.id, data: f }), onDragStart: (e) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'folder', id: f.id })); e.dataTransfer.effectAllowed = 'move' }, onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move' }, onDrop: (e) => { e.preventDefault(); e.stopPropagation(); try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); if (d.kind === 'folder' && d.id === f.id) return; setDrop(d); api('/move', { method: 'POST', body: { kind: d.kind, id: d.id, target_folder_id: f.id } }).then(async () => { setMsg(`已移入目录「${f.name}」。`); await load(); onChanged?.() }).catch((er) => setError(er.message)) } catch {} } },
          h('span', { onClick: (e) => { e.stopPropagation(); setExpanded((old) => { const n = new Set(old); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n }) }, style: { width: 12, color: C.tertiary } }, expanded.has(f.id) || true ? '▾' : '▸'), h('span', null, '📁'), h('span', { className: 'dlx-grow', style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, f.name), h('span', { className: 'dlx-cap' }, String(f.databases.length + f.children.length))),
        f.children.map((c) => renderFolder(c, depth + 1)), f.databases.map((db) => h('div', { key: db.id, className: `dlx-node ${sel?.kind === 'database' && sel.id === db.id ? 'on' : ''}`, style: { paddingLeft: 24 + depth * 16 }, draggable: true, onClick: () => { setSel({ kind: 'database', id: db.id, data: db }); setLayers(['summary', 'core', 'body']); setRecord(null) }, onDragStart: (e) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'database', id: db.id })); e.dataTransfer.effectAllowed = 'move' } }, h('span', { style: { width: 12 } }), h('span', null, '🗄'), h('span', { className: 'dlx-grow', style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, db.name), db.error ? h('span', { style: { color: C.error } }, '!') : h('span', { className: 'dlx-cap' }, String(db.stats?.rounds ?? '')))))
      const selectedDb = sel?.kind === 'database' ? allDbs.find((d) => d.id === sel.id) : null
      const selectedFolder = sel?.kind === 'folder' ? (function find(list) { for (const f of list) { if (f.id === sel.id) return f; const r = find(f.children || []); if (r) return r } return null })(cat?.folders || []) : null
      return h(React.Fragment, null,
        error ? h(Message, { text: error, error: true }) : null, msg ? h(Message, { text: msg }) : null,
        h('div', { className: 'dlx-row', style: { padding: '10px 16px', borderBottom: `1px solid ${C.border}` } },
          h(Switch, { checked: Boolean(cat?.new_session_access?.enabled), disabled: defaultBusy, label: '新对话默认开启数据库访问', onChange: toggleDefaultAccess }),
          h('div', { className: 'dlx-grow' }, h('strong', null, '新对话默认开启数据库访问'), h('div', { className: 'dlx-sub' }, '打开后，之后新建的对话会直接开启 AI 访问（默认只读）并允许读取全部数据库；已有对话的权限不变，每个对话仍可单独关闭或调整范围。'))),
        h('div', { className: 'dlx-row', style: { padding: '10px 16px', borderBottom: `1px solid ${C.border}` } },
          h('div', { className: 'dlx-grow', style: { display: 'flex', gap: 6 } }, h('input', { className: 'dlx-input dlx-grow', placeholder: '主动搜索：标题、关键词、原话、结论、工具名、地址、错误信息…', value: q, onChange: (e) => setQ(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') runSearch() } }), h('select', { className: 'dlx-select', style: { width: 130 }, value: channel, onChange: (e) => { setChannel(e.target.value); runSearch({ channel: e.target.value }) } }, h('option', { value: 'all' }, '全部内容'), h('option', { value: 'messages' }, '对话原文/工具'), h('option', { value: 'knowledge' }, '原子知识')), h(Btn, { kind: 'primary', disabled: searching, onClick: () => runSearch() }, searching ? '搜索中…' : '搜索')),
          h(Btn, { small: true, onClick: () => action(() => api('/refresh', { method: 'POST', body: { database_id: selectedDb?.id } }), '已重新打开并刷新数据库。') }, '刷新读取'), h(Btn, { small: true, onClick: () => setDialog({ type: 'folder', parentId: selectedFolder?.id || '' }) }, '＋目录'), h(Btn, { small: true, onClick: () => setDialog({ type: 'database', folderId: selectedFolder?.id || sel?.folder_id || '' }) }, '＋数据库')),
        h('div', { className: 'dlx-overbody' },
          h('div', { className: 'dlx-card', style: { alignSelf: 'start', minHeight: 300, display: 'grid', gap: 8, alignContent: 'start' } },
            h('div', { className: 'dlx-cap' }, '虚拟目录树 · 拖动目录或数据库到目标目录上'),
            h('div', { className: 'dlx-tree' }, (cat?.folders || []).map((f) => renderFolder(f, 0)),
              h('div', { className: 'dlx-cap', style: { marginTop: 8 } }, '未分类数据库'), (cat?.unfiled || []).map((db) => h('div', { key: db.id, className: `dlx-node ${sel?.kind === 'database' && sel.id === db.id ? 'on' : ''}`, draggable: true, onClick: () => { setSel({ kind: 'database', id: db.id, data: db }); setLayers(['summary', 'core', 'body']); setRecord(null) }, onDragStart: (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'database', id: db.id })); e.dataTransfer.effectAllowed = 'move' } }, h('span', null, '🗄'), h('span', { className: 'dlx-grow' }, db.name), h('span', { className: 'dlx-cap' }, String(db.stats?.rounds ?? '')))),
              h('div', { className: 'dlx-card', style: { marginTop: 8, textAlign: 'center', padding: 8, borderStyle: 'dashed', color: C.tertiary, fontSize: 12 }, onDragOver: (e) => { e.preventDefault() }, onDrop: (e) => { e.preventDefault(); try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); api('/move', { method: 'POST', body: { kind: d.kind, id: d.id, target_folder_id: null } }).then(async () => { setMsg('已移到根目录。'); await load(); onChanged?.() }).catch((er) => setError(er.message)) } catch {} } }, '拖到这里 → 根目录（不移动磁盘文件）')),
            selectedFolder ? h('div', { className: 'dlx-section' }, h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, selectedFolder.name), h(Chip, null, selectedFolder.code), h(Btn, { small: true, onClick: () => setDialog({ type: 'folder', parentId: selectedFolder.id }) }, '子目录'), h(Btn, { small: true, onClick: () => setDialog({ type: 'database', folderId: selectedFolder.id }) }, '建库')), h('div', { className: 'dlx-sub' }, selectedFolder.description || '这个目录还没有说明。'), h('div', { className: 'dlx-cap', style: { marginTop: 4 } }, '点击目录可查看/搜索其中内容；拖动它到另一目录即可调整层级。')) : null,
            selectedDb ? h('div', { className: 'dlx-section' }, h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, selectedDb.name), h(Chip, null, selectedDb.code)), h('div', { className: 'dlx-sub', style: { marginTop: 3 } }, selectedDb.description || '暂无说明'), h('div', { className: 'dlx-cap', style: { marginTop: 3 } }, `${selectedDb.stats?.rounds ?? 0} 轮 · ${selectedDb.stats?.entries ?? 0} 条知识 · ${fmtBytes(selectedDb.bytes)}`), h('div', { className: 'dlx-sub', style: { marginTop: 4, wordBreak: 'break-all' } }, selectedDb.db_path), selectedDb.error ? h('div', { style: { color: C.error, fontSize: 12 } }, selectedDb.error) : null, h('div', { className: 'dlx-row', style: { marginTop: 8 } }, h(Btn, { small: true, onClick: () => setDialog({ type: 'database-edit', database: selectedDb }) }, '编辑名称/说明'), h(Btn, { small: true, onClick: () => setDialog({ type: 'database-relocate', database: selectedDb }) }, '迁移存放位置'), h(Btn, { small: true, kind: 'danger', onClick: () => { if (!window.confirm(`从目录移除「${selectedDb.name}」？只移除登记，不删除磁盘文件。`)) return; action(() => api('/databases', { method: 'POST', body: { action: 'remove', id: selectedDb.id } }), '已从目录移除；原数据库文件仍保留。').then(() => { setSel(null); setRecord(null) }) } }, '移出目录'))) : null),
          h('div', { style: { display: 'grid', gap: 12, gridTemplateColumns: record ? 'minmax(260px, .85fr) minmax(0, 1.4fr)' : '1fr', alignContent: 'start', minWidth: 0 } },
            h('div', { style: { display: 'grid', gap: 7, alignContent: 'start', minWidth: 0 } }, h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, sel?.kind === 'database' ? `${allDbs.find((d) => d.id === sel.id)?.name || ''} · 最近记录` : sel?.kind === 'folder' ? `目录「${selectedFolder?.name || ''}」中的记录` : '全部数据库 · 最近记录'), h('span', { className: 'dlx-cap' }, `${hits.length} 条`)), !hits.length ? h('div', { className: 'dlx-sub' }, '没有匹配内容。可点击“搜索”重新读取，或选择其它数据库/目录范围。') : hits.map((hit) => h('button', { key: hit.channel + hit.id, className: 'dlx-hit', onClick: () => openRecord(hit) }, h('div', { className: 'dlx-row' }, h(Chip, { kind: hit.channel === 'knowledge' ? 'A' : '' }, hit.channel === 'knowledge' ? LABEL(ENTRY_KIND, hit.kind) : (hit.database_name || hit.database_code)), hit.turn_no ? h('span', { className: 'dlx-cap' }, `第 ${hit.turn_no} 轮`) : null, h('span', { className: 'dlx-cap' }, fmtTime(hit.updated_at))), h('div', { style: { fontWeight: 600, margin: '3px 0' } }, hit.title), h('div', { className: 'dlx-sub', style: { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, hit.summary || ''), hit.keywords?.length ? h('div', { className: 'dlx-row', style: { marginTop: 4 } }, hit.keywords.slice(0, 8).map((k) => h(Chip, { key: k }, k))) : null))),
            record ? h(RecordView, { record, layers, onChangeLayer: changeLayers, onClose: () => setRecord(null) }) : null)),
        dialog && (dialog.type === 'database-edit' || dialog.type === 'database-relocate')
          ? h(DatabaseDialog, { dialog, onClose: () => setDialog(null), onSave: async (payload) => { await api('/databases', { method: 'POST', body: payload }); setDialog(null); setMsg(payload.action === 'update' ? '数据库名称和说明已更新。' : '已迁移并切换到新位置。原文件仍保留在原处。'); await load(); onChanged?.() } })
          : dialog ? h(NodeDialog, { dialog, dbs: allDbs, onClose: () => setDialog(null), onSave: async (payload) => { try { if (dialog.type === 'folder') await api('/folders', { method: 'POST', body: { action: 'create', ...payload } }); else await api('/databases', { method: 'POST', body: { action: 'create', ...payload } }); setDialog(null); setMsg('已创建并写入虚拟目录。'); await load(); onChanged?.() } catch (e) { setError(e.message); setDialog(null) } } }) : null)
    }
    function NodeDialog({ dialog, dbs, onClose, onSave }) {
      const [name, setName] = useState(''); const [description, setDescription] = useState(''); const [path, setPath] = useState(''); const [folderId, setFolderId] = useState(dialog.type === 'database' ? dialog.folderId || '' : '')
      const flat = []; const walk = (list, d) => list.forEach((f) => { flat.push({ ...f, depth: d }); walk(f.children || [], d + 1) }); walk(dbs.folders || [], 0)
      return h(Modal, { title: dialog.type === 'folder' ? '新建虚拟目录' : '新建数据库', onClose }, h('div', { className: 'dlx-list' },
        h('label', null, h('span', { className: 'dlx-label' }, '名称'), h('input', { className: 'dlx-input', autoFocus: true, value: name, onChange: (e) => setName(e.target.value), placeholder: dialog.type === 'folder' ? '例如：项目 → 后端' : '例如：项目 A 访谈记录' })),
        h('label', null, h('span', { className: 'dlx-label' }, '说明（给用户和 AI 导航用）'), h('textarea', { className: 'dlx-area', value: description, onChange: (e) => setDescription(e.target.value) })),
        dialog.type === 'database' ? h('label', null, h('span', { className: 'dlx-label' }, '自定义存放位置（可选；留空则自动放到插件数据目录，支持绝对路径）'), h('input', { className: 'dlx-input dlx-mono', value: path, onChange: (e) => setPath(e.target.value), placeholder: 'D:\\Knowledge\\my-notes.sqlite3' })) : null,
        dialog.type === 'database' ? h('label', null, h('span', { className: 'dlx-label' }, '初始虚拟目录'), h('select', { className: 'dlx-select', value: folderId, onChange: (e) => setFolderId(e.target.value) }, h('option', { value: '' }, '根目录 / 未分类'), flat.map((f) => h('option', { key: f.id, value: f.id }, `${'　'.repeat(f.depth)}${f.name}`)))) : null,
        h('div', { className: 'dlx-row', style: { justifyContent: 'flex-end' } }, h(Btn, { onClick: onClose }, '取消'), h(Btn, { kind: 'primary', disabled: !name.trim(), onClick: () => onSave(dialog.type === 'folder' ? { name, description, parent_id: dialog.parentId || null } : { name, description, path: path.trim() || null, folder_id: folderId || null }) }, dialog.type === 'folder' ? '创建目录' : '创建并初始化数据库'))))
    }

    function DatabaseDialog({ dialog, onClose, onSave }) {
      const editing = dialog.type === 'database-edit'
      const db = dialog.database
      const [name, setName] = useState(db.name || '')
      const [description, setDescription] = useState(db.description || '')
      const [path, setPath] = useState(db.db_path || '')
      const [busy, setBusy] = useState(false); const [error, setError] = useState('')
      const submit = async () => {
        if (busy) return
        const nextName = name.trim(); const nextPath = path.trim()
        if (editing && !nextName) { setError('显示名称不能为空。'); return }
        if (!editing && !nextPath) { setError('请填写新的数据库文件绝对路径。'); return }
        if (!editing && nextPath === db.db_path) { setError('新位置与当前位置相同，无需迁移。'); return }
        if (!editing && !/\.(sqlite3?|db)$/i.test(nextPath)) { setError('新位置需包含完整文件名，并以 .sqlite3、.sqlite 或 .db 结尾。'); return }
        setBusy(true); setError('')
        try {
          await onSave(editing
            ? { action: 'update', id: db.id, name: nextName, description: description.trim() }
            : { action: 'relocate', id: db.id, path: nextPath })
        } catch (e) { setError(e.message); setBusy(false) }
      }
      const onEnter = (e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); submit() } }
      return h(Modal, {
        title: editing ? '编辑数据库信息' : '迁移数据库存放位置',
        onClose: busy ? undefined : onClose,
        footer: h(React.Fragment, null,
          h(Btn, { disabled: busy, onClick: onClose }, '取消'),
          h(Btn, { kind: 'primary', disabled: busy, onClick: submit }, busy ? (editing ? '正在保存…' : '正在迁移…') : (editing ? '保存修改' : '开始迁移'))),
        footerLabel: '数据库设置操作',
      }, h('div', { className: 'dlx-list' },
        h('div', { className: 'dlx-row' }, h(Chip, { kind: 'A' }, db.code), h('span', { className: 'dlx-cap' }, db.id)),
        editing
          ? h(React.Fragment, null,
            h('div', { className: 'dlx-sub' }, '修改虚拟目录中显示的名称和说明，不会改动数据库文件或其中任何内容。说明会提供给 AI 帮助识别这个库。'),
            h('label', null, h('span', { className: 'dlx-label' }, '显示名称'), h('input', { className: 'dlx-input', autoFocus: true, disabled: busy, value: name, onChange: (e) => setName(e.target.value), onKeyDown: onEnter, placeholder: '例如：默认台账' })),
            h('label', null, h('span', { className: 'dlx-label' }, '说明（用户与 AI 可见）'), h('textarea', { className: 'dlx-area', disabled: busy, value: description, onChange: (e) => setDescription(e.target.value), placeholder: '这个数据库保存什么内容？' })))
          : h(React.Fragment, null,
            h('div', { className: 'dlx-sub' }, '将先复制一份一致的 SQLite 快照到新位置，成功后再切换目录指向；原文件保留在原处。目标文件已存在时会拒绝覆盖，不影响当前数据库。'),
            h('label', null, h('span', { className: 'dlx-label' }, '当前存放位置'), h('div', { className: 'dlx-pre', style: { margin: '4px 0', maxHeight: 120 } }, db.db_path)),
            h('label', null, h('span', { className: 'dlx-label' }, '新的存放位置（完整绝对路径，需包含文件名）'), h('input', { className: 'dlx-input dlx-mono', autoFocus: true, disabled: busy, value: path, onChange: (e) => setPath(e.target.value), onKeyDown: onEnter, spellCheck: false, placeholder: 'D:\\Knowledge\\my-notes.sqlite3' })),
            h('div', { className: 'dlx-cap' }, '如果目标目录尚未创建，迁移时会自动创建。扩展名需为 .sqlite3、.sqlite 或 .db。')),
        h(Message, { text: error, error: true })))
    }

    function BackupPanel() {
      const [items, setItems] = useState([]); const [retentionMs, setRetentionMs] = useState(null); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState({ text: '', error: false })
      const [policy, setPolicy] = useState({ mode: 'conversation', entry_batch: 20 })
      const [dbs, setDbs] = useState([]); const [exportId, setExportId] = useState('')
      const load = async () => {
        try {
          const d = await api('/catalog'); setItems(d.backups || [])
          setDbs(d.databases || []); setExportId((old) => old || d.databases?.[0]?.id || '')
          if (d.backup_retention_ms) setRetentionMs(d.backup_retention_ms)
          if (d.backup_policy) setPolicy(d.backup_policy)
        } catch (e) { setMsg({ text: e.message, error: true }) }
      }
      useEffect(() => { load() }, [])
      // Keep an open panel in sync with the host's retention timer.
      useEffect(() => {
        if (retentionMs == null || !items.length) return
        const next = Math.min(...items.map((b) => Number(b.expires_at ?? b.created_at + retentionMs)))
        const remaining = next - Date.now()
        const timer = setTimeout(load, remaining > 0 ? Math.min(remaining + 250, 2147483647) : 60000)
        return () => clearTimeout(timer)
      }, [items, retentionMs])
      const changePolicy = async (mode) => {
        if (mode === policy.mode) return
        setBusy('policy:' + mode)
        try {
          const d = await api('/backups/policy', { method: 'POST', body: { mode } })
          setPolicy(d.backup_policy); setMsg({ text: d.message, error: false })
        } catch (e) { setMsg({ text: e.message, error: true }) }
        finally { setBusy('') }
      }
      const restore = async (b) => {
        if (!window.confirm(`恢复基线 ${b.id}？\n\n这会用快照覆盖当前数据库，回滚创建该基线之后的全部修改，包括其他对话写入同一数据库的内容。当前文件会另存一份 before-restore 副本。`)) return
        setBusy('restore:' + b.id)
        try { const d = await api('/backups/restore', { method: 'POST', body: { id: b.id } }); setMsg({ text: `已恢复 ${d.database}。原当前文件已保留：${d.previous_file}`, error: false }) }
        catch (e) { setMsg({ text: e.message, error: true }) }
        finally { setBusy('') }
      }
      const remove = async (b) => {
        if (!window.confirm(`永久删除基线 ${b.id}？\n\n仅删除这份回滚快照，不影响当前数据库或已经写入的内容；删除后不能再用于回滚。`)) return
        setBusy('delete:' + b.id)
        try { const d = await api('/backups/delete', { method: 'POST', body: { id: b.id } }); setMsg({ text: d.message || '已删除该备份。', error: false }); await load() }
        catch (e) { setMsg({ text: e.message, error: true }) }
        finally { setBusy('') }
      }
      const exportDb = async () => {
        if (!exportId) { setMsg({ text: '请先选择要导出的数据库。', error: true }); return }
        setBusy('export'); setMsg({ text: '', error: false })
        try {
          const d = await api('/databases/export', { method: 'POST', body: { database_id: exportId } })
          const bin = atob(d.base64); const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.sqlite3' }))
          const a = document.createElement('a'); a.href = url; a.download = d.filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
          setMsg({ text: `已导出 ${d.filename}（${fmtBytes(d.bytes)}）。SHA-256：${d.sha256}。请把它复制到独立磁盘或长期备份位置；这不是自动保留的 24 小时回滚基线。`, error: false })
        } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') }
      }
      const importUpload = async (e) => {
        const file = e.target.files?.[0]; e.target.value = ''
        if (!file) return
        setBusy('import'); setMsg({ text: '', error: false })
        try {
          if (file.size > 128 * 1024 * 1024) throw new Error('导入文件超过 128 MiB。')
          const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error || new Error('读取文件失败')); r.readAsDataURL(file) })
          const d = await api('/databases/import', { method: 'POST', body: { name: file.name.replace(/\.(sqlite3?|db)$/i, ''), base64: String(dataUrl).split(',')[1] } })
          setMsg({ text: `已恢复为新数据库「${d.database.name}」，共 ${d.rounds} 轮；SHA-256 ${d.restored_sha256}。原数据库未被覆盖。`, error: false }); await load(); setExportId(d.database.id)
        } catch (er) { setMsg({ text: er.message, error: true }) } finally { setBusy('') }
      }
      const batch = policy.entry_batch || 20
      return h('div', { className: 'dlx-tabcontent' },
        h('div', { className: 'dlx-row', style: { marginBottom: 10 } }, h('strong', { className: 'dlx-grow' }, '批量回滚基线（同盘临时快照）'), h(Btn, { small: true, disabled: !!busy, onClick: load }, '刷新')),
        h('div', { className: 'dlx-sub' }, '写入前按所选节奏确保有一份一致的完整 SQLite 快照，并保存 SHA-256。默认每个对话在每个目标库只建立一份首笔写入前的基线，之后继续复用。它叫“批量回滚基线”：恢复一份基线会回到它创建的时刻，同时抹掉其后所有对话对这个库的写入，并不保证每条写入前都有独立状态。'),
        h('div', { className: 'dlx-dangerbox', style: { marginTop: 8 } }, h('strong', null, '基线不是长期备份'), h('div', { className: 'dlx-sub', style: { marginTop: 4 } }, '这些快照与活动数据库放在同一磁盘目录，自创建起默认 24 小时自动删除；磁盘损坏、误删或勒索软件可能同时影响两者。需要长期留存或换机时，请另行复制数据库文件或使用可带走的 SQLite 完整导出，并定期在独立位置做恢复演练。')),
        h('div', { className: 'dlx-card', style: { marginTop: 12 } },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '备份节奏'), h('span', { className: 'dlx-cap' }, `当前：${policy.mode === 'entries' ? `每累计 ${batch} 条知识一份` : '每个对话一份'}`)),
          h('div', { className: 'dlx-row', style: { marginTop: 10 } },
            h(Btn, { small: true, kind: policy.mode === 'conversation' ? 'primary' : undefined, disabled: !!busy, onClick: () => changePolicy('conversation') }, busy === 'policy:conversation' ? '正在切换…' : '每个对话一份批量回滚基线'),
            h(Btn, { small: true, kind: policy.mode === 'entries' ? 'primary' : undefined, disabled: !!busy, onClick: () => changePolicy('entries') }, busy === 'policy:entries' ? '正在切换…' : `每累计 ${batch} 条知识轮换一份基线`)),
          h('div', { className: 'dlx-sub', style: { marginTop: 8 } }, policy.mode === 'entries'
            ? `每份快照从零计数；由它保护的成功写入累计达到 ${batch} 条知识后，下一次写入前自动生成新快照。单次整理的多条知识仍作为一个原子操作写入；软归档不计入新增条数。`
            : '同一对话在同一目标库的首笔写入前生成一份完整快照，之后继续写入复用这份基线，不再逐次复制。换一个对话或目标库时，首次写入仍会各自生成一份。'),
          h('div', { className: 'dlx-cap', style: { marginTop: 6 } }, '切换只影响之后的写入，不会删除已有基线。复用的整库快照也包含同期其他对话的数据，恢复时会回到该快照时刻。需要导出可带走的长期副本，请在下方导出任一当前数据库。')),
        h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } },
          h('strong', null, '可带走的完整导出与恢复演练'),
          h('div', { className: 'dlx-sub' }, '导出的是单个知识数据库当前状态的完整 SQLite 文件：包含原文、工具事件、索引卡与知识条目；不包含其他数据库、目录设置、备份或凭据。它由你保存，不会自动删除。恢复时先校验 SQLite 完整性与必要表，再作为新数据库导入，绝不覆盖现有库。建议导出到另一块磁盘或可信长期位置，并定期实际导入核对轮次与知识条目数。'),
          h('div', { className: 'dlx-row' }, h('select', { className: 'dlx-select dlx-grow', 'aria-label': '选择要导出的数据库', value: exportId, onChange: (e) => setExportId(e.target.value), disabled: !!busy }, dbs.map((db) => h('option', { key: db.id, value: db.id }, `${db.name} · ${db.code}`))), h(Btn, { kind: 'primary', disabled: !!busy || !exportId, onClick: exportDb }, busy === 'export' ? '正在准备完整导出…' : '导出完整 SQLite（可带走）')),
          h('div', { className: 'dlx-row' }, h('label', { className: 'dlx-btn', style: { cursor: busy ? 'default' : 'pointer' } }, busy === 'import' ? '正在校验并恢复…' : '选择导出文件并恢复为新数据库…', h('input', { type: 'file', accept: '.sqlite,.sqlite3,.db,application/vnd.sqlite3,application/octet-stream', disabled: !!busy, style: { display: 'none' }, onChange: importUpload }))),
          h('div', { className: 'dlx-cap' }, '更换磁盘、重装系统或迁移设备后，用同一导出文件即可恢复为新的独立数据库；恢复后请核对轮次、原始事件和原子知识条数。')),
        msg.text ? h(Message, { text: msg.text, error: msg.error }) : null,
        !items.length ? h('div', { className: 'dlx-sub', style: { marginTop: 12 } }, '还没有写入回滚基线。') : h('div', { className: 'dlx-list', style: { marginTop: 12 } }, items.map((b) => h('div', { key: b.id, className: 'dlx-card dlx-row', style: { alignItems: 'flex-start' } },
          h('div', { className: 'dlx-grow' },
            h('div', { className: 'dlx-row' }, h(Chip, null, b.database_id), h(Chip, null, b.id), h('span', { className: 'dlx-cap' }, `创建：${fmtTime(b.created_at)}`), h('span', { className: 'dlx-cap' }, `到期自动删除：${fmtTime(b.expires_at ?? b.created_at + (retentionMs || 86400000))}`), h('span', { className: 'dlx-cap' }, fmtBytes(b.bytes))),
            h('div', null, b.reason),
            h('div', { className: 'dlx-cap' }, `这份批量回滚基线覆盖其后的 ${b.usage?.operations ?? 0} 次成功写入${b.usage?.entries ? `，涉及 ${b.usage.entries} 条知识写入或更新` : ''}；恢复会一并回滚这些及其后的所有变化`),
            h('div', { className: 'dlx-cap dlx-mono', style: { wordBreak: 'break-all' } }, b.path), h('div', { className: 'dlx-cap dlx-mono' }, b.checksum || '')),
          h(Btn, { small: true, disabled: !!busy, onClick: () => restore(b) }, busy === 'restore:' + b.id ? '正在恢复…' : '恢复此基线'),
          h(Btn, { small: true, kind: 'danger', disabled: !!busy, onClick: () => remove(b) }, busy === 'delete:' + b.id ? '正在删除…' : '删除此基线')))))
    }

    function SessionMaintenancePanel({ onChanged }) {
      const [rows, setRows] = useState([])
      const [d, setD] = useState(null)
      const [selected, setSelected] = useState(() => new Set())
      const [preview, setPreview] = useState(null)
      const [risk, setRisk] = useState(null)
      const [busy, setBusy] = useState('')
      const [msg, setMsg] = useState({ text: '', error: false })
      const [loading, setLoading] = useState(true)
      const [dbs, setDbs] = useState([])
      const [days, setDays] = useState('0')
      const [sourceHome, setSourceHome] = useState('')
      const [sourceName, setSourceName] = useState('')
      const [sourceEndpoint, setSourceEndpoint] = useState('')

      // One host inventory call lists storage once and returns the session list,
      // A/B labels and maintenance state from the same snapshot. No mutation
      // runs implicitly from a render.
      const refresh = useCallback(async ({ initial = false } = {}) => {
        if (initial) setLoading(true)
        try {
          const inventory = await api('/inventory')
          const maintenance = inventory.maintenance
          const nextRows = inventory.sessions || []
          setRows(nextRows); setD(maintenance); setDays(String(maintenance.compression?.afterDays ?? 0))
          const ids = new Set(nextRows.map((r) => r.id))
          setSelected((old) => {
            const next = new Set([...old].filter((id) => ids.has(id)))
            return next.size === old.size ? old : next
          })
          return true
        } catch (e) {
          setMsg({ text: e.message, error: true })
          return false
        } finally {
          if (initial) setLoading(false)
        }
      }, [])
      useEffect(() => { refresh({ initial: true }) }, [refresh])
      useEffect(() => { api('/catalog').then((x) => setDbs(x.databases || [])).catch(() => {}) }, [])

      const run = async (label, fn, ok) => {
        setBusy(label); setMsg({ text: '', error: false }); setPreview(null)
        try {
          const out = await fn()
          if (ok !== undefined) setMsg({ text: typeof ok === 'function' ? ok(out) : ok, error: out?.ok === false })
          await refresh(); onChanged?.()
          return out
        } catch (e) {
          setMsg({ text: e.message, error: true })
        } finally {
          setBusy('')
        }
      }
      const manualRefresh = async () => {
        setMsg({ text: '', error: false }); setPreview(null); await refresh({ initial: true })
      }
      const toggle = (id) => {
        setPreview(null)
        setSelected((old) => { const next = new Set(old); next.has(id) ? next.delete(id) : next.add(id); return next })
      }

      const requestDelete = async (row) => {
        await run('delete:' + row.id, () => api('/sessions/delete', { method: 'POST', body: { session_id: row.id, backup: true } }), (out) => {
          if (out.requires_acknowledgement) { setRisk({ row, risk: out.risk, choices: out.choices }); return '' }
          return out.message || '已删除。'
        })
      }
      const confirmDelete = async () => {
        const r = risk; setRisk(null)
        await run('ack:' + r.row.id, () => api('/sessions/delete', { method: 'POST', body: { session_id: r.row.id, acknowledged: true, backup: true } }), (out) => out.message || '已按你的明确确认删除。')
      }
      const archiveFirst = async () => {
        const r = risk
        if (!r.databaseId) { setMsg({ text: '请先选择要保存到的数据库。', error: true }); return }
        setRisk(null); setPreview(null); setBusy('archive-first'); setMsg({ text: '', error: false })
        try {
          const s = await api('/session?session_id=' + encodeURIComponent(r.row.id))
          const turns = (s.rounds || []).map((x) => x.turn_no)
          if (!turns.length) throw new Error('没有可归档的轮次：' + (s.error || '该会话没有真实用户轮次'))
          await api('/requests', { method: 'POST', body: { session_id: r.row.id, database_id: r.databaseId, turns, title: '删除前先保存全部轮次' } })
          setMsg({ text: `已为「${r.row.title}」排队保存 ${turns.length} 轮。请打开该对话让 AI 处理其待办；成功录入并整理后再回来删除。未完成前不会自动删原生会话。`, error: false })
          await refresh(); onChanged?.()
        } catch (e) {
          setMsg({ text: e.message, error: true })
        } finally {
          setBusy('')
        }
      }
      const inspectSelected = async () => {
        setBusy('preview'); setMsg({ text: '', error: false }); setPreview(null)
        try {
          const out = await api('/sessions/batch-preview', { method: 'POST', body: { session_ids: [...selected] } })
          setPreview(out)
        } catch (e) {
          setMsg({ text: e.message, error: true })
        } finally {
          setBusy('')
        }
      }

      const download = async () => {
        setBusy('export'); setMsg({ text: '', error: false })
        try {
          const r = await api('/maintenance/export', { method: 'POST', body: { session_ids: [...selected] } })
          const raw = atob(r.archive); const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }))
          const a = document.createElement('a'); a.href = url; a.download = r.filename || 'dsh-conversations.dsh-chat.gz'
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000)
          setMsg({ text: `已生成 ${r.filename}（${fmtBytes(r.bytes)}）。文件只包含所选本地会话的历史、附件与元数据，不包含逐语数据库。`, error: false })
        } catch (e) {
          setMsg({ text: e.message, error: true })
        } finally {
          setBusy('')
        }
      }
      const upload = async (e) => {
        const file = e.target.files?.[0]; e.target.value = ''; if (!file) return
        if (!window.confirm(`导入会话包「${file.name}」（${fmtBytes(file.size)}）？\n\n导入会创建原生会话并归入“导入的对话”工作区；ID 已存在时整包拒绝。请保留当前数据目录备份。`)) return
        setBusy('import'); setMsg({ text: '', error: false })
        try {
          if (file.size > 64 * 1024 * 1024) throw new Error('会话包须不超过 64 MiB；请分批导出')
          const buf = new Uint8Array(await file.arrayBuffer()); let binary = ''
          for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000))
          const r = await api('/maintenance/import', { method: 'POST', body: { archive: btoa(binary) } })
          setMsg({ text: `已导入 ${r.imported?.length ?? 0} 条会话：${(r.imported || []).join('、')}`, error: false })
        } catch (e2) {
          setMsg({ text: e2.message, error: true })
        } finally {
          setBusy(''); await refresh(); onChanged?.()
        }
      }

      if (!d && !rows.length) return h('div', { className: 'dlx-list dlx-tabcontent' }, h(Message, { text: msg.text || '正在盘点会话目录与存储状态…', error: msg.error }))

      const storeById = new Map((d?.local || []).map((r) => [r.id, r]))
      const needsAttention = rows.filter((r) => r.risk?.level !== 'safe').length
      const compressedCount = rows.filter((r) => (storeById.get(r.id) || r).compressed === true).length
      const last = d?.compression?.lastRun

      return h('div', { className: 'dlx-list dlx-tabcontent' },
        h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow', style: { fontSize: 16 } }, '会话管理与存储维护'), h(Btn, { small: true, disabled: !!busy || loading, onClick: manualRefresh }, loading ? '正在刷新…' : '刷新会话与存储状态')),
        h('div', { className: 'dlx-sub' }, '在一个列表里管理 DSH 原生会话：留存提醒、置顶、归档、删除、压缩、解压与跨设备导出。红色/橙色提醒的会话绝不会混在批量清理里静默删除。'),
        h('div', { className: 'dlx-cap' }, 'A = 曾成功录入逐语数据库（不等于没有新增内容）；B = 从未成功录入。DSH 原生归档、置顶、压缩或移动文件都不会让标签变成 A。'),
        h('div', { className: 'dlx-row', style: { margin: '8px 0' } },
          h(Chip, null, `本地会话 ${rows.length} 条`),
          h(Chip, { kind: needsAttention ? 'B' : 'ok' }, `需留意留存 ${needsAttention} 条`),
          h(Chip, { kind: compressedCount ? 'ok' : '' }, `已压缩 ${compressedCount} 条`),
          h(Chip, null, `已选 ${selected.size} 条`)),
        msg.text ? h(Message, { text: msg.text, error: msg.error }) : null,
        loading && !rows.length ? h('div', { className: 'dlx-sub', style: { marginTop: 12 } }, '正在核对会话目录、录入记录与压缩状态，请稍候…') : null,
        h('div', { className: 'dlx-row', style: { margin: '10px 0' } },
          h(Btn, { disabled: !selected.size || !!busy, onClick: inspectSelected }, busy === 'preview' ? '正在检查…' : `检查所选留存（${selected.size}）`),
          preview ? h(Btn, { kind: 'primary', disabled: !preview.safe_ids.length || !!busy, onClick: () => run('batch', () => api('/sessions/batch-delete', { method: 'POST', body: { session_ids: preview.safe_ids, acknowledged_ids: [], backup: true } }), (out) => `批量报告：已清理 ${out.deleted} 个；警告未删除 ${out.blocked.length} 个。${out.blocked.length ? '请在列表中逐个确认。' : ''}`) }, `仅清理 ${preview.safe_ids.length} 个已安全留存项`) : null,
          h(Btn, { disabled: !!busy || !selected.size, onClick: download }, busy === 'export' ? '打包中…' : `导出所选 ${selected.size} 条为 .dsh-chat.gz`),
          selected.size ? h(Btn, { small: true, disabled: !!busy, onClick: () => { setSelected(new Set()); setPreview(null) } }, '清空选择') : null),
        preview ? h('div', { className: 'dlx-card', style: { marginBottom: 10 } }, h('strong', null, '批量删除前分类预览'), h('div', { className: 'dlx-sub' }, preview.note), h('div', { className: 'dlx-row', style: { marginTop: 6 } }, h(Chip, { kind: 'ok' }, `可正常清理 ${preview.safe_ids.length}`), h(Chip, { kind: preview.blocked_ids.length ? 'err' : '' }, `需逐项提醒 ${preview.blocked_ids.length}`)), preview.blocked_ids.length ? h('div', { style: { marginTop: 6 } }, preview.items.filter((x) => x.risk.level !== 'safe').map((x) => h('div', { key: x.id, className: 'dlx-sub' }, `• ${rows.find((r) => r.id === x.id)?.title || x.id} — ${x.risk.code}：${x.risk.reason}`))) : null) : null,
        !loading && !rows.length ? h('div', { className: 'dlx-sub' }, '当前数据目录没有可显示的本地会话。') : null,
        h('div', { className: 'dlx-list' }, rows.map((r) => {
          const risk = r.risk
          const kind = risk.level === 'safe' ? 'ok' : risk.level === 'new_content' ? 'B' : 'err'
          const store = storeById.get(r.id) || r
          const compressed = store.compressed === true
          const missing = store.missing === true
          const storageBusy = busy === 'act:' + r.id
          return h('div', { key: r.id, className: 'dlx-card', style: { display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' } },
            h('input', { type: 'checkbox', checked: selected.has(r.id), disabled: !!busy, onChange: () => toggle(r.id), 'aria-label': `选择 ${r.title}`, title: '选中后可检查留存或导出迁移包', style: { marginTop: 4 } }),
            h('div', { className: 'dlx-grow', style: { flexBasis: 260 } },
              h('div', { className: 'dlx-row' },
                h(Chip, { kind: risk.label === 'A' ? 'A' : 'B', title: risk.label === 'A' ? '曾成功录入数据库' : '从未成功录入数据库' }, risk.label),
                h('strong', { style: { overflowWrap: 'anywhere' } }, r.title),
                r.archived ? h(Chip, null, 'DSH 已归档') : null,
                r.pinned ? h(Chip, null, '已置顶') : null,
                r.running ? h(Chip, { kind: 'B' }, '运行中') : null,
                compressed ? h(Chip, { kind: 'ok' }, '已压缩') : h(Chip, null, '原始存储'),
                missing ? h(Chip, { kind: 'err' }, '索引残项') : null,
                h(Chip, { kind }, risk.level === 'safe' ? '已留存，无新增' : risk.level === 'never' ? '从未录入' : risk.level === 'new_content' ? '录入后有新内容' : '状态待确认')),
              h('div', { className: 'dlx-sub' }, risk.reason),
              h('div', { className: 'dlx-cap' }, `${r.workspace || '未归工作区'} · ${fmtBytes(r.bytes)} · ${fmtTime(r.mtime)} · 最后录入 ${fmtTime(risk.last_saved_at)}${risk.last_saved_seq != null ? ` · 已到 #${risk.last_saved_seq}` : ''}${risk.last_seq != null ? ` · 当前活动 #${risk.last_seq}` : ''}`)),
            h('div', { className: 'dlx-row', style: { justifyContent: 'flex-end', maxWidth: 340 } },
              missing ? null : compressed
                ? h(Btn, { small: true, disabled: !!busy, onClick: () => { if (window.confirm(`解压「${r.title}」回原始会话文件？`)) run('act:' + r.id, () => api('/maintenance/action', { method: 'POST', body: { session_id: r.id, action: 'decompress' } }), '已解压回原始存储。') } }, storageBusy ? '解压中…' : '解压')
                : h(Btn, { small: true, disabled: !!busy || r.running || r.pinned, title: r.running ? '运行中的会话不可压缩' : r.pinned ? '置顶会话受保护，请先取消置顶' : '压缩前由宿主获取写所有权并核对修订', onClick: () => { if (window.confirm(`压缩「${r.title}」？\n\n将打包事件流并删除可重建的投影缓存；若没有可节省空间则保持原样。置顶和运行中的会话不可压缩。`)) run('act:' + r.id, () => api('/maintenance/action', { method: 'POST', body: { session_id: r.id, action: 'compress' } }), (x) => x.skipped === 'noSpaceSaved' ? '该会话压缩收益不足，已跳过并维持原样。' : x.alreadyCompressed ? '该会话已经压缩。' : `压缩完成，节省 ${fmtBytes(x.savedBytes || 0)}。`) } }, storageBusy ? '压缩中…' : '压缩记录'),
              h(Btn, { small: true, disabled: !!busy, onClick: () => run('manage', () => api('/sessions/manage', { method: 'POST', body: { session_id: r.id, action: r.pinned ? 'unpin' : 'pin' } }), '已更新置顶状态。') }, r.pinned ? '取消置顶' : '置顶'),
              h(Btn, { small: true, disabled: !!busy, onClick: () => run('manage', () => api('/sessions/manage', { method: 'POST', body: { session_id: r.id, action: r.archived ? 'unarchive' : 'archive' } }), r.archived ? '已取消 DSH 归档；A/B 标签不变。' : '已交由 DSH 归档；A/B 标签不变。') }, r.archived ? '取消归档' : '归档'),
              h(Btn, { small: true, kind: 'danger', disabled: !!busy, onClick: () => requestDelete(r) }, '删除…')))
        })),
        d ? h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } },
          h('strong', null, '自动压缩旧会话'), h('div', { className: 'dlx-sub' }, '超过指定天数未活跃、未置顶且未运行的本地会话会剥离可重建缓存并压缩留存；0 关闭。当前页每 60 秒检查一次，只处理符合保护条件的记录。'),
          h('div', { className: 'dlx-row' }, h('label', null, '不活跃天数'), h('input', { className: 'dlx-input', style: { width: 100 }, type: 'number', min: 0, max: 36500, step: 1, value: days, onChange: (e) => setDays(e.target.value), 'aria-label': '自动压缩不活跃天数' }), h(Btn, { disabled: !!busy || days === '' || !Number.isInteger(Number(days)), onClick: () => run('save-days', () => api('/maintenance/compression', { method: 'POST', body: { after_days: Number(days) } }), (r) => r.afterDays === 0 ? '自动压缩已关闭。' : `已设置：${r.afterDays} 天未活跃自动压缩。`) }, '保存设置'), h(Btn, { disabled: !!busy, onClick: () => run('run-days', () => api('/maintenance/compression/run', { method: 'POST', body: {} }), (r) => `本轮完成：压缩 ${r.compressed} 条，跳过 ${r.skipped} 条，失败 ${r.errors?.length ?? 0} 条。${(r.errors || []).map((x) => `\n${x.sessionId}: ${x.error}`).join('')}`) }, '立即检查并压缩')),
          last ? h('div', { className: 'dlx-cap' }, `上次自动运行：${fmtTime(last.at)} · 压缩 ${last.compressed} · 跳过 ${last.skipped} · 失败 ${last.errors?.length ?? 0}`) : h('div', { className: 'dlx-cap' }, '本次宿主启动后尚未运行自动压缩。')) : null,
        d ? h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } }, h('strong', null, '跨设备迁移包'), h('div', { className: 'dlx-sub' }, '在上方会话列表勾选要迁移的会话，再点“导出所选…”。导出为 .dsh-chat.gz（最多 1000 条、压缩前不超过 64 MiB）；在新环境用下方入口导入。仅迁移 DSH 原生会话，不迁移逐语数据库。'),
          h('div', { className: 'dlx-row' }, h('label', { className: 'dlx-btn', style: { cursor: busy ? 'default' : 'pointer' } }, busy === 'import' ? '正在导入…' : '选择会话包并导入…', h('input', { type: 'file', accept: '.gz,.dsh-chat.gz,application/gzip', disabled: !!busy, style: { display: 'none' }, onChange: upload }))),
          h('div', { className: 'dlx-cap' }, '导入前请备份当前 DSH 数据目录。迁移包恢复历史、附件及置顶/归档状态，不覆盖逐语数据库里的已有条目。')) : null,
        d ? h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } }, h('strong', null, '其他本地 DSH 来源'), h('div', { className: 'dlx-sub' }, '登记另一个本地 DSH 数据目录用于只读盘点；填写该目录所属宿主的本机地址并通过校验后可连接。逐语不会把未验证的远端删除混入本地留存安全批。'),
          h('div', { className: 'dlx-row' }, h('input', { className: 'dlx-input dlx-grow', placeholder: 'DSH 数据目录绝对路径（含 sessions）', value: sourceHome, onChange: (e) => setSourceHome(e.target.value) }), h('input', { className: 'dlx-input', style: { width: 180 }, placeholder: '显示名称（可选）', value: sourceName, onChange: (e) => setSourceName(e.target.value) })), h('div', { className: 'dlx-row' }, h('input', { className: 'dlx-input dlx-grow', placeholder: '本机宿主地址（可选）http://localhost:端口/', value: sourceEndpoint, onChange: (e) => setSourceEndpoint(e.target.value) }), h(Btn, { disabled: !!busy || !sourceHome.trim(), onClick: () => run('add-source', () => api('/maintenance/sources', { method: 'POST', body: { action: 'add', home: sourceHome.trim(), name: sourceName.trim(), endpoint: sourceEndpoint.trim() } }), '来源已登记。').then((ok) => { if (ok) { setSourceHome(''); setSourceName(''); setSourceEndpoint('') } }) }, '登记来源')),
          (d.remote?.sources || []).map((s) => h('div', { key: s.id, className: 'dlx-row', style: { padding: '7px 0', borderTop: `1px solid ${C.border}` } }, h(Chip, { kind: s.error ? 'err' : s.connected ? 'ok' : '' }, s.error ? '读取失败' : s.connected ? '已连接' : '只读盘点'), h('div', { className: 'dlx-grow' }, h('strong', null, s.name), h('div', { className: 'dlx-cap', style: { overflowWrap: 'anywhere' } }, s.home), s.error ? h('div', { className: 'dlx-cap', style: { color: C.error } }, s.error) : null), h(Btn, { small: true, kind: 'danger', disabled: !!busy, onClick: () => { if (window.confirm(`移除来源「${s.name}」？只移除登记，不删除任何文件。`)) run('remove-source', () => api('/maintenance/sources', { method: 'POST', body: { action: 'remove', source_id: s.id } }), '来源登记已移除。') } }, '移除登记')),
          (d.remote?.sources || []).length === 0 ? h('div', { className: 'dlx-cap' }, '尚未登记其他来源。') : null,
          (d.remote?.sessions || []).slice(0, 100).map((r) => h('div', { key: r.key, className: 'dlx-row', style: { padding: '6px 0', borderTop: `1px solid ${C.border}` } }, h(Chip, { kind: r.readOnly ? '' : 'ok' }, r.sourceName || '远端'), h('div', { className: 'dlx-grow' }, r.title || r.id), h('span', { className: 'dlx-cap' }, `${fmtBytes(r.bytes)}${r.compressed ? ' · 已压缩' : ''}${r.archived ? ' · 已归档' : ''}`))),
          h('div', { className: 'dlx-cap' }, '多来源的异地主机删除/压缩转发不在本版安全批范围内；本版只统一盘点，所有本地压缩、解压、导出与导入均已独立可用。'))) : null,
        d ? h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } }, h('strong', null, '桌面重启辅助'), h('div', { className: 'dlx-sub' }, d.restart.supported ? `当前环境支持：先走宿主优雅关闭并保存会话，再由独立进程拉起桌面。当前运行中会话 ${d.restart.running} 个。` : '当前宿主未以受支持的 Windows 桌面形态运行，无法自动重启；可手动从桌面重开。'),
          d.restart.supported ? h(Btn, { disabled: !!busy || d.restart.restarting, onClick: () => { if (window.confirm('确认重启 DSH 桌面？\n\n请先保存未提交的工作并等待当前回答结束。重启期间页面会暂时断开。')) run('restart', () => api('/maintenance/restart', { method: 'POST', body: {} }), '已请求优雅重启；页面断开属于预期行为，桌面会自动重新打开。') } }, d.restart.restarting ? '正在重启…' : '优雅重启 DSH') : h(Chip, null, '当前环境不支持自动重启')) : null,
        risk ? h(Modal, { title: risk.risk.level === 'never' ? '该会话从未录入数据库' : risk.risk.level === 'new_content' ? '该会话录入后又有新内容' : '保存状态无法完全确认', onClose: () => setRisk(null) }, h('div', { className: 'dlx-list' },
          h('div', { className: 'dlx-dangerbox' }, h('strong', null, risk.row.title), h('div', { className: 'dlx-sub', style: { marginTop: 4 } }, risk.risk.reason), h('div', { className: 'dlx-cap', style: { marginTop: 6 } }, `标签 ${risk.risk.label} · 对话活动位置 ${risk.risk.last_seq ?? '未知'} · 已成功保存到 ${risk.risk.last_saved_seq ?? '—'} · 原生 DSH 归档=${risk.row.archived ? '是' : '否'}（与数据库录入无关）`)),
          h('div', { className: 'dlx-sub' }, '删除会移除 DSH 原生会话记录。逐语中以前成功保存的条目不会因此删除；但尚未保存的部分会随原生日志消失。请明确选择：'),
          h('label', null, h('span', { className: 'dlx-label' }, '“先保存到数据库”的目标'), h('select', { className: 'dlx-select', value: risk.databaseId || '', onChange: (e) => setRisk({ ...risk, databaseId: e.target.value }) }, h('option', { value: '' }, dbs.length ? '选择目标数据库…' : '还没有可用数据库，请先到“数据库目录”创建'), dbs.map((db) => h('option', { key: db.id, value: db.id }, `${db.name} · ${db.code}`)))),
          h('div', { className: 'dlx-row', style: { justifyContent: 'flex-end' } }, h(Btn, { onClick: () => setRisk(null) }, '取消删除'), h(Btn, { disabled: !!busy, onClick: archiveFirst }, '先保存到数据库（排队，稍后删）'), h(Btn, { kind: 'danger', disabled: !!busy, onClick: confirmDelete }, risk.risk.level === 'new_content' ? '仍只保留旧记录并删除' : '不保存仍然删除')))) : null)
    }
    function CurationPanel({ onChanged }) {
      const [runs, setRuns] = useState([]); const [dbs, setDbs] = useState([]); const [sessions, setSessions] = useState([])
      const [selected, setSelected] = useState(new Set()); const [targetId, setTargetId] = useState(''); const [goal, setGoal] = useState('')
      const [archivedOnly, setArchivedOnly] = useState(false); const [query, setQuery] = useState(''); const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(''); const [msg, setMsg] = useState({ text: '', error: false }); const [confirm, setConfirm] = useState(null); const [limits, setLimits] = useState({ concurrency: 1, max_kept_rounds: 24 }); const [executor, setExecutor] = useState(null); const [privacy, setPrivacy] = useState(null)
      const loadRuns = useCallback(async () => { try { const d = await api('/curation?limit=40'); setRuns(d.runs || []); setLimits({ concurrency: d.concurrency || 1, max_kept_rounds: d.max_kept_rounds || 24 }); if (d.executor) setExecutor(d.executor); if (d.privacy) setPrivacy(d.privacy) } catch (e) { setMsg({ text: e.message, error: true }) } }, [])
      const loadPicker = useCallback(async () => {
        setLoading(true)
        try {
          const [s, c] = await Promise.all([api('/sessions'), api('/catalog')])
          setSessions(c.sessions || s.sessions || []); setDbs(c.databases || []); setTargetId((old) => old || c.databases?.[0]?.id || '')
        } catch (e) { setMsg({ text: e.message, error: true }) } finally { setLoading(false) }
      }, [])
      useEffect(() => { loadPicker(); loadRuns(); const timer = setInterval(loadRuns, 2500); return () => clearInterval(timer) }, [loadPicker, loadRuns])
      const q = query.trim().toLowerCase()
      const visible = sessions.filter((r) => (!archivedOnly || r.archived) && (!q || `${r.title}\n${r.workspace}\n${r.id}`.toLowerCase().includes(q)))
      const toggle = (id) => setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })
      const submit = async () => {
        if (!selected.size || !targetId) { setMsg({ text: '请至少勾选一个对话，并选择目标数据库。', error: true }); return }
        setBusy('submit'); setMsg({ text: '', error: false })
        try {
          const titles = Object.fromEntries(sessions.filter((r) => selected.has(r.id)).map((r) => [r.id, r.title]))
          const d = await api('/curation', { method: 'POST', body: { session_ids: [...selected], database_id: targetId, goal, titles } })
          setMsg({ text: d.message, error: false }); setSelected(new Set()); await loadRuns()
        } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') }
      }
      const quickIngest = async (row) => {
        if (!targetId) { setMsg({ text: '请先在上方选择一键入库的目标数据库。', error: true }); return }
        setBusy('quick:' + row.id); setMsg({ text: '', error: false })
        try {
          const d = await api('/curation/one-click', { method: 'POST', body: { session_id: row.id, database_id: targetId, title: row.title || '', goal } })
          setMsg({ text: d.message, error: false }); await loadRuns(); onChanged?.()
        } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') }
      }
      const act = async (key, fn, text) => { setBusy(key); setMsg({ text: '', error: false }); try { await fn(); setMsg({ text: typeof text === 'function' ? text() : text, error: false }); await loadRuns(); onChanged?.() } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') } }
      const changeExecutor = async (mode) => { if (!mode || mode === executor?.setting) return; setBusy('executor'); setMsg({ text: '', error: false }); try { const d = await api('/organizer/config', { method: 'POST', body: { executor: mode } }); setExecutor(d.executor); setMsg({ text: d.message, error: false }); await loadRuns() } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') } }
      const changePrivacy = async (mode) => { if (!mode || mode === privacy?.setting) return; setBusy('privacy'); setMsg({ text: '', error: false }); try { const d = await api('/organizer/privacy', { method: 'POST', body: { mode } }); setPrivacy(d.privacy); setMsg({ text: d.message, error: !d.privacy.effective }); await loadRuns() } catch (e) { setMsg({ text: e.message, error: true }) } finally { setBusy('') } }
      return h('div', { className: 'dlx-tabcontent' },
        h('style', null, CSS),
        h('div', { className: 'dlx-card dlx-list' },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow', style: { fontSize: 16 } }, 'AI 整理并选取入库'), executor ? h(Chip, { kind: executor.effective === 'subagent' ? 'A' : executor.effective === 'unavailable' ? 'err' : '' }, `执行：${EXECUTOR_LABEL[executor.effective] || '待命'}`) : null, h(Chip, { kind: 'A' }, `并行上限 ${limits.concurrency}`), h(Chip, null, `每对话最多选 ${limits.max_kept_rounds} 轮`)),
          h('div', { className: 'dlx-sub' }, '每个对话右侧都有「一键入库」：AI 自行筛选值得留存的轮次、逐轮整理，再把草稿与目标库全部有效知识及本次全部草稿统一查重。只有审核完整覆盖每条草稿且明确给出 JSON 布尔值 keep:true 的不重复新知识才自动写入；缺失、类型错误、重复编号或超出输入预算时，整轮原样停在待审队列，不丢草稿也不自动落库。也可以继续勾选多个对话，走下方的人工核对流程。未选中的轮次保留原文但不生成知识；已有索引卡的轮次会跳过。'),
          executor ? h('div', { className: 'dlx-card', style: { background: C.inset, display: 'grid', gap: 6 } },
            h('label', null, h('span', { className: 'dlx-label' }, '由谁执行 AI 筛选、逐轮整理与查重（全局设置）'), h('select', { className: 'dlx-select', 'aria-label': 'AI 整理执行方式', value: executor.setting, disabled: !!busy, onChange: (e) => changeExecutor(e.target.value) }, [['auto', '自动选择（优先子代理）'], ['subagent', '子代理（必须使用）'], ['direct', '主模型直连']].map(([mode, label]) => h('option', { key: mode, value: mode }, label)))),
            h('div', { className: 'dlx-sub' }, executorHint(executor)),
            h('div', { className: 'dlx-cap' }, `并行仍受 ${limits.concurrency} 个任务的上限约束，并同时遵守 DSH 的子代理并发容量。数据库写入始终由逐语主进程校验后执行，不交给子代理直接修改。`)) : null,
          privacy ? h('div', { className: 'dlx-card', style: { background: C.inset, display: 'grid', gap: 6, marginTop: 8 } },
            h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '模型数据范围与外发披露（点击前请先看）'), h(Chip, { kind: privacy.local_only ? (privacy.effective ? 'ok' : 'err') : 'B' }, privacy.local_only ? (privacy.effective ? '仅本地提供方' : '本地路线不可用') : privacy.local_provider ? '当前路线：本地提供方' : '当前路线：可能是云端')),
            h('div', { className: 'dlx-sub' }, `当前默认路线：${privacy.provider || '未找到'} / ${privacy.model || '未找到'}（下方每个对话行另标出该对话本次真正的目标与是否可提交）`),
            h('div', { className: 'dlx-sub' }, privacy.notice),
            h('div', { className: 'dlx-cap' }, '筛选会发送：' + privacy.categories.screening.join('、') + '。'),
            h('div', { className: 'dlx-cap' }, '逐轮整理会发送：' + privacy.categories.organization.join('、') + '。'),
            h('div', { className: 'dlx-cap' }, '独立查重会发送：' + privacy.categories.review.join('、') + '。'),
            h('div', { className: 'dlx-cap' }, '不会把整库文件、SQL 句柄或工具参数/结果全文交给模型；但对话原文本身可能包含敏感信息，提供方是否在云端由其配置决定。'),
            h('label', null, h('span', { className: 'dlx-label' }, '允许把上述材料发送给哪类模型（全局设置）'), h('select', { className: 'dlx-select', 'aria-label': '模型数据范围', value: privacy.setting, disabled: !!busy, onChange: (e) => changePrivacy(e.target.value) }, [['configured', '当前配置的提供方（可能为云端）'], ['local-only', '仅本地推理提供方（不向其他路线发送）']])),
            h('div', { className: 'dlx-cap' }, `仅本地模式只允许这些提供方路线：${privacy.allowed_local_providers.join('、')}。其他路线会在调用模型前停止，不会自动降级到云端；该模式依赖你已在 DSH 配置真正的本地模型。`),
            privacy.reason ? h('div', { className: 'dlx-cap', style: { color: privacy.effective ? C.secondary : C.error } }, privacy.reason) : null) : null,
          h('div', { className: 'dlx-cap' }, '这里的授权只针对本次操作，不会打开对话日常调用数据库的开关。点击前上方已列明本次外发的数据类别、提供方和模型；一键入库会在模型审核后自动写入，普通多选流程仍逐轮预览等待确认。写入前只保证有批量回滚基线可用（默认每个对话一份、同盘、24 小时自动删除；恢复可能回滚其他对话之后的写入），它不替代“写入备份与恢复”页的可带走完整导出。'),
          h('div', { className: 'dlx-row', style: { marginTop: 4, flexWrap: 'wrap' } },
            h('label', { className: 'dlx-grow', style: { minWidth: 260 } }, h('span', { className: 'dlx-label' }, 'AI 选取与整理的目标（留空使用通用规则）'), h('input', { className: 'dlx-input', value: goal, maxLength: 1200, onChange: (e) => setGoal(e.target.value), placeholder: '例如：只保留长期偏好、项目决定、可复用方法和未完成承诺，忽略寒暄与临时命令' })),
            h('label', { style: { minWidth: 260 } }, h('span', { className: 'dlx-label' }, '目标数据库'), h('select', { className: 'dlx-select', value: targetId, onChange: (e) => setTargetId(e.target.value) }, h('option', { value: '' }, '选择数据库…'), dbs.map((db) => h('option', { key: db.id, value: db.id }, `${db.name} · ${db.code}`)))))),
        msg.text ? h('div', { style: { marginTop: 10 } }, h(Message, { text: msg.text, error: msg.error })) : null,
        h('div', { className: 'dlx-card dlx-list', style: { marginTop: 12 } },
          h('div', { className: 'dlx-row' }, h('strong', { className: 'dlx-grow' }, '选择要交给 AI 筛选的对话'), h('span', { className: 'dlx-cap' }, `已选 ${selected.size} 个`), h(Btn, { small: true, disabled: !!busy || loading, onClick: loadPicker }, loading ? '正在读取…' : '刷新对话列表')),
          h('div', { className: 'dlx-row' },
            h('input', { className: 'dlx-input dlx-grow', value: query, placeholder: '按标题、工作区或会话 ID 筛选', onChange: (e) => setQuery(e.target.value), 'aria-label': '筛选候选对话' }),
            h('label', { className: 'dlx-sub', style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, h('input', { type: 'checkbox', checked: archivedOnly, onChange: (e) => setArchivedOnly(e.target.checked) }), '只看 DSH 原生归档'),
            h(Btn, { small: true, disabled: !visible.length, onClick: () => setSelected((old) => { const next = new Set(old); for (const r of visible) next.add(r.id); return next }) }, '全选当前列表'),
            h(Btn, { small: true, disabled: !selected.size, onClick: () => setSelected(new Set()) }, '清空选择')),
          h('div', { className: 'dlx-cap' }, 'A = 此前已成功保存过原文；B = 从未保存过。本操作会把你勾选对话的真实轮次原文先保存到所选数据库，因此完成后会标为 A；这不等于所有轮次都已整理成知识。'),
          !loading && !sessions.length ? h('div', { className: 'dlx-sub' }, '当前宿主没有返回可选择的对话。') : null,
          !loading && sessions.length && !visible.length ? h('div', { className: 'dlx-sub' }, '当前筛选条件没有匹配的对话。') : null,
          visible.length ? h('div', { style: { maxHeight: 340, overflow: 'auto', display: 'grid', gap: 6, paddingRight: 4 } }, visible.map((r) => h('div', { key: r.id, className: 'dlx-hit', style: { display: 'flex', gap: 9, alignItems: 'flex-start', padding: '8px 10px' } },
            h('input', { type: 'checkbox', checked: selected.has(r.id), onChange: () => toggle(r.id), 'aria-label': `选择 ${r.title}`, style: { marginTop: 5 } }),
            h('div', { className: 'dlx-grow' }, h('div', { className: 'dlx-row' }, h(Chip, { kind: r.risk?.label === 'A' ? 'A' : 'B' }, r.risk?.label || 'B'), h('strong', { className: 'dlx-grow' }, r.title || r.id), r.archived ? h(Chip, null, 'DSH 已归档') : null, r.pinned ? h(Chip, null, '置顶') : null, r.running ? h(Chip, { kind: 'B' }, '运行中') : null),
              h('div', { className: 'dlx-cap' }, `${r.workspace || '未归工作区'} · ${fmtBytes(r.bytes)} · ${fmtTime(r.mtime)} · ${r.risk?.level === 'safe' ? '已留存且无新增' : r.risk?.level === 'never' ? '从未入库' : r.risk?.level === 'new_content' ? '入库后有新内容' : '留存状态待确认'}`),
              r.ai_privacy ? h('div', { className: 'dlx-cap', style: { color: r.ai_privacy.effective ? C.secondary : C.error } }, `本次外发到：${r.ai_privacy.provider || '未找到'}/${r.ai_privacy.model || '未找到'} · ${r.ai_privacy.local_only ? (r.ai_privacy.effective ? '仅本地模式允许' : '仅本地模式会阻止提交') : r.ai_privacy.local_provider ? '本地提供方' : '当前配置提供方（可能云端）'}`) : null),
            h(Btn, { small: true, kind: 'primary', disabled: !!busy || !targetId || r.ai_privacy?.effective === false, title: !targetId ? '请先选择目标数据库' : r.ai_privacy?.effective === false ? r.ai_privacy.reason : `把本轮对话材料交给 ${r.ai_privacy?.provider || '当前配置'} / ${r.ai_privacy?.model || '模型'} 筛选、整理、查重后自动写入 ${dbs.find((db) => db.id === targetId)?.name || '所选数据库'}；完整材料与预算不足时停在待审`, onClick: () => quickIngest(r) }, busy === 'quick:' + r.id ? '正在提交…' : '一键入库')))) : null,
          h('div', { className: 'dlx-row', style: { justifyContent: 'flex-end' } },
            h(Btn, { kind: 'primary', disabled: !!busy || !selected.size || !targetId || sessions.some((r) => selected.has(r.id) && r.ai_privacy?.effective === false), onClick: submit }, busy === 'submit' ? '正在提交…' : `让 AI 并行筛选并整理所选 ${selected.size} 个对话`))),
        h('div', { className: 'dlx-row', style: { margin: '18px 0 8px' } }, h('strong', { className: 'dlx-grow', style: { fontSize: 16 } }, 'AI 筛选与整理记录'), h('span', { className: 'dlx-cap' }, '每 2.5 秒自动刷新；关闭页面后后台任务继续')),
        !runs.length ? h('div', { className: 'dlx-card dlx-sub' }, '还没有 AI 筛选任务。在上方勾选对话并选择目标库即可开始。') : h('div', { className: 'dlx-list' }, runs.map((run) => {
          const items = run.items || []; const kept = items.filter((i) => i.decision === 'keep'); const skipped = items.filter((i) => i.decision === 'skip')
          const count = (status) => items.filter((i) => i.status === status).length
          const pendingIds = items.filter((i) => i.status === 'awaiting_confirmation' && i.operation_id).map((i) => i.operation_id)
          const active = ['queued', 'screening', 'organizing'].includes(run.status); const good = ['applied', 'completed'].includes(run.status); const bad = ['failed', 'partial', 'rejected'].includes(run.status)
          return h('div', { key: run.id, className: 'dlx-card dlx-list' },
            h('div', { className: 'dlx-row' }, h(Chip, { kind: good ? 'ok' : bad ? (run.status === 'partial' ? 'B' : 'err') : run.status === 'cancelled' ? '' : 'B' }, LABEL(CURATION_STATUS, run.status)), h('strong', { className: 'dlx-grow' }, run.session_title || run.session_id), run.auto_apply ? h(Chip, { kind: 'A' }, '一键入库 · AI 自主查重') : null, workerLabel(run) ? h(Chip, { kind: run.executor === 'subagent' ? 'A' : '' }, workerLabel(run)) : null, h(Chip, { kind: 'A' }, run.database_code || run.database_name || ''), h('span', { className: 'dlx-cap' }, fmtTime(run.created_at))),
            h('div', { className: 'dlx-cap' }, `对话 ${run.session_id} · 共 ${items.length || run.total_rounds || 0} 轮 · AI 选中 ${kept.length} 轮 · 未纳入 ${skipped.length} 轮 · 已入库 ${count('applied')} · 等待确认 ${count('awaiting_confirmation')} · 整理中 ${count('queued') + count('running') + count('pending')} · 失败 ${count('failed')} · 已拒绝 ${count('rejected')}`),
            run.goal ? h('div', { className: 'dlx-sub' }, `留存目标：${run.goal}`) : null,
            h('div', { className: 'dlx-sub' }, run.status === 'queued' ? (executor?.effective === 'subagent' ? '已排队，等待并行工作槽或子代理空位。' : '已排队，等待并行工作槽。') : run.status === 'screening' ? `${run.executor === 'subagent' ? workerLabel(run) : 'AI'} 正在阅读紧凑的轮次目录并选取值得留存的轮次；不会把所有轮次都当作知识。` : run.status === 'organizing' ? (run.auto_apply ? `AI 正在逐轮整理，完成后还会统一审核查重：仅当完整审核包（全库有效知识＋本次全部草稿）未超预算时才调用审核员；只有每条草稿都有明确布尔决定才自动写入确认不重复的新知识，任何缺项、错项或超预算都会原样停在待审。${run.executor === 'subagent' ? '整理与审核由独立无工具子代理执行。' : ''}` : `AI 正在并行整理选中的轮次；最多 ${limits.concurrency} 个任务同时运行，完成一个就补下一个。${run.executor === 'subagent' ? '每个整理任务运行在各自的 DSH 子代理会话里（专用无业务工具预设），列表下方会标出实际执行者。' : ''}`) : run.status === 'awaiting_confirmation' ? '有整理结果等待你审阅，或自动查重决定不完整已安全停在待审。确认前知识条目尚未写入；原文已归档。' : run.status === 'applied' ? (run.auto_apply ? '一键入库完成：AI 审核后确认不重复的新知识已写入，明确重复的草稿已跳过；原文与跳过的轮次保留。' : 'AI 选中的轮次已全部整理入库；你跳过的轮次仍只有原文。') : run.status === 'completed' ? (run.auto_apply ? '一键入库审核完成：没有需要新写入的知识，已有内容和原文保留。' : '筛选完成，没有需要新整理的轮次。') : run.status === 'partial' ? '部分轮次已完成，仍有失败或被拒项；可以只重试未完成项。' : run.status === 'rejected' ? '选中的整理写入已被拒绝，原文保留。' : run.status === 'cancelled' ? '任务已取消；已经写入的内容和原始归档不会被回滚。' : '任务没有完成，原文仍保留在目标数据库。'),
            run.error ? h('div', { style: { color: C.error, fontSize: 12, whiteSpace: 'pre-wrap' } }, run.error) : null,
            kept.length ? h('div', { style: { display: 'grid', gap: 4, borderTop: `1px solid ${C.border}`, paddingTop: 7 } }, kept.map((i) => h('div', { key: i.id, className: 'dlx-row', style: { alignItems: 'flex-start' } }, h(Chip, { kind: i.status === 'applied' ? 'ok' : i.status === 'failed' || i.status === 'rejected' ? 'err' : 'A' }, LABEL(CURATION_ITEM_STATUS, i.status)), h('div', { className: 'dlx-grow' }, h('strong', null, `第 ${i.turn_no} 轮${i.title ? ` · ${i.title}` : ''}`), h('div', { className: 'dlx-cap' }, `AI 保留理由：${i.reason || '值得长期留存'}${workerLabel(i) ? ` · 执行：${workerLabel(i)}` : ''}${i.error ? ` · ${i.error}` : ''}`))))) : null,
            skipped.length ? h('div', { style: { borderTop: `1px solid ${C.border}`, paddingTop: 7 } }, h('div', { className: 'dlx-cap', style: { fontWeight: 650 } }, `AI 未选中的轮次（${skipped.length}）`), h('div', { style: { display: 'grid', gap: 3, maxHeight: 170, overflow: 'auto' } }, skipped.map((i) => h('div', { key: i.id, className: 'dlx-cap' }, `第 ${i.turn_no} 轮${i.title ? ` · ${i.title}` : ''} — ${i.reason || '本次不纳入知识库'}`)))) : null,
            h('div', { className: 'dlx-row' },
              pendingIds.length && !run.auto_apply ? h(Btn, { small: true, kind: 'primary', disabled: !!busy, onClick: () => setConfirm({ sessionId: run.session_id, ids: pendingIds }) }, `查看差异并一次确认 ${pendingIds.length} 项`) : null,
              ['failed', 'partial', 'rejected'].includes(run.status) ? h(Btn, { small: true, disabled: !!busy, onClick: () => act('retry:' + run.id, () => api('/curation/retry', { method: 'POST', body: { id: run.id } }), '已重试未完成轮次，AI 只处理失败或被拒项，不会重复已入库内容。') }, '重试未完成项') : run.auto_apply && run.status === 'awaiting_confirmation' && /自动查重未自动放行/.test(run.error || '') ? h(Btn, { small: true, disabled: !!busy, title: '复用全部已生成草稿，只重新做完整查重；不会重复筛选或整理。', onClick: () => act('retry:' + run.id, () => api('/curation/retry', { method: 'POST', body: { id: run.id } }), '已复用现有草稿重新发起完整审核；若模型或预算仍不满足，会再次停在待审，不会自动写入。') }, '重新审核（不重新整理）') : null,
              ['queued', 'screening', 'organizing', 'awaiting_confirmation'].includes(run.status) ? h(Btn, { small: true, kind: 'danger', disabled: !!busy, onClick: () => act('cancel:' + run.id, () => api('/curation/cancel', { method: 'POST', body: { id: run.id } }), '已取消该筛选任务；已写入的内容保留。') }, '取消任务') : null))
        })),
        confirm ? h(BatchConfirmDialog, { key: confirm.ids.join(','), sessionId: confirm.sessionId, operationIds: confirm.ids, onClose: () => { setConfirm(null); loadRuns(); onChanged?.() }, onApplied: () => { loadRuns() } }) : null)
    }

    function LedgerOverlay({ onClose }) {
      const [tab, setTab] = useState('databases')
      return h(Modal, { wide: true, title: '逐语数据库', onClose },
        h('div', { className: 'dlx-row', style: { padding: '14px 18px 0', flex: 'none' } }, h('div', { className: 'dlx-grow' }, h('strong', { style: { fontSize: 17 } }, '逐语 · 本地知识档案柜'), h('div', { className: 'dlx-cap' }, '原始存档与 SQLite 留在本机；AI 筛选、整理、查重会把明示的材料交给模型提供方，不代表本地推理。DSH 原生归档 ≠ 已录入数据库；A/B 只看是否成功录入，覆盖是否完整另见删除前核验。')), h(Btn, { small: true, ghost: true, onClick: onClose, 'aria-label': '关闭逐语数据库' }, '✕')),
        h('div', { className: 'dlx-tabs', role: 'tablist' }, [['databases', '数据库目录与主动搜索'], ['curation', 'AI 整理选取入库'], ['sessions', '会话管理与存储维护'], ['backups', '回滚基线与完整导出']].map(([id, label]) => h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, className: `dlx-tab ${tab === id ? 'on' : ''}`, onClick: () => setTab(id) }, label)), h('span', { style: { flex: 1 } })),
        tab === 'databases' ? h('div', { style: { display: 'contents' } },
          h('style', null, CSS), h(DatabasePanel, { onChanged: () => {} })) : h('div', { key: tab, className: 'dlx-tabbody', role: 'tabpanel', 'aria-label': '逐语数据库内容' }, tab === 'curation' ? h(CurationPanel, { onChanged: () => {} }) : tab === 'sessions' ? h(SessionMaintenancePanel, { onChanged: () => {} }) : h(BackupPanel)))
    }

    function LedgerSidebarAction({ wide }) {
      const [open, setOpen] = useState(false)
      return h(React.Fragment, null, h('style', null, CSS), h('button', { type: 'button', className: 'dlx-sidebtn', title: '逐语数据库 · 浏览、搜索与管理', 'aria-label': '逐语数据库', onClick: () => setOpen(true) }, h('span', { 'aria-hidden': true, style: { fontSize: 16 } }, '▤'), wide ? h('span', null, '逐语数据库') : null), open ? h(LedgerOverlay, { onClose: () => setOpen(false) }) : null)
    }

    return {
      name: PACKAGE,
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({ name: 'conversation.view', id: 'dialogue-ledger', order: 64, label: () => '逐语台账' }, LedgerConversationView)), 'dialogue-ledger.conversation-view')
        ctx.effect(() => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'dialogue-ledger.manage', order: 210 }, LedgerSidebarAction)), 'dialogue-ledger.sidebar-action')
        ctx.effect(() => ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'dialogue-ledger.quick-delete', order: 290 }, SidebarQuickDelete)), 'dialogue-ledger.row-quick-delete')
        ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({ name: 'conversation.hero.options', id: 'dialogue-ledger-session-switch', order: 20 }, LedgerHeroSwitch)), 'dialogue-ledger.hero-switch')
      },
      _internals: { API, C, ConfirmDialog, BatchConfirmDialog, PermissionDialog, LedgerConversationView, LedgerHeroSwitch, LedgerOverlay, DatabasePanel, SessionMaintenancePanel, BackupPanel, CurationPanel },
    }
  },
})
