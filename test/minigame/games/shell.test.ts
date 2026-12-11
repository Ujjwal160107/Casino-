import { describe, it, expect } from "vitest";
import { createShell, beat, choose, isOver, outcomeOf, swapsFor, ROUNDS, PICK_BEATS, type ShellState } from "../../../src/minigame/games/shell/rules";
import { shellGame } from "../../../src/minigame/games/shell/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";

/** Plays beats until the cups wait for a pick. */
function toPick(s: ShellState, rng: () => number, now = 0): ShellState {
  while (s.phase !== "pick" && !isOver(s)) s = beat(s, rng, (now += 2000));
  return s;
}

describe("shell rules", () => {
  it("the prize follows every swap", () => {
    const rng = seeded(3);
    let s = createShell(rng, 0, null);
    s = beat(s, rng, 1); // show -> shuffle
    for (let i = 0; i < 10 && s.phase === "shuffle"; i++) {
      const before = s.prizeAt;
      s = beat(s, rng, i + 2);
      const [a, b] = s.lastSwap!;
      expect(s.prizeAt).toBe(before === a ? b : before === b ? a : before);
    }
  });

  it("each round plays its swaps, then waits for a pick", () => {
    const rng = seeded(4);
    const s = toPick(createShell(rng, 0, null), rng);
    expect(s.phase).toBe("pick");
    expect(s.swapsDone).toBe(swapsFor(s));
  });

  it("picking is ignored until the shuffle is done", () => {
    const s = createShell(seeded(5), 0, null);
    expect(choose(s, 0, seeded(1), 1)).toBe(s);
  });

  it("the right cup scores, and waiting too long misses the round", () => {
    const rng = seeded(6);
    let s = toPick(createShell(rng, 0, null), rng);
    s = choose(s, s.prizeAt, rng, 50_000);
    expect(s.wins).toBe(1);
    s = toPick(s, rng, 60_000);
    for (let i = 0; i < PICK_BEATS; i++) s = beat(s, rng, 80_000 + i * 2000);
    expect(s.round).toBe(2);
    expect(s.wins).toBe(1);
    expect(s.reveal?.picked).toBeNull();
  });

  it("maps finds to win / partial / fail", () => {
    const s = createShell(seeded(7), 0, null);
    expect(outcomeOf({ ...s, wins: 5 })).toBe("win");
    expect(outcomeOf({ ...s, wins: 4 })).toBe("win");
    expect(outcomeOf({ ...s, wins: 3 })).toBe("partial");
    expect(outcomeOf({ ...s, wins: 2 })).toBe("fail");
  });
});

describe("shell game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = shellGame.create(seeded(i), 0, null, undefined);
      expect(shellGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("five cups fit Discord's component limit", async () => {
    const s = { ...createShell(seeded(1), 0, null), cups: 5 };
    const payload = await buildGamePayload("Waiter", { runId: "r", ownerId: "o", host: "work", gameId: "shell", turn: 0, state: s, hostData: {} }, shellGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Tracks the prize perfectly through 2 swaps, 12 points less likely for
    // each swap after that; when lost, guesses.
    const shares = outcomeShares(2000, (rng) => {
      let s = createShell(rng, 0, null);
      let now = 0;
      while (!isOver(s)) {
        s = toPick(s, rng, now);
        if (isOver(s)) break;
        const tracked = rng() < Math.max(0, 1 - 0.12 * (swapsFor(s) - 2));
        const cup = tracked ? s.prizeAt : Math.floor(rng() * s.cups);
        s = choose(s, cup, rng, (now += 10_000));
      }
      return outcomeOf(s);
    });
    console.log("shell balance", shares);
    expectTargetBands(shares, expect);
  });
});
