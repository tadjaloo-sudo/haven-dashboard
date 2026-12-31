// The Money page (D76): what the emails say was paid, by month, next to the
// person's own budget. Every sum is made here by code, in whole cents.

import { emailButtons } from './todo.mjs';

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
  const of = data.payments.filter((p) => p.day.startsWith(month)), counted = of.filter((p) => p.currency === '$');
  const current = month === data.today.slice(0, 7);
  const budget = (id, spent) => (current && data.budgets[id] ? budgetLine(spent, data.budgets[id]) : null);
  const total = sum(counted);
  return {
    month, title: titleOf(month), current, total, budget: budget('total', total),
    groups: Object.entries(data.categories).map(([id, name]) => {
      const items = counted.filter((p) => p.category === id), cents = sum(items);
      return { id, name, cents, items, budget: budget(id, cents) };
    }).filter((g) => g.items.length || g.budget).sort((a, b) => b.cents - a.cents),
    other_currency: of.filter((p) => p.currency !== '$'),
  };
}

// What to say on the first page and count on the tab: a budget that is nearly or fully used
export function budgetSigns(data) {
  if (!data) return [];
  const m = monthOf(data, data.today.slice(0, 7));
  return [{ name: 'This month', budget: m.budget }, ...m.groups].filter((x) => x.budget && x.budget.level !== 'ok')
    .map((x) => ({ name: x.name, level: x.budget.level, text: `${x.name}: ${x.budget.level === 'near' ? `${x.budget.percent}% of the budget is used, ${x.budget.text}` : x.budget.level === 'full' ? 'the whole budget is used' : x.budget.text}.` }));
}

// "1,200", "$85.50" -> cents, "" -> null (no budget), anything else -> undefined
export function readAmount(text) {
  const t = text.trim();
  if (t === '') return null;
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  const cents = m ? Number(m[1].replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : 0;
  return cents >= 100 && cents <= 100_000_000 ? cents : undefined;
}

// load(): asks Haven -> the answer of moneyView(). save(change): keeps a budget or a type, or throws.
// changed(): something the rest of the page shows changed. account(): the person's address, or null
export function createMoney({ $, el, load, save, changed = () => {}, account = () => null }) {
  let data = null, problem = false, busy = false, month = null, editing = null, said = '';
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
    el('p', 'place', [p.date, p.refund && 'Money back', p.confirmed && 'You said it is paid', p.twice && 'Same amount a few days before: maybe counted twice'].filter(Boolean).join('. ')),
    el('div', 'money-tools', typeOf(p), emailButtons(el, { id: p.email, title: p.name, account: account() })));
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
    el('p', b.late && !b.looks_paid ? 'overdue' : 'place', `${b.due}${b.looks_paid ? '. A receipt came, so it is not in this total' : b.late ? ', overdue. Not confirmed as paid' : ''}`));

  // The budget box: one amount for the whole month, and one for each type if wanted
  function budgetBox() {
    if (!editing) return button('', Object.keys(data.budgets).length ? 'Change budget' : 'Set a monthly budget', () => { editing = Object.fromEntries(['total', ...Object.keys(data.categories)].map((id) => [id, data.budgets[id] ? dollars(data.budgets[id]).slice(1).replace(/\.00$/, '') : ''])); said = ''; draw(); $('budget-total').focus(); });
    const field = (id, name) => {
      const input = el('input'), label = el('label', '', name);
      Object.assign(input, { id: `budget-${id}`, inputMode: 'decimal', value: editing[id], placeholder: 'No limit', autocomplete: 'off' });
      input.addEventListener('input', () => { editing[id] = input.value; });
      label.htmlFor = input.id;
      return el('div', 'budget-field', label, el('span', '', '$'), input);
    };
    const form = el('form', 'budget-form', el('h3', '', 'Budget for a month'), field('total', 'Everything together'), el('p', 'place', 'By type, only if you want. Leave empty for no limit.'),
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
    $('money-body').replaceChildren(
      el('div', 'stepper', arrow('money-back', '\u2039', 'Month before', at + 1), select, arrow('money-ahead', '\u203a', 'Month after', at - 1)),
      el('p', 'money-total', dollars(m.total)),
      el('p', 'place', m.current ? 'Paid so far this month, by email' : 'Paid that month, by email'),
      ...(m.budget ? [bar(m.budget)] : []),
      ...(m.current ? [el('div', 'actions', budgetBox())] : []), status,
      ...m.groups.map((g) => group(`${m.month}${g.id}`, g.name, dollars(g.cents), g.items, g.budget)),
      ...(m.groups.length === 0 ? [el('p', 'free', 'Nothing found for this month')] : []),
      ...(m.other_currency.length ? [group(`${m.month}*`, 'In another currency, not in the total', '', m.other_currency)] : []),
      ...(m.current ? [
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
      if (editing) return;
      draw();
      if (busy) return;
      busy = true;
      problem = false;
      try { data = await load() ?? data; } catch { problem = true; }
      busy = false;
      if (!editing) draw();
      changed();
    },
    forget() { data = null; month = null; editing = null; said = ''; opened.clear(); $('money-body').replaceChildren(); },
  };
}
