# Heist Crime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 59 text crimes with 10 heist levels picked by difficulty, gated by wearing gear, paid and fined through one settlement module.

**Architecture:** The heist is the engine's game (engine plan Task 5); crime is its host in `src/crime/`. Levels, difficulties and rooms are data. Cameras and lasers are pure functions of the turn number, so they add no stored state. The new `/crime` sits behind `HEIST_CRIME_LIVE` until the owner flips it; the old crime code is deleted in the release after.

**Tech Stack:** TypeScript, discord.js v14 (ComponentsV2), Prisma/Mongo, Redis, node-canvas, vitest + mongo-memory-server.

**Spec:** `docs/superpowers/specs/2026-12-10-heist-crime-design.md`

**Prerequisite:** engine plan `docs/superpowers/plans/2026-12-09-visual-minigame-engine.md` Tasks 2–5 are done. This plan consumes `GameModule`, `EngineRun`, `GameResult`, `GameHost`, `startEngineRun` (atomic, returns null when a run exists), `getEngineRun`, `showGame`, `registerHost`, `heistGame` and `src/crime/crimeHost.ts` from there.

## Global Constraints

- Levels: 4 Easy, 3 Medium, 3 Hard; ids 1–10; 2 rooms each.
- Gear: easy `thief_gloves`, medium `eclipse_mask`, hard `camouflage_kit`; 10 durability per heist; durability lives in `inventory.meta.durability` (0–100, missing = 100).
- Cone: easy 2 cells, medium and hard 3 (DifficultyDef.cone; rooms read it as Room.cone).
- Jail: easy 0.10 / 1200 s, medium 0.20 / 2700 s, hard 0.35 / 3600 s. Heat multiplier: 1.3 / 1.6 / 2.0 × `TAX_CONFIG.crimeHeatGain`.
- Fines are half the level's pay range. Speed bonus 1.25 under par. Fox Tail Talisman owned → 0.2 chance to halve the fine.
- One shared cooldown: `GRINDING_COMMANDS.crime` (3600 s); `isTester` bypasses, as today.
- Every new command is a slash command (no Message Content intent).
- Art: ChatGPT → `src/scripts/pixelizeArt.js`; no logo, no sprite background, checked visually.
- Inline execution only; no subagents without asking.

## Review Focus

1. **The last unit breaks at start.** One glove at 10/100 → the heist starts, the row is deleted, and the next `/crime` shows Easy locked. (Task 6)
2. **Gear used or sold mid-heist.** Settlement never re-checks gear. Today's `resolveCrimeSuccess` throws "no longer own all required gear", so the new settle must not. (Task 8)
3. **Wallet at the max balance on a win.** The capped note shows and the withheld part is not paid. (Task 7)
4. **Jailed mid-heist by another path.** The heist finishes and settles normally. (Task 8)
5. **A stale or foreign panel button.** Another player's click, or a level button after the 10-minute TTL, gets an ephemeral refusal and changes nothing. (Task 9)

---

### Task 1: Levels and difficulties as data

**Files:**
- Create: `src/heist/levels.ts`
- Modify: `src/heist/types.ts` (`Room.crimeKey` → `Room.levelId: number`), `src/heist/rooms.ts` (warehouse → level 4, estate → 5, vault → 8), `src/heist/heistGame.ts` (create takes `{ levelId: number }`, guard count from the level)
- Test: `test/heist/levels.test.ts`; keep `test/heist/*` green

**Interfaces:**
- Produces:

```ts
export type Difficulty = "easy" | "medium" | "hard";
export interface DifficultyDef { label: string; gearKey: string; wear: number; cone: number; jail: { chance: number; seconds: number }; heatMultiplier: number }
export const DIFFICULTIES: Record<Difficulty, DifficultyDef>;
export interface HeistLevel { id: number; name: string; difficulty: Difficulty; guards: number; pay: { min: number; max: number }; width: number; height: number }
export const HEIST_LEVELS: readonly HeistLevel[];
export function getLevel(id: number): HeistLevel | undefined;
export function levelsFor(d: Difficulty): HeistLevel[];
export function fineRange(level: HeistLevel): { min: number; max: number }; // half of pay, floored
```

Values: the spec's level table, exactly (names, grids, guards, pay).

- [ ] **Step 1: Write failing tests:** 10 levels with ids 1–10; `levelsFor` sizes 4/3/3; level 10's pay is `{ min: 3_000_000, max: 5_000_000 }` and its fine is `{ min: 1_500_000, max: 2_500_000 }`; `DIFFICULTIES.hard` is `camouflage_kit` / 0.35 / 3600 / 2.0; every level with rooms has rooms of its grid size.
- [ ] **Step 2: Run** `MONGOMS_SYSTEM_BINARY= npx vitest run test/heist/levels.test.ts`. Expect FAIL (module missing).
- [ ] **Step 3: Implement** `levels.ts`, and switch rooms and `heistGame` from `crimeKey` to `levelId`. The legacy crime host maps its 3 heist crime keys to levels 4/5/8 until cleanup.
- [ ] **Step 4: Run** `test/heist` and `npx tsc --noEmit -p .`. Expect PASS and clean.
- [ ] **Step 5: Commit** `feat(heist): levels and difficulties as data`

### Task 2: Cameras and lasers

**Files:**
- Modify: `src/heist/types.ts`, `src/heist/rooms.ts` (glyphs), `src/heist/rules.ts`, `src/heist/heistView.ts`, `src/heist/heistAssets.ts`
- Test: `test/heist/obstacles.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export interface Camera { pos: Pos; facings: Dir[]; phase: number }          // pos is a wall cell
export interface LaserGate { cells: Pos[]; emitters: [Pos, Pos]; on: number; off: number; phase: number }
// Room gains: cameras: Camera[]; lasers: LaserGate[]
// rooms.ts: parseRoom(id, levelId, par, ascii, obstacles?: { cameras?: { facings: Dir[]; phase?: number }[]; lasers?: { on: number; off: number; phase?: number }[] })
//   glyphs: K = camera on a wall (read order matches obstacles.cameras), - or | = laser beam cell; a beam run's
//   end walls are its emitters (read order matches obstacles.lasers)
// rules.ts
export function cameraFacing(cam: Camera, turn: number): Dir;                 // facings[(phase + turn) % len]
export function cameraCells(cam: Camera, room: Room, turn: number): Pos[];    // cone like visibleCells: length 3, walls and cover block
export function laserLit(gate: LaserGate, turn: number): boolean;             // (phase + turn) % (on + off) < on
export function turnsUntilSwitch(gate: LaserGate, turn: number): number;
```

Turn order in `applyMove`/`applyIdleStep`: move → catch check → guards step → `turn + 1` → catch check. Cameras and lasers read the new `turn`, so they need no stored state. Catch = in a guard cone, in a camera cone while `blindTurns === 0`, or on a lit beam cell, unless on cover (cover never sits on beams). Guards ignore beams.

View: camera sprite per facing with a small next-facing arrow badge (`badge: true`); emitter sprite on/off with the countdown in the HUD-sized badge; lit beam cells tinted red; camera cones tinted like guard cones.

- [ ] **Step 1: Write failing tests:**
  - A parsed room places a `K` camera with facings `["right","down"]`; turns 0, 1, 2 face right, down, right.
  - The camera cone stops at a wall and cover hides Fortuna.
  - A gate `{on: 2, off: 2, phase: 0}` is lit on turns 0–1 and dark on 2–3.
  - Stepping onto a lit beam → `caught`.
  - Standing on a beam cell that lights at the world step → `caught`.
  - A guard walks over a lit beam unharmed.
  - Smoke blinds a camera but a lit beam still catches.
  - `turnsUntilSwitch` counts down 2, 1 then flips.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test/heist`, expect PASS. Existing rooms (no obstacles) behave exactly as before.
- [ ] **Step 5: Commit** `feat(heist): cameras and laser gates`

### Task 3: Room validator and solvability search

**Files:**
- Create: `src/heist/roomCheck.ts`
- Test: `test/heist/room-check.test.ts`

**Interfaces:**
- Produces: `validateRoom(room: Room, level: HeistLevel): string[]` (empty = valid) and `solvableWithoutGuards(room: Room): boolean`.

Rules checked:
- The size matches the level.
- Every spawn, exit and gem-candidate cell is off every beam and outside every camera cone at every facing.
- Every gate has `off >= 2`.
- Emitters are wall cells.
- `solvableWithoutGuards` is a BFS over `(x, y, hasGem, turn mod L)`, where `L` = lcm of all camera and gate cycle lengths (capped at 60), with waiting allowed. It must reach an exit with the gem.

- [ ] **Step 1: Write failing tests:** a room with a gate `off: 1` → an error naming it; a camera whose cone covers the spawn → an error; a corridor fully blocked by an always-lit gate → `solvableWithoutGuards` false; the same corridor with `off: 2` → true; all current rooms → `[]`.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, expect PASS.
- [ ] **Step 5: Commit** `feat(heist): room validator with timed solvability search`

### Task 4: The 20 rooms

**Files:**
- Modify: `src/heist/rooms.ts` (14 new layouts; add cameras to estate_a/b and cameras + 1 gate to vault_a/b)
- Test: extend `test/heist/room-check.test.ts`

Each room uses its level's obstacle counts from the spec table. Par = shortest gem-and-exit path for the room's farthest gem candidate + 4 (today's slack rule).

- [ ] **Step 1: Write the failing test:** every level has exactly 2 rooms, every room passes `validateRoom` and `solvableWithoutGuards`, and room camera and gate counts equal the level's.
- [ ] **Step 2: Run**, expect FAIL (rooms missing).
- [ ] **Step 3: Draw the 14 layouts** and add the obstacles.
- [ ] **Step 4: Run** `test/heist`, expect PASS. Run `npx ts-node src/scripts/buildHeistBackgrounds.ts` to check every room composes (placeholder tiles until Task 11).
- [ ] **Step 5: Commit** `feat(heist): rooms for all 10 levels`

### Task 5: Balance simulation

**Files:**
- Modify: `test/heist/support/planner.ts` (`shownDanger` adds camera cones now and next turn, and beam cells lit now or next turn), `test/heist/balance.test.ts` (per level instead of per crime)

**Interfaces:**
- Consumes: the existing `typicalPlayer` and `play` (careless 1 in 10, plays what the map shows).

- [ ] **Step 1: Write the test:** for each level, 2,000 seeded runs. The typical player escapes with the gem within 72–92% / 52–72% / 32–55% (Easy / Medium / Hard); random play under 10%. Report the rate per level in the failure message.
- [ ] **Step 2: Run** `MONGOMS_SYSTEM_BINARY= npx vitest run test/heist/balance.test.ts`.
- [ ] **Step 3: Tune** rooms (cover, gate phases, camera facings) in Task 4's data until every level passes. Rules don't change.
- [ ] **Step 4: Run** `test/heist`, expect PASS. Keep the run under 30 s; lower to 1,000 runs per level if needed.
- [ ] **Step 5: Commit** `test(heist): balance simulation for all levels`

### Task 6: Heist gear and wear

**Files:**
- Create: `src/crime/heistGear.ts`
- Test: `test/crime/heist-gear.test.ts`

**Interfaces:**
- Produces:

```ts
export interface GearStatus { owned: number; durability: number }   // owned 0 → locked
export function gearStatus(userId: string, d: Difficulty): Promise<GearStatus>;
export function chargeWear(userId: string, d: Difficulty): Promise<boolean>; // false = no unit to charge
```

The inventory row is found by the shop item whose `catalogKey` is the difficulty's `gearKey`, as `getOwnedPrepKeys` does. `chargeWear` is atomic on the row, using `updateMany` guarded by `id` and `amount >= 1`:
- `durability - 10 > 0` → write the new durability.
- Otherwise `amount - 1` and durability 100.
- When that leaves amount 0, delete the row (the same row cleanup rule `useInventoryItem` follows).

- [ ] **Step 1: Write failing tests:**
  - 2 gloves at 100 → 90.
  - 2 gloves at 10 → amount 1, durability 100.
  - 1 glove at 10 → row gone, `gearStatus` owned 0.
  - No gloves → `chargeWear` false.
  - Two concurrent `chargeWear` on 1 glove at 20 → total wear 20, never negative.
  - A shop use of a glove at 40 (via `useInventoryItem`) leaves the other glove at 40.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**, expect PASS.
- [ ] **Step 5: Commit** `feat(crime): heist gear status and wear`

### Task 7: Heist settlement

**Files:**
- Create: `src/crime/heistSettlement.ts`
- Test: `test/crime/heist-settlement.test.ts`

**Interfaces:**
- Produces:

```ts
// pure
export function rollHeistPay(level: HeistLevel, speed: number, crown: number, devil: number, rng: Rng): number;
export function rollHeistFine(level: HeistLevel, crown: number, foxTail: boolean, rng: Rng): { fine: number; halved: boolean };
export function rollJail(d: Difficulty, rng: Rng): number | null;   // seconds, or null
// persistence
export interface HeistSettlement { body: string; amount: number; jailed: boolean }
export function settleHeistWin(userId: string, username: string, level: HeistLevel, speed: number): Promise<HeistSettlement>;
export function settleHeistLoss(userId: string, username: string, level: HeistLevel, guildId: string, reason: "caught" | "alarm"): Promise<HeistSettlement>;
```

Win: `addBalance(..., "crime_income", { command: "crime", level: id })`, then heat, the capped note and the "drawing attention" note (today's 0.7 × raid threshold rule). Loss: `applyEconomyPenalty(..., "crime_fine", ...)`, `recordPotentialSoulLedgerLoss`, heat, jail roll → `jailUser`, then the wallet/bank/debt lines and the `/bail` line, copied from `resolveCrimeFailure`. **No gear check in either.** Sets the existing `crime_last_result:<id>` record.

- [ ] **Step 1: Write failing tests:**
  - Level 1 pay with rng 0 and 1 hits 150,000 and 250,000.
  - Speed 1.25 scales it.
  - Fine for level 10 lies in 1.5M–2.5M.
  - Fox Tail with rng < 0.2 halves the fine.
  - `rollJail("easy")` with rng 0.05 → 1200; with 0.5 → null.
  - A win adds heat ×1.3 on Easy.
  - A loss adds heat.
  - Wallet at cap → body contains "maximum balance limit".
  - A win after the player sold their gloves still pays.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.** Crown of Greed, Devil's Contract and Fox Tail ownership come from the same `shopBuffs` / `getOwnedPrepKeys` calls `crimeService` uses.
- [ ] **Step 4: Run**, expect PASS.
- [ ] **Step 5: Commit** `feat(crime): heist settlement`

### Task 8: Start a heist and settle it (crime host)

**Files:**
- Modify: `src/crime/crimeHost.ts` (`startHeist`, `settle`)
- Create: `src/crime/heistCrimeGate.ts` (`HEIST_CRIME_LIVE`, `isHeistCrimeFor`)
- Test: `test/crime/heist-start.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 6, 7; engine `startEngineRun`, `getEngineRun`, `showGame`.
- Produces:

```ts
export const HEIST_CRIME_LIVE = false;
export function isHeistCrimeFor(userId: string): boolean;             // HEIST_CRIME_LIVE || isTester(userId)
export type StartRefusal = "jailed" | "cooldown" | "running" | "no_gear" | "unknown_level";
export function startHeist(userId: string, guildId: string, levelId: number, rng?: Rng, now?: number):
  Promise<{ ok: true; run: EngineRun } | { ok: false; reason: StartRefusal; until?: Date }>;
```

Order:
1. Unknown level.
2. Jail (`checkJailStatus`).
3. Cooldown (`checkCooldown`; testers bypass).
4. `gearStatus.owned > 0`.
5. `startEngineRun("crime", …, { levelId })` (null → `running`).
6. `setCooldown`.
7. `chargeWear`. If it returns false (gear went in between), delete the run, clear the cooldown and return `no_gear`.

`crimeHost.settle` for level runs:
- win → `settleHeistWin` with `result.multiplier`.
- partial → "You slipped out without the gem. No payout, no fine."
- fail → `settleHeistLoss` with reason from state (`alarm` / `caught`).
- Practice runs: as the engine plan Task 5.

- [ ] **Step 1: Write failing tests:**
  - Each refusal in order, with nothing charged: no cooldown set and durability unchanged.
  - A tester on cooldown starts.
  - Two concurrent starts → one run, one wear, one cooldown.
  - The gear sold between check and charge → `no_gear`, no run, no cooldown.
  - Settle a win after the player was jailed mid-heist → paid.
  - Settle a win after the player used their last glove → paid.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test/crime test/heist`, expect PASS.
- [ ] **Step 5: Commit** `feat(crime): start and settle heist-level crimes`

### Task 9: Crime screens and `/crime` routing

**Files:**
- Create: `src/crime/crimeScreens.ts`, `src/handlers/heistCrimeInteractionHandler.ts`
- Modify: `src/commands/economy/crime.ts` (if `isHeistCrimeFor` → new flow), `src/index.ts` and `src/utils/interactionHelpers.ts` (route and ack the `hc:` prefix as deferUpdate)
- Test: `test/crime/heist-screens.test.ts`

**Interfaces:**
- Produces: custom ids `hc:<owner>:<sessionId>:<action>[:arg]`. The actions are:
  - `diff:<d>`: open a difficulty
  - `level:<id>`: show a level's preview
  - `start:<id>`: start that level
  - `back`
- Screens:
  - `buildDifficultyScreen(userId)` lists 3 buttons with gear and durability, and locked ones with "Buy <gear> in /shop".
  - `buildLevelScreen(userId, d)` lists the levels with their pay range and obstacles.
  - `buildLevelPreview(userId, id)` shows the composed room background image plus Start and Back buttons.

  Each returns a ComponentsV2 payload with ≤ 40 components.
- Session: Redis `heist_crime_session:<owner>` `{ sessionId }`, TTL 600 s.

`/crime` order:
1. A live crime engine run → resume (engine) or "Heist in progress".
2. An expired one → settle as fail, then continue.
3. Otherwise → the difficulty screen.

Start refusals are ephemeral, with copy per `StartRefusal` (cooldown shows `<t:…:R>`).

- [ ] **Step 1: Write failing tests:**
  - A player with no gear sees 3 locked buttons.
  - Gloves at 70 ×2 show "70/100 ×2".
  - The full flow `diff:easy` → `level:2` → `start:2` shows the map.
  - Another user's click → ephemeral "This panel is not yours", nothing changes.
  - A click with an old sessionId → ephemeral "This panel expired".
  - A non-tester while `HEIST_CRIME_LIVE` is false → today's crime board.
  - `componentCount` ≤ 40 on every screen.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test/crime test/heist test/slash`, expect PASS.
- [ ] **Step 5: Commit** `feat(crime): difficulty and level screens for /crime`

### Task 10: `/heisttest` by level

**Files:**
- Modify: `src/commands/admin/heistTest.ts`, `src/slash/registry.ts` (option `level`: int 1–10, before `room`)
- Test: `test/heist/practice.test.ts`, `test/slash/registry.test.ts`

- [ ] **Step 1: Write failing tests:** `level: 9` starts a practice run in a level-9 room; `room` still overrides; args map `{ level: 9 }` → `["9"]`.
- [ ] **Step 2: Run**, expect FAIL. **Step 3: Implement.** **Step 4: Run**, expect PASS.
- [ ] **Step 5: Commit** `feat(heist): /heisttest picks a level`

### Task 11: Art

**Files:**
- Create: `src/assets/heist_tile_<location>_{floor,wall}.png` for 7 new locations, `heist_cover_<room>.png` for 14 new rooms, `heist_camera_{up,down,left,right}.png`, `heist_camera_next.png`, `heist_laser_emitter_{on,off}.png`, `heist_laser_beam_{h,v}.png`
- Modify: `src/heist/heistAssets.ts`, `src/heist/heistBackgrounds.ts` (theme per level instead of per crime)

- [ ] **Step 1: Generate** in ChatGPT with the strict pixel prompt from the heist art (32×32 grid, ≤ 16 colours, flat magenta background for sprites). Run each through `node src/scripts/pixelizeArt.js` (sprites `magenta 64 2`, tiles `tile`).
- [ ] **Step 2: View every file**: no logo, transparent sprite background, no AI look.
- [ ] **Step 3: Run** `npx ts-node src/scripts/buildHeistBackgrounds.ts` and `test/heist`. Every room composes, and asset tests find every name.
- [ ] **Step 4: Render one frame per level** and show the owner. Wait for approval.
- [ ] **Step 5: Commit** `feat(heist): art for levels 1-10, cameras and lasers`

### Task 12: Go live

**Files:**
- Modify: `src/crime/heistCrimeGate.ts` (`HEIST_CRIME_LIVE = true`), `src/utils/economyConfig.ts` (`GRINDING_COMMANDS.crime` payout 150,000–5,000,000, fine 75,000–2,500,000), `src/commands/general/help.ts:112`, `src/utils/shopCatalog.ts:198` (Golden Harp drops "crime"), the website crime docs (exhaustive: every level, pay, fine, gear, jail, heat, strategy)

- [ ] **Step 1: Owner playtest** with `/heisttest` and the tester `/crime`; fix any findings first.
- [ ] **Step 2: Flip the switch,** update the copy and docs, and run the full suite: `MONGOMS_SYSTEM_BINARY= npx vitest run --exclude '.claude/**' --exclude 'node_modules/**'` → all pass.
- [ ] **Step 3: Commit** `feat(crime): heists replace the crime board for everyone`. Push and watch the deploy.

### Task 13: Delete the old crime

**Files:**
- Delete: `src/data/crimeCatalog.ts`, `src/data/crimeMinigameCatalog.ts`, `src/scripts/validateCrimeMinigameCatalog.ts`, `src/services/crimeRunService.ts`, `src/commands/economy/crimeUi.ts`, the board/confirm/stage paths in `src/handlers/crimeInteractionHandler.ts`, and their tests
- Create: `src/services/prepItemService.ts` holding `getOwnedPrepKeys` (moved unchanged); repoint Crime Families to it.
- Modify: `src/scripts/heatConfigTests.ts` reads `HEIST_LEVELS`; drop `HEIST_CRIME_LIVE` and `isHeistCrimeFor`

- [ ] **Step 1: Delete and repoint;** `npx tsc --noEmit -p .` and `npm run validate:slash` clean.
- [ ] **Step 2: Full suite** passes, with Crime Families tests untouched.
- [ ] **Step 3: Commit** `refactor(crime): remove the old text crimes`. Push after the go-live release has run for at least a day.
