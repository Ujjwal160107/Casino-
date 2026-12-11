import { describe, it, expect } from "vitest";
import { heistFrameSpec } from "../../src/heist/heistView";
import { heistGame } from "../../src/heist/heistGame";
import { buildEndPayload, buildGamePayload, componentCount } from "../../src/minigame/engine/view";
import { HEIST_EMOJI_ASSETS, HEIST_APPLICATION_EMOJI_PREFIX } from "../../src/heist/heistAssets";
import { APPLICATION_EMOJI_FAMILIES, assertFamilyRegistry } from "../../src/utils/applicationEmojiFamilies";
import { applicationEmojiName } from "../../src/utils/applicationEmojiNames";
import { getRoom } from "../../src/heist/rooms";
import type { HeistState } from "../../src/heist/types";
import type { EngineRun } from "../../src/minigame/engine/types";

const room = getRoom("warehouse_a")!;
const base: HeistState = {
  roomId: room.id,
  turn: 3,
  fortuna: { x: 0, y: 3 },
  facing: "right",
  guards: [{ pos: { x: 5, y: 3 }, facing: "left", next: "left" }],
  gem: { x: 6, y: 5 },
  hasGem: false,
  smokeLeft: 1,
  blindTurns: 0,
  moves: 4,
  activeMs: 30_000,
  lastEventAt: 0,
  outcome: "playing",
};

describe("heist view", () => {
  it("guards show a red sight wedge only while not blind", () => {
    expect(heistFrameSpec(base, room).cones!.some((c) => !c.faint && c.cells.length > 0)).toBe(true);
    expect(heistFrameSpec({ ...base, blindTurns: 2 }, room).cones).toHaveLength(0);
  });

  it("a guard with next different from facing gets the alert sprite", () => {
    const calm = heistFrameSpec(base, room).sprites.map((s) => s.asset);
    expect(calm).not.toContain("heist_guard_alert");
    const turning = heistFrameSpec({ ...base, guards: [{ ...base.guards[0], next: "up" }] }, room).sprites;
    expect(turning).toContainEqual(expect.objectContaining({ asset: "heist_guard_alert", x: 5, y: 3 }));
  });

  it("Fortuna uses the gem sprite once she has the gem", () => {
    const assets = heistFrameSpec({ ...base, hasGem: true, gem: null }, room).sprites.map((s) => s.asset);
    expect(assets).toContain("heist_fortuna_right_gem");
    expect(assets).not.toContain("heist_gem");
  });

  // A guard on warehouse_a's top lane, walking left onto open floor.
  const walker = { ...base, guards: [{ pos: { x: 5, y: 1 }, facing: "left" as const, next: "left" as const }] };

  it("each guard not about to turn wears an arrow badge for its next step", () => {
    const sprites = heistFrameSpec(walker, room).sprites;
    expect(sprites).toContainEqual({ id: "guard-0-next", asset: "heist_emoji_left", x: 5, y: 1, badge: true });
  });

  it("names Fortuna and each guard so a move slides them", () => {
    const ids = heistFrameSpec(walker, room).sprites.map((s) => s.id).filter(Boolean);
    expect(ids).toContain("fortuna");
    expect(ids).toContain("guard-0");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("a guard about to turn shows the ? instead of an arrow", () => {
    const sprites = heistFrameSpec({ ...base, guards: [{ ...base.guards[0], next: "up" }] }, room).sprites;
    expect(sprites.filter((s) => s.badge).map((s) => s.asset)).toEqual(["heist_guard_alert"]);
  });

  it("shows the guard's next sight as a faint wedge over cells it doesn't see yet", () => {
    const cones = heistFrameSpec(walker, room).cones!;
    const now = cones.filter((c) => !c.faint).flatMap((c) => c.cells);
    const next = cones.filter((c) => c.faint).flatMap((c) => c.cells);
    expect(now.length).toBeGreaterThan(0);
    // The guard steps to (4,1), so its next cone reaches (2,1): beyond today's.
    expect(next).toContainEqual(expect.objectContaining({ x: 2, y: 1 }));
    for (const t of next) expect(now.some((n) => n.x === t.x && n.y === t.y)).toBe(false);
  });

  it("no cones at all, current or next, while smoke blinds the guards", () => {
    expect(heistFrameSpec({ ...base, blindTurns: 2 }, room).cones).toHaveLength(0);
  });

  it("draws faint grid lines so cells are easy to read", () => {
    expect(heistFrameSpec(base, room).grid).toMatch(/^rgba\(/);
  });

  it("a fresh warning shows in the HUD and tints Fortuna's cell red", () => {
    const spec = heistFrameSpec({ ...base, warned: true, warnTurn: 2 }, room);
    expect(spec.hud).toContain("Spotted");
    expect(spec.tints).toContainEqual(expect.objectContaining({ x: 0, y: 3, color: expect.stringContaining("235, 64, 52") }));
    expect(heistFrameSpec({ ...base, warned: true, warnTurn: 0 }, room).hud).not.toContain("Spotted");
  });

  it("HUD shows moves, par, time left and smoke", () => {
    expect(heistFrameSpec(base, room).hud).toBe(`Moves 4/${room.par} · Time left 2:30 · Smoke ready · Second chance ready`);
    expect(heistFrameSpec({ ...base, smokeLeft: 0 }, room).hud).toContain("Smoke used");
  });

  it("the live screen stays under 40 components and carries the frame and D-pad", async () => {
    const run: EngineRun = { runId: "r1", ownerId: "o1", host: "crime", gameId: "heist", turn: 3, state: base, hostData: {} };
    const payload = await buildGamePayload("Bait Warehouse Heist", run, heistGame.view(base));
    expect(componentCount(payload)).toBeLessThan(40);
    expect(payload.files).toHaveLength(1);
    const ids = JSON.stringify(payload.components.map((c) => c.toJSON()));
    expect(ids).toContain("game:crime:o1:r1:3:up");
    expect(ids).toContain("game:crime:o1:r1:3:smoke");
  });

  it("the end card draws the heist's end art", async () => {
    const result = heistGame.result({ ...base, outcome: "caught" })!;
    const payload = await buildEndPayload("Bait Warehouse Heist", result, "Fined 120,000");
    expect(payload.files).toHaveLength(1);
  });

  it("the heist emoji family is registered with valid names and a disjoint prefix", () => {
    expect(APPLICATION_EMOJI_FAMILIES.find((f) => f.id === "heist")?.assets).toBe(HEIST_EMOJI_ASSETS);
    expect(() => assertFamilyRegistry(APPLICATION_EMOJI_FAMILIES)).not.toThrow();
    for (const k of Object.keys(HEIST_EMOJI_ASSETS)) expect(applicationEmojiName(HEIST_APPLICATION_EMOJI_PREFIX, k)).toMatch(/^heist_[a-z]+$/);
  });
});
