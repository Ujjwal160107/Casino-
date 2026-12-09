import { CrimeExecuteResult, resolveCrimeFailure, resolveCrimeSuccess } from "../services/crimeService";
import type { CrimeRun } from "../services/crimeRunService";
import { formatCrimeResultBody } from "../commands/economy/crimeUi";
import { getRoom } from "./rooms";
import { IDLE_STEP_MS, payoutMultiplier, SPEED_BONUS } from "./rules";
import { HeistAction, HeistStepResult, idleTickHeist, pressHeist } from "./heistRunService";
import { buildHeistEndPayload, buildHeistPayload } from "./heistView";
import type { HeistState } from "./types";
import { armBeat, disarmBeat } from "../minigame/engine/beatClock";

/** Where a heist's screens go: the latest interaction, or the message `!crime` re-sent. */
export interface HeistContext {
  ownerId: string;
  username: string;
  guildId: string;
  crimeName: string;
  edit: (payload: object) => Promise<unknown>;
  log?: (result: CrimeExecuteResult) => Promise<void>;
}

// `attachments: []` drops the previous frame so each edit shows only the new one.
const replaceFrame = (payload: object) => ({ ...payload, attachments: [] });

/** Draws the map and arms the idle step against it. */
// The clock is armed before the edit, so a failed draw still leaves the run
// stepping (the next tick redraws), and an older turn can never displace it.
export async function showHeist(run: CrimeRun, ctx: HeistContext): Promise<void> {
  const turn = run.heist!.turn;
  armBeat(run.runId, turn, IDLE_STEP_MS, async () => {
    await onStep(await idleTickHeist(ctx.ownerId, run.runId, turn), ctx);
  });
  await ctx.edit(replaceFrame(await buildHeistPayload(run, ctx.crimeName)));
}

/** Applies a D-pad press. Returns false when the press was stale or lost a race. */
export async function pressHeistAction(ctx: HeistContext, runId: string, turn: number, action: HeistAction): Promise<boolean> {
  const result = await pressHeist(ctx.ownerId, runId, turn, action);
  if (result.kind === "invalid") return false;
  await onStep(result, ctx);
  return true;
}

async function onStep(result: HeistStepResult, ctx: HeistContext): Promise<void> {
  if (result.kind === "advanced") return showHeist(result.run, ctx);
  if (result.kind === "ended") return finishHeist(result.run, ctx);
}

const PRACTICE_RESULT: Record<Exclude<HeistState["outcome"], "playing">, string> = {
  escaped: "you escaped with the gem.",
  escaped_empty: "you escaped without the gem.",
  caught: "a guard spotted you.",
  alarm: "time ran out and the alarm tripped.",
};

async function finishHeist(run: CrimeRun, ctx: HeistContext): Promise<void> {
  disarmBeat(run.runId);
  const state = run.heist!;
  const outcome = state.outcome as Exclude<typeof state.outcome, "playing">;

  let body: string;
  try {
    if (run.practice) {
      body = `Practice run: ${PRACTICE_RESULT[outcome]} No money, cooldown or heat changed.`;
    } else if (outcome === "escaped_empty") {
      body = "You slipped out without the gem. No payout, no fine.";
    } else if (outcome === "escaped") {
      const mult = payoutMultiplier(state, getRoom(state.roomId)!);
      const result = await resolveCrimeSuccess(ctx.ownerId, ctx.username, run.crimeKey, ctx.guildId, mult);
      body = formatCrimeResultBody(result);
      if (mult === SPEED_BONUS) body += `\n**Speed bonus:** +${Math.round((SPEED_BONUS - 1) * 100)}% for beating par.`;
      await ctx.log?.(result);
    } else {
      const result = await resolveCrimeFailure(ctx.ownerId, ctx.username, run.crimeKey, ctx.guildId);
      const why = outcome === "alarm" ? "Time ran out and the alarm tripped." : "A guard spotted you.";
      body = `${why}\n\n${formatCrimeResultBody(result)}`;
      await ctx.log?.(result);
    }
  } catch (err) {
    body = (err as Error).message;
  }
  await ctx.edit(replaceFrame(await buildHeistEndPayload(outcome, ctx.crimeName, body)));
}
