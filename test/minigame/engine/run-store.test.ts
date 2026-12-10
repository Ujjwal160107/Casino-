import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { flushTestKeys } from "../../helpers";
import { redisService } from "../../../src/services/redisService";
import type { GameModule } from "../../../src/minigame/engine/types";
import { registerGame, getGame, gamesInPool } from "../../../src/minigame/engine/registry";
import { runKey, getEngineRun, startEngineRun, stepEngineRun, pressEngineRun } from "../../../src/minigame/engine/runStore";

type Counter = { n: number };
const counter: GameModule<Counter> = {
  id: "test_counter",
  pool: "general",
  beatMs: 2000,
  create: () => ({ state: { n: 0 }, variant: "v" }),
  press: (s, a) => (a === "inc" ? { n: s.n + 1 } : s),
  beat: (s) => s,
  view: () => ({ hint: "t", frame: { background: "x", cols: 1, rows: 1, cellPx: 8, tints: [], sprites: [], hud: "" }, rows: [] }),
  result: (s) => (s.n >= 3 ? { outcome: "win", headline: "Done", summary: "done" } : null),
  expired: () => false,
};

const OWNER = "rs-owner";
const inc = (s: Counter) => counter.press(s, "inc", Math.random, 0);

beforeEach(() => flushTestKeys(`game_run:*:${OWNER}`));
afterAll(() => flushTestKeys(`game_run:*:${OWNER}`));

describe("game registry", () => {
  it("registers once, finds by id and by pool", () => {
    if (!getGame("test_counter")) registerGame(counter);
    expect(getGame("test_counter")).toBe(counter);
    expect(gamesInPool("general")).toContain(counter);
    expect(() => registerGame(counter)).toThrow();
  });
});

describe("engine run store", () => {
  it("starts a run under game_run:<host>:<owner>", async () => {
    const { run, variant } = (await startEngineRun("work", OWNER, "test_counter", { a: 1 }, undefined))!;
    expect(variant).toBe("v");
    expect(runKey("work", OWNER)).toBe(`game_run:work:${OWNER}`);
    expect((await getEngineRun("work", OWNER))?.runId).toBe(run.runId);
    expect(run.turn).toBe(0);
  });

  it("refuses a second start while a run is live and leaves the first untouched", async () => {
    const first = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    const [a, b] = await Promise.all([
      startEngineRun("work", OWNER, "test_counter", {}, undefined),
      startEngineRun("work", OWNER, "test_counter", {}, undefined),
    ]);
    expect(a).toBeNull();
    expect(b).toBeNull();
    expect((await getEngineRun("work", OWNER))?.runId).toBe(first.run.runId);
  });

  it("lets exactly one of two racing starts win", async () => {
    const [a, b] = await Promise.all([
      startEngineRun("work", OWNER, "test_counter", {}, undefined),
      startEngineRun("work", OWNER, "test_counter", {}, undefined),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it("rejects a stale turn and treats an unchanged state as noop", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    expect((await stepEngineRun("work", OWNER, run.runId, 5, inc)).kind).toBe("invalid");
    expect((await stepEngineRun("work", OWNER, run.runId, 0, (s) => s)).kind).toBe("noop");
    const r = await stepEngineRun("work", OWNER, run.runId, 0, inc);
    expect(r.kind).toBe("advanced");
    expect(r.kind !== "invalid" && r.run.turn).toBe(1);
  });

  it("deletes the run when it ends", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    for (let t = 0; t < 2; t++) await stepEngineRun("work", OWNER, run.runId, t, inc);
    expect((await stepEngineRun("work", OWNER, run.runId, 2, inc)).kind).toBe("ended");
    expect(await redisService.getInstance().get(runKey("work", OWNER))).toBeNull();
  });

  it("lets exactly one of two racing steps advance", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    const [a, b] = await Promise.all([
      stepEngineRun("work", OWNER, run.runId, 0, inc),
      stepEngineRun("work", OWNER, run.runId, 0, inc),
    ]);
    expect([a.kind, b.kind].sort()).toEqual(["advanced", "invalid"]);
  });

  it("a press still lands after beats moved the turn on, if no other press came first", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    await stepEngineRun("work", OWNER, run.runId, 0, (s) => ({ n: s.n }));      // noop: no write
    await stepEngineRun("work", OWNER, run.runId, 0, (s) => ({ n: s.n + 0.5 })); // a beat: turn 1
    const r = await pressEngineRun("work", OWNER, run.runId, 0, inc);           // pressed on turn 0's frame
    expect(r.kind).toBe("advanced");
    expect((await getEngineRun("work", OWNER))?.turn).toBe(2);
  });

  it("a double click moves once: the second press of the same frame is invalid", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    expect((await pressEngineRun("work", OWNER, run.runId, 0, inc)).kind).toBe("advanced");
    expect((await pressEngineRun("work", OWNER, run.runId, 0, inc)).kind).toBe("invalid");
    expect(((await getEngineRun("work", OWNER))?.state as Counter).n).toBe(1);
  });

  it("a press racing a beat on the same turn still lands", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    const [press] = await Promise.all([
      pressEngineRun("work", OWNER, run.runId, 0, inc),
      stepEngineRun("work", OWNER, run.runId, 0, (s) => ({ n: s.n + 0.5 })),
    ]);
    expect(press.kind).toBe("advanced");
    expect(((await getEngineRun("work", OWNER))?.state as Counter).n).toBeGreaterThanOrEqual(1);
  });

  it("a press from a frame newer than the run is invalid", async () => {
    const { run } = (await startEngineRun("work", OWNER, "test_counter", {}, undefined))!;
    expect((await pressEngineRun("work", OWNER, run.runId, 3, inc)).kind).toBe("invalid");
  });
});
