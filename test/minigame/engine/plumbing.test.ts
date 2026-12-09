import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { flushTestKeys } from "../../helpers";
import { redisService } from "../../../src/services/redisService";
import { casSwap } from "../../../src/utils/redisCas";
import { activeMsAt, MAX_GAP_MS } from "../../../src/minigame/engine/activeClock";
import { armBeat, disarmBeat, isBeatArmed } from "../../../src/minigame/engine/beatClock";

const KEY = "cas_test:plumbing";

describe("casSwap", () => {
  beforeEach(() => flushTestKeys("cas_test:*"));

  it("replaces only when the stored raw matches", async () => {
    const r = redisService.getInstance();
    await r.set(KEY, '"a"');
    expect(await casSwap(KEY, '"b"', "c", 60)).toBe(false);
    expect(await r.get(KEY)).toBe('"a"');
    expect(await casSwap(KEY, '"a"', "c", 60)).toBe(true);
    expect(await r.get(KEY)).toBe('"c"');
  });

  it("deletes the key when next is null", async () => {
    const r = redisService.getInstance();
    await r.set(KEY, '"a"');
    expect(await casSwap(KEY, '"a"', null, 60)).toBe(true);
    expect(await r.get(KEY)).toBeNull();
  });
});

describe("activeMsAt", () => {
  it("adds a short gap and ignores a gap longer than MAX_GAP_MS", () => {
    expect(activeMsAt({ activeMs: 1000, lastEventAt: 0 }, 3000)).toBe(4000);
    expect(activeMsAt({ activeMs: 1000, lastEventAt: 0 }, MAX_GAP_MS + 50_000)).toBe(1000);
  });
});

describe("beat clock", () => {
  it("fires after its delay and ignores an older turn's arm", async () => {
    vi.useFakeTimers();
    const fired: number[] = [];
    armBeat("r1", 5, 2000, async () => { fired.push(5); });
    armBeat("r1", 4, 2000, async () => { fired.push(4); });
    expect(isBeatArmed("r1")).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fired).toEqual([5]);
    expect(isBeatArmed("r1")).toBe(false);
    armBeat("r1", 6, 2000, async () => { fired.push(6); });
    disarmBeat("r1");
    await vi.advanceTimersByTimeAsync(2000);
    expect(fired).toEqual([5]);
    vi.useRealTimers();
  });
});

afterAll(() => flushTestKeys("cas_test:*"));
