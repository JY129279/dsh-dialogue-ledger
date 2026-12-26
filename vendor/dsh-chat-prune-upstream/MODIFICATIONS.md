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

1. 仅复用 `lib/index.js` 导出的 `deleteSession`、`manageSession`、`listSessions`
   及辅助函数；未在本目录加载上游浏览器浮层，不重复注册其 `/dsh-chat-prune`
   路由或界面。
2. `lib/index.js` 原从 `@deepseek-ai/schemastery` 引入 `z` 构造上游独立插件
   Config。作为库被逐语引用时，依赖解析从逐语仓库出发，因此替换成了仅用于
   模块求值、不会参与逐语配置校验的链式占位构造器。逐语自己的工具参数由
   `src/tools.js` 校验；本副本不导出给 DSH 当作独立插件加载。
3. `src/manager.js` 在调用 `deleteSession` 之前加入逐语的 `riskFor()` 检查；
   未经明确确认的 B / A 后有新内容 / 状态不明会话不会被删除。批量清理只
   自动处理逐语判定为 safe 的行，其余逐项列明并由用户单独确认。
4. 删除时默认要求上游备份开启（`backup: true`），保留原生会话文件到
   `deleted-sessions`；这与逐语数据库的整库备份是两类不同对象。

## 尚未并入本副本的运行时部分

上游压缩/解压、跨来源迁移、会话包导出导入、自动压缩与桌面重启辅助的完整
`apply()` 服务编排没有复制进本仓库的客户端；其原包仍保留可回滚。逐语的
统一会话页目前直接调用逐语路由的删除/归档/置顶与留存检查。计划将上游
`conversation-maintenance` / `desktop-restart` 以同样的受控适配接入，而不会
把未验证的能力标成已上线。详见根目录 README 的“验证状态”。
