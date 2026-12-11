import type { FrameCone, FrameSpec, FrameSprite, FrameTint } from "./frameRenderer";

// In-between frames for one move: things that exist in both frames slide from
// the old cell to the new one; things that appear or vanish fade. Matching is
// by sprite id, or by asset and cell for sprites without one (static props).

const spriteKey = (s: FrameSprite) => s.id ?? `${s.asset}@${s.x},${s.y}`;
const tintKey = (t: FrameTint) => `${t.color}@${t.x},${t.y}`;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** A jump further than this (a wrap-around, a respawn) cross-fades instead of sliding across the board. */
const MAX_SLIDE = 2;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

function spritesAt(from: FrameSprite[], to: FrameSprite[], t: number, step: number): FrameSprite[] {
  const near = (a: FrameSprite, b: FrameSprite) => Math.abs(a.x - b.x) <= MAX_SLIDE && Math.abs(a.y - b.y) <= MAX_SLIDE;
  const toByKey = new Map(to.map((s) => [spriteKey(s), s]));
  const before = new Map(from.filter((s) => { const n = toByKey.get(spriteKey(s)); return n && near(s, n); }).map((s) => [spriteKey(s), s]));
  const after = new Set(before.keys());
  const out: FrameSprite[] = [];
  // Vanishing sprites first, so arriving ones draw over them.
  for (const s of from) if (!after.has(spriteKey(s))) out.push({ ...s, alpha: (s.alpha ?? 1) * (1 - t) });
  for (const s of to) {
    const old = before.get(spriteKey(s));
    const moved = old && (old.x !== s.x || old.y !== s.y);
    out.push(old
      ? { ...s, x: lerp(old.x, s.x, t), y: lerp(old.y, s.y, t), ...(moved && s.walk ? { asset: s.walk[step % 2] } : {}) }
      : { ...s, alpha: (s.alpha ?? 1) * t });
  }
  return out;
}

function tintsAt(from: FrameTint[], to: FrameTint[], t: number): FrameTint[] {
  const before = new Set(from.map(tintKey));
  const after = new Set(to.map(tintKey));
  return [
    ...from.filter((x) => !after.has(tintKey(x))).map((x) => ({ ...x, alpha: (x.alpha ?? 1) * (1 - t) })),
    ...to.map((x) => (before.has(tintKey(x)) ? x : { ...x, alpha: (x.alpha ?? 1) * t })),
  ];
}

/** Cones with the same id slide and turn (shortest way round); the rest fade. */
function conesAt(from: FrameCone[], to: FrameCone[], t: number): FrameCone[] {
  const key = (c: FrameCone) => c.id ?? `${c.x},${c.y},${c.angle}`;
  const old = new Map(from.map((c) => [key(c), c]));
  const kept = new Set(to.map(key));
  const turn = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
  return [
    ...from.filter((c) => !kept.has(key(c))).map((c) => ({ ...c, alpha: (c.alpha ?? 1) * (1 - t) })),
    ...to.map((c) => {
      const o = old.get(key(c));
      return o
        ? { ...c, x: lerp(o.x, c.x, t), y: lerp(o.y, c.y, t), angle: turn(o.angle, c.angle), cells: [...o.cells, ...c.cells] }
        : { ...c, alpha: (c.alpha ?? 1) * t };
    }),
  ];
}

/** `steps` frames moving from `from` to `to`; the last one equals `to`. Text (HUD, labels) is the new frame's. */
export function tweenFrames(from: FrameSpec, to: FrameSpec, steps: number): FrameSpec[] {
  return Array.from({ length: steps }, (_, i) => {
    const t = ease((i + 1) / steps);
    if (i === steps - 1) return to;
    return { ...to, sprites: spritesAt(from.sprites, to.sprites, t, i), tints: tintsAt(from.tints, to.tints, t), cones: conesAt(from.cones ?? [], to.cones ?? [], t) };
  });
}

/** Whether two frames can be animated: same board and size. */
export const canTween = (from: FrameSpec, to: FrameSpec) =>
  from.background === to.background && from.cols === to.cols && from.rows === to.rows && from.cellPx === to.cellPx;
