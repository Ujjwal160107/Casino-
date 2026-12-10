import type { Camera, Cell, Dir, LaserGate, Pos, Room } from "./types";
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

const GLYPH: Record<string, Cell> = {
  "#": "wall", ".": "floor", c: "cover", S: "start", E: "exit",
  K: "wall", "-": "floor", "|": "floor",
};

export interface RoomObstacles {
  /** One per K, in reading order. */
  cameras?: { facings: Dir[]; phase?: number }[];
  /** One per beam run (a line of - or |), in reading order of its first cell. */
  lasers?: { on: number; off: number; phase?: number }[];
}

// # wall · . floor · c cover · S start (left edge) · E exit (right edge)
// K camera (on a wall) · - and | laser beam cells (a run ends at two walls, its emitters).
// Each background is drawn to match its layout exactly.
export function parseRoom(id: string, levelId: number, par: number, ascii: string[], obstacles: RoomObstacles = {}): Room {
  const cells = ascii.map((line) =>
    [...line].map((ch) => {
      const cell = GLYPH[ch];
      if (!cell) throw new Error(`Heist room ${id}: unknown glyph "${ch}"`);
      return cell;
    }),
  );
  const at = (x: number, y: number) => ascii[y]?.[x];

  const cameraSpots: Pos[] = [];
  ascii.forEach((line, y) => [...line].forEach((ch, x) => { if (ch === "K") cameraSpots.push({ x, y }); }));
  const cameraDefs = obstacles.cameras ?? [];
  if (cameraDefs.length !== cameraSpots.length) throw new Error(`Heist room ${id}: ${cameraSpots.length} cameras drawn, ${cameraDefs.length} defined`);
  const cameras: Camera[] = cameraSpots.map((pos, i) => ({ pos, facings: cameraDefs[i].facings, phase: cameraDefs[i].phase ?? 0 }));

  const runs: { cells: Pos[]; emitters: [Pos, Pos] }[] = [];
  ascii.forEach((line, y) => [...line].forEach((ch, x) => {
    const horizontal = ch === "-" && at(x - 1, y) !== "-";
    const vertical = ch === "|" && at(x, y - 1) !== "|";
    if (!horizontal && !vertical) return;
    const [dx, dy] = horizontal ? [1, 0] : [0, 1];
    const run: Pos[] = [];
    for (let k = 0; at(x + dx * k, y + dy * k) === ch; k++) run.push({ x: x + dx * k, y: y + dy * k });
    const before = { x: x - dx, y: y - dy };
    const after = { x: x + dx * run.length, y: y + dy * run.length };
    for (const e of [before, after]) {
      if (cells[e.y]?.[e.x] !== "wall") throw new Error(`Heist room ${id}: laser at ${x},${y} must end at walls`);
    }
    runs.push({ cells: run, emitters: [before, after] });
  }));
  const laserDefs = obstacles.lasers ?? [];
  if (laserDefs.length !== runs.length) throw new Error(`Heist room ${id}: ${runs.length} lasers drawn, ${laserDefs.length} defined`);
  const lasers: LaserGate[] = runs.map((r, i) => ({ ...r, on: laserDefs[i].on, off: laserDefs[i].off, phase: laserDefs[i].phase ?? 0 }));

  const level = getLevel(levelId);
  const cone = level ? DIFFICULTIES[level.difficulty].cone : DEFAULT_CONE;
  return { id, levelId, width: cells[0].length, height: cells.length, cells, par, background: `heist_bg_${id}`, cone, cameras, lasers };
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
