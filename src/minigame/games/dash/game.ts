import { registerGame, getGame } from "../../engine/registry";
import { activeMsAt } from "../../engine/activeClock";
import { control } from "../../controls";
import type { GameModule, GameResult } from "../../engine/types";
import type { FrameSprite, FrameTint } from "../../frameRenderer";
import { BEAT_MS, HEIGHT, LIMIT_MS, PARCELS, WIDTH, createDash, drive, grid, isOver, move, outcomeOf, type DashState, type Dir } from "./rules";

const CELL_PX = 64;
const BUILDING = "rgba(30, 32, 40, 0.85)";
const MOVES: ReadonlySet<string> = new Set<Dir>(["up", "down", "left", "right"]);

function frame(s: DashState) {
  const g = grid(s);
  const tints: FrameTint[] = [];
  g.forEach((row, y) => [...row].forEach((c, x) => { if (c === "#") tints.push({ x, y, color: BUILDING }); }));
  const sprites: FrameSprite[] = [];
  if (!s.carrying) sprites.push({ asset: "mg_dash_parcel", ...s.parcel });
  sprites.push({ asset: "mg_dash_door", ...s.door, alpha: s.carrying ? 1 : 0.45 });
  s.cars.forEach((c, i) => sprites.push({ id: `car-${i}`, asset: `mg_dash_car_${c.dx > 0 ? "right" : "left"}`, x: c.x, y: c.y }));
  sprites.push({ id: "scooter", asset: `mg_dash_scooter_${s.facing}`, ...s.scooter });
  if (s.carrying) sprites.push({ id: "scooter-parcel", asset: "mg_dash_parcel", ...s.scooter, badge: true });

  const left = Math.max(0, Math.ceil((LIMIT_MS - s.activeMs) / 1000));
  const job = s.carrying ? "Ride to the door" : "Pick up the parcel";
  const hud = `Delivered ${s.delivered}/${PARCELS} · ${job} · ${left}s left · Crashes ${s.crashes}`;
  return { background: `mg_dash_bg_${s.mapId}`, cols: WIDTH, rows: HEIGHT, cellPx: CELL_PX, tints, sprites, hud, grid: "rgba(255,255,255,0.08)" };
}

export const dashGame: GameModule<DashState> = {
  id: "dash",
  pool: "general",
  beatMs: BEAT_MS,

  create(rng, now, previousVariant) {
    const state = createDash(rng, now, previousVariant);
    return { state, variant: state.variant };
  },

  press(state, action, rng, now) {
    return MOVES.has(action) ? move(state, action as Dir, rng, now) : state;
  },

  beat: drive,

  view(s) {
    return {
      hint: "Grab the parcel and ride it to the door. Cars move every beat.",
      frame: frame(s),
      rows: [
        [null, control("up", "Up"), null],
        [control("left", "Left"), null, control("right", "Right")],
        [null, control("down", "Down"), null],
      ],
    };
  },

  result(s): GameResult | null {
    if (!isOver(s)) return null;
    const outcome = outcomeOf(s);
    const headline = outcome === "win" ? "All Delivered" : outcome === "partial" ? "Some Delivered" : "Nothing Delivered";
    return { outcome, headline, summary: `You delivered ${s.delivered} of ${PARCELS} parcels.` };
  },

  expired: (s, now) => activeMsAt(s, now) >= LIMIT_MS + 30_000,
};

if (!getGame(dashGame.id)) registerGame(dashGame);
