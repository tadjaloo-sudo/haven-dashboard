// Shared bills (D80): what part of a bill is the person's own. The page and
// Haven's functions use the same rules. Only arithmetic, in whole cents.
//
// A share: { name, key, from: YYYY-MM-DD, mode, cents, total, percent, every }
//   fixed    cents of each payment are the person's; total is the whole bill, if known; every: week or month
//   percent  percent of each payment
//   off      not theirs: nothing counts
//   all      counts in full again
// A later share for the same name takes over from its first day; earlier payments keep the one before.

export const MODES = ['fixed', 'percent', 'off', 'all'];
export const keyOf = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const DAY = 86_400_000;
const money = (cents) => `$${Math.floor(cents / 100).toLocaleString('en-US')}.${String(cents % 100).padStart(2, '0')}`;

// "Oak Edison" and "OakEdison" are one company
const squeeze = (key) => key.replaceAll(' ', '');
const sameKey = (a, b) => squeeze(a) === squeeze(b);
// Whole words of the name that are the key when joined
export const holds = (text, key) => {
  const words = text.split(' '), wanted = squeeze(key);
  return words.some((_, i) => { let joined = ''; for (let j = i; j < words.length && joined.length < wanted.length; j++) { joined += words[j]; if (joined === wanted) return true; } return false; });
};
// "Maple Daycare" also finds "Maple Daycare Center" and "MAPLEDAYCARE"
const matching = (shares, name) => {
  const text = keyOf(name);
  const found = shares.filter((s) => s.key && holds(text, s.key));
  const longest = found.reduce((n, s) => Math.max(n, squeeze(s.key).length), 0);
  return found.filter((s) => squeeze(s.key).length === longest).sort((a, b) => a.from.localeCompare(b.from));
};
export const shareOn = (shares, name, day) => matching(shares, name).filter((s) => s.from <= day).at(-1) ?? null;
export const newestShare = (shares, name) => matching(shares, name).at(-1) ?? null;
export const newestShares = (shares) => shares.filter((s, i) => shares.findIndex((x) => sameKey(x.key, s.key)) === i).map(({ key }) => shares.filter((s) => sameKey(s.key, key)).sort((a, b) => a.from.localeCompare(b.from)).at(-1)).sort((a, b) => a.name.localeCompare(b.name));

// -> { cents: the person's own part, changed: true if the amount isn't one that is known }
export function partOf(share, cents) {
  if (!share || share.mode === 'all') return { cents, changed: false };
  if (share.mode === 'off') return { cents: 0, changed: false };
  if (share.mode === 'percent') return { cents: Math.round((cents * share.percent) / 100), changed: false };
  // Some companies write one receipt for each payer, others one for everything.
  if (cents === share.cents) return { cents, changed: false };
  if (share.total === null) return { cents: Math.min(cents, share.cents), changed: false };
  if (cents === share.total) return { cents: share.cents, changed: false };
  if (cents === share.total - share.cents) return { cents: 0, changed: false }; // the other person's
  return { cents: Math.min(cents, share.cents), changed: true };
}

// What the person pays in a usual month from now on. wholeMean: the whole bill in a usual month
export function monthly(share, wholeMean) {
  if (share.mode === 'off') return 0;
  if (share.mode === 'percent') return Math.round((wholeMean * share.percent) / 100);
  return share.mode === 'fixed' ? Math.round(share.every === 'week' ? (share.cents * 52) / 12 : share.cents) : wholeMean;
}

export function shareText(s) {
  if (s.mode === 'off') return 'Not counted';
  if (s.mode === 'all') return 'Counted in full';
  if (s.mode === 'percent') return `Your share: ${s.percent}%`;
  return `Your share: ${money(s.cents)}${s.total === null ? '' : ` of ${money(s.total)}`}, every ${s.every}`;
}

// data: the answer of moneyView() -> the same with only the person's own part counted.
// Each payment and bill that is shared keeps the whole amount as `whole`.
export function withShares(data) {
  const shares = data.shares ?? [];
  if (!shares.length) return { ...data, others: [], share_asks: [] };
  const part = (p, day) => {
    const share = p.currency === '$' && !p.card ? shareOn(shares, p.name, day) : null;
    if (share?.mode === 'off') return { ...p, cents: 0, whole: p.cents, share: 'off' };
    if (p.cents <= 0) return p;
    if (!share || share.mode === 'all') return p;
    const { cents, changed } = partOf(share, p.cents);
    return { ...p, cents, whole: p.cents, share: share.mode, ...(changed && { changed: true }) };
  };
  const all = data.payments.map((p) => part(p, p.day)), payments = all.filter((p) => p.share !== 'off');
  // Paid for someone else (D91): in no total, and shown apart with the whole amount
  const others = all.filter((p) => p.share === 'off').map((p) => ({ ...p, cents: p.whole }));
  // A bill the person said they paid, whose receipt came with another amount, such as one for each payer.
  // It was sent after the bill was; last week's receipt isn't this week's.
  const after = (r, p) => (r.sent && p.sent ? Date.parse(r.sent) > Date.parse(p.sent) : r.day >= p.day);
  const twice = (p) => {
    const share = p.confirmed && p.share ? shareOn(shares, p.name, p.day) : null;
    return share && payments.some((r) => !r.confirmed && r.cents > 0 && after(r, p) && shareOn(shares, r.name, r.day)?.key === share.key && Math.abs(Date.parse(r.day) - Date.parse(p.day)) <= (share.every === 'week' ? 4 : 10) * DAY);
  };
  const counted = payments.filter((p) => !twice(p));
  const bills = data.to_pay.map((b) => (b.cents === null ? (shareOn(shares, b.name, b.day ?? data.today)?.mode === 'off' ? { ...b, share: 'off' } : b) : part(b, b.day ?? data.today))).filter((b) => b.share !== 'off');
  // One question for each company, about the newest amount that isn't known
  const asks = newestShares(shares).filter((s) => s.mode === 'fixed' && s.total !== null).flatMap((s) => {
    const last = [...counted, ...bills].filter((p) => p.whole && (p.day ?? data.today) >= s.from && shareOn(shares, p.name, p.day ?? data.today) === s && (p.whole !== s.cents && p.whole !== s.total - s.cents)).sort((a, b) => (b.day ?? data.today).localeCompare(a.day ?? data.today))[0];
    return last?.changed ? [{ share: s, whole: last.whole, day: last.day ?? data.today }] : [];
  });
  const monthlies = data.every_month.flatMap((r) => {
    const share = shareOn(shares, r.name, data.today);
    return share?.mode === 'off' ? [] : [share && share.mode !== 'all' ? { ...r, cents: partOf(share, r.cents).cents, whole: r.cents } : r];
  });
  return { ...data, payments: counted, others, to_pay: bills, every_month: monthlies, share_asks: asks };
}

// Open bills for the To do list and the morning email: with the person's part, and without what isn't theirs.
// rows: of email_items
export function billsWithShares(rows, shares, today) {
  return shares.length === 0 ? rows : rows.flatMap((r) => {
    if (r.kind !== 'bill' || r.card) return [r];
    const share = shareOn(shares, r.name, r.item_date ?? today);
    if (!share || share.mode === 'all') return [r];
    if (share.mode === 'off') return r.done_at ? [r] : [];
    const m = /^\$?(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{2}))?$/.exec(r.amount ?? '');
    if (!m) return [{ ...r, shared: true }];
    const whole = Number(m[1].replaceAll(',', '')) * 100 + Number(m[2] ?? 0), { cents } = partOf(share, whole);
    return [{ ...r, shared: true, your_share: cents === whole ? money(cents) : `${money(cents)} of ${money(whole)}` }];
  });
}
