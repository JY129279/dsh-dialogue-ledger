# 逐语 v2 架构

## 分层

1. **DSH 宿主半** `index.js`：仅注册 9 个 AI 工具、`session/event` 监听与同源 HTTP fetch 路由；不再无条件镜像所有会话。监听器先同步归档原文，再把 `turn/end` 通知交给后台整理器。
2. **控制面** `src/catalog.js`：`catalog.sqlite3`。虚拟目录是纯数据关系；数据库路径独立；会话策略与可访问范围默认拒绝。
3. **内容库** `src/store.js`：每个数据库独立 SQLite。`raw_events` 是原文权威，`rounds` 是可重建的索引投影，`round_entries` 是整理结果。旧 v1 表保留兼容。
4. **编排** `src/hub.js`：调用文档、目录暗号、逐层读取、手动保存请求、入档进度、变更预览、信任备份、操作应用、恢复，以及写入备份的 24 小时保留期、自动清理和手动删除。
5. **后台整理** `src/organizer.js`：有界并行调度器。消费 `organizer_jobs`（自动/手动逐轮整理）、`curation_runs`（整段对话筛选）和 `curation_items`（筛选选中的逐轮整理）三种持久任务。实时原文落库后，在完整回合结束时用有界输入调用主模型直连或真实 DSH 子代理，校验结构化结果，再走同一个 `proposeOrganize` 写入闸门。手动标记的请求也由后台先归档原文，再为所选每轮排整理任务，不依赖当前对话下一次调用工具。
6. **AI 外观** `src/tools.js`：9 个工具只接受当前 agent 的 sessionId，所有范围判定在 hub/catalog，不信任模型传入的其他会话。
7. **浏览器半** `client.js`：原生 `window.__ModuleLoader__.load`、React 来自宿主；注册 conversation.view、sidebar.footer.action、sidebar.workspaces.session.row.action。不使用 iframe、不读取别的插件 DOM。界面把协议枚举译成中文，内部字段名只作为悬停提示。
8. **同源接口** `src/server.js`：`/api/dialogue-ledger/*`，只由插件客户端与验证调用。没有独立开放端口。`/session` 与 `/curation` 返回后台任务状态及当前整理执行者，`/organizer/retry` 重排失败或取消任务，`/organizer/config` 持久化全局执行偏好。
9. **会话管理** `src/manager.js`：风险判定 + vendored prune 的文件系统删除/工作区操作；`createEmbeddedRuntime` 绑定同一副本的压缩/解压、会话包、自动压缩、来源盘点、桌面重启和 agent 生命周期跟踪。

## 写入安全边界

- AI 没有任何直接 SQL 或直接写 DB 文件工具。
- `ledger_archive_request` 写原文属于用户在界面手动勾选后授权的保存；不写知识卡片。请求 session 必须匹配调用会话。
- `ledger_organize` / `ledger_write` 只能提出操作：控制面 `operations(status=pending)` 保存预览与待执行 payload。
- 非信任：工具只返回 `requires_confirmation`。必须用户通过同源 UI `/operations/confirm`（单条）或 `/operations/confirm-batch`（多条一次确认）确认。批量接口先整批校验会话归属、ID 存在与数量上限，再开始任何写入；对已处理项只跳过，不重复执行。
- 信任：只属于 `session_policies.trust_mode` 当前会话，AI 无工具修改它；用户只能在弹窗确认时或设置中显式开，随时可关。
- 应用任何操作前均生成整库备份并校验成功，再执行；如果写入抛错标 failed，不吞掉备份或错误。批量确认逐项走同一个 `applyOperation` 闸门，因此每条各有完整快照、校验和与独立结果；一条失败只标记该条，其余条目继续。SQLite 写入事务仍由 `node:sqlite` 同步执行并按创建顺序提交，不把同库写入伪装成多线程并发；真正的并行用于独立模型调用，一次 HTTP 请求与一次确认即可完成整批。
- 写入备份是临时恢复点：`BACKUP_RETENTION_MS = 24h`，以 `backups.created_at` 计算到期，`created_at + 24h <= 当前时间` 即可清理。宿主启动先扫一次以覆盖停机期间到期的快照，并在每次新增、删除或清理后按最早到期时间重排 `unref` 定时器。自动清理和 `POST /api/dialogue-ledger/backups/delete` 共用同一删除闸门：只允许 `backups/` 的直接子文件，拒绝目录、越界路径或失控的目录元数据；先卸载快照文件，成功或文件本已不存在时才移除 `backups` 记录。删除失败保留记录并退避重试。操作历史里的 `backup_id` 是审计引用，不保证已过期的恢复点仍可恢复。手动或自动删除只影响选择/到期的写入备份，不删除正在使用的数据库、已写入内容或 `.before-restore-*` 留存副本。
- 删除知识为软归档；删除会话只能走 manager 风险检查，未确认不调用文件系统删除。
- 后台整理不是新的写权限：它只调用 `proposeOrganize`。非信任时停在 `awaiting_confirmation`；信任时 `applyOperation` 先做 `VACUUM INTO` 整库快照并记 SHA-256，再写索引卡/知识条目。原文归档与 AI 知识写入是两条授权路径。
- 自动模型整理只在 `mode=automatic`、`ai_enabled=true`、目标库存在且该轮从生效位置之后开始时排队；输入固定上限，不把整轮巨型工具输出直接灌给模型。原始 `raw_events` 永不裁剪。

## 并行调度与 AI 选取入库

- 工作槽默认 3、可配置 1–8；领取任务/更新状态是事件循环上的同步短操作，模型流是异步 I/O。每个任务独立 `AbortController`，停止时统一中止并把中断行重新排队。筛选完成的同一轮询会立即补槽运行其生成的逐轮整理任务，不需要重新发请求。
- 2.3.0 的执行路由只决定由谁产出候选整理结果：`auto` 在 DSH `subagents` 服务、`spawn` 提供器和存活主代理都可用时选真实子代理，否则回退原来的直接模型调用；`subagent` 要求必须有真实子代理；`direct` 不创建子代理。设置存 `settings.organizer_executor`，任务进行中不改写已选方式，新任务读取最新设置。
- 子代理通过 `ctx.subagents.startActivation({ provider:'spawn', parent, prompt, signal, delivery:'caller', maxDepth:0, agentOptions, outputSchema })` 启动。`parent` 优先取任务来源会话的存活根代理，否则取任一存活 DSH 根代理；任务输入只有整理器生成的紧凑投影和明确的数据隔离约束，不附父对话历史。`delivery:'caller'` 让逐语自行等待并释放，不向父对话投递完成消息。支持的提供器用 `ORGANIZATION_OUTPUT_SCHEMA` / `SCREENING_OUTPUT_SCHEMA` 结构化返回，否则解析最终文本；应用侧归一化与校验从不省略。每次运行无论成功、失败、超时、取消或宿主卸载都调用 `dispose()` 释放子代理槽。
- `capacityOf(parent)` 在领取前探测 DSH 子代理树实时容量；若在领取与 `startActivation` 准入之间被其他成员占满，`ACTIVATION_LIMIT_REACHED` 转为等待下一轮询，相关任务回到 queued、不标失败、不计有效尝试。`organizer_jobs` 与 `curation_runs/items` 增补 `executor / subagent_id / subagent_name` 便于界面和重试追溯。旧控制面读取 `PRAGMA table_info` 后只增列，不重写旧行。
- 用户在管理面板勾选对话和目标库是一次显式策展授权：插件先读取原生会话并把真实用户轮次原文幂等归档，再由模型根据紧凑目录返回 `decisions[{turn_no,keep,title,reason}]`。只接受实际候选轮次整数；缺失决定按跳过，保留数量有上限，已有卡片的轮次不送模型。
- 筛选不是写入知识：`curation_items` 记录保留/跳过与理由。保留项调用独立整理输入，校验后由 `hub.proposeOrganize(..., { curationRunId })` 创建同一 `operations` 预览；活动任务的来源会话与目标库被固定，越过常规 `ai_enabled` 的只是这次用户明确发起的读取，不授予持续读取或直接 SQL。非信任停在确认；信任模式仍由 `applyOperation` 强制备份后写入。
- 新表仅通过 `CREATE TABLE IF NOT EXISTS` 增补，2.3.0 的执行者列通过受控 `ALTER TABLE … ADD COLUMN` 追加，存量控制面无损迁移。已应用项不会因重试重复写入；失败/被拒项重试只清除其旧预览并重新排队。取消中止活跃请求（含子代理的 AbortSignal）、拒绝仍待确认的预览，已应用事务与原始归档不回滚。

## 权限边界

- 用户界面 Browsing/Search/Read 不受 AI 开关约束：这是用户自己的数据。
- AI 的 catalog/guide/browse/read/search/write 均要求 `ai_enabled` 且具体 db 在 `session_access`。
- 目录只展示通向允许库的祖先；未授权目录暗号报拒绝；搜索只在允许库集合内；写只允许当前会话来源条目。
- 读取层选择只改变送入上下文的投影，不改 raw_events。

## 兼容与回滚

- v1 的 `messages/entries/entry_evidence` 与原 `LedgerStore` 方法保留，旧库打开自动加表/列并标 schema_version 2；不删除旧记录。
- 新自动模式不再让所有历史对话静默进入默认库。旧 v1 已归档记录仍存在，A/B 只根据 v2 `archive_progress` 成功记录计算；若要重新计入需走手动/自动归档流程。
- 上游 prune 的原安装与原始 tgz 保持不变；仅在桌面 profile 将独立实例设为 `disabled: true`，逐语已接管全部本地会话管理入口，需要时可恢复原条目回滚。
- `raw_events.raw_json` 是轮次归属权威。`ingestEvent` 接受手动回填的显式 turn，实时缺省只允许游标单调不减；打开库时 `repairTurnAssignments()` 按原始事件修正误归属，并重置受影响轮次的起止事件与字节统计，同时保留已标注卡片文本。

## 内置存储维护边界

- 同源路由 `/maintenance*` 管理压缩设置、立即压缩、单条压缩/解压、导出、导入、来源与重启；不转发上游未经留存检查的删除路由。
- 维护操作与删除共用 vendored `withHomeMutation` 队列。压缩前核对来源修订与写所有权；运行中/仍被宿主加载的记录不会通过压缩；置顶记录由自动策略跳过。
- 压缩产生原生 `.dsh-conversation.gz` 与摘要；读取拦截在宿主 `open()` 时透明恢复。刚解压/访问的记录会更新访问标记，自动策略不会马上把它再次压回。
- 导出只包含所选原生会话历史、附件、置顶归档状态；导入创建新原生会话并归到“导入的对话”，ID 冲突整包拒绝。逐语 SQLite 数据库需要单独备份，二者不混为一体。
- 其他已登记来源可只读盘点；跨宿主写操作需由该宿主自己的留存检查实现，本版不把未知远端风险归为本机安全。
