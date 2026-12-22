# Nacos v0.3.0 配置契约 V1.2

此文记录已确认 V1.2 的仓库接入合同。原确认稿标识为 SHA-256 `3e3f46423a323ed3adf47c9bd5e493dcb6f0567632da00d997024170dd57d10e`，原文以用户交接为准。V1.2 对 SDK、历史快照和接入职责的决定优先于 V1.1。本文件配套 [README](../README.md)，候选验收与发布另有门禁。

## 接入合同

应用的 `default.ts` 和 profile 管理连接、认证、`bootstrap.config/configs`、根级 `config/configs`、`service`、`discovery` 与 `registrationMode`。`bootstrap.ts` 声明 Provider 及框架策略，`plugins/nacos.ts` 默认导出 `nacosPlugin()`。分别按需引入。

Provider 从合并的基础配置读取，顺序是框架默认、本地默认、profile 和适用的 local 配置。Provider 的补丁再由框架合并，CLI 可覆盖字段和最终校验继续由框架负责。上下文 Provider 支持无参、白名单、10 秒默认全来源预算和构建阶段跳过，关闭或无来源时无补丁。旧 Provider 用自有 `serverAddr` 选择模式，保留 `load()`、合法的零期限、全部为空的空对象结果和构建行为。

配置源以 namespace、group 和 Data ID 定位。每种能力独立去重，仍按声明位置合并。普通对象递归合并，数组整体替换，拒绝危险键、非对象根及非有限值。启动期任何来源无效即整份失败。运行期维护每来源最后有效值和稳定顶层引用，权威缺失移除该来源。

## 注册和发现

`service` 存在时默认 `setup`，省略即无注册，`discovery: true` 可单独使用。显式服务端口优先，缺省使用最终应用端口，注册地址由部署提供。单进程 `ready` 以公开监听阶段和就绪钩子为边界。注册失败使 Naming 不可用，HTTP、Jobs 和运行期配置继续。真实 Cluster Worker 拒绝该模式。Cluster 的旧 setup 注册继续存在，共享身份由部署治理。外部注册 owner 场景省略 service。

## SDK 和验收边界

官方 SDK 固定 `nacos@2.6.3`。上游防推空、并发等待和 verbose debug 风险保留。关闭 DEBUG 时，Naming 处理畸形响应也可能把正文片段写到 stderr。插件脱敏诊断，隔离调用与迟到更新，并回收其拥有的资源。

旧显式 Provider 和运行期沿用 SDK 的历史快照回退，上下文 Provider 读取新鲜来源。旧快照文件缺少连接和认证归属。隔离 Nacos 2.5.2 实测，显式 Provider 切换到不可达地址后仍读回旧地址的快照，上下文 Provider 拒绝回退。旧磁盘快照不提供跨连接隔离。历史文件须有可信的归属凭据方可迁移。v0.3.0 保留旧快照回退和 Naming 默认日志的上述 SDK 限制。

默认鉴权开启时，发布版 0.2.12 和候选 0.3.0 使用同一最小权限账号均读取了目标配置，错误密码的服务端负对照返回 HTTP 403。原候选鉴权失败在同形状复测中未复现，原因未知。

正式 VextJS npm `2.2.1`、Node 24.x、独立 Server 2.5.2 是 v0.3.0 验收基线。逐项核对旧接口、脱敏企业配置结构、Bootstrap、动态配置、注册发现、Cluster、安全资源、包与 TS、性能和文档。实际支持范围以实测记录和独立复审为准。
