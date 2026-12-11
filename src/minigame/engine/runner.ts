import { armBeat, disarmBeat } from "./beatClock";
import { getGame } from "./registry";
import { getEngineRun, pressEngineRun, stepEngineRun } from "./runStore";
import { buildEndPayload, buildGamePayload } from "./view";
import type { EngineRun, GameHost, GameModule, GameScreen, HostKind, StepResult } from "./types";

const HOSTS = new Map<HostKind, GameHost>();

export function registerHost(kind: HostKind, host: GameHost): void {
  HOSTS.set(kind, host);
}

function hostFor(kind: HostKind): GameHost {
  const host = HOSTS.get(kind);
  if (!host) throw new Error(`No minigame host registered for "${kind}".`);
  return host;
}

function gameFor(run: EngineRun): GameModule<unknown, unknown> {
  const game = getGame(run.gameId);
  if (!game) throw new Error(`Unknown minigame "${run.gameId}".`);
  return game;
}

// `attachments: []` drops the previous frame, so each edit shows only the new one.
const replaceFrame = (payload: object) => ({ ...payload, attachments: [] });

// One display lane per run: edits go out one at a time, in turn order. A beat
// and a press can both be uploading a frame; without the lane the older upload
// could finish last and paint over the newer move. A frame already overtaken by
// a newer queued one is skipped rather than shown late.
const lanes = new Map<string, { latest: number; tail: Promise<void> }>();
const FINAL = Number.MAX_SAFE_INTEGER;

function present(runId: string, turn: number, draw: () => Promise<void>): Promise<void> {
  const lane = lanes.get(runId) ?? { latest: -1, tail: Promise.resolve() };
  lanes.set(runId, lane);
  if (turn <= lane.latest) return lane.tail;
  lane.latest = turn;
  const job = lane.tail.then(() => (lane.latest === turn ? draw() : undefined));
  lane.tail = job.catch((err) => console.error("minigame: frame edit failed:", err));
  if (turn === FINAL) void lane.tail.then(() => lanes.delete(runId));
  return job;
}

/**
 * Draws the run and arms its beat. The beat is armed before the edit, so a
 * failed draw still leaves the game stepping (the next beat redraws). With
 * `previous`, the picture animates from that run to this one.
 */
export async function showGame(run: EngineRun, screen: GameScreen, previous?: EngineRun): Promise<void> {
  const game = gameFor(run);
  armBeat(run.runId, run.turn, game.beatMs, () => onBeat(run, screen));
  const before = previous ? game.view(previous.state).frame : undefined;
  await present(run.runId, run.turn, async () => {
    await screen.edit(replaceFrame(await buildGamePayload(hostFor(run.host).title(run), run, game.view(run.state), before)));
  });
}

/** Applies a button press. False when the press is stale, lost a race, or the run is gone. */
export async function pressGame(host: HostKind, screen: GameScreen, runId: string, turn: number, action: string): Promise<boolean> {
  const run = await getEngineRun(host, screen.ownerId);
  if (!run || run.runId !== runId) return false;
  const game = gameFor(run);
  const result = await pressEngineRun(host, screen.ownerId, runId, turn, (s) => game.press(s, action, Math.random, Date.now()));
  if (result.kind === "invalid") return false;
  await onStep(result, screen);
  return true;
}

async function onBeat(run: EngineRun, screen: GameScreen): Promise<void> {
  const game = gameFor(run);
  const result = await stepEngineRun(run.host, run.ownerId, run.runId, run.turn, (s) => game.beat(s, Math.random, Date.now()));
  // A beat that changed nothing keeps ticking against the same turn.
  if (result.kind === "noop") return armBeat(run.runId, run.turn, game.beatMs, () => onBeat(run, screen));
  await onStep(result, screen);
}

async function onStep(result: StepResult, screen: GameScreen): Promise<void> {
  if (result.kind === "advanced") return showGame(result.run, screen, result.previous);
  if (result.kind === "ended") return finishGame(result.run, screen);
}

/** Only the caller whose step deleted the run gets here, so settlement runs once. */
async function finishGame(run: EngineRun, screen: GameScreen): Promise<void> {
  disarmBeat(run.runId);
  const host = hostFor(run.host);
  const result = gameFor(run).result(run.state)!;
  let body: string;
  try {
    body = await host.settle(run, result, screen);
  } catch (err) {
    console.error("minigame: settle failed:", err);
    body = (err as Error).message;
  }
  await present(run.runId, FINAL, async () => {
    await screen.edit(replaceFrame(await buildEndPayload(host.title(run), result, body)));
  });
}
