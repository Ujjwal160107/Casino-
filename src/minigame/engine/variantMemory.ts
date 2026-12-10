import { redisService } from "../../services/redisService";

// Each player's last variant per game (a room, a layout), so the next play can
// differ from it. Same 4 h window as the work anti-repeat list.
const TTL_SECONDS = 4 * 60 * 60;
const key = (userId: string, gameId: string) => `game_variant:${userId}:${gameId}`;

export async function getLastVariant(userId: string, gameId: string): Promise<string | null> {
  return redisService.getInstance().get(key(userId, gameId));
}

export async function setLastVariant(userId: string, gameId: string, variant: string): Promise<void> {
  await redisService.getInstance().set(key(userId, gameId), variant, "EX", TTL_SECONDS);
}
