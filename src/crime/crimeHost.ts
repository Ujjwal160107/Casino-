import { getCrimeByKey } from "../data/crimeCatalog";
import { CrimeExecuteResult, resolveCrimeFailure, resolveCrimeSuccess } from "../services/crimeService";
import { formatCrimeResultBody } from "../commands/economy/crimeUi";
import { fmtCurrency } from "../utils/format";
import { heistGame, type HeistParams } from "../heist/heistGame";
import { SPEED_BONUS } from "../heist/rules";
import type { HeistState, Room } from "../heist/types";
import { LEGACY_CRIME_LEVEL, getLevel } from "../heist/levels";
import { registerHost } from "../minigame/engine/runner";
import { getEngineRun, startEngineRun, stepEngineRun } from "../minigame/engine/runStore";
import { buildEndPayload } from "../minigame/engine/view";
import { getLastVariant, setLastVariant } from "../minigame/engine/variantMemory";
import type { EngineRun, GameHost, GameResult, GameScreen, Rng } from "../minigame/engine/types";

export interface CrimeHostData {
  levelId: number;
  /** The old crime-board crime this heist plays, until that board is removed. */
  crimeKey?: string;
  username: string;
  guildId: string;
  /** A developer practice heist (`/heisttest`): never pays, fines or touches cooldowns. */
  practice?: boolean;
  roomId?: string;
}

const data = (run: EngineRun) => run.hostData as unknown as CrimeHostData;
function heistName(run: EngineRun): string {
  const d = data(run);
  return (d.crimeKey && getCrimeByKey(d.crimeKey)?.name) || getLevel(d.levelId)?.name || "Heist";
}

const PRACTICE_RESULT: Record<Exclude<HeistState["outcome"], "playing">, string> = {
  escaped: "you escaped with the gem.",
  escaped_empty: "you escaped without the gem.",
  caught: "a guard spotted you.",
  alarm: "time ran out and the alarm tripped.",
};

async function logResult(screen: GameScreen, result: CrimeExecuteResult): Promise<void> {
  const big = result.crime.tier === "legendary" || result.crime.tier === "elite" || result.appliedAmount >= 500_000;
  if (result.success && big) {
    await screen.log?.("Crime Payout", `completed **${result.crime.name}** for **${fmtCurrency(result.appliedAmount)}**.`);
  }
  if (result.jailed) await screen.log?.("Crime Arrest", `was jailed after failing **${result.crime.name}**.`);
}

/** Crime's meaning for a finished heist: a crime payout, a fine, or nothing. */
export const crimeHost: GameHost = {
  title(run) {
    const d = data(run);
    return d.practice ? `Practice: ${getLevel(d.levelId)?.name ?? "Heist"} (${(run.state as HeistState).roomId})` : heistName(run);
  },

  async settle(run, result: GameResult, screen) {
    const d = data(run);
    const state = run.state as HeistState;
    if (d.practice) {
      return `Practice run: ${PRACTICE_RESULT[state.outcome as keyof typeof PRACTICE_RESULT]} No money, cooldown or heat changed.`;
    }
    if (result.outcome === "partial") return result.summary;
    if (!d.crimeKey) throw new Error("This heist has no crime to settle.");
    if (result.outcome === "win") {
      const multiplier = result.multiplier ?? 1;
      const outcome = await resolveCrimeSuccess(run.ownerId, d.username, d.crimeKey, d.guildId, multiplier);
      await logResult(screen, outcome);
      const bonus = multiplier === SPEED_BONUS ? `\n**Speed bonus:** +${Math.round((SPEED_BONUS - 1) * 100)}% for beating par.` : "";
      return formatCrimeResultBody(outcome) + bonus;
    }
    const outcome = await resolveCrimeFailure(run.ownerId, d.username, d.crimeKey, d.guildId);
    await logResult(screen, outcome);
    return `${result.summary}\n\n${formatCrimeResultBody(outcome)}`;
  },
};

registerHost("crime", crimeHost);

async function startHeist(userId: string, hostData: CrimeHostData, rng: Rng, now: number): Promise<EngineRun | null> {
  const previous = hostData.roomId ? null : await getLastVariant(userId, heistGame.id);
  const params: HeistParams = { levelId: hostData.levelId, roomId: hostData.roomId };
  const started = await startEngineRun("crime", userId, heistGame.id, { ...hostData }, params, rng, now, previous);
  if (!started) return null;
  if (!hostData.practice) await setLastVariant(userId, heistGame.id, started.variant);
  return started.run;
}

/** Starts one of the old board's heist crimes. Null when the player already has a crime game running. */
export function startHeistCrime(
  userId: string, username: string, guildId: string, crimeKey: string,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<EngineRun | null> {
  const levelId = LEGACY_CRIME_LEVEL[crimeKey];
  if (!levelId) throw new Error("This job has no heist yet.");
  return startHeist(userId, { levelId, crimeKey, username, guildId }, rng, now);
}

/** Starts a developer practice heist in a given room. Null when a crime game is running. */
export function startPracticeHeist(
  userId: string, username: string, guildId: string, room: Room,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<EngineRun | null> {
  return startHeist(userId, { levelId: room.levelId, username, guildId, practice: true, roomId: room.id }, rng, now);
}

export function getLiveHeist(userId: string): Promise<EngineRun | null> {
  return getEngineRun("crime", userId);
}

/**
 * Settles a heist the player walked away from once its alarm time is up
 * (active time only, so downtime never counts). Returns the end card, or
 * null when there is nothing to settle or another caller already did.
 */
export async function settleExpiredHeist(userId: string, screen: GameScreen, now: number = Date.now()) {
  const run = await getLiveHeist(userId);
  if (!run || !heistGame.expired(run.state as HeistState, now)) return null;
  const step = await stepEngineRun<HeistState>("crime", userId, run.runId, run.turn, (s) => ({ ...s, outcome: "alarm" }));
  if (step.kind !== "ended") return null;
  const result = heistGame.result(step.run.state)!;
  const body = await crimeHost.settle(step.run, result, screen);
  return buildEndPayload(crimeHost.title(step.run), result, body);
}
