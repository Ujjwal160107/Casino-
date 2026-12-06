// Prints why the bot's worker dyno is offline, or nothing when it is up.
// The bot-offline workflow turns output into an email-sending GitHub issue.
//
// Needs HEROKU_API_KEY. Run: node scripts/herokuBotStatus.mjs

const APP = "fortuna-bot";
// Heroku restarts every dyno once a day, and a deploy restarts it too. Both
// pass through "starting" for under a minute, so only a longer stay counts.
const GRACE_MS = 5 * 60_000;

const key = process.env.HEROKU_API_KEY;
if (!key) throw new Error("HEROKU_API_KEY is not set");

async function heroku(path, version = "3") {
    const res = await fetch(`https://api.heroku.com${path}`, {
        headers: {
            Accept: `application/vnd.heroku+json; version=${version}`,
            Authorization: `Bearer ${key}`,
        },
    });
    if (!res.ok) throw new Error(`GET ${path} -> ${res.status}`);
    return res.json();
}

const account = await heroku("/account");
const quota = await heroku(`/accounts/${account.id}/actions/get-quota`, "3.account-quotas");
const worker = (await heroku(`/apps/${APP}/dynos`)).find((d) => d.type === "worker");

if (quota.force_idle_until) {
    console.log(`Eco hours are used up. Heroku keeps every Eco dyno asleep until ${quota.force_idle_until}.`);
} else if (!worker) {
    console.log("No worker dyno is running. It was scaled to 0 or the app is stopped.");
} else if (worker.state === "crashed") {
    console.log(`The worker crashed (since ${worker.updated_at}). Check: heroku logs -n 200 -a ${APP}`);
} else if (worker.state !== "up" && Date.now() - new Date(worker.updated_at) > GRACE_MS) {
    console.log(`The worker has been "${worker.state}" since ${worker.updated_at}.`);
}
