import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const compiled = resolve(root, "dist-cjs");
const cjs = resolve(dist, "cjs");

if (!existsSync(resolve(compiled, "index.js")) || !existsSync(resolve(dist, "index.d.ts"))) {
  throw new Error("Missing ESM or CommonJS build output");
}

rmSync(cjs, { recursive: true, force: true });
cpSync(compiled, cjs, { recursive: true });
writeFileSync(resolve(dist, "index.d.cts"), `import type * as api from "./index.js" with { "resolution-mode": "import" };
export type * from "./index.js" with { "resolution-mode": "import" };
export declare const nacosPlugin: typeof api.nacosPlugin;
export declare const createNacosBootstrapProvider: typeof api.createNacosBootstrapProvider;
export default nacosPlugin;
`);
writeFileSync(resolve(cjs, "package.json"), '{"type":"commonjs"}\n');
writeFileSync(resolve(dist, "index.cjs"), '"use strict";\nmodule.exports = require("./cjs/index.js");\n');
rmSync(compiled, { recursive: true });
