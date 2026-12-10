import { randomBytes } from "crypto";
import prisma from "../utils/prisma";
import { redisService } from "../services/redisService";
import { casSwap } from "../utils/redisCas";
import { DIFFICULTIES, type Difficulty } from "../heist/levels";
import { SHOP_CATALOG } from "../utils/shopCatalog";

// Heist gear wears out: each heist takes `wear` durability from the unit in
// use. A stack's durability belongs to that unit; when it runs out, the unit
// is used up and the next one starts at 100. Durability lives in the same
// inventory meta field job gear uses, so /inventory already shows it.

const FULL = 100;
const LOCK_MS = 5_000;
const LOCK_WAIT_MS = 3_000;
const CAS_ATTEMPTS = 5;

export interface GearStatus { owned: number; durability: number }

/** The shop name of the gear a difficulty needs, e.g. "Thieves Gloves". */
export function gearName(d: Difficulty): string {
  const key = DIFFICULTIES[d].gearKey;
  return SHOP_CATALOG.find((i) => i.key === key)?.name ?? key;
}

async function gearRow(userId: string, d: Difficulty) {
  return prisma.inventory.findFirst({
    where: { userId, amount: { gt: 0 }, shopItem: { is: { catalogKey: DIFFICULTIES[d].gearKey } } },
  });
}

const durabilityOf = (meta: unknown) => {
  const v = (meta as { durability?: unknown } | null)?.durability;
  return typeof v === "number" ? v : FULL;
};

export async function gearStatus(userId: string, d: Difficulty): Promise<GearStatus> {
  const row = await gearRow(userId, d);
  return row ? { owned: row.amount, durability: durabilityOf(row.meta) } : { owned: 0, durability: 0 };
}

/** Serialises one player's gear changes: durability is read, then written. */
async function withGearLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const key = `heist_gear_lock:${userId}`;
  const token = randomBytes(8).toString("hex");
  const redis = redisService.getInstance();
  const deadline = Date.now() + LOCK_WAIT_MS;
  while ((await redis.set(key, token, "PX", LOCK_MS, "NX")) !== "OK") {
    if (Date.now() > deadline) throw new Error("Your gear is busy. Try again in a moment.");
    await new Promise((r) => setTimeout(r, 25));
  }
  try {
    return await fn();
  } finally {
    await casSwap(key, token, null, 1);
  }
}

/**
 * Takes one heist's wear from the difficulty's gear. False when the player has
 * none. A shop "use" can take a unit at the same moment: every write is
 * conditional on the amount it read, and a lost race re-reads.
 */
export function chargeWear(userId: string, d: Difficulty): Promise<boolean> {
  return withGearLock(userId, async () => {
    for (let i = 0; i < CAS_ATTEMPTS; i++) {
      const row = await gearRow(userId, d);
      if (!row) return false;
      const meta = (row.meta as Record<string, unknown> | null) ?? {};
      const left = durabilityOf(row.meta) - DIFFICULTIES[d].wear;

      const done = left > 0
        ? await prisma.inventory.updateMany({ where: { id: row.id, amount: row.amount }, data: { meta: { ...meta, durability: left } } })
        : row.amount > 1
          ? await prisma.inventory.updateMany({ where: { id: row.id, amount: row.amount }, data: { amount: { decrement: 1 }, meta: { ...meta, durability: FULL } } })
          : await prisma.inventory.deleteMany({ where: { id: row.id, amount: 1 } });
      if (done.count === 1) return true;
    }
    throw new Error("Your gear changed while the heist was starting. Try again.");
  });
}
