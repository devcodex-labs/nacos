import { mergeSources, parseConfig, uniqueSources, type Patch } from "./config.js";
import { waitFor, onAbort } from "./lifecycle.js";
import { failure, isObject, MAX_TIMEOUT, normalizeConnection, sourceKey, sources, type NacosConfigSources } from "./options.js";
import { loadSdk, openConfig } from "./sdk.js";

export interface NacosBootstrapProviderMetadata {
  name?: string;
  required?: boolean;
  timeoutMs?: number;
}

export interface NacosBootstrapProviderOptions extends NacosBootstrapProviderMetadata, NacosConfigSources {
  serverAddr: string;
  namespace?: string | undefined;
  username?: string | undefined;
  password?: string | undefined;
}

export interface NacosBootstrapContextOptions extends NacosBootstrapProviderMetadata {
  allowKeys?: readonly string[];
  serverAddr?: never;
  namespace?: never;
  username?: never;
  password?: never;
  config?: never;
  configs?: never;
}

export interface NacosBootstrapLoadContext {
  readonly baseConfig: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
  readonly command: "start" | "dev" | "test" | "build";
}

export interface NacosBootstrapProvider extends NacosBootstrapProviderMetadata {
  name: string;
  load(ctx?: NacosBootstrapLoadContext): Promise<Patch>;
}

export interface NacosContextBootstrapProvider extends NacosBootstrapProviderMetadata {
  name: string;
  load(ctx: NacosBootstrapLoadContext): Promise<Patch | null>;
}

export function createNacosBootstrapProvider(options: NacosBootstrapProviderOptions): NacosBootstrapProvider;
export function createNacosBootstrapProvider(options?: NacosBootstrapContextOptions): NacosContextBootstrapProvider;
export function createNacosBootstrapProvider(
  options: NacosBootstrapProviderOptions | NacosBootstrapContextOptions = {},
): NacosBootstrapProvider | NacosContextBootstrapProvider {
  if (!isObject(options)) throw failure("Invalid Bootstrap Provider options");
  const legacy = Object.hasOwn(options, "serverAddr");
  if (legacy && Object.hasOwn(options, "allowKeys")) throw failure("allowKeys requires context mode");
  if (!legacy && ["config", "configs", "namespace", "username", "password"].some((key) => Object.hasOwn(options, key))) {
    throw failure("Explicit Bootstrap Provider requires serverAddr");
  }

  const { name = "nacos-bootstrap-provider", required, timeoutMs } = options;
  if (typeof name !== "string" || !name.trim()) throw failure("Invalid Bootstrap Provider name");
  if (required !== undefined && typeof required !== "boolean") throw failure("Invalid Bootstrap Provider required flag");
  if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < (legacy ? 0 : 1) || timeoutMs > MAX_TIMEOUT)) {
    throw failure("Invalid Bootstrap Provider timeoutMs");
  }

  const keys = "allowKeys" in options ? options.allowKeys : undefined;
  if (keys !== undefined && (!Array.isArray(keys) || !keys.length || keys.some((key) => typeof key !== "string" || !key.trim()))) {
    throw failure("Invalid Bootstrap Provider allowKeys");
  }
  const allowKeys = keys === undefined ? undefined : new Set<string>(keys);
  const explicitConnection = legacy ? normalizeConnection(options) : undefined;
  const explicitEntries = legacy ? sources(options) : [];
  if (legacy && !explicitEntries.length) throw failure("createNacosBootstrapProvider requires config or configs");

  async function load(ctx?: NacosBootstrapLoadContext): Promise<Patch | null> {
    if (!legacy && !ctx) throw failure("Bootstrap Provider load requires context");
    if (!legacy && ctx?.command === "build") return null;
    const base = ctx?.baseConfig.nacos;
    if (!legacy && (base === undefined || (isObject(base) && base.enabled === false))) return null;
    if (!legacy && !isObject(base)) throw failure("Invalid nacos configuration");
    const entries = legacy ? explicitEntries : sources((base as Record<string, unknown>).bootstrap);
    if (!entries.length) return null;
    const connection = explicitConnection ?? normalizeConnection(base as Record<string, unknown>);

    const signal = ctx?.signal;
    const deadline = Date.now() + (typeof timeoutMs === "number" ? timeoutMs : 10_000);
    if (signal?.aborted) throw failure("Bootstrap Config cancelled");
    const sdk = await waitFor(loadSdk(), { signal, deadline, label: "Bootstrap SDK load" });
    if (signal?.aborted) throw failure("Bootstrap Config cancelled");
    if ((timeoutMs !== 0) && Date.now() >= deadline) throw failure("Bootstrap Config timed out");

    // Legacy Providers use the stock SDK snapshot/fallback. Context mode requires fresh reads.
    const owner = openConfig(sdk, connection, !legacy, () => {});
    const detach = onAbort(signal, () => { void owner.close(); });
    try {
      const state = new Map<string, Patch>();
      for (const source of uniqueSources(entries)) {
        if (signal?.aborted) throw failure("Bootstrap Config cancelled");
        const operation = Promise.resolve().then(() => owner.client.getConfig(source.dataId, source.group))
          .catch(() => { throw failure("Bootstrap Config read failed"); });
        const raw = await waitFor(operation, { signal, deadline, label: "Bootstrap Config read" });
        const patch = parseConfig(raw, allowKeys, !legacy);
        if (patch) state.set(sourceKey(source), patch);
      }
      if (!legacy && !state.size) throw failure("Bootstrap Config returned no configuration");
      return mergeSources(entries, state);
    } finally {
      detach();
      await owner.close();
    }
  }

  // The explicit branch rejects missing declarations above and always yields a patch.
  return legacy
    ? { name, required, timeoutMs, async load(ctx?: NacosBootstrapLoadContext) { return (await load(ctx)) ?? {}; } }
    : { name, required, timeoutMs, load };
}
