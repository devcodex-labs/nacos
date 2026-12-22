import { isIP } from "node:net";

export interface NacosConfigOptions {
  dataId: string;
  group?: string;
}

export interface NacosConfigSources {
  config?: NacosConfigOptions;
  configs?: NacosConfigOptions[];
}

export interface NacosServiceOptions {
  name: string;
  ip: string;
  port: number;
  group?: string;
  metadata?: Record<string, string>;
}

export type NacosServiceInput = Omit<NacosServiceOptions, "port"> & { port?: number };
export type NacosRegistrationMode = "setup" | "ready";

export interface NacosPluginOptions extends NacosConfigSources {
  enabled?: boolean;
  serverAddr?: string | undefined;
  namespace?: string | undefined;
  username?: string | undefined;
  password?: string | undefined;
  service?: NacosServiceInput;
  registrationMode?: NacosRegistrationMode;
  discovery?: boolean;
  bootstrap?: NacosConfigSources;
}

export const DEFAULT_GROUP = "DEFAULT_GROUP";
export const DEFAULT_NAMESPACE = "public";
export const MAX_TIMEOUT = 2_147_483_647;

export type Source = Required<NacosConfigOptions>;
export type Connection = {
  serverAddr: string;
  namespace: string;
  username?: string;
  password?: string;
};

export function failure(message: string): Error {
  return new Error(`[vextjs-nacos] ${message}`);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-z\d_.:-]+$/i.test(value) && value !== "." && value !== "..";
}

export function sources(value: unknown): Source[] {
  if (value === undefined) return [];
  if (!isObject(value) || (value.configs !== undefined && !Array.isArray(value.configs))) {
    throw failure("Invalid config sources");
  }
  const entries = [...(value.config === undefined ? [] : [value.config]), ...(value.configs ?? [])];
  return entries.map((entry, index) => {
    if (!isObject(entry) || !isIdentifier(entry.dataId)) {
      throw failure(`Invalid config entry at index ${index}: dataId is required and must be valid`);
    }
    const group = entry.group === undefined ? DEFAULT_GROUP : entry.group;
    if (!isIdentifier(group)) throw failure(`Invalid group at config entry ${index}`);
    return { dataId: entry.dataId, group };
  });
}

export function sourceKey(source: Source): string {
  return JSON.stringify([source.dataId, source.group]);
}

export function normalizeConnection(value: Record<string, unknown>): Connection {
  if (typeof value.serverAddr !== "string" || !value.serverAddr.trim()) {
    throw failure("Nacos requires serverAddr");
  }

  const serverAddr = value.serverAddr.split(",").map((address) => {
    const match = /^(\[[a-f\d:.]+\]|[a-z\d_.-]+)(?::(\d+))?$/i.exec(address.trim());
    const hostname = match?.[1];
    const rawPort = match?.[2];
    if (!hostname || (hostname.startsWith("[") && isIP(hostname.slice(1, -1)) !== 6)) {
      throw failure("Invalid serverAddr");
    }
    const port = rawPort === undefined ? 8848 : Number(rawPort);
    if (!validPort(port)) throw failure("Invalid serverAddr port");
    return `${hostname}:${port}`;
  }).join(",");

  const { namespace = DEFAULT_NAMESPACE, username, password } = value;
  if (typeof namespace !== "string" || /[\\/\u0000-\u001f]/.test(namespace) || namespace === "." || namespace === "..") {
    throw failure("Invalid Nacos namespace");
  }
  if ((username !== undefined && typeof username !== "string")
    || (password !== undefined && typeof password !== "string")
    || Boolean(username) !== Boolean(password)) {
    throw failure("Nacos authentication requires a username and password pair");
  }
  return { serverAddr, namespace, username, password } as Connection;
}

export function validPort(port: unknown): port is number {
  return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function normalizeService(value: unknown, appPort: unknown): Required<Omit<NacosServiceOptions, "metadata">> & Pick<NacosServiceOptions, "metadata"> {
  if (!isObject(value) || typeof value.name !== "string" || !value.name.trim()
    || typeof value.ip !== "string" || !isIP(value.ip) || /^0\.0\.0\.0$/.test(value.ip)
    || (isIP(value.ip) === 6 && new URL(`http://[${value.ip}]/`).hostname === "[::]")) {
    throw failure("Invalid Nacos service name or instance IP");
  }
  const port = value.port === undefined ? appPort : value.port;
  if (!validPort(port)) throw failure("Invalid Nacos service port");
  const group = value.group === undefined ? DEFAULT_GROUP : value.group;
  if (typeof group !== "string" || !group.trim()) throw failure("Invalid Nacos service group");
  const metadata = value.metadata;
  if (metadata !== undefined
    && (!isObject(metadata) || Object.values(metadata).some((item) => typeof item !== "string"))) {
    throw failure("Invalid Nacos service metadata");
  }
  return {
    name: value.name,
    ip: value.ip,
    port,
    group,
    metadata: metadata === undefined ? undefined : { ...metadata } as Record<string, string>,
  };
}
