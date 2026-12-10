import { describe, it, expect } from "vitest";
import { validateRoom, solvableWithoutGuards } from "../../src/heist/roomCheck";
import { parseRoom, HEIST_ROOMS } from "../../src/heist/rooms";
import { getLevel, HEIST_LEVELS, type HeistLevel } from "../../src/heist/levels";
import { roomsForLevel } from "../../src/heist/rooms";

const fit = (w: number, h: number): HeistLevel => ({ id: 0, name: "Test", difficulty: "hard", theme: "vault", width: w, height: h, guards: 0, cameras: 0, lasers: 0, pay: { min: 1, max: 2 } });

const corridor = (on: number, off: number) => parseRoom("t_corr", 0, 10, [
  "#######",
  "S..|..E",
  "#######",
], { lasers: [{ on, off }] });

describe("room checker", () => {
  it("names a gate whose off window is under 2 turns", () => {
    expect(validateRoom(corridor(3, 1), fit(7, 3)).join()).toMatch(/laser at 3,1.*off/i);
  });

  it("names a camera that can see a spawn cell", () => {
    const room = parseRoom("t_spawn", 0, 10, [
      "K######",
      "S.....E",
      "#######",
    ], { cameras: [{ facings: ["down", "right"] }] });
    expect(validateRoom(room, fit(7, 3)).join()).toMatch(/camera at 0,0.*start/i);
  });

  it("flags a size that doesn't match the level", () => {
    expect(validateRoom(corridor(2, 2), fit(9, 3)).join()).toMatch(/size/i);
  });

  it("a corridor blocked by a gate that never goes dark is unsolvable", () => {
    expect(solvableWithoutGuards(corridor(4, 0))).toBe(false);
  });

  it("the same corridor with a 2-turn dark window is solvable", () => {
    expect(solvableWithoutGuards(corridor(2, 2))).toBe(true);
  });

  it("a camera that looks away for two turns can be timed past", () => {
    const sweep = (facings: ("down" | "left" | "right")[]) => parseRoom("t_sweep", 0, 10, [
      "###K###",
      "S.....E",
      "#######",
    ], { cameras: [{ facings }] });
    expect(solvableWithoutGuards(sweep(["down", "left", "right"]))).toBe(true);
    // Looking back every other turn leaves no two clear turns in a row to cross.
    expect(solvableWithoutGuards(sweep(["down", "left"]))).toBe(false);
  });

  it("every shipped room passes", () => {
    for (const room of HEIST_ROOMS) {
      expect(validateRoom(room, getLevel(room.levelId)!), room.id).toEqual([]);
      expect(solvableWithoutGuards(room), room.id).toBe(true);
    }
  });

  it("every level has exactly 2 rooms, each with the level's cameras and lasers", () => {
    for (const level of HEIST_LEVELS) {
      const rooms = roomsForLevel(level.id);
      expect(rooms, level.name).toHaveLength(2);
      for (const room of rooms) {
        expect([room.cameras.length, room.lasers.length], room.id).toEqual([level.cameras, level.lasers]);
      }
    }
  });
});
