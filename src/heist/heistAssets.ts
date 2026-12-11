import type { Dir } from "./types";

// Art for Fortuna's Heist. Every name is a file stem in src/assets/ (flat, like the cf_ art)
// (found by findAsset); a missing file renders as a placeholder.

export { HEIST_APPLICATION_EMOJI_PREFIX } from "../utils/applicationEmojiNames";

/** D-pad icons, synced as `heist_<key>` application emojis. */
export const HEIST_EMOJI_ASSETS: Readonly<Record<string, string>> = {
  up: "heist_emoji_up.png",
  down: "heist_emoji_down.png",
  left: "heist_emoji_left.png",
  right: "heist_emoji_right.png",
  smoke: "heist_emoji_smoke.png",
};

export const cameraSprite = (facing: Dir) => `heist_camera_${facing}`;
export const laserEmitterSprite = (on: boolean) => `heist_laser_emitter_${on ? "on" : "off"}`;
/** The D-pad arrow art doubles as a guard's next-step badge (and a camera's next facing). */
export const guardNextSprite = (next: Dir) => `heist_emoji_${next}`;
export const fortunaSprite = (facing: Dir, hasGem: boolean) => `heist_fortuna_${facing}${hasGem ? "_gem" : ""}`;
export const FORTUNA_CAUGHT = "heist_fortuna_caught";
export const guardSprite = (facing: Dir) => `heist_guard_${facing}`;
/** Step poses shown while a character slides between cells (see FrameSprite.walk). */
export const fortunaWalk = (facing: Dir, hasGem: boolean): [string, string] =>
  [1, 2].map((n) => `${fortunaSprite(facing, hasGem)}_walk${n}`) as [string, string];
export const guardWalk = (facing: Dir): [string, string] => [1, 2].map((n) => `${guardSprite(facing)}_walk${n}`) as [string, string];
export const GUARD_ALERT = "heist_guard_alert";
export const GEM = "heist_gem";
export const EXIT = "heist_exit";
export const SMOKE = "heist_smoke";
export const coverSprite = (roomId: string) => `heist_cover_${roomId}`;
export const END_ESCAPED = "heist_end_escaped";
export const END_CAUGHT = "heist_end_caught";
