import { MessageFlags, type Interaction } from "discord.js";
import { safeReply, withComponentUpdate } from "../../utils/interactionHelpers";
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
  // The press is answered with the new frame in one call: half the round trips
  // of an ack followed by an edit, which is most of the lag a player feels.
  await withComponentUpdate(interaction, async (edit) => {
    const screen = { ...interactionScreen(interaction), edit: (payload: object) => edit(payload as never) };
    const applied = await pressGame(parsed.host, screen, parsed.runId, parsed.turn, parsed.action);
    if (!applied) await safeReply(interaction, { content: "That move is no longer valid.", flags: MessageFlags.Ephemeral });
  });
}
