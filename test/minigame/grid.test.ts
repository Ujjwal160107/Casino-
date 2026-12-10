import { describe, it, expect } from "vitest";
import { createCanvas, loadImage } from "canvas";
import { renderFrame } from "../../src/minigame/frameRenderer";

const spec = { background: "missing_bg_for_grid_test", cols: 2, rows: 1, cellPx: 16, tints: [], sprites: [], hud: "" };

async function pixel(buf: Buffer, x: number, y: number) {
  const img = await loadImage(buf);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return [...ctx.getImageData(x, y, 1, 1).data];
}

describe("frame grid lines", () => {
  it("draws a line on the boundary between cells when the spec asks for one", async () => {
    const plain = await pixel(await renderFrame(spec), 16, 8);
    const grid = await pixel(await renderFrame({ ...spec, grid: "rgba(255, 0, 0, 1)" }), 16, 8);
    expect(grid).not.toEqual(plain);
    expect(grid[0]).toBe(255);
  });
});
