import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { getEmojiRecord } from "../../utils/emojiRegistry";
import type { GameButton, HostKind } from "./types";

const HOSTS: readonly HostKind[] = ["crime", "work"];
/** Discord's limits: 5 rows of 5 buttons. Over them a payload fails silently (50035 is swallowed). */
const MAX_ROWS = 5;
const MAX_PER_ROW = 5;
const SPACER_LABEL = "​";

export function gameCustomId(host: HostKind, ownerId: string, runId: string, turn: number, action: string): string {
  return `game:${host}:${ownerId}:${runId}:${turn}:${action}`;
}

export function parseGameCustomId(id: string): { host: HostKind; ownerId: string; runId: string; turn: number; action: string } | null {
  const parts = id.split(":");
  if (parts.length !== 6 || parts[0] !== "game") return null;
  const [, host, ownerId, runId, turnRaw, action] = parts;
  const turn = Number(turnRaw);
  if (!HOSTS.includes(host as HostKind) || !Number.isInteger(turn) || turn < 0 || !ownerId || !runId || !action) return null;
  return { host: host as HostKind, ownerId, runId, turn, action };
}

function button(customId: string, b: GameButton): ButtonBuilder {
  const btn = new ButtonBuilder().setCustomId(customId).setStyle(ButtonStyle.Secondary).setDisabled(!!b.disabled);
  // Application emojis only: a missing one shows the text label, never a Unicode emoji.
  const emoji = getEmojiRecord(b.emojiKey);
  return emoji ? btn.setEmoji({ id: emoji.id, name: emoji.name }) : btn.setLabel(b.label);
}

/** A game's button grid. `null` cells become disabled spacers so the grid keeps its shape. */
export function buildButtonRows(customIdFor: (action: string) => string, rows: (GameButton | null)[][]): ActionRowBuilder<ButtonBuilder>[] {
  if (rows.length > MAX_ROWS || rows.some((r) => r.length > MAX_PER_ROW)) {
    throw new Error(`A game's buttons must fit ${MAX_ROWS} rows of ${MAX_PER_ROW}.`);
  }
  let spacers = 0;
  return rows.map((row) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      row.map((cell) =>
        cell
          ? button(customIdFor(cell.action), cell)
          : new ButtonBuilder()
            .setCustomId(customIdFor(`pad${spacers++}`))
            .setStyle(ButtonStyle.Secondary)
            .setLabel(SPACER_LABEL)
            .setDisabled(true),
      ),
    ),
  );
}
