// The To do list (D62): what is still open from email. Checking something off
// changes only Haven's own list, never the email.

const GROUPS = ['Overdue', 'Next 7 days', 'Later', 'No date'];
const STEPS = ['Ordered', 'On its way', 'Arriving'];
const GMAIL_ID = /^[0-9a-f]{8,20}$/;

// Built from Gmail's own number for the email, never from a link inside one.
export const emailLink = (id) => (GMAIL_ID.test(id ?? '') ? `https://mail.google.com/mail/u/0/#all/${id}` : null);
export const soonOf = (todo) => [...todo.orders, ...todo.items].filter((x) => x.soon && !x.done);
// What to do when the day's events are over (D63): packages to sign for, then
// by date, then what has no date.
export const nextTodos = (todo) => {
  const soon = soonOf(todo);
  return [...soon, ...todo.items.filter((i) => !i.done && !soon.includes(i))];
};

// el, $: from app.mjs. save(id, done): keeps it, or throws. changed(): draws the page again.
export function createTodo({ $, el, save, changed }) {
  let last = null, problem = null;
  const button = (className, text, onClick) => { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };

  async function set(thing, done) {
    if (thing.saving) return;
    const before = thing.done;
    Object.assign(thing, { done, saving: true });
    last = done ? thing : null;
    problem = null;
    changed();
    if (done && $('undo-button').offsetParent) $('undo-button').focus(); else document.querySelector(`[data-tick="${CSS.escape(thing.id)}"]`)?.focus();
    try {
      await save(thing.id, done);
    } catch {
      thing.done = before;
      last = null;
      problem = 'That could not be saved. Try again in a minute.';
    }
    thing.saving = false;
    changed();
  }

  const openEmail = (thing) => {
    const href = emailLink(thing.email);
    if (!href) return null;
    const a = el('a', 'open-email', 'Open email');
    Object.assign(a, { href, target: '_blank', rel: 'noopener noreferrer' });
    a.setAttribute('aria-label', `Open email: ${thing.title}`);
    return a;
  };
  function tick(thing) {
    const b = button('tick', '', () => set(thing, !thing.done));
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
  const row = (thing, ...inside) => el('div', `item${thing.done ? ' done' : ''}`, tick(thing), el('div', '', el('p', 'title', thing.title), ...inside, openEmail(thing)));
  const from = (thing) => thing.from && el('p', 'place', `From ${thing.from}`);

  function item(thing) {
    if (thing.done) return row(thing, from(thing));
    return row(thing, thing.due && el('p', 'due', thing.due), from(thing),
      thing.hint && el('p', 'hint', thing.hint),
      thing.looks_paid && el('div', 'hint', thing.looks_paid, button('', 'Yes, check it off', () => set(thing, true))));
  }
  function order(thing) {
    if (thing.done && thing.signature) return row(thing, from(thing));
    const steps = el('ol', 'steps', ...STEPS.map((name, i) => {
      const li = el('li', `${i <= thing.step ? 'reached' : ''}${i === thing.step ? ' current' : ''}`, name);
      if (i === thing.step) li.setAttribute('aria-current', 'step');
      return li;
    }));
    if (!thing.signature) return el('div', 'package', el('p', 'title', thing.title), el('p', 'due', thing.when), from(thing), steps, el('div', 'actions', gotIt(thing), openEmail(thing)));
    return row(thing, el('p', 'due', thing.when), thing.signature && el('p', '', el('span', 'badge warn', 'Someone must sign for it')), from(thing), thing.hint && el('p', 'hint', thing.hint), steps);
  }

  return {
    // The whole list
    draw(todo, visible) {
      $('todo-problem').hidden = !problem && Boolean(todo);
      $('todo-problem').textContent = problem ?? (todo ? '' : 'The To do list could not be read. Try again in a minute.');
      $('undo').hidden = !last || !todo || !visible;
      const focused = document.activeElement?.dataset?.tick;
      const things = todo ? [...todo.items, ...todo.orders.filter((o) => o.signature)] : [];
      const open = todo?.items.filter((i) => !i.done) ?? [], toSign = todo?.orders.filter((o) => !o.done && o.signature) ?? [], done = things.filter((x) => x.done);
      $('todo-list').replaceChildren(
        ...(toSign.length ? [el('h2', '', 'Packages to sign for'), ...toSign.map(order)] : []),
        ...(todo && open.length === 0 ? [el('p', 'title', 'Nothing to do from your email')] : []),
        ...GROUPS.flatMap((g) => { const of = open.filter((i) => i.group === g); return of.length ? [el('h2', g === 'Overdue' ? 'overdue' : '', g), ...of.map(item)] : []; }));
      $('done-list').hidden = done.length === 0;
      $('done-count').textContent = `Done (${done.length})`;
      $('done-items').replaceChildren(...done.map((x) => (x.due === undefined ? order(x) : item(x))));
      if (focused) document.querySelector(`[data-tick="${CSS.escape(focused)}"]`)?.focus();
      $('todo-note').textContent = todo ? `${todo.note} Things stay here until you check them off, for 90 days at most.` : '';
    },
    // Nothing to do here (D64): packages that just arrive
    drawInfo(todo, appointments) {
      const orders = todo?.orders.filter((o) => !o.signature && !o.done) ?? [];
      const notices = todo?.notices?.filter((n) => !n.done) ?? [];
      $('info-list').replaceChildren(...(notices.length ? [el('h2', '', 'Notices'), ...notices.map((n) => el('div', 'package', el('p', 'title', n.title), n.when && el('p', 'due', n.when), from(n), el('div', 'actions', gotIt(n), openEmail(n))))] : []), ...(orders.length ? [el('h2', '', 'Packages'), el('p', 'place', 'Nothing to do. They go away by themselves once they arrive.'), ...orders.map(order)] : appointments || notices.length ? [] : [el('p', 'title', 'Nothing new')]));
    },
    // The short list under today's schedule
    drawSoon(todo) {
      const soon = soonOf(todo);
      $('soon-list').replaceChildren(...(soon.length ? soon.map((x) => el('div', 'soon-row', el('p', '', el('strong', '', x.title)), x.signature && el('span', 'badge warn', 'Someone must sign for it'), el('p', 'place', x.due ?? x.when))) : [el('p', 'free', 'Nothing due in the next 7 days')]));
    },
    undo: () => { if (last) set(last, false); },
    forget: () => { last = null; problem = null; },
  };
}
