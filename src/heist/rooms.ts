import type { Cell, Room } from "./types";
import { DIFFICULTIES, LEGACY_CRIME_LEVEL, getLevel } from "./levels";

/** Crimes whose text stages the heist replaces (until the old crime board is removed). */
export const HEIST_CRIMES: ReadonlySet<string> = new Set(Object.keys(LEGACY_CRIME_LEVEL));

/** Guards see this far in rooms of no level (test rooms). */
const DEFAULT_CONE = 3;

/**
 * Crimes open to everyone. Empty until the owner approves the final art;
 * testers play every heist crime regardless.
 */
export const HEIST_LIVE_CRIMES: ReadonlySet<string> = new Set<string>();

const GLYPH: Record<string, Cell> = { "#": "wall", ".": "floor", c: "cover", S: "start", E: "exit" };

// # wall · . floor · c cover · S start (left edge) · E exit (right edge).
// Each background is drawn to match its layout exactly.
export function parseRoom(id: string, levelId: number, par: number, ascii: string[]): Room {
  const cells = ascii.map((line) =>
    [...line].map((ch) => {
      const cell = GLYPH[ch];
      if (!cell) throw new Error(`Heist room ${id}: unknown glyph "${ch}"`);
      return cell;
    }),
  );
  const level = getLevel(levelId);
  const cone = level ? DIFFICULTIES[level.difficulty].cone : DEFAULT_CONE;
  return { id, levelId, width: cells[0].length, height: cells.length, cells, par, background: `heist_bg_${id}`, cone };
}

export const HEIST_ROOMS: readonly Room[] = [
  parseRoom("warehouse_a", 4, 12, [
    "#######",
    "S..c..#",
    "S.#...E",
    "S...c.#",
    "#######",
  ]),
  parseRoom("warehouse_b", 4, 12, [
    "#######",
    "S.c...#",
    "S...#.E",
    "S..c..#",
    "#######",
  ]),
  parseRoom("estate_a", 5, 22, [
    "###########",
    "S...#.....#",
    "S.c.#.c.#.#",
    "S.......#.E",
    "S.##..c...#",
    "S...#...#.#",
    "S.c...#..c#",
    "###########",
  ]),
  parseRoom("estate_b", 5, 22, [
    "###########",
    "S....#....#",
    "S.c..#.c..#",
    "S.........E",
    "S..##.#c#.#",
    "S.c.......#",
    "S...c.#...E",
    "###########",
  ]),
  parseRoom("vault_a", 8, 26, [
    "#############",
    "S....#......#",
    "S.c..#.c.##.#",
    "S.......c...E",
    "S.##.#...#..#",
    "S..c.#.#.#.c#",
    "S....#.#....#",
    "S.c.....c.#.#",
    "#############",
  ]),
  parseRoom("vault_b", 8, 26, [
    "#############",
    "S...#...#...#",
    "S.c.#.c.#.c.#",
    "S...........E",
    "S.#.##.##.#.#",
    "S...c.....c.#",
    "S.#..#.#..#.#",
    "S...c...c...E",
    "#############",
  ]),
];

export function roomsForLevel(levelId: number): Room[] {
  return HEIST_ROOMS.filter((r) => r.levelId === levelId);
}

export function getRoom(id: string): Room | undefined {
  return HEIST_ROOMS.find((r) => r.id === id);
}
