import { getCrimeByKey } from "../data/crimeCatalog";
import { CrimeExecuteResult, resolveCrimeFailure, resolveCrimeSuccess } from "../services/crimeService";
import { formatCrimeResultBody } from "../commands/economy/crimeUi";
import { fmtCurrency } from "../utils/format";
import { heistGame, type HeistParams } from "../heist/heistGame";
import { SPEED_BONUS } from "../heist/rules";
import type { HeistState, Room } from "../heist/types";
import { LEGACY_CRIME_LEVEL, getLevel, type HeistLevel } from "../heist/levels";
import { checkJailStatus } from "../services/jailService";
import { checkCooldown, setCooldown } from "../services/cooldownService";
import { GRINDING_COMMANDS } from "../utils/economyConfig";
import { redisService } from "../services/redisService";
import { runKey } from "../minigame/engine/runStore";
import { disarmBeat } from "../minigame/engine/beatClock";
import { chargeWear, gearStatus } from "./heistGear";
import { settleHeistLoss, settleHeistWin, type HeistSettlement } from "./heistSettlement";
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

/** Big payouts and arrests go to the bot's log channel. */
async function logLevelResult(screen: GameScreen, level: HeistLevel, s: HeistSettlement, won: boolean): Promise<void> {
  if (won && (level.difficulty === "hard" || s.amount >= 500_000)) {
    await screen.log?.("Crime Payout", `escaped **${level.name}** with **${fmtCurrency(s.amount)}**.`);
  }
  if (s.jailed) await screen.log?.("Crime Arrest", `was jailed after failing **${level.name}**.`);
}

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
    if (!d.crimeKey) {
      const level = getLevel(d.levelId);
      if (!level) throw new Error("This heist level no longer exists.");
      const won = result.outcome === "win";
      const settled = won
        ? await settleHeistWin(run.ownerId, d.username, level, result.multiplier ?? 1)
        : await settleHeistLoss(run.ownerId, d.username, level, d.guildId, state.outcome === "alarm" ? "alarm" : "caught");
      await logLevelResult(screen, level, settled, won);
      const bonus = won && result.multiplier === SPEED_BONUS ? `\n**Speed bonus:** +${Math.round((SPEED_BONUS - 1) * 100)}% for beating par.` : "";
      return settled.body + bonus;
    }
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

async function startRun(userId: string, hostData: CrimeHostData, rng: Rng, now: number): Promise<EngineRun | null> {
  const previous = hostData.roomId ? null : await getLastVariant(userId, heistGame.id);
  const params: HeistParams = { levelId: hostData.levelId, roomId: hostData.roomId };
  const started = await startEngineRun("crime", userId, heistGame.id, { ...hostData }, params, rng, now, previous);
  if (!started) return null;
  if (!hostData.practice) await setLastVariant(userId, heistGame.id, started.variant);
  return started.run;
}

export type StartRefusal = "unknown_level" | "jailed" | "cooldown" | "no_gear" | "running";
export type StartResult = { ok: true; run: EngineRun } | { ok: false; reason: StartRefusal; until?: Date };

/**
 * Starts a heist level. Gates in order: the level exists, not jailed, not on
 * cooldown, owns the difficulty's gear. Then the run is claimed (so a second
 * start at the same moment gets "running" and is charged nothing), the gear
 * is worn, and the cooldown is set. Nothing is charged on any refusal.
 */
export async function startHeistLevel(
  userId: string, username: string, guildId: string, levelId: number,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<StartResult> {
  const level = getLevel(levelId);
  if (!level) return { ok: false, reason: "unknown_level" };
  const jail = await checkJailStatus(userId);
  if (jail.isJailed) return { ok: false, reason: "jailed", until: jail.releaseTime ?? undefined };
  const { commandName, cooldownSeconds } = GRINDING_COMMANDS.crime;
  const cooldown = await checkCooldown(userId, commandName);
  if (cooldown.active) return { ok: false, reason: "cooldown", until: cooldown.expiresAt };
  if ((await gearStatus(userId, level.difficulty)).owned === 0) return { ok: false, reason: "no_gear" };

  const run = await startRun(userId, { levelId, username, guildId }, rng, now);
  if (!run) return { ok: false, reason: "running" };
  // The gear can go between the check and here (sold, used): undo the claim.
  if (!await chargeWear(userId, level.difficulty)) {
    disarmBeat(run.runId);
    await redisService.getInstance().del(runKey("crime", userId));
    return { ok: false, reason: "no_gear" };
  }
  await setCooldown(userId, commandName, cooldownSeconds);
  return { ok: true, run };
}

/** Starts one of the old board's heist crimes. Null when the player already has a crime game running. */
export function startHeistCrime(
  userId: string, username: string, guildId: string, crimeKey: string,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<EngineRun | null> {
  const levelId = LEGACY_CRIME_LEVEL[crimeKey];
  if (!levelId) throw new Error("This job has no heist yet.");
  return startRun(userId, { levelId, crimeKey, username, guildId }, rng, now);
}

/** Starts a developer practice heist in a given room. Null when a crime game is running. */
export function startPracticeHeist(
  userId: string, username: string, guildId: string, room: Room,
  rng: Rng = Math.random, now: number = Date.now(),
): Promise<EngineRun | null> {
  return startRun(userId, { levelId: room.levelId, username, guildId, practice: true, roomId: room.id }, rng, now);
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
