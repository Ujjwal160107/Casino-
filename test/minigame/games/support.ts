import type { Outcome, Rng } from "../../../src/minigame/engine/types";

/** A small seeded generator so balance runs are repeatable. */
export function seeded(seed: number): Rng {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 2 ** 32;
  };
}

/** Share of each outcome over `runs` games played by `play`. */
export function outcomeShares(runs: number, play: (rng: Rng) => Outcome): Record<Outcome, number> {
  const n = { win: 0, partial: 0, fail: 0 };
  for (let i = 1; i <= runs; i++) n[play(seeded(i * 7919))]++;
  return { win: n.win / runs, partial: n.partial / runs, fail: n.fail / runs };
}

/** The spec's target for an average player: 65% win, 20% partial, 15% fail, each ±8 points. */
export function expectTargetBands(shares: Record<Outcome, number>, expectFn: (v: number) => { toBeGreaterThanOrEqual(n: number): void; toBeLessThanOrEqual(n: number): void }) {
  const target = { win: 0.65, partial: 0.2, fail: 0.15 };
  for (const k of ["win", "partial", "fail"] as const) {
    expectFn(shares[k]).toBeGreaterThanOrEqual(target[k] - 0.08);
    expectFn(shares[k]).toBeLessThanOrEqual(target[k] + 0.08);
  }
}
