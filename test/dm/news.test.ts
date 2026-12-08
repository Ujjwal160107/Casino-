import { describe, it, expect, beforeEach, afterAll } from "vitest";
import type { Client } from "discord.js";
import { testPrisma, seedUser, resetUser } from "../helpers";
import { broadcastNews, NEWS_SENT_KEY } from "../../src/services/newsService";
import { redisService } from "../../src/services/redisService";

const plain = "news-plain";
const fan = "news-fan";
const muted = "news-muted";
const ids = [plain, fan, muted];

function fakeClient(accepts = true) {
  const sentTo: string[] = [];
  const client = {
    users: {
      fetch: async (id: string) => ({
        send: async () => {
          if (!accepts) throw new Error("refused");
          sentTo.push(id);
        },
      }),
    },
  } as unknown as Client;
  return { client, sentTo };
}

const quick = { pauseMs: 0 };

describe("news broadcast", () => {
  beforeEach(async () => {
    for (const id of ids) await seedUser(id);
    // The broadcast reads every player, so mute leftovers from other files.
    await testPrisma.user.updateMany({ where: { discordId: { notIn: ids } }, data: { remindersEnabled: false } });
    await testPrisma.user.update({ where: { discordId: fan }, data: { newsOptIn: true } });
    await testPrisma.user.update({ where: { discordId: muted }, data: { remindersEnabled: false, newsOptIn: true } });
    await redisService.del(NEWS_SENT_KEY);
  });

  afterAll(async () => {
    for (const id of ids) await resetUser(id);
    await redisService.del(NEWS_SENT_KEY);
  });

  it("reaches every player except those who turned DMs off", async () => {
    const { client, sentTo } = fakeClient();
    const result = await broadcastNews(client, "everyone", quick);
    expect(sentTo.sort()).toEqual([fan, plain]);
    expect(result).toEqual({ sent: 2, failed: 0, stopped: false });
  });

  it("reaches only opted-in players for the subscriber audience", async () => {
    const { client, sentTo } = fakeClient();
    await broadcastNews(client, "subscribers", quick);
    expect(sentTo).toEqual([fan]);
  });

  it("never sends the same news to a player twice", async () => {
    await broadcastNews(fakeClient().client, "everyone", quick);
    const again = fakeClient();
    await broadcastNews(again.client, "everyone", quick);
    expect(again.sentTo).toEqual([]);
  });

  it("stops when Discord keeps refusing", async () => {
    const result = await broadcastNews(fakeClient(false).client, "everyone", { pauseMs: 0, maxFailsInRow: 1 });
    expect(result).toEqual({ sent: 0, failed: 1, stopped: true });
  });
});
