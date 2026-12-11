import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameModule, GameResult } from "../../engine/types";
import type { FrameSprite, FrameTint } from "../../frameRenderer";
import { BEAT_MS, BOXES, LIMIT_MS, createStacker, drop, isOver, outcomeOf, stacked, swing, type StackerState } from "./rules";

const CELL_PX = 44;
const ROWS = BOXES + 2;
const MISS_TINT = "rgba(220, 60, 60, 0.45)";

function frame(s: StackerState) {
  const sprites: FrameSprite[] = [];
  const tints: FrameTint[] = [];
  s.tower.forEach((x, i) => sprites.push({ asset: i === 0 ? "mg_stack_base" : `mg_stack_box_${s.style}`, x, y: ROWS - 1 - i }));
  if (!isOver(s)) {
    sprites.push({ id: "crane", asset: "mg_stack_crane", x: s.crane, y: 0 });
    sprites.push({ id: "crane-box", asset: `mg_stack_box_${s.style}`, x: s.crane, y: 0, badge: true });
  }
  if (s.lastDrop && !s.lastDrop.landed) tints.push({ x: s.lastDrop.x, y: ROWS - 1, color: MISS_TINT });
  const last = s.lastDrop ? (s.lastDrop.landed ? " · Landed!" : " · It fell!") : "";
  const hud = `Box ${Math.min(s.dropped + 1, BOXES)}/${BOXES} · Stacked ${stacked(s)} · Crane ${s.speed > 1 ? "fast" : "steady"}${last}`;
  return { background: "mg_stack_bg", cols: s.width, rows: ROWS, cellPx: CELL_PX, tints, sprites, hud };
}

export const stackerGame: GameModule<StackerState> = {
  id: "stacker",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createStacker(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press: (state, action, _rng, now) => (action === "drop" ? drop(state, now) : state),

  beat: swing,

  view(s) {
    return { hint: "Drop each box onto the tower. Within one column of the top box, it sticks.", frame: frame(s), rows: [[control("drop", "Drop")]] };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Sky High" : outcome === "partial" ? "Wobbly Tower" : "Toppled";
    return { outcome, headline, summary: `You stacked ${stacked(s)} of ${BOXES} boxes.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS + 30_000,
};

if (!getGame(stackerGame.id)) registerGame(stackerGame);
