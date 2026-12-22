import cluster from "node:cluster";
import type { VextPlugin } from "vextjs" with { "resolution-mode": "import" };
import { mergeSources, parseConfig, uniqueSources, type Patch } from "./config.js";
import { onAbort, waitFor } from "./lifecycle.js";
import { openNaming } from "./naming.js";
import { failure, normalizeConnection, normalizeService, sourceKey, sources, type NacosPluginOptions } from "./options.js";
import { loadSdk, openConfig } from "./sdk.js";

export function nacosPlugin(options: Partial<Omit<NacosPluginOptions, "bootstrap">> = {}): VextPlugin {
  return {
    name: "nacos",
    async setup(app, context) {
      const config = { ...app.config.nacos, ...options };
      if (config.enabled === false) {
        app.logger.debug("[vextjs-nacos] disabled, skipping setup");
        return;
      }
      const { registrationMode, discovery } = config;
      if (discovery !== undefined && typeof discovery !== "boolean") throw failure("Invalid discovery flag");
      if (registrationMode !== undefined && registrationMode !== "setup" && registrationMode !== "ready") {
        throw failure("Invalid Nacos registrationMode");
      }
      if (registrationMode !== undefined && config.service === undefined) throw failure("registrationMode requires service");
      if (registrationMode === "ready" && cluster.isWorker) throw failure("ready registration requires a single process");
      if (config.serverAddr === undefined || config.serverAddr === "") {
        if (discovery === true || registrationMode === "ready") throw failure("Nacos requires serverAddr");
        app.logger.debug("[vextjs-nacos] serverAddr missing, skipping setup");
        return;
      }

      const entries = sources(config);
      const hasNaming = config.service !== undefined || discovery === true;
      if (!entries.length && !hasNaming) {
        app.logger.debug("[vextjs-nacos] no config/service or discovery configured, skipping setup");
        return;
      }
      const connection = normalizeConnection(config);
      const service = config.service === undefined ? undefined : normalizeService(config.service, app.config.port);
      if (registrationMode === "ready" && (!app.hooks?.on || typeof app.onReady !== "function")) {
        throw failure("ready registration requires VextJS listener and ready hooks");
      }

      const logger = app.logger;
      const warn = (message: string) => logger.warn(`[vextjs-nacos] ${message}`);
      const controller = new AbortController();
      const signal = controller.signal;
      let configOwner: ReturnType<typeof openConfig> | undefined;
      let namingOwner: ReturnType<typeof openNaming> | undefined;
      let detachListen: (() => void) | undefined;
      const unsubscribe: Array<() => void> = [];
      let closed: Promise<void> | undefined;

      const close = (): Promise<void> => {
        if (closed) return closed;
        controller.abort();
        closed = (async () => {
          detachListen?.();
          try {
            await namingOwner?.close();
          } finally {
            for (const remove of unsubscribe) {
              try { remove(); } catch { warn("Config unsubscribe failed"); }
            }
            await configOwner?.close();
          }
        })();
        return closed;
      };

      const detachAbort = onAbort(context?.signal, () => {
        void close().catch(() => warn("Plugin abort cleanup failed"));
      });
      try {
        if (signal.aborted) throw failure("Nacos setup cancelled");
        const sdk = await waitFor(loadSdk(), { signal, label: "Nacos SDK load" });
        if (signal.aborted) throw failure("Nacos setup cancelled");
        app.onClose(close);

        if (entries.length) {
          const { client } = configOwner = openConfig(sdk, connection, false, warn);
          const state = new Map<string, Patch>();
          const remoteConfig: Patch = {};
          const update = (key: string, value: unknown) => {
            if (signal.aborted) return;
            const patch = parseConfig(value);
            const next = new Map(state);
            if (patch) next.set(key, patch);
            else next.delete(key);
            const merged = mergeSources(entries, next);
            state.clear();
            for (const [source, data] of next) state.set(source, data);
            for (const field of Object.keys(remoteConfig)) delete remoteConfig[field];
            Object.assign(remoteConfig, merged);
          };

          const unique = uniqueSources(entries);
          for (const source of unique) {
            if (signal.aborted) throw failure("Nacos setup cancelled");
            const key = sourceKey(source);
            try {
              const fetch = Promise.resolve().then(() => client.getConfig(source.dataId, source.group));
              update(key, await waitFor(fetch, { signal, deadline: Date.now() + 3_100, label: "Initial Config read" }));
            } catch {
              if (signal.aborted) throw failure("Nacos setup cancelled");
              warn("Initial config fetch failed");
            }
          }
          if (signal.aborted) throw failure("Nacos setup cancelled");
          // Register every source in the same turn, before the SDK starts its shared long poll.
          for (const source of unique) {
            const key = sourceKey(source);
            const listener = (value: unknown) => {
              try { update(key, value); } catch { warn("Config parse failed or update rejected"); }
            };
            unsubscribe.push(() => client.unSubscribe(source, listener));
            client.subscribe(source, listener);
          }
          app.extend("remoteConfig", remoteConfig);
        }

        if (hasNaming) {
          const owner = namingOwner = openNaming(sdk, connection, warn);
          await waitFor(owner.client.ready(), { signal, deadline: Date.now() + 5_000, label: "Naming initialization" });
          if (signal.aborted) throw failure("Nacos setup cancelled");
          if (service && registrationMode === "ready") {
            let beforeListen = false;
            detachListen = app.hooks.on("server:beforeListen", () => { beforeListen = true; });
            app.onReady(async () => {
              if (!beforeListen || signal.aborted) return;
              beforeListen = false;
              try {
                await owner.register(service);
              } catch {
                await owner.close();
              }
            });
          } else if (service) {
            if (cluster.isWorker) warn("Cluster workers may register overlapping service identities");
            await waitFor(owner.register(service), { signal, label: "Service registration" });
          }
          app.extend("nacos", { naming: owner.client, discover: owner.discover });
        }
      } catch {
        try {
          await close();
        } catch {
          warn("Plugin setup cleanup failed");
        }
        throw failure("Nacos setup failed or was cancelled");
      } finally {
        detachAbort();
      }
    },
  };
}

export default nacosPlugin;
