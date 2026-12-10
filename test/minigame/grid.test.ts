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

describe("frame HUD", () => {
  const hud = "Spotted! Get out of sight · Moves 0/12 · Time left 3:00 · Smoke ready · Second chance ready";

  it("wraps a long HUD onto more lines instead of cutting it off", async () => {
    const narrow = await loadImage(await renderFrame({ ...spec, cols: 7, rows: 5, cellPx: 64, hud }));
    const short = await loadImage(await renderFrame({ ...spec, cols: 7, rows: 5, cellPx: 64, hud: "Moves 0/12" }));
    expect(narrow.height).toBeGreaterThan(short.height);
  });

  it("keeps a single line when the HUD fits", async () => {
    const wide = await loadImage(await renderFrame({ ...spec, cols: 13, rows: 9, cellPx: 64, hud: "Moves 0/26 · Time left 3:00 · Smoke ready" }));
    expect(wide.height).toBe(9 * 64 + 28);
  });
});

describe("frame labels", () => {
  it("draws a small label in a cell's corner", async () => {
    const plain = await pixel(await renderFrame(spec), 2, 2);
    const labelled = await pixel(await renderFrame({ ...spec, labels: [{ x: 0, y: 0, text: "3" }] }), 2, 2);
    expect(labelled).not.toEqual(plain);
  });
});
