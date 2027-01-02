// Puts the day on the page. Text is always set as text, never as HTML, because
// event titles and emails are written by other people.

import { WAY_NAMES, createWays } from './ways.mjs';
import { createAsks, nextState, waitingAsks } from './asks.mjs';
import { CONFIG } from './config.mjs';
import { checkText, clock, counts, datesOf, dayTo, elevatorSigns, headsUp, isDayOver, isOld, leaveLine, monthTitle, nextUp, plusDays, problemText, span, stateOf, step as stepBy, todoSign, wayOf } from './logic.mjs';
import { createLock } from './lock.mjs';
import { createMoney } from './money.mjs';
import { createNotMine } from './not-mine.mjs';
import { createNudges } from './nudges.mjs';
import { createOffline, offlineText, withQueue } from './offline.mjs';
import { createRouteMap } from './route-map.mjs';
import { SignInError, createSession } from './session.mjs';
import { createTodo, nextTodos } from './todo.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, className, ...children) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children.filter((c) => c !== null && c !== undefined && c !== '' && c !== false));
  return e;
};
// Shown before a route is opened, so that there is time to plan for it (D74).
const alertBox = (a) => el('p', 'elevator', el('strong', '', a.title), a.text);
const tabs = [...document.querySelectorAll('nav button')];
// The page keeps the last answer on this device, for when there is no internet (D84).
const GET_MS = 25_000, POST_MS = 30_000, CHECK_MS = 170_000, AGAIN_MS = 60_000;
const session = CONFIG && createSession(CONFIG, { fetch: (url, init) => fetch(url, { signal: AbortSignal.timeout(GET_MS), ...init }) });
const offline = createOffline();
const notMine = createNotMine({ $, el, redraw: () => { if (view) draw(); }, reload: async () => { if (CONFIG) await reload(); }, save: async (change) => { if (!CONFIG) pretendNotMine(change); else if (!(await askHaven('', change))) throw new Error('not signed in'); } });
const todo = createTodo({ $, el, today: () => view.days[0]?.date ?? new Date(now()).toLocaleDateString('en-CA', { timeZone: view.time_zone }), move: moveTodo, inCalendar: () => view?.moves_calendar === true, asksPaid: () => view?.money_on === true, account: () => session?.email() ?? null, changed: () => draw(), save: saveTodo, notMine });
const routeMap = createRouteMap({
  el,
  load: async () => { const lib = await import('./maplibre/maplibre-gl.mjs'); lib.setWorkerUrl(new URL('./maplibre/maplibre-gl-worker.mjs', import.meta.url).href); return lib; },
  // A square without streets, such as the harbour, has no file.
  read: async (square) => { const r = await fetch(`streets/${square}.json`); if (r.ok) return r.json(); if (r.status === 404) return []; throw new Error('not read'); },
});
const lock = createLock({ pretend: !CONFIG, personId: () => session?.id() ?? null, ask: (change) => askHaven('', change), refresh: async () => { try { if (await askHaven('?view=money')) lock.gone(); } catch (error) { if (error.status !== 423) throw error; } } });
const money = createMoney({ $, el, lock, clock: (ms) => clock(ms, view), bank: async (change) => { if (!CONFIG) return pretendBank(change); const answer = await askHaven('', change, 'bank'); if (!answer) throw new Error('not signed in'); return answer; }, isOpen: () => shown === 'money', account: () => session?.email() ?? null, load: loadMoney, saved: () => (CONFIG && !lock.isOn() ? offline.money() : null), changed: () => { if (view) drawCounts(); }, save: async (change) => { if (CONFIG && !(await askHaven('', change))) throw new Error('not signed in'); } });
async function loadMoney() {
  if (!CONFIG) return view.money;
  if (lock.isOn()) offline.dropMoney(false);
  try {
    const answer = await askHaven('?view=money');
    if (answer) {
      lock.gone();
      const copy = lock.isOn() ? await lock.seal(answer) : answer;
      if (copy) offline.keepMoney(copy); else offline.dropMoney();
    }
    return answer;
  } catch (error) {
    // A readable copy from before the lock goes away.
    if (error.status === 423) { offline.dropMoney(false); return null; }
    const saved = error.message === 'offline' && (lock.isOn() ? await lock.unseal(offline.sealedMoney()) : offline.money());
    if (!saved) throw error;
    return saved;
  }
}
async function saveTodo({ id, calendar }, done, paid, cents) {
  if (!CONFIG) pretendPaid(id, done, paid, cents);
  else {
    const change = { id, done, ...(calendar && { calendar }), ...(paid !== undefined && { paid }), ...(cents && { paid_cents: cents }) };
    try {
      if (!(await askHaven('', change))) throw new Error('not signed in');
      offline.drop(id);
      offline.mark(change);
      changedSince.push(change);
    } catch (error) {
      // Without internet it waits on this device, and is sent before the page is read again.
      if (error.message !== 'offline' || !offline.add(change)) throw error;
      net = 'off';
      return;
    }
  }
  if (view.money_on) money.open();
}
// The made-up day has one made-up bank to connect.
function pretendBank(change) {
  const b = view.money.bank;
  const list = change.sort === 'investments' ? 'investments' : 'banks';
  if (change.start) { if (!change.again) b.next = list; b.cards = change.cards ? change.again : null; return { ok: true, url: 'https://plaid.com/' }; }
  if (change.finish) { const more = b.banks.find((x) => x.id === b.cards); if (more) { delete more.ask_cards; more.accounts.find((a) => a.card).statement = { cents: 4200, on: '2026-12-28', minimum: 2500, due: '2027-01-22', paid: null, paid_on: null }; } if (b.next) b[b.next] = structuredClone(view.money[`pretend_${b.next}`]); delete b.next; return { ok: true, result: 'connected' }; }
  if (change.remove) for (const l of ['banks', 'investments']) b[l] = b[l].filter((x) => x.id !== change.remove);
  return { ok: true };
}
// The made-up day keeps its own payments.
function pretendPaid(id, done, paid, typed) {
  const m = view.money, today = view.days[0], bill = m.to_pay.find((b) => b.id === id) ?? m.taken?.find((b) => b.id === id);
  if (!bill) return;
  m.payments = m.payments.filter((p) => p.id !== id);
  m.taken = [...(m.taken ?? []).filter((b) => b !== bill), ...(done ? [bill] : [])];
  m.to_pay = m.to_pay.filter((b) => b !== bill).concat(done ? [] : [bill]);
  const cents = typed ?? bill.cents;
  if (done && paid && cents && !bill.looks_paid) m.payments.unshift({ id, name: bill.name, category: 'home', ...(bill.card && { card: true }), cents, currency: bill.currency, day: today.date, date: today.date_text, email: null, confirmed: true });
}
function pretendNotMine({ not_mine: about, mine_again: key }) {
  if (key) { view.not_mine = view.not_mine.filter((p) => p.key !== key); return; }
  const all = [...view.todo.items, ...view.todo.orders, ...view.todo.notices], email = about.id ? all.find((x) => x.id === about.id).email : view.asks.find((a) => a.id === about.ask).email;
  for (const list of ['items', 'orders', 'notices']) view.todo[list] = view.todo[list].filter((x) => x.email !== email);
  view.asks = view.asks.filter((a) => a.email !== email);
  view.not_mine = [...(view.not_mine ?? []), { key: about.name.toLowerCase(), name: about.name }];
}
const nudges = createNudges({ $, pretend: !CONFIG, shows: () => shown === 'todo' && net !== 'off', key: () => view?.push_key ?? null, anywhere: () => view?.nudges_on === true, ask: (change) => askHaven('', change) });
async function moveTodo(thing, day, undo, time) {
  if (CONFIG) {
    const answer = await askHaven('', { id: thing.id, move_to: day, undo, time, ...(undo && { minutes: thing.minutes }) });
    if (!answer) throw new Error('not signed in');
    if (!answer.ok) throw new Error(answer.problem);
    return reload();
  }
  const item = view.todo.items.find((i) => i.id === thing.id);
  const words = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
  const moves = item.moves + (undo ? -1 : 1);
  Object.assign(item, { date: day, time, from: `your calendar${time ? `, ${new Date(`${day}T${time}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}` : ''}`, due: `${undo ? 'Back on' : 'Due'} ${words}`, group: day < view.days[0].date ? 'Overdue' : 'Next 7 days', moves, moved_often: moves >= 3 ? `You have moved this ${moves} times. Make it smaller, give it a fixed time, or let it go.` : null });
}
// In the made-up day, nothing is asked of anyone: the page only shows what would happen.
const pretend = (ask, decision) => {
  const gone = decision === 'not_there';
  if (!gone && decision !== 'another') { ask.state = nextState(decision); return; }
  if (gone && !ask.places?.length) { view.asks = view.asks.filter((a) => a !== ask); return; }
  const { places: [next, ...rest], id, state, ...shown } = ask, places = gone ? rest : [...rest, { ...shown }];
  Object.assign(ask, next, { state: gone ? 'waiting' : state, places, another: places.length > 0 });
};
const asks = createAsks({ $, el, notMine, account: () => session?.email() ?? null, reload: async () => { if (CONFIG) await reload(); else draw(); }, save: async (ask, decision) => { if (!CONFIG) pretend(ask, decision); else if (!(await askHaven('', { ask: ask.id, ...(['another', 'not_there'].includes(decision) ? { [decision]: true } : { decision }) }))) throw new Error('not signed in'); }, saveBank: async (bank) => { if (!CONFIG) view.cash_banks = null; else if (!(await askHaven('', { cash_bank: bank }))) throw new Error('not signed in'); } });
// at: the day the calendar was turned to, or null for today's own (D78). known: the days read so far
let view = null, known = new Map(), rangeProblem = false, reading = false, at = null, shown = 0, when = 0, picked = null, demoStart = null, opened = false, checking = false, checkSaid = '';
// net: 'on', 'reading' while the saved day is shown until the new one comes, or 'off'
// changedSince: checked off while the day was being read, which that answer may not know yet
let net = 'on', tried = 0, loading = null, changedSince = [];
// The day with the ways the person chose (D102)
const ways = createWays();
let days = [];
// The made-up day has its own clock, which starts when the page is opened.
const now = () => (demoStart === null ? Date.now() : view.made_at_ms + (Date.now() - demoStart));

function stop(event) {
  const state = shown === 0 ? stateOf(event, now()) : 'later';
  const place = event.online ? 'Online' : event.place;
  return el('li', `stop ${state}`,
    el('p', 'time', event.home ? `About ${event.start}` : `${event.start} to ${event.end}`),
    el('p', 'title', event.title),
    place && el('p', 'place', place),
    event.airport && el('p', 'here', `${event.airport.text[0].toUpperCase()}${event.airport.text.slice(1)}`),
    event.covered && el('p', 'place', event.covered === 'you are away' ? 'While you are away' : `Covered ${event.covered}`),
    state === 'now' && shown === 0 && !event.covered ? el('p', 'here', 'Now') : null);
}

// Something to do that the person wrote on the calendar: no line stops there.
function reminder(r) {
  const done = view.todo?.items.some((i) => i.id === r.id && i.done);
  return el('li', `stop remind${done ? ' done' : ''}`, el('p', 'time', r.start ?? 'Any time'), el('p', 'title', r.title), el('p', 'place', done ? 'Done' : 'To do'));
}

function wayTo(event, open) {
  if (event.routes.length === 0 && !event.leave) return null;
  const way = wayOf(event);
  const past = shown === 0 && event.start_ms <= now();
  const summary = el('summary', '',
    el('span', 'leave', event.leave ? leaveLine(event, clock(event.leave.at_ms, view)) : 'No leave time'),
    way.label && el('span', `kind ${way.kind}`, way.label),
    event.elevator_alert && !past ? el('span', 'elevator', el('strong', '', 'Elevator out'), event.elevator_alert.text) : null);
  const routes = event.routes.filter((p) => ['step_free', 'stairs'].includes(p.kind)).length;
  summary.dataset.routes = event.ways ? 'directions' : routes > 1 ? `${routes} routes` : event.leave ? 'route' : 'why';
  const mapButton = (p) => {
    if (p.drive_to) {
      const a = el('a', 'open-email', 'Open in Google Maps, with traffic now');
      Object.assign(a, { href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.drive_to)}&travelmode=driving`, target: '_blank', rel: 'noopener noreferrer' });
      return a;
    }
    if (!p.map) return null;
    const b = el('button', 'show-map', 'Show map');
    b.type = 'button';
    b.setAttribute('aria-label', `Show map: ${p.label ?? 'route'}, to ${event.title}`);
    b.addEventListener('click', () => routeMap.show(p.map, { title: event.home ? 'Way home' : event.title, from: event.from ?? 'home', to: event.home ? 'home' : event.place ? event.place.split(',')[0] : event.title }));
    return b;
  };
  const choice = event.ways && el('div', 'ways', ...event.ways.map((w) => {
    const b = el('button', '', el('strong', '', WAY_NAMES[w.mode]), el('span', '', span(w.leave.minutes)));
    b.type = 'button';
    b.dataset.way = `${event.mark} ${w.mode}`;
    b.setAttribute('aria-pressed', String(w.mode === event.way));
    b.addEventListener('click', () => { ways.choose(event.mark, w.mode); draw(); document.querySelector(`[data-way="${CSS.escape(b.dataset.way)}"]`)?.focus(); });
    return b;
  }));
  choice?.setAttribute('role', 'group');
  choice?.setAttribute('aria-label', `How to go: ${event.title}`);
  const own = event.usual !== undefined && el('p', 'note', 'Chosen on this device, for this day. Your email, the widget and the warnings keep the usual way.');
  const details = el('details', '', summary, choice, own, ...event.routes.map((p) => el('div', `part ${p.kind ?? ''}`, p.label && el('h3', '', p.label), ...p.notes.map((n) => el('p', '', n)), mapButton(p))));
  details.dataset.id = event.id;
  details.open = open.has(event.id);
  return el('li', `way ${way.kind}${past ? ' past' : ''}`, details);
}

// One day of the week or month: only what is planned, no routes.
function dayList(day, label) {
  return el('section', 'day',
    el('h3', '', label ?? `${day.weekday} ${day.date_text}`),
    ...day.all_day.map((title) => el('p', 'row', el('span', 'when', 'All day'), el('span', 'what', title))),
    ...day.events.map((e) => el('p', `row${e.reminder ? ' remind' : ''}`, el('span', 'when', e.when), el('span', 'what', el('strong', '', e.title), (e.online || e.place) && el('span', 'place', e.online ? 'Online' : e.place)))),
    day.all_day.length + day.events.length === 0 ? el('p', 'free', 'Nothing scheduled') : null,
    day.did && el('ul', 'did', ...day.did.map((text) => el('li', '', text))));
}

const todayDate = () => view.days[0]?.date ?? new Date(now()).toLocaleDateString('en-CA', { timeZone: view.time_zone });
const nameOf = (day) => {
  const today = todayDate();
  return `${day.date === today ? 'Today, ' : day.date === plusDays(today, 1) ? 'Tomorrow, ' : day.date === plusDays(today, -1) ? 'Yesterday, ' : ''}${day.weekday} ${day.date_text}`;
};

function month(days) {
  const today = todayDate(), title = at ? monthTitle([{ date: at }]) : monthTitle(days);
  const day = days.find((d) => d.date === picked) ?? days.find((d) => d.date === (at ?? today));
  const cells = days.map((d) => {
    const many = d.all_day.length + d.events.length;
    const date = Number(d.date.slice(8));
    const b = el('button', `cell${d.date < today || (at && d.date.slice(0, 7) !== at.slice(0, 7)) ? ' past' : ''}${d.date === today ? ' today' : ''}`, el('span', 'number', String(date)), el('span', 'dots', '\u25CF'.repeat(Math.min(many, 3)) + (many > 3 ? '+' : '')));
    b.setAttribute('aria-label', `${nameOf(d)}: ${many === 0 ? 'nothing scheduled' : many === 1 ? '1 event' : `${many} events`}`);
    b.setAttribute('aria-pressed', String(d === day));
    b.dataset.date = d.date;
    b.addEventListener('click', () => { picked = d.date; draw(); });
    return b;
  });
  return [el('h2', '', title), el('div', 'grid', ...days.slice(0, 7).map((d) => { const h = el('span', 'head', d.weekday.slice(0, 3)); h.setAttribute('aria-hidden', 'true'); return h; }), ...cells), dayList(day, nameOf(day))];
}

function drawRange() {
  const focused = document.activeElement?.dataset?.date;
  const days = datesOf(shown, at, todayDate()).map((d) => known.get(d));
  const missing = days.includes(undefined);
  if (missing) $('range').replaceChildren(el('p', 'free', rangeProblem ? (net === 'off' ? 'Offline: Haven saved only today and tomorrow. The rest shows when you are online.' : 'The calendar could not be read. Try again in a minute.') : 'Loading…'));
  else if (shown === 'month') $('range').replaceChildren(...month(days));
  else if (shown === 'day') $('range').replaceChildren(el('h2', '', nameOf(days[0])), dayList(days[0], days[0].date < todayDate() ? 'What was planned' : 'What is planned'));
  else $('range').replaceChildren(el('h2', '', at ? `${days[0].date_text} to ${days[6].date_text}` : 'The next 7 days'), ...days.map((d) => dayList(d, nameOf(d))));
  if (focused) document.querySelector(`[data-date="${CSS.escape(focused)}"]`)?.focus();
}

// Days are read when they are opened, and nothing of them is kept.
async function loadRange() {
  const wanted = () => (view && isWide() ? datesOf(shown, at, todayDate()).find((d) => !known.has(d)) : undefined);
  const from = wanted();
  if (!from || reading) return;
  reading = true;
  rangeProblem = false;
  try {
    const days = (CONFIG ? await askHaven(`?view=range&from=${from}`) : view.range)?.days ?? [];
    days.forEach((d) => known.set(d.date, d));
    rangeProblem = !known.has(from);
  } catch {
    rangeProblem = true;
  }
  reading = false;
  if (view && !$('today').hidden) draw();
  // Turned further while this was being read
  if (!rangeProblem && wanted()) loadRange();
}
const isWide = () => ['day', 'week', 'month'].includes(shown);
const TITLES = { todo: 'To do', info: 'For your attention', money: 'Money' };

function drawCounts() {
  const signs = view.money_on ? money.signs() : [];
  for (const [tab, n] of Object.entries(counts(view, waitingAsks(view.asks).length, signs.length))) {
    const badge = $(`count-${tab}`);
    badge.hidden = n === 0;
    badge.textContent = n > 99 ? '99+' : String(n);
    // Read aloud as part of the button's name
    badge.closest('button').setAttribute('aria-label', `${TITLES[tab] ?? 'Calendar'}${n ? `, ${n} waiting` : ''}`);
  }
  // What can't wait has its own red box.
  const urgent = signs.filter((s) => s.level === 'missing'), others = signs.filter((s) => s.level !== 'missing');
  for (const [id, list] of [['money-alert', urgent], ['money-hint', others]]) {
    $(id).hidden = shown !== 0 || list.length === 0;
    $(`${id}-text`).textContent = list.map((s) => s.text).join(' ');
  }
}

const todosFirst = () => Boolean(view.days[0] && view.todo && isDayOver(view.days[0], now()) && nextTodos(view.todo).length);

function draw() {
  days = view.days.map(ways.apply(view));
  if (typeof shown === 'number') at = null;
  const wide = isWide();
  const day = typeof shown === 'string' ? null : days[shown];
  const today = days[0];
  const sign = today && todosFirst() ? todoSign(nextTodos(view.todo)) : today ? nextUp(today, now(), view) : { title: 'Today', big: 'Not available', small: '', event: null };
  $('where').textContent = sign.title;
  $('big').textContent = sign.big;
  $('small').textContent = sign.small;
  const way = sign.event && sign.kind !== 'done' ? wayOf(sign.event) : { label: null };
  $('way').replaceChildren(...(way.label ? [el('span', `badge ${way.kind}`, way.label), sign.event.elevator_alert && alertBox(sign.event.elevator_alert)].filter(Boolean) : []));

  $('offline').hidden = net === 'on';
  $('offline').textContent = net === 'off' ? offlineText(view, now(), offline.queue().length) : net === 'reading' ? `Reading the newest. This is from ${clock(view.made_at_ms, view)}.` : '';
  const problem = problemText(view.problems);
  $('problem').hidden = !problem;
  $('problem').textContent = problem ?? '';
  const calendar = !['todo', 'info', 'money'].includes(shown);
  if (calendar) when = shown;
  $('sign').classList.toggle('small', !calendar);
  $('tab-title').hidden = calendar;
  $('tab-title').textContent = TITLES[shown] ?? '';
  tabs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === (calendar ? 'calendar' : shown))));
  $('when-row').hidden = !calendar;
  $('when').value = String(when);
  $('to-today').hidden = shown === 0;
  const unit = shown === 'week' ? '7 days' : shown === 'month' ? 'month' : 'day';
  $('earlier').setAttribute('aria-label', `Earlier: ${unit} before`);
  $('later').setAttribute('aria-label', `Later: ${unit} after`);
  if (document.activeElement !== $('go-date')) $('go-date').value = at ?? (shown === 1 ? plusDays(todayDate(), 1) : todayDate());
  drawCounts();
  $('range').hidden = !wide;
  ['date', 'all-day', 'conflicts', 'line'].forEach((id) => { $(id).hidden = !day; });
  if (wide) drawRange();
  const ahead = days[1] && (shown === 0 || (shown === 'todo' && today && isDayOver(today, now()))) ? headsUp({ ...days[1], events: days[1].events.map((e) => (e.leave ? { ...e, leave_text: clock(e.leave.at_ms, view) } : e)) }, view.todo) : null;
  $('tomorrow').hidden = !ahead;
  if (ahead) {
    $('tomorrow-first').textContent = ahead.first;
    $('tomorrow-more').textContent = ahead.more;
    $('tomorrow-notes').replaceChildren(...ahead.notes.map((n) => el('p', 'hint', n)));
  }
  $('email-problem').hidden = calendar || !view.email.problem;
  $('email-problem').textContent = view.email.problem ?? '';
  $('email-check').hidden = calendar || !view.email.can_check || net === 'off';
  $('email-checked').textContent = [checking ? 'Reading your email. This can take a minute.' : view.email.checked_at_ms ? `Email last read at ${clock(view.email.checked_at_ms, view)}.` : 'Your email has not been read yet today.', checkSaid].filter(Boolean).join(' ');
  $('email-now').disabled = checking;
  $('todo').hidden = shown !== 'todo';
  $('info').hidden = shown !== 'info';
  $('money-tab').hidden = !view.money_on;
  $('money').hidden = shown !== 'money';
  todo.drawInfo(view.todo, view.email.lines.length);
  todo.draw(view.todo, shown === 'todo' || shown === 'info');
  asks.draw(view.asks, shown === 'todo', view.cash_banks ?? null);
  nudges.draw();
  notMine.draw(view.not_mine, shown === 'todo' || shown === 'info');
  const waiting = waitingAsks(view.asks);
  $('ask-hint').hidden = shown !== 0 || waiting.length === 0;
  $('ask-hint-text').textContent = waiting.length === 1 ? (waiting[0].move ? `Haven asks: has ${waiting[0].title} moved?` : `Haven asks: add ${waiting[0].title} to your calendar?`) : `Haven has ${waiting.length} questions about your calendar.`;
  $('soon').hidden = shown !== 0 || !view.todo;
  if (view.todo) todo.drawSoon(view.todo);

  const open = new Set([...document.querySelectorAll('#line details[open]')].map((d) => d.dataset.id));
  const focused = document.activeElement?.closest?.('details')?.dataset.id;
  $('date').textContent = day ? `${day.weekday} ${day.date_text}` : '';
  $('all-day').textContent = [day?.all_day.length && `All day: ${day.all_day.join(', ')}.`, ...(day?.notes ?? [])].filter(Boolean).join(' ');
  // The next trip's own is already at the top.
  const signs = day ? elevatorSigns(day, shown === 0 ? now() : 0).filter((a) => shown !== 0 || a !== sign.event?.elevator_alert) : [];
  $('conflicts').replaceChildren(...signs.map(alertBox), ...(day?.conflicts ?? []).map((c) => el('p', '', el('strong', '', 'Tight spot'), c)));
  const line = (day?.events ?? []).map((e) => ({ at: e.start_ms, rows: [wayTo(e, open), stop(e)].filter(Boolean) }));
  const wrote = (day?.reminders ?? []).map((r) => ({ at: r.start_ms ?? 0, rows: [reminder(r)] }));
  $('line').replaceChildren(...[...line, ...wrote].sort((a, b) => a.at - b.at).flatMap((x) => x.rows));
  if (day && line.length + wrote.length === 0) $('line').append(el('li', 'stop', el('p', 'title', 'Nothing scheduled')));
  if (focused) document.querySelector(`details[data-id="${CSS.escape(focused)}"] summary`)?.focus();

  $('email-section').hidden = shown !== 'info' || view.email.lines.length === 0;
  $('email-lines').replaceChildren(...view.email.lines.map((l) => el('li', '', l)));
  $('email-note').textContent = view.email.note ?? '';
  const coming = view.briefing?.coming_up ?? [];
  $('coming').hidden = coming.length === 0 || !calendar || at !== null;
  $('coming-list').replaceChildren(...coming.map((c) => el('div', 'ahead',
    el('h3', '', `${c.in_days}: ${c.title}`),
    el('p', 'place', c.place ? `${c.when}, ${c.place}` : c.when),
    el('ul', '', ...c.steps.map((s) => el('li', '', `${s.step} `, el('strong', '', s.by)))))));
  $('briefing').hidden = shown !== 0 || !view.briefing;
  if (view.briefing) {
    $('overview').textContent = view.briefing.overview;
    $('priorities').replaceChildren(...view.briefing.priorities.map((p) => el('li', '', el('strong', '', p.title), document.createElement('br'), p.reason)));
    $('prepare').hidden = view.briefing.preparation.length === 0;
    $('preparation').replaceChildren(...view.briefing.preparation.map((x) => el('li', '', x)));
  }
  $('updated').textContent = `${view.demo ? 'A made-up day, to show the design. ' : ''}Updated at ${clock(view.made_at_ms, view)}.${net === 'on' && isOld(view.made_at_ms, now()) ? ' That is a while ago: tap Refresh.' : ''}`;
}

function show(which) {
  $('signin').hidden = which !== 'signin';
  $('today').hidden = which !== 'today';
}

// -> the answer, or null if the person has to sign in. Throws 'offline' if Haven can't be reached at all.
async function askHaven(query = '', change = null, part = 'today') {
  let r = null;
  try {
    const token = await session.token();
    r = token && await fetch(`${CONFIG.url}/functions/v1/${part}${query}`, {
      headers: { authorization: `Bearer ${token}`, apikey: CONFIG.key, ...(lock.token() && { 'x-haven-money': lock.token() }), ...(change && { 'content-type': 'application/json' }) }, cache: 'no-store',
      signal: AbortSignal.timeout(change?.check_email || part === 'bank' ? CHECK_MS : change ? POST_MS : GET_MS),
      ...(change && { method: 'POST', body: JSON.stringify(change) }),
    });
  } catch {
    throw new Error('offline');
  }
  if (!r || r.status === 401) { offline.clear(); show('signin'); return null; }
  if (r.status === 423) lock.met(await r.json().catch(() => null));
  if (!r.ok) throw Object.assign(new Error('not read'), { status: r.status });
  return r.json().catch(() => { throw new Error('offline'); });
}

// What was checked off without internet. What Haven refuses, such as something that is gone, is let go.
async function sendQueue() {
  for (const change of offline.queue()) {
    try {
      if (!(await askHaven('', change))) return;
    } catch (error) {
      if (!(error.status >= 400 && error.status < 500)) throw error;
    }
    offline.sent(change);
  }
}

function showDay(answer) {
  view = answer;
  // Read again when another day is opened, or now if one is open.
  known = new Map();
  rangeProblem = false;
  // Once per opening, so that it never takes the person away from another tab.
  if (!opened && todosFirst()) shown = 'todo';
  opened = true;
  show('today');
  if (['#todo', '#day', '#money'].includes(location.hash)) { shown = location.hash === '#day' ? 0 : location.hash.slice(1); history.replaceState(null, '', location.pathname); }
  draw();
}

// Two at once would send what waits twice.
const load = () => (loading ??= loadNow().finally(() => { loading = null; }));
// After a change: an answer that was already on its way could be from before it.
const reload = async () => { await loading?.catch(() => {}); return load(); };
async function loadNow() {
  $('refresh').disabled = true;
  tried = Date.now();
  changedSince = [];
  try {
    if (!CONFIG) {
      demoStart = Date.now();
      showDay(await (await fetch('demo.json')).json());
    } else {
      // The saved day at once, then the new one
      const saved = view ? null : offline.day(Date.now());
      if (saved) { net = 'reading'; showDay(saved); if (view.money_on) money.open(true); }
      await sendQueue();
      const answer = await askHaven();
      if (!answer) return;
      net = 'on';
      offline.keepDay(answer);
      showDay(withQueue(answer, [...changedSince, ...offline.queue()]));
    }
    loadRange();
    if (view.money_on) money.open();
    nudges.start();
  } catch (error) {
    show('today');
    const isOffline = error.message === 'offline';
    // What was there stays, with its own time next to it.
    if (CONFIG) view = offline.day(Date.now()) ?? view;
    net = view && isOffline ? 'off' : 'on';
    if (view) draw();
    else $('big').textContent = 'Not available';
    if (view && isOffline) return;
    $('problem').hidden = false;
    $('problem').textContent = isOffline ? 'You are offline. Haven saves your day on this device once it was opened with internet.' : 'Haven could not be reached. Try again in a minute.';
  } finally {
    $('refresh').disabled = false;
  }
}

async function checkNow() {
  if (checking) return;
  checking = true;
  checkSaid = '';
  draw();
  let said;
  try {
    const answer = CONFIG ? await askHaven('', { check_email: true }) : { result: 'read', emails: 0 };
    if (!answer) return;
    said = checkText(answer);
    if (CONFIG) await reload(); else view.email.checked_at_ms = now();
  } catch (error) {
    said = checkText({ result: error.message === 'offline' ? 'offline' : null });
  } finally {
    checking = false;
  }
  checkSaid = said;
  draw();
}

function pick(what, day = null) {
  checkSaid = '';
  shown = what;
  at = day;
  picked = null;
  if (!view) return;
  draw();
  loadRange();
  if (shown === 'money') money.open();
}
// Calendar opens where it was left; tapped once more, it goes back to today.
let left = null;
const isCalendar = () => !(shown in TITLES);
tabs.forEach((b) => b.addEventListener('click', () => {
  const next = b.dataset.show;
  if (next === 'calendar') { if (isCalendar()) pick(0); else pick(when, left); } else { if (isCalendar()) left = at; pick(next); }
  window.scrollTo(0, 0);
}));
$('when').addEventListener('change', () => pick(/^\d$/.test($('when').value) ? Number($('when').value) : $('when').value));
const turn = (n) => { if (!view) return; const next = stepBy(shown, at, todayDate(), n); pick(next.view, next.at); };
$('earlier').addEventListener('click', () => turn(-1));
$('later').addEventListener('click', () => turn(1));
$('to-today').addEventListener('click', () => { pick(0); $('when').focus(); });
$('go-date').addEventListener('change', () => { if (view && /^\d{4}-\d\d-\d\d$/.test($('go-date').value)) { const next = dayTo($('go-date').value, todayDate()); pick(next.view, next.at); } });
for (const id of ['money-alert-button', 'money-hint-button']) $(id).addEventListener('click', () => { pick('money'); window.scrollTo(0, 0); $('tab-title').focus(); });
$('see-tomorrow').addEventListener('click', () => { pick(1); $('when').focus(); });
$('refresh').addEventListener('click', () => { checkSaid = ''; load(); });
$('email-now').addEventListener('click', checkNow);
$('undo-button').addEventListener('click', todo.undo);
$('nudges-button').addEventListener('click', nudges.change);
$('nudges-test').addEventListener('click', () => nudges.test());
$('nudges-test-elevator').addEventListener('click', () => nudges.test('elevator'));
// A nudge was tapped while the page was open.
navigator.serviceWorker?.addEventListener('message', (e) => { if (['todo', 'day', 'money'].includes(e.data) && CONFIG && session.signedIn()) { shown = e.data === 'day' ? 0 : e.data; opened = true; load(); } });
$('asks-save-button').addEventListener('click', asks.saveAll);
$('ask-hint-button').addEventListener('click', () => { pick('todo'); $('asks-title').focus(); });
$('all-todos').addEventListener('click', () => { pick('todo'); tabs[1].focus(); });
$('sign-out').hidden = !CONFIG;
$('sign-out').addEventListener('click', async () => { await nudges.stop(); offline.clear(true); lock.forget(); ways.forget(); net = 'on'; notMine.forget(); routeMap.close(); view = null; known = new Map(); at = null; left = null; todo.forget(); asks.forget(); money.forget(); ['money-alert-text', 'money-hint-text', 'asks-list', 'asks-later-list', 'asks-no-list', 'ask-hint-text', 'todo-list', 'info-list', 'tomorrow-first', 'tomorrow-more', 'tomorrow-notes', 'done-items', 'soon-list', 'line', 'range', 'conflicts', 'email-lines', 'coming-list', 'priorities', 'preparation', 'overview', 'where', 'big', 'small', 'way'].forEach((id) => $(id).replaceChildren()); show('signin'); await session.signOut(); });

async function submit(form, work) {
  const button = form.querySelector('button');
  button.disabled = true;
  $('signin-message').textContent = '';
  try {
    await work();
  } catch (error) {
    $('signin-message').textContent = error instanceof SignInError ? error.message : 'Haven could not be reached. Try again in a minute.';
  } finally {
    button.disabled = false;
  }
}
const step = (codeSent) => { $('email-form').hidden = codeSent; $('code-form').hidden = !codeSent; $(codeSent ? 'code' : 'email').focus(); };
$('email-form').addEventListener('submit', (e) => {
  e.preventDefault();
  submit(e.target, async () => {
    await session.sendCode($('email').value.trim());
    step(true);
    $('signin-message').textContent = 'If that address belongs to Haven, a code is on its way.';
  });
});
$('code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  submit(e.target, async () => {
    await session.useCode($('email').value.trim(), $('code').value.trim());
    $('code').value = '';
    step(false);
    await load();
  });
});
$('other-email').addEventListener('click', () => step(false));

// The countdown moves on by itself; coming back after a while is like opening the page again.
const lockCheck = () => { if (lock.check(document.hidden)) money.lock(); };
for (const kind of ['pointerdown', 'keydown', 'input', 'scroll']) addEventListener(kind, () => lock.touched(), { passive: true });
document.addEventListener('visibilitychange', lockCheck);
setInterval(lockCheck, 5_000);
setInterval(() => { if (!view || $('today').hidden) return; if (net === 'off' && !document.hidden && Date.now() - tried > AGAIN_MS) load(); else draw(); }, 15_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && CONFIG && view && isOld(view.made_at_ms, Date.now())) { shown = 0; when = 0; at = null; left = null; opened = false; load(); } else if (!document.hidden && CONFIG && view && net === 'off') load(); });
addEventListener('online', () => { if (CONFIG && view && session.signedIn()) load(); });
if (CONFIG && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* then only without the page offline */ });
if (CONFIG && !session.signedIn()) show('signin'); else load();
