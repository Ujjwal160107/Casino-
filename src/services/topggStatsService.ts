import type { Client } from "discord.js";

const INTERVAL_MS = 30 * 60_000;

// v0 endpoint on purpose: TOPGG_TOKEN is the token !vote already uses, and
// top.gg's v1 API rejects it. The count is for the whole bot, so sharding
// would need a sum across shards here.
export function startTopggStats(client: Client): void {
    const token = process.env.TOPGG_TOKEN;
    if (!token) return;

    const post = async () => {
        try {
            const res = await fetch(`https://top.gg/api/bots/${client.user!.id}/stats`, {
                method: "POST",
                headers: { Authorization: token, "Content-Type": "application/json" },
                body: JSON.stringify({ server_count: client.guilds.cache.size }),
            });
            if (!res.ok) console.error(`[topgg] server count rejected: HTTP ${res.status}`);
        } catch (err) {
            console.error("[topgg] server count post failed:", err);
        }
    };
    void post();
    setInterval(post, INTERVAL_MS).unref();
}
