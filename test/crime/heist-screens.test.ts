import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
vi.mock("../../src/utils/discordLogger", () => ({ logToChannel: async () => {} }));

import { testPrisma, seedUser, resetUser, flushTestKeys } from "../helpers";
import { seedGeneralShop } from "../../src/services/shopService";
import { TESTER_IDS } from "../../src/utils/developerAccess";
import { handleCrime } from "../../src/commands/economy/crime";
import { handleHeistCrimeInteraction } from "../../src/handlers/heistCrimeInteractionHandler";
import { buildDifficultyScreen, buildLevelScreen, buildLevelPreview, heistCrimeId } from "../../src/crime/crimeScreens";
import { getLiveHeist } from "../../src/crime/crimeHost";
import { componentCount } from "../../src/minigame/engine/view";
import { disarmBeat } from "../../src/minigame/engine/beatClock";
import { redisService } from "../../src/services/redisService";
import { fakeButton as baseButton, said } from "../crimeFamily/fakeInteraction";
import { fakeMessage } from "../router/fakeMessage";

const tester = "heist-screens-tester";
const player = "heist-screens-player";
const text = (p: { components: { toJSON(): unknown }[] }) => JSON.stringify(p.components.map((c) => c.toJSON()));

function click(customId: string, userId = tester) {
  const i = baseButton(customId, { userId });
  i.guild = { id: "g1" };
  i.user.tag = "Screens#0001";
  return i;
}

async function give(userId: string, catalogKey: string, amount = 1, durability?: number) {
  const item = await testPrisma.shopItem.findFirst({ where: { catalogKey } });
  await testPrisma.inventory.create({ data: { userId, shopItemId: item!.id, amount, ...(durability ? { meta: { durability } } : {}) } });
}

async function openCrime(userId = tester) {
  const { message, reply } = fakeMessage("/crime", { authorId: userId, guildId: "g1" });
  await handleCrime(message);
  return JSON.stringify(reply.mock.calls[0]?.[0]);
}

const sessionId = async (userId = tester) => (await redisService.get<{ sessionId: string }>(`heist_crime_session:${userId}`))!.sessionId;

beforeEach(async () => {
  TESTER_IDS.add(tester);
  for (const u of [tester, player]) {
    await testPrisma.bank.deleteMany({ where: { userId: u } });
    await resetUser(u);
    await seedUser(u, { wallet: { create: { balance: 50_000_000 } } });
    await flushTestKeys(`*${u}*`);
  }
  await seedGeneralShop();
});
afterAll(async () => {
  TESTER_IDS.delete(tester);
  for (const u of [tester, player]) { await testPrisma.bank.deleteMany({ where: { userId: u } }); await resetUser(u); await flushTestKeys(`*${u}*`); }
});

describe("heist crime screens", () => {
  it("with no gear every difficulty is locked and says what to buy", async () => {
    const s = text(await buildDifficultyScreen(tester, "s1"));
    expect(s).toContain("Buy Thieves Gloves in /shop");
    expect(s).toContain("Buy Eclipse Mask in /shop");
    expect(s).toContain("Buy Camouflage Kit in /shop");
    const buttons = (await buildDifficultyScreen(tester, "s1")).components.flatMap((c: any) => c.toJSON().components ?? []).filter((c: any) => c.type === 2);
    expect(buttons.filter((b: any) => b.custom_id.includes(":diff:")).every((b: any) => b.disabled)).toBe(true);
  });

  it("shows the gear's durability and count", async () => {
    await give(tester, "thief_gloves", 2, 70);
    expect(text(await buildDifficultyScreen(tester, "s1"))).toContain("Thieves Gloves 70/100 ×2");
  });

  it("the level list shows each level's pay and obstacles", async () => {
    const s = text(await buildLevelScreen(tester, "s1", "hard"));
    expect(s).toContain("Bank Vault");
    expect(s).toContain("2,000,000");
    expect(s).toMatch(/3 guards · 2 cameras · 1 laser/);
    expect(s).toContain(heistCrimeId(tester, "s1", "level", "10"));
  });

  it("the preview shows the room, pay, fine, jail and a Start button", async () => {
    const p = await buildLevelPreview(tester, "s1", 8);
    const s = text(p);
    expect(s).toContain("attachment://level.png");
    expect(p.files).toHaveLength(1);
    expect(s).toMatch(/Fine.*1,000,000/);
    expect(s).toContain("35%");
    expect(s).toContain(heistCrimeId(tester, "s1", "start", "8"));
  });

  it("every screen stays under Discord's 40-component cap", async () => {
    for (const p of [await buildDifficultyScreen(tester, "s1"), await buildLevelScreen(tester, "s1", "easy"), await buildLevelPreview(tester, "s1", 10)]) {
      expect(componentCount(p)).toBeLessThanOrEqual(40);
    }
  });

  it("/crime for a tester opens the difficulty screen", async () => {
    expect(await openCrime()).toContain(":diff:easy");
  });

  it("/crime for a player while the heist crime is off keeps the old board", async () => {
    const s = await openCrime(player);
    expect(s).not.toContain(":diff:easy");
    expect(s).toContain("Crime Board");
  });

  it("the full flow: difficulty, level, preview, start, map", async () => {
    await give(tester, "thief_gloves");
    await openCrime();
    const sid = await sessionId();
    const a = click(heistCrimeId(tester, sid, "diff", "easy"));
    await handleHeistCrimeInteraction(a);
    expect(said(a)).toContain(heistCrimeId(tester, sid, "level", "2"));
    const b = click(heistCrimeId(tester, sid, "level", "2"));
    await handleHeistCrimeInteraction(b);
    expect(said(b)).toContain(heistCrimeId(tester, sid, "start", "2"));
    const c = click(heistCrimeId(tester, sid, "start", "2"));
    await handleHeistCrimeInteraction(c);
    const run = await getLiveHeist(tester);
    expect(run?.hostData).toMatchObject({ levelId: 2 });
    expect(said(c)).toContain(`game:crime:${tester}:${run!.runId}`);
    disarmBeat(run!.runId);
  });

  it("back from a level list returns to the difficulties", async () => {
    await openCrime();
    const sid = await sessionId();
    const i = click(heistCrimeId(tester, sid, "home"));
    await handleHeistCrimeInteraction(i);
    expect(said(i)).toContain(":diff:medium");
  });

  it("a start without the gear is refused ephemerally, nothing starts", async () => {
    await openCrime();
    const sid = await sessionId();
    const i = click(heistCrimeId(tester, sid, "start", "8"));
    await handleHeistCrimeInteraction(i);
    expect(said(i)).toContain("Camouflage Kit");
    expect(await getLiveHeist(tester)).toBeNull();
  });

  it("someone else's click is refused and changes nothing", async () => {
    await openCrime();
    const sid = await sessionId();
    const i = click(heistCrimeId(tester, sid, "diff", "easy"), player);
    await handleHeistCrimeInteraction(i);
    expect(i.ephemeral).toBe(true);
    expect(said(i)).toContain("not yours");
  });

  it("a click on an old panel says it expired", async () => {
    await openCrime();
    const i = click(heistCrimeId(tester, "old-session", "diff", "easy"));
    await handleHeistCrimeInteraction(i);
    expect(said(i)).toContain("expired");
  });
});

describe("hc: routing", () => {
  it("acks heist crime panel buttons early, as a deferred update", async () => {
    const { resolveEarlyAckStrategy } = await import("../../src/utils/interactionHelpers");
    const id = heistCrimeId(tester, "s1", "home");
    expect(resolveEarlyAckStrategy(click(id), id)).toBe("deferUpdate");
  });
});
