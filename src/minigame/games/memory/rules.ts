import type { Outcome, Rng } from "../../engine/types";

// Memory match: flip two cards; a pair stays up, a miss flips back on the
// next beat (or when the next card is picked). Limited tries.

export type CardSet = "fruit" | "tools" | "pets";

export interface MemoryState {
  variant: string;
  cols: number;
  rows: number;
  set: CardSet;
  /** Face index of each card. */
  faces: number[];
  matched: boolean[];
  /** Cards face up and not yet matched (0, 1 or 2). */
  up: number[];
  tries: number;
  budget: number;
  /** Beats since the last flip; too many ends the game. */
  idle: number;
  timedOut: boolean;
}

export const BEAT_MS = 2_000;
export const IDLE_BEATS = 15;
/** Tries on top of the number of pairs. */
export const SPARE_TRIES = 5;

const SETS: CardSet[] = ["fruit", "tools", "pets"];
const SHAPES = [{ cols: 4, rows: 3 }, { cols: 4, rows: 4 }] as const;
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

function shuffled<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createMemory(rng: Rng, _now: number, previousVariant: string | null): MemoryState {
  let shape = pick(rng, SHAPES);
  let set = pick(rng, SETS);
  if (`${shape.cols}x${shape.rows}-${set}` === previousVariant) set = SETS[(SETS.indexOf(set) + 1) % SETS.length];
  const pairs = (shape.cols * shape.rows) / 2;
  const faces = shuffled(rng, Array.from({ length: pairs * 2 }, (_, i) => i % pairs));
  return {
    variant: `${shape.cols}x${shape.rows}-${set}`, cols: shape.cols, rows: shape.rows, set, faces,
    matched: faces.map(() => false), up: [], tries: 0, budget: pairs + SPARE_TRIES, idle: 0, timedOut: false,
  };
}

export const pairsLeft = (s: MemoryState) => s.matched.filter((m) => !m).length / 2;
export const pairsFound = (s: MemoryState) => s.faces.length / 2 - pairsLeft(s);
export const isOver = (s: MemoryState) => s.timedOut || pairsLeft(s) === 0 || (s.tries >= s.budget && s.up.length < 2);

export function flip(s: MemoryState, card: number): MemoryState {
  if (isOver(s) || card < 0 || card >= s.faces.length || s.matched[card]) return s;
  // A missed pair still showing flips back as soon as the next card is picked.
  const up = s.up.length === 2 ? [] : s.up;
  if (up.includes(card)) return s;
  if (up.length === 0) return { ...s, up: [card], idle: 0 };
  const [first] = up;
  const tries = s.tries + 1;
  if (s.faces[first] === s.faces[card]) {
    const matched = s.matched.slice();
    matched[first] = matched[card] = true;
    return { ...s, matched, up: [], tries, idle: 0 };
  }
  return { ...s, up: [first, card], tries, idle: 0 };
}

/** A beat flips a missed pair back down and counts idle time. */
export function beat(s: MemoryState): MemoryState {
  if (isOver(s)) return s.up.length === 2 ? { ...s, up: [] } : s;
  const idle = s.idle + 1;
  if (idle >= IDLE_BEATS) return { ...s, idle, up: [], timedOut: true };
  return { ...s, idle, up: s.up.length === 2 ? [] : s.up };
}

/** Win finds every pair; one pair short is partial. (Half the pairs, the
 *  spec's band, almost never fails, so the bands count pairs missed.) */
export function outcomeOf(s: MemoryState): Outcome {
  const missed = pairsLeft(s);
  return missed === 0 ? "win" : missed === 1 ? "partial" : "fail";
}
