/** Coalesce frequent updates without starving writes during a long stream. */
export function createBufferedTask(wait = 500) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const task = pending; pending = undefined;
    task?.();
  };
  return {
    schedule(task: () => void) { pending = task; if (timer === undefined) timer = setTimeout(flush, wait); },
    flush,
  };
}
