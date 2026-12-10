import { describe, it, expect } from "vitest";
import {
  applyMove,
  applyIdleStep,
  createHeist,
  visibleCells,
  payoutMultiplier,
  SPEED_BONUS,
} from "../../src/heist/rules";
import { parseRoom, HEIST_ROOMS, HEIST_TIERS } from "../../src/heist/rooms";
import { getCrimeByKey } from "../../src/data/crimeCatalog";
import type { Guard, HeistState, Room } from "../../src/heist/types";

const NOW = 1_000_000;
const keepGoing = () => 0.99; // never turns voluntarily

const OPEN = parseRoom("t_open", "test", 20, [
  "#########",
  "S.......#",
  "S.......E",
  "S.......#",
  "#########",
]);

function state(room: Room, over: Partial<HeistState>): HeistState {
  return {
    roomId: room.id,
    turn: 0,
    fortuna: { x: 0, y: 2 },
    facing: "right",
    guards: [],
    gem: null,
    hasGem: false,
    smokeLeft: 1,
    blindTurns: 0,
    moves: 0,
    activeMs: 0,
    lastEventAt: NOW,
    outcome: "playing",
    warned: true,
    ...over,
  };
}

const guard = (x: number, y: number, facing: Guard["facing"], next = facing): Guard => ({ pos: { x, y }, facing, next });

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("second chance", () => {
  const fresh = (over: Partial<HeistState>) => state(OPEN, { warned: false, ...over });

  it("the first sighting warns instead of catching", () => {
    const n = applyMove(fresh({ guards: [guard(4, 2, "left")] }), OPEN, "right", keepGoing, NOW);
    expect(n.outcome).toBe("playing");
    expect(n.warned).toBe(true);
    expect(n.warnTurn).toBe(0);
  });

  it("the guard's step in the same turn does not use up the grace", () => {
    // Spotted after the move, and the guard still sees her after its own step.
    const n = applyMove(fresh({ guards: [guard(5, 2, "left")] }), OPEN, "right", keepGoing, NOW);
    expect(n.outcome).toBe("playing");
  });

  it("still in sight after the next move is caught", () => {
    const warned = applyMove(fresh({ guards: [guard(5, 2, "left")] }), OPEN, "right", keepGoing, NOW);
    expect(applyMove(warned, OPEN, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("breaking line of sight after the warning keeps playing", () => {
    const room = parseRoom("t_hide", "test", 20, [
      "#########",
      "S.c.....#",
      "S.......E",
      "S.......#",
      "#########",
    ]);
    const warned = applyMove(state(room, { warned: false, fortuna: { x: 1, y: 2 }, guards: [guard(4, 2, "left")] }), room, "right", keepGoing, NOW);
    expect(warned.outcome).toBe("playing");
    const hidden = applyMove(warned, room, "up", keepGoing, NOW);
    expect(hidden.outcome).toBe("playing");
  });

  it("a second sighting later is caught at once", () => {
    const s = fresh({ warned: true, warnTurn: 0, turn: 5, guards: [guard(4, 2, "left")] });
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("walking into a guard is caught even with the second chance unused", () => {
    const s = fresh({ fortuna: { x: 1, y: 2 }, guards: [guard(2, 2, "up")] });
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("an older run without the field gets its second chance", () => {
    const { warned: _w, ...legacy } = fresh({ guards: [guard(4, 2, "left")] });
    expect(applyMove(legacy as HeistState, OPEN, "right", keepGoing, NOW).outcome).toBe("playing");
  });
});

describe("cone length", () => {
  it("Bait Warehouse guards see 2 cells; Eclipse and Vault guards see 3", () => {
    const far = (key: string) => {
      const room = parseRoom("t_cone", key, 20, ["#########", "S.......#", "S.......E", "S.......#", "#########"]);
      return Math.max(...visibleCells(guard(6, 2, "left"), room).map((p) => 6 - p.x));
    };
    expect(far("bait_warehouse_heist")).toBe(2);
    expect(far("eclipse_night_rob")).toBe(3);
    expect(far("bank_vault_heist")).toBe(3);
  });
});

describe("heist rules", () => {
  it("walking into a wall is a no-op: same reference, turn and moves unchanged", () => {
    const s = state(OPEN, { fortuna: { x: 1, y: 1 } });
    expect(applyMove(s, OPEN, "up", keepGoing, NOW + 1000)).toBe(s);
  });

  it("a move advances every guard one step and increments turn and moves", () => {
    const s = state(OPEN, { guards: [guard(6, 1, "right")] });
    const n = applyMove(s, OPEN, "right", keepGoing, NOW + 1000);
    expect(n.fortuna).toEqual({ x: 1, y: 2 });
    expect(n.guards[0].pos).toEqual({ x: 7, y: 1 });
    expect(n.turn).toBe(1);
    expect(n.moves).toBe(1);
    expect(n.outcome).toBe("playing");
  });

  it("stepping into a cone is caught", () => {
    const s = state(OPEN, { guards: [guard(4, 2, "left")] });
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("standing on cover inside a cone is not caught", () => {
    const room = parseRoom("t_cover", "test", 20, [
      "#########",
      "S.......#",
      "Sc......E",
      "S.......#",
      "#########",
    ]);
    const s = state(room, { guards: [guard(4, 2, "left")] });
    expect(applyMove(s, room, "right", keepGoing, NOW).outcome).toBe("playing");
  });

  it("a guard stepping onto Fortuna's cell catches her", () => {
    const s = state(OPEN, { fortuna: { x: 1, y: 2 }, guards: [guard(2, 2, "left")] });
    expect(applyMove(s, OPEN, "smoke", keepGoing, NOW).outcome).toBe("caught");
  });

  it("walking into a guard's cell is caught", () => {
    const s = state(OPEN, { fortuna: { x: 1, y: 2 }, guards: [guard(2, 2, "up")] });
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("walls block sight", () => {
    const room = parseRoom("t_wall", "test", 20, [
      "#########",
      "S.......#",
      "S.#.....E",
      "S.......#",
      "#########",
    ]);
    const s = state(room, { guards: [guard(3, 2, "left", "up")] });
    expect(applyMove(s, room, "right", keepGoing, NOW).outcome).toBe("playing");
    expect(visibleCells(guard(3, 2, "left"), room)).not.toContainEqual({ x: 1, y: 2 });
  });

  it("a guard facing a blocked cell has next different from facing before it turns", () => {
    const s = state(OPEN, { fortuna: { x: 0, y: 1 }, guards: [guard(6, 2, "right")] });
    const n = applyMove(s, OPEN, "right", keepGoing, NOW);
    expect(n.guards[0].pos).toEqual({ x: 7, y: 2 });
    expect(n.guards[0].next).not.toBe(n.guards[0].facing);
  });

  it("smoke: cones off for 2 guard steps, then on; second smoke is a no-op", () => {
    const s0 = state(OPEN, { guards: [guard(5, 2, "left")] });
    const s1 = applyMove(s0, OPEN, "smoke", keepGoing, NOW);
    expect(s1.outcome).toBe("playing");
    expect(s1.smokeLeft).toBe(0);
    expect(applyMove(s1, OPEN, "smoke", keepGoing, NOW)).toBe(s1);
    const s2 = applyMove(s1, OPEN, "right", keepGoing, NOW);
    expect(s2.outcome).toBe("playing");
    expect(s2.blindTurns).toBe(0);
    const s3 = applyMove(s2, OPEN, "up", keepGoing, NOW);
    expect(s3.outcome).toBe("caught");
  });

  it("entering the gem cell takes it; exit with gem is escaped", () => {
    const s = state(OPEN, { fortuna: { x: 6, y: 2 }, gem: { x: 7, y: 2 } });
    const a = applyMove(s, OPEN, "right", keepGoing, NOW);
    expect(a.hasGem).toBe(true);
    expect(a.gem).toBeNull();
    expect(applyMove(a, OPEN, "right", keepGoing, NOW).outcome).toBe("escaped");
  });

  it("exit without the gem is escaped_empty", () => {
    const s = state(OPEN, { fortuna: { x: 7, y: 2 }, gem: { x: 3, y: 3 } });
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("escaped_empty");
  });

  it("clock counts a normal gap in full", () => {
    const n = applyMove(state(OPEN, { lastEventAt: NOW - 4_000 }), OPEN, "right", keepGoing, NOW);
    expect(n.activeMs).toBe(4_000);
  });

  it("a gap over 10 s is downtime and adds nothing", () => {
    const s = state(OPEN, { lastEventAt: NOW - 60_000 });
    const n = applyMove(s, OPEN, "right", keepGoing, NOW);
    expect(n.activeMs).toBe(0);
    expect(n.lastEventAt).toBe(NOW);
  });

  it("alarm: activeMs reaching 180 000 sets outcome alarm", () => {
    const s = state(OPEN, { activeMs: 175_000, lastEventAt: NOW - 6_000 });
    expect(applyMove({ ...s, lastEventAt: NOW - 60_000 }, OPEN, "right", keepGoing, NOW).outcome).not.toBe("alarm");
    expect(applyMove(s, OPEN, "right", keepGoing, NOW).outcome).toBe("alarm");
  });

  it("payoutMultiplier is the speed bonus only when escaped within par", () => {
    expect(payoutMultiplier(state(OPEN, { outcome: "escaped", moves: 20 }), OPEN)).toBe(SPEED_BONUS);
    expect(SPEED_BONUS).toBe(1.25);
    expect(payoutMultiplier(state(OPEN, { outcome: "escaped", moves: 21 }), OPEN)).toBe(1);
    expect(payoutMultiplier(state(OPEN, { outcome: "escaped_empty", moves: 3 }), OPEN)).toBe(1);
  });

  it("createHeist never places a guard that sees a start cell", () => {
    for (const room of HEIST_ROOMS) {
      const tier = getCrimeByKey(room.crimeKey)!.tier as keyof typeof HEIST_TIERS;
      for (let seed = 1; seed <= 100; seed++) {
        const s = createHeist(room, HEIST_TIERS[tier].guards, mulberry32(seed), NOW);
        expect(s.guards.length).toBe(HEIST_TIERS[tier].guards);
        expect(room.cells[s.fortuna.y][s.fortuna.x]).toBe("start");
        expect(room.cells[s.gem!.y][s.gem!.x]).toBe("floor");
        const seen = new Set<string>();
        for (const g of s.guards) {
          expect(room.cells[g.pos.y][g.pos.x]).toBe("floor");
          expect(seen.has(`${g.pos.x},${g.pos.y}`)).toBe(false);
          seen.add(`${g.pos.x},${g.pos.y}`);
          for (const c of visibleCells(g, room)) expect(room.cells[c.y][c.x]).not.toBe("start");
        }
      }
    }
  });

  it("applyIdleStep moves guards without moving Fortuna", () => {
    const s = state(OPEN, { guards: [guard(6, 1, "right")] });
    const n = applyIdleStep(s, OPEN, keepGoing, NOW + 5000);
    expect(n.fortuna).toEqual(s.fortuna);
    expect(n.guards[0].pos).toEqual({ x: 7, y: 1 });
    expect(n.turn).toBe(1);
    expect(n.moves).toBe(0);
  });
});
