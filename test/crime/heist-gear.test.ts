import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testPrisma, seedUser, resetUser, flushTestKeys } from "../helpers";
import { seedGeneralShop } from "../../src/services/shopService";
import { useInventoryItem } from "../../src/services/shopItemEffects";
import { chargeWear, gearStatus } from "../../src/crime/heistGear";

const id = "heist-gear-1";

async function give(catalogKey: string, amount: number, durability?: number) {
  const item = await testPrisma.shopItem.findFirst({ where: { catalogKey } });
  if (!item) throw new Error(`catalog item ${catalogKey} not seeded`);
  return testPrisma.inventory.create({
    data: { userId: id, shopItemId: item.id, amount, ...(durability === undefined ? {} : { meta: { durability } }) },
  });
}

async function gloves() {
  const item = await testPrisma.shopItem.findFirst({ where: { catalogKey: "thief_gloves" } });
  return testPrisma.inventory.findFirst({ where: { userId: id, shopItemId: item!.id } });
}

beforeEach(async () => {
  await resetUser(id);
  await seedUser(id);
  await seedGeneralShop();
  await flushTestKeys(`*${id}*`);
});
afterAll(() => resetUser(id));

describe("heist gear", () => {
  it("no gear: locked, and charging wear does nothing", async () => {
    expect(await gearStatus(id, "easy")).toEqual({ owned: 0, durability: 0 });
    expect(await chargeWear(id, "easy")).toBe(false);
  });

  it("new gear reads as 100 durability", async () => {
    await give("thief_gloves", 2);
    expect(await gearStatus(id, "easy")).toEqual({ owned: 2, durability: 100 });
  });

  it("a heist takes 10 durability", async () => {
    await give("thief_gloves", 2);
    expect(await chargeWear(id, "easy")).toBe(true);
    expect(await gearStatus(id, "easy")).toEqual({ owned: 2, durability: 90 });
  });

  it("wearing a unit out uses it up, and the next unit starts fresh", async () => {
    await give("thief_gloves", 2, 10);
    await chargeWear(id, "easy");
    expect(await gearStatus(id, "easy")).toEqual({ owned: 1, durability: 100 });
  });

  it("wearing out the last unit removes the row and locks the difficulty", async () => {
    await give("thief_gloves", 1, 10);
    expect(await chargeWear(id, "easy")).toBe(true);
    expect(await gloves()).toBeNull();
    expect((await gearStatus(id, "easy")).owned).toBe(0);
  });

  it("each difficulty reads its own item", async () => {
    await give("eclipse_mask", 1, 50);
    expect(await gearStatus(id, "medium")).toEqual({ owned: 1, durability: 50 });
    expect((await gearStatus(id, "easy")).owned).toBe(0);
  });

  it("two charges at once on one glove at 20 wear it 20 in total, never below zero", async () => {
    await give("thief_gloves", 1, 20);
    const results = await Promise.all([chargeWear(id, "easy"), chargeWear(id, "easy")]);
    expect(results).toEqual([true, true]);
    expect(await gloves()).toBeNull();
  });

  it("two charges at once on two gloves at 100 leave one glove at 80", async () => {
    await give("thief_gloves", 2);
    await Promise.all([chargeWear(id, "easy"), chargeWear(id, "easy")]);
    expect(await gearStatus(id, "easy")).toEqual({ owned: 2, durability: 80 });
  });

  it("using a glove from the shop spends a unit and leaves the worn one's durability", async () => {
    const row = await give("thief_gloves", 2, 40);
    await useInventoryItem({ id: row.id, shopItemId: row.shopItemId }, "thief_gloves", id, "g1");
    expect(await gearStatus(id, "easy")).toEqual({ owned: 1, durability: 40 });
  });
});
