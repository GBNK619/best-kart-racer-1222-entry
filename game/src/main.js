// main.js — Lantern Drift GP game loop and wiring.
// Fixed 60 Hz simulation, states title -> countdown -> race -> finish,
// keyboard + mouse input, smooth follow camera, particle effects, and
// the ?shot= staged-screenshot mode (one frame, then stop).

import { TOTAL_LAPS, pointAtDistance } from './track.js';
import {
  createKarts,
  placeOnGrid,
  rankKarts,
  resolveKartCollisions,
  updateAIInput,
  updateKartPhysics,
  updateProgress,
} from './karts.js';
import { ITEM_TYPES, createItemState, resetItemState, updateItems, useItem } from './items.js';
import { VIEW_HEIGHT, VIEW_WIDTH, drawGame } from './render.js';
import { createAudioEngine } from './audio.js';
import { isShotName, stageShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const audio = createAudioEngine();

const state = {
  mode: 'title', // title | countdown | race | finish
  time: 0,
  raceTime: 0,
  countdown: 0,
  lastCountdownSecond: 4,
  paused: false,
  muted: false,
  karts: createKarts(),
  player: null,
  items: createItemState(),
  particles: [],
  finishOrder: [],
  camera: { x: 0, y: 0, zoom: 0.66 },
  message: '',
  messageTimer: 0,
  shotBanner: null,
  finishedAt: -10,
  lastCoinSoundAt: -10,
};
state.player = state.karts[0];

// ---------------------------------------------------------------------------
// Race setup
// ---------------------------------------------------------------------------

function snapCameraToPlayer(zoom) {
  state.camera.x = state.player.x;
  state.camera.y = state.player.y;
  state.camera.zoom = zoom;
}

function resetRace() {
  placeOnGrid(state.karts);
  resetItemState(state.items);
  state.particles.length = 0;
  state.finishOrder.length = 0;
  state.raceTime = 0;
  state.message = '';
  state.messageTimer = 0;
  state.shotBanner = null;
  state.paused = false;
  rankKarts(state.karts);
}

function showTitle() {
  resetRace();
  state.mode = 'title';
  const focus = pointAtDistance(30, 0);
  state.camera.x = focus.x;
  state.camera.y = focus.y;
  state.camera.zoom = 0.66;
}

function startRace() {
  audio.start();
  resetRace();
  state.mode = 'countdown';
  state.countdown = 3;
  state.lastCountdownSecond = 3;
  snapCameraToPlayer(0.92);
  audio.beep(false);
}

function showMessage(text, seconds = 1.6) {
  state.message = text;
  state.messageTimer = seconds;
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

const DRIFT_SPARK_COLORS = ['#7fb7c9', '#17b8a6', '#ffb84d', '#ff6b4a'];
const CONFETTI_COLORS = ['#ff6b4a', '#ffb84d', '#17b8a6', '#ffd23f', '#ff8fab', '#f6ead2'];

function spawnParticle(particle) {
  if (state.particles.length > 720) state.particles.splice(0, 40);
  state.particles.push(particle);
}

function spawnKartParticles(kart, dt) {
  const cos = Math.cos(kart.heading);
  const sin = Math.sin(kart.heading);
  if (kart.drifting && Math.abs(kart.forwardSpeed) > 140) {
    for (const side of [-1, 1]) {
      const wheelX = kart.x - cos * 18 - sin * side * 18;
      const wheelY = kart.y - sin * 18 + cos * side * 18;
      spawnParticle({
        kind: 'smoke',
        x: wheelX,
        y: wheelY,
        vx: -kart.vx * 0.12 + (Math.random() - 0.5) * 40,
        vy: -kart.vy * 0.12 + (Math.random() - 0.5) * 40,
        size: 8 + Math.random() * 7,
        life: 0.55,
        maxLife: 0.55,
        alpha: 0.5,
        rotation: 0,
        spin: 0,
      });
      if (kart.driftLevel > 0 && Math.random() < 0.75) {
        spawnParticle({
          kind: 'spark',
          x: wheelX,
          y: wheelY,
          vx: -cos * (90 + Math.random() * 130) + (Math.random() - 0.5) * 90,
          vy: -sin * (90 + Math.random() * 130) + (Math.random() - 0.5) * 90,
          size: 3 + Math.random() * 3,
          color: DRIFT_SPARK_COLORS[kart.driftLevel],
          life: 0.34,
          maxLife: 0.34,
          alpha: 1,
          rotation: 0,
          spin: 0,
        });
      }
    }
  }
  if (kart.boostTimer > 0) {
    spawnParticle({
      kind: 'flame',
      x: kart.x - cos * 34 + (Math.random() - 0.5) * 12,
      y: kart.y - sin * 34 + (Math.random() - 0.5) * 12,
      vx: -cos * 160,
      vy: -sin * 160,
      size: 10 + Math.random() * 7,
      color: Math.random() < 0.5 ? '#ff6b4a' : '#ffd23f',
      life: 0.3,
      maxLife: 0.3,
      alpha: 0.85,
      rotation: 0,
      spin: 0,
    });
  }
  void dt;
}

function spawnConfetti(x, y, count) {
  for (let i = 0; i < count; i += 1) {
    spawnParticle({
      kind: 'confetti',
      x: x + (Math.random() - 0.5) * 520,
      y: y + (Math.random() - 0.5) * 340,
      vx: (Math.random() - 0.5) * 130,
      vy: -40 - Math.random() * 90,
      size: 5 + Math.random() * 5,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      life: 1.6 + Math.random() * 1.2,
      maxLife: 2.8,
      alpha: 1,
      rotation: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 9,
    });
  }
}

function updateParticles(dt) {
  for (let i = state.particles.length - 1; i >= 0; i -= 1) {
    const particle = state.particles[i];
    particle.life -= dt;
    if (particle.life <= 0) {
      state.particles.splice(i, 1);
      continue;
    }
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    if (particle.kind === 'confetti') {
      particle.vy += 150 * dt;
      particle.vx *= Math.exp(-0.8 * dt);
      particle.rotation += particle.spin * dt;
    } else {
      particle.vx *= Math.exp(-2.6 * dt);
      particle.vy *= Math.exp(-2.6 * dt);
    }
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const keysDown = new Set();

function playerInput() {
  const up = keysDown.has('ArrowUp') || keysDown.has('KeyW');
  const down = keysDown.has('ArrowDown') || keysDown.has('KeyS');
  const left = keysDown.has('ArrowLeft') || keysDown.has('KeyA');
  const right = keysDown.has('ArrowRight') || keysDown.has('KeyD');
  return {
    throttle: up ? 1 : down ? -1 : 0,
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    drift: keysDown.has('ShiftLeft') || keysDown.has('ShiftRight'),
  };
}

function tryUsePlayerItem() {
  if (state.mode !== 'race' || state.paused) return;
  const events = [];
  useItem(state.player, state.items, events);
  handleItemEvents(events);
}

window.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
    event.preventDefault();
  }
  keysDown.add(event.code);
  audio.start();
  if (event.repeat) return;

  if (event.code === 'Enter') {
    if (state.mode === 'title' || state.mode === 'finish') startRace();
  } else if (event.code === 'Space' || event.code === 'KeyE') {
    tryUsePlayerItem();
  } else if (event.code === 'KeyP') {
    if (state.mode === 'race' || state.mode === 'countdown') {
      state.paused = !state.paused;
    }
  } else if (event.code === 'KeyM') {
    state.muted = audio.toggleMute();
  }
});

window.addEventListener('keyup', (event) => {
  keysDown.delete(event.code);
});
window.addEventListener('blur', () => keysDown.clear());

canvas.addEventListener('pointerdown', (event) => {
  audio.start();
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
  const y = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;

  if (state.mode === 'title') {
    startRace();
    return;
  }
  if (state.mode === 'finish') {
    if (state.time - state.finishedAt > 1) startRace();
    return;
  }
  // Item slot (bottom-left panel) is clickable during the race.
  if (x >= 18 && x <= 214 && y >= VIEW_HEIGHT - 148 && y <= VIEW_HEIGHT - 18) {
    tryUsePlayerItem();
  }
});

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

function handleItemEvents(events) {
  for (const event of events) {
    const isPlayer = event.kart === state.player;
    if (event.type === 'pickup' && isPlayer) {
      showMessage(ITEM_TYPES[event.item].name, 1.4);
      audio.pickup();
    } else if (event.type === 'use' && isPlayer) {
      if (event.item === 'chili') audio.boost();
      else if (event.item === 'shield') audio.shield();
      else if (event.item === 'magnet') audio.magnet();
      else if (event.item === 'soap') audio.soap();
    } else if (event.type === 'coin' && isPlayer) {
      if (state.time - state.lastCoinSoundAt > 0.09) {
        audio.coin();
        state.lastCoinSoundAt = state.time;
      }
    } else if (event.type === 'spin' && isPlayer) {
      showMessage('SOAP! YOU SPUN OUT', 1.6);
      audio.spin();
    } else if (event.type === 'shield-block' && isPlayer) {
      showMessage('SHIELD SAVED YOU', 1.4);
      audio.shieldBlock();
    }
  }
}

function updateWorld(dt) {
  const playerWasDrifting = state.player.drifting;
  const playerLapBefore = state.player.lap;
  const playerFinishedBefore = state.player.finished;

  for (const kart of state.karts) {
    let input;
    if (kart.isPlayer && state.mode === 'race') {
      input = playerInput();
    } else {
      // AI karts always drive themselves; after the player finishes, an
      // autopilot keeps their kart rolling behind the podium screen.
      input = updateAIInput(kart, state.karts, state.player, state.raceTime);
    }
    updateKartPhysics(kart, input, dt);
    spawnKartParticles(kart, dt);
  }

  resolveKartCollisions(state.karts);

  for (const kart of state.karts) {
    updateProgress(kart, state.raceTime, state.finishOrder);
  }
  rankKarts(state.karts);

  const events = [];
  updateItems(state.items, state.karts, dt, events);
  handleItemEvents(events);
  rankKarts(state.karts);

  // Drift-release boost feedback for the player.
  if (playerWasDrifting && !state.player.drifting && state.player.boostTimer > 0.2) {
    audio.boost();
  }

  // Lap announcements.
  if (state.mode === 'race' && state.player.lap > playerLapBefore) {
    if (state.player.lap >= TOTAL_LAPS) showMessage('FINAL LAP!', 1.8);
    else showMessage(`LAP ${state.player.lap}`, 1.5);
    audio.lap();
  }

  // Player crossed the line: podium screen, world keeps rolling.
  if (state.mode === 'race' && !playerFinishedBefore && state.player.finished) {
    state.mode = 'finish';
    state.finishedAt = state.time;
    audio.finish();
    spawnConfetti(state.player.x, state.player.y, 130);
  }
  if (state.mode === 'finish' && Math.random() < dt * 2.2) {
    spawnConfetti(state.player.x, state.player.y, 14);
  }
}

function updateCamera(dt) {
  let targetX;
  let targetY;
  let targetZoom;
  if (state.mode === 'title') {
    const focus = pointAtDistance(30, 0);
    targetX = focus.x;
    targetY = focus.y;
    targetZoom = 0.66;
  } else {
    // Follow with velocity lookahead so corners arrive on screen early.
    targetX = state.player.x + state.player.vx * 0.34;
    targetY = state.player.y + state.player.vy * 0.34;
    targetZoom = state.mode === 'finish' ? 0.84 : 0.92;
  }
  const blend = 1 - Math.exp(-4.6 * dt);
  state.camera.x += (targetX - state.camera.x) * blend;
  state.camera.y += (targetY - state.camera.y) * blend;
  state.camera.zoom += (targetZoom - state.camera.zoom) * (1 - Math.exp(-2.4 * dt));
}

function update(dt) {
  if (state.paused) return;
  state.time += dt;
  state.messageTimer = Math.max(0, state.messageTimer - dt);

  if (state.mode === 'countdown') {
    state.countdown -= dt;
    const second = Math.ceil(state.countdown);
    if (second !== state.lastCountdownSecond && second >= 1) {
      state.lastCountdownSecond = second;
      audio.beep(false);
    }
    if (state.countdown <= 0) {
      state.countdown = 0;
      state.mode = 'race';
      showMessage('GO!', 0.9);
      audio.beep(true);
    }
  } else if (state.mode === 'race' || state.mode === 'finish') {
    state.raceTime += dt;
    updateWorld(dt);
  }

  updateParticles(dt);
  updateCamera(dt);

  const racing = state.mode === 'race' || state.mode === 'countdown' || state.mode === 'finish';
  audio.setEngine(
    Math.abs(state.player.forwardSpeed) / 560,
    state.player.drifting,
    racing && !state.paused,
  );
}

// ---------------------------------------------------------------------------
// Boot: staged screenshot mode, or the live game.
// ---------------------------------------------------------------------------

const params = new URLSearchParams(window.location.search);
const shotName = params.get('shot');
const seed = Number.parseInt(params.get('seed') || '1', 10) || 1;

if (shotName && isShotName(shotName)) {
  stageShot(state, shotName, seed);
  drawGame(ctx, state);
  // One more frame after fonts settle, then stop for the screenshot.
  requestAnimationFrame(() => {
    drawGame(ctx, state);
    window.__shotReady = true;
  });
} else {
  showTitle();
  const STEP = 1 / 60;
  let accumulator = 0;
  let lastTimestamp = performance.now();
  const frame = (timestamp) => {
    const elapsed = Math.min(0.1, (timestamp - lastTimestamp) / 1000);
    lastTimestamp = timestamp;
    accumulator += elapsed;
    while (accumulator >= STEP) {
      update(STEP);
      accumulator -= STEP;
    }
    drawGame(ctx, state);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Exposed for automated validation (state inspection only).
window.__LANTERN_DRIFT__ = { state, startRace, showTitle };
