import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";
import { DASH_MAPS } from "./maps";

// Delivery dash: pick up a parcel, ride it to the door, three times before the
// clock runs out. Cars drive back and forth along the open rows each beat; a
// crash sends the scooter back to the depot and the parcel back to its spot.

export type Dir = "up" | "down" | "left" | "right";
export interface Pos { x: number; y: number }
export interface Car { x: number; y: number; dx: 1 | -1 }

export interface DashState {
  variant: string;
  mapId: string;
  mirrored: boolean;
  scooter: Pos;
  facing: Dir;
  cars: Car[];
  parcel: Pos;
  door: Pos;
  carrying: boolean;
  delivered: number;
  crashes: number;
  timedOut: boolean;
  activeMs: number;
  lastEventAt: number;
}

export const PARCELS = 3;
export const BEAT_MS = 2_000;
export const LIMIT_MS = 70_000;
export const WIDTH = 9;
export const HEIGHT = 7;

const STEP: Record<Dir, Pos> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

export function grid(s: Pick<DashState, "mapId" | "mirrored">): string[] {
  const map = DASH_MAPS.find((m) => m.id === s.mapId)!;
  return s.mirrored ? map.rows.map((r) => [...r].reverse().join("")) : map.rows;
}

export const isRoad = (g: string[], p: Pos) => p.y >= 0 && p.y < g.length && p.x >= 0 && p.x < g[0].length && g[p.y][p.x] !== "#";
const same = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
const depot = (g: string[]): Pos => {
  const y = g.findIndex((r) => r.includes("S"));
  return { x: g[y].indexOf("S"), y };
};
const roadCells = (g: string[]) => g.flatMap((r, y) => [...r].flatMap((c, x) => (c === "#" ? [] : [{ x, y }])));
const laneRows = (g: string[]) => g.flatMap((r, y) => (!r.includes("#") ? [y] : []));
const dist = (a: Pos, b: Pos) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

/** A parcel spot away from the depot, and a door at least five steps from it. */
function newJob(g: string[], from: Pos, rng: Rng): { parcel: Pos; door: Pos } {
  const cells = roadCells(g);
  const parcel = pick(rng, cells.filter((c) => dist(c, from) >= 3));
  const door = pick(rng, cells.filter((c) => dist(c, parcel) >= 5));
  return { parcel, door };
}

function rollLayout(rng: Rng, cars: number) {
  const mapId = pick(rng, DASH_MAPS).id;
  const mirrored = rng() < 0.5;
  return { mapId, mirrored, variant: `${mapId}-${mirrored ? "m" : "n"}-${cars}` };
}

export function createDash(rng: Rng, now: number, previousVariant: string | null): DashState {
  const carCount = rng() < 0.5 ? 2 : 3;
  let layout = rollLayout(rng, carCount);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng, carCount);
  if (layout.variant === previousVariant) layout = { ...layout, mirrored: !layout.mirrored, variant: `${layout.mapId}-${layout.mirrored ? "n" : "m"}-${carCount}` };

  const g = grid(layout);
  const start = depot(g);
  const lanes = laneRows(g).filter((y) => y !== start.y);
  const cars: Car[] = Array.from({ length: carCount }, (_, i) => {
    const y = lanes[i % lanes.length];
    return { x: Math.floor(rng() * WIDTH), y, dx: rng() < 0.5 ? 1 : -1 };
  });
  return {
    ...layout, scooter: start, facing: "right", cars, ...newJob(g, start, rng), carrying: false,
    delivered: 0, crashes: 0, timedOut: false, activeMs: 0, lastEventAt: now,
  };
}

export const isOver = (s: DashState) => s.timedOut || s.delivered >= PARCELS;
const tick = (s: DashState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });

function crash(s: DashState): DashState {
  return { ...s, scooter: depot(grid(s)), carrying: false, crashes: s.crashes + 1 };
}

export function move(s: DashState, dir: Dir, rng: Rng, now: number): DashState {
  if (isOver(s)) return s;
  const g = grid(s);
  const to = { x: s.scooter.x + STEP[dir].x, y: s.scooter.y + STEP[dir].y };
  if (!isRoad(g, to)) return s.facing === dir ? s : { ...s, facing: dir };
  let next: DashState = { ...s, ...tick(s, now), scooter: to, facing: dir };
  if (next.cars.some((c) => same(c, to))) return crash(next);
  if (!next.carrying && same(to, next.parcel)) next = { ...next, carrying: true };
  else if (next.carrying && same(to, next.door)) {
    next = { ...next, carrying: false, delivered: next.delivered + 1 };
    if (next.delivered < PARCELS) next = { ...next, ...newJob(g, to, rng) };
  }
  return next;
}

/** A beat drives every car one cell, turning at the ends of its row. */
export function drive(s: DashState, _rng: Rng, now: number): DashState {
  if (isOver(s)) return s;
  const clock = tick(s, now);
  if (clock.activeMs >= LIMIT_MS) return { ...s, ...clock, timedOut: true };
  const cars = s.cars.map((c) => {
    const dx = c.x + c.dx < 0 || c.x + c.dx >= WIDTH ? (-c.dx as 1 | -1) : c.dx;
    return { ...c, x: c.x + dx, dx };
  });
  const next = { ...s, ...clock, cars };
  return cars.some((c) => same(c, s.scooter)) ? crash(next) : next;
}

export function outcomeOf(s: DashState): Outcome {
  return s.delivered >= PARCELS ? "win" : s.delivered >= PARCELS - 1 ? "partial" : "fail";
}

/** Shortest road path's first step from `from` to `to`, or null when unreachable. */
export function firstStep(g: string[], from: Pos, to: Pos, blocked: (p: Pos) => boolean = () => false): Dir | null {
  const key = (p: Pos) => `${p.x},${p.y}`;
  const seen = new Map<string, Dir | null>([[key(from), null]]);
  const queue: Pos[] = [from];
  while (queue.length) {
    const p = queue.shift()!;
    if (same(p, to)) return seen.get(key(p)) ?? null;
    for (const d of Object.keys(STEP) as Dir[]) {
      const n = { x: p.x + STEP[d].x, y: p.y + STEP[d].y };
      if (!isRoad(g, n) || seen.has(key(n)) || (blocked(n) && !same(n, to))) continue;
      seen.set(key(n), seen.get(key(p)) ?? d);
      queue.push(n);
    }
  }
  return null;
}
