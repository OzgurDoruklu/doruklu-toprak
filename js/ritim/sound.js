// Sıfır varlıklı ses: hepsi Web Audio ile sentezleniyor, indirilecek dosya yok.
// AudioContext tarayıcı kuralı gereği ilk kullanıcı dokunuşunda açılır (unlock()).

const MUTE_KEY = 'ritim_muted';
let ctx = null;
let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* yok say */ }

export const isMuted = () => muted;

export function setMuted(v) {
    muted = !!v;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* yok say */ }
}

export function unlock() {
    try {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            ctx = new AC();
        }
        if (ctx.state === 'suspended') ctx.resume();
    } catch { ctx = null; }
}

function tone(freq, at, dur, { type = 'sine', gain = 0.14, to = null } = {}) {
    const t0 = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
}

const play = (fn) => () => {
    if (muted) return;
    unlock();
    if (!ctx) return;
    try { fn(); } catch { /* ses asla oyunu durdurmaz */ }
};

export const sfx = {
    correct: play(() => { tone(660, 0, 0.12); tone(990, 0.07, 0.16); }),
    combo: play(() => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.06, 0.14, { type: 'triangle' }))),
    // Yanlış: sert değil, yumuşak "hı-hı" — 7 yaş için korkutucu olmamalı
    wrong: play(() => { tone(240, 0, 0.14, { type: 'triangle', gain: 0.1 }); tone(200, 0.12, 0.18, { type: 'triangle', gain: 0.1 }); }),
    turbo: play(() => tone(250, 0, 0.4, { type: 'sawtooth', gain: 0.06, to: 1400 })),
    tick: play(() => tone(1200, 0, 0.05, { type: 'square', gain: 0.04 })),
    go: play(() => tone(880, 0, 0.3, { type: 'square', gain: 0.07 })),
    fanfare: play(() => {
        [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.38]].forEach(([f, t]) => tone(f, t, 0.22, { type: 'triangle', gain: 0.12 }));
        [523, 659, 784, 1047].forEach(f => tone(f, 0.6, 0.6, { type: 'triangle', gain: 0.06 }));
    }),
    unlock: play(() => [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.08, 0.2, { gain: 0.1 }))),
};
