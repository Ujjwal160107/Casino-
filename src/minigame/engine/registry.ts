import type { GameModule } from "./types";

const GAMES = new Map<string, GameModule<any, any>>();

export function registerGame(game: GameModule<any, any>): void {
  if (GAMES.has(game.id)) throw new Error(`Minigame "${game.id}" is already registered.`);
  GAMES.set(game.id, game);
}

export function getGame(id: string): GameModule<any, any> | undefined {
  return GAMES.get(id);
}

export function gamesInPool(pool: string): GameModule<any, any>[] {
  return [...GAMES.values()].filter((g) => g.pool === pool);
}
