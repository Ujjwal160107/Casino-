import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameModule, GameResult } from "../../engine/types";
import type { FrameSprite } from "../../frameRenderer";
import { BEATS, BEAT_MS, LIMIT_MS, beat, createCatch, isOver, move, outcomeOf, type CatchState } from "./rules";

const CELL_PX = 80;

function frame(s: CatchState) {
  const sprites: FrameSprite[] = s.drops.map((d) => ({ id: `drop-${d.id}`, asset: `mg_catch_${d.kind}`, x: d.lane, y: d.row }));
  sprites.push({ id: "basket", asset: "mg_catch_basket", x: s.basket, y: s.rows - 1 });
  if (s.landed && !s.landed.caught) sprites.push({ asset: `mg_catch_${s.landed.kind}`, x: s.landed.lane, y: s.rows - 1, alpha: 0.4 });
  const hud = `Drop ${Math.min(s.beat + 1, BEATS)}/${BEATS} · Score ${s.score} · Coin +1 · Rock −1`;
  return { background: `mg_catch_sky_${s.sky}`, cols: s.lanes, rows: s.rows, cellPx: CELL_PX, tints: [], sprites, labels: [], hud };
}

export const catchGame: GameModule<CatchState> = {
  id: "catch",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createCatch(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, _rng, now) {
    return action === "left" ? move(state, -1, now) : action === "right" ? move(state, 1, now) : state;
  },

  beat,

  view(s) {
    return {
      hint: "Catch the coins, dodge the rocks.",
      frame: frame(s),
      rows: [[control("left", "Left", "left", s.basket === 0), control("right", "Right", "right", s.basket === s.lanes - 1)]],
    };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Full Basket" : outcome === "partial" ? "Half Full" : "Butterfingers";
    return { outcome, headline, summary: `You scored ${s.score} with ${s.coins} coins in the air.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS,
};

if (!getGame(catchGame.id)) registerGame(catchGame);
