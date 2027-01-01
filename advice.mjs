// "Your plan" on the Money page (D79): what could be spent on each type, so that
// something is left at the end of the month. Only arithmetic, with a rule that
// is shown on the page. No Claude, and nothing leaves Haven.

import { monthly, newestShare } from './shares.mjs';

export const NEEDS = ['home', 'kids', 'groceries', 'health', 'transport'];
export const PAYDAYS = { week: 52 / 12, two_weeks: 26 / 12, twice_a_month: 2, month: 1 }; // in a month
const SAVE = 0.2, WANTS = 0.3, TIGHT = 0.1; // of the income
const STEP = 500; // whole $5
const SMALL = 2500;
const up = (cents) => Math.ceil(cents / STEP) * STEP, down = (cents) => Math.max(0, Math.floor(cents / STEP) * STEP);

// The last whole months, three unless asked for more. The oldest counts only if it was read from its first week on.
export function wholeMonths(data, most = 3) {
  const now = data.today.slice(0, 7), days = data.payments.map((p) => p.day).sort();
  const months = [...new Set(days.map((d) => d.slice(0, 7)))].filter((m) => m < now);
  if (months.length && Number(days[0].slice(8)) > 7) months.shift();
  return months.slice(-most);
}

// Shared bills count with the person's part from now on, not with what was paid before (D80).
// Savings are set aside on each payday (D81). What is saved for spending later, such as a trip,
// pays for that sort: it isn't asked for a second time.
// data: the answer of withShares(). plan: { income, every, savings, save, debt } in cents, save and debt may be null
// -> null without anything to go by
export function advise(data, raw) {
  const times = PAYDAYS[raw?.every ?? 'month'], pots = (raw?.savings ?? []).map((s) => ({ ...s, month: Math.round(s.cents * times) }));
  const plan = raw && { ...raw, income: Math.round(raw.income * times), save: pots.length ? pots.reduce((n, s) => n + s.month, 0) : raw.save };
  const months = wholeMonths(data);
  if (!plan?.income || months.length === 0) return null;
  const inMonths = data.payments.filter((p) => p.currency === '$' && months.includes(p.day.slice(0, 7))), shares = data.shares ?? [];
  const isShared = (p) => { const s = p.card ? null : newestShare(shares, p.name); return s && s.mode !== 'all' ? s : null; };
  const counted = inMonths.filter((p) => !isShared(p));
  const mean = (list) => Math.max(0, Math.round(list.reduce((n, p) => n + p.cents, 0) / months.length));
  const cards = mean(counted.filter((p) => p.card));
  const shared = [...new Set(shares.map((s) => newestShare(shares, s.name)))].filter((s) => s && s.mode !== 'all').map((s) => {
    const of = data.payments.filter((p) => !p.card && newestShare(shares, p.name) === s);
    return { category: of[0]?.category ?? 'home', cents: monthly(s, mean(inMonths.filter((p) => of.includes(p)).map((p) => ({ cents: p.whole ?? p.cents })))) };
  });
  // One payment in several months, such as paying somebody back, isn't what a month usually costs.
  const of = (id) => inMonths.filter((p) => !p.card && !p.refund && p.category === id);
  const once = months.length < 2 ? [] : Object.entries(data.categories).filter(([id]) => of(id).length === 1 && !isShared(of(id)[0]) && !shared.some((s) => s.category === id)).map(([id, name]) => ({ id, name, payment: of(id)[0] }));
  const rows = Object.entries(data.categories).filter(([id]) => !once.some((x) => x.id === id)).map(([id, name]) => ({ id, name, need: NEEDS.includes(id), usual: mean(counted.filter((p) => !p.card && p.category === id)) + shared.filter((s) => s.category === id).reduce((n, s) => n + s.cents, 0) })).filter((r) => r.usual > 0);
  const sum = (list, f) => list.reduce((n, r) => n + r[f], 0);
  // From here on `usual` is what the month's income has to pay for.
  rows.forEach((r) => { r.saved_for = Math.min(r.usual, pots.filter((s) => s.for === r.id).reduce((n, s) => n + s.month, 0)); r.usual -= r.saved_for; });
  const needs = rows.filter((r) => r.need), wants = rows.filter((r) => !r.need);
  needs.forEach((r) => { r.suggested = up(r.usual); });
  // More paid to cards than was bought, as far as email knows: store purchases, interest or old balances.
  // The extra for old balances is most likely part of it, so the larger of the two counts.
  const bought = mean(counted.filter((p) => !p.card && !p.bill)), unseen = Math.max(0, cards - bought);
  const debt = Math.max(plan.debt ?? 0, unseen), free = plan.income - debt - sum(needs, 'suggested');
  const goal = plan.save ?? Math.round(plan.income * SAVE);
  const usualWants = sum(wants, 'usual');
  // Saving comes first, but a plan that leaves nothing for wants isn't kept: up to a tenth of the income stays for them.
  const room = Math.max(0, Math.min(plan.income * WANTS, Math.max(free - goal, Math.min(free, plan.income * TIGHT))));
  const small = wants.filter((r) => r.usual < SMALL), kept = small.reduce((n, r) => n + up(r.usual), 0);
  const fits = wants.reduce((n, r) => n + up(r.usual), 0) <= room;
  // Trimming a small one, such as a single subscription, helps nobody.
  const spare = kept <= room && small.length < wants.length;
  wants.forEach((r) => { r.suggested = fits || (spare && small.includes(r)) ? up(r.usual) : down(r.usual * (spare ? (room - kept) / (usualWants - sum(small, 'usual')) : room / usualWants)); });
  rows.forEach((r) => { r.level = r.usual <= r.suggested ? 'ok' : r.usual <= r.suggested * 1.1 ? 'near' : 'over'; });
  const from_pots = sum(rows, 'saved_for');
  rows.forEach((r) => { r.usual += r.saved_for; if (r.saved_for) r.suggested = up(r.suggested + r.saved_for); });
  const usual = sum(rows, 'usual'), suggested = sum(rows, 'suggested');
  const left = plan.income - debt - usual;
  return {
    months, once, shared: shared.length > 0, rows: rows.sort((a, b) => b.usual - a.usual), cards, unseen, usual, suggested, left, debt,
    // Set aside in all, also for spending later
    pots, income: plan.income, save: plan.income - debt - suggested + from_pots, goal, needs_too_high: free < 0,
    level: left < 0 ? 'over' : left < plan.income * TIGHT ? 'near' : 'ok',
    trim: wants.filter((r) => r.level !== 'ok').sort((a, b) => (b.usual - b.suggested) - (a.usual - a.suggested)).slice(0, 2),
  };
}

// The sentences next to it. dollars: from money.mjs
export function adviceText(a, dollars) {
  const round = (cents) => dollars(Math.round(cents / 100) * 100).replace(/\.00$/, '');
  const [state, tips] = [{ ok: 'In the green', near: 'Close to the line', over: 'In the red' }[a.level], []];
  if (a.needs_too_high) tips.push('Home, kids, groceries, health and getting around already cost more than comes in. Spending less on extras alone won\'t fix that: look at the largest of them first.');
  for (const r of a.trim) tips.push(`${r.name}: usually about ${round(r.usual)} a month. ${r.suggested ? `${round(r.suggested)} would fit, ${round(r.usual - r.suggested)} less.` : 'There is no room for it in this plan.'}`);
  if (!tips.length && a.pots.length && a.save >= a.goal) tips.push(`Your usual spending fits, and so do all your savings${a.save - a.goal >= 1000 ? `. About ${round(a.save - a.goal)} more is left each month` : ''}.`);
  if (!tips.length) tips.push(a.save >= a.goal ? `Your usual spending fits. You could set ${round(a.save)} aside each month.` : `Your usual spending fits. ${round(a.save)} is left to set aside, less than the ${round(a.goal)} aimed for.`);
  return {
    state, tips,
    line: a.left >= 0 ? `Usually about ${round(a.left)} is left at the end of a month.` : `Usually about ${round(-a.left)} more goes out than comes in.`,
    rule: `How this is worked out: your usual month is the average of ${a.months.length === 1 ? 'the last whole month' : `the last ${a.months.length} whole months`}.${a.shared ? ' Shared bills count with your part from now on, whatever was paid before.' : ''} Home, kids, groceries, health and getting around stay as they are. Then comes saving${a.debt ? ' and the extra that goes to cards' : ''}, and the rest is shared among the extras, up to 30% of your income.`,
  };
}
const ADVICE_NOTE = 'A calculation to help you think, not professional financial advice.';
export const adviceNote = (bank) => `${ADVICE_NOTE} ${bank ? 'Cash, and accounts that aren\'t connected, aren\'t in it.' : 'Payments without an email aren\'t in it, so you probably spend more than this shows.'}`;
