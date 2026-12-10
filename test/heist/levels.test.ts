import { describe, it, expect } from "vitest";
import { DIFFICULTIES, HEIST_LEVELS, getLevel, levelsFor, fineRange, LEGACY_CRIME_LEVEL } from "../../src/heist/levels";
import { roomsForLevel } from "../../src/heist/rooms";

describe("heist levels", () => {
  it("has 10 levels with ids 1 to 10: 4 easy, 3 medium, 3 hard", () => {
    expect(HEIST_LEVELS.map((l) => l.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(levelsFor("easy").map((l) => l.id)).toEqual([1, 2, 3, 4]);
    expect(levelsFor("medium").map((l) => l.id)).toEqual([5, 6, 7]);
    expect(levelsFor("hard").map((l) => l.id)).toEqual([8, 9, 10]);
  });

  it("level 10 is the penthouse: 3M-5M pay, fines half that", () => {
    const top = getLevel(10)!;
    expect(top.name).toBe("Rival Tycoon's Penthouse");
    expect(top.pay).toEqual({ min: 3_000_000, max: 5_000_000 });
    expect(fineRange(top)).toEqual({ min: 1_500_000, max: 2_500_000 });
  });

  it("matches the spec's table for every level", () => {
    const table = HEIST_LEVELS.map((l) => [l.id, l.name, l.difficulty, `${l.width}x${l.height}`, l.guards, l.pay.min, l.pay.max]);
    expect(table).toEqual([
      [1, "Corner Pawn Shop", "easy", "7x5", 1, 150_000, 250_000],
      [2, "Jewelry Boutique", "easy", "7x5", 1, 180_000, 300_000],
      [3, "Art Gallery Night", "easy", "8x6", 1, 220_000, 350_000],
      [4, "Cargo Warehouse", "easy", "7x5", 1, 250_000, 400_000],
      [5, "Mansion Party", "medium", "11x8", 2, 600_000, 1_000_000],
      [6, "Museum Exhibit", "medium", "11x8", 2, 750_000, 1_250_000],
      [7, "Casino Back Room", "medium", "12x8", 3, 900_000, 1_500_000],
      [8, "Bank Vault", "hard", "13x9", 3, 2_000_000, 3_200_000],
      [9, "Private Train", "hard", "15x6", 3, 2_500_000, 4_000_000],
      [10, "Rival Tycoon's Penthouse", "hard", "13x9", 4, 3_000_000, 5_000_000],
    ]);
  });

  it("difficulties carry gear, wear, cone, jail and heat", () => {
    expect(DIFFICULTIES.easy).toMatchObject({ gearKey: "thief_gloves", wear: 10, cone: 2, jail: { chance: 0.1, seconds: 1200 }, heatMultiplier: 1.3 });
    expect(DIFFICULTIES.medium).toMatchObject({ gearKey: "eclipse_mask", wear: 10, cone: 3, jail: { chance: 0.2, seconds: 2700 }, heatMultiplier: 1.6 });
    expect(DIFFICULTIES.hard).toMatchObject({ gearKey: "camouflage_kit", wear: 10, cone: 3, jail: { chance: 0.35, seconds: 3600 }, heatMultiplier: 2.0 });
  });

  it("the three old heist crimes map to the cargo warehouse, mansion and bank vault", () => {
    expect(LEGACY_CRIME_LEVEL).toEqual({ bait_warehouse_heist: 4, eclipse_night_rob: 5, bank_vault_heist: 8 });
  });

  it("every room belongs to a level and has that level's size and cone", () => {
    for (const level of HEIST_LEVELS) {
      for (const room of roomsForLevel(level.id)) {
        expect([room.width, room.height]).toEqual([level.width, level.height]);
        expect(room.cone).toBe(DIFFICULTIES[level.difficulty].cone);
      }
    }
  });

  it("medium levels add cameras and hard levels add lasers", () => {
    expect(HEIST_LEVELS.map((l) => [l.id, l.cameras, l.lasers])).toEqual([
      [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0],
      [5, 1, 0], [6, 2, 0], [7, 2, 0],
      [8, 2, 1], [9, 1, 3], [10, 2, 3],
    ]);
  });
});
