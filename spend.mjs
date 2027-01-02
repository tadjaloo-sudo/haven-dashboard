// "Safe to spend until payday" (D97): what was spent since the last payday, next to a healthy
// amount for each type. Only arithmetic, on this device. No Claude.

import { NEEDS, PAYDAYS, advise } from './advice.mjs';
import { cardsDue, isBusinessDay, nextBusinessDay } from './cards.mjs';
import { keyOf } from './shares.mjs';

const DAY = 86_400_000, NEAR = 80; // percent
const BILLS = ['home', 'subscriptions']; // set aside first: nobody swipes a card for the rent
const LENGTH = { week: 7, two_weeks: 14 };
const ms = (d) => Date.parse(`${d}T12:00:00Z`), on = (d, n) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

// From the last payday up to the next one, by the person's calendar. Without it, the calendar month.
// -> { from, next: first day after it, days: how many are left, today included, payday: true or false }
export function periodOf({ today, paydays = [] }, every) {
  const length = LENGTH[every], all = [...paydays].sort(), last = all.filter((d) => d <= today).at(-1), after = all.find((d) => d > today);
  const end = (from, next) => ({ from, next, days: Math.round((ms(next) - ms(today)) / DAY), payday: true });
  if (length) {
    // One payday missing in the calendar doesn't make one pay last twice as long.
    let from = last ?? (after && on(after, -length));
    while (from && !last && from > today) from = on(from, -length);
    const nextOf = (d) => (after && ms(after) - ms(d) < 1.5 * length * DAY ? after : on(d, length));
    while (from && nextOf(from) <= today) from = nextOf(from);
    if (from) return end(from, nextOf(from));
  } else if (every === 'twice_a_month' && last && after && ms(after) - ms(last) <= 20 * DAY) return end(last, after);
  const [y, m] = today.split('-').map(Number), next = new Date(Date.UTC(y, m, 1, 12)).toISOString().slice(0, 10);
  return { from: `${today.slice(0, 7)}-01`, next, days: Math.round((ms(next) - ms(today)) / DAY), payday: false };
}

const levelOf = (spent, healthy) => (spent > healthy ? 'over' : spent * 100 >= healthy * NEAR && spent > 0 ? 'near' : 'ok');

// What the connected accounts hold, and what still has to come out of it before the next payday (D101)
// -> { have, cards, bills, after }, or { unsure: 'pay' | 'card' | 'bank' } if that can't be known, or null without an account:
//   - a balance from before the pay came in says too little. Pay can't arrive on a weekend or a bank holiday,
//     so it only counts when read after the first business day on or after the payday;
//   - a card payment the person made can have left the account already, or come from somewhere else. Haven takes it
//     off while it is on its way, unless the bank shows it, and says nothing if that can't add up.
function cashAfter(data, { from, next }) {
  const banks = (data.bank?.banks ?? []).filter((b) => b.accounts.some((a) => !a.card && a.currency === '$' && a.cents !== null));
  const arrived = isBusinessDay(from) ? from : nextBusinessDay(from);
  if (!banks.length) return null;
  if (banks.some((b) => b.sign_in || !b.read_at_ms)) return { unsure: 'bank' };
  if (banks.some((b) => b.read_at_ms < ms(on(arrived, 1)))) return { unsure: 'pay' };
  const have = sum(banks.flatMap((b) => b.accounts).filter((a) => !a.card && a.currency === '$' && a.cents !== null), (a) => a.cents);
  const due = cardsDue(data), cards = (due?.cards ?? []).filter((c) => c.left > 0 && (!c.due || c.due < next));
  const gone = (c) => data.payments.some((p) => p.card && p.bank && p.cents === c.left && p.day >= on(c.said_on, -5));
  const onTheWay = sum(cards.filter((c) => c.state === 'waiting' && !gone(c)), (c) => c.left);
  if (onTheWay > have) return { unsure: 'card' };
  const toCards = onTheWay + sum(cards.filter((c) => c.state !== 'waiting'), (c) => c.minimum);
  const bills = sum(data.to_pay.filter((b) => b.cents !== null && b.currency === '$' && !b.looks_paid && b.day && b.day >= data.today && b.day < next && !(b.card && due)), (b) => b.cents);
  return { have, cards: toCards, bills, after: have - toCards - bills };
}

// data: the answer of withShares() -> null without an income, or without one whole month to go by
// What is bought with a card counts when it is bought. So paying the card isn't taken off as well: that would count it twice.
export function safeToSpend(data) {
  const a = data.plan && advise(data, data.plan);
  if (!a) return null;
  const period = periodOf(data, data.plan.every), part = period.payday ? 1 / PAYDAYS[data.plan.every] : 1;
  const inIt = data.payments.filter((p) => p.currency === '$' && !p.card && p.day >= period.from && p.day <= data.today);
  const regular = new Set(data.every_month.map((r) => keyOf(r.name))), isRegular = (p) => regular.has(keyOf(p.name));
  const typeOf = (r) => data.payments.find((p) => !p.card && keyOf(p.name) === keyOf(r.name))?.category;
  // The person's own budget comes before what Haven works out.
  const planned = (id) => { const row = a.rows.find((r) => r.id === id); return data.budgets[id] ?? (row ? Math.max(0, row.suggested - row.saved_for) : null); };
  const fixed = (id) => Math.min(planned(id) ?? 0, sum(data.every_month.filter((r) => typeOf(r) === id), (r) => r.cents));
  const pots = a.pots.map((s) => s.for).filter((id) => id && !BILLS.includes(id) && !data.budgets[id]);
  const types = Object.entries(data.categories).filter(([id]) => !BILLS.includes(id) && !pots.includes(id));
  const rows = types.map(([id, name]) => {
    const plan = planned(id), items = inIt.filter((p) => p.category === id && !isRegular(p)), spent = sum(items, (p) => p.cents);
    const healthy = plan === null ? null : Math.round(((plan - fixed(id)) * part) / 100) * 100;
    return { id, name, need: NEEDS.includes(id), items, spent, healthy, left: (healthy ?? 0) - spent, percent: healthy ? Math.floor((Math.max(0, spent) / healthy) * 100) : spent > 0 ? 100 : 0, level: levelOf(spent, healthy ?? 0) };
  }).filter((r) => r.items.length || r.healthy > 0)
    .sort((x, y) => (y.level === 'over') - (x.level === 'over') || y.percent - x.percent || (y.healthy ?? 0) - (x.healthy ?? 0));
  const monthly = sum(BILLS, (id) => planned(id) ?? 0) + sum(types, ([id]) => fixed(id));
  const income = Math.round(a.income * part), bills = Math.round(monthly * part), debt = Math.round(a.debt * part);
  // Never more than comes in, or than the person's own limit for a month
  const limits = [income - debt - bills, ...(data.budgets.total ? [Math.round(data.budgets.total * part) - bills] : [])], wanted = sum(rows, (r) => r.healthy ?? 0);
  const pool = Math.max(0, Math.min(wanted, ...limits));
  // A whole month of bills can fall into one pay. Only what goes beyond that is missing elsewhere.
  const beyond = Math.max(0, sum(inIt.filter((p) => BILLS.includes(p.category) || (isRegular(p) && !pots.includes(p.category))), (p) => p.cents) - monthly);
  const spent = sum(rows, (r) => r.spent), left = pool - spent - beyond;
  // The number is always the plan's, so that it agrees with the types below it. Accounts that hold less are said next to it (D101).
  const cash = cashAfter(data, period), short = Boolean(cash && !cash.unsure) && left > 0 && cash.after < left;
  // What needs, such as groceries, still take of it. Only the rest is for extras.
  const needs = Math.min(Math.max(0, left), sum(rows.filter((r) => r.need), (r) => Math.max(0, r.left)));
  return {
    ...period, income, bills, debt, save: income - bills - debt - pool, pool, less: pool < wanted, spent, beyond, left, cash, short, needs, extras: Math.max(0, left) - needs,
    level: left < 0 ? 'over' : short ? 'near' : levelOf(pool - left, pool), rows, saved_for: pots.map((id) => data.categories[id]),
  };
}
