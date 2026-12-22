import { isIP } from "node:net";
import { waitFor } from "./lifecycle.js";
import { DEFAULT_GROUP, failure, validPort, type Connection, type NacosServiceOptions } from "./options.js";
import type { loadSdk, NamingClient } from "./sdk.js";

type Service = Omit<NacosServiceOptions, "group"> & { group: string };
type Reporter = (message: string) => void;
type Instance = Awaited<ReturnType<NamingClient["selectInstances"]>>[number];

export function openNaming(
  sdk: Awaited<ReturnType<typeof loadSdk>>,
  connection: Connection,
  report: Reporter,
) {
  // The SDK logger receives strings, structured payloads and raw SDK errors.
  // Emit only messages selected by the plugin.
  const diagnostic = () => report("Naming SDK operation failed");
  const logger = {
    info() {},
    log() {},
    debug() {},
    warn: diagnostic,
    error: diagnostic,
  };
  const client = new sdk.NacosNamingClient({
    serverList: connection.serverAddr,
    namespace: connection.namespace,
    username: connection.username,
    password: connection.password,
    logger: logger as unknown as typeof console,
  }) as unknown as NamingClient;
  client.on("error", diagnostic);

  const controller = new AbortController();
  const signal = controller.signal;
  const discoveries = new Map<string, Promise<Instance[]>>();
  let attempt: Promise<void> | undefined;
  let confirmed: Service | undefined;
  let closed: Promise<void> | undefined;

  async function register(service: Service) {
    if (signal.aborted) throw failure("Naming client unavailable");
    const { name, group, ip, port, metadata } = service;
    attempt = Promise.resolve().then(() => client.registerInstance(name, { ip, port, metadata }, group))
      .then(() => { confirmed = service; });
    try {
      await waitFor(attempt, { signal, deadline: Date.now() + 5_000, label: "Service registration" });
    } catch {
      report("Service registration failed, remote registration status may be unknown");
      throw failure("Service registration failed");
    }
  }

  async function discover(name: string, group = DEFAULT_GROUP): Promise<string> {
    if (signal.aborted) throw failure("Naming client unavailable");
    if (typeof name !== "string" || !name.trim() || typeof group !== "string" || !group.trim()) {
      throw failure("Invalid service query");
    }
    const key = JSON.stringify([name, group]);
    let query = discoveries.get(key);
    if (!query) {
      query = Promise.resolve().then(() => {
        if (signal.aborted) throw failure("Naming client unavailable");
        return client.selectInstances(name, group, undefined, true);
      }).catch(() => { throw failure("Service discovery query failed"); });
      discoveries.set(key, query);
      const clear = () => { discoveries.delete(key); };
      query.then(clear, clear);
    }

    const deadline = Date.now() + 5_000;
    const instances = await waitFor(query, { signal, deadline, label: "Service discovery" });
    if (signal.aborted) throw failure("Naming client unavailable");
    const available = instances.filter((entry) =>
      entry && isIP(entry.ip) && validPort(entry.port)
      && entry.ip !== "0.0.0.0"
      && !(isIP(entry.ip) === 6 && new URL(`http://[${entry.ip}]/`).hostname === "[::]"),
    );
    if (!available.length) throw failure("No healthy instances for service");
    const { ip, port } = available[Math.floor(Math.random() * available.length)]!;
    return `http://${isIP(ip) === 6 ? `[${ip}]` : ip}:${port}`;
  }

  async function closeClient() {
    try {
      await client.close();
    } catch {
      report("Naming client close failed");
    }
  }

  function close(): Promise<void> {
    if (closed) return closed;
    controller.abort();
    const pending = [...discoveries.values()];
    closed = (async () => {
      const deadline = Date.now() + 2_000;
      if (attempt && !confirmed) {
        try {
          await waitFor(attempt, { deadline, label: "Pending registration" });
        } catch {
          report("Closed with registration status unconfirmed");
        }
      }
      if (confirmed && Date.now() < deadline) {
        const { name, group, ip, port } = confirmed;
        const deregister = Promise.resolve().then(() => client.deregisterInstance(name, { ip, port }, group));
        try {
          await waitFor(deregister, { deadline, label: "Service deregistration" });
        } catch {
          report("Deregister failed");
        }
      }
      if (pending.length) {
        // The SDK can schedule a poll as its first lookup completes. Let the
        // original operations finish before closing the reactor and its timers.
        const drained = Promise.allSettled(pending);
        try {
          await waitFor(drained, { deadline, label: "Pending discovery" });
        } catch {
          report("Naming close is waiting for in-flight SDK queries");
          // Keep observing late completion after the application's close budget.
          void drained.then(closeClient).catch(() => report("Deferred Naming close failed"));
          return;
        }
      }
      await closeClient();
    })();
    return closed;
  }

  return { client, register, discover, close };
}
