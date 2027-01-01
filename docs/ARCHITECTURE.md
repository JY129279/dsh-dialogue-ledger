# 逐语 v2 架构

> **v2.5.0 加固说明（优先于下文早期版本的描述）**：本文其余部分保留了 2.1–2.4 的设计脉络，其中涉及“恢复点”“截取最近 500 条”“遗漏决定按保留”“子代理仅靠提示词约束”“高水位即安全”的段落是旧实现，已由本节和 [2.5.0 发布说明](RELEASE-2.5.0.md) 取代。
>
> - **原文完整性证明**：`catalog.archive_coverage(session_id,database_id,turn_no,start_seq,end_seq,event_count,digest,origin,verified_at)` 保存逐轮清单；`LedgerStore.archiveCoverageForTurn` 从内容库真实 `raw_events` 重算，`LedgerHub.verifyArchiveCoverage` 同时比对源日志、清单与库内实际行的范围、数量、SHA-256。`riskFor` 不再用 `last_saved_seq` 或墙钟时间判断 safe；旧版只有 `archive_progress` 的记录为 `PARTIAL_ARCHIVE`，篡改/丢失为 `ARCHIVE_UNVERIFIED`，有任何空洞或新增内容都需确认。`archive_progress` 仅保留进度与 A/B 兼容展示。
> - **子代理运行时隔离**：`LedgerOrganizer.#ensureIsolatedPreset` 通过宿主 `agentPresets.register({ id:'dialogue-ledger-tool-free-organizer', plugins:[] })` 注册空组合，`startActivation` 显式传该 `agentPreset`；要求 provider `capabilities.agentPreset === true` 且支持 `outputSchema`。`SUBAGENT_GUARD` 仅作纵深提示，不再是隔离依据。`auto` 在隔离不可用/注册失败时退回无业务工具的主模型直连，`subagent` 明确失败。停止/HMR 释放预设注册。
> - **一键查重失败关闭**：`LedgerStore.listAllActiveRoundEntries()` 返回全库有效知识；`buildDedupInput(drafts,existing,{maxChars})` 完整列出全部标题正文，超过上限抛 `DEDUP_INPUT_OVER_BUDGET`，绝不截断或调用审核模型。`normalizeDedup` 只接受 `typeof keep === 'boolean'`；缺项、错型、重复 draft_id 均为无有效决定。自动循环对整轮先分类：有任何未决条目则整轮保持 `awaiting_confirmation` 与原待审操作不动；只有整轮每条均显式决定才按 true 保留 / false 剔除。畸形响应结构/超预算标为待审并可在修复后只重跑审核；模型调用错误仍是 failed 且零写入。所有写入继续经回滚基线与原子提交。
> - **命名与长期留存**：用户界面及工具说明把临时快照称为“批量回滚基线”，明示复用会回滚同期其他对话的后续写入、同盘保存、默认 24 小时自动删除、不是长期备份。`LedgerHub.exportDatabase` 产生可带走的独立 SQLite 文件并返回 SHA-256；`LedgerHub.importDatabase` 在私有未登记文件中只读校验大小、SQLite 魔数、可选哈希、`integrity_check` 与必要表，再作为新库登记，不覆盖原库。
> - **外发披露与仅本地门禁**：`LedgerOrganizer.privacyStatus` 返回当前 provider/model、各阶段具体外发类别和本地路线判定；`setPrivacy('local-only')` 后 `#route` 在任何模型调用前拒绝不在 `KNOWN_LOCAL_PROVIDERS` 或 `organizerLocalProviders` 白名单中的路线，不自动降级云端。原始 SQLite 本地保存与模型推断位置分开说明；模式依赖宿主实际配置的本地模型，不是插件内置推理。

## 分层

1. **DSH 宿主半** `index.js`：注册 9 个 AI 工具、数据库路由提示、`session/event` 监听与同源 HTTP fetch 路由；不再无条件镜像所有会话。监听器先同步归档原文，再把 `turn/end` 通知交给后台整理器。`src/routing.js` 向 `systemPrompt` 的 `TOOLS_SDK` 位置添加静态发现说明与会话级动态快照：后者通过 `AssembleContext.session` 读取本会话权限，仅在非子代理且 AI 访问已开启时列出获授权库的紧凑目录元数据，并在漏收 `session/created` 时补用新对话默认访问。真正的权限、范围与读写规则仍由工具实时返回的 `ledger_catalog` 与 hub 守卫决定。
2. **控制面** `src/catalog.js`：`catalog.sqlite3`。虚拟目录是纯数据关系；数据库路径独立；会话策略与可访问范围默认拒绝。
3. **内容库** `src/store.js`：每个数据库独立 SQLite。`raw_events` 是原文权威，`rounds` 是可重建的索引投影，`round_entries` 是整理结果。旧 v1 表保留兼容。
4. **编排** `src/hub.js`：调用文档、目录暗号、逐层读取、手动保存请求、入档进度、变更预览、信任备份、操作应用、恢复，以及写入备份的 24 小时保留期、自动清理和手动删除。
5. **后台整理** `src/organizer.js`：有界并行调度器。消费 `organizer_jobs`（自动/手动逐轮整理）、`curation_runs`（整段对话筛选）和 `curation_items`（筛选选中的逐轮整理）三种持久任务。实时原文落库后，在完整回合结束时用有界输入调用主模型直连或真实 DSH 子代理，校验结构化结果，再走同一个 `proposeOrganize` 写入闸门。手动标记的请求也由后台先归档原文，再为所选每轮排整理任务，不依赖当前对话下一次调用工具。
6. **AI 外观** `src/tools.js` + `src/routing.js`：9 个工具只接受当前 agent 的 sessionId，所有范围判定在 hub/catalog，不信任模型传入的其他会话；路由提示让模型发现已安装的逐语数据库，会话快照用 `LedgerHub.routingSnapshot` 给出当前授权库的名称、暗号、说明和关键词，并要求可能依赖既往资料时优先检索。元数据经归一化并按 JSON 数据注入（关闭插值，最多 20 个库），权限、范围、内容与写入继续以工具实时返回及服务端守卫为准。
7. **浏览器半** `client.js`：原生 `window.__ModuleLoader__.load`、React 来自宿主；注册 conversation.view、sidebar.footer.action、sidebar.workspaces.session.row.action。不使用 iframe、不读取别的插件 DOM。界面把协议枚举译成中文，内部字段名只作为悬停提示。
8. **同源接口** `src/server.js`：`/api/dialogue-ledger/*`，只由插件客户端与验证调用。没有独立开放端口。`/session` 与 `/curation` 返回后台任务状态及当前整理执行者，`/organizer/retry` 重排失败或取消任务，`/organizer/config` 持久化全局执行偏好。
9. **会话管理** `src/manager.js`：风险判定 + vendored prune 的文件系统删除/工作区操作；`createEmbeddedRuntime` 绑定同一副本的压缩/解压、会话包、自动压缩、来源盘点、桌面重启和 agent 生命周期跟踪。

## 写入安全边界

- AI 没有任何直接 SQL 或直接写 DB 文件工具。
- `ledger_archive_request` 写原文属于用户在界面手动勾选后授权的保存；不写知识卡片。请求 session 必须匹配调用会话。
- `ledger_organize` / `ledger_write` 只能提出操作：控制面 `operations(status=pending)` 保存预览与待执行 payload。
- 非信任：工具只返回 `requires_confirmation`。必须用户通过同源 UI `/operations/confirm`（单条）或 `/operations/confirm-batch`（多条一次确认）确认。批量接口先整批校验会话归属、ID 存在与数量上限，再开始任何写入；对已处理项只跳过，不重复执行。
- 信任：只属于 `session_policies.trust_mode` 当前会话，AI 无工具修改它；用户只能在弹窗确认时或设置中显式开，随时可关。
- 应用任何操作前均须有可用的整库恢复点：`#backupForOperation` 按用户选定节奏决定复用还是新建，新建时用一致的 SQLite 快照并保存校验和，写入抛错标 failed 且不吞掉错误或关联恢复点。只有原因以当前节奏标识开头的快照才可复用，旧版逐次快照或其他节奏快照保留可见但不被新写入关联。默认 `conversation`：同一 `session_id` 在同一目标库的首笔写入前新建，此后复用最新且文件仍存在的同节奏基线；新对话、新数据库、基线被删除/到期后都会新建。`entries`：每份快照从零计数，`operations.backup_id` 关联由其保护的成功写入，累计写入或更新的知识条目达到 20 后，下一次写入前换新快照；跨过阈值的那个原子操作仍共享旧基线，软归档不增加计数。恢复点始终是完整数据库快照，所以恢复一个复用的基线会影响该时刻之后的同期其他写入；界面在备份节奏与恢复处明确说明。批量确认每项仍走同一个 `applyOperation` 闸门，逐项返回成功/失败及关联恢复点，一条失败只标记该条，其余条目继续。SQLite 写入事务由 `node:sqlite` 同步执行，并发的只是独立模型调用。
- 写入备份是临时恢复点：`BACKUP_RETENTION_MS = 24h`，以 `backups.created_at` 计算到期，`created_at + 24h <= 当前时间` 即可清理。宿主启动先扫一次以覆盖停机期间到期的快照，并在每次新增、删除或清理后按最早到期时间重排 `unref` 定时器。自动清理和 `POST /api/dialogue-ledger/backups/delete` 共用同一删除闸门：只允许 `backups/` 的直接子文件，拒绝目录、越界路径或失控的目录元数据；先卸载快照文件，成功或文件本已不存在时才移除 `backups` 记录。删除失败保留记录并退避重试。操作历史里的 `backup_id` 是审计引用，不保证已过期的恢复点仍可恢复。手动或自动删除只影响选择/到期的写入备份，不删除正在使用的数据库、已写入内容或 `.before-restore-*` 留存副本。
- 删除知识为软归档；删除会话只能走 manager 风险检查，未确认不调用文件系统删除。
- 后台整理不是新的写权限：它只调用 `proposeOrganize`。普通任务非信任时停在 `awaiting_confirmation`；信任时 `applyOperation` 先按节奏确保整库快照可用，再写索引卡/知识条目。唯一自动写入口是用户点击某个对话「一键入库」创建的 `curation_runs.auto_apply=1` 任务：逐轮草稿即使处于信任模式也先挂起，统一 AI 查重后才可调用 `applyOperation({automatic:true})`；它不改变长期 `ai_enabled/trust_mode`，也不授权其他待确认操作。原文归档与 AI 知识写入仍是两条授权路径。
- 自动模型整理只在 `mode=automatic`、`ai_enabled=true`、目标库存在且该轮从生效位置之后开始时排队；输入固定上限，不把整轮巨型工具输出直接灌给模型。原始 `raw_events` 永不裁剪。

## 并行调度与 AI 选取入库

- 工作槽默认 3、可配置 1–8；领取任务/更新状态是事件循环上的同步短操作，模型流是异步 I/O。每个任务独立 `AbortController`，停止时统一中止并把中断行重新排队。筛选完成的同一轮询会立即补槽运行其生成的逐轮整理任务，不需要重新发请求。
- 2.3.0 的执行路由只决定由谁产出候选整理结果：`auto` 在 DSH `subagents` 服务、`spawn` 提供器和存活主代理都可用时选真实子代理，否则回退原来的直接模型调用；`subagent` 要求必须有真实子代理；`direct` 不创建子代理。设置存 `settings.organizer_executor`，任务进行中不改写已选方式，新任务读取最新设置。
- 子代理通过 `ctx.subagents.startActivation({ provider:'spawn', parent, prompt, signal, delivery:'caller', agentOptions, outputSchema })` 启动，**省略 `maxDepth`**：它表示允许的绝对子代深度，不是还要向下委派的层数；顶层父代理的子代深度为 1，2.3.x 的 `maxDepth:0` 会被 DSH 2.0.28-next 的 `resolveChildDepth` 正确拒绝。子代理提示仍明确禁止继续委派，外层由 DSH 配置策略决定；启动时 `requeueLegacyDepthFailures` 只重排历史上精确匹配该错误的基础设施失败，不重排普通失败。`parent` 优先取任务来源会话的存活根代理，否则取任一存活 DSH 根代理；任务输入只有整理器生成的紧凑投影和明确的数据隔离约束，不附父对话历史。`delivery:'caller'` 让逐语自行等待并释放，不向父对话投递完成消息。支持的提供器用 `ORGANIZATION_OUTPUT_SCHEMA` / `SCREENING_OUTPUT_SCHEMA` / `DEDUP_OUTPUT_SCHEMA` 结构化返回，否则解析最终文本；应用侧归一化与校验从不省略。每次运行无论成功、失败、超时、取消或宿主卸载都调用 `dispose()` 释放子代理槽。
- `capacityOf(parent)` 在领取前探测 DSH 子代理树实时容量；若在领取与 `startActivation` 准入之间被其他成员占满，`ACTIVATION_LIMIT_REACHED` 转为等待下一轮询，相关任务回到 queued、不标失败、不计有效尝试。`organizer_jobs` 与 `curation_runs/items` 增补 `executor / subagent_id / subagent_name` 便于界面和重试追溯。旧控制面读取 `PRAGMA table_info` 后只增列，不重写旧行。
- 用户在管理面板勾选对话和目标库是一次显式策展授权：插件先读取原生会话并把真实用户轮次原文幂等归档，再由模型根据紧凑目录返回 `decisions[{turn_no,keep,title,reason}]`。只接受实际候选轮次整数；缺失决定按跳过，保留数量有上限，已有卡片的轮次不送模型。
- 筛选不是写入知识：`curation_items` 记录保留/跳过与理由。保留项调用独立整理输入，校验后由 `hub.proposeOrganize(..., { curationRunId })` 创建同一 `operations` 预览；活动任务的来源会话与目标库被固定，越过常规 `ai_enabled` 的只是这次用户明确发起的读取，不授予持续读取或直接 SQL。普通批量非信任停在确认；信任模式仍由 `applyOperation` 按备份节奏写入。
- **一键入库的独立查重阶段**：`POST /curation/one-click` 只创建一个 `auto_apply=1` 的运行。各轮草稿经 `deferApply` 挂起，即使会话信任已开也不提前应用。全部草稿就绪后调度器只允许一个任务通过 `claimCurationReview`（`review_started_at` 原子置位），用 `dedupSystemPrompt` 与 `DEDUP_OUTPUT_SCHEMA` 在另一独立模型/子代理调用中比较「目标库有效知识清单 + 所有草稿」。清单最多读最近 500 条有效知识，再按 `maxChars` 与条目摘要上限截取；草稿逐条用稳定 `draft_id = operationId:entryIndex` 标识，遗漏的决定按保留处理，只有显式 `keep=false` 才剔除，绝不能删已有知识。全部剔除则拒绝草稿操作、条目标记 skipped 并保留理由；部分剔除则经 `revisePendingOperation` 同时收窄 payload 与变更预览后 `applyOperation({automatic:true})`。审核调用失败时草稿仍 pending、没有写入或备份；运行标 failed，重试只唤醒已有草稿再审核。轮询 `#refreshCurationRun` 不覆盖正在审核/审核失败的状态，只有审核者最终 `force` 刷新才发布结果。每个成功写入仍按全局备份节奏获得整库恢复点。
- 新表仅通过 `CREATE TABLE IF NOT EXISTS` 增补，2.3.0 的执行者列与 2.4.0 的 `curation_runs.auto_apply / review_started_at` 通过 `PRAGMA table_info` 检查后受控 `ALTER TABLE … ADD COLUMN` 追加，存量控制面无损迁移。已应用项不会因重试重复写入；失败/被拒项重试只清除其旧预览并重新排队。取消中止活跃请求（含子代理的 AbortSignal 与 dedup key）、拒绝仍待确认的预览，已应用事务与原始归档不回滚。手动请求在原文归档后按 `archived` 状态持续对账：AI 开关关闭时保留待整理，开启后由 `#enqueueManualRounds` 幂等补建缺失的 `manual_round` 子任务，崩溃或升级无需重新选择；任一轮失败或取消会把错误与“原文已保留”写到请求本身，重试清除请求失败态，全部选中轮次都有卡片后才标 `organized`。

## 权限边界

- 用户界面 Browsing/Search/Read 不受 AI 开关约束：这是用户自己的数据。
- AI 的 catalog/guide/browse/read/search/write 均要求 `ai_enabled` 且具体 db 在 `session_access`。
- 目录只展示通向允许库的祖先；未授权目录暗号报拒绝；搜索只在允许库集合内；写只允许当前会话来源条目。
- 读取层选择只改变送入上下文的投影，不改 raw_events。

## 兼容与回滚

- v1 的 `messages/entries/entry_evidence` 与原 `LedgerStore` 方法保留，旧库打开自动加表/列并标 schema_version 2；不删除旧记录。
- 新自动模式不再让所有历史对话静默进入默认库。旧 v1 已归档记录仍存在，A/B 只根据 v2 `archive_progress` 成功记录计算；若要重新计入需走手动/自动归档流程。
- 上游 prune 的原安装与原始 tgz 保持不变；仅在桌面 profile 将独立实例设为 `disabled: true`，逐语已接管全部本地会话管理入口，需要时可恢复原条目回滚。
- `raw_events.raw_json` 是轮次归属权威。`ingestEvent` 接受手动回填的显式 turn，实时缺省只允许游标单调不减；打开旧库时 `repairTurnAssignments({ startupCheck: true })` 按原始事件修正误归属，并重置受影响轮次的起止事件与字节统计，同时保留已标注卡片文本。成功完成扫描或确认健康后把修复版本写入 `meta`；同一版本后续启动直接跳过全库扫描。显式调用 `repairTurnAssignments()` 始终执行全量校验，不受启动缓存限制；修复算法或数据不变量变化时须提升版本号使旧缓存失效。

## 内置存储维护边界

- 客户端 2.4.0 将「统一会话管理与留存提醒」与「存储压缩、迁移与重启」合并为单个 `SessionMaintenancePanel`：一次刷新调用 `GET /inventory`，宿主只列一次会话目录，同时返回带 A/B 风险的会话行和存储维护状态；旧的 `/sessions`、`/maintenance` 路由保留兼容。界面只渲染一行一票的原生会话列表，批量留存检查与 `.dsh-chat.gz` 导出共用勾选集，留存确认、压缩保护与备份策略不变。
- **盘点热路径**：`ConversationManager.riskFor` 先用 SQLite 存档状态分类。B、待处理、失败记录无需打开原生日志；只有表面干净的 A 记录才核对 `user/message`、`assistant/message`、`tool/call`、`tool/result` 的最后活动位置。加载中的会话直接折叠宿主可复用的不可变 `snapshotEvents`，不调用会完整读取、重放并深拷贝的 `sessionQuery.readSession`。冷日志读取受上限 4 的并发约束，成功结果按 `listSessions` 的文件台账修订指纹缓存；实时结果按单调递增的事件序号缓存，序号或指纹变化立即重读，失败不缓存。`/sessions` 与 `/batch-preview` 仍执行同样的风险规则，不能把 B 的未读取误当 safe。
- **vendored 目录枚举**：上游 `listSessions` 原本逐个会话串行 stat 并扫描标题；逐语仅把元数据检查改为最多 8 路并发（不读正文），候选目录顺序、输出顺序、符号链接校验与错误的传播保持原语义。冷日志正文只在干净 A 的核对中读取，不再随全部会话的总大小增长。
- 同源路由 `/maintenance*` 管理压缩设置、立即压缩、单条压缩/解压、导出、导入、来源与重启；不转发上游未经留存检查的删除路由。
- 维护操作与删除共用 vendored `withHomeMutation` 队列。压缩前核对来源修订与写所有权；运行中/仍被宿主加载的记录不会通过压缩；置顶记录由自动策略跳过。
- 压缩产生原生 `.dsh-conversation.gz` 与摘要；读取拦截在宿主 `open()` 时透明恢复。刚解压/访问的记录会更新访问标记，自动策略不会马上把它再次压回。
- 导出只包含所选原生会话历史、附件、置顶归档状态；导入创建新原生会话并归到“导入的对话”，ID 冲突整包拒绝。逐语 SQLite 数据库需要单独备份，二者不混为一体。
- 其他已登记来源可只读盘点；跨宿主写操作需由该宿主自己的留存检查实现，本版不把未知远端风险归为本机安全。
