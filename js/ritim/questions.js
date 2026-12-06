// Soru üretim motoru: 4 ardışık terim, biri boş, şıklardan seçilir.
import { RANGES, STEPS } from './rules.js';
import { mulberry32, mixSeed, randInt, pick, shuffle } from './rng.js';

export function rangeFor(step, hard = false) {
    const r = RANGES[step];
    if (!r) throw new Error(`Geçersiz adım: ${step}`);
    return { min: r.min, max: hard && r.maxHard ? r.maxHard : r.max };
}

/**
 * seed + sıra numarası → soru. Saf fonksiyon: aynı girdi her cihazda aynı soruyu verir.
 * @returns {{index:number, step:number, dir:'asc'|'desc', terms:number[], blank:number,
 *            answer:number, options:number[]}}
 */
export function questionAt(seed, index, { step, direction, hard = false, choices = 4 }) {
    if (!STEPS.includes(step)) throw new Error(`Geçersiz adım: ${step}`);
    if (choices !== 3 && choices !== 4) throw new Error(`Şık sayısı 3 ya da 4 olmalı: ${choices}`);

    const rng = mulberry32(mixSeed(seed, index));
    const { min, max } = rangeFor(step, hard);
    const dir = direction === 'mixed' ? (rng() < 0.5 ? 'asc' : 'desc') : direction;
    if (dir !== 'asc' && dir !== 'desc') throw new Error(`Geçersiz yön: ${direction}`);

    // Terimler adımın katları ("12, 15, 18" gibi) — müfredattaki ritmik sayma budur.
    const kMin = Math.ceil(min / step);
    const kMax = Math.floor(max / step);
    const k0 = randInt(rng, kMin, kMax - 3);
    const terms = [0, 1, 2, 3].map(i => (k0 + i) * step);
    if (dir === 'desc') terms.reverse();

    // Boşluk ilk terimde olmaz: ipucu "önceki sayıdan say" diyebilsin diye. Sonda olması daha sık.
    const blank = pick(rng, [1, 2, 3, 3]);
    const answer = terms[blank];
    const options = shuffle(rng, [answer, ...distractors(rng, terms, blank, step, dir, choices - 1)]);

    return { index, step, dir, terms, blank, answer, options };
}

/**
 * Akıllı çeldiriciler — çocuğun gerçekten yaptığı hatalar önce gelir:
 *   1. ±1 (birer saymaya kayma), ±adım (bir terim atlama / tekrar), ters yöne sayma
 *   2. ±2, ±10 (basamak karışıklığı), ±2·adım — yalnızca birinci grup yetmezse
 *   3. Ekranda zaten görünen terimler — en son çare (çocuk bunları kolay eler)
 */
function distractors(rng, terms, blank, step, dir, count) {
    const ans = terms[blank];
    const s = dir === 'asc' ? step : -step;
    const prev = terms[blank - 1];
    const shown = new Set(terms.filter((_, i) => i !== blank));

    const tiers = [
        [ans + 1, ans - 1, ans + step, ans - step, prev - s],
        [ans + 2, ans - 2, ans + 10, ans - 10, ans + 2 * step, ans - 2 * step],
    ];
    const used = new Set([ans]);
    const ok = (v) => Number.isInteger(v) && v > 0 && !used.has(v);

    const out = [];
    const take = (candidates) => {
        for (const v of shuffle(rng, candidates)) {
            if (out.length >= count) return;
            if (ok(v)) { used.add(v); out.push(v); }
        }
    };
    for (const tier of tiers) take(tier.filter(v => !shown.has(v)));
    take([...tiers[0], ...tiers[1]].filter(v => shown.has(v)));
    return out;
}

// ── İpucu ─────────────────────────────────────────────────────────────

const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];

/** Sayının okunuşundaki son kelime — ek uyumu ona göre yapılır. */
function lastWord(n) {
    if (n === 0) return 'sıfır';
    if (n % 1000 === 0) return 'bin';
    if (n % 100 === 0) return 'yüz';
    if (n % 10 !== 0) return ONES[n % 10];
    return TENS[Math.floor(n / 10) % 10];
}

/** Ayrılma hâli eki: 24'ten, 30'dan, 40'tan, 12'den. */
export function ablative(n) {
    const w = lastWord(n);
    const vowels = w.match(/[aeıioöuü]/g);
    const back = 'aıou'.includes(vowels[vowels.length - 1]);
    const hard = 'fstkçşhp'.includes(w[w.length - 1]);
    return `${n}'${hard ? 't' : 'd'}${back ? 'an' : 'en'}`;
}

/**
 * Cevabı söylemeden, önceki terimden birer birer saydıran ipucu.
 * Örn. 24'ten 3 geri: "İpucu: 24'ten 3 geri sayalım → 23, 22... Sıradaki sayı kaç?"
 */
export function hintFor(q) {
    const from = q.terms[q.blank - 1];
    const yon = q.dir === 'asc' ? 'ileri' : 'geri';
    if (q.step === 10) {
        return `İpucu: ${ablative(from)} 10 ${yon} sayarken onlar basamağı 1 ${q.dir === 'asc' ? 'artar' : 'azalır'}. Sıradaki sayı kaç?`;
    }
    const sign = q.dir === 'asc' ? 1 : -1;
    const ones = [];
    for (let i = 1; i < q.step; i++) ones.push(from + sign * i);   // cevaba bir adım kala durur
    return `İpucu: ${ablative(from)} ${q.step} ${yon} sayalım → ${ones.join(', ')}... Sıradaki sayı kaç?`;
}
