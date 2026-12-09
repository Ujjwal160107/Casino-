import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

const resolved = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("../../src/services/crimeService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/services/crimeService")>();
  return { ...real, resolveCrimeSuccess: resolved.success, resolveCrimeFailure: resolved.failure };
});
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { handleHeistTest } from "../../src/commands/admin/heistTest";
import { handleCrimeInteraction } from "../../src/handlers/crimeInteractionHandler";
import { settleAbandonedCrimeRun } from "../../src/services/crimeService";
import { getCrimeRun } from "../../src/services/crimeRunService";
import { redisService } from "../../src/services/redisService";
import { BOT_DEVELOPER_IDS, isDeveloperOnlyCommand } from "../../src/utils/developerAccess";
import { disarmBeat as disarmIdleClock } from "../../src/minigame/engine/beatClock";
import { flushTestKeys } from "../helpers";
import { fakeButton as baseButton, said } from "../crimeFamily/fakeInteraction";
import { fakeMessage, replyText } from "../router/fakeMessage";
import type { CrimeRun } from "../../src/services/crimeRunService";
import type { HeistState } from "../../src/heist/types";

const dev = "heist-practice-dev";
const player = "heist-practice-player";

function fakeButton(customId: string, userId: string) {
  const i = baseButton(customId, { userId });
  i.guild = { id: "g1" };
  i.user.tag = "Practice#0001";
  return i;
}

async function run(args: string[], userId = dev) {
  const { message, reply } = fakeMessage(`!heisttest ${args.join(" ")}`, { authorId: userId, guildId: "g1" });
  await handleHeistTest(message, args);
  return reply;
}

async function put(r: CrimeRun, heist: Partial<HeistState>) {
  await redisService.set(`crime_run:${r.ownerId}`, { ...r, heist: { ...r.heist!, ...heist } }, 3600);
}

// warehouse_a, Fortuna one step from the exit, guard parked out of sight.
async function practiceNearExit(heist: Partial<HeistState>): Promise<CrimeRun> {
  await run(["warehouse_a"]);
  const r = (await getCrimeRun(dev))!;
  disarmIdleClock(r.runId);
  await put(r, { fortuna: { x: 5, y: 2 }, moves: 3, guards: [{ pos: { x: 1, y: 1 }, facing: "up", next: "up" }], gem: null, ...heist });
  return r;
}

beforeEach(async () => {
  BOT_DEVELOPER_IDS.add(dev);
  resolved.success.mockReset();
  resolved.failure.mockReset();
  for (const id of [dev, player]) await flushTestKeys(`crime_*:${id}`);
});
afterAll(async () => {
  BOT_DEVELOPER_IDS.delete(dev);
  for (const id of [dev, player]) await flushTestKeys(`crime_*:${id}`);
});

describe("!heisttest (developer practice heist)", () => {
  it("is a developer-only command under both spellings", () => {
    expect(isDeveloperOnlyCommand("heisttest")).toBe(true);
    expect(isDeveloperOnlyCommand("heist-test")).toBe(true);
  });

  it("starts a practice run in the named room and shows the map", async () => {
    const reply = await run(["vault_b"]);
    const r = await getCrimeRun(dev);
    expect(r?.practice).toBe(true);
    expect(r?.heist?.roomId).toBe("vault_b");
    expect(replyText(reply.mock.calls[0][0])).toContain(`crime:hz:${dev}:${r!.runId}:0:up`);
    disarmIdleClock(r!.runId);
  });

  it("a theme name picks one of that theme's rooms", async () => {
    await run(["estate"]);
    const r = await getCrimeRun(dev);
    expect(r?.heist?.roomId).toMatch(/^estate_[ab]$/);
    disarmIdleClock(r!.runId);
  });

  it("an unknown room lists the valid ones and starts nothing", async () => {
    const reply = await run(["moonbase"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("warehouse_a");
    expect(await getCrimeRun(dev)).toBeNull();
  });

  it("refuses a non-developer", async () => {
    const reply = await run(["vault_a"], player);
    expect(replyText(reply.mock.calls[0][0])).toContain("Developer Only");
    expect(await getCrimeRun(player)).toBeNull();
  });

  it("refuses while a real crime run is live", async () => {
    await redisService.set(`crime_run:${dev}`, { runId: "real", ownerId: dev, crimeKey: "bait_warehouse_heist", guildId: "g1", stageIndex: 0, stageStartedAt: Date.now() }, 3600);
    const reply = await run(["vault_a"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("crime in progress");
    expect((await getCrimeRun(dev))?.runId).toBe("real");
  });

  it("a practice escape with the gem pays nothing", async () => {
    const r = await practiceNearExit({ hasGem: true });
    const i = fakeButton(`crime:hz:${dev}:${r.runId}:0:right`, dev);
    await handleCrimeInteraction(i);
    expect(resolved.success).not.toHaveBeenCalled();
    expect(said(i)).toContain("Practice run");
    expect(await getCrimeRun(dev)).toBeNull();
  });

  it("a practice catch fines nothing", async () => {
    const r = await practiceNearExit({ warned: true, guards: [{ pos: { x: 4, y: 1 }, facing: "down", next: "down" }] });
    // Second chance already used; step left into the guard's cone at (4,2).
    const i = fakeButton(`crime:hz:${dev}:${r.runId}:0:left`, dev);
    await handleCrimeInteraction(i);
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(said(i)).toContain("Practice run");
  });

  it("an abandoned practice run past the alarm is cleared without a fine", async () => {
    const r = await practiceNearExit({ activeMs: 999_999 });
    expect(await settleAbandonedCrimeRun(dev, "Dev", "g1")).toBeNull();
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(await getCrimeRun(dev)).toBeNull();
    void r;
  });
});
