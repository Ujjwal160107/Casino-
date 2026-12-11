import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import { renderFrame, renderMove, type FrameSpec } from "../frameRenderer";
import { canTween } from "../frameTween";
import { buildButtonRows, gameCustomId } from "./buttons";
import type { EngineRun, GameResult, GameView } from "./types";

const FRAME_FILE = "game.png";
const MOVE_FILE = "game.gif";
/** End cards are drawn at this size from the game's end art. */
const END_CARD = { cols: 12, rows: 7, cellPx: 64 };

export interface GamePayload {
  components: (ContainerBuilder | ActionRowBuilder<ButtonBuilder>)[];
  files: AttachmentBuilder[];
  flags: MessageFlags.IsComponentsV2;
}

async function frameAttachment(spec: FrameSpec): Promise<AttachmentBuilder | null> {
  try {
    return new AttachmentBuilder(await renderFrame(spec), { name: FRAME_FILE });
  } catch (err) {
    console.error("minigame: frame render failed, sending text only:", err);
    return null;
  }
}

/** An animated move when there is a matching previous frame; a still frame otherwise or if the GIF fails. */
async function moveAttachment(spec: FrameSpec, before?: FrameSpec): Promise<AttachmentBuilder | null> {
  if (before && canTween(before, spec)) {
    try {
      return new AttachmentBuilder(await renderMove(before, spec), { name: MOVE_FILE });
    } catch (err) {
      console.error("minigame: move animation failed, sending a still frame:", err);
    }
  }
  return frameAttachment(spec);
}

function gallery(file: AttachmentBuilder): MediaGalleryBuilder {
  return new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${file.name}`));
}

/**
 * The live screen, animated from `before` when given. A render failure keeps
 * the buttons playable and prints the HUD instead.
 */
export async function buildGamePayload(heading: string, run: EngineRun, view: GameView, before?: FrameSpec): Promise<GamePayload> {
  const file = await moveAttachment(view.frame, before);
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${heading}\n${view.hint}`),
  );
  if (file) container.addMediaGalleryComponents(gallery(file));
  else container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`The picture failed to draw. ${view.frame.hud}`));

  const rows = buildButtonRows((a) => gameCustomId(run.host, run.ownerId, run.runId, run.turn, a), view.rows);
  return { components: [container, ...rows], files: file ? [file] : [], flags: MessageFlags.IsComponentsV2 };
}

/** The end card: the game's end art (if any), its headline, and the host's result text. */
export async function buildEndPayload(heading: string, result: GameResult, body: string): Promise<GamePayload> {
  const file = result.endArt
    ? await frameAttachment({ background: result.endArt, ...END_CARD, tints: [], sprites: [], hud: result.headline })
    : null;
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${heading}: ${result.headline}`),
  );
  if (file) container.addMediaGalleryComponents(gallery(file));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  return { components: [container], files: file ? [file] : [], flags: MessageFlags.IsComponentsV2 };
}

/** Every component Discord counts toward its cap of 40, nested ones included. */
export function componentCount(payload: { components: { toJSON(): unknown }[] }): number {
  const count = (node: unknown): number => {
    if (Array.isArray(node)) return node.reduce((n, c) => n + count(c), 0);
    if (!node || typeof node !== "object") return 0;
    const obj = node as Record<string, unknown>;
    return (typeof obj.type === "number" ? 1 : 0) + count(obj.components) + count(obj.items) + count(obj.accessory);
  };
  return count(payload.components.map((c) => c.toJSON()));
}
