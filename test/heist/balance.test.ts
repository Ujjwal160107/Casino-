import { describe, it, expect } from "vitest";
import { roomsForLevel } from "../../src/heist/rooms";
import { getLevel, HEIST_LEVELS, type Difficulty } from "../../src/heist/levels";
import { play, typicalPlayer, randomAction, mulberry32 } from "./support/planner";

// Win rates for a typical player: plays off what the map shows (cones now and
// after the guards' next step), and makes a careless move 1 time in 10.
// Owner targets (2026-12-10): about 80% / 60% / 40% for easy / medium / hard.
const RUNS = 2000;
const BANDS: Record<Difficulty, { min: number; max: number }> = {
  easy: { min: 72, max: 92 },
  medium: { min: 52, max: 72 },
  hard: { min: 32, max: 55 },
};
// Medium and hard are re-tuned once cameras and lasers exist (heist crime plan
// Task 5); until then only easy levels are held to their band.
const TUNED: ReadonlySet<Difficulty> = new Set<Difficulty>(["easy"]);
const playable = HEIST_LEVELS.filter((l) => roomsForLevel(l.id).length > 0);

function winRate(levelId: number, pick: Parameters<typeof play>[3]): number {
  const rooms = roomsForLevel(levelId);
  const guards = getLevel(levelId)!.guards;
  let wins = 0;
  for (const room of rooms) {
    for (let i = 0; i < RUNS; i++) if (play(room, guards, mulberry32(i + 1), pick) === "escaped") wins++;
  }
  return Math.round((100 * wins) / (RUNS * rooms.length));
}

describe("heist balance", () => {
  it.each(playable.filter((l) => TUNED.has(l.difficulty)).map((l) => [l.name, l] as const))(
    "a typical player wins %s within its difficulty's band",
    (_name, level) => {
      const band = BANDS[level.difficulty];
      const rate = winRate(level.id, (s, r, rng) => typicalPlayer(s, r, rng));
      expect(rate, `${level.name}: ${rate}%`).toBeGreaterThanOrEqual(band.min);
      expect(rate, `${level.name}: ${rate}%`).toBeLessThanOrEqual(band.max);
    },
  );

  it.each(playable.map((l) => [l.name, l.id] as const))("random button mashing rarely wins %s", (_name, id) => {
    expect(winRate(id, (_s, _r, rng) => randomAction(rng))).toBeLessThan(10);
  });
});
