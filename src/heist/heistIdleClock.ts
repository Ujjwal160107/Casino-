import { IDLE_STEP_MS } from "./rules";

// One pending idle step per run, in this process only. A restart drops the
// timers on purpose: the alarm clock pauses, and the next press resumes play.

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function armIdleClock(runId: string, onFire: () => Promise<void>): void {
  disarmIdleClock(runId);
  timers.set(runId, setTimeout(() => {
    timers.delete(runId);
    onFire().catch((err) => console.error("heist: idle step failed:", err));
  }, IDLE_STEP_MS));
}

export function disarmIdleClock(runId: string): void {
  const t = timers.get(runId);
  if (t) clearTimeout(t);
  timers.delete(runId);
}
