// Reads the Heroku account's credit, invoices and Eco hours, and prints one
// line per problem. Prints nothing when all is well. The workflow turns any
// output into a GitHub issue, which is what emails the owner.
//
// Needs HEROKU_API_KEY. Run: node scripts/herokuBillingCheck.mjs

const LOW_CREDIT_CENTS = 2500; // about three months at the ~$8/month we run
const EXPIRY_WARNING_DAYS = 45;
const ECO_HOURS_WARNING = 0.85; // once Eco hours run out, every Eco dyno sleeps, the bot included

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

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const problems = [];

const credits = await heroku("/account/credits");
const live = credits.filter((c) => new Date(c.expires_at) > new Date());
const balance = live.reduce((sum, c) => sum + c.balance, 0);
if (balance < LOW_CREDIT_CENTS) {
    problems.push(`Platform credit is down to ${dollars(balance)}. Usage past it goes on the credit card.`);
}
for (const c of live) {
    const days = Math.floor((new Date(c.expires_at) - Date.now()) / 86_400_000);
    if (days <= EXPIRY_WARNING_DAYS) {
        problems.push(`"${c.title}" (${dollars(c.balance)} left) expires in ${days} days, on ${c.expires_at.slice(0, 10)}.`);
    }
}

const invoices = await heroku("/account/invoices");
for (const inv of invoices.filter((i) => i.total > 0)) {
    problems.push(`Invoice for ${inv.period_start} to ${inv.period_end} bills ${dollars(inv.total)} to the card.`);
}

const account = await heroku("/account");
const quota = await heroku(`/accounts/${account.id}/actions/get-quota`, "3.account-quotas");
const used = quota.quota_used / quota.account_quota;
if (used >= ECO_HOURS_WARNING) {
    problems.push(
        `Eco hours are ${(used * 100).toFixed(0)}% used (${(quota.quota_used / 3600).toFixed(0)} of ${quota.account_quota / 3600}). ` +
            "At 100% every Eco dyno sleeps until next month, the bot included.",
    );
}

for (const p of problems) console.log(`- ${p}`);
