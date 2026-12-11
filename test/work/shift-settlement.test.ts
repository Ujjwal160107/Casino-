import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { testPrisma, testRedis, seedUser, resetUser, flushTestKeys } from "../helpers";
import { settleWorkShift, type ShiftSnapshot } from "../../src/services/workShiftSettlement";
import { getSectorReputation } from "../../src/services/jobReputationService";

const id = "shift-settle-1";
const snap = (): ShiftSnapshot => ({
  userId: id, username: "u", avatarUrl: "", guildId: "g-life", jobId: "srv_waiter",
  payMult: 0, gearInvRowId: null, gearCatalogName: "", lastShiftMs: 0, cooldownMs: 3_600_000,
  startedAt: Date.now(), shiftType: "test",
});
const user = () => testPrisma.user.findUnique({ where: { discordId: id }, include: { wallet: true } });

beforeEach(async () => {
  await flushTestKeys(`*${id}*`);
  await testPrisma.workLog.deleteMany({ where: { userId: id } });
  await resetUser(id);
  await testPrisma.jobReputation.deleteMany({ where: { userId: id } });
  await seedUser(id, { jobId: "srv_waiter", jobStress: 20, jobStreak: 3, jobFailStreak: 2, shiftsWorked: 4, wallet: { create: { balance: 1_000 } } });
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await flushTestKeys(`*${id}*`);
  await testPrisma.workLog.deleteMany({ where: { userId: id } });
  await resetUser(id);
  await testRedis().quit();
});

describe("settleWorkShift", () => {
  it("win pays, counts the shift, resets the fail streak and grants reputation", async () => {
    const s = await settleWorkShift(snap(), "win");
    const u = await user();
    expect(s.outcome).toBe("win");
    expect(u!.wallet!.balance).toBeGreaterThan(1_000);
    expect(u!.shiftsWorked).toBe(5);
    expect(u!.jobFailStreak).toBe(0);
    expect(u!.jobStress).toBe(25);
    expect((await getSectorReputation(id, "service")).rep).toBe(5);
  });

  it("partial pays half the win amount and nothing else counts", async () => {
    await settleWorkShift(snap(), "win");
    const full = (await testPrisma.workLog.findFirst({ where: { userId: id } }))!.earnings;
    vi.restoreAllMocks();
    await testPrisma.workLog.deleteMany({ where: { userId: id } });
    await resetUser(id);
    await flushTestKeys(`*${id}*`);
    await testPrisma.jobReputation.deleteMany({ where: { userId: id } });
    await seedUser(id, { jobId: "srv_waiter", jobStress: 20, jobStreak: 3, jobFailStreak: 2, shiftsWorked: 4, wallet: { create: { balance: 1_000 } } });
    const repBefore = (await getSectorReputation(id, "service")).rep;
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    const s = await settleWorkShift(snap(), "partial");
    const u = await user();
    const half = (await testPrisma.workLog.findFirst({ where: { userId: id } }))!.earnings;
    expect(full).toBeGreaterThan(0);
    expect(half).toBe(Math.floor(full / 2));
    expect(u!.wallet!.balance).toBeGreaterThan(1_000);
    expect(u!.shiftsWorked).toBe(4);
    expect(u!.jobStreak).toBe(3);
    expect(u!.jobFailStreak).toBe(2);
    expect(u!.jobStress).toBe(25);
    expect((await getSectorReputation(id, "service")).rep).toBe(repBefore);
    expect(s.promotion).toBeNull();
  });

  it("partial uses the shift's buffs but leaves the pager and rep buffs alone", async () => {
    await testRedis().set(`lucky_tie:${id}`, JSON.stringify({ active: true }), "EX", 60);
    await testRedis().set(`emergency_pager:${id}`, JSON.stringify({ active: true }), "EX", 60);
    await testRedis().set(`focus_headphones:${id}`, JSON.stringify({ shiftsLeft: 3, repMult: 2 }), "EX", 60);
    const s = await settleWorkShift(snap(), "partial");
    expect(s.body).toContain("Lucky Tie");
    expect(await testRedis().get(`emergency_pager:${id}`)).not.toBeNull();
    expect(JSON.parse((await testRedis().get(`focus_headphones:${id}`))!).shiftsLeft).toBe(3);
  });

  it("a partial logs the pay without quest credit", async () => {
    await settleWorkShift(snap(), "partial");
    const log = await testPrisma.workLog.findFirst({ where: { userId: id } });
    expect(log!.success).toBe(false);
    expect(log!.earnings).toBeGreaterThan(0);
  });

  it("fail adds stress and no pay; the Emergency Pager turns it into a win once", async () => {
    const f = await settleWorkShift(snap(), "fail", "**Correct Answer:** A");
    expect(f.outcome).toBe("fail");
    expect(f.body).toContain("Correct Answer");
    expect((await user())!.jobStress).toBe(30);
    expect((await user())!.wallet!.balance).toBe(1_000);

    await testRedis().set(`emergency_pager:${id}`, JSON.stringify({ active: true }), "EX", 60);
    const paged = await settleWorkShift(snap(), "fail");
    expect(paged.outcome).toBe("win");
    expect(await testRedis().get(`emergency_pager:${id}`)).toBeNull();
  });
});
