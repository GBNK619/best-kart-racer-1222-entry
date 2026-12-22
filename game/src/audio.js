// audio.js — fully procedural WebAudio: engine hum, pickup blips, boost
// whoosh, countdown beeps and a finish jingle. No audio files, no network.
// The context is created on the first user input (browser autoplay rules)
// and everything degrades silently if WebAudio is unavailable.

export function createAudioEngine() {
  const engine = {
    ctx: null,
    master: null,
    engineOsc: null,
    engineOsc2: null,
    engineGain: null,
    engineFilter: null,
    muted: false,
    started: false,
  };

  function ensureContext() {
    if (engine.ctx) {
      if (engine.ctx.state === 'suspended') engine.ctx.resume();
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    engine.ctx = new AudioCtor();
    engine.master = engine.ctx.createGain();
    engine.master.gain.value = engine.muted ? 0 : 0.9;
    engine.master.connect(engine.ctx.destination);
    return true;
  }

  function startEngineNodes() {
    if (!engine.ctx || engine.engineOsc) return;
    const ctx = engine.ctx;
    engine.engineFilter = ctx.createBiquadFilter();
    engine.engineFilter.type = 'lowpass';
    engine.engineFilter.frequency.value = 520;
    engine.engineGain = ctx.createGain();
    engine.engineGain.gain.value = 0;
    engine.engineOsc = ctx.createOscillator();
    engine.engineOsc.type = 'sawtooth';
    engine.engineOsc.frequency.value = 58;
    engine.engineOsc2 = ctx.createOscillator();
    engine.engineOsc2.type = 'square';
    engine.engineOsc2.frequency.value = 29;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    engine.engineOsc.connect(engine.engineFilter);
    engine.engineOsc2.connect(subGain);
    subGain.connect(engine.engineFilter);
    engine.engineFilter.connect(engine.engineGain);
    engine.engineGain.connect(engine.master);
    engine.engineOsc.start();
    engine.engineOsc2.start();
  }

  function tone({ freq, endFreq, type = 'sine', seconds = 0.16, volume = 0.18, delay = 0 }) {
    if (!ensureContext()) return;
    const ctx = engine.ctx;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + seconds);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(gain);
    gain.connect(engine.master);
    osc.start(start);
    osc.stop(start + seconds + 0.05);
  }

  function noiseBurst({ seconds = 0.45, volume = 0.22, from = 420, to = 2100 }) {
    if (!ensureContext()) return;
    const ctx = engine.ctx;
    const frames = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    const now = ctx.currentTime;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(engine.master);
    source.start(now);
  }

  return {
    get muted() {
      return engine.muted;
    },

    // Call from the first key press / click.
    start() {
      if (!ensureContext()) return;
      startEngineNodes();
      engine.started = true;
    },

    toggleMute() {
      engine.muted = !engine.muted;
      if (engine.master) engine.master.gain.value = engine.muted ? 0 : 0.9;
      return engine.muted;
    },

    // speedRatio 0..1 (boost pushes past 1), drifting adds a tyre squeal
    // edge by opening the filter. active=false silences the hum.
    setEngine(speedRatio, drifting, active) {
      if (!engine.ctx || !engine.engineOsc) return;
      const ctx = engine.ctx;
      const ratio = Math.max(0, Math.min(1.25, speedRatio));
      const freq = 56 + ratio * 178;
      engine.engineOsc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.05);
      engine.engineOsc2.frequency.setTargetAtTime(freq / 2, ctx.currentTime, 0.05);
      engine.engineFilter.frequency.setTargetAtTime(
        drifting ? 1500 : 460 + ratio * 900,
        ctx.currentTime,
        0.08,
      );
      engine.engineGain.gain.setTargetAtTime(active ? 0.045 + ratio * 0.035 : 0, ctx.currentTime, 0.09);
    },

    pickup() {
      tone({ freq: 880, endFreq: 1318, type: 'triangle', seconds: 0.14, volume: 0.16 });
      tone({ freq: 1318, endFreq: 1760, type: 'triangle', seconds: 0.16, volume: 0.12, delay: 0.07 });
    },

    coin() {
      tone({ freq: 1568, endFreq: 2093, type: 'square', seconds: 0.09, volume: 0.055 });
    },

    boost() {
      noiseBurst({ seconds: 0.55, volume: 0.2, from: 380, to: 2400 });
      tone({ freq: 220, endFreq: 660, type: 'sawtooth', seconds: 0.4, volume: 0.06 });
    },

    shield() {
      tone({ freq: 523, endFreq: 784, type: 'sine', seconds: 0.28, volume: 0.14 });
    },

    magnet() {
      tone({ freq: 392, endFreq: 587, type: 'triangle', seconds: 0.3, volume: 0.13 });
      tone({ freq: 587, endFreq: 880, type: 'triangle', seconds: 0.3, volume: 0.1, delay: 0.1 });
    },

    soap() {
      tone({ freq: 740, endFreq: 330, type: 'sine', seconds: 0.22, volume: 0.13 });
    },

    spin() {
      tone({ freq: 900, endFreq: 180, type: 'square', seconds: 0.55, volume: 0.11 });
    },

    shieldBlock() {
      tone({ freq: 1046, type: 'triangle', seconds: 0.18, volume: 0.16 });
      tone({ freq: 784, type: 'triangle', seconds: 0.24, volume: 0.13, delay: 0.09 });
    },

    beep(final) {
      tone({
        freq: final ? 1046 : 587,
        type: 'square',
        seconds: final ? 0.5 : 0.18,
        volume: 0.14,
      });
    },

    click() {
      tone({ freq: 660, endFreq: 880, type: 'triangle', seconds: 0.08, volume: 0.1 });
    },

    lap() {
      tone({ freq: 784, type: 'triangle', seconds: 0.16, volume: 0.14 });
      tone({ freq: 1046, type: 'triangle', seconds: 0.24, volume: 0.14, delay: 0.12 });
    },

    finish() {
      const notes = [523, 659, 784, 1046, 784, 1046, 1318];
      notes.forEach((freq, index) => {
        tone({
          freq,
          type: 'triangle',
          seconds: index === notes.length - 1 ? 0.7 : 0.22,
          volume: 0.16,
          delay: index * 0.14,
        });
      });
      noiseBurst({ seconds: 0.8, volume: 0.07, from: 1800, to: 3200 });
    },
  };
}
