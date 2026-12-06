// Profil deposu — Faz 2: tarayıcıda (localStorage).
//
// ⚠️ GEÇİCİ. Faz 3'te giriş yapmış kullanıcı için aynı arayüzü uygulayan bir Supabase deposu
// (finish_race / unlock_vehicle / claim_quest RPC'leri) yazılacak; yıldızın asıl sahibi sunucu olacak.
// ⚠️ CDN auth.js platform sürümü değişince localStorage'ı temizliyor (purgeStaleCache) —
// buradaki ilerleme o anda sıfırlanır. Misafir için kabul edilebilir, Toprak için değil → Faz 3.
//
// Tüm metotlar async: Faz 3 deposu ağ üzerinden çalışacak, çağıran kod değişmesin.

import { VEHICLES, DEFAULT_VEHICLE, STARS, vehicleById } from './rules.js';
import { dayNumberFor, questsForDay, emptyProgress, applyRace } from './quests.js';

const bestKey = (step, direction) => `${step}_${direction}`;

function fresh() {
    return {
        stars: 0,
        selectedVehicle: DEFAULT_VEHICLE,
        unlockedVehicles: [DEFAULT_VEHICLE],
        personalBests: {},
        daily: null,
    };
}

export function createLocalStore(storageKey) {
    const read = () => {
        try {
            const p = JSON.parse(localStorage.getItem(storageKey));
            if (p && typeof p === 'object' && Number.isInteger(p.stars)) return { ...fresh(), ...p };
        } catch { /* bozuk kayıt → sıfırdan */ }
        return fresh();
    };
    const write = (p) => {
        try { localStorage.setItem(storageKey, JSON.stringify(p)); } catch { /* gizli sekme vb. */ }
        return p;
    };

    /** Gün döndüyse görevleri yenile. */
    const rollover = (p) => {
        const day = dayNumberFor();
        if (p.daily?.day === day) return p;
        const ids = questsForDay(day);
        return { ...p, daily: { day, ids, progress: emptyProgress(ids), claimed: [] } };
    };

    return {
        kind: 'local',

        async getProfile() {
            return write(rollover(read()));
        },

        /** Yarış sonu. Yıldızı, rekoru ve görev ilerlemesini işler. */
        async recordRace(summary) {
            let p = rollover(read());
            const before = p.daily.progress;
            const progress = applyRace(before, summary);
            const questsCompleted = Object.keys(progress).filter(id => progress[id].done && !before[id].done);

            let newBest = false;
            if (summary.mode === 'race' && summary.finished) {
                const k = bestKey(summary.step, summary.direction);
                const old = p.personalBests[k];
                if (!old || summary.finishMs < old.finishMs) {
                    newBest = true;
                    p = { ...p, personalBests: { ...p.personalBests,
                        [k]: { score: summary.score, finishMs: summary.finishMs, timestamps: summary.timestamps, seed: summary.seed } } };
                }
            }
            p = { ...p, stars: p.stars + summary.stars.total, daily: { ...p.daily, progress } };
            write(p);
            return { profile: p, starsAdded: summary.stars.total, newBest, questsCompleted };
        },

        async claimQuest(id) {
            const p = rollover(read());
            const q = p.daily.progress[id];
            if (!q?.done || p.daily.claimed.includes(id)) return { ok: false, profile: p };
            const next = { ...p, stars: p.stars + STARS.dailyQuest, daily: { ...p.daily, claimed: [...p.daily.claimed, id] } };
            return { ok: true, profile: write(next) };
        },

        async unlockVehicle(id) {
            const p = read();
            const v = vehicleById(id);
            if (!v || p.unlockedVehicles.includes(id)) return { ok: false, reason: 'state', profile: p };
            if (p.stars < v.price) return { ok: false, reason: 'stars', profile: p };
            const next = { ...p, stars: p.stars - v.price, unlockedVehicles: [...p.unlockedVehicles, id], selectedVehicle: id };
            return { ok: true, profile: write(next) };
        },

        async selectVehicle(id) {
            const p = read();
            if (!p.unlockedVehicles.includes(id)) return { ok: false, profile: p };
            return { ok: true, profile: write({ ...p, selectedVehicle: id }) };
        },

        bestFor(profile, step, direction) {
            return profile.personalBests?.[bestKey(step, direction)] || null;
        },
    };
}

/**
 * Faz 3 — giriş yapmış oyuncu için sunucu deposu. Aynı arayüz; yıldızın sahibi sunucu.
 * recordRace'in döndürdüğü yıldız SUNUCUNUN hesabıdır (istemcinin özetindeki değil).
 * @param sb Supabase istemcisi (cdn supabase-config.js)
 */
export function createServerStore(sb) {
    const call = async (fn, args) => {
        const { data, error } = await sb.rpc(fn, args);
        if (error) throw new Error(error.message || 'rpc');
        return data;
    };
    return {
        kind: 'server',

        getProfile: () => call('toprak_ritim_get_profile'),

        /** @param ghost {source:'best'|'room'|'link', roomCode?, timestamps?} | null */
        async recordRace(s, ghost = null) {
            const p = {
                mode: s.mode, step: s.step, direction: s.direction, seed: s.seed,
                score: s.score, correct: s.correct, elapsedMs: Math.round(s.elapsedMs),
                timestamps: s.timestamps, ascCorrect: s.ascCorrect, descBestStreak: s.descBestStreak,
                ghostSource: ghost?.source || null,
                roomCode: ghost?.source === 'room' ? ghost.roomCode : null,
                ghostTimestamps: ghost?.source === 'link' ? ghost.timestamps : null,
            };
            const r = await call('toprak_ritim_finish_race', { p });
            return { profile: r.profile, starsAdded: r.starsAdded, stars: r.stars, beatGhost: r.beatGhost,
                     newBest: r.newBest, questsCompleted: r.questsCompleted || [] };
        },

        claimQuest: (id) => call('toprak_ritim_claim_quest', { p_id: id }),
        unlockVehicle: (id) => call('toprak_ritim_unlock_vehicle', { p_id: id }),
        selectVehicle: (id) => call('toprak_ritim_select_vehicle', { p_id: id }),

        bestFor(profile, step, direction) {
            return profile.personalBests?.[bestKey(step, direction)] || null;
        },
    };
}

export { VEHICLES };
