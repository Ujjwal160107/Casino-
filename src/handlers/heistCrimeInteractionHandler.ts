import { MessageFlags, type Interaction } from "discord.js";
import { ensureDeferredUpdate, safeEditReply, safeFollowUp, safeReply } from "../utils/interactionHelpers";
import { redisService } from "../services/redisService";
import { buildDifficultyScreen, buildLevelPreview, buildLevelScreen, parseHeistCrimeId } from "../crime/crimeScreens";
import { startHeistLevel, type StartRefusal } from "../crime/crimeHost";
import { gearName } from "../crime/heistGear";
import { getLevel, type Difficulty } from "../heist/levels";
import { showGame } from "../minigame/engine/runner";
import { interactionScreen } from "../minigame/engine/screens";

export const HEIST_CRIME_SESSION_TTL = 600;
export const heistCrimeSessionKey = (userId: string) => `heist_crime_session:${userId}`;
const DIFFS: readonly string[] = ["easy", "medium", "hard"];

const relative = (d?: Date) => (d ? `<t:${Math.floor(d.getTime() / 1000)}:R>` : "soon");

function refusal(reason: StartRefusal, levelId: number, until?: Date): string {
  switch (reason) {
    case "unknown_level": return "That heist doesn't exist.";
    case "jailed": return `You can't pull a heist from a cell. Use \`/bail\` or wait until ${relative(until)}.`;
    case "cooldown": return `Lie low for now. You can try again ${relative(until)}.`;
    case "no_gear": return `You need **${gearName(getLevel(levelId)!.difficulty)}** for this heist. Buy it in \`/shop\`.`;
    case "running": return "Your heist is already running. Run `/crime` to bring the map back.";
  }
}

// `attachments: []` clears the last screen's image before the next one.
const replace = (payload: object) => ({ ...payload, attachments: [] });

/** Routes the /crime heist screens' buttons (`hc:` ids). */
export async function handleHeistCrimeInteraction(interaction: Interaction): Promise<void> {
  if (!interaction.isButton() || !interaction.guild) return;
  const parsed = parseHeistCrimeId(interaction.customId);
  if (!parsed) return;
  const { ownerId, sessionId, action, arg } = parsed;

  if (interaction.user.id !== ownerId) {
    await safeReply(interaction, { content: "This panel is not yours. Run `/crime` for your own.", flags: MessageFlags.Ephemeral });
    return;
  }
  const session = await redisService.get<{ sessionId: string }>(heistCrimeSessionKey(ownerId));
  if (session?.sessionId !== sessionId) {
    await safeReply(interaction, { content: "This panel expired. Run `/crime` again.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (!await ensureDeferredUpdate(interaction)) return;

  if (action === "home") {
    await safeEditReply(interaction, replace(await buildDifficultyScreen(ownerId, sessionId)) as never);
  } else if (action === "diff" && arg && DIFFS.includes(arg)) {
    await safeEditReply(interaction, replace(await buildLevelScreen(ownerId, sessionId, arg as Difficulty)) as never);
  } else if (action === "level" && getLevel(Number(arg))) {
    await safeEditReply(interaction, replace(await buildLevelPreview(ownerId, sessionId, Number(arg))) as never);
  } else if (action === "start") {
    const levelId = Number(arg);
    const started = await startHeistLevel(ownerId, interaction.user.username, interaction.guild.id, levelId);
    if (!started.ok) {
      await safeFollowUp(interaction, { content: refusal(started.reason, levelId, started.until), flags: MessageFlags.Ephemeral });
      return;
    }
    await redisService.getInstance().del(heistCrimeSessionKey(ownerId));
    await showGame(started.run, interactionScreen(interaction));
  }
}
