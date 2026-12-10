import { describe, it, expect } from "vitest";
import { HEIST_CRIMES, HEIST_LIVE_CRIMES, HEIST_ROOMS, roomsForLevel } from "../../src/heist/rooms";
import { LEGACY_CRIME_LEVEL } from "../../src/heist/levels";
import type { Pos, Room } from "../../src/heist/types";

const KEYS = ["bait_warehouse_heist", "eclipse_night_rob", "bank_vault_heist"];

function cellsOf(room: Room, kind: string): Pos[] {
  const out: Pos[] = [];
  room.cells.forEach((row, y) => row.forEach((c, x) => { if (c === kind) out.push({ x, y }); }));
  return out;
}

function bfs(room: Room, from: Pos[]): Map<string, number> {
  const dist = new Map<string, number>();
  const queue = [...from];
  from.forEach((p) => dist.set(`${p.x},${p.y}`, 0));
  while (queue.length) {
    const p = queue.shift()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (n.x < 0 || n.y < 0 || n.x >= room.width || n.y >= room.height) continue;
      if (room.cells[n.y][n.x] === "wall") continue;
      const k = `${n.x},${n.y}`;
      if (dist.has(k)) continue;
      dist.set(k, dist.get(`${p.x},${p.y}`)! + 1);
      queue.push(n);
    }
  }
  return dist;
}

describe("heist rooms", () => {
  it("the heist crimes are the three keys", () => {
    expect([...HEIST_CRIMES].sort()).toEqual([...KEYS].sort());
  });

  it("every heist crime has 2 or more rooms", () => {
    for (const k of KEYS) expect(roomsForLevel(LEGACY_CRIME_LEVEL[k]).length).toBeGreaterThanOrEqual(2);
  });

  it("every room has a start area, an exit, and walls on its border except start and exit", () => {
    for (const room of HEIST_ROOMS) {
      expect(cellsOf(room, "start").length).toBeGreaterThan(0);
      expect(cellsOf(room, "exit").length).toBeGreaterThan(0);
      room.cells.forEach((row, y) => row.forEach((c, x) => {
        const border = x === 0 || y === 0 || x === room.width - 1 || y === room.height - 1;
        if (border) expect(["wall", "start", "exit"]).toContain(c);
      }));
    }
  });

  it("every non-wall cell is reachable from the start area", () => {
    for (const room of HEIST_ROOMS) {
      const dist = bfs(room, cellsOf(room, "start"));
      room.cells.forEach((row, y) => row.forEach((c, x) => {
        if (c !== "wall") expect(dist.has(`${x},${y}`), `${room.id} ${x},${y}`).toBe(true);
      }));
    }
  });

  it("par is greater than the shortest start to exit path", () => {
    for (const room of HEIST_ROOMS) {
      const dist = bfs(room, cellsOf(room, "start"));
      const shortest = Math.min(...cellsOf(room, "exit").map((p) => dist.get(`${p.x},${p.y}`)!));
      expect(room.par).toBeGreaterThan(shortest);
    }
  });

  it("HEIST_LIVE_CRIMES starts empty", () => {
    expect(HEIST_LIVE_CRIMES.size).toBe(0);
  });
});
