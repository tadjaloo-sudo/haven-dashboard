// The way on foot between two points, along New York City's streets (D72).
// Worked out on this device from the city's public street map (streets/), so
// that no map service is asked for it. Pure code; the page passes `read`.

export const SQUARE = 0.02; // degrees: about 2.2 by 1.7 km
export const squareOf = (lat, lon) => `${Math.floor(lat / SQUARE + 1e-9)}_${Math.floor(lon / SQUARE + 1e-9)}`;
const MARGIN = 0.004; // degrees around the two points: room to go round a block
const FAR = 3500; // metres in a straight line: no longer a walk
const SNAP = 250; // metres from a point to the nearest street

const LAT_M = 111_320;
export const metres = (a, b) => Math.hypot((b[0] - a[0]) * LAT_M, (b[1] - a[1]) * LAT_M * Math.cos((a[0] * Math.PI) / 180));
export const lengthOf = (line) => line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0);

// The squares that a walk between a and b may need
export function squaresFor(a, b) {
  const names = [];
  const [south, north] = [Math.min(a[0], b[0]) - MARGIN, Math.max(a[0], b[0]) + MARGIN], [west, east] = [Math.min(a[1], b[1]) - MARGIN, Math.max(a[1], b[1]) + MARGIN];
  for (let y = Math.floor(south / SQUARE); y <= Math.floor(north / SQUARE); y++) for (let x = Math.floor(west / SQUARE); x <= Math.floor(east / SQUARE); x++) names.push(`${y}_${x}`);
  return names;
}

// The nearest place on a street -> { point, line, i, off } (between point i and i + 1)
function snap(p, lines) {
  const k = Math.cos((p[0] * Math.PI) / 180);
  let best = null;
  lines.forEach((line, n) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]];
      const dy = b[0] - a[0], dx = (b[1] - a[1]) * k, py = p[0] - a[0], px = (p[1] - a[1]) * k;
      const t = Math.max(0, Math.min(1, (py * dy + px * dx) / (dy * dy + dx * dx || 1)));
      const off = Math.hypot(py - t * dy, px - t * dx) * LAT_M;
      if (!best || off < best.off) best = { point: [a[0] + t * dy, a[1] + t * (b[1] - a[1])], n, i, off };
    }
  });
  return best;
}

// a, b: [lat, lon]. read(name): the streets of one square, or [] if there are none.
// stepFree: never over steps -> { line: [[lat, lon], ...], metres } or null: then draw it straight
export async function walkBetween(a, b, { read, stepFree = false }) {
  if (metres(a, b) > FAR) return null;
  const seen = new Set(), lines = [];
  for (const square of await Promise.all(squaresFor(a, b).map(read))) {
    for (const raw of square) {
      if (stepFree && raw[0] === 1) continue;
      const key = raw.join();
      if (seen.has(key)) continue;
      seen.add(key);
      let [lat, lon] = [raw[1], raw[2]];
      const line = [[lat / 1e5, lon / 1e5]];
      for (let i = 3; i < raw.length; i += 2) { lat += raw[i]; lon += raw[i + 1]; line.push([lat / 1e5, lon / 1e5]); }
      lines.push(line);
    }
  }
  const [from, to] = [snap(a, lines), snap(b, lines)];
  if (!from || !to || from.off > SNAP || to.off > SNAP) return null;
  if (from.n === to.n) {
    const line = lines[from.n], back = from.i > to.i || (from.i === to.i && metres(line[from.i], from.point) > metres(line[from.i], to.point));
    const [s, e] = back ? [to, from] : [from, to];
    const way = [s.point, ...line.slice(s.i + 1, e.i + 1), e.point];
    return done(a, b, back ? way.reverse() : way);
  }

  // Corners are where lines end; two more are the snapped points themselves.
  const keyOf = (p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
  const at = new Map();
  const link = (x, y, line) => { const w = lengthOf(line); add(x, y, line, w); add(y, x, [...line].reverse(), w); };
  const add = (x, y, line, w) => (at.get(x) ?? at.set(x, []).get(x)).push({ to: y, line, w });
  lines.forEach((line) => link(keyOf(line[0]), keyOf(line.at(-1)), line));
  for (const [name, s] of [['from', from], ['to', to]]) {
    const line = lines[s.n];
    link(name, keyOf(line[0]), [s.point, ...line.slice(0, s.i + 1).reverse()]);
    link(name, keyOf(line.at(-1)), [s.point, ...line.slice(s.i + 1)]);
  }
  const best = new Map([['from', { cost: 0 }]]), open = [['from', 0]], closed = new Set();
  while (open.length) {
    let low = 0;
    for (let i = 1; i < open.length; i++) if (open[i][1] < open[low][1]) low = i;
    const [here] = open.splice(low, 1)[0];
    if (closed.has(here)) continue;
    if (here === 'to') break;
    closed.add(here);
    const { cost } = best.get(here);
    for (const e of at.get(here) ?? []) {
      if (closed.has(e.to) || cost + e.w >= (best.get(e.to)?.cost ?? Infinity)) continue;
      best.set(e.to, { cost: cost + e.w, before: here, line: e.line });
      open.push([e.to, cost + e.w + metres(e.line.at(-1), to.point)]);
    }
  }
  if (!best.has('to')) return null;
  const way = [];
  for (let k = 'to'; k !== 'from'; k = best.get(k).before) way.unshift(best.get(k).line);
  return done(a, b, way.flatMap((line, i) => (i ? line.slice(1) : line)));
}

function done(a, b, way) {
  const line = [a, ...way, b].filter((p, i, all) => i === 0 || metres(all[i - 1], p) > 0.5);
  const total = lengthOf(line);
  // Three times the straight line means that something is missing on the map.
  return total > Math.max(400, 3 * metres(a, b)) ? null : { line, metres: Math.round(total) };
}
