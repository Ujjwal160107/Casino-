import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { getEmojiRecord } from "../utils/emojiRegistry";

// Generic 3×3 D-pad. Corners are disabled spacers; the centre is an optional
// action (or a spacer). Icons are application emojis only: when one is not
// registered the button shows its text label, never a Unicode emoji.

export interface DpadButton {
  action: string;
  /** Registry key of the application emoji, e.g. "heist_up". */
  emojiKey: string;
  /** Shown when the emoji is not registered. */
  label: string;
  disabled?: boolean;
}

export interface DpadButtons {
  up: DpadButton;
  down: DpadButton;
  left: DpadButton;
  right: DpadButton;
  center?: DpadButton;
}

const SPACER_LABEL = "​";

function button(customIdFor: (action: string) => string, b: DpadButton): ButtonBuilder {
  const btn = new ButtonBuilder()
    .setCustomId(customIdFor(b.action))
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(!!b.disabled);
  const emoji = getEmojiRecord(b.emojiKey);
  return emoji ? btn.setEmoji({ id: emoji.id, name: emoji.name }) : btn.setLabel(b.label);
}

function spacer(customIdFor: (action: string) => string, n: number): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(customIdFor(`pad${n}`))
    .setStyle(ButtonStyle.Secondary)
    .setLabel(SPACER_LABEL)
    .setDisabled(true);
}

export function buildDpadRows(customIdFor: (action: string) => string, buttons: DpadButtons): ActionRowBuilder<ButtonBuilder>[] {
  const s = (n: number) => spacer(customIdFor, n);
  const b = (d: DpadButton) => button(customIdFor, d);
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(s(0), b(buttons.up), s(1)),
    new ActionRowBuilder<ButtonBuilder>().addComponents(b(buttons.left), buttons.center ? b(buttons.center) : s(2), b(buttons.right)),
    new ActionRowBuilder<ButtonBuilder>().addComponents(s(3), b(buttons.down), s(4)),
  ];
}
