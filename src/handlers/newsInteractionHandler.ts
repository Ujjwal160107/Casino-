import { ButtonInteraction, MessageFlags } from "discord.js";
import { ensureUserAndWallet } from "../services/walletService";
import { getDmPrefs, setNoticeTypeEnabled } from "../services/dmPrefsService";

export async function handleNewsJoin(interaction: ButtonInteraction) {
  const { id, username } = interaction.user;
  // The button also sits in DMs, where there is no guild.
  await ensureUserAndWallet(id, interaction.guildId ?? "", username);
  await setNoticeTypeEnabled(id, "news", true);
  const { remindersEnabled } = await getDmPrefs(id);
  await interaction.reply({
    content: remindersEnabled
      ? "You'll get Fortuna news by DM. Turn it off any time in `/settings`."
      : "Saved. Your DMs are switched off, so turn on **All DMs** in `/settings` to receive news.",
    flags: MessageFlags.Ephemeral,
  });
}
