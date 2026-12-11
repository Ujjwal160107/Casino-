import { applicationEmojiName } from "../utils/applicationEmojiNames";
import type { GameButton } from "./engine/types";

/** Shared control emojis (arrows, OK, cells) used by every work game. */
export const MG_APPLICATION_EMOJI_PREFIX = "mg_";

/** A button whose icon is the shared `mg_<icon>` emoji; it shows `label` until that emoji exists. */
export function control(action: string, label: string, icon: string = action, disabled = false): GameButton {
  return { action, label, disabled, emojiKey: applicationEmojiName(MG_APPLICATION_EMOJI_PREFIX, icon) };
}
