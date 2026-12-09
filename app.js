'use strict';

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HAN = /\p{Script=Han}/u;
const hanChars = s => [...(s || '')].filter(c => HAN.test(c));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- storage ---------- */
const KEY = 'hanzi-cards-v1';
let db;

function load() {
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
  if (!db || !Array.isArray(db.decks) || !Array.isArray(db.cards)) db = seed();
  migrate();
  save();
}

// Brings data saved by older versions up to the current shape.
function migrate() {
  if (!Array.isArray(db.topics)) db.topics = DEFAULT_TOPICS.slice();
  if (!Array.isArray(db.texts)) db.texts = [];
  if (!Array.isArray(db.talks)) db.talks = [];
  // the first version of the conversation page kept one dialog under its own key
  try {
    const old = JSON.parse(localStorage.getItem('hanzi-talk'));
    if (Array.isArray(old) && old.length) db.talks.push({ id: uid(), created: Date.now(), updated: Date.now(), msgs: old });
    localStorage.removeItem('hanzi-talk');
  } catch {}
  for (const c of db.cards) {
    if (c.last === undefined) continue;
    // before the answer history existed only the last answer was kept;
    // cards shown as "трудная" then stay marked
    if (!Array.isArray(c.history)) c.history = [c.last];
    if (c.last === 'bad') c.hardMark = true;
    delete c.last;
  }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('Не получилось сохранить: ' + e.message); }
}
function seed() {
  const id = uid(), t = Date.now();
  return {
    decks: [{ id, name: 'Первые слова', created: t }],
    cards: [
      { id: uid(), deckId: id, hanzi: '你好', pinyin: 'nǐ hǎo', translation: 'привет, здравствуй', note: '', created: t },
      { id: uid(), deckId: id, hanzi: '谢谢', pinyin: 'xiè xie', translation: 'спасибо', note: '', created: t + 1 },
      { id: uid(), deckId: id, hanzi: '我爱你', pinyin: 'wǒ ài nǐ', translation: 'я тебя люблю', note: '', created: t + 2 },
    ],
  };
}
const prefs = (() => { try { return JSON.parse(localStorage.getItem('hanzi-prefs')) || {}; } catch { return {}; } })();
function savePrefs() { try { localStorage.setItem('hanzi-prefs', JSON.stringify(prefs)); } catch {} }

const deckById = id => db.decks.find(d => d.id === id);
const cardsOf = id => db.cards.filter(c => c.deckId === id).sort((a, b) => a.created - b.created);

/* ---------- hard cards ---------- */
// A card is hard when it was forgotten at least HARD_MISSES times in its last HARD_WINDOW
// answers, or when marked by hand. Unmarking also clears the answer history, so an old
// streak of mistakes doesn't mark it again right away.
const HARD_WINDOW = 5, HARD_MISSES = 2;
const recentMisses = c => (c.history || []).slice(-HARD_WINDOW).filter(r => r === 'bad').length;
const autoHard = c => recentMisses(c) >= HARD_MISSES;
const isHard = c => !!c.hardMark || autoHard(c);
function setHard(c, on) {
  if (on) c.hardMark = true;
  else { delete c.hardMark; c.history = []; }
}
function recordAnswer(c, ok) {
  c.history = [...(c.history || []), ok ? 'ok' : 'bad'].slice(-20);
}
function hardReason(c) {
  if (c.hardMark) return 'отмечена вручную';
  if (autoHard(c)) return `${recentMisses(c)} раза «Не помню» в последних ${HARD_WINDOW} ответах`;
  return '';
}
const HARD_HELP = `<b>Когда карточка становится трудной.</b> Сама — если в последних ${HARD_WINDOW} ответах
  в учёбе было ${HARD_MISSES} или больше «Не помню». Когда ошибок в последних ${HARD_WINDOW} ответах станет меньше,
  метка снимется сама. Ещё карточку можно отметить трудной вручную — такая метка сама не снимается.<br>
  <b>Снять метку</b> — она исчезнет, а счёт ответов начнётся заново.<br>
  <b>Зачем.</b> Трудные видно в списке, и их можно учить отдельно: «Учить» → «Трудные».`;

/* ---------- topics (one list shared by all decks) ---------- */
const DEFAULT_TOPICS = ['еда', 'семья', 'время', 'покупки', 'транспорт', 'погода', 'учёба', 'работа', 'дом',
  'тело и здоровье', 'город и места', 'хобби', 'чувства', 'числа', 'служебные слова'];
const normTopic = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 30);
// Adds topics to the shared list and returns them normalised.
function addTopics(list) {
  const out = [...new Set(list.map(normTopic).filter(Boolean))];
  for (const t of out) if (!db.topics.includes(t)) db.topics.push(t);
  return out;
}
// [[topic, number of cards]] for topics used by these cards, in the shared list's order.
function topicCounts(cards) {
  const m = new Map();
  cards.forEach(c => (c.topics || []).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
  return db.topics.filter(t => m.has(t)).map(t => [t, m.get(t)]);
}

/* ---------- sheets and "?" help ---------- */
// A bottom sheet: "Закрыть" on the left, a title, an optional action on the right.
function openSheet(titleHtml) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `
    <div class="sheet" role="dialog">
      <div class="sheet-head"><button class="link" type="button" data-close>Закрыть</button><b>${titleHtml}</b><span class="sheet-right"></span></div>
      <div class="sheet-body"></div>
    </div>`;
  document.body.append(ov);
  document.body.style.overflow = 'hidden';
  const close = () => { ov.remove(); if (!document.querySelector('.overlay')) document.body.style.overflow = ''; };
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
  const setRight = (label, fn) => {
    const right = $('.sheet-right', ov);
    right.innerHTML = label ? `<button class="link strong" type="button">${esc(label)}</button>` : '';
    if (label) right.firstChild.onclick = fn;
  };
  return { ov, body: $('.sheet-body', ov), close, setRight };
}

// A "?" button and its hidden explanation; the one document-level handler below toggles all of them.
let helpSeq = 0;
function helpParts(html) {
  const id = 'help' + ++helpSeq;
  return {
    btn: `<button class="help" type="button" data-help="${id}" aria-controls="${id}" aria-expanded="false" aria-label="Что это значит?">?</button>`,
    box: `<div class="help-text" id="${id}" hidden>${html}</div>`,
  };
}
document.addEventListener('click', e => {
  const q = e.target.closest('[data-help]');
  if (!q) return;
  e.preventDefault();
  const box = document.getElementById(q.dataset.help);
  if (!box) return;
  box.hidden = !box.hidden;
  q.classList.toggle('on', !box.hidden);
  q.setAttribute('aria-expanded', String(!box.hidden));
});

/* ---------- dictionary (HSK 1–9 words, sorted by frequency) ---------- */
let DICT = null, dictMap = null, dictPromise = null;
const pyKey = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/v/g, 'u').replace(/[^a-z]/g, '');

function loadDict() {
  return dictPromise ||= fetch('dict.txt').then(r => r.text()).then(t => {
    DICT = t.split('\n').filter(Boolean).map(l => {
      const [w, py, lv, en] = l.split('\t');
      return { w, py, lv: +lv, en, k: pyKey(py) };
    });
    dictMap = new Map(DICT.map(e => [e.w, e]));
    return DICT;
  }).catch(e => { dictPromise = null; throw e; });
}

function searchDict(q) {
  q = q.trim();
  if (!q || !DICT) return [];
  if (HAN.test(q)) {
    const exact = [], start = [], cont = [];
    for (const e of DICT) {
      if (e.w === q) exact.push(e);
      else if (e.w.startsWith(q)) start.push(e);
      else if (e.w.includes(q)) cont.push(e);
    }
    const res = [...exact, ...start, ...cont].slice(0, 40);
    if (!exact.length) res.unshift({ w: q, py: toPinyin(q), lv: 0, en: '', custom: true });
    return res;
  }
  const k = pyKey(q);
  if (!k) return [];
  const exact = [], start = [], en = [];
  const enRe = q.length >= 3 ? new RegExp('\\b' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  for (const e of DICT) {
    if (e.k === k) exact.push(e);
    else if (e.k.startsWith(k)) { if (start.length < 40) start.push(e); }
    else if (enRe && en.length < 15 && enRe.test(e.en)) en.push(e);
  }
  return [...exact, ...start, ...en].slice(0, 50);
}

// English from the built-in dictionary (CC-CEDICT via the HSK list): instant and offline.
// dict.txt cuts glosses at 80 characters, so drop a meaning that was cut in half.
function dictEn(h) {
  const en = dictMap && dictMap.get(h)?.en;
  if (!en) return '';
  return en.length >= 80 && en.includes(';') ? en.slice(0, en.lastIndexOf(';')) : en;
}

function toPinyin(h) {
  const e = dictMap && dictMap.get(h);
  if (e) return e.py;
  try { return window.pinyinPro ? pinyinPro.pinyin(h) : ''; } catch { return ''; }
}

/* ---------- translation (Google, fallback MyMemory) ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Google refuses bursts of parallel requests, so every Google request goes through
// one queue: one at a time with a short gap, and up to 3 retries with a growing pause.
const GOOGLE_GAP_MS = 150;
let googleChain = Promise.resolve();
function inGoogleQueue(fn) {
  const p = googleChain.then(fn, fn);
  googleChain = p.catch(() => {}).then(() => sleep(GOOGLE_GAP_MS));
  return p;
}

async function googleOnce(text, from) {
  let r;
  try {
    r = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=ru&dt=t&dt=at&q=' + encodeURIComponent(text),
      window.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(10000) } : {});
  } catch {
    // a refused request (e.g. 429) often arrives without CORS headers, so fetch only sees a network error
    throw new Error(navigator.onLine === false ? 'нет сети' : 'Google не ответил');
  }
  if (!r.ok) throw new Error('Google: ошибка ' + r.status);
  const j = await r.json();
  const alts = Array.isArray(j[5]) && j[5].length === 1 ? (j[5][0][2] || []).filter(Array.isArray).map(a => a[0]) : [];
  return { main: j[0].map(x => x[0]).join('').trim(), alts };
}

async function googleTranslate(text, from) {
  let err;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(600 * 2 ** (attempt - 1)); // 0.6 s, 1.2 s, 2.4 s
    try { return await inGoogleQueue(() => googleOnce(text, from)); }
    catch (e) { err = e; if (e.message === 'нет сети') break; }
  }
  throw err;
}

async function myMemory(text) {
  const r = await fetch('https://api.mymemory.translated.net/get?langpair=zh-CN|ru&q=' + encodeURIComponent(text));
  const j = await r.json();
  return (j.responseData?.translatedText || '').trim();
}

// MyMemory is a memory of human translations (subtitles, documents), so for single words it
// often returns junk: "Эм-м-м...", "RAW", "ЭЛЕКТРОМОНТАЖНИКА", half a sentence. Empty beats junk.
function cleanMyMemory(s) {
  s = (s || '').trim().replace(/(\.{3}|…)+$/, '').replace(/[.!]+$/, '').trim();
  if (!/[а-яё]/i.test(s)) return '';                          // nothing Russian
  if (/[a-z]/i.test(s)) return '';                             // Latin mixed in
  if (s.length > 1 && s === s.toUpperCase()) return '';        // ALL CAPS
  if (s.length > 40 || s.split(/\s+/).length > 4) return '';  // a sentence, not a word
  if (/(\p{L})-\1/iu.test(s)) return '';                       // stammering "м-м-м"
  return s;
}

// Lower-case a capitalised first letter ("Открыть" → "открыть") but leave ALL CAPS alone.
const lowerFirst = s => /^\p{Lu}\p{Ll}/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;

// The dictionary capitalises only proper nouns, so "Мать" → "мать" but "Пекин" stays.
function fixCase(h, s) {
  const e = dictMap && dictMap.get(h);
  return !e || /^[a-z(]/.test(e.en) ? lowerFirst(s) : s;
}

// Google translates single words through English, so 火车 ("train") can come back as
// "тренироваться". When Google offers several variants, MyMemory picks between them.
// skipGoogle: Google is already refusing us, so go straight to MyMemory.
// onGoogle(main): called as soon as Google answers, before the slower MyMemory check.
async function translateWord(h, { skipGoogle = false, onGoogle = null } = {}) {
  const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[.。!]+$/, '').trim();
  let g = null, gErr = null, mm = '';
  if (!skipGoogle) { try { g = await googleTranslate(h, 'zh-CN'); } catch (e) { gErr = e; } }
  if (g && onGoogle) onGoogle(fixCase(h, g.main));
  if (!g || g.alts.length > 1) { try { mm = cleanMyMemory(await myMemory(h)); } catch {} }
  let main;
  if (g) main = (mm && g.alts.find(a => norm(a) === norm(mm))) || g.main;
  else if (mm) main = mm;
  else throw gErr || new Error(skipGoogle ? 'Google не ответил' : 'перевод не найден');
  main = fixCase(h, main);
  const alts = (g?.alts || []).map(a => fixCase(h, a)).filter(a => norm(a) !== norm(main));
  return { main, alts, source: g ? 'google' : 'mymemory' };
}

// Google's free endpoint starts refusing an address after many requests in a row, so a
// list goes in batches: words joined by newlines in one request, one translated line each.
const BATCH_CHARS = 1500; // keeps the request URL short
function makeBatches(words) {
  const batches = [];
  let cur = [], len = 0;
  for (const w of words) {
    const l = encodeURIComponent(w).length + 3;
    if (cur.length && len + l > BATCH_CHARS) { batches.push(cur); cur = []; len = 0; }
    cur.push(w);
    len += l;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
async function googleBatch(words) {
  const { main } = await googleTranslate(words.join('\n'), 'zh-CN');
  const lines = main.split('\n').map(s => s.trim().replace(/[.。]+$/, ''));
  if (lines.length !== words.length) throw new Error('Google перепутал строки');
  return lines.map((s, i) => s && !HAN.test(s) ? fixCase(words[i], s) : ''); // '' = left untranslated
}

/* ---------- speech ---------- */
function speak(text) {
  if (!('speechSynthesis' in window)) return toast('Озвучка не поддерживается');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.8;
  const v = speechSynthesis.getVoices().find(v => /^zh[-_](CN|Hans)/i.test(v.lang));
  if (v) u.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

/* ---------- stroke order (Hanzi Writer) ---------- */
function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function makeWriter(el, ch, size, opts = {}) {
  el.classList.add('tian');
  el.style.width = el.style.height = size + 'px';
  if (!window.HanziWriter) { el.classList.add('nodata'); el.textContent = ch; return null; }
  const w = HanziWriter.create(el, ch, {
    width: size, height: size, padding: Math.round(size * 0.07),
    showOutline: true,
    strokeColor: css('--ink'), radicalColor: css('--accent'), outlineColor: css('--outline'),
    drawingColor: css('--accent'), highlightColor: css('--good'),
    strokeAnimationSpeed: 1.1, delayBetweenStrokes: 220,
    onLoadCharDataError: () => {
      el.classList.add('nodata');
      el.innerHTML = `<span lang="zh" style="font-size:${Math.round(size * 0.6)}px">${esc(ch)}</span>`;
      w._failed = true;
    },
    ...opts,
  });
  return w;
}

let animToken = 0;
async function animateAll(writers) {
  const my = ++animToken;
  writers = writers.filter(w => w && !w._failed);
  writers.forEach(w => w.hideCharacter());
  for (const w of writers) {
    if (my !== animToken) return;
    await Promise.race([
      new Promise(r => w.animateCharacter({ onComplete: r })),
      new Promise(r => setTimeout(r, 15000)),
    ]);
  }
}

/* ---------- routing ---------- */
const app = $('#app');
window.addEventListener('hashchange', render);

function render() {
  animToken++;
  stopRecording(true); // leaving the conversation page must not leave the microphone on
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'deck' && deckById(id)) renderDeck(id);
  else if (name === 'study' && deckById(id)) renderStudy(id);
  else if (name === 'talk' && id && talkById(id)) renderTalk(id);
  else if (name === 'talk') renderTalkList();
  else renderHome();
  window.scrollTo(0, 0);
}

// Redraw the current screen after a change (card edited, deleted, added) without
// jumping to the top of the list.
function rerender() {
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

/* ---------- home ---------- */
function renderHome() {
  app.innerHTML = `
    <header class="top"><div class="top-in"><h1>Карточки<span class="cn">汉字</span></h1></div></header>
    <main class="wrap">
      <a class="talk-entry" href="#/talk">
        <span class="talk-entry-icon">🎙</span>
        <span><b>Разговоры</b><br><span class="muted">поговори с ботом голосом, он исправит ошибки</span></span>
      </a>
      <div class="decks">
        ${db.decks.map(d => {
          const cs = cardsOf(d.id), n = cs.length;
          return `<a class="deck" href="#/deck/${d.id}">
            <div class="deck-preview" lang="zh">${esc(cs.slice(0, 5).map(c => c.hanzi).join(' '))}</div>
            <div class="deck-name">${esc(d.name)}</div>
            <div class="deck-meta">${n} ${plural(n, 'карточка', 'карточки', 'карточек')}</div>
          </a>`;
        }).join('')}
      </div>
      <button class="btn wide ghost" id="newDeck">+ Новый набор</button>
      <section class="backup">
        <h3>Резервная копия</h3>
        <p>Карточки хранятся на этом телефоне. Иногда сохраняй копию в «Файлы», чтобы ничего не потерять.</p>
        <div class="row">
          <button class="btn small" id="exp">Сохранить копию</button>
          <label class="btn small ghost">Загрузить копию<input type="file" accept=".json,application/json" id="imp" hidden></label>
        </div>
      </section>
    </main>`;
  $('#newDeck').onclick = () => {
    const name = prompt('Название набора', 'Новый набор');
    if (!name || !name.trim()) return;
    const d = { id: uid(), name: name.trim(), created: Date.now() };
    db.decks.push(d);
    save();
    location.hash = '#/deck/' + d.id;
  };
  $('#exp').onclick = exportData;
  $('#imp').onchange = e => importData(e.target.files[0]);
}

async function exportData() {
  const json = JSON.stringify({
    app: 'hanzi-cards', version: 2, exported: new Date().toISOString(),
    decks: db.decks, cards: db.cards, topics: db.topics, texts: db.texts, talks: db.talks,
  }, null, 1);
  const name = `hanzi-cards-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function importData(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.decks) || !Array.isArray(data.cards)) throw new Error('не тот формат');
    const deckIds = new Set(db.decks.map(d => d.id)), cardIds = new Set(db.cards.map(c => c.id));
    const newDecks = data.decks.filter(d => d && d.id && !deckIds.has(d.id));
    const newCards = data.cards.filter(c => c && c.id && c.hanzi && !cardIds.has(c.id));
    const textIds = new Set(db.texts.map(t => t.id));
    const newTexts = (Array.isArray(data.texts) ? data.texts : []).filter(t => t && t.id && Array.isArray(t.paragraphs) && !textIds.has(t.id));
    db.decks.push(...newDecks);
    db.cards.push(...newCards);
    db.texts.push(...newTexts);
    const talkIds = new Set(db.talks.map(t => t.id));
    const newTalks = (Array.isArray(data.talks) ? data.talks : []).filter(t => t && t.id && Array.isArray(t.msgs) && !talkIds.has(t.id));
    db.talks.push(...newTalks);
    addTopics(Array.isArray(data.topics) ? data.topics : []);
    migrate(); // cards from an older backup may still have the old fields
    save();
    render();
    toast(`Добавлено: ${newCards.length} ${plural(newCards.length, 'карточка', 'карточки', 'карточек')}`
      + (newTexts.length ? `, ${newTexts.length} ${plural(newTexts.length, 'текст', 'текста', 'текстов')}` : '')
      + (newTalks.length ? `, ${newTalks.length} ${plural(newTalks.length, 'разговор', 'разговора', 'разговоров')}` : ''));
  } catch (e) {
    toast('Не получилось прочитать файл: ' + e.message);
  }
}

/* ---------- deck ---------- */
// Per deck: search text, topic filter and the set of picked cards (null = not picking).
// Kept while the list is redrawn after an edit.
const deckView = {};
const deckState = id => (deckView[id] ||= { q: '', topic: '', sel: null });
const NO_TOPIC = '\u0000none';

// A card matches by characters, by pinyin without tones ("hao" finds 你好)
// or by a piece of its Russian or English translation.
function cardMatches(c, q) {
  q = q.trim().toLowerCase().replace(/ё/g, 'е');
  if (!q) return true;
  if (HAN.test(q)) return c.hanzi.includes(q);
  const k = pyKey(q);
  if (k && pyKey(c.pinyin || '').includes(k)) return true;
  return [c.translation, c.en].some(t => (t || '').toLowerCase().replace(/ё/g, 'е').includes(q));
}

function renderDeck(id) {
  const d = deckById(id), cs = cardsOf(id), v = deckState(id);
  const hardCount = cs.filter(isHard).length;
  const front = prefs.front || 'hanzi';
  const topics = topicCounts(cs);
  const noTopic = cs.filter(c => !(c.topics || []).length);
  const texts = db.texts.filter(t => t.deckId === id).sort((a, b) => b.created - a.created);
  if (v.topic && v.topic !== NO_TOPIC && !topics.some(([t]) => t === v.topic)) v.topic = '';
  const picking = !!v.sel;
  const help = helpParts(HARD_HELP);
  app.innerHTML = `
    <header class="top"><div class="top-in"><a class="nav-back" href="#/">‹ Наборы</a></div></header>
    <main class="wrap ${picking ? 'picking' : ''}">
      <div class="deck-title">${esc(d.name)}</div>
      <div class="study-box">
        <div class="seg-label">Сначала показывать</div>
        <div class="seg" id="seg">
          <button data-v="hanzi" class="${front === 'hanzi' ? 'on' : ''}">Иероглиф</button>
          <button data-v="tr" class="${front === 'tr' ? 'on' : ''}">Перевод</button>
        </div>
        <button class="btn primary wide" id="study" ${cs.length ? '' : 'disabled'}>Учить…</button>
        ${hardCount ? `<div class="hard-note"><span class="tag">трудных: ${hardCount}</span>${help.btn}</div>${help.box}` : ''}
      </div>
      <div class="list-head"><h2>Карточки</h2><div class="row"><button class="btn small ghost" id="addBulk">Списком</button><button class="btn small primary" id="add">+ Добавить</button></div></div>
      ${cs.length ? `
      <div class="search deck-search">
        <input id="deckSearch" class="field" type="search" placeholder="Найти: 字, pinyin или перевод" value="${esc(v.q)}"
          autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Поиск по карточкам">
      </div>
      ${topics.length ? `
      <div class="chips topic-filter" id="topicFilter">
        <button class="chip ${v.topic ? '' : 'on'}" data-topic="" type="button">все · ${cs.length}</button>
        ${topics.map(([t, n]) => `<button class="chip ${v.topic === t ? 'on' : ''}" data-topic="${esc(t)}" type="button">${esc(t)} · ${n}</button>`).join('')}
        ${noTopic.length ? `<button class="chip ${v.topic === NO_TOPIC ? 'on' : ''}" data-topic="${NO_TOPIC}" type="button">без темы · ${noTopic.length}</button>` : ''}
      </div>` : ''}
      <div class="list-tools">
        <button class="link" id="pickBtn" type="button">${picking ? 'Отменить выбор' : '☑︎ Выбрать карточки'}</button>
        ${noTopic.length ? `<button class="link" id="autoTopics" type="button">✨ Темы для ${noTopic.length} без темы</button>` : ''}
      </div>
      <div class="empty" id="noFound" hidden>Ничего не нашлось</div>` : ''}
      <div class="cards">
        ${cs.length ? cs.map(c => `
          <button class="crow ${isHard(c) ? 'hard' : ''} ${v.sel?.has(c.id) ? 'picked' : ''}" data-id="${c.id}" ${picking ? `aria-pressed="${!!v.sel.has(c.id)}"` : ''}>
            ${picking ? '<span class="crow-check" aria-hidden="true"></span>' : ''}
            <span class="crow-h" lang="zh">${esc(c.hanzi)}</span>
            <span class="crow-t">
              <div class="crow-p">${esc(c.pinyin)}</div>
              <div class="crow-tr">${esc(c.translation || c.en)}</div>
              ${(c.topics || []).length ? `<div class="crow-topics">${esc(c.topics.join(' · '))}</div>` : ''}
            </span>
            ${isHard(c) ? '<span class="tag">трудная</span>' : ''}
          </button>`).join('')
        : `<div class="empty"><span class="big" lang="zh">字</span>Пока пусто. Нажми «Добавить», чтобы создать первую карточку.</div>`}
      </div>
      ${texts.length ? `
      <div class="list-head"><h2>Тексты</h2></div>
      <div class="cards">${texts.map(t => `
        <button class="trow" data-text="${t.id}">
          <b>${esc(t.title)}</b>
          <span class="muted" lang="zh">${esc(t.words.join(' '))}</span>
        </button>`).join('')}</div>` : ''}
      <div class="deck-foot">
        <button class="link" id="rename">Переименовать</button>
        <button class="link" id="delDeck">Удалить набор</button>
      </div>
    </main>
    ${picking ? `
    <div class="pickbar"><div class="pickbar-in">
      <div class="pickbar-top"><span id="pickCount"></span><button class="link" id="pickVisible" type="button">выбрать все видимые</button></div>
      <div class="row"><button class="btn primary" id="pickStudy" type="button">Учить</button><button class="btn" id="pickText" type="button">✨ Составить текст</button><button class="btn" id="pickTalk" type="button">🎙 Поговорить</button></div>
    </div></div>` : ''}`;

  $('#seg').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    prefs.front = b.dataset.v;
    savePrefs();
    [...$('#seg').children].forEach(x => x.classList.toggle('on', x === b));
  };
  $('#study').onclick = () => openStudyLauncher(id);
  $('#add').onclick = () => openEditor(id);
  $('#addBulk').onclick = () => openBulk(id);
  app.querySelectorAll('[data-text]').forEach(b => b.onclick = () => {
    const t = db.texts.find(x => x.id === b.dataset.text);
    if (t) openTextViewer(t);
  });

  const visibleRows = () => [...app.querySelectorAll('.crow')].filter(r => !r.hidden);
  const updatePickCount = () => {
    const n = v.sel.size;
    $('#pickCount').textContent = `Выбрано: ${n}`;
    $('#pickStudy').disabled = $('#pickText').disabled = $('#pickTalk').disabled = !n;
  };
  app.querySelectorAll('.crow').forEach(row => row.onclick = () => {
    if (!v.sel) return openEditor(id, row.dataset.id);
    const on = !v.sel.has(row.dataset.id);
    if (on) v.sel.add(row.dataset.id); else v.sel.delete(row.dataset.id);
    row.classList.toggle('picked', on);
    row.setAttribute('aria-pressed', String(on));
    updatePickCount();
  });
  if (cs.length) {
    $('#pickBtn').onclick = () => { v.sel = v.sel ? null : new Set(); rerender(); };
    if (picking) {
      updatePickCount();
      $('#pickVisible').onclick = () => {
        visibleRows().forEach(r => { v.sel.add(r.dataset.id); r.classList.add('picked'); r.setAttribute('aria-pressed', 'true'); });
        updatePickCount();
      };
      const picked = () => cs.filter(c => v.sel.has(c.id));
      $('#pickStudy').onclick = () => { const ids = picked().map(c => c.id); v.sel = null; startStudy(id, ids); location.hash = '#/study/' + id; };
      $('#pickText').onclick = () => openTextMaker(id, picked());
      $('#pickTalk').onclick = () => openTalkSetup(picked().map(c => c.hanzi));
    }
  }

  const autoBtn = $('#autoTopics');
  if (autoBtn) autoBtn.onclick = async () => {
    autoBtn.disabled = true;
    autoBtn.textContent = '✨ Определяю темы…';
    try {
      const map = await aiTopics(noTopic.map(c => ({ hanzi: c.hanzi, translation: c.translation || c.en })));
      let n = 0;
      noTopic.forEach(c => { const t = map.get(c.hanzi); if (t && t.length) { c.topics = t; n++; } });
      save();
      toast(`Темы определены для ${n} ${plural(n, 'карточки', 'карточек', 'карточек')}`);
    } catch (err) {
      toast('Не получилось определить темы: ' + err.message);
    }
    rerender();
  };

  // search and topic filter work together; picked cards stay picked while filtering
  const search = $('#deckSearch');
  const filter = () => {
    let shown = 0;
    app.querySelectorAll('.crow').forEach(row => {
      const c = db.cards.find(x => x.id === row.dataset.id);
      const t = c.topics || [];
      const ok = cardMatches(c, v.q) && (!v.topic || (v.topic === NO_TOPIC ? !t.length : t.includes(v.topic)));
      row.hidden = !ok;
      shown += ok;
    });
    $('#noFound').hidden = shown > 0;
  };
  if (search) {
    search.addEventListener('input', () => { v.q = search.value; filter(); });
    $('#topicFilter')?.addEventListener('click', e => {
      const b = e.target.closest('[data-topic]');
      if (!b) return;
      v.topic = b.dataset.topic;
      $('#topicFilter').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b));
      filter();
    });
    if (v.q || v.topic) filter();
  }
  $('#rename').onclick = () => {
    const name = prompt('Новое название', d.name);
    if (!name || !name.trim()) return;
    d.name = name.trim();
    save();
    render();
  };
  $('#delDeck').onclick = () => {
    if (!confirm(`Удалить набор «${d.name}» и все ${cs.length} ${plural(cs.length, 'карточку', 'карточки', 'карточек')}?`)) return;
    db.decks = db.decks.filter(x => x.id !== id);
    db.cards = db.cards.filter(c => c.deckId !== id);
    save();
    location.hash = '#/';
  };
}

/* ---------- what to study ---------- */
function openStudyLauncher(id) {
  const cs = cardsOf(id), hard = cs.filter(isHard), topics = topicCounts(cs);
  const { body, close } = openSheet('Что учить?');
  const help = helpParts(HARD_HELP);
  const sizes = [10, 20, 30].filter(n => n < cs.length);
  body.innerHTML = `
    <button class="btn primary wide" data-go="all" type="button">Все карточки · ${cs.length}</button>
    <div class="launch-row">
      <button class="btn bad wide" data-go="hard" type="button" ${hard.length ? '' : 'disabled'}>Трудные · ${hard.length}</button>${help.btn}
    </div>${help.box}
    <div class="lbl">Случайные</div>
    <div class="chips">
      ${sizes.map(n => `<button class="chip" data-rand="${n}" type="button">${n}</button>`).join('')}
      <span class="rand-own"><input class="field" id="randN" type="number" inputmode="numeric" min="1" max="${cs.length}" placeholder="своё"><button class="chip" data-rand="own" type="button">→</button></span>
    </div>
    ${topics.length ? `<div class="lbl">По теме</div>
    <div class="chips">${topics.map(([t, n]) => `<button class="chip" data-topic="${esc(t)}" type="button">${esc(t)} · ${n}</button>`).join('')}</div>` : ''}
    <div class="lbl">Свой набор</div>
    <button class="btn ghost wide" data-go="pick" type="button">☑︎ Выбрать карточки вручную</button>`;

  const start = ids => {
    if (!ids.length) return toast('Нет подходящих карточек');
    close();
    startStudy(id, ids);
    location.hash = '#/study/' + id;
  };
  body.addEventListener('click', e => {
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (go === 'all') return start(cs.map(c => c.id));
    if (go === 'hard') return start(hard.map(c => c.id));
    if (go === 'pick') { close(); deckState(id).sel = new Set(); rerender(); return; }
    const rand = e.target.closest('[data-rand]')?.dataset.rand;
    if (rand) {
      const n = rand === 'own' ? parseInt($('#randN', body).value, 10) : +rand;
      if (!(n > 0)) return toast('Впиши, сколько карточек');
      return start(shuffle(cs).slice(0, n).map(c => c.id));
    }
    const topic = e.target.closest('[data-topic]')?.dataset.topic;
    if (topic) return start(cs.filter(c => (c.topics || []).includes(topic)).map(c => c.id));
  });
}

/* ---------- card editor ---------- */
function openEditor(deckId, cardId) {
  const card = cardId ? db.cards.find(c => c.id === cardId) : null;
  const st = {
    pyTouched: !!card, trTouched: !!card, trToken: 0, writers: [],
    topics: [...(card?.topics || [])],
    // the explanation and examples belong to one word: dropped if the characters are changed
    info: { word: card?.hanzi || '', context: card?.context || null, examples: card?.examples || null },
  };
  const hardHelp = helpParts(HARD_HELP);

  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `
    <div class="sheet" role="dialog" aria-label="Карточка">
      <div class="sheet-head">
        <button class="link" data-close>Отмена</button>
        <b>${card ? 'Карточка' : 'Новая карточка'}</b>
        <button class="link strong" id="edSave">Готово</button>
      </div>
      <div class="sheet-body">
        ${card ? '' : `
        <label class="lbl" for="edSearch">Найти слово</label>
        <div class="search">
          <input id="edSearch" placeholder="иероглиф или пиньинь: hao, nihao…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
        </div>
        <div class="sugg" id="edSugg"></div>
        <button class="link to-bulk" id="edBulk" type="button">📄 Много слов или файл .txt/.docx? Добавить списком ›</button>`}
        <label class="lbl" for="edHanzi">Иероглиф</label>
        <input id="edHanzi" class="big" lang="zh" autocomplete="off" value="${esc(card?.hanzi)}">
        <label class="lbl" for="edPinyin">Пиньинь</label>
        <input id="edPinyin" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(card?.pinyin)}">
        <label class="lbl" for="edTr">Перевод на русский <button class="link" id="edRetr" type="button">↻ перевести заново</button></label>
        <textarea id="edTr" rows="2">${esc(card?.translation)}</textarea>
        <div class="chips" id="edChips"></div>
        <label class="lbl" for="edEn">Перевод на английский <span class="lbl-note">из словаря</span></label>
        <input id="edEn" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="нет в словаре — можно вписать" value="${esc(card?.en)}">
        <label class="lbl" for="edNote">Заметка</label>
        <textarea id="edNote" rows="2" placeholder="пример, ассоциация, что угодно">${esc(card?.note)}</textarea>
        <div class="lbl">Темы <button class="link" id="edTopicsAi" type="button">✨ определить</button></div>
        <div class="chips" id="edTopics"></div>
        <div class="topic-add">
          <input id="edTopicNew" placeholder="своя тема" autocomplete="off" autocapitalize="off">
          <button class="btn small ghost" id="edTopicAdd" type="button">+ Добавить</button>
        </div>
        <div class="check-row">
          <label class="check"><input type="checkbox" id="edHard" ${card && isHard(card) ? 'checked' : ''}>
            <span>Трудная карточка <span class="lbl-note muted" id="edHardWhy">${card && isHard(card) ? `· ${esc(hardReason(card))}` : ''}</span></span></label>
          ${hardHelp.btn}
        </div>
        ${hardHelp.box}
        <label class="lbl">Как писать <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">нажми на иероглиф</span></label>
        <div class="preview" id="edPreview"></div>
        <div class="row">
          <button class="btn small ghost" id="edAnim" type="button">▶ Порядок черт</button>
          <button class="btn small ghost" id="edPractice" type="button">✍️ Пропись</button>
          <button class="btn small ghost" id="edSpeak" type="button" aria-label="Произнести">🔊</button>
        </div>
        <div class="lbl">Примеры и объяснение</div>
        <div class="wi" id="edInfo"></div>
        ${card ? '<button class="btn danger wide del" id="edDel" type="button">Удалить карточку</button>' : ''}
      </div>
    </div>`;
  document.body.append(ov);
  document.body.style.overflow = 'hidden';

  const hz = $('#edHanzi', ov), py = $('#edPinyin', ov), tr = $('#edTr', ov), enIn = $('#edEn', ov), note = $('#edNote', ov);
  st.enTouched = !!card?.en;
  const fillEn = () => { if (!st.enTouched) enIn.value = dictEn(hz.value.trim()); };
  const close = () => { animToken++; ov.remove(); document.body.style.overflow = ''; };
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) close(); });

  function updatePreview() {
    const box = $('#edPreview', ov);
    box.innerHTML = '';
    st.writers = hanChars(hz.value).slice(0, 8).map(ch => {
      const el = document.createElement('div');
      box.append(el);
      const w = makeWriter(el, ch, 92);
      el.onclick = () => { if (w && !w._failed) { animToken++; w.animateCharacter(); } };
      return w;
    });
    if (!st.writers.length) box.innerHTML = '<span class="muted">Здесь появится, как писать иероглиф</span>';
  }

  async function autoTranslate() {
    const h = hz.value.trim();
    const my = ++st.trToken;
    const chips = $('#edChips', ov);
    chips.innerHTML = '';
    const entry = dictMap && dictMap.get(h);
    if (!h) return;
    if (!st.trTouched) { tr.value = ''; tr.placeholder = 'перевожу…'; }
    try {
      // show Google's answer at once; MyMemory's pick and the extra meanings arrive in parallel
      const [res, enRu] = await Promise.all([
        translateWord(h, {
          onGoogle: main => {
            if (my !== st.trToken || st.trTouched) return;
            tr.value = main;
            tr.placeholder = '';
          },
        }),
        entry?.en ? googleTranslate(entry.en, 'en').then(r => r.main, () => '') : '',
      ]);
      if (my !== st.trToken) return;
      if (!st.trTouched) tr.value = res.main;
      if (res.source === 'mymemory') toast('Google не ответил — перевод из запасного словаря, проверь его');
      const seen = new Set([res.main.toLowerCase()]);
      const variants = [...res.alts, ...enRu.split(/[;；]\s*/).map(s => s.replace(/\(.*?\)/g, '').trim())]
        .filter(v => v && v.length < 40 && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
      if (variants.length) {
        chips.innerHTML = '<div class="chips-hint">Ещё значения — нажми, чтобы добавить:</div>' +
          variants.map(v => `<button class="chip" type="button">${esc(v)}</button>`).join('');
      }
    } catch (err) {
      if (my === st.trToken && !st.trTouched) toast(`Перевод не загрузился (${err.message}) — впиши вручную или нажми «перевести заново»`);
    } finally {
      if (my === st.trToken) tr.placeholder = '';
    }
  }

  $('#edChips', ov).onclick = e => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const v = b.textContent;
    tr.value = tr.value.trim() ? tr.value.trim().replace(/[,;]$/, '') + ', ' + v : v;
    st.trTouched = true;
    b.remove();
  };

  // topics: all shared topics as chips, the card's own ones switched on
  const topicBox = $('#edTopics', ov);
  const renderTopics = () => {
    topicBox.innerHTML = db.topics.map(t =>
      `<button class="chip ${st.topics.includes(t) ? 'on' : ''}" data-t="${esc(t)}" type="button">${esc(t)}</button>`).join('');
  };
  topicBox.onclick = e => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    const t = b.dataset.t;
    st.topics = st.topics.includes(t) ? st.topics.filter(x => x !== t) : [...st.topics, t];
    b.classList.toggle('on', st.topics.includes(t));
  };
  const addOwnTopic = () => {
    const t = addTopics([$('#edTopicNew', ov).value])[0];
    if (!t) return;
    if (!st.topics.includes(t)) st.topics.push(t);
    $('#edTopicNew', ov).value = '';
    save(); // the new topic joins the shared list right away
    renderTopics();
  };
  $('#edTopicAdd', ov).onclick = addOwnTopic;
  $('#edTopicNew', ov).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addOwnTopic(); } });
  $('#edTopicsAi', ov).onclick = async e => {
    const h = hz.value.trim();
    if (!h) return toast('Сначала впиши иероглиф');
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '✨ определяю…';
    try {
      const found = (await aiTopics([{ hanzi: h, translation: tr.value.trim() || enIn.value.trim() }])).get(h) || [];
      if (!found.length) toast('Не нашлось подходящей темы');
      st.topics = [...new Set([...st.topics, ...found])];
      save();
      renderTopics();
    } catch (err) {
      toast('Не получилось определить тему: ' + err.message);
    }
    btn.disabled = false;
    btn.textContent = '✨ определить';
  };
  renderTopics();

  const hardBox = $('#edHard', ov);
  hardBox.onchange = () => {
    $('#edHardWhy', ov).textContent = hardBox.checked ? (card && isHard(card) ? `· ${hardReason(card)}` : '· отмечу вручную') : '';
  };

  const infoFor = word => (st.info.word === word ? st.info : { context: null, examples: null });
  const info = mountWordInfo($('#edInfo', ov),
    () => {
      const word = hz.value.trim();
      return { word, translation: tr.value.trim() || enIn.value.trim(), ...infoFor(word), word };
    },
    patch => {
      const word = hz.value.trim();
      if (st.info.word !== word) st.info = { word, context: null, examples: null };
      Object.assign(st.info, patch);
      // an existing card keeps what was fetched (and paid for) even if the editor is then cancelled
      if (card && word === card.hanzi) { Object.assign(card, patch); save(); }
    });

  // everything that depends on the characters, after they were typed or picked from the list
  function wordChanged() {
    fillEn();
    updatePreview();
    info.refresh();
    if (!st.trTouched) autoTranslate();
  }

  let hzTimer;
  hz.addEventListener('input', () => {
    clearTimeout(hzTimer);
    hzTimer = setTimeout(() => {
      if (!st.pyTouched) py.value = toPinyin(hz.value.trim());
      wordChanged();
    }, 300);
  });
  py.addEventListener('input', () => { st.pyTouched = true; });
  enIn.addEventListener('input', () => { st.enTouched = true; });
  tr.addEventListener('input', () => { st.trTouched = true; });
  $('#edRetr', ov).onclick = () => { st.trTouched = false; autoTranslate(); };
  $('#edAnim', ov).onclick = () => animateAll(st.writers);
  $('#edPractice', ov).onclick = () => openPractice(hz.value);
  $('#edSpeak', ov).onclick = () => hz.value.trim() && speak(hz.value.trim());

  const search = $('#edSearch', ov), sugg = $('#edSugg', ov);
  let results = [];
  if (search) {
    const runSearch = () => {
      results = searchDict(search.value);
      sugg.innerHTML = results.map((e, i) => `
        <button class="sg" data-i="${i}" type="button">
          <span class="sg-h" lang="zh">${esc(e.w)}</span>
          <span class="sg-p">${esc(e.py)}</span>
          <span class="sg-l">${e.custom ? 'своё' : e.lv ? 'HSK ' + e.lv : ''}</span>
          <span class="sg-e">${esc(e.en || 'нет в словаре — перевод подтянется автоматически')}</span>
        </button>`).join('');
      if (search.value.trim() && !results.length && DICT) sugg.innerHTML = '<div class="sg muted" style="display:block">Ничего не нашлось</div>';
    };
    search.addEventListener('input', () => {
      if (!DICT) loadDict().then(runSearch).catch(() => toast('Словарь не загрузился'));
      else runSearch();
    });
    sugg.onclick = e => {
      const b = e.target.closest('.sg[data-i]');
      if (!b) return;
      const en = results[+b.dataset.i];
      hz.value = en.w;
      py.value = en.py;
      st.pyTouched = false;
      st.trTouched = false;
      st.enTouched = false;
      search.value = '';
      sugg.innerHTML = '';
      search.blur();
      wordChanged();
    };
    loadDict().catch(() => {});
    setTimeout(() => search.focus(), 300);
    $('#edBulk', ov).onclick = () => { close(); openBulk(deckId); };
  }

  $('#edSave', ov).onclick = () => {
    const h = hz.value.trim();
    if (!h) { toast('Впиши иероглиф'); hz.focus(); return; }
    const data = {
      hanzi: h, pinyin: py.value.trim(), translation: tr.value.trim(), en: enIn.value.trim(), note: note.value.trim(),
      topics: st.topics, context: infoFor(h).context, examples: infoFor(h).examples,
    };
    const target = card || { id: uid(), deckId, created: Date.now(), history: [] };
    Object.assign(target, data);
    if (hardBox.checked !== isHard(target)) setHard(target, hardBox.checked);
    if (!card) db.cards.push(target);
    save();
    close();
    rerender();
    if (!card) toast('Карточка добавлена');
  };
  const del = $('#edDel', ov);
  if (del) del.onclick = () => {
    if (!confirm('Удалить карточку?')) return;
    db.cards = db.cards.filter(c => c.id !== card.id);
    save();
    close();
    rerender();
  };

  if (card && !card.en) loadDict().then(fillEn, () => {});
  updatePreview();
}

/* ---------- bulk add ---------- */
const BULK_MAX = 500;
const PINYIN_PART = /^([a-zA-ZüÀ-ɏ̀-ͯ\d' ]+?)\s*[-—–:：=,]?\s*([Ѐ-ӿ].*)$/;

// One word per line or separated by spaces/commas. A line "学习 - учиться",
// "学习 xuéxí учиться" or a table row "学习 | xuéxí | учиться" keeps its own pinyin/translation.
// Long runs of characters (sentences) are split into words.
function parseBulk(text, split) {
  const seg = window.Intl && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
  const words = tok => {
    const w = hanChars(tok).join('');
    if (!w) return [];
    if (w.length <= 4 || !seg) return [w];
    return [...seg.segment(tok)].filter(s => s.isWordLike).map(s => hanChars(s.segment).join('')).filter(Boolean);
  };
  const items = [];
  for (const raw of text.split(/\r?\n|\r/)) {
    const line = raw.replace(/^\s*\d+[.)]\s*/, '').replace(/\s*[\t|]\s*/g, ' - ').trim();
    if (!line) continue;
    const m = line.match(/^(\S+?)(?:\s*[-—–:：=]\s*|\s+)(.+)$/);
    if (m && HAN.test(m[1]) && !HAN.test(m[2])) {
      let rest = m[2].replace(/[()（）[\]]/g, ' ').trim(), pinyin = '';
      const pm = rest.match(PINYIN_PART);
      if (pm && pm[1].trim()) { pinyin = pm[1].trim(); rest = pm[2].trim(); }
      items.push({ hanzi: hanChars(m[1]).join(''), pinyin, translation: rest });
      continue;
    }
    for (const tok of line.split(/[\s,，、;；。.!?！？\/|:：()（）《》“”"'「」-]+/)) {
      for (const w of words(tok)) items.push({ hanzi: w, pinyin: '', translation: '' });
    }
  }
  const out = split
    ? items.flatMap(it => hanChars(it.hanzi).length > 1 ? hanChars(it.hanzi).map(c => ({ hanzi: c, pinyin: '', translation: '' })) : [it])
    : items;
  const seen = new Set();
  return out.filter(it => !seen.has(it.hanzi) && seen.add(it.hanzi));
}

/* ---------- reading .txt / .docx ---------- */
async function readTextFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('gbk').decode(buf); } // Chinese Windows "ANSI" files
}

let jszipPromise = null;
function loadJSZip() {
  return jszipPromise ||= new Promise((resolve, reject) => {
    if (window.JSZip) return resolve(window.JSZip);
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => { jszipPromise = null; reject(new Error('нет интернета, чтобы открыть .docx')); };
    document.head.append(s);
  });
}

// Paragraphs become lines; table rows become "cell1 | cell2 | …" lines.
async function readDocx(file) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(file);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('это не похоже на .docx');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const paraText = p => {
    let s = '';
    const tw = doc.createTreeWalker(p, NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.namespaceURI !== W) continue;
      if (n.localName === 't') s += n.textContent;
      else if (n.localName === 'tab') s += '\t';
      else if (n.localName === 'br' || n.localName === 'cr') s += '\n';
    }
    return s;
  };
  const lines = [];
  const walk = el => {
    for (const ch of el.children) {
      if (ch.namespaceURI === W && ch.localName === 'p') lines.push(paraText(ch));
      else if (ch.namespaceURI === W && ch.localName === 'tbl') {
        for (const tr of ch.getElementsByTagNameNS(W, 'tr')) {
          const cells = [...tr.children].filter(c => c.localName === 'tc')
            .map(tc => [...tc.getElementsByTagNameNS(W, 'p')].map(paraText).join(' ').trim())
            .filter(Boolean);
          lines.push(cells.join('\t'));
        }
      } else walk(ch);
    }
  };
  walk(doc.getElementsByTagNameNS(W, 'body')[0] || doc.documentElement);
  return lines.join('\n');
}

async function readWordFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.doc')) throw new Error('старый формат .doc — пересохрани файл как .docx');
  if (name.endsWith('.pages')) throw new Error('файл Pages — экспортируй его в .docx или .txt');
  return name.endsWith('.docx') ? readDocx(file) : readTextFile(file);
}

function openBulk(deckId) {
  const existing = new Set(cardsOf(deckId).map(c => c.hanzi));
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `
    <div class="sheet" role="dialog" aria-label="Добавить списком">
      <div class="sheet-head">
        <button class="link" id="bkBack">Отмена</button>
        <b>Добавить списком</b>
        <button class="link strong" id="bkNext">Дальше</button>
      </div>
      <div class="sheet-body" id="bkBody"></div>
    </div>`;
  document.body.append(ov);
  document.body.style.overflow = 'hidden';
  const body = $('#bkBody', ov), back = $('#bkBack', ov), next = $('#bkNext', ov);
  let step = 1, text = '', split = false, items = [], token = 0, loading = false;
  const splitHelp = helpParts(`Каждое слово превратится в карточки отдельных иероглифов.<br>
    Например, <span lang="zh">学习 老师</span>: без галочки будут 2 карточки — <span lang="zh">学习</span> и <span lang="zh">老师</span>,
    а с галочкой 4 — <span lang="zh">学, 习, 老, 师</span>. Повторы убираются сами.<br>
    Удобно, чтобы учить, как пишется и что значит каждый иероглиф. Свой перевод слова при этом не сохранится —
    у каждого иероглифа будет свой автоматический.`);

  const close = () => { token++; ov.remove(); document.body.style.overflow = ''; };
  ov.addEventListener('click', e => { if (e.target === ov) close(); });

  function step1() {
    step = 1;
    token++;
    back.textContent = 'Отмена';
    next.textContent = 'Дальше';
    next.disabled = false;
    body.innerHTML = `
      <label class="btn ghost wide file-btn">📄 Загрузить файл · .txt или .docx
        <input type="file" id="bkFile" hidden accept=".txt,.docx,.csv,.md,.doc,text/plain,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
      </label>
      <div class="or">или впиши вручную</div>
      <label class="lbl" for="bkText">Иероглифы или слова</label>
      <textarea id="bkText" rows="8" lang="zh" placeholder="你好&#10;谢谢 老师 学生&#10;学习 - учиться">${esc(text)}</textarea>
      <p class="en-hint">Каждое слово с новой строки, через пробел или запятую. Свой перевод можно сразу дописать через тире: <span lang="zh">学习</span> - учиться</p>
      <div class="check-row">
        <label class="check"><input type="checkbox" id="bkSplit" ${split ? 'checked' : ''}> Разбить слова на отдельные иероглифы</label>
        ${splitHelp.btn}
      </div>
      ${splitHelp.box}`;
    $('#bkFile', ov).onchange = async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const t = await readWordFile(file);
        if (!HAN.test(t)) throw new Error('в файле не нашлось иероглифов');
        const ta = $('#bkText', ov);
        ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + t.trim();
        toast('Загружено: ' + file.name);
        step2();
      } catch (err) {
        toast('Не получилось: ' + err.message);
      }
    };
  }

  async function step2() {
    text = $('#bkText', ov).value;
    split = $('#bkSplit', ov).checked;
    let parsed = parseBulk(text, split);
    if (!parsed.length) return toast('Не нашлось иероглифов в тексте');
    if (parsed.length > BULK_MAX) {
      toast(`Слов очень много — добавлю первые ${BULK_MAX}`);
      parsed = parsed.slice(0, BULK_MAX);
    }
    step = 2;
    await loadDict().catch(() => {});
    items = parsed.map(it => ({
      ...it,
      pinyin: it.pinyin || toPinyin(it.hanzi),
      en: dictEn(it.hanzi),
      dup: existing.has(it.hanzi),
      on: !existing.has(it.hanzi),
      trTouched: !!it.translation,
    }));
    back.textContent = '‹ Назад';
    body.innerHTML = `
      <p class="en-hint" style="margin-top:0">Перевод подтягивается сам — поправь, если нужно. ✕ убирает слово из списка.</p>
      <p class="bk-progress" id="bkProgress" aria-live="polite"></p>
      <p class="bk-progress" id="bkTopicsState" aria-live="polite"></p>
      <div class="bk-list">${items.map((it, i) => `
        <div class="bk-row ${it.on ? '' : 'off'}" data-i="${i}">
          <div class="bk-h" lang="zh">${esc(it.hanzi)}</div>
          <div class="bk-f">
            <input class="bk-py" data-f="pinyin" value="${esc(it.pinyin)}" aria-label="Пиньинь" autocomplete="off" autocapitalize="off" spellcheck="false">
            <input class="bk-tr" data-f="translation" value="${esc(it.translation)}" aria-label="Перевод на русский" placeholder="${it.trTouched ? '' : 'в очереди…'}" autocomplete="off">
            ${it.en ? `<div class="bk-en">EN: ${esc(it.en)}</div>` : ''}
            ${it.dup ? '<div class="bk-dup">уже есть в наборе</div>' : ''}
            <div class="bk-dup bk-note" hidden>запасной переводчик — проверь</div>
            <div class="bk-en bk-topics"></div>
          </div>
          <button class="bk-x" data-x="${i}" type="button" aria-label="${it.on ? 'Убрать' : 'Вернуть'}">${it.on ? '✕' : '↺'}</button>
        </div>`).join('')}
      </div>`;
    updateCount();
    translateAll().then(() => suggestTopics());
  }

  // One AI request (per 50 words) for the whole list; runs after translation, which it uses
  // as a hint. Failing here only means no topics: the cards are still added.
  async function suggestTopics() {
    const my = token, state = $('#bkTopicsState', ov);
    if (!state || !ov.isConnected) return; // the list was already saved or closed
    state.textContent = '✨ Определяю темы…';
    try {
      const map = await aiTopics(items.map(it => ({ hanzi: it.hanzi, translation: it.translation || it.en })));
      if (my !== token) return;
      items.forEach((it, i) => {
        it.topics = map.get(it.hanzi) || [];
        const el = ov.querySelector(`.bk-row[data-i="${i}"] .bk-topics`);
        if (el) el.textContent = it.topics.length ? 'темы: ' + it.topics.join(', ') : '';
      });
      save(); // new topic names joined the shared list
      state.textContent = '';
    } catch (err) {
      if (my === token) state.textContent = `Темы не определились (${err.message}) — их можно задать потом.`;
    }
  }

  function updateCount() {
    const n = items.filter(it => it.on).length;
    next.textContent = `Добавить · ${n}`;
    next.disabled = !n;
  }

  // Batches first (a few Google requests for the whole list). Words a batch could not cover
  // go one by one; once a batch has failed, Google is refusing us, so those skip straight
  // to MyMemory instead of adding more requests. onlyEmpty retries the words that failed.
  async function translateAll(onlyEmpty = false) {
    const my = ++token;
    const queue = items.filter(it => !it.trTouched && (!onlyEmpty || !it.translation || it.src === 'mymemory'));
    const total = queue.length, progress = $('#bkProgress', ov);
    let done = 0, failed = 0, fallback = 0, lastErr = '', googleDown = false;
    loading = total > 0;
    const show = () => { progress.textContent = `Перевожу: ${done} из ${total}…`; };
    const rowOf = it => ov.querySelector(`.bk-row[data-i="${items.indexOf(it)}"]`);
    const apply = (it, res) => {
      const row = rowOf(it), inp = row?.querySelector('.bk-tr'), note = row?.querySelector('.bk-note');
      if (!it.trTouched) { it.translation = res ? res.main : ''; if (inp) inp.value = it.translation; }
      if (inp) inp.placeholder = res ? 'перевод' : 'не перевелось — впиши сам';
      it.src = res?.source;
      if (!res) failed++;
      if (it.src === 'mymemory') fallback++;
      if (note) note.hidden = it.src !== 'mymemory';
      done++;
      show();
    };
    show();

    const rest = [];
    for (const batch of makeBatches(queue.map(it => it.hanzi))) {
      if (my !== token) return;
      const its = batch.map(h => queue.find(it => it.hanzi === h));
      if (googleDown) { rest.push(...its); continue; }
      its.forEach(it => { const inp = rowOf(it)?.querySelector('.bk-tr'); if (inp) inp.placeholder = 'перевожу…'; });
      let lines = null;
      try { lines = await googleBatch(batch); }
      catch (e) { lastErr = e.message; googleDown = e.message !== 'Google перепутал строки'; }
      if (my !== token) return;
      its.forEach((it, k) => lines && lines[k] ? apply(it, { main: lines[k], source: 'google' }) : rest.push(it));
    }

    const worker = async () => {
      while (rest.length && my === token) {
        const it = rest.shift();
        const inp = rowOf(it)?.querySelector('.bk-tr');
        if (inp) inp.placeholder = 'перевожу…';
        let res = null;
        try { res = await translateWord(it.hanzi, { skipGoogle: googleDown }); } catch (e) { lastErr = e.message; }
        if (my !== token) return;
        apply(it, res);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (my !== token) return;
    loading = false;
    const problems = [
      failed ? `не перевелось: ${failed} (${esc(lastErr)})` : '',
      fallback ? `из запасного переводчика: ${fallback}` : '',
    ].filter(Boolean).join(', ');
    progress.innerHTML = problems
      ? `${problems.charAt(0).toUpperCase() + problems.slice(1)}. <button class="link" id="bkRetry" type="button">↻ Повторить через Google</button>`
      : '';
    if (problems) $('#bkRetry', ov).onclick = () => translateAll(true);
  }

  body.addEventListener('input', e => {
    const row = e.target.closest('.bk-row');
    if (!row) return;
    const it = items[+row.dataset.i];
    it[e.target.dataset.f] = e.target.value;
    if (e.target.dataset.f === 'translation') it.trTouched = true;
  });
  body.addEventListener('click', e => {
    const x = e.target.closest('[data-x]');
    if (!x) return;
    const it = items[+x.dataset.x];
    it.on = !it.on;
    x.closest('.bk-row').classList.toggle('off', !it.on);
    x.textContent = it.on ? '✕' : '↺';
    x.setAttribute('aria-label', it.on ? 'Убрать' : 'Вернуть');
    updateCount();
  });

  back.onclick = () => step === 1 ? close() : step1();
  next.onclick = () => {
    if (step === 1) return step2();
    if (loading && !confirm('Переводы ещё загружаются. Добавить как есть? Пустые переводы можно будет дописать в карточках.')) return;
    token++; // stop translating: the list is being saved
    const add = items.filter(it => it.on);
    if (!add.length) return;
    const t = Date.now();
    add.forEach((it, k) => db.cards.push({
      id: uid(), deckId, created: t + k,
      hanzi: it.hanzi, pinyin: it.pinyin.trim(), translation: it.translation.trim(), en: it.en, note: '',
      topics: it.topics || [], history: [],
    }));
    save();
    close();
    rerender();
    toast(`Добавлено: ${add.length} ${plural(add.length, 'карточка', 'карточки', 'карточек')}`);
  };

  step1();
}

/* ---------- writing practice ---------- */
function openPractice(text) {
  const chars = hanChars(text);
  if (!chars.length) return toast('Сначала впиши иероглиф');
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `
    <div class="sheet" role="dialog" aria-label="Пропись">
      <div class="sheet-head"><span></span><b>Пропись</b><button class="link strong" data-close>Готово</button></div>
      <div class="pr-body">
        <div class="pr-nav" id="prNav">${chars.length > 1 ? chars.map((c, i) => `<button data-i="${i}" lang="zh">${esc(c)}</button>`).join('') : ''}</div>
        <div class="pr-box" id="prBox"></div>
        <p class="pr-msg muted" id="prMsg"></p>
        <div class="row center">
          <button class="btn small ghost" id="prShow">▶ Показать</button>
          <button class="btn small ghost" id="prRestart">↺ Заново</button>
          <button class="btn small ghost" id="prSpeak" aria-label="Произнести">🔊</button>
        </div>
      </div>
    </div>`;
  document.body.append(ov);
  const box = $('#prBox', ov), msg = $('#prMsg', ov);
  let i = 0, writer = null, nextTimer;
  const close = () => { clearTimeout(nextTimer); ov.remove(); };
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) close(); });

  function quiz() {
    if (!writer || writer._failed) return;
    msg.textContent = 'Нарисуй пальцем по чертам. После 2 ошибок будет подсказка';
    writer.quiz({
      showHintAfterMisses: 2,
      highlightOnComplete: true,
      onComplete: ({ totalMistakes }) => {
        msg.textContent = totalMistakes ? `Готово! Ошибок: ${totalMistakes}` : 'Идеально! ✨';
        if (i < chars.length - 1) nextTimer = setTimeout(() => show(i + 1), 1300);
      },
    });
  }
  function show(k) {
    clearTimeout(nextTimer);
    i = k;
    ov.querySelectorAll('#prNav button').forEach(b => b.classList.toggle('on', +b.dataset.i === i));
    box.className = 'pr-box';
    box.innerHTML = '';
    const size = Math.min(window.innerWidth - 64, 320);
    writer = makeWriter(box, chars[i], size);
    quiz();
  }
  $('#prNav', ov).onclick = e => { const b = e.target.closest('button'); if (b) show(+b.dataset.i); };
  $('#prShow', ov).onclick = () => {
    if (!writer || writer._failed) return;
    writer.cancelQuiz();
    msg.textContent = 'Смотри порядок черт…';
    writer.animateCharacter({ onComplete: () => setTimeout(quiz, 500) });
  };
  $('#prRestart', ov).onclick = () => { if (writer && !writer._failed) { writer.cancelQuiz(); quiz(); } };
  $('#prSpeak', ov).onclick = () => speak(chars[i]);
  show(0);
}

/* ---------- study ---------- */
let S = null;

// ids: the cards of this round (all, hard, random N, a topic or picked by hand)
function startStudy(deckId, ids) {
  S = { deckId, ids: ids.slice(), queue: shuffle(ids), total: ids.length, done: 0, wrong: new Set(), writers: [] };
}

function renderStudy(id) {
  const d = deckById(id);
  if (!S || S.deckId !== id) startStudy(id, cardsOf(id).map(c => c.id));
  app.innerHTML = `
    <header class="top"><div class="top-in">
      <a class="nav-back" href="#/deck/${id}" style="max-width:40%">‹ ${esc(d.name)}</a>
      <div class="progress"><div class="bar" id="bar"></div></div>
      <span class="muted" id="count"></span>
    </div></header>
    <main class="study" id="studyMain"></main>`;
  showCard();
}

function showCard() {
  const main = $('#studyMain');
  if (!main) return;
  $('#bar').style.width = (S.total ? S.done / S.total * 100 : 0) + '%';
  $('#count').textContent = `${S.done}/${S.total}`;
  if (!S.queue.length) return showDone(main);
  const c = db.cards.find(x => x.id === S.queue[0]);
  if (!c) { S.queue.shift(); S.total--; return showCard(); }

  const front = prefs.front === 'tr'
    ? `<div class="front-tr">${esc(c.translation || c.en || '—')}</div>${c.translation && c.en ? `<div class="front-en">${esc(c.en)}</div>` : ''}`
    : `<div class="front-h" lang="zh">${esc(c.hanzi)}</div>`;
  const badge = '<span class="hard-badge">трудная</span>';
  main.innerHTML = `
    <div class="stage"><div class="card3d" id="card">
      <div class="face front">${badge}${front}<div class="hint">нажми, чтобы перевернуть</div></div>
      <div class="face back">
        ${badge}
        <div class="writers" id="writers"></div>
        <div class="tools">
          <button class="icon" data-act="anim" aria-label="Показать порядок черт">▶</button>
          <button class="icon" data-act="speak" aria-label="Произнести">🔊</button>
          <button class="icon" data-act="practice" aria-label="Пропись">✍️</button>
          <button class="icon flag" data-act="hard" aria-label="Трудная карточка">⚑</button>
        </div>
        <div class="b-py">${esc(c.pinyin)}</div>
        <div class="b-tr">${esc(c.translation)}</div>
        ${c.en ? `<div class="b-en">${esc(c.en)}</div>` : ''}
        ${c.note ? `<div class="b-note">${esc(c.note)}</div>` : ''}
        <button class="btn small ghost b-ex-btn" type="button" data-act="examples" aria-expanded="false"></button>
        <div class="b-ex wi" hidden></div>
      </div>
    </div></div>
    <div class="answer">
      <button class="btn bad" id="no">Не помню</button>
      <button class="btn good" id="yes">Помню</button>
    </div>`;

  // build stroke writers up front so their data loads while the front side is shown
  const chars = hanChars(c.hanzi);
  const avail = Math.min(main.clientWidth - 32 - 36, 360);
  const n = Math.max(chars.length, 1);
  const size = n === 1 ? Math.min(200, avail) : Math.max(70, Math.min(150, Math.floor((avail - (n - 1) * 8) / n)));
  const wbox = $('#writers', main);
  S.writers = chars.map(ch => {
    const el = document.createElement('div');
    wbox.append(el);
    return makeWriter(el, ch, size);
  });

  const card = $('#card', main);
  const showHard = () => {
    card.classList.toggle('is-hard', isHard(c));
    $('.flag', card).setAttribute('aria-pressed', String(isHard(c)));
  };
  showHard();

  // Examples unfold on the back side and stay open for the next cards (S.showEx) until closed.
  // They are shown only while the card is flipped: open, they make the card taller, front included.
  const exBox = $('.b-ex', card), exBtn = $('.b-ex-btn', card);
  let exMounted = false;
  const syncEx = () => {
    const on = S.showEx && card.classList.contains('flipped');
    exBox.hidden = !on;
    exBtn.textContent = S.showEx ? '📖 Скрыть примеры ▴' : '📖 Примеры ▾';
    exBtn.setAttribute('aria-expanded', String(!!S.showEx));
    if (on && !exMounted) {
      exMounted = true;
      mountWordInfo(exBox,
        () => ({ word: c.hanzi, translation: c.translation || c.en, context: c.context, examples: c.examples }),
        patch => { Object.assign(c, patch); save(); });
    }
  };
  syncEx();
  // taps inside the examples never flip the card; a closest() check in card.onclick would miss
  // buttons the examples block has already re-rendered (detached) by the time the click bubbles up
  exBox.addEventListener('click', e => e.stopPropagation());

  card.onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'anim') return animateAll(S.writers);
    if (act === 'speak') return speak(c.hanzi);
    if (act === 'practice') return openPractice(c.hanzi);
    if (act === 'examples') { S.showEx = !S.showEx; return syncEx(); }
    if (act === 'hard') {
      setHard(c, !isHard(c));
      save();
      showHard();
      return toast(isHard(c) ? 'Отмечена трудной' : 'Метка «трудная» снята');
    }
    card.classList.toggle('flipped');
    syncEx();
    if (card.classList.contains('flipped')) setTimeout(() => animateAll(S.writers), 350);
    else animToken++;
  };

  const answer = ok => {
    animToken++;
    recordAnswer(c, ok);
    save();
    if (ok) { S.queue.shift(); S.done++; }
    else {
      S.wrong.add(c.id);
      // show it again 10–15 cards later (or at the end of a shorter queue): far enough
      // that she has to recall it rather than remember the answer from a moment ago
      const id = S.queue.shift();
      const gap = 10 + Math.floor(Math.random() * 6);
      S.queue.splice(Math.min(gap, S.queue.length), 0, id);
    }
    showCard();
  };
  $('#yes', main).onclick = () => answer(true);
  $('#no', main).onclick = () => answer(false);
}

function showDone(main) {
  const right = S.total - S.wrong.size;
  main.innerHTML = `
    <div class="done">
      <div class="done-emoji">${right === S.total ? '🎉' : '💪'}</div>
      <h2>Готово!</h2>
      <p>С первого раза: ${right} из ${S.total}</p>
      ${S.wrong.size ? `<button class="btn primary wide" id="againWrong">Повторить ошибки этого круга · ${S.wrong.size}</button>` : ''}
      <button class="btn wide" id="againAll">Пройти ещё раз</button>
      <a class="btn ghost wide" href="#/deck/${S.deckId}">К набору</a>
    </div>`;
  const deckId = S.deckId, wrong = [...S.wrong], ids = S.ids;
  const again = $('#againWrong', main);
  if (again) again.onclick = () => { startStudy(deckId, wrong); showCard(); };
  $('#againAll', main).onclick = () => { startStudy(deckId, ids); showCard(); };
}

/* ---------- start ---------- */
load();
render();
// cards made before the English field existed get it from the dictionary once
if (db.cards.some(c => c.en === undefined)) {
  loadDict().then(() => {
    db.cards.forEach(c => { if (c.en === undefined) c.en = dictEn(c.hanzi); });
    save();
  }, () => {});
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
