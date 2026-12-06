// Tohumlu rastgele sayı üreteci. Arkadaş yarışında iki oyuncu aynı seed'den
// BİREBİR aynı soruları almalı — bu yüzden Math.random() bu modülde ve
// questions.js'de hiç kullanılmaz.

/** mulberry32: 32 bit durumlu, hızlı, istatistiksel olarak yeterli. [0,1) döndürür. */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * (seed, soru sırası) → bağımsız alt tohum. Her soru kendi akışından üretilir;
 * böylece bir oyuncunun yanlış cevapları ya da ipucu açması sonraki soruları KAYDIRMAZ.
 */
export function mixSeed(seed, index) {
    let h = (seed >>> 0) ^ Math.imul(index + 1, 0x9E3779B1);
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
    return (h ^ (h >>> 16)) >>> 0;
}

export const randInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

export function shuffle(rng, arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** Yeni yarış için tohum. Tahmin edilebilir olması sorun değil; kripto yalnızca kolaylık. */
export function newSeed() {
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return b[0];
}
