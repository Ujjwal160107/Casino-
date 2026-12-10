# Visual Minigame Engine + General Work Games Implementation Plan

> **For agentic workers:** Owner rule: execute inline (superpowers:executing-plans). **Do not dispatch subagents** without asking the owner. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One shared engine runs every visual minigame; the heist moves onto it; `!work` shifts play 8 new visual general games with win / partial / fail results.

**Architecture:** Pure game modules (create / press / beat / view / result) plug into a registry. A runner loads a run from a race-safe Redis store, steps it on a button press or a beat-clock tick, redraws through the existing frame renderer, and hands a finished run to its host (crime or work), which alone touches money.

**Tech Stack:** TypeScript, discord.js v14 ComponentsV2, node-canvas, ioredis (Lua CAS), vitest + mongo-memory-server, Redis on 127.0.0.1:6381 for tests.

**Spec:** `docs/superpowers/specs/2026-12-09-visual-minigame-engine-design.md`

## Global Constraints

- Tests: `MONGOMS_SYSTEM_BINARY= npx vitest run <path> --exclude '.claude/**'`; test Redis container `casino-test-redis` must be up (`docker run -d --rm --name casino-test-redis -p 127.0.0.1:6381:6379 redis:7-alpine`).
- Beats are 1.5–2.5 s per work game; the heist keeps `IDLE_STEP_MS = 5000`, `ALARM_MS = 180000`, `MAX_GAP_MS = 10000`.
- A message payload may hold at most **40** ComponentsV2 components; at most 5 buttons per row.
- Control icons are application emojis only (`mg_` family); a missing emoji shows its text label, never a Unicode emoji.
- Game rules are pure: no Discord, no Redis, RNG and `now` injected.
- Work outcomes: **win** = today's win path; **fail** = today's fail path (Emergency Pager may turn it into a win); **partial** = half the win pay after tax, +5 stress, the shift's buffs used up, and **no** reputation, streak, promotion, quest, fail-streak, demotion or pager.
- Difficulty target per work game for an "average" strategy: **65% win / 20% partial / 15% fail**, each within ±8 points.
- Testers (`isTester`) get every built game; other players only games in `WORK_GAMES_LIVE` (starts empty); until one is live for them they keep the typing tasks.
- Art: generate on flat `#FF00FF` (or `#00FF00` for pink subjects), process with `node src/scripts/pixelizeArt.js`, view every file before it enters `src/assets/`. Never the Gemini logo, never a sprite background.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A press on a finished or replaced run** (old message, second tab) → ephemeral "That move is no longer valid.", no state change, no second payout. Pinned in Task 4.
2. **A beat firing as the run ends** (press wins the CAS, then the queued beat runs) → the beat is a no-op; the run settles exactly once. Pinned in Task 4.
3. **Bot restart mid work game, then the player opens `!work` again within the active-time limit** → the game resumes on the same message flow, no fail, no new shift. Pinned in Task 9.
4. **The largest layout of each game** (e.g. whack-a-mole diamond, memory 4×4) → payload stays ≤ 40 components. Pinned in each game task (shared helper from Task 3).
5. **Two `Start Shift` clicks at once** → one run; the second click sees the `work_active` lock or the live run. Pinned in Task 9.

---

## File map

| File | Responsibility |
|---|---|
| `src/utils/redisCas.ts` | Compare-and-swap one Redis key (moved out of crimeRunService) |
| `src/minigame/engine/activeClock.ts` | Active-time clock that ignores bot downtime (moved out of heist rules) |
| `src/minigame/engine/beatClock.ts` | One pending beat per run in this process (generalised heist idle clock) |
| `src/minigame/engine/types.ts` | `GameModule`, `GameView`, `GameResult`, `EngineRun`, `GameHost` |
| `src/minigame/engine/registry.ts` | Game list and pools |
| `src/minigame/engine/runStore.ts` | Load / start / CAS-step engine runs in Redis |
| `src/minigame/engine/buttons.ts` | Button grid builder (D-pad becomes one layout of it) |
| `src/minigame/engine/view.ts` | Live frame payload and end payload, `game:` custom ids |
| `src/minigame/engine/runner.ts` | Press / beat / show / finish loop |
| `src/minigame/engine/router.ts` | `game:` button handler, host lookup |
| `src/minigame/engine/picker.ts` | Which work game + previous variant, anti-repeat, live gate |
| `src/heist/heistGame.ts` | Heist as a `GameModule` (wraps existing rules) |
| `src/heist/crimeHost.ts` | Crime host: pays a crime result |
| `src/services/workShiftSettlement.ts` | Turns win / partial / fail into pay, stress, rep, buffs |
| `src/minigame/workHost.ts` | Work host: settles a shift, posts and logs it |
| `src/minigame/games/<id>/{rules,game}.ts` | One general game each (8) |
| `src/minigame/mgAssets.ts` | `mg_` emoji assets |

Deleted at the end of Task 5: `src/heist/heistRunService.ts`, `src/heist/heistFlow.ts`, `src/heist/heistIdleClock.ts`, `src/minigame/dpad.ts`.

---

### Task 1: Extract the shared plumbing (CAS, active clock, beat clock)

**Files:**
- Create: `src/utils/redisCas.ts`, `src/minigame/engine/activeClock.ts`, `src/minigame/engine/beatClock.ts`
- Modify: `src/services/crimeRunService.ts:81-91`, `src/heist/rules.ts:110-118`, `src/heist/heistFlow.ts`, `src/commands/economy/crime.ts`
- Delete: `src/heist/heistIdleClock.ts` (callers move to `beatClock`)
- Test: `test/minigame/engine/plumbing.test.ts`; existing `test/heist/*`, `test/crime/*` stay green

**Interfaces:**
- Produces: `casSwap(key: string, expectedRaw: string, next: unknown | null, ttlSeconds: number): Promise<boolean>`; `activeMsAt(s: { activeMs: number; lastEventAt: number }, now: number): number` and `MAX_GAP_MS = 10_000` (re-exported by heist rules); `armBeat(runId: string, turn: number, ms: number, onFire: () => Promise<void>): void`, `disarmBeat(runId: string): void`, `isBeatArmed(runId: string): boolean`.

- [ ] **Step 1: Write the failing tests** — `casSwap` replaces only when the stored raw matches, deletes when `next` is null, returns false on mismatch; `activeMsAt({activeMs: 1000, lastEventAt: 0}, 4000) === 4000` and a 60 s gap adds 0; `armBeat` with an older turn than the armed one is ignored, and fires after `ms` (vitest fake timers).
- [ ] **Step 2: Run, expect FAIL** (modules missing): `MONGOMS_SYSTEM_BINARY= npx vitest run test/minigame/engine/plumbing.test.ts`
- [ ] **Step 3: Implement** — move the Lua script and `swapRun` body into `casSwap` (`swapRun` becomes a one-line call); move `activeMsAt` + `MAX_GAP_MS` into `activeClock.ts` and re-export from heist rules; `beatClock.ts` is `heistIdleClock.ts` with the delay as a parameter. Point heistFlow/crime.ts at `armBeat/disarmBeat/isBeatArmed` with `IDLE_STEP_MS`.
- [ ] **Step 4: Run** `test/minigame test/heist test/crime/` → all PASS.
- [ ] **Step 5: Commit** `refactor(minigame): shared CAS, active clock and beat clock`

### Task 2: Engine types, registry and run store

**Files:**
- Create: `src/minigame/engine/types.ts`, `registry.ts`, `runStore.ts`
- Test: `test/minigame/engine/run-store.test.ts`

**Interfaces:**
- Consumes: `casSwap`, `activeMsAt` (Task 1).
- Produces (exact):

```ts
export type Rng = () => number;
export type HostKind = "crime" | "work";
export type Outcome = "win" | "partial" | "fail";
export interface GameResult { outcome: Outcome; multiplier?: number; summary: string; endArt?: string }
export interface GameButton { action: string; emojiKey: string; label: string; disabled?: boolean }
export interface GameView { title: string; frame: FrameSpec; rows: (GameButton | null)[][] } // null = disabled spacer
export interface GameModule<S, P = void> {
  id: string;
  pool: "general" | string | null;   // sector key, or null for host-started games (heist)
  beatMs: number;
  create(rng: Rng, now: number, previousVariant: string | null, params: P): { state: S; variant: string };
  press(state: S, action: string, rng: Rng, now: number): S;   // same reference = no-op
  beat(state: S, rng: Rng, now: number): S;
  view(state: S): GameView;
  result(state: S): GameResult | null;                          // null = still playing
  expired(state: S, now: number): boolean;                      // past its active-time limit
}
export interface EngineRun<S = unknown> {
  runId: string; ownerId: string; host: HostKind; gameId: string;
  turn: number; state: S; hostData: Record<string, unknown>;
}
export interface GameScreen { ownerId: string; edit(payload: object): Promise<unknown> }
export interface GameHost {
  title(run: EngineRun): string;
  settle(run: EngineRun, result: GameResult, screen: GameScreen): Promise<string>; // returns the end-card body
}
export type StepResult<S = unknown> =
  | { kind: "advanced" | "ended" | "noop"; run: EngineRun<S> }
  | { kind: "invalid" };
```

`registry.ts`: `registerGame(g: GameModule<any, any>): void` (throws on duplicate id), `getGame(id: string): GameModule<any, any> | undefined`, `gamesInPool(pool: string): GameModule<any, any>[]`.
`runStore.ts`: `runKey(host: HostKind, ownerId: string) => \`game_run:${host}:${ownerId}\``, TTL 4 h; `getEngineRun(host, ownerId): Promise<EngineRun | null>`; `startEngineRun(host, ownerId, gameId, hostData, params, rng?, now?, previousVariant?): Promise<{ run: EngineRun; variant: string } | null>` — claims the key with `SET NX` (null = a run already exists; nothing written); `stepEngineRun(host, ownerId, runId, turn, step: (s) => S): Promise<StepResult>` — same rules as heist `advance()`: stale run/turn → invalid; same state → noop; `result(next) !== null` → delete via CAS and return `ended`; otherwise bump `turn` and CAS-save.

- [ ] **Step 1: Write failing tests** with a fake counter game (press +1, ends at 3): start persists under `game_run:work:<id>`; a second start while one is live returns null and leaves the first run untouched; step with a stale turn → invalid; reaching 3 → `ended` and the key is gone; two concurrent steps on the same turn → exactly one `advanced`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(minigame): engine types, game registry and run store`

### Task 3: Buttons, payload view and `game:` routing

**Files:**
- Create: `src/minigame/engine/buttons.ts`, `src/minigame/engine/view.ts`, `src/minigame/engine/router.ts`
- Modify: `src/index.ts:237` (route `game:`), `src/utils/interactionHelpers.ts:202,268` (ack `game:` as deferUpdate)
- Test: `test/minigame/engine/view.test.ts`

**Interfaces:**
- Produces: `gameCustomId(host, ownerId, runId, turn, action) => \`game:${host}:${ownerId}:${runId}:${turn}:${action}\``; `parseGameCustomId(id): { host; ownerId; runId; turn: number; action } | null`; `buildButtonRows(customIdFor: (a: string) => string, rows: (GameButton | null)[][]): ActionRowBuilder<ButtonBuilder>[]`; `buildGamePayload(run: EngineRun, view: GameView): Promise<Payload>`; `buildEndPayload(title: string, result: GameResult, body: string): Promise<Payload>`; `componentCount(payload): number`; `registerHost(kind: HostKind, host: GameHost)` and `handleGameInteraction(interaction: ButtonInteraction): Promise<void>` (owner check → "This game is not yours.", then hands to the runner, Task 4).
- `buildGamePayload` = today's `buildHeistPayload` generalised (title text, media gallery `attachment://game.png`, rows; a render failure keeps the buttons and prints `frame.hud`). `buildEndPayload` draws `result.endArt` if given.

- [ ] **Step 1: Failing tests** — custom id round-trips; a `null` cell becomes a disabled spacer; a missing emoji falls back to the label; `componentCount` of a 5×5 grid payload ≤ 40.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `buttons.ts` absorbs `dpad.ts` behaviour (spacer `"​"`, Secondary style, emoji via `getEmojiRecord`).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(minigame): game buttons, payloads and game: routing`

### Task 4: Runner

**Files:**
- Create: `src/minigame/engine/runner.ts`
- Test: `test/minigame/engine/runner.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:

```ts
// GameScreen and GameHost come from types.ts (Task 2).
export function showGame(run: EngineRun, screen: GameScreen): Promise<void>;   // arms beat, then edits (heist order)
export function pressGame(host: HostKind, screen: GameScreen, runId: string, turn: number, action: string): Promise<boolean>; // false = invalid
```

Beat fire → `stepEngineRun(..., s => game.beat(s, rng, now))` → advanced: `showGame`; ended: `disarmBeat`, `host.settle`, edit `buildEndPayload`. Settle errors become the end body (heist precedent).

- [ ] **Step 1: Failing tests** (fake game + fake host + fake timers): press advances and re-arms; a press on a stale turn returns false and does not edit; **press ends the run, then the already-armed beat fires → `settle` called exactly once** (Review Focus 2); a press on a deleted run returns false (Review Focus 1).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(minigame): engine runner with press, beat and settle`

### Task 5: Move the heist onto the engine

**Files:**
- Create: `src/heist/heistGame.ts`, `src/crime/crimeHost.ts` (crime is the host; the heist-crime plan grows it)
- Modify: `src/heist/heistView.ts` (keep `heistFrameSpec`; buttons via `GameView.rows`), `src/handlers/crimeInteractionHandler.ts:24-25,145-195,276-281`, `src/commands/economy/crime.ts:36-50`, `src/services/crimeRunService.ts` (drop `heist` field and its branch in `claimAbandonedCrimeRun`), `src/services/crimeService.ts:15`
- Delete: `src/heist/heistRunService.ts`, `src/heist/heistFlow.ts`, `src/minigame/dpad.ts`, `src/commands/economy/crimeUi.ts` `hz` parsing
- Test: rewrite `test/heist/run-service.test.ts`, `flow.test.ts`, `idle-clock.test.ts` against the engine; keep `rules.test.ts`, `rooms.test.ts`, `view.test.ts` green

**Interfaces:**
- Produces: `heistGame: GameModule<HeistState, { crimeKey: string }>` (`pool: null`, `beatMs: IDLE_STEP_MS`, `create` picks the room and guard count exactly as `startHeistRun` does, `variant` = room id, avoiding `previousVariant` when the crime has 2 rooms; `result`: escaped → `{win, multiplier: payoutMultiplier}`, escaped_empty → `{partial, summary: "You slipped out without the gem. No payout, no fine."}`, caught/alarm → `fail`); `isHeistCrimeFor(userId, crimeKey)` moves to `src/heist/heistGame.ts` unchanged. `crimeHost.settle`: win → `resolveCrimeSuccess(..., multiplier)` + speed-bonus line; partial → no money (heist meaning); fail → `resolveCrimeFailure` with the alarm / spotted line; logs via `logCrimeResult`. `hostData.practice === true` (from `/heisttest`) → no money, cooldown or heat; the body is today's "Practice run: …" line, and an abandoned practice run is cleared without a fine.
- Heist runs live at `game_run:crime:<id>` (spec said they share `crime_run:<id>`; a separate key is simpler and `!crime` checks both, so still one crime at a time). `!crime` treats a live crime engine run as "a crime in progress": resume it (beat not armed) or say "Heist in progress" (armed), before checking `crime_run`. Abandoned: `!crime` settles a crime engine run as fail only when `heistGame.expired(state, now)` (active time ≥ `ALARM_MS`).

- [ ] **Step 1: Port the heist tests** to the engine API (same scenarios: CAS double press, stale turn, restart resume, abandoned past alarm → fined, paused → resumed, escaped pays with multiplier).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** heistGame + crimeHost, rewire the handler/command, delete the old files.
- [ ] **Step 4: Run** `test/heist test/crime/ test/minigame` → PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `refactor(heist): run the heist on the shared minigame engine`

### Task 6: `mg_` control emojis

**Files:**
- Create: `src/minigame/mgAssets.ts`, art `src/assets/mg_emoji_{up,down,left,right,ok,drop,hole,cup,card,pad_red,pad_blue,pad_green,pad_yellow,pad_purple,pad_orange}.png`
- Modify: `src/utils/applicationEmojiNames.ts` (`MG_APPLICATION_EMOJI_PREFIX = "mg_"` in `RUNTIME_MANAGED_PREFIXES`), `src/utils/applicationEmojiFamilies.ts` (family `{ id: "mg", pixelGrid: 32 }`), `src/heist/heistAssets.ts` (drop arrow emojis, keep `smoke`), `src/heist/heistGame.ts` (arrows use `mg_`)
- Test: `test/scripts/emoji-families.test.ts` (registry includes mg, prefixes disjoint)

- [ ] **Step 1:** Failing test: mg family registered, every asset file exists.
- [ ] **Step 2:** Generate the 15 icons (Gemini, magenta key, `pixelizeArt.js … magenta 32 4`), view each, add the family. Arrows: copy the existing `heist_emoji_*` files to `mg_emoji_*`.
- [ ] **Step 3:** Run tests → PASS. `npx ts-node src/scripts/syncShopApplicationEmojis.ts --family mg --plan` shows 15 creates, 0 prune.
- [ ] **Step 4:** **Ask the owner** before the real sync; after it and a deploy, ask before `--family heist --prune` (removes `heist_up/down/left/right`).
- [ ] **Step 5: Commit** `feat(minigame): shared mg_ control emojis`

### Task 7: Work shift settlement with partial

**Files:**
- Create: `src/services/workShiftSettlement.ts`
- Modify: `src/handlers/lifeInteractionHandler.ts:935-1240` (the `isWin` result block becomes a call)
- Test: `test/work/shift-settlement.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ShiftSnapshot {        // everything the old result block read from the start block
  userId: string; username: string; avatarUrl: string; guildId: string;
  jobId: string; payMult: number; durability: number | null;
  gearInvRowId: string | null; gearCatalogName: string;
  lastShiftMs: number; cooldownSeconds: number; startedAt: number;
}
export interface ShiftSettlement { title: string; body: string; color: number; log: { title: string; fields: { name: string; value: string; inline?: boolean }[]; color: number } }
export function settleWorkShift(snap: ShiftSnapshot, outcome: Outcome): Promise<ShiftSettlement>;
```

`userData` and `job` are re-read inside from `snap.userId` / `snap.jobId`. The handler builds the snapshot where it used to start the minigame, and for the typing path calls `settleWorkShift(snap, isWin ? "win" : "fail")` then posts `plainContainer(body)` + `logToChannel` exactly as before.

- [ ] **Step 1: Failing tests** (memory Mongo, seeded user with a job): win and fail produce the same DB changes as before (pay, `jobStress`, `shiftsWorked`, `jobFailStreak`, reputation); **partial**: wallet gains half of the win amount (same seed → compare to a win run), stress +5, reputation unchanged, `shiftsWorked` unchanged, `jobFailStreak` unchanged, an active Lucky Tie is consumed, emergency pager key untouched.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Move the block** into `settleWorkShift`, add the partial branch, replace the handler block with the call.
- [ ] **Step 4: Run** the new test + `test/work test/anticheat` → PASS.
- [ ] **Step 5: Commit** `refactor(work): shift settlement behind one function, with partial`

### Task 8: Picker, variant memory and live gate

**Files:**
- Create: `src/minigame/engine/picker.ts`
- Modify: `src/services/jobAntiRepeat.ts` (type union gains `"game"`)
- Test: `test/minigame/engine/picker.test.ts`

**Interfaces:**
- Produces: `WORK_GAMES_LIVE: ReadonlySet<string>` (empty); `playableWorkGames(userId: string, sector: string): GameModule[]` (sector pool + general, filtered by live unless `isTester`); `pickWorkGame(userId, sector, rng?): Promise<{ game: GameModule; previousVariant: string | null } | null>` (null → typing fallback; ~60% sector / 40% general when the sector pool is non-empty, else general; excludes the last game played, prefers not-recent via `filterByRecent`); `recordGamePlayed(userId, gameId, variant): Promise<void>` (anti-repeat + `game_variant:<userId>:<gameId>`, same 4 h TTL).

- [ ] **Step 1: Failing tests** — non-tester with empty live set → null; tester → a game; the last game is never picked twice in a row over 200 seeded picks (when ≥ 2 games exist); stored variant is returned as `previousVariant`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(minigame): work game picker with anti-repeat and live gate`

### Task 9: Work host and `!work` wiring

**Files:**
- Create: `src/minigame/workHost.ts`
- Modify: `src/handlers/lifeInteractionHandler.ts:853` (game start), `:762-786` (live-run check before cooldown)
- Test: `test/work/work-game-flow.test.ts`

**Interfaces:**
- Produces: `workHost: GameHost` — `settle` calls `settleWorkShift(run.hostData.snapshot, result.outcome)`, logs with `logToChannel`, returns `result.summary + "\n\n" + settlement.body`; registered as `"work"`.
- Shift start: after events, `pickWorkGame`; if non-null → set `lastShift`, `startEngineRun("work", …, { snapshot })`, `recordGamePlayed`, `showGame` on the deferred reply; else today's typing path.
- `work_shift` before the cooldown check: if a `work` engine run exists → expired (`game.expired`) → settle as fail through `workHost` and continue; not expired → resume it (`showGame` on this reply) and return.

- [ ] **Step 1: Failing tests** — tester start → engine run exists, `lastShift` set; finishing with win pays once; **existing non-expired run + new `work_shift` → resumed, no new run, no settlement** (Review Focus 3); expired run → settled as fail then a new shift starts; **two concurrent `work_shift` → one run** (Review Focus 5).
- [ ] **Step 2–4:** FAIL → implement → PASS; full suite + `tsc` green.
- [ ] **Step 5: Commit** `feat(work): shifts play visual games through the engine`

### Tasks 10–17: The 8 general games

Each game task has the same shape:

**Files:** `src/minigame/games/<id>/rules.ts` (pure state + rules), `src/minigame/games/<id>/game.ts` (`GameModule` + view + `registerGame`), registered from `src/minigame/games/index.ts`; tests `test/minigame/games/<id>.test.ts`; art `src/assets/mg_<id>_*.png`.

Steps for each:
- [ ] **1. Failing tests:** rules for its row below; `create` with a `previousVariant` never returns the same variant (100 seeds); every result maps to the listed bands; `componentCount(buildGamePayload(largest layout)) <= 40`; **balance:** 2 000 seeded runs of the listed average strategy land 65/20/15 ±8.
- [ ] **2.** Run → FAIL.
- [ ] **3.** Implement rules, then game module; tune constants until the balance test passes.
- [ ] **4.** Run → PASS.
- [ ] **5.** Art: generate the listed sprites, `pixelizeArt.js`, view each; placeholder boxes are acceptable until the owner approves the art.
- [ ] **6. Commit** `feat(minigame): <name> work game`

| # | id | Variant = | Actions / beat | Ends | Bands (W / P / F) | Average strategy (balance test) | Sprites |
|---|---|---|---|---|---|---|---|
| 10 | `penalty` | keeper kit + goal width + wind + stadium + side | `left/up/right` shoot; beat: keeper shuffles and shows a lean (honest 70%) | 5 shots | 4–5 / 2–3 / 0–1 goals | follow the lean 50% of the time, else random | 3 stadiums, goal, 3 keeper kits × (idle, lean L/R, dive L/C/R), Fortuna kick, ball |
| 11 | `whack` | grid shape + theme + tempo | press a hole; beat: moles pop/hide, gold +2, bomb −1 | 10 beats | score bands tuned | hit a random visible mole 70% of beats | 3 themes × (hole, mole, gold, bomb, hit) |
| 12 | `shell` | cups 3–5 + swaps + prize + table | pick a cup after the shuffle; beat plays one swap | 3 rounds | 3 / 2 / 0–1 | track correctly with chance falling 0.12 per extra swap | 3 tables, cup, 3 prizes, hand |
| 13 | `simon` | pad count + layout + colour set | press pads; beat plays the next flash | sequence 3→6 | reach 6 / 4–5 / ≤3 | repeat correctly with 0.93 per step | pad on/off per colour, 3 boards |
| 14 | `dash` | city map + parcel spots + traffic | D-pad; beat moves traffic | 3 parcels or 60 s active | 3 / 1–2 / 0 | greedy nearest parcel, random dodge | 4 city maps (tile-built), scooter ×4 dirs, car ×4 dirs, parcel, door |
| 15 | `stacker` | swing speed + box style + width + wind | `drop`; beat moves the crane | 8 boxes | ≥7 / 4–6 / ≤3 | drop on aligned beat 60%, ±1 otherwise | crane, 3 box styles, background |
| 16 | `memory` | grid 3×4/4×4 + card set + budget | pick a card; beat flips an unmatched pair back | all pairs or budget out | all / ≥half / <half | perfect recall of 70% of seen cards | 3 card sets (6–8 faces + back) |
| 17 | `catch` | lanes + speed + coin/rock mix + sky | `left/right`; beat drops objects one row | 15 beats | score bands tuned | move toward the nearest coin, ignore rocks 30% | basket, coin, rock, 3 skies |

### Task 18: Go-live switch per game

**Files:** `src/minigame/engine/picker.ts` (`WORK_GAMES_LIVE`), `test/minigame/engine/picker.test.ts`

- [ ] For each game whose art the owner approves: add its id to `WORK_GAMES_LIVE`, update the live-set test, run the suite, commit `feat(work): <name> live for everyone`. When all 8 are live, delete the typing work tasks (`src/data/jobTasks.ts` work entries, `getWorkGameForUser`) and the typing branch in the handler, in one commit.
