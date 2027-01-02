// What each card wants, and when (D92), and whether what the person paid has
// arrived (D94). Only arithmetic and dates. No Claude. Also used by the "today" function.

const DAYS_TO_ARRIVE = 3; // business days
const DAY = 86_400_000;
const ms = (d) => Date.parse(`${d}T12:00:00Z`), text = (t) => new Date(t).toISOString().slice(0, 10);

// The days banks in the US move no money: the holidays of the Federal Reserve. One on a Sunday is kept on the Monday.
function holidays(year) {
  const on = (month, day) => { const t = Date.UTC(year, month - 1, day, 12); return text(new Date(t).getUTCDay() === 0 ? t + DAY : t); };
  const nth = (month, weekday, n) => { const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); return text(Date.UTC(year, month - 1, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7, 12)); };
  const lastMonday = text(Date.UTC(year, 4, 31 - ((new Date(Date.UTC(year, 4, 31)).getUTCDay() + 6) % 7), 12));
  return [on(1, 1), nth(1, 1, 3), nth(2, 1, 3), lastMonday, on(6, 19), on(7, 4), nth(9, 1, 1), nth(10, 1, 2), on(11, 11), nth(11, 4, 4), on(12, 25)];
}
export const isBusinessDay = (day) => ![0, 6].includes(new Date(ms(day)).getUTCDay()) && !holidays(Number(day.slice(0, 4))).includes(day);
export const nextBusinessDay = (day) => { let t = ms(day) + DAY; while (!isBusinessDay(text(t))) t += DAY; return text(t); };
export const lastBusinessDay = (day) => { let t = ms(day) - DAY; while (!isBusinessDay(text(t))) t -= DAY; return text(t); };
// Said on a weekend or a holiday, it counts from the next business day. -> the last day to wait for
export function waitsUntil(day) {
  let d = isBusinessDay(day) ? day : nextBusinessDay(day);
  for (let i = 0; i < DAYS_TO_ARRIVE; i++) d = nextBusinessDay(d);
  return d;
}

const paidSince = (s) => (s.paid_on && s.on && s.paid_on > s.on ? s.paid ?? 0 : 0);
const balanceOf = (a) => (a.cents === null ? Infinity : Math.max(0, a.cents));
// The statement less a payment made after it, and never more than what is owed on the card in all
const leftOf = (a) => Math.min(Math.max(0, a.statement.cents - paidSince(a.statement)), balanceOf(a));
// Some banks give no day for a statement.
const markOf = (s) => s.on ?? `${s.due ?? ''}/${s.cents}`;

const isNews = (s, said) => Boolean(s.paid_on) && (s.paid_on !== said.paid_on || s.paid !== said.paid);

// What is kept when the person says a card is paid -> null if nothing is due on it
export function sayPaid(a, today) {
  if (!a?.card || !a.statement) return null;
  const left = cardOf(a, { today }).left;
  return left > 0 ? { statement: markOf(a.statement), day: today, left, balance: a.cents, paid: a.statement.paid, paid_on: a.statement.paid_on } : null;
}

// state: 'waiting' (said paid, still time), 'arrived', 'missing' (time is up), 'unread' (time is up, but the
// bank wasn't read since; it gets one day for that), or null. A new statement ends what was said about the one before.
function cardOf(a, { today, sign_in = false, read_day = today }) {
  const s = a.statement, said = a.said_paid?.statement === markOf(s) ? a.said_paid : null, left = leftOf(a);
  if (!said) return { left, state: null };
  // A payment the bank didn't know of when it was said, or since the last one that arrived
  if (isNews(s, said)) return { left: Math.min(left, Math.max(0, said.left - (s.paid ?? 0))), state: 'arrived', paid: s.paid };
  if (said.arrived) return { left: Math.min(said.left, balanceOf(a)), state: 'arrived' };
  // The balance is often newer than the list of payments.
  if (left === 0 || (said.balance !== null && a.cents !== null && a.cents <= said.balance - said.left)) return { left: 0, state: 'arrived' };
  const until = waitsUntil(said.day);
  return { left, until, said_on: said.day, state: today <= until ? 'waiting' : read_day > until && !sign_in ? 'missing' : sign_in || ms(today) - ms(until) > DAY ? 'unread' : 'waiting' };
}

// After the bank was read: what arrived stays arrived, also when the balance grows again.
// -> what to keep instead, or null if nothing changed
export function settle(a, today) {
  const said = a?.said_paid;
  if (!a?.card || !a.statement || !said) return null;
  const { left, state } = cardOf(a, { today });
  return state === 'arrived' && (!said.arrived || isNews(a.statement, said)) ? { ...said, arrived: true, left, balance: a.cents, paid: a.statement.paid, paid_on: a.statement.paid_on } : null;
}

// For the notification: cards whose payment didn't show up, and that weren't told yet.
// accounts, connections: rows of the database -> [{ id, state, said }], said: what to keep then
export function notArrived({ accounts, connections, today }) {
  return accounts.filter((a) => a.card && a.statement && a.said_paid && !a.said_paid.told).flatMap((a) => {
    const bank = connections.find((c) => c.id === a.connection_id), { state } = cardOf(a, { today, sign_in: bank?.state === 'sign_in', read_day: bank?.read_at ? text(Date.parse(bank.read_at)) : today });
    return state === 'missing' || state === 'unread' ? [{ id: a.id, state, said: { ...a.said_paid, told: true } }] : [];
  });
}

// "Maple Bank Oak Card ··0077", so that two cards at one bank can't be mixed up. The bank's name isn't said twice.
export const cardName = (c) => `${c.name.toLowerCase().startsWith(`${c.bank.split(' ')[0]} `.toLowerCase()) ? '' : `${c.bank} `}${c.name}${c.last_digits ? ` \u00b7\u00b7${c.last_digits}` : ''}`;
const dateText = (d) => `${d.slice(5)}-${d.slice(0, 4)}`;
// A due date that passed (D95). Nobody is told they missed a payment unless the bank says so and was read within a
// day; otherwise only what Haven can see, and what it can't.
export function passedText(c, nowMs) {
  const fresh = c.read_at_ms !== null && nowMs - c.read_at_ms < DAY;
  if (c.overdue === true && fresh) return `${c.bank} says a payment is overdue. Look at it in ${c.bank}'s own app.`;
  if (c.covered) return `Nothing missed: you paid at least the minimum for ${dateText(c.due)}. This is what was left of that statement. ${c.bank} gives the next due date with the next statement.`;
  if (c.overdue === false) return `The due date ${dateText(c.due)} has passed, and ${c.bank} says nothing is overdue.`;
  return `The due date ${dateText(c.due)} has passed. This doesn't mean you missed it: ${c.last_paid_on ? `the last payment Haven can see is from ${dateText(c.last_paid_on)}, and a newer or second one can be missing here` : `${c.bank} doesn't tell Haven about payments`}. ${c.bank}'s own app is right.`;
}

// When a card shows at the top (D96). paydays: days from the person's calendar, or none if it couldn't be read.
const SOON = 7, LAST_CALL = 2; // days before it is due
const before = (day, n) => text(ms(day) - n * DAY), after = (paydays, day) => paydays.filter((p) => p > day).sort()[0] ?? null;
// Everything due until the next payday is paid from the last one; anything else shows a week before.
// Only if the payday after it is known too: the calendar is read for some weeks ahead.
export const showsFrom = (due, paydays) => { const last = paydays.some((p) => p >= due) ? paydays.filter((p) => p < due).sort().at(-1) : null; return [last, before(due, SOON)].filter(Boolean).sort()[0]; };
// An acknowledged card comes back on the next payday, or a week before it is due if that payday isn't before the due
// date. If that week has begun already: two days before, and at the latest the day after.
export function backOn(due, seenOn, paydays) {
  const payday = after(paydays, seenOn);
  if (payday && payday < due) return payday;
  return [before(due, SOON), before(due, LAST_CALL)].find((d) => d > seenOn) ?? text(ms(seenOn) + DAY);
}
function placeOf(a, { left, due, state, covered, today, paydays }) {
  const none = { top: false, seen_on: null, back_on: null, shows_on: null };
  if (state === 'missing' || state === 'unread') return { ...none, top: true };
  if (left === 0 || state === 'waiting' || !due) return none;
  // A due date that passed with the minimum paid: nothing to do until the next statement.
  if (due < today && covered) return none;
  const seen = a.seen?.statement === markOf(a.statement) ? a.seen.day : null, back_on = seen && backOn(due, seen, paydays);
  if (back_on && today < back_on) return { ...none, seen_on: seen, back_on };
  const shows_on = showsFrom(due, paydays);
  return shows_on <= today ? { ...none, top: true } : { ...none, shows_on };
}
// What is kept when the person acknowledges a card -> null if there is nothing to acknowledge
export const acknowledge = (a, today) => (sayPaid({ ...a, said_paid: null }, today) ? { statement: markOf(a.statement), day: today } : null);

// -> { total, cards: [{ id, bank, name, last_digits, left, minimum, due, days, overdue, read_at_ms, last_paid_on, covered, paid_on, since, next_on, state, until, said_on,
// top: show it now, seen_on, back_on: acknowledged until then, shows_on: if it isn't at the top yet }] }, or null.
// First what needs a look, then the one that is due first. What is said to be paid isn't in the total while there is still time.
export function cardsDue(data) {
  // The next statement comes about a month after the last one.
  const monthOn = (d) => { const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return text(Date.UTC(y, m, Math.min(day, last), 12)); };
  const order = (c) => (['missing', 'unread'].includes(c.state) ? 0 : c.left > 0 && c.state !== 'waiting' ? 1 : c.state === 'waiting' ? 2 : 3);
  const cards = (data.bank?.banks ?? []).flatMap((b) => b.accounts.filter((a) => a.card && a.currency === '$' && a.statement).map((a) => {
    const s = a.statement, balance = balanceOf(a), { left, ...said } = cardOf(a, { today: data.today, sign_in: b.sign_in, read_day: b.read_at_ms ? text(b.read_at_ms) : data.today }), paid = Math.max(paidSince(s), said.paid ?? 0);
    return {
      id: a.id, bank: b.name, name: a.name, last_digits: a.last_digits, left, minimum: left > 0 ? Math.min(Math.max(0, (s.minimum ?? 0) - paid), left) : 0, due: s.due, days: s.due ? Math.round((ms(s.due) - ms(data.today)) / DAY) : null,
      // The least to pay was paid after this statement: a due date that passed wasn't missed.
      // overdue: what the bank itself says, true or false, or null if it says nothing. Haven never works it out (D95).
      overdue: typeof s.overdue === 'boolean' ? s.overdue : null, read_at_ms: b.read_at_ms ?? null, last_paid_on: s.paid_on,
      covered: s.minimum !== null && paid > 0 && paid >= s.minimum, paid_on: paid > 0 ? s.paid_on : null, since: a.cents === null ? null : balance - left, next_on: s.on ? [monthOn(s.on)].find((d) => d > data.today) ?? null : null, ...said, ...placeOf(a, { left, due: s.due, state: said.state, covered: s.minimum !== null && paid > 0 && paid >= s.minimum, today: data.today, paydays: data.paydays ?? [] }),
    };
  })).sort((a, b) => order(a) - order(b) || (a.due ?? '9').localeCompare(b.due ?? '9'));
  return cards.length ? { total: cards.reduce((n, c) => n + (c.state === 'waiting' ? 0 : c.left), 0), cards } : null;
}
