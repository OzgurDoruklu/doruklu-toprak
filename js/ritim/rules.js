// Ritmik Sayma Yarışı — oyun kuralları ve sabitler.
//
// ⚠️ Bu dosyadaki sayıların bir kısmı Faz 3'te SQL tarafında (submit_result / finish_race RPC'leri)
// AYNEN tekrar edilecek: LOCK_MS, TRACK_LENGTH, puan sabitleri, RACE_MAX_MS, QUEST sırası.
// Burada değiştirirsen SQL'i de değiştir — yoksa meşru sonuçlar sunucuda reddedilir.

export const STEPS = Object.freeze([2, 3, 4, 5, 10]);

// MEB 2. sınıf aralıkları. maxHard: "zorluk artarsa" üst sınırı.
export const RANGES = Object.freeze({
    2:  { min: 2,  max: 40 },
    3:  { min: 3,  max: 30, maxHard: 60 },
    4:  { min: 4,  max: 40 },
    5:  { min: 5,  max: 100 },
    10: { min: 10, max: 100 },
});

export const DIRECTIONS = Object.freeze(['asc', 'desc', 'mixed']);
export const MODES = Object.freeze(['timed', 'race', 'practice']);

export const TRACK_LENGTH = 20;              // pist adımı = bitiş için gereken doğru sayısı
export const TIMED_DURATION_MS = 60_000;
export const TIME_BONUS_MS = 3_000;
export const TIME_BONUS_EVERY = 5;           // art arda 5 ilk-deneme doğrusunda +3 sn
export const LOCK_MS = 400;                  // doğru cevap sonrası buton kilidi (çift tıklama)
export const RACE_MAX_MS = 10 * 60_000;      // bundan uzun yarış kaydı makul sayılmaz

export const MAX_MULTIPLIER = 4;
export const COMBO_PER_LEVEL = 3;            // her 3 ilk-deneme doğrusunda çarpan +1 (x1→x4)
export const POINTS_FIRST_TRY = 10;          // × çarpan
export const POINTS_WITH_HINT = 5;           // ipucuyla bulunan: temel puan, çarpansız

export const STARS = Object.freeze({
    perCorrect: 5,
    beatGhost: 25,
    dailyQuest: 30,
});

// emoji'lerin çoğu platformda sola bakıyor; pist sağa aktığı için flip: true → scaleX(-1)
export const VEHICLES = Object.freeze([
    { id: 'classic_racer', name: 'Klasik Yarışçı', emoji: '🏎️', price: 0,   flip: true },
    { id: 'super_turbo',   name: 'Süper Turbo',    emoji: '🚙', price: 50,  flip: true },
    { id: 'dino_express',  name: 'Dino Ekspres',   emoji: '🦖', price: 120, flip: true },
    { id: 'ufo',           name: 'Uçan Daire',     emoji: '🛸', price: 250, flip: false },
    { id: 'space_rocket',  name: 'Uzay Roketi',    emoji: '🚀', price: 400, flip: false },
]);
export const DEFAULT_VEHICLE = 'classic_racer';
export const vehicleById = (id) => VEHICLES.find(v => v.id === id) || null;

// Misafir takma adları: serbest metin YOK (kişisel veri, uygunsuz ad, XSS yüzeyi).
// Kimlik "sıfat-hayvan" indeks çifti olarak taşınır, örn. "0-3" → "Hızlı Kartal".
export const NICK_ADJ = Object.freeze(['Hızlı', 'Çevik', 'Neşeli', 'Cesur', 'Zıpzıp', 'Parlak', 'Şimşek', 'Minik']);
export const NICK_ANIMAL = Object.freeze([
    { name: 'Kaplan', emoji: '🐯' }, { name: 'Panda',   emoji: '🐼' },
    { name: 'Tavşan', emoji: '🐰' }, { name: 'Kartal',  emoji: '🦅' },
    { name: 'Yunus',  emoji: '🐬' }, { name: 'Tilki',   emoji: '🦊' },
    { name: 'Penguen', emoji: '🐧' }, { name: 'Ceylan', emoji: '🦌' },
]);
const NICK_RE = /^([0-7])-([0-7])$/;

export function nicknameFromId(id) {
    const m = typeof id === 'string' ? NICK_RE.exec(id) : null;
    if (!m) return null;
    const animal = NICK_ANIMAL[+m[2]];
    return { id, name: `${NICK_ADJ[+m[1]]} ${animal.name}`, emoji: animal.emoji };
}

/** Art arda n ilk-deneme doğrusuyla alınabilecek en yüksek puan (sunucu makullük sınırı). */
export function maxScoreFor(n) {
    let total = 0;
    for (let i = 0; i < n; i++) {
        total += POINTS_FIRST_TRY * Math.min(MAX_MULTIPLIER, 1 + Math.floor(i / COMBO_PER_LEVEL));
    }
    return total;
}
