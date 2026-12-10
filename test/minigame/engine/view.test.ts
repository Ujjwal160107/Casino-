import { describe, it, expect, vi } from "vitest";

const render = vi.hoisted(() => ({ fail: false }));
vi.mock("../../../src/minigame/frameRenderer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/minigame/frameRenderer")>();
  return {
    ...real,
    renderFrame: async (spec: any) => {
      if (render.fail) throw new Error("boom");
      return real.renderFrame(spec);
    },
  };
});

import { gameCustomId, parseGameCustomId, buildButtonRows } from "../../../src/minigame/engine/buttons";
import { buildGamePayload, buildEndPayload, componentCount } from "../../../src/minigame/engine/view";
import { setEmojiRecord } from "../../../src/utils/emojiRegistry";
import type { EngineRun, GameButton, GameView } from "../../../src/minigame/engine/types";

const UNICODE_EMOJI = /\p{Extended_Pictographic}/u;
const btn = (action: string, emojiKey = `test_view_${action}`): GameButton => ({ action, label: action.toUpperCase(), emojiKey });
const run: EngineRun = { runId: "r1", ownerId: "u1", host: "work", gameId: "g", turn: 4, state: {}, hostData: {} };
const frame = { background: "missing_bg", cols: 3, rows: 2, cellPx: 16, tints: [], sprites: [], hud: "HUD LINE" };
const json = (p: { components: any[] }) => JSON.stringify(p.components.map((c) => c.toJSON()));

describe("game custom ids", () => {
  it("round-trip", () => {
    const id = gameCustomId("crime", "u1", "r1", 3, "up");
    expect(id).toBe("game:crime:u1:r1:3:up");
    expect(parseGameCustomId(id)).toEqual({ host: "crime", ownerId: "u1", runId: "r1", turn: 3, action: "up" });
  });

  it.each(["game:bad", "game:crime:u1:r1:x:up", "game:shop:u1:r1:3:up", "crime:hz:u1:r1:3:up"])("rejects %s", (id) => {
    expect(parseGameCustomId(id)).toBeNull();
  });
});

describe("buildButtonRows", () => {
  it("turns null cells into disabled spacers with unique ids", () => {
    const rows = buildButtonRows((a) => `t:${a}`, [[null, btn("up"), null], [btn("left"), null, btn("right")]]).map((r) => r.toJSON());
    const all = rows.flatMap((r) => r.components) as any[];
    expect(new Set(all.map((c) => c.custom_id)).size).toBe(6);
    expect(all[0].disabled).toBe(true);
    expect(all[4].disabled).toBe(true);
    expect(all[1].custom_id).toBe("t:up");
  });

  it("uses the application emoji when registered and a text label otherwise", () => {
    setEmojiRecord("test_view_up", { id: "123", name: "mg_up" });
    const [row] = buildButtonRows((a) => `t:${a}`, [[btn("up"), btn("down", "missing_key")]]).map((r) => r.toJSON());
    const [up, down] = row.components as any[];
    expect(up.emoji).toMatchObject({ id: "123" });
    expect(down.emoji).toBeUndefined();
    expect(down.label).toBe("DOWN");
    expect(UNICODE_EMOJI.test(down.label)).toBe(false);
  });

  it("disables a button the game marks disabled", () => {
    const [row] = buildButtonRows((a) => a, [[{ ...btn("smoke"), disabled: true }]]).map((r) => r.toJSON());
    expect((row.components[0] as any).disabled).toBe(true);
  });
});

describe("buildGamePayload", () => {
  const view: GameView = { hint: "Grab the gem.", frame, rows: [[btn("up")]] };

  it("shows the heading, hint, frame and buttons carrying the run's turn", async () => {
    render.fail = false;
    const p = await buildGamePayload("Bank Vault", run, view);
    const s = json(p);
    expect(s).toContain("## Bank Vault");
    expect(s).toContain("Grab the gem.");
    expect(s).toContain("attachment://game.png");
    expect(s).toContain("game:work:u1:r1:4:up");
    expect(p.files).toHaveLength(1);
  });

  it("keeps the buttons and prints the HUD when the frame fails to draw", async () => {
    render.fail = true;
    const p = await buildGamePayload("Bank Vault", run, view);
    const s = json(p);
    expect(p.files).toHaveLength(0);
    expect(s).toContain("HUD LINE");
    expect(s).toContain("game:work:u1:r1:4:up");
    render.fail = false;
  });

  it("a 5x5 grid stays under Discord's 40-component cap", async () => {
    const grid: GameView = { hint: "h", frame, rows: Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => btn(`c${r}${c}`))) };
    expect(componentCount(await buildGamePayload("T", run, grid))).toBeLessThanOrEqual(40);
  });
});

describe("buildEndPayload", () => {
  it("shows the headline and body, with no buttons", async () => {
    const p = await buildEndPayload("Bank Vault", { outcome: "win", headline: "Escaped", summary: "s" }, "You got away with 2M.");
    const s = json(p);
    expect(s).toContain("## Bank Vault: Escaped");
    expect(s).toContain("You got away with 2M.");
    expect(s).not.toContain("custom_id");
  });
});
