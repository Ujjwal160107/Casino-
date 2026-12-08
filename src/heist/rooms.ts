import type { Cell, Room } from "./types";

export const HEIST_TIERS = {
  high: { width: 9, height: 7, guards: 2 },
  elite: { width: 11, height: 8, guards: 3 },
  legendary: { width: 13, height: 9, guards: 4 },
} as const;

export type HeistTier = keyof typeof HEIST_TIERS;

/** Crimes whose text stages the heist replaces. */
export const HEIST_CRIMES: ReadonlySet<string> = new Set([
  "bait_warehouse_heist",
  "eclipse_night_rob",
  "bank_vault_heist",
]);

/**
 * Crimes open to everyone. Empty until the owner approves the final art;
 * testers play every heist crime regardless.
 */
export const HEIST_LIVE_CRIMES: ReadonlySet<string> = new Set<string>();

const GLYPH: Record<string, Cell> = { "#": "wall", ".": "floor", c: "cover", S: "start", E: "exit" };

// # wall · . floor · c cover · S start (left edge) · E exit (right edge).
// Each background is drawn to match its layout exactly.
export function parseRoom(id: string, crimeKey: string, par: number, ascii: string[]): Room {
  const cells = ascii.map((line) =>
    [...line].map((ch) => {
      const cell = GLYPH[ch];
      if (!cell) throw new Error(`Heist room ${id}: unknown glyph "${ch}"`);
      return cell;
    }),
  );
  return { id, crimeKey, width: cells[0].length, height: cells.length, cells, par, background: `heist_bg_${id}` };
}

export const HEIST_ROOMS: readonly Room[] = [
  parseRoom("warehouse_a", "bait_warehouse_heist", 18, [
    "#########",
    "S..c....#",
    "S.##..c.#",
    "S...#...E",
    "S.c...#.#",
    "S....c..#",
    "#########",
  ]),
  parseRoom("warehouse_b", "bait_warehouse_heist", 18, [
    "#########",
    "S...#...#",
    "S.c.#.c.E",
    "S.......#",
    "S.#c..#.#",
    "S...#..c#",
    "#########",
  ]),
  parseRoom("estate_a", "eclipse_night_rob", 22, [
    "###########",
    "S...#.....#",
    "S.c.#.c.#.#",
    "S.......#.E",
    "S.##..c...#",
    "S...#...#.#",
    "S.c...#..c#",
    "###########",
  ]),
  parseRoom("estate_b", "eclipse_night_rob", 22, [
    "###########",
    "S....#....#",
    "S.c..#.c..#",
    "S.........E",
    "S..##.#c#.#",
    "S.c.......#",
    "S...c.#...E",
    "###########",
  ]),
  parseRoom("vault_a", "bank_vault_heist", 26, [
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
  parseRoom("vault_b", "bank_vault_heist", 26, [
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

export function roomsForCrime(crimeKey: string): Room[] {
  return HEIST_ROOMS.filter((r) => r.crimeKey === crimeKey);
}

export function getRoom(id: string): Room | undefined {
  return HEIST_ROOMS.find((r) => r.id === id);
}
