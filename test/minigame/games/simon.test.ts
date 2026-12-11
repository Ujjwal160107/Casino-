import { describe, it, expect } from "vitest";
import { createSimon, beat, press, litPad, outcomeOf, ROUNDS, PARTIAL_ROUNDS, START_LENGTH, WAIT_BEATS, type SimonState } from "../../../src/minigame/games/simon/rules";
import { simonGame } from "../../../src/minigame/games/simon/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";

/** Plays the flashes, checking each one is lit in turn, until it's the player's turn. */
function watch(s: SimonState, rng: () => number, now = 0): SimonState {
  const seen: number[] = [];
  while (s.phase === "show" && !s.over) {
    s = beat(s, rng, (now += 1500));
    const lit = litPad(s);
    if (s.phase === "show" && lit !== null) seen.push(lit);
  }
  if (!s.over) expect(seen).toEqual(s.sequence);
  return s;
}

describe("simon rules", () => {
  it("flashes the sequence one pad per beat, never the same pad twice in a row", () => {
    const rng = seeded(2);
    const s = watch(createSimon(rng, 0, null), rng);
    expect(s.phase).toBe("input");
    expect(s.sequence).toHaveLength(START_LENGTH);
    for (let i = 1; i < s.sequence.length; i++) expect(s.sequence[i]).not.toBe(s.sequence[i - 1]);
  });

  it("repeating the sequence starts a longer round", () => {
    const rng = seeded(3);
    let s = watch(createSimon(rng, 0, null), rng);
    for (const pad of s.sequence) s = press(s, pad, rng, 10_000);
    expect(s.round).toBe(1);
    expect(s.phase).toBe("show");
    expect(s.sequence).toHaveLength(START_LENGTH + 1);
  });

  it("one mistake replays the round; a second ends the game", () => {
    const rng = seeded(4);
    let s = watch(createSimon(rng, 0, null), rng);
    const wrong = (s.sequence[0] + 1) % s.colors.length;
    s = press(s, wrong, rng, 10_000);
    expect(s.over).toBe(false);
    expect(s.phase).toBe("show");
    s = watch(s, rng, 20_000);
    s = press(s, (s.sequence[0] + 1) % s.colors.length, rng, 30_000);
    expect(s.over).toBe(true);
  });

  it("waiting too long counts as a mistake, and pads are ignored while flashing", () => {
    const rng = seeded(5);
    const start = createSimon(rng, 0, null);
    expect(press(start, 0, rng, 1)).toBe(start);
    let s = watch(start, rng);
    for (let i = 0; i < WAIT_BEATS; i++) s = beat(s, rng, 20_000 + i * 1500);
    expect(s.strikes).toBe(1);
  });

  it("maps rounds cleared to win / partial / fail", () => {
    const s = createSimon(seeded(6), 0, null);
    expect(outcomeOf({ ...s, round: ROUNDS })).toBe("win");
    expect(outcomeOf({ ...s, round: ROUNDS - 1 })).toBe("partial");
    expect(outcomeOf({ ...s, round: PARTIAL_ROUNDS })).toBe("partial");
    expect(outcomeOf({ ...s, round: PARTIAL_ROUNDS - 1 })).toBe("fail");
  });
});

describe("simon game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = simonGame.create(seeded(i), 0, null, undefined);
      expect(simonGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("six pads fit Discord's limits (5 buttons per row, 40 components)", async () => {
    let s = createSimon(seeded(1), 0, null);
    for (let i = 2; s.colors.length !== 6; i++) s = createSimon(seeded(i), 0, null);
    const view = simonGame.view(s);
    expect(view.rows.every((r) => r.length <= 5)).toBe(true);
    const payload = await buildGamePayload("Waiter", { runId: "r", ownerId: "o", host: "work", gameId: "simon", turn: 0, state: s, hostData: {} }, view);
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Repeats each pad correctly 93% of the time.
    const shares = outcomeShares(2000, (rng) => {
      let s = createSimon(rng, 0, null);
      let now = 0;
      while (!s.over) {
        while (s.phase === "show") s = beat(s, rng, (now += 1500));
        while (s.phase === "input" && !s.over) {
          const want = s.sequence[s.step];
          const pad = rng() < 0.93 ? want : (want + 1) % s.colors.length;
          s = press(s, pad, rng, (now += 700));
        }
      }
      return outcomeOf(s);
    });
    console.log("simon balance", shares);
    expectTargetBands(shares, expect);
  });
});
