import type { Cell, Room } from "./types";

/** `cone` is how far guards see. The high tier is the small, forgiving map. */
export const HEIST_TIERS = {
  high: { width: 7, height: 5, guards: 1, cone: 2 },
  elite: { width: 11, height: 8, guards: 3, cone: 3 },
  legendary: { width: 13, height: 9, guards: 4, cone: 3 },
} as const;

export type HeistTier = keyof typeof HEIST_TIERS;

const CRIME_TIER: Record<string, HeistTier> = {
  bait_warehouse_heist: "high",
  eclipse_night_rob: "elite",
  bank_vault_heist: "legendary",
};

/** Crimes whose text stages the heist replaces. */
export const HEIST_CRIMES: ReadonlySet<string> = new Set(Object.keys(CRIME_TIER));

/** Guards see this far in rooms of a crime with no tier (test rooms). */
const DEFAULT_CONE = 3;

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
  const tier = CRIME_TIER[crimeKey];
  const cone = tier ? HEIST_TIERS[tier].cone : DEFAULT_CONE;
  return { id, crimeKey, width: cells[0].length, height: cells.length, cells, par, background: `heist_bg_${id}`, cone };
}

export const HEIST_ROOMS: readonly Room[] = [
  parseRoom("warehouse_a", "bait_warehouse_heist", 12, [
    "#######",
    "S..c..#",
    "S.#...E",
    "S...c.#",
    "#######",
  ]),
  parseRoom("warehouse_b", "bait_warehouse_heist", 12, [
    "#######",
    "S.c...#",
    "S...#.E",
    "S..c..#",
    "#######",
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
