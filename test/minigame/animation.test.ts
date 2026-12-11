import { describe, it, expect } from "vitest";
import { tweenFrames, canTween } from "../../src/minigame/frameTween";
import { encodeGif, HOLD_MS } from "../../src/minigame/gifEncoder";
import { renderMove, TWEEN_STEPS, type FrameSpec } from "../../src/minigame/frameRenderer";
import { buildGamePayload } from "../../src/minigame/engine/view";

const base: FrameSpec = { background: "bg", cols: 4, rows: 3, cellPx: 16, tints: [], sprites: [], hud: "hud" };

describe("tweenFrames", () => {
  const from = { ...base, sprites: [{ id: "hero", asset: "a", x: 0, y: 0 }, { asset: "prop", x: 3, y: 2 }, { asset: "gone", x: 1, y: 1 }] };
  const to = { ...base, hud: "new", sprites: [{ id: "hero", asset: "b", x: 2, y: 0 }, { asset: "prop", x: 3, y: 2 }, { asset: "new", x: 2, y: 2 }] };
  const frames = tweenFrames(from, to, 4);

  it("ends exactly on the new frame", () => {
    expect(frames).toHaveLength(4);
    expect(frames[3]).toBe(to);
  });

  it("slides sprites with the same id and keeps static ones still", () => {
    const xs = frames.map((f) => f.sprites.find((s) => s.id === "hero")!.x);
    expect(xs[0]).toBeGreaterThan(0);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    for (const f of frames) expect(f.sprites.find((s) => s.asset === "prop")).toMatchObject({ x: 3, y: 2 });
    expect(frames[0].hud).toBe("new");
  });

  it("fades out what vanished and fades in what appeared", () => {
    const gone = frames.slice(0, 3).map((f) => f.sprites.find((s) => s.asset === "gone")!.alpha!);
    const fresh = frames.slice(0, 3).map((f) => f.sprites.find((s) => s.asset === "new")!.alpha!);
    expect(gone[0]).toBeGreaterThan(gone[2]);
    expect(fresh[0]).toBeLessThan(fresh[2]);
  });

  it("fades tints that change and leaves unchanged ones alone", () => {
    const a = { ...base, tints: [{ x: 0, y: 0, color: "red" }, { x: 1, y: 0, color: "red" }] };
    const b = { ...base, tints: [{ x: 0, y: 0, color: "red" }, { x: 2, y: 0, color: "red" }] };
    const mid = tweenFrames(a, b, 3)[1];
    expect(mid.tints.find((t) => t.x === 0)!.alpha).toBeUndefined();
    expect(mid.tints.find((t) => t.x === 1)!.alpha).toBeGreaterThan(0);
    expect(mid.tints.find((t) => t.x === 2)!.alpha).toBeGreaterThan(0);
  });

  it("only animates between frames of the same board", () => {
    expect(canTween(base, { ...base, hud: "x" })).toBe(true);
    expect(canTween(base, { ...base, cols: 5 })).toBe(false);
    expect(canTween(base, { ...base, background: "other" })).toBe(false);
  });
});

describe("encodeGif", () => {
  const solid = (r: number) => ({ width: 2, height: 2, data: new Uint8ClampedArray([r, 0, 0, 255, r, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]) });

  it("writes a GIF that plays once and holds the last frame", () => {
    const gif = encodeGif([solid(200), solid(100), solid(50)], 70);
    expect(gif.subarray(0, 6).toString("latin1")).toBe("GIF89a");
    // No NETSCAPE loop block means the animation plays once.
    expect(gif.includes(Buffer.from("NETSCAPE2.0", "latin1"))).toBe(false);
    // Graphic control blocks: 0x21 0xF9 0x04 <flags> <delay lo> <delay hi>.
    const delays: number[] = [];
    for (let i = 0; i < gif.length - 6; i++) if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) delays.push(gif[i + 4] | (gif[i + 5] << 8));
    expect(delays).toEqual([7, 7, Math.round(HOLD_MS / 10) & 0xffff]);
  });
});

describe("animated moves on the game screen", () => {
  const run = { runId: "r", ownerId: "o", host: "work" as const, gameId: "g", turn: 1, state: {}, hostData: {} };
  const view = { hint: "h", frame: { ...base, sprites: [{ id: "hero", asset: "a", x: 1, y: 0 }] }, rows: [] };

  it("sends a GIF when there is a previous frame of the same board", async () => {
    const payload = await buildGamePayload("Game", run, view, { ...base, sprites: [{ id: "hero", asset: "a", x: 0, y: 0 }] });
    expect(payload.files.map((f) => f.name)).toEqual(["game.gif"]);
    expect(JSON.stringify(payload.components[0].toJSON())).toContain("attachment://game.gif");
  });

  it("sends a still PNG without one", async () => {
    const payload = await buildGamePayload("Game", run, view);
    expect(payload.files.map((f) => f.name)).toEqual(["game.png"]);
  });

  it("renders TWEEN_STEPS frames per move", async () => {
    const gif = await renderMove({ ...base }, { ...base, hud: "next" });
    let frames = 0;
    for (let i = 0; i < gif.length - 2; i++) if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) frames++;
    expect(frames).toBe(TWEEN_STEPS);
  });
});

describe("tween jumps", () => {
  it("cross-fades a sprite that jumps across the board instead of sliding it", () => {
    const from = { ...base, sprites: [{ id: "car", asset: "c", x: 3, y: 0 }] };
    const to = { ...base, sprites: [{ id: "car", asset: "c", x: 0, y: 0 }] };
    const mid = tweenFrames(from, to, 3)[1].sprites;
    expect(mid.map((s) => s.x).sort()).toEqual([0, 3]);
    expect(mid.every((s) => s.alpha! > 0 && s.alpha! < 1)).toBe(true);
  });
});

describe("walk poses", () => {
  it("alternates step poses on a sliding sprite and rests on its standing pose", () => {
    const from = { ...base, sprites: [{ id: "hero", asset: "stand", walk: ["w1", "w2"] as [string, string], x: 0, y: 0 }] };
    const to = { ...base, sprites: [{ id: "hero", asset: "stand", walk: ["w1", "w2"] as [string, string], x: 1, y: 0 }] };
    const assets = tweenFrames(from, to, 5).map((f) => f.sprites[0].asset);
    expect(assets).toEqual(["w1", "w2", "w1", "w2", "stand"]);
  });

  it("a sprite that stays put keeps its standing pose", () => {
    const still = { ...base, sprites: [{ id: "hero", asset: "stand", walk: ["w1", "w2"] as [string, string], x: 1, y: 1 }] };
    expect(tweenFrames(still, { ...still, hud: "x" }, 4).every((f) => f.sprites[0].asset === "stand")).toBe(true);
  });
});

describe("sight wedges", () => {
  it("a wedge with the same id turns the short way round and ends on the new angle", () => {
    const cone = (angle: number) => ({ id: "g", x: 1, y: 1, angle, reach: 3, cells: [{ x: 2, y: 1 }] });
    const frames = tweenFrames({ ...base, cones: [cone(Math.PI)] }, { ...base, cones: [cone(-Math.PI / 2)] }, 4);
    const mid = frames[1].cones![0].angle;
    // From left (PI) to up (-PI/2) the short way passes through -3PI/4 (or 5PI/4), never through 0.
    expect(Math.cos(mid)).toBeLessThan(0);
    expect(frames[3].cones![0].angle).toBe(-Math.PI / 2);
  });
});
