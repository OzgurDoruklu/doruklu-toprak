// Seviye 2 — sunucudaki yarış odaları.
// Üst yarı saf (node ile test edilir); alt yarı Supabase RPC sarmalayıcıları — istemci dışarıdan verilir.
//
// Sunucu RPC'leri: doruklu-cdn/migrations/2026-12-06-toprak-ritim.sql (toprak_room_*).

import { TRACK_LENGTH, nicknameFromId } from './rules.js';
import { validateChallenge, sanitizeName, isRoomCode } from './link.js';

// ── Saf ───────────────────────────────────────────────────────────────

/** Sunucunun oda cevabı → davet ekranının kullandığı meydan okuma nesnesi. Bozuksa null. */
export function roomToInvite(room) {
    if (!room || room.found !== true || !isRoomCode(room.code)) return null;
    const v = validateChallenge({
        creatorName: room.creatorName, creatorVehicle: room.creatorVehicle, step: room.step,
        direction: room.direction, seed: room.seed, hard: room.hard === true,
        targetScore: room.creatorScore, timestamps: room.creatorTimestamps,
    });
    if (!v.ok) return null;
    return { ...v.value, roomCode: room.code, full: room.full === true };
}

/**
 * Liderlik satırları — oda sahibi + katılımcılar, sıralı.
 * Bitirenler önde (süreye göre), sonra en çok adım gidenler.
 */
export function leaderboardRows(room, invite) {
    const rows = [];
    if (invite) {
        rows.push({
            label: invite.creatorName, emoji: '👑', owner: true,
            finishMs: invite.timestamps.length === TRACK_LENGTH ? invite.timestamps[TRACK_LENGTH - 1] : null,
            correct: invite.timestamps.length,
        });
    }
    for (const r of Array.isArray(room?.results) ? room.results : []) {
        const nick = nicknameFromId(r.nickId);
        const name = nick ? nick.name : sanitizeName(r.userName);
        if (!name) continue;
        const correct = Number.isInteger(r.correct) ? r.correct : 0;
        const finishMs = Number.isInteger(r.finishMs) ? r.finishMs : null;
        rows.push({ label: name, emoji: nick ? nick.emoji : '🙂', owner: false, finishMs, correct });
    }
    rows.sort((a, b) =>
        (a.finishMs == null) - (b.finishMs == null) ||
        (a.finishMs ?? 0) - (b.finishMs ?? 0) ||
        b.correct - a.correct);
    return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Sunucu hatasından 'ritim:xxx' kodunu çıkarır; ağ hatasında 'ag'. */
export function errorCode(err) {
    const m = /ritim:([a-z_]+)/.exec(err?.message || '');
    return m ? m[1] : 'ag';
}

export const ERROR_TEXT = Object.freeze({
    oda_yok: 'Bu yarış odası bulunamadı ya da süresi doldu.',
    oda_dolu: 'Bu oda doldu — ama yarışmaya devam edebilirsin!',
    oda_siniri: 'Bugün çok oda açtın. Yarın yenilerini açabilirsin.',
    cok_hizli: 'Biraz yavaş! Birkaç saniye sonra tekrar dene.',
    erisim_yok: 'Bu oyuna erişim iznin yok.',
    ag: 'Sunucuya ulaşılamadı. Biraz sonra tekrar dene.',
});
export const errorText = (err) => ERROR_TEXT[errorCode(err)] || 'Bir şeyler ters gitti. Tekrar dene.';

// ── Sunucu ────────────────────────────────────────────────────────────

async function call(sb, fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message || 'rpc');
    return data;
}

export const getRoom = (sb, code) => call(sb, 'toprak_room_get', { p_code: code });

export const submitRoom = (sb, code, nickId, timestamps, score) =>
    call(sb, 'toprak_room_submit', { p_code: code, p_nick_id: nickId, p_timestamps: timestamps, p_score: score });

export const createRoom = (sb, s) =>
    call(sb, 'toprak_room_create', { p: { step: s.step, direction: s.direction, seed: s.seed,
                                          hard: !!s.hard, score: s.score, timestamps: s.timestamps } });

export const myRooms = (sb) => call(sb, 'toprak_room_mine');
