import { describe, it, expect } from "vitest";
import { roomsForLevel } from "../../src/heist/rooms";
import { getLevel, HEIST_LEVELS, type Difficulty } from "../../src/heist/levels";
import { play, typicalPlayer, randomAction, mulberry32 } from "./support/planner";

// Win rates for a typical player: plays off what the map shows (cones now and
// after the guards' next step), and makes a careless move 1 time in 10.
// Owner targets (2026-12-10): about 80% / 60% / 40% for easy / medium / hard.
// Measured 2026-12-11: easy 81-90, medium 52-66 (avg 59), hard 37-45 (avg 42).
const RUNS = 2000;
/** Owner targets are per difficulty; a single level may sit further out. */
const AVERAGE: Record<Difficulty, { min: number; max: number }> = {
  easy: { min: 72, max: 92 },
  medium: { min: 52, max: 68 },
  hard: { min: 32, max: 48 },
};
const PER_LEVEL: Record<Difficulty, { min: number; max: number }> = {
  easy: { min: 65, max: 95 },
  medium: { min: 45, max: 75 },
  hard: { min: 25, max: 55 },
};

function winRate(levelId: number, pick: Parameters<typeof play>[3]): number {
  const rooms = roomsForLevel(levelId);
  const guards = getLevel(levelId)!.guards;
  let wins = 0;
  for (const room of rooms) {
    for (let i = 0; i < RUNS; i++) if (play(room, guards, mulberry32(i + 1), pick) === "escaped") wins++;
  }
  return Math.round((100 * wins) / (RUNS * rooms.length));
}

const typical = new Map(HEIST_LEVELS.map((l) => [l.id, 0]));

describe("heist balance", () => {
  it.each(HEIST_LEVELS.map((l) => [l.name, l] as const))("a typical player wins %s within its level band", (_name, level) => {
    const rate = winRate(level.id, (s, r, rng) => typicalPlayer(s, r, rng));
    typical.set(level.id, rate);
    const band = PER_LEVEL[level.difficulty];
    expect(rate, `${level.name}: ${rate}%`).toBeGreaterThanOrEqual(band.min);
    expect(rate, `${level.name}: ${rate}%`).toBeLessThanOrEqual(band.max);
  });

  it.each(Object.keys(AVERAGE) as Difficulty[])("%s levels average near the owner's target", (d) => {
    const levels = HEIST_LEVELS.filter((l) => l.difficulty === d);
    const avg = Math.round(levels.reduce((n, l) => n + (typical.get(l.id) || winRate(l.id, (s, r, rng) => typicalPlayer(s, r, rng))), 0) / levels.length);
    expect(avg, `${d}: ${avg}%`).toBeGreaterThanOrEqual(AVERAGE[d].min);
    expect(avg, `${d}: ${avg}%`).toBeLessThanOrEqual(AVERAGE[d].max);
  });

  it.each(HEIST_LEVELS.map((l) => [l.name, l.id] as const))("random button mashing rarely wins %s", (_name, id) => {
    expect(winRate(id, (_s, _r, rng) => randomAction(rng))).toBeLessThan(10);
  });
});
