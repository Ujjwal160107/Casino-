import { describe, it, expect } from "vitest";
import { rollCrimeBoard } from "../../src/services/crimeService";
import { HEIST_CRIMES } from "../../src/heist/rooms";
import { getCrimeByKey } from "../../src/data/crimeCatalog";

const HEISTS = [...HEIST_CRIMES];
const ROLLS = 3000;
const rate = (boards: string[][], test: (b: string[]) => boolean) => boards.filter(test).length / boards.length;
const roll = (owned: Set<string>, heists: string[]) => Array.from({ length: ROLLS }, () => rollCrimeBoard(owned, heists));

describe("crime board heist boost", () => {
  it("without heists enabled, Bank Vault stays rare", () => {
    expect(rate(roll(new Set(), []), (b) => b.includes("bank_vault_heist"))).toBeLessThan(0.03);
  });

  it("with heists enabled, about 40% of boards carry a heist crime and the vault shows on 10%+", () => {
    const boards = roll(new Set(), HEISTS);
    expect(rate(boards, (b) => b.some((k) => HEIST_CRIMES.has(k)))).toBeGreaterThan(0.38);
    expect(rate(boards, (b) => b.includes("bank_vault_heist"))).toBeGreaterThan(0.1);
  });

  it("prefers a heist the player has the gear for", () => {
    const owned = new Set(getCrimeByKey("bait_warehouse_heist")!.requiredItems);
    const boards = roll(owned, HEISTS);
    expect(rate(boards, (b) => b.includes("bait_warehouse_heist"))).toBeGreaterThan(0.38);
  });

  it("boards stay 5 distinct crimes", () => {
    for (const b of roll(new Set(), HEISTS).slice(0, 300)) {
      expect(b).toHaveLength(5);
      expect(new Set(b).size).toBe(5);
    }
  });
});
