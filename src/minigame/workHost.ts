import { registerHost } from "./engine/runner";
import { abandonEngineRun, getEngineRun, startEngineRun } from "./engine/runStore";
import { buildEndPayload } from "./engine/view";
import { getGame } from "./engine/registry";
import { pickWorkGame, recordGamePlayed } from "./engine/picker";
import { settleWorkShift, type ShiftSnapshot } from "../services/workShiftSettlement";
import { getJob } from "../services/jobService";
import type { EngineRun, GameHost, GameResult, GameScreen, Rng } from "./engine/types";

export interface WorkHostData { snapshot: ShiftSnapshot }

const snapshotOf = (run: EngineRun) => (run.hostData as unknown as WorkHostData).snapshot;

const WALKED_AWAY: GameResult = {
  outcome: "fail",
  headline: "Shift Abandoned",
  summary: "You walked away before the job was done.",
};

/** Work's meaning for a finished game: a shift paid as a win, partial or fail. */
export const workHost: GameHost = {
  title(run) {
    return getJob(snapshotOf(run).jobId)?.title ?? "Work Shift";
  },

  async settle(run, result, screen) {
    const settlement = await settleWorkShift(snapshotOf(run), result.outcome);
    const money = settlement.log.fields.filter((f) => f.name !== "User").map((f) => `${f.name}: ${f.value}`).join(" · ");
    await screen.log?.(settlement.log.title, `${settlement.log.action} ${money}`);
    const promote = settlement.promotion ? " Open `/work` to take the promotion." : "";
    return `${result.summary}\n\n${settlement.body}${promote}`;
  },
};

registerHost("work", workHost);

export function getLiveShift(userId: string): Promise<EngineRun | null> {
  return getEngineRun("work", userId);
}

/**
 * Settles a shift the player walked away from once its time limit is up
 * (active time only, so downtime never counts) as a fail. Returns the end
 * card, or null when there is nothing to settle or another caller did.
 */
export async function settleExpiredShift(userId: string, screen: GameScreen, now: number = Date.now()) {
  const run = await getLiveShift(userId);
  const game = run && getGame(run.gameId);
  if (!run || !game || !game.expired(run.state, now)) return null;
  const abandoned = await abandonEngineRun("work", userId, run.runId);
  if (!abandoned) return null;
  const body = await workHost.settle(abandoned, WALKED_AWAY, screen);
  return buildEndPayload(workHost.title(abandoned), WALKED_AWAY, body);
}

/**
 * Starts a shift as a visual game. null = no game available for this player
 * (the shift falls back to the typing task); "running" = a shift game is
 * already in progress.
 */
export async function startWorkGame(
  snapshot: ShiftSnapshot, sector: string, tester: boolean,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<EngineRun | "running" | null> {
  const pick = await pickWorkGame(snapshot.userId, sector, tester, rng);
  if (!pick) return null;
  const hostData: WorkHostData = { snapshot: { ...snapshot, shiftType: pick.game.id } };
  const started = await startEngineRun("work", snapshot.userId, pick.game.id, { ...hostData }, undefined, rng, now, pick.previousVariant);
  if (!started) return "running";
  await recordGamePlayed(snapshot.userId, pick.game.id, started.variant);
  return started.run;
}
