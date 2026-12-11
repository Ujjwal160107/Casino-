import { Interaction, ButtonInteraction, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, ContainerBuilder, TextDisplayBuilder } from "discord.js";
import { enroll, claimScholarship, dropout } from "../services/educationService";
import { fmtCurrency } from "../utils/format";
import { Mascot, getEmoteUrl } from "../config/branding";
import prisma from "../utils/prisma";
import { logToChannel } from "../utils/discordLogger";
import { recordShiftOutcome } from "../services/shiftOutcomeService";
import { settleWorkShift, type ShiftSnapshot } from "../services/workShiftSettlement";
import { getLiveShift, settleExpiredShift, startWorkGame } from "../minigame/workHost";
import { showGame } from "../minigame/engine/runner";
import { interactionScreen } from "../minigame/engine/screens";
import { buildShiftResultContainer, logShiftSettlement } from "../commands/life/workShiftView";
import { applyRelaxOption, getRelaxSnapshot } from "../services/relaxService";
import { buildRelaxDashboard } from "../commands/life/relax";
import { redisService } from "../services/redisService";
import { getRequiredGearKey } from "../services/jobService";
import { JOB_SHOP_CATALOG } from "../utils/shopCatalog";
import { seedJobShop } from "../services/shopService";
import { getGuildPrefix } from "../utils/guildContext";
import { nextStepHint } from "../config/nextSteps";
import { enqueueWorkReminder } from "../services/cooldownReminderService";
import { globalCatalogGuildFilter } from "../utils/globalCatalog";
import { MAX_SAFE_BALANCE } from "../utils/economyConfig";
import { checkJailStatus } from "../services/jailService";
import { issueWorkEventTicket, claimWorkEventTicket } from "../services/workEventTicket";
import {
    ensureDeferredEphemeralReply,
    ensureDeferredUpdate,
    safeDeferReply,
    safeEditReply,
    safeFollowUp,
    safeReply,
    safeUpdate,
} from "../utils/interactionHelpers";
import { successContainer, errorContainer, statusContainer, plainContainer, v2Reply } from "../utils/componentsV2";
import { awaitTypedAnswer, typedAnswerRow } from "../utils/typedAnswer";

/**
 * The router blocks `work` while jailed, but the Start Shift / event buttons on
 * an old dashboard bypass it. Replies (ephemeral) and returns true if jailed.
 */
async function rejectIfJailed(interaction: ButtonInteraction): Promise<boolean> {
    const { isJailed } = await checkJailStatus(interaction.user.id);
    if (!isJailed) return false;
    await safeReply(interaction, {
        content: `${Mascot.Emotes.Lock} You cannot work while jailed. Use \`/bail\` or wait for release.`,
        flags: MessageFlags.Ephemeral,
    });
    return true;
}

function textContainer(title: string, body: string, color = 0x2ECC71) {
    return new ContainerBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`**${title}**`),
            new TextDisplayBuilder().setContent(body),
        );
}

const activeRelaxSelections = new Set<string>();

export async function handleLifeInteraction(interaction: Interaction) {
    if (interaction.isButton()) {
        await handleButton(interaction);
    }
}

async function handleButton(interaction: ButtonInteraction) {
    const { customId, user, guild } = interaction;
    if (!guild) return;

    if (customId.startsWith("enroll_confirm_")) {
        const parts = customId.split("_");
        // format: enroll_confirm_degreeId_userId
        // parts: ['enroll', 'confirm', degreeId, userId]

        // Backwards compatibility handling or robust parsing
        const degreeId = parts[2];
        const targetUserId = parts[3];
        const paymentMethod = parts[4] === "card" ? "card" : "wallet";

        if (targetUserId && targetUserId !== user.id) {
            await safeReply(interaction, {
                content: `${Mascot.Emotes.Fail} This interaction is not for you.`,
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        if (!await ensureDeferredEphemeralReply(interaction)) return;

        try {
            const result = await enroll(user.id, guild.id, degreeId, paymentMethod);

            const container = plainContainer(
                `## ${Mascot.Emotes.Accept} Enrollment Successful\n` +
                `You have successfully enrolled in **${result.degree.name}**!\n\n` +
                `**Tuition Paid:** ${fmtCurrency(result.degree.tuitionPerSem)}\n` +
                `**Payment Method:** ${paymentMethod === "card" ? "Fortuna Card" : "Wallet"}`
            );

            await safeEditReply(interaction, v2Reply(container));

        } catch (err: any) {
            await safeEditReply(interaction, { content: `${Mascot.Emotes.Fail} **Enrollment Failed**: ${err.message}` });
        }
    }
    else if (customId.startsWith("relax:")) {
        const [, ownerId, optionId] = customId.split(":");
        if (ownerId !== user.id) {
            return safeReply(interaction, {
                components: [textContainer("Relax Session", "This relax dashboard belongs to someone else.", 0xE74C3C)],
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            });
        }

        if (!await ensureDeferredUpdate(interaction)) return;

        const lockKey = `${user.id}:${optionId}`;
        if (activeRelaxSelections.has(lockKey)) {
            return safeEditReply(interaction, {
                components: [textContainer("Relax In Progress", "Your relax activity is already being processed.", 0xF1C40F)],
                flags: MessageFlags.IsComponentsV2,
            });
        }

        try {
            activeRelaxSelections.add(lockKey);
            const result = await applyRelaxOption(user.id, user.username, optionId);
            const prefix = await getGuildPrefix(guild.id);
            const dashboard = await buildRelaxDashboard(user.id, guild.id, user.username);

            dashboard.container.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `**${Mascot.Emotes.Accept} ${result.option.name} complete.**\n` +
                    `Paid ${fmtCurrency(result.cost)}.\n` +
                    `Wallet: ${fmtCurrency(result.previousWalletBalance)} -> ${fmtCurrency(result.walletBalance)}\n` +
                    `Job Stress: ${result.previousJobStress}/100 -> ${result.jobStress}/100\n` +
                    `Education Stress: ${result.previousEducationStress === null ? "Not enrolled" : `${result.previousEducationStress}/100 -> ${result.educationStress}/100`}`,
                ),
            );

            await safeEditReply(interaction, {
                components: [dashboard.container],
                flags: MessageFlags.IsComponentsV2,
            });
        } catch (err: any) {
            const snapshot = await getRelaxSnapshot(user.id, user.username);
            await safeEditReply(interaction, {
                components: [
                    textContainer(
                        "Relax Failed",
                        `${Mascot.Emotes.Fail} ${err.message}\n\nWallet: ${fmtCurrency(snapshot.walletBalance)}\nJob Stress: ${snapshot.jobStress}/100\nEducation Stress: ${snapshot.hasEducation ? `${snapshot.educationStress}/100` : "Not enrolled"}`,
                        0xE74C3C,
                    ),
                ],
                flags: MessageFlags.IsComponentsV2,
            });
        } finally {
            activeRelaxSelections.delete(lockKey);
        }
    }
    else if (customId.startsWith("claim_scholarship_")) {
        const milestone = parseInt(customId.replace("claim_scholarship_", ""));

        if (!await ensureDeferredEphemeralReply(interaction)) return;

        try {
            const amount = await claimScholarship(user.id, guild.id, milestone);

            const container = plainContainer(
                `## ${Mascot.Emotes.MoneyBag} Scholarship Claimed!\n` +
                `You claimed **${fmtCurrency(amount)}** for reaching **${milestone}% Education XP**!`
            );

            await safeEditReply(interaction, v2Reply(container));
        } catch (err: any) {
            await safeEditReply(interaction, { content: `${Mascot.Emotes.Fail} **Claim Failed**: ${err.message}` });
        }
    }
    else if (customId.startsWith("edu_stress_") || customId.startsWith("stress_") || customId.startsWith("confirm_edu_stress_") || customId.startsWith("confirm_stress_")) {
        const activity = customId.split("_").pop() || "gym";
        const optionByLegacyActivity: Record<string, string> = {
            sports: "quick_break",
            gym: "gym_session",
            meditation: "meditation_retreat",
        };
        const optionId = optionByLegacyActivity[activity] ?? "gym_session";

        if (!await ensureDeferredUpdate(interaction)) {
            if (!await ensureDeferredEphemeralReply(interaction)) return;
        }

        try {
            await applyRelaxOption(user.id, user.username, optionId);
            const dashboard = await buildRelaxDashboard(user.id, guild.id, user.username);
            await safeEditReply(interaction, {
                components: [dashboard.container],
                flags: MessageFlags.IsComponentsV2,
            });
        } catch (err: any) {
            await safeEditReply(interaction, {
                components: [textContainer("Relax Failed", `${Mascot.Emotes.Fail} ${err.message}`, 0xE74C3C)],
                flags: MessageFlags.IsComponentsV2,
            });
        }
    }
    else if (customId === "cancel_stress") {
        await safeUpdate(interaction, { content: `${Mascot.Emotes.Decline} Activity cancelled.`, components: [] });
    }
    else if (customId.startsWith("dropout_confirm") || customId.startsWith("dropout_cancel")) {
        // The prompt is public and dropout acts on the CLICKER's degree, so the
        // button must carry its owner: otherwise anyone clicking someone else's
        // prompt dropped out of their own program. Legacy owner-less buttons
        // are treated as expired.
        const [action, ownerId] = customId.split(":");
        if (ownerId !== user.id) {
            return safeReply(interaction, {
                content: ownerId
                    ? `${Mascot.Emotes.Fail} This dropout prompt is not for you.`
                    : `${Mascot.Emotes.Fail} This dropout prompt expired. Run dropout again.`,
                flags: MessageFlags.Ephemeral,
            });
        }
        if (action === "dropout_cancel") {
            return safeUpdate(interaction, v2Reply(plainContainer(`${Mascot.Emotes.Decline} Dropout cancelled. Phew!`)));
        }

        if (!await ensureDeferredUpdate(interaction)) return;
        try {
            const res = await dropout(user.id, guild.id);
            const prefix = await getGuildPrefix(guild.id);

            const container = statusContainer(
                "error",
                `${Mascot.Emotes.Shocked} Dropped Out`,
                `You have dropped out of **${res.degreeName}**.\n\nYour tuition fees are non-refundable. You are now free to enroll in another program.`,
                { thumbnailUrl: getEmoteUrl(Mascot.Emotes.Shocked) ?? undefined, hint: nextStepHint("dropout", prefix) },
            );

            await safeEditReply(interaction, v2Reply(container));

        } catch (err: any) {
            await safeEditReply(interaction, v2Reply(errorContainer("Dropout Failed", err.message)));
        }
    }
    // JOB HANDLERS
    else if (customId === "work_resign") {
        if (!await ensureDeferredEphemeralReply(interaction)) return;

        const shockedUrl = getEmoteUrl(Mascot.Emotes.Shocked);
        const container = statusContainer(
            "error",
            `${Mascot.Emotes.Alert} Confirm Resignation`,
            "Are you sure you want to resign from your job?\n\n**You will lose:**\n- Your current job title\n- Current shift streak\n\nYour **lifetime shift count is preserved** and still counts toward future job requirements.\n\nThis action cannot be undone.",
            { thumbnailUrl: shockedUrl ?? undefined },
        );

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("work_resign_confirm").setLabel("Confirm Resignation").setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId("work_resign_cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
        );

        container.addActionRowComponents(row);

        await safeEditReply(interaction, v2Reply(container));
    }
    else if (customId.startsWith("work_promote_")) {
        if (!await ensureDeferredEphemeralReply(interaction)) return;

        const requestedNextJobId = customId.replace("work_promote_", "");
        const freshUser = await prisma.user.findUnique({ where: { discordId: user.id } });
        if (!freshUser || !freshUser.jobId) {
            return safeEditReply(interaction, { content: "You don't have a job to promote from." });
        }

        const { checkPromotion: _checkPromo, getJob: _getJob, promotionGapText: _gapText } = require("../services/jobService");
        const promoCheck = await _checkPromo(freshUser, guild.id);

        if (!promoCheck.eligible || !promoCheck.nextJob) {
            return safeEditReply(interaction, { content: `You need **${_gapText(promoCheck)}** before you can be promoted.` });
        }

        if (promoCheck.nextJob.id !== requestedNextJobId) {
            return safeEditReply(interaction, { content: "This promotion button is outdated. Run `!work` again." });
        }

        const prevJob = _getJob(freshUser.jobId);
        const nextJob = promoCheck.nextJob;

        await prisma.user.update({
            where: { discordId: user.id },
            data: {
                jobId: nextJob.id,
                jobFailStreak: 0,
                // keep shiftsWorked, jobStress
            }
        });

                
        const promoContainer = plainContainer(
            `## ${Mascot.Emotes.JobPromotion} Promoted!\n` +
            `**${prevJob?.title ?? "Previous Role"}** → **${nextJob.title}**\n\n` +
            `**New Pay:** ${fmtCurrency(nextJob.pay)}/shift\n` +
            `**Sector:** ${nextJob.sector.charAt(0).toUpperCase() + nextJob.sector.slice(1)}\n` +
            `**Level:** ${nextJob.level}\n\n` +
            `Use !work to start your next shift in your new role.`
        );

        logToChannel(interaction.client, {
            guild,
            type: "ECONOMY",
            title: "Job Promotion",
            description: `**${user.username}** promoted from **${prevJob?.title}** to **${nextJob.title}**`,
            color: 0xF1C40F,
            thumbnail: user.displayAvatarURL(),
        }).catch(() => {});

        return safeEditReply(interaction, v2Reply(promoContainer));
    }
    else if (customId === "work_resign_confirm") {
        if (!await ensureDeferredUpdate(interaction)) return;
        try {
            // lastShift is kept: clearing it let resign -> re-apply skip the
            // shift cooldown and work again immediately.
            await prisma.user.update({
                where: { discordId: user.id },
                data: { jobId: null }
            });

            const container = plainContainer(
                `## ${Mascot.Emotes.Shocked} Resignation Processed\n` +
                "**You have resigned.**\n\nYou are now unemployed. Your lifetime shift count is preserved — it still counts toward future job requirements."
            );

            await safeEditReply(interaction, v2Reply(container));

            // Log resignation
            logToChannel(interaction.client, {
                guild: guild,
                type: "ECONOMY",
                title: "Job Resignation",
                description: `**${user.username}** has resigned from their job.`,
                fields: [
                    { name: "User", value: `<@${user.id}>`, inline: true }
                ],
                thumbnail: user.displayAvatarURL(),
                color: 0xE74C3C
            });
        } catch (e: any) {
            await safeEditReply(interaction, v2Reply(errorContainer("Error", e.message)));
        }
    }
    else if (customId === "work_resign_cancel") {
        await safeUpdate(interaction, v2Reply(plainContainer(`${Mascot.Emotes.Success} Cancelled resignation. Get back to work!`)));
    }
    else if (customId.startsWith("work_evt:") || customId.startsWith("work_event_choice_")) {
        if (await rejectIfJailed(interaction)) return;
        // work_evt:<ownerId>:<ticket>:<choiceIdx>. The event is paid only to the
        // player it was shown to, once, through the ticket issued with it.
        // Legacy work_event_choice_<eventId>_<idx> buttons carry neither, so
        // they are expired.
        const [, ownerId, ticket, rawChoiceIdx] = customId.split(":");
        if (customId.startsWith("work_event_choice_") || !ownerId || !ticket) {
            return safeReply(interaction, { content: `${Mascot.Emotes.Fail} This work event expired.`, flags: MessageFlags.Ephemeral });
        }
        if (ownerId !== user.id) {
            return safeReply(interaction, { content: `${Mascot.Emotes.Fail} This is someone else's shift.`, flags: MessageFlags.Ephemeral });
        }

        const targetEventId = await claimWorkEventTicket(user.id, ticket);
        const { WORK_EVENTS } = require("../services/jobService");
        const event = targetEventId ? WORK_EVENTS.find((e: any) => e.id === targetEventId) : null;
        const choice = event?.choices[parseInt(rawChoiceIdx)];

        if (!event || !choice) {
            return safeUpdate(interaction, v2Reply(plainContainer("Event expired or already resolved.")));
        }

        // Lucky Tie: +10% success chance on event choices
        const tieData = await redisService.get<{ active: boolean }>(`lucky_tie:${user.id}`);
        const tieBoost = tieData?.active ? 10 : 0;
        let success = Math.random() * 100 < (choice.successChance + tieBoost);

        if (!await ensureDeferredUpdate(interaction)) return;

        const prefix = await getGuildPrefix(guild.id);
        const userData = await prisma.user.findUnique({
            where: { discordId: user.id },
            include: { wallet: true }
        });

        if (!userData || !userData.jobId) return;

        const { getJob, getJobPay, checkPromotion, checkDemotion, promotionGapText } = require("../services/jobService");
        const job = getJob(userData.jobId);
        const basePay = await getJobPay(job, guild.id);

        // Emergency Pager: convert critical failure to partial success
        let pagerSaved = false;
        if (!success && choice.critical) {
            const pagerData = await redisService.get<{ active: boolean }>(`emergency_pager:${user.id}`);
            if (pagerData?.active) {
                await redisService.del(`emergency_pager:${user.id}`);
                pagerSaved = true;
            }
        }

        let msg = success ? choice.successMsg : choice.failMsg;
        if (pagerSaved) msg = `Emergency Pager activated! Disaster averted.\n${msg}`;

        // Outcome
        const { money = 0, stress = 0 } = choice.outcome;

        // Apply Outcome
        let earnings = 0;
        let stressGain = 0;

        const eventNotes: string[] = [];
        if (tieBoost > 0) eventNotes.push("Lucky Tie: +10% success boost");
        if (pagerSaved) eventNotes.push("Emergency Pager: saved from critical failure");

        const overtimeEventData = await redisService.get<{ gearRisk: boolean }>(`overtime_active:${user.id}`);
        if (overtimeEventData?.gearRisk) {
            await redisService.del(`overtime_active:${user.id}`);
            eventNotes.push("Overtime Contract: high-pressure event triggered extra gear risk");
        }

        // Fetch current sector rep BEFORE applying bonuses (current tier applies to this event)
        const { getSectorReputation: _getEventRep, addSectorReputation: _addEventRep } = require("../services/jobReputationService");
        const eventRepData = await _getEventRep(userData.discordId, job.sector);

        if (success) {
            earnings = Math.floor(basePay * (money || 0));
            earnings = Math.floor(earnings * eventRepData.tier.payBonus); // Apply rep pay bonus
            if (MAX_SAFE_BALANCE && userData.wallet && userData.wallet.balance + earnings > MAX_SAFE_BALANCE) {
                earnings = 0;
                eventNotes.push("Wallet Limit Reached! Earned 0 coins.");
            }

            stressGain = pagerSaved ? 2 : (stress || 0);
        } else {
            earnings = 0;
            stressGain = pagerSaved ? 2 : ((stress || 10) + 15);
            if (pagerSaved) eventNotes.push("Critical failure softened: no pay, +2 Stress");
            else eventNotes.push(`Penalty: No Pay, +${stressGain} Stress`);
        }

        // Gear damage on event failure (3-8 base wear) and overtime-risk events.
        const { getRequiredGearKey: getGearKeyForEvent } = require("../services/jobService");
        const eventGearKey = getGearKeyForEvent(job.sector);
        if (eventGearKey && ((!success && !pagerSaved) || overtimeEventData?.gearRisk)) {
            const { JOB_SHOP_CATALOG: JOB_CAT } = require("../utils/shopCatalog");
            const { seedJobShop: seedJob } = require("../services/shopService");
            await seedJob(guild.id);
            const gearItem = JOB_CAT.find((i: any) => i.key === eventGearKey);
            if (gearItem) {
                const gearInDb = await prisma.shopItem.findFirst({
                    where: globalCatalogGuildFilter({
                        name: { equals: gearItem.name, mode: "insensitive" },
                    }),
                });
                const invRow = gearInDb ? await prisma.inventory.findUnique({ where: { userId_shopItemId: { userId: userData.discordId, shopItemId: gearInDb.id } } }) : null;
                if (invRow) {
                    let wear = !success && !pagerSaved ? 3 + Math.floor(Math.random() * 6) : 0;
                    if (overtimeEventData?.gearRisk) wear += 15 + Math.floor(Math.random() * 16);
                    const oilData = await redisService.get<{ shiftsLeft: number }>(`tools_oil:${user.id}`);
                    if (oilData && oilData.shiftsLeft > 0 && wear > 0) {
                        wear = Math.ceil(wear / 2);
                        const oilRemaining = oilData.shiftsLeft - 1;
                        if (oilRemaining <= 0) {
                            await redisService.del(`tools_oil:${user.id}`);
                        } else {
                            const oilTtl = await redisService.getInstance().ttl(`tools_oil:${user.id}`);
                            if (oilTtl > 0) await redisService.set(`tools_oil:${user.id}`, { shiftsLeft: oilRemaining }, oilTtl);
                        }
                        eventNotes.push(`Premium Tools Oil: reduced gear wear (${oilRemaining} shifts left)`);
                    }
                    const currentDurability = (invRow.meta as any)?.durability ?? 100;
                    const newDurability = Math.max(0, currentDurability - wear);
                    const warrantyData = await redisService.get<{ active: boolean }>(`warranty_card:${user.id}`);
                    if (newDurability <= 0 && warrantyData?.active) {
                        await redisService.del(`warranty_card:${user.id}`);
                        eventNotes.push(`Warranty Card protected your **${gearItem.name}**`);
                    } else if (wear > 0) {
                        await prisma.inventory.update({ where: { id: invRow.id }, data: { meta: { ...((invRow.meta as any) ?? {}), durability: newDurability } } });
                        if (newDurability <= 0) eventNotes.push(`**Gear Broken:** ${gearItem.name} — use Repair Coupon`);
                        else eventNotes.push(`Gear Wear: ${gearItem.name} -${wear} (${newDurability}/100)`);
                    }
                }
            }
        }

        // Apply to DB — lifetime shift counter only moves on success/pager save
        await prisma.user.update({
            where: { discordId: userData.discordId },
            data: {
                wallet: { update: { balance: { increment: earnings } } },
                jobStress: Math.min(100, (userData.jobStress || 0) + stressGain), // Cap at 100
                shiftsWorked: success || pagerSaved ? { increment: 1 } : undefined,
                lastShift: new Date(),
                jobFailStreak: success || pagerSaved ? 0 : undefined // Reset fail streak on success or pager save
            }
        });
        void enqueueWorkReminder(userData.discordId);
        const eventTax = await recordShiftOutcome({
            discordId: userData.discordId,
            jobId: userData.jobId,
            shiftType: "event",
            success: success || pagerSaved,
            earnings,
        });

        // Grant reputation AFTER DB write — only on success/pager
        if (success || pagerSaved) {
            // Focus Headphones: doubles rep gain for the next 3 successful shifts
            let eventRepGain = 8;
            const focusEventData = await redisService.get<{ shiftsLeft: number; repMult: number }>(`focus_headphones:${user.id}`);
            if (focusEventData && focusEventData.shiftsLeft > 0 && focusEventData.repMult) {
                eventRepGain = 8 * focusEventData.repMult;
                const focusRemaining = focusEventData.shiftsLeft - 1;
                if (focusRemaining <= 0) {
                    await redisService.del(`focus_headphones:${user.id}`);
                } else {
                    const focusTtl = await redisService.getInstance().ttl(`focus_headphones:${user.id}`);
                    if (focusTtl > 0) await redisService.set(`focus_headphones:${user.id}`, { ...focusEventData, shiftsLeft: focusRemaining }, focusTtl);
                }
                eventNotes.push(`Focus Headphones: doubled rep gain (${focusRemaining} shifts left)`);
            }
            const eventRepResult = await _addEventRep(userData.discordId, job.sector, eventRepGain, "event_success");
            if (eventRepResult.tierChanged) {
                eventNotes.push(`Reputation: **${eventRepResult.tier.name}** tier reached! (${eventRepResult.after} rep)`);
            } else {
                eventNotes.push(`Reputation: +8 (${eventRepResult.after} — ${eventRepResult.tier.name})`);
            }
        }

        if (eventNotes.length > 0) {
            msg += `\n${eventNotes.map(n => `- ${n}`).join("\n")}`;
        }

        // Promotion/Demotion Checks
        let footerText = "";

        // Promotion
        if (success || pagerSaved) {
            const promoCheck = await checkPromotion({ ...userData, shiftsWorked: (userData.shiftsWorked ?? 0) + 1 }, guild.id);
            if (promoCheck.eligible && promoCheck.nextJob) {
                // Determine if we show celebration or just footer
                // Let's just note it for now, implementation plan says Celebration later
                footerText = `Promotion Available: ${promoCheck.nextJob.title}`;
            } else if (promoCheck.nextJob) {
                footerText = `Next Job: ${promoCheck.nextJob.title} (needs ${promotionGapText(promoCheck)})`;
            }
        }

        // Demotion (check on failure — uses 3-strike system)
        let eventDemoField: { name: string; value: string } | null = null;
        if (!success && !pagerSaved) {
            const prevJobTitle = getJob ? getJob(userData.jobId)?.title ?? "Previous Role" : "Previous Role";
            const demoCheck = await checkDemotion(userData);
            if (demoCheck.demoted) {
                eventDemoField = {
                    name: "Demoted",
                    value: `**${prevJobTitle}** → **${demoCheck.prevJob?.title ?? "previous role"}**\n${demoCheck.msg}`,
                };
            } else if (demoCheck.msg) {
                eventDemoField = { name: "Warning", value: demoCheck.msg };
            }
        }

        const resTitle = success ? `${Mascot.Emotes.Success} Event Resolved` : pagerSaved ? `${Mascot.Emotes.Alert} Event Saved` : `${Mascot.Emotes.Fail} Event Failed`;
        let resBody = `## ${resTitle}\n` +
            `**${choice.label}**\n${msg}\n\n**Result:**\n${Mascot.Emotes.MoneyBag} ${fmtCurrency(earnings)}\n${Mascot.Emotes.Alert} +${stressGain} Stress`;
        if (earnings > 0) {
            resBody += eventTax.shielded ? `\n**Tax:** Shielded` : `\n**Tax (8%):** -${fmtCurrency(eventTax.taxPaid)}`;
        }

        const eventRows: ActionRowBuilder<ButtonBuilder>[] = [];

        if (success || pagerSaved) {
            // Re-check promotion to get the object
            const promoCheck = await checkPromotion({ ...userData, shiftsWorked: (userData.shiftsWorked ?? 0) + 1 }, guild.id);
            if (promoCheck.eligible && promoCheck.nextJob) {
                resBody += `\n\n**${Mascot.Emotes.JobPromotion} Promotion Available!**\nYou are ready for **${promoCheck.nextJob.title}**! Use \`!work\` and click **Promote**.`;

                eventRows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`work_promote_${promoCheck.nextJob.id}`)
                        .setLabel(`Promote → ${promoCheck.nextJob.title}`)
                        .setStyle(ButtonStyle.Primary)
                        .setEmoji(Mascot.Emotes.JobPromotion)
                ));
            } else if (promoCheck.nextJob) {
                resBody += `\n\nProgress to ${promoCheck.nextJob.title}: need ${promotionGapText(promoCheck)}`;
            }
        } else if (footerText) {
            resBody += `\n\n${footerText}`;
        }

        if (eventDemoField) resBody += `\n\n**${eventDemoField.name}**\n${eventDemoField.value}`;

        const resContainer = plainContainer(resBody);
        for (const r of eventRows) resContainer.addActionRowComponents(r);

        await safeEditReply(interaction, v2Reply(resContainer));

        // Log it
        logToChannel(interaction.client, {
            guild: guild,
            type: "ECONOMY",
            title: success ? "Work Event: Success" : "Work Event: Failed",
            description: `**${user.username}** encountered: ${event.title}`,
            fields: [
                { name: "Choice", value: choice.label, inline: true },
                { name: "Earnings", value: fmtCurrency(earnings), inline: true }
            ],
            thumbnail: user.displayAvatarURL(),
            color: success ? 0x2ECC71 : 0xE74C3C
        });

    }


    // Removed Job Actions as per user request


    else if (customId.startsWith("promote_confirm_")) {
        if (!await ensureDeferredEphemeralReply(interaction)) return;

        try {
            const nextJobId = customId.replace("promote_confirm_", "");
            // Import Job Service Safely
            let jobService;
            try {
                jobService = require("../services/jobService");
            } catch (err) {
                console.error("Failed to require jobService:", err);
                return safeEditReply(interaction, { content: "System Error: Job Service unavailable." });
            }

            const { getJob, getJobAction } = jobService;
            const nextJob = getJob(nextJobId);

            if (!nextJob) {
                return safeEditReply(interaction, { content: `Error: Job definition for '${nextJobId}' not found.` });
            }

            // Fetch config if not already available in this scope
                        const prefix = await getGuildPrefix(guild.id);
            

            // DO NOT AUTO PROMOTE. Tell user to apply.
            const container = successContainer(
                `Promotion Eligibility Confirmed!`,
                `You have met the requirements for **${nextJob.title}**!\n\n` +
                `**Next Step:** To officially secure this position, you must pass the application process.\n\nType the following command:\n` +
                `**Command:** \`${prefix}apply ${nextJob.id}\``
            );

            await safeEditReply(interaction, v2Reply(container));

        } catch (err: any) {
            console.error("Promotion Error:", err);
            await safeEditReply(interaction, { content: `Error: ${err.message}` });
        }
    }
    else if (customId === "work_shift") {
        if (await rejectIfJailed(interaction)) return;

        // Defer immediately to prevent timeout (Unknown Interaction)
        // We use ephemeral: false because the game is intended to be public.
        // This means validation errors will also be public, which is a necessary trade-off to prevent crashes.
        if (!await safeDeferReply(interaction)) return;

        // Import here to avoid circular dependencies if any
        const { getJob, getWorkEvent } = require("../services/jobService");
        const { getWorkGameForUser } = require("../services/minigameService");
        const { getRecentIds, recordRecentId } = require("../services/jobAntiRepeat");

        const userData = await prisma.user.findUnique({
            where: { discordId: user.id },
            include: { wallet: true }
        });
        if (!userData || !userData.jobId) {
            await interaction.deleteReply().catch(() => { });
            return safeFollowUp(interaction, { content: "You don't have a job!", flags: MessageFlags.Ephemeral });
        }

        const job = getJob(userData.jobId);
        if (!job) {
            await interaction.deleteReply().catch(() => { });
            return safeFollowUp(interaction, { content: "Invalid job.", flags: MessageFlags.Ephemeral });
        }

        // A shift game is already running: settle it as failed if the player
        // walked away past its time limit, otherwise put it back on screen.
        const shiftScreen = interactionScreen(interaction);
        const abandonedCard = await settleExpiredShift(user.id, shiftScreen);
        if (abandonedCard) {
            await safeFollowUp(interaction, abandonedCard as never);
        } else {
            const liveShift = await getLiveShift(user.id);
            if (liveShift) return showGame(liveShift, shiftScreen);
        }

        // Gear check — required equipment must be owned and not broken before shift proceeds
        const gearKey = getRequiredGearKey(job.sector);
        let gearInvRow: { id: string; amount: number; meta: any } | null = null;
        let gearCatalogName = "";
        if (gearKey) {
            await seedJobShop(guild.id);
            const gearCatalogItem = JOB_SHOP_CATALOG.find(i => i.key === gearKey);
            if (gearCatalogItem) {
                gearCatalogName = gearCatalogItem.name;
                const gearInDb = await prisma.shopItem.findFirst({
                    where: globalCatalogGuildFilter({
                        name: { equals: gearCatalogItem.name, mode: "insensitive" },
                    }),
                });
                const invRow = gearInDb
                    ? await prisma.inventory.findUnique({
                        where: { userId_shopItemId: { userId: userData.discordId, shopItemId: gearInDb.id } }
                    })
                    : null;
                if (!invRow || invRow.amount < 1) {
                    const sectorDisplay = job.sector.charAt(0).toUpperCase() + job.sector.slice(1);
                    await interaction.deleteReply().catch(() => { });
                    return safeFollowUp(interaction, {
                        content: `You need a **${gearCatalogItem.name}** to work ${sectorDisplay} jobs. Buy it from the Job Store (\`!shop job\`).`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
                const durability = (invRow.meta as any)?.durability ?? 100;
                if (durability <= 0) {
                    await interaction.deleteReply().catch(() => { });
                    return safeFollowUp(interaction, {
                        content: `Your **${gearCatalogItem.name}** is broken (0/100). Use a **Repair Coupon** before working.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
                gearInvRow = { id: invRow.id, amount: invRow.amount, meta: invRow.meta };
            }
        }

        // Cooldown check
        const prefix = await getGuildPrefix(guild.id);

        // Check Wallet Limit Check BEFORE shift starts
        if (MAX_SAFE_BALANCE && userData.wallet && userData.wallet.balance >= MAX_SAFE_BALANCE) {
            await interaction.deleteReply().catch(() => { });
            return safeFollowUp(interaction, { content: `${Mascot.Emotes.Fail} Your wallet is full! Deposit money to the bank before working.`, flags: MessageFlags.Ephemeral });
        }

        const cooldownSeconds = 3600;

        // Check Active Effects (Permanent Buffs)
        const activeEffects = await prisma.activeEffect.findMany({
            where: {
                userId: userData.discordId,
                effectType: { in: ["COOLDOWN_REDUCTION", "PAY_MULTIPLIER"] },
                OR: [
                    { expiresAt: { gt: new Date() } },
                    { expiresAt: null }
                ]
            }
        });

        let cooldownRed = 0;
        let payMult = 0;

        for (const eff of activeEffects) {
            if (eff.effectType === "COOLDOWN_REDUCTION") cooldownRed += (eff.value || 0);
            if (eff.effectType === "PAY_MULTIPLIER") payMult += (eff.value || 0);
        }

        const lastShift = userData.lastShift ? new Date(userData.lastShift).getTime() : 0;
        const now = Date.now();

        // Apply Reductions
        const finalCooldown = Math.max(0, cooldownSeconds - cooldownRed);
        const cooldownMs = finalCooldown * 1000;

        const { isTester: _isTesterWork } = require("../utils/developerAccess");
        if (now - lastShift < cooldownMs && !_isTesterWork(user.id, interaction.member)) {
            const canWorkAt = Math.floor((lastShift + cooldownMs) / 1000);
            await interaction.deleteReply().catch(() => { });
            return safeFollowUp(interaction, { content: `${Mascot.Emotes.Angry} You are tired! You can work again <t:${canWorkAt}:R>.`, flags: MessageFlags.Ephemeral });
        }

        // Active-shift lock: reserve atomically so spamming "Start Shift" cannot run
        // parallel shifts. TTL (300s) is far under the 1h lastShift gate, so it auto-
        // expires and never blocks a legitimate next shift. Testers bypass.
        const { cooldownClaim } = require("../anticheat/claim");
        if (!_isTesterWork(user.id, interaction.member)) {
            const shiftLock = await cooldownClaim("work_active", user.id, 300);
            if (!shiftLock.ok) {
                await interaction.deleteReply().catch(() => { });
                return safeFollowUp(interaction, { content: `${Mascot.Emotes.Angry} You're already on a shift — finish it first!`, flags: MessageFlags.Ephemeral });
            }
        }

        // --- STRESS CHECK ---
        const isBurnoutImmune = userData.jobId === "med_chief";
        if (userData.jobStress > 80 && !isBurnoutImmune) {
            // High stress! Risk of burnout.
            if (Math.random() < 0.5) {
                // BURNOUT!
                await prisma.user.update({
                    where: { discordId: userData.discordId },
                    data: {
                        lastShift: new Date(),
                        jobStress: Math.min(100, (userData.jobStress || 0) + 5) // Even more stress, capped at 100
                    }
                });
                void enqueueWorkReminder(userData.discordId);

                

                const burnoutContainer = errorContainer(
                    `${Mascot.Emotes.Alert} BURNOUT!`,
                    `You are too stressed to work well! You collapsed from exhaustion.\n\n**Stress Level:** ${userData.jobStress}/100\n\nUse \`${prefix}relax\` to recover before working again.`,
                );

                await interaction.deleteReply().catch(() => { });
                return safeFollowUp(interaction, v2Reply(burnoutContainer, undefined, MessageFlags.Ephemeral));
            }
        }

        // --- WORK EVENT CHECK ---
        // Overtime Contract increases event chance to 60%
        const overtimeFlagData = await redisService.get<{ gearRisk: boolean }>(`overtime_active:${user.id}`);
        const { getSectorReputation: _getRepForEvent } = require("../services/jobReputationService");
        const _repForEvent = await _getRepForEvent(user.id, job.sector);
        const eventChance = (overtimeFlagData?.gearRisk ? 0.60 : 0.30) + _repForEvent.tier.eventChanceBonus;

        const recentEventIds = await getRecentIds(user.id, "event");
        if (Math.random() < eventChance) {
            const event = getWorkEvent(job.sector, recentEventIds);
            if (event) {
                const evContainer = statusContainer(
                    "info",
                    event.title,
                    `${event.description}\n\nChoose wisely...`,
                );

                // The event IS this shift: start the cooldown now and hand out a
                // one-time ticket the owner's choice must consume to get paid.
                const ticket = await issueWorkEventTicket(user.id, event.id);
                await prisma.user.update({ where: { discordId: user.id }, data: { lastShift: new Date() } });

                const rows = event.choices.map((c: any, idx: number) =>
                    new ButtonBuilder().setCustomId(`work_evt:${user.id}:${ticket}:${idx}`).setLabel(c.label).setStyle(
                        c.style === 'success' ? ButtonStyle.Success :
                            c.style === 'danger' ? ButtonStyle.Danger :
                                c.style === 'primary' ? ButtonStyle.Primary : ButtonStyle.Secondary
                    )
                );

                const row = new ActionRowBuilder<ButtonBuilder>().addComponents(rows);
                evContainer.addActionRowComponents(row);

                await recordRecentId(user.id, "event", event.id);
                return safeEditReply(interaction, v2Reply(evContainer));
            }
        }

        const shiftSnapshot: ShiftSnapshot = {
            userId: user.id,
            username: user.username,
            avatarUrl: user.displayAvatarURL(),
            guildId: guild.id,
            jobId: userData.jobId,
            payMult,
            gearInvRowId: gearInvRow?.id ?? null,
            gearCatalogName,
            lastShiftMs: lastShift,
            cooldownMs,
            startedAt: now,
            shiftType: "typing",
        };

        // A visual game when one is available to this player; the shift's
        // cooldown starts now so walking away still costs the shift.
        const shiftRun = await startWorkGame(shiftSnapshot, job.sector, _isTesterWork(user.id, interaction.member));
        if (shiftRun === "running") {
            await interaction.deleteReply().catch(() => { });
            return safeFollowUp(interaction, { content: `${Mascot.Emotes.Angry} You're already on a shift — finish it first!`, flags: MessageFlags.Ephemeral });
        }
        if (shiftRun) {
            await prisma.user.update({ where: { discordId: user.id }, data: { lastShift: new Date() } });
            return showGame(shiftRun, shiftScreen);
        }

        const game = await getWorkGameForUser(job.sector, user.id);

        // --- PREVIEW LOGIC ---
        let reply: any;
        let isWin = false;

        const buildQuestionContainer = () => plainContainer(
            `## ${game.title}\n${game.description}\n\nYou have **${game.time}** seconds!`
        );

        if (game.previewTime && game.previewTime > 0) {
            // Show Preview
            const previewContainer = plainContainer(
                `## ${game.title}\n${game.previewText || game.description}\n\nMemorize this for ${game.previewTime} seconds!`
            );

            reply = await safeEditReply(interaction, v2Reply(previewContainer));

            // Wait
            await new Promise(resolve => setTimeout(resolve, game.previewTime! * 1000));

            // Update to Question
            await safeEditReply(interaction, v2Reply(buildQuestionContainer()));
        }

        // --- BUTTON GAME ---
        if (game.type === "button") {
            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                game.options!.map((opt: string, i: number) =>
                    new ButtonBuilder()
                        .setCustomId(`work_game_${i}_${opt}`)
                        .setLabel(opt)
                        .setStyle(ButtonStyle.Primary)
                )
            );

            // Since we already deferred, we always use editReply
            // If reply was set by preview logic, we edit.
            // If not set, we still edit the deferred message.
            const questionContainer = buildQuestionContainer().addActionRowComponents(row);
            await safeEditReply(interaction, v2Reply(questionContainer));

            try {
                reply = await interaction.fetchReply();

                const i = await reply.awaitMessageComponent({
                    componentType: ComponentType.Button,
                    time: game.time * 1000,
                    filter: (i: any) => i.user.id === user.id
                });

                const selected = i.customId.split('_').slice(3).join('_'); // work_game_0_Answer -> Answer
                isWin = selected === game.answer;
                await i.deferUpdate(); // Acknowledge button
            } catch (e) {
                isWin = false; // Timeout
            }
        }
        // --- TYPING GAME ---
        else {
            await safeEditReply(interaction, v2Reply(buildQuestionContainer().addActionRowComponents(typedAnswerRow())));
            reply = await interaction.fetchReply();

            const answer = await awaitTypedAnswer(reply, user.id, game.time * 1000);
            isWin = answer === game.answer;

            // Drop the Answer button so a late click doesn't hit an unrouted id.
            await safeEditReply(interaction, v2Reply(buildQuestionContainer()));
        }

        // Disable buttons on the original game embed
        await safeEditReply(interaction, v2Reply(buildQuestionContainer()));

        const settlement = await settleWorkShift({ ...shiftSnapshot, shiftType: game.type }, isWin ? "win" : "fail", `**Correct Answer:** ${game.answer}`);
        logShiftSettlement(interaction.client, guild, user.username, user.displayAvatarURL(), settlement);
        await safeFollowUp(interaction, v2Reply(buildShiftResultContainer(settlement, prefix)));
    }
}
