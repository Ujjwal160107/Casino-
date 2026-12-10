import { readFileSync } from "fs";
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, TextDisplayBuilder,
} from "discord.js";
import { fmtCurrency } from "../utils/format";
import { findAsset } from "../utils/assetPaths";
import { DIFFICULTIES, fineRange, getLevel, levelsFor, type Difficulty, type HeistLevel } from "../heist/levels";
import { roomsForLevel } from "../heist/rooms";
import { gearName, gearStatus } from "./heistGear";

// The /crime screens: pick a difficulty, then a level, then start it from its
// preview. One message, edited in place.

const DIFFS: Difficulty[] = ["easy", "medium", "hard"];
const PREVIEW_FILE = "level.png";

export function heistCrimeId(ownerId: string, sessionId: string, action: string, arg?: string): string {
  return ["hc", ownerId, sessionId, action, ...(arg === undefined ? [] : [arg])].join(":");
}

export function parseHeistCrimeId(id: string): { ownerId: string; sessionId: string; action: string; arg?: string } | null {
  const [prefix, ownerId, sessionId, action, arg] = id.split(":");
  if (prefix !== "hc" || !ownerId || !sessionId || !action) return null;
  return { ownerId, sessionId, action, arg };
}

const button = (id: string, label: string, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const row = (...b: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(...b);
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const payRange = (levels: HeistLevel[]) => `${fmtCurrency(levels[0].pay.min)} to ${fmtCurrency(levels[levels.length - 1].pay.max)}`;

function obstacles(level: HeistLevel): string {
  const parts = [`${level.guards} guard${level.guards === 1 ? "" : "s"}`];
  if (level.cameras) parts.push(`${level.cameras} camera${level.cameras === 1 ? "" : "s"}`);
  if (level.lasers) parts.push(`${level.lasers} laser${level.lasers === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

export async function buildDifficultyScreen(userId: string, sessionId: string) {
  const lines: string[] = [];
  const buttons: ButtonBuilder[] = [];
  for (const d of DIFFS) {
    const def = DIFFICULTIES[d];
    const levels = levelsFor(d);
    const gear = await gearStatus(userId, d);
    const gearLine = gear.owned
      ? `${gearName(d)} ${gear.durability}/100 ×${gear.owned}`
      : `Locked. Buy ${gearName(d)} in /shop`;
    lines.push(`**${def.label}** · levels ${levels[0].id} to ${levels[levels.length - 1].id} · pays ${payRange(levels)}\n${gearLine}`);
    buttons.push(button(heistCrimeId(userId, sessionId, "diff", d), def.label, ButtonStyle.Primary, gear.owned === 0));
  }
  const container = new ContainerBuilder()
    .addTextDisplayComponents(text("## Pick a heist\nEach heist wears your gear by 10 durability. Get the gem and get out."))
    .addTextDisplayComponents(text(lines.join("\n\n")));
  return { components: [container, row(...buttons)], files: [] as AttachmentBuilder[], flags: MessageFlags.IsComponentsV2 as const };
}

export async function buildLevelScreen(userId: string, sessionId: string, d: Difficulty) {
  const levels = levelsFor(d);
  const lines = levels.map((l) => `**${l.id}. ${l.name}** · ${fmtCurrency(l.pay.min)} to ${fmtCurrency(l.pay.max)}\n${obstacles(l)}`);
  const container = new ContainerBuilder()
    .addTextDisplayComponents(text(`## ${DIFFICULTIES[d].label} heists\nNeeds ${gearName(d)}.`))
    .addTextDisplayComponents(text(lines.join("\n\n")));
  const levelButtons = levels.map((l) => button(heistCrimeId(userId, sessionId, "level", String(l.id)), `${l.id}. ${l.name}`));
  return {
    components: [container, row(...levelButtons), row(button(heistCrimeId(userId, sessionId, "home"), "Back"))],
    files: [] as AttachmentBuilder[],
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

export async function buildLevelPreview(userId: string, sessionId: string, levelId: number) {
  const level = getLevel(levelId);
  if (!level) throw new Error("That level doesn't exist.");
  const def = DIFFICULTIES[level.difficulty];
  const fine = fineRange(level);
  const container = new ContainerBuilder().addTextDisplayComponents(text(`## ${level.name}\n${obstacles(level)}`));

  // The level's first room, as the map will look (the room itself is picked at start).
  const art = findAsset(roomsForLevel(level.id)[0]?.background ?? "");
  const files = art ? [new AttachmentBuilder(readFileSync(art), { name: PREVIEW_FILE })] : [];
  if (art) container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PREVIEW_FILE}`)));

  container.addTextDisplayComponents(text([
    `**Pay:** ${fmtCurrency(level.pay.min)} to ${fmtCurrency(level.pay.max)} (+25% under par)`,
    `**Fine if caught:** ${fmtCurrency(fine.min)} to ${fmtCurrency(fine.max)}`,
    `**Jail if caught:** ${Math.round(def.jail.chance * 100)}% chance, ${Math.round(def.jail.seconds / 60)} min`,
    `**Gear:** ${gearName(level.difficulty)}, ${def.wear} durability`,
  ].join("\n")));
  return {
    components: [container, row(
      button(heistCrimeId(userId, sessionId, "start", String(level.id)), "Start", ButtonStyle.Success),
      button(heistCrimeId(userId, sessionId, "diff", level.difficulty), "Back"),
    )],
    files,
    flags: MessageFlags.IsComponentsV2 as const,
  };
}
