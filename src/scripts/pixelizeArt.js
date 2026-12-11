// Turns AI-generated art into clean pixel art for the bot. See usage below.
// node src/scripts/pixelizeArt.js <in> <out> <mode> [grid] [scale]
// modes: magenta | green (chroma key sprite), tile, tileclean (tile with no logo patch), card
// Every output: key/crop the background + Gemini logo away, rebuild on a true
// pixel grid, snap to one shared 32-colour palette (ENDESGA 32), upscale nearest.
const { createCanvas, loadImage } = require("canvas");
const fs = require("fs");
const PAL = "be4a2f d77643 ead4aa e4a672 b86f50 733e39 3e2731 a22633 e43b44 f77622 feae34 fee761 63c74d 3e8948 265c42 193c3e 124e89 0099db 2ce8f5 ffffff c0cbdc 8b9bb4 5a6988 3a4466 262b44 181425 ff0044 68386c b55088 f6757a e8b796 c28569 1f1f24 2e2e36 45454f 63636e 8a8a94"
  .split(" ").map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
// perceptual-ish distance (redmean)
function nearest(r, g, b) {
  let best = PAL[0], bd = Infinity;
  for (const p of PAL) {
    const rm = (r + p[0]) / 2, dr = r - p[0], dg = g - p[1], db = b - p[2];
    const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
const isKey = {
  alpha: () => false,
  magenta: (r, g, b) => r > 140 && b > 140 && g < 120 && Math.abs(r - b) < 100,
  green: (r, g, b) => g > 150 && r < 140 && b < 140 && g - Math.max(r, b) > 60,
};
(async () => {
  let [, , inp, out, mode, gridArg, scaleArg] = process.argv;
  const img = await loadImage(inp);
  let W = img.width, H = img.height;
  const c = createCanvas(W, H), x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  let d = x.getImageData(0, 0, W, H), p = d.data;
  let crop = { x: 0, y: 0, w: W, h: H };

  if (isKey[mode]) {
    for (let i = 0; i < p.length; i += 4) if (isKey[mode](p[i], p[i + 1], p[i + 2])) p[i + 3] = 0;
    // logo: always bottom-right; the subject is centred and never reaches it
    for (let y = Math.floor(H * 0.82); y < H; y++) for (let xx = Math.floor(W * 0.82); xx < W; xx++) p[(y * W + xx) * 4 + 3] = 0;
    x.putImageData(d, 0, 0);
    // trim to the subject, square it
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (p[(y * W + xx) * 4 + 3] > 0) { x0 = Math.min(x0, xx); x1 = Math.max(x1, xx); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const side = Math.max(x1 - x0, y1 - y0) * 1.08;
    crop = { x: (x0 + x1) / 2 - side / 2, y: (y0 + y1) / 2 - side / 2, w: side, h: side };
  } else if (mode === "card") {
    crop = { x: 0, y: 0, w: W * 0.84, h: H * 0.84 }; // logo corner cut off
  }

  if (mode === "tileclean") mode = "tile-nopatch";
  const grid = Number(gridArg) || (mode === "card" ? 160 : 32);
  const gw = grid, gh = mode === "card" ? Math.round(grid * crop.h / crop.w) : grid;
  // box-average each grid cell from the source (opaque pixels only)
  const src = x.getImageData(0, 0, W, H).data;
  const small = createCanvas(gw, gh), sx = small.getContext("2d"), sd = sx.createImageData(gw, gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const ax = crop.x + (gx * crop.w) / gw, bx = crop.x + ((gx + 1) * crop.w) / gw;
    const ay = crop.y + (gy * crop.h) / gh, by = crop.y + ((gy + 1) * crop.h) / gh;
    let r = 0, g = 0, b = 0, n = 0, tot = 0;
    for (let y = Math.max(0, Math.floor(ay)); y < Math.min(H, Math.ceil(by)); y++)
      for (let xx = Math.max(0, Math.floor(ax)); xx < Math.min(W, Math.ceil(bx)); xx++) {
        tot++; const i = (y * W + xx) * 4; if (src[i + 3] < 128) continue;
        r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
      }
    const o = (gy * gw + gx) * 4;
    if (n === 0 || n < tot * 0.45) { sd.data[o + 3] = 0; continue; }
    const q = nearest(r / n, g / n, b / n);
    sd.data[o] = q[0]; sd.data[o + 1] = q[1]; sd.data[o + 2] = q[2]; sd.data[o + 3] = 255;
  }
  if (mode === "tile") {
    // logo patch: the bottom-right corner cells take the cells one quarter-tile to the left (pattern repeats)
    const from = Math.floor(gw * 0.8), shift = Math.floor(gw / 4);
    for (let gy = Math.floor(gh * 0.8); gy < gh; gy++) for (let gx = from; gx < gw; gx++)
      for (let k = 0; k < 4; k++) sd.data[(gy * gw + gx) * 4 + k] = sd.data[(gy * gw + gx - shift) * 4 + k];
  }
  sx.putImageData(sd, 0, 0);
  const scale = Number(scaleArg || 4);
  const big = createCanvas(gw * scale, gh * scale), bx2 = big.getContext("2d");
  bx2.imageSmoothingEnabled = false; bx2.drawImage(small, 0, 0, gw * scale, gh * scale);
  fs.writeFileSync(out, big.toBuffer("image/png"));
  console.log(out.split("/").pop(), `${gw}x${gh} grid -> ${gw * scale}x${gh * scale}`);
})();
