import fs from "fs";
import path from "path";
import { loadImage } from "canvas";
import { HEIST_ROOMS } from "../heist/rooms";
import { composeRoomBackground, themeOf, tileAsset } from "../heist/heistBackgrounds";
import { findAsset } from "../utils/assetPaths";

// Writes src/assets/heist_bg_<roomId>.png for every heist room from its theme's
// tiles. Re-run after adding or changing a tile:
//   npx ts-node src/scripts/buildHeistBackgrounds.ts

async function tile(name: string) {
  const file = findAsset(name);
  return file ? loadImage(file) : null;
}

async function main() {
  const out = path.resolve(__dirname, "..", "assets");
  for (const room of HEIST_ROOMS) {
    const theme = themeOf(room);
    const floor = await tile(tileAsset(theme, "floor"));
    const wall = await tile(tileAsset(theme, "wall"));
    fs.writeFileSync(path.join(out, `${room.background}.png`), await composeRoomBackground(room, { floor, wall }));
    console.log(`${room.background}.png  floor:${floor ? "tile" : "flat"}  wall:${wall ? "tile" : "flat"}`);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
