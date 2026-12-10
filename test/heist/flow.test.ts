import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";

const resolved = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("../../src/services/crimeService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/services/crimeService")>();
  const fake = (success: boolean) => async () => ({
    success, crime: { name: "Bait Warehouse Heist" }, message: success ? "You got away." : "Fined.",
    appliedAmount: 1000, newBalance: 5000, jailed: false, heat: 1,
  });
  resolved.success.mockImplementation(fake(true));
  resolved.failure.mockImplementation(fake(false));
  return { ...real, resolveCrimeSuccess: resolved.success, resolveCrimeFailure: resolved.failure };
});
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { handleCrimeInteraction } from "../../src/handlers/crimeInteractionHandler";
import { handleCrime } from "../../src/commands/economy/crime";
import { getCrimeRun } from "../../src/services/crimeRunService";
import { redisService } from "../../src/services/redisService";
import { TESTER_IDS } from "../../src/utils/developerAccess";
import { startHeistRun } from "../../src/heist/heistRunService";
import { disarmIdleClock } from "../../src/heist/heistIdleClock";
import { seedUser, resetUser, flushTestKeys } from "../helpers";
import { fakeButton as baseButton, said } from "../crimeFamily/fakeInteraction";
import { fakeMessage } from "../router/fakeMessage";
import type { CrimeRun } from "../../src/services/crimeRunService";
import type { HeistState } from "../../src/heist/types";

const tester = "heist-flow-tester";
const player = "heist-flow-player";
const KEY = "bait_warehouse_heist";

// The crime handler reads interaction.guild, which the shared fake leaves unset.
function fakeButton(customId: string, opts: { userId: string }) {
  const i = baseButton(customId, opts);
  i.guild = { id: "g1" };
  i.user.tag = "HeistTest#0001";
  return i;
}

async function session(owner: string) {
  await redisService.set(`crime_session:${owner}`, { sessionId: "s1", ownerId: owner, crimeKeys: [KEY], createdAt: Date.now() }, 600);
}

async function put(run: CrimeRun, heist: Partial<HeistState>): Promise<CrimeRun> {
  const next = { ...run, heist: { ...run.heist!, ...heist } };
  await redisService.set(`crime_run:${run.ownerId}`, next, 3600);
  return next;
}

// warehouse_a with Fortuna one step from the exit and a guard parked out of sight.
async function nearExit(heist: Partial<HeistState>): Promise<CrimeRun> {
  const run = await startHeistRun(tester, KEY, "g1");
  return put(run, {
    roomId: "warehouse_a", fortuna: { x: 5, y: 2 }, moves: 3,
    guards: [{ pos: { x: 1, y: 1 }, facing: "up", next: "up" }], gem: null, ...heist,
  });
}

beforeEach(async () => {
  TESTER_IDS.add(tester);
  resolved.success.mockClear();
  resolved.failure.mockClear();
  for (const id of [tester, player]) {
    await flushTestKeys(`crime_*:${id}`);
    await flushTestKeys(`cooldown*${id}*`);
    await seedUser(id);
  }
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  TESTER_IDS.delete(tester);
  for (const id of [tester, player]) {
    await flushTestKeys(`crime_*:${id}`);
    await resetUser(id);
  }
});

describe("heist in the crime flow", () => {
  it("confirm on a heist crime for a tester starts a heist run and shows the map", async () => {
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const run = await getCrimeRun(tester);
    expect(run?.heist?.outcome).toBe("playing");
    expect(said(i)).toContain(`crime:hz:${tester}:${run!.runId}:0:up`);
    disarmIdleClock(run!.runId);
  });

  it("confirm for a non-tester while no heist crime is live starts the text stages", async () => {
    await session(player);
    const i = fakeButton(`crime:confirm:${player}:s1:${KEY}`, { userId: player });
    await handleCrimeInteraction(i);
    const run = await getCrimeRun(player);
    expect(run?.heist).toBeUndefined();
    expect(said(i)).toContain("crime:mg:");
  });

  it("a D-pad press by someone else is refused ephemerally and the run is unchanged", async () => {
    const run = await nearExit({});
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:right`, { userId: player });
    await handleCrimeInteraction(i);
    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.ephemeral).toBe(true);
    expect((await getCrimeRun(tester))?.heist).toEqual(run.heist);
  });

  it("a move is answered with the new frame in one call: no separate acknowledgement", async () => {
    const run = await nearExit({ fortuna: { x: 1, y: 2 } });
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:down`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(i.order[0]).toBe("update");
    expect(i.deferUpdate).not.toHaveBeenCalled();
    expect(JSON.stringify(i.update.mock.calls)).toContain(`crime:hz:${tester}:${run.runId}:1:up`);
    disarmIdleClock(run.runId);
  });

  it("the bot never acks a heist move early in index", async () => {
    const { resolveEarlyAckStrategy } = await import("../../src/utils/interactionHelpers");
    const id = `crime:hz:${tester}:r:0:up`;
    expect(resolveEarlyAckStrategy(fakeButton(id, { userId: tester }), id)).toBe("skip");
  });

  it("a blocked move (into a wall) is still acknowledged, so Discord shows no error", async () => {
    const run = await nearExit({ fortuna: { x: 1, y: 1 } });
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:up`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(i.deferUpdate).toHaveBeenCalledTimes(1);
  });

  it("a stale move is refused ephemerally, as the first and only response", async () => {
    const run = await nearExit({});
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:9:right`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(i.order).toEqual(["reply"]);
    expect(i.ephemeral).toBe(true);
    expect(said(i)).toContain("no longer valid");
  });

  it("a slow move is acknowledged before Discord's 3 s deadline, then edited", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = await nearExit({ fortuna: { x: 1, y: 2 } });
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:down`, { userId: tester });
    const { redisService: redis } = await import("../../src/services/redisService");
    const realGet = redis.getInstance().get.bind(redis.getInstance());
    const spy = vi.spyOn(redis.getInstance(), "get").mockImplementationOnce(async (k: any) => {
      await new Promise((r) => setTimeout(r, 2_600));
      return realGet(k);
    });
    const done = handleCrimeInteraction(i);
    await vi.advanceTimersByTimeAsync(2_700);
    await done;
    spy.mockRestore();
    expect(i.order[0]).toBe("deferUpdate");
    expect(i.update).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalled();
    disarmIdleClock(run.runId);
  });

  it("escape with the gem under par pays the speed bonus", async () => {
    const run = await nearExit({ hasGem: true });
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:right`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(resolved.success).toHaveBeenCalledTimes(1);
    expect(resolved.success.mock.calls[0][4]).toBe(1.25);
    expect(await getCrimeRun(tester)).toBeNull();
    expect(said(i)).toContain("Escaped");
  });

  it("escaped_empty pays nothing and fines nothing", async () => {
    const run = await nearExit({ hasGem: false });
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:right`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(resolved.success).not.toHaveBeenCalled();
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(said(i)).toContain("without the gem");
  });

  it("being caught settles the crime as a failure", async () => {
    const run = await nearExit({ warned: true, guards: [{ pos: { x: 4, y: 1 }, facing: "down", next: "down" }] });
    // Second chance already used; step left into the guard's cone at (4,2).
    const i = fakeButton(`crime:hz:${tester}:${run.runId}:0:left`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(resolved.failure).toHaveBeenCalledTimes(1);
    expect(said(i)).toContain("Caught");
  });

  it("opening crime with a paused heist run re-shows the map instead of fining", async () => {
    const run = await nearExit({ activeMs: 30_000, lastEventAt: Date.now() - 60 * 60 * 1000 });
    const { message, reply } = fakeMessage("!crime", { authorId: tester, guildId: "g1" });
    reply.mockResolvedValue({ edit: vi.fn(async () => ({})) } as any);
    await handleCrime(message);
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(JSON.stringify(reply.mock.calls[0][0])).toContain(`crime:hz:${tester}:${run.runId}:0:up`);
    disarmIdleClock(run.runId);
  });

  it("the idle clock steps the guards and edits the message once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const before = (await getCrimeRun(tester))!;
    const edits = i.editReply.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(async () => expect((await getCrimeRun(tester))?.heist?.turn ?? -1).not.toBe(before.heist!.turn));
    expect(i.editReply.mock.calls.length).toBe(edits + 1);
    disarmIdleClock(before.runId);
  });

  it("opening crime while the run's clock is live points to the map instead of re-arming it", async () => {
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const run = (await getCrimeRun(tester))!;
    const { message, reply } = fakeMessage("!crime", { authorId: tester, guildId: "g1" });
    await handleCrime(message);
    const text = JSON.stringify(reply.mock.calls[0][0]);
    expect(text).not.toContain("crime:hz:");
    expect(text).toContain("already");
    disarmIdleClock(run.runId);
  });

  it("a failed first draw keeps the run playable and tells the player to resume", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    i.editReply.mockRejectedValueOnce(Object.assign(new Error("Discord 503"), { status: 503 }));
    await handleCrimeInteraction(i);
    const run = (await getCrimeRun(tester))!;
    expect(run.heist?.outcome).toBe("playing");
    expect(said(i)).not.toContain("Crime Failed");
    expect(said(i)).toContain("resume");
    // The idle clock still runs, so the next step redraws the map.
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(said(i)).toContain("crime:hz:"));
    disarmIdleClock(run.runId);
  });
});
