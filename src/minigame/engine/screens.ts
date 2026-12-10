import type { ButtonInteraction, Client, Guild, Message } from "discord.js";
import { safeEditReply } from "../../utils/interactionHelpers";
import { logToChannel } from "../../utils/discordLogger";
import type { GameScreen } from "./types";

function logger(client: Client, guild: Guild | null, playerTag: string): GameScreen["log"] {
  if (!guild) return undefined;
  return async (title, description) => {
    await logToChannel(client, { guild, type: "TRADE", title, description: `**${playerTag}** ${description}` });
  };
}

/** A screen that edits the message a button was pressed on. */
export function interactionScreen(interaction: ButtonInteraction): GameScreen {
  return {
    ownerId: interaction.user.id,
    edit: (payload) => safeEditReply(interaction, payload as never),
    log: logger(interaction.client, interaction.guild, interaction.user.tag),
  };
}

/** A screen for a text or slash command: the first edit replies, later ones edit that reply. */
export function messageScreen(message: Message): GameScreen {
  let sent: Message | undefined;
  return {
    ownerId: message.author.id,
    edit: async (payload) => (sent ? sent.edit(payload as never) : (sent = await message.reply(payload as never))),
    log: logger(message.client, message.guild, message.author.tag),
  };
}
