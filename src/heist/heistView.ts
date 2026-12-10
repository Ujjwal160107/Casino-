import {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import { renderFrame, FrameSpec, FrameSprite } from "../minigame/frameRenderer";
import { buildDpadRows, DpadButton } from "../minigame/dpad";
import { applicationEmojiName } from "../utils/applicationEmojiNames";
import type { CrimeRun } from "../services/crimeRunService";
import { getRoom } from "./rooms";
import { ALARM_MS, previewGuards, visibleCells } from "./rules";
import {
  END_CAUGHT, END_ESCAPED, EXIT, GEM, GUARD_ALERT, HEIST_APPLICATION_EMOJI_PREFIX, SMOKE,
  coverSprite, fortunaSprite, guardNextSprite, guardSprite,
} from "./heistAssets";
import type { HeistOutcome, HeistState, Room } from "./types";

const CELL_PX = 64;
const CONE_TINT = "rgba(255, 214, 90, 0.22)";
const NEXT_CONE_TINT = "rgba(255, 214, 90, 0.1)";
const SPOTTED_TINT = "rgba(235, 64, 52, 0.45)";
const GRID = "rgba(255, 255, 255, 0.14)";
const FRAME_FILE = "heist.png";
const HEIST_FLAGS = MessageFlags.IsComponentsV2;

export function heistCustomId(ownerId: string, runId: string, turn: number, action: string): string {
  return `crime:hz:${ownerId}:${runId}:${turn}:${action}`;
}

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function heistFrameSpec(state: HeistState, room: Room): FrameSpec {
  const sprites: FrameSprite[] = [];
  room.cells.forEach((row, y) => row.forEach((cell, x) => {
    if (cell === "cover") sprites.push({ asset: coverSprite(room.id), x, y });
    if (cell === "exit") sprites.push({ asset: EXIT, x, y });
  }));
  if (state.gem) sprites.push({ asset: GEM, ...state.gem });
  for (const g of state.guards) {
    sprites.push({ asset: guardSprite(g.facing), ...g.pos });
    // A "?" when the guard is about to turn, otherwise an arrow for its next step.
    sprites.push({ asset: g.next !== g.facing ? GUARD_ALERT : guardNextSprite(g.next), ...g.pos, badge: true });
    if (state.blindTurns > 0) sprites.push({ asset: SMOKE, ...g.pos, alpha: 0.85 });
  }
  sprites.push({ asset: fortunaSprite(state.facing, state.hasGem), ...state.fortuna });

  // Current cones, then a fainter tint for cells the guards will see after their next step.
  const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const nowCells = state.blindTurns > 0 ? [] : state.guards.flatMap((g) => visibleCells(g, room));
  const lit = new Set(nowCells.map(key));
  const nextCells = state.blindTurns > 0
    ? []
    : previewGuards(state, room).flatMap((g) => visibleCells(g, room)).filter((p) => !lit.has(key(p)));
  const tints = [
    ...nowCells.map((p) => ({ ...p, color: CONE_TINT })),
    ...[...new Map(nextCells.map((p) => [key(p), p])).values()].map((p) => ({ ...p, color: NEXT_CONE_TINT })),
  ];
  // The warning came last turn: this is the move that has to break line of sight.
  const justSpotted = state.warnTurn !== undefined && state.warnTurn === state.turn - 1;
  if (justSpotted) tints.push({ ...state.fortuna, color: SPOTTED_TINT });

  return {
    background: room.background,
    cols: room.width,
    rows: room.height,
    cellPx: CELL_PX,
    tints,
    sprites,
    grid: GRID,
    hud: [
      ...(justSpotted ? ["Spotted! Get out of sight"] : []),
      `Moves ${state.moves}/${room.par}`,
      `Time left ${clock(ALARM_MS - state.activeMs)}`,
      `Smoke ${state.smokeLeft > 0 ? "ready" : "used"}`,
      `Second chance ${state.warned ? "used" : "ready"}`,
    ].join(" · "),
  };
}

const pad = (action: string, label: string, disabled = false): DpadButton => ({
  action,
  label,
  disabled,
  emojiKey: applicationEmojiName(HEIST_APPLICATION_EMOJI_PREFIX, action),
});

async function frameAttachment(spec: FrameSpec): Promise<AttachmentBuilder | null> {
  try {
    return new AttachmentBuilder(await renderFrame(spec), { name: FRAME_FILE });
  } catch (err) {
    console.error("heist: frame render failed, sending text only:", err);
    return null;
  }
}

/** The live map: title, frame and D-pad. A render failure keeps the buttons and says so in text. */
export async function buildHeistPayload(run: CrimeRun, crimeName: string) {
  const state = run.heist!;
  const room = getRoom(state.roomId)!;
  const spec = heistFrameSpec(state, room);
  const file = await frameAttachment(spec);

  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${crimeName}\nGrab the gem and get out the far side. Stay out of the lit cones.`),
  );
  if (file) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${FRAME_FILE}`)),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`The map failed to draw. ${spec.hud}`));
  }

  const rows = buildDpadRows((a) => heistCustomId(run.ownerId, run.runId, state.turn, a), {
    up: pad("up", "Up"),
    down: pad("down", "Down"),
    left: pad("left", "Left"),
    right: pad("right", "Right"),
    center: pad("smoke", "Smoke", state.smokeLeft <= 0),
  });

  return { components: [container, ...rows], files: file ? [file] : [], flags: HEIST_FLAGS };
}

/** The end card: illustrated art with a one-line result, the full text below. */
export async function buildHeistEndPayload(outcome: Exclude<HeistOutcome, "playing">, crimeName: string, body: string) {
  const escaped = outcome === "escaped" || outcome === "escaped_empty";
  const title = escaped ? "Escaped" : outcome === "alarm" ? "Alarm tripped" : "Caught";
  const file = await frameAttachment({
    background: escaped ? END_ESCAPED : END_CAUGHT,
    cols: 12,
    rows: 7,
    cellPx: CELL_PX,
    tints: [],
    sprites: [],
    hud: `${crimeName} · ${title}`,
  });

  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${crimeName}: ${title}`),
  );
  if (file) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${FRAME_FILE}`)),
    );
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));

  return { components: [container], files: file ? [file] : [], flags: HEIST_FLAGS };
}
