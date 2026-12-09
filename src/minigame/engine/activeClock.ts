// Time limits count only while the bot is up. Events (presses, beats) arrive
// at most a few seconds apart while a game runs, so a longer gap means the bot
// was down, and it adds nothing.
export const MAX_GAP_MS = 10_000;

export function activeMsAt(s: { activeMs: number; lastEventAt: number }, now: number): number {
  const gap = Math.max(0, now - s.lastEventAt);
  return s.activeMs + (gap > MAX_GAP_MS ? 0 : gap);
}
