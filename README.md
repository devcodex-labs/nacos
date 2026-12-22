# @devcodex/nacos

为 VextJS 应用提供 Nacos 启动配置、运行期动态配置、注册与发现。这三个能力可分别启用。

本文适用于 `@devcodex/nacos@0.3.0`。SDK 固定为 `nacos@2.6.3`。新生命周期的验收基线为 npm 正式 `vextjs@2.2.1` 和 Node 24。旧调用继续面向 optional peer `vextjs >=0.3.4`，框架和插件实际 Node 要求取交集。

```sh
npm install @devcodex/nacos@0.3.0
```

## 接入

连接、认证、配置来源及服务身份放在 `src/config/default.ts` 或环境 profile。以下为测试用示例：

```ts
import type { VextUserConfig } from "vextjs";

export default {
  port: 3000,
  nacos: {
    serverAddr: "127.0.0.1:8848",
    namespace: "public",
    username: process.env.NACOS_USERNAME,
    password: process.env.NACOS_PASSWORD,
    bootstrap: { configs: [{ dataId: "config.json", group: "db-config" }] },
    configs: [
      { dataId: "config.json", group: "common-config" },
      { dataId: "config.json", group: "order-service" },
    ],
    discovery: true,
  },
} satisfies VextUserConfig;
```

只有读取启动配置时才需要 `src/config/bootstrap.ts`：

```ts
import { defineBootstrapConfig } from "vextjs";
import { createNacosBootstrapProvider } from "@devcodex/nacos";

export default defineBootstrapConfig({
  providers: [createNacosBootstrapProvider({ required: true, timeoutMs: 5_000 })],
});
```

只有运行期需要配置、发现或注册时才需要 `src/plugins/nacos.ts`：

```ts
import { nacosPlugin } from "@devcodex/nacos";

export default nacosPlugin();
```

运行期可以使用 `app.remoteConfig?.features?.couponEnabled === true` 和 `await app.nacos?.discover("user-service", "DEFAULT_GROUP")`。前者是稳定的顶层对象，后者返回当前 SDK 结果中的一个合格实例 HTTP 基地址。原生 SDK 实例仍通过 `app.nacos?.naming` 提供。

## 配置

| 字段 | 默认值和用途 |
|---|---|
| `enabled` | 默认 `true`。设为 `false` 时关闭运行期能力和上下文 Provider。 |
| `serverAddr` | 支持 `host[:port]` 或逗号分隔地址，默认端口 8848。旧运行期缺地址时跳过。显式独立发现和 ready 注册要求地址。 |
| `namespace` | `public`。Config 使用空 tenant，Naming 使用 public；非默认空间填写实际 ID。 |
| `username` / `password` | 可选，成对提供，由应用注入。实际支持的认证方式取决于 Server 与 SDK。 |
| `bootstrap` | 启动来源。由上下文 Provider 读取，补丁进入 `app.config`。 |
| `config` / `configs` | 运行期来源。每项包含 `dataId` 和可选 `group`，默认组为 `DEFAULT_GROUP`。 |
| `discovery` | `false`。设为 `true` 可独立发现。声明 `service` 也会启用发现。 |
| `service` | 省略时不注册。填写 `name`、可达 `ip`，可选 `port`、`group` 和字符串键值 `metadata`。显式端口优先，省略则取最终应用端口。对外映射端口应显式填写。 |
| `registrationMode` | 有服务时默认 `setup`。显式声明要求提供 `service`。 |

`config` 先于 `configs`，后声明优先。普通对象递归合并，数组替换，同一来源只读或订阅一次。运行期初拉失败仍尝试订阅；坏更新保留上次有效值，权威删除则移除该来源并重合并。显式 `nacosPlugin(options)` 顶层浅合并，显式 `service` 整体替换。

## Provider 两种写法

上下文模式从框架的 `baseConfig.nacos` 读取。可配置 `name`、`required`、`timeoutMs`（默认 10000 毫秒总预算）和非空可选 `allowKeys`。构建时跳过远程读取，关闭或没有来源时也跳过。远程补丁无法反写 `nacos`。有来源却全部为空、JSON 或白名单校验失败时拒绝该 Provider 的整份补丁，是否回退由框架的 `required` 决定。

已有显式 Provider 接入继续可以调用，包括历史 `load()` 和显式构建阶段读取：

```ts
import { createNacosBootstrapProvider } from "@devcodex/nacos";

const provider = createNacosBootstrapProvider({
  serverAddr: "127.0.0.1:8848",
  config: { dataId: "config.json", group: "db-config" },
});
const patch = await provider.load();
```

显式模式和运行期配置保留 SDK 的历史磁盘快照回退。上下文模式读取新鲜来源，不使用磁盘快照。旧快照键缺少服务地址和认证身份。实测切换到不可达地址后，显式 Provider 读回了原地址的快照。旧磁盘快照不提供跨连接隔离。详见 [V1.2 配置契约](./docs/config-contract-v1.2.md)。

## 运行期和退出

- `setup` 保留监听前注册，注册失败会拒绝启动。旧 `NacosServiceOptions.port` 仍必填，配置输入 `NacosServiceInput.port` 则可省略。
- `ready` 用于标准单进程监听路径。监听后的注册失败关闭该 Naming owner，HTTP、Jobs 和运行期配置继续运行，发现返回不可用。没有实际监听阶段的测试辅助入口不会注册。
- Cluster worker 使用 `discovery: true` 并省略 `service` 时，由部署侧 owner 管理注册、续约和注销。真实 Worker 拒绝 `ready`。旧 `setup` 路径保留，共享身份在滚动替换时可能重叠。
- SDK 可能在最后一个实例下线后仍返回旧缓存，并发首次查询及关闭也有 SDK 等待边界。插件控制自身等待和迟到更新，底层请求和远端注册的最终状态需要观察。不要将发现结果用作探活。
- 插件的诊断按阶段脱敏。官方 SDK 的 verbose debug 可能记录配置正文和请求细节。关闭 DEBUG 时，SDK Naming 处理畸形响应也可能把正文片段写到 stderr。此 SDK 日志风险和上述旧快照限制在 v0.3.0 中仍存在。SDK 使用旧 HTTP 接口，适用于受控网络和最小权限配置。
- 隔离 Nacos 2.5.2 开启默认鉴权后，发布版 0.2.12 与候选 0.3.0 均通过有效最小权限账号的配置读取，错误密码的服务端负对照均为 HTTP 403。候选原读取失败在同形状复测中未复现，原失败原因仍未知。Nacos 3.x 和企业真实环境未测。

详见 [V1.2 配置契约](./docs/config-contract-v1.2.md) 和 [CHANGELOG](./CHANGELOG.md)。
