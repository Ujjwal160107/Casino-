import { applyIdleStep, applyMove, cameraCells, createHeist, litBeamCells, previewGuards, visibleCells, type Rng } from "../../../src/heist/rules";
import type { Dir, HeistState, Pos, Room } from "../../../src/heist/types";

// A careful player for balance tests. It sees what a player sees (cones, each
// guard's planned next step via the "?" warning) and looks one action ahead:
// a guard's next step is fixed, so whether an action gets her caught does not
// depend on chance. It never spends the second chance if it can avoid it.

type Action = Dir | "smoke" | "wait";
const DIRS: Dir[] = ["up", "down", "left", "right"];
const DELTA: Record<Dir, Pos> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
/** Seconds a real player spends per move and per idle step. */
const MOVE_MS = 2_000;
const WAIT_MS = 5_000;

function distances(room: Room, targets: Pos[]): number[][] {
  const dist = room.cells.map((r) => r.map(() => Infinity));
  const queue: Pos[] = [];
  for (const t of targets) { dist[t.y][t.x] = 0; queue.push(t); }
  while (queue.length) {
    const p = queue.shift()!;
    for (const d of DIRS) {
      const q = { x: p.x + DELTA[d].x, y: p.y + DELTA[d].y };
      if (q.x < 0 || q.y < 0 || q.x >= room.width || q.y >= room.height) continue;
      if (room.cells[q.y][q.x] === "wall" || dist[q.y][q.x] <= dist[p.y][p.x] + 1) continue;
      dist[q.y][q.x] = dist[p.y][p.x] + 1;
      queue.push(q);
    }
  }
  return dist;
}

function exits(room: Room): Pos[] {
  const out: Pos[] = [];
  room.cells.forEach((row, y) => row.forEach((c, x) => { if (c === "exit") out.push({ x, y }); }));
  return out;
}

function apply(s: HeistState, room: Room, a: Action, rng: Rng, now: number): HeistState {
  return a === "wait" ? applyIdleStep(s, room, rng, now) : applyMove(s, room, a, rng, now);
}

export function carefulAction(s: HeistState, room: Room, rng: Rng, now: number): Action {
  const target = s.gem ? [s.gem] : exits(room);
  const dist = distances(room, target);
  const scored: { a: Action; score: number }[] = [];
  for (const a of [...DIRS, "wait", "smoke"] as Action[]) {
    const n = apply(s, room, a, () => 0.99, now + (a === "wait" ? WAIT_MS : MOVE_MS));
    if (n === s || n.outcome === "caught" || n.outcome === "alarm") continue;
    if (n.outcome === "escaped") return a;
    const burnsChance = !s.warned && n.warned;
    const d = dist[n.fortuna.y][n.fortuna.x];
    // Progress first, then waiting over burning the smoke, with a little noise to break loops.
    const score = d + (burnsChance ? 50 : 0) + (a === "smoke" ? 3 : a === "wait" ? 1.5 : 0) + rng() * 0.9;
    scored.push({ a, score });
  }
  if (!scored.length) return "wait";
  scored.sort((x, y) => x.score - y.score);
  return scored[0].a;
}

export function randomAction(rng: Rng): Action {
  return DIRS[Math.floor(rng() * 4)];
}

/** Plays one run to the end. Returns the final outcome. */
export function play(room: Room, guards: number, rng: Rng, pick: (s: HeistState, room: Room, rng: Rng, now: number) => Action): HeistState["outcome"] {
  let now = 1_000_000;
  let s = createHeist(room, guards, rng, now);
  for (let i = 0; i < 400 && s.outcome === "playing"; i++) {
    const a = pick(s, room, rng, now);
    now += a === "wait" ? WAIT_MS : MOVE_MS;
    const n = apply(s, room, a, rng, now);
    s = n === s && a !== "wait" ? applyIdleStep(s, room, rng, now) : n;
  }
  return s.outcome;
}

export function mulberry32(seed: number): Rng {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cells to stay off: every guard's own cell, plus what guards see (none while smoke blinds them). */
function litNow(s: HeistState, room: Room, visible: (g: HeistState["guards"][number], r: Room) => Pos[]): Set<string> {
  const guards = s.guards.map((g) => `${g.pos.x},${g.pos.y}`);
  if (s.blindTurns > 0) return new Set(guards);
  return new Set([...guards, ...s.guards.flatMap((g) => visible(g, room).map((p) => `${p.x},${p.y}`))]);
}

/**
 * A human-like player: steps toward the target while avoiding the cones it can
 * see on the current frame, but does not predict where guards step next, and
 * `slip` of the time moves toward the target without looking at all.
 */
export function humanAction(slip: number, visible: (g: HeistState["guards"][number], r: Room) => Pos[]) {
  return (s: HeistState, room: Room, rng: Rng, danger?: Set<string>, guardCells?: Set<string>): Action => {
    const target = s.gem ? [s.gem] : exits(room);
    const dist = distances(room, target);
    const lit = danger ?? litNow(s, room, visible);
    const options = DIRS.map((a) => ({ a, p: { x: s.fortuna.x + DELTA[a].x, y: s.fortuna.y + DELTA[a].y } }))
      .filter(({ p }) => p.x >= 0 && p.y >= 0 && p.x < room.width && p.y < room.height && room.cells[p.y][p.x] !== "wall");
    const toward = (o: typeof options) => o.sort((x, y) => dist[x.p.y][x.p.x] - dist[y.p.y][y.p.x] + (rng() - 0.5) * 0.9)[0]?.a;
    // A careless move ignores the cones, but not a guard or a lit beam right there.
    if (rng() < slip) return toward(options.filter(({ p }) => !s.guards.some((g) => g.pos.x === p.x && g.pos.y === p.y) && !(guardCells?.has(`${p.x},${p.y}`)))) ?? "wait";
    const safe = options.filter(({ p }) => !lit.has(`${p.x},${p.y}`) || room.cells[p.y][p.x] === "cover");
    const here = dist[s.fortuna.y][s.fortuna.x];
    const best = toward(safe);
    if (!best) return s.smokeLeft > 0 && lit.has(`${s.fortuna.x},${s.fortuna.y}`) ? "smoke" : "wait";
    const bestP = safe.find((o) => o.a === best)!.p;
    // Waiting beats stepping away from the goal, unless she is standing in a cone.
    return dist[bestP.y][bestP.x] > here && !lit.has(`${s.fortuna.x},${s.fortuna.y}`) && rng() < 0.5 ? "wait" : best;
  };
}

/**
 * What the map shows a player: each guard's cell and cone and each camera's
 * cone, now and after the next step, and beams lit now or lighting next turn.
 * Cover hides from cones, never from beams.
 */
export function shownDanger(s: HeistState, room: Room): Pos[] {
  const blindNow = s.blindTurns > 0, blindNext = s.blindTurns > 1;
  const cones = [
    ...(blindNow ? [] : s.guards.flatMap((g) => visibleCells(g, room))),
    ...(blindNow ? [] : room.cameras.flatMap((c) => cameraCells(c, room, s.turn))),
    ...(blindNext ? [] : previewGuards(s, room).flatMap((g) => visibleCells(g, room))),
    ...(blindNext ? [] : room.cameras.flatMap((c) => cameraCells(c, room, s.turn + 1))),
  ].filter((p) => room.cells[p.y][p.x] !== "cover");
  return [
    ...s.guards.map((g) => g.pos),
    ...previewGuards(s, room).map((g) => g.pos),
    ...cones,
    ...litBeamCells(room, s.turn),
    ...litBeamCells(room, s.turn + 1),
  ];
}

/** The balance tests' player: plays off what the map shows, careless 1 move in 10. */
export const typicalPlayer = (s: HeistState, room: Room, rng: Rng): Action => {
  const danger = new Set(shownDanger(s, room).map((p) => `${p.x},${p.y}`));
  // A careless move still avoids what nobody misses: a guard, or a lit red beam.
  const guardCells = new Set([...s.guards.map((g) => g.pos), ...litBeamCells(room, s.turn)].map((p) => `${p.x},${p.y}`));
  return humanAction(0.1, () => [])({ ...s, guards: [] }, room, rng, danger, guardCells);
};
