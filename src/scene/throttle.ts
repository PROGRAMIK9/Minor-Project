/**
 * Calls `write` at most once per `interval` with the newest value.
 * `finish` always writes the last value if it has not been written yet.
 */
export function throttledWrite<T>(write: (value: T) => void, interval = 100) {
  let last = -Infinity;
  let timer: number | undefined;
  let waiting: { value: T } | null = null;
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (!waiting) return;
    const { value } = waiting;
    waiting = null;
    last = performance.now();
    write(value);
  };
  return {
    push(value: T) {
      waiting = { value };
      const wait = last + interval - performance.now();
      if (wait <= 0) flush();
      else timer ??= window.setTimeout(flush, wait);
    },
    finish: flush,
  };
}
