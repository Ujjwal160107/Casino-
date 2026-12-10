import { describe, it, expect } from "vitest";
import { applyMove, applyIdleStep, cameraFacing, cameraCells, createHeist, laserLit, turnsUntilSwitch } from "../../src/heist/rules";
import { parseRoom } from "../../src/heist/rooms";
import type { Guard, HeistState, Room } from "../../src/heist/types";

const NOW = 1_000_000;
const keepGoing = () => 0.99;
const guard = (x: number, y: number, facing: Guard["facing"], next = facing): Guard => ({ pos: { x, y }, facing, next });

function state(room: Room, over: Partial<HeistState>): HeistState {
  return {
    roomId: room.id, turn: 0, fortuna: { x: 0, y: 2 }, facing: "right", guards: [], gem: null, hasGem: false,
    smokeLeft: 1, blindTurns: 0, moves: 0, activeMs: 0, lastEventAt: NOW, outcome: "playing", warned: true, ...over,
  };
}

// A camera in the bottom wall at (4,4), looking up then right.
const CAM = parseRoom("t_cam", 0, 20, [
  "#########",
  "S.......#",
  "S.......E",
  "S.c.....#",
  "####K####",
], { cameras: [{ facings: ["up", "right"] }] });

// A vertical laser gate at x=4 between the top and bottom walls: on 2 turns, off 2.
const GATE = parseRoom("t_gate", 0, 20, [
  "#########",
  "S...|...#",
  "S...|...E",
  "S...|...#",
  "#########",
], { lasers: [{ on: 2, off: 2 }] });

describe("cameras", () => {
  it("parse: a K is a wall cell with a camera, facings from the obstacle list", () => {
    expect(CAM.cells[4][4]).toBe("wall");
    expect(CAM.cameras).toEqual([{ pos: { x: 4, y: 4 }, facings: ["up", "right"], phase: 0 }]);
  });

  it("cycles through its facings one step per turn", () => {
    const cam = CAM.cameras[0];
    expect([0, 1, 2, 3].map((t) => cameraFacing(cam, t))).toEqual(["up", "right", "up", "right"]);
  });

  it("sees a cone like a guard: walls block and cover hides", () => {
    const up = cameraCells(CAM.cameras[0], CAM, 0);
    expect(up).toContainEqual({ x: 4, y: 3 });
    expect(up).toContainEqual({ x: 4, y: 1 });
    expect(up).not.toContainEqual({ x: 4, y: 0 });
  });

  it("walking into a camera's cone is a sighting", () => {
    const s = state(CAM, { fortuna: { x: 3, y: 2 } });
    expect(applyMove(s, CAM, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("the first camera sighting uses the second chance, like a guard", () => {
    const s = state(CAM, { fortuna: { x: 3, y: 2 }, warned: false });
    const n = applyMove(s, CAM, "right", keepGoing, NOW);
    expect(n.outcome).toBe("playing");
    expect(n.warned).toBe(true);
  });

  it("smoke blinds cameras too", () => {
    const s = state(CAM, { fortuna: { x: 3, y: 2 }, blindTurns: 2 });
    expect(applyMove(s, CAM, "right", keepGoing, NOW).outcome).toBe("playing");
  });

  it("the camera turns during the world step: stepping where it will look next is caught", () => {
    // Turn 0 it looks along the wall (right); turn 1 it looks up the x=4 column.
    const turning = parseRoom("t_cam2", 0, 20, CAM.cells.map((r) => r.map((c) => ({ wall: "#", floor: ".", cover: "c", start: "S", exit: "E" })[c]).join("")).map((r, y) => (y === 4 ? "####K####" : r)), { cameras: [{ facings: ["right", "up"] }] });
    const s = state(turning, { fortuna: { x: 5, y: 1 } });
    const n = applyMove(s, turning, "left", keepGoing, NOW);
    expect(n.fortuna).toEqual({ x: 4, y: 1 });
    expect(n.outcome).toBe("caught");
  });
});

describe("laser gates", () => {
  it("parse: a run of | between two walls is one gate with both walls as emitters", () => {
    expect(GATE.cells[2][4]).toBe("floor");
    expect(GATE.lasers).toEqual([{ cells: [{ x: 4, y: 1 }, { x: 4, y: 2 }, { x: 4, y: 3 }], emitters: [{ x: 4, y: 0 }, { x: 4, y: 4 }], on: 2, off: 2, phase: 0 }]);
  });

  it("is lit for `on` turns then dark for `off`, and counts down to its next switch", () => {
    const g = GATE.lasers[0];
    expect([0, 1, 2, 3, 4].map((t) => laserLit(g, t))).toEqual([true, true, false, false, true]);
    expect([0, 1, 2, 3].map((t) => turnsUntilSwitch(g, t))).toEqual([2, 1, 2, 1]);
  });

  it("stepping onto a lit beam is caught at once, even with the second chance unused", () => {
    const s = state(GATE, { fortuna: { x: 3, y: 2 }, warned: false });
    expect(applyMove(s, GATE, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("crossing while dark is safe", () => {
    const s = state(GATE, { fortuna: { x: 3, y: 2 }, turn: 2 });
    const n = applyMove(s, GATE, "right", keepGoing, NOW);
    expect(n.outcome).toBe("playing");
    expect(n.fortuna).toEqual({ x: 4, y: 2 });
  });

  it("standing on a beam as it lights up is caught", () => {
    const s = state(GATE, { fortuna: { x: 4, y: 2 }, turn: 3 });
    expect(applyIdleStep(s, GATE, keepGoing, NOW).outcome).toBe("caught");
  });

  it("guards walk through a lit beam unharmed", () => {
    const s = state(GATE, { fortuna: { x: 0, y: 1 }, guards: [guard(3, 2, "right")] });
    const n = applyIdleStep(s, GATE, keepGoing, NOW);
    expect(n.guards[0].pos).toEqual({ x: 4, y: 2 });
    expect(n.outcome).toBe("playing");
  });

  it("smoke does nothing to lasers", () => {
    const s = state(GATE, { fortuna: { x: 3, y: 2 }, blindTurns: 2 });
    expect(applyMove(s, GATE, "right", keepGoing, NOW).outcome).toBe("caught");
  });

  it("the gem never starts on a beam", () => {
    for (let seed = 1; seed < 200; seed++) {
      let x = seed;
      const rng = () => ((x = (x * 16807) % 2147483647) / 2147483647);
      const s = createHeist(GATE, 0, rng, NOW);
      expect(s.gem!.x).not.toBe(4);
    }
  });
});

import { heistFrameSpec } from "../../src/heist/heistView";

describe("drawing cameras and lasers", () => {
  const spriteAt = (spec: ReturnType<typeof heistFrameSpec>, x: number, y: number) => spec.sprites.filter((s) => s.x === x && s.y === y).map((s) => s.asset);

  it("a camera draws facing its current way, with an arrow for its next facing", () => {
    const spec = heistFrameSpec(state(CAM, {}), CAM);
    expect(spriteAt(spec, 4, 4)).toEqual(["heist_camera_up", "heist_emoji_right"]);
  });

  it("a camera's cone is tinted now, and its next cone faintly", () => {
    const tints = heistFrameSpec(state(CAM, {}), CAM).tints;
    expect(tints).toContainEqual({ x: 4, y: 3, color: "rgba(255, 214, 90, 0.22)" });
    // Next turn it looks right, along the wall: nothing new inside the room.
    expect(tints.filter((t) => t.color.includes("0.1)")).every((t) => t.y < 4)).toBe(true);
  });

  it("smoke hides camera cones", () => {
    expect(heistFrameSpec(state(CAM, { blindTurns: 2 }), CAM).tints).toHaveLength(0);
  });

  it("a lit gate: emitters on, beam cells red, countdown on each emitter", () => {
    const spec = heistFrameSpec(state(GATE, {}), GATE);
    expect(spriteAt(spec, 4, 0)).toEqual(["heist_laser_emitter_on"]);
    expect(spriteAt(spec, 4, 4)).toEqual(["heist_laser_emitter_on"]);
    expect(spec.tints).toContainEqual({ x: 4, y: 2, color: "rgba(235, 40, 40, 0.55)" });
    expect(spec.labels).toContainEqual({ x: 4, y: 0, text: "2" });
  });

  it("a dark gate about to light: emitters off, beam cells faintly red", () => {
    const spec = heistFrameSpec(state(GATE, { turn: 3 }), GATE);
    expect(spriteAt(spec, 4, 0)).toEqual(["heist_laser_emitter_off"]);
    expect(spec.tints).toContainEqual({ x: 4, y: 2, color: "rgba(235, 40, 40, 0.2)" });
    expect(spec.labels).toContainEqual({ x: 4, y: 0, text: "1" });
  });

  it("a dark gate not about to light has no beam tint", () => {
    const spec = heistFrameSpec(state(GATE, { turn: 2 }), GATE);
    expect(spec.tints.filter((t) => t.color.startsWith("rgba(235, 40, 40"))).toHaveLength(0);
  });
});
