import { ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, ContainerBuilder } from "discord.js";
import { Mascot } from "../../config/branding";
import { nextStepHint } from "../../config/nextSteps";
import { plainContainer } from "../../utils/componentsV2";
import { logToChannel } from "../../utils/discordLogger";
import type { ShiftSettlement } from "../../services/workShiftSettlement";

/** The result card a player sees after a shift, with the Promote button when earned. */
export function buildShiftResultContainer(settlement: ShiftSettlement, prefix: string): ContainerBuilder {
  if (settlement.outcome === "fail") return plainContainer(settlement.body);
  const container = plainContainer(settlement.body, nextStepHint("work", prefix)!);
  if (settlement.promotion) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`work_promote_${settlement.promotion.jobId}`)
        .setLabel(`Promote → ${settlement.promotion.title}`)
        .setStyle(ButtonStyle.Primary)
        .setEmoji(Mascot.Emotes.JobPromotion),
    ));
  }
  return container;
}

export function logShiftSettlement(client: Client, guild: any, avatarUrl: string, settlement: ShiftSettlement): void {
  void logToChannel(client, {
    guild,
    type: "ECONOMY",
    title: settlement.log.title,
    description: settlement.log.description,
    fields: settlement.log.fields,
    thumbnail: avatarUrl,
    color: settlement.log.color,
  });
}
