import { isTester } from "../utils/developerAccess";

/**
 * Off until the owner approves the level art: players keep the old crime
 * board, testers and developers get the heist levels.
 */
export const HEIST_CRIME_LIVE = false;

/** Whether `/crime` shows this player the heist levels. */
export function hasHeistCrime(userId: string): boolean {
  return HEIST_CRIME_LIVE || isTester(userId);
}
