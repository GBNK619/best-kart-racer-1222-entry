// render.js — all drawing for Lantern Drift GP. Flat colours only: deep
// navy night, teal shadows, warm amber lantern light, coral kerbs. No
// gradients, no glass panels — solid HUD blocks with big legible type.
//
// World rendering happens under a camera transform (translate + zoom);
// HUD rendering happens in raw 1280x720 canvas space afterwards.

import {
  LANTERN_GATES,
  START_LINE,
  TRACK_BOUNDS,
  TRACK_SAMPLES,
  TRACK_WIDTH,
  TOTAL_LAPS,
  clamp,
  closestTrackPoint,
  pointAtDistance,
} from './track.js';
import { ITEM_TYPES, activeEffect } from './items.js';

export const VIEW_WIDTH = 1280;
export const VIEW_HEIGHT = 720;

const COLORS = {
  night: '#0e2233',
  ground: '#12303a',
  groundDark: '#0d2831',
  asphalt: '#2b3a44',
  asphaltEdge: '#f3e5c3',
  kerb: '#d94f3d',
  amber: '#ffb84d',
  amberDeep: '#e8a33d',
  cream: '#f6ead2',
  teal: '#17b8a6',
  coral: '#ff6b4a',
  panel: '#10202b',
  panelBorder: '#e8a33d',
  muted: '#9fc4bb',
};

const FONT = '"Trebuchet MS", "Segoe UI", Arial, sans-serif';

// ---------------------------------------------------------------------------
// Deterministic decoration scatter: market stalls, trees and lantern poles
// everywhere except on (or right beside) the road. Seeded hash so the
// festival looks identical on every load and in every screenshot.
// ---------------------------------------------------------------------------

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

const DECORATIONS = (() => {
  const rng = seededRandom(20261222);
  const items = [];
  const { minX, minY, maxX, maxY } = TRACK_BOUNDS;
  let attempts = 0;
  while (items.length < 210 && attempts < 2600) {
    attempts += 1;
    const x = minX - 260 + rng() * (maxX - minX + 520);
    const y = minY - 260 + rng() * (maxY - minY + 520);
    if (closestTrackPoint(x, y).distance < TRACK_WIDTH / 2 + 78) continue;
    const roll = rng();
    const type = roll < 0.42 ? 'tree' : roll < 0.72 ? 'stall' : 'pole';
    items.push({
      type,
      x,
      y,
      size: 0.8 + rng() * 0.65,
      angle: rng() * Math.PI * 2,
      hue: rng(),
      phase: rng() * Math.PI * 2,
    });
  }
  return items;
})();

const STALL_ROOFS = ['#d94f3d', '#e8a33d', '#17b8a6', '#ff8fab', '#f3e5c3'];

// ---------------------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------------------

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glowDot(ctx, x, y, radius, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  circle(ctx, x, y, radius * 2.6, color);
  ctx.globalAlpha = alpha * 1.9;
  circle(ctx, x, y, radius * 1.5, color);
  ctx.restore();
  circle(ctx, x, y, radius, color);
}

export function formatRaceTime(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe * 100) % 100);
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function ordinal(place) {
  if (place === 1) return '1st';
  if (place === 2) return '2nd';
  if (place === 3) return '3rd';
  return `${place}th`;
}

// ---------------------------------------------------------------------------
// World: ground, decorations, road
// ---------------------------------------------------------------------------

function drawGround(ctx, camera) {
  ctx.fillStyle = COLORS.ground;
  const halfW = VIEW_WIDTH / 2 / camera.zoom + 80;
  const halfH = VIEW_HEIGHT / 2 / camera.zoom + 80;
  ctx.fillRect(camera.x - halfW, camera.y - halfH, halfW * 2, halfH * 2);

  // Mown festival-lawn stripes, aligned to a fixed world grid so they do
  // not swim as the camera moves.
  ctx.fillStyle = COLORS.groundDark;
  const stripe = 190;
  const startX = Math.floor((camera.x - halfW) / stripe) * stripe;
  for (let x = startX; x < camera.x + halfW; x += stripe * 2) {
    ctx.fillRect(x, camera.y - halfH, stripe, halfH * 2);
  }
}

function drawTree(ctx, item, time) {
  const s = item.size;
  circle(ctx, item.x + 7 * s, item.y + 9 * s, 30 * s, 'rgba(0,0,0,0.28)');
  circle(ctx, item.x, item.y, 31 * s, '#14524a');
  circle(ctx, item.x - 13 * s, item.y - 9 * s, 20 * s, '#1a6a5c');
  circle(ctx, item.x + 14 * s, item.y - 6 * s, 18 * s, '#1a6a5c');
  circle(ctx, item.x, item.y - 14 * s, 16 * s, '#22806e');
  // Paper lanterns hanging in the branches.
  for (let i = 0; i < 3; i += 1) {
    const angle = item.phase + i * 2.15;
    const lx = item.x + Math.cos(angle) * 21 * s;
    const ly = item.y + Math.sin(angle) * 21 * s;
    const flicker = 0.82 + Math.sin(time * 3 + item.phase + i) * 0.18;
    glowDot(ctx, lx, ly, 4.6 * s, i % 2 ? COLORS.amber : COLORS.coral, 0.16 * flicker);
  }
}

function drawStall(ctx, item, time) {
  const s = item.size;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.angle);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-34 * s + 6, -24 * s + 8, 68 * s, 48 * s);
  // Counter and crates.
  ctx.fillStyle = '#6b4632';
  ctx.fillRect(-34 * s, -24 * s, 68 * s, 48 * s);
  ctx.fillStyle = '#8a5f42';
  ctx.fillRect(-30 * s, 8 * s, 60 * s, 12 * s);
  // Striped canopy roof.
  const roof = STALL_ROOFS[Math.floor(item.hue * STALL_ROOFS.length)];
  for (let i = 0; i < 6; i += 1) {
    ctx.fillStyle = i % 2 ? COLORS.cream : roof;
    ctx.fillRect((-36 + i * 12) * s, -30 * s, 12 * s, 40 * s);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(-36 * s, -30 * s, 72 * s, 40 * s);
  ctx.restore();
  const flicker = 0.85 + Math.sin(time * 2.6 + item.phase) * 0.15;
  glowDot(ctx, item.x, item.y + 30 * s, 5 * s, COLORS.amber, 0.18 * flicker);
}

function drawLanternPole(ctx, item, time) {
  const s = item.size;
  circle(ctx, item.x + 5, item.y + 7, 13 * s, 'rgba(0,0,0,0.3)');
  circle(ctx, item.x, item.y, 7 * s, '#3a2c22');
  circle(ctx, item.x, item.y, 4 * s, '#6b4632');
  const flicker = 0.8 + Math.sin(time * 3.4 + item.phase) * 0.2;
  glowDot(ctx, item.x, item.y, 9 * s, COLORS.amber, 0.22 * flicker);
  circle(ctx, item.x, item.y, 5.5 * s, '#ffe1a8');
}

function drawDecorations(ctx, camera, time) {
  const halfW = VIEW_WIDTH / 2 / camera.zoom + 140;
  const halfH = VIEW_HEIGHT / 2 / camera.zoom + 140;
  for (const item of DECORATIONS) {
    if (Math.abs(item.x - camera.x) > halfW || Math.abs(item.y - camera.y) > halfH) continue;
    if (item.type === 'tree') drawTree(ctx, item, time);
    else if (item.type === 'stall') drawStall(ctx, item, time);
    else drawLanternPole(ctx, item, time);
  }
}

function traceCentreLine(ctx, lateralOffset) {
  ctx.beginPath();
  for (let i = 0; i < TRACK_SAMPLES.length; i += 3) {
    const sample = TRACK_SAMPLES[i];
    const x = sample.x + sample.nx * lateralOffset;
    const y = sample.y + sample.ny * lateralOffset;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawRoad(ctx) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Pale apron, then coral/cream kerb dashes, then asphalt on top. Each
  // layer is the same centre line stroked a little narrower.
  traceCentreLine(ctx, 0);
  ctx.strokeStyle = '#8a6a48';
  ctx.lineWidth = TRACK_WIDTH + 44;
  ctx.stroke();

  traceCentreLine(ctx, 0);
  ctx.strokeStyle = COLORS.kerb;
  ctx.lineWidth = TRACK_WIDTH + 26;
  ctx.stroke();

  traceCentreLine(ctx, 0);
  ctx.strokeStyle = COLORS.asphaltEdge;
  ctx.lineWidth = TRACK_WIDTH + 26;
  ctx.setLineDash([54, 54]);
  ctx.stroke();
  ctx.setLineDash([]);

  traceCentreLine(ctx, 0);
  ctx.strokeStyle = COLORS.asphalt;
  ctx.lineWidth = TRACK_WIDTH;
  ctx.stroke();

  // Edge lines.
  for (const side of [-1, 1]) {
    traceCentreLine(ctx, side * (TRACK_WIDTH / 2 - 11));
    ctx.strokeStyle = 'rgba(246,234,210,0.85)';
    ctx.lineWidth = 6;
    ctx.stroke();
  }

  // Centre dashes.
  traceCentreLine(ctx, 0);
  ctx.strokeStyle = 'rgba(255,184,77,0.5)';
  ctx.lineWidth = 7;
  ctx.setLineDash([42, 58]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawStartLine(ctx) {
  const point = START_LINE;
  ctx.save();
  ctx.translate(point.centerX, point.centerY);
  ctx.rotate(point.angle);
  const cols = 9;
  const rows = 3;
  const cellW = 17;
  const cellH = TRACK_WIDTH / cols;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      ctx.fillStyle = (row + col) % 2 ? '#10181f' : COLORS.cream;
      ctx.fillRect(-cellW * 1.5 + row * cellW, -TRACK_WIDTH / 2 + col * cellH, cellW, cellH + 1);
    }
  }
  ctx.restore();
}

// A string of paper lanterns on posts across the road.
function drawLanternGates(ctx, time) {
  for (const gate of LANTERN_GATES) {
    const left = pointAtDistance(gate.s, TRACK_WIDTH / 2 + 34);
    const right = pointAtDistance(gate.s, -TRACK_WIDTH / 2 - 34);
    ctx.strokeStyle = 'rgba(20,32,40,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.quadraticCurveTo(
      (left.x + right.x) / 2,
      (left.y + right.y) / 2 + 16,
      right.x,
      right.y,
    );
    ctx.stroke();

    for (const post of [left, right]) {
      circle(ctx, post.x + 4, post.y + 6, 11, 'rgba(0,0,0,0.3)');
      circle(ctx, post.x, post.y, 8, '#3a2c22');
      glowDot(ctx, post.x, post.y, 7, COLORS.amber, 0.2);
    }

    const lanternCount = 9;
    for (let i = 1; i < lanternCount; i += 1) {
      const t = i / lanternCount;
      // Quadratic bezier point matching the string above.
      const midX = (left.x + right.x) / 2;
      const midY = (left.y + right.y) / 2 + 16;
      const x = (1 - t) * (1 - t) * left.x + 2 * (1 - t) * t * midX + t * t * right.x;
      const y = (1 - t) * (1 - t) * left.y + 2 * (1 - t) * t * midY + t * t * right.y;
      const flicker = 0.82 + Math.sin(time * 3.2 + gate.index * 1.7 + i * 0.9) * 0.18;
      const color = i % 3 === 0 ? COLORS.coral : i % 3 === 1 ? COLORS.amber : COLORS.teal;
      glowDot(ctx, x, y + 7, 7.5, color, 0.2 * flicker);
      ctx.fillStyle = 'rgba(20,32,40,0.85)';
      ctx.fillRect(x - 1.5, y, 3, 7);
    }
  }
}

// ---------------------------------------------------------------------------
// World: pickups, slicks, particles, karts
// ---------------------------------------------------------------------------

function drawItemPad(ctx, pad, time) {
  const pulse = 1 + Math.sin(time * 4 + pad.phase) * 0.07;
  ctx.save();
  ctx.translate(pad.x, pad.y);
  if (pad.active) {
    glowDot(ctx, 0, 0, 20 * pulse, COLORS.amber, 0.16);
    ctx.rotate(Math.PI / 4 + Math.sin(time * 2 + pad.phase) * 0.12);
    roundedRect(ctx, -21 * pulse, -21 * pulse, 42 * pulse, 42 * pulse, 9);
    ctx.fillStyle = COLORS.amber;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#8a4b12';
    ctx.stroke();
    ctx.rotate(-Math.PI / 4 - Math.sin(time * 2 + pad.phase) * 0.12);
    ctx.fillStyle = '#5c2e08';
    ctx.font = `900 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 2);
  } else {
    ctx.rotate(Math.PI / 4);
    roundedRect(ctx, -19, -19, 38, 38, 8);
    ctx.fillStyle = 'rgba(246,234,210,0.16)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(246,234,210,0.3)';
    ctx.stroke();
  }
  ctx.restore();
}

function drawCoin(ctx, coin, time) {
  if (!coin.active) return;
  const bob = Math.sin(time * 5 + coin.homeX * 0.02) * 2;
  glowDot(ctx, coin.x, coin.y + bob, 9, '#ffd23f', 0.14);
  circle(ctx, coin.x, coin.y + bob, 11, '#ffd23f');
  ctx.beginPath();
  ctx.arc(coin.x, coin.y + bob, 7, 0, Math.PI * 2);
  ctx.strokeStyle = '#b8860b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#8a5a08';
  ctx.font = `900 11px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('G', coin.x, coin.y + bob + 1);
}

function drawSlick(ctx, slick, time) {
  const fade = clamp(slick.life / 2.5, 0, 1);
  ctx.save();
  ctx.globalAlpha = 0.9 * fade;
  // Overlapping pale blobs read as spilled soap from above.
  circle(ctx, slick.x, slick.y, slick.radius, '#cfeeff');
  circle(ctx, slick.x - 18, slick.y + 8, 20, '#e6f7ff');
  circle(ctx, slick.x + 17, slick.y - 7, 21, '#bfe9ff');
  circle(ctx, slick.x + 4, slick.y + 15, 16, '#e6f7ff');
  ctx.strokeStyle = '#7fc4e8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(slick.x, slick.y, slick.radius, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 5; i += 1) {
    const angle = i * 1.7 + time * 0.7;
    const bx = slick.x + Math.cos(angle) * 17;
    const by = slick.y + Math.sin(angle) * 13;
    ctx.beginPath();
    ctx.arc(bx, by, 4.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(ctx, particles) {
  for (const particle of particles) {
    const lifeRatio = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.save();
    ctx.globalAlpha = lifeRatio * (particle.alpha ?? 1);
    if (particle.kind === 'smoke') {
      circle(ctx, particle.x, particle.y, particle.size * (1.6 - lifeRatio * 0.6), '#cfd8dc');
    } else if (particle.kind === 'spark') {
      circle(ctx, particle.x, particle.y, particle.size, particle.color || COLORS.amber);
    } else if (particle.kind === 'confetti') {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rotation || 0);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.size, -particle.size * 0.45, particle.size * 2, particle.size * 0.9);
    } else if (particle.kind === 'flame') {
      circle(ctx, particle.x, particle.y, particle.size * lifeRatio, particle.color || COLORS.coral);
    }
    ctx.restore();
  }
}

// One kart, drawn nose-up in local space (forward = +x after rotation).
export function drawKart(ctx, kart, time) {
  ctx.save();
  ctx.translate(kart.x, kart.y);

  // Ground shadow stays unrotated-ish and soft-edged by layering.
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.beginPath();
  ctx.ellipse(5, 8, 34, 22, kart.heading, 0, Math.PI * 2);
  ctx.fillStyle = '#04121a';
  ctx.fill();
  ctx.restore();

  ctx.rotate(kart.heading);

  // Boost flames behind the exhausts.
  if (kart.boostTimer > 0) {
    const flicker = 0.8 + Math.sin(time * 42 + kart.id * 3) * 0.3;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-27, side * 8);
      ctx.lineTo(-27 - 34 * flicker, side * 5);
      ctx.lineTo(-27, side * 2);
      ctx.closePath();
      ctx.fillStyle = COLORS.coral;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-27, side * 7);
      ctx.lineTo(-27 - 20 * flicker, side * 4.5);
      ctx.lineTo(-27, side * 2.5);
      ctx.closePath();
      ctx.fillStyle = '#ffd23f';
      ctx.fill();
    }
  }

  // Wheels (front pair steers visually).
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    roundedRect(ctx, -9, -5.5, 18, 11, 4);
    ctx.fillStyle = '#141c22';
    ctx.fill();
    roundedRect(ctx, -5, -3, 10, 6, 3);
    ctx.fillStyle = '#3d4c57';
    ctx.fill();
    ctx.restore();
  };
  const steerAngle = kart.steerVisual * 0.42;
  wheel(17, -19, steerAngle);
  wheel(17, 19, steerAngle);
  wheel(-17, -20, 0);
  wheel(-17, 20, 0);

  // Rear spoiler.
  roundedRect(ctx, -31, -21, 9, 42, 3);
  ctx.fillStyle = kart.accent;
  ctx.fill();
  ctx.fillRect(-24, -14, 6, 5);
  ctx.fillRect(-24, 9, 6, 5);

  // Body: tapered nose, wide side pods.
  ctx.beginPath();
  ctx.moveTo(31, 0);
  ctx.quadraticCurveTo(30, -11, 16, -14);
  ctx.lineTo(-6, -19);
  ctx.quadraticCurveTo(-24, -20, -26, -12);
  ctx.lineTo(-26, 12);
  ctx.quadraticCurveTo(-24, 20, -6, 19);
  ctx.lineTo(16, 14);
  ctx.quadraticCurveTo(30, 11, 31, 0);
  ctx.closePath();
  ctx.fillStyle = kart.color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(10,20,28,0.55)';
  ctx.stroke();

  // Nose stripe and side pods.
  ctx.beginPath();
  ctx.moveTo(31, 0);
  ctx.lineTo(12, -6);
  ctx.lineTo(12, 6);
  ctx.closePath();
  ctx.fillStyle = kart.accent;
  ctx.fill();
  roundedRect(ctx, -16, -20, 22, 7, 3);
  ctx.fillStyle = kart.accent;
  ctx.fill();
  roundedRect(ctx, -16, 13, 22, 7, 3);
  ctx.fill();

  // Cockpit and driver.
  ctx.beginPath();
  ctx.ellipse(-4, 0, 14, 10.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20303c';
  ctx.fill();
  // Shoulders.
  ctx.beginPath();
  ctx.ellipse(-8, 0, 8, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = kart.accent;
  ctx.fill();
  // Helmet with centre stripe and visor hint.
  circle(ctx, -3, 0, 8.6, kart.helmet);
  ctx.save();
  ctx.beginPath();
  ctx.arc(-3, 0, 8.6, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = kart.color;
  ctx.fillRect(-12, -2.6, 18, 5.2);
  ctx.fillStyle = 'rgba(16,32,43,0.85)';
  ctx.fillRect(2.5, -5.5, 4.5, 11);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(-3, 0, 8.6, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(10,20,28,0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Number roundel on the nose.
  circle(ctx, 19, 0, 7.5, COLORS.cream);
  ctx.fillStyle = '#20303c';
  ctx.font = `900 11px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.number), 19, 1);

  ctx.restore();

  // Magnet ring (world-aligned, rotating dashes).
  if (kart.magnetTimer > 0) {
    ctx.save();
    ctx.translate(kart.x, kart.y);
    ctx.rotate(time * 2.4);
    ctx.beginPath();
    ctx.arc(0, 0, 52, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,210,63,0.85)';
    ctx.lineWidth = 4;
    ctx.setLineDash([16, 13]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Bubble shield.
  if (kart.shieldTimer > 0) {
    const pulse = 1 + Math.sin(time * 5 + kart.id) * 0.03;
    ctx.save();
    ctx.globalAlpha = 0.3;
    circle(ctx, kart.x, kart.y, 44 * pulse, '#2ec4b6');
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(kart.x, kart.y, 44 * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = '#a7f3ea';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(kart.x - 14, kart.y - 16, 11, Math.PI * 0.7, Math.PI * 1.45);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // Spin stars.
  if (kart.spinTimer > 0) {
    for (let i = 0; i < 3; i += 1) {
      const angle = time * 7 + i * (Math.PI * 2 / 3);
      const sx = kart.x + Math.cos(angle) * 26;
      const sy = kart.y - 20 + Math.sin(angle) * 8;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(angle);
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      for (let point = 0; point < 5; point += 1) {
        const outer = (point / 5) * Math.PI * 2;
        const inner = outer + Math.PI / 5;
        ctx.lineTo(Math.cos(outer) * 8, Math.sin(outer) * 8);
        ctx.lineTo(Math.cos(inner) * 3.6, Math.sin(inner) * 3.6);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Player marker: a bobbing amber chevron so you never lose yourself.
  if (kart.isPlayer) {
    const bob = Math.sin(time * 5) * 3;
    ctx.save();
    ctx.translate(kart.x, kart.y - 52 + bob);
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(-11, -4);
    ctx.lineTo(11, -4);
    ctx.closePath();
    ctx.fillStyle = COLORS.amber;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#5c2e08';
    ctx.stroke();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

function panel(ctx, x, y, width, height) {
  roundedRect(ctx, x, y, width, height, 12);
  ctx.fillStyle = COLORS.panel;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.panelBorder;
  ctx.stroke();
}

function drawItemIcon(ctx, itemId, cx, cy, scale) {
  const item = ITEM_TYPES[itemId];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (itemId === 'chili') {
    // Curved red chili with a green stem.
    ctx.beginPath();
    ctx.moveTo(-6, -18);
    ctx.quadraticCurveTo(18, -8, 12, 12);
    ctx.quadraticCurveTo(8, 24, -8, 22);
    ctx.quadraticCurveTo(6, 10, 2, -6);
    ctx.quadraticCurveTo(-2, -14, -6, -18);
    ctx.closePath();
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-8, -16);
    ctx.quadraticCurveTo(-2, -26, 8, -24);
    ctx.quadraticCurveTo(2, -18, 0, -12);
    ctx.closePath();
    ctx.fillStyle = '#2e9e4f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2, -4);
    ctx.quadraticCurveTo(8, 4, 6, 12);
    ctx.stroke();
  } else if (itemId === 'shield') {
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(46,196,182,0.4)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = item.color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-7, -8, 8, Math.PI * 0.7, Math.PI * 1.5);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  } else if (itemId === 'magnet') {
    ctx.beginPath();
    ctx.arc(0, -2, 17, Math.PI, 0);
    ctx.lineTo(17, 18);
    ctx.lineTo(6, 18);
    ctx.lineTo(6, -2);
    ctx.arc(0, -2, 6, 0, Math.PI, true);
    ctx.lineTo(-6, 18);
    ctx.lineTo(-17, 18);
    ctx.lineTo(-17, -2);
    ctx.closePath();
    ctx.fillStyle = '#d94f3d';
    ctx.fill();
    ctx.fillStyle = COLORS.cream;
    ctx.fillRect(-17, 9, 11, 9);
    ctx.fillRect(6, 9, 11, 9);
  } else if (itemId === 'soap') {
    roundedRect(ctx, -20, -11, 40, 24, 10);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = item.accent;
    ctx.stroke();
    for (const [bx, by, r] of [[-10, -16, 6], [4, -20, 8], [15, -14, 5]]) {
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawMinimap(ctx, state) {
  const width = 252;
  const height = 168;
  const x = VIEW_WIDTH / 2 - width / 2;
  const y = VIEW_HEIGHT - height - 16;
  panel(ctx, x, y, width, height);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `800 13px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('FESTIVAL CIRCUIT', x + 14, y + 22);

  const padX = 18;
  const padTop = 32;
  const padBottom = 14;
  const scaleX = (width - padX * 2) / (TRACK_BOUNDS.maxX - TRACK_BOUNDS.minX);
  const scaleY = (height - padTop - padBottom) / (TRACK_BOUNDS.maxY - TRACK_BOUNDS.minY);
  const scale = Math.min(scaleX, scaleY);
  const offsetX = x + width / 2 - ((TRACK_BOUNDS.minX + TRACK_BOUNDS.maxX) / 2) * scale;
  const offsetY = y + padTop + (height - padTop - padBottom) / 2 -
    ((TRACK_BOUNDS.minY + TRACK_BOUNDS.maxY) / 2) * scale;
  const toMap = (wx, wy) => ({ x: offsetX + wx * scale, y: offsetY + wy * scale });

  ctx.beginPath();
  for (let i = 0; i < TRACK_SAMPLES.length; i += 6) {
    const point = toMap(TRACK_SAMPLES[i].x, TRACK_SAMPLES[i].y);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.strokeStyle = '#41565f';
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = COLORS.cream;
  ctx.lineWidth = 2;
  ctx.stroke();

  const start = toMap(START_LINE.centerX, START_LINE.centerY);
  circle(ctx, start.x, start.y, 4, COLORS.amber);

  for (const kart of state.karts) {
    if (kart.isPlayer) continue;
    const point = toMap(kart.x, kart.y);
    circle(ctx, point.x, point.y, 5, kart.color);
    ctx.beginPath();
    ctx.arc(point.x, point.y, 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(10,20,28,0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  const playerPoint = toMap(state.player.x, state.player.y);
  circle(ctx, playerPoint.x, playerPoint.y, 8, COLORS.amber);
  ctx.beginPath();
  ctx.arc(playerPoint.x, playerPoint.y, 8, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();
}

function drawHUD(ctx, state) {
  const player = state.player;

  // Lap + race clock, top-left.
  panel(ctx, 18, 18, 238, 104);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `800 19px ${FONT}`;
  ctx.fillText('LAP', 38, 52);
  ctx.fillStyle = COLORS.cream;
  ctx.font = `900 58px ${FONT}`;
  ctx.fillText(`${player.lap}/${TOTAL_LAPS}`, 96, 72);
  ctx.fillStyle = COLORS.amber;
  ctx.font = `800 24px ${FONT}`;
  ctx.fillText(formatRaceTime(state.raceTime), 38, 106);

  // Position, top-right.
  panel(ctx, VIEW_WIDTH - 256, 18, 238, 104);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `800 19px ${FONT}`;
  ctx.fillText('POS', VIEW_WIDTH - 236, 52);
  ctx.fillStyle = player.position === 1 ? '#ffd23f' : COLORS.cream;
  ctx.font = `900 58px ${FONT}`;
  ctx.fillText(`${player.position}/8`, VIEW_WIDTH - 168, 72);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `700 19px ${FONT}`;
  const leader = state.karts.find((kart) => kart.position === 1);
  ctx.fillText(
    player.position === 1 ? 'YOU LEAD THE PACK' : `LEADER: ${leader ? leader.name : '-'}`,
    VIEW_WIDTH - 236,
    106,
  );

  // Item slot + coins, bottom-left. Main.js treats this rect as clickable.
  panel(ctx, 18, VIEW_HEIGHT - 148, 196, 130);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `800 16px ${FONT}`;
  ctx.fillText('ITEM  [SPACE]', 36, VIEW_HEIGHT - 118);
  if (player.item) {
    const item = ITEM_TYPES[player.item];
    roundedRect(ctx, 36, VIEW_HEIGHT - 108, 72, 72, 10);
    ctx.fillStyle = '#1b3442';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = item.color;
    ctx.stroke();
    drawItemIcon(ctx, player.item, 72, VIEW_HEIGHT - 72, 1.15);
    ctx.fillStyle = COLORS.cream;
    ctx.font = `900 21px ${FONT}`;
    const words = item.name.split(' ');
    ctx.fillText(words[0], 120, VIEW_HEIGHT - 78);
    ctx.fillText(words[1] || '', 120, VIEW_HEIGHT - 52);
  } else {
    roundedRect(ctx, 36, VIEW_HEIGHT - 108, 72, 72, 10);
    ctx.fillStyle = '#16282f';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#33505c';
    ctx.stroke();
    ctx.fillStyle = '#5d7d88';
    ctx.font = `900 34px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('?', 72, VIEW_HEIGHT - 60);
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `700 17px ${FONT}`;
    ctx.fillText('hit a', 120, VIEW_HEIGHT - 80);
    ctx.fillText('gold pad', 120, VIEW_HEIGHT - 56);
  }
  circle(ctx, 196, VIEW_HEIGHT - 122, 9, '#ffd23f');
  ctx.fillStyle = COLORS.cream;
  ctx.font = `900 20px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(String(player.coinCount), 186, VIEW_HEIGHT - 115);
  ctx.textAlign = 'left';

  // Active effect timer on its own strip along the bottom of the item
  // panel, below the icon box (which ends at VIEW_HEIGHT - 36). It must not
  // share the header row: at x 120 on the 'ITEM [SPACE]' baseline it ran
  // over both that label and the coin count (visible in the finish shot,
  // where the player is boosting). The bottom strip is empty whether or
  // not an item is held, and the full panel width fits 'SHIELD 9.0s'.
  const effect = activeEffect(player);
  if (effect) {
    ctx.fillStyle = COLORS.teal;
    ctx.font = `900 16px ${FONT}`;
    ctx.fillText(`${effect.label} ${effect.seconds.toFixed(1)}s`, 36, VIEW_HEIGHT - 22);
  }

  // Speed, bottom-right.
  panel(ctx, VIEW_WIDTH - 238, VIEW_HEIGHT - 128, 220, 110);
  const kmh = Math.round(Math.abs(player.forwardSpeed) * 0.42);
  ctx.fillStyle = player.boostTimer > 0 ? '#ffd23f' : COLORS.cream;
  ctx.font = `900 62px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(String(kmh), VIEW_WIDTH - 96, VIEW_HEIGHT - 52);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText('km/h', VIEW_WIDTH - 38, VIEW_HEIGHT - 52);
  ctx.textAlign = 'left';
  // Speed bar.
  roundedRect(ctx, VIEW_WIDTH - 218, VIEW_HEIGHT - 40, 180, 12, 6);
  ctx.fillStyle = '#1b3442';
  ctx.fill();
  const speedRatio = clamp(Math.abs(player.forwardSpeed) / 622, 0, 1);
  if (speedRatio > 0.01) {
    roundedRect(ctx, VIEW_WIDTH - 218, VIEW_HEIGHT - 40, 180 * speedRatio, 12, 6);
    ctx.fillStyle = player.boostTimer > 0 ? COLORS.coral : COLORS.amber;
    ctx.fill();
  }

  // Drift charge bar above the speed panel.
  if (player.drifting || player.driftCharge > 0) {
    const barX = VIEW_WIDTH - 238;
    const barY = VIEW_HEIGHT - 176;
    panel(ctx, barX, barY, 220, 40);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `800 15px ${FONT}`;
    ctx.fillText('DRIFT', barX + 14, barY + 26);
    roundedRect(ctx, barX + 72, barY + 12, 132, 16, 8);
    ctx.fillStyle = '#1b3442';
    ctx.fill();
    const chargeRatio = clamp(player.driftCharge / 2.4, 0, 1);
    if (chargeRatio > 0.01) {
      roundedRect(ctx, barX + 72, barY + 12, 132 * chargeRatio, 16, 8);
      ctx.fillStyle = ['#7fb7c9', COLORS.teal, COLORS.amber, COLORS.coral][player.driftLevel];
      ctx.fill();
    }
  }

  drawMinimap(ctx, state);
}

// ---------------------------------------------------------------------------
// Banners and screens
// ---------------------------------------------------------------------------

function drawCentreBanner(ctx, title, subtitle, titleColor = COLORS.cream) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 84px ${FONT}`;
  ctx.lineWidth = 12;
  ctx.strokeStyle = 'rgba(8,20,28,0.92)';
  ctx.strokeText(title, VIEW_WIDTH / 2, 168);
  ctx.fillStyle = titleColor;
  ctx.fillText(title, VIEW_WIDTH / 2, 168);
  if (subtitle) {
    ctx.font = `800 30px ${FONT}`;
    ctx.lineWidth = 8;
    ctx.strokeText(subtitle, VIEW_WIDTH / 2, 228);
    ctx.fillStyle = COLORS.amber;
    ctx.fillText(subtitle, VIEW_WIDTH / 2, 228);
  }
  ctx.restore();
}

function drawCountdown(ctx, state) {
  const value = Math.ceil(state.countdown);
  const label = state.countdown > 0 ? String(clamp(value, 1, 3)) : 'GO!';
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 190px ${FONT}`;
  ctx.lineWidth = 18;
  ctx.strokeStyle = 'rgba(8,20,28,0.92)';
  ctx.strokeText(label, VIEW_WIDTH / 2, VIEW_HEIGHT / 2 - 30);
  ctx.fillStyle = label === 'GO!' ? '#7bd88a' : COLORS.amber;
  ctx.fillText(label, VIEW_WIDTH / 2, VIEW_HEIGHT / 2 - 30);
  ctx.font = `800 30px ${FONT}`;
  ctx.lineWidth = 8;
  ctx.strokeText('Hold SHIFT in corners to drift — release for boost', VIEW_WIDTH / 2, VIEW_HEIGHT / 2 + 92);
  ctx.fillStyle = COLORS.cream;
  ctx.fillText('Hold SHIFT in corners to drift — release for boost', VIEW_WIDTH / 2, VIEW_HEIGHT / 2 + 92);
  ctx.restore();
}

function drawTitleScreen(ctx, state) {
  ctx.fillStyle = 'rgba(8,22,32,0.62)';
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  // Lantern row across the top.
  for (let i = 0; i < 11; i += 1) {
    const x = 90 + i * 110;
    const y = 64 + Math.sin(i * 1.3 + state.time * 1.6) * 7;
    const color = [COLORS.coral, COLORS.amber, COLORS.teal][i % 3];
    glowDot(ctx, x, y, 15, color, 0.24);
    circle(ctx, x, y, 11, '#ffe1a8');
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 104px ${FONT}`;
  ctx.lineWidth = 16;
  ctx.strokeStyle = 'rgba(8,20,28,0.95)';
  ctx.strokeText('LANTERN DRIFT GP', VIEW_WIDTH / 2, 196);
  ctx.fillStyle = COLORS.cream;
  ctx.fillText('LANTERN DRIFT GP', VIEW_WIDTH / 2, 196);

  ctx.font = `800 33px ${FONT}`;
  ctx.fillStyle = COLORS.amber;
  ctx.fillText('8 karts · 3 laps · 4 items · drift to charge', VIEW_WIDTH / 2, 272);

  ctx.font = `700 26px ${FONT}`;
  ctx.fillStyle = '#d7ebe4';
  ctx.fillText('Race the night-festival circuit under the lantern strings.', VIEW_WIDTH / 2, 330);
  ctx.fillText('Gold pads give items. Coins love magnets. Soap is rude.', VIEW_WIDTH / 2, 368);

  // Start button (main.js: click anywhere or press Enter).
  const pulse = 1 + Math.sin(state.time * 4) * 0.02;
  ctx.save();
  ctx.translate(VIEW_WIDTH / 2, 478);
  ctx.scale(pulse, pulse);
  roundedRect(ctx, -190, -44, 380, 88, 16);
  ctx.fillStyle = COLORS.coral;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = COLORS.cream;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 42px ${FONT}`;
  ctx.fillText('START RACE', 0, 3);
  ctx.restore();

  ctx.font = `700 24px ${FONT}`;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText('Arrows / WASD drive · SHIFT drift · SPACE item · P pause · M mute', VIEW_WIDTH / 2, 578);
  ctx.fillText('Press ENTER or click to race', VIEW_WIDTH / 2, 618);
}

function drawFinishScreen(ctx, state) {
  ctx.fillStyle = 'rgba(8,22,32,0.58)';
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  const player = state.player;
  const place = player.finishPlace || player.position;
  drawCentreBanner(
    ctx,
    place === 1 ? 'YOU WIN!' : `FINISH ${ordinal(place)}`,
    `Your time ${formatRaceTime(player.finishTime || state.raceTime)} · ${player.coinCount} coins`,
    place === 1 ? '#ffd23f' : COLORS.cream,
  );

  // Podium / standings panel.
  const panelX = VIEW_WIDTH / 2 - 300;
  const panelY = 292;
  panel(ctx, panelX, panelY, 600, 330);
  const standings = [...state.karts].sort((a, b) => a.position - b.position);
  standings.forEach((kart, index) => {
    const rowY = panelY + 44 + index * 36;
    if (kart.isPlayer) {
      roundedRect(ctx, panelX + 14, rowY - 24, 572, 34, 8);
      ctx.fillStyle = 'rgba(255,184,77,0.22)';
      ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = index === 0 ? '#ffd23f' : COLORS.cream;
    ctx.font = `900 25px ${FONT}`;
    ctx.fillText(`${index + 1}.`, panelX + 34, rowY);
    circle(ctx, panelX + 96, rowY, 11, kart.color);
    ctx.fillStyle = kart.isPlayer ? COLORS.amber : COLORS.cream;
    ctx.fillText(kart.name, panelX + 122, rowY);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(
      kart.finished ? formatRaceTime(kart.finishTime) : `lap ${kart.lap} · racing`,
      panelX + 566,
      rowY,
    );
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.cream;
  ctx.font = `800 27px ${FONT}`;
  ctx.fillText('Press ENTER or click to race again', VIEW_WIDTH / 2, panelY + 372);
}

function drawMessage(ctx, state) {
  if (!state.message || state.messageTimer <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp(state.messageTimer / 0.5, 0, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 46px ${FONT}`;
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(8,20,28,0.92)';
  ctx.strokeText(state.message, VIEW_WIDTH / 2, 150);
  ctx.fillStyle = COLORS.cream;
  ctx.fillText(state.message, VIEW_WIDTH / 2, 150);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function drawGame(ctx, state) {
  const camera = state.camera;
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  ctx.save();
  ctx.translate(VIEW_WIDTH / 2, VIEW_HEIGHT / 2);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  drawGround(ctx, camera);
  drawDecorations(ctx, camera, state.time);
  drawRoad(ctx);
  drawStartLine(ctx);

  for (const slick of state.items.slicks) drawSlick(ctx, slick, state.time);
  for (const coin of state.items.coins) drawCoin(ctx, coin, state.time);
  for (const pad of state.items.pads) drawItemPad(ctx, pad, state.time);

  drawParticles(ctx, state.particles.filter((p) => p.kind === 'smoke' || p.kind === 'flame'));

  // Karts sorted by y so lower karts overlap upper ones naturally.
  const drawOrder = [...state.karts].sort((a, b) => a.y - b.y);
  for (const kart of drawOrder) drawKart(ctx, kart, state.time);

  drawParticles(ctx, state.particles.filter((p) => p.kind !== 'smoke' && p.kind !== 'flame'));
  drawLanternGates(ctx, state.time);

  ctx.restore();

  if (state.mode === 'title') {
    drawTitleScreen(ctx, state);
    return;
  }

  drawHUD(ctx, state);

  if (state.shotBanner === 'cover') {
    drawCentreBanner(ctx, 'LANTERN DRIFT GP', '8 karts · 3 laps · 4 items · drift to charge');
  } else if (state.shotBanner === 'finish') {
    drawCentreBanner(ctx, 'FINISH 1st', `Time ${formatRaceTime(state.raceTime)}`, '#ffd23f');
  } else if (state.mode === 'countdown') {
    drawCountdown(ctx, state);
  } else if (state.mode === 'finish') {
    drawFinishScreen(ctx, state);
  } else {
    drawMessage(ctx, state);
  }

  if (state.paused) {
    ctx.fillStyle = 'rgba(8,22,32,0.55)';
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    drawCentreBanner(ctx, 'PAUSED', 'Press P to keep racing');
  }

  if (state.muted) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `800 18px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('MUTED (M)', VIEW_WIDTH / 2, 34);
  }
}
