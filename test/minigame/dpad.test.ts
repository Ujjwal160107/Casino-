import { describe, it, expect } from "vitest";
import { buildDpadRows, DpadButton } from "../../src/minigame/dpad";
import { setEmojiRecord } from "../../src/utils/emojiRegistry";

const b = (action: string, label: string, emojiKey = `test_dpad_${action}`): DpadButton => ({ action, label, emojiKey });
const UNICODE_EMOJI = /\p{Extended_Pictographic}/u;

describe("buildDpadRows", () => {
  it("makes 3 rows of 3 with disabled corners and unique custom ids", () => {
    const rows = buildDpadRows((a) => `t:${a}`, {
      up: b("up", "Up"), down: b("down", "Down"), left: b("left", "Left"), right: b("right", "Right"), center: b("smoke", "Smoke"),
    }).map((r) => r.toJSON());
    expect(rows).toHaveLength(3);
    rows.forEach((r) => expect(r.components).toHaveLength(3));
    const ids = rows.flatMap((r) => r.components.map((c: any) => c.custom_id));
    expect(new Set(ids).size).toBe(9);
    for (const [r, c] of [[0, 0], [0, 2], [2, 0], [2, 2]]) expect((rows[r].components[c] as any).disabled).toBe(true);
    expect((rows[0].components[1] as any).custom_id).toBe("t:up");
    expect((rows[1].components[1] as any).custom_id).toBe("t:smoke");
  });

  it("uses the application emoji when registered", () => {
    setEmojiRecord("test_dpad_up", { id: "123", name: "heist_up" });
    const rows = buildDpadRows((a) => `t:${a}`, { up: b("up", "Up"), down: b("down", "Down"), left: b("left", "Left"), right: b("right", "Right") });
    expect((rows[0].toJSON().components[1] as any).emoji).toMatchObject({ id: "123" });
  });

  it("a missing emoji falls back to a text label, never a unicode emoji", () => {
    const rows = buildDpadRows((a) => `t:${a}`, {
      up: b("up", "Up", "missing_a"), down: b("down", "Down", "missing_b"), left: b("left", "Left", "missing_c"), right: b("right", "Right", "missing_d"),
    }).map((r) => r.toJSON());
    for (const c of rows.flatMap((r) => r.components) as any[]) {
      expect(c.emoji).toBeUndefined();
      expect(typeof c.label).toBe("string");
      expect(UNICODE_EMOJI.test(c.label)).toBe(false);
    }
  });
});
