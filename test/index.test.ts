import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VextApp, VextPluginContext } from "vextjs";

const mockGetConfig = vi.fn();
const mockSubscribe = vi.fn<(source: { dataId: string; group: string }, listener: (value: unknown) => void) => void>();
const mockCloseConfig = vi.fn();
const mockReady = vi.fn();
const mockRegisterInstance = vi.fn();
const mockSelectInstances = vi.fn();
const mockDeregisterInstance = vi.fn();
const mockCloseNaming = vi.fn();
const mockLoadNacosModule = vi.fn();
const mockNacosConfigClient = vi.fn(function () { return {
  getConfig: mockGetConfig,
  subscribe: mockSubscribe,
  close: mockCloseConfig,
  on: vi.fn(),
  unSubscribe: vi.fn(),
}; });
const mockNacosNamingClient = vi.fn(function () { return {
  ready: mockReady,
  registerInstance: mockRegisterInstance,
  selectInstances: mockSelectInstances,
  deregisterInstance: mockDeregisterInstance,
  close: mockCloseNaming,
  on: vi.fn(),
}; });

vi.mock("nacos", () => {
  mockLoadNacosModule();
  return {
    DataClient: mockNacosConfigClient,
    ClientWorker: class {},
    NacosNamingClient: mockNacosNamingClient,
  };
});

import {
  createNacosBootstrapProvider,
  nacosPlugin,
  type NacosPluginOptions,
} from "../src/index.js";

const setupContext = { signal: new AbortController().signal };

function createAppMock(nacos: NacosPluginOptions) {
  const closeHandlers: Array<() => Promise<void> | void> = [];
  const readyHandlers: Array<() => Promise<void> | void> = [];
  const beforeListen: Array<() => void> = [];
  const app = {
    config: { nacos, port: 3015 },
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    extend: vi.fn((key: string, value: unknown) => {
      if (key in app) {
        throw new Error(`cannot override ${key}`);
      }
      (app as Record<string, unknown>)[key] = value;
    }),
    hooks: { on: vi.fn((_name: string, handler: () => void) => {
      beforeListen.push(handler);
      return () => { beforeListen.splice(beforeListen.indexOf(handler), 1); };
    }) },
    onReady: vi.fn((handler: () => Promise<void> | void) => { readyHandlers.push(handler); }),
    onClose: vi.fn((handler: () => Promise<void> | void) => {
      closeHandlers.push(handler);
    }),
  };

  return {
    app: app as typeof app & VextPluginContext & Pick<VextApp, "nacos" | "remoteConfig">,
    closeHandlers, readyHandlers, beforeListen,
  };
}

describe("createNacosBootstrapProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not create SDK client until load()", async () => {
    mockGetConfig.mockResolvedValue(JSON.stringify({ ok: true }));

    const provider = createNacosBootstrapProvider({
      serverAddr: "127.0.0.1:8848",
      config: { dataId: "app.json" },
    });

    expect(mockNacosConfigClient).not.toHaveBeenCalled();
    expect(mockLoadNacosModule).not.toHaveBeenCalled();

    await provider.load();

    expect(mockLoadNacosModule).toHaveBeenCalledTimes(1);
    expect(mockNacosConfigClient).toHaveBeenCalledTimes(1);
    expect(mockNacosConfigClient).toHaveBeenCalledWith(expect.objectContaining({ namespace: "" }));
  });

  it("preserves an explicit non-public configuration namespace", async () => {
    mockGetConfig.mockResolvedValue("");
    await createNacosBootstrapProvider({
      serverAddr: "127.0.0.1:8848",
      namespace: "team-config",
      config: { dataId: "settings.json" },
    }).load();
    expect(mockNacosConfigClient).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: "team-config" }),
    );
  });

  it("loads and deep merges config + configs in declaration order", async () => {
    mockGetConfig.mockImplementation(async (dataId: string) => {
      if (dataId === "base.json") {
        return JSON.stringify({
          database: {
            config: {
              url: "mongodb://base",
              poolSize: 10,
            },
          },
          features: {
            a: true,
          },
        });
      }

      if (dataId === "db.json") {
        return JSON.stringify({
          database: {
            config: {
              ssh: {
                host: "127.0.0.1",
                port: 22,
              },
            },
          },
        });
      }

      if (dataId === "override.json") {
        return JSON.stringify({
          database: {
            config: {
              poolSize: 20,
            },
          },
          features: {
            b: true,
          },
          tags: ["override"],
        });
      }

      return null;
    });

    const provider = createNacosBootstrapProvider({
      name: "admin-nacos-bootstrap",
      serverAddr: "127.0.0.1:8848",
      config: { dataId: "base.json", group: "admin-service" },
      configs: [
        { dataId: "db.json", group: "admin-service" },
        { dataId: "override.json", group: "admin-service" },
      ],
    });

    const patch = await provider.load();

    expect(provider.name).toBe("admin-nacos-bootstrap");
    expect(mockGetConfig).toHaveBeenCalledTimes(3);
    expect(patch).toEqual({
      database: {
        config: {
          url: "mongodb://base",
          poolSize: 20,
          ssh: {
            host: "127.0.0.1",
            port: 22,
          },
        },
      },
      features: {
        a: true,
        b: true,
      },
      tags: ["override"],
    });
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
  });

  it("throws when no config source is provided", () => {
    expect(() =>
      createNacosBootstrapProvider({
        serverAddr: "127.0.0.1:8848",
      }),
    ).toThrow("requires config or configs");
  });
});

describe("nacosPlugin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enabled=false does not create clients", async () => {
    const { app } = createAppMock({
      enabled: false,
      serverAddr: "127.0.0.1:8848",
      config: { dataId: "base.json" },
      service: { name: "svc", ip: "127.0.0.1", port: 3000 },
    });

    await nacosPlugin().setup(app, setupContext);

    expect(mockLoadNacosModule).not.toHaveBeenCalled();
    expect(mockNacosConfigClient).not.toHaveBeenCalled();
    expect(mockNacosNamingClient).not.toHaveBeenCalled();
    expect(app.onClose).not.toHaveBeenCalled();
    expect(app.extend).not.toHaveBeenCalled();
    expect(app.logger.debug).toHaveBeenCalledWith(expect.stringContaining("disabled"));
  });

  it("serverAddr missing does not create clients", async () => {
    const { app } = createAppMock({
      config: { dataId: "base.json" },
    });

    await nacosPlugin().setup(app, setupContext);

    expect(mockLoadNacosModule).not.toHaveBeenCalled();
    expect(mockNacosConfigClient).not.toHaveBeenCalled();
    expect(mockNacosNamingClient).not.toHaveBeenCalled();
    expect(app.logger.debug).toHaveBeenCalledWith(expect.stringContaining("serverAddr"));
  });

  it("serverAddr without config/service stays no-op", async () => {
    const { app } = createAppMock({
      serverAddr: "127.0.0.1:8848",
    });

    await nacosPlugin().setup(app, setupContext);

    expect(mockLoadNacosModule).not.toHaveBeenCalled();
    expect(mockNacosConfigClient).not.toHaveBeenCalled();
    expect(mockNacosNamingClient).not.toHaveBeenCalled();
    expect(app.logger.debug).toHaveBeenCalledWith(expect.stringContaining("no config/service"));
  });

  it("merges multiple remote configs and updates merged state on subscription", async () => {
    const subscribers = new Map<string, (content: unknown) => void>();

    mockGetConfig.mockImplementation(async (dataId: string) => {
      if (dataId === "base.json") {
        return JSON.stringify({
          logger: { level: "info" },
          features: { search: true },
          tags: ["base"],
        });
      }

      if (dataId === "db.json") {
        return JSON.stringify({
          database: { config: { url: "mongodb://db" } },
        });
      }

      return null;
    });

    mockSubscribe.mockImplementation(
      (
        entry: { dataId: string; group: string },
        callback: (content: unknown) => void,
      ) => {
        subscribers.set(`${entry.dataId}@${entry.group}`, callback);
      },
    );

    const { app, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1:8848",
      config: { dataId: "base.json", group: "admin-service" },
      configs: [{ dataId: "db.json", group: "admin-service" }],
    });

    const plugin = nacosPlugin();
    await plugin.setup(app, setupContext);

    expect(app.remoteConfig).toEqual({
      logger: { level: "info" },
      features: { search: true },
      tags: ["base"],
      database: { config: { url: "mongodb://db" } },
    });
    expect(app.extend).toHaveBeenCalledTimes(1);

    const remoteConfigRef = app.remoteConfig;

    subscribers
      .get("db.json@admin-service")
      ?.(JSON.stringify({ database: { config: { url: "mongodb://override", poolSize: 20 } } }));

    expect(app.remoteConfig).toBe(remoteConfigRef);
    expect(app.extend).toHaveBeenCalledTimes(1);
    expect(app.remoteConfig).toEqual({
      logger: { level: "info" },
      features: { search: true },
      tags: ["base"],
      database: {
        config: {
          url: "mongodb://override",
          poolSize: 20,
        },
      },
    });

    subscribers.get("db.json@admin-service")?.("");

    expect(app.remoteConfig).toBe(remoteConfigRef);
    expect(app.extend).toHaveBeenCalledTimes(1);
    expect(app.remoteConfig).toEqual({
      logger: { level: "info" },
      features: { search: true },
      tags: ["base"],
    });

    subscribers.get("db.json@admin-service")?.("not json");

    expect(app.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Config parse failed or update rejected"),
    );
    expect(app.remoteConfig).toEqual({
      logger: { level: "info" },
      features: { search: true },
      tags: ["base"],
    });

    await closeHandlers[0]?.();
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
  });

  it.each(["empty", "failed"])("updates after all initial fetches are %s", async (initial) => {
    mockGetConfig.mockImplementation(async () => {
      if (initial === "failed") throw new Error("initial fetch failed");
      return "";
    });
    mockSubscribe.mockImplementation(() => undefined);
    const { app } = createAppMock({
      serverAddr: "127.0.0.1:8848",
      namespace: "public",
      configs: [{ dataId: "base.json" }, { dataId: "override.json" }],
    });

    await nacosPlugin().setup(app, setupContext);
    expect(mockNacosConfigClient).toHaveBeenCalledWith(expect.objectContaining({ namespace: "" }));
    const original = app.remoteConfig;
    expect(original).toEqual({});
    app.extend.mockImplementation(() => {
      throw new Error("setup context is closed");
    });

    const updateBase = mockSubscribe.mock.calls[0]![1];
    const updateOverride = mockSubscribe.mock.calls[1]![1];
    updateBase('{"base":true,"shared":"base"}');
    updateOverride('{"shared":"override"}');
    expect(app.remoteConfig).toBe(original);
    expect(app.remoteConfig).toEqual({ base: true, shared: "override" });
    expect(app.extend).toHaveBeenCalledTimes(1);
  });

  it("registers and deregisters service when service config exists", async () => {
    mockReady.mockResolvedValue(undefined);
    mockRegisterInstance.mockResolvedValue(undefined);
    mockSelectInstances.mockResolvedValue([{ ip: "10.0.0.5", port: 3001 }]);
    mockDeregisterInstance.mockResolvedValue(undefined);
    mockCloseNaming.mockResolvedValue(undefined);

    const { app, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1:8848",
      service: {
        name: "order-service",
        ip: "127.0.0.1",
        port: 3000,
        metadata: { version: "1.0.0" },
      },
    });

    await nacosPlugin().setup(app, setupContext);

    expect(mockNacosNamingClient).toHaveBeenCalledTimes(1);
    expect(mockNacosNamingClient).toHaveBeenCalledWith(expect.objectContaining({ namespace: "public" }));
    expect(mockReady).toHaveBeenCalledTimes(1);
    expect(mockRegisterInstance).toHaveBeenCalledWith(
      "order-service",
      { ip: "127.0.0.1", port: 3000, metadata: { version: "1.0.0" } },
      "DEFAULT_GROUP",
    );

    await expect(app.nacos?.discover("user-service")).resolves.toBe("http://10.0.0.5:3001");

    await closeHandlers[0]?.();
    expect(mockDeregisterInstance).toHaveBeenCalledWith(
      "order-service",
      { ip: "127.0.0.1", port: 3000 },
      "DEFAULT_GROUP",
    );
    expect(mockCloseNaming).toHaveBeenCalledTimes(1);
  });

  it("closes naming client when deregistration fails", async () => {
    mockReady.mockResolvedValue(undefined);
    mockRegisterInstance.mockResolvedValue(undefined);
    mockDeregisterInstance.mockRejectedValueOnce(new Error("deregister failed"));
    mockCloseNaming.mockResolvedValue(undefined);

    const { app, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1:8848",
      service: {
        name: "order-service",
        ip: "127.0.0.1",
        port: 3000,
      },
    });

    await nacosPlugin().setup(app, setupContext);
    await expect(closeHandlers[0]!()).resolves.toBeUndefined();

    expect(mockDeregisterInstance).toHaveBeenCalledTimes(1);
    expect(mockCloseNaming).toHaveBeenCalledTimes(1);
    expect(app.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Deregister failed"),
    );
  });
});



describe("V1.2 configuration and lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetConfig.mockResolvedValue(null);
    mockReady.mockResolvedValue(undefined);
    mockSelectInstances.mockResolvedValue([]);
    mockCloseConfig.mockResolvedValue(undefined);
    mockCloseNaming.mockResolvedValue(undefined);
    mockRegisterInstance.mockResolvedValue(undefined);
    mockDeregisterInstance.mockResolvedValue(undefined);
    mockSubscribe.mockImplementation(() => undefined);
  });

  it("reads context configuration once per source and preserves repeated precedence", async () => {
    const provider = createNacosBootstrapProvider({ allowKeys: ["limits"] });
    const input = { serverAddr: " 127.0.0.1 ", bootstrap: { configs: [
      { dataId: "one.json" }, { dataId: "two.json" }, { dataId: "one.json" },
    ] } };
    mockGetConfig.mockResolvedValueOnce('{"limits":{"page":1,"items":[1]}}')
      .mockResolvedValueOnce('{"limits":{"page":2,"items":[2,3],"count":4}}');
    const ctx = { baseConfig: { nacos: input }, signal: setupContext.signal };
    await expect(provider.load({ ...ctx, command: "build" })).resolves.toBeNull();
    expect(mockNacosConfigClient).not.toHaveBeenCalled();
    await expect(provider.load({ ...ctx, command: "start" })).resolves.toEqual({
      limits: { page: 1, items: [1], count: 4 },
    });
    expect(mockGetConfig).toHaveBeenCalledTimes(2);
    expect(mockNacosConfigClient).toHaveBeenCalledWith(expect.objectContaining({ serverAddr: "127.0.0.1:8848" }));
  });

  it.each([
    '{"nacos":{"enabled":false}}',
    '{"nested":[{"__proto__":{"unsafe":true}}]}',
    '{"count":1e400}',
    '[]',
    ' ',
  ])("rejects a context source that cannot supply a safe bootstrap patch (%s)", async (document) => {
    mockGetConfig.mockResolvedValue(document);
    const provider = createNacosBootstrapProvider();
    await expect(provider.load({
      command: "start", signal: setupContext.signal,
      baseConfig: { nacos: { serverAddr: "127.0.0.1", bootstrap: { config: { dataId: "one" } } } },
    })).rejects.toThrow();
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
  });

  it("rejects a mixed factory call and allows the historical zero deadline", async () => {
    expect(() => createNacosBootstrapProvider({
      config: { dataId: "one" }, allowKeys: ["x"],
    } as never)).toThrow("requires serverAddr");
    const legacy = createNacosBootstrapProvider({
      serverAddr: "127.0.0.1", config: { dataId: "one" }, timeoutMs: 0,
    });
    await expect(legacy.load()).resolves.toEqual({});
  });

  it("times out a pending legacy read, closes once and observes its late rejection", async () => {
    let rejectRead!: (reason: Error) => void;
    mockGetConfig.mockReturnValue(new Promise((_, reject) => { rejectRead = reject; }));
    const provider = createNacosBootstrapProvider({
      serverAddr: "127.0.0.1", config: { dataId: "one" }, timeoutMs: 20,
    });
    await expect(provider.load()).rejects.toThrow("timed out");
    rejectRead(new Error("late upstream details"));
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
  });

  it("does not register in discovery-only mode, coalesces discovery and formats IPv6", async () => {
    const { app, closeHandlers } = createAppMock({ serverAddr: "127.0.0.1", discovery: true });
    mockSelectInstances.mockResolvedValue([{ ip: "::1", port: 4100 }]);
    await nacosPlugin().setup(app, setupContext);
    expect(await Promise.all([app.nacos!.discover("peer"), app.nacos!.discover("peer")]))
      .toEqual(["http://[::1]:4100", "http://[::1]:4100"]);
    expect(mockSelectInstances).toHaveBeenCalledTimes(1);
    await closeHandlers[0]!();
    expect(mockRegisterInstance).not.toHaveBeenCalled();
    expect(mockDeregisterInstance).not.toHaveBeenCalled();
  });

  it("coalesces the SDK query and chooses an instance independently per caller", async () => {
    const { app, closeHandlers } = createAppMock({ serverAddr: "127.0.0.1", discovery: true });
    mockSelectInstances.mockResolvedValue([{ ip: "127.0.0.1", port: 4100 }, { ip: "127.0.0.1", port: 4101 }]);
    await nacosPlugin().setup(app, setupContext);
    const random = vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.9);
    try {
      expect(await Promise.all([app.nacos!.discover("peer"), app.nacos!.discover("peer")]))
        .toEqual(["http://127.0.0.1:4100", "http://127.0.0.1:4101"]);
      expect(mockSelectInstances).toHaveBeenCalledTimes(1);
    } finally {
      random.mockRestore();
      await closeHandlers[0]!();
    }
  });

  it("rejects the application waiter immediately and drains the SDK query before close", async () => {
    const { app, closeHandlers } = createAppMock({ serverAddr: "127.0.0.1", discovery: true });
    let finishQuery!: (hosts: Array<{ ip: string; port: number }>) => void;
    mockSelectInstances.mockReturnValue(new Promise(resolve => { finishQuery = resolve; }));
    await nacosPlugin().setup(app, setupContext);
    const query = app.nacos!.discover("peer");
    const rejected = expect(query).rejects.toThrow("cancelled");
    await Promise.resolve();
    expect(mockSelectInstances).toHaveBeenCalledTimes(1);
    const closed = closeHandlers[0]!();
    await rejected;
    expect(mockCloseNaming).not.toHaveBeenCalled();
    finishQuery([{ ip: "127.0.0.1", port: 4100 }]);
    await closed;
    expect(mockCloseNaming).toHaveBeenCalledTimes(1);
  });

  it("registers ready only after the listener marker, uses the app port, and reuses close", async () => {
    const { app, beforeListen, readyHandlers, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1", service: { name: "peer", ip: "127.0.0.1" }, registrationMode: "ready",
    });
    await nacosPlugin().setup(app, setupContext);
    await readyHandlers[0]!();
    expect(mockRegisterInstance).not.toHaveBeenCalled();
    beforeListen[0]!();
    await readyHandlers[0]!();
    expect(mockRegisterInstance).toHaveBeenCalledWith("peer", expect.objectContaining({ port: 3015 }), "DEFAULT_GROUP");
    const close = closeHandlers[0]!;
    expect(close()).toBe(close());
    await close();
    expect(mockDeregisterInstance).toHaveBeenCalledTimes(1);
  });

  it("keeps dynamic config available when ready registration fails without leaking the SDK error", async () => {
    const { app, beforeListen, readyHandlers, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1", service: { name: "peer", ip: "127.0.0.1" },
      registrationMode: "ready", config: { dataId: "feature" },
    });
    mockRegisterInstance.mockRejectedValue(new Error("SYNTH_SECRET"));
    mockGetConfig.mockResolvedValue('{"enabled":true}');
    await nacosPlugin().setup(app, setupContext);
    beforeListen[0]!();
    await readyHandlers[0]!();
    await expect(app.nacos!.discover("peer")).rejects.toThrow("unavailable");
    expect(app.remoteConfig).toEqual({ enabled: true });
    expect(JSON.stringify(vi.mocked(app.logger.warn).mock.calls)).not.toContain("SYNTH_SECRET");
    expect(mockCloseNaming).toHaveBeenCalledTimes(1);
    await closeHandlers[0]!();
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
  });

  it("restores a lower-priority value on null and discards late callbacks", async () => {
    const { app, closeHandlers } = createAppMock({
      serverAddr: "127.0.0.1", configs: [{ dataId: "base" }, { dataId: "over" }],
    });
    mockGetConfig.mockResolvedValueOnce('{"value":1}').mockResolvedValueOnce('{"value":2}');
    await nacosPlugin().setup(app, setupContext);
    const stable = app.remoteConfig;
    const listener = mockSubscribe.mock.calls[1]![1] as (value: unknown) => void;
    listener(null);
    expect(stable).toEqual({ value: 1 });
    await closeHandlers[0]!();
    listener('{"value":3}');
    expect(app.remoteConfig).toBe(stable);
    expect(stable).toEqual({ value: 1 });
  });

  it("cleans up after a synchronous subscription failure", async () => {
    const { app } = createAppMock({ serverAddr: "127.0.0.1", config: { dataId: "one" } });
    mockSubscribe.mockImplementation(() => { throw new Error("SYNTH_SECRET"); });
    await expect(nacosPlugin().setup(app, setupContext)).rejects.toThrow("setup failed");
    expect(mockCloseConfig).toHaveBeenCalledTimes(1);
    expect(app.extend).not.toHaveBeenCalled();
  });
});
