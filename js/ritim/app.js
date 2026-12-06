// Ritim Yarışı — sayfa denetleyicisi (ekranlar, akış, DOM).
// Oyun kuralları burada DEĞİL: race.js / questions.js saf modüllerde, test ediliyor.
//
// Güvenlik: linkten gelen hiçbir metin innerHTML'e girmez — tüm dinamik metin textContent / h().

import { STEPS, VEHICLES, vehicleById, NICK_ADJ, NICK_ANIMAL, nicknameFromId, TRACK_LENGTH, LOCK_MS, STARS } from './rules.js';
import { createRace, answer, tick, timeLeftMs, summarize, ghostPosition, trackPosition, currentMultiplier } from './race.js';
import { hintFor } from './questions.js';
import { QUEST_TYPES } from './quests.js';
import { parseLaunch, decodeChallenge, buildChallengeUrl, CHALLENGE_PARAM, ROOM_PARAM } from './link.js';
import { newSeed } from './rng.js';
import { createLocalStore } from './store.js';
import { sfx, unlock, isMuted, setMuted } from './sound.js';

// ── Yardımcılar ───────────────────────────────────────────────────────

const $ = (sel) => document.querySelector(sel);

function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'style') el.style.cssText = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c);
    return el;
}

const STEP_LABEL = { 2: "2'şer", 3: "3'er", 4: "4'er", 5: "5'er", 10: "10'ar" };
const DIR_LABEL = { asc: '⬆️ İleri', desc: '⬇️ Geri', mixed: '🔀 Karışık' };
const MODE_LABEL = { timed: '⏱️ Zamana Karşı', race: '🏁 Yarış', practice: '🌱 Alıştırma' };
const sec = (ms) => (ms / 1000).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const firstName = (s) => (typeof s === 'string' ? s.trim().split(/\s+/)[0] : '') || null;

function show(id) {
    document.querySelectorAll('.scr').forEach(s => { s.hidden = s.id !== id; });
    window.scrollTo(0, 0);
}

let toastTimer = 0;
function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function setCar(el, vehicleId) {
    const v = vehicleById(vehicleId) || VEHICLES[0];
    el.textContent = v.emoji;
    el.classList.toggle('flip', v.flip);
}

const prefs = {
    get() { try { return JSON.parse(localStorage.getItem('ritim_prefs')) || {}; } catch { return {}; } },
    set(p) { try { localStorage.setItem('ritim_prefs', JSON.stringify(p)); } catch { /* yok say */ } },
};

// ── Uygulama durumu ───────────────────────────────────────────────────

const S = {
    who: null,          // { kind:'guest'|'user', name, nick? }
    store: null,
    profile: null,
    cfg: { mode: 'race', step: 2, direction: 'asc', hard: false, ...pickPrefs() },
    invite: null,       // çözülmüş ?challenge= nesnesi
    run: null,          // aktif yarışın kurulumu (ghost dahil)
    race: null,         // race.js durumu
    raf: 0,
    timers: [],
    lastSummary: null,
    lastTimerSec: null,
};

function pickPrefs() {
    const p = prefs.get();
    const out = {};
    if (['timed', 'race', 'practice'].includes(p.mode)) out.mode = p.mode;
    if (STEPS.includes(p.step)) out.step = p.step;
    if (['asc', 'desc', 'mixed'].includes(p.direction)) out.direction = p.direction;
    if (typeof p.hard === 'boolean') out.hard = p.hard;
    return out;
}

// ── Açılış ────────────────────────────────────────────────────────────

const INVITE_KEY = 'ritim_pending_invite';
const launch = parseLaunch(location.search);
// SSO dönüşü: hub token'ı fragment'le teslim eder. Bu sırada URL'ye DOKUNMA (bkz. auth tuzakları #2).
const ssoArrival = /(sso_token|access_token)=/.test(location.hash) || new URLSearchParams(location.search).has('sso_token');

function hasSessionHint() {
    try {
        for (let i = 0; i < localStorage.length; i++) {
            if (/^sb-.+-auth-token$/.test(localStorage.key(i) || '')) return true;
        }
    } catch { /* yok say */ }
    return false;
}

function cleanInviteParams() {
    const u = new URL(location.href);
    u.searchParams.delete(CHALLENGE_PARAM);
    u.searchParams.delete(ROOM_PARAM);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
}

async function boot() {
    wireStatic();

    if (launch.kind === 'challenge') {
        S.invite = launch.challenge;
        // SSO yönlendirmesi query'yi atıyor (CDN auth.js) — giriş turu sırasında daveti sekmede sakla.
        try { sessionStorage.setItem(INVITE_KEY, new URLSearchParams(location.search).get(CHALLENGE_PARAM)); } catch { /* yok say */ }
    } else if (launch.kind === 'room') {
        toast('Yarış odaları çok yakında açılıyor! 🏗️');
    } else if (launch.kind === 'invalid') {
        toast('Bu davet linki bozuk görünüyor. Ana menüye geçtik.');
    }
    if (!ssoArrival && launch.kind !== 'none') cleanInviteParams();

    if (!S.invite) {
        // Giriş turundan dönerken saklanan davet
        try {
            const raw = sessionStorage.getItem(INVITE_KEY);
            const r = raw ? decodeChallenge(raw) : null;
            if (r?.ok) S.invite = r.value;
        } catch { /* yok say */ }
    }

    if (ssoArrival || hasSessionHint()) return startAsUser();
    if (S.invite) return startAsGuest();
    show('scr-landing');
}

async function startAsUser() {
    show('scr-boot');
    document.body.classList.add('has-header');
    let auth, gui;
    try {
        [auth, gui] = await Promise.all([
            import('https://cdn.doruklu.com/auth.js'),
            import('https://cdn.doruklu.com/ui.js'),
        ]);
    } catch (err) {
        console.error('[Ritim] Giriş modülü yüklenemedi:', err);
        document.body.classList.remove('has-header');
        toast('Giriş şu an açılamadı. Misafir olarak oynayabilirsin.');
        return show('scr-landing');
    }
    await auth.initSubdomainAuth('toprak_game', (user, profile) => {
        gui.ui.renderGlobalHeader('Ritim Yarışı');
        S.who = { kind: 'user', name: firstName(profile?.display_name) || firstName(user?.email?.split('@')[0]) || 'Yarışçı' };
        S.store = createLocalStore(`ritim_user_${user.id}_v1`);
        afterIdentity();
    });
}

function startAsGuest() {
    S.store = createLocalStore('ritim_guest_v1');
    let nick = null;
    try { nick = nicknameFromId(localStorage.getItem('ritim_nick')); } catch { /* yok say */ }
    if (!nick) return openNickPicker(afterIdentity);
    S.who = { kind: 'guest', name: nick.name, nick };
    afterIdentity();
}

async function afterIdentity() {
    S.profile = await S.store.getProfile();
    if (S.invite) return openInvite();
    openMenu();
}

// ── Takma ad ──────────────────────────────────────────────────────────

function openNickPicker(done) {
    let cur = S.who?.nick?.id || `${Math.floor(Math.random() * NICK_ADJ.length)}-${Math.floor(Math.random() * NICK_ANIMAL.length)}`;
    const render = () => {
        const [a, b] = cur.split('-').map(Number);
        const n = nicknameFromId(cur);
        $('#nick-preview').replaceChildren(h('span', { class: 'nick-emoji' }, n.emoji), ' ', n.name);
        $('#nick-adj').replaceChildren(...NICK_ADJ.map((w, i) =>
            h('button', { class: 'chip' + (i === a ? ' on' : ''), type: 'button', onclick: () => { cur = `${i}-${b}`; render(); } }, w)));
        $('#nick-animal').replaceChildren(...NICK_ANIMAL.map((x, i) =>
            h('button', { class: 'chip' + (i === b ? ' on' : ''), type: 'button', onclick: () => { cur = `${a}-${i}`; render(); } }, `${x.emoji} ${x.name}`)));
    };
    render();
    $('#btn-nick-ok').onclick = () => {
        try { localStorage.setItem('ritim_nick', cur); } catch { /* yok say */ }
        const nick = nicknameFromId(cur);
        S.who = { kind: 'guest', name: nick.name, nick };
        done();
    };
    show('scr-nick');
}

// ── Davet ─────────────────────────────────────────────────────────────

function openInvite() {
    const c = S.invite;
    setCar($('#inv-car'), c.creatorVehicle);
    $('#inv-title').textContent = `${c.creatorName} sana meydan okudu!`;
    $('#inv-detail').textContent = `${STEP_LABEL[c.step]} ${DIR_LABEL[c.direction]} sayma yarışı`;
    $('#inv-time').textContent = c.finishTimeSec
        ? `${c.creatorName} bitiş çizgisine ${c.finishTimeSec} saniyede vardı. Sen daha hızlı olabilir misin?`
        : `${c.creatorName} ${c.timestamps.length} adım gidebildi. Onu geçebilir misin?`;
    const meEmoji = S.who.nick?.emoji || (vehicleById(S.profile.selectedVehicle) || VEHICLES[0]).emoji;
    $('#inv-me').textContent = `${meEmoji} ${S.who.name}`;
    $('#btn-inv-nick').hidden = S.who.kind !== 'guest';
    show('scr-invite');
}

function dropInvite() {
    S.invite = null;
    try { sessionStorage.removeItem(INVITE_KEY); } catch { /* yok say */ }
}

// ── Menü ──────────────────────────────────────────────────────────────

function openMenu() {
    renderMenu();
    show('scr-menu');
}

function renderMenu() {
    const p = S.profile;
    setCar($('#menu-car'), p.selectedVehicle);
    $('#menu-name').textContent = S.who.name;
    $('#menu-stars').textContent = p.stars;

    document.querySelectorAll('#modes .mode').forEach(b => b.classList.toggle('on', b.dataset.mode === S.cfg.mode));
    $('#steps').replaceChildren(...STEPS.map(s =>
        h('button', { class: 'chip' + (s === S.cfg.step ? ' on' : ''), type: 'button', 'data-step': s }, STEP_LABEL[s])));
    document.querySelectorAll('#dirs .chip').forEach(b => b.classList.toggle('on', b.dataset.dir === S.cfg.direction));
    $('#hard-row').hidden = S.cfg.step !== 3;
    $('#hard').checked = S.cfg.hard;

    const info = $('#mode-info');
    if (S.cfg.mode === 'timed') info.textContent = `60 saniyede kaç adım gidebilirsin? Art arda 5 doğruda +3 saniye! 🚀`;
    else if (S.cfg.mode === 'practice') info.textContent = 'Süre yok, acele yok. Yanlış yaparsan ipucu gelir 💡';
    else {
        const best = S.store.bestFor(p, S.cfg.step, S.cfg.direction);
        info.textContent = best
            ? `👻 Rekorun: ${sec(best.finishMs)} sn — kendi hayaletine karşı yarış!`
            : `İlk yarışın! ${TRACK_LENGTH} doğruda bitiş çizgisi. Rekorunu koy 🏆`;
    }
    renderQuests();
}

function renderQuests() {
    const d = S.profile.daily;
    $('#quest-list').replaceChildren(...d.ids.map(id => {
        const t = QUEST_TYPES[id];
        const pr = d.progress[id];
        const claimed = d.claimed.includes(id);
        const pct = Math.round((pr.current / pr.target) * 100);
        let action;
        if (claimed) action = h('span', { class: 'q-done' }, '✔ Alındı');
        else if (pr.done) action = h('button', { class: 'btn btn-accent btn-small', type: 'button', onclick: () => claim(id) }, `Al +${STARS.dailyQuest}⭐`);
        else action = h('span', { class: 'q-count' }, `${pr.current}/${pr.target}`);
        return h('li', { class: 'quest' + (claimed ? ' claimed' : '') },
            h('span', { class: 'q-ico' }, t.icon),
            h('div', { class: 'q-body' },
                h('div', { class: 'q-text' }, t.text),
                h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${pct}%` }))),
            action);
    }));
}

async function claim(id) {
    const r = await S.store.claimQuest(id);
    S.profile = r.profile;
    if (r.ok) { sfx.unlock(); burst(); toast(`Görev ödülü: +${STARS.dailyQuest} ⭐`); }
    renderMenu();
}

function saveCfg() { prefs.set(S.cfg); }

// ── Garaj ─────────────────────────────────────────────────────────────

function openGarage() {
    renderGarage();
    show('scr-garage');
}

function renderGarage() {
    const p = S.profile;
    $('#garage-stars').textContent = p.stars;
    $('#garage-grid').replaceChildren(...VEHICLES.map(v => {
        const owned = p.unlockedVehicles.includes(v.id);
        const selected = p.selectedVehicle === v.id;
        let btn;
        if (selected) btn = h('div', { class: 'v-state' }, '✅ Seçili');
        else if (owned) btn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => selectVehicle(v.id) }, 'Seç');
        else if (p.stars >= v.price) btn = h('button', { class: 'btn btn-accent', type: 'button', onclick: () => unlockVehicle(v.id) }, `🔓 ${v.price} ⭐`);
        else btn = h('div', { class: 'v-state locked' }, `🔒 ${v.price - p.stars} ⭐ daha`);
        return h('div', { class: 'vcard' + (selected ? ' on' : '') + (owned ? '' : ' locked') },
            h('div', { class: 'v-emoji' + (v.flip ? ' flip' : '') }, v.emoji),
            h('div', { class: 'v-name' }, v.name),
            h('div', { class: 'v-price muted small' }, v.price ? `${v.price} ⭐` : 'Başlangıç aracı'),
            btn);
    }));
}

async function unlockVehicle(id) {
    const r = await S.store.unlockVehicle(id);
    S.profile = r.profile;
    if (r.ok) { sfx.unlock(); burst(); toast(`${vehicleById(id).name} senin! 🎉`); }
    renderGarage();
}

async function selectVehicle(id) {
    S.profile = (await S.store.selectVehicle(id)).profile;
    renderGarage();
}

// ── Oyun ──────────────────────────────────────────────────────────────

function clearTimers() {
    S.timers.forEach(clearTimeout);
    S.timers = [];
    cancelAnimationFrame(S.raf);
}
const later = (fn, ms) => S.timers.push(setTimeout(fn, ms));

function startRace(run) {
    unlock();
    clearTimers();
    S.run = { seed: newSeed(), ghost: null, hard: false, ...run };
    S.race = null;
    S.lastTimerSec = null;

    setCar($('#car-me'), S.profile.selectedVehicle);
    const ghost = S.run.ghost;
    $('#lane-ghost').hidden = !ghost;
    if (ghost) {
        setCar($('#car-ghost'), ghost.vehicle);
        $('#ghost-name').textContent = `👻 ${ghost.name}`;
    }
    placeCar($('#car-me'), 0);
    placeCar($('#car-ghost'), 0);
    $('#hud-timer-ico').textContent = S.run.mode === 'timed' ? '⏱️' : '🕒';
    $('#hud-timer').textContent = S.run.mode === 'timed' ? '60' : '0,0';
    $('#hud-score').textContent = '0';
    setCombo(1, false);
    $('#q-dir').textContent = '';
    $('#q-terms').replaceChildren();
    $('#options').replaceChildren();
    $('#hint').hidden = true;
    $('#btn-practice-end').hidden = S.run.mode !== 'practice';
    show('scr-game');

    // 3-2-1 geri sayım
    const cd = $('#countdown');
    cd.hidden = false;
    const steps = ['3', '2', '1', 'BAŞLA!'];
    steps.forEach((t, i) => later(() => {
        cd.textContent = t;
        cd.classList.remove('pop'); void cd.offsetWidth; cd.classList.add('pop');
        if (i < 3) sfx.tick(); else sfx.go();
    }, i * 700));
    later(() => {
        cd.hidden = true;
        const { mode, seed, step, direction, hard } = S.run;
        S.race = createRace({ mode, seed, step, direction, hard, choices: 4, startMs: performance.now() });
        renderQuestion();
        S.raf = requestAnimationFrame(frame);
    }, steps.length * 700);
}

function placeCar(el, pos) {
    el.style.setProperty('--p', pos);
}

function setCombo(m, pulse) {
    const el = $('#hud-combo');
    el.textContent = `x${m}`;
    el.dataset.level = m;
    if (pulse) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }
}

function renderQuestion() {
    const q = S.race.question;
    $('#q-dir').textContent = `${q.dir === 'asc' ? '⬆️ İleri' : '⬇️ Geri'} · ${STEP_LABEL[q.step]}`;
    $('#q-terms').replaceChildren(...q.terms.flatMap((t, i) => [
        i ? h('span', { class: 'arrow' }, '→') : null,
        i === q.blank ? h('span', { class: 'term blank', id: 'blank' }, '?') : h('span', { class: 'term' }, String(t)),
    ].filter(Boolean)));
    $('#options').replaceChildren(...q.options.map((o, i) =>
        h('button', { class: 'opt', type: 'button', 'data-v': o, 'aria-label': `${i + 1}. şık: ${o}` }, String(o))));
    $('#options').classList.remove('locked');
    $('#hint').hidden = true;
}

function onOption(btn) {
    if (!S.race || S.race.finished || btn.disabled) return;
    const v = Number(btn.dataset.v);
    const now = performance.now();
    const q = S.race.question;
    const r = answer(S.race, v, now);
    S.race = r.state;
    if (r.result === 'ignored') return;

    if (r.result === 'wrong') {
        sfx.wrong();
        btn.disabled = true;
        btn.classList.add('wrong');
        btn.classList.remove('shake'); void btn.offsetWidth; btn.classList.add('shake');
        const hint = $('#hint');
        hint.textContent = `💡 ${hintFor(q)}`;
        hint.hidden = false;
        setCombo(1, false);
        return;
    }

    // Doğru: 400 ms boyunca butonlar kilitli, boşluk dolu gösterilir, sonra yeni soru.
    btn.classList.add('right');
    $('#options').classList.add('locked');
    const blank = $('#blank');
    if (blank) { blank.textContent = String(q.answer); blank.classList.add('filled'); }
    sfx.correct();
    if (r.comboUp) sfx.combo();
    if (r.timeBonus) { sfx.turbo(); turbo(); }
    floatText(btn, `+${r.points}`);

    $('#hud-score').textContent = S.race.score;
    setCombo(currentMultiplier(S.race.streak), r.comboUp);
    placeCar($('#car-me'), trackPosition(S.race));

    if (S.race.finished) return endRace();
    later(() => { if (S.race && !S.race.finished) renderQuestion(); }, LOCK_MS);
}

function frame() {
    if (!S.race) return;
    const now = performance.now();
    const wasFinished = S.race.finished;
    S.race = tick(S.race, now);
    const elapsed = now - S.race.startMs;

    if (S.run.mode === 'timed') {
        const left = Math.ceil(timeLeftMs(S.race, now) / 1000);
        if (left !== S.lastTimerSec) {
            S.lastTimerSec = left;
            $('#hud-timer').textContent = left;
            $('#hud-timer').parentElement.classList.toggle('warn', left <= 10);
            if (left <= 5 && left > 0) sfx.tick();
        }
    } else {
        $('#hud-timer').textContent = sec(elapsed);
    }
    if (S.run.ghost) placeCar($('#car-ghost'), ghostPosition(S.run.ghost.timestamps, elapsed));

    if (!wasFinished && S.race.finished) return endRace();
    S.raf = requestAnimationFrame(frame);
}

function quitRace() {
    clearTimers();
    $('#countdown').hidden = true;
    S.race = null;
    if (S.invite) return openInvite();
    openMenu();
}

function endPractice() {
    if (!S.race) return;
    S.race = { ...S.race, finished: true, finishReason: 'abandoned', endMs: performance.now() };
    endRace();
}

async function endRace() {
    clearTimers();
    const sum = summarize(S.race, S.run.ghost?.timestamps || null);
    S.lastSummary = sum;
    let rec = null;
    try {
        rec = await S.store.recordRace(sum);
        S.profile = rec.profile;
    } catch (err) {
        console.error('[Ritim] Sonuç kaydedilemedi:', err);
    }
    if (sum.finished || sum.beatGhost) sfx.fanfare();
    if (sum.beatGhost || rec?.newBest) burst();
    renderResult(sum, rec);
    // Bitiş çizgisinde arabanın son adımı görünsün diye kısa bir an bekle
    setTimeout(() => show('scr-result'), sum.finished ? 600 : 0);
}

function renderResult(sum, rec) {
    const titles = {
        finish:    ['🏁', 'Bitiş çizgisi!'],
        timeout:   ['⏱️', 'Süre doldu!'],
        abandoned: ['🌱', S.run.mode === 'practice' ? 'Harika alıştırma!' : 'Yarış bitti'],
    };
    const [emoji, title] = titles[sum.finishReason] || titles.abandoned;
    $('#res-emoji').textContent = emoji;
    $('#res-title').textContent = title;
    $('#res-score').textContent = sum.score;
    $('#res-correct').textContent = sum.correct;
    $('#res-streak').textContent = sum.bestStreak;
    $('#res-time').textContent = `${sec(sum.finishMs ?? sum.elapsedMs)} sn`;

    const g = S.run.ghost;
    const gl = $('#res-ghost');
    gl.hidden = !g;
    if (g) gl.textContent = sum.beatGhost
        ? `🎉 ${g.name} hayaletini geçtin! +${STARS.beatGhost} ⭐`
        : `👻 ${g.name} bu sefer önde. Bir daha dene!`;
    $('#res-best').hidden = !rec?.newBest;

    $('#res-stars').textContent = sum.stars.total;
    const parts = [`${sum.correct} doğru × ${STARS.perCorrect} = ${sum.stars.base}`];
    if (sum.stars.combo) parts.push(`kombo +${sum.stars.combo}`);
    if (sum.stars.ghost) parts.push(`hayalet +${sum.stars.ghost}`);
    $('#res-breakdown').textContent = parts.join(' · ');

    $('#res-quests').replaceChildren(...(rec?.questsCompleted || []).map(id =>
        h('li', {}, `✅ Görev tamam: ${QUEST_TYPES[id].text} — menüden ödülünü al!`)));

    const canShare = sum.mode === 'race' && sum.timestamps.length > 0;
    const share = $('#btn-share');
    share.hidden = !canShare;
    share.textContent = S.run.ghost && S.invite ? '📨 Cevabını gönder' : '📨 Arkadaşına meydan oku';
    $('#share-box').hidden = true;
}

async function shareChallenge() {
    const s = S.lastSummary;
    let url;
    try {
        url = buildChallengeUrl(location.origin + location.pathname, {
            creatorName: S.who.name, creatorVehicle: S.profile.selectedVehicle, step: s.step,
            direction: s.direction, seed: s.seed, targetScore: s.score, timestamps: s.timestamps,
        });
    } catch (err) {
        console.error('[Ritim] Link üretilemedi:', err);
        return toast('Bu yarıştan link üretilemedi.');
    }
    const text = `${S.who.name} sana ${STEP_LABEL[s.step]} sayma yarışında meydan okuyor! 🏁`;
    if (navigator.share) {
        try { await navigator.share({ title: 'Ritim Yarışı', text, url }); return; }
        catch (err) { if (err?.name === 'AbortError') return; }
    }
    try {
        await navigator.clipboard.writeText(url);
        toast('Link kopyalandı! Arkadaşına yapıştır 📋');
    } catch {
        const box = $('#share-box');
        box.hidden = false;
        const inp = $('#share-url');
        inp.value = url;
        inp.focus();
        inp.select();
    }
}

function again() {
    const r = S.run;
    // Davet yarışı: aynı sorular, aynı hayalet. Diğerleri: yeni sorular.
    if (S.invite && r.ghost) return startRace({ ...r });
    startFromMenu();
}

function startFromMenu() {
    const { mode, step, direction, hard } = S.cfg;
    let ghost = null;
    if (mode === 'race') {
        const best = S.store.bestFor(S.profile, step, direction);
        if (best) ghost = { timestamps: best.timestamps, vehicle: S.profile.selectedVehicle, name: 'Rekorun' };
    }
    startRace({ mode, step, direction, hard: step === 3 && hard, ghost });
}

// ── Efektler ──────────────────────────────────────────────────────────

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function floatText(anchor, text) {
    const r = anchor.getBoundingClientRect();
    const el = h('span', { class: 'float', style: `left:${r.left + r.width / 2}px;top:${r.top}px` }, text);
    document.body.append(el);
    setTimeout(() => el.remove(), 900);
}

function burst(n = 28) {
    if (reducedMotion()) return;
    const colors = ['#facc15', '#38bdf8', '#f472b6', '#4ade80', '#fb923c', '#a78bfa'];
    const layer = $('#fx');
    for (let i = 0; i < n; i++) {
        const c = h('span', { class: 'confetti', style:
            `left:${50 + (Math.random() - 0.5) * 30}%;background:${colors[i % colors.length]};` +
            `--dx:${(Math.random() - 0.5) * 140}vw;--dy:${-30 - Math.random() * 50}vh;--r:${Math.random() * 720}deg;` +
            `animation-delay:${Math.random() * 0.15}s` });
        layer.append(c);
        setTimeout(() => c.remove(), 1600);
    }
}

function turbo() {
    burst(18);
    const t = $('#track');
    t.classList.remove('turbo'); void t.offsetWidth; t.classList.add('turbo');
    floatText($('#hud-timer'), '+3 sn 🚀');
}

// ── Olay bağlama ──────────────────────────────────────────────────────

function wireStatic() {
    const mute = $('#mute-btn');
    const syncMute = () => {
        mute.textContent = isMuted() ? '🔇' : '🔊';
        mute.setAttribute('aria-label', isMuted() ? 'Sesi aç' : 'Sesi kapat');
    };
    syncMute();
    mute.onclick = () => { setMuted(!isMuted()); unlock(); syncMute(); if (!isMuted()) sfx.correct(); };
    document.addEventListener('pointerdown', unlock, { once: true });

    $('#btn-login').onclick = () => startAsUser();
    $('#btn-guest').onclick = () => startAsGuest();

    $('#btn-inv-start').onclick = () => {
        const c = S.invite;
        startRace({ mode: 'race', step: c.step, direction: c.direction, seed: c.seed,
                    ghost: { timestamps: c.timestamps, vehicle: c.creatorVehicle, name: c.creatorName } });
    };
    $('#btn-inv-menu').onclick = () => { dropInvite(); openMenu(); };
    $('#btn-inv-nick').onclick = () => openNickPicker(openInvite);

    $('#modes').onclick = (e) => {
        const b = e.target.closest('.mode');
        if (!b) return;
        S.cfg.mode = b.dataset.mode; saveCfg(); renderMenu();
    };
    $('#steps').onclick = (e) => {
        const b = e.target.closest('[data-step]');
        if (!b) return;
        S.cfg.step = Number(b.dataset.step); saveCfg(); renderMenu();
    };
    $('#dirs').onclick = (e) => {
        const b = e.target.closest('[data-dir]');
        if (!b) return;
        S.cfg.direction = b.dataset.dir; saveCfg(); renderMenu();
    };
    $('#hard').onchange = (e) => { S.cfg.hard = e.target.checked; saveCfg(); };
    $('#btn-start').onclick = () => startFromMenu();
    $('#btn-garage').onclick = () => openGarage();
    $('#btn-garage-back').onclick = () => openMenu();

    $('#options').onclick = (e) => {
        const b = e.target.closest('.opt');
        if (b) onOption(b);
    };
    $('#btn-quit').onclick = () => quitRace();
    $('#btn-practice-end').onclick = () => endPractice();

    $('#btn-share').onclick = () => shareChallenge();
    $('#btn-again').onclick = () => again();
    $('#btn-menu').onclick = () => { dropInvite(); openMenu(); };

    // Masaüstü (Dell): 1-4 tuşlarıyla şık seçimi
    document.addEventListener('keydown', (e) => {
        if ($('#scr-game').hidden || e.repeat) return;
        const i = Number(e.key) - 1;
        const opts = document.querySelectorAll('#options .opt');
        if (i >= 0 && i < opts.length) onOption(opts[i]);
        if (e.key === 'Escape') quitRace();
    });
}

boot();
