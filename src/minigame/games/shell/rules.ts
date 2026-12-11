import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Shell game: the prize is shown under a cup, the cups swap one pair per beat,
// then the player picks. Five rounds; every second round adds a swap.

export type Phase = "show" | "shuffle" | "pick";
export type Table = "felt" | "street" | "casino";
export type Prize = "coin" | "ring" | "gem";

export interface ShellState {
  variant: string;
  cups: number;
  table: Table;
  prize: Prize;
  /** Swaps in the first round; every second round adds one. */
  baseSwaps: number;
  round: number;
  phase: Phase;
  /** Which cup slot the prize is under now. */
  prizeAt: number;
  swapsDone: number;
  lastSwap: [number, number] | null;
  /** Beats spent waiting for a pick. */
  waited: number;
  wins: number;
  /** The last round's pick and where the prize really was. */
  reveal: { picked: number | null; prizeAt: number } | null;
  activeMs: number;
  lastEventAt: number;
}

export const ROUNDS = 5;
export const WIN_FINDS = 4;
export const BEAT_MS = 2_000;
/** Beats a player gets to pick before the round counts as missed. */
export const PICK_BEATS = 6;
export const LIMIT_MS = 180_000;

const TABLES: Table[] = ["felt", "street", "casino"];
const PRIZES: Prize[] = ["coin", "ring", "gem"];
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

export const swapsFor = (s: Pick<ShellState, "baseSwaps" | "round">) => s.baseSwaps + Math.floor(s.round / 2);

function rollLayout(rng: Rng) {
  const cups = 3 + Math.floor(rng() * 3);
  const table = pick(rng, TABLES);
  const prize = pick(rng, PRIZES);
  const baseSwaps = rng() < 0.5 ? 3 : 5;
  return { cups, table, prize, baseSwaps, variant: `${cups}-${table}-${prize}-${baseSwaps}` };
}

export function createShell(rng: Rng, now: number, previousVariant: string | null): ShellState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const table = TABLES[(TABLES.indexOf(layout.table) + 1) % TABLES.length];
    layout = { ...layout, table, variant: `${layout.cups}-${table}-${layout.prize}-${layout.baseSwaps}` };
  }
  return {
    ...layout, round: 0, phase: "show", prizeAt: Math.floor(rng() * layout.cups), swapsDone: 0,
    lastSwap: null, waited: 0, wins: 0, reveal: null, activeMs: 0, lastEventAt: now,
  };
}

export const isOver = (s: ShellState) => s.round >= ROUNDS;
const tick = (s: ShellState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });

function nextRound(s: ShellState, won: boolean, picked: number | null, rng: Rng): ShellState {
  return {
    ...s,
    round: s.round + 1,
    wins: s.wins + (won ? 1 : 0),
    reveal: { picked, prizeAt: s.prizeAt },
    phase: "show",
    prizeAt: Math.floor(rng() * s.cups),
    swapsDone: 0,
    lastSwap: null,
    waited: 0,
  };
}

/** A beat: shows the prize, swaps one pair, or counts down the pick. */
export function beat(s: ShellState, rng: Rng, now: number): ShellState {
  if (isOver(s)) return s;
  const clock = tick(s, now);
  if (s.phase === "show") return { ...s, ...clock, phase: "shuffle", reveal: null };
  if (s.phase === "shuffle") {
    const a = Math.floor(rng() * s.cups);
    const b = (a + 1 + Math.floor(rng() * (s.cups - 1))) % s.cups;
    const prizeAt = s.prizeAt === a ? b : s.prizeAt === b ? a : s.prizeAt;
    const swapsDone = s.swapsDone + 1;
    return { ...s, ...clock, prizeAt, swapsDone, lastSwap: [a, b], phase: swapsDone >= swapsFor(s) ? "pick" : "shuffle" };
  }
  if (s.waited + 1 >= PICK_BEATS) return { ...nextRound(s, false, null, rng), ...clock };
  return { ...s, ...clock, waited: s.waited + 1 };
}

/** Picks a cup. Only counts while the cups are waiting for a pick. */
export function choose(s: ShellState, cup: number, rng: Rng, now: number): ShellState {
  if (isOver(s) || s.phase !== "pick" || cup < 0 || cup >= s.cups) return s;
  return { ...nextRound(s, cup === s.prizeAt, cup, rng), ...tick(s, now) };
}

export function outcomeOf(s: ShellState): Outcome {
  return s.wins >= WIN_FINDS ? "win" : s.wins === WIN_FINDS - 1 ? "partial" : "fail";
}
