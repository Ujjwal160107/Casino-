import { describe, it, expect, vi, afterEach } from "vitest";
import { armBeat, disarmBeat, isBeatArmed } from "../../src/minigame/engine/beatClock";

afterEach(() => vi.useRealTimers());

describe("heist idle clock", () => {
  it("an arm for an older turn never replaces a newer turn's timer", async () => {
    vi.useFakeTimers();
    const newer = vi.fn(async () => {});
    const older = vi.fn(async () => {});
    armBeat("r-stale", 2, 5000, newer);
    armBeat("r-stale", 1, 5000, older);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
  });

  it("reports whether a run's timer is armed", () => {
    vi.useFakeTimers();
    expect(isBeatArmed("r-armed")).toBe(false);
    armBeat("r-armed", 0, 5000, async () => {});
    expect(isBeatArmed("r-armed")).toBe(true);
    disarmBeat("r-armed");
    expect(isBeatArmed("r-armed")).toBe(false);
  });
});
