// Haven without internet, such as on the train (D84): the last answer is kept
// on this device, and what is checked off waits here until it can be sent.
// Money has its own place, so that a lock can cover it. Signing out clears it all.

import { clock, plusDays } from './logic.mjs';

const KEYS = { day: 'haven-day', money: 'haven-money', queue: 'haven-queue' };
const dateIn = (ms, time_zone) => new Date(ms).toLocaleDateString('en-CA', { timeZone: time_zone });
const wordsOf = (date) => `${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))} ${date.slice(5)}`;

// Without the maps: they are large, and can't be drawn without internet anyway.
export function withoutMaps(view) {
  const day = (d) => d && { ...d, events: d.events.map((e) => ({ ...e, routes: e.routes.map(({ map, ...route }) => route) })) };
  return { ...view, days: view.days.map(day) };
}

// The saved answer on the day it is now. Yesterday's knows today as its tomorrow;
// "today" and "tomorrow" in the lists become the days they meant.
export function onDay(view, nowMs) {
  const today = dateIn(nowMs, view.time_zone), saved = view.saved_day ?? dateIn(view.made_at_ms, view.time_zone);
  if (today === saved) return view;
  const said = (text) => text?.replace(/\b(today|tomorrow)\b/gi, (w) => wordsOf(/today/i.test(w) ? saved : plusDays(saved, 1)));
  const thing = (x) => ({ ...x, ...Object.fromEntries(['due', 'when', 'hint', 'looks_paid'].filter((f) => x[f]).map((f) => [f, said(x[f])])) });
  const list = (l) => (l ?? []).map(thing);
  return {
    ...view, saved_day: today, days: [view.days.find((d) => d?.date === today) ?? null, null], briefing: null, email: { ...view.email, lines: [], note: null, problem: null }, problems: [],
    todo: view.todo && { ...view.todo, items: list(view.todo.items), orders: list(view.todo.orders), notices: list(view.todo.notices) },
  };
}

// What was checked off but not sent yet stays checked off.
export function withQueue(view, queue) {
  if (!view.todo || queue.length === 0) return view;
  const done = new Map(queue.map((c) => [c.id, c.done]));
  const list = (l) => (l ?? []).map((x) => (done.has(x.id) ? { ...x, done: done.get(x.id) } : x));
  return { ...view, todo: { ...view.todo, items: list(view.todo.items), orders: list(view.todo.orders), notices: list(view.todo.notices) } };
}

// "Offline. Last updated 2:14 PM."
export function offlineText(view, nowMs, waiting) {
  const day = dateIn(view.made_at_ms, view.time_zone), today = dateIn(nowMs, view.time_zone);
  return [`Offline. Last updated ${day === today ? '' : `${day === plusDays(today, -1) ? 'yesterday' : wordsOf(day)}, `}${clock(view.made_at_ms, view)}.`,
    !view.days[0] && day !== today && 'Today\'s schedule was not saved.', waiting && `${waiting === 1 ? '1 change' : `${waiting} changes`} will be sent when you are online.`].filter(Boolean).join(' ');
}

export function createOffline(storage = globalThis.localStorage) {
  const read = (name) => { try { return JSON.parse(storage.getItem(KEYS[name])); } catch { return null; } };
  const write = (name, value) => { try { storage.setItem(KEYS[name], JSON.stringify(value)); return true; } catch { return false; } }; // full, or not allowed
  const queue = () => { const q = read('queue'); return Array.isArray(q) ? q : []; };
  return {
    keepDay: (view) => write('day', withoutMaps(view)),
    // -> the saved day, or null
    day(nowMs) {
      const view = read('day');
      try { return view?.ok && Array.isArray(view.days) && view.time_zone && Number.isFinite(view.made_at_ms) ? withQueue(onDay(view, nowMs), queue()) : null; } catch { return null; }
    },
    // Something was checked off after the day was read.
    mark(change) { const view = read('day'); if (view?.ok) write('day', withQueue(view, [change])); },
    keepMoney: (money) => write('money', money),
    money: () => { const m = read('money'); return m?.ok ? m : null; },
    // While Money is locked only an unreadable copy is kept, or none (D85).
    sealedMoney: () => { const m = read('money'); return m?.sealed ? m : null; },
    dropMoney(all = true) { if (all || !read('money')?.sealed) try { storage.removeItem(KEYS.money); } catch { /* nothing was kept */ } },
    queue,
    // The last answer for one thing counts. -> false if it can't be kept
    add: (change) => write('queue', [...queue().filter((c) => c.id !== change.id), change]),
    sent: (change) => write('queue', queue().filter((c) => c.id !== change.id || JSON.stringify(c) !== JSON.stringify(change))),
    drop: (id) => { if (queue().some((c) => c.id === id)) write('queue', queue().filter((c) => c.id !== id)); },
    // all: also what waits to be sent
    clear(all) { for (const name of all ? Object.keys(KEYS) : ['day', 'money']) { try { storage.removeItem(KEYS[name]); } catch { /* nothing was kept */ } } },
  };
}
