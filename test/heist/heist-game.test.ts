import { describe, it, expect } from "vitest";
import { heistGame, isHeistCrimeFor } from "../../src/heist/heistGame";
import { getRoom } from "../../src/heist/rooms";
import { ALARM_MS, SPEED_BONUS } from "../../src/heist/rules";
import { TESTER_IDS } from "../../src/utils/developerAccess";
import type { HeistState } from "../../src/heist/types";

const NOW = 5_000_000;
const KEY = "bait_warehouse_heist";
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };
const fresh = (roomId = "warehouse_a") => heistGame.create(seq(0.99), NOW, null, { levelId: 4, roomId }).state;
const ended = (s: Partial<HeistState>): HeistState => ({ ...fresh(), ...s });

describe("heist game module", () => {
  it("is a host-started game whose guards step on their own every 2.5 s", () => {
    expect(heistGame.id).toBe("heist");
    expect(heistGame.pool).toBeNull();
    expect(heistGame.beatMs).toBe(2_500);
  });

  it("starts in one of the level's rooms, and the variant is the room id", () => {
    const { state, variant } = heistGame.create(Math.random, NOW, null, { levelId: 4 });
    expect(["warehouse_a", "warehouse_b"]).toContain(state.roomId);
    expect(variant).toBe(state.roomId);
  });

  it("never repeats the previous room when the crime has two", () => {
    for (let i = 0; i < 20; i++) {
      expect(heistGame.create(Math.random, NOW, "warehouse_a", { levelId: 4 }).state.roomId).toBe("warehouse_b");
    }
  });

  it("a named room (practice) is used as given", () => {
    expect(heistGame.create(Math.random, NOW, null, { levelId: 8, roomId: "vault_b" }).state.roomId).toBe("vault_b");
  });

  it("guard count comes from the level", () => {
    expect(heistGame.create(Math.random, NOW, null, { levelId: 8 }).state.guards).toHaveLength(3);
    expect(heistGame.create(Math.random, NOW, null, { levelId: 4 }).state.guards).toHaveLength(1);
  });

  it("ignores any action that is not a move or smoke", () => {
    const s = fresh();
    expect(heistGame.press(s, "teleport", Math.random, NOW)).toBe(s);
    expect(heistGame.press(s, "pad0", Math.random, NOW)).toBe(s);
  });

  it("view is a 3x3 D-pad with smoke in the middle, disabled once used", () => {
    const rows = heistGame.view(fresh()).rows;
    expect(rows.map((r) => r.map((b) => b?.action ?? null))).toEqual([
      [null, "up", null], ["left", "smoke", "right"], [null, "down", null],
    ]);
    expect(heistGame.view({ ...fresh(), smokeLeft: 0 }).rows[1][1]?.disabled).toBe(true);
  });

  it("maps outcomes to engine results", () => {
    expect(heistGame.result(fresh())).toBeNull();
    const fast = heistGame.result(ended({ outcome: "escaped", moves: 1 }))!;
    expect(fast).toMatchObject({ outcome: "win", headline: "Escaped", multiplier: SPEED_BONUS });
    expect(heistGame.result(ended({ outcome: "escaped", moves: 99 }))!.multiplier).toBe(1);
    expect(heistGame.result(ended({ outcome: "escaped_empty" }))).toMatchObject({ outcome: "partial", headline: "Escaped" });
    expect(heistGame.result(ended({ outcome: "caught" }))).toMatchObject({ outcome: "fail", headline: "Caught" });
    expect(heistGame.result(ended({ outcome: "alarm" }))).toMatchObject({ outcome: "fail", headline: "Alarm tripped" });
  });

  it("is expired once active time reaches the alarm, counting only time the bot was up", () => {
    const s = fresh();
    expect(heistGame.expired({ ...s, activeMs: ALARM_MS - 1, lastEventAt: NOW }, NOW)).toBe(false);
    expect(heistGame.expired({ ...s, activeMs: ALARM_MS, lastEventAt: NOW }, NOW)).toBe(true);
    // An hour of downtime adds nothing.
    expect(heistGame.expired({ ...s, activeMs: 30_000, lastEventAt: NOW - 3_600_000 }, NOW)).toBe(false);
  });

  it("isHeistCrimeFor: testers get the heist crimes; others only live ones", () => {
    TESTER_IDS.add("hg-tester");
    expect(isHeistCrimeFor("hg-tester", KEY)).toBe(true);
    expect(isHeistCrimeFor("hg-player", KEY)).toBe(false);
    expect(isHeistCrimeFor("hg-tester", "pickpocket")).toBe(false);
    TESTER_IDS.delete("hg-tester");
  });

  it("the room the game starts in exists", () => {
    expect(getRoom(fresh().roomId)).toBeDefined();
  });
});
