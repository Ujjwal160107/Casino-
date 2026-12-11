import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { testPrisma, testRedis, seedUser, resetUser, flushTestKeys } from "../helpers";
import { fakeButton } from "../life/harness";

vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: vi.fn(async () => undefined) }));

import { handleLifeInteraction } from "../../src/handlers/lifeInteractionHandler";
import { seedJobShop } from "../../src/services/shopService";
import { JOB_SHOP_CATALOG } from "../../src/utils/shopCatalog";
import { registerGame, getGame } from "../../src/minigame/engine/registry";
import { getEngineRun } from "../../src/minigame/engine/runStore";
import { disarmBeat } from "../../src/minigame/engine/beatClock";
import { pressGame } from "../../src/minigame/engine/runner";
import "../../src/minigame/workHost";
import type { GameModule } from "../../src/minigame/engine/types";

// A developer id: testers get every work game while none is live.
const id = "1288340046449086567";

// "win" ends the game won; `stale` marks it past its time limit.
type S = { done: boolean; stale: boolean };
const game: GameModule<S> = {
  id: "flow_test_game",
  pool: "general",
  beatMs: 60_000,
  create: () => ({ state: { done: false, stale: false }, variant: "v1" }),
  press: (s, a) => (a === "win" ? { ...s, done: true } : s),
  beat: (s) => s,
  view: () => ({ hint: "h", frame: { background: "missing_bg", cols: 1, rows: 1, cellPx: 8, tints: [], sprites: [], hud: "" }, rows: [[{ action: "win", label: "Win", emojiKey: "none" }]] }),
  result: (s) => (s.done ? { outcome: "win", headline: "Done", summary: "Nice work." } : null),
  expired: (s) => s.stale,
};
if (!getGame(game.id)) registerGame(game);

const screen = () => ({ ownerId: id, edit: vi.fn(async (_p: object) => undefined) });
const live = () => getEngineRun("work", id);
const user = () => testPrisma.user.findUnique({ where: { discordId: id }, include: { wallet: true } });
const logs = () => testPrisma.workLog.findMany({ where: { userId: id } });

async function startShift() {
  const b = fakeButton("work_shift", id);
  await handleLifeInteraction(b.interaction);
  return b;
}

beforeEach(async () => {
  await flushTestKeys(`*${id}*`);
  await testPrisma.workLog.deleteMany({ where: { userId: id } });
  await seedUser(id, { jobId: "srv_waiter", jobStress: 10, wallet: { create: { balance: 1_000 } } });
  await seedJobShop("g-life");
  const name = JOB_SHOP_CATALOG.find((i) => i.key === "service_uniform")!.name;
  const item = await testPrisma.shopItem.findFirst({ where: { name } });
  await testPrisma.inventory.create({ data: { userId: id, shopItemId: item!.id, amount: 1, meta: { durability: 100 } } });
  vi.spyOn(Math, "random").mockReturnValue(0.6); // no burnout, no work event
});
afterEach(async () => {
  const run = await live();
  if (run) disarmBeat(run.runId);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await flushTestKeys(`*${id}*`);
  await testPrisma.workLog.deleteMany({ where: { userId: id } });
  await resetUser(id);
  await testRedis().quit();
});

describe("work shifts as visual games", () => {
  it("a tester's shift starts a game and the cooldown", async () => {
    const b = await startShift();
    const run = await live();
    expect(run?.gameId).toBe(game.id);
    expect((await user())!.lastShift).not.toBeNull();
    expect(await logs()).toHaveLength(0);
    expect(b.shown()).toContain("game:work:");
  });

  it("winning the game pays the shift once", async () => {
    await startShift();
    const run = (await live())!;
    expect(await pressGame("work", screen(), run.runId, 0, "win")).toBe(true);
    expect(await pressGame("work", screen(), run.runId, 0, "win")).toBe(false);
    const done = await logs();
    expect(done).toHaveLength(1);
    expect(done[0].success).toBe(true);
    expect(done[0].shiftType).toBe(game.id);
    expect((await user())!.wallet!.balance).toBeGreaterThan(1_000);
    expect(await live()).toBeNull();
  });

  it("starting a shift while one is running resumes it", async () => {
    await startShift();
    const first = (await live())!;
    await startShift();
    expect((await live())!.runId).toBe(first.runId);
    expect(await logs()).toHaveLength(0);
  });

  it("a walked-away shift settles as failed, then a new one starts", async () => {
    await startShift();
    const first = (await live())!;
    disarmBeat(first.runId);
    await testRedis().set(`game_run:work:${id}`, JSON.stringify({ ...first, state: { done: false, stale: true } }), "EX", 3600);

    const b = await startShift();
    const done = await logs();
    expect(done).toHaveLength(1);
    expect(done[0].success).toBe(false);
    expect(b.shown()).toContain("Shift Abandoned");
    expect((await live())!.runId).not.toBe(first.runId);
  });

  it("two shifts started at once make one game", async () => {
    const [a, b] = await Promise.all([startShift(), startShift()]);
    const run = await live();
    expect(run).not.toBeNull();
    const games = [a.shown(), b.shown()].filter((s) => s.includes("game:work:"));
    expect(games.length).toBeGreaterThanOrEqual(1);
    expect(await logs()).toHaveLength(0);
  });
});
