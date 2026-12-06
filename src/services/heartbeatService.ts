import { Status, type Client } from "discord.js";
import { redisService } from "./redisService";

// Read by the dashboard's /api/health, which an outside uptime monitor polls.
export const HEARTBEAT_KEY = "fortuna:heartbeat";

const INTERVAL_MS = 60_000;
// Three missed beats, so one slow Redis write doesn't read as an outage.
const TTL_SECONDS = 180;

// Beats only while the gateway is connected. A process that is alive but cut
// off from Discord stops beating and shows as down, which a dyno check misses.
export function startHeartbeat(client: Client): void {
    const beat = () => {
        if (client.ws.status === Status.Ready) {
            void redisService.set(HEARTBEAT_KEY, Date.now(), TTL_SECONDS);
        }
    };
    beat();
    setInterval(beat, INTERVAL_MS).unref();
}
