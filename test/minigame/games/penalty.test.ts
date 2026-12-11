import { describe, it, expect } from "vitest";
import { createPenalty, shoot, shuffle, isOver, goals, outcomeOf, SHOTS, LIMIT_MS, type Col, type PenaltyState } from "../../../src/minigame/games/penalty/rules";
import { penaltyGame } from "../../../src/minigame/games/penalty/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";
import type { Rng } from "../../../src/minigame/engine/types";

const base = (over: Partial<PenaltyState> = {}): PenaltyState => ({
  ...createPenalty(seeded(1), 0, null), wind: 0, narrow: false, lean: 0, shots: [], ...over,
});
const always = (v: number): Rng => () => v;

describe("penalty rules", () => {
  it("an honest keeper saves a shot where he leans and concedes elsewhere", () => {
    expect(shoot(base({ lean: 0 }), 0, always(0), 1).shots[0].goal).toBe(false);
    expect(shoot(base({ lean: 0 }), 2, always(0), 1).shots[0].goal).toBe(true);
  });

  it("wind drifts every shot one column, and off the frame is wide", () => {
    const s = shoot(base({ wind: 1, lean: 0 }), 2, always(0), 1);
    expect(s.shots[0].landed).toBe(3);
    expect(s.shots[0].goal).toBe(false);
    expect(shoot(base({ wind: 1, lean: 0 }), 1, always(0), 1).shots[0]).toMatchObject({ landed: 2, goal: true });
  });

  it("ends after five shots, and a beat past the limit times it out", () => {
    let s = base();
    for (let i = 0; i < SHOTS; i++) s = shoot(s, 2, seeded(i + 1), i);
    expect(isOver(s)).toBe(true);
    expect(shoot(s, 2, seeded(9), 10)).toBe(s);

    let t = base({ activeMs: LIMIT_MS - 1_000, lastEventAt: 0 });
    t = shuffle(t, seeded(2), 2_000);
    expect(t.timedOut).toBe(true);
    expect(penaltyGame.result(t)).not.toBeNull();
  });

  it("a beat always moves the keeper's lean", () => {
    let s = base();
    for (let i = 0; i < 50; i++) {
      const next = shuffle(s, seeded(i + 3), i * 100);
      expect(next.lean).not.toBe(s.lean);
      s = next;
    }
  });

  it("maps goals to win / partial / fail", () => {
    const withGoals = (n: number) => base({ shots: Array.from({ length: SHOTS }, (_, i) => ({ aim: 0, landed: 0, dive: 1, goal: i < n })) });
    expect(outcomeOf(withGoals(5))).toBe("win");
    expect(outcomeOf(withGoals(4))).toBe("win");
    expect(outcomeOf(withGoals(3))).toBe("partial");
    expect(outcomeOf(withGoals(2))).toBe("fail");
  });
});

describe("penalty game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = penaltyGame.create(seeded(i), 0, null, undefined);
      const next = penaltyGame.create(seeded(i), 0, first.variant, undefined);
      expect(next.variant).not.toBe(first.variant);
    }
  });

  it("ignores unknown actions", () => {
    const s = base();
    expect(penaltyGame.press(s, "smoke", seeded(1), 1)).toBe(s);
  });

  it("fits Discord's component limit", async () => {
    const s = base();
    const payload = await buildGamePayload("Waiter", { runId: "r", ownerId: "o", host: "work", gameId: "penalty", turn: 0, state: s, hostData: {} }, penaltyGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Uses the keeper's lean half the time, otherwise shoots at random; aims
    // into the wind when it can.
    const shares = outcomeShares(2000, (rng) => {
      let s = createPenalty(rng, 0, null);
      let now = 0;
      while (!isOver(s)) {
        now += 1_500;
        s = shuffle(s, rng, now);
        const away = ([0, 1, 2] as Col[]).filter((c) => c !== s.lean);
        const target = rng() < 0.5 ? away[Math.floor(rng() * 2)] : (Math.floor(rng() * 3) as Col);
        let aim = target - s.wind;
        if (aim < 0 || aim > 2) aim = Math.floor(rng() * 3);
        now += 1_500;
        s = shoot(s, aim as Col, rng, now);
      }
      return outcomeOf(s);
    });
    console.log("penalty balance", shares);
    expectTargetBands(shares, expect);
  });
});
