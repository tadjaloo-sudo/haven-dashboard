// The To do list (D62): what is still open from email and what the person wrote
// on their calendar to do (D68). Checking something off changes only Haven's
// own list, never the email or the calendar.

// "1,200", "$85.50" -> cents, "" -> null, anything else -> undefined
export function readAmount(text, least = 100) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  const cents = m ? Number(m[1].replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : -1;
  return cents >= least && cents <= 100_000_000 ? cents : undefined;
}

const GROUPS = ['Overdue', 'Next 7 days', 'Later', 'No date'];
const STEPS = ['Ordered', 'On its way', 'Out for delivery', 'Delivered'];
const GMAIL_ID = /^[0-9a-f]{8,20}$/;

// Built from Gmail's own number for the email, never from a link inside one.
// account: the address the person signed in with, so that Gmail opens the right
// mailbox when a browser knows several.
export const emailLink = (id, account = null) => (GMAIL_ID.test(id ?? '') ? `https://mail.google.com/mail/${account ? `?authuser=${encodeURIComponent(account)}` : 'u/0/'}#all/${id}` : null);
// On an iPhone, Gmail's own app, which opens next to Haven. Google hasn't written
// this address down anywhere, so there is a second way: the email in the browser.
const isPhone = () => /iPhone|iPad/.test(globalThis.navigator?.userAgent ?? '');
export function emailLinks(id, account = null, phone = isPhone()) {
  const web = emailLink(id, account);
  if (!web) return [];
  if (!phone || !account) return [{ text: 'Open email', href: web }];
  const who = encodeURIComponent(account);
  return [
    { text: 'Open email', href: `googlegmail://conversation/?conversationID=thread-f:${BigInt(`0x${id}`)}&account=${who}`, app: true },
    { text: 'In the browser', href: `https://mail.google.com/mail/?authuser=${who}&source=sync&tf=1&view=pt&th=${id}&search=all` },
  ];
}
// el: from app.mjs -> what to put on the page, or null
export function emailButtons(el, { id, title, account }) {
  const links = emailLinks(id, account).map(({ text, href, app }) => {
    const a = el('a', 'open-email', text);
    Object.assign(a, { href, rel: 'noopener noreferrer', ...(!app && { target: '_blank' }) });
    a.setAttribute('aria-label', `${text}: ${title}`);
    return a;
  });
  return links.length ? el('span', 'emails', ...links) : null;
}
export const soonOf = (todo) => [...todo.orders, ...todo.items].filter((x) => x.soon && !x.done);
// What to do when the day's events are over (D63): packages to sign for, then
// by date, then what has no date.
export const nextTodos = (todo) => {
  const soon = soonOf(todo);
  return [...soon, ...todo.items.filter((i) => !i.done && !soon.includes(i))];
};

// The days to pick from: today only for what is late, then tomorrow and the two
// after it, by name. The date field is for later ones.
const MORE = 'other';
export const inDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dayChoices = (today, isLate) => [...(isLate ? [[today, 'Today']] : []), [inDays(today, 1), 'Tomorrow'],
  ...[2, 3].map((n) => [inDays(today, n), new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${inDays(today, n)}T12:00:00Z`))]), [MORE, 'Another day']];
const dayAfter = (date) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
// Why the calendar wasn't changed
const PROBLEMS = {
  past: 'That time has already passed. Pick a later one.',
  two: 'Two with this name are on that day, so nothing was moved. Move it in Google Calendar.',
  refused: 'Google Calendar did not allow it, so nothing was moved.',
  changed: 'It was just changed in Google Calendar, so nothing was moved. Try again.',
  not_reached: 'Google Calendar did not answer, so nothing was moved. Try again in a minute.',
  offline: 'That needs the internet. Try again when you are online.',
  unclear: 'Google Calendar did not answer clearly. Look there before you try again.',
};
export const movedNote = (moves) => (moves ? `Moved ${moves === 1 ? 'once' : `${moves} times`}` : null);

// today(): the day of the list, 2027-01-05. move(thing, day, undo, time): keeps it and reads the list again, or throws,
// with a word from PROBLEMS as its message if there is one. inCalendar(): moves the event in Google Calendar too
// asksPaid(): a bill is only checked off after "Did you pay it?" (D76)
// notMine: from createNotMine()
// el, $: from app.mjs. save(thing, done, paid, cents): keeps it, or throws. changed(): draws the page again. account(): the person's address, or null
export function createTodo({ $, el, save, changed, account = () => null, move = null, today = () => null, inCalendar = () => false, asksPaid = () => false, notMine = null }) {
  let last = null, problem = null, asking = null, typed = null;
  const picked = new Map(); // what was chosen but not moved yet: the page draws itself again now and then
  const button = (className, text, onClick) => { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };

  // paid: true or false for a bill, if that was asked
  async function set(thing, done, paid, cents) {
    if (thing.saving) return;
    asking = null;
    const before = thing.done;
    Object.assign(thing, { done, saving: true });
    last = done ? { thing, paid } : null;
    problem = null;
    changed();
    if (done && $('undo-button').offsetParent) $('undo-button').focus(); else document.querySelector(`[data-tick="${CSS.escape(thing.id)}"]`)?.focus();
    try {
      await save(thing, done, paid, cents);
    } catch {
      thing.done = before;
      last = null;
      problem = 'That could not be saved. Try again in a minute.';
    }
    thing.saving = false;
    changed();
  }

  // To another day, on Haven's list (D70) and, if Haven may, on the calendar (D71).
  async function moveTo(thing, day, time, undo = false) {
    if (thing.saving || !day) return;
    document.activeElement?.blur?.();
    const before = { id: thing.id, title: thing.title, date: thing.date, time: thing.time, minutes: thing.minutes };
    thing.saving = true;
    problem = null;
    try {
      await move(thing, day, undo, time);
      picked.delete(thing.id);
      last = undo ? null : { moved: before };
    } catch (error) {
      problem = PROBLEMS[error?.message] ?? 'That could not be moved. Pick a day from today on, or try again in a minute.';
    }
    thing.saving = false;
    changed();
    if (last?.moved && $('undo-button').offsetParent) $('undo-button').focus();
  }
  function mover(thing) {
    if (!move || !thing.can_move || thing.done) return null;
    const pick = picked.get(thing.id) ?? { day: dayAfter(today()), other: inDays(today(), 4), time: thing.time ?? '' };
    const keep = (change) => { Object.assign(pick, change); picked.set(thing.id, pick); };
    const field = (type, name, text, value, onInput) => {
      const input = el('input'), label = el('label', '', text);
      Object.assign(input, { type, id: `${name}-${thing.id}`, value });
      input.addEventListener('input', () => onInput(input.value));
      label.htmlFor = input.id;
      return { input, row: el('div', 'field', label, input) };
    };
    const date = field('date', 'day', 'Which day?', pick.other, (other) => keep({ other }));
    date.input.min = inDays(today(), 1);
    const time = field('time', 'time', thing.time ? 'What time?' : 'What time? Leave it empty for no time.', pick.time, (value) => keep({ time: value }));
    const days = dayChoices(today(), thing.date < today()).map(([day, text]) => {
      const b = button('', text, () => { keep({ day }); show(); if (day === MORE) date.input.focus(); });
      b.dataset.day = day;
      return b;
    });
    const show = () => { for (const b of days) b.setAttribute('aria-pressed', String(b.dataset.day === pick.day)); date.row.hidden = pick.day !== MORE; };
    show();
    const box = el('details', 'move', el('summary', '', 'Move to another day'), el('div', 'actions', ...days), date.row, time.row,
      el('div', 'actions', button('go', 'Move', () => moveTo(thing, pick.day === MORE ? pick.other : pick.day, pick.time || null))), inCalendar() && el('p', 'place', 'Also moves it in your Google Calendar.'));
    box.dataset.move = thing.id;
    return box;
  }
  const openEmail = (thing) => emailButtons(el, { id: thing.email, title: thing.title, account: account() });
  // A bill that isn't the person's own is never counted.
  const notMineButton = (thing) => (notMine && !thing.calendar ? notMine.button(thing, { id: thing.id }, () => set(thing, true, thing.bill ? false : undefined)) : null);
  const links = (thing) => { const of = [openEmail(thing), notMineButton(thing)].filter(Boolean); return of.length ? el('div', 'links', ...of) : null; };
  function tick(thing) {
    const b = button('tick', '', () => {
      if (!(thing.bill && !thing.done && asksPaid())) { set(thing, !thing.done); return; }
      asking = asking === thing.id ? null : thing.id;
      typed = null;
      changed();
      document.querySelector('[data-paid]')?.focus();
    });
    b.dataset.tick = thing.id;
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', String(thing.done));
    b.setAttribute('aria-label', thing.title);
    return b;
  }
  // Nothing to check off, only to put away.
  function gotIt(thing) {
    const b = button('', 'Got it', () => set(thing, true));
    b.setAttribute('aria-label', `Got it: ${thing.title}`);
    return b;
  }
  const row = (thing, ...inside) => el('div', `item${thing.done ? ' done' : ''}`, tick(thing), el('div', '', el('p', 'title', thing.title), ...inside, links(thing)));
  const from = (thing) => thing.from && el('p', 'place', `From ${thing.from}`);

  // Haven never assumes that a bill is paid.
  function paidQuestion(thing) {
    if (asking !== thing.id || thing.done) return null;
    // The email knows what is owed on a card, not what was paid.
    const asks = thing.card || !thing.amount, input = el('input'), wrong = el('p', 'overdue');
    if (asks) {
      typed ??= (thing.amount ?? '').replace(/^\$/, '');
      Object.assign(input, { id: 'paid-amount', inputMode: 'decimal', autocomplete: 'off', value: typed });
      input.addEventListener('input', () => { typed = input.value; });
    }
    const label = el('label', '', thing.shared ? 'How much was your share?' : 'How much did you pay?');
    label.htmlFor = 'paid-amount';
    const yes = button('go', 'Yes, paid', () => {
      const cents = asks ? readAmount(typed) : undefined;
      if (asks && !cents) { wrong.textContent = 'Write what you paid, such as 85.50.'; input.focus(); return; }
      set(thing, true, true, cents);
    });
    yes.dataset.paid = thing.id;
    return el('div', 'ask-paid', el('p', 'title', thing.shared ? 'Did you pay your share?' : 'Did you pay it?'),
      asks ? el('div', 'field', label, el('span', 'with-sign', '$', input), wrong) : el('p', 'place', `Yes adds ${thing.your_share ? `your share, ${thing.your_share},` : thing.amount} to this month in Money, if its receipt isn't there already.`),
      thing.card && el('p', 'place', 'It goes under Credit cards, not under spending: what you bought with the card counts already.'),
      el('div', 'actions', yes, button('', 'Not yet', () => { asking = null; changed(); document.querySelector(`[data-tick="${CSS.escape(thing.id)}"]`)?.focus(); }), button('', 'Take it off, don\'t count it', () => set(thing, true, false))));
  }
  function item(thing) {
    if (thing.done) return row(thing, from(thing));
    return row(thing, thing.due && el('p', 'due', thing.due), from(thing), !thing.moved_often && movedNote(thing.moves) && el('p', 'place', movedNote(thing.moves)),
      thing.moved_often && el('div', 'hint', thing.moved_often, button('', 'Let it go', () => set(thing, true))), mover(thing), paidQuestion(thing),
      thing.hint && el('p', 'hint', thing.hint),
      thing.looks_paid && el('div', 'hint', thing.looks_paid, button('', 'Yes, check it off', () => set(thing, true, thing.bill && asksPaid() ? !thing.card : undefined))));
  }
  function order(thing) {
    if (thing.done && thing.signature) return row(thing, from(thing));
    const steps = el('ol', 'steps', ...STEPS.map((name, i) => {
      const li = el('li', `${i <= thing.step ? 'reached' : ''}${i === thing.step ? ' current' : ''}`, name);
      if (i === thing.step) li.setAttribute('aria-current', 'step');
      return li;
    }));
    if (!thing.signature) return el('div', 'package', el('p', 'title', thing.title), el('p', 'due', thing.when), from(thing), steps, el('div', 'actions', gotIt(thing)), links(thing));
    return row(thing, el('p', 'due', thing.when), thing.signature && el('p', '', el('span', 'badge warn', 'Someone must sign for it')), from(thing), thing.hint && el('p', 'hint', thing.hint), steps);
  }

  return {
    // The whole list
    draw(todo, visible) {
      $('todo-problem').hidden = !problem && Boolean(todo);
      $('todo-problem').textContent = problem ?? (todo ? '' : 'The To do list could not be read. Try again in a minute.');
      $('undo').hidden = !last || !todo || !visible;
      $('undo-text').textContent = last?.moved ? `Moved${inCalendar() ? ', also in Google Calendar' : ''}` : last?.paid ? 'Paid, and counted in Money' : 'Checked off';
      // The page draws itself again now and then: not while a day is being picked.
      if (document.activeElement?.closest?.('[data-move], .ask-paid .field') || notMine?.typing()) return;
      const opened = [...document.querySelectorAll('[data-move][open]')].map((d) => d.dataset.move);
      const focused = document.activeElement?.dataset?.tick;
      const things = todo ? [...todo.items, ...todo.orders.filter((o) => o.signature)] : [];
      const open = todo?.items.filter((i) => !i.done) ?? [], toSign = todo?.orders.filter((o) => !o.done && o.signature) ?? [], done = things.filter((x) => x.done);
      $('todo-list').replaceChildren(
        ...(toSign.length ? [el('h2', '', 'Packages to sign for'), ...toSign.map(order)] : []),
        ...(todo && open.length === 0 ? [el('p', 'title', 'Nothing to do')] : []),
        ...GROUPS.flatMap((g) => { const of = open.filter((i) => i.group === g); return of.length ? [el('h2', g === 'Overdue' ? 'overdue' : '', g === 'Overdue' ? 'Date has passed' : g), ...of.map(item)] : []; }));
      for (const id of opened) { const box = document.querySelector(`[data-move="${CSS.escape(id)}"]`); if (box) box.open = true; }
      $('done-list').hidden = done.length === 0;
      $('done-count').textContent = `Done (${done.length})`;
      $('done-items').replaceChildren(...done.map((x) => (x.due === undefined ? order(x) : item(x))));
      if (focused) document.querySelector(`[data-tick="${CSS.escape(focused)}"]`)?.focus();
      $('todo-note').textContent = todo ? `${todo.note} Things stay here until you check them off, for 90 days at most. What you wrote on your calendar stays for 7 days after its day.` : '';
    },
    // Nothing to do here (D64): packages that just arrive
    drawInfo(todo, appointments) {
      if (notMine?.typing()) return;
      const orders = todo?.orders.filter((o) => !o.signature && !o.done) ?? [];
      const notices = todo?.notices?.filter((n) => !n.done) ?? [];
      $('info-list').replaceChildren(...(notices.length ? [el('h2', '', 'Notices'), ...notices.map((n) => el('div', 'package', el('p', 'title', n.title), n.when && el('p', 'due', n.when), from(n), el('div', 'actions', gotIt(n)), links(n)))] : []), ...(orders.length ? [el('h2', '', 'Packages'), el('p', 'place', 'Nothing to do. They go away by themselves a few days after they arrive.'), ...orders.map(order)] : appointments || notices.length ? [] : [el('p', 'title', 'Nothing new')]));
    },
    // The short list under today's schedule
    drawSoon(todo) {
      const soon = soonOf(todo);
      $('soon-list').replaceChildren(...(soon.length ? soon.map((x) => el('div', 'soon-row', el('p', '', el('strong', '', x.title)), x.signature && el('span', 'badge warn', 'Someone must sign for it'), el('p', 'place', x.due ?? x.when))) : [el('p', 'free', 'Nothing due in the next 7 days')]));
    },
    undo: () => { if (last?.moved) moveTo(last.moved, last.moved.date, last.moved.time ?? null, true); else if (last) set(last.thing, false); },
    forget: () => { last = null; asking = null; problem = null; picked.clear(); },
  };
}
