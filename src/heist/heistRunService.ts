import { randomBytes } from "crypto";
import { redisService } from "../services/redisService";
import { CrimeRun, RUN_KEY, persistRun, swapRun } from "../services/crimeRunService";
import { getCrimeByKey } from "../data/crimeCatalog";
import { isTester } from "../utils/developerAccess";
import { HEIST_CRIMES, HEIST_LIVE_CRIMES, HEIST_TIERS, HeistTier, getRoom, roomsForCrime } from "./rooms";
import { Rng, applyIdleStep, applyMove, createHeist } from "./rules";
import type { Dir, HeistState, Room } from "./types";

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
  const rooms = roomsForCrime(crimeKey);
  if (!rooms.length) throw new Error("This job has no heist yet.");
  return persistHeistRun(userId, rooms[Math.floor(rng() * rooms.length)], guildId, { boardSessionId }, rng, now);
}

/** A developer practice heist in a chosen room: same game, nothing at stake. */
export function startPracticeHeist(
  userId: string,
  room: Room,
  guildId: string,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<CrimeRun> {
  return persistHeistRun(userId, room, guildId, { practice: true }, rng, now);
}

async function persistHeistRun(
  userId: string,
  room: Room,
  guildId: string,
  extra: Pick<CrimeRun, "boardSessionId" | "practice">,
  rng: Rng,
  now: number,
): Promise<CrimeRun> {
  const crime = getCrimeByKey(room.crimeKey);
  if (!crime) throw new Error("This job has no heist yet.");
  const run: CrimeRun = {
    runId: randomBytes(8).toString("hex"),
    ownerId: userId,
    crimeKey: room.crimeKey,
    guildId,
    stageIndex: 0,
    stageStartedAt: now,
    ...extra,
    heist: createHeist(room, HEIST_TIERS[crime.tier as HeistTier].guards, rng, now),
  };
  await persistRun(run);
  return run;
}

/** How often a press retries after losing a race to an idle step. */
const PRESS_RETRIES = 3;

// One CAS-guarded transition. A run that is gone, or a button `accepts`
// rejects, is "invalid"; an ended outcome removes the run atomically so only
// one caller settles it. Losing the CAS re-reads and tries again, so a press is
// never dropped just because an idle step landed first; a double click is
// still rejected on the re-read.
async function advance(
  userId: string,
  runId: string,
  accepts: (state: HeistState) => boolean,
  step: (state: HeistState) => HeistState,
  attempts: number,
): Promise<HeistStepResult> {
  for (let i = 0; i < attempts; i++) {
    const raw = await redisService.getInstance().get(RUN_KEY(userId));
    if (!raw) return { kind: "invalid" };
    const run = JSON.parse(raw) as CrimeRun;
    if (run.runId !== runId || !run.heist || !accepts(run.heist)) return { kind: "invalid" };

    const next = step(run.heist);
    if (next === run.heist) return { kind: "noop", run };

    const updated: CrimeRun = { ...run, heist: next };
    const ended = next.outcome !== "playing";
    if (await swapRun(userId, raw, ended ? null : updated)) return { kind: ended ? "ended" : "advanced", run: updated };
  }
  return { kind: "invalid" };
}

/**
 * A press is valid for the frame it was drawn on (`turn`) as long as no other
 * press has landed since. Idle steps move the turn on without invalidating it.
 */
export function pressHeist(
  userId: string,
  runId: string,
  turn: number,
  action: HeistAction,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<HeistStepResult> {
  return advance(
    userId,
    runId,
    (s) => turn >= (s.pressTurn ?? 0) && turn <= s.turn,
    (s) => {
      const n = applyMove(s, getRoom(s.roomId)!, action, rng, now);
      return n === s ? s : { ...n, pressTurn: n.turn };
    },
    PRESS_RETRIES,
  );
}

/** An idle step only applies to the exact turn it was armed for. */
export function idleTickHeist(
  userId: string,
  runId: string,
  turn: number,
  rng: Rng = Math.random,
  now: number = Date.now(),
): Promise<HeistStepResult> {
  return advance(userId, runId, (s) => s.turn === turn, (s) => applyIdleStep(s, getRoom(s.roomId)!, rng, now), 1);
}
