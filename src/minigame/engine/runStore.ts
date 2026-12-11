import { randomBytes } from "crypto";
import { redisService } from "../../services/redisService";
import { casSwap } from "../../utils/redisCas";
import { getGame } from "./registry";
import type { EngineRun, HostKind, Rng, StepResult } from "./types";

const RUN_TTL_SECONDS = 4 * 60 * 60;

export const runKey = (host: HostKind, ownerId: string) => `game_run:${host}:${ownerId}`;

export async function getEngineRun(host: HostKind, ownerId: string): Promise<EngineRun | null> {
  const raw = await redisService.getInstance().get(runKey(host, ownerId));
  return raw ? (JSON.parse(raw) as EngineRun) : null;
}

/**
 * Claims the player's run slot for this host and saves a new run. Returns null,
 * writing nothing, when a run already exists: two racing starts get one run.
 */
export async function startEngineRun<P>(
  host: HostKind,
  ownerId: string,
  gameId: string,
  hostData: Record<string, unknown>,
  params: P,
  rng: Rng = Math.random,
  now: number = Date.now(),
  previousVariant: string | null = null,
): Promise<{ run: EngineRun; variant: string } | null> {
  const game = getGame(gameId);
  if (!game) throw new Error(`Unknown minigame "${gameId}".`);
  const { state, variant } = game.create(rng, now, previousVariant, params);
  const run: EngineRun = { runId: randomBytes(8).toString("hex"), ownerId, host, gameId, turn: 0, state, hostData };
  const claimed = await redisService
    .getInstance()
    .set(runKey(host, ownerId), JSON.stringify(run), "EX", RUN_TTL_SECONDS, "NX");
  return claimed === "OK" ? { run, variant } : null;
}

/** How often a press retries after losing a race to a beat. */
const PRESS_ATTEMPTS = 3;

// One CAS-guarded step. A missing run, another run id, or a turn `accepts`
// rejects is "invalid"; an unchanged state is "noop". A finished run is deleted
// here, so exactly one caller ever sees "ended". Losing the CAS re-reads and
// tries again (up to `attempts`), re-checking `accepts` each time.
async function advance<S>(
  host: HostKind,
  ownerId: string,
  runId: string,
  accepts: (run: EngineRun<S>) => boolean,
  step: (state: S) => S,
  attempts: number,
  isPress: boolean,
): Promise<StepResult<S>> {
  const key = runKey(host, ownerId);
  for (let i = 0; i < attempts; i++) {
    const raw = await redisService.getInstance().get(key);
    if (!raw) return { kind: "invalid" };
    const run = JSON.parse(raw) as EngineRun<S>;
    if (run.runId !== runId || !accepts(run)) return { kind: "invalid" };

    const game = getGame(run.gameId);
    if (!game) return { kind: "invalid" };
    const nextState = step(run.state);
    if (nextState === run.state) return { kind: "noop", run };

    const turn = run.turn + 1;
    const next: EngineRun<S> = { ...run, turn, state: nextState, ...(isPress ? { pressTurn: turn } : {}) };
    const ended = game.result(nextState) !== null;
    if (await casSwap(key, raw, ended ? null : next, RUN_TTL_SECONDS)) return { kind: ended ? "ended" : "advanced", run: next, previous: run };
  }
  return { kind: "invalid" };
}

/** A beat steps the run only on the exact turn it was armed for. */
export function stepEngineRun<S>(
  host: HostKind,
  ownerId: string,
  runId: string,
  turn: number,
  step: (state: S) => S,
): Promise<StepResult<S>> {
  return advance(host, ownerId, runId, (run) => run.turn === turn, step, 1, false);
}

/**
 * A press is valid for the frame it was drawn on (`turn`) until another press
 * lands. Beats move the turn on without invalidating it, so a player is never
 * refused because the screen was mid-update; a double click still moves once.
 */
export function pressEngineRun<S>(
  host: HostKind,
  ownerId: string,
  runId: string,
  turn: number,
  step: (state: S) => S,
): Promise<StepResult<S>> {
  return advance(host, ownerId, runId, (run) => turn >= (run.pressTurn ?? 0) && turn <= run.turn, step, PRESS_ATTEMPTS, true);
}

/**
 * Deletes a run the player walked away from, if it is still the given run.
 * Returns it to exactly one caller, who then settles it.
 */
export async function abandonEngineRun(host: HostKind, ownerId: string, runId: string): Promise<EngineRun | null> {
  const key = runKey(host, ownerId);
  const raw = await redisService.getInstance().get(key);
  if (!raw) return null;
  const run = JSON.parse(raw) as EngineRun;
  if (run.runId !== runId) return null;
  return (await casSwap(key, raw, null, RUN_TTL_SECONDS)) ? run : null;
}
