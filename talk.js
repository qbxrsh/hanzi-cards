'use strict';
// Voice conversations: #/talk is the list of saved dialogs, #/talk/<id> one dialog.
// She speaks Chinese, Whisper (via our worker) turns it into text, DeepSeek checks her line and
// answers, the answer is read aloud by the phone's voice. Dialogs live in db.talks next to the
// cards, so they are saved on the phone and go into the backup file.
// Loaded after ai.js and before app.js; uses their helpers only inside functions.

const REC_MAX_MS = 120000; // a recording stops by itself after this, and says so
const REC_MIN_MS = 600;    // shorter ones are not sent (Whisper invents text on near-silence), and she is told

// The worker knows the same keys (SCENES, PARTNERS in hanzi-ai); unknown ones fall back there.
const SCENES = { daily: 'Повседневный', study: 'Учёба', work: 'Работа', shop: 'Кафе и магазин' };
const PARTNERS = { peer: 'С ровесником', adult: 'Со взрослым' };
const PARTNER_NOTES = { peer: 'на «ты», просто и живо', adult: 'спокойнее, вежливее; ему лучше говорить «您»' };

// db.talks: [{ id, created, updated, setup: { scene, partner, words[] }, msgs }]
// msgs: [{ who: 'bot', zh, ru, hint: {zh, ru} } | { who: 'me', zh, check?: {misheard, ok, corrected, explain} }]
// misheard: the model judged her line to be a speech-recognition glitch, so it is not "corrected"
//
// busy/busyFor: what is running and for which dialog (a reply may still be on its way after she
// switched to another dialog); retry: what "↻ Ещё раз" repeats after an error
const talk = { cur: null, busy: '', busyFor: null, error: '', retry: null, rec: null, voiceUnlocked: false };

const talkById = id => db.talks.find(t => t.id === id);
const mistakes = d => d.msgs.filter(m => m.check && !m.check.ok && !m.check.misheard).length;
const talkDate = t => new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
// dialogs from before the settings existed count as everyday talk with a peer
const setupOf = d => ({ scene: 'daily', partner: 'peer', words: [], ...d.setup });
const setupLabel = d => { const s = setupOf(d); return `${SCENES[s.scene] || ''} · ${(PARTNERS[s.partner] || '').toLowerCase()}`; };
// practice words she has already said in this dialog; the worker gets this list as is
const saidWords = d => {
  const said = d.msgs.filter(m => m.who === 'me').map(m => m.zh).join('');
  return new Set(setupOf(d).words.filter(w => said.includes(w)));
};

function saveTalk(d) {
  d.updated = Date.now();
  save();
}

/* ---------- list of dialogs ---------- */

function renderTalkList() {
  // a dialog she opened but never answered in holds only the bot's greeting: not worth keeping
  db.talks = db.talks.filter(d => d.msgs.some(m => m.who === 'me') || d.id === talk.busyFor);
  save();
  const list = db.talks.slice().sort((a, b) => b.updated - a.updated);
  app.innerHTML = `
    <header class="top"><div class="top-in">
      <a class="nav-back" href="#/">‹ Наборы</a>
      <h1 class="talk-h">Разговоры</h1>
      <span class="talk-h-pad"></span>
    </div></header>
    <main class="wrap">
      <button class="btn primary wide" type="button" id="talkNew">🎙 Новый разговор</button>
      ${list.length ? `<div class="cards talk-list">${list.map(d => {
        const last = d.msgs[d.msgs.length - 1];
        const lines = d.msgs.filter(m => m.who === 'me').length, bad = mistakes(d);
        return `<a class="trow" href="#/talk/${d.id}">
          <span class="muted">${esc(talkDate(d.updated))} · ${esc(setupLabel(d))}</span>
          <span class="talk-prev" lang="zh">${esc(last ? last.zh : '')}</span>
          <span class="muted">${lines} ${plural(lines, 'твоя реплика', 'твои реплики', 'твоих реплик')}${bad ? ` · ошибок: ${bad}` : ' · без ошибок'}</span>
        </a>`;
      }).join('')}</div>`
      : '<p class="muted talk-empty">Здесь будут твои разговоры. Начни первый — бот поздоровается и задаст вопрос.</p>'}
    </main>`;
  $('#talkNew').onclick = () => openTalkSetup();
}

/* ---------- settings of a new dialog ---------- */

// words: card words to practise, e.g. the cards picked in a deck
function openTalkSetup(words = []) {
  const { body, close } = openSheet('Новый разговор');
  const s = { scene: prefs.talkScene in SCENES ? prefs.talkScene : 'daily', partner: prefs.talkPartner in PARTNERS ? prefs.talkPartner : 'peer' };
  let list = [...new Set(words)];
  let q = '';
  const hanzi = cards => [...new Set(cards.map(c => c.hanzi))];
  const addWords = more => {
    const before = list.length;
    list = [...new Set([...list, ...more])];
    if (list.length === before) toast('Эти слова уже есть');
    draw();
  };
  const chips = (key, names, notes = {}) => Object.entries(names).map(([k, name]) =>
    `<button class="chip ${s[key] === k ? 'on' : ''}" type="button" data-set="${key}" data-v="${k}">${esc(name)}</button>`).join('')
    + (notes[s[key]] ? `<p class="en-hint">${esc(notes[s[key]])}</p>` : '');
  const draw = () => {
    const hard = hanzi(db.cards.filter(isHard));
    body.innerHTML = `
      <div class="lbl">Ситуация</div>
      <div class="chips">${chips('scene', SCENES)}</div>
      <div class="lbl">Собеседник</div>
      <div class="chips">${chips('partner', PARTNERS, PARTNER_NOTES)}</div>
      <div class="lbl">Слова для практики <span class="lbl-note">необязательно</span></div>
      ${list.length
        ? `<div class="chips" lang="zh">${list.map(w => `<button class="chip" type="button" data-rm="${esc(w)}" aria-label="Убрать ${esc(w)}">${esc(w)} ✕</button>`).join('')}</div>`
        : '<p class="en-hint">Бот будет подводить разговор так, чтобы тебе пришлось сказать эти слова. Найди карточки здесь или выбери их в наборе и нажми «🎙 Поговорить».</p>'}
      ${db.cards.length ? `<div class="search ts-search"><input id="tsQ" class="field" type="search" placeholder="Найти карточку: 字, pinyin или перевод" value="${esc(q)}" autocomplete="off"></div>
      <div class="chips" id="tsFound" lang="zh"></div>` : ''}
      <div class="chips">
        ${hard.length ? `<button class="chip" type="button" id="tsHard">＋ трудные (${hard.length})</button>` : ''}
        ${db.cards.length ? '<button class="chip" type="button" id="tsRand">＋ 5 случайных</button>' : ''}
        ${list.length ? '<button class="chip" type="button" id="tsClear">очистить</button>' : ''}
      </div>
      <button class="btn primary wide tm-go" type="button" id="tsGo">🎙 Начать разговор</button>`;
    const input = $('#tsQ', body);
    if (input) input.oninput = () => { q = input.value; drawFound(); };
    drawFound();
  };
  // search results are redrawn alone so the field keeps focus while typing
  const drawFound = () => {
    const box = $('#tsFound', body);
    if (!box) return;
    const found = q.trim() ? hanzi(db.cards.filter(c => cardMatches(c, q))).filter(w => !list.includes(w)) : [];
    const tr = w => db.cards.find(c => c.hanzi === w).translation || '';
    box.innerHTML = found.map(w => `<button class="chip" type="button" data-add="${esc(w)}">＋ ${esc(w)} <span class="muted" lang="ru">${esc(tr(w))}</span></button>`).join('')
      + (found.length > 1 ? `<button class="chip" type="button" data-add-all>＋ все найденные (${found.length})</button>` : '')
      + (q.trim() && !found.length ? '<p class="chips-hint">Ничего не нашлось среди карточек, которых ещё нет в списке</p>' : '');
  };
  body.onclick = e => {
    const set = e.target.closest('[data-set]');
    if (set) { s[set.dataset.set] = set.dataset.v; return draw(); }
    const rm = e.target.closest('[data-rm]');
    if (rm) { list = list.filter(w => w !== rm.dataset.rm); return draw(); }
    const add = e.target.closest('[data-add]');
    if (add) return addWords([add.dataset.add]);
    if (e.target.closest('[data-add-all]')) return addWords(hanzi(db.cards.filter(c => cardMatches(c, q))));
    if (e.target.closest('#tsHard')) return addWords(shuffle(hanzi(db.cards.filter(isHard))));
    if (e.target.closest('#tsRand')) return addWords(shuffle(hanzi(db.cards).filter(w => !list.includes(w))).slice(0, 5));
    if (e.target.closest('#tsClear')) { list = []; return draw(); }
    if (!e.target.closest('#tsGo')) return;
    prefs.talkScene = s.scene; prefs.talkPartner = s.partner; savePrefs();
    const d = { id: uid(), created: Date.now(), updated: Date.now(), setup: { ...s, words: list }, msgs: [] };
    db.talks.push(d);
    save();
    close();
    location.hash = '#/talk/' + d.id;
  };
  draw();
}

/* ---------- one dialog ---------- */

function renderTalk(id) {
  const d = talkById(id);
  if (talk.cur !== d) { talk.error = ''; talk.retry = null; }
  talk.cur = d;
  app.innerHTML = `
    <header class="top"><div class="top-in">
      <a class="nav-back" href="#/talk">‹ Разговоры</a>
      <h1 class="talk-h">${esc(SCENES[setupOf(d).scene] || 'Разговор')}</h1>
      <button class="link" type="button" id="talkDel">Удалить</button>
    </div></header>
    <main class="wrap talk">
      <div class="tv-bar">
        <button class="chip ${prefs.textPy ? 'on' : ''}" data-tog="textPy" type="button">Пиньинь</button>
        <button class="chip ${prefs.textTr ? 'on' : ''}" data-tog="textTr" type="button">Перевод</button>
        <button class="chip ${prefs.talkMute ? '' : 'on'}" data-tog="talkMute" type="button">🔊 Озвучивать ответы</button>
      </div>
      <p class="talk-sub muted">${esc(setupLabel(d))} · ${esc(talkDate(d.created))}</p>
      <div class="talk-words" id="talkWords"></div>
      <div class="talk-log" id="talkLog"></div>
    </main>
    <footer class="talk-foot">
      <div class="talk-status" id="talkStatus" aria-live="polite"></div>
      <div class="talk-controls">
        <form class="talk-form" id="talkForm">
          <input id="talkText" lang="zh" autocomplete="off" placeholder="или напиши по-китайски">
          <button class="btn small" type="submit" aria-label="Отправить">➤</button>
        </form>
        <button class="talk-mic" type="button" id="talkMic" aria-label="Говорить">🎙</button>
      </div>
    </footer>`;

  $('.talk .tv-bar').onclick = e => {
    const b = e.target.closest('[data-tog]'); if (!b) return;
    const k = b.dataset.tog;
    prefs[k] = !prefs[k];
    savePrefs();
    b.classList.toggle('on', k === 'talkMute' ? !prefs[k] : prefs[k]);
    drawTalk();
  };
  $('#talkDel').onclick = () => {
    if (d.msgs.some(m => m.who === 'me') && !confirm('Удалить этот разговор?')) return;
    db.talks = db.talks.filter(t => t !== d);
    save();
    location.hash = '#/talk';
  };
  $('#talkForm').onsubmit = e => {
    e.preventDefault();
    const t = $('#talkText').value.trim();
    if (!t || isBusy(d) || talk.rec) return;
    $('#talkText').value = '';
    sendLine(d, t);
  };
  $('#talkMic').onclick = () => (talk.rec ? stopRecording() : startRecording(d));
  $('#talkLog').onclick = e => {
    const say = e.target.closest('[data-say]');
    if (say) return speak(say.dataset.say);
    const box = e.target.closest('[data-hint]')?.closest('.tb').querySelector('.tb-hint');
    if (box) box.hidden = !box.hidden;
  };
  $('#talkStatus').onclick = e => { if (e.target.closest('[data-retry]')) (talk.retry || (() => botTurn(d)))(); };

  drawTalk();
  if (!d.msgs.length && !isBusy(d)) botTurn(d);
}

const isBusy = d => talk.busyFor === d.id;

function drawTalk() {
  const log = $('#talkLog'), d = talk.cur;
  if (!log || !d) return; // she left the dialog while a request was running
  const py = !!prefs.textPy, tr = !!prefs.textTr;
  const { words } = setupOf(d), said = saidWords(d);
  // practice words are highlighted wherever they appear; said ones get a tick at the top
  const zh = s => `<div class="tb-zh" lang="zh">${markedHtml(s, words, py)}</div>`;
  $('#talkWords').innerHTML = words.length ? `
    <span class="muted">Сказать: ${said.size} из ${words.length}</span>
    ${words.map(w => `<span class="chip static ${said.has(w) ? 'on' : ''}" lang="zh">${said.has(w) ? '✓ ' : ''}${esc(w)}</span>`).join('')}` : '';
  log.innerHTML = d.msgs.map(m => {
    if (m.who === 'bot') return `
      <div class="tb bot">
        ${zh(m.zh)}
        ${tr && m.ru ? `<div class="tb-ru">${esc(m.ru)}</div>` : ''}
        <div class="tb-tools">
          <button class="link" type="button" data-say="${esc(m.zh)}">🔊</button>
          ${m.hint?.zh ? '<button class="link" type="button" data-hint>💡 Подсказка</button>' : ''}
        </div>
        ${m.hint?.zh ? `<div class="tb-hint" hidden>${zh(m.hint.zh)}<div class="tb-ru">${esc(m.hint.ru || '')}</div>
          <button class="link" type="button" data-say="${esc(m.hint.zh)}">🔊 послушать</button></div>` : ''}
      </div>`;
    const c = m.check;
    if (c?.misheard) return `
      <div class="tb me unclear">
        <div class="tb-was" lang="zh">${esc(m.zh)}</div>
        <div class="tb-explain">🤔 Похоже, я не так расслышал. Скажи ещё раз.</div>
      </div>`;
    if (c && !c.ok && c.corrected) return `
      <div class="tb me wrong">
        <div class="tb-was" lang="zh"><s>${esc(m.zh)}</s></div>
        ${zh(c.corrected)}
        ${c.explain ? `<div class="tb-explain">${esc(c.explain)}</div>` : ''}
        <button class="link" type="button" data-say="${esc(c.corrected)}">🔊 как правильно</button>
      </div>`;
    return `<div class="tb me">${c?.ok ? '<span class="tb-ok">✅</span>' : ''}${zh(m.zh)}</div>`;
  }).join('');

  const busy = isBusy(d) ? talk.busy : '';
  $('#talkStatus').innerHTML = talk.error
    ? `${esc(talk.error)} <button class="link" type="button" data-retry>↻ Ещё раз</button>`
    : talk.rec ? '🔴 Слушаю… нажми 🎙, когда закончишь'
    : esc(busy || 'Нажми 🎙 и говори по-китайски, потом нажми ещё раз');
  $('#talkMic').disabled = !!busy;
  $('#talkMic').classList.toggle('on', !!talk.rec);
  window.scrollTo(0, document.body.scrollHeight);
}

// An error belongs to the dialog it happened in; it is shown only while that dialog is open.
function talkFailed(d, message, retry) {
  if (talk.cur !== d) return;
  talk.error = message;
  talk.retry = retry;
}

function setBusy(d, text) {
  talk.busy = text;
  talk.busyFor = text ? d.id : null;
  if (text && talk.cur === d) { talk.error = ''; talk.retry = null; }
  drawTalk();
}

function sendLine(d, zh) {
  d.msgs.push({ who: 'me', zh });
  saveTalk(d);
  botTurn(d);
}

// Asks for the bot's next line; if her line is the last one, also gets its check.
async function botTurn(d) {
  setBusy(d, 'Думаю…');
  const last = d.msgs[d.msgs.length - 1];
  try {
    const res = await ai('chat', {
      history: d.msgs.map(m => ({ who: m.who, zh: m.zh })),
      known: knownWordsFor([]),
      setup: { ...setupOf(d), said: [...saidWords(d)] }, // counted over the whole dialog, not the lines sent
    });
    if (typeof res.reply?.zh !== 'string' || !res.reply.zh.trim()) throw new Error('нейросеть ответила пустым сообщением');
    if (last?.who === 'me' && res.check) {
      const c = res.check;
      last.check = { misheard: !!c.misheard, ok: !!c.ok, corrected: c.corrected || '', explain: c.explain || '' };
    }
    d.msgs.push({ who: 'bot', zh: res.reply.zh.trim(), ru: res.reply.ru || '', hint: res.hint?.zh ? res.hint : null });
    if (db.talks.includes(d)) saveTalk(d); // not if she deleted the dialog meanwhile
    if (!prefs.talkMute && talk.cur === d && location.hash === '#/talk/' + d.id) speak(res.reply.zh);
  } catch (err) {
    talkFailed(d, 'Не получилось: ' + err.message, () => botTurn(d));
  }
  setBusy(d, '');
}

/* ---------- recording ---------- */

// iPhone records AAC in mp4, other browsers webm/opus.
const REC_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

async function startRecording(d) {
  if (isBusy(d) || talk.rec) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return toast('Этот браузер не умеет записывать звук. Напиши фразу текстом.');
  }
  if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    // iOS plays speech started after an await only if speech was once started inside a tap
    if (!talk.voiceUnlocked) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
      talk.voiceUnlocked = true;
    }
  }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) {
    talkFailed(d, err.name === 'NotAllowedError'
      ? 'Нет доступа к микрофону. Разреши его для этого сайта в настройках Safari.'
      : 'Микрофон не включился: ' + err.message, () => startRecording(d));
    return drawTalk();
  }
  const type = REC_TYPES.find(t => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
  const chunks = [];
  const started = Date.now();
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    stream.getTracks().forEach(t => t.stop()); // release the mic: while it is on, iPhone plays speech quietly
    clearTimeout(rec.limit);
    talk.rec = null;
    const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/mp4' });
    if (rec.cancelled) return drawTalk(); // she left the dialog: dropping the recording is what she asked for
    if (Date.now() - started < REC_MIN_MS) {
      talkFailed(d, 'Запись слишком короткая: нажми 🎙, скажи фразу и только потом нажми ещё раз.', () => startRecording(d));
      return drawTalk();
    }
    if (!blob.size) {
      talkFailed(d, 'Микрофон ничего не записал.', () => startRecording(d));
      return drawTalk();
    }
    if (rec.auto) toast(`Запись остановилась сама через ${REC_MAX_MS / 60000} мин. Отправляю то, что записалось.`);
    recognize(d, blob);
  };
  talk.rec = rec;
  talk.error = '';
  rec.start();
  rec.limit = setTimeout(() => { rec.auto = true; stopRecording(); }, REC_MAX_MS);
  drawTalk();
}

// cancel = true drops the recording (used when she leaves the page)
function stopRecording(cancel = false) {
  const rec = talk.rec;
  if (!rec) return;
  rec.cancelled = cancel;
  if (rec.state !== 'inactive') rec.stop();
}

async function recognize(d, blob) {
  setBusy(d, 'Распознаю…');
  let text;
  try { text = ((await ai('transcribe', blob)).text || '').trim(); }
  catch (err) {
    talkFailed(d, 'Не распознал: ' + err.message, () => recognize(d, blob));
    return setBusy(d, '');
  }
  setBusy(d, '');
  if (!text) {
    talkFailed(d, 'Ничего не расслышал. Попробуй громче или ближе к телефону.', () => startRecording(d));
    return drawTalk();
  }
  sendLine(d, text);
}
