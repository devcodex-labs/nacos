import { failure, isObject, sourceKey, type Source } from "./options.js";

export type Patch = Record<string, unknown>;
const dangerous = new Set(["__proto__", "constructor", "prototype"]);

export function parseConfig(raw: unknown, allowKeys?: ReadonlySet<string>, protectNacos = false): Patch | null {
  if (raw === null || (typeof raw === "string" && !raw.trim())) return null;
  if (typeof raw !== "string") throw failure("Invalid Config response");

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw failure("Config parse failed");
  }
  if (!isObject(value)) throw failure("Config must be a JSON object");
  for (const key of Object.keys(value)) {
    if ((protectNacos && key === "nacos") || (allowKeys && !allowKeys.has(key))) {
      throw failure("Bootstrap config contains a disallowed root key");
    }
  }

  // Iterative validation also checks keys inside arrays and finite JSON numbers.
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (Array.isArray(current)) {
      for (const item of current) pending.push(item);
    } else if (isObject(current)) {
      for (const [key, item] of Object.entries(current)) {
        if (dangerous.has(key)) throw failure("Config contains an unsafe key");
        pending.push(item);
      }
    } else if (typeof current === "number" && !Number.isFinite(current)) {
      throw failure("Config contains a non-finite number");
    }
  }
  return value;
}

export function uniqueSources(entries: Source[]): Source[] {
  return [...new Map(entries.map((entry) => [sourceKey(entry), entry])).values()];
}

export function mergeSources(entries: Source[], state: Map<string, Patch>): Patch {
  const merged: Patch = {};
  for (const source of entries) {
    const patch = state.get(sourceKey(source));
    if (!patch) continue;
    const pending: Array<[Patch, Patch]> = [[merged, patch]];
    while (pending.length) {
      const [target, from] = pending.pop()!;
      for (const [key, value] of Object.entries(from)) {
        if (isObject(value)) {
          const existing = Object.hasOwn(target, key) ? target[key] : undefined;
          const next: Patch = isObject(existing) ? existing : {};
          target[key] = next;
          pending.push([next, value]);
        } else {
          target[key] = Array.isArray(value) ? structuredClone(value) : value;
        }
      }
    }
  }
  return merged;
}
