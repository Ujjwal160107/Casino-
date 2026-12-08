export type Dir = "up" | "down" | "left" | "right";
export type Pos = { x: number; y: number };
export type Cell = "wall" | "floor" | "cover" | "start" | "exit";

export interface Room {
  id: string;
  crimeKey: string;
  width: number;
  height: number;
  /** Indexed [y][x]. */
  cells: Cell[][];
  /** Escaping with the gem in this many moves or fewer earns the speed bonus. */
  par: number;
  /** Asset name of the room's background art. */
  background: string;
}

export interface Guard {
  pos: Pos;
  facing: Dir;
  /** Direction for the next step, decided a turn ahead so the "?" warning is honest. */
  next: Dir;
}

export type HeistOutcome = "playing" | "escaped" | "escaped_empty" | "caught" | "alarm";

export interface HeistState {
  roomId: string;
  turn: number;
  fortuna: Pos;
  facing: Dir;
  guards: Guard[];
  /** null once taken. */
  gem: Pos | null;
  hasGem: boolean;
  smokeLeft: number;
  blindTurns: number;
  moves: number;
  /** Alarm clock: time counted only while the bot is up (gaps are capped). */
  activeMs: number;
  lastEventAt: number;
  outcome: HeistOutcome;
}
