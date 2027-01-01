// The top of the Money page (D89): what there is, what is owed, what a month costs,
// and where to look. Only arithmetic, on this device. No Claude.

import { wholeMonths as whole } from './advice.mjs';

const DAY_OF = (day) => Number(day.slice(8));
const sum = (list) => list.reduce((n, p) => n + p.cents, 0);
const monthName = (month) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-15T00:00:00Z`));
const LITTLE = 2500, OFTEN = 5, MORE = 1.2, WORTH = 4000; // cents; a rise is named from a fifth and $40

// Up to six whole months, newest last
const wholeMonths = (data) => whole(data, 6);

// data: the answer of withShares()
export function pictureOf(data) {
  const paid = data.payments.filter((p) => p.currency === '$' && !p.card), now = data.today.slice(0, 7), months = wholeMonths(data);
  const accounts = (data.bank?.banks ?? []).flatMap((b) => b.accounts).filter((a) => a.currency === '$' && a.cents !== null), funds = (data.bank?.investments ?? []).flatMap((b) => b.accounts).filter((a) => a.currency === '$' && a.cents !== null);
  const cash = sum(accounts.filter((a) => !a.card)), invested = sum(funds), crypto = funds.reduce((n, a) => n + (a.mix?.crypto ?? 0), 0), owed = sum(accounts.filter((a) => a.card));
  // Bills of cards are in "owed" already once a card is connected.
  const bills = sum(data.to_pay.filter((b) => b.cents !== null && b.currency === '$' && !b.looks_paid && !(b.card && accounts.some((a) => a.card))));
  const by = months.map((month) => ({ month, name: monthName(month), cents: sum(paid.filter((p) => p.day.startsWith(month))) }));
  const usual = by.length ? Math.round(sum(by.slice(-3)) / by.slice(-3).length) : null;
  // What was usually paid by this day of the month
  const today = DAY_OF(data.today), last = by.slice(-3).map((b) => b.month);
  const by_now = last.length ? Math.round(sum(paid.filter((p) => last.includes(p.day.slice(0, 7)) && DAY_OF(p.day) <= today)) / last.length) : null;
  return {
    connected: accounts.length > 0 || funds.length > 0, cash, invested, crypto, has_invested: funds.length > 0, owed, bills, net: cash + invested - owed - bills,
    spent: sum(paid.filter((p) => p.day.startsWith(now))), by, usual, by_now,
    cushion: usual > 0 && accounts.some((a) => !a.card) ? Math.max(0, cash - owed - bills) / usual : null,
  };
}

// What each card wants, and when (D92): from its last statement, less what was paid since.
// -> { total, minimum, cards: [{ bank, name, last_digits, left, minimum, due, days, paid_on, since, next_on }] }, or null. First the one that is due first.
export function cardsDue(data) {
  const dayMs = (d) => Date.parse(`${d}T12:00:00Z`);
  // The next statement comes about a month after the last one.
  const monthOn = (d) => { const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(day, last), 12)).toISOString().slice(0, 10); };
  const cards = (data.bank?.banks ?? []).flatMap((b) => b.accounts.filter((a) => a.card && a.currency === '$' && a.statement).map((a) => {
    const s = a.statement, paid = s.paid_on && s.on && s.paid_on > s.on ? s.paid ?? 0 : 0, balance = a.cents === null ? Infinity : Math.max(0, a.cents);
    // Never more than what is owed on the card in all
    const left = Math.min(Math.max(0, s.cents - paid), balance);
    return {
      bank: b.name, name: a.name, last_digits: a.last_digits, left, minimum: left > 0 ? Math.min(Math.max(0, (s.minimum ?? 0) - paid), left) : 0, due: s.due, days: s.due ? Math.round((dayMs(s.due) - dayMs(data.today)) / 86_400_000) : null,
      paid_on: paid > 0 ? s.paid_on : null, since: a.cents === null ? null : balance - left, next_on: s.on ? [monthOn(s.on)].find((d) => d > data.today) ?? null : null,
    };
  })).sort((a, b) => Number(b.left > 0) - Number(a.left > 0) || (a.due ?? '9').localeCompare(b.due ?? '9'));
  return cards.length ? { total: cards.reduce((n, c) => n + c.left, 0), cards } : null;
}

// -> [{ kind: 'high' | 'little' | 'repeat' | 'room', text }], the most useful first. dollars: from money.mjs
export function whereToLook(data, dollars) {
  const round = (cents) => dollars(Math.round(cents / 100) * 100).replace(/\.00$/, ''), months = wholeMonths(data), last = months.at(-1), before = months.slice(-4, -1);
  const paid = data.payments.filter((p) => p.currency === '$' && !p.card), name = last && monthName(last), found = [];
  if (!last) return [];
  const inLast = paid.filter((p) => p.day.startsWith(last));
  const types = Object.entries(data.categories).map(([id, title]) => {
    const is = sum(inLast.filter((p) => p.category === id)), was = before.length ? Math.round(sum(paid.filter((p) => p.category === id && before.includes(p.day.slice(0, 7)))) / before.length) : null;
    return { id, title, is, was, top: inLast.filter((p) => p.category === id && !p.refund).sort((a, b) => b.cents - a.cents)[0] };
  }).filter((t) => t.id !== 'other');
  const usually = before.length === 1 ? 'the month before' : `the ${before.length} months before`;
  const high = types.filter((t) => t.was !== null && t.is > t.was * MORE && t.is - t.was >= WORTH).sort((a, b) => (b.is - b.was) - (a.is - a.was)).slice(0, 2);
  for (const t of high) {
    const one = t.top.cents >= (t.is - t.was) * 0.7;
    found.push({ kind: 'high', text: `${t.title}: ${round(t.is)} in ${name}, ${round(t.is - t.was)} more than ${before.length === 1 ? '' : 'the average of '}${usually}. ${one ? `Most of it is one payment: ${t.top.name}, ${round(t.top.cents)}.` : `Halfway back would leave ${round((t.is - t.was) / 2)} a month.`}` });
  }
  const shops = new Map();
  for (const p of inLast) if (!p.refund && p.cents > 0 && p.cents <= LITTLE && p.category !== 'subscriptions') shops.set(p.name, [...(shops.get(p.name) ?? []), p]);
  for (const [shop, list] of [...shops].filter(([, l]) => l.length >= OFTEN && sum(l) >= WORTH).sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 2)) found.push({ kind: 'little', text: `${shop}: ${list.length} small payments in ${name} came to ${round(sum(list))}. One in four less would leave ${round(sum(list) / 4)} a month.` });
  const subs = inLast.filter((p) => p.category === 'subscriptions' && !p.refund);
  if (subs.length > 1) found.push({ kind: 'repeat', text: `Subscriptions: ${new Set(subs.map((p) => p.name)).size} of them, ${round(sum(subs))} in ${name}. Is there one you no longer use?` });
  for (const r of data.every_month.filter((x) => x.changed > 0).sort((a, b) => b.changed - a.changed).slice(0, 1)) found.push({ kind: 'repeat', text: `${r.name} went up by ${dollars(r.changed)}, to ${dollars(r.cents)}.` });
  const room = types.filter((t) => t.was !== null && t.was > t.is * MORE && t.was - t.is >= WORTH).sort((a, b) => (b.was - b.is) - (a.was - a.is))[0];
  if (room) found.push({ kind: 'room', text: `${room.title}: ${round(room.was - room.is)} less in ${name} than ${before.length === 1 ? '' : 'the average of '}${usually}. That is room to save, or to stretch elsewhere.` });
  return found;
}
