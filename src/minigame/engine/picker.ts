import { gamesInPool } from "./registry";
import { getLastVariant, setLastVariant } from "./variantMemory";
import { getRecentIds, recordRecentId, filterByRecent } from "../../services/jobAntiRepeat";
import type { GameModule, Rng } from "./types";

/** Work games every player gets. Testers get every registered game. */
export const WORK_GAMES_LIVE: ReadonlySet<string> = new Set<string>();

const SECTOR_SHARE = 0.6;

/** The sector's games and the general pool, limited to live games for non-testers. */
export function playableWorkGames(sector: string, tester: boolean): { sector: GameModule<any, any>[]; general: GameModule<any, any>[] } {
  const allowed = (g: GameModule<any, any>) => tester || WORK_GAMES_LIVE.has(g.id);
  return {
    sector: gamesInPool(sector).filter(allowed),
    general: gamesInPool("general").filter(allowed),
  };
}

/**
 * Picks the next shift's game: ~60% from the player's sector when it has
 * games, else the general pool. Never the game just played (when there is
 * another), and prefers games not played recently. null = no game available,
 * so the shift falls back to the typing task.
 */
export async function pickWorkGame(
  userId: string,
  sector: string,
  tester: boolean,
  rng: Rng = Math.random,
): Promise<{ game: GameModule<any, any>; previousVariant: string | null } | null> {
  const pools = playableWorkGames(sector, tester);
  const all = [...pools.sector, ...pools.general];
  if (all.length === 0) return null;

  const recent = await getRecentIds(userId, "game");
  const last = recent[0];
  const notLast = (pool: GameModule<any, any>[]) => {
    const rest = pool.filter((g) => g.id !== last);
    return rest.length > 0 ? rest : pool;
  };

  let pool = pools.sector.length > 0 && rng() < SECTOR_SHARE ? pools.sector : pools.general;
  if (pool.length === 0) pool = all;
  // A one-game pool that only holds the last game: widen before repeating.
  if (pool.length === 1 && pool[0].id === last && all.length > 1) pool = all;

  const candidates = filterByRecent(notLast(pool), recent);
  const game = candidates[Math.floor(rng() * candidates.length)];
  return { game, previousVariant: await getLastVariant(userId, game.id) };
}

/** Remembers a played game and its variant so the next pick and layout differ. */
export async function recordGamePlayed(userId: string, gameId: string, variant: string): Promise<void> {
  await recordRecentId(userId, "game", gameId);
  await setLastVariant(userId, gameId, variant);
}
