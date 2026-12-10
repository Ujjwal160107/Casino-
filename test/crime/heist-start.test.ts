import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { testPrisma, seedUser, resetUser, flushTestKeys } from "../helpers";
import { seedGeneralShop } from "../../src/services/shopService";
import { checkCooldown } from "../../src/services/cooldownService";
import { TESTER_IDS } from "../../src/utils/developerAccess";
import { gearStatus } from "../../src/crime/heistGear";
import { crimeHost, getLiveHeist, startHeistLevel } from "../../src/crime/crimeHost";
import { hasHeistCrime } from "../../src/crime/heistCrimeGate";
import { heistGame } from "../../src/heist/heistGame";
import { disarmBeat } from "../../src/minigame/engine/beatClock";
import type { HeistState } from "../../src/heist/types";

const id = "heist-start-1";
const tester = "heist-start-tester";
const screen = { ownerId: id, edit: async () => undefined };

async function give(catalogKey: string, amount = 1, durability?: number) {
  const item = await testPrisma.shopItem.findFirst({ where: { catalogKey } });
  return testPrisma.inventory.create({ data: { userId: id, shopItemId: item!.id, amount, ...(durability ? { meta: { durability } } : {}) } });
}

async function start(levelId = 1) {
  const r = await startHeistLevel(id, "Tester", "g1", levelId);
  if (r.ok) disarmBeat(r.run.runId);
  return r;
}

beforeEach(async () => {
  for (const u of [id, tester]) {
    await testPrisma.bank.deleteMany({ where: { userId: u } });
    await resetUser(u);
    await seedUser(u, { wallet: { create: { balance: 50_000_000 } } });
    await flushTestKeys(`*${u}*`);
  }
  await seedGeneralShop();
});
afterAll(async () => {
  for (const u of [id, tester]) { await testPrisma.bank.deleteMany({ where: { userId: u } }); await resetUser(u); await flushTestKeys(`*${u}*`); }
  TESTER_IDS.delete(tester);
});

describe("starting a heist level", () => {
  it("refuses an unknown level", async () => {
    expect(await start(99)).toMatchObject({ ok: false, reason: "unknown_level" });
  });

  it("refuses a jailed player, and charges nothing", async () => {
    await give("thief_gloves");
    await testPrisma.user.update({ where: { discordId: id }, data: { isJailed: true, jailReleaseTime: new Date(Date.now() + 600_000) } });
    expect(await start()).toMatchObject({ ok: false, reason: "jailed" });
    expect((await gearStatus(id, "easy")).durability).toBe(100);
    expect((await checkCooldown(id, "crime")).active).toBe(false);
  });

  it("refuses without the difficulty's gear", async () => {
    await give("eclipse_mask");
    expect(await start(1)).toMatchObject({ ok: false, reason: "no_gear" });
    expect(await getLiveHeist(id)).toBeNull();
  });

  it("starts: claims the run, wears the gear, sets the cooldown", async () => {
    await give("thief_gloves");
    const r = await start(2);
    expect(r.ok).toBe(true);
    expect((await getLiveHeist(id))?.hostData).toMatchObject({ levelId: 2 });
    expect((await gearStatus(id, "easy")).durability).toBe(90);
    expect((await checkCooldown(id, "crime")).active).toBe(true);
  });

  it("refuses on cooldown, with when it ends", async () => {
    await give("thief_gloves", 2);
    await start();
    const { runKey } = await import("../../src/minigame/engine/runStore");
    await testRedisDel(runKey("crime", id));
    const r = await start();
    expect(r).toMatchObject({ ok: false, reason: "cooldown" });
    expect(r.ok === false && r.until instanceof Date).toBe(true);
  });

  it("refuses while a heist is already running", async () => {
    await give("thief_gloves", 2);
    await start();
    expect(await start()).toMatchObject({ ok: false, reason: expect.stringMatching(/running|cooldown/) });
  });

  it("two starts at once: one run, one wear, one cooldown", async () => {
    await give("thief_gloves", 2);
    const results = await Promise.all([start(), start()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await gearStatus(id, "easy")).durability).toBe(90);
  });

  it("gear gone between the check and the charge: no run, no cooldown", async () => {
    const row = await give("thief_gloves");
    const gear = await import("../../src/crime/heistGear");
    const spy = vi.spyOn(gear, "chargeWear").mockImplementationOnce(async () => {
      await testPrisma.inventory.delete({ where: { id: row.id } });
      return false;
    });
    expect(await start()).toMatchObject({ ok: false, reason: "no_gear" });
    spy.mockRestore();
    expect(await getLiveHeist(id)).toBeNull();
    expect((await checkCooldown(id, "crime")).active).toBe(false);
  });

  it("a tester on cooldown can still start", async () => {
    TESTER_IDS.add(tester);
    const item = await testPrisma.shopItem.findFirst({ where: { catalogKey: "thief_gloves" } });
    await testPrisma.inventory.create({ data: { userId: tester, shopItemId: item!.id, amount: 3 } });
    for (let i = 0; i < 2; i++) {
      const r = await startHeistLevel(tester, "T", "g1", 1);
      expect(r.ok).toBe(true);
      if (r.ok) { disarmBeat(r.run.runId); const { runKey } = await import("../../src/minigame/engine/runStore"); await testRedisDel(runKey("crime", tester)); }
    }
  });

  it("the gate: testers get the heist crime; players don't until it's live", () => {
    TESTER_IDS.add(tester);
    expect(hasHeistCrime(tester)).toBe(true);
    expect(hasHeistCrime(id)).toBe(false);
  });
});

describe("settling a heist level", () => {
  async function finished(outcome: HeistState["outcome"]) {
    await give("thief_gloves");
    const r = await start(1);
    if (!r.ok) throw new Error(r.reason);
    const run = { ...r.run, state: { ...(r.run.state as HeistState), outcome, moves: 99 } };
    return { run, result: heistGame.result(run.state as HeistState)! };
  }

  it("a win pays, even if the player was jailed and used their last glove mid-heist", async () => {
    const { run, result } = await finished("escaped");
    await testPrisma.user.update({ where: { discordId: id }, data: { isJailed: true, jailReleaseTime: new Date(Date.now() + 600_000) } });
    await testPrisma.inventory.deleteMany({ where: { userId: id } });
    const body = await crimeHost.settle(run, result, screen);
    expect(body).toMatch(/fenced it for \*\*.*\*\*/);
  });

  it("an empty escape pays and fines nothing", async () => {
    const { run, result } = await finished("escaped_empty");
    const before = (await testPrisma.wallet.findUnique({ where: { userId: id } }))!.balance;
    expect(await crimeHost.settle(run, result, screen)).toContain("without the gem");
    expect((await testPrisma.wallet.findUnique({ where: { userId: id } }))!.balance).toBe(before);
  });

  it("a catch fines", async () => {
    const { run, result } = await finished("caught");
    expect(await crimeHost.settle(run, result, screen)).toContain("You were fined");
  });

  it("the alarm fines with its own reason", async () => {
    const { run, result } = await finished("alarm");
    expect(await crimeHost.settle(run, result, screen)).toContain("alarm tripped");
  });
});

async function testRedisDel(key: string) {
  const { redisService } = await import("../../src/services/redisService");
  await redisService.getInstance().del(key);
}
