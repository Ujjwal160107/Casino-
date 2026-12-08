import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { startTopggStats } from "../../src/services/topggStatsService";

const clientWith = (guilds: number) =>
    ({ user: { id: "bot1" }, guilds: { cache: { size: guilds } } }) as unknown as Client;

const fetchMock = vi.fn();

beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TOPGG_TOKEN", "test-token");
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("top.gg server count", () => {
    it("posts the count at startup", () => {
        startTopggStats(clientWith(42));

        expect(fetchMock).toHaveBeenCalledWith("https://top.gg/api/bots/bot1/stats", {
            method: "POST",
            headers: { Authorization: "test-token", "Content-Type": "application/json" },
            body: JSON.stringify({ server_count: 42 }),
        });
    });

    it("posts the current count again every 30 minutes", async () => {
        const client = clientWith(42);
        startTopggStats(client);
        (client.guilds.cache as { size: number }).size = 43;

        await vi.advanceTimersByTimeAsync(30 * 60_000);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ server_count: 43 }));
    });

    it("stays quiet without a token", async () => {
        vi.stubEnv("TOPGG_TOKEN", "");

        startTopggStats(clientWith(42));
        await vi.advanceTimersByTimeAsync(30 * 60_000);

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("logs a rejected post", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        fetchMock.mockResolvedValue({ ok: false, status: 401 });

        startTopggStats(clientWith(42));
        await vi.advanceTimersByTimeAsync(0);

        expect(log).toHaveBeenCalledWith("[topgg] server count rejected: HTTP 401");
    });

    it("survives a network failure", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const failure = new Error("offline");
        fetchMock.mockRejectedValue(failure);

        startTopggStats(clientWith(42));
        await vi.advanceTimersByTimeAsync(0);

        expect(log).toHaveBeenCalledWith("[topgg] server count post failed:", failure);
    });
});
