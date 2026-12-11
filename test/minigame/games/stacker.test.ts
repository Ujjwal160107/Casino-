import { describe, it, expect } from "vitest";
import { createStacker, drop, swing, craneAfter, isOver, outcomeOf, stacked, top, BOXES, WIN_BOXES, PARTIAL_BOXES, LIMIT_MS, type StackerState } from "../../../src/minigame/games/stacker/rules";
import { stackerGame } from "../../../src/minigame/games/stacker/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";

const at = (s: StackerState, crane: number): StackerState => ({ ...s, crane });

describe("stacker rules", () => {
  it("a drop within one column of the top lands and becomes the new top", () => {
    const s = createStacker(seeded(1), 0, null);
    const t = top(s);
    expect(top(drop(at(s, t), 1))).toBe(t);
    expect(top(drop(at(s, t + 1), 1))).toBe(t + 1);
    const missed = drop(at(s, t + 2), 1);
    expect(stacked(missed)).toBe(0);
    expect(missed.dropped).toBe(1);
  });

  it("the crane bounces inside the yard", () => {
    const s = { ...createStacker(seeded(2), 0, null), speed: 2 as const };
    let c = { crane: s.crane, dir: s.dir };
    for (let i = 0; i < 50; i++) {
      c = craneAfter({ ...s, ...c });
      expect(c.crane).toBeGreaterThanOrEqual(0);
      expect(c.crane).toBeLessThan(s.width);
    }
  });

  it("ends after the last box or when time runs out", () => {
    let s = createStacker(seeded(3), 0, null);
    for (let i = 0; i < BOXES; i++) s = drop(at(s, top(s)), i);
    expect(isOver(s)).toBe(true);
    expect(stacked(s)).toBe(BOXES);
    const late = { ...createStacker(seeded(4), 0, null), activeMs: LIMIT_MS - 100, lastEventAt: 0 };
    expect(swing(late, seeded(5), 1000).timedOut).toBe(true);
  });

  it("maps boxes stacked to win / partial / fail", () => {
    const s = createStacker(seeded(6), 0, null);
    const withBoxes = (n: number) => ({ ...s, tower: Array(n + 1).fill(3) });
    expect(outcomeOf(withBoxes(WIN_BOXES))).toBe("win");
    expect(outcomeOf(withBoxes(PARTIAL_BOXES))).toBe("partial");
    expect(outcomeOf(withBoxes(PARTIAL_BOXES - 1))).toBe("fail");
  });
});

describe("stacker game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = stackerGame.create(seeded(i), 0, null, undefined);
      expect(stackerGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("fits Discord's component limit", async () => {
    const s = createStacker(seeded(1), 0, null);
    const payload = await buildGamePayload("Builder", { runId: "r", ownerId: "o", host: "work", gameId: "stacker", turn: 0, state: s, hostData: {} }, stackerGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Drops when the crane is over the top (a slow crane) or within a column of
    // it (a fast one, which skips columns); 60% of drops land on
    // that beat, 30% a beat late and 10% two beats late.
    const shares = outcomeShares(2000, (rng) => {
      let s = createStacker(rng, 0, null);
      let now = 0;
      while (!isOver(s)) {
        s = swing(s, rng, (now += 1800));
        if (isOver(s) || Math.abs(s.crane - top(s)) > s.speed - 1) continue;
        const r = rng();
        const late = r < 0.6 ? 0 : r < 0.9 ? 1 : 2;
        for (let i = 0; i < late; i++) s = swing(s, rng, (now += 1800));
        s = drop(s, (now += 300));
      }
      return outcomeOf(s);
    });
    console.log("stacker balance", shares);
    expectTargetBands(shares, expect);
  });
});
