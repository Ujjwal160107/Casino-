import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import { flushTestKeys } from "../../helpers";
import { fakeButton } from "../../crimeFamily/fakeInteraction";
import { registerGame, getGame } from "../../../src/minigame/engine/registry";
import { getEngineRun, startEngineRun } from "../../../src/minigame/engine/runStore";
import { disarmBeat, isBeatArmed } from "../../../src/minigame/engine/beatClock";
import { gameCustomId } from "../../../src/minigame/engine/buttons";
import { pressGame, registerHost, showGame } from "../../../src/minigame/engine/runner";
import { handleGameInteraction } from "../../../src/minigame/engine/router";
import type { EngineRun, GameHost, GameModule } from "../../../src/minigame/engine/types";

// Press "inc" or a beat each add 1; the game ends at 2. "wait" changes nothing.
type S = { n: number };
const BEAT_MS = 2000;
const game: GameModule<S> = {
  id: "test_runner",
  pool: null,
  beatMs: BEAT_MS,
  create: () => ({ state: { n: 0 }, variant: "v" }),
  press: (s, a) => (a === "inc" ? { n: s.n + 1 } : s),
  beat: (s) => ({ n: s.n + 1 }),
  view: () => ({ hint: "h", frame: { background: "missing_bg", cols: 1, rows: 1, cellPx: 8, tints: [], sprites: [], hud: "" }, rows: [[{ action: "inc", label: "Inc", emojiKey: "none" }]] }),
  result: (s) => (s.n >= 2 ? { outcome: "win", headline: "Done", summary: "done" } : null),
  expired: () => false,
};
if (!getGame(game.id)) registerGame(game);

const settle = vi.fn(async () => "settled body");
const host: GameHost = { title: () => "Test Game", settle };
registerHost("work", host);

const OWNER = "runner-owner";
const screen = () => ({ ownerId: OWNER, edit: vi.fn(async (_p: object) => undefined) });
const text = (s: ReturnType<typeof screen>, call = -1) => JSON.stringify((s.edit.mock.calls.at(call)![0] as any).components.map((c: any) => c.toJSON()));

async function start(): Promise<EngineRun> {
  return (await startEngineRun("work", OWNER, game.id, {}, undefined))!.run;
}

beforeEach(async () => {
  settle.mockClear();
  await flushTestKeys(`game_run:*:${OWNER}`);
});
afterEach(() => vi.useRealTimers());
afterAll(() => flushTestKeys(`game_run:*:${OWNER}`));

describe("runner", () => {
  it("showGame draws the screen and arms the beat", async () => {
    const run = await start();
    const s = screen();
    await showGame(run, s);
    expect(isBeatArmed(run.runId)).toBe(true);
    expect(text(s)).toContain(gameCustomId("work", OWNER, run.runId, 0, "inc"));
    expect((s.edit.mock.calls[0][0] as any).attachments).toEqual([]);
    disarmBeat(run.runId);
  });

  it("a press advances the run, redraws with the new turn and re-arms", async () => {
    const run = await start();
    const s = screen();
    expect(await pressGame("work", s, run.runId, 0, "inc")).toBe(true);
    expect((await getEngineRun("work", OWNER))?.turn).toBe(1);
    expect(text(s)).toContain(gameCustomId("work", OWNER, run.runId, 1, "inc"));
    expect(isBeatArmed(run.runId)).toBe(true);
    disarmBeat(run.runId);
  });

  it("a stale turn returns false and does not redraw", async () => {
    const run = await start();
    const s = screen();
    expect(await pressGame("work", s, run.runId, 3, "inc")).toBe(false);
    expect(s.edit).not.toHaveBeenCalled();
  });

  it("a press on a finished or missing run returns false", async () => {
    const s = screen();
    expect(await pressGame("work", s, "no-such-run", 0, "inc")).toBe(false);
  });

  it("a no-op press keeps the run and its turn", async () => {
    const run = await start();
    const s = screen();
    expect(await pressGame("work", s, run.runId, 0, "wait")).toBe(true);
    expect((await getEngineRun("work", OWNER))?.turn).toBe(0);
  });

  it("the beat steps the run on its own", async () => {
    vi.useFakeTimers();
    const run = await start();
    const s = screen();
    await showGame(run, s);
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    vi.useRealTimers();
    await vi.waitFor(() => expect(s.edit).toHaveBeenCalledTimes(2));
    expect((await getEngineRun("work", OWNER))?.turn).toBe(1);
    disarmBeat(run.runId);
  });

  it("ending the run settles once and shows the end card", async () => {
    const run = await start();
    const s = screen();
    await pressGame("work", s, run.runId, 0, "inc");
    await pressGame("work", s, run.runId, 1, "inc");
    expect(settle).toHaveBeenCalledTimes(1);
    expect(text(s)).toContain("Test Game: Done");
    expect(text(s)).toContain("settled body");
    expect(isBeatArmed(run.runId)).toBe(false);
    expect(await getEngineRun("work", OWNER)).toBeNull();
  });

  it("a press and the beat racing to end the run settle it exactly once", async () => {
    vi.useFakeTimers();
    const run = await start();
    const s = screen();
    await pressGame("work", s, run.runId, 0, "inc");          // turn 1, beat armed for turn 1
    await Promise.all([
      pressGame("work", s, run.runId, 1, "inc"),               // ends it
      vi.advanceTimersByTimeAsync(BEAT_MS),                    // the armed beat would end it too
    ]);
    // Let the beat's Redis round-trips finish before counting.
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 300));
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("a settle failure becomes the end card's text", async () => {
    settle.mockRejectedValueOnce(new Error("Payout failed, try again."));
    const run = await start();
    const s = screen();
    await pressGame("work", s, run.runId, 0, "inc");
    await pressGame("work", s, run.runId, 1, "inc");
    expect(text(s)).toContain("Payout failed, try again.");
  });
});

describe("game: router", () => {
  it("refuses another player's press, ephemerally, and leaves the run alone", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 0, "inc"), { userId: "someone-else" });
    await handleGameInteraction(i);
    expect(i.ephemeral).toBe(true);
    expect(JSON.stringify(i.reply.mock.calls)).toContain("This game is not yours.");
    expect((await getEngineRun("work", OWNER))?.turn).toBe(0);
  });

  it("tells the owner when a press is stale", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 7, "inc"), { userId: OWNER });
    await handleGameInteraction(i);
    expect(JSON.stringify(i.reply.mock.calls)).toContain("That move is no longer valid.");
  });

  it("applies the owner's press", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 0, "inc"), { userId: OWNER });
    await handleGameInteraction(i);
    expect((await getEngineRun("work", OWNER))?.turn).toBe(1);
    expect(i.update).toHaveBeenCalled();
    disarmBeat(run.runId);
  });
});

describe("game: one call per press", () => {
  it("the bot never acks a game button early in index", async () => {
    const { resolveEarlyAckStrategy } = await import("../../../src/utils/interactionHelpers");
    const id = gameCustomId("crime", OWNER, "r", 0, "up");
    expect(resolveEarlyAckStrategy(fakeButton(id, { userId: OWNER }), id)).toBe("skip");
  });

  it("a press is answered with the new frame in one call", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 0, "inc"), { userId: OWNER });
    await handleGameInteraction(i);
    expect(i.order[0]).toBe("update");
    expect(i.deferUpdate).not.toHaveBeenCalled();
    expect(JSON.stringify(i.update.mock.calls)).toContain(gameCustomId("work", OWNER, run.runId, 1, "inc"));
    disarmBeat(run.runId);
  });

  it("a press that changes nothing is still acknowledged", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 0, "wait"), { userId: OWNER });
    await handleGameInteraction(i);
    expect(i.deferUpdate).toHaveBeenCalledTimes(1);
  });

  it("a stale press is refused ephemerally, as the first and only response", async () => {
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 9, "inc"), { userId: OWNER });
    await handleGameInteraction(i);
    expect(i.order).toEqual(["reply"]);
    expect(i.ephemeral).toBe(true);
  });

  it("a slow press is acknowledged before Discord's deadline, then edited", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = await start();
    const i = fakeButton(gameCustomId("work", OWNER, run.runId, 0, "inc"), { userId: OWNER });
    const { redisService } = await import("../../../src/services/redisService");
    const client = redisService.getInstance();
    const realGet = client.get.bind(client);
    const spy = vi.spyOn(client, "get").mockImplementationOnce(async (k: any) => {
      await new Promise((r) => setTimeout(r, 2_600));
      return realGet(k);
    });
    const done = handleGameInteraction(i);
    await vi.advanceTimersByTimeAsync(2_700);
    await done;
    spy.mockRestore();
    expect(i.order[0]).toBe("deferUpdate");
    expect(i.update).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalled();
    disarmBeat(run.runId);
  });
});
