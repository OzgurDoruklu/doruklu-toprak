// Davet linkleri. İki biçim tanınır:
//   ?yaris=<22 karakter>     Seviye 2 — sunucudaki yarış odası (128 bit rastgele kod)
//   ?challenge=<base64url>   Seviye 1 — yarışın kendisi linkte (sunucusuz yedek yol)
//
// Linkten gelen HER değer güvenilmezdir: bozuk, kırpılmış ya da elle değiştirilmiş olabilir.
// Bu modül hiçbir zaman fırlatmaz; sonuç { ok:false, reason } döner ve UI ana menüye düşer.
//
// ⚠️ Base64 şifreleme değildir — içerik herkes tarafından okunabilir. Linke kişisel veri konmaz.
// ⚠️ creatorName ekrana YALNIZCA textContent ile basılır (sanitizeName HTML kaçışı yapmaz).

import {
    STEPS, DIRECTIONS, TRACK_LENGTH, LOCK_MS, RACE_MAX_MS, DEFAULT_VEHICLE, vehicleById,
    maxScoreFor, POINTS_WITH_HINT,
} from './rules.js';

export const ROOM_PARAM = 'yaris';
export const CHALLENGE_PARAM = 'challenge';
const ROOM_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_PAYLOAD_CHARS = 1500;
const NAME_MAX = 20;
const CHALLENGE_VERSION = 1;

// ── Açılış parametreleri ──────────────────────────────────────────────

/**
 * @param {string} search  window.location.search
 * @returns {{kind:'none'} | {kind:'room', code:string} | {kind:'challenge', challenge:object}
 *          | {kind:'invalid', reason:string}}
 */
export function parseLaunch(search) {
    let p;
    try { p = new URLSearchParams(search); } catch { return { kind: 'none' }; }

    if (p.has(ROOM_PARAM)) {
        const code = p.get(ROOM_PARAM).trim();
        return ROOM_RE.test(code) ? { kind: 'room', code } : { kind: 'invalid', reason: 'room_format' };
    }
    if (p.has(CHALLENGE_PARAM)) {
        const r = decodeChallenge(p.get(CHALLENGE_PARAM));
        return r.ok ? { kind: 'challenge', challenge: r.value } : { kind: 'invalid', reason: r.reason };
    }
    return { kind: 'none' };
}

export const isRoomCode = (s) => typeof s === 'string' && ROOM_RE.test(s);

export function buildRoomUrl(base, code) {
    const u = new URL(base);
    u.search = '';
    u.hash = '';
    u.searchParams.set(ROOM_PARAM, code);
    return u.toString();
}

// ── İsim ──────────────────────────────────────────────────────────────

// Kontrol karakterleri, sıfır genişlikli karakterler ve yön değiştiriciler
// (bir adın ekranda başka bir şey gibi görünmesini sağlayan Unicode hileleri).
// Kaynakta görünmez karakter tutmamak için aralıklar kod noktasıyla kuruluyor.
const INVISIBLE_RANGES = [[0x00, 0x1F], [0x7F, 0x9F], [0xAD, 0xAD], [0x200B, 0x200F],
                          [0x2028, 0x202E], [0x2060, 0x2069], [0xFEFF, 0xFEFF]];
const hx = (n) => '\\u' + n.toString(16).padStart(4, '0');
const INVISIBLE_RE = new RegExp('[' + INVISIBLE_RANGES.map(([a, b]) => `${hx(a)}-${hx(b)}`).join('') + ']', 'g');

export function sanitizeName(s) {
    if (typeof s !== 'string') return null;
    const clean = s.normalize('NFC').replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
    const cut = Array.from(clean).slice(0, NAME_MAX).join('').trim();
    return cut.length ? cut : null;
}

// ── Makullük ──────────────────────────────────────────────────────────

/**
 * Bir yarış kaydı fiziksel olarak mümkün mü? Kesin hile koruması DEĞİL — konsoldan
 * uydurma skoru zorlaştırır. Aynı kurallar Faz 3'te submit_result RPC'sinde tekrarlanacak.
 */
export function plausibleRun(timestamps, score) {
    if (!Array.isArray(timestamps) || timestamps.length > TRACK_LENGTH) return 'ts_shape';
    let prev = 0;
    for (const t of timestamps) {
        if (!Number.isInteger(t)) return 'ts_type';
        if (t - prev < LOCK_MS) return 'ts_too_fast';     // ilk cevap da en az LOCK_MS sonra
        prev = t;
    }
    if (prev > RACE_MAX_MS) return 'ts_too_long';
    const n = timestamps.length;
    if (!Number.isInteger(score) || score < n * POINTS_WITH_HINT || score > maxScoreFor(n)) return 'score_range';
    return null;
}

// ── Seviye 1: linkte taşınan yarış ────────────────────────────────────
// Kısa anahtarlar WhatsApp'ta linki kısaltır; zaman damgaları fark olarak saklanır.

export function encodeChallenge(c) {
    const v = validateChallenge(c);
    if (!v.ok) throw new Error(`Geçersiz meydan okuma: ${v.reason}`);
    const x = v.value;
    const deltas = x.timestamps.map((t, i) => t - (i ? x.timestamps[i - 1] : 0));
    const compact = { v: CHALLENGE_VERSION, n: x.creatorName, vh: x.creatorVehicle, st: x.step,
                      d: x.direction, sd: x.seed, sc: x.targetScore, ts: deltas,
                      ...(x.hard ? { h: 1 } : {}) };
    return toBase64Url(JSON.stringify(compact));
}

export function buildChallengeUrl(base, c) {
    const u = new URL(base);
    u.search = '';
    u.hash = '';
    u.searchParams.set(CHALLENGE_PARAM, encodeChallenge(c));
    return u.toString();
}

/** @returns {{ok:true, value:object} | {ok:false, reason:string}} — asla fırlatmaz. */
export function decodeChallenge(raw) {
    if (typeof raw !== 'string' || !raw) return { ok: false, reason: 'empty' };
    if (raw.length > MAX_PAYLOAD_CHARS) return { ok: false, reason: 'too_long' };

    let obj;
    try { obj = JSON.parse(fromBase64Url(raw)); } catch { return { ok: false, reason: 'decode' }; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, reason: 'shape' };
    if (obj.v !== CHALLENGE_VERSION) return { ok: false, reason: 'version' };
    if (!Array.isArray(obj.ts) || obj.ts.length > TRACK_LENGTH) return { ok: false, reason: 'ts_shape' };

    const timestamps = [];
    let acc = 0;
    for (const d of obj.ts) {
        if (!Number.isInteger(d)) return { ok: false, reason: 'ts_type' };
        acc += d;
        timestamps.push(acc);
    }
    return validateChallenge({
        creatorName: obj.n, creatorVehicle: obj.vh, step: obj.st, direction: obj.d,
        seed: obj.sd, targetScore: obj.sc, timestamps, hard: obj.h === 1,
    });
}

/**
 * Meydan okuma nesnesini doğrular ve normalleştirir. Sunucudan gelen oda verisi de
 * buradan geçer (room.js) — sunucuya güvensek bile ekrana basılan her alan aynı süzgeçten.
 */
export function validateChallenge(c) {
    if (!c || typeof c !== 'object') return { ok: false, reason: 'shape' };
    const creatorName = sanitizeName(c.creatorName);
    if (!creatorName) return { ok: false, reason: 'name' };
    if (!STEPS.includes(c.step)) return { ok: false, reason: 'step' };
    if (!DIRECTIONS.includes(c.direction)) return { ok: false, reason: 'direction' };
    if (!Number.isInteger(c.seed) || c.seed < 0 || c.seed > 0xFFFFFFFF) return { ok: false, reason: 'seed' };
    const bad = plausibleRun(c.timestamps, c.targetScore);
    if (bad) return { ok: false, reason: bad };

    // Bilinmeyen araç linki bozmaz — varsayılan araca düşer.
    const creatorVehicle = vehicleById(c.creatorVehicle) ? c.creatorVehicle : DEFAULT_VEHICLE;
    const timestamps = [...c.timestamps];
    return {
        ok: true,
        value: {
            creatorName, creatorVehicle, step: c.step, direction: c.direction, seed: c.seed,
            targetScore: c.targetScore, timestamps,
            // "60'a kadar" yalnız 3'erde var ve soruları değiştirir — seed kadar önemli.
            hard: c.hard === true && c.step === 3,
            finishTimeSec: timestamps.length === TRACK_LENGTH ? Math.round(timestamps[TRACK_LENGTH - 1] / 1000) : null,
        },
    };
}

// ── base64url (UTF-8 güvenli: "Çağ" gibi adlar btoa'yı tek başına kırar) ──

function toBase64Url(str) {
    let bin = '';
    for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
    if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('alfabe');
    let b = s.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const bytes = Uint8Array.from(atob(b), ch => ch.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
