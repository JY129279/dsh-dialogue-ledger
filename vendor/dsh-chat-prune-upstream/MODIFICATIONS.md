# dsh-chat-prune 内置副本的修改记录

上游：`dsh-chat-prune` v0.6.1，作者 **Cans518**，MIT 许可证。

- 原仓库：https://github.com/Cans518/dsh-chat-prune
- 原始包：`dsh-chat-prune-0.6.1.tgz`（SHA 校验由发布者保留在原发布记录中）
- 本目录保留上游 `LICENSE` 与 `README.md`，未删除版权声明。

## 逐语为什么内置它

用户机器上曾有多个删除会话插件同时注册删除入口。逐语把上游成熟的文件系统
删除实现内置为宿主侧库，由 `src/manager.js` 统一调用，以便所有被暴露的删除
路径先经过同一份留存检查（A/B、最后成功录入时间与事件位置、失败/排队状态）。

## 实际修改

1. `src/manager.js` 复用 `lib/index.js` 导出的 `deleteSession`、`manageSession`、
   `listSessions` 及辅助函数；`createEmbeddedRuntime` 直接绑定上游原有
   `createConversationMaintenance`、`createConversationStorage`、
   `createSessionSources`、`createRestartController` 和 `trackAgentHandles`。
   不加载上游浏览器浮层，不注册 `/dsh-chat-prune` 路由或界面；逐语自己的
   `/api/dialogue-ledger/maintenance/*` 与逐语「会话管理与存储维护」合并子页调用它们。
2. `lib/index.js` 原从 `@deepseek-ai/schemastery` 引入 `z` 构造上游独立插件
   Config。作为库被逐语引用时，依赖解析从逐语仓库出发，因此替换成了仅用于
   模块求值、不会参与逐语配置校验的链式占位构造器。逐语自己的工具参数由
   `src/tools.js` 校验；本副本不导出给 DSH 当作独立插件加载。
3. `src/manager.js` 在调用 `deleteSession` 之前加入逐语的 `riskFor()` 检查；
   未经明确确认的 B / A 后有新内容 / 状态不明会话不会被删除。批量清理只
   自动处理逐语判定为 safe 的行，其余逐项列明并由用户单独确认。
4. 删除时默认要求上游备份开启（`backup: true`），保留原生会话文件到
   `deleted-sessions`；这与逐语数据库的整库备份是两类不同对象。
5. `listSessions()` 的目录枚举仍按原顺序逐项构造候选；逐会话的 footprint、
   标题读取与压缩清单摘要改为最多 8 路有界并发，只读元数据、不读会话正文。
   输出顺序仍按原候选顺序，符号链接/受管路径检查与错误语义不变，用于消除
   逐语统一盘点首次打开时逐文件排队造成的延迟。
6. `lib/agent-lifecycle.js` 的句柄追踪修正：
   - 追踪状态改存放在 registry 自身的全局 Symbol 上，不再随插件卸载/重载
     清空；上游原先在逐语插件禁用→启用（或热重载）后丢失仍存活 agent 的
     handle，空闲会话因此一直被判定「仍被宿主加载」而无法删除。
   - 同时包装 `createFromData`（fork/导入创建的 agent 也返回 AgentHandle）。
   - 对追踪安装前已创建的 agent（旧版本或重载前遗留），按 dsh-agent-loop
     注册的 `agentLoop.lifecycle(<会话ID>)` Cordis 效果查找并调用其清理；
     查不到或 agent 非 idle 时仍保持拒绝删除。该兜底只在宿主内部布局可识别
     时生效，不改变运行中会话的保护语义。
7. `lib/index.js` 的 `readSessionTitle()` 改为异步解压 zstd：
   - 标题扫描最多读取 32MB、逐帧解压。原先对每帧调用
     `zstdDecompressSync`，整份会话列表请求会在宿主主线程连续停顿。
   - 现在逐帧调用线程池中的 `zlib.zstdDecompress`，仍按原顺序、原字节范围
     和原 8MB 单帧输出上限解析；解码、标题选择与缓存语义保持不变。
     这样等待解压时事件循环可继续处理其他请求，不再被整段同步扫描占住。

## 内置运行时与接管范围

- 保留上游 `apply()` 供比对；逐语由 `createEmbeddedRuntime()` 绑定同一组内部
  存储、维护、生命周期与重启组件。宿主侧 `maintenance.install()` 提供压缩会话
  的透明读取/恢复，60 秒自动压缩调度由逐语自身生命周期释放。
- 手动/自动压缩、解压、`.dsh-chat.gz` 导出/导入、其他来源登记与读取、桌面
  重启探查/触发均在逐语页面内。原 `dsh-chat-prune` 宿主在桌面 profile 中禁用，
  原安装保留用于回滚；需要硬刷新或重启桌面清掉旧版本已注入当前渲染进程的浮层。
- 多来源的远端写操作（删除、归档、压缩转发等）未接入逐语的 A/B 判定。逐语
  对登记的其他来源只读盘点；不在本机留存检查覆盖内的删除不会被伪装成安全批。
- 上游按“每工作区保留最近 N 条、早于 M 天”生成修剪建议的独立策略页未并入；
  逐语的替代规则更保守：批量只清理 `SAFE_ARCHIVED`，其他风险逐条确认。
- 文件级压缩/解压与会话包导入是对原生会话存储的写操作，不是对逐语 SQLite
  知识库的 AI 写入；两者使用各自的确认界面、备份与恢复机制。
