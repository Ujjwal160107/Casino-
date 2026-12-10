import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testRedis, flushTestKeys } from "../helpers";
import { startHeistRun, pressHeist, idleTickHeist } from "../../src/heist/heistRunService";
import { getCrimeRun } from "../../src/services/crimeRunService";
import { redisService } from "../../src/services/redisService";
import type { CrimeRun } from "../../src/services/crimeRunService";
import type { HeistState } from "../../src/heist/types";

const id = "heist-run-1";
const NOW = 5_000_000;
const keepGoing = () => 0.99;

async function put(run: CrimeRun, heist: Partial<HeistState>): Promise<CrimeRun> {
  const next = { ...run, heist: { ...run.heist!, ...heist } };
  await redisService.set(`crime_run:${id}`, next, 3600);
  return next;
}

beforeEach(() => flushTestKeys(`crime_*:${id}`));
afterAll(async () => {
  await flushTestKeys(`crime_*:${id}`);
  await testRedis().quit();
});

// Fortuna on the start column of warehouse_a, guards parked far away, so a
// step right is always legal and safe.
async function freshRun(): Promise<CrimeRun> {
  const run = await startHeistRun(id, "bait_warehouse_heist", "g1", undefined, keepGoing, NOW);
  return put(run, {
    roomId: "warehouse_a",
    fortuna: { x: 0, y: 2 },
    guards: [{ pos: { x: 5, y: 3 }, facing: "up", next: "up" }],
    gem: { x: 3, y: 3 },
  });
}

describe("heist run service", () => {
  it("startHeistRun stores a run with heist state and turn 0", async () => {
    const run = await startHeistRun(id, "bait_warehouse_heist", "g1", undefined, keepGoing, NOW);
    const stored = await getCrimeRun(id);
    expect(stored?.runId).toBe(run.runId);
    expect(stored?.crimeKey).toBe("bait_warehouse_heist");
    expect(stored?.heist?.turn).toBe(0);
    expect(stored?.heist?.outcome).toBe("playing");
  });

  it("pressHeist with a stale turn is invalid and changes nothing", async () => {
    const run = await freshRun();
    const r = await pressHeist(id, run.runId, 5, "right", keepGoing, NOW);
    expect(r.kind).toBe("invalid");
    expect((await getCrimeRun(id))?.heist).toEqual(run.heist);
  });

  it("two concurrent presses on the same turn: exactly one advanced, one invalid", async () => {
    const run = await freshRun();
    const results = await Promise.all([
      pressHeist(id, run.runId, 0, "right", keepGoing, NOW),
      pressHeist(id, run.runId, 0, "right", keepGoing, NOW),
    ]);
    expect(results.map((r) => r.kind).sort()).toEqual(["advanced", "invalid"]);
    expect((await getCrimeRun(id))?.heist?.turn).toBe(1);
  });

  it("a press still lands after idle steps moved the turn on, if no other press came first", async () => {
    const run = await freshRun();
    await idleTickHeist(id, run.runId, 0, keepGoing, NOW);
    await idleTickHeist(id, run.runId, 1, keepGoing, NOW);
    // The player pressed on the frame drawn at turn 0, before the idle frames arrived.
    const r = await pressHeist(id, run.runId, 0, "right", keepGoing, NOW);
    expect(r.kind).toBe("advanced");
    expect((await getCrimeRun(id))?.heist?.fortuna).toEqual({ x: 1, y: 2 });
  });

  it("a double click moves once: the second press of the same frame is invalid", async () => {
    const run = await freshRun();
    expect((await pressHeist(id, run.runId, 0, "right", keepGoing, NOW)).kind).toBe("advanced");
    expect((await pressHeist(id, run.runId, 0, "right", keepGoing, NOW)).kind).toBe("invalid");
    expect((await getCrimeRun(id))?.heist?.moves).toBe(1);
  });

  it("a press racing an idle tick on the same turn still lands", async () => {
    const run = await freshRun();
    const [press] = await Promise.all([
      pressHeist(id, run.runId, 0, "right", keepGoing, NOW),
      idleTickHeist(id, run.runId, 0, keepGoing, NOW),
    ]);
    expect(press.kind).toBe("advanced");
    expect((await getCrimeRun(id))?.heist?.moves).toBe(1);
  });

  it("an idle tick for an old turn is ignored", async () => {
    const run = await freshRun();
    await pressHeist(id, run.runId, 0, "right", keepGoing, NOW);
    expect((await idleTickHeist(id, run.runId, 0, keepGoing, NOW)).kind).toBe("invalid");
  });

  it("a blocked move returns noop and does not write", async () => {
    const run = await freshRun();
    const r = await pressHeist(id, run.runId, 0, "left", keepGoing, NOW);
    expect(r.kind).toBe("noop");
    expect((await getCrimeRun(id))?.heist).toEqual(run.heist);
  });

  it("an ending press deletes the run", async () => {
    const run = await put(await freshRun(), { fortuna: { x: 5, y: 2 }, guards: [{ pos: { x: 1, y: 1 }, facing: "up", next: "up" }] });
    const r = await pressHeist(id, run.runId, 0, "right", keepGoing, NOW);
    expect(r.kind).toBe("ended");
    if (r.kind === "ended") expect(r.run.heist?.outcome).toBe("escaped_empty");
    expect(await getCrimeRun(id)).toBeNull();
  });
});
