import type { FrameBeam, FrameCone, FrameSpec, FrameSprite } from "../minigame/frameRenderer";
import { ALARM_MS, cameraCells, cameraFacing, laserLit, previewGuards, turnsUntilSwitch, visibleCells } from "./rules";
import {
  EXIT, GEM, GUARD_ALERT, SMOKE, cameraSprite, coverSprite, fortunaSprite, fortunaWalk, guardNextSprite, guardSprite, guardWalk, laserEmitterSprite,
} from "./heistAssets";
import type { Dir, HeistState, Room } from "./types";

const CELL_PX = 64;
const ANGLE: Record<Dir, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
const SPOTTED_TINT = "rgba(235, 64, 52, 0.45)";
const GRID = "rgba(255, 255, 255, 0.14)";

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function heistFrameSpec(state: HeistState, room: Room): FrameSpec {
  const sprites: FrameSprite[] = [];
  room.cells.forEach((row, y) => row.forEach((cell, x) => {
    if (cell === "cover") sprites.push({ asset: coverSprite(room.id), x, y });
    if (cell === "exit") sprites.push({ asset: EXIT, x, y });
  }));
  for (const cam of room.cameras) {
    sprites.push({ asset: cameraSprite(cameraFacing(cam, state.turn)), ...cam.pos });
    sprites.push({ asset: guardNextSprite(cameraFacing(cam, state.turn + 1)), ...cam.pos, badge: true });
  }
  const labels = [];
  const beams: FrameBeam[] = [];
  for (const gate of room.lasers) {
    const on = laserLit(gate, state.turn);
    for (const e of gate.emitters) sprites.push({ asset: laserEmitterSprite(on), ...e });
    labels.push({ ...gate.emitters[0], text: String(turnsUntilSwitch(gate, state.turn)) });
    // Lit now, or lighting up on the next step: both are danger the player must see.
    const soon = !on && laserLit(gate, state.turn + 1);
    if (on || soon) {
      const [a, b] = gate.emitters;
      beams.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, faint: soon });
    }
  }
  if (state.gem) sprites.push({ asset: GEM, ...state.gem });
  state.guards.forEach((g, i) => {
    // Ids let an animated move slide each guard from its old cell to its new one.
    sprites.push({ id: `guard-${i}`, asset: guardSprite(g.facing), walk: guardWalk(g.facing), ...g.pos });
    // A "?" when the guard is about to turn, otherwise an arrow for its next step.
    sprites.push({ id: `guard-${i}-next`, asset: g.next !== g.facing ? GUARD_ALERT : guardNextSprite(g.next), ...g.pos, badge: true });
    if (state.blindTurns > 0) sprites.push({ id: `guard-${i}-smoke`, asset: SMOKE, ...g.pos, alpha: 0.85 });
  });
  sprites.push({ id: "fortuna", asset: fortunaSprite(state.facing, state.hasGem), walk: fortunaWalk(state.facing, state.hasGem), ...state.fortuna });

  // Red sight wedges now, and a dashed one for cells only seen after the next step.
  const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const cones: FrameCone[] = [];
  if (state.blindTurns === 0) {
    const nextGuards = previewGuards(state, room);
    const now = [
      ...state.guards.map((g, i) => ({ id: `guard-${i}-cone`, pos: g.pos, facing: g.facing, cells: visibleCells(g, room) })),
      ...room.cameras.map((c, i) => ({ id: `cam-${i}-cone`, pos: c.pos, facing: cameraFacing(c, state.turn), cells: cameraCells(c, room, state.turn) })),
    ];
    const lit = new Set(now.flatMap((c) => c.cells).map(key));
    const next = [
      ...nextGuards.map((g, i) => ({ id: `guard-${i}-next-cone`, pos: g.pos, facing: g.facing, cells: visibleCells(g, room) })),
      ...room.cameras.map((c, i) => ({ id: `cam-${i}-next-cone`, pos: c.pos, facing: cameraFacing(c, state.turn + 1), cells: cameraCells(c, room, state.turn + 1) })),
    ].map((c) => ({ ...c, cells: c.cells.filter((p) => !lit.has(key(p))) }));
    for (const c of now) cones.push({ id: c.id, ...c.pos, angle: ANGLE[c.facing], reach: room.cone, cells: c.cells });
    for (const c of next) if (c.cells.length) cones.push({ id: c.id, ...c.pos, angle: ANGLE[c.facing], reach: room.cone, cells: c.cells, faint: true });
  }
  const tints = [];
  // The warning came last turn: this is the move that has to break line of sight.
  const justSpotted = state.warnTurn !== undefined && state.warnTurn === state.turn - 1;
  if (justSpotted) tints.push({ ...state.fortuna, color: SPOTTED_TINT });

  return {
    background: room.background,
    cols: room.width,
    rows: room.height,
    cellPx: CELL_PX,
    tints,
    cones,
    beams,
    sprites,
    labels,
    grid: GRID,
    hud: [
      ...(justSpotted ? ["Spotted! Get out of sight"] : []),
      `Moves ${state.moves}/${room.par}`,
      `Time left ${clock(ALARM_MS - state.activeMs)}`,
      `Smoke ${state.smokeLeft > 0 ? "ready" : "used"}`,
      `Second chance ${state.warned ? "used" : "ready"}`,
    ].join(" · "),
  };
}
