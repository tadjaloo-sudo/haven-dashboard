// What the dashboard says at a given moment. Pure functions, tested in Node.

const MINUTE = 60_000;

export function clock(ms, { time_zone, time_format }) {
  return new Intl.DateTimeFormat('en-US', { timeZone: time_zone, hour: 'numeric', minute: '2-digit', hourCycle: time_format === '24h' ? 'h23' : 'h12' }).format(ms);
}

// 95 minutes -> "1 hr 35 min"
export function span(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h && `${h} hr`, (m || !h) && `${m} min`].filter(Boolean).join(' ');
}

// past, now or later
export const stateOf = (event, now) => (event.end_ms <= now ? 'past' : event.start_ms <= now ? 'now' : 'later');

// The sign at the top: the next thing to do.
// -> { kind: 'leave' | 'late' | 'start' | 'done' | 'empty', title, big, small, event }
// When no event is left today, the To do list comes first (D63).
export const isDayOver = (day, now) => !day.events.some((e) => !e.covered && e.end_ms > now);
export function todoSign(todos) {
  const [first] = todos;
  return { kind: 'todo', title: 'Nothing more on your calendar today', big: `${todos.length} to do`, small: `First: ${first.title}${first.due ?? first.when ? `. ${first.due ?? first.when}` : ''}${first.signature ? '. Someone must sign for it' : ''}`, event: null };
}

// Elevators that are out on the trips still ahead (D74), above everything else of the day
export const elevatorSigns = (day, now) => day.events.filter((e) => e.elevator_alert && !e.covered && e.start_ms > now).map((e) => e.elevator_alert);

// "Leave home by 10:45 AM to arrive at 12:00 PM": both times, so that the event's own isn't taken for the other (D90)
export function leaveLine(event, at) {
  const leave = event.leave.from_home ? 'Leave home' : 'Leave';
  if (event.home) return `Leave at about ${at}, home at about ${event.start}`;
  if (event.leave.arrive_text) return `${leave} at ${at}, arrive at about ${event.leave.arrive_text}`;
  return event.airport ? `${leave} by ${at}` : `${leave} by ${at} to arrive at ${event.start}`;
}

// Tomorrow in a few words, under today (D64). tomorrow: a day of the view; todo: or null
export function headsUp(tomorrow, todo) {
  const events = tomorrow.events.filter((e) => !e.covered && !e.home);
  const [first, ...rest] = events;
  const leave = first?.airport && first.leave ? `. Leave home by ${first.leave_text} by car, to be at the airport by ${first.airport.time}` : first?.airport ? `. ${first.airport.text[0].toUpperCase()}${first.airport.text.slice(1)}` : first?.leave ? `. ${leaveLine(first, first.leave_text)}` : '';
  const due = [...(todo?.orders ?? []), ...(todo?.items ?? [])].filter((x) => !x.done && / tomorrow$/.test(x.due ?? x.when ?? '')).map((x) => (x.when ? `${x.title}: arrives tomorrow${x.signature ? ', someone must sign for it' : ''}` : `${x.title}: due tomorrow`))
    .concat((todo?.notices ?? []).filter((n) => !n.done && n.when === 'Tomorrow').map((n) => `${n.from}: ${n.title}`));
  return {
    first: first ? `${first.start}: ${first.title}${leave}` : 'Nothing scheduled',
    more: [tomorrow.all_day.length ? `All day: ${tomorrow.all_day.join(', ')}` : '', rest.length ? `Then ${rest.map((e) => `${e.title} (${e.start})`).join(', ')}` : ''].filter(Boolean).join('. '),
    notes: [...events.concat(tomorrow.events.filter((e) => e.home)).filter((e) => e.elevator_alert).map((e) => `${e.elevator_alert.title}: ${e.elevator_alert.text}`), ...tomorrow.conflicts, ...(tomorrow.notes ?? []).filter((n) => /airport/.test(n)), ...due],
  };
}

export function nextUp(day, now, view) {
  // What happens at home while the person is away is not their next thing.
  day = { ...day, events: day.events.filter((e) => !e.covered) };
  if (day.events.length === 0) return { kind: 'empty', title: 'Nothing scheduled', big: 'A free day', small: '', event: null };
  const event = day.events.find((e) => e.start_ms > now);
  if (!event) {
    const current = day.events.find((e) => stateOf(e, now) === 'now');
    return current
      ? { kind: 'done', title: current.title, big: `Until ${clock(current.end_ms, view)}`, small: 'The last event of the day', event: current }
      : { kind: 'done', title: 'All done for today', big: 'Nothing more', small: '', event: null };
  }
  const toStart = Math.ceil((event.start_ms - now) / MINUTE);
  if (event.airport && !event.leave) {
    const left = Math.ceil((event.airport.at_ms - now) / MINUTE);
    return { kind: left > 0 ? 'start' : 'late', title: event.title, big: left > 0 ? `Airport in ${span(left)}` : `Airport by ${event.airport.time}`, small: `${event.airport.text[0].toUpperCase()}${event.airport.text.slice(1)}.`, event };
  }
  if (!event.leave) return { kind: 'start', title: event.title, big: `In ${span(toStart)}`, small: `Starts at ${event.start}`, event };
  const toLeave = Math.ceil((event.leave.at_ms - now) / MINUTE);
  const at = clock(event.leave.at_ms, view);
  if (toLeave > 0) return { kind: 'leave', title: event.title, big: `Leave in ${span(toLeave)}`, small: event.home ? `Leave at about ${at} to be home at about ${event.start}` : event.airport ? `Leave by ${at} to be at the airport by ${event.airport.time}` : leaveLine(event, at), event };
  // Not a judgement: the person may be on the way already.
  return { kind: 'late', title: event.title, big: toLeave === 0 ? 'Leave now' : `Leave time was ${at}`, small: `${event.leave.arrive_text ? `Arrive at about ${event.leave.arrive_text}` : `${event.home ? 'Home at about' : 'Starts at'} ${event.start}`}. The trip takes about ${span(event.leave.minutes)}.`, event };
}

// The months the five weeks touch: "December 2026 and January 2027"
export function monthTitle(days) {
  const names = [...new Set(days.map((d) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d.date}T12:00:00Z`))))];
  return names.join(' and ');
}

// How the way to an event is drawn, always with its words.
export function wayOf(event) {
  if (!event.leave) return { kind: 'none', label: null };
  const words = event.leave.by_car ? 'By car' : event.leave.step_free === true ? 'Step-free' : event.leave.step_free === false ? 'NOT step-free' : event.routes[0]?.kind === 'walk' ? 'Walk' : 'Your saved trip';
  const kind = event.leave.step_free === true ? 'step_free' : event.leave.step_free === false ? 'stairs' : 'walk';
  return { kind, label: `${words}, about ${span(event.leave.minutes)}` };
}

const PARTS = { today: 'Today', tomorrow: 'Tomorrow', briefing: "This morning's briefing", todo: 'The To do list', reminders: 'What you wrote on your calendar to do', asks: "Haven's questions" };
export const problemText = (names) => (names.length ? `${names.map((n) => PARTS[n] ?? n).join(' and ')} could not be read. Try again in a minute.` : null);

// What came of "Check email now"
export const checkText = ({ result, emails }) => ({
  read: emails === 0 ? 'No new emails.' : `Read ${emails === 1 ? '1 email' : `${emails} emails`}. What matters is on your lists.`,
  busy: 'Haven is already reading your email. Tap Refresh in a minute.',
  limit: 'That was the last time for today: 4 a day. Haven still reads your email by itself.',
  offline: 'That needs the internet. Try again when you are online.',
  slow: 'This takes longer than usual. Tap Refresh in a minute.',
})[result] ?? 'Your email could not be read. Try again in a few minutes.';

// Older than this, the page says so instead of looking current.
export const isOld = (madeAt, now) => now - madeAt > 15 * MINUTE;

// Stepping through the calendar (D78). view: 0 today, 1 tomorrow, 'day', 'week' or 'month'.
// at: the day it is about, or null for the one that belongs to today. All dates are 2027-01-05.
export const plusDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const sundayOf = (date) => plusDays(date, -new Date(`${date}T12:00:00Z`).getUTCDay());
const firstOf = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1, 12)).toISOString().slice(0, 10); };
export const dayTo = (date, today) => (date === today ? { view: 0, at: null } : date === plusDays(today, 1) ? { view: 1, at: null } : { view: 'day', at: date });
export function step(view, at, today, n) {
  if (view === 'week') { const next = plusDays(at ?? today, n * 7); return { view, at: next === today ? null : next }; }
  // The month that belongs to today is five weeks from this week on; the others are whole months.
  if (view === 'month') return { view, at: at ? firstOf(at, n) : n < 0 ? firstOf(plusDays(sundayOf(today), -1), 0) : firstOf(plusDays(sundayOf(today), 34), today.slice(0, 7) === plusDays(sundayOf(today), 34).slice(0, 7) ? 1 : 0) };
  return dayTo(plusDays(view === 'day' ? at : plusDays(today, view), n), today);
}
export function datesOf(view, at, today) {
  const run = (from, length) => Array.from({ length }, (_, i) => plusDays(from, i));
  if (view === 'day') return [at];
  if (view === 'week') return run(at ?? today, 7);
  if (!at) return run(sundayOf(today), 35);
  const from = sundayOf(at), next = firstOf(at, 1);
  const weeks = [4, 5, 6].find((w) => plusDays(from, w * 7) >= next);
  return run(from, weeks * 7);
}

// The numbers on the bar at the bottom: only what still needs the person
export function counts(view, waiting, budgetSigns) {
  const soon = [...(view.todo?.items ?? []), ...(view.todo?.orders ?? []).filter((o) => o.signature)].filter((x) => !x.done && x.soon).length;
  return { calendar: 0, todo: soon + waiting, info: (view.todo?.notices ?? []).filter((n) => !n.done).length, money: budgetSigns };
}
