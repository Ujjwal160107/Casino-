# Fortuna's Heist — visual stealth minigame for heist crimes

Date: 2026-12-08 · Status: draft for owner approval

## Intent

Today every crime minigame is a text prompt with 3–4 answer buttons
(`src/data/crimeMinigameCatalog.ts`). The owner wants interactive minigames
with immersive visuals that change with what the player does, the way RPG
bots render battles from pre-made sprites.

This is the first of those minigames: Lady Fortuna, dressed for a robbery,
sneaks across a room past wandering guards, grabs a gem and slips out the
other side. The player steers her with a D-pad of buttons under an image the
bot redraws after every move.

It is solo by design. The previous update (Crime Families) was grindy and
gated; this one upgrades a feature players already use.

## Goals

- A heist that looks and feels like a small game, not a quiz.
- Every capture feels like the player's mistake, not a coin flip.
- Art is all generated for the bot: no default emoji anywhere in the game.
- The image renderer and the D-pad session are their own modules, so the
  next visual minigame reuses them.

## Non-goals

- A general visual-minigame engine. Generalize when game #2 exists.
- Real-time animation. Discord cannot stream it (see Constraints).
- Multiplayer or spectating.
- Changing crime cooldowns, gear requirements, payout ranges or penalties.
- Replacing the text stages of any crime other than the three below.

## Anti-goals

- Captures that come with no warning. Players will call it rigged.
- A run that dies on a bot restart or a Discord hiccup, with the cooldown
  already spent.
- Silent render failures. Oversized or broken payloads must fall back
  visibly (see the ComponentsV2 40-component limit; `index.ts` swallows
  50035).

## Constraints

- **Discord edit rate:** a bot can edit a message about 5 times per 5 s per
  channel. Each edit re-uploads the image (~0.3–1 s). So the game is
  turn-based, and the frame must be small and fast to render.
- **Rendering:** `canvas` (node-canvas) is already a dependency and draws
  the rank cards and VS images (`src/utils/imageUtils.ts`,
  `src/services/imageService.ts`).
- **Crime flow today:** `crime:confirm` in
  `src/handlers/crimeInteractionHandler.ts` sets the crime cooldown, then
  `startCrimeRun` (`src/services/crimeRunService.ts`) stores a `CrimeRun` in
  Redis (`crime_run:<userId>`, 7-day TTL) and shows stage 1. Answers are
  CAS-guarded by `swapRun`; a terminal outcome removes the run atomically.
  Abandoned runs are fined via `claimAbandonedCrimeRun` the next time the
  player opens `crime`. Results go through `resolveCrimeSuccess` /
  `resolveCrimeFailure` in `src/services/crimeService.ts`.
- **Application emojis:** managed by families in
  `src/utils/applicationEmojiFamilies.ts` and synced by
  `src/scripts/syncShopApplicationEmojis.ts`. A new family is a registry
  entry, not a branch in the script.
- Identity is `discordId` only (V2 global economy).

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **PNG per turn** (chosen) | node-canvas composites a cached room background plus sprites each turn and the message is edited. Fast, small, uses what the repo has. | Chosen |
| Animated GIF per step | Shows guards gliding between cells. 5–10× heavier to render and upload, worse under the edit limit. | Rejected |
| Emoji-grid text | Cheapest, no rendering. Not immersive, and it would use default emoji. | Rejected |

Movement options considered: pure turn-based (no pressure), timer-driven
(laggy, rate-limited, unfair when Discord is slow). The owner chose
**turns plus an idle clock**.

## The game, as decided

### Where it lives

The heist replaces the text stages of three crimes, one per tier:

| Crime | Key | Tier | Grid | Guards |
|---|---|---|---|---|
| Bait Warehouse Heist | `bait_warehouse_heist` | high | 9×7 | 2 |
| Eclipse Night Robbery | `eclipse_night_rob` | elite | 11×8 | 3 |
| Bank Vault Heist | `bank_vault_heist` | legendary | 13×9 | 4 |

Players reach them through `!crime` exactly as today. Cooldown, prep gear,
payout range and failure penalty are unchanged.

### Map

- Each crime has a few **handmade rooms**: walls, cover cells, an entrance
  on one side and an exit on the other. The background art is drawn to
  match the room's walls exactly.
- Each run randomizes **guard start cells** and the **gem cell**. Guards
  never start inside Fortuna's starting area or in sight of it.
- The grid itself is not drawn; walls and props imply it.

### Turn

```
press ► ──► Fortuna moves 1 cell (or uses smoke)
            └─► every guard takes 1 step
                └─► check sight ──► caught / continue
                    └─► redraw + edit message

idle 5 s ──► guards take 1 step ──► check sight ──► redraw
```

- Fortuna cannot walk through walls; a blocked press costs nothing and does
  not advance guards.
- Picking up the gem is automatic on entering its cell.

### Guards

- **Random wandering:** each step a guard keeps its direction or picks a
  new one at random, never into a wall.
- **"?" warning:** a guard about to change direction shows a "?" bubble
  for one turn first. The new direction is decided a turn ahead so the
  warning is honest.
- **Vision:** a cone in the facing direction, blocked by walls, drawn as a
  faint tint on the map. Cover cells hide Fortuna from cones.
- **Spotted = instantly caught.** There is no chase.

### Tools

- **Cover cells** (crates, plants, desks) hide Fortuna from every cone,
  including an adjacent guard's. Guards never walk onto cover, so cover is
  truly safe; walls block both.
- **One smoke bomb per run:** all cones switch off for 2 turns. Shown as a
  centre button in the D-pad; disabled after use.

### Ending a run

| Outcome | Result |
|---|---|
| Reach the exit with the gem | Crime success, normal payout |
| Same, within the map's **par** move count | Success with **+25% speed bonus** |
| Reach the exit without the gem | Run ends: no money, fine or jail; the crime cooldown stays spent (owner's call: stops free room scouting) |
| Seen by a guard | Crime failure (same fine, heat, jail as today) |
| Walking into a guard's cell, or a guard stepping onto Fortuna's cell | Caught, even on cover |
| 3 minutes of **bot-up** time elapse | Alarm trips: failure, unless already at the exit |
| Walk away | The idle clock keeps stepping guards and the alarm trips at 3 minutes: failure |
| Bot restarts mid-run | **The clock pauses** while the bot is down; the run resumes on the next press or the next `crime` open (owner's call) |

### Controls

```
[    ] [ ▲ ] [    ]
[ ◄  ] [ 💨 ] [ ►  ]
[    ] [ ▼ ] [    ]
```

Three action rows of three buttons; corner buttons are disabled spacers.
Every button icon is a generated **application emoji** (arrows, smoke). No
default emoji. Only the run's owner can press them.

### Screens

- **Map frame:** room background, cover props, gem (if not taken), exit
  marker, guard sprites with cones and "?" bubbles, Fortuna sprite, and a
  small HUD strip: moves / par, time left, smoke ready.
- **End cards:** two illustrated images, *Escaped* (Fortuna with the gem)
  and *Caught* (Fortuna in cuffs), with payout or fine text drawn on top.

### Art

- **Top-down pixel art.** Fortuna matches the existing character
  (`src/assets/fortuna.jpeg`, `cf_fortuna_don.png`) in a dark thief outfit.
- Sprite set:
  - Fortuna: 4 directions × (with gem, without gem) + caught = 9
  - Guard: 4 directions = 4, plus a "?" bubble overlay
  - Gem, exit marker, smoke overlay, cover props per room theme
  - Backgrounds: **one per handmade room, 6–9 total** (2–3 per crime:
    warehouse, night estate, bank vault), each with walls drawn exactly
    where the room data puts them (owner's call)
  - End cards: Escaped, Caught
  - Application emojis: up, down, left, right, smoke
- **Process:** generated with ChatGPT through Claude in Chrome. A style
  sample (Fortuna, one guard, one floor tile, one room) is approved by the
  owner before the full set is made.

## Builder notes (calls made, correct if wrong)

- **One active run per player**, reusing the `crime_run:<userId>` key. The
  run gains a heist state (positions, guard directions and pending turns,
  gem taken, smoke turns left, moves, started-at). Plain text-stage crimes
  are untouched.
- **State lives in Redis** and every move is CAS-guarded like
  `submitStageAnswer`, so double-clicks and the idle tick cannot both
  advance the same turn.
- **Idle clock:** a per-run timer in the process that owns the message
  edits; if it is lost (restart), the next press simply continues.
- **Paused alarm clock:** the run stores `activeMs` and `lastEventAt`. Each
  event (press or idle tick) adds `min(now - lastEventAt, 10 s)` to
  `activeMs`. Idle ticks fire every 5 s while the bot is up, so a gap over
  10 s means downtime and is not counted. The alarm trips at
  `activeMs >= 180 s`.
- **Abandoned-run path:** `claimAbandonedCrimeRun` must not fine a heist
  run that still has active time left; opening `crime` re-shows the map
  instead. A heist run whose alarm already tripped settles as failure as
  today.
- **Rendering:** room backgrounds are loaded and cached once; each frame
  draws sprites on top. Frame size around 64 px cells (≈ 576–832 px wide).
  A render failure falls back to a text summary and never eats the run.
- **Speed bonus:** `resolveCrimeSuccess` gains an optional payout
  multiplier; par is stored per handmade room.
- **Modules:** heist rules (pure, testable: movement, guard AI, sight,
  outcomes), heist renderer, D-pad session/handler, room data. The
  renderer and D-pad session do not know about guards or gems.
- **Emojis:** a new `heist` application-emoji family.

- **Art sequencing:** build and merge the game with placeholder sprites
  behind a per-crime switch. The three crimes keep their text stages until
  the owner approves the final art, then switch over. Art is generated
  through Claude in Chrome on the owner's ChatGPT session.

## Left to the builder

- Room layouts and par values (2–3 rooms per crime to start).
- Cone length per tier (start at 3 cells; tune after playtest).
- Exact HUD layout and fonts within the existing design rules (flat, no
  gradients).

## Risks

- Instant capture plus random wandering may still feel harsh. Plan a tuning
  pass on cone length and guard count after the first playtest.
- AI-generated sprites drift between poses. The style-sample gate exists to
  catch this early.
