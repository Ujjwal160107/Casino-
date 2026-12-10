import type { FrameSpec, FrameSprite } from "../minigame/frameRenderer";
import { ALARM_MS, previewGuards, visibleCells } from "./rules";
import { EXIT, GEM, GUARD_ALERT, SMOKE, coverSprite, fortunaSprite, guardNextSprite, guardSprite } from "./heistAssets";
import type { HeistState, Room } from "./types";

const CELL_PX = 64;
const CONE_TINT = "rgba(255, 214, 90, 0.22)";
const NEXT_CONE_TINT = "rgba(255, 214, 90, 0.1)";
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
  if (state.gem) sprites.push({ asset: GEM, ...state.gem });
  for (const g of state.guards) {
    sprites.push({ asset: guardSprite(g.facing), ...g.pos });
    // A "?" when the guard is about to turn, otherwise an arrow for its next step.
    sprites.push({ asset: g.next !== g.facing ? GUARD_ALERT : guardNextSprite(g.next), ...g.pos, badge: true });
    if (state.blindTurns > 0) sprites.push({ asset: SMOKE, ...g.pos, alpha: 0.85 });
  }
  sprites.push({ asset: fortunaSprite(state.facing, state.hasGem), ...state.fortuna });

  // Current cones, then a fainter tint for cells the guards will see after their next step.
  const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const nowCells = state.blindTurns > 0 ? [] : state.guards.flatMap((g) => visibleCells(g, room));
  const lit = new Set(nowCells.map(key));
  const nextCells = state.blindTurns > 0
    ? []
    : previewGuards(state, room).flatMap((g) => visibleCells(g, room)).filter((p) => !lit.has(key(p)));
  const tints = [
    ...nowCells.map((p) => ({ ...p, color: CONE_TINT })),
    ...[...new Map(nextCells.map((p) => [key(p), p])).values()].map((p) => ({ ...p, color: NEXT_CONE_TINT })),
  ];
  // The warning came last turn: this is the move that has to break line of sight.
  const justSpotted = state.warnTurn !== undefined && state.warnTurn === state.turn - 1;
  if (justSpotted) tints.push({ ...state.fortuna, color: SPOTTED_TINT });

  return {
    background: room.background,
    cols: room.width,
    rows: room.height,
    cellPx: CELL_PX,
    tints,
    sprites,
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
