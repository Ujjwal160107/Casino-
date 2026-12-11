import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameModule, GameResult } from "../../engine/types";
import type { FrameLabel, FrameSprite, FrameTint } from "../../frameRenderer";
import { BEAT_MS, LIMIT_MS, PICK_BEATS, ROUNDS, beat, choose, createShell, isOver, outcomeOf, swapsFor, type ShellState } from "./rules";

const CELL_PX = 96;
const SWAP_TINT = "rgba(255, 210, 60, 0.35)";
const RIGHT_TINT = "rgba(60, 200, 90, 0.4)";
const WRONG_TINT = "rgba(220, 60, 60, 0.4)";

function frame(s: ShellState) {
  const sprites: FrameSprite[] = [];
  const tints: FrameTint[] = [];
  const labels: FrameLabel[] = [];
  const showPrize = s.phase === "show";
  for (let x = 0; x < s.cups; x++) {
    if (showPrize && x === s.prizeAt) sprites.push({ asset: `mg_shell_prize_${s.prize}`, x, y: 0 });
    sprites.push({ asset: "mg_shell_cup", x, y: 0, alpha: showPrize ? 0.45 : 1 });
    labels.push({ x, y: 0, text: String(x + 1) });
  }
  if (s.phase === "shuffle" && s.lastSwap) for (const x of s.lastSwap) tints.push({ x, y: 0, color: SWAP_TINT });
  if (s.phase === "show" && s.reveal?.picked != null) {
    tints.push({ x: s.reveal.picked, y: 0, color: s.reveal.picked === s.reveal.prizeAt ? RIGHT_TINT : WRONG_TINT });
  }

  const round = `Round ${Math.min(s.round + 1, ROUNDS)}/${ROUNDS} · Found ${s.wins}`;
  const step = s.phase === "show"
    ? `${lastResult(s)}Watch the ${s.prize}…`
    : s.phase === "shuffle"
      ? `Swap ${s.swapsDone}/${swapsFor(s)}: cups ${s.lastSwap ? s.lastSwap.map((c) => c + 1).join(" and ") : "—"}`
      : `Pick a cup! (${PICK_BEATS - s.waited} beats left)`;
  return { background: `mg_shell_table_${s.table}`, cols: s.cups, rows: 1, cellPx: CELL_PX, tints, sprites, labels, hud: `${round} · ${step}` };
}

function lastResult(s: ShellState): string {
  if (!s.reveal) return "";
  if (s.reveal.picked === null) return "Too slow! ";
  return s.reveal.picked === s.reveal.prizeAt ? "Found it! " : `It was cup ${s.reveal.prizeAt + 1}. `;
}

export const shellGame: GameModule<ShellState> = {
  id: "shell",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createShell(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, rng, now) {
    const m = /^c(\d+)$/.exec(action);
    return m ? choose(state, Number(m[1]), rng, now) : state;
  },

  beat,

  view(s) {
    const picking = s.phase === "pick";
    return {
      hint: "Keep your eye on the prize. The yellow cups just swapped.",
      frame: frame(s),
      rows: [Array.from({ length: s.cups }, (_, i) => control(`c${i}`, `Cup ${i + 1}`, `n${i + 1}`, !picking))],
    };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "Sharp Eyes" : outcome === "partial" ? "Nearly" : "Fooled";
    return { outcome, headline, summary: `You found the ${s.prize} ${s.wins} of ${ROUNDS} times.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS,
};

if (!getGame(shellGame.id)) registerGame(shellGame);
