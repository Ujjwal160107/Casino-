import { registerGame, getGame } from "../../engine/registry";
import { control } from "../../controls";
import type { GameModule, GameResult } from "../../engine/types";
import type { FrameSprite } from "../../frameRenderer";
import { BEAT_MS, LIMIT_MS, SHOTS, createPenalty, goals, isOver, outcomeOf, shoot, shuffle, type Col, type PenaltyState } from "./rules";
import { activeMsAt } from "../../engine/activeClock";

const AIMS: Record<string, Col> = { left: 0, up: 1, right: 2 };
const LEAN_WORD = ["left", "middle", "right"] as const;
const CELL_PX = 96;

function hud(s: PenaltyState): string {
  const parts = [`Shot ${Math.min(s.shots.length + 1, SHOTS)}/${SHOTS}`, `Goals ${goals(s)}`];
  const last = s.shots[s.shots.length - 1];
  if (last) parts.push(last.goal ? "Last: GOAL" : last.landed < 0 || last.landed > 2 ? "Last: wide" : "Last: saved");
  parts.push(`Keeper leans ${LEAN_WORD[s.lean]}`);
  if (s.wind) parts.push(`Wind ${s.wind > 0 ? "→" : "←"}: shots drift ${s.wind > 0 ? "right" : "left"}`);
  if (s.narrow) parts.push("Narrow goal");
  return parts.join(" · ");
}

function sprites(s: PenaltyState): FrameSprite[] {
  const out: FrameSprite[] = [
    { asset: `mg_penalty_keeper${s.kit}_lean_${LEAN_WORD[s.lean]}`, x: 1, y: 1 },
    { asset: "mg_penalty_fortuna", x: s.side === "left" ? 0 : 2, y: 2 },
  ];
  const last = s.shots[s.shots.length - 1];
  if (last && last.landed >= 0 && last.landed <= 2) out.push({ asset: "mg_penalty_ball", x: last.landed, y: 0 });
  return out;
}

export const penaltyGame: GameModule<PenaltyState> = {
  id: "penalty",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createPenalty(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, rng, now) {
    const aim = AIMS[action];
    return aim === undefined ? state : shoot(state, aim, rng, now);
  },

  beat: shuffle,

  view(s) {
    return {
      hint: "Shoot where the keeper isn't. He usually dives the way he leans.",
      frame: { background: `mg_penalty_bg_${s.stadium}`, cols: 3, rows: 3, cellPx: CELL_PX, tints: [], sprites: sprites(s), hud: hud(s) },
      rows: [[control("left", "Left"), control("up", "Middle"), control("right", "Right")]],
    };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const g = goals(s);
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Shoot-out Won" : outcome === "partial" ? "Close Call" : "Shoot-out Lost";
    const late = s.timedOut ? " The whistle went before you took every shot." : "";
    return { outcome, headline, summary: `You scored ${g} of ${SHOTS}.${late}` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS,
};

if (!getGame(penaltyGame.id)) registerGame(penaltyGame);
