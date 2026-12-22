// shots.js — deterministic staged scenes for screenshots.
//   ?shot=cover|play|drift|finish&seed=1
// Each scene places karts directly at chosen track distances (no long
// simulated race), sets the HUD state the shot needs, and lets main.js
// render exactly one frame. Same seed, same picture, every time.

import { TOTAL_LAPS, TRACK_LENGTH, pointAtDistance, wrapDistance } from './track.js';
import { placeOnGrid, rankKarts } from './karts.js';
import { resetItemState } from './items.js';

export const SHOT_NAMES = ['cover', 'play', 'drift', 'finish'];

export function isShotName(name) {
  return SHOT_NAMES.includes(name);
}

// Small deterministic RNG (mulberry32) so confetti and sparks land in the
// same place on every capture.
function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function kartByName(state, name) {
  return state.karts.find((kart) => kart.name === name);
}

// Put a kart at an exact unwrapped race distance. Velocity follows the
// road tangent; headingOffset lets the drift shot point the nose into
// the corner while the kart slides along the road.
function placeKartAt(kart, totalProgress, lateral, speed, headingOffset = 0) {
  const point = pointAtDistance(totalProgress, lateral);
  kart.x = point.x;
  kart.y = point.y;
  kart.heading = point.angle + headingOffset;
  kart.vx = point.tx * speed;
  kart.vy = point.ty * speed;
  kart.forwardSpeed = speed * Math.cos(headingOffset);
  kart.totalProgress = totalProgress;
  kart.prevS = wrapDistance(totalProgress);
  kart.lateral = lateral;
  kart.lap = Math.max(1, Math.min(TOTAL_LAPS, Math.floor(totalProgress / TRACK_LENGTH) + 1));
  kart.finished = false;
  kart.finishPlace = 0;
  kart.offTrack = false;
  return point;
}

function resetForShot(state) {
  placeOnGrid(state.karts);
  resetItemState(state.items);
  state.particles.length = 0;
  state.finishOrder.length = 0;
  state.mode = 'race';
  state.paused = false;
  state.muted = false;
  state.message = '';
  state.messageTimer = 0;
  state.shotBanner = null;
  state.countdown = 0;
  state.time = 12.5;
}

function addSmokeAndSparks(state, kart, rng, count, sparkColor) {
  const backX = kart.x - Math.cos(kart.heading) * 26;
  const backY = kart.y - Math.sin(kart.heading) * 26;
  for (let i = 0; i < count; i += 1) {
    const spread = (rng() - 0.5) * 90;
    const back = rng() * 95;
    const px = backX - Math.cos(kart.heading) * back - Math.sin(kart.heading) * spread * 0.4;
    const py = backY - Math.sin(kart.heading) * back + Math.cos(kart.heading) * spread * 0.4;
    state.particles.push({
      kind: i % 3 === 0 ? 'spark' : 'smoke',
      x: px,
      y: py,
      vx: 0,
      vy: 0,
      size: i % 3 === 0 ? 4 + rng() * 3 : 9 + rng() * 11,
      color: sparkColor,
      life: 0.45 + rng() * 0.5,
      maxLife: 1,
      alpha: 0.75,
      rotation: 0,
      spin: 0,
    });
  }
}

// Cover: full starting grid behind the checkered line, first item-pad row
// ahead, LAP 1/3 on the HUD, big title banner over the scene.
//
// The grid-to-pads span runs mostly down-screen here (back row ~430 world
// units below the pad row, once the pad lanes' lateral spread is counted),
// so a camera centred on the start line at race zoom puts the back rows
// under the minimap. Instead frame the bounding box of all eight grid
// karts plus the first pad row (pads[0..2] in track.js order) at a wider
// zoom, and shift the box down-screen so it sits in the clear band between
// the title banner's subtitle (~y 247) and the minimap panel (top y 536):
// at zoom 0.45 the box is ~270px tall, centred on y ~392, leaving a margin
// at both ends and keeping every kart, the start line and the gold pads
// clear of the banner, LAP/POS panels, item slot, speed panel and minimap.
function stageCover(state) {
  resetForShot(state);
  state.raceTime = 0;
  state.shotBanner = 'cover';
  const zoom = 0.45;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x, y, margin) => {
    minX = Math.min(minX, x - margin);
    minY = Math.min(minY, y - margin);
    maxX = Math.max(maxX, x + margin);
    maxY = Math.max(maxY, y + margin);
  };
  for (const kart of state.karts) include(kart.x, kart.y, 46);
  for (const pad of state.items.pads.slice(0, 3)) include(pad.x, pad.y, 34);
  state.camera.x = (minX + maxX) / 2;
  // Centre the box 32px below screen centre (the banner/minimap midpoint).
  state.camera.y = (minY + maxY) / 2 - 32 / zoom;
  state.camera.zoom = zoom;
  rankKarts(state.karts);
}

// Play: mid-race pack cornering on lap 2, player second and holding a
// Chili Boost, minimap showing the whole field.
function stagePlay(state, rng) {
  resetForShot(state);
  state.raceTime = 74.32;
  const base = TRACK_LENGTH + TRACK_LENGTH * 0.34; // lap 2
  placeKartAt(kartByName(state, 'MEI'), base + 96, -42, 404);
  placeKartAt(state.player, base, 36, 398);
  placeKartAt(kartByName(state, 'JUN'), base - 84, -58, 392);
  placeKartAt(kartByName(state, 'KIKO'), base - 156, 62, 386);
  placeKartAt(kartByName(state, 'RAVI'), base - 238, -18, 380);
  placeKartAt(kartByName(state, 'SARI'), base - 326, 48, 374);
  placeKartAt(kartByName(state, 'THEO'), base - 418, -62, 368);
  placeKartAt(kartByName(state, 'ANA'), base - 512, 14, 360);

  state.player.item = 'chili';
  state.player.coinCount = 7;
  kartByName(state, 'JUN').boostTimer = 1.1;
  kartByName(state, 'SARI').shieldTimer = 6;
  kartByName(state, 'KIKO').item = 'soap';

  const slickSpot = pointAtDistance(base - 300, -30);
  state.items.slicks.push({
    x: slickSpot.x, y: slickSpot.y, radius: 34, life: 12, age: 3, ownerId: 4,
  });
  addSmokeAndSparks(state, kartByName(state, 'JUN'), rng, 12, '#ffb84d');

  state.camera.x = state.player.x;
  state.camera.y = state.player.y;
  state.camera.zoom = 0.92;
  rankKarts(state.karts);
}

// Drift: player sideways with a full charge bar and spark trail, a soap
// slick on the road ahead and a shield bubble on the kart in front.
function stageDrift(state, rng) {
  resetForShot(state);
  state.raceTime = 112.64;
  const base = TRACK_LENGTH + TRACK_LENGTH * 0.58; // lap 2, southern bend
  placeKartAt(kartByName(state, 'JUN'), base + 132, -36, 396);
  placeKartAt(kartByName(state, 'MEI'), base + 58, 44, 384);
  placeKartAt(state.player, base, -30, 368, 0.52);
  placeKartAt(kartByName(state, 'KIKO'), base - 96, 56, 382);
  placeKartAt(kartByName(state, 'RAVI'), base - 188, -52, 376);
  placeKartAt(kartByName(state, 'SARI'), base - 292, 30, 368);
  placeKartAt(kartByName(state, 'THEO'), base - 402, -44, 362);
  placeKartAt(kartByName(state, 'ANA'), base - 508, 52, 354);

  state.player.drifting = true;
  state.player.driftDirection = 1;
  state.player.driftCharge = 2.55;
  state.player.driftLevel = 3;
  state.player.steerVisual = 0.85;
  state.player.item = 'shield';
  state.player.coinCount = 11;
  kartByName(state, 'MEI').shieldTimer = 6.5;
  kartByName(state, 'KIKO').magnetTimer = 5;

  const slickAhead = pointAtDistance(base + 168, 66);
  const slickBehind = pointAtDistance(base - 210, -58);
  state.items.slicks.push(
    { x: slickAhead.x, y: slickAhead.y, radius: 34, life: 12, age: 2, ownerId: 5 },
    { x: slickBehind.x, y: slickBehind.y, radius: 34, life: 9, age: 5, ownerId: 0 },
  );
  addSmokeAndSparks(state, state.player, rng, 34, '#ff6b4a');
  addSmokeAndSparks(state, kartByName(state, 'KIKO'), rng, 10, '#ffb84d');

  state.camera.x = state.player.x;
  state.camera.y = state.player.y;
  state.camera.zoom = 0.95;
  rankKarts(state.karts);
}

// Finish: player just across the checkered line in first, pack still
// coming, confetti in the air, LAP 3/3 and the FINISH 1st banner.
function stageFinish(state, rng) {
  resetForShot(state);
  state.raceTime = 168.42;
  state.shotBanner = 'finish';
  const finish = TOTAL_LAPS * TRACK_LENGTH;
  placeKartAt(state.player, finish + 26, -26, 424);
  placeKartAt(kartByName(state, 'JUN'), finish - 112, 42, 408);
  placeKartAt(kartByName(state, 'MEI'), finish - 196, -58, 402);
  placeKartAt(kartByName(state, 'RAVI'), finish - 288, 18, 394);
  placeKartAt(kartByName(state, 'KIKO'), finish - 384, -34, 388);
  placeKartAt(kartByName(state, 'SARI'), finish - 486, 56, 380);
  placeKartAt(kartByName(state, 'THEO'), finish - 592, -50, 372);
  placeKartAt(kartByName(state, 'ANA'), finish - 706, 8, 364);

  state.player.finished = true;
  state.player.finishTime = state.raceTime;
  state.player.finishPlace = 1;
  state.player.boostTimer = 1.2;
  state.player.coinCount = 14;
  state.finishOrder.push(state.player);
  kartByName(state, 'MEI').shieldTimer = 4;

  const confettiColors = ['#ff6b4a', '#ffb84d', '#17b8a6', '#ffd23f', '#ff8fab', '#f6ead2'];
  for (let i = 0; i < 110; i += 1) {
    state.particles.push({
      kind: 'confetti',
      x: state.player.x + (rng() - 0.5) * 880,
      y: state.player.y + (rng() - 0.5) * 540,
      vx: 0,
      vy: 0,
      size: 5 + rng() * 5,
      color: confettiColors[Math.floor(rng() * confettiColors.length)],
      life: 0.6 + rng() * 0.4,
      maxLife: 1,
      alpha: 1,
      rotation: rng() * Math.PI * 2,
      spin: 0,
    });
  }
  addSmokeAndSparks(state, kartByName(state, 'JUN'), rng, 12, '#ffb84d');

  const focus = pointAtDistance(6, 0);
  state.camera.x = focus.x;
  state.camera.y = focus.y;
  state.camera.zoom = 0.78;
  rankKarts(state.karts);
}

export function stageShot(state, shotName, seed = 1) {
  const rng = mulberry32(seed * 7919 + 17);
  if (shotName === 'cover') stageCover(state);
  else if (shotName === 'play') stagePlay(state, rng);
  else if (shotName === 'drift') stageDrift(state, rng);
  else if (shotName === 'finish') stageFinish(state, rng);
  else return false;
  return true;
}
