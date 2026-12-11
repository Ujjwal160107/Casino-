import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Catch: coins and rocks fall one row per beat. Move the basket so it is under
// a coin when the coin reaches the bottom (+1) and away from rocks (−1).

export type Sky = "day" | "dusk" | "night";
export type Mix = "light" | "heavy";
export type Kind = "coin" | "rock";

/** `id` counts drops in spawn order, so the picture can follow each one down. */
export interface Drop { id: number; lane: number; row: number; kind: Kind }

export interface CatchState {
  variant: string;
  lanes: number;
  rows: number;
  sky: Sky;
  mix: Mix;
  drops: Drop[];
  basket: number;
  beat: number;
  score: number;
  coins: number;
  /** Last landing, for the frame: lane and whether it was caught. */
  landed: { lane: number; kind: Kind; caught: boolean } | null;
  activeMs: number;
  lastEventAt: number;
}

/** Every game drops exactly this many objects; the last lands on the last beat. */
export const BEATS = 15;
export const BEAT_MS = 2_000;
export const LIMIT_MS = BEATS * BEAT_MS + 20_000;
/** Bands are coins short of a perfect run (coins on the field minus score). */
export const WIN_SHORT = 2;
export const PARTIAL_SHORT = 3;

const LANES = [3, 4, 5] as const;
const ROWS = [5, 6] as const;
const SKIES: Sky[] = ["day", "dusk", "night"];
const ROCK_SHARE: Record<Mix, number> = { light: 0.2, heavy: 0.35 };

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

function rollLayout(rng: Rng) {
  const lanes = pick(rng, LANES), rows = pick(rng, ROWS), sky = pick(rng, SKIES);
  const mix: Mix = rng() < 0.5 ? "light" : "heavy";
  return { lanes, rows, sky, mix, variant: `${lanes}x${rows}-${sky}-${mix}` };
}

const spawn = (rng: Rng, lanes: number, mix: Mix, row: number, id: number): Drop =>
  ({ id, lane: Math.floor(rng() * lanes), row, kind: rng() < ROCK_SHARE[mix] ? "rock" : "coin" });

export function createCatch(rng: Rng, now: number, previousVariant: string | null): CatchState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const mix: Mix = layout.mix === "light" ? "heavy" : "light";
    layout = { ...layout, mix, variant: `${layout.lanes}x${layout.rows}-${layout.sky}-${mix}` };
  }
  // Pre-fill the field so something lands on every beat from the first one.
  const drops = Array.from({ length: layout.rows - 1 }, (_, row) => spawn(rng, layout.lanes, layout.mix, row, layout.rows - 2 - row));
  return {
    ...layout, drops, basket: Math.floor(layout.lanes / 2), beat: 0, score: 0,
    coins: drops.filter((d) => d.kind === "coin").length, landed: null, activeMs: 0, lastEventAt: now,
  };
}

export const isOver = (s: CatchState) => s.beat >= BEATS;
const tick = (s: CatchState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });

export function move(s: CatchState, dir: -1 | 1, now: number): CatchState {
  const basket = Math.max(0, Math.min(s.lanes - 1, s.basket + dir));
  return isOver(s) || basket === s.basket ? s : { ...s, ...tick(s, now), basket };
}

/** Everything falls one row; whatever reaches the bottom row lands. */
export function beat(s: CatchState, rng: Rng, now: number): CatchState {
  if (isOver(s)) return s;
  const round = s.beat + 1;
  const fallen = s.drops.map((d) => ({ ...d, row: d.row + 1 }));
  const landing = fallen.find((d) => d.row === s.rows - 1) ?? null;
  const drops = fallen.filter((d) => d !== landing);
  let { score, coins } = s;
  let landed: CatchState["landed"] = null;
  if (landing) {
    const caught = landing.lane === s.basket;
    if (caught) score += landing.kind === "coin" ? 1 : -1;
    landed = { lane: landing.lane, kind: landing.kind, caught };
  }
  // Keep spawning until BEATS objects have been dropped in total.
  if (round + s.rows - 1 <= BEATS) {
    const fresh = spawn(rng, s.lanes, s.mix, 0, round + s.rows - 2);
    drops.push(fresh);
    if (fresh.kind === "coin") coins++;
  }
  return { ...s, ...tick(s, now), drops, beat: round, score, coins, landed };
}

export function outcomeOf(s: CatchState): Outcome {
  const short = s.coins - s.score;
  return short <= WIN_SHORT ? "win" : short <= PARTIAL_SHORT ? "partial" : "fail";
}
