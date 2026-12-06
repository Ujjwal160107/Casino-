import Redis from "ioredis";

const globalForRedis = global as unknown as { redis: Redis };

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

const redis =
    globalForRedis.redis ||
    new Redis(REDIS_URL, {
        // Heroku Key-Value Store hands out rediss:// URLs backed by a
        // self-signed certificate, which Node rejects by default.
        ...(REDIS_URL.startsWith("rediss://") && { tls: { rejectUnauthorized: false } }),
    });

if (process.env.NODE_ENV !== "production") globalForRedis.redis = redis;

export { redis };
