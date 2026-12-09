import { createCanvas, Image } from "canvas";
import type { Room } from "./types";

// Room backgrounds are composed from per-theme floor and wall tiles laid on
// the room grid, so walls always sit exactly where the rules put them.

export const BG_CELL_PX = 64;
/** The floor tile spans 2×2 cells so its detail repeats less often. */
const FLOOR_SPAN = 2;
const FLAT_FLOOR = "#3f4148";
const FLAT_WALL = "#17181d";

export type HeistTheme = "warehouse" | "estate" | "vault";

const THEME_BY_CRIME: Record<string, HeistTheme> = {
  bait_warehouse_heist: "warehouse",
  eclipse_night_rob: "estate",
  bank_vault_heist: "vault",
};

export function themeOf(room: Room): HeistTheme {
  return THEME_BY_CRIME[room.crimeKey];
}

export const tileAsset = (theme: HeistTheme, kind: "floor" | "wall") => `heist_tile_${theme}_${kind}`;

/** A missing tile falls back to a flat colour, so a background can be built before its art exists. */
export async function composeRoomBackground(room: Room, tiles: { floor: Image | null; wall: Image | null }): Promise<Buffer> {
  const canvas = createCanvas(room.width * BG_CELL_PX, room.height * BG_CELL_PX);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  const span = BG_CELL_PX * FLOOR_SPAN;
  for (let y = 0; y < room.height; y += FLOOR_SPAN) {
    for (let x = 0; x < room.width; x += FLOOR_SPAN) {
      if (tiles.floor) ctx.drawImage(tiles.floor, x * BG_CELL_PX, y * BG_CELL_PX, span, span);
      else { ctx.fillStyle = FLAT_FLOOR; ctx.fillRect(x * BG_CELL_PX, y * BG_CELL_PX, span, span); }
    }
  }

  room.cells.forEach((row, y) => row.forEach((cell, x) => {
    if (cell !== "wall") return;
    if (tiles.wall) ctx.drawImage(tiles.wall, x * BG_CELL_PX, y * BG_CELL_PX, BG_CELL_PX, BG_CELL_PX);
    else { ctx.fillStyle = FLAT_WALL; ctx.fillRect(x * BG_CELL_PX, y * BG_CELL_PX, BG_CELL_PX, BG_CELL_PX); }
  }));

  return canvas.toBuffer("image/png");
}
