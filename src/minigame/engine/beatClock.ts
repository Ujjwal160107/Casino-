// One pending beat per run, in this process only. A restart drops the timers
// on purpose: the game's clock pauses, and the next press resumes play.

const timers = new Map<string, { turn: number; timer: ReturnType<typeof setTimeout> }>();

/** Arms the beat for `turn`. An arm for an older turn than the one armed is ignored. */
export function armBeat(runId: string, turn: number, ms: number, onFire: () => Promise<void>): void {
  const current = timers.get(runId);
  if (current && current.turn > turn) return;
  disarmBeat(runId);
  const timer = setTimeout(() => {
    timers.delete(runId);
    onFire().catch((err) => console.error("minigame: beat failed:", err));
  }, ms);
  timers.set(runId, { turn, timer });
}

export function disarmBeat(runId: string): void {
  const current = timers.get(runId);
  if (current) clearTimeout(current.timer);
  timers.delete(runId);
}

export function isBeatArmed(runId: string): boolean {
  return timers.has(runId);
}
