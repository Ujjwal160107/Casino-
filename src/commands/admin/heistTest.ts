import type { Message } from "discord.js";
import { DEVELOPER_ONLY_COMMAND_MESSAGE, isBotDeveloper } from "../../utils/developerAccess";
import { errorContainer, v2Reply } from "../../utils/componentsV2";
import { getCrimeRun } from "../../services/crimeRunService";
import { HEIST_ROOMS } from "../../heist/rooms";
import { getLiveHeist, startPracticeHeist, type CrimeHostData } from "../../crime/crimeHost";
import { disarmBeat } from "../../minigame/engine/beatClock";
import { runKey } from "../../minigame/engine/runStore";
import { showGame } from "../../minigame/engine/runner";
import { messageScreen } from "../../minigame/engine/screens";
import { redisService } from "../../services/redisService";
import type { Room } from "../../heist/types";

// `!heisttest [room | theme]`: a developer practice heist. Same game as the
// real one, but nothing is at stake: no gear, cooldown, payout, fine or heat.

const USAGE = `Usage: \`heisttest [room]\`. Rooms: ${HEIST_ROOMS.map((r) => `\`${r.id}\``).join(", ")}. ` +
  "A theme (`warehouse`, `estate`, `vault`) or nothing picks a random room.";

/** A room id, a theme prefix, or nothing; null when the argument names no room. */
function pickRoom(arg: string | undefined): Room | null {
  const rooms = arg ? HEIST_ROOMS.filter((r) => r.id === arg || r.id.startsWith(`${arg}_`)) : [...HEIST_ROOMS];
  return rooms.length ? rooms[Math.floor(Math.random() * rooms.length)] : null;
}

export async function handleHeistTest(message: Message, args: string[]) {
  if (!isBotDeveloper(message.author.id)) {
    return message.reply(v2Reply(errorContainer("Developer Only", DEVELOPER_ONLY_COMMAND_MESSAGE)));
  }
  if (!message.guild) return;

  const room = pickRoom(args[0]?.toLowerCase());
  if (!room) return message.reply(v2Reply(errorContainer("Unknown room", USAGE)));

  const userId = message.author.id;
  const heist = await getLiveHeist(userId);
  const practiceOnly = !heist || (heist.hostData as unknown as CrimeHostData).practice;
  if ((await getCrimeRun(userId)) || !practiceOnly) {
    return message.reply(v2Reply(errorContainer("A crime in progress", "Finish your current crime run before a practice heist.")));
  }
  // A leftover practice run is simply replaced.
  if (heist) {
    disarmBeat(heist.runId);
    await redisService.getInstance().del(runKey("crime", userId));
  }

  const run = await startPracticeHeist(userId, message.author.username, message.guild.id, room.crimeKey, room.id);
  if (!run) return message.reply(v2Reply(errorContainer("A crime in progress", "Finish your current crime run before a practice heist.")));
  await showGame(run, messageScreen(message));
}
