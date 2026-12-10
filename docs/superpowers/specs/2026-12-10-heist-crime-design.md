# Heist crime: `/crime` becomes 10 heist levels — design

Status: draft for owner review, 2026-12-10.
Depends on: `2026-12-09-visual-minigame-engine-design.md` (engine tasks 1–5).

## Intent

`/crime` stops being a random board of 59 text-quiz crimes. It becomes the
visual stealth heist players already know from testing, in 10 hand-made
levels. Players pick a difficulty, then any level in it. Each difficulty
needs a piece of thief gear from the shop that wears out. Pay is far above
today's crime, and so is the risk.

## Owner decisions (2026-12-10)

| Topic | Decision |
|---|---|
| Shape | Crime is heist-only; the old crime module is removed |
| Levels | 10: 4 Easy, 3 Medium, 3 Hard |
| Reaching levels | Pick a difficulty, then **any** level in it (no unlock order) |
| Gear | Easy: Thieves Gloves. Medium: Eclipse Mask. Hard: Camouflage Kit (existing shop items) |
| Wear | **Each unit lasts 10 heists.** Using the item normally (its shop "use" effect) uses up a unit as it does today, so that unit can no longer be used for heists |
| Pay | Easy 150k–400k, Medium 600k–1.5M, Hard 2M–5M |
| Caught | Fine (about half the pay) + heat + jail chance |
| Jail | Easy 10% / 20 min, Medium 20% / 45 min, Hard 35% / 60 min |
| Cooldown | One shared 1 h cooldown (testers and developers bypass it, as today) |
| Obstacles | Easy: guards. Medium: + cameras. Hard: + lasers. **Readable patterns**, not random |
| Locations | 1 Corner Pawn Shop, 2 Jewelry Boutique, 3 Art Gallery Night, 4 Cargo Warehouse, 5 Mansion Party, 6 Museum Exhibit, 7 Casino Back Room, 8 Bank Vault, 9 Private Train, 10 Rival Tycoon's Penthouse |
| Old prep items | Stay in the shop as they are (Crime Families uses them) |
| Rollout | Built and tested behind the tester gate; one switch makes it live; old crime code deleted in the release after |
| Build order | Engine first (option B): no rework, ship when it is right |
| Art | ChatGPT, through the pixel-art pipeline, no logo, no background on sprites |

Carried over from the shipped heist, as fixed after the 2026-12-10 playtest:
the second chance (first sighting warns, one move to hide; walking into a
guard is always a catch), randomly wandering guards with an arrow for their
next step (a "?" when turning) and a faint next-cone tint, grid lines, cover
cells, one smoke bomb (blinds for 2 turns), the 3-minute active-time limit,
the +25% speed bonus under par, the 5 s idle step, one call per move.

## Goals

- A player can go from `/crime` to playing a chosen level in 3 clicks.
- Every capture is readable in hindsight: the player could have seen it coming.
- No path pays, fines, wears gear or sets a cooldown twice, whatever the
  clicks, restarts or races.
- Adding an 11th level is a data entry plus art, with no code change.

## Non-goals

- No new shop items. No change to Crime Families, capers, heat decay, raids,
  jail, bail or tax.
- No unlock progression, leaderboards or level stats (YAGNI until asked).
- Work minigames are the engine plan's business, not this one's.

## Anti-goals (a failure even if it works)

- A level that cannot be won, or a spawn/exit a camera or laser covers.
- Gear wear that can be dodged by quitting, or charged twice.
- Crime logic duplicated between the old and new paths while both exist.

## Player flow

```
/crime
  │  gates: not jailed · no cooldown · no live heist (else: resume screen)
  ▼
Difficulty screen ── Easy / Medium / Hard buttons
  │   each shows its gear + wear ("Thieves Gloves 70/100 ×2"),
  │   locked with "Buy … in /shop" if the player has none
  ▼
Level screen ── the difficulty's levels (pay range, guards / cameras / lasers)
  │   picking one shows that level's room preview image
  ▼
Start ── re-checks every gate, claims the run, sets cooldown, wears gear
  ▼
Heist map (D-pad + smoke) ──► Escaped · Escaped empty · Caught · Alarm
                                          │
                                   end card + result line
```

The difficulty and level screens are one message edited in place. Back
buttons return a step. Screens expire with the existing crime session TTL
(10 min); a stale button gets the usual ephemeral "this panel expired".

## The 10 levels

All numbers are data in one file and covered by tests. Fines are half the
pay range. Par comes from each room (shortest gem-and-exit path + slack, as
today).

| # | Location | Diff | Grid | Guards | Cameras | Laser gates | Pay |
|---|---|---|---|---|---|---|---|
| 1 | Corner Pawn Shop | Easy | 7×5 | 1 | – | – | 150k–250k |
| 2 | Jewelry Boutique | Easy | 7×5 | 1 | – | – | 180k–300k |
| 3 | Art Gallery Night | Easy | 8×6 | 1 | – | – | 220k–350k |
| 4 | Cargo Warehouse | Easy | 7×5 | 1 | – | – | 250k–400k |
| 5 | Mansion Party | Medium | 11×8 | 2 | 1 | – | 600k–1M |
| 6 | Museum Exhibit | Medium | 11×8 | 2 | 2 | – | 750k–1.25M |
| 7 | Casino Back Room | Medium | 12×8 | 3 | 2 | – | 900k–1.5M |
| 8 | Bank Vault | Hard | 13×9 | 3 | 2 | 1 | 2M–3.2M |
| 9 | Private Train | Hard | 15×6 | 2 | 1 | 3 | 2.5M–4M |
| 10 | Rival Tycoon's Penthouse | Hard | 13×9 | 3 | 2 | 3 | 3M–5M |

Guard counts for levels 9 and 10 were lowered (3→2, 4→3) by the balance
simulation (2026-12-11). Easy guards see 2 cells; Medium and Hard guards see 3 (owner, 2026-12-10 playtest:
easy maps small and forgiving). Each level has **2 room layouts**. Levels 4, 5 and 8 reuse today's warehouse,
estate and vault rooms (with cameras and lasers added to 5 and 8), so 14 new
layouts are drawn.

| Difficulty | Gear | Wear per heist | Jail | Heat multiplier |
|---|---|---|---|---|
| Easy | Thieves Gloves (100k) | 10 | 10% / 20 min | 1.3 |
| Medium | Eclipse Mask (850k) | 10 | 20% / 45 min | 1.6 |
| Hard | Camouflage Kit (1.2M) | 10 | 35% / 60 min | 2.0 |

The heat multipliers and jail rolls are today's high / elite / legendary values.

## New obstacles

Both follow fixed, visible patterns. Turn order each turn, extending today's:

```
Fortuna moves ─► catch check ─► guards step ─► cameras rotate ─► lasers tick ─► catch check
```

An idle step (5 s without a press) runs everything after "Fortuna moves".

**Camera.** Mounted on a wall cell. It cycles through a fixed list of 2–3
facings, one step per turn, and sees a cone like a guard (length 3, blocked
by walls and cover, cover hides Fortuna). A small arrow badge shows its
**next** facing. Smoke blinds cameras too. Cameras never move.

**Laser gate.** A straight line of floor cells between two wall emitters. It
is on for `on` turns and off for `off` turns, from a phase set per gate. The
emitter shows a number: turns until it switches. Fortuna on a lit beam cell
is caught. Guards pass through beams. Smoke does not affect lasers.

**Level rules (checked by tests for every room):**
- Spawn, exit and gem cells are never beam cells and never inside any
  camera facing's cone.
- Every gate has an off phase of at least 2 turns.
- With guards removed, a gem-and-exit path exists that a patient player can
  time through the cameras and lasers (a search over position × turn in the
  obstacle cycle).

## Pay, fine, heat, jail

On **escape with the gem**:
`pay = roll(level range) × speed bonus (1.25 under par) × Crown of Greed × Devil's Contract`,
paid through `addBalance` (wallet cap applies, as today), and heat is added
(`crimeHeatGain × difficulty multiplier`).

On **caught** or **alarm**:
`fine = roll(half the level range) × Crown of Greed`, charged through
`applyEconomyPenalty` (wallet, then bank, then debt, as today), heat added
as above (owner decision: being caught adds heat), then the difficulty's
jail roll. Owning a **Fox Tail Talisman** keeps its effect: a 20% chance to
halve the fine. Soul Ledger records the loss, as today.

On **escape without the gem**: nothing paid, fined or heated. The cooldown
and gear wear are already spent.

**Claude's calls:**
- The gear's old prep payout bonus (+6–12%) is dropped. The gear is a gate,
  and level pay already scales with difficulty.
- Luck buffs (Golden Harp etc.) don't affect heists, since the outcome is
  skill, not a roll. The Golden Harp's description drops "crime".

## Gear and wear

Wear is stored as `durability` (0–100) on the inventory row, the same field
job gear uses, so `/inventory` already shows it. The row is a stack: its
durability belongs to the unit in use.

- **Start of a heist** takes 10 durability. If that reaches 0, one unit is
  used up: amount −1 and durability back to 100 for the next unit; the row
  is deleted when the last unit goes.
- **Using the item from the shop** takes a unit through the existing
  `useInventoryItem`, untouched. The worn unit stays in use, so using an
  item effectively spends a fresh one.
- **Worn stacks can't be listed on the Black Market** (existing rule),
  which stops a reset-by-relist.
- **Wear is charged at start, never at the end.** Quitting can't dodge it,
  and since one run per player is claimed first, a double click can't charge
  it twice.
- A broken last unit means the difficulty is locked until the player buys more.

## Robustness

| Risk | Guard |
|---|---|
| Two Start clicks, or two shards | Run claimed with a Redis `SET NX` before any cooldown, wear or render; the loser gets "already running". (Today's Confirm has no such claim: two fast clicks each set the cooldown and start a run, the second overwriting the first. The new Start fixes that.) |
| Press and idle step race | Engine run store CAS on run id + turn (as today) |
| Settled twice | Run deleted with CAS before paying; only the deleter pays (as today) |
| Bot restarts mid-heist | Active-time clock; `/crime` resumes the map (as today) |
| Walked away | Next `/crime`: past the limit → settled as caught; else resume (as today) |
| Gear sold or used mid-heist | Gate checked and wear charged at start only; the heist finishes regardless |
| Jailed mid-heist (another path) | The heist finishes; the jail check is at start (Claude's call: a run already paid for its gate) |
| Cooldown | Set at start in the same step that claims the run |

## Architecture

The heist becomes the engine's first game (engine task 5); crime becomes its
host. One job per module:

| Module | Its one job |
|---|---|
| `src/heist/levels.ts` | The 10 levels and 3 difficulties as data: location, rooms, guards, pay, gear, jail, heat |
| `src/heist/rooms.ts` | Room layouts (walls, cover, cameras, lasers, spawns, exits) and their parser |
| `src/heist/rules.ts` | Pure game rules, now including cameras and lasers; no Discord, no Redis |
| `src/heist/heistGame.ts` | The engine game module: create / press / beat / view / result |
| `src/crime/heistGear.ts` | Which gear a difficulty needs, the player's wear state, charging wear |
| `src/crime/heistSettlement.ts` | Turns a finished heist into pay or fine, heat, jail (pure math split from persistence) |
| `src/crime/crimeHost.ts` | Starts a heist (gates, claim, cooldown, wear) and settles it through the engine |
| `src/crime/crimeScreens.ts` | The difficulty, level and resume screens |
| `src/commands/economy/crime.ts` | The `/crime` entry, reduced to routing |

The engine never pays anyone. The crime host is the only code that moves
money for a heist, and `heistSettlement` is the only formula for it.

**Removed in the cleanup release:** `crimeCatalog.ts`,
`crimeMinigameCatalog.ts` (1,930 lines), crime boards and sessions,
text-stage runs, `validateCrimeMinigameCatalog`, `rollCrimeBoard`,
`HEIST_LIVE_CRIMES` / `isHeistCrimeFor`, and most of `crimeService.ts`.
**Kept:** `crimePrepWhitelist.ts` and `getOwnedPrepKeys` (moved next to it;
Crime Families uses both), jail, tax and heat services.
`GRINDING_COMMANDS.crime` (shown by `/income`) is updated to the new ranges.

`/heisttest` gains a `level` option (1–10) next to `room`; still no stakes.

## Rollout

1. Engine tasks 2–5 land (heist on the engine, behaviour unchanged).
2. This work lands behind one switch, `HEIST_CRIME_LIVE`. Off: players get
   today's crime, testers and developers get the new `/crime`.
3. Owner approves the art and a playtest; the switch flips.
4. The next release deletes the old crime code and the switch.

## Art (ChatGPT, pipeline as before)

| Asset | Count |
|---|---|
| Floor + wall tiles for 7 new locations | 14 |
| Cover prop per new location | 7 |
| Camera, 4 facings + next-turn arrow badge | 5 |
| Laser emitter (on, off) + beam (horizontal, vertical) | 4 |

That's 30 images, plus 3 retouched room sets for levels 5 and 8. The level
preview reuses the composed room background, so there's no extra art. The
Chrome extension must be connected for ChatGPT.

## Testing

- **Rules:** cameras (cycle, cone, cover, smoke), lasers (phase, lit cell,
  guards pass), turn order, catch at both check points.
- **Levels:** every room parses, matches its grid size, obeys the level
  rules above, and is solvable without guards.
- **Balance simulation:** the typical-player bot from `test/heist/balance.test.ts`
  (plays off what the map shows, including cameras and laser timers, careless
  1 move in 10) escapes with the gem about 80% / 60% / 40% of runs on Easy /
  Medium / Hard (bands 72–92 / 52–72 / 32–55). Random play wins under 10%.
  2,000 runs per level. Never tune against a perfect bot: it wins 85–99%.
- **Settlement:** pay and fine ranges per level, speed bonus, Crown, Devil,
  Fox Tail, heat on win and caught, jail rolls, empty escape.
- **Gear:** wear at start, break consumes a unit, last unit deletes the row,
  shop use interplay, locked difficulty, no wear when a gate fails.
- **Flow:** screens, every gate, double Start, resume, abandon, practice
  mode, the live switch both ways.

## Left to the builder

- Exact room layouts and camera/laser phases, within the level rules.
- Screen copy, in the bot's existing voice.
- How the level screen lists levels (buttons or a select menu), within the
  40-component cap.
