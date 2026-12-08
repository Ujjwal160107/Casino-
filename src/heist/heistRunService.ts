import { randomBytes } from "crypto";
import { redisService } from "../services/redisService";
import { CrimeRun, RUN_KEY, persistRun, swapRun } from "../services/crimeRunService";
import { getCrimeByKey } from "../data/crimeCatalog";
import { isTester } from "../utils/developerAccess";
import { HEIST_CRIMES, HEIST_LIVE_CRIMES, HEIST_TIERS, HeistTier, getRoom, roomsForCrime } from "./rooms";
import { Rng, applyIdleStep, applyMove, createHeist } from "./rules";
import type { Dir, HeistState } from "./types";

export type HeistAction = Dir | "smoke";

export type HeistStepResult =
  | { kind: "advanced"; run: CrimeRun }
  | { kind: "ended"; run: CrimeRun }
  | { kind: "noop"; run: CrimeRun }
  | { kind: "invalid" };

/** Whether this player gets the heist instead of the crime's text stages. */
export function isHeistCrimeFor(userId: string, crimeKey: string): boolean {
  return HEIST_CRIMES.has(crimeKey) && (HEIST_LIVE_CRIMES.has(crimeKey) || isTester(userId));
}

export async function startHeistRun(
  userId: string,
  crimeKey: string,
  guildId: string,
  boardSessionId?: string,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<CrimeRun> {
  const crime = getCrimeByKey(crimeKey);
  const rooms = roomsForCrime(crimeKey);
  if (!crime || !rooms.length) throw new Error("This job has no heist yet.");
  const room = rooms[Math.floor(rng() * rooms.length)];
  const run: CrimeRun = {
    runId: randomBytes(8).toString("hex"),
    ownerId: userId,
    crimeKey,
    guildId,
    stageIndex: 0,
    stageStartedAt: now,
    boardSessionId,
    heist: createHeist(room, HEIST_TIERS[crime.tier as HeistTier].guards, rng, now),
  };
  await persistRun(run);
  return run;
}

// One CAS-guarded transition. A stale turn or a lost race is "invalid"; an
// ended outcome removes the run atomically so only one caller settles it.
async function advance(
  userId: string,
  runId: string,
  turn: number,
  step: (state: HeistState) => HeistState,
): Promise<HeistStepResult> {
  const raw = await redisService.getInstance().get(RUN_KEY(userId));
  if (!raw) return { kind: "invalid" };
  const run = JSON.parse(raw) as CrimeRun;
  if (run.runId !== runId || !run.heist || run.heist.turn !== turn) return { kind: "invalid" };

  const next = step(run.heist);
  if (next === run.heist) return { kind: "noop", run };

  const updated: CrimeRun = { ...run, heist: next };
  const ended = next.outcome !== "playing";
  if (!await swapRun(userId, raw, ended ? null : updated)) return { kind: "invalid" };
  return { kind: ended ? "ended" : "advanced", run: updated };
}

export function pressHeist(
  userId: string,
  runId: string,
  turn: number,
  action: HeistAction,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<HeistStepResult> {
  return advance(userId, runId, turn, (s) => applyMove(s, getRoom(s.roomId)!, action, rng, now));
}

export function idleTickHeist(
  userId: string,
  runId: string,
  turn: number,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<HeistStepResult> {
  return advance(userId, runId, turn, (s) => applyIdleStep(s, getRoom(s.roomId)!, rng, now));
}
