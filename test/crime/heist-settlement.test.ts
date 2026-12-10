import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testPrisma, seedUser, resetUser, flushTestKeys } from "../helpers";
import { seedGeneralShop } from "../../src/services/shopService";
import { MAX_SAFE_BALANCE } from "../../src/utils/economyConfig";
import { getLevel } from "../../src/heist/levels";
import {
  rollHeistPay, rollHeistFine, rollJail, settleHeistWin, settleHeistLoss,
} from "../../src/crime/heistSettlement";

const id = "heist-settle-1";
const START = 50_000_000;
const easy = getLevel(1)!;
const top = getLevel(10)!;
const at = (v: number) => () => v;
/** Returns each value in turn: one per roll. */
const seq = (...v: number[]) => { let i = 0; return () => v[i++]; };

const wallet = async () => (await testPrisma.wallet.findUnique({ where: { userId: id } }))!.balance;
const heat = async () => (await testPrisma.user.findUnique({ where: { discordId: id } }))!.crimeHeat;

beforeEach(async () => {
  await testPrisma.bank.deleteMany({ where: { userId: id } });
  await resetUser(id);
  await seedUser(id, { wallet: { create: { balance: START } } });
  await seedGeneralShop();
  await flushTestKeys(`*${id}*`);
});
afterAll(async () => {
  await testPrisma.bank.deleteMany({ where: { userId: id } });
  await resetUser(id);
});

describe("heist settlement math", () => {
  it("pay spans the level's range", () => {
    expect(rollHeistPay(easy, 1, 1, 1, at(0))).toBe(150_000);
    expect(rollHeistPay(easy, 1, 1, 1, at(0.9999999))).toBe(250_000);
  });

  it("the speed bonus, Crown of Greed and Devil's Contract scale pay", () => {
    expect(rollHeistPay(easy, 1.25, 1, 1, at(0))).toBe(187_500);
    expect(rollHeistPay(easy, 1, 2, 0.5, at(0))).toBe(150_000);
  });

  it("a catch fines half the pay range", () => {
    expect(rollHeistFine(top, 1, false, at(0))).toEqual({ fine: 1_500_000, halved: false });
    expect(rollHeistFine(top, 1, false, at(0.9999999)).fine).toBe(2_500_000);
  });

  it("a Fox Tail Talisman halves the fine 1 time in 5", () => {
    expect(rollHeistFine(top, 1, true, seq(0, 0.1))).toEqual({ fine: 750_000, halved: true });
    expect(rollHeistFine(top, 1, true, at(0.5)).halved).toBe(false);
  });

  it("jail rolls per difficulty", () => {
    expect(rollJail("easy", at(0.05))).toBe(1200);
    expect(rollJail("easy", at(0.5))).toBeNull();
    expect(rollJail("hard", at(0.3))).toBe(3600);
  });
});

describe("heist settlement", () => {
  it("a win pays the wallet and adds the difficulty's heat", async () => {
    const before = await heat();
    const r = await settleHeistWin(id, "Tester", easy, 1, at(0));
    expect(r.amount).toBe(150_000);
    expect(await wallet()).toBe(START + 150_000);
    expect((await heat()) - before).toBe(26);
    expect(r.body).toContain("150,000");
  });

  it("a win pays even after the player sold or used their gear", async () => {
    const r = await settleHeistWin(id, "Tester", easy, 1, at(0));
    expect(r.amount).toBeGreaterThan(0);
  });

  it("a win at the wallet cap says part was withheld", async () => {
    await testPrisma.wallet.update({ where: { userId: id }, data: { balance: MAX_SAFE_BALANCE - 10 } });
    const r = await settleHeistWin(id, "Tester", easy, 1, at(0));
    expect(r.amount).toBe(10);
    expect(r.body).toContain("maximum balance limit");
  });

  it("a loss fines the wallet, adds heat, and can jail", async () => {
    const before = await heat();
    const r = await settleHeistLoss(id, "Tester", top, "g1", "caught", at(0));
    expect(r.amount).toBe(1_500_000);
    expect(await wallet()).toBe(START - 1_500_000);
    expect((await heat()) - before).toBe(40);
    expect(r.jailed).toBe(true);
    expect(r.body).toContain("/bail");
  });

  it("the alarm and a catch read differently", async () => {
    expect((await settleHeistLoss(id, "Tester", easy, "g1", "alarm", at(0.9))).body).toContain("alarm");
    expect((await settleHeistLoss(id, "Tester", easy, "g1", "caught", at(0.9))).body).toContain("spotted");
  });

  it("a fine bigger than the wallet goes to the bank and then to debt", async () => {
    await testPrisma.wallet.update({ where: { userId: id }, data: { balance: 100 } });
    const r = await settleHeistLoss(id, "Tester", easy, "g1", "caught", at(0.9));
    expect(r.body).toMatch(/charged to your bank|bank paid/);
  });
});
