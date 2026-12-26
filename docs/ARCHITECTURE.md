# 逐语 v2 架构

## 分层

1. **DSH 宿主半** `index.js`：仅注册 9 个 AI 工具、`session/event` 监听与同源 HTTP fetch 路由；不再无条件镜像所有会话。
2. **控制面** `src/catalog.js`：`catalog.sqlite3`。虚拟目录是纯数据关系；数据库路径独立；会话策略与可访问范围默认拒绝。
3. **内容库** `src/store.js`：每个数据库独立 SQLite。`raw_events` 是原文权威，`rounds` 是可重建的索引投影，`round_entries` 是整理结果。旧 v1 表保留兼容。
4. **编排** `src/hub.js`：调用文档、目录暗号、逐层读取、手动保存请求、入档进度、变更预览、信任备份、操作应用、恢复。
5. **AI 外观** `src/tools.js`：9 个工具只接受当前 agent 的 sessionId，所有范围判定在 hub/catalog，不信任模型传入的其他会话。
6. **浏览器半** `client.js`：原生 `window.__ModuleLoader__.load`、React 来自宿主；注册 conversation.view、sidebar.footer.action、sidebar.workspaces.session.row.action。不使用 iframe、不读取别的插件 DOM。
7. **同源接口** `src/server.js`：`/api/dialogue-ledger/*`，只由插件客户端与验证调用。没有独立开放端口。
8. **会话管理** `src/manager.js`：风险判定 + vendored prune 的文件系统删除/工作区操作。

## 写入安全边界

- AI 没有任何直接 SQL 或直接写 DB 文件工具。
- `ledger_archive_request` 写原文属于用户在界面手动勾选后授权的保存；不写知识卡片。请求 session 必须匹配调用会话。
- `ledger_organize` / `ledger_write` 只能提出操作：控制面 `operations(status=pending)` 保存预览与待执行 payload。
- 非信任：工具只返回 `requires_confirmation`。必须用户通过同源 UI `/operations/confirm` 确认。
- 信任：只属于 `session_policies.trust_mode` 当前会话，AI 无工具修改它；用户只能在弹窗确认时或设置中显式开，随时可关。
- 应用任何操作前均生成整库备份并校验成功，再执行；如果写入抛错标 failed，不吞掉备份或错误。
- 删除知识为软归档；删除会话只能走 manager 风险检查，未确认不调用文件系统删除。

## 权限边界

- 用户界面 Browsing/Search/Read 不受 AI 开关约束：这是用户自己的数据。
- AI 的 catalog/guide/browse/read/search/write 均要求 `ai_enabled` 且具体 db 在 `session_access`。
- 目录只展示通向允许库的祖先；未授权目录暗号报拒绝；搜索只在允许库集合内；写只允许当前会话来源条目。
- 读取层选择只改变送入上下文的投影，不改 raw_events。

## 兼容与回滚

- v1 的 `messages/entries/entry_evidence` 与原 `LedgerStore` 方法保留，旧库打开自动加表/列并标 schema_version 2；不删除旧记录。
- 新自动模式不再让所有历史对话静默进入默认库。旧 v1 已归档记录仍存在，A/B 只根据 v2 `archive_progress` 成功记录计算；若要重新计入需走手动/自动归档流程。
- 上游 prune 的原始 tgz 与 profile 安装保持不变，可回滚；逐语不删除旧包。

## 待完成的适配

上游完整 `apply()` 还含自动压缩定时器、跨来源、会话包与桌面重启。它们目前没有逐语自己的宿主路由/测试。下一步应在 `manager.js` 中实例化 vendored `createConversationMaintenance` 等组件，显式路由并对其文件操作做同样的用户确认，补真实集成测试后再宣称取代完成。
