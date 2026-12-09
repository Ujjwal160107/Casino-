import { describe, it, expect, vi } from "vitest";

vi.mock("canvas", async (importOriginal) => {
  const real = await importOriginal<typeof import("canvas")>();
  return { ...real, loadImage: vi.fn(real.loadImage) };
});

import { loadImage } from "canvas";
import { renderFrame, FrameSpec } from "../../src/minigame/frameRenderer";

const pngWidth = (b: Buffer) => b.readUInt32BE(16);
const isPng = (b: Buffer) => b.subarray(1, 4).toString() === "PNG";

const spec = (over: Partial<FrameSpec> = {}): FrameSpec => ({
  background: "bear",
  cols: 9,
  rows: 7,
  cellPx: 48,
  tints: [{ x: 2, y: 3, color: "rgba(255,220,80,0.25)" }],
  sprites: [{ asset: "fox", x: 1, y: 1 }],
  hud: "Moves 0/18",
  ...over,
});

describe("renderFrame", () => {
  it("draws a badge sprite small in the cell's top-right corner", async () => {
    const { createCanvas } = await import("canvas");
    const pixel = async (png: Buffer, px: number, py: number) => {
      const img = await (await import("canvas")).loadImage(png);
      const c = createCanvas(img.width, img.height); const x = c.getContext("2d"); x.drawImage(img, 0, 0);
      return [...x.getImageData(px, py, 1, 1).data].join();
    };
    // "missing_badge" has no art, so the renderer draws its placeholder box where the sprite goes.
    const plain = await renderFrame(spec({ tints: [], sprites: [] }));
    const badged = await renderFrame(spec({ tints: [], sprites: [{ asset: "missing_badge", x: 1, y: 1, badge: true }] }));
    expect(await pixel(badged, 48 + 4, 48 + 44)).toBe(await pixel(plain, 48 + 4, 48 + 44)); // bottom-left untouched
    expect(await pixel(badged, 48 + 40, 48 + 8)).not.toBe(await pixel(plain, 48 + 40, 48 + 8)); // top-right drawn
  });

  it("returns a PNG of cols*cellPx width", async () => {
    const png = await renderFrame(spec());
    expect(isPng(png)).toBe(true);
    expect(pngWidth(png)).toBe(9 * 48);
  });

  it("with a missing asset still returns a PNG", async () => {
    const png = await renderFrame(spec({ background: "no_such_bg", sprites: [{ asset: "no_such_sprite", x: 0, y: 0 }] }));
    expect(isPng(png)).toBe(true);
  });

  it("reuses the cached background", async () => {
    vi.mocked(loadImage).mockClear();
    await renderFrame(spec({ background: "wolf", sprites: [] }));
    await renderFrame(spec({ background: "wolf", sprites: [] }));
    expect(vi.mocked(loadImage).mock.calls.filter((c) => String(c[0]).includes("wolf"))).toHaveLength(1);
  });
});
