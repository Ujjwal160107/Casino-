import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";

// Polled by an outside uptime monitor, which emails the owner on a non-200.
export const dynamic = "force-dynamic";

// Written by the bot's heartbeatService (src/services/heartbeatService.ts)
// once a minute while it is connected to Discord. It expires after three
// missed beats, so a missing key means the bot is down.
const HEARTBEAT_KEY = "fortuna:heartbeat";

export async function GET() {
    try {
        const raw = await redis.get(HEARTBEAT_KEY);
        if (!raw) return NextResponse.json({ bot: "down" }, { status: 503 });
        return NextResponse.json({ bot: "up", lastBeat: new Date(Number(raw)).toISOString() });
    } catch {
        return NextResponse.json({ bot: "unknown", error: "redis unreachable" }, { status: 503 });
    }
}
