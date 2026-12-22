import { failure } from "./options.js";

export function onAbort(signal: AbortSignal | undefined, action: () => void): () => void {
  if (!signal) return () => {};
  if (signal.aborted) {
    action();
    return () => {};
  }
  signal.addEventListener("abort", action, { once: true });
  return () => signal.removeEventListener("abort", action);
}

// Callers manage the transport and must keep observing the operation after a timeout.
export async function waitFor<T>(operation: Promise<T>, context: {
  signal?: AbortSignal;
  deadline?: number;
  label: string;
}): Promise<T> {
  const { signal, deadline, label } = context;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach = () => {};
  try {
    return await new Promise<T>((resolve, reject) => {
      operation.then(resolve, reject);
      detach = onAbort(signal, () => reject(failure(`${label} cancelled`)));
      if (deadline !== undefined) {
        timer = setTimeout(() => reject(failure(`${label} timed out`)), Math.max(0, deadline - Date.now()));
      }
    });
  } finally {
    clearTimeout(timer);
    detach();
  }
}
