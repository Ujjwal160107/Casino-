import { registerGame, getGame } from "../../engine/registry";
import { control } from "../../controls";
import type { GameButton, GameModule, GameResult } from "../../engine/types";
import type { FrameLabel, FrameSprite } from "../../frameRenderer";
import { BEAT_MS, IDLE_BEATS, beat, createMemory, flip, isOver, outcomeOf, pairsFound, type MemoryState } from "./rules";

const CELL_PX = 80;

function frame(s: MemoryState) {
  const sprites: FrameSprite[] = [];
  const labels: FrameLabel[] = [];
  s.faces.forEach((face, i) => {
    const x = i % s.cols, y = Math.floor(i / s.cols);
    const shown = s.matched[i] || s.up.includes(i);
    sprites.push({ asset: shown ? `mg_memory_${s.set}_${face}` : `mg_memory_back_${s.set}`, x, y, alpha: s.matched[i] ? 0.55 : 1 });
    labels.push({ x, y, text: String(i + 1) });
  });
  const total = s.faces.length / 2;
  const miss = s.up.length === 2 ? " · No match" : "";
  const hud = `Pairs ${pairsFound(s)}/${total} · Tries left ${Math.max(0, s.budget - s.tries)}${miss}`;
  return { background: `mg_memory_table_${s.set}`, cols: s.cols, rows: s.rows, cellPx: CELL_PX, tints: [], sprites, labels, hud };
}

function buttons(s: MemoryState): GameButton[][] {
  return Array.from({ length: s.rows }, (_, y) =>
    Array.from({ length: s.cols }, (_, x) => {
      const i = y * s.cols + x;
      return control(`k${i}`, String(i + 1), `n${i + 1}`, s.matched[i]);
    }));
}

export const memoryGame: GameModule<MemoryState> = {
  id: "memory",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createMemory(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action) {
    const m = /^k(\d+)$/.exec(action);
    return m ? flip(state, Number(m[1])) : state;
  },

  beat: (s) => beat(s),

  view(s) {
    return { hint: "Flip two cards at a time and find every pair.", frame: frame(s), rows: buttons(s) };
  },

  result(s): GameResult | null {
    if (!isOver(s) || s.up.length === 2) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Total Recall" : outcome === "partial" ? "Half Remembered" : "Blank";
    return { outcome, headline, summary: `You found ${pairsFound(s)} of ${s.faces.length / 2} pairs.` };
  },

  // The idle counter ends an abandoned game while the bot is up.
  expired: (s) => s.idle >= IDLE_BEATS,
};

if (!getGame(memoryGame.id)) registerGame(memoryGame);
