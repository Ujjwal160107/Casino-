import { describe, it, expect } from "vitest";
import { loadImage } from "canvas";
import { composeRoomBackground, BG_CELL_PX, themeOf } from "../../src/heist/heistBackgrounds";
import { getRoom, HEIST_ROOMS } from "../../src/heist/rooms";

describe("heist room backgrounds", () => {
  it("every room takes its level's tile theme", () => {
    expect(HEIST_ROOMS.map((r) => [r.id, themeOf(r)])).toEqual([
      ["warehouse_a", "warehouse"], ["warehouse_b", "warehouse"], ["estate_a", "estate"],
      ["estate_b", "estate"], ["vault_a", "vault"], ["vault_b", "vault"],
    ]);
  });

  it("is the room's size and draws walls exactly on wall cells", async () => {
    const room = getRoom("warehouse_a")!;
    const png = await composeRoomBackground(room, { floor: null, wall: null });
    const img = await loadImage(png);
    expect(img.width).toBe(room.width * BG_CELL_PX);
    expect(img.height).toBe(room.height * BG_CELL_PX);

    const { createCanvas } = await import("canvas");
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const at = (x: number, y: number) => [...ctx.getImageData(x * BG_CELL_PX + 32, y * BG_CELL_PX + 32, 1, 1).data].join();
    // (0,0) is a wall corner, (1,1) floor, (2,2) an inner wall.
    expect(at(0, 0)).toBe(at(2, 2));
    expect(at(1, 1)).not.toBe(at(0, 0));
  });
});
