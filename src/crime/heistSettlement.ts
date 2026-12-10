import { redisService } from "../services/redisService";
import { addBalance } from "../services/walletService";
import { applyEconomyPenalty } from "../services/penaltyService";
import { addCrimeHeat } from "../services/taxService";
import { jailUser } from "../services/jailService";
import { checkCrownOfGreed, checkDevilContract, recordPotentialSoulLedgerLoss } from "../services/shopBuffs";
import { getOwnedPrepKeys } from "../services/crimeService";
import { getCrimePrepItem } from "../data/crimePrepWhitelist";
import { TAX_CONFIG } from "../utils/economyConfig";
import { fmtCurrency } from "../utils/format";
import { Mascot } from "../config/branding";
import { DIFFICULTIES, fineRange, type Difficulty, type HeistLevel } from "../heist/levels";
import type { Rng } from "../heist/rules";

// The one place a heist's money is decided: pay on an escape with the gem, a
// fine on a catch, plus heat and the jail roll. Gear is never re-checked here:
// it was checked and worn when the heist started.

const FOX_TAIL = "fox_tail_talisman";
const LAST_RESULT_TTL = 86_400;
const lastResultKey = (userId: string) => `crime_last_result:${userId}`;

export interface HeistSettlement { body: string; amount: number; jailed: boolean }

const roll = (min: number, max: number, rng: Rng) => min + Math.floor(rng() * (max - min + 1));

export function rollHeistPay(level: HeistLevel, speed: number, crown: number, devil: number, rng: Rng): number {
  return Math.floor(roll(level.pay.min, level.pay.max, rng) * speed * crown * devil);
}

export function rollHeistFine(level: HeistLevel, crown: number, foxTail: boolean, rng: Rng): { fine: number; halved: boolean } {
  const { min, max } = fineRange(level);
  const fine = Math.floor(roll(min, max, rng) * crown);
  const guard = getCrimePrepItem(FOX_TAIL)?.failFineGuard ?? 0;
  const halved = foxTail && rng() < guard;
  return { fine: halved ? Math.floor(fine / 2) : fine, halved };
}

/** Seconds in jail, or null for no jail. */
export function rollJail(d: Difficulty, rng: Rng): number | null {
  const { chance, seconds } = DIFFICULTIES[d].jail;
  return rng() < chance ? seconds : null;
}

function heatLine(heat: number): string {
  return heat >= TAX_CONFIG.raidHeatThreshold * 0.7
    ? `**Heat:** ${heat}, your activity is drawing attention...`
    : `**Heat:** ${heat}`;
}

async function remember(userId: string, level: HeistLevel, success: boolean, amount: number, jailed: boolean) {
  await redisService.set(lastResultKey(userId), { crimeName: level.name, success, amount, jailed }, LAST_RESULT_TTL);
}

export async function settleHeistWin(
  userId: string, username: string, level: HeistLevel, speed: number, rng: Rng = Math.random,
): Promise<HeistSettlement> {
  const pay = rollHeistPay(level, speed, await checkCrownOfGreed(userId), await checkDevilContract(userId), rng);
  const paid = await addBalance(userId, username, pay, "crime_income", { command: "crime", level: level.id }, true);
  const heat = await addCrimeHeat(userId, TAX_CONFIG.crimeHeatGain * DIFFICULTIES[level.difficulty].heatMultiplier);
  await remember(userId, level, true, paid.appliedAmount, false);

  const lines = [`You got out with the gem and fenced it for **${fmtCurrency(paid.appliedAmount)}**.`];
  if (paid.capped) lines.push("Your wallet is at the maximum balance limit, so part of this payout was withheld.");
  lines.push("", `**Wallet:** ${fmtCurrency(paid.newBalance)}`, heatLine(heat));
  return { body: lines.join("\n"), amount: paid.appliedAmount, jailed: false };
}

export async function settleHeistLoss(
  userId: string, username: string, level: HeistLevel, guildId: string, reason: "caught" | "alarm", rng: Rng = Math.random,
): Promise<HeistSettlement> {
  const foxTail = (await getOwnedPrepKeys(userId)).has(FOX_TAIL);
  const { fine, halved } = rollHeistFine(level, await checkCrownOfGreed(userId), foxTail, rng);
  const charged = await applyEconomyPenalty(userId, username, fine, "crime_fine", { command: "crime", level: level.id }, guildId);
  await recordPotentialSoulLedgerLoss(userId, charged.totalPenalty);
  const heat = await addCrimeHeat(userId, TAX_CONFIG.crimeHeatGain * DIFFICULTIES[level.difficulty].heatMultiplier);
  const jailSeconds = rollJail(level.difficulty, rng);
  const releaseAt = jailSeconds === null ? null : await jailUser(userId, guildId, jailSeconds);
  await remember(userId, level, false, charged.totalPenalty, releaseAt !== null);

  const lines = [
    reason === "alarm" ? "Time ran out and the alarm tripped." : "A guard spotted you.",
    "",
    `You were fined **${fmtCurrency(charged.totalPenalty)}**.`,
  ];
  if (halved) lines.push(`${Mascot.Emotes.Bandaid} Your Fox Tail Talisman softened the fine by 50%.`);
  if (charged.bankDebit > 0) {
    lines.push(charged.newBankBalance < 0
      ? `Your wallet paid ${fmtCurrency(charged.walletDebit)}. The remaining ${fmtCurrency(charged.bankDebit)} was charged to your bank, leaving you **${fmtCurrency(Math.abs(charged.newBankBalance))} in debt**.`
      : `Your wallet paid ${fmtCurrency(charged.walletDebit)} and your bank paid the remaining ${fmtCurrency(charged.bankDebit)}.`);
  }
  if (releaseAt) lines.push(`${Mascot.Emotes.Lock} You were arrested. Use \`/bail\` or wait until <t:${Math.floor(releaseAt.getTime() / 1000)}:R>.`);
  lines.push("", `**Wallet:** ${fmtCurrency(charged.newWalletBalance)}`, heatLine(heat));
  return { body: lines.join("\n"), amount: charged.totalPenalty, jailed: releaseAt !== null };
}
