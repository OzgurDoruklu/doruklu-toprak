// Yarış durumu — saf reducer. Zaman her çağrıda dışarıdan (nowMs) verilir;
// böylece testte saat taklit edilebilir ve UI'daki performance.now() tek kaynak olur.
import {
    TRACK_LENGTH, TIMED_DURATION_MS, TIME_BONUS_MS, TIME_BONUS_EVERY, LOCK_MS, RACE_MAX_MS,
    MAX_MULTIPLIER, COMBO_PER_LEVEL, POINTS_FIRST_TRY, POINTS_WITH_HINT, STARS, MODES,
} from './rules.js';
import { questionAt } from './questions.js';

export function createRace({ mode, seed, step, direction, hard = false, choices = 4, startMs }) {
    if (!MODES.includes(mode)) throw new Error(`Geçersiz mod: ${mode}`);
    const config = { mode, seed: seed >>> 0, step, direction, hard, choices };
    return {
        config,
        startMs,
        endMs: null,
        finished: false,
        finishReason: null,          // 'finish' | 'timeout' | 'abandoned'
        bonusMs: 0,
        qIndex: 0,
        question: questionAt(config.seed, 0, config),
        wrongTried: [],              // bu soruda denenmiş yanlış şıklar (pasifleşir)
        hintShown: false,
        // İlk soru da en az LOCK_MS görünür kalır — plausibleRun'daki "ilk damga ≥ LOCK_MS"
        // kuralıyla aynı; reducer'ın ürettiği her kayıt doğrulamadan geçmeli.
        lockedUntil: startMs + LOCK_MS,
        correct: 0,
        firstTry: 0,
        hinted: 0,
        score: 0,
        streak: 0,                   // art arda ilk-deneme doğrusu (kombo)
        bestStreak: 0,
        multSum: 0,
        timestamps: [],              // her pist adımının yarış başından ms cinsinden zamanı
        ascCorrect: 0,
        descCorrect: 0,
        descStreak: 0,               // geri sorularda ipucusuz art arda (günlük görev)
        descBestStreak: 0,
    };
}

export const currentMultiplier = (streak) =>
    Math.min(MAX_MULTIPLIER, 1 + Math.floor(streak / COMBO_PER_LEVEL));

export function timeLeftMs(state, nowMs) {
    if (state.config.mode !== 'timed') return null;
    const end = state.endMs ?? nowMs;
    return Math.max(0, state.startMs + TIMED_DURATION_MS + state.bonusMs - end);
}

/** Süre doldu mu / yarış makul süreyi aştı mı? Her karede ve her cevaptan önce çağrılır. */
export function tick(state, nowMs) {
    if (state.finished) return state;
    const { mode } = state.config;
    if (mode === 'timed' && nowMs >= state.startMs + TIMED_DURATION_MS + state.bonusMs) {
        return finish(state, state.startMs + TIMED_DURATION_MS + state.bonusMs, 'timeout');
    }
    if (mode === 'race' && nowMs - state.startMs > RACE_MAX_MS) {
        return finish(state, nowMs, 'abandoned');
    }
    return state;
}

function finish(state, endMs, reason) {
    return { ...state, finished: true, finishReason: reason, endMs };
}

/**
 * Şık seçimi.
 * @returns {{state, result:'correct'|'wrong'|'ignored', firstTry?, multiplier?, points?,
 *            timeBonus?, comboUp?, hint?}}
 */
export function answer(prev, value, nowMs) {
    let state = tick(prev, nowMs);
    if (state.finished) return { state, result: 'ignored' };
    if (nowMs < state.lockedUntil) return { state, result: 'ignored' };      // çift tıklama
    if (state.wrongTried.includes(value)) return { state, result: 'ignored' }; // pasif buton

    const q = state.question;
    if (value !== q.answer) {
        // Cezasız öğrenme: puan silinmez, oyun bitmez — yalnızca kombo kırılır, ipucu açılır.
        return {
            state: {
                ...state,
                wrongTried: [...state.wrongTried, value],
                hintShown: true,
                streak: 0,
                descStreak: q.dir === 'desc' ? 0 : state.descStreak,
            },
            result: 'wrong',
        };
    }

    const firstTry = state.wrongTried.length === 0;
    const multiplier = firstTry ? currentMultiplier(state.streak) : 1;
    const points = firstTry ? POINTS_FIRST_TRY * multiplier : POINTS_WITH_HINT;
    const streak = firstTry ? state.streak + 1 : 0;
    const timeBonus = state.config.mode === 'timed' && firstTry && streak % TIME_BONUS_EVERY === 0;
    const comboUp = firstTry && currentMultiplier(streak) > multiplier;
    const descStreak = q.dir === 'desc' ? (firstTry ? state.descStreak + 1 : 0) : state.descStreak;
    const correct = state.correct + 1;
    const recordsTrack = state.config.mode !== 'practice';

    state = {
        ...state,
        correct,
        firstTry: state.firstTry + (firstTry ? 1 : 0),
        hinted: state.hinted + (firstTry ? 0 : 1),
        score: state.score + points,
        streak,
        bestStreak: Math.max(state.bestStreak, streak),
        multSum: state.multSum + multiplier,
        bonusMs: state.bonusMs + (timeBonus ? TIME_BONUS_MS : 0),
        // performance.now() kesirli ms verir; damgalar tam sayı (link ve SQL doğrulaması bunu ister)
        timestamps: recordsTrack ? [...state.timestamps, Math.round(nowMs - state.startMs)] : state.timestamps,
        ascCorrect: state.ascCorrect + (q.dir === 'asc' ? 1 : 0),
        descCorrect: state.descCorrect + (q.dir === 'desc' ? 1 : 0),
        descStreak,
        descBestStreak: Math.max(state.descBestStreak, descStreak),
        lockedUntil: nowMs + LOCK_MS,
        qIndex: state.qIndex + 1,
        question: questionAt(state.config.seed, state.qIndex + 1, state.config),
        wrongTried: [],
        hintShown: false,
    };
    if (recordsTrack && correct >= TRACK_LENGTH) state = finish(state, nowMs, 'finish');

    return { state, result: 'correct', firstTry, multiplier, points, timeBonus, comboUp };
}

/** Alıştırma modunda pist döner; yarışta bitiş çizgisinde durur. */
export const trackPosition = (state) =>
    state.config.mode === 'practice' ? state.correct % TRACK_LENGTH : Math.min(state.correct, TRACK_LENGTH);

// ── Hayalet ───────────────────────────────────────────────────────────

/** Hayalet aracın elapsedMs anındaki pist adımı. */
export function ghostPosition(timestamps, elapsedMs) {
    let n = 0;
    while (n < timestamps.length && timestamps[n] <= elapsedMs) n++;
    return n;
}

/** Beraberlik yenmek sayılmaz. */
export function beatsGhost(state, ghostTimestamps) {
    if (!state.finished || !Array.isArray(ghostTimestamps)) return false;
    const ghostDone = ghostTimestamps.length >= TRACK_LENGTH;
    if (state.finishReason === 'finish') {
        return !ghostDone || state.timestamps[TRACK_LENGTH - 1] < ghostTimestamps[TRACK_LENGTH - 1];
    }
    return state.correct > ghostPosition(ghostTimestamps, state.endMs - state.startMs);
}

// ── Özet ──────────────────────────────────────────────────────────────

/**
 * Yarış sonu özeti. Yıldızlar burada GÖSTERİM içindir — kalıcı yıldızı sunucu
 * (finish_race RPC) aynı formülle, makullük sınırlarıyla yeniden hesaplar.
 */
export function summarize(state, ghostTimestamps = null) {
    const { mode, step, direction, seed, hard } = state.config;
    const avgMultiplier = state.correct ? state.multSum / state.correct : 0;
    const beatGhost = ghostTimestamps ? beatsGhost(state, ghostTimestamps) : false;
    const stars = {
        base: state.correct * STARS.perCorrect,
        combo: mode === 'timed' ? Math.round(state.correct * avgMultiplier) : 0,
        ghost: beatGhost ? STARS.beatGhost : 0,
    };
    stars.total = stars.base + stars.combo + stars.ghost;

    return {
        mode, step, direction, seed, hard: !!hard,
        finished: state.finishReason === 'finish',
        finishReason: state.finishReason,
        finishMs: state.finishReason === 'finish' ? state.timestamps[TRACK_LENGTH - 1] : null,
        elapsedMs: (state.endMs ?? state.startMs) - state.startMs,
        score: state.score,
        correct: state.correct,
        firstTry: state.firstTry,
        hinted: state.hinted,
        avgMultiplier,
        bestStreak: state.bestStreak,
        ascCorrect: state.ascCorrect,
        descCorrect: state.descCorrect,
        descBestStreak: state.descBestStreak,
        timestamps: [...state.timestamps],
        beatGhost,
        stars,
    };
}
