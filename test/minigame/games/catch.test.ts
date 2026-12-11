import { describe, it, expect } from "vitest";
import { createCatch, move, beat, isOver, outcomeOf, BEATS, WIN_SHORT, PARTIAL_SHORT, type CatchState } from "../../../src/minigame/games/catch/rules";
import { catchGame } from "../../../src/minigame/games/catch/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import type { Rng } from "../../../src/minigame/engine/types";
import { seeded, outcomeShares, expectTargetBands } from "./support";

const only = (s: CatchState, kind: "coin" | "rock", lane: number): CatchState =>
  ({ ...s, drops: [{ id: 99, lane, row: s.rows - 2, kind }], coins: kind === "coin" ? 1 : 0 });

describe("catch rules", () => {
  it("a coin landing in the basket scores, a rock costs, a miss does nothing", () => {
    const s = createCatch(seeded(1), 0, null);
    expect(beat(only(s, "coin", s.basket), seeded(2), 1).score).toBe(1);
    expect(beat(only(s, "rock", s.basket), seeded(2), 1).score).toBe(-1);
    const other = (s.basket + 1) % s.lanes;
    const missed = beat(only(s, "coin", other), seeded(2), 1);
    expect(missed.score).toBe(0);
    expect(missed.landed).toEqual({ lane: other, kind: "coin", caught: false });
  });

  it("the basket stays inside the lanes", () => {
    let s = createCatch(seeded(3), 0, null);
    for (let i = 0; i < 10; i++) s = move(s, -1, i);
    expect(s.basket).toBe(0);
    for (let i = 0; i < 10; i++) s = move(s, 1, i);
    expect(s.basket).toBe(s.lanes - 1);
  });

  it("drops exactly BEATS objects, one landing per beat", () => {
    for (let seed = 1; seed <= 20; seed++) {
      let s = createCatch(seeded(seed), 0, null);
      let landings = 0;
      while (!isOver(s)) { s = beat(s, seeded(seed + 100), s.beat); if (s.landed) landings++; }
      expect(landings).toBe(BEATS);
      expect(s.drops).toHaveLength(0);
    }
  });

  it("maps coins short of perfect to win / partial / fail", () => {
    const s = { ...createCatch(seeded(4), 0, null), beat: BEATS, coins: 12 };
    expect(outcomeOf({ ...s, score: 12 - WIN_SHORT })).toBe("win");
    expect(outcomeOf({ ...s, score: 12 - PARTIAL_SHORT })).toBe("partial");
    expect(outcomeOf({ ...s, score: 12 - PARTIAL_SHORT - 1 })).toBe("fail");
  });
});

describe("catch game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = catchGame.create(seeded(i), 0, null, undefined);
      expect(catchGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("fits Discord's component limit", async () => {
    const s = createCatch(seeded(1), 0, null);
    const payload = await buildGamePayload("Catch", { runId: "r", ownerId: "o", host: "work", gameId: "catch", turn: 0, state: s, hostData: {} }, catchGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Before each beat: heads for the lowest coin it can still reach, one
    // move a beat (two, 40% of the time); dodges a rock about to land 70% of the time.
    const play = (rng: Rng) => {
      let s = createCatch(rng, 0, null);
      let now = 0;
      while (!isOver(s)) {
        const moves = rng() < 0.4 ? 2 : 1;
        const reachable = s.drops
          .filter((d) => d.kind === "coin" && Math.abs(d.lane - s.basket) <= moves * (s.rows - 1 - d.row))
          .sort((a, b) => b.row - a.row);
        const target = reachable[0]?.lane ?? s.basket;
        for (let i = 0; i < moves && s.basket !== target; i++) s = move(s, target > s.basket ? 1 : -1, (now += 300));
        const rock = s.drops.find((d) => d.kind === "rock" && d.row === s.rows - 2 && d.lane === s.basket);
        if (rock && rng() < 0.7) s = move(s, s.basket === 0 ? 1 : -1, (now += 300));
        s = beat(s, rng, (now += 1500));
      }
      return outcomeOf(s);
    };
    const shares = outcomeShares(2000, play);
    console.log("catch balance", shares);
    expectTargetBands(shares, expect);
  });
});
