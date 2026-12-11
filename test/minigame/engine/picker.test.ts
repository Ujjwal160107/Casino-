import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { flushTestKeys } from "../../helpers";
import { registerGame, getGame } from "../../../src/minigame/engine/registry";
import { pickWorkGame, recordGamePlayed, WORK_GAMES_LIVE } from "../../../src/minigame/engine/picker";
import type { GameModule } from "../../../src/minigame/engine/types";

const U = "picker-user-1";
const SECTOR = "picker_test_sector";

function fake(id: string, pool: string): GameModule<number> {
  return {
    id, pool, beatMs: 1000,
    create: () => ({ state: 0, variant: "v" }),
    press: (s) => s, beat: (s) => s,
    view: () => ({ hint: "", frame: {} as any, rows: [] }),
    result: () => null, expired: () => false,
  };
}
for (const [id, pool] of [["pk_a", SECTOR], ["pk_b", SECTOR], ["pk_g1", "general"], ["pk_g2", "general"]] as const) {
  if (!getGame(id)) registerGame(fake(id, pool));
}

function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

beforeEach(() => flushTestKeys(`*${U}*`));
afterAll(() => flushTestKeys(`*${U}*`));

describe("pickWorkGame", () => {
  it("gives non-testers nothing while no game is live", async () => {
    expect(WORK_GAMES_LIVE.size).toBe(0);
    expect(await pickWorkGame(U, SECTOR, false)).toBeNull();
  });

  it("gives testers a game from the sector or general pool", async () => {
    const pick = await pickWorkGame(U, SECTOR, true, seeded(1));
    expect(pick).not.toBeNull();
    expect([SECTOR, "general"]).toContain(pick!.game.pool);
  });

  it("never picks the same game twice in a row", async () => {
    const rng = seeded(7);
    let last: string | null = null;
    for (let i = 0; i < 200; i++) {
      const pick = (await pickWorkGame(U, SECTOR, true, rng))!;
      expect(pick.game.id).not.toBe(last);
      last = pick.game.id;
      await recordGamePlayed(U, pick.game.id, `v${i}`);
    }
  });

  it("draws from the sector pool about 60% of the time", async () => {
    const rng = seeded(3);
    let sector = 0;
    for (let i = 0; i < 400; i++) {
      await flushTestKeys(`*${U}*`);
      if ((await pickWorkGame(U, SECTOR, true, rng))!.game.pool === SECTOR) sector++;
    }
    expect(sector / 400).toBeGreaterThan(0.5);
    expect(sector / 400).toBeLessThan(0.7);
  });

  it("returns the stored variant of the picked game", async () => {
    // Every game is recent, so pk_a (not the last one) stays pickable.
    await recordGamePlayed(U, "pk_a", "layout-3");
    for (const id of ["pk_g1", "pk_g2", "pk_b"]) await recordGamePlayed(U, id, "x");
    let found = false;
    const rng = seeded(11);
    for (let i = 0; i < 50 && !found; i++) {
      const pick = (await pickWorkGame(U, SECTOR, true, rng))!;
      if (pick.game.id === "pk_a") {
        expect(pick.previousVariant).toBe("layout-3");
        found = true;
      }
    }
    expect(found).toBe(true);
  });
});
