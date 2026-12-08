import { IDLE_STEP_MS } from "./rules";

// One pending idle step per run, in this process only. A restart drops the
// timers on purpose: the alarm clock pauses, and the next press resumes play.

const timers = new Map<string, { turn: number; timer: ReturnType<typeof setTimeout> }>();

/** Arms the step for `turn`. An arm for an older turn than the one armed is ignored. */
export function armIdleClock(runId: string, turn: number, onFire: () => Promise<void>): void {
  const current = timers.get(runId);
  if (current && current.turn > turn) return;
  disarmIdleClock(runId);
  const timer = setTimeout(() => {
    timers.delete(runId);
    onFire().catch((err) => console.error("heist: idle step failed:", err));
  }, IDLE_STEP_MS);
  timers.set(runId, { turn, timer });
}

export function disarmIdleClock(runId: string): void {
  const current = timers.get(runId);
  if (current) clearTimeout(current.timer);
  timers.delete(runId);
}

export function isIdleClockArmed(runId: string): boolean {
  return timers.has(runId);
}
