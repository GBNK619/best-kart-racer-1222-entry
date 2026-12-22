// items.js — item pads, the four pickups, gold coins and soap slicks.
//
//   Chili Boost   — 2.3 s of flame-out speed.
//   Bubble Shield — 9 s bubble; eats one soap slick (or just looks safe).
//   Coin Magnet   — 7 s of vacuuming nearby gold coins; coins give a
//                   small shove of speed each.
//   Soap Slick    — dropped behind you; whoever touches it spins out,
//                   unless their shield eats it first.
//
// Pads respawn after 6 s. What you get is weighted by race position:
// leaders draw defence, the back of the pack draws comebacks.

import { COIN_SPOTS, ITEM_PAD_SPOTS, clamp } from './track.js';

export const ITEM_TYPES = {
  chili: {
    id: 'chili',
    name: 'CHILI BOOST',
    short: 'CHILI',
    color: '#e63b2e',
    accent: '#ffb84d',
  },
  shield: {
    id: 'shield',
    name: 'BUBBLE SHIELD',
    short: 'SHIELD',
    color: '#2ec4b6',
    accent: '#d9fff8',
  },
  magnet: {
    id: 'magnet',
    name: 'COIN MAGNET',
    short: 'MAGNET',
    color: '#ffb84d',
    accent: '#8a4b12',
  },
  soap: {
    id: 'soap',
    name: 'SOAP SLICK',
    short: 'SOAP',
    color: '#bfe9ff',
    accent: '#3d7ea6',
  },
};

const PAD_RESPAWN_SECONDS = 6;
const COIN_RESPAWN_SECONDS = 14;
const SLICK_LIFE_SECONDS = 14;

export function createItemState() {
  return {
    pads: ITEM_PAD_SPOTS.map((spot, index) => ({
      x: spot.x,
      y: spot.y,
      s: spot.s,
      lateral: spot.lateral,
      active: true,
      respawnTimer: 0,
      phase: index * 0.9,
    })),
    coins: COIN_SPOTS.map((spot) => ({
      x: spot.x,
      y: spot.y,
      homeX: spot.x,
      homeY: spot.y,
      vx: 0,
      vy: 0,
      active: true,
      respawnTimer: 0,
    })),
    slicks: [],
  };
}

export function resetItemState(state) {
  for (const pad of state.pads) {
    pad.active = true;
    pad.respawnTimer = 0;
  }
  for (const coin of state.coins) {
    coin.x = coin.homeX;
    coin.y = coin.homeY;
    coin.vx = 0;
    coin.vy = 0;
    coin.active = true;
    coin.respawnTimer = 0;
  }
  state.slicks.length = 0;
}

// Position-weighted draw. rng is injectable so screenshot staging and
// tests can be deterministic; live play passes Math.random.
export function grantRandomItem(kart, rng = Math.random) {
  let weights;
  if (kart.position <= 2) {
    weights = { chili: 1, shield: 4, magnet: 2, soap: 4 };
  } else if (kart.position >= 6) {
    weights = { chili: 6, shield: 2, magnet: 4, soap: 1 };
  } else {
    weights = { chili: 3, shield: 3, magnet: 3, soap: 3 };
  }
  const total = weights.chili + weights.shield + weights.magnet + weights.soap;
  let roll = rng() * total;
  for (const id of ['chili', 'shield', 'magnet', 'soap']) {
    roll -= weights[id];
    if (roll <= 0) {
      kart.item = id;
      // AI drivers fire after a human-ish pause; the player decides.
      kart.itemUseTimer = kart.isPlayer ? 0 : 0.8 + rng() * 2.8;
      return id;
    }
  }
  kart.item = 'chili';
  kart.itemUseTimer = kart.isPlayer ? 0 : 1.5;
  return 'chili';
}

// Fire whatever the kart is holding. Returns the item id used, or null.
export function useItem(kart, state, events) {
  if (!kart.item || kart.spinTimer > 0) return null;
  const id = kart.item;
  kart.item = null;

  if (id === 'chili') {
    kart.boostTimer = Math.max(kart.boostTimer, 2.3);
    kart.boostPower = 1.25;
  } else if (id === 'shield') {
    kart.shieldTimer = 9;
  } else if (id === 'magnet') {
    kart.magnetTimer = 7;
  } else if (id === 'soap') {
    const backX = kart.x - Math.cos(kart.heading) * 56;
    const backY = kart.y - Math.sin(kart.heading) * 56;
    state.slicks.push({
      x: backX,
      y: backY,
      radius: 34,
      life: SLICK_LIFE_SECONDS,
      age: 0,
      ownerId: kart.id,
    });
  }
  events.push({ type: 'use', kart, item: id });
  return id;
}

function collectCoin(kart, coin, events) {
  coin.active = false;
  coin.respawnTimer = COIN_RESPAWN_SECONDS;
  coin.x = coin.homeX;
  coin.y = coin.homeY;
  coin.vx = 0;
  coin.vy = 0;
  kart.coinCount += 1;
  // A coin is a small shove, not a boost — ten of them still matter.
  kart.vx += Math.cos(kart.heading) * 26;
  kart.vy += Math.sin(kart.heading) * 26;
  events.push({ type: 'coin', kart });
}

// One tick of pads, coins and slicks against every kart. Events are
// pushed for main.js to turn into sound and HUD messages.
export function updateItems(state, karts, dt, events) {
  // --- Item pads ---------------------------------------------------------
  for (const pad of state.pads) {
    if (!pad.active) {
      pad.respawnTimer -= dt;
      if (pad.respawnTimer <= 0) pad.active = true;
      continue;
    }
    for (const kart of karts) {
      if (kart.item || kart.finished) continue;
      const dx = kart.x - pad.x;
      const dy = kart.y - pad.y;
      if (dx * dx + dy * dy < 46 * 46) {
        pad.active = false;
        pad.respawnTimer = PAD_RESPAWN_SECONDS;
        const item = grantRandomItem(kart);
        events.push({ type: 'pickup', kart, item });
        break;
      }
    }
  }

  // --- Coins (with magnet pull) ------------------------------------------
  for (const coin of state.coins) {
    if (!coin.active) {
      coin.respawnTimer -= dt;
      if (coin.respawnTimer <= 0) coin.active = true;
      continue;
    }
    let pulled = false;
    for (const kart of karts) {
      const dx = kart.x - coin.x;
      const dy = kart.y - coin.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < 36 * 36) {
        collectCoin(kart, coin, events);
        pulled = false;
        break;
      }
      if (kart.magnetTimer > 0 && distSq < 250 * 250) {
        const dist = Math.sqrt(distSq) || 1;
        const pull = 1500 * (1 - dist / 280);
        coin.vx += (dx / dist) * pull * dt;
        coin.vy += (dy / dist) * pull * dt;
        pulled = true;
      }
    }
    if (coin.active) {
      if (pulled) {
        coin.x += coin.vx * dt;
        coin.y += coin.vy * dt;
      } else {
        // Drift home if a magnet dragged it but never collected it.
        coin.vx *= Math.exp(-3 * dt);
        coin.vy *= Math.exp(-3 * dt);
        coin.x += (coin.homeX - coin.x) * Math.min(1, dt * 1.6);
        coin.y += (coin.homeY - coin.y) * Math.min(1, dt * 1.6);
      }
    }
  }

  // --- Soap slicks ---------------------------------------------------------
  for (let i = state.slicks.length - 1; i >= 0; i -= 1) {
    const slick = state.slicks[i];
    slick.life -= dt;
    slick.age += dt;
    if (slick.life <= 0) {
      state.slicks.splice(i, 1);
      continue;
    }
    for (const kart of karts) {
      if (kart.id === slick.ownerId && slick.age < 1.6) continue;
      if (kart.spinTimer > 0) continue;
      const dx = kart.x - slick.x;
      const dy = kart.y - slick.y;
      if (dx * dx + dy * dy > (slick.radius + 20) * (slick.radius + 20)) continue;
      if (kart.shieldTimer > 0) {
        kart.shieldTimer = 0;
        events.push({ type: 'shield-block', kart });
      } else {
        kart.spinTimer = 1.15;
        kart.vx *= 0.32;
        kart.vy *= 0.32;
        kart.drifting = false;
        kart.driftCharge = 0;
        kart.driftLevel = 0;
        events.push({ type: 'spin', kart });
      }
      state.slicks.splice(i, 1);
      break;
    }
  }

  // --- AI item use ---------------------------------------------------------
  for (const kart of karts) {
    if (kart.isPlayer || !kart.item || kart.finished) continue;
    kart.itemUseTimer -= dt;
    if (kart.itemUseTimer <= 0) {
      useItem(kart, state, events);
    }
  }
}

// Remaining-effect summary for the HUD (longest active timer wins).
export function activeEffect(kart) {
  const effects = [
    { id: 'boost', label: 'BOOST', seconds: kart.boostTimer },
    { id: 'shield', label: 'SHIELD', seconds: kart.shieldTimer },
    { id: 'magnet', label: 'MAGNET', seconds: kart.magnetTimer },
  ];
  effects.sort((a, b) => b.seconds - a.seconds);
  return effects[0].seconds > 0.05 ? effects[0] : null;
}

export function clampItemTimer(value) {
  return clamp(value, 0, 99);
}
