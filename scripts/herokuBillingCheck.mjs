// Reads the Heroku account's credit and invoices, and prints one
// line per problem. Prints nothing when all is well. The workflow turns any
// output into a GitHub issue, which is what emails the owner.
//
// Needs HEROKU_API_KEY. Run: node scripts/herokuBillingCheck.mjs

const LOW_CREDIT_CENTS = 5000; // about three months at the ~$17/month we run (two Basic dynos + Redis)
const EXPIRY_WARNING_DAYS = 45;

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

for (const p of problems) console.log(`- ${p}`);
