import { cameraCells, laserLit } from "./rules";
import type { HeistLevel } from "./levels";
import type { Pos, Room } from "./types";

// Checks a room can always be played fairly. Used by tests on every shipped
// room, so a layout that breaks a rule can't ship.

/** Gates must go dark for at least this many turns, so a player can cross. */
const MIN_OFF = 2;
/** The search treats obstacle timing as repeating; cap the cycle it explores. */
const MAX_CYCLE = 60;
const DIRS: Pos[] = [{ x: 0, y: -1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 1, y: 0 }];

const key = (p: Pos) => `${p.x},${p.y}`;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

function cellsOf(room: Room, kind: string): Pos[] {
  const out: Pos[] = [];
  room.cells.forEach((row, y) => row.forEach((c, x) => { if (c === kind) out.push({ x, y }); }));
  return out;
}

/** Every cell any camera can ever look at. */
function everWatched(room: Room): Map<string, string> {
  const seen = new Map<string, string>();
  for (const cam of room.cameras) {
    cam.facings.forEach((_, t) => cameraCells(cam, room, t).forEach((p) => seen.set(key(p), `camera at ${cam.pos.x},${cam.pos.y}`)));
  }
  return seen;
}

/** Floor cells the gem may start on: never on a beam or under any camera. */
export function gemCandidates(room: Room): Pos[] {
  const beams = new Set(room.lasers.flatMap((g) => g.cells).map(key));
  const watched = everWatched(room);
  return cellsOf(room, "floor").filter((p) => !beams.has(key(p)) && !watched.has(key(p)));
}

export function validateRoom(room: Room, level: HeistLevel): string[] {
  const errors: string[] = [];
  if (room.width !== level.width || room.height !== level.height) {
    errors.push(`${room.id}: size ${room.width}x${room.height}, level ${level.id} needs ${level.width}x${level.height}`);
  }
  for (const gate of room.lasers) {
    if (gate.off < MIN_OFF) errors.push(`${room.id}: laser at ${gate.cells[0].x},${gate.cells[0].y} is off only ${gate.off} turn(s); needs ${MIN_OFF}`);
  }
  const watched = everWatched(room);
  const beams = new Set(room.lasers.flatMap((g) => g.cells).map(key));
  for (const kind of ["start", "exit"]) {
    for (const p of cellsOf(room, kind)) {
      const cam = watched.get(key(p));
      if (cam) errors.push(`${room.id}: ${cam} can see the ${kind} cell ${p.x},${p.y}`);
      if (beams.has(key(p))) errors.push(`${room.id}: a laser crosses the ${kind} cell ${p.x},${p.y}`);
    }
  }
  if (!gemCandidates(room).length) errors.push(`${room.id}: no safe cell for the gem`);
  return errors;
}

function cycleLength(room: Room): number {
  const lens = [...room.cameras.map((c) => c.facings.length), ...room.lasers.map((g) => g.on + g.off)];
  return Math.min(MAX_CYCLE, lens.reduce((l, n) => (l * n) / gcd(l, n), 1));
}

/**
 * Whether, with guards removed, a patient player can reach every possible gem
 * spot and then an exit, timing the cameras and lasers. Waiting is allowed.
 * A cell is safe at turn t when no lit beam crosses it and no camera sees it
 * (cover hides from cameras). A move to q is checked at turn t, then the world
 * steps and q is checked at t + 1, exactly as the rules do.
 */
export function solvableWithoutGuards(room: Room): boolean {
  return stuckGemCells(room).length === 0;
}

/** Gem cells a patient player could not get to and then out from. Empty for a fair room. */
export function stuckGemCells(room: Room): Pos[] {
  const L = cycleLength(room);
  const unsafe = Array.from({ length: L }, (_, t) => {
    const bad = new Set(room.lasers.filter((g) => laserLit(g, t)).flatMap((g) => g.cells).map(key));
    for (const cam of room.cameras) {
      for (const p of cameraCells(cam, room, t)) if (room.cells[p.y][p.x] !== "cover") bad.add(key(p));
    }
    return bad;
  });
  const safe = (p: Pos, t: number) => !unsafe[t % L].has(key(p));
  const open = (p: Pos) => p.x >= 0 && p.y >= 0 && p.x < room.width && p.y < room.height && room.cells[p.y][p.x] !== "wall";

  /** Every (cell, turn mod L) reachable from the given states. */
  function reach(from: { p: Pos; t: number }[]): Set<string> {
    const seen = new Set(from.map((s) => `${key(s.p)}@${s.t % L}`));
    const queue = [...from];
    while (queue.length) {
      const { p, t } = queue.shift()!;
      const nt = t + 1;
      const moves = [p, ...DIRS.map((d) => ({ x: p.x + d.x, y: p.y + d.y }))];
      for (const q of moves) {
        if (!open(q)) continue;
        const moved = q !== p;
        if ((moved && !safe(q, t)) || !safe(q, nt)) continue;
        const k = `${key(q)}@${nt % L}`;
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push({ p: q, t: nt % L });
      }
    }
    return seen;
  }

  const fromStart = reach(cellsOf(room, "start").map((p) => ({ p, t: 0 })));
  const exits = new Set(cellsOf(room, "exit").map(key));
  return gemCandidates(room).filter((gem) => {
    const atGem = [...Array(L).keys()].filter((t) => fromStart.has(`${key(gem)}@${t}`)).map((t) => ({ p: gem, t }));
    if (!atGem.length) return true;
    return ![...reach(atGem)].some((s) => exits.has(s.split("@")[0]));
  });
}
