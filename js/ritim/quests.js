// Günlük görevler. Seçim günün numarasına göre deterministik ve SQL'de tekrar
// edilebilir olacak kadar basit tutuldu: 5 görevden 3'lü 10 kombinasyon, gün % 10.
// ⚠️ QUEST_ORDER sırası SQL tarafıyla aynı olmalı (Faz 3).

export const QUEST_TYPES = Object.freeze({
    forward_correct: { icon: '⬆️', target: 15, agg: 'sum', text: 'İleri saymada 15 doğru bil',
                       from: (s) => s.ascCorrect },
    backward_streak: { icon: '⬇️', target: 5,  agg: 'max', text: 'Geri saymada ipucusuz 5 soruyu art arda bil',
                       from: (s) => s.descBestStreak },
    timed_score:     { icon: '⏱️', target: 100, agg: 'max', text: 'Zamana karşı modda 100 puana ulaş',
                       from: (s) => (s.mode === 'timed' ? s.score : 0) },
    total_correct:   { icon: '✅', target: 30, agg: 'sum', text: 'Toplam 30 doğru cevap ver',
                       from: (s) => s.correct },
    finish_race:     { icon: '🏁', target: 2,  agg: 'sum', text: '2 yarışı bitiş çizgisine kadar götür',
                       from: (s) => (s.finished ? 1 : 0) },
});
export const QUEST_ORDER = Object.freeze(Object.keys(QUEST_TYPES));

// 5'in 3'lü kombinasyonları, sözlük sırasıyla — SQL'de de aynı sırayla yazılacak.
const COMBOS = [];
for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) COMBOS.push([a, b, c]);

export const DAY_TZ = 'Europe/Istanbul';

/** Türkiye saatine göre 1970-01-01'den beri gün sayısı. 00:00'da yenilenme buradan gelir. */
export function dayNumberFor(date = new Date(), timeZone = DAY_TZ) {
    const ymd = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(date);                                    // "2026-12-06"
    const [y, m, d] = ymd.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function questsForDay(dayNumber) {
    const combo = COMBOS[((dayNumber % COMBOS.length) + COMBOS.length) % COMBOS.length];
    return combo.map(i => QUEST_ORDER[i]);
}

/** Boş ilerleme: { questId: { current, target, done } } */
export function emptyProgress(questIds) {
    return Object.fromEntries(questIds.map(id => [id, { current: 0, target: QUEST_TYPES[id].target, done: false }]));
}

/** Bir yarış özetini günün ilerlemesine işler. Hedefin üstüne taşmaz. */
export function applyRace(progress, summary) {
    const next = {};
    for (const [id, p] of Object.entries(progress)) {
        const t = QUEST_TYPES[id];
        if (!t) continue;
        const v = t.from(summary) || 0;
        const raw = t.agg === 'sum' ? p.current + v : Math.max(p.current, v);
        const current = Math.min(raw, t.target);
        next[id] = { current, target: t.target, done: current >= t.target };
    }
    return next;
}
