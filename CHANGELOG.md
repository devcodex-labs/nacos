# Changelog

## [0.3.0] — 2026-12-22

- Add a context-based Bootstrap Provider using `nacos.bootstrap`, with an optional top-level allowlist and a single read budget. The explicit Provider and direct `load()` remain available.
- Enable discovery without registration, fall back to the application's resolved port when an instance port is omitted, and add opt-in single-process `ready` registration. The default remains `setup`.
- Keep the plugin's original extensions and runtime source order. Validate incoming JSON, isolate late updates, and sanitize plugin diagnostics. Existing connection settings, namespace IDs, groups and Data IDs can remain in place.
- Split ESM and CommonJS declarations and keep VextJS as an optional peer. The acceptance baseline is the npm VextJS 2.2.1 package, Node 24 and an isolated Nacos Server 2.5.2.
- Keep the stock SDK 2.6.3. Its discovery cache can retain the last removed instance, and operations can outlive the caller's deadline. Verbose debug can expose config bodies. The stock Naming error handler can also emit part of a malformed response to stderr with debug disabled.
- Keep historical disk snapshot fallback for explicit Bootstrap and runtime config. A legacy Provider read a snapshot seeded from a different address when its configured endpoint was unreachable. Context mode bypasses disk snapshots. The legacy snapshot isolation and Naming stderr limitations remain in this release.
- On isolated Nacos 2.5.2 with default authentication enabled, both 0.2.12 and the 0.3.0 candidate read configuration with the same valid least-privilege account. The wrong-password control returned HTTP 403. The earlier candidate rejection did not recur under the original test shape. Its cause remains unknown.

All notable changes to `@devcodex/nacos` will be documented in this file.

## [Unreleased]

## [0.2.11] — 2026-12-21

### Fixed

- Attach the remote configuration object during plugin setup so Nacos subscriptions can update it after startup, including when every initial fetch is empty or fails.
- Normalize the public namespace to the Config API's empty tenant so long polling detects newly published configuration.
- Run development verification against VextJS 2.2.0 while retaining the existing peer range.

## [0.2.10] — 2026-08-20

### 修复

- **优雅关闭**：服务实例注销后关闭 Nacos Naming Client，释放心跳、订阅与 push receiver 资源；即使注销失败也继续关闭客户端。

### 安全

- **运行时依赖**：升级到 `nacos@2.6.3`，锁定解析树中的 `brace-expansion@1.1.18`，清除生产依赖高危审计项。
- **上游残留**：`nacos-naming@2.6.3` 仍间接依赖 `uuid@3.4.0`，上游暂无兼容修复；本包不使用仅对仓库生效的 override 掩盖该中危项。

## [0.2.9] — 2026-07-27

### 变更

- **命名迁移**：包名迁移到 `@devcodex/nacos`，仓库入口迁移到 `devcodex-labs/nacos`。
- **兼容边界**：保留运行时日志前缀与 `peerDependencies.vextjs`，避免对既有 VextJS 消费者产生隐藏 breaking change。

## [0.2.8] — 2026-06-15

### 修复

- **动态配置更新**：修复 Nacos 订阅收到合法 JSON object 后重复调用 `app.extend("remoteConfig")` 被 VextJS 覆盖保护拒绝的问题；后续更新会原地刷新稳定的 `app.remoteConfig` 引用。
- **告警准确性**：订阅更新时区分配置解析失败与远程配置同步失败，避免把非解析异常误报为 `Updated config parse failed (not JSON object)`。
- **验证依赖安全**：开发验证基线同步到 `vextjs@0.3.26`，并通过 npm overrides 固定 `esbuild@0.28.1` 以规避 dev 工具链高危 audit。

## [0.2.7] — 2026-06-11

### 变更

- **启动轻量化**：包入口移除 `nacos` SDK 顶层 runtime import，`enabled:false`、无 `serverAddr`、无 config/service 时不创建 SDK client。
- **懒加载保持兼容**：真实 config/service/bootstrap `load()` 路径仍动态导入官方 `NacosConfigClient` / `NacosNamingClient`，关闭和注销逻辑保持不变。
- **验证基线更新**：开发验证依赖同步到 `vextjs@0.3.24` 与 `vitest@3.2.6`，并通过 `npm audit --audit-level=high`。

## [0.2.6] — 2026-06-09

### 变更

- **依赖固定**：将 `package.json` 中 direct runtime 与 dev dependencies 固定为 `package-lock.json` 已解析精确版本，降低消费者安装时的依赖漂移风险。
- **兼容性边界**：保留 `peerDependencies.vextjs >=0.3.4` 兼容范围，仅将开发依赖 `vextjs` 固定为本仓库验证基线。

## [0.2.3] — 2026-05-13

### 变更

- **兼容性基线**：将 `vextjs` 的最低兼容版本提升到 `>= 0.3.4`，与已发布的 `vextjs@0.3.4` 基线保持一致
- **发布元数据**：同步 README、包元数据与发布日志，明确常规消费场景直接使用 npm semver 即可，不需要本地 link

## [0.2.1] — 2026-04-28

### 修复

- **发布兼容性**：补齐 `package.json` 的 `exports.require` 与 `main` CJS 入口，修复消费项目在 `bootstrap.ts` / CJS 加载链路下无法根导入 `vextjs-nacos` 的问题
- **构建产物一致性**：将构建改为同时生成 ESM `dist/index.js` 与 CJS `dist/index.cjs`，确保 `createNacosBootstrapProvider()` 等最新导出在两个入口中保持一致

### 新增

- **bootstrap config provider helper**：新增 `createNacosBootstrapProvider()`，支持在 Vext 配置冻结前从 Nacos 拉取启动期配置 patch
- **多配置拉取**：`nacosPlugin()` 与 bootstrap helper 均支持 `config + configs` 双轨声明，按声明顺序深合并、后者优先

### 变更

- **兼容性**：bootstrap helper 依赖 Vext bootstrap provider 能力，最低 `vextjs` 版本提升到 `>= 0.3.2`

## [0.1.0] — 2026-04-27

🎉 首次发布

### 新增

- **服务注册与发现**：`nacosPlugin()` 自动注册当前服务到 Nacos
  - `app.nacos.discover(serviceName, group?)` — 随机负载均衡，仅返回健康实例
  - `app.nacos.naming` — 暴露 `NacosNamingClient` 原生实例
- **动态配置管理**：从 Nacos 配置中心拉取并订阅
  - `app.remoteConfig` — 解析后的 JSON 对象，配置变更时自动更新
- **TypeScript 类型增强**：内联 `declare module "vextjs"`，零额外配置即享受完整类型提示
- **优雅关闭**：应用关闭时按 LIFO 自动 `deregisterInstance` + `configClient.close`

### 兼容性

- Node.js >= 18
- vextjs >= 0.2.0（peerDependency, optional）
- nacos ^2.6.1

