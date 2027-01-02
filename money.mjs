// The Money page (D76): what the emails say was paid, by month, next to the
// person's own budget. Every sum is made here by code, in whole cents.

import { PAYDAYS, adviceNote, adviceText, advise } from './advice.mjs';
import { acknowledge, cardName, cardsDue, passedText, sayPaid, waitsUntil } from './cards.mjs';
import { pictureOf, whereToLook } from './picture.mjs';
import { safeToSpend } from './spend.mjs';
import { newestShare, newestShares, shareText, withShares } from './shares.mjs';
import { emailButtons, readAmount } from './todo.mjs';

export const dollars = (cents, currency = '$') => `${cents < 0 ? '-' : ''}${currency}${Math.floor(Math.abs(cents) / 100).toLocaleString('en-US')}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
export const NEAR = 80; // percent of a budget from which Haven says so
const key = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sum = (list) => list.reduce((n, p) => n + p.cents, 0);
const titleOf = (month) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T00:00:00Z`));
const monthBefore = (month) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

// Every month from this one back to the oldest payment, also those without any
export function monthsOf(data) {
  const now = data.today.slice(0, 7), oldest = data.payments.reduce((m, p) => (p.day.slice(0, 7) < m ? p.day.slice(0, 7) : m), now);
  const months = [now];
  while (months.at(-1) > oldest && months.length < 24) months.push(monthBefore(months.at(-1)));
  return months;
}

// -> { percent, level: 'ok' | 'near' | 'full' | 'over', text }
export function budgetLine(spent, budget) {
  const percent = Math.floor((Math.max(spent, 0) / budget) * 100);
  const left = budget - spent;
  return { percent, level: left < 0 ? 'over' : left === 0 ? 'full' : percent >= NEAR ? 'near' : 'ok', text: left < 0 ? `${dollars(-left)} over your ${dollars(budget)} budget` : `${dollars(left)} left of ${dollars(budget)}` };
}

// data: the answer of moneyView(). The budget is for this month, so older months are shown without it.
// also: types to list this month even while nothing was paid, so that the totals and the plan name the same ones
export function monthOf(data, month, also = []) {
  const of = data.payments.filter((p) => p.day.startsWith(month)), counted = of.filter((p) => p.currency === '$' && !p.card);
  const toCards = of.filter((p) => p.currency === '$' && p.card), names = [...new Set(toCards.map((p) => p.name))];
  const current = month === data.today.slice(0, 7);
  const budget = (id, spent) => (current && data.budgets[id] ? budgetLine(spent, data.budgets[id]) : null);
  const total = sum(counted);
  return {
    month, title: titleOf(month), current, total, budget: budget('total', total),
    groups: Object.entries(data.categories).map(([id, name]) => {
      const items = counted.filter((p) => p.category === id), cents = sum(items);
      return { id, name, cents, items, budget: budget(id, cents) };
    }).filter((g) => g.items.length || g.budget || (current && also.includes(g.id))).sort((a, b) => b.cents - a.cents),
    // Paid to credit cards: never part of the total, because what was bought with them counts there
    cards: { cents: sum(toCards), budget: budget('cards', sum(toCards)), by: names.map((name) => ({ name, cents: sum(toCards.filter((p) => p.name === name)), items: toCards.filter((p) => p.name === name) })) },
    other_currency: of.filter((p) => p.currency !== '$'),
  };
}

// What to say on the first page and count on the tab: a budget that is nearly or fully used
export function budgetSigns(data) {
  if (!data) return [];
  const m = monthOf(data, data.today.slice(0, 7));
  return [{ name: 'This month', budget: m.budget }, ...m.groups, { name: 'Credit cards', budget: m.cards.budget }].filter((x) => x.budget && x.budget.level !== 'ok')
    .map((x) => ({ name: x.name, level: x.budget.level, text: `${x.name}: ${x.budget.level === 'near' ? `${x.budget.percent}% of the budget is used, ${x.budget.text}` : x.budget.level === 'full' ? 'the whole budget is used' : x.budget.text}.` }));
}

// load(): asks Haven -> the answer of moneyView(). save(change): keeps a budget or a type, or throws.
// saved(): the last answer kept on this device, or null
// changed(): something the rest of the page shows changed. account(): the person's address, or null
export function createMoney({ $, el, load, saved = () => null, save, changed = () => {}, account = () => null, bank = null, clock = () => '', lock = null, isOpen = () => true, folds = globalThis.localStorage }) {
  let data = null, problem = false, month = null, editing = null, planning = null, sharing = null, said = '', locking = null, backup = null, trying = '', lockSaid = '', reading = null, linking = null, bankBusy = false, bankSaid = '', bankAt = 'money', removing = null, cardSaid = '', cardFailed = null, page = 'now', shownMonth = null, backTo = null;
  const opened = new Set();
  // Which parts of the page are open stays on this device: only their names, nothing of what is in them.
  const FOLDS = 'haven-money-folds';
  const unfolded = new Set((() => { try { return JSON.parse(folds?.getItem(FOLDS) ?? '[]'); } catch { return []; } })());
  const button = (className, text, onClick) => { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };

  const bar = (budget) => {
    const track = el('span', `budget-bar ${budget.level}`), fill = el('span', '');
    fill.style.setProperty('width', `${Math.min(budget.percent, 100)}%`);
    track.append(fill);
    track.setAttribute('aria-hidden', 'true');
    return el('span', 'budget', track, el('span', `budget-text ${budget.level}`, `${budget.level === 'near' ? `${budget.percent}% used: ` : ''}${budget.text}`));
  };

  async function setCategory(p, category) {
    const same = data.payments.filter((x) => key(x.name) === key(p.name)), before = same.map((x) => x.category);
    same.forEach((x) => { x.category = category; });
    opened.add(`${shownMonth ?? data.today.slice(0, 7)}${category}`);
    said = category === 'none' ? `${p.name} isn't counted any more.` : `${p.name} is now under ${data.categories[category]}, also from now on.`;
    draw();
    changed();
    try { await save({ money_name: p.name, category }); if (category === 'none' || before.includes('none')) { await read(); draw(); changed(); } } catch {
      same.forEach((x, i) => { x.category = before[i]; });
      said = 'That could not be saved. Try again in a minute.';
      draw();
      changed();
    }
  }
  function typeOf(p) {
    const select = el('select', '', ...Object.entries({ ...data.categories, ...(data.bank?.banks.length && { none: 'Not spending' }) }).map(([id, name]) => { const o = el('option', '', name); o.value = id; return o; }));
    select.value = p.category;
    select.setAttribute('aria-label', `Type of ${p.name}`);
    select.addEventListener('change', () => setCategory(p, select.value));
    return el('label', 'money-type', 'Type', select);
  }
  const payment = (p) => el('li', `payment${p.refund ? ' back' : ''}`,
    el('p', 'money-row', el('strong', '', p.name), el('span', '', dollars(p.cents, p.currency))),
    el('p', 'place', [p.date, p.refund && 'Money back', p.confirmed && !p.bank && 'You said it is paid', p.bank && 'Seen at your bank', p.not_seen && 'Only in an email, not seen at a connected bank', p.whole && (p.share === 'off' ? `Not counted: ${dollars(p.whole)}` : p.cents === 0 ? `Someone else's part: ${dollars(p.whole)}` : p.cents === p.whole ? 'Your share' : `Your share of ${dollars(p.whole)}`), p.twice && 'Same amount on or near this day: maybe counted twice'].filter(Boolean).join('. ')),
    el('div', 'money-tools', !p.card && typeOf(p), !p.card && !p.refund && button('quiet', p.whole ? 'Change share' : 'Shared or not mine?', () => startShare(p.name, p.whole ?? p.cents)), emailButtons(el, { id: p.email, title: p.name, account: account() })));
  function group(id, name, total, items, budget = null, line = payment, note = null) {
    const row = el('span', 'money-row', el('span', '', name), el('span', '', total));
    if (!items.length) return el('div', 'money-group empty', row, budget && bar(budget));
    const box = el('details', 'more money-group', el('summary', '', el('span', 'money-head', row, budget && bar(budget))), note && el('p', 'place', note), el('ul', 'payments', ...items.map(line)));
    box.open = opened.has(id);
    box.addEventListener('toggle', () => { if (box.open) opened.add(id); else opened.delete(id); });
    return box;
  }
  // A part that folds to one line. must: open whatever was chosen, while something is being done in it
  function fold(id, head, parts, must = false, className = 'more part') {
    const box = el('details', className, el('summary', '', el('span', 'money-head', head)), ...parts);
    box.open = must || unfolded.has(id);
    box.addEventListener('toggle', () => {
      if (box.open === unfolded.has(id) || (must && box.open)) return;
      if (box.open) unfolded.add(id); else unfolded.delete(id);
      try { folds?.setItem(FOLDS, JSON.stringify([...unfolded])); } catch { /* then it starts folded next time */ }
    });
    return box;
  }
  const line = (text, value = '') => el('span', 'money-row', el('span', '', text), el('span', '', value));
  const bill = (b) => el('li', 'payment',
    el('p', 'money-row', el('strong', '', b.name), el('span', '', b.cents === null ? 'No amount' : dollars(b.cents, b.currency))),
    el('p', b.late && !b.looks_paid ? 'overdue' : 'place', `${b.whole && b.whole !== b.cents ? `Your share of ${dollars(b.whole)}. ` : ''}${b.due}${b.card && b.minimum ? `. At least ${dollars(b.minimum)}` : ''}${b.looks_paid ? '. A receipt came, so it is not in this total' : b.late ? '. That day has passed, and Haven hasn\'t seen that it is paid' : ''}`));

  // The budget box: one amount for the whole month, and one for each type if wanted
  function budgetBox() {
    if (!editing) return button('', Object.keys(data.budgets).length ? 'Change budget' : 'Set my own amounts', () => { editing = Object.fromEntries(['total', 'cards', ...Object.keys(data.categories)].map((id) => [id, data.budgets[id] ? dollars(data.budgets[id]).slice(1).replace(/\.00$/, '') : ''])); said = ''; draw(); $('budget-total').focus(); });
    const field = (id, name) => {
      const input = el('input'), label = el('label', '', name);
      Object.assign(input, { id: `budget-${id}`, inputMode: 'decimal', value: editing[id], placeholder: 'No limit', autocomplete: 'off' });
      input.addEventListener('input', () => { editing[id] = input.value; });
      label.htmlFor = input.id;
      return el('div', 'budget-field', label, el('span', '', '$'), input);
    };
    const form = el('form', 'budget-form', el('h3', '', 'Budget for a month'), field('total', 'All spending'), field('cards', 'Paid to credit cards'), el('p', 'place', 'By type, only if you want. Leave empty for no limit.'),
      ...Object.entries(data.categories).map(([id, name]) => field(id, name)),
      el('div', 'actions', el('button', '', 'Save'), button('quiet', 'Cancel', () => { editing = null; said = ''; draw(); })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const read = Object.entries(editing).map(([id, text]) => [id, readAmount(text)]);
      const wrong = read.find(([, cents]) => cents === undefined);
      if (wrong) { said = 'Write an amount of $1 or more, such as 400 or 85.50, or leave it empty.'; draw(); $(`budget-${wrong[0]}`).focus(); return; }
      const before = data.budgets;
      data.budgets = Object.fromEntries(read.filter(([, cents]) => cents !== null));
      const kept = editing;
      editing = null;
      said = 'Budget saved.';
      draw();
      changed();
      try { await save({ budgets: Object.fromEntries(read) }); } catch { data.budgets = before; editing = kept; said = 'The budget could not be saved. Try again in a minute.'; draw(); changed(); }
    });
    return form;
  }

  // Income, saving and old card balances, as the person types them in. Then what could be spent.
  const FIELDS = [['income', 'What you take home each time you are paid', 'After taxes. Only your own pay if only your part of shared bills counts here.'], ['debt', 'Extra each month for old card balances', 'Only if you still owe from earlier months.']];
  const PAID = [['week', 'Every week'], ['two_weeks', 'Every 2 weeks'], ['twice_a_month', 'Twice a month'], ['month', 'Once a month']];
  // Only names to start with. A line without an amount isn't kept.
  const FIRST_POTS = ['Regular savings', 'Travel savings', '529 for college', 'Business savings', 'Goodies savings'];
  function startPlan() {
    backTo = page;
    page = 'spending';
    const p = data.plan, every = p?.every ?? 'two_weeks';
    const pots = p?.savings?.length ? p.savings : p?.save ? [{ name: 'Savings', cents: Math.round(p.save / PAYDAYS[every]), for: null }] : [];
    planning = { income: plainAmount(p?.income), debt: plainAmount(p?.debt), every, pots: pots.length ? pots.map((s) => ({ name: s.name, amount: plainAmount(s.cents), for: s.for ?? '' })) : FIRST_POTS.map((name) => ({ name, amount: '', for: name.startsWith('Travel') ? 'travel' : '' })) };
    said = '';
    draw();
    $('plan-income').focus();
  }
  function potFields() {
    const small = (pot, id, name, input, onChange, event = 'input') => { input.id = id; input.setAttribute('aria-label', name); input.addEventListener(event, () => onChange(input.value)); return input; };
    return [el('h3', '', 'Your savings'), el('p', 'place', 'How much goes to each one every time you are paid. Leave out what is taken from your pay before you get it.'),
      ...planning.pots.map((pot, i) => {
        const what = pot.name || `Savings ${i + 1}`;
        const name = small(pot, `pot-name-${i}`, 'Name', Object.assign(el('input'), { value: pot.name, autocomplete: 'off', placeholder: 'Name' }), (v) => { pot.name = v; });
        const amount = small(pot, `pot-amount-${i}`, `${what}: amount each payday`, Object.assign(el('input'), { value: pot.amount, inputMode: 'decimal', autocomplete: 'off', placeholder: '0' }), (v) => { pot.amount = v; });
        const use = el('select', '', ...[['', 'Stays saved'], ...Object.entries(data.categories).map(([id, text]) => [id, `To spend on: ${text}`])].map(([value, text]) => { const o = el('option', '', text); o.value = value; return o; }));
        small(pot, `pot-for-${i}`, `${what}: what it is for`, use, (v) => { pot.for = v; }, 'change');
        use.value = pot.for;
        const away = button('quiet', 'Remove', () => { planning.pots.splice(i, 1); draw(); $('pot-add').focus(); });
        away.setAttribute('aria-label', `Remove ${what}`);
        return el('div', 'pot', name, el('span', '', '$'), amount, use, away);
      }),
      ...(planning.pots.length < 12 ? [(() => { const b = button('', 'Add another', () => { planning.pots.push({ name: '', amount: '', for: '' }); draw(); $(`pot-name-${planning.pots.length - 1}`).focus(); }); b.id = 'pot-add'; return el('div', 'add', b); })()] : []),
      el('p', 'place', 'If you leave them all empty, Haven aims to save 20%.')];
  }
  function payday() {
    const select = el('select', '', ...PAID.map(([value, text]) => { const o = el('option', '', text); o.value = value; return o; })), label = el('label', '', 'How often are you paid?');
    Object.assign(select, { id: 'plan-every', value: planning.every });
    label.htmlFor = select.id;
    select.addEventListener('change', () => { planning.every = select.value; });
    return el('div', 'share-field', label, select);
  }
  function planForm() {
    const form = el('form', 'budget-form', el('h3', '', 'Your pay'), ...FIELDS.flatMap(([id, name, hint]) => {
      const input = el('input'), label = el('label', '', name);
      Object.assign(input, { id: `plan-${id}`, inputMode: 'decimal', value: planning[id], placeholder: id === 'income' ? '' : 'Optional', autocomplete: 'off' });
      input.addEventListener('input', () => { planning[id] = input.value; });
      label.htmlFor = input.id;
      return [el('div', 'budget-field', label, el('span', '', '$'), input), el('p', 'place', hint), ...(id === 'income' ? [payday(), ...potFields()] : [])];
    }), el('p', 'place', 'Only you can see this. It is not in any email or notification.'),
    el('div', 'actions', el('button', '', 'Save'), button('quiet', 'Cancel', () => { planning = null; page = backTo ?? page; said = ''; draw(); }), data.plan && button('quiet', 'Delete', () => keepPlan(null))));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const read = Object.fromEntries(FIELDS.map(([id]) => [id, readAmount(planning[id], id === 'income' ? 100 : 0)]));
      const wrong = FIELDS.find(([id]) => read[id] === undefined || (id === 'income' && read[id] === null));
      if (wrong) { said = wrong[0] === 'income' ? 'Write what you take home, such as 2,100.' : 'Write an amount such as 150, or leave it empty.'; draw(); $(`plan-${wrong[0]}`).focus(); return; }
      const pots = planning.pots.map((s, i) => ({ i, name: s.name.trim(), cents: readAmount(s.amount), for: s.for || null })).filter((s) => s.cents !== null);
      const bad = pots.find((s) => s.cents === undefined || !s.name);
      if (bad) { said = bad.name ? 'Write an amount of $1 or more, such as 150, or leave it empty.' : 'Give this one a name.'; draw(); $(`pot-${bad.name ? 'amount' : 'name'}-${bad.i}`).focus(); return; }
      keepPlan({ ...read, save: null, every: planning.every, savings: pots.map(({ i, ...s }) => s) });
    });
    return form;
  }
  async function keepPlan(plan) {
    const before = data.plan, kept = planning;
    data.plan = plan;
    planning = null;
    page = backTo ?? page;
    said = plan ? 'Saved.' : 'Deleted.';
    draw();
    try { await save({ plan }); } catch { data.plan = before; planning = kept; page = 'spending'; said = 'That could not be saved. Try again in a minute.'; draw(); }
  }
  async function useAdvice(a) {
    const before = data.budgets, next = { ...Object.fromEntries(Object.keys(data.categories).map((id) => [id, null])), ...Object.fromEntries(a.rows.filter((r) => r.suggested >= 100).map((r) => [r.id, r.suggested])), ...(a.suggested >= 100 && { total: a.suggested }) };
    data.budgets = { ...(before.cards && { cards: before.cards }), ...Object.fromEntries(Object.entries(next).filter(([, cents]) => cents !== null)) };
    said = 'This is your budget now. You can change it at any time.';
    draw();
    changed();
    $('money-said').scrollIntoView({ block: 'center' });
    try { await save({ budgets: next }); } catch { data.budgets = before; said = 'The budget could not be saved. Try again in a minute.'; draw(); changed(); }
  }
  // What goes to savings on each payday, and whether that fits
  function setAside(a) {
    const whole = (cents) => dollars(Math.round(cents / 100) * 100).replace(/\.00$/, ''), paid = data.plan.savings.reduce((n, s) => n + s.cents, 0);
    const often = { week: 'every week', two_weeks: 'every 2 weeks', twice_a_month: 'twice a month', month: 'once a month' }[data.plan.every];
    return [el('h3', '', 'Set aside each payday'), el('ul', 'payments', ...a.pots.map((s) => el('li', 'payment', el('p', 'money-row', el('strong', '', s.name), el('span', '', dollars(s.cents))), s.for && el('p', 'place', `Pays for ${data.categories[s.for]} later`)))),
      el('p', 'money-row', el('strong', '', 'In all'), el('strong', '', dollars(paid))),
      el('p', 'place', `Paid ${often}: about ${whole(a.goal)} a month.`),
      ...(a.save < a.goal - 100 ? [el('p', 'hint', `That is about ${whole(a.goal - Math.max(0, a.save))} a month more than fits next to your bills and spending. Save less, or trim more.`)] : [])];
  }
  function planPart() {
    const start = (text) => button('', text, startPlan);
    if (planning) return [planForm()];
    if (!data.plan) return [el('p', '', 'Tell Haven what you take home and what you save, and it works out what you could spend on each type and still have something left.'), el('div', 'actions', start('Add my income'))];
    const a = advise(withShares(data), data.plan);
    if (!a) return [el('p', '', 'Haven needs one whole month of payments first.'), el('div', 'actions', start('Change'))];
    const t = adviceText(a, dollars), words = { ok: 'Fits', near: 'A little high', over: 'Too high' };
    const table = el('table', 'plan', el('thead', '', el('tr', '', ...['Type', 'Usually', 'Could be'].map((h) => el('th', '', h)))),
      el('tbody', '', ...a.rows.map((r) => el('tr', '', el('th', '', r.name, el('span', `level ${r.level}`, words[r.level])), el('td', '', dollars(Math.round(r.usual / 100) * 100).replace(/\.00$/, '')), el('td', '', dollars(r.suggested).replace(/\.00$/, ''))))));
    const names = a.months.map((x) => titleOf(x).split(' ')[0]);
    const usually = names.length > 1 ? `the average of ${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `what ${names[0]} came to`;
    return [
      el('p', `state ${a.level}`, el('strong', '', t.state), t.line),
      el('ul', 'tips', ...t.tips.map((x) => el('li', '', x))), table,
      el('p', 'place', `"Usually" is ${usually}. The totals at the top are only this month.`),
      ...a.once.map(({ name, payment: p }) => el('p', 'place', `Not in the plan: ${name}. There was only one payment in that time, ${dollars(p.cents)} to ${p.name} on ${p.date}. Wrong type? Change it under ${titleOf(p.day.slice(0, 7))}.`)),
      ...(a.pots.length ? setAside(a) : []),
      el('p', '', `With this plan about ${dollars(Math.max(0, Math.round(a.save / 100) * 100)).replace(/\.00$/, '')} is left to save each month${a.debt ? `, after about ${dollars(Math.round(a.debt / 100) * 100).replace(/\.00$/, '')} extra for credit cards` : ''}.`),
      a.cards > 0 && el('p', 'place', `About ${dollars(Math.round(a.cards / 100) * 100).replace(/\.00$/, '')} a month goes to credit cards. ${a.unseen ? `That is ${dollars(Math.round(a.unseen / 100) * 100).replace(/\.00$/, '')} more than Haven can see purchases for: store purchases, interest or old balances. The plan counts that part.` : 'It isn\'t added here, because what you bought with them is.'}`),
      el('div', 'actions', button('go', 'Use this as my budget', () => useAdvice(a)), start('Change my numbers')),
      el('p', 'note', t.rule), el('p', 'note', adviceNote(data.bank?.banks.length))].filter(Boolean);
  }

  // The person's part of a shared bill (D80)
  const plainAmount = (cents) => (cents == null ? '' : dollars(cents).slice(1).replace(/\.00$/, ''));
  function startShare(name = '', whole = null) {
    page = 'spending';
    const old = newestShare(data.shares ?? [], name);
    sharing = old && old.mode !== 'all' ? { name: old.name, mode: old.mode, cents: plainAmount(old.cents), total: plainAmount(old.total), percent: String(old.percent ?? 50), every: old.every ?? 'month', from: data.today, known: true }
      : { name, mode: 'percent', cents: '', total: plainAmount(whole), percent: '50', every: 'month', from: `${data.today.slice(0, 7)}-01`, known: Boolean(name) };
    said = '';
    draw();
    $('share-form').scrollIntoView({ block: 'center' });
    $(sharing.known ? 'share-mode' : 'share-name').focus();
  }
  const SHARE_MODES = [['percent', 'I pay a part, in percent'], ['fixed', 'I pay a fixed amount'], ['off', 'Not mine: stop counting it'], ['all', 'I pay all of it']];
  function shareForm() {
    const line = (id, name, sign, extra = {}) => {
      const input = el('input'), label = el('label', '', name);
      Object.assign(input, { id: `share-${id}`, value: sharing[id], autocomplete: 'off', ...extra });
      input.addEventListener('input', () => { sharing[id] = input.value; });
      label.htmlFor = input.id;
      return el('div', 'budget-field', label, el('span', '', sign), input);
    };
    const choose = (id, name, options) => {
      const select = el('select', '', ...options.map(([value, text]) => { const o = el('option', '', text); o.value = value; return o; })), label = el('label', '', name);
      Object.assign(select, { id: `share-${id}`, value: sharing[id] });
      label.htmlFor = select.id;
      select.addEventListener('change', () => { sharing[id] = select.value; draw(); $(`share-${id}`).focus(); });
      return el('div', 'share-field', label, select);
    };
    const number = { inputMode: 'decimal' };
    const form = el('form', 'budget-form', el('h3', '', 'Your share'), line('name', 'Company, as in its emails', '', { inputMode: 'text' }), choose('mode', 'What do you pay?', SHARE_MODES),
      ...(sharing.mode === 'percent' ? [line('percent', 'Your part', '%', { inputMode: 'numeric' })] : []),
      ...(sharing.mode === 'fixed' ? [line('cents', 'Your part', '$', number), line('total', 'The whole bill', '$', { ...number, placeholder: 'Optional' }), choose('every', 'How often?', [['week', 'Every week'], ['month', 'Every month']]), el('p', 'place', 'With the whole bill, Haven tells you when it changes.')] : []),
      line('from', 'From this day on', '', { type: 'date' }), el('p', 'place', 'Earlier payments stay as they are.'),
      el('div', 'actions', el('button', '', 'Save'), button('quiet', 'Cancel', () => { sharing = null; said = ''; draw(); })));
    form.id = 'share-form';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const percent = Number(sharing.percent), fixed = sharing.mode === 'fixed', cents = fixed ? readAmount(sharing.cents) : null, total = fixed ? readAmount(sharing.total) : null;
      const wrong = key(sharing.name).length < 2 ? ['name', 'Write the name of the company.'] : sharing.mode === 'percent' && !(Number.isInteger(percent) && percent >= 1 && percent <= 99) ? ['percent', 'Write a whole number from 1 to 99.']
        : fixed && !cents ? ['cents', 'Write your part, such as 120 or 85.50.'] : fixed && (total === undefined || (total !== null && total < cents)) ? ['total', 'The whole bill can\'t be less than your part. Leave it empty if you don\'t know it.'] : !sharing.from ? ['from', 'Pick a day.'] : null;
      if (wrong) { said = wrong[1]; draw(); $(`share-${wrong[0]}`).focus(); return; }
      keepShare({ name: sharing.name.trim(), from: sharing.from, mode: sharing.mode, cents, total, percent: sharing.mode === 'percent' ? percent : null, every: fixed ? sharing.every : null });
    });
    return form;
  }
  async function keepShare(share) {
    const before = data.shares, kept = sharing, next = { ...share, key: key(share.name) };
    data.shares = [...(before ?? []).filter((s) => !(s.key === next.key && s.from === next.from)), next];
    sharing = null;
    said = `Saved: ${share.name}. ${shareText(next)}.`;
    draw();
    changed();
    $('money-said').scrollIntoView({ block: 'center' });
    try { await save({ share }); } catch { data.shares = before; sharing = kept; said = 'That could not be saved. Try again in a minute.'; draw(); changed(); }
  }
  function sharePart(shown) {
    const list = newestShares(data.shares ?? []).filter((s) => !['all', 'off'].includes(s.mode));
    return [el('h2', '', 'Shared bills'),
      ...(list.length ? [el('ul', 'payments', ...list.map((s) => el('li', 'payment', el('p', '', el('strong', '', s.name)), el('p', 'place', `${shareText(s)}${s.from > data.today ? `, from ${s.from.slice(5)}-${s.from.slice(0, 4)}` : ''}`), button('quiet', 'Change', () => startShare(s.name)))))] : [el('p', '', 'Does someone else pay part of a bill? Then only your part counts.')]),
      sharing ? shareForm() : el('div', 'actions', button('', 'Add a shared bill', () => startShare()))];
  }
  // What the person pays for someone else, with that person's money (D91)
  function othersPart(shown, month, current) {
    const list = newestShares(data.shares ?? []).filter((s) => s.mode === 'off'), paid = shown.others.filter((p) => p.day.startsWith(month));
    if (!paid.length && !(current && list.length)) return [];
    return [fold('others', line('Paid for someone else', paid.length ? dollars(sum(paid)) : ''), [
      el('p', 'place', 'Not yours, so not in your spending, budget, plan or bills.'),
      paid.length > 0 && el('ul', 'payments', ...paid.map(payment)),
      ...(current ? [el('ul', 'payments', ...list.map((s) => el('li', 'payment money-row', el('strong', '', s.name), button('quiet', 'Change', () => startShare(s.name))))),
        el('div', 'actions', button('', 'Add a company', () => { startShare(); sharing.mode = 'off'; sharing.from = `${monthsOf(data).at(-1)}-01`; draw(); $('share-name').focus(); }))] : []),
    ].filter(Boolean))];
  }
  // A new amount is never assumed to be split the same way.
  const shareAsk = ({ share, whole, day }) => el('div', 'hint', `${share.name}: ${dollars(whole)}, not the usual ${dollars(share.total)}. Is your share still ${dollars(share.cents)}?`,
    button('', 'Yes, still the same', () => { const { key: k, ...same } = share; keepShare({ ...same, total: whole, from: day }); }),
    button('', 'No, change it', () => { startShare(share.name); sharing.total = plainAmount(whole); sharing.from = day; draw(); $('share-cents').focus(); }));

  // Connected banks (D86). linking: { url, sort } of the sign-in at Plaid, once Haven has it
  async function withBank(work, failed) {
    if (bankBusy) return;
    bankBusy = true;
    bankSaid = 'One moment…';
    draw();
    try { bankSaid = await work() ?? ''; } catch (error) { bankSaid = error.message === 'offline' ? 'That needs internet.' : failed; }
    bankBusy = false;
    draw();
    changed();
  }
  // ask: { sort: 'investments' }, { again: id } or { again: id, choose: true }; nothing for another bank or card
  const connect = (ask = {}) => { bankAt = ask.again ? sortOf(ask.again) : ask.sort; return withBank(async () => {
    const { url, result } = await bank({ start: true, ...ask });
    if (result === 'connected') { linking = null; await read(); return 'Your last sign-in was done already, so it is connected now.'; }
    linking = { url, sort: bankAt };
  }, 'Plaid could not be reached. Try again in a minute.'); };
  const sortOf = (id) => (data.bank.investments.some((b) => b.id === id) ? 'investments' : 'money');
  const finish = () => withBank(async () => {
    const { result } = await bank({ finish: true });
    if (result === 'waiting') return 'Plaid says you are not done yet. Finish there, then tap this again.';
    linking = null;
    delete data.bank.pending;
    await read();
    return result === 'connected' ? 'Connected. It can take a few minutes until everything is there: tap Read now later.' : 'Nothing was connected.';
  }, 'That did not work. Try again in a minute.');
  const MIX = { funds: 'Funds', stocks: 'Stocks', bonds: 'Bonds', crypto: 'Crypto', cash: 'Cash', other: 'Other' };
  const mixOf = (a) => Object.entries(MIX).filter(([id]) => a.mix?.[id]).map(([id, name]) => `${name} ${dollars(a.mix[id], a.currency)}`).join(', ');
  function connected(b) {
    const read = b.read_at_ms && el('span', 'place', `Read ${Date.now() - b.read_at_ms > 64_800_000 ? `${new Date(b.read_at_ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ` : 'at '}${clock(b.read_at_ms)}`);
    const own = b.accounts.filter((a) => a.currency === '$' && a.cents !== null), has = own.filter((a) => !a.card), owes = own.filter((a) => a.card), n = b.accounts.length;
    const head = [line(b.name, has.length ? dollars(sum(has)) : owes.length ? `${dollars(sum(owes))} owed` : ''), el('span', 'place', [b.sign_in && 'Wants a new sign-in', `${n} ${n === 1 ? 'account' : 'accounts'}`, has.length > 0 && owes.length > 0 && `${dollars(sum(owes))} owed on cards`].filter(Boolean).join(' · '))];
    return fold(`bank ${b.id}`, el('span', 'two-lines', ...head), [read, b.sign_in && el('p', 'hint', `${b.name} wants you to sign in again. Until then nothing new comes in.`, button('', 'Sign in again', () => connect({ again: b.id }))),
      el('ul', 'payments', ...b.accounts.map((a) => el('li', 'payment', el('p', 'money-row', el('span', '', `${a.name}${a.last_digits ? ` ··${a.last_digits}` : ''}`), el('strong', '', a.cents === null ? 'No value given' : dollars(a.cents, a.currency))), a.card && el('p', 'place', 'Owed on this card'), a.cash && el('p', 'place', 'Counts as money in your bank accounts, not as an investment'), mixOf(a) && el('p', 'place', mixOf(a))))),
      removing === b.id ? el('div', 'hint', `Stop reading ${b.name}? What came from it is deleted from Haven. Your account itself doesn't change. Connecting it again later uses up one more of the 10 connections Plaid gives for free.`, button('', 'Yes, disconnect', () => withBank(async () => { await bank({ remove: b.id }); removing = null; await read(); return 'Disconnected.'; }, 'That did not work, so it is still connected. Try again in a minute.')), button('', 'Cancel', () => { removing = null; draw(); }))
        : el('div', 'actions', button('quiet', 'Add or remove accounts', () => connect({ again: b.id, choose: true })), button('quiet', 'Disconnect', () => { removing = b.id; draw(); }))].filter(Boolean), removing === b.id, 'more money-group');
  }
  // The sign-in that is under way, or the button to start one. sort: 'money' or 'investments'
  function signIn(sort, text) {
    const busy = linking ?? data.bank.pending, { banks, investments } = data.bank, say = status('bank-said', bankSaid);
    if (busy && busy.sort !== sort) return [];
    if (busy) bankAt = sort;
    if (linking) {
      const open = el('a', 'open-email', 'Open the sign-in at Plaid');
      Object.assign(open, { id: 'bank-link', href: linking.url, target: '_blank', rel: 'noopener noreferrer' });
      const copy = button('quiet', 'Copy link', async () => { try { await navigator.clipboard.writeText(linking.url); bankSaid = 'Copied. Paste it in the browser on your computer.'; } catch { bankSaid = 'Press and hold the link above, then choose Copy Link.'; } draw(); });
      return [el('p', '', 'Sign in on Plaid\'s page, then come back here.'), el('p', '', open), el('p', 'place', 'If the bank\'s own app opens on this phone, use a computer instead: copy the link and open it there. It works for 30 minutes.'), copy, say, el('div', 'actions', button('go', 'I have signed in', finish), button('quiet', 'Cancel', () => { linking = null; delete data.bank.pending; bankSaid = ''; draw(); }))];
    }
    // Money was locked or the page loaded again while the person was at the bank.
    if (busy) return [el('p', '', 'You started to sign in at a bank. Did you finish there?'), say, el('div', 'actions', button('go', 'I have signed in', finish), button('quiet', 'Start again', () => connect(busy.again ? { again: busy.again, choose: true } : { sort })))];
    const readNow = (sort === 'money' ? banks.length > 0 : banks.length === 0 && investments.length > 0) && button('quiet', 'Read now', () => withBank(async () => { const { failed } = await bank({ read: true }); await read(); return failed ? 'Not every account could be read. Try again later.' : 'Up to date.'; }, 'That did not work. Try again in a minute.'));
    return [sort === bankAt && say, el('div', 'actions', button('', text, () => connect({ sort })), readNow)];
  }
  function bankPart() {
    if (!data.bank) return [];
    const { banks, investments } = data.bank, all = [...banks, ...investments], busy = linking ?? data.bank.pending;
    if (!all.length && lock && !lock.isOn()) return [fold('accounts', line('Your accounts'), [el('p', '', data.bank.hidden ? 'Your banks are still connected, but hidden while Money has no lock. Turn the lock on again (at the end of this page) to see or disconnect them.' : 'Once Money is locked with Face ID (at the end of this page), you can connect a bank or card here.')])];
    const worth = investments.flatMap((b) => b.accounts).filter((a) => a.cents !== null && a.currency === '$' && !a.cash), here = (sort) => busy?.sort === sort || (bankAt === sort && Boolean(bankSaid));
    return [
      fold('accounts', line('Your accounts', banks.length ? `${banks.length} connected` : ''), [!banks.length && el('p', '', 'Connect a bank or card, so that Haven also counts what no email tells of. Haven can only look: it can\'t move money, and never sees your password.'), ...banks.map(connected), ...signIn('money', banks.length ? 'Connect another' : 'Connect a bank or card')].filter(Boolean), here('money') || banks.some((b) => b.sign_in || b.id === removing)),
      fold('investments', line('Investments', worth.length ? dollars(sum(worth)) : ''), [el('p', 'place', investments.length ? 'Only to look at: not in your spending, budget or plan. The values are usually from the last day the markets were open.' : 'See what your investment accounts are worth, apart from your spending, budget and plan. Haven can\'t buy or sell anything.'),
        ...investments.map(connected), ...signIn('investments', investments.length ? 'Connect another investment account' : 'Connect an investment account')].filter(Boolean), here('investments') || investments.some((b) => b.sign_in || b.id === removing)),
    ];
  }
  const dateText = (d) => `${d.slice(5)}-${d.slice(0, 4)}`;
  const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 ? `in ${n} days` : null);
  const late = (c) => c.state === 'missing' || c.state === 'unread';
  // "I paid it" (D94) and "Acknowledge" (D96). Shown at once; if it can't be saved, it goes back and the card says so.
  async function setCard(c, field, value, ask, words) {
    const a = data.bank.banks.flatMap((b) => b.accounts).find((x) => x.id === c.id), before = a[field];
    cardFailed = null;
    a[field] = value(a);
    cardSaid = words;
    draw();
    const told = $('card-said');
    if (told) { told.tabIndex = -1; told.focus({ preventScroll: true }); told.scrollIntoView({ block: 'nearest' }); }
    changed();
    try { await save(ask); } catch {
      a[field] = before;
      cardSaid = '';
      cardFailed = c.id;
      draw();
      $('card-failed')?.scrollIntoView({ block: 'center' });
      changed();
    }
  }
  const setPaid = (c, paid) => setCard(c, 'said_paid', (a) => (paid ? sayPaid(a, data.today) : null), { card_paid: { card: c.id, paid } }, paid ? `${cardName(c)} is marked as paid. Haven checks until ${dateText(waitsUntil(data.today))} that it arrived. Undo is under "Other cards".` : `${cardName(c)} isn't marked as paid any more.`);
  const setSeen = (c, seen) => setCard(c, 'seen', (a) => (seen ? acknowledge(a, data.today) : null), { card_seen: { card: c.id, seen } }, seen ? '' : `${cardName(c)} is back.`);
  // Next to the button that was tapped, so that it can't be missed
  const failedNote = () => { const p = el('p', 'overdue missing-text', 'Haven couldn\'t save that, so nothing changed. Try again in a minute.'); p.id = 'card-failed'; p.setAttribute('role', 'alert'); return p; };
  const cardButton = (c, className, text, label, onClick) => { const b = button(className, text, onClick); b.setAttribute('aria-label', `${label}, ${cardName(c)}`); return b; };
  function cardButtons(c) {
    if (!c.id || c.left === 0) return null;
    if (c.state === 'waiting') return el('div', 'actions', cardButton(c, 'quiet', 'Undo', 'Undo: not paid yet', () => setPaid(c, false)));
    const paid = late(c) ? 'I checked, it\'s paid' : 'I paid it';
    return el('div', 'actions', cardButton(c, '', paid, paid, () => setPaid(c, true)), c.top && !late(c) && cardButton(c, '', 'Acknowledge', 'Acknowledge', () => setSeen(c, true)));
  }
  // What each card wants and when (D92). At the top what is to be paid now, by paydays (D96); the rest is one line.
  function cardPart(shown) {
    const due = cardsDue(shown), asks = (data.bank?.banks ?? []).filter((b) => b.ask_cards && !b.sign_in);
    if (!due && !asks.length) return [];
    const first = (c) => (c.state === 'waiting' ? `You said on ${dateText(c.said_on)} that it's paid. Haven checks until ${dateText(c.until)} that it arrived.`
      : c.state === 'missing' ? `You said on ${dateText(c.said_on)} that it's paid, but ${c.bank} doesn't show a payment yet. It can still be on its way. Check with ${c.bank}.`
      : c.state === 'unread' ? `You said on ${dateText(c.said_on)} that it's paid, but Haven couldn't read ${c.bank} since, so it doesn't know. Check with ${c.bank}.`
      : c.state === 'arrived' && c.left === 0 ? `Paid. ${c.bank} shows it.`
      : c.left === 0 ? 'Nothing due from your last statement.' : !c.due ? 'The bank gives no due date.' : c.days < 0 ? passedText(c, Date.now()) : `Due ${dateText(c.due)}, ${inDays(c.days)}`);
    const more = (c) => [
      late(c) && c.due && `Due ${dateText(c.due)}.`,
      c.minimum > 0 && `At least ${dollars(c.minimum)}. Paying in full by the due day avoids interest.`,
      c.paid_on && c.left > 0 && `Your payment of ${dateText(c.paid_on)} is already taken off.`,
      c.since > 0 && `New since the statement: ${dollars(c.since)}. It goes on your next one${c.next_on ? `, around ${dateText(c.next_on)}` : ''}.`,
      c.shows_on && `It comes up at the top on ${dateText(c.shows_on)}.`,
      c.read_at_ms && `From ${c.bank}, read by Haven ${new Date(c.read_at_ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${clock(c.read_at_ms)}. Banks update this about once a day.`,
    ].filter(Boolean).map((text) => el('p', 'place', text));
    const row = (c, folded) => el('li', `payment${late(c) ? ' missing' : c.top ? ' soon' : ''}`, el('p', 'money-row', el('strong', '', cardName(c)), el('strong', '', dollars(c.left))), el('p', late(c) ? 'overdue missing-text' : '', first(c)),
      cardButtons(c), cardFailed === c.id && failedNote(), ...(folded ? [fold(`card ${c.id}`, 'Details', more(c), false, 'more details')] : more(c)));
    const cards = due?.cards ?? [], top = cards.filter((c) => c.top), seen = cards.filter((c) => c.back_on), rest = cards.filter((c) => !c.top && !c.back_on);
    const next = rest.filter((c) => c.shows_on).sort((a, b) => a.shows_on.localeCompare(b.shows_on))[0], payday = (data.paydays ?? []).find((d) => d > data.today), today = (data.paydays ?? []).includes(data.today);
    return [el('h2', '', top.length && today ? 'Pay this payday' : 'Cards to pay'),
      ...(due ? [
        top.length ? payday && el('p', 'place', `Your next payday is ${dateText(payday)}`) : el('p', '', seen.length ? 'Nothing else to pay right now.' : 'Nothing to pay right now.'),
        top.length > 0 && el('ul', 'payments', ...top.map((c) => row(c, true))),
        top.length > 1 && el('p', 'money-row sum', el('strong', '', 'Together'), el('strong', '', dollars(sum(top.map((c) => ({ cents: c.left })))))),
        ...seen.map((c) => el('div', 'seen-card', el('p', 'place', `${cardName(c)}, ${dollars(c.left)}, due ${dateText(c.due)}. Comes back ${dateText(c.back_on)}.`), cardButton(c, 'quiet', 'Undo', 'Undo: show it again', () => setSeen(c, false)), cardFailed === c.id && failedNote())),
        !top.length && next && el('p', 'place', `Next: ${cardName(next)}, ${dollars(next.left)}, due ${dateText(next.due)}. It comes up here on ${dateText(next.shows_on)}.`),
        status('card-said', cardSaid),
        rest.length > 0 && fold('cards-other', line('Other cards', String(rest.length)), [el('ul', 'payments', ...rest.map((c) => row(c, false)))], rest.some((c) => cardFailed === c.id), 'more money-group'),
      ].filter(Boolean) : []),
      ...asks.map((b) => el('div', 'hint', `${b.name} can also say what is due on your card, and when. That takes one more sign-in there, and uses none of your 10 connections.`, button('', 'Show what is due', async () => { page = 'accounts'; await connect({ again: b.id, cards: true }); ($('bank-link') ?? $('bank-said'))?.scrollIntoView({ block: 'center' }); })))];
  }
  const lasts = (months) => { const weeks = Math.floor(months * 4.3), whole = Math.floor(months); return months >= 2 ? `about ${whole} months` : weeks < 1 ? 'less than a week' : `about ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`; };
  const whole = (cents) => dollars(Math.round(cents / 100) * 100).replace(/\.00$/, '');
  // What there is and what is owed (D89)
  function picturePart(shown) {
    const x = pictureOf(shown);
    const row = (name, cents, strong = false) => el('p', `money-row${strong ? ' sum' : ''}`, el(strong ? 'strong' : 'span', '', name), el(strong ? 'strong' : 'span', '', dollars(cents)));
    return [
      ...(x.connected ? [el('h2', '', 'Your whole picture'), row('In your bank accounts', x.cash), (x.invested !== x.crypto || (x.has_invested && !x.crypto)) && row('Investments', x.invested - x.crypto), x.crypto > 0 && row('Crypto', x.crypto), row('Owed on cards', -x.owed), x.bills > 0 && row('Bills still to pay', -x.bills), row('Yours after that', x.net, true),
        x.cushion !== null && el('p', 'place', `Once the cards and bills are paid, your bank accounts would cover ${lasts(x.cushion)} of your usual spending.`),
        el('p', 'place', `Only what is connected. ${x.has_invested ? '' : 'Your investments aren\'t in it yet. '}A loan or a mortgage isn't in it.${x.crypto > 0 ? ' Crypto changes all the time: this is its last value Haven read, not the price right now.' : ''}`)] : []),
    ].filter(Boolean);
  }
  // What a month costs, and where there is room (D89)
  function costsPart(shown) {
    const x = pictureOf(shown), look = whereToLook(shown, dollars);
    const most = Math.max(...x.by.map((b) => b.cents), x.spent, 1);
    const month = (name, cents) => { const fill = el('span', ''); fill.style.width = `${Math.max(0, Math.round((cents / most) * 100))}%`; return el('li', '', el('p', 'money-row', el('span', '', name), el('span', '', whole(cents))), el('div', 'budget-bar', fill)); };
    return [
      ...(x.by.length ? [el('h2', '', 'What a month costs'), el('p', '', `Usually about ${whole(x.usual)}. So far this month ${whole(x.spent)}${x.by_now === null ? '' : `; by this day it is usually ${whole(x.by_now)}`}.`),
        el('ul', 'months', ...x.by.map((b) => month(b.name, b.cents)), month('This month', x.spent))] : []),
      ...(look.length ? [el('h2', '', 'Where to look'), el('ul', 'looks', ...look.map((l) => el('li', l.kind, l.text))), !shown.plan && el('p', 'place', 'Add your income under "Your plan", and Haven also works out how much you could keep each month.')] : []),
    ].filter(Boolean);
  }
  const sameAsk = (a) => el('div', 'hint', `${dollars(a.cents, a.currency)}: is ${a.bank_name} at your bank (${a.bank_date}) the same payment as ${a.email_name} in your email (${a.email_cents ? `${dollars(a.email_cents, a.currency)}, ` : ''}${a.email_date})? Until you say, both count.`,
    ...[['Yes, the same', true], ['No, two payments', false]].map(([text, same]) => button('', text, () => withBank(async () => { await save({ bank_same: { bank: a.bank, email: a.email, same } }); await read(); }, 'That could not be saved. Try again in a minute.'))));
  function movedPart(month) {
    const moved = (data.bank?.moved ?? []).filter((x) => x.day.startsWith(month));
    if (!moved.length) return [];
    const line = (x) => {
      const select = el('select', '', ...[['none', 'Not spending'], ...Object.entries(data.categories)].map(([id, text]) => { const o = el('option', '', text); o.value = id; return o; }));
      select.value = 'none';
      select.setAttribute('aria-label', `Type of ${x.name}`);
      select.addEventListener('change', () => withBank(async () => { await save({ money_name: x.name, category: select.value }); await read(); said = `${x.name} counts from now on.`; }, 'That could not be saved. Try again in a minute.'));
      return el('li', 'payment', el('p', 'money-row', el('strong', '', x.name), el('span', '', dollars(x.cents, x.currency))), el('p', 'place', x.date), el('label', 'money-type', 'Type', select));
    };
    return [group(`${month}moved`, `Moved or taken out (${moved.length})`, dollars(moved.reduce((sum, x) => sum + (x.currency === '$' ? x.cents : 0), 0)), moved, null, line,
      'Not in the total: transfers, payments to people, and cash. If one was spending, give it a type.')];
  }

  // The lock (D85). locking: null, 'made' once the key is there but not tried, 'code' while the backup code is typed
  async function attempt(work, failed) {
    if (trying) return;
    trying = 'One moment…';
    lockSaid = '';
    draw();
    try { await reading; await work(); trying = ''; } catch (error) {
      trying = '';
      if (locking === 'made' && !lock.canTry()) locking = null;
      lockSaid = error.message === 'offline' ? 'That needs internet.' : failed;
    }
    draw();
    changed();
  }
  const unlock = () => attempt(async () => { said = await lock.unlock() === 'saved' ? 'Offline: this is what Haven saved on this device.' : ''; await read(); }, 'Money is still locked. Try again.');
  function backupForm() {
    const input = el('input'), label = el('label', '', 'Your backup code');
    Object.assign(input, { id: 'backup-code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false });
    label.htmlFor = input.id;
    const form = el('form', 'budget-form', label, input, el('p', 'place', 'This turns the lock off. Then you can set up Face ID again.'), el('div', 'actions', el('button', '', 'Turn the lock off'), button('quiet', 'Cancel', () => { locking = null; lockSaid = ''; draw(); })));
    form.addEventListener('submit', (e) => { e.preventDefault(); const text = input.value; attempt(async () => { await lock.useBackup(text); locking = null; said = 'The lock is off.'; await read(); }, 'That code did not work. Check it and try again.'); });
    return form;
  }
  const status = (id, text) => { const p = el('p', 'place', text); p.setAttribute('role', 'status'); p.id = id; return p; };
  const lockStatus = () => status('lock-said', trying || lockSaid);
  function drawLocked() {
    $('money-body').replaceChildren(...(backup ? codePart() : []), el('p', 'locked', 'Money is locked.'), lockStatus(), ...(locking === 'code' ? [backupForm()] : [el('div', 'actions', button('go', 'Unlock with Face ID', unlock), button('quiet', 'Use my backup code', () => { locking = 'code'; lockSaid = ''; draw(); $('backup-code').focus(); }))]));
  }
  const codePart = () => [el('h2', '', 'Your backup code'), el('p', 'backup', backup), el('p', '', 'Money is locked with Face ID now. This code turns the lock off if Face ID ever stops working. It is shown only once: keep it in the Passwords app or on paper, not in an email.'), el('div', 'actions', button('go', 'I have saved it', () => { backup = null; draw(); }))];
  function lockPart() {
    if (backup) return codePart();
    if (!lock?.can()) return [];
    if (lock.isOn()) return [el('h2', '', 'Lock'), el('p', 'place', 'Money locks after 5 minutes without a tap, or 1 minute after you leave Haven. Lost your backup code? Turn the lock off and on again for a new one.'), lockStatus(), el('div', 'actions', button('', 'Lock now', () => { lock.close(); api.lock(); }), button('quiet', 'Turn the lock off', () => attempt(async () => { await lock.turnOff(); lockSaid = 'The lock is off.'; await read(); }, 'The lock could not be turned off. Try again.')))];
    if (locking === 'made') return [el('h2', '', 'Lock'), el('p', '', 'One more step: use Face ID once to check that it works. Money is locked only after that.'), lockStatus(), el('div', 'actions', button('go', 'Check Face ID', () => attempt(async () => { backup = await lock.turnOn(); locking = null; await read(); }, 'That did not work, so nothing is locked. Try again.')), button('quiet', 'Cancel', () => { locking = null; lockSaid = ''; draw(); }))];
    return [el('h2', '', 'Lock'), el('p', 'place', 'Then Money opens only with Face ID, or your phone\'s passcode.'), lockStatus(), el('div', 'actions', button('', 'Lock Money with Face ID', () => attempt(async () => { await lock.setUp(); locking = 'made'; }, 'Face ID could not be set up. Nothing is locked.')))];
  }

  // Three short pages (D96): what is used daily, where the money goes, and what there is
  const PAGES = { now: 'Now', spending: 'Spending', accounts: 'Accounts' };
  function pageButtons() {
    const row = el('div', 'seg', ...Object.entries(PAGES).map(([id, name]) => { const b = button('', name, () => { page = id; said = ''; cardSaid = ''; draw(); $(`money-${id}`).focus(); }); b.id = `money-${id}`; b.setAttribute('aria-pressed', String(page === id)); return b; }));
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Parts of Money');
    return row;
  }
  // The types of one month, each with its payments
  const typesOf = (m) => [...m.groups.map((g) => group(`${m.month}${g.id}`, g.name, dollars(g.cents), g.items, g.budget)), ...(m.groups.length === 0 ? [el('p', 'free', 'Nothing found for this month')] : []),
    ...(m.other_currency.length ? [group(`${m.month}*`, 'In another currency, not in the total', '', m.other_currency)] : [])];
  // What was spent since the last payday, next to what is healthy (D97)
  function safePart(shown) {
    const x = safeToSpend(shown);
    if (!x) return null;
    shownMonth = 'pay';
    const over = x.rows.filter((r) => r.level === 'over' && r.healthy), room = x.rows.filter((r) => !r.need && r.level === 'ok' && r.left >= 1000).sort((a, b) => b.left - a.left)[0];
    const row = (name, cents, strong) => el('p', `money-row${strong ? ' sum' : ''}`, el(strong ? 'strong' : 'span', '', name), el(strong ? 'strong' : 'span', '', whole(cents)));
    const words = (r) => (r.healthy === null ? 'Not in your plan' : r.left < 0 ? `${whole(-r.left)} over. Healthy is ${whole(r.healthy)}` : `${whole(r.left)} left of ${whole(r.healthy)}`);
    const big = el('p', `money-total safe ${x.level}`, whole(Math.max(0, x.left)));
    return [el('h2', '', `${x.short ? 'Your plan allows' : 'Safe to spend'} until ${x.payday ? 'payday' : 'the end of the month'}`), big,
      el('p', '', x.left > 0 ? `${x.payday ? `Payday is ${dateText(x.next)}, ${inDays(x.days)}` : `For ${x.days} more days`}. ${x.needs === 0 ? '' : x.extras < 100 ? 'Needs, such as groceries, take all of it, so nothing is left for extras. ' : `About ${whole(x.needs)} of it is for needs, such as groceries. That leaves ${whole(x.extras)} for extras. `}You've spent ${whole(x.spent)} of ${whole(x.pool)}${x.payday ? ` since ${dateText(x.from)}` : ' this month'}.`
        : x.left < 0 ? `You've spent ${whole(-x.left)} more than is healthy until then. Waiting with extras evens it out.` : 'All of it is spent.'),
      x.short && el('div', 'hint', el('p', '', x.cash.after > 0 ? `But your bank accounts have less: ${whole(x.cash.after)} until ${dateText(x.next)}. Keep to that, or wait until more comes in.` : `But what your bank accounts hold is needed for cards and bills until ${dateText(x.next)}. Wait until more comes in.`),
        row('In your bank accounts', x.cash.have), x.cash.cards > 0 && row('Card payments until then', -x.cash.cards), x.cash.bills > 0 && row('Bills due until then', -x.cash.bills), row('Left in your accounts', x.cash.after, true),
        el('p', '', 'For a card you haven\'t paid, this counts the minimum. Savings at an investment company aren\'t in it.')),
      x.cash?.unsure && x.left > 0 && el('p', 'place', `This is by your plan. Haven can't tell yet whether your bank accounts hold that much: ${{ pay: 'your pay may not show there yet', card: 'the card payment you made is more than they showed when they were last read, so it may have left already or come from somewhere else', bank: 'one of them could not be read' }[x.cash.unsure]}.`),
      el('p', 'place', `${shown.bank?.banks.length ? 'What you swiped in the last few days may not be in it yet.' : 'Only what your email tells of is in it.'}`),
      el('h2', '', x.payday ? 'Spent since payday' : 'Spent this month'),
      over.length > 0 && el('p', '', `${over[0].name} is over.${room ? ` ${room.name} still has ${whole(room.left)}: spend less there, and it evens out.` : ''}`),
      ...x.rows.map((r) => group(`pay${r.id}`, r.name, whole(r.spent), r.items, { percent: r.percent, level: r.level, text: words(r) })),
      fold('safe-how', line('How this is worked out'), [row(x.payday ? 'Your pay' : 'Your pay in a month', x.income), row('Bills and subscriptions', -x.bills), x.debt > 0 && row('Old card balances', -x.debt), row('Savings, and what stays', -x.save), row('Healthy to spend', x.pool, true), row('Spent', -x.spent), x.beyond > 0 && row('Bills above your plan', -x.beyond),
        x.less && el('p', 'place', 'The amounts for each type add up to more than there is, so the number at the top is lower.'),
        x.saved_for.length > 0 && el('p', 'place', `Not in it: ${x.saved_for.join(', ')}. You save for that separately.`),
        el('p', 'place', `Each type gets what "Your plan" gives it for a month${x.payday ? ', shared over your paydays' : ''}; an amount you set yourself comes first. Bills are set aside from every pay, also when they aren't due yet.`),
        el('p', 'place', 'Paying a card isn\'t taken off: what you buy with it counts on the day you buy it.'), el('p', 'note', adviceNote(shown.bank?.banks.length))].filter(Boolean), false, 'more money-group')].filter(Boolean);
  }
  function nowPage(shown, m) {
    shownMonth = m.month;
    // A card that is connected shows above already, not also as the bill from its email.
    const { by_now } = pictureOf(shown), cards = cardsDue(shown) !== null, bills = shown.to_pay.filter((b) => !(b.card && cards)), toPay = bills.filter((b) => b.cents !== null && b.currency === '$' && !b.looks_paid);
    const safe = safePart(shown), usually = by_now !== null && el('p', 'place', `Usually ${whole(by_now)} by this day`);
    return [...cardPart(shown),
      ...(bills.length ? [fold('to-pay', line(cards ? 'Other bills to pay' : 'Bills to pay', toPay.length ? dollars(sum(toPay)) : ''), [el('p', 'place', 'From your email. Check a bill off under To do once you have paid it.'), el('ul', 'payments', ...bills.map(bill))], false, 'more money-group')] : []),
      ...(safe ?? [el('h2', '', 'Safe to spend'), el('p', '', data.plan ? 'Haven needs one whole month of payments before it can work this out.' : 'Tell Haven what you take home, and it shows here what is healthy to spend until your next payday, for each type.'), !data.plan && el('div', 'actions', button('go', 'Add my income', startPlan))]),
      ...shown.share_asks.map(shareAsk), ...(shown.bank?.asks ?? []).map(sameAsk),
      ...(safe ? [fold('this-month', line('This month in all', dollars(m.total)), [usually, m.budget && bar(m.budget), el('p', 'place', 'Bills are in it. Each type is under "Spending".')].filter(Boolean), false, 'more money-group')]
        : [el('h2', '', 'This month'), el('p', 'money-total', dollars(m.total)), usually, ...(m.budget ? [bar(m.budget)] : []), ...typesOf(m)]),
      el('div', 'actions', budgetBox()), status('money-said', said), el('p', 'note', data.note)].filter(Boolean);
  }
  function spendingPage(shown, months, planned) {
    const m = monthOf(shown, months.includes(month) ? month : months[0], planned), at = months.indexOf(m.month);
    shownMonth = m.month;
    const go = (i, id) => { month = months[i]; opened.clear(); said = ''; draw(); ($(id)?.disabled ? $('money-month') : $(id)).focus(); };
    const select = el('select', '', ...months.map((x) => { const o = el('option', '', titleOf(x)); o.value = x; return o; }));
    Object.assign(select, { id: 'money-month', value: m.month });
    select.setAttribute('aria-label', 'Month');
    select.addEventListener('change', () => go(months.indexOf(select.value), 'money-month'));
    const arrow = (id, text, label, i) => { const b = button('arrow', text, () => go(i, id)); b.id = id; b.disabled = !months[i]; b.setAttribute('aria-label', label); return b; };
    const folds = [
      ...(shown.every_month.length ? [fold('every-month', line('Comes every month', dollars(shown.every_month.reduce((n, r) => n + r.cents, 0))), [el('ul', 'payments', ...shown.every_month.map((r) => el('li', 'payment', el('p', 'money-row', el('strong', '', r.name), el('span', '', dollars(r.cents))), r.whole && r.whole !== r.cents && el('p', 'place', `Your share of ${dollars(r.whole)}`), r.changed !== 0 && el('p', 'place', `${dollars(Math.abs(r.changed))} ${r.changed > 0 ? 'more' : 'less'} than the month before`))))])] : []),
      fold('plan', line('Your plan'), planPart(), Boolean(planning)), fold('shared', line('Shared bills'), sharePart(shown).slice(1), Boolean(sharing)), ...othersPart(shown, m.month, true)];
    // A form comes first, so that it isn't at the end of a long page.
    if (planning || sharing) return [status('money-said', said), ...folds];
    return [...costsPart(shown), el('h2', '', 'One month'),
      el('div', 'stepper', arrow('money-back', '\u2039', 'Month before', at + 1), select, arrow('money-ahead', '\u203a', 'Month after', at - 1)),
      el('p', 'money-total', dollars(m.total)), el('p', 'place', `${m.current ? 'Paid so far this month' : 'Paid that month'}, by email${data.bank?.banks.length ? ' and bank' : ''}`),
      ...(m.budget ? [bar(m.budget)] : []), status('money-said', said), ...typesOf(m),
      ...(m.cards.by.length || m.cards.budget ? [fold('paid-cards', line('Paid to credit cards', dollars(m.cards.cents)), [el('p', 'place', 'Not in the total above: what you bought with them counts there.'), ...(m.cards.budget ? [bar(m.cards.budget)] : []), ...m.cards.by.map((c) => group(`${m.month}card${c.name}`, c.name, dollars(c.cents), c.items))], false, 'more money-group')] : []),
      ...movedPart(m.month),
      el('h2', '', 'Regular bills and plan'), ...folds, el('p', 'note', data.note)];
  }
  const accountsPage = (shown) => [...picturePart(shown), ...bankPart(), ...lockPart()];
  function draw() {
    if (lock?.isLocked()) { drawLocked(); return; }
    const shown = data && withShares(data);
    if (!data) { $('money-body').replaceChildren(el('p', 'free', problem ? 'The payments could not be read. Try again in a minute.' : 'Loading…')); return; }
    const months = monthsOf(shown), planned = data.plan ? (advise(shown, data.plan)?.rows ?? []).map((r) => r.id) : [];
    const pages = { now: () => nowPage(shown, monthOf(shown, months[0], planned)), spending: () => spendingPage(shown, months, planned), accounts: () => accountsPage(shown) };
    $('money-body').replaceChildren(pageButtons(), ...pages[page]());
    // Next to what was tapped, far down the page
    if (backup) document.querySelector('.backup').scrollIntoView({ block: 'center' });
  }
  // Asks Haven, and shows nothing that arrives after the page was locked.
  const read = () => (reading ??= (async () => {
    problem = false;
    try { const next = await load(); if (!lock?.isLocked()) data = next ?? data; } catch { problem = true; }
    if (lock?.isLocked()) data = null;
    reading = null;
  })());
  const safeSign = (shown) => { const x = shown && safeToSpend(shown); return x?.left < 0 ? [{ name: 'Safe to spend', level: 'over', text: `${whole(-x.left)} more spent than is healthy until ${x.payday ? `payday, ${dateText(x.next)}` : 'the end of the month'}.` }] : []; };
  const api = {
    draw,
    lock() { const code = backup; this.forget(); backup = code; draw(); changed(); },
    signs: () => { const shown = data && withShares(data); return [...(shown ? cardsDue(shown)?.cards ?? [] : []).filter(late).map((c) => ({ name: c.name, level: 'missing', text: c.state === 'unread' ? `${cardName(c)}: Haven couldn't check your payment of ${dollars(c.left)} at ${c.bank}.` : `${cardName(c)}: your payment of ${dollars(c.left)} hasn't shown up at ${c.bank}.` })), ...(shown ? cardsDue(shown)?.cards ?? [] : []).filter((c) => c.top && !late(c) && c.days >= 0).map((c) => ({ name: c.name, level: 'near', text: `${cardName(c)}: ${dollars(c.left)} due ${inDays(c.days)}.` })), ...budgetSigns(shown), ...safeSign(shown), ...(shown?.share_asks ?? []).map((a) => ({ name: a.share.name, level: 'near', text: `${a.share.name}: the bill changed to ${dollars(a.whole)}. Is your share still the same?` }))]; },
    // While a budget is being typed, nothing is read or drawn over it.
    // onlySaved: shows what this device has, without asking Haven
    async open(onlySaved = false) {
      if (editing || planning || sharing) return;
      if (lock?.isLocked()) {
        data = null;
        draw();
        // So that one tap is enough for Face ID
        if (!onlySaved && isOpen() && lock.wantsChallenge()) { await read(); draw(); }
        changed();
        return;
      }
      data ??= saved();
      draw();
      if (onlySaved) { changed(); return; }
      await read();
      if (!editing && !planning && !sharing) draw();
      changed();
    },
    forget() { page = 'now'; backTo = null; cardSaid = ''; cardFailed = null; shownMonth = null; data = null; locking = null; backup = null; lockSaid = ''; linking = null; bankSaid = ''; removing = null; month = null; editing = null; planning = null; sharing = null; said = ''; opened.clear(); $('money-body').replaceChildren(); },
  };
  return api;
}
