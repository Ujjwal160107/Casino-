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
