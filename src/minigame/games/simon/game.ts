import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameButton, GameModule, GameResult } from "../../engine/types";
import type { FrameSprite } from "../../frameRenderer";
import { BEAT_MS, LIMIT_MS, ROUNDS, WAIT_BEATS, beat, createSimon, litPad, outcomeOf, press, type SimonState } from "./rules";

const CELL_PX = 96;

function frame(s: SimonState) {
  const lit = litPad(s);
  const rows = Math.ceil(s.colors.length / s.perRow);
  const sprites: FrameSprite[] = s.colors.map((color, i) => ({
    asset: `mg_simon_pad_${color}_${i === lit ? "on" : "off"}`,
    x: i % s.perRow,
    y: Math.floor(i / s.perRow),
  }));
  const status = s.phase === "show"
    ? `Watch: ${Math.min(s.step, s.sequence.length)}/${s.sequence.length}`
    : `Your turn: ${s.step}/${s.sequence.length} (${WAIT_BEATS - s.waited} beats)`;
  const note = s.flash === "wrong" ? " · Wrong! Watch again" : s.flash === "right" ? " · Correct!" : "";
  const hud = `Round ${Math.min(s.round + 1, ROUNDS)}/${ROUNDS} · ${status} · Mistakes left ${Math.max(0, 1 - s.strikes)}${note}`;
  return { background: `mg_simon_board_${s.board}`, cols: s.perRow, rows, cellPx: CELL_PX, tints: [], sprites, hud };
}

function buttons(s: SimonState): GameButton[][] {
  const out: GameButton[][] = [];
  s.colors.forEach((color, i) => {
    if (i % s.perRow === 0) out.push([]);
    const name = color[0].toUpperCase() + color.slice(1);
    out[out.length - 1].push(control(`p${i}`, name, `pad_${color}`, s.phase !== "input"));
  });
  return out;
}

export const simonGame: GameModule<SimonState> = {
  id: "simon",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createSimon(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, rng, now) {
    const m = /^p(\d+)$/.exec(action);
    return m ? press(state, Number(m[1]), rng, now) : state;
  },

  beat,

  view(s) {
    return { hint: "Watch the pads light up, then press them in the same order.", frame: frame(s), rows: buttons(s) };
  },

  result(s): GameResult | null {
    if (!s.over) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Perfect Memory" : outcome === "partial" ? "Lost the Thread" : "Forgot It";
    return { outcome, headline, summary: `You cleared ${s.round} of ${ROUNDS} rounds.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS,
};

if (!getGame(simonGame.id)) registerGame(simonGame);
