import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";

const resolved = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("../../src/services/crimeService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/services/crimeService")>();
  const fake = (success: boolean) => async () => ({
    success, crime: { name: "Bait Warehouse Heist", tier: "high" }, message: success ? "You got away." : "Fined.",
    appliedAmount: 1000, newBalance: 5000, jailed: false, heat: 1,
  });
  resolved.success.mockImplementation(fake(true));
  resolved.failure.mockImplementation(fake(false));
  return { ...real, resolveCrimeSuccess: resolved.success, resolveCrimeFailure: resolved.failure };
});
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { handleCrimeInteraction } from "../../src/handlers/crimeInteractionHandler";
import { handleCrime } from "../../src/commands/economy/crime";
import { handleGameInteraction } from "../../src/minigame/engine/router";
import { getCrimeRun } from "../../src/services/crimeRunService";
import { startHeistCrime } from "../../src/crime/crimeHost";
import { getEngineRun, runKey } from "../../src/minigame/engine/runStore";
import { gameCustomId } from "../../src/minigame/engine/buttons";
import { disarmBeat } from "../../src/minigame/engine/beatClock";
import { redisService } from "../../src/services/redisService";
import { TESTER_IDS } from "../../src/utils/developerAccess";
import { seedUser, resetUser, flushTestKeys } from "../helpers";
import { fakeButton as baseButton, said } from "../crimeFamily/fakeInteraction";
import { fakeMessage } from "../router/fakeMessage";
import type { EngineRun } from "../../src/minigame/engine/types";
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

const press = (run: EngineRun, action: string, userId = tester, turn = run.turn) =>
  fakeButton(gameCustomId("crime", run.ownerId, run.runId, turn, action), { userId });

async function session(owner: string) {
  await redisService.set(`crime_session:${owner}`, { sessionId: "s1", ownerId: owner, crimeKeys: [KEY], createdAt: Date.now() }, 600);
}

async function put(run: EngineRun, heist: Partial<HeistState>): Promise<EngineRun> {
  const next = { ...run, state: { ...(run.state as HeistState), ...heist } };
  await redisService.getInstance().set(runKey("crime", run.ownerId), JSON.stringify(next), "EX", 3600);
  return next;
}

// warehouse_a with Fortuna one step from the exit and a guard parked out of sight.
async function nearExit(heist: Partial<HeistState>): Promise<EngineRun> {
  const run = (await startHeistCrime(tester, "HeistTest", "g1", KEY))!;
  return put(run, {
    roomId: "warehouse_a", fortuna: { x: 5, y: 2 }, moves: 3, lastEventAt: Date.now(),
    guards: [{ pos: { x: 1, y: 1 }, facing: "up", next: "up" }], gem: null, ...heist,
  });
}

beforeEach(async () => {
  TESTER_IDS.add(tester);
  resolved.success.mockClear();
  resolved.failure.mockClear();
  for (const id of [tester, player]) {
    await flushTestKeys(`crime_*:${id}`);
    await flushTestKeys(`game_*:${id}*`);
    await flushTestKeys(`cooldown*${id}*`);
    await seedUser(id);
  }
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  TESTER_IDS.delete(tester);
  for (const id of [tester, player]) {
    await flushTestKeys(`crime_*:${id}`);
    await flushTestKeys(`game_*:${id}*`);
    await resetUser(id);
  }
});

describe("heist in the crime flow", () => {
  it("confirm on a heist crime for a tester starts an engine run and shows the map", async () => {
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const run = await getEngineRun("crime", tester);
    expect((run?.state as HeistState).outcome).toBe("playing");
    expect(await getCrimeRun(tester)).toBeNull();
    expect(said(i)).toContain(gameCustomId("crime", tester, run!.runId, 0, "up"));
    disarmBeat(run!.runId);
  });

  it("confirm for a non-tester while no heist crime is live starts the text stages", async () => {
    await session(player);
    const i = fakeButton(`crime:confirm:${player}:s1:${KEY}`, { userId: player });
    await handleCrimeInteraction(i);
    expect(await getEngineRun("crime", player)).toBeNull();
    expect(said(i)).toContain("crime:mg:");
  });

  it("confirm is refused while a heist is already running, and nothing new starts", async () => {
    const run = await nearExit({});
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    expect(said(i)).toContain("already running");
    expect((await getEngineRun("crime", tester))?.runId).toBe(run.runId);
    expect(await getCrimeRun(tester)).toBeNull();
  });

  it("a D-pad press by someone else is refused ephemerally and the run is unchanged", async () => {
    const run = await nearExit({});
    const i = press(run, "right", player);
    await handleGameInteraction(i);
    expect(i.ephemeral).toBe(true);
    expect((await getEngineRun("crime", tester))?.state).toEqual(run.state);
  });

  it("escape with the gem under par pays the speed bonus", async () => {
    const run = await nearExit({ hasGem: true });
    const i = press(run, "right");
    await handleGameInteraction(i);
    expect(resolved.success).toHaveBeenCalledTimes(1);
    expect(resolved.success.mock.calls[0][4]).toBe(1.25);
    expect(await getEngineRun("crime", tester)).toBeNull();
    expect(said(i)).toContain("Escaped");
    expect(said(i)).toContain("Speed bonus");
  });

  it("escaped_empty pays nothing and fines nothing", async () => {
    const run = await nearExit({ hasGem: false });
    const i = press(run, "right");
    await handleGameInteraction(i);
    expect(resolved.success).not.toHaveBeenCalled();
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(said(i)).toContain("without the gem");
  });

  it("being caught settles the crime as a failure", async () => {
    const run = await nearExit({ warned: true, guards: [{ pos: { x: 4, y: 1 }, facing: "down", next: "down" }] });
    // Second chance already used; step left into the guard's cone at (4,2).
    const i = press(run, "left");
    await handleGameInteraction(i);
    expect(resolved.failure).toHaveBeenCalledTimes(1);
    expect(said(i)).toContain("Caught");
  });

  it("opening crime with a paused heist re-shows the map instead of fining", async () => {
    const run = await nearExit({ activeMs: 30_000, lastEventAt: Date.now() - 60 * 60 * 1000 });
    const { message, reply } = fakeMessage("/crime", { authorId: tester, guildId: "g1" });
    reply.mockResolvedValue({ edit: vi.fn(async () => ({})) } as any);
    await handleCrime(message);
    expect(resolved.failure).not.toHaveBeenCalled();
    expect(JSON.stringify(reply.mock.calls[0][0])).toContain(gameCustomId("crime", tester, run.runId, run.turn, "up"));
    disarmBeat(run.runId);
  });

  it("opening crime with a heist past its alarm fines it exactly once", async () => {
    await nearExit({ activeMs: 179_000, lastEventAt: Date.now() - 5_000 });
    const a = fakeMessage("/crime", { authorId: tester, guildId: "g1" });
    const b = fakeMessage("/crime", { authorId: tester, guildId: "g1" });
    await Promise.all([handleCrime(a.message), handleCrime(b.message)]);
    expect(resolved.failure).toHaveBeenCalledTimes(1);
    expect(await getEngineRun("crime", tester)).toBeNull();
    expect(JSON.stringify([...a.reply.mock.calls, ...b.reply.mock.calls])).toContain("Alarm tripped");
  });

  it("the beat steps the guards and edits the message once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const before = (await getEngineRun("crime", tester))!;
    const edits = i.editReply.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(async () => expect((await getEngineRun("crime", tester))?.turn ?? -1).not.toBe(before.turn));
    expect(i.editReply.mock.calls.length).toBe(edits + 1);
    disarmBeat(before.runId);
  });

  it("opening crime while the run's beat is live points to the map instead of re-arming it", async () => {
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    await handleCrimeInteraction(i);
    const run = (await getEngineRun("crime", tester))!;
    const { message, reply } = fakeMessage("/crime", { authorId: tester, guildId: "g1" });
    await handleCrime(message);
    const text = JSON.stringify(reply.mock.calls[0][0]);
    expect(text).not.toContain("game:crime:");
    expect(text).toContain("already");
    disarmBeat(run.runId);
  });

  it("a failed first draw keeps the run playable and tells the player to resume", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await session(tester);
    const i = fakeButton(`crime:confirm:${tester}:s1:${KEY}`, { userId: tester });
    i.editReply.mockRejectedValueOnce(Object.assign(new Error("Discord 503"), { status: 503 }));
    await handleCrimeInteraction(i);
    const run = (await getEngineRun("crime", tester))!;
    expect((run.state as HeistState).outcome).toBe("playing");
    expect(said(i)).toContain("resume");
    // The beat still runs, so the next step redraws the map.
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(said(i)).toContain("game:crime:"));
    disarmBeat(run.runId);
  });
});
