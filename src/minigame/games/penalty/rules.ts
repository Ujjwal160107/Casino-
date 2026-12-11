import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Penalty kick: 5 shots into three goal columns. Each beat the keeper shifts
// his weight and leans one way; most of the time he dives where he leans.

export type Col = 0 | 1 | 2;
export type Stadium = "day" | "night" | "rain";

export interface Shot { aim: Col; landed: number; dive: Col; goal: boolean }

export interface PenaltyState {
  variant: string;
  kit: number;
  /** A narrow goal: a keeper diving to a post can still reach a middle shot. */
  narrow: boolean;
  /** Every shot drifts this many columns (−1 left, +1 right); off the frame is wide. */
  wind: -1 | 0 | 1;
  stadium: Stadium;
  side: "left" | "right";
  lean: Col;
  shots: Shot[];
  timedOut: boolean;
  activeMs: number;
  lastEventAt: number;
}

export const SHOTS = 5;
/** How often the keeper dives the way he leaned. */
export const HONEST = 0.85;
export const NARROW_REACH = 0.15;
export const LIMIT_MS = 90_000;
/** Share of shoot-outs played in a crosswind. */
export const WIND_CHANCE = 0.3;
export const BEAT_MS = 2_500;

const KITS = 3;
const STADIUMS: Stadium[] = ["day", "night", "rain"];
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const randomCol = (rng: Rng): Col => pick(rng, [0, 1, 2] as const);

function rollLayout(rng: Rng) {
  const kit = Math.floor(rng() * KITS);
  const narrow = rng() < 0.5;
  const windRoll = rng();
  const wind: -1 | 0 | 1 = windRoll < WIND_CHANCE / 2 ? -1 : windRoll < WIND_CHANCE ? 1 : 0;
  const stadium = pick(rng, STADIUMS);
  const side: "left" | "right" = rng() < 0.5 ? "left" : "right";
  return { kit, narrow, wind, stadium, side, variant: `${kit}-${narrow ? "n" : "w"}-${wind}-${stadium}-${side}` };
}

/** A new shoot-out that never repeats the player's last layout. */
export function createPenalty(rng: Rng, now: number, previousVariant: string | null): PenaltyState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const stadium = STADIUMS[(STADIUMS.indexOf(layout.stadium) + 1) % STADIUMS.length];
    layout = { ...layout, stadium, variant: layout.variant.replace(layout.stadium, stadium) };
  }
  return { ...layout, lean: randomCol(rng), shots: [], timedOut: false, activeMs: 0, lastEventAt: now };
}

const tick = (s: PenaltyState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });
export const isOver = (s: PenaltyState) => s.timedOut || s.shots.length >= SHOTS;
export const goals = (s: PenaltyState) => s.shots.filter((x) => x.goal).length;

/** The keeper dives where he leans (HONEST), otherwise to one of the other columns. */
function keeperDive(lean: Col, rng: Rng): Col {
  if (rng() < HONEST) return lean;
  const others = ([0, 1, 2] as Col[]).filter((c) => c !== lean);
  return pick(rng, others);
}

export function shoot(s: PenaltyState, aim: Col, rng: Rng, now: number): PenaltyState {
  if (isOver(s)) return s;
  const landed = aim + s.wind;
  const dive = keeperDive(s.lean, rng);
  const onTarget = landed >= 0 && landed <= 2;
  const stretched = s.narrow && landed === 1 && dive !== 1 && rng() < NARROW_REACH;
  const goal = onTarget && landed !== dive && !stretched;
  return { ...s, ...tick(s, now), shots: [...s.shots, { aim, landed, dive, goal }], lean: randomCol(rng) };
}

/** A beat: the keeper shifts his weight to a new side, or the clock runs out. */
export function shuffle(s: PenaltyState, rng: Rng, now: number): PenaltyState {
  if (isOver(s)) return s;
  const clock = tick(s, now);
  if (clock.activeMs >= LIMIT_MS) return { ...s, ...clock, timedOut: true };
  const others = ([0, 1, 2] as Col[]).filter((c) => c !== s.lean);
  return { ...s, ...clock, lean: pick(rng, others) };
}

export function outcomeOf(s: PenaltyState): Outcome {
  const g = goals(s);
  return g >= 4 ? "win" : g === 3 ? "partial" : "fail";
}
