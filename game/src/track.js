// track.js — the Lantern Drift GP night-festival circuit.
// A closed Catmull-Rom spline through hand-placed control points, sampled
// once at load. Every other module asks this file where the road is:
// point-at-distance for AI and staging, closest-point for progress and
// off-track checks, and the fixed spots for gates, item pads and coins.

export const TRACK_WIDTH = 264;
export const TOTAL_LAPS = 3;

// World-space control points (x right, y down). The loop runs counter-
// clockwise on screen from the start straight at the top-left.
export const CONTROL_POINTS = [
  { x: -920, y: -430 },
  { x: -460, y: -640 },
  { x: 120, y: -570 },
  { x: 580, y: -690 },
  { x: 980, y: -430 },
  { x: 860, y: -70 },
  { x: 1080, y: 270 },
  { x: 720, y: 540 },
  { x: 260, y: 430 },
  { x: -60, y: 670 },
  { x: -520, y: 590 },
  { x: -970, y: 360 },
  { x: -820, y: -10 },
];

const SAMPLES_PER_SEGMENT = 90;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function buildSamples() {
  const points = CONTROL_POINTS;
  const count = points.length;
  const raw = [];
  for (let i = 0; i < count; i += 1) {
    const p0 = points[(i - 1 + count) % count];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    for (let j = 0; j < SAMPLES_PER_SEGMENT; j += 1) {
      raw.push(catmullRom(p0, p1, p2, p3, j / SAMPLES_PER_SEGMENT));
    }
  }

  const samples = [];
  let length = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const here = raw[i];
    const next = raw[(i + 1) % raw.length];
    const prev = raw[(i - 1 + raw.length) % raw.length];
    if (i > 0) {
      length += Math.hypot(here.x - raw[i - 1].x, here.y - raw[i - 1].y);
    }
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    samples.push({
      x: here.x,
      y: here.y,
      s: length,
      tx: tx / tLen,
      ty: ty / tLen,
      nx: -ty / tLen,
      ny: tx / tLen,
      angle: Math.atan2(ty, tx),
    });
  }
  const closing = Math.hypot(
    raw[0].x - raw[raw.length - 1].x,
    raw[0].y - raw[raw.length - 1].y,
  );
  return { samples, length: length + closing };
}

const built = buildSamples();
export const TRACK_SAMPLES = built.samples;
export const TRACK_LENGTH = built.length;

// Axis-aligned bounds of the circuit, padded — used by the minimap and by
// the decoration scatter in render.js.
export const TRACK_BOUNDS = (() => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const sample of TRACK_SAMPLES) {
    minX = Math.min(minX, sample.x);
    minY = Math.min(minY, sample.y);
    maxX = Math.max(maxX, sample.x);
    maxY = Math.max(maxY, sample.y);
  }
  const pad = TRACK_WIDTH * 0.9;
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
})();

export function wrapDistance(s) {
  const wrapped = s % TRACK_LENGTH;
  return wrapped < 0 ? wrapped + TRACK_LENGTH : wrapped;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Shortest signed turn from angle a to angle b, in [-PI, PI].
export function angleDifference(a, b) {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function sampleIndexAt(s) {
  // Binary search the cumulative-distance table.
  let lo = 0;
  let hi = TRACK_SAMPLES.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (TRACK_SAMPLES[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Point on the racing line at arc distance s, shifted sideways by lateral
// (positive = left of travel direction). Returns position plus the local
// tangent/normal frame so callers never redo the trigonometry.
export function pointAtDistance(s, lateral = 0) {
  const wrapped = wrapDistance(s);
  const index = sampleIndexAt(wrapped);
  const a = TRACK_SAMPLES[index];
  const b = TRACK_SAMPLES[(index + 1) % TRACK_SAMPLES.length];
  const segmentLength =
    index === TRACK_SAMPLES.length - 1
      ? TRACK_LENGTH - a.s
      : b.s - a.s;
  const t = segmentLength > 0 ? clamp((wrapped - a.s) / segmentLength, 0, 1) : 0;
  const x = lerp(a.x, b.x, t);
  const y = lerp(a.y, b.y, t);
  let tx = lerp(a.tx, b.tx, t);
  let ty = lerp(a.ty, b.ty, t);
  const tLen = Math.hypot(tx, ty) || 1;
  tx /= tLen;
  ty /= tLen;
  const nx = -ty;
  const ny = tx;
  return {
    x: x + nx * lateral,
    y: y + ny * lateral,
    centerX: x,
    centerY: y,
    tx,
    ty,
    nx,
    ny,
    angle: Math.atan2(ty, tx),
    s: wrapped,
  };
}

// Nearest point on the centre line to a world position. Brute force over
// ~1170 samples is cheap (8 karts * 60 Hz) and never gets lost, unlike a
// hint-window search after a spin or a soap-slick slide.
export function closestTrackPoint(x, y) {
  let best = null;
  let bestDistSq = Infinity;
  for (const sample of TRACK_SAMPLES) {
    const dx = x - sample.x;
    const dy = y - sample.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = sample;
    }
  }
  const dx = x - best.x;
  const dy = y - best.y;
  const lateral = dx * best.nx + dy * best.ny;
  const along = dx * best.tx + dy * best.ty;
  return {
    s: wrapDistance(best.s + along),
    lateral,
    distance: Math.sqrt(bestDistSq),
    x: best.x,
    y: best.y,
    tx: best.tx,
    ty: best.ty,
    nx: best.nx,
    ny: best.ny,
    angle: best.angle,
  };
}

export function isOffTrack(x, y) {
  return closestTrackPoint(x, y).distance > TRACK_WIDTH / 2;
}

// How sharply the road bends near distance s, in radians of heading change
// per 100 world units. AI uses it to pick a cornering speed.
export function curvatureAt(s) {
  const here = pointAtDistance(s);
  const ahead = pointAtDistance(s + 160);
  return Math.abs(angleDifference(here.angle, ahead.angle)) / 1.6;
}

// Twelve lantern gates strung across the road, evenly spaced. The first
// sits just past the start line so the cover shot frames it.
export const LANTERN_GATES = Array.from({ length: 12 }, (_, i) => {
  const s = wrapDistance((i / 12) * TRACK_LENGTH + 90);
  const center = pointAtDistance(s);
  return { s, x: center.x, y: center.y, angle: center.angle, index: i };
});

// Item pads: four rows of three. The first row is 215 units past the line
// so it is visible from the starting grid; the rest spread around the lap.
export const ITEM_PAD_SPOTS = (() => {
  const rows = [215, TRACK_LENGTH * 0.3, TRACK_LENGTH * 0.55, TRACK_LENGTH * 0.8];
  const lanes = [-72, 0, 72];
  const spots = [];
  for (const s of rows) {
    for (const lateral of lanes) {
      const point = pointAtDistance(s, lateral);
      spots.push({ s: wrapDistance(s), lateral, x: point.x, y: point.y });
    }
  }
  return spots;
})();

// Gold coins sprinkled along the lap for the Coin Magnet to vacuum up.
// Lateral offset follows a gentle sine so the line weaves across the road.
export const COIN_SPOTS = (() => {
  const spots = [];
  const spacing = 300;
  for (let s = 520; s < TRACK_LENGTH - 160; s += spacing) {
    const lateral = Math.sin(s / 640) * 74;
    const point = pointAtDistance(s, lateral);
    spots.push({ s, lateral, x: point.x, y: point.y });
  }
  return spots;
})();

// The start/finish line lives at s = 0.
export const START_LINE = pointAtDistance(0);
