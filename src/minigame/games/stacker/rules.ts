import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Tower stacker: a crane swings the next box across the top, moving each
// beat. Drop it over the tower: within one column it lands (and becomes the
// new top), further out it falls.

export type BoxStyle = "crate" | "parcel" | "barrel";

export interface StackerState {
  variant: string;
  width: number;
  /** Columns the crane moves per beat. */
  speed: 1 | 2;
  style: BoxStyle;
  crane: number;
  dir: 1 | -1;
  /** Column of each landed box, bottom first. */
  tower: number[];
  dropped: number;
  lastDrop: { x: number; landed: boolean } | null;
  timedOut: boolean;
  activeMs: number;
  lastEventAt: number;
}

export const BOXES = 8;
export const WIN_BOXES = 7;
export const PARTIAL_BOXES = 5;
/** How far from the top box a drop may land and still stack. */
export const TOLERANCE = 1;
export const FAST_CHANCE = 0.25;
export const BEAT_MS = 1_800;
export const LIMIT_MS = 90_000;

const STYLES: BoxStyle[] = ["crate", "parcel", "barrel"];
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

function rollLayout(rng: Rng) {
  const width = rng() < 0.5 ? 7 : 9;
  const speed: 1 | 2 = rng() < FAST_CHANCE ? 2 : 1;
  const style = pick(rng, STYLES);
  return { width, speed, style, variant: `${width}-${speed}-${style}` };
}

export function createStacker(rng: Rng, now: number, previousVariant: string | null): StackerState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const style = STYLES[(STYLES.indexOf(layout.style) + 1) % STYLES.length];
    layout = { ...layout, style, variant: `${layout.width}-${layout.speed}-${style}` };
  }
  return {
    ...layout, crane: 0, dir: 1, tower: [Math.floor(layout.width / 2)], dropped: 0, lastDrop: null,
    timedOut: false, activeMs: 0, lastEventAt: now,
  };
}

/** Boxes stacked on the base (the base itself isn't counted). */
export const stacked = (s: StackerState) => s.tower.length - 1;
export const top = (s: StackerState) => s.tower[s.tower.length - 1];
export const isOver = (s: StackerState) => s.timedOut || s.dropped >= BOXES;
const tick = (s: StackerState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });

export function drop(s: StackerState, now: number): StackerState {
  if (isOver(s)) return s;
  const landed = Math.abs(s.crane - top(s)) <= TOLERANCE;
  // The next box comes in from alternating sides, so each one is a short wait.
  const fromLeft = s.dropped % 2 === 1;
  return {
    ...s, ...tick(s, now),
    crane: fromLeft ? 0 : s.width - 1,
    dir: fromLeft ? 1 : -1,
    tower: landed ? [...s.tower, s.crane] : s.tower,
    dropped: s.dropped + 1,
    lastDrop: { x: s.crane, landed },
  };
}

/** Where the crane is after `beats` beats, bouncing off both ends. */
export function craneAfter(s: Pick<StackerState, "crane" | "dir" | "speed" | "width">, beats = 1): { crane: number; dir: 1 | -1 } {
  let { crane, dir } = s;
  for (let b = 0; b < beats; b++) {
    for (let i = 0; i < s.speed; i++) {
      if (crane + dir < 0 || crane + dir >= s.width) dir = -dir as 1 | -1;
      crane += dir;
    }
  }
  return { crane, dir };
}

export function swing(s: StackerState, _rng: Rng, now: number): StackerState {
  if (isOver(s)) return s;
  const clock = tick(s, now);
  if (clock.activeMs >= LIMIT_MS) return { ...s, ...clock, timedOut: true };
  return { ...s, ...clock, ...craneAfter(s), lastDrop: null };
}

export function outcomeOf(s: StackerState): Outcome {
  const n = stacked(s);
  return n >= WIN_BOXES ? "win" : n >= PARTIAL_BOXES ? "partial" : "fail";
}
