import type { NacosPluginOptions } from "./options.js";

export { createNacosBootstrapProvider } from "./bootstrap.js";
export type {
  NacosBootstrapContextOptions,
  NacosBootstrapLoadContext,
  NacosBootstrapProvider,
  NacosBootstrapProviderMetadata,
  NacosBootstrapProviderOptions,
  NacosContextBootstrapProvider,
} from "./bootstrap.js";
export type {
  NacosConfigOptions,
  NacosConfigSources,
  NacosPluginOptions,
  NacosRegistrationMode,
  NacosServiceInput,
  NacosServiceOptions,
} from "./options.js";
export { nacosPlugin, default } from "./plugin.js";

interface NacosNamingClientLike {
  ready(): Promise<void>;
  registerInstance(name: string, instance: unknown, group?: string): Promise<void>;
  deregisterInstance(name: string, instance: unknown, group?: string): Promise<void>;
  selectInstances(
    name: string, group?: string, clusters?: string, healthy?: boolean,
  ): Promise<Array<{ ip: string; port: number }>>;
  close(): Promise<void>;
}

export interface NacosExtension {
  naming: NacosNamingClientLike;
  discover(serviceName: string, group?: string): Promise<string>;
}

declare module "vextjs" {
  interface VextApp {
    nacos?: NacosExtension;
    remoteConfig?: Record<string, any>;
  }

  interface VextConfig {
    nacos?: NacosPluginOptions;
  }
}
