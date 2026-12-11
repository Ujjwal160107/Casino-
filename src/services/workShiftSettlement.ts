import prisma from "../utils/prisma";
import { fmtCurrency, formatDuration } from "../utils/format";
import { Mascot } from "../config/branding";
import { MAX_SAFE_BALANCE } from "../utils/economyConfig";
import { redisService } from "./redisService";
import { recordShiftOutcome } from "./shiftOutcomeService";
import { checkCounterfeitKit, checkCrownOfGreed, checkDevilContract } from "./shopBuffs";
import { enqueueWorkReminder } from "./cooldownReminderService";
import { getJob, getJobPay, checkPromotion, checkDemotion, promotionGapText } from "./jobService";
import { getSectorReputation, addSectorReputation } from "./jobReputationService";
import type { Outcome } from "../minigame/engine/types";

/**
 * Everything settlement needs from the moment the shift started. Plain JSON so
 * an engine run can carry it across restarts; user, job and gear rows are
 * re-read at settle time.
 */
export interface ShiftSnapshot {
  userId: string;
  username: string;
  avatarUrl: string;
  guildId: string;
  jobId: string;
  /** Summed PAY_MULTIPLIER effects at shift start. */
  payMult: number;
  gearInvRowId: string | null;
  gearCatalogName: string;
  /** lastShift before this shift began (ms epoch, 0 = never). */
  lastShiftMs: number;
  cooldownMs: number;
  /** When the shift started; streak timing is measured from here. */
  startedAt: number;
  /** workLog shiftType, e.g. "button" or a game id. */
  shiftType: string;
}

export interface ShiftLog {
  title: string;
  description: string;
  fields: { name: string; value: string; inline?: boolean }[];
  color: number;
}

export interface ShiftSettlement {
  /** The outcome after the Emergency Pager (a paged fail settles as a win). */
  outcome: Outcome;
  body: string;
  /** Set when the player can be promoted; the caller adds the button. */
  promotion: { jobId: string; title: string } | null;
  log: ShiftLog;
}

const ONE_DAY = 24 * 60 * 60 * 1000;
const TWO_DAYS = 48 * 60 * 60 * 1000;

/**
 * Turns a finished shift into pay, stress, reputation, gear wear and buff use.
 * `failDetail` is an extra line shown on a fail (e.g. the correct answer).
 */
export async function settleWorkShift(snap: ShiftSnapshot, rawOutcome: Outcome, failDetail?: string): Promise<ShiftSettlement> {
  let outcome = rawOutcome;
  if (outcome === "fail") {
    const pager = await redisService.get<{ active: boolean }>(`emergency_pager:${snap.userId}`);
    if (pager?.active) {
      await redisService.del(`emergency_pager:${snap.userId}`);
      outcome = "win";
    }
  }

  const userData = await prisma.user.findUnique({ where: { discordId: snap.userId }, include: { wallet: true } });
  const job = getJob(snap.jobId);
  if (!userData || !job) throw new Error(`settleWorkShift: missing user or job for ${snap.userId}`);

  if (outcome === "fail") return settleFail(snap, userData, job, failDetail);
  return settlePaid(snap, userData, job, outcome);
}

async function settlePaid(snap: ShiftSnapshot, userData: any, job: any, outcome: "win" | "partial"): Promise<ShiftSettlement> {
  const isWin = outcome === "win";
  const userId = snap.userId;

  // Streak: computed for the pay bonus either way, only saved on a win.
  const timeSinceLast = snap.startedAt - snap.lastShiftMs;
  let newStreak = userData.jobStreak;
  if (timeSinceLast > TWO_DAYS) newStreak = 1;
  else if (timeSinceLast > ONE_DAY || newStreak === 0) newStreak += 1;

  let amount = await getJobPay(job, snap.guildId);
  amount += Math.floor(amount * snap.payMult);
  const streakBonusPct = Math.min(50, (newStreak - 1) * 5);
  amount += Math.floor(amount * (streakBonusPct / 100));

  const counterfeitMult = await checkCounterfeitKit(userId);
  if (counterfeitMult > 1) amount = Math.floor(amount * counterfeitMult);
  const crownMult = await checkCrownOfGreed(userId);
  const devilReduction = await checkDevilContract(userId);
  if (crownMult !== 1) amount = Math.floor(amount * crownMult);
  if (devilReduction !== 1) amount = Math.floor(amount * devilReduction);

  // Current tier applies to this shift; the +5 granted below counts from the next.
  const rep = await getSectorReputation(userId, job.sector);
  amount = Math.floor(amount * rep.tier.payBonus);

  const notes: string[] = [];
  const oilData = await redisService.get<{ shiftsLeft: number }>(`tools_oil:${userId}`);

  const tieData = await redisService.get<{ active: boolean }>(`lucky_tie:${userId}`);
  if (tieData?.active) {
    const tieBonus = Math.floor(amount * 0.10);
    amount += tieBonus;
    notes.push(`Lucky Tie: +${fmtCurrency(tieBonus)} bonus`);
  }

  let blessingFailed = false;
  const blessingData = await redisService.get<{ active: boolean }>(`corporate_blessing:${userId}`);
  if (blessingData?.active) {
    await redisService.del(`corporate_blessing:${userId}`);
    if (Math.random() < 0.40) {
      const mult = 2 + Math.random();
      amount = Math.floor(amount * mult);
      notes.push(`Corporate Blessing: Massive payout! (${mult.toFixed(1)}x)`);
    } else {
      blessingFailed = true;
      notes.push(`Corporate Blessing: Failed — +25 stress and extra gear wear`);
    }
  }

  const overtimeData = await redisService.get<{ gearRisk: boolean }>(`overtime_active:${userId}`);

  // A partial earns half of what the same shift would have paid as a win.
  if (!isWin) amount = Math.floor(amount / 2);

  let walletFull = false;
  if (MAX_SAFE_BALANCE && userData.wallet && userData.wallet.balance + amount > MAX_SAFE_BALANCE) {
    amount = 0;
    walletFull = true;
  }

  const stress = Math.min(100, (userData.jobStress || 0) + Math.max(0, 5 - rep.tier.stressReduction) + (blessingFailed ? 25 : 0));
  await prisma.user.update({
    where: { discordId: userId },
    data: isWin
      ? {
        wallet: { update: { balance: { increment: amount } } },
        shiftsWorked: { increment: 1 },
        jobStress: stress,
        jobStreak: newStreak,
        lastShift: new Date(),
        jobFailStreak: 0,
      }
      : {
        wallet: { update: { balance: { increment: amount } } },
        jobStress: stress,
        lastShift: new Date(),
      },
  });
  void enqueueWorkReminder(userId);

  let promotion: ShiftSettlement["promotion"] = null;
  let promoLine = "";
  if (isWin) {
    let repGain = 5;
    const focus = await redisService.get<{ shiftsLeft: number; repMult: number }>(`focus_headphones:${userId}`);
    if (focus && focus.shiftsLeft > 0 && focus.repMult) {
      repGain = 5 * focus.repMult;
      const left = focus.shiftsLeft - 1;
      if (left <= 0) {
        await redisService.del(`focus_headphones:${userId}`);
      } else {
        const ttl = await redisService.getInstance().ttl(`focus_headphones:${userId}`);
        if (ttl > 0) await redisService.set(`focus_headphones:${userId}`, { ...focus, shiftsLeft: left }, ttl);
      }
      notes.push(`Focus Headphones: doubled rep gain (${left} shifts left)`);
    }
    const repResult = await addSectorReputation(userId, job.sector, repGain, "shift_success");
    notes.push(repResult.tierChanged
      ? `Reputation: **${repResult.tier.name}** tier reached! (${repResult.after} rep)`
      : `Reputation: +5 (${repResult.after} — ${repResult.tier.name})`);

    const promo = await checkPromotion({ ...userData, shiftsWorked: (userData.shiftsWorked ?? 0) + 1 }, snap.guildId);
    if (promo.eligible && promo.nextJob) {
      promotion = { jobId: promo.nextJob.id, title: promo.nextJob.title };
      promoLine = `\n\n**${Mascot.Emotes.JobPromotion} Promotion Available!**\nYou are ready for **${promo.nextJob.title}**! Click **Promote** below.`;
    } else if (promo.nextJob) {
      promoLine = `\n\nProgress to ${promo.nextJob.title}: need ${promotionGapText(promo)}`;
    }
  }

  const tax = await recordShiftOutcome({
    discordId: userId,
    jobId: snap.jobId,
    shiftType: snap.shiftType,
    success: isWin,
    earnings: amount,
    questProgress: isWin,
  });

  await wearGear(snap, rep.tier.gearWearReduction, overtimeData, blessingFailed, oilData, notes);

  let earningsText = walletFull
    ? `~~${fmtCurrency(amount)}~~ 0\n(Wallet Limit Reached)`
    : isWin
      ? `${fmtCurrency(amount)}\n(Base Pay + ${streakBonusPct}% Streak Bonus)`
      : `${fmtCurrency(amount)}\n(Half pay for a partly done shift)`;
  if (notes.length > 0) earningsText += `\n${notes.map(n => `- ${n}`).join("\n")}`;

  let body = isWin
    ? `## ${Mascot.Emotes.JobWorking} Shift Complete\nGreat work! You finished your shift as a **${job.title}**.\n\n**Earnings:** ${earningsText}\n\n**Lifetime Shifts:** ${(userData.shiftsWorked ?? 0) + 1}\n**Stress:** +5`
    : `## ${Mascot.Emotes.JobWorking} Shift Partly Done\nYou got some of the work done as a **${job.title}**.\n\n**Earnings:** ${earningsText}\n\n**Stress:** +5\nNo shift credit, streak or reputation this time.`;
  if (!walletFull) body += tax.shielded ? `\n\n**Tax:** Shielded` : `\n\n**Tax (8%):** -${fmtCurrency(tax.taxPaid)}`;
  if (isWin && newStreak > 1) body += `\n**Job Streak:** ${newStreak} Days`;
  body += promoLine;

  const fields = [
    { name: "User", value: `<@${userId}>`, inline: true },
    { name: "Earnings", value: fmtCurrency(amount), inline: true },
    { name: "Job", value: job.title, inline: true },
  ];
  if (isWin) fields.push({ name: "Streak", value: `${newStreak}`, inline: true });

  return {
    outcome,
    body,
    promotion,
    log: {
      title: isWin ? "Work Shift: Complete" : "Work Shift: Partial",
      description: isWin
        ? `**${snap.username}** finished a shift as **${job.title}**.`
        : `**${snap.username}** partly finished a shift as **${job.title}**.`,
      fields,
      color: isWin ? 0x2ECC71 : 0xF1C40F,
    },
  };
}

async function settleFail(snap: ShiftSnapshot, userData: any, job: any, failDetail?: string): Promise<ShiftSettlement> {
  await prisma.user.update({
    where: { discordId: snap.userId },
    data: { lastShift: new Date(), jobStress: Math.min(100, (userData.jobStress || 0) + 10) },
  });
  void enqueueWorkReminder(snap.userId);

  const demo = await checkDemotion(userData);
  const detail = failDetail ? `\n\n${failDetail}` : "";
  const comeBack = snap.cooldownMs > 0 ? formatDuration(snap.cooldownMs) : "a moment";
  let body = `## ${Mascot.Emotes.Fail} Shift Failed\nYou messed up the task!${detail}\n\n**Penalty:**\n- No Pay\n- **+10 Stress**\n- No lifetime shift credit\n\nCome back in **${comeBack}**.`;
  if (demo.demoted) {
    body += `\n\n**Demoted**\n**${job.title}** → **${demo.prevJob?.title ?? "previous role"}**\n${demo.msg}`;
  } else if (demo.msg) {
    body += `\n\n**Warning**\n${demo.msg}`;
  }

  await recordShiftOutcome({ discordId: snap.userId, jobId: snap.jobId, shiftType: snap.shiftType, success: false, earnings: 0 });

  return {
    outcome: "fail",
    body,
    promotion: null,
    log: {
      title: "Work Shift: Failed",
      description: `**${snap.username}** failed their shift as **${job.title}**.`,
      fields: [
        { name: "User", value: `<@${snap.userId}>`, inline: true },
        { name: "Penalty", value: "No Pay", inline: true },
        { name: "Job", value: job.title, inline: true },
      ],
      color: 0xE74C3C,
    },
  };
}

async function wearGear(
  snap: ShiftSnapshot,
  wearReduction: number,
  overtimeData: { gearRisk: boolean } | null,
  blessingFailed: boolean,
  oilData: { shiftsLeft: number } | null,
  notes: string[],
): Promise<void> {
  if (!snap.gearInvRowId || !snap.gearCatalogName) return;
  // Re-read: the row may have been sold or changed while the shift ran.
  const row = await prisma.inventory.findUnique({ where: { id: snap.gearInvRowId } });
  if (!row) return;
  const userId = snap.userId;
  const current = (row.meta as any)?.durability ?? 100;

  // Base wear 2-6, reduced by rep tier. At 5-12 a Repair Coupon cost more per
  // shift than entry jobs paid.
  let wear = Math.max(0, (2 + Math.floor(Math.random() * 5)) - wearReduction);
  if (overtimeData?.gearRisk) {
    await redisService.del(`overtime_active:${userId}`);
    wear += 15 + Math.floor(Math.random() * 16);
  }
  if (blessingFailed) wear += 20 + Math.floor(Math.random() * 16);
  if (oilData && oilData.shiftsLeft > 0) {
    wear = Math.ceil(wear / 2);
    const left = oilData.shiftsLeft - 1;
    if (left <= 0) {
      await redisService.del(`tools_oil:${userId}`);
    } else {
      const ttl = await redisService.getInstance().ttl(`tools_oil:${userId}`);
      if (ttl > 0) await redisService.set(`tools_oil:${userId}`, { shiftsLeft: left }, ttl);
    }
    notes.push(`Premium Tools Oil: reduced gear wear (${left} shifts left)`);
  }

  const warranty = await redisService.get<{ active: boolean }>(`warranty_card:${userId}`);
  if (current - wear <= 0 && warranty?.active) {
    await redisService.del(`warranty_card:${userId}`);
    notes.push(`Warranty Card protected your **${snap.gearCatalogName}** from breaking`);
    wear = 0;
  }

  if (wear > 0) {
    const next = Math.max(0, current - wear);
    await prisma.inventory.update({
      where: { id: row.id },
      data: { meta: { ...((row.meta as any) ?? {}), durability: next } },
    });
    notes.push(next <= 0
      ? `**Gear Broken:** ${snap.gearCatalogName} hit 0/100 — use a Repair Coupon before next shift`
      : `Gear Wear: ${snap.gearCatalogName} -${wear} durability (${next}/100)`);
  }
}
