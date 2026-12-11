import { describe, it, expect } from "vitest";
import { createWhack, hit, beat, isOver, outcomeOf, gridSize, BEATS, WIN_SCORE, PARTIAL_SCORE, type WhackState } from "../../../src/minigame/games/whack/rules";
import { whackGame } from "../../../src/minigame/games/whack/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";

const start = (over: Partial<WhackState> = {}): WhackState => ({ ...createWhack(seeded(5), 0, null), ...over });

describe("whack rules", () => {
  it("scores moles 1, gold 2, bombs -1, and clears the hole", () => {
    const holes = [{ kind: "mole", life: 1 }, { kind: "gold", life: 1 }, { kind: "bomb", life: 1 }, null] as WhackState["holes"];
    let s = start({ holes, score: 0 });
    s = hit(s, 0, 1);
    s = hit(s, 1, 2);
    s = hit(s, 2, 3);
    expect(s.score).toBe(2);
    expect(s.holes.slice(0, 3)).toEqual([null, null, null]);
  });

  it("hitting an empty hole changes nothing", () => {
    const s = start({ holes: [null, null] });
    expect(hit(s, 0, 1)).toBe(s);
  });

  it("pops never outlive their beats and the round ends after BEATS", () => {
    let s = start();
    for (let i = 0; i < BEATS; i++) s = beat(s, seeded(i + 1), i * 1000);
    expect(isOver(s)).toBe(true);
    expect(s.holes.every((h) => h === null)).toBe(true);
    expect(beat(s, seeded(99), 99_999)).toBe(s);
  });

  it("maps score to win / partial / fail", () => {
    expect(outcomeOf(start({ score: WIN_SCORE }))).toBe("win");
    expect(outcomeOf(start({ score: PARTIAL_SCORE }))).toBe("partial");
    expect(outcomeOf(start({ score: PARTIAL_SCORE - 1 }))).toBe("fail");
  });
});

describe("whack game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = whackGame.create(seeded(i), 0, null, undefined);
      expect(whackGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("ignores actions outside the grid", () => {
    const s = start();
    expect(whackGame.press(s, "h99", seeded(1), 1)).toBe(s);
    expect(whackGame.press(s, "left", seeded(1), 1)).toBe(s);
  });

  it("the largest grid fits Discord's component limit", async () => {
    const s = createWhack(seeded(1), 0, null);
    const big = { ...s, shape: "4x3" as const, holes: Array(12).fill(null) };
    expect(gridSize(big.shape).cols * gridSize(big.shape).rows).toBe(12);
    const payload = await buildGamePayload("Waiter", { runId: "r", ownerId: "o", host: "work", gameId: "whack", turn: 0, state: big, hostData: {} }, whackGame.view(big));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Each round, 70% of the time, swings once: at a random mole or gold, or
    // by mistake at a showing bomb 15% of the time.
    const shares = outcomeShares(2000, (rng) => {
      let s = createWhack(rng, 0, null);
      let now = 0;
      while (!isOver(s)) {
        const targets = s.holes.flatMap((p, i) => (p && p.kind !== "bomb" ? [i] : []));
        const bombs = s.holes.flatMap((p, i) => (p && p.kind === "bomb" ? [i] : []));
        if (rng() < 0.7) {
          if (bombs.length && rng() < 0.15) s = hit(s, bombs[0], (now += 500));
          else if (targets.length) s = hit(s, targets[Math.floor(rng() * targets.length)], (now += 500));
        }
        s = beat(s, rng, (now += 2000));
      }
      return outcomeOf(s);
    });
    console.log("whack balance", shares);
    expectTargetBands(shares, expect);
  });
});
