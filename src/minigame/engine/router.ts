import { MessageFlags, type Interaction } from "discord.js";
import { ensureDeferredUpdate, safeEditReply, safeFollowUp, safeReply } from "../../utils/interactionHelpers";
import { parseGameCustomId } from "./buttons";
import { pressGame } from "./runner";

/** Routes a `game:` button press to the runner. */
export async function handleGameInteraction(interaction: Interaction): Promise<void> {
  if (!interaction.isButton()) return;
  const parsed = parseGameCustomId(interaction.customId);
  if (!parsed) return;

  if (interaction.user.id !== parsed.ownerId) {
    await safeReply(interaction, { content: "This game is not yours.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (!await ensureDeferredUpdate(interaction)) return;

  const screen = { ownerId: parsed.ownerId, edit: (payload: object) => safeEditReply(interaction, payload as never) };
  const applied = await pressGame(parsed.host, screen, parsed.runId, parsed.turn, parsed.action);
  if (!applied) {
    await safeFollowUp(interaction, { content: "That move is no longer valid.", flags: MessageFlags.Ephemeral });
  }
}
