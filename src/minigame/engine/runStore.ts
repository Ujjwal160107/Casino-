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

/**
 * Moves a run on by one step, if the caller's run id and turn are still current.
 * A finished run is deleted here, so exactly one caller ever sees "ended".
 */
export async function stepEngineRun<S>(
  host: HostKind,
  ownerId: string,
  runId: string,
  turn: number,
  step: (state: S) => S,
): Promise<StepResult<S>> {
  const key = runKey(host, ownerId);
  const raw = await redisService.getInstance().get(key);
  if (!raw) return { kind: "invalid" };
  const run = JSON.parse(raw) as EngineRun<S>;
  if (run.runId !== runId || run.turn !== turn) return { kind: "invalid" };

  const game = getGame(run.gameId);
  if (!game) return { kind: "invalid" };
  const nextState = step(run.state);
  if (nextState === run.state) return { kind: "noop", run };

  const next: EngineRun<S> = { ...run, turn: run.turn + 1, state: nextState };
  if (game.result(nextState) !== null) {
    return (await casSwap(key, raw, null, RUN_TTL_SECONDS)) ? { kind: "ended", run: next } : { kind: "invalid" };
  }
  return (await casSwap(key, raw, next, RUN_TTL_SECONDS)) ? { kind: "advanced", run: next } : { kind: "invalid" };
}
