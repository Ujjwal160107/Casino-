import { createCanvas, loadImage, Canvas, Image, CanvasRenderingContext2D } from "canvas";
import { findAsset } from "../utils/assetPaths";
import { tweenFrames } from "./frameTween";
import { encodeGif } from "./gifEncoder";

// Generic minigame frame: a background, cell tints, cell sprites and a HUD
// strip, drawn to one PNG. Knows nothing about any particular game.

/** A badge draws at BADGE_SIZE of the cell in its top-right corner, over whatever fills the cell. */
/** `id` names the same thing across frames, so an animation can slide it between cells. */
/** `walk` holds two step poses an animation alternates while the sprite slides; still frames ignore it. */
export interface FrameSprite { id?: string; asset: string; x: number; y: number; alpha?: number; badge?: boolean; walk?: [string, string] }
export interface FrameTint { x: number; y: number; color: string; alpha?: number }
/** Short text (a number, a letter) drawn in a small box in a cell's top-left corner. */
export interface FrameLabel { x: number; y: number; text: string }
export interface FrameSpec {
  background: string;
  cols: number;
  rows: number;
  cellPx: number;
  tints: FrameTint[];
  sprites: FrameSprite[];
  hud: string;
  /** Colour of 1px lines between cells, drawn under the sprites. Omit for no grid. */
  grid?: string;
  labels?: FrameLabel[];
}

const HUD_PX = 28;
const HUD_LINE_PX = 20;
const HUD_FONT = "15px sans-serif";
const HUD_PAD = 10;
const BADGE_SIZE = 0.5;
// Images are cached by asset name for the life of the process; a missing file
// is cached as null so it is not looked up on every frame.
const cache = new Map<string, Promise<Image | null>>();

function image(name: string): Promise<Image | null> {
  let hit = cache.get(name);
  if (!hit) {
    const file = findAsset(name);
    hit = file ? loadImage(file).catch(() => null) : Promise.resolve(null);
    cache.set(name, hit);
  }
  return hit;
}

function placeholder(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = "#3a3f4b";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#8a90a0";
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.fillStyle = "#e6e6e6";
  ctx.font = `${Math.max(9, Math.floor(h / 5))}px sans-serif`;
  ctx.fillText(label.slice(0, 8), x + 3, y + h / 2);
}

// The HUD is " · "-separated parts; wrap between parts so none is cut off.
// Created on first use, not at import, so modules that mock canvas can still load this one.
let measureCtx: CanvasRenderingContext2D | null = null;
function wrapHud(hud: string, maxWidth: number): string[] {
  const measure = (measureCtx ??= createCanvas(1, 1).getContext("2d"));
  measure.font = HUD_FONT;
  const lines: string[] = [];
  for (const part of hud.split(" · ")) {
    const last = lines[lines.length - 1];
    const joined = last === undefined ? part : `${last} · ${part}`;
    if (last !== undefined && measure.measureText(joined).width <= maxWidth) lines[lines.length - 1] = joined;
    else lines.push(part);
  }
  return lines.length ? lines : [""];
}

/** Draws one frame to a canvas. Cell positions may be fractional (mid-slide). */
export async function drawFrame(spec: FrameSpec): Promise<Canvas> {
  const w = spec.cols * spec.cellPx;
  const h = spec.rows * spec.cellPx;
  const hudLines = wrapHud(spec.hud, w - 2 * HUD_PAD);
  const hudPx = HUD_PX + (hudLines.length - 1) * HUD_LINE_PX;
  const canvas = createCanvas(w, h + hudPx);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  const bg = await image(spec.background);
  if (bg) ctx.drawImage(bg, 0, 0, w, h);
  else placeholder(ctx, spec.background, 0, 0, w, h);

  for (const t of spec.tints) {
    ctx.globalAlpha = t.alpha ?? 1;
    ctx.fillStyle = t.color;
    ctx.fillRect(t.x * spec.cellPx, t.y * spec.cellPx, spec.cellPx, spec.cellPx);
  }
  ctx.globalAlpha = 1;

  if (spec.grid) {
    ctx.fillStyle = spec.grid;
    for (let c = 1; c < spec.cols; c++) ctx.fillRect(c * spec.cellPx, 0, 1, h);
    for (let r = 1; r < spec.rows; r++) ctx.fillRect(0, r * spec.cellPx, w, 1);
  }

  for (const s of spec.sprites) {
    const img = await image(s.asset);
    const size = s.badge ? Math.round(spec.cellPx * BADGE_SIZE) : spec.cellPx;
    const x = Math.round(s.x * spec.cellPx + spec.cellPx - size), y = Math.round(s.y * spec.cellPx);
    ctx.globalAlpha = s.alpha ?? 1;
    if (img) ctx.drawImage(img, x, y, size, size);
    else placeholder(ctx, s.asset.replace(/^heist_/, ""), x, y, size, size);
    ctx.globalAlpha = 1;
  }

  const labelPx = Math.round(spec.cellPx * 0.4);
  ctx.font = `bold ${Math.round(labelPx * 0.8)}px sans-serif`;
  for (const l of spec.labels ?? []) {
    const x = l.x * spec.cellPx + 2, y = l.y * spec.cellPx + 2;
    ctx.fillStyle = "rgba(10, 10, 14, 0.85)";
    ctx.fillRect(x, y, labelPx, labelPx);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(l.text, x + labelPx * 0.25, y + labelPx * 0.8);
  }

  ctx.fillStyle = "#14161c";
  ctx.fillRect(0, h, w, hudPx);
  ctx.fillStyle = "#f0f0f0";
  ctx.font = HUD_FONT;
  hudLines.forEach((line, i) => ctx.fillText(line, HUD_PAD, h + 19 + i * HUD_LINE_PX));
  return canvas;
}

export async function renderFrame(spec: FrameSpec): Promise<Buffer> {
  return (await drawFrame(spec)).toBuffer("image/png");
}

/** Frames per animated move and time per frame: about two thirds of a second in all. */
export const TWEEN_STEPS = 7;
export const TWEEN_FRAME_MS = 95;

/** A GIF of the move from one frame to the next, resting on the new frame. */
export async function renderMove(from: FrameSpec, to: FrameSpec): Promise<Buffer> {
  const frames = [];
  for (const spec of tweenFrames(from, to, TWEEN_STEPS)) {
    const canvas = await drawFrame(spec);
    frames.push({ data: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height });
  }
  return encodeGif(frames, TWEEN_FRAME_MS);
}
