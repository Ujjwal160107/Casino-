import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

const resolved = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("../../src/services/crimeService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/services/crimeService")>();
  return { ...real, resolveCrimeSuccess: resolved.success, resolveCrimeFailure: resolved.failure };
});
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { handleHeistTest } from "../../src/commands/admin/heistTest";
import { handleGameInteraction } from "../../src/minigame/engine/router";
import { getCrimeRun } from "../../src/services/crimeRunService";
import { getLiveHeist, settleExpiredHeist } from "../../src/crime/crimeHost";
import { gameCustomId } from "../../src/minigame/engine/buttons";
import { runKey } from "../../src/minigame/engine/runStore";
import { redisService } from "../../src/services/redisService";
import { BOT_DEVELOPER_IDS, isDeveloperOnlyCommand } from "../../src/utils/developerAccess";
import { disarmBeat as disarmIdleClock } from "../../src/minigame/engine/beatClock";
import { flushTestKeys } from "../helpers";
import { fakeButton as baseButton, said } from "../crimeFamily/fakeInteraction";
import { fakeMessage, replyText } from "../router/fakeMessage";
import type { EngineRun } from "../../src/minigame/engine/types";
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

async function put(r: EngineRun, heist: Partial<HeistState>) {
  const next = { ...r, state: { ...(r.state as HeistState), ...heist } };
  await redisService.getInstance().set(runKey("crime", r.ownerId), JSON.stringify(next), "EX", 3600);
}

const press = (r: EngineRun, action: string) => fakeButton(gameCustomId("crime", dev, r.runId, r.turn, action), dev);

// warehouse_a, Fortuna one step from the exit, guard parked out of sight.
async function practiceNearExit(heist: Partial<HeistState>): Promise<EngineRun> {
  await run(["warehouse_a"]);
  const r = (await getLiveHeist(dev))!;
  disarmIdleClock(r.runId);
  await put(r, { fortuna: { x: 5, y: 2 }, moves: 3, lastEventAt: Date.now(), guards: [{ pos: { x: 1, y: 1 }, facing: "up", next: "up" }], gem: null, ...heist });
  return r;
}

beforeEach(async () => {
  BOT_DEVELOPER_IDS.add(dev);
  resolved.success.mockReset();
  resolved.failure.mockReset();
  for (const id of [dev, player]) { await flushTestKeys(`crime_*:${id}`); await flushTestKeys(`game_*:${id}*`); }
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
    const r = await getLiveHeist(dev);
    expect(r?.hostData.practice).toBe(true);
    expect((r?.state as HeistState).roomId).toBe("vault_b");
    expect(replyText(reply.mock.calls[0][0])).toContain(gameCustomId("crime", dev, r!.runId, 0, "up"));
    disarmIdleClock(r!.runId);
  });

  it("a level number picks one of that level's rooms", async () => {
    await run(["9"]);
    const r = await getLiveHeist(dev);
    expect((r?.state as HeistState).roomId).toMatch(/^train_[ab]$/);
    expect(r?.hostData).toMatchObject({ levelId: 9, practice: true });
    disarmIdleClock(r!.runId);
  });

  it("a level and a room plays that room", async () => {
    await run(["8", "vault_b"]);
    expect(((await getLiveHeist(dev))?.state as HeistState).roomId).toBe("vault_b");
    disarmIdleClock((await getLiveHeist(dev))!.runId);
  });

  it("a room from another level is refused", async () => {
    const reply = await run(["4", "vault_b"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("not part of");
    expect(await getLiveHeist(dev)).toBeNull();
  });

  it("a theme name picks one of that theme's rooms", async () => {
    await run(["estate"]);
    const r = await getLiveHeist(dev);
    expect((r?.state as HeistState).roomId).toMatch(/^estate_[ab]$/);
    disarmIdleClock(r!.runId);
  });

  it("an unknown room lists the valid ones and starts nothing", async () => {
    const reply = await run(["moonbase"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("warehouse_a");
    expect(await getLiveHeist(dev)).toBeNull();
  });

  it("refuses a non-developer", async () => {
    const reply = await run(["vault_a"], player);
    expect(replyText(reply.mock.calls[0][0])).toContain("Developer Only");
    expect(await getLiveHeist(player)).toBeNull();
  });

  it("replaces a leftover practice run with a fresh one", async () => {
    await run(["warehouse_a"]);
    const first = (await getLiveHeist(dev))!;
    await run(["vault_a"]);
    const second = (await getLiveHeist(dev))!;
    expect(second.runId).not.toBe(first.runId);
    expect((second.state as HeistState).roomId).toBe("vault_a");
    disarmIdleClock(first.runId);
    disarmIdleClock(second.runId);
  });

  it("refuses while a real heist is running", async () => {
    const { startHeistCrime } = await import("../../src/crime/crimeHost");
    const real = (await startHeistCrime(dev, "Dev", "g1", "bait_warehouse_heist"))!;
    const reply = await run(["vault_a"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("crime in progress");
    expect((await getLiveHeist(dev))?.runId).toBe(real.runId);
  });

  it("refuses while a real crime run is live", async () => {
    await redisService.set(`crime_run:${dev}`, { runId: "real", ownerId: dev, crimeKey: "bait_warehouse_heist", guildId: "g1", stageIndex: 0, stageStartedAt: Date.now() }, 3600);
    const reply = await run(["vault_a"]);
    expect(replyText(reply.mock.calls[0][0])).toContain("crime in progress");
    expect((await getCrimeRun(dev))?.runId).toBe("real");
  });

  it("a practice escape with the gem pays nothing", async () => {
    const r = await practiceNearExit({ hasGem: true });
    const i = press(r, "right");
    await handleGameInteraction(i);
    expect(resolved.success).not.toHaveBeenCalled();
    expect(said(i)).toContain("Practice run");
    expect(await getLiveHeist(dev)).toBeNull();
  });

  it("a practice catch fines nothing", async () => {
    const r = await practiceNearExit({ warned: true, guards: [{ pos: { x: 4, y: 1 }, facing: "down", next: "down" }] });
    // Second chance already used; step left into the guard's cone at (4,2).
    const i = press(r, "left");
    await handleGameInteraction(i);
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(said(i)).toContain("Practice run");
  });

  it("an abandoned practice run past the alarm is cleared without a fine", async () => {
    await practiceNearExit({ activeMs: 999_999 });
    const card = await settleExpiredHeist(dev, { ownerId: dev, edit: async () => undefined });
    expect(JSON.stringify(card?.components.map((c) => c.toJSON()))).toContain("Practice run");
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(await getLiveHeist(dev)).toBeNull();
  });
});
