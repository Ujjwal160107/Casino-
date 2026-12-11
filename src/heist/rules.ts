import type { Camera, Dir, Guard, HeistState, LaserGate, Pos, Room } from "./types";
import { activeMsAt } from "../minigame/engine/activeClock";

export { activeMsAt, MAX_GAP_MS } from "../minigame/engine/activeClock";

// Pure heist rules: state in, state out. No I/O, no clock, no Math.random —
// callers pass `now` and `rng` so every turn is reproducible in tests.

/** Guards step on their own this often while the player waits, so they never stand still for long. */
export const IDLE_STEP_MS = 2_500;
export const ALARM_MS = 180_000;
export const SMOKE_TURNS = 2;
export const SPEED_BONUS = 1.25;
/** Chance per step that a guard plans a turn it wasn't forced into. */
const TURN_CHANCE = 0.25;

export type Rng = () => number;

const DIRS: readonly Dir[] = ["up", "down", "left", "right"];
const DELTA: Record<Dir, Pos> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

const add = (p: Pos, d: Pos, k = 1): Pos => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const same = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
const inBounds = (room: Room, p: Pos) => p.x >= 0 && p.y >= 0 && p.x < room.width && p.y < room.height;
const cellAt = (room: Room, p: Pos) => (inBounds(room, p) ? room.cells[p.y][p.x] : null);
const pick = <T>(items: readonly T[], rng: Rng): T => items[Math.floor(rng() * items.length)];

// Guards stay on plain floor: never on cover (so cover is truly safe), never on
// the start column or an exit (a guard parked on the only exit would make the
// room unwinnable).
function guardCanEnter(room: Room, p: Pos, guards: readonly Guard[], self: Guard): boolean {
  return cellAt(room, p) === "floor" && !guards.some((g) => g !== self && same(g.pos, p));
}

/** Cells on the straight line strictly between a and b (Bresenham). */
function between(a: Pos, b: Pos): Pos[] {
  const out: Pos[] = [];
  let { x, y } = a;
  const dx = Math.abs(b.x - a.x), dy = -Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if (x === b.x && y === b.y) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
    if (!(x === b.x && y === b.y)) out.push({ x, y });
  }
  return out;
}

/** The guard's vision cone: 1 cell wide at distance 1, 3 wide beyond, walls block. */
export function visibleCells(guard: Guard, room: Room): Pos[] {
  const fwd = DELTA[guard.facing];
  const side = { x: fwd.y, y: fwd.x };
  const out: Pos[] = [];
  for (let d = 1; d <= room.cone; d++) {
    const w = d === 1 ? 0 : 1;
    for (let off = -w; off <= w; off++) {
      const p = add(add(guard.pos, fwd, d), side, off);
      const cell = cellAt(room, p);
      if (cell === null || cell === "wall") continue;
      if (between(guard.pos, p).some((q) => cellAt(room, q) === "wall")) continue;
      out.push(p);
    }
  }
  return out;
}

export function cameraFacing(cam: Camera, turn: number): Dir {
  return cam.facings[(cam.phase + turn) % cam.facings.length];
}

/** A camera sees a cone like a guard's, from its wall cell. */
export function cameraCells(cam: Camera, room: Room, turn: number): Pos[] {
  const facing = cameraFacing(cam, turn);
  return visibleCells({ pos: cam.pos, facing, next: facing }, room);
}

export function laserLit(gate: LaserGate, turn: number): boolean {
  return (gate.phase + turn) % (gate.on + gate.off) < gate.on;
}

/** Turns until the gate next switches on or off. */
export function turnsUntilSwitch(gate: LaserGate, turn: number): number {
  const t = (gate.phase + turn) % (gate.on + gate.off);
  return t < gate.on ? gate.on - t : gate.on + gate.off - t;
}

/** Cells lit by a beam on `turn`. */
export function litBeamCells(room: Room, turn: number): Pos[] {
  return room.lasers.filter((g) => laserLit(g, turn)).flatMap((g) => g.cells);
}

const onLitBeam = (s: HeistState, room: Room, turn: number) => litBeamCells(room, turn).some((p) => same(p, s.fortuna));

/** Seen by a guard, or by a camera at its facing for `turn`. Smoke blinds both; cover hides from both. */
function spotted(s: HeistState, room: Room, turn: number): boolean {
  if (s.blindTurns > 0 || cellAt(room, s.fortuna) === "cover") return false;
  return s.guards.some((g) => visibleCells(g, room).some((p) => same(p, s.fortuna)))
    || room.cameras.some((c) => cameraCells(c, room, turn).some((p) => same(p, s.fortuna)));
}

const touched = (s: HeistState) => s.guards.some((g) => same(g.pos, s.fortuna));

/**
 * The second chance: the first sighting is a warning, and the rest of that
 * turn is forgiven so the player always gets one move to break line of sight.
 * Any later sighting is a catch. Walking into a guard is never forgiven.
 */
function resolveSight(s: HeistState, room: Room, turn: number): HeistState {
  if (!spotted(s, room, turn) || s.warnTurn === s.turn) return s;
  if (!s.warned) return { ...s, warned: true, warnTurn: s.turn };
  return { ...s, outcome: "caught" };
}

/** Plans the next direction. A guard facing a blocked cell must plan a turn, so a "?" always precedes it. */
function planNext(g: Guard, room: Room, guards: readonly Guard[], rng: Rng): Dir {
  const open = DIRS.filter((d) => guardCanEnter(room, add(g.pos, DELTA[d]), guards, g));
  const others = open.filter((d) => d !== g.facing);
  if (!open.includes(g.facing)) return others.length ? pick(others, rng) : g.facing;
  return others.length && rng() < TURN_CHANCE ? pick(others, rng) : g.facing;
}

function guardStep(s: HeistState, room: Room, rng: Rng): HeistState {
  const guards = s.guards.map((g) => ({ ...g, pos: { ...g.pos } }));
  for (const g of guards) {
    g.facing = g.next;
    const ahead = add(g.pos, DELTA[g.facing]);
    if (guardCanEnter(room, ahead, guards, g) || (cellAt(room, ahead) === "floor" && same(ahead, s.fortuna))) {
      g.pos = ahead;
    }
    g.next = planNext(g, room, guards, rng);
  }
  return { ...s, guards };
}

/**
 * Where each guard will be, and which way it will face, after its next step.
 * Exact: a step only follows the already-planned `next`, so no chance is involved.
 */
export function previewGuards(s: HeistState, room: Room): Guard[] {
  return guardStep(s, room, () => 0.99).guards;
}

/** Advances guards one step, then resolves contact and sight. Blindness wears off after the check. */
// The world step: guards move, then cameras and lasers move on to the next
// turn, and that new turn is checked. A laser is an alarm, not a sighting: a lit
// beam is always a catch, second chance or not.
function guardTurn(s: HeistState, room: Room, rng: Rng): HeistState {
  const stepped = guardStep(s, room, rng);
  const next = s.turn + 1;
  const n = touched(stepped) || onLitBeam(stepped, room, next)
    ? { ...stepped, outcome: "caught" as const }
    : resolveSight(stepped, room, next);
  return { ...n, turn: next, blindTurns: Math.max(0, n.blindTurns - 1) };
}


function tickClock(s: HeistState, now: number): HeistState {
  const activeMs = activeMsAt(s, now);
  return { ...s, activeMs, lastEventAt: now, outcome: activeMs >= ALARM_MS ? "alarm" : s.outcome };
}

export function createHeist(room: Room, guardCount: number, rng: Rng, now: number): HeistState {
  const all: Pos[] = [];
  room.cells.forEach((row, y) => row.forEach((_, x) => all.push({ x, y })));
  const starts = all.filter((p) => cellAt(room, p) === "start");
  const floors = all.filter((p) => cellAt(room, p) === "floor");

  const guards: Guard[] = [];
  for (let i = 0; i < guardCount; i++) {
    const options: Guard[] = [];
    for (const p of floors) {
      if (guards.some((g) => same(g.pos, p))) continue;
      for (const facing of DIRS) {
        const g = { pos: p, facing, next: facing };
        if (!visibleCells(g, room).some((c) => cellAt(room, c) === "start")) options.push(g);
      }
    }
    if (!options.length) throw new Error(`Heist room ${room.id}: no safe spot for guard ${i + 1}`);
    const g = { ...pick(options, rng) };
    guards.push(g);
  }
  for (const g of guards) g.next = planNext(g, room, guards, rng);

  // The gem never sits on a beam or where any camera can ever look.
  const beams = room.lasers.flatMap((g) => g.cells);
  const watched = room.cameras.flatMap((c) => c.facings.flatMap((_, t) => cameraCells(c, room, t)));
  const gemSpots = floors.filter((p) => !guards.some((g) => same(g.pos, p)) && !beams.some((b) => same(b, p)) && !watched.some((w) => same(w, p)));
  return {
    roomId: room.id,
    turn: 0,
    fortuna: pick(starts, rng),
    facing: "right",
    guards,
    gem: pick(gemSpots, rng),
    hasGem: false,
    smokeLeft: 1,
    blindTurns: 0,
    moves: 0,
    activeMs: 0,
    lastEventAt: now,
    outcome: "playing",
  };
}

/** A blocked move (wall, edge, no smoke left, run over) returns the same object. */
export function applyMove(state: HeistState, room: Room, action: Dir | "smoke", rng: Rng, now: number): HeistState {
  if (state.outcome !== "playing") return state;

  if (action === "smoke") {
    if (state.smokeLeft <= 0) return state;
    const s = tickClock(state, now);
    if (s.outcome !== "playing") return s;
    return guardTurn({ ...s, smokeLeft: s.smokeLeft - 1, blindTurns: SMOKE_TURNS }, room, rng);
  }

  const target = add(state.fortuna, DELTA[action]);
  const cell = cellAt(room, target);
  if (cell === null || cell === "wall") return state;

  let s = tickClock(state, now);
  if (s.outcome !== "playing") return s;

  s = { ...s, fortuna: target, facing: action, moves: s.moves + 1 };
  if (touched(s)) return { ...s, outcome: "caught" };
  if (s.gem && same(s.gem, target)) s = { ...s, gem: null, hasGem: true };
  if (cell === "exit") return { ...s, outcome: s.hasGem ? "escaped" : "escaped_empty" };
  if (onLitBeam(s, room, s.turn)) return { ...s, outcome: "caught" };
  s = resolveSight(s, room, s.turn);
  if (s.outcome !== "playing") return s;

  return guardTurn(s, room, rng);
}

export function applyIdleStep(state: HeistState, room: Room, rng: Rng, now: number): HeistState {
  if (state.outcome !== "playing") return state;
  const s = tickClock(state, now);
  if (s.outcome !== "playing") return s;
  return guardTurn(s, room, rng);
}

export function payoutMultiplier(state: HeistState, room: Room): number {
  return state.outcome === "escaped" && state.moves <= room.par ? SPEED_BONUS : 1;
}
