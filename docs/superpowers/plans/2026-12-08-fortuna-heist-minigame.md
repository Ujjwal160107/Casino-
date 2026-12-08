# Fortuna's Heist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the text stages of three heist crimes with a turn-based stealth minigame: a rendered top-down map, a D-pad of buttons, wandering guards, a gem and an exit.

**Architecture:** Pure heist rules (state in, state out, injectable RNG) sit under a Redis-backed run service that reuses the crime run's CAS. A generic frame renderer (node-canvas) and a generic D-pad builder know nothing about heists; a heist-specific layer maps state to sprites and buttons. An in-memory idle clock steps guards every 5 s through the last interaction's webhook.

**Tech Stack:** TypeScript, discord.js v14 (ComponentsV2), node-canvas, ioredis via `redisService`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-fortuna-heist-minigame-design.md`

## Global Constraints

- Heist crimes and sizes: `bait_warehouse_heist` 9×7 / 2 guards, `eclipse_night_rob` 11×8 / 3 guards, `bank_vault_heist` 13×9 / 4 guards.
- Idle step every **5 000 ms**; alarm at **180 000 ms** of active time; a gap counts at most **10 000 ms**.
- Smoke bomb: **1** per run, blinds all guards for **2** guard steps.
- Speed bonus: **×1.25** payout when escaping with the gem in `moves <= room.par`.
- Vision cone length **3** (constant `CONE_LENGTH`, tunable).
- Cooldown, prep gear, payout range and failure penalty are unchanged. No-gem exit: no money, no fine, cooldown stays spent.
- No default (Unicode) emoji anywhere in heist UI: buttons use `heist_` application emojis.
- Identity is `discordId` only.
- ComponentsV2 cap is 40 components per message; render failures must fall back to text, never lose the run.
- Heist only runs for crimes in `HEIST_LIVE_CRIMES` (ships empty) or for testers (`isTester`). Everyone else keeps the text stages until the owner approves final art.

## Review Focus

1. **Double click / click racing the idle tick** — exactly one of them advances the turn; the other is a no-op that re-renders nothing harmful. (Task 4 test.)
2. **Stale button from an old frame** (turn number mismatch) — rejected, no guard step. (Task 4 test.)
3. **Bot restart mid-run** — opening `crime` re-shows the map instead of fining; downtime does not count toward the alarm. (Tasks 2, 7 tests.)
4. **Missing sprite file** — renderer draws a placeholder shape, never throws. (Task 5 test.)
5. **Someone other than the owner presses the D-pad** — ephemeral refusal, state untouched. (Task 7 test.)

---

## File Structure

| File | Responsibility |
|---|---|
| `src/heist/types.ts` | Heist data types |
| `src/heist/rooms.ts` | Handmade room layouts, par, background asset per room; tier table |
| `src/heist/rules.ts` | Pure game rules: create, move, guard step, sight, clock, outcome |
| `src/heist/heistRunService.ts` | Start / move / idle-tick a heist run in Redis with CAS |
| `src/heist/heistIdleClock.ts` | In-memory 5 s timers per run |
| `src/heist/heistView.ts` | HeistState → frame layers, D-pad, payloads, end cards |
| `src/heist/heistAssets.ts` | Sprite/background/end-card asset names + `heist_` emoji table |
| `src/minigame/frameRenderer.ts` | Generic: cached background + cell sprites + overlays + HUD → PNG |
| `src/minigame/dpad.ts` | Generic 3×3 D-pad action rows |
| Modify `src/services/crimeRunService.ts` | `heist?` on `CrimeRun`; export `swapRun`/`persistRun`/`RUN_KEY` for the heist service; heist-aware abandoned claim |
| Modify `src/services/crimeService.ts` | Optional payout multiplier on `resolveCrimeSuccess` |
| Modify `src/handlers/crimeInteractionHandler.ts`, `src/commands/economy/crimeUi.ts`, `src/commands/economy/crime.ts` | Wire confirm → heist, `crime:hz` presses, resume on open |
| Modify `src/utils/applicationEmojiFamilies.ts`, `src/utils/applicationEmojiNames.ts` | `heist` emoji family |

---

### Task 1: Types and rooms

**Files:**
- Create: `src/heist/types.ts`, `src/heist/rooms.ts`
- Test: `test/heist/rooms.test.ts`

**Interfaces:**
- Produces:
  - `type Dir = "up" | "down" | "left" | "right"`; `type Pos = { x: number; y: number }`
  - `type Cell = "wall" | "floor" | "cover" | "start" | "exit"`
  - `interface Room { id: string; crimeKey: string; width: number; height: number; cells: Cell[][] /* [y][x] */; par: number; background: string }`
  - `interface Guard { pos: Pos; facing: Dir; next: Dir }`
  - `type HeistOutcome = "playing" | "escaped" | "escaped_empty" | "caught" | "alarm"`
  - `interface HeistState { roomId: string; turn: number; fortuna: Pos; facing: Dir; guards: Guard[]; gem: Pos | null /* null once taken */; hasGem: boolean; smokeLeft: number; blindTurns: number; moves: number; activeMs: number; lastEventAt: number; outcome: HeistOutcome }`
  - `HEIST_TIERS: Record<"high" | "elite" | "legendary", { width: number; height: number; guards: number }>`
  - `HEIST_ROOMS: readonly Room[]`, `roomsForCrime(crimeKey: string): Room[]`, `getRoom(id: string): Room | undefined`
  - `HEIST_CRIMES: ReadonlySet<string>` (the three keys), `HEIST_LIVE_CRIMES: ReadonlySet<string>` (empty)

- [ ] **Step 1: Write the failing test** `test/heist/rooms.test.ts`:
  - `"every heist crime has 2 or more rooms"` — `roomsForCrime(k).length >= 2` for each of the three keys.
  - `"room size matches its tier"` — width/height equal `HEIST_TIERS[tier]` (tier via `getCrimeByKey`).
  - `"every room has a start area, one or more exit cells, and walls on its border except exits"`.
  - `"every non-wall cell is reachable from the start area"` (BFS over non-wall cells).
  - `"par is greater than the shortest start→exit path"`.
  - `"HEIST_LIVE_CRIMES starts empty"`.
- [ ] **Step 2: Run** `npx vitest run test/heist/rooms.test.ts` — expect FAIL (module not found).
- [ ] **Step 3: Implement** types and rooms. Rooms are authored as ASCII and parsed once: `#` wall, `.` floor, `c` cover, `S` start, `E` exit. Start on the left edge column(s), exit on the right edge. Author 2 rooms per crime; `background` = `heist_bg_<roomId>`.
- [ ] **Step 4: Run** the test — expect PASS.
- [ ] **Step 5: Commit** `feat(heist): heist types and handmade rooms`.

---

### Task 2: Pure rules

**Files:**
- Create: `src/heist/rules.ts`
- Test: `test/heist/rules.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `getRoom`, `HEIST_TIERS`.
- Produces:
  - `const IDLE_STEP_MS = 5_000, ALARM_MS = 180_000, MAX_GAP_MS = 10_000, CONE_LENGTH = 3, SMOKE_TURNS = 2, SPEED_BONUS = 1.25`
  - `type Rng = () => number`
  - `createHeist(room: Room, guardCount: number, rng: Rng, now: number): HeistState`
  - `applyMove(state: HeistState, room: Room, action: Dir | "smoke", rng: Rng, now: number): HeistState` — returns the same object reference when the move is blocked (no-op).
  - `applyIdleStep(state: HeistState, room: Room, rng: Rng, now: number): HeistState`
  - `visibleCells(guard: Guard, room: Room): Pos[]`
  - `payoutMultiplier(state: HeistState, room: Room): number` (1.25 or 1)

Rules the code must follow (this is the algorithm; the tests pin it):

```
applyMove:
  clock: activeMs += min(now - lastEventAt, MAX_GAP_MS); lastEventAt = now
  if activeMs >= ALARM_MS → outcome "alarm"; return
  "smoke": if smokeLeft == 0 → no-op; else smokeLeft--, blindTurns = SMOKE_TURNS
  Dir: target = fortuna + dir; wall/out of bounds → no-op (state unchanged, clock untouched)
       fortuna = target, facing = dir, moves++
       if target has a guard → "caught"
       if target == gem → hasGem = true, gem = null
       if cell is exit → outcome hasGem ? "escaped" : "escaped_empty"; return
       if spotted → "caught"; return
  guardStep (all guards), turn++
  if a guard stands on fortuna or spotted → "caught"
guardStep(guard):
  facing = next
  move one cell forward if it is floor/start/exit, not cover, not another guard
  next = facing; with rng() < 0.25 pick a random other open direction;
  if the cell ahead is blocked, next MUST be an open direction ≠ facing
  (so a "?" always precedes a turn). If none open, stay put.
  if blindTurns > 0: decrement once per guardStep round (not per guard)
spotted: blindTurns == 0 AND fortuna's cell is not cover AND
  fortuna ∈ visibleCells(g) for some guard
visibleCells: for d in 1..CONE_LENGTH, lateral offsets -w..w where w = d==1 ? 0 : 1;
  keep cells in bounds whose straight (Bresenham) line from the guard crosses no wall.
createHeist: Fortuna on a random start cell facing right; guards on random
  floor cells outside the start area whose cones see no start cell; gem on a
  random floor cell that is not start/exit/cover; activeMs 0, smokeLeft 1.
applyIdleStep: clock as above (alarm check), then guardStep + caught check, turn++.
```

- [ ] **Step 1: Write the failing tests** `test/heist/rules.test.ts` (use tiny inline test rooms and a scripted `rng`):
  - `"walking into a wall is a no-op: same reference, turn and moves unchanged"`
  - `"a move advances every guard one step and increments turn and moves"`
  - `"stepping into a cone is caught"`; `"standing on cover inside a cone is not caught"`
  - `"a guard stepping onto Fortuna's cell catches her even on cover"`
  - `"walking into a guard's cell is caught"`
  - `"walls block sight"` (guard looking at Fortuna behind a wall → not caught)
  - `"a guard facing a wall has next ≠ facing before it turns"` (the "?" warning is honest)
  - `"smoke: cones off for 2 guard steps, then on; second smoke is a no-op"`
  - `"entering the gem cell takes it; exit with gem → escaped; exit without → escaped_empty"`
  - `"clock counts at most 10 s per gap: lastEventAt 60 s ago adds 10 000"`
  - `"alarm: activeMs reaching 180 000 sets outcome alarm"`
  - `"payoutMultiplier is 1.25 when moves <= par and escaped, else 1"`
  - `"createHeist never places a guard that sees a start cell"` (100 seeds)
  - `"applyIdleStep moves guards without moving Fortuna"`
- [ ] **Step 2: Run** `npx vitest run test/heist/rules.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** `rules.ts` per the algorithm above. Pure: no I/O, no `Date.now()`, no `Math.random()`.
- [ ] **Step 4: Run** — expect PASS.
- [ ] **Step 5: Commit** `feat(heist): pure stealth rules with guards, sight, smoke and clock`.

---

### Task 3: Payout multiplier on crime success

**Files:**
- Modify: `src/services/crimeService.ts` (`resolveCrimeSuccess`)
- Test: `test/crime/success-multiplier.test.ts`

**Interfaces:**
- Produces: `resolveCrimeSuccess(userId, username, crimeKey, guildId, payoutMultiplier = 1): Promise<CrimeExecuteResult>` — multiplier is applied to `amount` before `addBalance`, with every existing factor kept.

- [ ] **Step 1: Write the failing test**: seed a user with the crime's prep gear and a fixed `Math.random` (vi.spyOn); run once with `1` and once with `1.25`; assert the second `appliedAmount === Math.floor(first * 1.25)` (±1 for floor).
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the optional parameter.
- [ ] **Step 4: Run** the new test and `test/crime` — expect PASS.
- [ ] **Step 5: Commit** `feat(crime): optional payout multiplier on crime success`.

---

### Task 4: Heist run service

**Files:**
- Create: `src/heist/heistRunService.ts`
- Modify: `src/services/crimeRunService.ts`
- Test: `test/heist/run-service.test.ts`, `test/crime/abandoned-run.test.ts` (add cases)

**Interfaces:**
- Consumes: Task 2 rules; `CrimeRun`; the CAS in `crimeRunService`.
- Produces:
  - `CrimeRun.heist?: HeistState` (text-stage runs leave it unset).
  - From `crimeRunService` (now exported): `RUN_KEY`, `persistRun(run)`, `swapRun(ownerId, expectedRaw, next)`.
  - `isHeistCrimeFor(userId: string, crimeKey: string): boolean` — `HEIST_CRIMES.has(k) && (HEIST_LIVE_CRIMES.has(k) || isTester(userId))`.
  - `startHeistRun(userId, crimeKey, guildId, boardSessionId?, rng = Math.random, now = Date.now()): Promise<CrimeRun>` — picks a random room for the crime.
  - `type HeistStepResult = { kind: "advanced"; run: CrimeRun } | { kind: "ended"; run: CrimeRun } | { kind: "noop"; run: CrimeRun } | { kind: "invalid" }`
  - `pressHeist(userId, runId, turn, action: Dir | "smoke", rng?, now?): Promise<HeistStepResult>` — rejects `invalid` on runId/turn mismatch; CAS-swaps; an ended outcome deletes the run atomically (same rule as `submitStageAnswer`).
  - `idleTickHeist(userId, runId, turn, rng?, now?): Promise<HeistStepResult>`
  - `claimAbandonedCrimeRun` change: a heist run is claimed only when `activeMs + min(now - lastEventAt, MAX_GAP_MS) >= ALARM_MS`; otherwise returns null (it will be resumed).

- [ ] **Step 1: Write the failing tests** (`test/heist/run-service.test.ts`, real Redis per `test/helpers.ts`):
  - `"startHeistRun stores a run with heist state and turn 0"`
  - `"pressHeist with a stale turn is invalid and changes nothing"`
  - `"two concurrent presses on the same turn: exactly one advanced, one invalid"`
  - `"a press racing an idle tick on the same turn: exactly one wins"`
  - `"a blocked move returns noop and does not write"`
  - `"an ending press deletes the run"`
  - In `abandoned-run.test.ts`: `"a paused heist run (lastEventAt an hour ago, activeMs 30 s) is not fined"`; `"a heist run past the alarm is fined once"`.
- [ ] **Step 2: Run** `npx vitest run test/heist test/crime` — expect FAIL.
- [ ] **Step 3: Implement** the service and the crimeRunService changes.
- [ ] **Step 4: Run** — expect PASS (Redis on 6381 per test env notes).
- [ ] **Step 5: Commit** `feat(heist): heist run service with CAS-guarded presses and idle ticks`.

---

### Task 5: Generic frame renderer and D-pad

**Files:**
- Create: `src/minigame/frameRenderer.ts`, `src/minigame/dpad.ts`
- Test: `test/minigame/frame-renderer.test.ts`, `test/minigame/dpad.test.ts`

**Interfaces:**
- Produces:
  - `interface FrameSprite { asset: string; x: number; y: number; alpha?: number }` (cell coordinates)
  - `interface FrameTint { x: number; y: number; color: string }` (cell fill, e.g. cone tint)
  - `interface FrameSpec { background: string; cols: number; rows: number; cellPx: number; tints: FrameTint[]; sprites: FrameSprite[]; hud: string }`
  - `renderFrame(spec: FrameSpec): Promise<Buffer>` — PNG; backgrounds and sprites cached by asset name (`findAsset`); a missing image draws a flat placeholder (labelled rectangle), never throws; HUD is a strip under the grid.
  - `interface DpadButton { action: string; emojiKey: string; disabled?: boolean }`
  - `buildDpadRows(customIdFor: (action: string) => string, buttons: { up; down; left; right; center?: DpadButton }): ActionRowBuilder<ButtonBuilder>[]` — 3 rows × 3; corners are disabled spacer buttons with unique ids; emoji from `getEmojiRecord(emojiKey)`; when an emoji is missing, the button uses a text label (never a Unicode emoji).

- [ ] **Step 1: Write the failing tests**:
  - `"renderFrame returns a PNG of cols*cellPx width"` (decode header width).
  - `"renderFrame with a missing asset still returns a PNG"`.
  - `"renderFrame reuses the cached background"` (spy `loadImage` called once across two renders).
  - `"buildDpadRows makes 3 rows of 3 with disabled corners and unique custom ids"`.
  - `"a missing emoji falls back to a text label, never a unicode emoji"`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** both modules. Pixel art: `imageSmoothingEnabled = false`.
- [ ] **Step 4: Run** — expect PASS.
- [ ] **Step 5: Commit** `feat(minigame): reusable frame renderer and D-pad`.

---

### Task 6: Heist view and assets

**Files:**
- Create: `src/heist/heistAssets.ts`, `src/heist/heistView.ts`
- Modify: `src/utils/applicationEmojiNames.ts`, `src/utils/applicationEmojiFamilies.ts`
- Test: `test/heist/view.test.ts`, existing emoji family tests

**Interfaces:**
- Consumes: Tasks 1, 2, 5.
- Produces:
  - `HEIST_APPLICATION_EMOJI_PREFIX = "heist_"` (added to `RUNTIME_MANAGED_PREFIXES`); family `{ id: "heist", prefix, assets: HEIST_EMOJI_ASSETS, validKeys, pixelGrid: 40 }`. Emoji keys: `up`, `down`, `left`, `right`, `smoke`.
  - Sprite names: `heist_fortuna_<dir>`, `heist_fortuna_<dir>_gem`, `heist_fortuna_caught`, `heist_guard_<dir>`, `heist_guard_alert` ("?" bubble), `heist_gem`, `heist_exit`, `heist_smoke`, `heist_cover_<roomId>`; end cards `heist_end_escaped`, `heist_end_caught`.
  - `heistFrameSpec(state: HeistState, room: Room): FrameSpec` — cone tints (skipped while blind), "?" bubble where `guard.next !== guard.facing`, Fortuna sprite by facing/gem, HUD `Moves m/par · Time left mm:ss · Smoke ready|used`.
  - `buildHeistPayload(run: CrimeRun, crimeName: string): Promise<{ components; files; flags }>` — ComponentsV2 container: title, media gallery with the frame, D-pad rows (custom ids from Task 7), smoke disabled when `smokeLeft == 0`. Fewer than 40 components.
  - `buildHeistEndPayload(kind: "escaped" | "escaped_empty" | "caught" | "alarm", body: string): Promise<...>` — end card image (escaped card for both escape kinds) with the result text drawn on it.
  - On render failure both builders return a text-only payload with the same buttons.

- [ ] **Step 1: Write the failing tests**:
  - `"cones are tinted only while not blind"`.
  - `"a guard with next !== facing gets the alert sprite"`.
  - `"Fortuna uses the _gem sprite once hasGem"`.
  - `"buildHeistPayload stays under 40 components"` (count recursively).
  - `"the heist family passes assertFamilyRegistry"`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `npx vitest run test/heist test/utils` — expect PASS.
- [ ] **Step 5: Commit** `feat(heist): heist frame, payloads and heist_ emoji family`.

---

### Task 7: Wire into crime flow with the idle clock

**Files:**
- Create: `src/heist/heistIdleClock.ts`
- Modify: `src/commands/economy/crimeUi.ts` (parse `crime:hz`), `src/handlers/crimeInteractionHandler.ts` (confirm branch, press handler), `src/commands/economy/crime.ts` (resume)
- Test: `test/heist/flow.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 6.
- Produces:
  - Custom id `crime:hz:<ownerId>:<runId>:<turn>:<action>`; `parseCrimeCustomId` returns `{ action: "hz", ownerId, runId, turn, move }`.
  - `armIdleClock(run: CrimeRun, edit: (payload) => Promise<unknown>): void` and `disarmIdleClock(runId: string): void` — one timer per run, re-armed after every advance; on fire calls `idleTickHeist`; on `ended` resolves the crime and edits to the end card; timers are lost on restart by design.
  - `finishHeist(run, interactionLike, outcome)`: `escaped` → `resolveCrimeSuccess(..., payoutMultiplier(state, room))`; `escaped_empty` → end card, no money; `caught`/`alarm` → `resolveCrimeFailure`.

- [ ] **Step 1: Write the failing tests** (handler-level with a fake ButtonInteraction as in existing handler tests):
  - `"confirm on a heist crime for a tester starts a heist run and replies with the map"`.
  - `"confirm on a heist crime for a non-tester while HEIST_LIVE_CRIMES is empty starts text stages"`.
  - `"a D-pad press by someone else is refused ephemerally and the run is unchanged"`.
  - `"escape with the gem under par pays 1.25× (resolveCrimeSuccess called with 1.25)"`.
  - `"escaped_empty pays nothing and fines nothing"`.
  - `"opening crime with a paused heist run re-shows the map instead of fining"`.
  - `"idle clock fire advances guards and edits the message once"` (fake timers).
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement**. In `crime:confirm`, after `setCooldown`, branch on `isHeistCrimeFor`. In `handleCrime`, before settling, if a heist run exists and is not past the alarm, reply with `buildHeistPayload` and arm the clock against the new message.
- [ ] **Step 4: Run** `npm test` — expect all green.
- [ ] **Step 5: Commit** `feat(heist): heist runs in the crime flow with D-pad and idle clock`.

---

### Task 8: Art — style sample (owner gate)

Not code. Done with Claude in Chrome on the owner's ChatGPT session.

- [ ] **Step 1:** Generate top-down pixel art: Fortuna (thief outfit, based on `src/assets/fortuna.jpeg` / `cf_fortuna_don.png`) facing down, one guard facing down, one floor tile, one warehouse room background at 9×7 cells. Transparent backgrounds for sprites.
- [ ] **Step 2:** Save to `src/assets/heist/` under the Task 6 names; render one frame via a scratch script and show the owner.
- [ ] **Step 3:** Owner approves or requests changes. **Stop here until approved.**

### Task 9: Art — full set and go-live

- [ ] **Step 1:** Generate the remaining sprites, 6 room backgrounds (walls drawn to match each Task 1 layout), both end cards and the 5 emoji icons, matching the approved sample.
- [ ] **Step 2:** `npx ts-node src/scripts/syncShopApplicationEmojis.ts --family heist --plan`, then without `--plan` after owner OK.
- [ ] **Step 3:** Tester playtest on each crime; tune `CONE_LENGTH` and room layouts if captures feel unfair.
- [ ] **Step 4:** Owner approves art → add the three keys to `HEIST_LIVE_CRIMES`; update the Task 1 test's "starts empty" expectation; commit `feat(heist): open Fortuna's Heist to everyone`.
