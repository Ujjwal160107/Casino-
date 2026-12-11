import { GIFEncoder, applyPalette, quantize } from "gifenc";

// Encodes RGBA frames into a GIF that plays once and rests on its last frame.
// One palette (from the last frame, which is what stays on screen) is shared
// by every frame, and each frame after the first stores only the pixels that
// changed: unchanged pixels are transparent and show the frame underneath.

export interface RgbaFrame { data: Uint8ClampedArray; width: number; height: number }

/** Last palette slot, kept free for "unchanged since the previous frame". */
const SKIP = 255;
/** Never dispose: each frame draws over the previous one. */
const KEEP = 1;
/** The last frame holds this long, in case a client ignores "play once". */
export const HOLD_MS = 600_000;

export function encodeGif(frames: RgbaFrame[], frameMs: number): Buffer {
  if (!frames.length) throw new Error("encodeGif: no frames");
  const { width, height } = frames[0];
  const last = frames[frames.length - 1].data;
  const palette = quantize(new Uint8Array(last.buffer, last.byteOffset, last.byteLength), SKIP);
  while (palette.length < SKIP) palette.push([0, 0, 0]);
  palette.push([0, 0, 0]);

  const gif = GIFEncoder();
  let prev: Uint8Array | null = null;
  frames.forEach((f, i) => {
    const index = applyPalette(new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength), palette.slice(0, SKIP));
    let out = index;
    if (prev) {
      out = new Uint8Array(index.length);
      for (let p = 0; p < index.length; p++) out[p] = index[p] === prev[p] ? SKIP : index[p];
    }
    prev = index;
    const isLast = i === frames.length - 1;
    gif.writeFrame(out, width, height, {
      palette: i === 0 ? palette : undefined,
      delay: isLast ? HOLD_MS : frameMs,
      repeat: -1,
      transparent: i > 0,
      transparentIndex: SKIP,
      dispose: KEEP,
    });
  });
  gif.finish();
  return Buffer.from(gif.bytes());
}
