import type { Message } from "discord.js";
import { DEVELOPER_ONLY_COMMAND_MESSAGE, isBotDeveloper } from "../../utils/developerAccess";
import { errorContainer, v2Reply } from "../../utils/componentsV2";
import { getCrimeRun } from "../../services/crimeRunService";
import { HEIST_ROOMS, roomsForLevel } from "../../heist/rooms";
import { getLevel } from "../../heist/levels";
import { getLiveHeist, startPracticeHeist, type CrimeHostData } from "../../crime/crimeHost";
import { disarmBeat } from "../../minigame/engine/beatClock";
import { runKey } from "../../minigame/engine/runStore";
import { showGame } from "../../minigame/engine/runner";
import { messageScreen } from "../../minigame/engine/screens";
import { redisService } from "../../services/redisService";
import type { Room } from "../../heist/types";

// `/heisttest level [room]`: a developer practice heist. Same game as the
// real one, but nothing is at stake: no gear, cooldown, payout, fine or heat.

const USAGE = `Usage: \`/heisttest level [room]\`. Levels 1 to 10. Rooms: ${HEIST_ROOMS.map((r) => `\`${r.id}\``).join(", ")}.`;

const pick = <T>(items: T[]): T | null => (items.length ? items[Math.floor(Math.random() * items.length)] : null);

/**
 * A level (optionally with one of its rooms), or a room id or theme prefix
 * on its own. A string error when the arguments name no room.
 */
function pickRoom(args: string[]): Room | string {
  const [first, second] = args.map((a) => a.toLowerCase());
  if (first && /^\d+$/.test(first)) {
    const level = getLevel(Number(first));
    if (!level) return USAGE;
    const rooms = roomsForLevel(level.id);
    if (!second) return pick(rooms) ?? `${level.name} has no rooms yet.`;
    return rooms.find((r) => r.id === second) ?? `Room ${second} is not part of ${level.name}.`;
  }
  const rooms = first ? HEIST_ROOMS.filter((r) => r.id === first || r.id.startsWith(`${first}_`)) : [...HEIST_ROOMS];
  return pick(rooms) ?? USAGE;
}

export async function handleHeistTest(message: Message, args: string[]) {
  if (!isBotDeveloper(message.author.id)) {
    return message.reply(v2Reply(errorContainer("Developer Only", DEVELOPER_ONLY_COMMAND_MESSAGE)));
  }
  if (!message.guild) return;

  const room = pickRoom(args);
  if (typeof room === "string") return message.reply(v2Reply(errorContainer("Unknown room", room)));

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

  const run = await startPracticeHeist(userId, message.author.username, message.guild.id, room);
  if (!run) return message.reply(v2Reply(errorContainer("A crime in progress", "Finish your current crime run before a practice heist.")));
  await showGame(run, messageScreen(message));
}
