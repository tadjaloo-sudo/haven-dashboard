// The Money page (D76): what the emails say was paid, by month, next to the
// person's own budget. Every sum is made here by code, in whole cents.

import { ADVICE_NOTE, adviceText, advise } from './advice.mjs';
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
export function monthOf(data, month) {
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
    }).filter((g) => g.items.length || g.budget).sort((a, b) => b.cents - a.cents),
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
// changed(): something the rest of the page shows changed. account(): the person's address, or null
export function createMoney({ $, el, load, save, changed = () => {}, account = () => null }) {
  let data = null, problem = false, busy = false, month = null, editing = null, planning = null, said = '';
  const opened = new Set();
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
    opened.add(`${month ?? data.today.slice(0, 7)}${category}`);
    said = `${p.name} is now under ${data.categories[category]}, also from now on.`;
    draw();
    changed();
    try { await save({ money_name: p.name, category }); } catch {
      same.forEach((x, i) => { x.category = before[i]; });
      said = 'That could not be saved. Try again in a minute.';
      draw();
      changed();
    }
  }
  function typeOf(p) {
    const select = el('select', '', ...Object.entries(data.categories).map(([id, name]) => { const o = el('option', '', name); o.value = id; return o; }));
    select.value = p.category;
    select.setAttribute('aria-label', `Type of ${p.name}`);
    select.addEventListener('change', () => setCategory(p, select.value));
    return el('label', 'money-type', 'Type', select);
  }
  const payment = (p) => el('li', `payment${p.refund ? ' back' : ''}`,
    el('p', 'money-row', el('strong', '', p.name), el('span', '', dollars(p.cents, p.currency))),
    el('p', 'place', [p.date, p.refund && 'Money back', p.confirmed && 'You said it is paid', p.twice && 'Same amount on or near this day: maybe counted twice'].filter(Boolean).join('. ')),
    el('div', 'money-tools', !p.card && typeOf(p), emailButtons(el, { id: p.email, title: p.name, account: account() })));
  function group(id, name, total, items, budget = null) {
    const row = el('span', 'money-row', el('span', '', name), el('span', '', total));
    if (!items.length) return el('div', 'money-group empty', row, budget && bar(budget));
    const box = el('details', 'more money-group', el('summary', '', el('span', 'money-head', row, budget && bar(budget))), el('ul', 'payments', ...items.map(payment)));
    box.open = opened.has(id);
    box.addEventListener('toggle', () => { if (box.open) opened.add(id); else opened.delete(id); });
    return box;
  }
  const bill = (b) => el('li', 'payment',
    el('p', 'money-row', el('strong', '', b.name), el('span', '', b.cents === null ? 'No amount' : dollars(b.cents, b.currency))),
    el('p', b.late && !b.looks_paid ? 'overdue' : 'place', `${b.due}${b.card && b.minimum ? `. At least ${dollars(b.minimum)}` : ''}${b.looks_paid ? '. A receipt came, so it is not in this total' : b.late ? ', overdue. Not confirmed as paid' : ''}`));

  // The budget box: one amount for the whole month, and one for each type if wanted
  function budgetBox() {
    if (!editing) return button('', Object.keys(data.budgets).length ? 'Change budget' : 'Set a monthly budget', () => { editing = Object.fromEntries(['total', 'cards', ...Object.keys(data.categories)].map((id) => [id, data.budgets[id] ? dollars(data.budgets[id]).slice(1).replace(/\.00$/, '') : ''])); said = ''; draw(); $('budget-total').focus(); });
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
  const FIELDS = [['income', 'What you take home in a month', 'After taxes, everyone\'s pay that covers these costs.'], ['debt', 'Extra to pay off old card balances', 'Only if you still owe from earlier months.'], ['save', 'What you want to save', 'Leave it empty and Haven aims for 20%.']];
  function planForm() {
    const form = el('form', 'budget-form', el('h3', '', 'Your month'), ...FIELDS.flatMap(([id, name, hint]) => {
      const input = el('input'), label = el('label', '', name);
      Object.assign(input, { id: `plan-${id}`, inputMode: 'decimal', value: planning[id], placeholder: id === 'income' ? '' : 'Optional', autocomplete: 'off' });
      input.addEventListener('input', () => { planning[id] = input.value; });
      label.htmlFor = input.id;
      return [el('div', 'budget-field', label, el('span', '', '$'), input), el('p', 'place', hint)];
    }), el('p', 'place', 'Only you can see this. It is not in any email or notification.'),
    el('div', 'actions', el('button', '', 'Save'), button('quiet', 'Cancel', () => { planning = null; said = ''; draw(); }), data.plan && button('quiet', 'Delete', () => keepPlan(null))));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const read = Object.fromEntries(FIELDS.map(([id]) => [id, readAmount(planning[id], id === 'income' ? 100 : 0)]));
      const wrong = FIELDS.find(([id]) => read[id] === undefined || (id === 'income' && read[id] === null));
      if (wrong) { said = wrong[0] === 'income' ? 'Write what you take home, such as 4,200.' : 'Write an amount such as 150, or leave it empty.'; draw(); $(`plan-${wrong[0]}`).focus(); return; }
      keepPlan(read);
    });
    return form;
  }
  async function keepPlan(plan) {
    const before = data.plan, kept = planning;
    data.plan = plan;
    planning = null;
    said = plan ? 'Saved.' : 'Deleted.';
    draw();
    try { await save({ plan }); } catch { data.plan = before; planning = kept; said = 'That could not be saved. Try again in a minute.'; draw(); }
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
  function planPart() {
    const start = (text) => button('', text, () => { planning = Object.fromEntries(FIELDS.map(([id]) => [id, data.plan?.[id] != null ? dollars(data.plan[id]).slice(1).replace(/\.00$/, '') : ''])); said = ''; draw(); $('plan-income').focus(); });
    if (planning) return [planForm()];
    if (!data.plan) return [el('p', '', 'Tell Haven what you take home in a month, and it works out what you could spend on each type and still have something left.'), el('div', 'actions', start('Add my income'))];
    const a = advise(data, data.plan);
    if (!a) return [el('p', '', 'Haven needs one whole month of payments first.'), el('div', 'actions', start('Change'))];
    const t = adviceText(a, dollars), words = { ok: 'Fits', near: 'A little high', over: 'Too high' };
    const table = el('table', 'plan', el('thead', '', el('tr', '', ...['Type', 'Usually', 'Could be'].map((h) => el('th', '', h)))),
      el('tbody', '', ...a.rows.map((r) => el('tr', '', el('th', '', r.name, el('span', `level ${r.level}`, words[r.level])), el('td', '', dollars(Math.round(r.usual / 100) * 100).replace(/\.00$/, '')), el('td', '', dollars(r.suggested).replace(/\.00$/, ''))))));
    return [
      el('p', `state ${a.level}`, el('strong', '', t.state), t.line),
      el('ul', 'tips', ...t.tips.map((x) => el('li', '', x))), table,
      el('p', '', `With this plan about ${dollars(Math.max(0, Math.round(a.save / 100) * 100)).replace(/\.00$/, '')} is left to save each month${a.debt ? `, after about ${dollars(Math.round(a.debt / 100) * 100).replace(/\.00$/, '')} extra for credit cards` : ''}.`),
      a.cards > 0 && el('p', 'place', `About ${dollars(Math.round(a.cards / 100) * 100).replace(/\.00$/, '')} a month goes to credit cards. ${a.unseen ? `That is ${dollars(Math.round(a.unseen / 100) * 100).replace(/\.00$/, '')} more than Haven can see purchases for: store purchases, interest or old balances. The plan counts that part.` : 'It isn\'t added here, because what you bought with them is.'}`),
      el('div', 'actions', button('go', 'Use this as my budget', () => useAdvice(a)), start('Change my numbers')),
      el('p', 'note', t.rule), el('p', 'note', ADVICE_NOTE)].filter(Boolean);
  }

  function draw() {
    if (!data) { $('money-body').replaceChildren(el('p', 'free', problem ? 'The payments could not be read. Try again in a minute.' : 'Loading…')); return; }
    const months = monthsOf(data);
    const m = monthOf(data, months.includes(month) ? month : months[0]), at = months.indexOf(m.month);
    const go = (i, id) => { month = months[i]; opened.clear(); said = ''; draw(); ($(id)?.disabled ? $('money-month') : $(id)).focus(); };
    const select = el('select', '', ...months.map((x) => { const o = el('option', '', titleOf(x)); o.value = x; return o; }));
    Object.assign(select, { id: 'money-month', value: m.month });
    select.setAttribute('aria-label', 'Month');
    select.addEventListener('change', () => go(months.indexOf(select.value), 'money-month'));
    const arrow = (id, text, label, i) => { const b = button('arrow', text, () => go(i, id)); b.id = id; b.disabled = !months[i]; b.setAttribute('aria-label', label); return b; };
    const toPay = data.to_pay.filter((b) => b.cents !== null && b.currency === '$' && !b.looks_paid);
    const status = el('p', 'place', said);
    status.setAttribute('role', 'status');
    status.id = 'money-said';
    $('money-body').replaceChildren(
      el('div', 'stepper', arrow('money-back', '\u2039', 'Month before', at + 1), select, arrow('money-ahead', '\u203a', 'Month after', at - 1)),
      el('p', 'money-total', dollars(m.total)),
      el('p', 'place', m.current ? 'Paid so far this month, by email' : 'Paid that month, by email'),
      ...(m.budget ? [bar(m.budget)] : []),
      ...(m.current ? [el('div', 'actions', budgetBox())] : []), status,
      ...m.groups.map((g) => group(`${m.month}${g.id}`, g.name, dollars(g.cents), g.items, g.budget)),
      ...(m.groups.length === 0 ? [el('p', 'free', 'Nothing found for this month')] : []),
      ...(m.other_currency.length ? [group(`${m.month}*`, 'In another currency, not in the total', '', m.other_currency)] : []),
      ...(m.cards.by.length || m.cards.budget ? [el('h2', '', 'Paid to credit cards'), el('p', 'place', 'Not in the total above: what you bought with them counts there.'), el('p', 'money-row', el('strong', '', 'All cards'), el('strong', '', dollars(m.cards.cents))), ...(m.cards.budget ? [bar(m.cards.budget)] : []), ...m.cards.by.map((c) => group(`${m.month}card${c.name}`, c.name, dollars(c.cents), c.items))] : []),
      ...(m.current ? [
        el('h2', '', 'Your plan'), ...planPart(),
        el('h2', '', 'Still to pay'),
        ...(data.to_pay.length ? [toPay.length ? el('p', '', `${dollars(sum(toPay))} in all. Check a bill off under To do once you have paid it.`) : '', el('ul', 'payments', ...data.to_pay.map(bill))].filter(Boolean) : [el('p', 'free', 'No open bills')]),
        ...(data.every_month.length ? [el('h2', '', 'Comes every month'), el('ul', 'payments', ...data.every_month.map((r) => el('li', 'payment', el('p', 'money-row', el('strong', '', r.name), el('span', '', dollars(r.cents))), r.changed !== 0 && el('p', 'place', `${dollars(Math.abs(r.changed))} ${r.changed > 0 ? 'more' : 'less'} than the month before`))))] : []),
      ] : []),
      el('p', 'note', data.note));
  }
  return {
    draw,
    signs: () => budgetSigns(data),
    // While a budget is being typed, nothing is read or drawn over it.
    async open() {
      if (editing || planning) return;
      draw();
      if (busy) return;
      busy = true;
      problem = false;
      try { data = await load() ?? data; } catch { problem = true; }
      busy = false;
      if (!editing && !planning) draw();
      changed();
    },
    forget() { data = null; month = null; editing = null; planning = null; said = ''; opened.clear(); $('money-body').replaceChildren(); },
  };
}
