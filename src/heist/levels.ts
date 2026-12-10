// The heist crime's levels and difficulties, as data. Adding a level is an
// entry here plus its rooms and art.

export type Difficulty = "easy" | "medium" | "hard";

export interface DifficultyDef {
  label: string;
  /** Shop item a player must own to attempt this difficulty. */
  gearKey: string;
  /** Durability each heist takes from that item (of 100). */
  wear: number;
  /** How many cells ahead guards see. */
  cone: number;
  jail: { chance: number; seconds: number };
  /** Times TAX_CONFIG.crimeHeatGain, added on a win and on a catch. */
  heatMultiplier: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: { label: "Easy", gearKey: "thief_gloves", wear: 10, cone: 2, jail: { chance: 0.1, seconds: 1200 }, heatMultiplier: 1.3 },
  medium: { label: "Medium", gearKey: "eclipse_mask", wear: 10, cone: 3, jail: { chance: 0.2, seconds: 2700 }, heatMultiplier: 1.6 },
  hard: { label: "Hard", gearKey: "camouflage_kit", wear: 10, cone: 3, jail: { chance: 0.35, seconds: 3600 }, heatMultiplier: 2.0 },
};

/** Tile set a level's rooms are drawn with. */
export type HeistTheme =
  | "pawn" | "boutique" | "gallery" | "warehouse" | "estate"
  | "museum" | "casino" | "vault" | "train" | "penthouse";

export interface HeistLevel {
  id: number;
  name: string;
  difficulty: Difficulty;
  theme: HeistTheme;
  width: number;
  height: number;
  guards: number;
  /** Cameras and laser gates in each of the level's rooms. */
  cameras: number;
  lasers: number;
  pay: { min: number; max: number };
}

const level = (
  id: number, name: string, difficulty: Difficulty, theme: HeistTheme,
  [width, height]: [number, number], [guards, cameras, lasers]: [number, number, number], min: number, max: number,
): HeistLevel => ({ id, name, difficulty, theme, width, height, guards, cameras, lasers, pay: { min, max } });

export const HEIST_LEVELS: readonly HeistLevel[] = [
  level(1, "Corner Pawn Shop", "easy", "pawn", [7, 5], [1, 0, 0], 150_000, 250_000),
  level(2, "Jewelry Boutique", "easy", "boutique", [7, 5], [1, 0, 0], 180_000, 300_000),
  level(3, "Art Gallery Night", "easy", "gallery", [8, 6], [1, 0, 0], 220_000, 350_000),
  level(4, "Cargo Warehouse", "easy", "warehouse", [7, 5], [1, 0, 0], 250_000, 400_000),
  level(5, "Mansion Party", "medium", "estate", [11, 8], [2, 1, 0], 600_000, 1_000_000),
  level(6, "Museum Exhibit", "medium", "museum", [11, 8], [2, 2, 0], 750_000, 1_250_000),
  level(7, "Casino Back Room", "medium", "casino", [12, 8], [3, 2, 0], 900_000, 1_500_000),
  level(8, "Bank Vault", "hard", "vault", [13, 9], [3, 2, 1], 2_000_000, 3_200_000),
  level(9, "Private Train", "hard", "train", [15, 6], [2, 1, 3], 2_500_000, 4_000_000),
  level(10, "Rival Tycoon's Penthouse", "hard", "penthouse", [13, 9], [3, 2, 3], 3_000_000, 5_000_000),
];

export function getLevel(id: number): HeistLevel | undefined {
  return HEIST_LEVELS.find((l) => l.id === id);
}

export function levelsFor(d: Difficulty): HeistLevel[] {
  return HEIST_LEVELS.filter((l) => l.difficulty === d);
}

/** A catch fines half the level's pay range. */
export function fineRange(l: HeistLevel): { min: number; max: number } {
  return { min: Math.floor(l.pay.min / 2), max: Math.floor(l.pay.max / 2) };
}

/**
 * The three old heist crimes and the level each one plays. Removed with the
 * old crime board.
 */
export const LEGACY_CRIME_LEVEL: Readonly<Record<string, number>> = {
  bait_warehouse_heist: 4,
  eclipse_night_rob: 5,
  bank_vault_heist: 8,
};
