import { describe, it, expect } from "vitest";
import { createMemory, flip, beat, isOver, outcomeOf, pairsFound, IDLE_BEATS, type MemoryState } from "../../../src/minigame/games/memory/rules";
import { memoryGame } from "../../../src/minigame/games/memory/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import type { Rng } from "../../../src/minigame/engine/types";
import { seeded, outcomeShares, expectTargetBands } from "./support";

const pairOf = (s: MemoryState, i: number) => s.faces.findIndex((f, j) => j !== i && f === s.faces[i]);
const missOf = (s: MemoryState, i: number) => s.faces.findIndex((f, j) => j !== i && f !== s.faces[i] && !s.matched[j]);

describe("memory rules", () => {
  it("a matching pair stays up and costs one try", () => {
    const s = createMemory(seeded(1), 0, null);
    const t = flip(flip(s, 0), pairOf(s, 0));
    expect(t.matched[0]).toBe(true);
    expect(t.up).toEqual([]);
    expect(t.tries).toBe(1);
    expect(pairsFound(t)).toBe(1);
  });

  it("a missed pair shows until the next beat or the next pick", () => {
    const s = createMemory(seeded(2), 0, null);
    const miss = flip(flip(s, 0), missOf(s, 0));
    expect(miss.up).toHaveLength(2);
    expect(beat(miss).up).toEqual([]);
    const third = s.faces.findIndex((_, j) => !miss.up.includes(j));
    expect(flip(miss, third).up).toEqual([third]);
  });

  it("ignores matched cards and the card already up", () => {
    const s = createMemory(seeded(3), 0, null);
    const one = flip(s, 0);
    expect(flip(one, 0)).toBe(one);
    const matched = flip(flip(s, 0), pairOf(s, 0));
    expect(flip(matched, 0)).toBe(matched);
  });

  it("ends when tries run out, all pairs are found, or the player idles", () => {
    let s = createMemory(seeded(4), 0, null);
    while (!isOver(s)) { const i = s.matched.findIndex((m) => !m); s = beat(flip(flip(s, i), missOf(s, i))); }
    expect(s.tries).toBe(s.budget);
    let w = createMemory(seeded(5), 0, null);
    while (!isOver(w)) { const i = w.matched.findIndex((m) => !m); w = flip(flip(w, i), pairOf(w, i)); }
    expect(outcomeOf(w)).toBe("win");
    let idle = createMemory(seeded(6), 0, null);
    for (let i = 0; i < IDLE_BEATS; i++) idle = beat(idle);
    expect(isOver(idle)).toBe(true);
    expect(memoryGame.expired!(idle, 0)).toBe(true);
  });

  it("maps pairs missed to win / partial / fail", () => {
    const s = createMemory(seeded(7), 0, null);
    const total = s.faces.length / 2;
    const withPairs = (n: number) => {
      const matched = s.matched.slice();
      for (let f = 0; f < n; f++) s.faces.forEach((x, i) => { if (x === f) matched[i] = true; });
      return { ...s, matched, tries: s.budget };
    };
    expect(outcomeOf(withPairs(total))).toBe("win");
    expect(outcomeOf(withPairs(total - 1))).toBe("partial");
    expect(outcomeOf(withPairs(total - 2))).toBe("fail");
  });

  it("holds the result while a missed last pair is still showing", () => {
    let s = createMemory(seeded(8), 0, null);
    s = { ...s, tries: s.budget - 1 };
    const i = 0;
    s = flip(flip(s, i), missOf(s, i));
    expect(memoryGame.result(s)).toBeNull();
    expect(memoryGame.result(beat(s))).not.toBeNull();
  });
});

describe("memory game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = memoryGame.create(seeded(i), 0, null, undefined);
      expect(memoryGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("fits Discord's component limit on the 4x4 board", async () => {
    let s = createMemory(seeded(1), 0, null);
    for (let i = 2; s.rows !== 4; i++) s = createMemory(seeded(i), 0, null);
    const payload = await buildGamePayload("Memory", { runId: "r", ownerId: "o", host: "work", gameId: "memory", turn: 0, state: s, hostData: {} }, memoryGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // Remembers each card they've seen with 70% chance; flips a known pair
    // when there is one, else an unknown card and, if its twin is known, the twin.
    const play = (rng: Rng) => {
      let s = createMemory(rng, 0, null);
      const known = new Map<number, number>();
      const see = (i: number) => { if (!known.has(i) && rng() < 0.7) known.set(i, s.faces[i]); };
      const open = () => s.faces.map((_, i) => i).filter((i) => !s.matched[i]);
      const knownTwin = (i: number) => open().find((j) => j !== i && known.get(j) === s.faces[i]);
      while (!isOver(s)) {
        const pair = open().map((i) => [i, open().find((j) => j > i && known.has(i) && known.get(j) === known.get(i))]).find(([, j]) => j !== undefined);
        if (pair) { s = flip(flip(s, pair[0]!), pair[1]!); continue; }
        const unknown = open().filter((i) => !known.has(i));
        const a = unknown[Math.floor(rng() * unknown.length)] ?? open()[0];
        s = flip(s, a); see(a);
        const twin = knownTwin(a);
        const rest = open().filter((j) => j !== a && !known.has(j));
        const b = twin ?? rest[Math.floor(rng() * rest.length)] ?? open().find((j) => j !== a)!;
        s = flip(s, b); see(b);
        s = beat(s);
      }
      return outcomeOf(s);
    };
    const shares = outcomeShares(2000, play);
    console.log("memory balance", shares);
    expectTargetBands(shares, expect);
  });
});
