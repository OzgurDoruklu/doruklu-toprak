// Ritmik Sayma motoru — senaryo testleri. Çalıştır:  node --test tests/
// Push = anında canlı olduğu için bu testler push'tan ÖNCE geçmeli.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { STEPS, RANGES, TRACK_LENGTH, LOCK_MS, TIMED_DURATION_MS, maxScoreFor, nicknameFromId } from '../js/ritim/rules.js';
import { mulberry32, mixSeed } from '../js/ritim/rng.js';
import { questionAt, hintFor, ablative } from '../js/ritim/questions.js';
import { createRace, answer, tick, timeLeftMs, summarize, ghostPosition, beatsGhost, trackPosition } from '../js/ritim/race.js';
import { questsForDay, dayNumberFor, emptyProgress, applyRace, QUEST_ORDER } from '../js/ritim/quests.js';
import { parseLaunch, encodeChallenge, decodeChallenge, buildChallengeUrl, buildRoomUrl, sanitizeName, plausibleRun } from '../js/ritim/link.js';
import { roomToInvite, leaderboardRows, errorCode, errorText } from '../js/ritim/room.js';

const cfg = (o = {}) => ({ step: 3, direction: 'asc', ...o });
const wrongOf = (q) => q.options.find(o => o !== q.answer);

/** Her cevabı `gap` ms arayla doğru veren sahte oyuncu. */
function play(state, n, gap = 1000) {
    let t = state.startMs;
    for (let i = 0; i < n && !state.finished; i++) {
        t += gap;
        ({ state } = answer(state, state.question.answer, t));
    }
    return { state, t };
}

// ── PRNG ──────────────────────────────────────────────────────────────

test('PRNG: aynı tohum aynı dizi, farklı tohum farklı dizi', () => {
    const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
    const sa = Array.from({ length: 50 }, a), sb = Array.from({ length: 50 }, b), sc = Array.from({ length: 50 }, c);
    assert.deepEqual(sa, sb);
    assert.notDeepEqual(sa, sc);
    assert.ok(sa.every(x => x >= 0 && x < 1));
    assert.notEqual(mixSeed(1, 0), mixSeed(1, 1));
});

// ── Soru üretimi ──────────────────────────────────────────────────────

test('Soru: deterministik — iki oyuncu aynı seed ile aynı soruları alır', () => {
    for (const step of STEPS) {
        for (let i = 0; i < 30; i++) {
            assert.deepEqual(questionAt(847291, i, cfg({ step, direction: 'mixed' })),
                             questionAt(847291, i, cfg({ step, direction: 'mixed' })));
        }
    }
});

test('Soru: binlerce tohumda tüm kurallar tutuyor', () => {
    for (const step of STEPS) {
        for (const direction of ['asc', 'desc', 'mixed']) {
            for (const hard of [false, true]) {
                for (const choices of [3, 4]) {
                    const max = hard && RANGES[step].maxHard ? RANGES[step].maxHard : RANGES[step].max;
                    for (let seed = 0; seed < 300; seed++) {
                        const q = questionAt(seed * 7919, seed % 25, { step, direction, hard, choices });
                        const s = q.dir === 'asc' ? step : -step;
                        assert.equal(q.terms.length, 4);
                        q.terms.forEach((t, i) => {
                            assert.equal(t % step, 0, 'terim adımın katı olmalı');
                            assert.ok(t >= RANGES[step].min && t <= max, `aralık dışı: ${t} (${step}, max ${max})`);
                            if (i) assert.equal(t - q.terms[i - 1], s, 'sabit adım');
                        });
                        if (direction !== 'mixed') assert.equal(q.dir, direction);
                        assert.ok(q.blank >= 1 && q.blank <= 3);
                        assert.equal(q.answer, q.terms[q.blank]);
                        assert.equal(q.options.length, choices);
                        assert.equal(new Set(q.options).size, choices, 'şıklar benzersiz');
                        assert.equal(q.options.filter(o => o === q.answer).length, 1);
                        assert.ok(q.options.every(o => Number.isInteger(o) && o > 0));
                    }
                }
            }
        }
    }
});

test('Soru: karışık yön iki yönü de üretir', () => {
    const dirs = new Set();
    for (let i = 0; i < 40; i++) dirs.add(questionAt(5, i, cfg({ direction: 'mixed' })).dir);
    assert.deepEqual([...dirs].sort(), ['asc', 'desc']);
});

test('Çeldirici: neredeyse her soruda ±1 ya da ±adım türü bir hata şıkkı var', () => {
    let total = 0, pedagogic = 0;
    for (const step of STEPS) {
        for (let i = 0; i < 400; i++) {
            const q = questionAt(i, i, cfg({ step, direction: 'mixed' }));
            const near = new Set([q.answer + 1, q.answer - 1, q.answer + step, q.answer - step]);
            total++;
            if (q.options.some(o => o !== q.answer && near.has(o))) pedagogic++;
        }
    }
    assert.ok(pedagogic / total > 0.97, `oran ${pedagogic}/${total}`);
});

// ── İpucu ─────────────────────────────────────────────────────────────

test('Ayrılma eki: Türkçe ses uyumu', () => {
    const want = { 24: "24'ten", 30: "30'dan", 40: "40'tan", 12: "12'den", 100: "100'den", 60: "60'tan",
                   9: "9'dan", 70: "70'ten", 6: "6'dan", 3: "3'ten", 50: "50'den", 90: "90'dan", 10: "10'dan" };
    for (const [n, s] of Object.entries(want)) assert.equal(ablative(+n), s);
});

test('İpucu: dokümandaki örnek ve cevabı asla söylememe', () => {
    const q = { step: 3, dir: 'desc', terms: [27, 24, 21, 18], blank: 2, answer: 21 };
    assert.equal(hintFor(q), "İpucu: 24'ten 3 geri sayalım → 23, 22... Sıradaki sayı kaç?");
    for (const step of STEPS) {
        for (let i = 0; i < 200; i++) {
            const q = questionAt(i * 31, i, cfg({ step, direction: 'mixed' }));
            // "→"dan sonraki sayılar çocuğa saydırılanlar; cevap orada olmamalı
            const nums = (hintFor(q).split('→')[1]?.match(/\d+/g) || []).map(Number);
            assert.ok(!nums.includes(q.answer), `ipucu cevabı söylüyor: ${hintFor(q)}`);
        }
    }
});

// ── Yarış reducer'ı ───────────────────────────────────────────────────

test('Yarış: doğru cevap ilerletir, 400 ms içindeki çift tıklama yok sayılır', () => {
    let s = createRace({ mode: 'race', seed: 1, ...cfg(), startMs: 0 });
    const q0 = s.question;
    let r = answer(s, q0.answer, 1000);
    assert.equal(r.result, 'correct');
    s = r.state;
    assert.equal(s.correct, 1);
    assert.equal(s.qIndex, 1);
    // aynı anda / kilit içinde ikinci tık — yeni sorunun doğru cevabı bile olsa yok sayılır
    r = answer(s, s.question.answer, 1000 + LOCK_MS - 1);
    assert.equal(r.result, 'ignored');
    assert.equal(r.state.correct, 1);
    r = answer(s, s.question.answer, 1000 + LOCK_MS);
    assert.equal(r.result, 'correct');
});

test('Yarış: yanlış cevap cezasız — puan silinmez, ipucu açılır, aynı yanlış tekrar sayılmaz', () => {
    let { state: s } = play(createRace({ mode: 'race', seed: 9, ...cfg(), startMs: 0 }), 4);
    const before = s.score;
    const w = wrongOf(s.question);
    let r = answer(s, w, 10_000);
    assert.equal(r.result, 'wrong');
    assert.equal(r.state.score, before);
    assert.equal(r.state.hintShown, true);
    assert.equal(r.state.streak, 0);
    assert.equal(r.state.finished, false);
    r = answer(r.state, w, 11_000);
    assert.equal(r.result, 'ignored', 'pasif buton');
    r = answer(r.state, r.state.question.answer, 12_000);
    assert.equal(r.result, 'correct');
    assert.equal(r.firstTry, false);
    assert.equal(r.points, 5, 'ipucuyla: temel puan');
    assert.equal(r.state.streak, 0, 'kombo sıfır');
    assert.equal(r.state.hinted, 1);
});

test('Yarış: kombo çarpanı x1→x4, puan maxScoreFor ile tutarlı', () => {
    const mults = [];
    let s = createRace({ mode: 'race', seed: 3, ...cfg(), startMs: 0 });
    for (let i = 0; i < 14; i++) {
        const r = answer(s, s.question.answer, (i + 1) * 1000);
        mults.push(r.multiplier);
        s = r.state;
    }
    assert.deepEqual(mults, [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4]);
    assert.equal(s.score, maxScoreFor(14));
});

test('Zamana karşı: 60 sn biter, her 5 serisinde +3 sn eklenir', () => {
    let s = createRace({ mode: 'timed', seed: 4, ...cfg(), startMs: 0 });
    assert.equal(timeLeftMs(s, 0), TIMED_DURATION_MS);
    let r;
    for (let i = 1; i <= 5; i++) { r = answer(s, s.question.answer, i * 1000); s = r.state; }
    assert.equal(r.timeBonus, true);
    assert.equal(s.bonusMs, 3000);
    assert.equal(timeLeftMs(s, 5000), TIMED_DURATION_MS + 3000 - 5000);
    assert.equal(tick(s, 62_999).finished, false);
    const done = tick(s, 63_000);
    assert.equal(done.finished, true);
    assert.equal(done.finishReason, 'timeout');
    assert.equal(answer(done, done.question.answer, 63_500).result, 'ignored');
});

test('Zamana karşı: süre dolduktan sonra gelen cevap sayılmaz', () => {
    const s = createRace({ mode: 'timed', seed: 4, ...cfg(), startMs: 0 });
    const r = answer(s, s.question.answer, 60_001);
    assert.equal(r.result, 'ignored');
    assert.equal(r.state.finishReason, 'timeout');
});

test('Yarış: 20 doğruda bitiş; alıştırma modunda bitmez ve pist döner', () => {
    const { state: race } = play(createRace({ mode: 'race', seed: 7, ...cfg(), startMs: 0 }), 50);
    assert.equal(race.finished, true);
    assert.equal(race.correct, TRACK_LENGTH);
    assert.equal(race.timestamps.length, TRACK_LENGTH);

    const { state: pr } = play(createRace({ mode: 'practice', seed: 7, ...cfg(), startMs: 0 }), 25);
    assert.equal(pr.finished, false);
    assert.equal(pr.correct, 25);
    assert.equal(trackPosition(pr), 5);
    assert.equal(pr.timestamps.length, 0, 'alıştırmada telemetri tutulmaz');
});

test('Yarış: geri sorularda ipucusuz seri sayılır (günlük görev)', () => {
    let s = createRace({ mode: 'race', seed: 11, ...cfg({ direction: 'desc' }), startMs: 0 });
    ({ state: s } = play(s, 3));
    assert.equal(s.descBestStreak, 3);
    ({ state: s } = answer(s, wrongOf(s.question), 9000));
    assert.equal(s.descStreak, 0);
    ({ state: s } = answer(s, s.question.answer, 10_000));
    assert.equal(s.descStreak, 0, 'ipucuyla bilinen seriye girmez');
    assert.equal(s.descBestStreak, 3);
});

// ── Hayalet ───────────────────────────────────────────────────────────

test('Hayalet: konum ve yenme kuralı (beraberlik yenmek değil)', () => {
    const ghost = Array.from({ length: 20 }, (_, i) => (i + 1) * 1500);   // 30 sn'de bitiriyor
    assert.equal(ghostPosition(ghost, 0), 0);
    assert.equal(ghostPosition(ghost, 1500), 1);
    assert.equal(ghostPosition(ghost, 99_999), 20);

    const fast = play(createRace({ mode: 'race', seed: 2, ...cfg(), startMs: 0 }), 20, 1000).state;
    const slow = play(createRace({ mode: 'race', seed: 2, ...cfg(), startMs: 0 }), 20, 2000).state;
    const tie  = play(createRace({ mode: 'race', seed: 2, ...cfg(), startMs: 0 }), 20, 1500).state;
    assert.equal(beatsGhost(fast, ghost), true);
    assert.equal(beatsGhost(slow, ghost), false);
    assert.equal(beatsGhost(tie, ghost), false);
    assert.equal(beatsGhost(slow, ghost.slice(0, 12)), true, 'bitirmeyen hayaleti bitiren yener');

    const sum = summarize(fast, ghost);
    assert.equal(sum.beatGhost, true);
    assert.equal(sum.stars.ghost, 25);
    assert.equal(sum.stars.base, 100);
    assert.equal(sum.finishMs, 20_000);
});

test('Özet: zamana karşı kombo yıldızı = doğru × ortalama çarpan', () => {
    const { state } = play(createRace({ mode: 'timed', seed: 5, ...cfg(), startMs: 0 }), 6);
    const done = tick(state, 120_000);
    const s = summarize(done);
    // çarpanlar 1,1,1,2,2,2 → ort 1.5 → 6 × 1.5 = 9
    assert.equal(s.stars.combo, 9);
    assert.equal(s.stars.base, 30);
    assert.equal(s.finished, false);
});

// ── Günlük görevler ───────────────────────────────────────────────────

test('Görev: her gün 3 farklı görev, 10 günde tüm kombinasyonlar', () => {
    const seen = new Set();
    for (let d = 20_000; d < 20_010; d++) {
        const q = questsForDay(d);
        assert.equal(new Set(q).size, 3);
        q.forEach(id => assert.ok(QUEST_ORDER.includes(id)));
        seen.add(q.join(','));
    }
    assert.equal(seen.size, 10);
});

test('Görev: gün Türkiye saatiyle 00:00\'da döner', () => {
    // 2026-12-05 21:30 UTC = 2026-12-06 00:30 İstanbul
    const tr = dayNumberFor(new Date(Date.UTC(2026, 11, 5, 21, 30)));
    const before = dayNumberFor(new Date(Date.UTC(2026, 11, 5, 20, 59)));
    assert.equal(tr, Math.floor(Date.UTC(2026, 11, 6) / 86_400_000));
    assert.equal(tr - before, 1);
});

test('Görev: toplam ve en iyi değer doğru birikir, hedefte durur', () => {
    let p = emptyProgress(['forward_correct', 'timed_score', 'finish_race']);
    const race = { mode: 'race', ascCorrect: 10, correct: 10, score: 300, finished: true, descBestStreak: 0 };
    const timed = { mode: 'timed', ascCorrect: 9, correct: 9, score: 80, finished: false, descBestStreak: 0 };
    p = applyRace(p, race);
    assert.deepEqual(p.forward_correct, { current: 10, target: 15, done: false });
    assert.equal(p.timed_score.current, 0, 'yarış modu zamana karşı görevini ilerletmez');
    p = applyRace(p, timed);
    assert.deepEqual(p.forward_correct, { current: 15, target: 15, done: true });
    assert.equal(p.timed_score.current, 80);
    p = applyRace(p, { ...timed, score: 140 });
    assert.deepEqual(p.timed_score, { current: 100, target: 100, done: true });
    assert.equal(p.finish_race.current, 1);
});

// ── Linkler ───────────────────────────────────────────────────────────

const sample = () => {
    const { state } = play(createRace({ mode: 'race', seed: 847291, step: 3, direction: 'desc', startMs: 0 }), 20, 2100);
    return { creatorName: 'Toprak Çağ', creatorVehicle: 'dino_express', step: 3, direction: 'desc',
             seed: 847291, targetScore: state.score, timestamps: state.timestamps };
};

test('Challenge: Türkçe adla gidiş-dönüş, URL\'de bozulmadan', () => {
    const c = sample();
    const url = buildChallengeUrl('https://toprak.doruklu.com/?eski=1#x', c);
    assert.ok(url.startsWith('https://toprak.doruklu.com/?challenge='));
    assert.ok(url.length < 400, `link uzun: ${url.length}`);
    const r = parseLaunch(new URL(url).search);
    assert.equal(r.kind, 'challenge');
    assert.equal(r.challenge.creatorName, 'Toprak Çağ');
    assert.deepEqual(r.challenge.timestamps, c.timestamps);
    assert.equal(r.challenge.finishTimeSec, 42);
});

test('Challenge: bozuk ve manipüle edilmiş linkler asla fırlatmaz, reddedilir', () => {
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const good = JSON.parse(Buffer.from(encodeChallenge(sample()), 'base64url').toString());
    const cases = {
        empty: '',
        decode: '%%%',
        decode2: 'aGVsbG8',                              // geçerli base64, JSON değil
        decode3: Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url'),  // geçersiz UTF-8
        shape: enc([1, 2, 3]),
        version: enc({ ...good, v: 2 }),
        step: enc({ ...good, st: 7 }),
        direction: enc({ ...good, d: 'yukarı' }),
        seed: enc({ ...good, sd: -1 }),
        seed2: enc({ ...good, sd: 2 ** 33 }),
        name: enc({ ...good, n: '   ' }),
        ts_too_fast: enc({ ...good, ts: good.ts.map(() => 50) }),
        ts_type: enc({ ...good, ts: ['2100'] }),
        ts_shape: enc({ ...good, ts: Array(21).fill(2000) }),
        ts_too_long: enc({ ...good, ts: [RACE_MAX + 1] }),
        score_range: enc({ ...good, sc: 999_999 }),
        score_low: enc({ ...good, sc: 1 }),
        too_long: 'A'.repeat(5000),
        proto: enc({ ...good, __proto__: { polluted: true } }),
    };
    for (const [name, raw] of Object.entries(cases)) {
        let r;
        assert.doesNotThrow(() => { r = parseLaunch('?challenge=' + encodeURIComponent(raw)); }, name);
        if (name === 'proto') { assert.equal(r.kind, 'challenge'); assert.equal({}.polluted, undefined); continue; }
        assert.equal(r.kind, 'invalid', `${name} kabul edildi`);
    }
});
const RACE_MAX = 10 * 60_000;

test('Challenge: bilinmeyen araç varsayılana düşer, ad temizlenir ve kısalır', () => {
    const inv = String.fromCharCode(0x202E, 0x200B, 0x0007);
    const r = decodeChallenge(encodeChallenge({ ...sample(), creatorVehicle: 'tank',
        creatorName: `${inv}<img src=x onerror=alert(1)> çok uzun bir isim burada` }));
    assert.equal(r.ok, true);
    assert.equal(r.value.creatorVehicle, 'classic_racer');
    assert.equal(r.value.creatorName, '<img src=x onerror=a');  // metin olarak kalır; UI textContent kullanır
    assert.ok(!/[\u0000-\u001f]/.test(r.value.creatorName));
});

test('Oda kodu: biçim kontrolü ve öncelik', () => {
    const code = 'k7Qm2Zp9xL4vB8nR1tY6wA';
    assert.deepEqual(parseLaunch(`?yaris=${code}`), { kind: 'room', code });
    assert.equal(parseLaunch('?yaris=kisa').kind, 'invalid');
    assert.equal(parseLaunch(`?yaris=${code}'--`).kind, 'invalid');
    assert.equal(parseLaunch('').kind, 'none');
    assert.equal(parseLaunch('?foo=1').kind, 'none');
    assert.equal(parseLaunch(`?yaris=${code}&challenge=xxx`).kind, 'room');
    assert.equal(buildRoomUrl('https://toprak.doruklu.com/?a=1', code), `https://toprak.doruklu.com/?yaris=${code}`);
});

test('Makullük: gerçek bir oyunun kaydı her zaman geçer', () => {
    for (const gap of [LOCK_MS, 700, 3000]) {
        for (let seed = 0; seed < 20; seed++) {
            let s = createRace({ mode: 'race', seed, step: 4, direction: 'mixed', startMs: 0 });
            let t = 0;
            while (!s.finished) {
                t += gap;
                // her 4 soruda bir önce yanlış dene → ipucu yolu da kapsansın
                if (s.qIndex % 4 === 0 && s.wrongTried.length === 0) { ({ state: s } = answer(s, wrongOf(s.question), t)); t += gap; }
                ({ state: s } = answer(s, s.question.answer, t));
            }
            assert.equal(plausibleRun(s.timestamps, s.score), null, `gap ${gap} seed ${seed}`);
        }
    }
});

test('Gerçek saat: kesirli performance.now() ile oynanan yarış link üretebilir', () => {
    // Tarayıcıda bulundu: damgalar kesirliydi, encodeChallenge "ts_type" ile reddetti.
    const t0 = 12345.678901;
    let s = createRace({ mode: 'race', seed: 77, step: 5, direction: 'asc', startMs: t0 });
    // ilk soru LOCK_MS dolmadan cevaplanamaz
    assert.equal(answer(s, s.question.answer, t0 + LOCK_MS - 0.5).result, 'ignored');
    let t = t0;
    while (!s.finished) { t += 401.337; ({ state: s } = answer(s, s.question.answer, t)); }
    assert.ok(s.timestamps.every(Number.isInteger));
    assert.equal(plausibleRun(s.timestamps, s.score), null);
    assert.doesNotThrow(() => encodeChallenge({ creatorName: 'Toprak', creatorVehicle: 'ufo', step: 5,
        direction: 'asc', seed: 77, targetScore: s.score, timestamps: s.timestamps }));
});

test('Zor mod: "60\'a kadar" bayrağı özetten linke, linkten geri taşınır', () => {
    // Bayrak soruları değiştirir; taşınmazsa arkadaş aynı seed'le FARKLI sorular görür.
    const a = questionAt(42, 5, { step: 3, direction: 'asc', hard: true });
    const b = questionAt(42, 5, { step: 3, direction: 'asc', hard: false });
    assert.ok(Array.from({ length: 20 }, (_, i) => questionAt(42, i, { step: 3, direction: 'asc', hard: true }))
        .some(q => q.terms.some(t => t > 30)), 'zor mod 30 üstüne çıkmalı');
    assert.ok(a && b);

    const { state } = play(createRace({ mode: 'race', seed: 42, step: 3, direction: 'asc', hard: true, startMs: 0 }), 20);
    const s = summarize(state);
    assert.equal(s.hard, true);
    const c = { creatorName: 'Toprak', creatorVehicle: 'ufo', step: 3, direction: 'asc', seed: 42,
                hard: s.hard, targetScore: s.score, timestamps: s.timestamps };
    assert.equal(decodeChallenge(encodeChallenge(c)).value.hard, true);
    assert.equal(decodeChallenge(encodeChallenge({ ...c, hard: false })).value.hard, false);
    // Yalnız 3'erde anlamlı: başka adımda bayrak düşer
    assert.equal(decodeChallenge(encodeChallenge({ ...c, step: 5, hard: true })).value.hard, false);
});

// ── Odalar ────────────────────────────────────────────────────────────

const roomFixture = () => {
    const { state } = play(createRace({ mode: 'race', seed: 9, step: 2, direction: 'asc', startMs: 0 }), 20, 1500);
    return {
        found: true, code: 'k7Qm2Zp9xL4vB8nR1tY6wA', creatorName: 'Toprak', creatorVehicle: 'ufo',
        step: 2, direction: 'asc', seed: 9, hard: false, creatorTimestamps: state.timestamps,
        creatorScore: state.score, full: false,
        results: [
            { nickId: '0-3', userName: null, score: 100, correct: 12, finishMs: null },
            { nickId: '2-1', userName: null, score: 400, correct: 20, finishMs: 25_000 },
            { nickId: null, userName: 'Ayşe', score: 380, correct: 20, finishMs: 33_000 },
            { nickId: '9-9', userName: null, score: 1, correct: 1, finishMs: null },          // bozuk takma ad → atlanır
            { nickId: null, userName: String.fromCharCode(0x202E), score: 1, correct: 1, finishMs: null },        // boş ad → atlanır
        ],
    };
};

test('Oda: sunucu cevabı davete dönüşür, bozuksa null', () => {
    const inv = roomToInvite(roomFixture());
    assert.equal(inv.roomCode, 'k7Qm2Zp9xL4vB8nR1tY6wA');
    assert.equal(inv.creatorVehicle, 'ufo');
    assert.equal(inv.finishTimeSec, 30);
    assert.equal(roomToInvite({ found: false }), null);
    assert.equal(roomToInvite(null), null);
    assert.equal(roomToInvite({ ...roomFixture(), code: 'kisa' }), null);
    assert.equal(roomToInvite({ ...roomFixture(), step: 7 }), null);
    assert.equal(roomToInvite({ ...roomFixture(), creatorTimestamps: [1, 2, 3] }), null);
});

test('Oda: sıralama — bitirenler süreye göre, sonra en çok adım; bozuk satırlar atlanır', () => {
    const room = roomFixture();
    const rows = leaderboardRows(room, roomToInvite(room));
    assert.deepEqual(rows.map(r => [r.rank, r.label, r.finishMs, r.correct]), [
        [1, 'Neşeli Panda', 25_000, 20],
        [2, 'Toprak', 30_000, 20],
        [3, 'Ayşe', 33_000, 20],
        [4, 'Hızlı Kartal', null, 12],
    ]);
    assert.equal(rows[1].owner, true);
    assert.equal(rows[0].emoji, '🐼');
});

test('Oda: sunucu hata kodları çocuk diline çevrilir', () => {
    assert.equal(errorCode(new Error('ritim:oda_dolu')), 'oda_dolu');
    assert.equal(errorCode(new Error('Failed to fetch')), 'ag');
    assert.equal(errorCode(null), 'ag');
    assert.match(errorText(new Error('ritim:oda_yok')), /bulunamadı/);
    assert.match(errorText(new Error('ritim:bilinmeyen')), /ters gitti/);
});

test('Takma ad: yalnızca liste kimlikleri', () => {
    assert.deepEqual(nicknameFromId('0-3'), { id: '0-3', name: 'Hızlı Kartal', emoji: '🦅' });
    assert.equal(nicknameFromId('8-0'), null);
    assert.equal(nicknameFromId('<b>'), null);
    assert.equal(sanitizeName(42), null);
});
