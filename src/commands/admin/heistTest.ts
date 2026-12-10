import type { Message } from "discord.js";
import { DEVELOPER_ONLY_COMMAND_MESSAGE, isBotDeveloper } from "../../utils/developerAccess";
import { errorContainer, v2Reply } from "../../utils/componentsV2";
import { getCrimeByKey } from "../../data/crimeCatalog";
import { getCrimeRun } from "../../services/crimeRunService";
import { HEIST_ROOMS } from "../../heist/rooms";
import { startPracticeHeist } from "../../heist/heistRunService";
import { showHeist } from "../../heist/heistFlow";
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

  const live = await getCrimeRun(message.author.id);
  if (live && !live.practice) {
    return message.reply(v2Reply(errorContainer("A crime in progress", "Finish your current crime run before a practice heist.")));
  }

  const run = await startPracticeHeist(message.author.id, room, message.guild.id);
  const crimeName = `Practice: ${getCrimeByKey(room.crimeKey)?.name ?? "Heist"} (${room.id})`;
  let sent: Message | undefined;
  await showHeist(run, {
    ownerId: message.author.id,
    username: message.author.username,
    guildId: message.guild.id,
    crimeName,
    edit: async (payload) => (sent ? sent.edit(payload as never) : (sent = await message.reply(payload as never))),
  });
}
