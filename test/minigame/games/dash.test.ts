import { describe, it, expect } from "vitest";
import { createDash, move, drive, grid, isRoad, firstStep, isOver, outcomeOf, PARCELS, LIMIT_MS, WIDTH, HEIGHT, type DashState, type Pos } from "../../../src/minigame/games/dash/rules";
import { DASH_MAPS } from "../../../src/minigame/games/dash/maps";
import { dashGame } from "../../../src/minigame/games/dash/game";
import { buildGamePayload, componentCount } from "../../../src/minigame/engine/view";
import { seeded, outcomeShares, expectTargetBands } from "./support";

const quiet = (s: DashState): DashState => ({ ...s, cars: [] });

describe("dash maps", () => {
  it("every map is 9x7, has one depot, two car rows, and all road connected", () => {
    for (const m of DASH_MAPS) {
      expect(m.rows).toHaveLength(HEIGHT);
      expect(m.rows.every((r) => r.length === WIDTH)).toBe(true);
      expect(m.rows.join("").split("S")).toHaveLength(2);
      const g = m.rows;
      const lanes = g.filter((r) => !r.includes("#") && !r.includes("S"));
      expect(lanes.length).toBeGreaterThanOrEqual(2);
      const depotY = g.findIndex((r) => r.includes("S"));
      const depot = { x: g[depotY].indexOf("S"), y: depotY };
      for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
        if (g[y][x] === "#" || (x === depot.x && y === depot.y)) continue;
        expect(firstStep(g, depot, { x, y }), `${m.id} ${x},${y}`).not.toBeNull();
      }
    }
  });
});

describe("dash rules", () => {
  it("buildings block the scooter", () => {
    const s = quiet(createDash(seeded(1), 0, null));
    const g = grid(s);
    for (const dir of ["up", "down", "left", "right"] as const) {
      const next = move(s, dir, seeded(2), 1);
      expect(isRoad(g, next.scooter)).toBe(true);
    }
  });

  it("picking up then reaching the door delivers and starts a new job", () => {
    const rng = seeded(3);
    let s = quiet(createDash(rng, 0, null));
    const g = grid(s);
    const walkTo = (target: Pos) => {
      for (let i = 0; i < 40 && !(s.scooter.x === target.x && s.scooter.y === target.y); i++) s = move(s, firstStep(g, s.scooter, target)!, rng, i * 100);
    };
    walkTo(s.parcel);
    expect(s.carrying).toBe(true);
    walkTo(s.door);
    expect(s.delivered).toBe(1);
    expect(s.carrying).toBe(false);
  });

  it("a car reaching the scooter sends it to the depot and drops the parcel", () => {
    const s = createDash(seeded(4), 0, null);
    const lane = s.cars[0];
    const hitMe: DashState = { ...s, scooter: { x: lane.x + lane.dx, y: lane.y }, carrying: true, cars: [lane] };
    const after = drive(hitMe, seeded(5), 1000);
    expect(after.crashes).toBe(1);
    expect(after.carrying).toBe(false);
  });

  it("the clock ends the run", () => {
    const s = { ...createDash(seeded(6), 0, null), activeMs: LIMIT_MS - 500, lastEventAt: 0 };
    expect(drive(s, seeded(7), 1000).timedOut).toBe(true);
  });

  it("maps deliveries to win / partial / fail", () => {
    const s = createDash(seeded(8), 0, null);
    expect(outcomeOf({ ...s, delivered: PARCELS })).toBe("win");
    expect(outcomeOf({ ...s, delivered: PARCELS - 1 })).toBe("partial");
    expect(outcomeOf({ ...s, delivered: PARCELS - 2 })).toBe("fail");
  });
});

describe("dash game", () => {
  it("never repeats the previous layout", () => {
    for (let i = 1; i <= 100; i++) {
      const first = dashGame.create(seeded(i), 0, null, undefined);
      expect(dashGame.create(seeded(i), 0, first.variant, undefined).variant).not.toBe(first.variant);
    }
  });

  it("fits Discord's component limit", async () => {
    const s = createDash(seeded(1), 0, null);
    const payload = await buildGamePayload("Courier", { runId: "r", ownerId: "o", host: "work", gameId: "dash", turn: 0, state: s, hostData: {} }, dashGame.view(s));
    expect(componentCount(payload)).toBeLessThanOrEqual(40);
  });

  it("an average player lands near 65 / 20 / 15", () => {
    // About one move a second (two per beat). Heads for the parcel or door by
    // the shortest road, avoiding cars and the cells they move into next,
    // except one move in ten made carelessly.
    const shares = outcomeShares(2000, (rng) => {
      let s = createDash(rng, 0, null);
      const g = grid(s);
      let now = 0;
      while (!isOver(s)) {
        for (let i = 0; i < 2 && !isOver(s); i++) {
          const target = s.carrying ? s.door : s.parcel;
          const danger = new Set(s.cars.flatMap((c) => [`${c.x},${c.y}`, `${c.x + c.dx},${c.y}`]));
          const careless = rng() < 0.1;
          const dir = careless ? firstStep(g, s.scooter, target) : firstStep(g, s.scooter, target, (p) => danger.has(`${p.x},${p.y}`));
          if (dir) s = move(s, dir, rng, (now += 1000));
          else now += 1000;
        }
        s = drive(s, rng, now);
      }
      return outcomeOf(s);
    });
    console.log("dash balance", shares);
    expectTargetBands(shares, expect);
  });
});
