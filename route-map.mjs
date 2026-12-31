// The map of one route (D72): the walk to the station, each ride, and the walk
// at the end, on a map that can be zoomed. It fills the screen, so that two
// fingers zoom the map and not the page. The map itself is loaded on the first
// tap only. The walks are worked out here on the device (walk.mjs).

import { metres, walkBetween } from './walk.mjs';

const STYLES = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };
const BLANK = { version: 8, sources: {}, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#8a8a8a' } }] };
const SAME_PLACE = 60; // metres: a change without a walk worth drawing
const GIVE_UP_MS = 8000;
const ROOM = { top: 84, bottom: 56, left: 44, right: 56 }; // for the buttons and names on the map

const flip = (line) => line.map(([lat, lon]) => [lon, lat]); // the map wants them the other way round
export const boundsOf = (points) => [[Math.min(...points.map((p) => p[1])), Math.min(...points.map((p) => p[0]))], [Math.max(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0]))]];
const about = (minutes) => (minutes ? `about ${minutes} min` : null);
// Metres a minute on foot, the same as for the routes (src/transit/directions.mjs)
export const PACE = { stepFree: 55, any: 70 };
export const walkMinutes = (length, stepFree) => Math.max(1, Math.round(length / (stepFree ? PACE.stepFree : PACE.any)));
const freeText = (stop) => (stop.step_free ? 'step-free' : 'NOT step-free');

// The route in steps, as listed under the map and drawn on it.
// -> [{ kind: 'walk' | 'ride', text, note, from, to (points or null), ride?, minutes? }]
// A walk without minutes gets them once it is worked out (minutes: null); a change of trains has none.
export function stepsOf(map, { from = 'home', to = 'the event' } = {}) {
  const { rides, walks } = map;
  if (rides.length === 0) return [{ kind: 'walk', text: `Walk to ${to}`, note: about(walks[0]), minutes: walks[0] ?? null, from: map.from, to: map.to }];
  const steps = [{ kind: 'walk', text: `Walk from ${from} to ${rides[0].from.name}`, note: [about(walks[0]), !map.from && 'not drawn'].filter(Boolean).join(', '), minutes: walks[0] ?? null, from: map.from, to: rides[0].from.at }];
  rides.forEach((ride, i) => {
    const before = rides[i - 1];
    if (before && metres(before.to.at, ride.from.at) > SAME_PLACE) steps.push({ kind: 'walk', text: `Change to ${ride.from.name}`, note: null, from: before.to.at, to: ride.from.at });
    steps.push({
      kind: 'ride', ride, from: ride.from.at, to: ride.to.at, text: `${ride.from.name} to ${ride.to.name}`,
      note: [`${ride.stops} ${ride.stops === 1 ? 'stop' : 'stops'}`, about(ride.minutes), ride.bus ? null : `get on ${freeText(ride.from)}, get off ${freeText(ride.to)}`].filter(Boolean).join(', '),
    });
  });
  const last = rides.at(-1).to;
  steps.push({ kind: 'walk', text: `Walk from ${last.name} to ${to}`, note: [about(walks[1]), !map.to && 'not drawn'].filter(Boolean).join(', '), minutes: walks[1] ?? null, from: last.at, to: map.to });
  return steps;
}

// The stops of one ride, to know when to get ready -> [{ name, note, tag: 'on' | 'ready' | 'off' | null }]
export function stopList({ via }) {
  const last = (via?.length ?? 0) - 1;
  if (last < 1) return [];
  return via.map(({ name, minutes }, i) => {
    const tag = i === 0 ? 'on' : i === last ? 'off' : i === last - 1 ? 'ready' : null;
    return { name, tag, note: [{ on: 'Get on', ready: 'Get ready, yours is next', off: 'Get off' }[tag], i > 0 && `${minutes} min`].filter(Boolean).join(', ') };
  });
}

// The way in Google Maps, from where the person is by then: no start is given, so
// Google isn't told one. With a walk of stepsOf(): only that walk. -> { href, text, note }
export function googleLink(map, step = null) {
  const walk = step?.kind === 'walk' && step.to ? step : null;
  const to = walk?.to ?? map.to ?? map.rides.at(-1)?.to.at;
  if (!to) return null;
  const onFoot = Boolean(walk) || map.rides.length === 0;
  return {
    href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to.join(','))}&travelmode=${onFoot ? 'walking' : 'transit'}`,
    text: walk && map.rides.length ? 'Open this walk in Google Maps' : 'Open in Google Maps',
    note: `From where you are. Google picks its own way${map.avoid_steps ? ', which may have stairs' : ''}.`,
  };
}

// The point halfway along a line
export function middleOf(line) {
  let left = line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0) / 2;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], long = metres(a, b);
    if (long > 0 && left <= long) return [a[0] + (b[0] - a[0]) * (left / long), a[1] + (b[1] - a[1]) * (left / long)];
    left -= long;
  }
  return line.at(-1);
}

// Where the name beside each pin goes, so that no name covers another one.
// spots: [{ x, y, width, height }], the first ones first -> 'right', 'left', 'above', 'below' or null: hidden
export function placeNames(spots, size) {
  // No name on a pin, or under the buttons and the line that says whose map it is
  const taken = [...spots.map(({ x, y }) => [x - 10, y - 10, x + 10, y + 10]), [0, 0, 150, 58], [size.width - 48, 0, size.width, 146], [size.width - 170, size.height - 34, size.width, size.height]];
  return spots.map(({ x, y, width, height }, own) => {
    const boxes = {
      right: [x + 12, y - height / 2, x + 12 + width, y + height / 2], left: [x - 12 - width, y - height / 2, x - 12, y + height / 2],
      above: [x - width / 2, y - 12 - height, x + width / 2, y - 12], below: [x - width / 2, y + 12, x + width / 2, y + 12 + height],
    };
    const fits = ([l, t, r, b]) => l >= 0 && t >= 0 && r <= size.width && b <= size.height && taken.every((o, i) => i === own || r <= o[0] || l >= o[2] || b <= o[1] || t >= o[3]);
    const side = Object.keys(boxes).find((k) => fits(boxes[k])) ?? null;
    if (side) taken.push(boxes[side]);
    return side;
  });
}

// el: from app.mjs. load(): the map library. read(square): from walk.mjs. styles: other ones for the made-up day
export function createRouteMap({ el, load, read, styles = STYLES }) {
  let open = null;
  const box = el('dialog', 'route-map');
  const title = el('h2'), list = el('ol', 'map-steps'), area = el('div', 'map-area'), note = el('p', 'map-note');
  const button = (text, onClick) => { const b = el('button', '', text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
  title.id = 'route-map-title';
  area.setAttribute('role', 'application');
  area.setAttribute('aria-label', 'Map. The route is also listed below.');
  box.setAttribute('aria-labelledby', title.id);
  note.setAttribute('role', 'status');
  const link = el('a', 'open-email'), linkNote = el('span', 'place');
  Object.assign(link, { target: '_blank', rel: 'noopener noreferrer' });
  const google = el('p', 'map-google', link, linkNote);
  const aim = (map, step) => {
    const way = googleLink(map, step);
    google.hidden = !way;
    if (way) { link.href = way.href; link.textContent = way.text; linkNote.textContent = way.note; }
  };
  // Whose map it is: small, always there, and more after a tap. The licence asks for it.
  const site = (text, href) => { const a = el('a', '', text); Object.assign(a, { href, target: '_blank', rel: 'noopener noreferrer' }); return a; };
  const credit = el('details', 'map-credit', el('summary', '', '© OpenStreetMap ⓘ'),
    el('p', '', site('OpenFreeMap', 'https://openfreemap.org'), ' © ', site('OpenMapTiles', 'https://www.openmaptiles.org/'), ' Data from ', site('OpenStreetMap', 'https://www.openstreetmap.org/copyright')));
  const whole = button('Whole route', () => { if (!open) return; aim(open.map); open.fit?.(open.all); });
  whole.className = 'map-whole';
  box.append(el('div', 'map-head', title, button('Close', () => box.close())), el('div', 'map-middle', area, whole, credit), el('div', 'map-foot', note, google, list));
  box.addEventListener('close', () => { open?.view?.remove(); open = null; area.replaceChildren(); });

  const badge = (ride) => {
    const b = el('span', 'bullet', ride.route.replace(/^(\d)X$/, '$1').replace(/^(GS|FS|H)$/, 'S'));
    b.style.background = ride.color;
    b.style.color = ride.color === '#f6bc26' ? '#111' : '#fff';
    if (ride.bus) b.classList.add('bus');
    return b;
  };

  async function show(map, words) {
    const steps = stepsOf(map, words), mine = { all: null, map };
    open = mine;
    aim(map);
    title.textContent = words.title;
    note.textContent = 'Loading the map…';
    note.hidden = whole.disabled = credit.open = false;
    const notes = new Map();
    list.replaceChildren(...steps.map((s) => {
      const points = s.ride ? s.ride.line : [s.from, s.to].filter(Boolean);
      const stops = s.ride ? stopList(s.ride) : [];
      const more = stops.length ? el('span', 'stops-word', 'Show the stops') : null;
      const under = more && el('div', 'map-stops', el('ol', '', ...stops.map((x) => el('li', x.tag ?? '', el('strong', '', x.name), x.note && el('span', 'place', x.note)))),
        el('p', 'place', `Minutes from when you get on, by the regular timetable.${s.ride.varies ? ' Some trains stop at other stations.' : ''}`));
      const place = el('span', 'place', s.note);
      const b = button('', () => {
        if (under) {
          under.hidden = !under.hidden;
          b.setAttribute('aria-expanded', String(!under.hidden));
          more.textContent = under.hidden ? 'Show the stops' : 'Hide the stops';
        }
        aim(map, s);
        open?.fit?.(points);
      });
      b.append(s.ride ? badge(s.ride) : el('span', 'dots-mark', ''), el('span', '', el('strong', '', s.text), place, more));
      place.hidden = !s.note;
      notes.set(s, place);
      if (under) { under.hidden = true; b.setAttribute('aria-expanded', 'false'); }
      return el('li', '', b, under);
    }));
    if (!document.body.contains(box)) document.body.append(box);
    box.showModal();
    try {
      const [lib, lines] = await Promise.all([load(), Promise.all(steps.map(async (s) => {
        if (s.ride) return { ...s, line: s.ride.line };
        if (!s.from || !s.to) return null;
        const way = await walkBetween(s.from, s.to, { read, stepFree: map.avoid_steps }).catch(() => null);
        const line = way?.line ?? [s.from, s.to];
        if (s.minutes === undefined) return { ...s, line, straight: !way };
        // Minutes from a saved trip or the timetable's route count; else those of the walk as drawn.
        const minutes = s.minutes ?? walkMinutes(way?.metres ?? metres(s.from, s.to) * 1.3, map.avoid_steps);
        if (open === mine) { notes.get(s).textContent = about(minutes); notes.get(s).hidden = false; }
        return { ...s, line, straight: !way, minutes };
      }))]);
      if (open !== mine) return;
      draw(mine, lib, map, lines.filter(Boolean));
    } catch {
      if (open === mine) { note.textContent = 'The map could not be loaded. The route is listed below.'; whole.disabled = true; }
    }
  }

  function draw(mine, lib, map, lines) {
    const dark = getComputedStyle(document.body).colorScheme === 'dark' || (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    mine.all = lines.flatMap((l) => l.line);
    const view = new lib.Map({
      container: area, style: styles[dark ? 'dark' : 'light'], bounds: boundsOf(mine.all), fitBoundsOptions: { padding: ROOM, maxZoom: 16 },
      minZoom: 8, maxZoom: 18, pitchWithRotate: false, touchPitch: false, // two fingers turn it, but never tilt it
      attributionControl: false, // our own, below: this one opens by itself and covers the map
    });
    mine.view = view;
    // The compass shows where north is; a tap on it puts north at the top again.
    view.addControl(new lib.NavigationControl(), 'top-right');
    mine.fit = (points) => view.resize().fitBounds(boundsOf(points), { padding: ROOM, maxZoom: 17, animate: !calm, bearing: view.getBearing() });
    const straight = lines.some((l) => l.straight);
    const said = straight ? 'A dotted straight line means Haven could not work out the streets.' : '';
    let added = false;
    const add = () => {
      if (added || open !== mine) return;
      added = true;
      // The walks are drawn last, so that a ride along the same street doesn't hide them.
      [...lines].sort((a, b) => Boolean(b.ride) - Boolean(a.ride)).forEach((l, i) => {
        const id = `leg-${i}`, paint = l.ride ? { 'line-color': l.ride.color, 'line-width': 7 } : { 'line-color': dark ? '#ffffff' : '#111111', 'line-width': 5, 'line-dasharray': [0, 1.8] };
        view.addSource(id, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: flip(l.line) } } });
        const layout = { 'line-cap': 'round', 'line-join': 'round' };
        if (l.ride) view.addLayer({ id: `${id}-edge`, type: 'line', source: id, layout, paint: { 'line-color': dark ? '#000000' : '#ffffff', 'line-width': 11 } });
        view.addLayer({ id, type: 'line', source: id, layout, paint });
        const between = l.ride?.via?.slice(1, -1) ?? [];
        if (between.length) {
          view.addSource(`${id}-stops`, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: flip(between.map((s) => s.at)) } } });
          view.addLayer({ id: `${id}-stops`, type: 'circle', source: `${id}-stops`, paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#111111' } });
        }
      });
      note.textContent = said;
      note.hidden = !said;
    };
    view.on('style.load', add);
    // Without the ground map, the route is still drawn, on a plain ground.
    const timer = setTimeout(() => { if (!added && open === mine) { view.setStyle(BLANK); note.textContent = 'The map behind the route could not be loaded.'; note.hidden = false; } }, GIVE_UP_MS);
    view.once('style.load', () => clearTimeout(timer));
    view.on('remove', () => clearTimeout(timer));

    const names = [];
    const pin = (at, className, name) => {
      new lib.Marker({ element: el('div', `pin ${className}`, name), anchor: 'center' }).setLngLat([at[1], at[0]]).addTo(view);
      names.push({ at, name, width: name.offsetWidth, height: name.offsetHeight });
    };
    const seen = [];
    for (const { ride } of lines) {
      for (const stop of ride ? [ride.from, ride.to] : []) {
        if (seen.some((at) => metres(at, stop.at) < SAME_PLACE)) continue;
        seen.push(stop.at);
        pin(stop.at, stop.step_free ? 'free' : 'stairs', el('span', 'pin-name', stop.name, el('span', '', ride.bus ? 'Bus stop' : stop.step_free ? 'Step-free' : 'Stairs')));
      }
    }
    if (map.from) pin(map.from, 'end', el('span', 'pin-name', 'Start'));
    if (map.to) pin(map.to, 'end', el('span', 'pin-name', 'End'));
    // Last, so that the names of places come first where there is little room
    for (const l of lines) if (!l.ride && l.minutes) pin(middleOf(l.line), 'walk', el('span', 'pin-name', `${l.minutes} min walk`));
    const tidy = () => {
      const size = { width: area.clientWidth, height: area.clientHeight };
      const spots = names.map(({ at, width, height }) => ({ ...view.project([at[1], at[0]]), width, height }));
      placeNames(spots, size).forEach((side, i) => { names[i].name.dataset.side = side ?? 'none'; });
    };
    view.on('move', tidy);
    view.on('resize', tidy);
    tidy();
  }

  return { show, close: () => box.open && box.close() };
}
