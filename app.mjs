// Puts the day on the page. Text is always set as text, never as HTML, because
// event titles and emails are written by other people.

import { createAsks, nextState, waitingAsks } from './asks.mjs';
import { CONFIG } from './config.mjs';
import { checkText, clock, elevatorSigns, headsUp, isDayOver, isOld, monthTitle, nextUp, problemText, stateOf, todoSign, wayOf } from './logic.mjs';
import { createNudges } from './nudges.mjs';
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
const session = CONFIG && createSession(CONFIG);
const todo = createTodo({ $, el, today: () => view.days[0]?.date ?? new Date(now()).toLocaleDateString('en-CA', { timeZone: view.time_zone }), move: moveTodo, inCalendar: () => view?.moves_calendar === true, account: () => session?.email() ?? null, changed: () => draw(), save: async ({ id, calendar }, done) => { if (CONFIG && !(await askHaven('', { id, done, ...(calendar && { calendar }) }))) throw new Error('not signed in'); } });
const routeMap = createRouteMap({
  el,
  load: async () => { const lib = await import('./maplibre/maplibre-gl.mjs'); lib.setWorkerUrl(new URL('./maplibre/maplibre-gl-worker.mjs', import.meta.url).href); return lib; },
  // A square without streets, such as the harbour, has no file.
  read: async (square) => { const r = await fetch(`streets/${square}.json`); if (r.ok) return r.json(); if (r.status === 404) return []; throw new Error('not read'); },
});
const nudges = createNudges({ $, pretend: !CONFIG, key: () => view?.push_key ?? null, anywhere: () => view?.nudges_on === true, ask: (change) => askHaven('', change) });
async function moveTodo(thing, day, undo, time) {
  if (CONFIG) {
    const answer = await askHaven('', { id: thing.id, move_to: day, undo, time, ...(undo && { minutes: thing.minutes }) });
    if (!answer) throw new Error('not signed in');
    if (!answer.ok) throw new Error(answer.problem);
    return load();
  }
  const item = view.todo.items.find((i) => i.id === thing.id);
  const words = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
  const moves = item.moves + (undo ? -1 : 1);
  Object.assign(item, { date: day, time, from: `your calendar${time ? `, ${new Date(`${day}T${time}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}` : ''}`, due: `${undo ? 'Back on' : 'Due'} ${words}`, group: day < view.days[0].date ? 'Overdue' : 'Next 7 days', moves, moved_often: moves >= 3 ? `You have moved this ${moves} times. Make it smaller, give it a fixed time, or let it go.` : null });
}
// In the made-up day, nothing is asked of anyone: the page only shows what would happen.
const pretend = (ask, decision) => { ask.state = nextState(decision); };
const asks = createAsks({ $, el, account: () => session?.email() ?? null, reload: async () => { if (CONFIG) await load(); else draw(); }, save: async (ask, decision) => { if (!CONFIG) pretend(ask, decision); else if (!(await askHaven('', { ask: ask.id, decision }))) throw new Error('not signed in'); } });
let view = null, range = null, rangeProblem = false, shown = 0, when = 0, picked = null, demoStart = null, opened = false, checking = false, checkSaid = '';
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
    el('span', 'leave', event.leave ? `Leave ${event.home ? 'at about' : 'by'} ${clock(event.leave.at_ms, view)}` : 'No leave time'),
    way.label && el('span', `kind ${way.kind}`, way.label),
    event.elevator_alert && !past ? el('span', 'elevator', el('strong', '', 'Elevator out'), event.elevator_alert.text) : null);
  const routes = event.routes.filter((p) => ['step_free', 'stairs'].includes(p.kind)).length;
  summary.dataset.routes = routes > 1 ? `${routes} routes` : event.leave ? 'route' : 'why';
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
  const details = el('details', '', summary, ...event.routes.map((p) => el('div', `part ${p.kind ?? ''}`, p.label && el('h3', '', p.label), ...p.notes.map((n) => el('p', '', n)), mapButton(p))));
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
    day.all_day.length + day.events.length === 0 ? el('p', 'free', 'Nothing scheduled') : null);
}

const nameOf = (day) => {
  const i = range.days.findIndex((d) => d.date === range.today);
  const n = range.days.indexOf(day) - i;
  return `${n === 0 ? 'Today, ' : n === 1 ? 'Tomorrow, ' : ''}${day.weekday} ${day.date_text}`;
};

function month() {
  const day = range.days.find((d) => d.date === picked) ?? range.days.find((d) => d.date === range.today);
  const cells = range.days.map((d) => {
    const many = d.all_day.length + d.events.length;
    const date = Number(d.date.slice(8));
    const b = el('button', `cell${d.date < range.today ? ' past' : ''}${d.date === range.today ? ' today' : ''}`, el('span', 'number', String(date)), el('span', 'dots', '\u25CF'.repeat(Math.min(many, 3)) + (many > 3 ? '+' : '')));
    b.setAttribute('aria-label', `${nameOf(d)}: ${many === 0 ? 'nothing scheduled' : many === 1 ? '1 event' : `${many} events`}`);
    b.setAttribute('aria-pressed', String(d === day));
    b.dataset.date = d.date;
    b.addEventListener('click', () => { picked = d.date; draw(); });
    return b;
  });
  return [el('h2', '', monthTitle(range.days)), el('div', 'grid', ...range.days.slice(0, 7).map((d) => { const h = el('span', 'head', d.weekday.slice(0, 3)); h.setAttribute('aria-hidden', 'true'); return h; }), ...cells), dayList(day, nameOf(day))];
}

function drawRange() {
  const focused = document.activeElement?.dataset?.date;
  if (rangeProblem || !range) $('range').replaceChildren(el('p', 'free', rangeProblem ? 'The calendar could not be read. Try again in a minute.' : 'Loading…'));
  else if (shown === 'month') $('range').replaceChildren(...month());
  else {
    const i = range.days.findIndex((d) => d.date === range.today);
    $('range').replaceChildren(el('h2', '', 'The next 7 days'), ...range.days.slice(i, i + 7).map((d) => dayList(d, nameOf(d))));
  }
  if (focused) document.querySelector(`[data-date="${CSS.escape(focused)}"]`)?.focus();
}

async function loadRange() {
  rangeProblem = false;
  try {
    range = CONFIG ? await askHaven('?view=range') : view.range;
  } catch {
    range = null;
    rangeProblem = true;
  }
  if (view && !$('today').hidden) draw();
}

const todosFirst = () => Boolean(view.days[0] && view.todo && isDayOver(view.days[0], now()) && nextTodos(view.todo).length);

function draw() {
  const wide = shown === 'week' || shown === 'month';
  const day = typeof shown === 'string' ? null : view.days[shown];
  const today = view.days[0];
  const sign = today && todosFirst() ? todoSign(nextTodos(view.todo)) : today ? nextUp(today, now(), view) : { title: 'Today', big: 'Not available', small: '', event: null };
  $('where').textContent = sign.title;
  $('big').textContent = sign.big;
  $('small').textContent = sign.small;
  const way = sign.event && sign.kind !== 'done' ? wayOf(sign.event) : { label: null };
  $('way').replaceChildren(...(way.label ? [el('span', `badge ${way.kind}`, way.label), sign.event.elevator_alert && alertBox(sign.event.elevator_alert)].filter(Boolean) : []));

  const problem = problemText(view.problems);
  $('problem').hidden = !problem;
  $('problem').textContent = problem ?? '';
  const calendar = shown !== 'todo' && shown !== 'info';
  if (calendar) when = shown;
  tabs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === (calendar ? 'calendar' : shown))));
  $('when-row').hidden = !calendar;
  $('when').value = String(when);
  $('range').hidden = !wide;
  ['date', 'all-day', 'conflicts', 'line'].forEach((id) => { $(id).hidden = !day; });
  if (wide) drawRange();
  const ahead = view.days[1] && (shown === 0 || (shown === 'todo' && today && isDayOver(today, now()))) ? headsUp({ ...view.days[1], events: view.days[1].events.map((e) => (e.leave ? { ...e, leave_text: clock(e.leave.at_ms, view) } : e)) }, view.todo) : null;
  $('tomorrow').hidden = !ahead;
  if (ahead) {
    $('tomorrow-first').textContent = ahead.first;
    $('tomorrow-more').textContent = ahead.more;
    $('tomorrow-notes').replaceChildren(...ahead.notes.map((n) => el('p', 'hint', n)));
  }
  $('email-problem').hidden = calendar || !view.email.problem;
  $('email-problem').textContent = view.email.problem ?? '';
  $('email-check').hidden = calendar || !view.email.can_check;
  $('email-checked').textContent = [checking ? 'Reading your email. This can take a minute.' : view.email.checked_at_ms ? `Email last read at ${clock(view.email.checked_at_ms, view)}.` : 'Your email has not been read yet today.', checkSaid].filter(Boolean).join(' ');
  $('email-now').disabled = checking;
  $('todo').hidden = shown !== 'todo';
  $('info').hidden = shown !== 'info';
  todo.drawInfo(view.todo, view.email.lines.length);
  todo.draw(view.todo, shown === 'todo' || shown === 'info');
  asks.draw(view.asks, shown === 'todo');
  nudges.draw();
  if (shown !== 'todo') $('nudges').hidden = true;
  const waiting = waitingAsks(view.asks);
  $('ask-hint').hidden = shown !== 0 || waiting.length === 0;
  $('ask-hint-text').textContent = waiting.length === 1 ? `Haven asks: add ${waiting[0].title} to your calendar?` : `Haven has ${waiting.length} questions about your calendar.`;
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
  $('coming').hidden = coming.length === 0 || !calendar;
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
  $('updated').textContent = `${view.demo ? 'A made-up day, to show the design. ' : ''}Updated at ${clock(view.made_at_ms, view)}.${isOld(view.made_at_ms, now()) ? ' That is a while ago: tap Refresh.' : ''}`;
}

function show(which) {
  $('signin').hidden = which !== 'signin';
  $('today').hidden = which !== 'today';
}

// -> the answer, or null if the person has to sign in
async function askHaven(query = '', change = null) {
  const token = await session.token();
  const r = token && await fetch(`${CONFIG.url}/functions/v1/today${query}`, {
    headers: { authorization: `Bearer ${token}`, apikey: CONFIG.key, ...(change && { 'content-type': 'application/json' }) }, cache: 'no-store',
    ...(change && { method: 'POST', body: JSON.stringify(change) }),
  });
  if (!token || r.status === 401) { show('signin'); return null; }
  if (!r.ok) throw new Error('not read');
  return r.json();
}

async function load() {
  $('refresh').disabled = true;
  try {
    if (!CONFIG) {
      view = await (await fetch('demo.json')).json();
      demoStart = Date.now();
    } else {
      const answer = await askHaven();
      if (!answer) return;
      view = answer;
    }
    // Read again when the week or month is opened, or now if it is open.
    range = null;
    if (shown === 'week' || shown === 'month') loadRange();
    // Once per opening, so that it never takes the person away from another tab.
    if (!opened && todosFirst()) shown = 'todo';
    opened = true;
    show('today');
    if (['#todo', '#day'].includes(location.hash)) { shown = location.hash === '#day' ? 0 : 'todo'; history.replaceState(null, '', location.pathname); }
    draw();
    nudges.start();
  } catch {
    show('today');
    // What was there stays, with its own time next to it.
    if (view) draw();
    else $('big').textContent = 'Not available';
    $('problem').hidden = false;
    $('problem').textContent = 'Haven could not be reached. Try again in a minute.';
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
    if (CONFIG) await load(); else view.email.checked_at_ms = now();
  } catch {
    said = checkText({});
  } finally {
    checking = false;
  }
  checkSaid = said;
  draw();
}

function pick(what) {
  checkSaid = '';
  shown = what;
  picked = null;
  if (!view) return;
  draw();
  if ((shown === 'week' || shown === 'month') && !range) loadRange();
}
tabs.forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.show === 'calendar') pick(when); else pick(b.dataset.show);
}));
$('when').addEventListener('change', () => pick(/^\d$/.test($('when').value) ? Number($('when').value) : $('when').value));
$('see-tomorrow').addEventListener('click', () => { pick(1); $('when').focus(); });
$('refresh').addEventListener('click', () => { checkSaid = ''; load(); });
$('email-now').addEventListener('click', checkNow);
$('undo-button').addEventListener('click', todo.undo);
$('nudges-button').addEventListener('click', nudges.change);
$('nudges-test').addEventListener('click', () => nudges.test());
$('nudges-test-elevator').addEventListener('click', () => nudges.test('elevator'));
// A nudge was tapped while the page was open.
navigator.serviceWorker?.addEventListener('message', (e) => { if (['todo', 'day'].includes(e.data) && CONFIG && session.signedIn()) { shown = e.data === 'day' ? 0 : 'todo'; opened = true; load(); } });
$('asks-save-button').addEventListener('click', asks.saveAll);
$('ask-hint-button').addEventListener('click', () => { pick('todo'); $('asks-title').focus(); });
$('all-todos').addEventListener('click', () => { pick('todo'); tabs[1].focus(); });
$('sign-out').hidden = !CONFIG;
$('sign-out').addEventListener('click', async () => { await nudges.stop(); routeMap.close(); view = null; range = null; todo.forget(); asks.forget(); ['asks-list', 'asks-later-list', 'asks-no-list', 'ask-hint-text', 'todo-list', 'info-list', 'tomorrow-first', 'tomorrow-more', 'tomorrow-notes', 'done-items', 'soon-list', 'line', 'range', 'conflicts', 'email-lines', 'coming-list', 'priorities', 'preparation', 'overview', 'where', 'big', 'small', 'way'].forEach((id) => $(id).replaceChildren()); show('signin'); await session.signOut(); });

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
setInterval(() => { if (view && !$('today').hidden) draw(); }, 15_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && CONFIG && view && isOld(view.made_at_ms, Date.now())) { shown = 0; when = 0; opened = false; load(); } });
if (CONFIG && !session.signedIn()) show('signin'); else load();
