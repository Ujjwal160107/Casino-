import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { testPrisma, seedUser, resetUser, flushTestKeys } from "../helpers";
import { resolveCrimeSuccess } from "../../src/services/crimeService";
import { getCrimeByKey } from "../../src/data/crimeCatalog";

// The heist's speed bonus rides on the normal crime payout as one multiplier.

const id = "crime-mult-1";
const crime = getCrimeByKey("bait_warehouse_heist")!;

async function payout(multiplier?: number): Promise<number> {
  await flushTestKeys(`*:${id}`);
  await resetUser(id);
  await seedUser(id, { wallet: { create: { balance: 0 } } });
  const item = await testPrisma.shopItem.create({ data: { guildId: "global", name: `mult-gear-${Date.now()}`, price: 0 } });
  await testPrisma.inventory.create({ data: { userId: id, shopItemId: item.id, amount: 1, meta: { key: crime.requiredItems[0] } } });
  const r = multiplier === undefined
    ? await resolveCrimeSuccess(id, "u", crime.key, "g1")
    : await resolveCrimeSuccess(id, "u", crime.key, "g1", multiplier);
  return r.appliedAmount;
}

beforeEach(() => {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});
afterAll(async () => {
  vi.restoreAllMocks();
  await flushTestKeys(`*:${id}`);
  await resetUser(id);
});

describe("resolveCrimeSuccess payout multiplier", () => {
  it("defaults to 1 and scales the payout by the multiplier", async () => {
    const base = await payout();
    const bonus = await payout(1.25);
    expect(base).toBeGreaterThan(0);
    expect(Math.abs(bonus - Math.floor(base * 1.25))).toBeLessThanOrEqual(1);
  });
});
