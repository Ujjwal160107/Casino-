# Visual minigame engine + general work games (wave 1) — design

Date: 2026-12-09 · Owner-approved direction: approach B (shared engine).

## Intent

`!work` today is "type this code": 9 of its 10 tasks are typing a code, the
10th is one button pick (`src/data/jobTasks.ts`, `src/services/minigameService.ts`).
Players find it boring. The owner wants every minigame in the bot to become a
visual game like Fortuna's Heist: a picture that redraws every turn, buttons
underneath, and things that move on their own between presses.

Two meanings of "dynamic", both required:

1. **Never feels repeated.** Each play of a game differs from the last one the
   player saw: layout, orientation, positions, speed, theme. The same game must
   not come up twice in a row.
2. **Moves in real time.** The scene advances on its own every beat
   (1.5–2.5 s), not only when a button is pressed.

## Waves

| Wave | Content |
|---|---|
| **1 (this doc)** | Shared engine, the heist moved onto it, `!work` wired to it, the 8 general games |
| 2+ | 3 job-specific games per sector (7 sectors, 21 games), one or two sectors per wave |

Job games are listed at the end for context only; they are not in scope here.

## Goals

- One engine runs every visual minigame: run storage, double-click safety,
  the beat clock, button routing, redraw, end-of-game settlement.
- A game is one module that only knows its own rules and look.
- `!work` rolls a game per shift: ~60% from the player's sector pool, ~40%
  from the general pool. Until a sector has job games, 100% general.
- No back-to-back repeat of a game, and each play's variation differs from the
  player's previous variation of that game.
- Shift results become **win / partial / fail**.
- All art follows the standing art rules (below).

## Non-goals

- Job-specific games (wave 2+).
- Replacing `!study`, crime text stages or other minigames (later waves; the
  engine should not block them, but nothing is built for them now — YAGNI).
- Changing work pay, stress, reputation, gear or buff balance. The existing
  shift-settlement logic stays; it is only moved behind a function.
- Smooth animation. Discord can't do it; a beat is one message edit.

## Anti-goals (a failure even if it works)

- **Games that feel rigged.** Discord edits lag ~0.5–1 s. Every timed input
  must be judged on the beat the player *saw*, not on wall-clock arrival.
  Pure reflex games are out.
- **Eight near-copies of the heist plumbing.** Shared mechanics live once.
- **Two engines.** The heist must run on the same engine, not beside it.
- **AI-looking art, any Gemini logo, or sprite backgrounds.**

## Constraints

- **Discord:** ~1 edit/s per message comfortably; beats are 1.5–2.5 s.
  ComponentsV2 caps a message at 40 components; a payload over it fails
  *silently* (index.ts swallows 50035). Max 5 buttons per row.
  Interaction tokens last 15 min (work games last under 2 min).
- **Restarts:** the bot deploys often. A run in progress must survive a
  restart. Precedent from the heist: the clock pauses while the bot is down
  and the next press resumes; downtime never costs the player.
- **Races:** two presses, or a press and a beat, can land together. Exactly
  one may advance the state; a run may settle exactly once (precedent:
  `swapRun` Lua compare-and-swap in `crimeRunService.ts`).
- **Shift lock + cooldown:** today a shift takes a 300 s `work_active` claim
  and sets `lastShift`. A shift that becomes a visual game must start the
  cooldown when the game starts (same as work events do today with a ticket),
  so a player can't start a second shift while one is running.
- **Art rules (owner, standing):** generate on flat #FF00FF / #00FF00, run
  through `src/scripts/pixelizeArt.js` (keys background, removes the Gemini
  logo, snaps to the shared palette), view every file before it lands in
  `src/assets/`. No default emoji in game UI: controls are application emojis.
- **Testers** (developer IDs) bypass work cooldowns today and keep doing so.

## Approaches considered

| | Approach | Trade-off | |
|---|---|---|---|
| A | Copy the heist plumbing per game | Fastest first game; 8 then 29 copies, every fix made N times | rejected (DRY) |
| **B** | **Extract a shared engine from the heist; each game is a module** | One place for storage, clock, routing, settlement, variety; costs moving the shipped heist onto it | **chosen by owner** |
| C | In-memory games like today's `!work` | Least code; a deploy loses the shift, no race safety, clock rebuilt anyway | rejected |

The owner asked that the build follow DRY, SOLID, KISS, YAGNI, SoC and SRP.
The engine therefore supports what the heist and these 8 games need, and
nothing speculative for the 21 unbuilt job games.

## Design

### Responsibilities (one sentence each)

| Module | Its one job |
|---|---|
| **Game module** (one per game) | Rules and look of one game: create a varied start state, step it on a press or a beat, describe the picture and buttons, report the result |
| **Game registry** | Lists the games and which pool (general or a sector) each belongs to |
| **Run store** | Saves, loads and compare-and-swaps a run in Redis; deletes it atomically when it ends |
| **Beat clock** | Fires the next beat for a run in this process; ignores stale arms |
| **Runner** | Glues them: on a press or a beat, loads the run, asks the game to step, saves, redraws, and hands a finished run to its host |
| **Picker** | Chooses which game and which variation a player gets, avoiding repeats |
| **Host** (crime, work) | What a finished game means: crime pays a crime result; work pays a shift result |
| **Frame renderer / button rows** | Already exist (`src/minigame/frameRenderer.ts`, `dpad.ts`) and stay generic |

The host is how the engine stays out of economy code: the engine never pays
anyone. It calls the host with `win | partial | fail` (plus a game-specific
multiplier like the heist's speed bonus).

### Game module contract (the "shape", not code)

A game provides:

- **id** and **pool** (`general` or a sector key; the heist has no pool — its
  host starts it directly)
- **create(rng, previousVariant)** → start state + this play's variant. The
  game is responsible for making the variant differ from `previousVariant`
  on at least one visible axis.
- **press(state, action, rng)** → next state (or the same state for a no-op)
- **beat(state, rng)** → next state; the beat length is the game's own
  (`beatMs`, 1.5–2.5 s; heist keeps 5 s)
- **view(state)** → the frame spec (background, sprites, tints, HUD line)
  and the button layout (which actions, which are disabled)
- **result(state)** → `playing` or a finished result `{ outcome:
  win|partial|fail, multiplier?, summary }`

Rules stay pure (no Discord, no Redis), with an injectable RNG, like
`src/heist/rules.ts` today, so each game is fully unit-testable.

### A run

One run per player at a time, stored under one Redis key per player,
holding: run id, owner, game id, game state, turn counter, host kind and the
host's own data (crime key / job data), and the active-time clock used for
time limits. Every button's custom id carries run id + turn, so a stale
button or a lost race is rejected exactly as the heist does today.

The heist moves from `CrimeRun.heist` onto this run record. Crime text-stage
runs stay where they are.

### Runs per host (Claude's call)

One run per player **per host**: crime and work use separate keys, so a
paused heist never blocks a work shift or vice versa, and neither can
overwrite the other. The heist keeps sharing the crime key with text-stage
crimes (one crime at a time, as today); `!crime`'s resume check and
`claimAbandonedCrimeRun` read the engine run for heists.

### Rollout gate (Claude's call)

Each work game has a live switch, like `HEIST_LIVE_CRIMES`. Testers get
every built game; other players only get games switched live. Until at least
one game is live for them, players keep today's typing tasks, which are
deleted once all 8 general games are live. Games can merge with placeholder
art behind the gate; art is approved by the owner per game before going live.

### Variety ("never feels repeated")

- **Game level:** the picker excludes the player's last game (and prefers
  games not in their recent list), reusing `jobAntiRepeat.ts` with a new
  `game` type.
- **Variation level:** the picker stores each player's last variant per game
  (Redis, same TTL as anti-repeat) and passes it to `create`.

### Real time

The beat clock fires `beat()` every `beatMs` while a run is live, exactly as
the heist idle clock does today (in-process timer, re-armed after every
redraw, a stale arm ignored). Timed inputs are judged against the state the
player's button belongs to (the turn in its custom id), not arrival time.
Downtime: active time only counts while the bot is up (heist precedent).

### Work integration

- Shift start (`work_shift` in `lifeInteractionHandler.ts`) keeps every check
  it has today (cooldown, `work_active` lock, burnout, work events). Where it
  now calls `getWorkGameForUser`, it instead starts an engine run through the
  picker, sets `lastShift`, and shows the first frame.
- The ~350 lines that turn `isWin` into pay, stress, reputation, gear wear,
  buffs and the Emergency Pager move into one work-settlement function that
  takes `win | partial | fail`. Behaviour for win and fail is unchanged.
- **Partial (owner decision):** half the win pay (after tax), +5 stress like
  a win, and the shift's buffs are used up. **No** reputation, streak,
  promotion or quest progress; **no** fail streak, demotion check or
  Emergency Pager either.
- **Abandoned shift (Claude's call):** the run's time limit counts active
  time only (bot up), like the heist. It is checked at the player's next
  `!work`: past the limit → settled as fail, then the new shift proceeds;
  within it → the run resumes. No sweeper; downtime never costs the player.

### Controls and emojis

Shared controls (arrows, OK/drop, numbered cells) become one `mg_`
application-emoji family used by every game, including the heist. The heist
switches its arrows to `mg_` and keeps `heist_smoke`; the now-unused `heist_`
arrow emojis are pruned after the switch is deployed. Game-specific icons get
their own family per game only if a game needs one.

## The 8 general games (wave 1)

All: 3–5 rounds or ~30–60 s, beat-driven, art via the pipeline.

| Game | Play | Beat does | Variation axes | Win / partial / fail |
|---|---|---|---|---|
| **Penalty Kick** | 5 shots into 3 invisible columns (⬅️⬆️➡️); keeper leans before diving, honest most of the time | keeper shuffles and leans | keeper size/kit, goal width, wind shifting one column, stadium (day/night/rain), shooting side | 4–5 / 2–3 / 0–1 goals |
| **Whack-a-Mole** | tap the hole button where a mole is; gold +2, bomb −1; 10 beats | moles pop/hide, tempo rises | grid (2×3, 3×3, diamond), theme (moles, kitchen rats, gophers), tempo, mole mix | score bands |
| **Shell Game** | watch cups shuffle, pick the prize; 3 rounds | plays the shuffle frame by frame | 3–5 cups, swap count/speed, prize (coin/gem/key), table | 3 / 2 / 0–1 right |
| **Simon Lights** | repeat a flashing sequence; grows 3→6 | plays the sequence | 4–6 pads, layout (square/row/circle), colour set | longest sequence |
| **Delivery Dash** | D-pad a scooter, drop 3 parcels before time | traffic moves | city map, parcel spots, traffic amount | 3 / 1–2 / 0 |
| **Box Stacker** | crane swings, press DROP; overhang trims; 8 boxes | crane swings | swing speed, box style, tower width, wind | height bands |
| **Memory Match** | flip two cards a turn, find all pairs within a flip budget | unmatched pair flips back | grid (3×4, 4×4), card set, budget | pairs found |
| **Coin Catch** | move a basket ⬅️➡️, catch coins, dodge rocks | objects fall one row | lanes, fall speed, coin/rock mix, sky | coins caught |

**Difficulty target (owner decision):** an average player lands about
**65% win / 20% partial / 15% fail**; skilled players should reach 85%+
wins. Each game's score bands, round counts and beat lengths are tuned to
that target (a seeded simulation of an "average" strategy per game is the
suggested check).

## Left to the builder

- File and folder layout (suggest `src/minigame/engine/` and
  `src/minigame/games/<id>/`).
- Exact run record fields, Redis key name, TTL.
- Per-game art list, score bands, beat lengths, button layouts (within the
  40-component cap).
- Build order of the 8 games (suggest the two owner-named games first:
  Penalty Kick, Whack-a-Mole).
- Render failure: show text + still-working buttons, like the heist.
- The heist's `escaped_empty` maps to the host as a no-pay result, as today.

## For context: job games (wave 2+, not in scope)

Tech: Cable Patch, Bug Squash, Firewall · Medical: X-Ray, IV Drip, Pill Sorter ·
Business: Market Call, Stamp Rush, Cash Count · Legal: Spot the Forgery,
Evidence Board, Objection! · Service: Burger Stack, Barista, Table Rush ·
Trade: Pipe Fix, Nail It, Blueprint · Freelance: Photo Snap, Pixel Match,
Deadline Juggle.
