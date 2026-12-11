import { activeMsAt } from "../../engine/activeClock";
import type { Outcome, Rng } from "../../engine/types";

// Whack-a-mole: things pop out of holes each beat. Moles score 1, golden
// moles 2, and hitting a bomb costs 1.

export type Kind = "mole" | "gold" | "bomb";
export type Shape = "3x3" | "4x2" | "4x3";
export type Theme = "garden" | "warehouse" | "arcade";
export type Tempo = "calm" | "busy";

export interface Pop { kind: Kind; /** Beats left before it hides. */ life: number }

export interface WhackState {
  variant: string;
  shape: Shape;
  theme: Theme;
  tempo: Tempo;
  holes: (Pop | null)[];
  beat: number;
  score: number;
  lastHit: number | null;
  activeMs: number;
  lastEventAt: number;
}

export const BEATS = 12;
export const BEAT_MS = 2_200;
export const LIMIT_MS = BEATS * BEAT_MS + 20_000;
export const WIN_SCORE = 8;
export const PARTIAL_SCORE = 6;

const POINTS: Record<Kind, number> = { mole: 1, gold: 2, bomb: -1 };
const SHAPES: Shape[] = ["3x3", "4x2", "4x3"];
const THEMES: Theme[] = ["garden", "warehouse", "arcade"];
/** Calm: one pop a beat that stays two beats. Busy: two pops a beat that stay one. */
const TEMPO = { calm: { pops: 1, life: 2 }, busy: { pops: 2, life: 1 } } as const;

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

export function gridSize(shape: Shape): { cols: number; rows: number } {
  const [cols, rows] = shape.split("x").map(Number);
  return { cols, rows };
}

function rollLayout(rng: Rng) {
  const shape = pick(rng, SHAPES);
  const theme = pick(rng, THEMES);
  const tempo: Tempo = rng() < 0.5 ? "calm" : "busy";
  return { shape, theme, tempo, variant: `${shape}-${theme}-${tempo}` };
}

function rollKind(rng: Rng): Kind {
  const r = rng();
  return r < 0.12 ? "gold" : r < 0.27 ? "bomb" : "mole";
}

/** Ages every pop by one beat, then pops new ones into empty holes. */
function popRound(holes: (Pop | null)[], tempo: Tempo, rng: Rng): (Pop | null)[] {
  const next = holes.map((p) => (p && p.life > 1 ? { ...p, life: p.life - 1 } : null));
  for (let i = 0; i < TEMPO[tempo].pops; i++) {
    const empty = next.flatMap((p, idx) => (p ? [] : [idx]));
    if (!empty.length) break;
    next[pick(rng, empty)] = { kind: rollKind(rng), life: TEMPO[tempo].life };
  }
  return next;
}

export function createWhack(rng: Rng, now: number, previousVariant: string | null): WhackState {
  let layout = rollLayout(rng);
  for (let i = 0; i < 20 && layout.variant === previousVariant; i++) layout = rollLayout(rng);
  if (layout.variant === previousVariant) {
    const tempo: Tempo = layout.tempo === "calm" ? "busy" : "calm";
    layout = { ...layout, tempo, variant: `${layout.shape}-${layout.theme}-${tempo}` };
  }
  const { cols, rows } = gridSize(layout.shape);
  const holes = popRound(Array(cols * rows).fill(null), layout.tempo, rng);
  return { ...layout, holes, beat: 0, score: 0, lastHit: null, activeMs: 0, lastEventAt: now };
}

export const isOver = (s: WhackState) => s.beat >= BEATS;
const tick = (s: WhackState, now: number) => ({ activeMs: activeMsAt(s, now), lastEventAt: now });

/** Hits a hole. An empty hole changes nothing. */
export function hit(s: WhackState, hole: number, now: number): WhackState {
  const pop = s.holes[hole];
  if (isOver(s) || !pop) return s;
  const holes = s.holes.slice();
  holes[hole] = null;
  return { ...s, ...tick(s, now), holes, score: s.score + POINTS[pop.kind], lastHit: hole };
}

export function beat(s: WhackState, rng: Rng, now: number): WhackState {
  if (isOver(s)) return s;
  const round = s.beat + 1;
  const holes = round >= BEATS ? s.holes.map(() => null) : popRound(s.holes, s.tempo, rng);
  return { ...s, ...tick(s, now), holes, beat: round, lastHit: null };
}

export function outcomeOf(s: WhackState): Outcome {
  return s.score >= WIN_SCORE ? "win" : s.score >= PARTIAL_SCORE ? "partial" : "fail";
}
