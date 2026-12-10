import { getCrimeByKey } from "../data/crimeCatalog";
import { isTester } from "../utils/developerAccess";
import { applicationEmojiName } from "../utils/applicationEmojiNames";
import { registerGame, getGame } from "../minigame/engine/registry";
import type { GameButton, GameModule, GameResult } from "../minigame/engine/types";
import { HEIST_CRIMES, HEIST_LIVE_CRIMES, HEIST_TIERS, HeistTier, getRoom, roomsForCrime } from "./rooms";
import { ALARM_MS, IDLE_STEP_MS, activeMsAt, applyIdleStep, applyMove, createHeist, payoutMultiplier } from "./rules";
import { heistFrameSpec } from "./heistView";
import { END_CAUGHT, END_ESCAPED, HEIST_APPLICATION_EMOJI_PREFIX } from "./heistAssets";
import type { Dir, HeistState } from "./types";

export interface HeistParams {
  crimeKey: string;
  /** A fixed room (developer practice); otherwise one of the crime's rooms. */
  roomId?: string;
}

const MOVES: ReadonlySet<string> = new Set<Dir | "smoke">(["up", "down", "left", "right", "smoke"]);
const HINT = "Grab the gem and get out the far side. Stay out of the lit cones.";

/** Whether this player gets the heist instead of the crime's text stages. */
export function isHeistCrimeFor(userId: string, crimeKey: string): boolean {
  return HEIST_CRIMES.has(crimeKey) && (HEIST_LIVE_CRIMES.has(crimeKey) || isTester(userId));
}

const pad = (action: string, label: string, disabled = false): GameButton => ({
  action,
  label,
  disabled,
  emojiKey: applicationEmojiName(HEIST_APPLICATION_EMOJI_PREFIX, action),
});

const room = (s: HeistState) => getRoom(s.roomId)!;

export const heistGame: GameModule<HeistState, HeistParams> = {
  id: "heist",
  pool: null,
  beatMs: IDLE_STEP_MS,

  create(rng, now, previousVariant, { crimeKey, roomId }) {
    const crime = getCrimeByKey(crimeKey);
    if (!crime || !HEIST_CRIMES.has(crimeKey)) throw new Error("This job has no heist yet.");
    const all = roomsForCrime(crimeKey);
    const fixed = roomId ? all.find((r) => r.id === roomId) : undefined;
    if (roomId && !fixed) throw new Error(`Room ${roomId} is not part of ${crime.name}.`);
    // Never the same room twice in a row when the crime has another.
    const fresh = all.filter((r) => r.id !== previousVariant);
    const pool = fresh.length ? fresh : all;
    const chosen = fixed ?? pool[Math.floor(rng() * pool.length)];
    return { state: createHeist(chosen, HEIST_TIERS[crime.tier as HeistTier].guards, rng, now), variant: chosen.id };
  },

  press(state, action, rng, now) {
    // Spacers and forged ids land here too: only real moves reach the rules.
    if (!MOVES.has(action)) return state;
    return applyMove(state, room(state), action as Dir | "smoke", rng, now);
  },

  beat(state, rng, now) {
    return applyIdleStep(state, room(state), rng, now);
  },

  view(state) {
    return {
      hint: HINT,
      frame: heistFrameSpec(state, room(state)),
      rows: [
        [null, pad("up", "Up"), null],
        [pad("left", "Left"), pad("smoke", "Smoke", state.smokeLeft <= 0), pad("right", "Right")],
        [null, pad("down", "Down"), null],
      ],
    };
  },

  result(state): GameResult | null {
    switch (state.outcome) {
      case "playing":
        return null;
      case "escaped":
        return { outcome: "win", headline: "Escaped", multiplier: payoutMultiplier(state, room(state)), summary: "You got out with the gem.", endArt: END_ESCAPED };
      case "escaped_empty":
        return { outcome: "partial", headline: "Escaped", summary: "You slipped out without the gem. No payout, no fine.", endArt: END_ESCAPED };
      case "caught":
        return { outcome: "fail", headline: "Caught", summary: "A guard spotted you.", endArt: END_CAUGHT };
      case "alarm":
        return { outcome: "fail", headline: "Alarm tripped", summary: "Time ran out and the alarm tripped.", endArt: END_CAUGHT };
    }
  },

  expired(state, now) {
    return activeMsAt(state, now) >= ALARM_MS;
  },
};

if (!getGame(heistGame.id)) registerGame(heistGame);
