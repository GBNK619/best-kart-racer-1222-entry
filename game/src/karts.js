// karts.js — the eight racers: definitions, arcade physics, drifting,
// AI drivers, progress/lap tracking, ranking and soft collisions.
//
// Physics model: each kart has a heading and a velocity vector. Engine
// force pushes along the heading; velocity is split into forward and
// lateral parts each tick and the lateral part is damped by "grip".
// Drifting lowers grip and sharpens steering, so the kart slides while
// its nose points into the corner — and charges a boost while it does.

import {
  TRACK_LENGTH,
  TRACK_WIDTH,
  TOTAL_LAPS,
  angleDifference,
  clamp,
  closestTrackPoint,
  curvatureAt,
  pointAtDistance,
  wrapDistance,
} from './track.js';

export const KART_DEFS = [
  { name: 'YOU', color: '#ff6b4a', accent: '#ffd23f', helmet: '#fff3d6', isPlayer: true, skill: 1 },
  { name: 'MEI', color: '#17b8a6', accent: '#0b5e57', helmet: '#ffe9a8', skill: 0.985 },
  { name: 'KIKO', color: '#ffb84d', accent: '#8a4b12', helmet: '#20303c', skill: 0.965 },
  { name: 'RAVI', color: '#4da3ff', accent: '#173f6e', helmet: '#ffffff', skill: 0.975 },
  { name: 'SARI', color: '#ff8fab', accent: '#7c2440', helmet: '#fff3d6', skill: 0.955 },
  { name: 'JUN', color: '#7bd88a', accent: '#1e5c33', helmet: '#20303c', skill: 0.99 },
  { name: 'ANA', color: '#f6ead2', accent: '#c94f30', helmet: '#ff6b4a', skill: 0.945 },
  { name: 'THEO', color: '#3ec6c6', accent: '#14555a', helmet: '#ffb84d', skill: 0.97 },
];

// Grid order front-to-back. The player starts 5th, in the middle of the
// pack, so the first corners are busy in both directions.
const GRID_ORDER = [5, 1, 3, 7, 0, 2, 4, 6];

export function createKarts() {
  return KART_DEFS.map((def, index) => ({
    id: index,
    number: index + 1,
    name: def.name,
    color: def.color,
    accent: def.accent,
    helmet: def.helmet,
    isPlayer: Boolean(def.isPlayer),
    skill: def.skill,

    x: 0,
    y: 0,
    heading: 0,
    vx: 0,
    vy: 0,
    forwardSpeed: 0,
    steerVisual: 0,
    wheelSpin: 0,

    // Race progress. totalProgress is unwrapped arc distance from the
    // start line (negative on the grid); prevS is the wrapped version.
    totalProgress: 0,
    prevS: 0,
    lateral: 0,
    lap: 1,
    position: index + 1,
    finished: false,
    finishTime: 0,
    finishPlace: 0,
    offTrack: false,

    // Drift state.
    drifting: false,
    driftDirection: 0,
    driftCharge: 0,
    driftLevel: 0,

    // Item + effect state (timers in seconds, ticked in physics).
    item: null,
    itemUseTimer: 0,
    boostTimer: 0,
    boostPower: 1,
    shieldTimer: 0,
    magnetTimer: 0,
    spinTimer: 0,
    coinCount: 0,

    // AI personality.
    laneOffset: (index - 3.5) * 22,
    aiWobble: index * 1.37,
    aiDriftCooldown: 0,
  }));
}

export function placeOnGrid(karts) {
  GRID_ORDER.forEach((kartIndex, slot) => {
    const kart = karts[kartIndex];
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -64 : 64;
    const sOffset = -78 - row * 84;
    const point = pointAtDistance(sOffset, side);
    kart.x = point.x;
    kart.y = point.y;
    kart.heading = point.angle;
    kart.vx = 0;
    kart.vy = 0;
    kart.forwardSpeed = 0;
    kart.steerVisual = 0;
    kart.totalProgress = sOffset;
    kart.prevS = wrapDistance(sOffset);
    kart.lateral = side;
    kart.lap = 1;
    kart.finished = false;
    kart.finishTime = 0;
    kart.finishPlace = 0;
    kart.offTrack = false;
    kart.drifting = false;
    kart.driftDirection = 0;
    kart.driftCharge = 0;
    kart.driftLevel = 0;
    kart.item = null;
    kart.itemUseTimer = 0;
    kart.boostTimer = 0;
    kart.shieldTimer = 0;
    kart.magnetTimer = 0;
    kart.spinTimer = 0;
    kart.coinCount = 0;
  });
  rankKarts(karts);
}

const BASE_MAX_SPEED = 438;
const BOOST_MAX_SPEED = 622;
const OFFTRACK_MAX_SPEED = 218;
const REVERSE_MAX_SPEED = 150;

function driftLevelForCharge(charge) {
  if (charge >= 2.4) return 3;
  if (charge >= 1.5) return 2;
  if (charge >= 0.7) return 1;
  return 0;
}

// Advance one kart by dt under an input { throttle: -1..1, steer: -1..1,
// drift: bool }. Positive steer turns right (clockwise on screen).
export function updateKartPhysics(kart, input, dt) {
  // Effect timers.
  kart.boostTimer = Math.max(0, kart.boostTimer - dt);
  kart.shieldTimer = Math.max(0, kart.shieldTimer - dt);
  kart.magnetTimer = Math.max(0, kart.magnetTimer - dt);
  kart.spinTimer = Math.max(0, kart.spinTimer - dt);
  kart.aiDriftCooldown = Math.max(0, kart.aiDriftCooldown - dt);

  const cos = Math.cos(kart.heading);
  const sin = Math.sin(kart.heading);
  let forwardSpeed = kart.vx * cos + kart.vy * sin;
  const spinning = kart.spinTimer > 0;

  // --- Drift start / hold / release -------------------------------------
  const wantsDrift =
    input.drift && Math.abs(input.steer) > 0.2 && forwardSpeed > 205 && !spinning;
  if (wantsDrift && !kart.drifting) {
    kart.drifting = true;
    kart.driftDirection = Math.sign(input.steer);
    kart.driftCharge = 0;
    kart.driftLevel = 0;
  }
  if (kart.drifting) {
    const stillDrifting =
      input.drift && forwardSpeed > 150 && !spinning &&
      Math.sign(input.steer || kart.driftDirection) === kart.driftDirection;
    if (stillDrifting) {
      kart.driftCharge += dt * (0.72 + Math.abs(input.steer) * 0.45);
      kart.driftLevel = driftLevelForCharge(kart.driftCharge);
    } else {
      // Release: cash the charge in as a boost.
      if (kart.driftLevel > 0) {
        kart.boostTimer = Math.max(kart.boostTimer, 0.65 + kart.driftLevel * 0.5);
        kart.boostPower = 0.85 + kart.driftLevel * 0.22;
      }
      kart.drifting = false;
      kart.driftDirection = 0;
      kart.driftCharge = 0;
      kart.driftLevel = 0;
    }
  }

  // --- Steering ----------------------------------------------------------
  kart.steerVisual += (input.steer - kart.steerVisual) * Math.min(1, dt * 10);
  if (spinning) {
    kart.heading += dt * 10.5;
  } else {
    const speedFactor = clamp(Math.abs(forwardSpeed) / 210, 0, 1);
    const direction = forwardSpeed < -8 ? -1 : 1;
    let turnRate = 2.35 * speedFactor * direction;
    if (kart.drifting) turnRate *= 1.5;
    kart.heading += input.steer * turnRate * dt;
  }

  // --- Engine, brake, boost ---------------------------------------------
  const boosting = kart.boostTimer > 0;
  let maxSpeed = BASE_MAX_SPEED * (kart.isPlayer ? 1 : kart.skill);
  if (boosting) maxSpeed = BOOST_MAX_SPEED * (kart.isPlayer ? 1 : 0.96 + kart.skill * 0.04);
  if (kart.offTrack && !boosting) maxSpeed = Math.min(maxSpeed, OFFTRACK_MAX_SPEED);

  let engineForce = 0;
  if (!spinning) {
    if (input.throttle > 0) {
      const headroom = clamp(1 - forwardSpeed / (maxSpeed * 1.12), 0, 1);
      engineForce = 395 * input.throttle * (0.35 + headroom * 0.85);
    } else if (input.throttle < 0) {
      if (forwardSpeed > 24) engineForce = -560; // brake
      else if (forwardSpeed > -REVERSE_MAX_SPEED) engineForce = -265; // reverse
    }
  }
  if (boosting && !spinning) {
    engineForce += 520 * kart.boostPower;
  }
  kart.vx += Math.cos(kart.heading) * engineForce * dt;
  kart.vy += Math.sin(kart.heading) * engineForce * dt;

  // --- Grip: kill lateral slide, keep forward motion ---------------------
  const fCos = Math.cos(kart.heading);
  const fSin = Math.sin(kart.heading);
  forwardSpeed = kart.vx * fCos + kart.vy * fSin;
  let lateralSpeed = -kart.vx * fSin + kart.vy * fCos;
  const grip = kart.drifting ? 2.1 : 8.5;
  lateralSpeed *= Math.exp(-grip * dt);

  // Rolling drag, much heavier off the asphalt.
  const drag = kart.offTrack ? 1.15 : 0.16;
  forwardSpeed *= Math.exp(-drag * dt);
  if (spinning) forwardSpeed *= Math.exp(-2.4 * dt);
  if (forwardSpeed > maxSpeed) {
    forwardSpeed += (maxSpeed - forwardSpeed) * Math.min(1, dt * 2.2);
  }

  kart.vx = fCos * forwardSpeed - fSin * lateralSpeed;
  kart.vy = fSin * forwardSpeed + fCos * lateralSpeed;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.forwardSpeed = forwardSpeed;
  kart.wheelSpin += (forwardSpeed * dt) / 11;
}

// Unwrap the kart's centre-line distance into total race progress and
// detect lap crossings / finishing. Called once per tick after physics.
export function updateProgress(kart, raceTime, finishOrder) {
  const closest = closestTrackPoint(kart.x, kart.y);
  kart.lateral = closest.lateral;
  kart.offTrack = closest.distance > TRACK_WIDTH / 2;

  let delta = closest.s - kart.prevS;
  if (delta > TRACK_LENGTH / 2) delta -= TRACK_LENGTH;
  if (delta < -TRACK_LENGTH / 2) delta += TRACK_LENGTH;
  // A kart cannot legitimately gain more than ~40 units in one 60 Hz tick;
  // anything larger is a centre-line jump (deep infield cut) and is ignored
  // so progress can never teleport.
  delta = clamp(delta, -42, 42);
  kart.totalProgress += delta;
  kart.prevS = closest.s;

  kart.lap = clamp(Math.floor(kart.totalProgress / TRACK_LENGTH) + 1, 1, TOTAL_LAPS);

  if (!kart.finished && kart.totalProgress >= TOTAL_LAPS * TRACK_LENGTH) {
    kart.finished = true;
    kart.finishTime = raceTime;
    finishOrder.push(kart);
    kart.finishPlace = finishOrder.length;
  }
  return closest;
}

// Live race order: finishers first (by finish place), then by progress.
export function rankKarts(karts) {
  const sorted = [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishPlace - b.finishPlace;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
  sorted.forEach((kart, index) => {
    kart.position = index + 1;
  });
  return sorted;
}

// Soft circle collisions: overlapping karts push each other apart and
// trade a little velocity. No damage, no spinning out — just shoving.
export function resolveKartCollisions(karts) {
  const radius = 27;
  for (let i = 0; i < karts.length; i += 1) {
    for (let j = i + 1; j < karts.length; j += 1) {
      const a = karts[i];
      const b = karts[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distSq = dx * dx + dy * dy;
      const minDist = radius * 2;
      if (distSq === 0 || distSq >= minDist * minDist) continue;
      const dist = Math.sqrt(distSq);
      const push = (minDist - dist) / 2;
      const nx = dx / dist;
      const ny = dy / dist;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
      const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (relative < 0) {
        const impulse = -relative * 0.42;
        a.vx -= nx * impulse;
        a.vy -= ny * impulse;
        b.vx += nx * impulse;
        b.vy += ny * impulse;
      }
    }
  }
}

// AI driver: aim at a point up the road on a personal racing line, brake
// for curvature, drift through the sharpest corners, and rubber-band very
// gently so the pack stays a race instead of a parade.
export function updateAIInput(kart, karts, player, raceTime) {
  const lookahead = 150 + Math.abs(kart.forwardSpeed) * 0.55;
  let lane = kart.laneOffset + Math.sin(raceTime * 0.45 + kart.aiWobble) * 30;
  if (kart.offTrack) lane = 0;

  // Sidestep a kart directly ahead instead of rear-ending it forever.
  for (const other of karts) {
    if (other === kart) continue;
    const gap = other.totalProgress - kart.totalProgress;
    if (gap > 0 && gap < 95 && Math.abs(other.lateral - kart.lateral) < 46) {
      lane += other.lateral >= kart.lateral ? -78 : 78;
    }
  }
  lane = clamp(lane, -TRACK_WIDTH / 2 + 34, TRACK_WIDTH / 2 - 34);

  const target = pointAtDistance(kart.prevS + lookahead, lane);
  const desired = Math.atan2(target.y - kart.y, target.x - kart.x);
  const steer = clamp(angleDifference(kart.heading, desired) * 1.9, -1, 1);

  const bend = Math.max(
    curvatureAt(kart.prevS + 210),
    curvatureAt(kart.prevS + 430) * 0.85,
  );
  let targetSpeed = BASE_MAX_SPEED * kart.skill * clamp(1.06 - bend * 1.05, 0.5, 1);
  // Mild rubber-banding around the player.
  const gapToPlayer = player.totalProgress - kart.totalProgress;
  targetSpeed *= 1 + clamp(gapToPlayer / 6500, -0.045, 0.085);
  if (kart.boostTimer > 0) targetSpeed = BOOST_MAX_SPEED * 0.97;

  let throttle = 1;
  if (kart.forwardSpeed > targetSpeed + 34) throttle = -0.55;
  else if (kart.forwardSpeed > targetSpeed + 6) throttle = 0.15;

  // Drift the tight corners when skilled enough and off cooldown.
  let drift = false;
  if (
    bend > 0.34 &&
    kart.forwardSpeed > 255 &&
    Math.abs(steer) > 0.45 &&
    (kart.aiDriftCooldown <= 0 || kart.drifting)
  ) {
    drift = true;
    if (!kart.drifting) kart.aiDriftCooldown = 2.6;
  }
  if (kart.drifting && bend < 0.16) drift = false;

  return { throttle, steer, drift };
}
