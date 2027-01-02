// Choosing how to go (D102): train, bus, walking or car, for each trip. The
// choice is kept on this device for that day, and changes the leave time here.

export const WAY_NAMES = { car: 'Car', train: 'Train', bus: 'Bus', walk: 'Walk' };
const KEY = 'haven-ways';
const markOf = (day, event) => `${day.date} ${event.home ? 'home' : `${event.start} ${event.title}`}`;

// day: one day of Haven's answer. chosen: Map of mark -> way -> the same day, with the leave times of what was chosen
export function withWays(day, chosen) {
  if (!day) return day;
  const pickOf = (e) => chosen.get(markOf(day, e)) ?? (e.home ? goneBy(e) : null);
  // Who goes by car comes home by car, unless they choose otherwise.
  const goneBy = (e) => { const there = day.events.find((x) => x.id === e.after), pick = there && chosen.get(markOf(day, there)); return pick && pick !== there.way ? pick : null; };
  const events = day.events.map((e) => {
    const pick = pickOf(e), way = pick && pick !== e.way && e.ways?.find((w) => w.mode === pick);
    if (!way) return { ...e, mark: markOf(day, e) };
    const { mode, ...rest } = way;
    return { ...e, elevator_out: false, elevator_alert: undefined, ...rest, way: mode, usual: e.way, mark: markOf(day, e) };
  });
  return { ...day, events: events.some((e) => e.home) ? events.sort((a, b) => a.start_ms - b.start_ms) : events };
}

// storage: the browser's own. today: () -> the day, so that old choices go
export function createWays({ storage = globalThis.localStorage } = {}) {
  let chosen = new Map();
  try { chosen = new Map(JSON.parse(storage.getItem(KEY) ?? '[]')); } catch { /* then nothing was chosen */ }
  const keep = () => { try { if (chosen.size) storage.setItem(KEY, JSON.stringify([...chosen])); else storage.removeItem(KEY); } catch { /* only until the page is closed */ } };
  return {
    apply(view) {
      const today = view?.days?.[0]?.date;
      const old = today ? [...chosen.keys()].filter((mark) => mark.slice(0, 10) < today) : [];
      if (old.length) { old.forEach((mark) => chosen.delete(mark)); keep(); }
      return (day) => withWays(day, chosen);
    },
    choose(mark, way) { chosen.set(mark, way); keep(); },
    forget() { chosen = new Map(); keep(); },
  };
}
