import { setTimeout as sleep } from "timers/promises";
import type { Client } from "discord.js";
import prisma from "../utils/prisma";
import { isTester } from "../utils/developerAccess";
import { redisService } from "./redisService";
import { getDmPrefs, isNoticeEnabled } from "./dmPrefsService";
import { NEWS, newsNotice, sendDm } from "./dmNoticeService";

export type NewsAudience = "everyone" | "subscribers";

export const NEWS_SENT_KEY = `fortuna:news:${NEWS.id}:sent`;

/**
 * "everyone" means every player with an account who has not turned DMs off.
 * Filtered in code because older Mongo documents lack these fields.
 */
export async function newsRecipients(audience: NewsAudience): Promise<string[]> {
  const users = await prisma.user.findMany({
    select: { discordId: true, remindersEnabled: true, newsOptIn: true },
  });
  const already = new Set(await redisService.getInstance().smembers(NEWS_SENT_KEY));
  return users
    .filter((u) => u.remindersEnabled !== false && (audience === "everyone" || u.newsOptIn === true))
    .map((u) => u.discordId)
    .filter((id) => !isTester(id) && !already.has(id));
}

/**
 * Slow on purpose: Discord flags bots that open many DMs quickly, and a long
 * run of refusals is how that shows, so it stops there. Each player is marked
 * before the send, so a restart or a second run never repeats a message.
 */
export async function broadcastNews(
  client: Client,
  audience: NewsAudience,
  { pauseMs = 2000, maxFailsInRow = 25 } = {},
): Promise<{ sent: number; failed: number; stopped: boolean }> {
  let sent = 0;
  let failed = 0;
  let failsInRow = 0;
  for (const id of await newsRecipients(audience)) {
    // The list is minutes old by now; someone may have switched DMs off.
    if (!(await getDmPrefs(id)).remindersEnabled) continue;
    if (!(await redisService.getInstance().sadd(NEWS_SENT_KEY, id))) continue;
    if (await sendDm(client, id, newsNotice())) {
      sent++;
      failsInRow = 0;
    } else {
      failed++;
      if (++failsInRow >= maxFailsInRow) return { sent, failed, stopped: true };
    }
    await sleep(pauseMs);
  }
  return { sent, failed, stopped: false };
}
