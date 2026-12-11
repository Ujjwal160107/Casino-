import type { FrameSpec } from "../frameRenderer";

export type Rng = () => number;
export type HostKind = "crime" | "work";
export type Outcome = "win" | "partial" | "fail";

export interface GameResult {
  outcome: Outcome;
  /** Short end-card heading, e.g. "Escaped". */
  headline: string;
  /** Extra payout factor, e.g. the heist's speed bonus. */
  multiplier?: number;
  summary: string;
  /** Asset drawn on the end card, if the game has one. */
  endArt?: string;
}

export interface GameButton { action: string; emojiKey: string; label: string; disabled?: boolean }

/**
 * What a game shows. The heading comes from the host (e.g. the crime's name);
 * `hint` is the game's one-line instruction. `null` in a row is a disabled
 * spacer, so grids keep their shape.
 */
export interface GameView { hint: string; frame: FrameSpec; rows: (GameButton | null)[][] }

/** One game's rules and look. Pure: no Discord, no Redis. */
export interface GameModule<S, P = void> {
  id: string;
  /** A sector key, "general", or null for games a host starts directly (heist). */
  pool: string | null;
  beatMs: number;
  create(rng: Rng, now: number, previousVariant: string | null, params: P): { state: S; variant: string };
  /** Returning the same reference means "nothing happened". */
  press(state: S, action: string, rng: Rng, now: number): S;
  beat(state: S, rng: Rng, now: number): S;
  view(state: S): GameView;
  /** null while still playing. */
  result(state: S): GameResult | null;
  /** Past its active-time limit. */
  expired(state: S, now: number): boolean;
}

export interface EngineRun<S = unknown> {
  runId: string;
  ownerId: string;
  host: HostKind;
  gameId: string;
  turn: number;
  state: S;
  hostData: Record<string, unknown>;
  /** The turn right after the player's last press. A button drawn before it is a double click. */
  pressTurn?: number;
}

/** Where a run's screens go: the latest button press, or the message a command replied with. */
export interface GameScreen {
  ownerId: string;
  edit(payload: object): Promise<unknown>;
  /** Posts to the bot's log channel. `description` reads after the player's name. */
  log?(title: string, description: string): Promise<void>;
}

/** What a finished game means. The engine never moves money itself. */
export interface GameHost {
  title(run: EngineRun): string;
  /** Returns the end card's body text. */
  settle(run: EngineRun, result: GameResult, screen: GameScreen): Promise<string>;
}

export type StepResult<S = unknown> =
  /** `previous` is the run the step was applied to, so the screen can animate the change. */
  | { kind: "advanced" | "ended" | "noop"; run: EngineRun<S>; previous?: EngineRun<S> }
  | { kind: "invalid" };
