/**
 * SET-DEEP-4 (migration 1635): a background loop whose period is read at every arm, so a change of the operational limit applies on the next tick.
 * The arm happens right after the tick starts the work (the work itself is fire-and-forget, exactly like the setInterval it replaces), so overlap
 * behaviour is unchanged. The period is clamped to one second against a bad stored value.
 */
export interface LoopHandle {
  stop(): void;
}

export function startLoop(getMs: () => number, run: () => void): LoopHandle {
  let timer: NodeJS.Timeout | undefined;
  const arm = (): void => {
    timer = setTimeout(() => {
      try {
        run();
      } finally {
        arm();
      }
    }, Math.max(1_000, getMs()));
    timer.unref();
  };
  arm();
  return { stop: (): void => { if (timer) clearTimeout(timer); } };
}
