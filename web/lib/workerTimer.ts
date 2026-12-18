// Lightweight Web Worker timer so backgrounded tabs aren't throttled to 60s+ by the browser.

let sharedWorker: Worker | null = null;
let nextId = 1;
const callbacks = new Map<number, () => void>();

function getWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined") return null;
  if (sharedWorker) return sharedWorker;
  try {
    const code = `
      const timers = new Map();
      self.onmessage = (e) => {
        const { type, id, delay } = e.data;
        if (type === "set") {
          const t = setTimeout(() => {
            timers.delete(id);
            self.postMessage(id);
          }, delay);
          timers.set(id, t);
        } else if (type === "clear") {
          const t = timers.get(id);
          if (t !== undefined) {
            clearTimeout(t);
            timers.delete(id);
          }
        }
      };
    `;
    const blob = new Blob([code], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    sharedWorker = new Worker(url);
    URL.revokeObjectURL(url);
    sharedWorker.onmessage = (e: MessageEvent<number>) => {
      const cb = callbacks.get(e.data);
      if (cb) {
        callbacks.delete(e.data);
        cb();
      }
    };
    return sharedWorker;
  } catch {
    return null;
  }
}

export function setBackgroundTimeout(cb: () => void, delayMs: number): () => void {
  const worker = getWorker();
  if (!worker) {
    const t = setTimeout(cb, delayMs);
    return () => clearTimeout(t);
  }
  const id = nextId++;
  callbacks.set(id, cb);
  worker.postMessage({ type: "set", id, delay: Math.max(0, delayMs) });
  return () => {
    callbacks.delete(id);
    worker.postMessage({ type: "clear", id });
  };
}
