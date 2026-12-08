import { Message } from "discord.js";
import { BOT_DEVELOPER_ID } from "../../utils/developerAccess";
import { v2Reply, plainContainer } from "../../utils/componentsV2";
import { newsNotice } from "../../services/dmNoticeService";
import { broadcastNews, newsRecipients, type NewsAudience } from "../../services/newsService";

/** Owner only: `news` previews, `news send` reaches subscribers, `news send everyone` all players. */
export async function handleNews(message: Message, args: string[]) {
  if (message.author.id !== BOT_DEVELOPER_ID) return;
  const say = (text: string) => message.reply(v2Reply(plainContainer(text)));

  if (args[0]?.toLowerCase() !== "send") {
    await message.reply(v2Reply(newsNotice()));
    const [everyone, subscribers] = await Promise.all([newsRecipients("everyone"), newsRecipients("subscribers")]);
    return say(
      `Preview only. Not yet sent to: **${everyone.length}** players, **${subscribers.length}** of them subscribers.\n` +
      "`news send` reaches subscribers. `news send everyone` reaches all players.",
    );
  }

  const audience: NewsAudience = args[1]?.toLowerCase() === "everyone" ? "everyone" : "subscribers";
  const count = (await newsRecipients(audience)).length;
  await say(`Sending to **${count}** players, about ${Math.ceil((count * 2) / 60)} minutes.`);
  const { sent, failed, stopped } = await broadcastNews(message.client, audience);
  return say(
    `${stopped ? "**Stopped:** Discord kept refusing." : "Done."} Sent **${sent}**, not delivered **${failed}**.`,
  );
}
