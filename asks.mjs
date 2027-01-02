// Haven's questions (D66): the person picks answers, changes them as they like,
// and saves them together. Nothing happens before Save, and Undo follows.
// A stop for cash (D100) can also be shown at another place, which needs no Save.

import { emailButtons } from './todo.mjs';

export const waitingAsks = (asks) => (asks ?? []).filter((a) => a.state === 'waiting');
// Answers to pick from. After an undo a question is 'waiting' again.
export const choices = (state) => ({
  waiting: [['Yes', 'yes'], ['No', 'no'], ['Later', 'later']],
  later: [['Yes', 'yes'], ['No', 'no']],
})[state] ?? [];
// What happens at once, because there is just one thing to do.
export const directly = (state) => ({
  failed: [['Try again', 'yes'], ['Leave it', 'no']],
  done: [['Undo', 'undo']],
  declined: [['Undo', 'undo']],
})[state] ?? [];
// What an answer leads to, for the made-up day.
export const nextState = (decision) => ({ yes: 'done', no: 'declined', later: 'later', undo: 'waiting' })[decision];
// picked: Map of question id -> answer. moves: ids of questions about a move. -> what Save will do, in words
export function summary(picked, moves = new Set()) {
  const count = (d) => [...picked.values()].filter((x) => x === d).length;
  const move = [...picked].filter(([id, d]) => d === 'yes' && moves.has(id)).length, yes = count('yes') - move, no = count('no'), later = count('later');
  const text = [yes && `add ${yes} to your Haven calendar`, move && `move ${move} in your Haven calendar`, no && `say no to ${no}`, later && `keep ${later} for later`].filter(Boolean).join(', ');
  return text && `${text[0].toUpperCase()}${text.slice(1)}. Not saved yet.`;
}

export const mapLink = (place) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

// el, $: from app.mjs. save(ask, decision): gives one answer, or throws. saveBank(name): which bank the debit card is with. reload(): reads the page again.
export function createAsks({ $, el, save, reload, account = () => null, notMine = null, saveBank = null }) {
  let banks = null, bankPicked = '';
  let list = [], visible = false, busy = false, problem = null;
  const picked = new Map();

  function button(text, key, ask, onClick, pressed = null) {
    const b = el('button', '', text);
    b.type = 'button';
    b.disabled = busy;
    b.dataset.answer = `${ask.id} ${key}`;
    b.setAttribute('aria-label', `${text}: ${ask.title}`);
    if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', onClick);
    return b;
  }

  // answers: [[ask, decision]], one after the other
  async function send(answers) {
    if (busy || answers.length === 0) return;
    busy = true;
    problem = null;
    redraw();
    let failed = 0, offline = false;
    for (const [ask, decision] of answers) {
      try {
        await save(ask, decision);
        picked.delete(ask.id);
      } catch (error) {
        offline ||= error?.message === 'offline';
        failed += 1;
      }
    }
    if (offline) problem = 'Haven could not be reached, so your answer may not be saved. Once you are online, this shows how it stands.';
    else if (failed) problem = `Haven could not tell whether ${failed === 1 ? 'one answer' : `${failed} answers`} worked. This is how it stands now.`;
    else if (answers[0][1] === 'not_there') problem = 'Haven won\'t suggest that place again. If another one fits, it is below.';
    await reload();
    busy = false;
    redraw();
    // Right there, for a No by mistake.
    if (answers.some(([, decision]) => decision === 'no')) $('asks-no').open = true;
    $('asks-title').focus();
  }
  const saveAll = () => send(list.filter((a) => picked.has(a.id)).map((a) => [a, picked.get(a.id)]));

  function pick(ask, decision) {
    if (picked.get(ask.id) === decision) picked.delete(ask.id); else picked.set(ask.id, decision);
    redraw();
  }

  // Asked once, when an errand on the calendar needs it
  function bankCard() {
    const field = el('select', '', ...[['', 'Choose your bank'], ...banks.map((b) => [b, b])].map(([value, text]) => Object.assign(el('option', '', text), { value })));
    field.id = 'cash-bank';
    field.value = bankPicked;
    field.disabled = busy;
    field.addEventListener('change', () => { bankPicked = field.value; redraw(); });
    const save = el('button', '', 'Save');
    save.type = 'button';
    save.disabled = busy || !bankPicked;
    save.addEventListener('click', async () => {
      busy = true;
      problem = null;
      redraw();
      try { await saveBank(bankPicked); await reload(); } catch { problem = 'Your bank could not be saved. Try again in a minute.'; }
      busy = false;
      redraw();
      $('asks-title').focus();
    });
    const label = el('label', 'title', 'Which bank is your debit card with?');
    label.htmlFor = 'cash-bank';
    return el('div', 'package', label, el('p', 'note', 'You wrote that you need cash. Haven then looks for a machine of your own bank on the way. If you say yes to a place, the name of the bank is on your Haven calendar too. Not in the list? Then Haven can’t suggest a place.'), el('div', 'actions', field, save));
  }

  function card(ask) {
    const link = emailButtons(el, { id: ask.email, title: ask.title, account: account() });
    const map = ask.errand && ask.place && Object.assign(el('a', 'open-email', 'See it on the map'), { href: mapLink(ask.place), target: '_blank', rel: 'noopener noreferrer' });
    map?.setAttribute?.('aria-label', `See ${ask.place} on the map`);
    const credit = ask.errand && Object.assign(el('a', '', '© OpenStreetMap contributors'), { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' });
    const question = ask.move ? { done: 'Moved in your Haven calendar', declined: 'You said no, so nothing was moved', failed: 'This did not work', doing: 'Haven is working on it' }[ask.state] ?? 'Has this moved? Change it in your Haven calendar?' : { done: 'Added to your Haven calendar', declined: 'You said no, so nothing was added', failed: 'This did not work', doing: 'Haven is working on it' }[ask.state] ?? 'Add this to your Haven calendar?';
    return el('div', 'package',
      el('p', 'place', question), el('p', 'title', ask.title), ask.move ? el('p', 'due', `${ask.state === 'done' ? 'Now' : 'New'}: ${ask.when}`) : el('p', 'due', ask.when), ask.move && el('p', 'place', `${ask.state === 'done' ? 'Before' : 'In your calendar'}: ${ask.was}`), ask.place && el('p', 'place', ask.place),
      ['waiting', 'later'].includes(ask.state) && el('p', 'note', `${ask.errand ? '' : 'Found in an email. '}${ask.note}${ask.move ? ' If it is a second appointment, say No, and Haven asks about that.' : ''}`),
      ask.state === 'later' && el('p', 'note', `You chose Later. It waits here until ${ask.until}.`),
      ask.state === 'declined' && el('p', 'note', `You can change your mind until ${ask.until}.`),
      ask.problem && el('p', 'hint', ask.problem),
      ask.state !== 'doing' && el('div', 'actions',
        ...choices(ask.state).map(([text, d]) => button(text, d, ask, () => pick(ask, d), picked.get(ask.id) === d)),
        ask.another && choices(ask.state).length > 0 && button('Another place', 'another', ask, () => send([[ask, 'another']])),
        ask.errand && ['waiting', 'later', 'done'].includes(ask.state) && button('Not there', 'not_there', ask, () => send([[ask, 'not_there']])),
        ...directly(ask.state).map(([text, d]) => button(text, d, ask, () => send([[ask, d]])))),
      credit && el('p', 'note', 'Place from ', credit),
      el('div', 'links', map || link, ['waiting', 'later'].includes(ask.state) && notMine?.button(ask, { ask: ask.id }, () => send([[ask, 'no']]))));
  }

  function redraw() {
    if (notMine?.typing()) return;
    const focused = document.activeElement?.dataset?.answer;
    // An answer to a question that isn't open any more can't be saved.
    for (const id of [...picked.keys()]) if (!list.some((a) => a.id === id && choices(a.state).length)) picked.delete(id);
    const of = (...states) => list.filter((a) => states.includes(a.state));
    const group = (name, title, asks) => {
      $(name).hidden = asks.length === 0;
      $(`${name}-count`).textContent = `${title} (${asks.length})`;
      $(`${name}-list`).replaceChildren(...asks.map(card));
    };
    $('asks').hidden = !visible || (list.length === 0 && !problem && !banks);
    $('asks-problem').hidden = !problem;
    $('asks-problem').textContent = problem ?? '';
    $('asks-list').replaceChildren(...(banks ? [bankCard()] : []), ...[...of('waiting', 'failed', 'doing'), ...of('done')].map(card));
    group('asks-later', 'Later', of('later'));
    group('asks-no', 'You said no', of('declined'));
    $('asks-save').hidden = picked.size === 0;
    $('asks-summary').textContent = busy ? 'One moment…' : summary(picked, new Set(list.filter((a) => a.move).map((a) => a.id)));
    $('asks-save-button').textContent = `Save ${picked.size === 1 ? '1 answer' : `${picked.size} answers`}`;
    $('asks-save-button').disabled = busy;
    if (focused) document.querySelector(`[data-answer="${CSS.escape(focused)}"]`)?.focus();
  }

  return {
    draw(asks, show, cashBanks = null) { list = asks ?? []; banks = cashBanks; visible = show; redraw(); },
    saveAll,
    forget() { problem = null; busy = false; picked.clear(); list = []; banks = null; bankPicked = ''; redraw(); },
  };
}
