import { MessageFlags, type Interaction } from "discord.js";
import { ensureDeferredUpdate, safeReply } from "../../utils/interactionHelpers";
import { parseGameCustomId } from "./buttons";
import { pressGame } from "./runner";
import { interactionScreen } from "./screens";

/** Routes a `game:` button press to the runner. */
export async function handleGameInteraction(interaction: Interaction): Promise<void> {
  if (!interaction.isButton()) return;
  const parsed = parseGameCustomId(interaction.customId);
  if (!parsed) return;

  if (interaction.user.id !== parsed.ownerId) {
    await safeReply(interaction, { content: "This game is not yours.", flags: MessageFlags.Ephemeral });
    return;
  }
  // Acknowledge at once, then edit. Answering with the frame itself put the GIF
  // upload inside Discord's 3 s window: a slow upload voided the press
  // ("interaction failed") and the move only showed on the next beat.
  await ensureDeferredUpdate(interaction);
  const applied = await pressGame(parsed.host, interactionScreen(interaction), parsed.runId, parsed.turn, parsed.action);
  if (!applied) await safeReply(interaction, { content: "That move is no longer valid.", flags: MessageFlags.Ephemeral });
}
