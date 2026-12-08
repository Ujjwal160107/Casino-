import { describe, it, expect } from "vitest";
import { heistFrameSpec, buildHeistPayload, buildHeistEndPayload } from "../../src/heist/heistView";
import { HEIST_EMOJI_ASSETS, HEIST_APPLICATION_EMOJI_PREFIX } from "../../src/heist/heistAssets";
import { APPLICATION_EMOJI_FAMILIES, assertFamilyRegistry } from "../../src/utils/applicationEmojiFamilies";
import { applicationEmojiName } from "../../src/utils/applicationEmojiNames";
import { getRoom } from "../../src/heist/rooms";
import type { HeistState } from "../../src/heist/types";
import type { CrimeRun } from "../../src/services/crimeRunService";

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

function countComponents(node: any): number {
  if (Array.isArray(node)) return node.reduce((n, c) => n + countComponents(c), 0);
  if (!node || typeof node !== "object" || typeof node.type !== "number") return 0;
  return 1 + countComponents(node.components ?? []) + countComponents(node.items ?? []) + (node.accessory ? 1 : 0);
}

describe("heist view", () => {
  it("cones are tinted only while not blind", () => {
    expect(heistFrameSpec(base, room).tints.length).toBeGreaterThan(0);
    expect(heistFrameSpec({ ...base, blindTurns: 2 }, room).tints).toHaveLength(0);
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

  it("HUD shows moves, par, time left and smoke", () => {
    expect(heistFrameSpec(base, room).hud).toBe("Moves 4/18 · Time left 2:30 · Smoke ready");
    expect(heistFrameSpec({ ...base, smokeLeft: 0 }, room).hud).toContain("Smoke used");
  });

  it("buildHeistPayload stays under 40 components and carries the frame", async () => {
    const run = { runId: "r1", ownerId: "o1", crimeKey: room.crimeKey, guildId: "g", stageIndex: 0, stageStartedAt: 0, heist: base } as CrimeRun;
    const payload = await buildHeistPayload(run, "Bait Warehouse Heist");
    const json = payload.components.map((c: any) => c.toJSON());
    expect(countComponents(json)).toBeLessThan(40);
    expect(payload.files).toHaveLength(1);
    const ids = JSON.stringify(json);
    expect(ids).toContain("crime:hz:o1:r1:3:up");
    expect(ids).toContain("crime:hz:o1:r1:3:smoke");
  });

  it("buildHeistEndPayload renders an end card", async () => {
    const payload = await buildHeistEndPayload("caught", "Bait Warehouse Heist", "Fined 120,000");
    expect(payload.files).toHaveLength(1);
  });

  it("the heist emoji family has valid names and a disjoint prefix", () => {
    const family = { id: "heist" as any, prefix: HEIST_APPLICATION_EMOJI_PREFIX, assets: HEIST_EMOJI_ASSETS, validKeys: new Set(Object.keys(HEIST_EMOJI_ASSETS)) };
    expect(() => assertFamilyRegistry([...APPLICATION_EMOJI_FAMILIES, family])).not.toThrow();
    for (const k of Object.keys(HEIST_EMOJI_ASSETS)) expect(applicationEmojiName(HEIST_APPLICATION_EMOJI_PREFIX, k)).toMatch(/^heist_[a-z]+$/);
  });
});
