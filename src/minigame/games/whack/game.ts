import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameButton, GameModule, GameResult } from "../../engine/types";
import type { FrameLabel, FrameSprite } from "../../frameRenderer";
import { BEATS, BEAT_MS, LIMIT_MS, beat, createWhack, gridSize, hit, isOver, outcomeOf, type WhackState } from "./rules";

const CELL_PX = 88;

function frame(s: WhackState) {
  const { cols, rows } = gridSize(s.shape);
  const sprites: FrameSprite[] = [];
  const labels: FrameLabel[] = [];
  s.holes.forEach((pop, i) => {
    const x = i % cols, y = Math.floor(i / cols);
    sprites.push({ asset: `mg_whack_hole_${s.theme}`, x, y });
    if (pop) sprites.push({ asset: `mg_whack_${pop.kind}_${s.theme}`, x, y });
    if (s.lastHit === i) sprites.push({ asset: "mg_whack_hit", x, y });
    labels.push({ x, y, text: String(i + 1) });
  });
  const hud = `Round ${Math.min(s.beat + 1, BEATS)}/${BEATS} · Score ${s.score} · Mole 1 · Gold 2 · Bomb −1`;
  return { background: `mg_whack_bg_${s.theme}`, cols, rows, cellPx: CELL_PX, tints: [], sprites, labels, hud };
}

function rows(s: WhackState): GameButton[][] {
  const { cols, rows: n } = gridSize(s.shape);
  return Array.from({ length: n }, (_, y) =>
    Array.from({ length: cols }, (_, x) => {
      const i = y * cols + x;
      return control(`h${i}`, String(i + 1), `n${i + 1}`);
    }));
}

export const whackGame: GameModule<WhackState> = {
  id: "whack",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createWhack(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, _rng, now) {
    const m = /^h(\d+)$/.exec(action);
    const hole = m ? Number(m[1]) : -1;
    return hole >= 0 && hole < state.holes.length ? hit(state, hole, now) : state;
  },

  beat,

  view(s) {
    return { hint: "Hit the moles. Gold is worth double; leave the bombs.", frame: frame(s), rows: rows(s) };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Pest Control Pro" : outcome === "partial" ? "Some Got Away" : "Overrun";
    return { outcome, headline, summary: `You scored ${s.score}.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS,
};

if (!getGame(whackGame.id)) registerGame(whackGame);
