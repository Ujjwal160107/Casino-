import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Simon: the pads flash a sequence, one per beat, then the player repeats it.
// Each cleared round is one flash longer. One mistake replays the round; a
// second ends the game.

export type Color = "red" | "blue" | "green" | "yellow" | "purple" | "orange";
export type Board = "neon" | "wood" | "metal";

export interface SimonState {
  variant: string;
  colors: Color[];
  /** Pads per button row (and per frame row). */
  perRow: number;
  board: Board;
  round: number;
  sequence: number[];
  phase: "show" | "input";
  /** Flashes shown so far this round (show), or pads repeated (input). */
  step: number;
  strikes: number;
  /** Beats since the last press while repeating. */
  waited: number;
  /** The pad just pressed, lit for one frame. */
  lastPress: number | null;
  flash: "right" | "wrong" | null;
  over: boolean;
  activeMs: number;
  lastEventAt: number;
}

export const START_LENGTH = 2;
export const ROUNDS = 4;
/** Rounds cleared for a partial shift. */
export const PARTIAL_ROUNDS = 3;
export const STRIKES = 2;
export const BEAT_MS = 1_500;
export const WAIT_BEATS = 5;
export const LIMIT_MS = 180_000;

const ALL: Color[] = ["red", "blue", "green", "yellow", "purple", "orange"];
const BOARDS: Board[] = ["neon", "wood", "metal"];
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

function shuffled<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A sequence with no pad twice in a row, so every flash reads as a new frame. */
function sequenceOf(length: number, pads: number, rng: Rng): number[] {
  const seq: number[] = [];
  while (seq.length < length) {
    const next = Math.floor(rng() * pads);
    if (next !== seq[seq.length - 1]) seq.push(next);
  }
  return seq;
}

function rollLayout(rng: Rng) {
  const pads = 4 + Math.floor(rng() * 3);
  const colors = shuffled(rng, ALL).slice(0, pads);
  const perRow = pads === 6 ? 3 : rng() < 0.5 ? pads : Math.ceil(pads / 2);
  const board = pick(rng, BOARDS);
  return { colors, perRow, board, variant: `${colors.join(".")}-${perRow}-${board}` };
}

export function createSimon(rng: Rng, now: number, previousVariant: string | null): SimonState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const board = BOARDS[(BOARDS.indexOf(layout.board) + 1) % BOARDS.length];
    layout = { ...layout, board, variant: `${layout.colors.join(".")}-${layout.perRow}-${board}` };
  }
  return {
    ...layout, round: 0, sequence: sequenceOf(START_LENGTH, layout.colors.length, rng), phase: "show",
    step: 0, strikes: 0, waited: 0, lastPress: null, flash: null, over: false, activeMs: 0, lastEventAt: now,
  };
}

export const isOver = (s: SimonState) => s.over;
const tick = (s: SimonState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });
const lengthOf = (round: number) => START_LENGTH + round;

/** A mistake (or a long wait) replays the round, or ends the game on the last strike. */
function miss(s: SimonState, now: number): SimonState {
  const strikes = s.strikes + 1;
  if (strikes >= STRIKES) return { ...s, ...tick(s, now), strikes, over: true, flash: "wrong" };
  return { ...s, ...tick(s, now), strikes, phase: "show", step: 0, waited: 0, flash: "wrong" };
}

/** A beat flashes the next pad, then counts down the player's turn. */
export function beat(s: SimonState, rng: Rng, now: number): SimonState {
  if (s.over) return s;
  if (s.phase === "show") {
    const step = s.step + 1;
    // One flash per beat; the beat after the last flash hands over to the player.
    if (s.step >= s.sequence.length) return { ...s, ...tick(s, now), phase: "input", step: 0, waited: 0, lastPress: null, flash: null };
    return { ...s, ...tick(s, now), step, lastPress: null, flash: null };
  }
  if (s.waited + 1 >= WAIT_BEATS) return miss(s, now);
  return { ...s, ...tick(s, now), waited: s.waited + 1, lastPress: null, flash: null };
}

export function press(s: SimonState, pad: number, rng: Rng, now: number): SimonState {
  if (s.over || s.phase !== "input" || pad < 0 || pad >= s.colors.length) return s;
  if (s.sequence[s.step] !== pad) return { ...miss(s, now), lastPress: pad };
  const step = s.step + 1;
  if (step < s.sequence.length) return { ...s, ...tick(s, now), step, waited: 0, lastPress: pad, flash: null };
  const round = s.round + 1;
  if (round >= ROUNDS) return { ...s, ...tick(s, now), round, step, over: true, lastPress: pad, flash: "right" };
  return {
    ...s, ...tick(s, now), round, sequence: sequenceOf(lengthOf(round), s.colors.length, rng),
    phase: "show", step: 0, waited: 0, lastPress: pad, flash: "right",
  };
}

/** The pad lit in this frame: the current flash while showing, the last press while repeating. */
export function litPad(s: SimonState): number | null {
  if (s.phase === "show" && s.step > 0 && s.step <= s.sequence.length) return s.sequence[s.step - 1];
  return s.lastPress;
}

export function outcomeOf(s: SimonState): Outcome {
  return s.round >= ROUNDS ? "win" : s.round >= PARTIAL_ROUNDS ? "partial" : "fail";
}
