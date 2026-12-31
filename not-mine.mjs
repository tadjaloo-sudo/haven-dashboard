// "Not mine" (D83): an email that was for someone else, such as a ride booked
// for a parent. Either this one thing goes, or all emails for that person from
// now on. The names are kept in Haven's database only.

// The same rule as in Haven: a first and a last name
export const isFullName = (text) => /^[\p{L}\p{M}][\p{L}\p{M}'’.\-]+( [\p{L}\p{M}'’.\-]+)* [\p{L}\p{M}'’.\-]{2,}$/u.test(String(text ?? '').replace(/\s+/g, ' ').trim());

// save({ not_mine }) or save({ mine_again }): asks Haven, or throws. reload(): reads the page again. redraw(): draws it again.
export function createNotMine({ $, el, save, reload, redraw }) {
  let open = null, typed = '', busy = false, problem = null, said = '';
  const button = (className, text, onClick) => { const b = el('button', className, text); b.type = 'button'; b.disabled = busy; b.addEventListener('click', onClick); return b; };
  // A tap on a button leaves the cursor in the field on an iPhone.
  const leave = () => { if (document.activeElement?.id === 'not-mine-name') document.activeElement.blur(); };
  const close = () => { leave(); open = null; typed = ''; problem = null; };
  async function send(change, words) {
    if (busy) return;
    busy = true;
    leave();
    problem = null;
    redraw();
    try {
      await save(change);
      close();
      said = words;
      await reload();
    } catch (error) {
      problem = error?.message === 'offline' ? 'That needs the internet. Try again when you are online.' : 'That could not be saved. Try again in a minute.';
    }
    busy = false;
    redraw();
    if (said && !problem) { $('not-mine-said').scrollIntoView({ block: 'center' }); }
  }

  return {
    // about: { id } or { ask }. onlyThis(): takes just this one off
    button(thing, about, onlyThis) {
      if (!thing.email || thing.done) return null;
      const id = about.id ?? about.ask;
      const b = button('quiet not-mine-button', 'Not mine', () => { if (open === id) close(); else { close(); open = id; said = ''; } redraw(); document.getElementById('not-mine-name')?.focus(); });
      b.setAttribute('aria-expanded', String(open === id));
      b.setAttribute('aria-label', `Not mine: ${thing.title}`);
      if (open !== id) return b;
      const input = el('input'), label = el('label', '', 'Whose is it? First and last name'), wrong = el('p', 'overdue', problem ?? '');
      label.htmlFor = 'not-mine-name';
      wrong.setAttribute('role', 'alert');
      Object.assign(input, { id: 'not-mine-name', autocomplete: 'off', value: typed, maxLength: 80 });
      input.addEventListener('input', () => { typed = input.value; });
      const form = el('form', 'not-mine', el('div', 'field', label, input), wrong,
        el('p', 'place', 'Haven then leaves out every email that is for this person, everywhere. Only you can see the name.'),
        el('div', 'actions', (() => { const go = el('button', 'go', 'Leave out their emails'); go.disabled = busy; return go; })(), button('', 'Only take this one off', () => { close(); onlyThis(); }), button('quiet', 'Cancel', () => { close(); redraw(); })));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = typed.replace(/\s+/g, ' ').trim();
        if (!isFullName(name)) { wrong.textContent = 'Write the first and the last name, so that no one else is left out.'; input.focus(); return; }
        send({ not_mine: { ...about, name } }, `Emails for ${name} are left out from now on.`);
      });
      return el('div', 'not-mine-open', b, form);
    },
    // The names, with a way back
    draw(people, visible) {
      const list = people ?? [];
      $('not-mine').hidden = !visible || (list.length === 0 && !said);
      $('not-mine-said').textContent = open === null && problem ? problem : said;
      $('not-mine-count').textContent = `Emails left out (${list.length})`;
      $('not-mine-details').hidden = list.length === 0;
      $('not-mine-list').replaceChildren(...list.map((p) => {
        const again = button('quiet', 'Read them again', () => send({ mine_again: p.key }, `Haven reads new emails for ${p.name} again.`));
        again.setAttribute('aria-label', `Read emails for ${p.name} again`);
        return el('p', 'money-row', el('span', '', p.name), again);
      }));
    },
    // Nothing is drawn over a name that is being typed.
    typing: () => document.activeElement?.id === 'not-mine-name',
    forget() { close(); said = ''; $('not-mine-list').replaceChildren(); $('not-mine-said').textContent = ''; },
  };
}
