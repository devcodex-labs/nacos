import { EventEmitter } from "node:events";
import { request } from "node:http";
import { stringify, type ParsedUrlQueryInput } from "node:querystring";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_NAMESPACE, failure, type Connection, type Source } from "./options.js";

type Report = (message: string) => void;
type ConfigListener = (value: unknown) => void;

interface ConfigClient extends EventEmitter {
  getConfig(dataId: string, group: string): Promise<unknown>;
  subscribe(entry: Source, listener: ConfigListener): void;
  unSubscribe(entry: Source, listener: ConfigListener): void;
  close(): void;
}

export interface NamingClient extends EventEmitter {
  ready(): Promise<void>;
  registerInstance(name: string, instance: unknown, group?: string): Promise<void>;
  deregisterInstance(name: string, instance: unknown, group?: string): Promise<void>;
  selectInstances(
    name: string, group?: string, clusters?: string, healthy?: boolean,
  ): Promise<Array<{ ip: string; port: number }>>;
  close(): Promise<void>;
}

interface TransportOptions {
  method: string;
  headers?: Record<string, string | undefined>;
  data?: ParsedUrlQueryInput;
  timeout: number;
  dataAsQueryString?: boolean;
}

async function requestConfig(url: string, options: TransportOptions, signal: AbortSignal) {
  signal.throwIfAborted();
  const address = new URL(url);
  const data = stringify(options.data ?? {});
  const query = options.method === "GET" || options.dataAsQueryString;
  if (query) address.search = data;
  const headers = Object.fromEntries(Object.entries(options.headers ?? {}).filter(([, value]) => value !== undefined));
  const body = query ? undefined : data;
  if (body) headers["Content-Length"] = String(Buffer.byteLength(body));

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<{ status?: number; headers: Record<string, unknown>; data: string }>((resolve, reject) => {
      const req = request(address, { method: options.method, headers, signal, agent: false }, (response) => {
        response.setEncoding("utf8");
        let text = "";
        response.on("data", (chunk: string) => { text += chunk; });
        response.once("error", reject);
        response.once("end", () => resolve({ status: response.statusCode, headers: response.headers, data: text }));
      });
      req.once("error", reject);
      timeout = setTimeout(() => req.destroy(failure("Config transport timed out")), options.timeout);
      req.end(body);
    });
  } finally {
    clearTimeout(timeout);
  }
}

class NoSnapshot extends EventEmitter {
  readonly cacheDir = undefined;
  get() { return null; }
  save() {}
  delete() {}
  batchSave() {}
}

let sdkPromise: Promise<typeof import("nacos")> | undefined;
export async function loadSdk() {
  sdkPromise ??= import("nacos");
  try {
    return await sdkPromise;
  } catch {
    sdkPromise = undefined;
    throw failure("Could not load the Nacos SDK");
  }
}

export function openConfig(
  sdk: Awaited<ReturnType<typeof loadSdk>>,
  connection: Connection,
  fresh: boolean,
  report: Report,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const notify = () => { if (!signal.aborted) report("Config SDK operation failed"); };

  class OwnedWorker extends sdk.ClientWorker {
    override close() {
      super.close();
      // Stock ClientWorker removes its listeners but may still emit a delayed error.
      this.on("error", notify);
    }
  }
  class OwnedClient extends sdk.DataClient {
    override getSnapshot() {
      return fresh ? new NoSnapshot() : super.getSnapshot();
    }
    override getClientWorker(options: unknown) {
      return new OwnedWorker(options);
    }
    override getServerListManager() {
      const base = super.getServerListManager();
      const manager = base as typeof base & EventEmitter;
      return {
        on: manager.on.bind(manager),
        close: manager.close.bind(manager),
        getCurrentUnit: manager.getCurrentUnit.bind(manager),
        fetchUnitLists: manager.fetchUnitLists.bind(manager),
        getCurrentServerAddr: manager.getCurrentServerAddr.bind(manager),
        async updateCurrentServer(unit?: string) {
          // HttpAgent retries rejected transports until its deadline.
          // Stop rotation once the owner has closed and allow I/O between retries.
          await sleep(50, undefined, { signal });
          await manager.updateCurrentServer(unit);
        },
      };
    }
  }

  const client = new OwnedClient({
    ...connection,
    namespace: connection.namespace === DEFAULT_NAMESPACE ? "" : connection.namespace,
    requestTimeout: 3_000,
    httpclient: {
      request: (url: string, options: TransportOptions) => requestConfig(url, options, signal),
    },
  }) as unknown as ConfigClient;
  client.on("error", notify);

  let closed: Promise<void> | undefined;
  return {
    client,
    close(): Promise<void> {
      if (closed) return closed;
      controller.abort();
      closed = Promise.resolve().then(() => client.close()).catch(() => report("Config client close failed"));
      return closed;
    },
  };
}
