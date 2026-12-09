import { redisService } from "../services/redisService";

// Compare-and-swap on one key's raw value: replace (or delete, when `next` is
// null) only if the key still holds exactly what the caller read. Two racing
// callers both read the same value; only one may move it on.
const CAS_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
return 1`;

export async function casSwap(key: string, expectedRaw: string, next: unknown | null, ttlSeconds: number): Promise<boolean> {
  const won = await redisService
    .getInstance()
    .eval(CAS_SCRIPT, 1, key, expectedRaw, next === null ? "" : JSON.stringify(next), ttlSeconds);
  return won === 1;
}
