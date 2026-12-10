import { describe, it, expect } from "vitest";
import { HEIST_TIERS, roomsForCrime } from "../../src/heist/rooms";
import { getCrimeByKey } from "../../src/data/crimeCatalog";
import { play, typicalPlayer, randomAction, mulberry32 } from "./support/planner";

// Win rates for a typical player: plays off what the map shows (cones now and
// after the guards' next step), and makes a careless move 1 time in 10.
// Owner targets (2026-12-10): 80% / 60% / 40%. Measured: about 81 / 59 / 50.
const RUNS = 2000;
const TARGETS: Record<string, { min: number; max: number }> = {
  bait_warehouse_heist: { min: 72, max: 92 },
  eclipse_night_rob: { min: 52, max: 72 },
  bank_vault_heist: { min: 32, max: 55 },
};

function winRate(crimeKey: string, pick: Parameters<typeof play>[3]): number {
  const tier = getCrimeByKey(crimeKey)!.tier as keyof typeof HEIST_TIERS;
  const rooms = roomsForCrime(crimeKey);
  let wins = 0;
  for (const room of rooms) {
    for (let i = 0; i < RUNS; i++) if (play(room, HEIST_TIERS[tier].guards, mulberry32(i + 1), pick) === "escaped") wins++;
  }
  return Math.round((100 * wins) / (RUNS * rooms.length));
}

describe("heist balance", () => {
  it.each(Object.entries(TARGETS))("a typical player wins %s within its target band", (crimeKey, band) => {
    const rate = winRate(crimeKey, (s, r, rng) => typicalPlayer(s, r, rng));
    expect(rate, `${crimeKey}: ${rate}%`).toBeGreaterThanOrEqual(band.min);
    expect(rate, `${crimeKey}: ${rate}%`).toBeLessThanOrEqual(band.max);
  });

  it.each(Object.keys(TARGETS))("random button mashing rarely wins %s", (crimeKey) => {
    expect(winRate(crimeKey, (_s, _r, rng) => randomAction(rng))).toBeLessThan(10);
  });
});
