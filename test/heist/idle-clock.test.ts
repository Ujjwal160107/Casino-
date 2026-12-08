import { describe, it, expect, vi, afterEach } from "vitest";
import { armIdleClock, disarmIdleClock, isIdleClockArmed } from "../../src/heist/heistIdleClock";

afterEach(() => vi.useRealTimers());

describe("heist idle clock", () => {
  it("an arm for an older turn never replaces a newer turn's timer", async () => {
    vi.useFakeTimers();
    const newer = vi.fn(async () => {});
    const older = vi.fn(async () => {});
    armIdleClock("r-stale", 2, newer);
    armIdleClock("r-stale", 1, older);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
  });

  it("reports whether a run's timer is armed", () => {
    vi.useFakeTimers();
    expect(isIdleClockArmed("r-armed")).toBe(false);
    armIdleClock("r-armed", 0, async () => {});
    expect(isIdleClockArmed("r-armed")).toBe(true);
    disarmIdleClock("r-armed");
    expect(isIdleClockArmed("r-armed")).toBe(false);
  });
});
