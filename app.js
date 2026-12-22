/* StudyLab — study timer, Pomodoro, study log, spaced repetition, weekly targets, progress.
   All data lives in this browser's localStorage. No server. */
'use strict';

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const KEY = 'studylab.v1';
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const pad = n => String(n).padStart(2, '0');
const dkey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseD = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseD(k); d.setDate(d.getDate() + n); return dkey(d); };
const diffDays = (a, b) => Math.round((parseD(b) - parseD(a)) / 86400000);
const today = () => dkey();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = k => { const d = parseD(k); return `${DOW[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}`; };
const fmtShort = k => { const d = parseD(k); return `${MON[d.getMonth()]} ${d.getDate()}`; };
function fmtHM(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  if (m) return `${m}m`;
  return sec > 0 ? '<1m' : '0m';
}
const fmtHMS = sec => { sec = Math.max(0, Math.floor(sec)); return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`; };
const fmtMS = sec => { sec = Math.max(0, Math.ceil(sec)); return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`; };
const fmtH = (sec, dp = 1) => { const v = +(sec / 3600).toFixed(dp); return `${v}h`; };
const relDay = k => { const n = diffDays(today(), k); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : `in ${n} days`; };
const timeOf = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/* ================= state ================= */
const DEFAULT = () => ({
  v: 1,
  settings: {
    focus: 25, short: 5, long: 15, every: 4, autoBreak: true, autoFocus: false,
    sound: true, notify: false, weekStart: 1, dailyGoal: 6, bg: 'auto', alarmTone: 'chime', alarmRepeat: true, alarmVol: 80,
    intervals: [1, 3, 7, 14, 30, 60], reminderTime: '07:00',
    theme: 'light', name: '', geminiKey: '', geminiModel: 'gemini-2.5-flash',
  },
  subjects: [],   // {id, name, weekly, subs:[{id, name, weekly}]}
  sessions: [],   // {id, date, start, seconds, source:'stopwatch'|'pomodoro'|'manual', subjectId, subId, topic, notes}
  reviews: [],    // {id, studied, base, stage, due, subjectId, subId, topic, notes, history:[], mastered}
  sw: { running: false, startTs: 0, acc: 0, subjectId: '', subId: '', topic: '' },
  pomo: { phase: 'focus', running: false, endTs: 0, remaining: null, count: 0, countDate: '', subjectId: '', subId: '', topic: '', addReview: true },
  lastNotified: '',
});
let S = load();
function load() {
  const d = DEFAULT();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === 'object') {
      return { ...d, ...raw, settings: { ...d.settings, ...(raw.settings || {}) }, sw: { ...d.sw, ...(raw.sw || {}) }, pomo: { ...d.pomo, ...(raw.pomo || {}) } };
    }
  } catch (e) { console.warn('Could not read saved data', e); }
  return d;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('Could not save: storage is full or blocked'); }
}

/* ================= lookups & aggregates ================= */
const subjOf = id => S.subjects.find(s => s.id === id);
const subOf = (sid, subId) => subjOf(sid)?.subs.find(x => x.id === subId);
function subjLabel(sid, subId) {
  const s = subjOf(sid);
  if (!s) return 'General';
  const sub = subOf(sid, subId);
  return sub ? `${s.name} › ${sub.name}` : s.name;
}
const SRC = {
  stopwatch: { label: 'Study timer', color: 'var(--s1)' },
  pomodoro: { label: 'Pomodoro', color: 'var(--s2)' },
  manual: { label: 'Manual', color: 'var(--s3)' },
};
function dayTotals(k) {
  const t = { stopwatch: 0, pomodoro: 0, manual: 0, total: 0 };
  for (const s of S.sessions) if (s.date === k) { t[s.source] = (t[s.source] || 0) + s.seconds; t.total += s.seconds; }
  return t;
}
function swElapsed() { return S.sw.acc + (S.sw.running ? (Date.now() - S.sw.startTs) / 1000 : 0); }
function pomoPhaseDur(p = S.pomo.phase) { return (p === 'focus' ? S.settings.focus : p === 'short' ? S.settings.short : S.settings.long) * 60; }
function pomoRemaining() {
  if (S.pomo.running) return Math.max(0, (S.pomo.endTs - Date.now()) / 1000);
  return S.pomo.remaining ?? pomoPhaseDur();
}
function pomoFocusElapsed() { return S.pomo.phase === 'focus' ? pomoPhaseDur() - pomoRemaining() : 0; }
/** Today's total including live (unsaved) timer time. */
function todayLive() {
  let t = dayTotals(today()).total;
  if (S.sw.running || S.sw.acc > 0) t += swElapsed();
  if (S.pomo.phase === 'focus' && (S.pomo.running || S.pomo.remaining != null)) t += pomoFocusElapsed();
  return t;
}
function weekStartKey(k = today()) {
  const d = parseD(k);
  const diff = (d.getDay() - S.settings.weekStart + 7) % 7;
  return addDays(k, -diff);
}
function weekSessions(ws) {
  const we = addDays(ws, 6);
  return S.sessions.filter(s => s.date >= ws && s.date <= we);
}
function weekProgress(ws) {
  const list = weekSessions(ws);
  return S.subjects.map(sj => {
    const mine = list.filter(s => s.subjectId === sj.id);
    const done = mine.reduce((a, s) => a + s.seconds, 0);
    const subs = sj.subs.map(sb => ({ ...sb, done: mine.filter(s => s.subId === sb.id).reduce((a, s) => a + s.seconds, 0) }));
    const general = mine.filter(s => !s.subId || !sj.subs.some(sb => sb.id === s.subId)).reduce((a, s) => a + s.seconds, 0);
    return { ...sj, done, subs, general };
  });
}
function streak() {
  let n = 0, k = today();
  if (dayTotals(k).total === 0) k = addDays(k, -1); // today not started yet doesn't break the streak
  while (dayTotals(k).total > 0) { n++; k = addDays(k, -1); }
  return n;
}
const reviewsDue = () => S.reviews.filter(r => !r.mastered && r.due <= today()).sort((a, b) => a.due.localeCompare(b.due));

/* ================= sessions & reviews (mutations) ================= */
function addSession({ date, start, seconds, source, subjectId = '', subId = '', topic = '', notes = '' }, addToReview = false) {
  seconds = Math.round(seconds);
  if (seconds < 1) return null;
  const s = { id: uid(), date: date || dkey(new Date(start || Date.now())), start: start || Date.now(), seconds, source, subjectId, subId, topic: topic.trim(), notes: notes.trim() };
  S.sessions.push(s);
  if (addToReview && s.topic) addReview({ studied: s.date, subjectId, subId, topic: s.topic, notes: s.notes });
  save();
  return s;
}
function addReview({ studied, subjectId = '', subId = '', topic, notes = '' }) {
  topic = (topic || '').trim();
  if (!topic) return null;
  const dup = S.reviews.find(r => r.studied === studied && r.subjectId === subjectId && r.topic.toLowerCase() === topic.toLowerCase());
  if (dup) { if (notes && !dup.notes.includes(notes)) dup.notes = (dup.notes ? dup.notes + '\n' : '') + notes; return dup; }
  const iv = S.settings.intervals;
  const r = { id: uid(), studied, base: studied, stage: 0, due: maxKey(addDays(studied, iv[0]), today()), subjectId, subId, topic, notes, history: [], mastered: false };
  S.reviews.push(r);
  return r;
}
const maxKey = (a, b) => (a > b ? a : b);
function reviewResult(id, ok) {
  const r = S.reviews.find(x => x.id === id); if (!r) return;
  const iv = S.settings.intervals, t = today();
  r.history.push({ date: t, ok });
  if (ok) {
    r.stage++;
    if (r.stage >= iv.length) { r.mastered = true; toast(`“${r.topic}” mastered`); }
    else r.due = maxKey(addDays(r.base, iv[r.stage]), addDays(t, 1));
  } else {
    r.stage = 0; r.base = t; r.due = addDays(t, iv[0]);
  }
  save(); render();
}

/* ================= timers ================= */
function swStart() {
  if (S.sw.running) return;
  S.sw.running = true; S.sw.startTs = Date.now(); save(); render();
}
function swPause() {
  if (!S.sw.running) return;
  S.sw.acc += (Date.now() - S.sw.startTs) / 1000; S.sw.running = false; save(); render();
}
function swToggle() { S.sw.running ? swPause() : swStart(); }
function swStop() {
  const total = swElapsed();
  if (total < 5) { swReset(); toast('Timer reset'); return; }
  const startTs = S.sw.running ? S.sw.startTs - S.sw.acc * 1000 : Date.now() - total * 1000;
  if (S.sw.running) swPause();
  openSessionModal({ title: 'Save study session', seconds: total, date: dkey(new Date(startTs)), start: startTs, source: 'stopwatch', subjectId: S.sw.subjectId, subId: S.sw.subId, topic: S.sw.topic, addReview: true, onSaved: () => swReset(true) });
}
function swReset(silent) { S.sw.running = false; S.sw.acc = 0; S.sw.startTs = 0; save(); if (!silent) render(); }

function pomoStart() {
  if (S.pomo.running) return;
  const rem = S.pomo.remaining ?? pomoPhaseDur();
  S.pomo.running = true; S.pomo.endTs = Date.now() + rem * 1000; S.pomo.remaining = rem;
  unlockAudio(); save(); render();
}
function pomoPause() {
  if (!S.pomo.running) return;
  S.pomo.remaining = pomoRemaining(); S.pomo.running = false; save(); render();
}
function pomoToggle() { S.pomo.running ? pomoPause() : pomoStart(); }
function pomoLogFocus(seconds, endTs = Date.now()) {
  if (seconds < 60) return null;
  return addSession({ start: endTs - seconds * 1000, seconds, source: 'pomodoro', subjectId: S.pomo.subjectId, subId: S.pomo.subId, topic: S.pomo.topic }, S.pomo.addReview);
}
function pomoSetPhase(p, autoStart = false, startAt = Date.now()) {
  S.pomo.phase = p; S.pomo.remaining = pomoPhaseDur(p); S.pomo.running = false; S.pomo.endTs = 0;
  if (autoStart) { S.pomo.running = true; S.pomo.endTs = startAt + S.pomo.remaining * 1000; }
}
function pomoCountToday() {
  if (S.pomo.countDate !== today()) { S.pomo.countDate = today(); S.pomo.count = 0; }
  return S.pomo.count;
}
function pomoComplete(late = false) {
  const endTs = S.pomo.endTs || Date.now();
  const was = S.pomo.phase;
  if (was === 'focus') {
    pomoLogFocus(pomoPhaseDur('focus'), endTs);
    pomoCountToday(); S.pomo.count++;
    const next = S.pomo.count % S.settings.every === 0 ? 'long' : 'short';
    pomoSetPhase(next, S.settings.autoBreak && !late, endTs);
    notify('Focus session complete', `Time for a ${next === 'long' ? 'long' : 'short'} break (${pomoPhaseDur(next) / 60} min).`, true);
    toast(`Focus session saved: ${fmtHM(pomoPhaseDur('focus'))}`);
    startAlarm('done', 'Focus complete', S.pomo.running ? `Nice work. Your ${pomoPhaseDur(next) / 60} minute break has started.` : `Nice work. Time for a ${pomoPhaseDur(next) / 60} minute break.`, S.pomo.running ? '' : 'Start break');
  } else {
    pomoSetPhase('focus', S.settings.autoFocus && !late, endTs);
    notify('Break is over', 'Ready for the next focus session?', true);
    toast('Break over');
    startAlarm('break', 'Break is over', S.pomo.running ? 'Your next focus session has started.' : 'Ready for the next focus session?', S.pomo.running ? '' : 'Start focus');
  }
  save(); render();
}
function pomoSkip() {
  if (S.pomo.phase === 'focus') {
    const el = pomoFocusElapsed();
    if (el >= 60) { pomoLogFocus(el); toast(`Logged ${fmtHM(el)} of focus`); }
    pomoCountToday(); S.pomo.count++;
    pomoSetPhase(S.pomo.count % S.settings.every === 0 ? 'long' : 'short');
  } else pomoSetPhase('focus');
  save(); render();
}
function pomoReset() {
  if (S.pomo.phase === 'focus') {
    const el = pomoFocusElapsed();
    if (el >= 60) { pomoLogFocus(el); toast(`Logged ${fmtHM(el)} of focus`); }
  }
  pomoSetPhase(S.pomo.phase); save(); render();
}

/* ================= sound & notifications ================= */
let actx;
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { /* no audio */ } }
function beep(kind = 'done') {
  if (!S.settings.sound) return;
  try {
    unlockAudio();
    const t = actx.currentTime;
    const notes = kind === 'done' ? [784, 988, 1175] : kind === 'break' ? [1175, 988, 784] : [880];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const st = t + i * 0.22;
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.28, st + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.38);
      o.connect(g).connect(actx.destination); o.start(st); o.stop(st + 0.4);
    });
  } catch (e) { /* ignore */ }
}
function canNotify() { return 'Notification' in window && Notification.permission === 'granted' && S.settings.notify; }
function notify(title, body, sticky = false) {
  if (!canNotify()) return;
  try { const n = new Notification(title, { body, icon: 'icon.svg', tag: title, requireInteraction: sticky }); n.onclick = () => { window.focus(); n.close(); stopAlarm(); }; } catch (e) { /* ignore */ }
}

/* ================= alarm: a soft chime that repeats until you stop it ================= */
const ALARM_TONES = { chime: 'Chime', marimba: 'Marimba', digital: 'Digital' };
let alarmT = null, alarmClock = null, alarmStart = 0, master = null, reverb = null;
function audioOut() {
  if (master) return master;
  const comp = actx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master = actx.createGain(); master.gain.value = .7; master.connect(comp).connect(actx.destination);
  const len = Math.floor(actx.sampleRate * 2.4), buf = actx.createBuffer(2, len, actx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
  reverb = actx.createConvolver(); reverb.buffer = buf;
  const wet = actx.createGain(); wet.gain.value = .32; reverb.connect(wet).connect(master);
  return master;
}
function bellNote(f, at, dur, vol, tone) {
  const out = actx.createGain(), dest = audioOut();
  const parts = tone === 'marimba' ? [[1, 1], [3.99, .22], [9.85, .05]] : tone === 'digital' ? [[1, 1]] : [[1, 1], [2.01, .4], [3.02, .18], [4.17, .1], [5.43, .05]];
  parts.forEach(([m, a], k) => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = tone === 'digital' ? 'square' : 'sine'; o.frequency.value = f * m;
    const d = tone === 'digital' ? dur : dur / (1 + k * .9), peak = vol * a * (tone === 'digital' ? .2 : 1);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + (tone === 'marimba' ? .004 : .012));
    if (tone === 'digital') { g.gain.setValueAtTime(peak, at + d - .015); g.gain.exponentialRampToValueAtTime(0.0001, at + d); }
    else g.gain.exponentialRampToValueAtTime(0.0001, at + d);
    o.connect(g).connect(out); o.start(at); o.stop(at + d + .05);
  });
  out.connect(dest); if (tone !== 'digital') out.connect(reverb);
}
const PHRASES = {
  done: [[659.25, 0], [830.61, .17], [987.77, .34], [1318.51, .51], [987.77, .95], [1318.51, 1.12]],
  break: [[987.77, 0], [783.99, .22], [659.25, .44], [739.99, .9], [587.33, 1.12]],
};
function playPhrase(kind, vol) {
  try {
    unlockAudio(); if (!actx) return;
    const t = actx.currentTime + .05, tone = S.settings.alarmTone || 'chime';
    if (tone === 'digital') { [0, .16, .56, .72].forEach(d => bellNote(kind === 'done' ? 1046.5 : 880, t + d, .1, vol, 'digital')); return; }
    PHRASES[kind].forEach(([f, d]) => bellNote(f, t + d, tone === 'marimba' ? .9 : 2.4, vol, tone));
  } catch (e) { /* no audio */ }
}
function alarmVol() { return clamp(S.settings.alarmVol ?? 80, 0, 100) / 100 * .34; }
function startAlarm(kind, title, body, nextLabel) {
  stopAlarm();
  alarmStart = Date.now();
  const repeat = S.settings.alarmRepeat !== false;
  const ring = () => {
    // starts gently and grows a little louder over the first 40 seconds
    if (S.settings.sound) playPhrase(kind, alarmVol() * Math.min(1, .5 + (Date.now() - alarmStart) / 40000));
    if (navigator.vibrate) try { navigator.vibrate([180, 120, 180]); } catch (e) { /* ignore */ }
    if (repeat) alarmT = setTimeout(ring, 3400);
  };
  ring();
  const el = $('#alarm');
  $('#alarmTitle').textContent = title; $('#alarmBody').textContent = body;
  $('#alarmIco').className = 'alarm-ico ' + (kind === 'done' ? 'done' : 'break');
  const nx = $('#alarmNext'); nx.hidden = !nextLabel; nx.textContent = nextLabel || '';
  $('#alarmStop').textContent = repeat ? 'Stop alarm' : 'OK';
  el.hidden = false; el.classList.remove('closing'); document.body.classList.add('alarm-on');
  const upd = () => { const sec = Math.floor((Date.now() - alarmStart) / 1000); $('#alarmFor').textContent = repeat ? `Ringing for ${Math.floor(sec / 60)}:${pad(sec % 60)}` : ''; };
  upd(); alarmClock = setInterval(upd, 1000);
  setTimeout(() => $('#alarmStop').focus({ preventScroll: true }), 60);
}
function stopAlarm() {
  clearTimeout(alarmT); clearInterval(alarmClock); alarmT = alarmClock = null;
  if (navigator.vibrate) try { navigator.vibrate(0); } catch (e) { /* ignore */ }
  const el = $('#alarm'); if (!el || el.hidden) return;
  document.body.classList.remove('alarm-on');
  setTimeout(() => updateViews(), 300);
  if (reduceMotion()) { el.hidden = true; return; }
  el.classList.add('closing'); setTimeout(() => { el.hidden = true; el.classList.remove('closing'); }, 260);
}
// while the alarm is up, Space / Enter / Esc stop it (and do nothing else)
document.addEventListener('keydown', e => {
  const el = $('#alarm'); if (!el || el.hidden) return;
  if (['Escape', 'Enter', ' '].includes(e.key) || e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); stopAlarm(); }
}, true);
async function enableNotifications() {
  if (!('Notification' in window)) { toast('This browser does not support notifications'); return; }
  const p = await Notification.requestPermission();
  S.settings.notify = p === 'granted'; save(); render();
  if (p === 'granted') { notify('Notifications on', 'You will get Pomodoro alerts and your morning review list.'); }
  else toast('Notifications were blocked — allow them in your browser site settings');
}
/** Morning reminder: once a day after the reminder time, while the site is open. */
function checkMorningReminder() {
  const t = today();
  if (S.lastNotified === t) return;
  const [hh, mm] = (S.settings.reminderTime || '07:00').split(':').map(Number);
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) return;
  const due = reviewsDue();
  S.lastNotified = t; save();
  if (!due.length) return;
  notify(`${due.length} topic${due.length > 1 ? 's' : ''} to recall today`, due.slice(0, 5).map(r => '- ' + r.topic).join('\n') + (due.length > 5 ? `\n+${due.length - 5} more` : ''));
}

/* ================= Gemini (optional) ================= */
async function gemini(prompt) {
  const { geminiKey: key, geminiModel: model } = S.settings;
  if (!key) throw new Error('Add your Gemini API key in Settings → AI assistant first.');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.5-flash')}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Request failed (${res.status})`);
  const txt = j?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!txt) throw new Error('Gemini returned an empty answer.');
  return txt;
}
/** Tiny, safe markdown → HTML (escaped first). */
function md(src) {
  const lines = esc(src).split('\n');
  let html = '', inList = false;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>').replace(/`(.+?)`/g, '<code>$1</code>');
  for (let l of lines) {
    const m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (m) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(m[1])}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    const h = l.match(/^#{1,4}\s+(.*)/);
    if (h) html += `<p><strong>${inline(h[1])}</strong></p>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}
async function aiQuiz(reviewId) {
  const r = S.reviews.find(x => x.id === reviewId); if (!r) return;
  openModal({ title: `Recall quiz: ${r.topic}`, body: `<div class="ai-out" id="aiOut"><p>Thinking…</p></div>`, wide: true, footer: `<button type="button" class="btn" data-close>Close</button>` });
  try {
    const txt = await gemini(`You are a study coach using active recall. Create 5 short recall questions for a student reviewing the topic "${r.topic}" (subject: ${subjLabel(r.subjectId, r.subId)}).${r.notes ? ` The student's notes: """${r.notes}"""` : ''}
Format each as:
**Q1.** question
- Answer: short answer
Keep answers to one or two sentences. End with one tip for remembering this topic.`);
    const out = $('#aiOut'); if (out) out.innerHTML = md(txt);
  } catch (e) { const out = $('#aiOut'); if (out) out.innerHTML = `<p class="overdue">${esc(e.message)}</p>`; }
}
async function aiInsights(btn) {
  const out = $('#aiInsightOut'); if (!out) return;
  out.hidden = false; out.innerHTML = '<p>Analysing your last 14 days…</p>'; btn.disabled = true;
  const days = [];
  for (let i = 13; i >= 0; i--) { const k = addDays(today(), -i); days.push(`${k} (${DOW[parseD(k).getDay()]}): ${(dayTotals(k).total / 3600).toFixed(2)}h`); }
  const wp = weekProgress(weekStartKey());
  const targets = wp.map(s => `${s.name}: ${(s.done / 3600).toFixed(1)}h of ${s.weekly}h` + (s.subs.length ? ' [' + s.subs.map(b => `${b.name} ${(b.done / 3600).toFixed(1)}/${b.weekly}h`).join(', ') + ']' : '')).join('\n') || 'No subjects set';
  const dueCount = reviewsDue().length;
  try {
    const txt = await gemini(`You are a friendly, practical study coach. Here is a student's study data.
Daily goal: ${S.settings.dailyGoal}h. Study streak: ${streak()} days. Reviews due today: ${dueCount}.
Daily study time (last 14 days):
${days.join('\n')}
This week's subject targets (week started ${weekStartKey()}, today is ${today()}):
${targets}
Give: 1) a two-sentence summary of how they're doing, 2) 3-4 specific, actionable suggestions (which subject to prioritise and how many hours per remaining day to hit the weekly targets), 3) one short motivating line. Use short bullet points.`);
    out.innerHTML = md(txt);
  } catch (e) { out.innerHTML = `<p class="overdue">${esc(e.message)}</p>`; }
  btn.disabled = false;
}

/* ================= UI primitives ================= */
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" class="toast-undo">Undo</button>' : ''}`;
  t.classList.toggle('has-action', !!undo);
  t.classList.add('show');
  if (undo) t.querySelector('.toast-undo').onclick = () => { undo(); t.classList.remove('show'); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 2600);
}
let modalSubmit = null;
let closeT = null;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function openModal({ title, body, footer = '', onSubmit = null, wide = false }) {
  clearTimeout(closeT); $('#modal').classList.remove('closing');
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = body;
  $('#modalFoot').innerHTML = footer;
  $('#modalForm').classList.toggle('wide', wide);
  modalSubmit = onSubmit;
  $('#modal').hidden = false;
  const first = $('#modalBody input:not([type=checkbox]), #modalBody select, #modalBody textarea');
  if (first && matchMedia('(hover: hover) and (pointer: fine)').matches) setTimeout(() => first.focus(), 30);
}
function closeModal() {
  const m = $('#modal'); modalSubmit = null;
  if (m.hidden || m.classList.contains('closing')) return;
  m.classList.add('closing');
  closeT = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); $('#modalBody').innerHTML = ''; }, reduceMotion() ? 0 : 220);
}
$('#modalForm').addEventListener('submit', e => {
  e.preventDefault();
  if (modalSubmit) { const keep = modalSubmit(new FormData(e.target), e.target); if (keep !== true) closeModal(); }
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden && !$('#modal').classList.contains('closing')) closeModal(); });

function ring(pct, size = 92, stroke = 9, label = '', sub = '') {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = clamp(pct, 0, 1);
  return `<div class="ring ${pct >= 1 ? 'done' : ''}" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}"><circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/>
    <circle class="ring-fill" style="--c:${c}" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}"/></svg>
    <div class="ring-label"><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ''}</div></div>`;
}
const bar = (pct, cls = '') => `<div class="bar ${cls} ${pct >= 1 ? 'done' : ''}"><i style="width:${clamp(pct, 0, 1) * 100}%"></i></div>`;

/** Subject + subcategory <select> pair. Changing the subject repopulates the subcategory list. */
function subjectFields(prefix, subjectId = '', subId = '', labels = true) {
  const sOpts = `<option value="">General (no subject)</option>` + S.subjects.map(s => `<option value="${s.id}" ${s.id === subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  return `<label class="field"><span>${labels ? 'Subject' : ''}</span><select name="${prefix}subject" data-subject-select="${prefix}">${sOpts}</select></label>
  <label class="field"><span>${labels ? 'Sub-category' : ''}</span><select name="${prefix}sub" data-sub-select="${prefix}">${subOptions(subjectId, subId)}</select></label>`;
}
function subOptions(subjectId, subId = '') {
  const s = subjOf(subjectId);
  if (!s || !s.subs.length) return `<option value="">—</option>`;
  return `<option value="">General ${esc(s.name)}</option>` + s.subs.map(b => `<option value="${b.id}" ${b.id === subId ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
}
document.addEventListener('change', e => {
  const sel = e.target.closest('[data-subject-select]');
  if (sel) {
    const p = sel.dataset.subjectSelect;
    const subSel = sel.closest('form, .card, section, .modal')?.querySelector(`[data-sub-select="${p}"]`);
    if (subSel) subSel.innerHTML = subOptions(sel.value);
  }
});

/* ================= Tooltip ================= */
const tip = $('#tooltip');
function showTip(html, x, y) {
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = x + 14, top = y - h - 12;
  if (left + w > innerWidth - 8) left = x - w - 14;
  if (top < 8) top = y + 16;
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}
const hideTip = () => { tip.hidden = true; };
function dayTipHTML(k) {
  const t = dayTotals(k);
  const rows = ['stopwatch', 'pomodoro', 'manual'].map(s => `<div class="tt-row"><span><i style="background:${SRC[s].color}"></i>${SRC[s].label}</span><strong>${fmtHM(t[s])}</strong></div>`).join('');
  return `<div class="tt-title">${fmtDate(k)}</div>${rows}<div class="tt-row tt-total"><span>Total</span><strong>${fmtHM(t.total)}</strong></div>`;
}
document.addEventListener('mousemove', e => {
  const el = e.target.closest('[data-tip-day]');
  if (el) showTip(dayTipHTML(el.dataset.tipDay), e.clientX, e.clientY);
  else if (!tip.hidden) hideTip();
});

/* ================= Navigation ================= */
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  pomo: '<path d="M12 7c-4.5 0-8 3-8 7s3.5 7 8 7 8-3 8-7-3.5-7-8-7z"/><path d="M12 7c0-2 1-3.5 3-4M9 4.5c1 .6 2 1.5 3 2.5"/>',
  log: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  reviews: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5M12 8v4l3 2"/>',
  targets: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  progress: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const TABS = [
  { id: 'home', label: 'Home', title: () => greet(), sub: fmtDate(today()) },
  { id: 'timer', label: 'Study Timer', title: () => 'Study Timer', sub: 'Stop to save a session to your log' },
  { id: 'pomo', label: 'Pomodoro', title: () => 'Pomodoro', sub: 'Focus in sprints, rest in between' },
  { id: 'log', label: 'Study Log', title: () => 'Study Log', sub: 'What you studied, day by day' },
  { id: 'reviews', label: 'Reviews', title: () => 'Reviews', sub: 'Recall topics on the right days' },
  { id: 'targets', label: 'Weekly Targets', title: () => 'Weekly Targets', sub: 'Hours per subject, every week' },
  { id: 'progress', label: 'Progress', title: () => 'Progress', sub: 'Your daily study record' },
  { id: 'settings', label: 'Settings', title: () => 'Settings', sub: '' },
];
function greet() {
  const h = new Date().getHours();
  const g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return S.settings.name ? `${g}, ${S.settings.name}` : g;
}
const GLYPH = {
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="currentColor"/></svg>',
};
function renderHeader(t) {
  const d = new Date(), h = d.getHours(), night = h >= 17 || h < 5;
  const day = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#pageEyebrow').innerHTML = `<span class="eb-ico ${night ? 'moon' : 'sun'}">${GLYPH[night ? 'moon' : 'sun']}</span>${esc(day)}`;
  if (t.id === 'home') {
    const g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening', name = (S.settings.name || '').trim();
    $('#pageTitle').innerHTML = name ? `<span class="g-light">${g},</span> <span class="g-name">${esc(name)}</span>` : `<span class="g-name">${g}</span>`;
    const tl = todayLive(), due = reviewsDue().length;
    $('#pageSub').innerHTML = `<span class="hp-pill ${S.sw.running || S.pomo.running ? 'live' : tl > 0 ? 'on' : ''}"><i></i><span data-live="today-short">${tl > 0 ? fmtHM(tl) : 'Not started'}</span><b>today</b>${tl >= S.settings.dailyGoal * 3600 ? '<em></em><span>goal done</span>' : ''}${due ? `<em></em><span>${due} to recall</span>` : ''}</span>`;
  } else {
    $('#pageTitle').textContent = t.title();
    $('#pageSub').textContent = t.sub;
  }
}
let current = (location.hash || '#home').slice(1);
if (!TABS.some(t => t.id === current)) current = 'home';
let lastTimerTab = 'timer';
function go(id) { if (!TABS.some(t => t.id === id)) return; if (!$('#modal').hidden) closeModal(); if (id === 'timer' || id === 'pomo') lastTimerTab = id; current = id; history.replaceState(null, '', '#' + id); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
function renderNav() {
  const due = reviewsDue().length;
  $('#nav').innerHTML = TABS.map(t => `<button type="button" data-go="${t.id}" class="${t.id === current ? 'active' : ''}" ${t.id === current ? 'aria-current="page"' : ''}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[t.id]}</svg>
    <span class="lbl">${t.label}</span>${t.id === 'reviews' && due ? `<span class="count">${due}</span>` : ''}</button>`).join('');
  $('#tabbar').innerHTML = TABBAR.map(t => { const on = t.match.includes(current); return `<button type="button" data-tab="${t.id}" class="${on ? 'active' : ''}" ${on ? 'aria-current="page"' : ''}>
    <span class="tb-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[t.icon]}</svg>${t.id === 'reviews' && due ? '<i class="tb-dot"></i>' : ''}</span>
    <span>${t.label}</span></button>`; }).join('');
}
const TABBAR = [
  { id: 'home', icon: 'home', label: 'Home', match: ['home'] },
  { id: 'timer', icon: 'timer', label: 'Timer', match: ['timer', 'pomo'] },
  { id: 'log', icon: 'log', label: 'Log', match: ['log'] },
  { id: 'reviews', icon: 'reviews', label: 'Reviews', match: ['reviews'] },
  { id: 'more', icon: 'more', label: 'More', match: ['targets', 'progress', 'settings'] },
];
ICONS.more = '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>';
$('#tabbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  const id = b.dataset.tab;
  if (id === 'more') openMoreSheet();
  else if (id === 'timer') go(S.pomo.running ? 'pomo' : S.sw.running ? 'timer' : lastTimerTab);
  else go(id);
});
function openMoreSheet() {
  const row = (id, label, hint) => `<button type="button" class="sheet-row ${current === id ? 'active' : ''}" data-go="${id}">
    <span class="sr-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[id]}</svg></span>
    <span class="sr-txt"><strong>${label}</strong><small>${hint}</small></span>${ic('right')}</button>`;
  openModal({ title: 'More', body: `<div class="sheet-list">${row('targets', 'Weekly targets', 'Hours per subject this week')}${row('progress', 'Progress', 'Charts and study history')}${row('settings', 'Settings', 'Timers, reminders, AI, backup')}</div>` });
}

/* ================= Icons ================= */
const IC = {
  arrow: '<path d="M7 17 17 7M8 7h9v9"/>',
  star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  rew: '<path d="M11.5 6v12L3 12zM21 6v12l-8.5-6z"/>',
  fwd: '<path d="M12.5 6v12L21 12zM3 6v12l8.5-6z"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  play: '<path d="M7 4.5v15l13-7.5z"/>',
  pause: '<path d="M6.5 4h4v16h-4zM13.5 4h4v16h-4z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  skip: '<path d="M5 5l10 7-10 7zM19 5v14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  later: '<path d="M5 12h13M13 6l6 6-6 6"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  flame: '<path d="M12 3c.8 3.4 5 5.6 5 10.2A5 5 0 0 1 12 18.5a5 5 0 0 1-5-5.3c0-2.3 1.2-3.8 2.5-4.8.2 1.7 1 2.7 2.2 3.2C11.2 9.2 11.4 6 12 3z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  lanes: '<path d="M4 6h9M4 12h15M4 18h6"/>',
  pie: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M15.2 3.6a8.5 8.5 0 0 1 5.2 5.2h-5.2z"/>',
  bars: '<path d="M5 20v-7M10 20V6M15 20v-9M20 20V9"/>',
  recall: '<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1L20.5 8"/><path d="M20.5 3.5V8H16M12 8v4l2.8 1.8"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".6"/><circle cx="4.5" cy="12" r=".6"/><circle cx="4.5" cy="18" r=".6"/>',
  focus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
};
/* coloured glyph tile shown before widget titles */
const WC = { orange: 'var(--sys-orange)', blue: 'var(--sys-blue)', pink: 'var(--sys-pink)', green: 'var(--sys-green)', purple: 'var(--sys-purple)', teal: 'var(--sys-teal)', indigo: 'var(--sys-indigo)', yellow: 'var(--sys-yellow)' };
const wi = (n, c) => `<span class="w-ico" style="--c:${WC[c]}" aria-hidden="true"><svg class="i" viewBox="0 0 24 24">${IC[n]}</svg></span>`;
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
const icf = n => `<svg class="i fill" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
const ICON_GEAR = ic('gear');
const ICON_LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M18 46V18l28 28z" fill="#fff"/><circle cx="42" cy="22" r="6" fill="#fff"/></svg>';
const goBtn = (tab, label) => `<button class="icon-btn" data-go="${tab}" type="button" aria-label="${label}" title="${label}">${ic('arrow')}</button>`;

/* ================= Render: shell ================= */
function render() {
  document.documentElement.dataset.theme = S.settings.theme;
  applyBg();
  renderNav();
  const t = TABS.find(x => x.id === current);
  renderHeader(t);
  $('#navTitle').textContent = t.label;
  $$('.tab').forEach(sec => { sec.hidden = sec.dataset.tab !== current; });
  const due = reviewsDue().length;
  $('#bellBadge').hidden = !due;
  ({ home: renderHome, timer: renderTimer, pomo: renderPomo, log: renderLog, reviews: renderReviews, targets: renderTargets, progress: renderProgress, settings: renderSettings })[current]();
  renderSide();
  if (current !== lastTab) { lastTab = current; playEnter($(`#tab-${current}`)); }
  tick();
}
let lastTab = null, enterT = null;
const COUNT_FMT = { int: v => String(Math.round(v)), long: v => fmtLong(v), h: v => fmtH(v), hm: v => fmtHM(v) };
function playEnter(sec) {
  if (!sec || reduceMotion()) return;
  sec.classList.remove('enter'); document.body.classList.remove('nav-enter');
  void sec.offsetWidth; // restart CSS animations
  sec.querySelectorAll('.card, .review-card, .seg, .mobile-cta, .summary-line').forEach((el, i) => el.style.setProperty('--d', `${Math.min(i, 6) * 35}ms`));
  sec.classList.add('enter'); document.body.classList.add('nav-enter');
  clearTimeout(enterT);
  enterT = setTimeout(() => { sec.classList.remove('enter'); document.body.classList.remove('nav-enter'); }, 1800);
  const ease = t => 1 - Math.pow(1 - t, 3);
  sec.querySelectorAll('[data-count]').forEach(el => {
    const to = +el.dataset.count, fmt = COUNT_FMT[el.dataset.fmt || 'int'], final = el.innerHTML, t0 = performance.now(), dur = 900;
    if (!(to > 0)) return;
    el.classList.add('counting');
    const step = now => {
      const p = Math.min(1, (now - t0) / dur);
      if (!el.isConnected) return;
      if (p < 1) { el.textContent = fmt(to * ease(p)); requestAnimationFrame(step); }
      else { el.innerHTML = final; el.classList.remove('counting'); }
    };
    requestAnimationFrame(step);
  });
}
function renderSide() {
  let html = '';
  if (S.sw.running || S.sw.acc > 0) {
    html = `<div class="sw-head"><span class="status ${S.sw.running ? 'on' : ''}" style="color:${S.sw.running ? 'var(--s1)' : ''}"><span class="dot"></span></span>Study timer</div>
      <div class="sw-time" data-live="sw">${fmtHMS(swElapsed())}</div>
      <div class="row"><button class="btn sm" data-act="sw-toggle" type="button">${S.sw.running ? 'Pause' : 'Resume'}</button><button class="btn ghost sm" data-go="timer" type="button">Open</button></div>`;
  } else if (S.pomo.running || (S.pomo.remaining != null && S.pomo.remaining < pomoPhaseDur())) {
    html = `<div class="sw-head">${phaseName(S.pomo.phase)}</div>
      <div class="sw-time" data-live="pomo">${fmtMS(pomoRemaining())}</div>
      <div class="row"><button class="btn sm" data-act="pomo-toggle" type="button">${S.pomo.running ? 'Pause' : 'Resume'}</button><button class="btn ghost sm" data-go="pomo" type="button">Open</button></div>`;
  }
  $('#sideWidget').innerHTML = html;
  // mobile mini player (shown above the tab bar while a timer runs elsewhere)
  const swOn = S.sw.running || S.sw.acc > 0;
  const pOn = S.pomo.running || (S.pomo.remaining != null && S.pomo.remaining < pomoPhaseDur());
  let mp = '';
  if (swOn && current !== 'timer') mp = `<button class="mp-main" data-go="timer" type="button"><span class="mp-lbl">${S.sw.running ? 'Studying' : 'Paused'}</span><strong data-live="sw">${fmtHMS(swElapsed())}</strong></button>
    <button class="mp-btn" data-act="sw-toggle" type="button" aria-label="${S.sw.running ? 'Pause' : 'Resume'}">${icf(S.sw.running ? 'pause' : 'play')}</button>`;
  else if (pOn && current !== 'pomo') mp = `<button class="mp-main" data-go="pomo" type="button"><span class="mp-lbl">${phaseName(S.pomo.phase)}${S.pomo.running ? '' : ', paused'}</span><strong data-live="pomo">${fmtMS(pomoRemaining())}</strong></button>
    <button class="mp-btn" data-act="pomo-toggle" type="button" aria-label="${S.pomo.running ? 'Pause' : 'Resume'}">${icf(S.pomo.running ? 'pause' : 'play')}</button>`;
  $('#miniPlayer').innerHTML = mp; $('#miniPlayer').hidden = !mp;
  document.body.classList.toggle('has-mp', !!mp);
}
const timerSeg = () => `<div class="seg" role="tablist"><button type="button" role="tab" class="${current === 'timer' ? 'active' : ''}" aria-selected="${current === 'timer'}" data-go="timer">Stopwatch</button><button type="button" role="tab" class="${current === 'pomo' ? 'active' : ''}" aria-selected="${current === 'pomo'}" data-go="pomo">Pomodoro</button></div>`;
const phaseName = p => (p === 'focus' ? 'Focus' : p === 'short' ? 'Short break' : 'Long break');

/* ================= Render: Home ================= */
let homeIntro = true;
const fmtLong = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h} hr ${m} min` : `${m} min`; };
const fmtClock = sec => { sec = Math.max(0, Math.floor(sec)); return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}`; };
const fmtLongH = sec => fmtLong(sec).replace(/([a-z]+)/g, '<small>$1</small>');
const initial = s => (String(s || '?').trim().charAt(0) || '?').toUpperCase();
const SUBJ_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

/* Round dial with minute ticks, progress arc and a knob (Time Tracker style). kind: 'today' | 'pomo' */
const DIAL_R = 138;
const dialKnob = p => { const a = p * 2 * Math.PI - Math.PI / 2; return [(150 + DIAL_R * Math.cos(a)).toFixed(1), (150 + DIAL_R * Math.sin(a)).toFixed(1)]; };
function dialPct(kind) {
  if (kind === 'pomo') { const d = pomoPhaseDur(); return clamp((d - pomoRemaining()) / d, 0, 1); }
  return clamp(todayLive() / (S.settings.dailyGoal * 3600), 0, 1);
}
function dial(kind, center) {
  const C = 2 * Math.PI * DIAL_R, p = dialPct(kind), [kx, ky] = dialKnob(p);
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * 2 * Math.PI - Math.PI / 2, r = 94;
    return `<circle class="tk ${i % 5 ? '' : 'major'}" style="--ti:${i}" cx="${(150 + r * Math.cos(a)).toFixed(1)}" cy="${(150 + r * Math.sin(a)).toFixed(1)}" r="${i % 5 ? 0.9 : 1.7}"/>`;
  }).join('');
  const running = kind === 'pomo' ? S.pomo.running : S.sw.running;
  return `<div class="dial ${running ? 'running' : ''}" data-dial="${kind}"><svg viewBox="0 0 300 300" aria-hidden="true">
    <circle class="d-track" cx="150" cy="150" r="${DIAL_R}"/><circle class="d-disc" cx="150" cy="150" r="106"/>${ticks}
    <circle class="d-prog" cx="150" cy="150" r="${DIAL_R}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}" transform="rotate(-90 150 150)"/>
    <circle class="d-knob" cx="${kx}" cy="${ky}" r="9"/></svg><div class="d-center">${center}</div></div>`;
}
function updateDials() {
  const C = 2 * Math.PI * DIAL_R;
  $$('[data-dial]').forEach(d => {
    const p = dialPct(d.dataset.dial), [x, y] = dialKnob(p);
    d.querySelector('.d-prog').style.strokeDashoffset = C * (1 - p);
    const k = d.querySelector('.d-knob'); k.setAttribute('cx', x); k.setAttribute('cy', y);
  });
}

/* 270° gauge for the activity-rings card */
function gauge(p, label, value, color) {
  const r = 34, C = 2 * Math.PI * r, arc = C, f = arc * clamp(p, 0, 1);
  return `<div class="gauge" style="--gc:${color}"><div class="g-ring"><svg viewBox="0 0 84 84" aria-hidden="true">
    <circle cx="42" cy="42" r="${r}" class="g-track" stroke-dasharray="${arc} ${C}" transform="rotate(-90 42 42)"/>
    ${f > 0 ? `<circle cx="42" cy="42" r="${r}" class="g-fill" style="stroke:${color}" stroke-dasharray="${f} ${C}" transform="rotate(-90 42 42)"/>` : ''}</svg>
    <strong>${value}</strong></div><span>${label}</span></div>`;
}

/* seconds studied in each hour of day k (timer + Pomodoro sessions, plus a running timer) */
function hourBins(k) {
  const bins = Array(24).fill(0);
  const add = (start, sec) => {
    let t = start; const end = start + sec * 1000;
    while (t < end) {
      const d = new Date(t);
      if (dkey(d) !== k) { t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); continue; }
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const stop = Math.min(next, end);
      bins[d.getHours()] += (stop - t) / 1000; t = stop;
    }
  };
  S.sessions.filter(s => s.source !== 'manual' && Math.abs(diffDays(k, s.date)) <= 1).forEach(s => add(s.start, s.seconds));
  if (k === today() && S.sw.running) add(S.sw.startTs, (Date.now() - S.sw.startTs) / 1000);
  return bins;
}

/* Gantt-style sessions timeline for the last 4 days */
function timelineHTML() {
  const t = today(), days = [0, 1, 2, 3].map(i => addDays(t, -i));
  const hOf = ts => { const d = new Date(ts); return d.getHours() + d.getMinutes() / 60; };
  const rows = days.map(k => {
    const items = S.sessions.filter(s => s.date === k && s.source !== 'manual').map(s => {
      const a = hOf(s.start); return { a, b: Math.min(24, a + s.seconds / 3600), c: SRC[s.source].color, tip: `${s.topic || subjLabel(s.subjectId, s.subId)}, ${timeOf(s.start)}, ${fmtHM(s.seconds)}` };
    });
    if (k === t && S.sw.running) { const a = hOf(S.sw.startTs - S.sw.acc * 1000); items.push({ a, b: Math.max(a + 0.05, hOf(Date.now())), c: SRC.stopwatch.color, tip: 'Running now', live: true }); }
    return { k, items };
  });
  const all = rows.flatMap(r => r.items);
  let lo = all.length ? Math.floor(Math.min(...all.map(i => i.a))) : 8, hi = all.length ? Math.ceil(Math.max(...all.map(i => i.b))) : 20;
  if (hi - lo < 6) { const mid = (lo + hi) / 2; lo = Math.max(0, Math.floor(mid - 3)); hi = Math.min(24, lo + 6); lo = hi - 6; }
  const span = hi - lo, step = span > 12 ? 3 : span > 7 ? 2 : 1;
  const x = h => ((h - lo) / span) * 100;
  const lbl = h => { const hh = h % 24; return hh === 0 ? '12 am' : hh === 12 ? '12 pm' : hh < 12 ? `${hh} am` : `${hh - 12} pm`; };
  const ticks = []; for (let h = Math.ceil(lo / step) * step; h <= hi; h += step) ticks.push(h);
  const dayName = k => (k === t ? 'Today' : k === addDays(t, -1) ? 'Yesterday' : `${DOW[parseD(k).getDay()]} ${parseD(k).getDate()}`);
  return `<div class="tl">
    <div class="tl-labels">${rows.map(r => `<span>${dayName(r.k)}</span>`).join('')}</div>
    <div class="tl-plot">${ticks.map(h => `<i class="tl-grid" style="left:${x(h)}%"></i>`).join('')}
      ${rows.map((r, ri) => `<div class="tl-track" data-tip-day="${r.k}">${r.items.map((i, ii) => `<i class="tl-bar ${i.live ? 'live' : ''}" style="--i:${ri * 3 + ii};left:${x(i.a)}%;width:${Math.max(0.5, x(i.b) - x(i.a))}%;--c:${i.c}" title="${esc(i.tip)}"><b></b></i>`).join('')}</div>`).join('')}
      ${ticks.map(h => `<span class="tl-tick" style="left:${x(h)}%">${lbl(h)}</span>`).join('')}
    </div></div>`;
}

let dateView = 'week';
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/* smooth SVG path through points (Catmull-Rom → Bézier) */
function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}
/* small donut used by the fitness tiles and the glow capsules */
function donut(p, size, stroke, cls, grad = '') {
  const r = (size - stroke) / 2, C = 2 * Math.PI * r, f = C * clamp(p, 0, 1);
  return `<svg class="donut ${cls}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">${grad}
    <circle class="dn-track" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
    ${f > 0 ? `<circle class="dn-fill ring-fill" style="--c:${C}" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" stroke-dasharray="${C}" stroke-dashoffset="${C - f}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` : ''}</svg>`;
}
function renderHome() {
  setTimeout(() => { homeIntro = false; }, 0);
  const t = today(), td = parseD(t), goal = S.settings.dailyGoal * 3600, every = S.settings.every;
  const ws = weekStartKey(), wp = weekProgress(ws);
  const wDone = wp.reduce((a, s) => a + s.done, 0), wTarget = wp.reduce((a, s) => a + s.weekly * 3600, 0);
  const due = reviewsDue(), live = todayLive(), thisWeek = sumRange(ws, t);
  const nPomo = pomoCountToday(), stk = streak();
  const swOn = S.sw.running || S.sw.acc > 0;
  const dayTot = k => (k === t ? live : dayTotals(k).total);

  /* --- date widget (frosted glass over a colour glow) --- */
  const strip = Array.from({ length: 7 }, (_, i) => addDays(t, i - 3));
  const drop = [30, 15, 5, 0, 5, 15, 30];
  const weekHTML = `<div class="dw-days">
      <svg class="dw-arc" viewBox="0 0 700 140" preserveAspectRatio="none" aria-hidden="true"><path d="M-10 62 Q350 -6 710 62"/><path d="M-10 136 Q350 68 710 136"/></svg>
      ${strip.map((k, i) => { const d = parseD(k), v = dayTot(k); return `<button class="dw-day ${k === t ? 'on' : ''} ${v > 0 ? 'has' : ''} ${k > t ? 'future' : ''}" style="--y:${drop[i]}px;--i:${i}" data-tip-day="${k}" data-go="log" type="button"><small>${DOW[d.getDay()]}</small><b>${d.getDate()}</b></button>`; }).join('')}
    </div>`;
  const first = new Date(td.getFullYear(), td.getMonth(), 1), lead = (first.getDay() + 6) % 7, nDays = new Date(td.getFullYear(), td.getMonth() + 1, 0).getDate();
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span></span>';
  for (let d = 1; d <= nDays; d++) { const k = `${td.getFullYear()}-${pad(td.getMonth() + 1)}-${pad(d)}`; cells += `<span class="${k === t ? 'on' : ''} ${dayTot(k) > 0 ? 'has' : ''}" ${dayTot(k) > 0 ? `data-tip-day="${k}"` : ''}>${d}</span>`; }
  const monthHTML = `<div class="dw-month">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<em>${x}</em>`).join('')}${cells}</div>`;

  /* --- 14-day trend for the dark chart card --- */
  const last = Array.from({ length: 14 }, (_, i) => addDays(t, i - 13)).map(k => ({ k, v: dayTot(k) }));
  const sum14 = last.reduce((a, d) => a + d.v, 0), a7 = last.slice(7).reduce((a, d) => a + d.v, 0), b7 = last.slice(0, 7).reduce((a, d) => a + d.v, 0);
  const chg = b7 > 0 ? Math.round(((a7 - b7) / b7) * 100) : (a7 > 0 ? 100 : 0);
  const maxV = Math.max(goal, ...last.map(d => d.v)) || 1;
  const pts = last.map((d, i) => [6 + (i * 288) / 13, 104 - (d.v / maxV) * 88]);
  const line = smoothPath(pts), area = line ? `${line} L${pts[pts.length - 1][0]} 120 L${pts[0][0]} 120 Z` : '';

  /* --- 10-day sparkline for the streak tile --- */
  const spark = Array.from({ length: 10 }, (_, i) => dayTot(addDays(t, i - 9)));
  const smax = Math.max(...spark) || 1, sp = spark.map((v, i) => [4 + i * 10.2, 44 - (v / smax) * 36]);
  const weekBars = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const wbMax = Math.max(goal, ...weekBars.map(dayTot)) || 1;

  const subj = subjOf(S.sw.subjectId);
  const mdTitle = S.sw.topic || subj?.name || 'Study timer';
  const mdSub = S.sw.running ? `Studying · <span data-live="sw">${fmtHMS(swElapsed())}</span>` : swOn ? `Paused at ${fmtHMS(swElapsed())}` : (subj ? subjLabel(S.sw.subjectId, S.sw.subId) : 'Ready when you are');
  const goalP = clamp(live / goal, 0, 1), weekP = wTarget ? clamp(wDone / wTarget, 0, 1) : clamp(thisWeek / (goal * 7), 0, 1);
  const gradG = '<defs><linearGradient id="cgG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6dffb8"/><stop offset="1" stop-color="#12b886"/></linearGradient></defs>';
  const gradP = '<defs><linearGradient id="cgP" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff6ec4"/><stop offset="1" stop-color="#a34dff"/></linearGradient></defs>';
  const recent = [...S.sessions].sort((a, b) => b.start - a.start).slice(0, 4);

  $('#tab-home').innerHTML = `
  <div class="bento ref">
    <div class="w-datewrap">
      <div class="dw-glow" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="card dw">
        <div class="dw-top">
          <div class="dw-seg" role="tablist"><button type="button" class="${dateView === 'week' ? 'active' : ''}" data-act="date-view" data-v="week">Weekly</button><button type="button" class="${dateView === 'month' ? 'active' : ''}" data-act="date-view" data-v="month">Monthly</button></div>
          <button class="dw-gear" data-go="settings" type="button" aria-label="Settings">${ICON_GEAR}</button>
        </div>
        <div class="dw-title"><span>${MONTH_FULL[td.getMonth()]}</span><span data-count="${td.getDate()}">${td.getDate()}</span></div>
        ${dateView === 'week' ? weekHTML : monthHTML}
        <div class="dw-foot">
          <button class="dw-note" data-act="quick-log" type="button">${ic('edit')}<span>Add study time…</span></button>
          <button class="dw-new" data-act="add-review" type="button">${ic('plus')}New topic</button>
        </div>
      </div>
    </div>

    <div class="card w-media">
      <div class="md-top"><span class="md-art ${S.sw.running ? 'running' : ''}" style="--sec:-${(swElapsed() % 60).toFixed(2)}s" aria-hidden="true"><svg viewBox="0 0 24 24"><path class="md-crown" d="M9.5 2.6h5M12 2.6v2.6M18.4 6.4l1.5-1.5"/><circle class="md-face" cx="12" cy="13.6" r="7.6"/><path class="md-ticks" d="M12 7.4v1.2M12 18.6v1.2M5.8 13.6h1.2M17 13.6h1.2"/><line class="md-hand" x1="12" y1="13.6" x2="12" y2="8.6"/><circle class="md-pin" cx="12" cy="13.6" r="1.4"/></svg></span><div class="md-info"><strong>${esc(mdTitle)}</strong><span>${mdSub}</span></div></div>
      <div class="md-ctl">
        <button type="button" data-act="sw-discard" aria-label="Discard timer" title="Discard" ${swOn ? '' : 'disabled'}>${icf('rew')}</button>
        <button type="button" class="md-play" data-act="sw-toggle" aria-label="${S.sw.running ? 'Pause' : 'Start'} study timer">${icf(S.sw.running ? 'pause' : 'play')}</button>
        <button type="button" data-act="sw-stop" aria-label="Stop and save" title="Stop and save" ${swOn ? '' : 'disabled'}>${icf('fwd')}</button>
      </div>
      <div class="md-bar"><i style="width:${goalP * 100}%"></i></div>
      <div class="md-times"><span data-live="today-hm">${fmtClock(live)}</span><span>${pad(S.settings.dailyGoal)}:00</span></div>
    </div>

    <div class="w-caps">
      <div class="cap">${donut(goalP, 64, 11, 'g', gradG)}<div><strong data-count="${Math.round(goalP * 100)}">${Math.round(goalP * 100)}%</strong><small>Daily goal</small></div></div>
      <div class="cap">${donut(weekP, 64, 11, 'p', gradP)}<div><strong>${fmtH(thisWeek)}</strong><small>This week</small></div></div>
    </div>

    <div class="card ft peach"><div class="ft-head">${wi('flame', 'orange')}Today</div>
      <div class="ft-body"><div class="ft-val"><strong data-live="today-hm">${fmtClock(live)}</strong><small>of ${S.settings.dailyGoal} hours</small></div>${donut(goalP, 70, 10, 'o')}</div></div>
    <div class="card ft sky"><div class="ft-head">${wi('focus', 'blue')}Focus</div>
      <div class="ft-body"><div class="ft-val"><strong data-count="${nPomo}">${nPomo}</strong><small>of ${every} sprints</small></div>${donut(nPomo / every, 70, 10, 'b')}</div></div>
    <div class="card ft cream"><div class="ft-head">${wi('moon', 'yellow')}Week</div>
      <div class="ft-body"><div class="ft-val"><strong>${(thisWeek / 3600).toFixed(1)}</strong><small>${wTarget ? `of ${Math.round(wTarget / 3600)} hours` : 'hours this week'}</small></div>
      <div class="ft-bars">${weekBars.map((k, i) => `<i class="${k === t ? 'on' : ''}" style="--i:${i};height:${Math.max(8, (dayTot(k) / wbMax) * 100)}%" data-tip-day="${k}"></i>`).join('')}</div></div></div>
    <div class="card ft mint"><div class="ft-head">${wi('spark', 'green')}Streak</div>
      <div class="ft-body"><div class="ft-val"><strong data-count="${stk}">${stk}</strong><small>day${stk === 1 ? '' : 's'} in a row</small></div>
      <svg class="ft-line" viewBox="0 0 100 50" aria-hidden="true"><path d="${smoothPath(sp)}"/></svg></div></div>

    <div class="card w-timeline">
      <div class="card-head"><span class="w-title">${wi('lanes', 'blue')}Study sessions</span><button class="icon-btn" data-go="progress" type="button" aria-label="Open progress">${ic('arrow')}</button></div>
      ${timelineHTML()}
      <div class="legend-row mt-16">${['stopwatch', 'pomodoro'].map(s => `<span><i class="sw" style="background:${SRC[s].color}"></i>${SRC[s].label}</span>`).join('')}<span class="muted">Manual entries have no clock time</span></div>
    </div>

    <div class="card w-notes">
      <div class="card-head"><span class="w-title">${wi('recall', 'blue')}Recall today</span><button class="link-btn" data-act="add-review" type="button">${ic('plus')}Add</button></div>
      ${due.length ? `<div class="nstack">${due.slice(0, 3).map((r, i) => { const late = diffDays(r.due, t); return `<button class="note" style="--n:${i}" data-go="reviews" type="button">
          <span class="n-ico">${ICON_LOGO}</span>
          <span class="n-main"><span class="n-top"><b><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1.5 8 5 2 8.5z"/></svg>Recall</b><time>${late > 0 ? `${late}d late` : 'Today'}</time></span>
          <strong>${esc(r.topic)}</strong><small>${esc(subjLabel(r.subjectId, r.subId))}, studied ${relDay(r.studied)}</small></span>
          <span class="n-star">${ic('star')}</span></button>`; }).join('')}</div>`
        : `<p class="w-hint">You're all caught up. New topics come back on day ${S.settings.intervals.slice(0, 3).join(', ')} and so on.</p>`}
    </div>

    <div class="card w-trend">
      <div class="tr-head"><span>Your last two weeks</span>${sum14 > 0 ? `<span class="tr-chip ${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg)}%</span>` : ''}</div>
      <div class="tr-big">${fmtLongH(sum14)}</div>
      <svg class="tr-chart" viewBox="0 0 300 120" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="trf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd25a" stop-opacity=".42"/><stop offset="1" stop-color="#ffd25a" stop-opacity="0"/></linearGradient></defs>
        <path class="tr-grid" d="M0 30H300M0 62H300M0 94H300"/>
        <path class="tr-area" d="${area}"/><path class="tr-line" d="${line}"/>
        <circle class="tr-dot" cx="${pts[13][0]}" cy="${pts[13][1]}" r="4.5"/></svg>
      <div class="tr-axis"><span>${fmtShort(last[0].k)}</span><span>${fmtShort(last[7].k)}</span><span>Today</span></div>
    </div>

    <div class="card w-recent">
      <div class="card-head"><span class="w-title">${wi('list', 'indigo')}Recent</span><button class="link-btn" data-act="quick-log" type="button">${ic('plus')}Log</button></div>
      ${recent.length ? `<div class="list">${recent.map(s => sessionRow(s)).join('')}</div>` : `<p class="w-hint">Your sessions will show up here. Start the timer whenever you're ready.</p>`}
    </div>
  </div>`;
}
function sumRange(a, b) { return S.sessions.filter(s => s.date >= a && s.date <= b).reduce((x, s) => x + s.seconds, 0); }
function sessionRow(s, withActions = false) {
  return `<div class="li ${withActions ? 'editable' : ''}">
    <span class="tile" style="--c:${SRC[s.source].color}">${esc(initial(subjOf(s.subjectId)?.name || s.topic || 'G'))}</span>
    <div class="li-main" ${withActions ? `data-act="edit-session" data-id="${s.id}" role="button" tabindex="0" aria-label="Edit ${esc(s.topic || 'session')}"` : ''}><strong>${esc(s.topic || subjLabel(s.subjectId, s.subId))}</strong>
      <small><span class="dot" style="background:${SRC[s.source].color}" title="${SRC[s.source].label}"></span>${esc(subjLabel(s.subjectId, s.subId))}${s.source !== 'manual' ? ', ' + timeOf(s.start) : ''}${withActions ? '' : ', ' + relDay(s.date)}</small></div>
    ${withActions ? `<div class="entry-actions"><button class="icon-btn bare" data-act="edit-session" data-id="${s.id}" type="button" aria-label="Edit">${ic('edit')}</button><button class="icon-btn bare" data-act="del-session" data-id="${s.id}" type="button" aria-label="Delete">${ic('trash')}</button></div>` : ''}
    <span class="li-val">${fmtHM(s.seconds)}</span></div>`;
}
const srcLegend = tt => `<div class="stack" style="gap:10px">${['stopwatch', 'pomodoro', 'manual'].map(s => `<div class="row between"><span class="row" style="gap:8px"><span class="dot" style="background:${SRC[s].color}"></span>${SRC[s].label}</span><span class="muted">${fmtHM(tt[s])}</span></div>`).join('')}</div>`;

/* ================= Render: Study timer ================= */
function renderTimer() {
  const t = today(), tt = dayTotals(t), goal = S.settings.dailyGoal * 3600, el = swElapsed();
  const todays = S.sessions.filter(s => s.date === t).sort((a, b) => b.start - a.start);
  $('#tab-timer').innerHTML = `${timerSeg()}
  <div class="grid g-split">
    <div class="card black timer-card">
      <div class="row between"><span class="status ${S.sw.running ? 'on' : ''}"><span class="dot"></span>${S.sw.running ? 'Running' : el > 0 ? 'Paused' : 'Ready'}</span><span class="card-sub kbd-hint"><span class="kbd">Space</span> start / pause</span>${viewBtns('sw')}</div>
      ${dial('today', `<strong data-live="sw">${fmtHMS(el)}</strong><small>today <span data-live="today-big">${fmtHM(todayLive())}</span> of ${S.settings.dailyGoal}h</small>`)}
      <div class="ctl-row">
        <div class="row" style="gap:10px">
          <button class="sq-ctl white big ${S.sw.running ? 'on' : ''}" data-act="sw-toggle" type="button">${S.sw.running ? 'Pause' : el > 0 ? 'Resume' : 'Start'}</button>
          <button class="sq-ctl big" data-act="sw-stop" type="button" title="Stop and save" ${el > 0 ? '' : 'disabled'}>Save</button>
        </div>
        <button class="sq-ctl big" data-act="sw-discard" type="button" title="Discard" ${el > 0 ? '' : 'disabled'}>Cancel</button>
      </div>
      <div class="timer-setup">
        ${subjectFields('sw', S.sw.subjectId, S.sw.subId)}
        <label class="field full"><span>Topic</span><input data-bind="sw.topic" value="${esc(S.sw.topic)}" placeholder="What are you studying?" autocomplete="off"></label>
      </div>
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><span class="w-title" style="--tc:${WC.orange}">${wi('clock', 'orange')}Today</span><span class="card-sub">goal ${S.settings.dailyGoal}h</span></div>
        <div class="row" style="gap:24px;flex-wrap:nowrap">${ring(todayLive() / goal, 96, 8, fmtHM(todayLive()))}<div style="flex:1">${srcLegend(tt)}</div></div>
      </div>
      <div class="card">
        <div class="card-head"><span class="w-title" style="--tc:${WC.indigo}">${wi('list', 'indigo')}Sessions today</span></div>
        ${todays.length ? `<div class="list">${todays.map(s => sessionRow(s, true)).join('')}</div>` : `<div class="empty">No sessions yet. Press play, study, then stop to save.</div>`}
      </div>
    </div>
  </div>`;
}

/* ================= Render: Pomodoro ================= */
function renderPomo() {
  const p = S.pomo, set = S.settings;
  const rem = pomoRemaining(), dur = pomoPhaseDur();
  const n = pomoCountToday();
  const dots = Math.max(set.every, Math.ceil((n + 1) / set.every) * set.every);
  $('#tab-pomo').innerHTML = `${timerSeg()}
  <div class="grid g-split">
    <div class="card black pomo-wrap">
      ${viewBtns('pomo')}
      <div class="segmented" role="tablist">${['focus', 'short', 'long'].map(ph => `<button type="button" role="tab" aria-selected="${p.phase === ph}" class="${p.phase === ph ? 'active' : ''}" data-act="pomo-phase" data-phase="${ph}">${phaseName(ph)}</button>`).join('')}</div>
      ${dial('pomo', `<strong data-live="pomo">${fmtMS(rem)}</strong><small>${p.running ? (p.phase === 'focus' ? 'focusing' : 'on a break') : rem < dur ? 'paused' : dur / 60 + ' min'}</small>`)}
      <div class="ctl-row">
        <div class="row" style="gap:10px">
          <button class="sq-ctl white big ${p.running ? 'on' : ''}" data-act="pomo-toggle" type="button">${p.running ? 'Pause' : 'Start'}</button>
          <button class="sq-ctl big" data-act="pomo-skip" type="button" title="Skip to next">Skip</button>
        </div>
        <div class="pomo-dots" title="${n} pomodoros today">${Array.from({ length: dots }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div>
        <button class="sq-ctl big" data-act="pomo-reset" type="button" title="Reset">Reset</button>
      </div>
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><span class="w-title" style="--tc:${WC.pink}">${wi('focus', 'pink')}Focus on</span></div>
        <div class="form-grid">
          ${subjectFields('pomo', p.subjectId, p.subId)}
          <label class="field full"><span>Topic</span><input data-bind="pomo.topic" value="${esc(p.topic)}" placeholder="e.g. Organic chemistry — alkenes" autocomplete="off"></label>
          <label class="check full"><input type="checkbox" data-bind="pomo.addReview" ${p.addReview ? 'checked' : ''}> Add topic to spaced repetition</label>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><span class="w-title" style="--tc:${WC.teal}">${wi('sliders', 'teal')}Lengths (minutes)</span><button class="btn ghost sm" data-act="pomo-defaults" type="button">25 / 5</button></div>
        <div class="len-grid">
          ${[['focus', 'Focus'], ['short', 'Short'], ['long', 'Long'], ['every', 'Long after']].map(([k, l]) => `<label class="field"><span>${l}</span><input type="number" min="1" max="${k === 'every' ? 12 : 180}" value="${set[k]}" data-setting-num="${k}"></label>`).join('')}
        </div>
        <div class="setting-row mt-16"><div class="lbl"><strong>Auto-start breaks</strong></div><label class="switch"><input type="checkbox" data-setting-bool="autoBreak" ${set.autoBreak ? 'checked' : ''}><span></span></label></div>
        <div class="setting-row"><div class="lbl"><strong>Auto-start next focus</strong></div><label class="switch"><input type="checkbox" data-setting-bool="autoFocus" ${set.autoFocus ? 'checked' : ''}><span></span></label></div>
      </div>
    </div>
  </div>`;
}

/* ================= Render: Study log ================= */
let logDays = 14;
function renderLog() {
  const t = today();
  const start = addDays(t, -(logDays - 1));
  const list = S.sessions.filter(s => s.date >= start).sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
  const groups = {};
  list.forEach(s => (groups[s.date] = groups[s.date] || []).push(s));
  const older = S.sessions.some(s => s.date < start);
  $('#tab-log').innerHTML = `
  <button class="btn mobile-cta" data-act="quick-log" type="button">${ic('plus')}New entry</button>
  <div class="grid g-split-r">
    <form class="card" id="logForm">
      <div class="card-head"><span class="card-title">New entry</span></div>
      <div class="form-grid">
        <label class="field"><span>Date</span><input type="date" name="date" value="${t}" max="${t}" required></label>
        <div class="field"><span>Time spent</span><div class="row" style="flex-wrap:nowrap;gap:6px"><input type="number" name="h" min="0" max="24" placeholder="h" style="text-align:center"><input type="number" name="m" min="0" max="59" placeholder="min" style="text-align:center"></div></div>
        ${subjectFields('log')}
        <label class="field full"><span>Topic</span><input name="topic" placeholder="e.g. Newton's laws — friction" autocomplete="off" required></label>
        <label class="field full"><span>Notes</span><textarea name="notes" placeholder="Key points to recall later"></textarea></label>
        <label class="check full"><input type="checkbox" name="review" checked> Add to spaced repetition</label>
      </div>
      <button class="btn mt-24" type="submit" style="width:100%">Save</button>
    </form>
    <div class="card">
      <div class="card-head"><span class="card-title">Log</span><span class="card-sub">${fmtHM(list.reduce((a, s) => a + s.seconds, 0))} in ${logDays} days</span></div>
      ${Object.keys(groups).length ? Object.entries(groups).map(([k, ss]) => `<div class="day-group"><h4><span>${k === t ? 'Today' : k === addDays(t, -1) ? 'Yesterday' : fmtDate(k)}</span><span>${fmtHM(ss.reduce((a, s) => a + s.seconds, 0))}</span></h4>
        <div class="list">${ss.map(s => sessionRow(s, true)).join('')}</div></div>`).join('') : `<div class="empty">No entries yet. Timer and Pomodoro sessions appear here automatically.</div>`}
      ${older ? `<div class="row mt-16" style="justify-content:center"><button class="btn ghost sm" data-act="log-more" type="button">Show older</button></div>` : ''}
    </div>
  </div>`;
  $('#logForm').addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const secs = (+f.get('h') || 0) * 3600 + (+f.get('m') || 0) * 60;
    const topic = (f.get('topic') || '').trim();
    if (!topic) { toast('Add the topic you studied'); return; }
    if (!secs && !f.get('review')) { toast('Add the time you spent'); return; }
    const date = f.get('date') || t;
    if (secs) addSession({ date, start: parseD(date).getTime() + 12 * 3600000, seconds: secs, source: 'manual', subjectId: f.get('logsubject'), subId: f.get('logsub'), topic, notes: f.get('notes') || '' }, !!f.get('review'));
    else { addReview({ studied: date, subjectId: f.get('logsubject'), subId: f.get('logsub'), topic, notes: f.get('notes') || '' }); save(); }
    toast(secs ? `Saved ${fmtHM(secs)} of ${topic}` : `Added “${topic}” to reviews`);
    render();
  });
}

/* ================= Session modal (save / edit) ================= */
function openSessionModal({ title, id = null, seconds, date, start, source, subjectId = '', subId = '', topic = '', notes = '', addReview: rev = true, onSaved }) {
  const mins = Math.max(1, Math.round(seconds / 60));
  openModal({
    title,
    body: `<div class="form-grid">
      <label class="field"><span>Date</span><input type="date" name="date" value="${date}" max="${today()}"></label>
      <label class="field"><span>Minutes</span><input type="number" name="mins" min="1" max="1440" value="${mins}"></label>
      ${subjectFields('m', subjectId, subId)}
      <label class="field full"><span>Topic</span><input name="topic" value="${esc(topic)}" placeholder="What did you study?" autocomplete="off"></label>
      <label class="field full"><span>Notes</span><textarea name="notes" placeholder="Key points to recall later">${esc(notes)}</textarea></label>
      ${id ? '' : `<label class="check full"><input type="checkbox" name="review" ${rev ? 'checked' : ''}> Add to spaced repetition</label>`}
    </div>`,
    footer: `${id ? '<button type="button" class="btn danger" id="delSession">Delete</button>' : '<button type="button" class="btn danger" data-act="modal-discard">Discard</button>'}<span class="spacer"></span><button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn">${id ? 'Save changes' : 'Save session'}</button>`,
    onSubmit: f => {
      const secs = clamp(+f.get('mins') || 0, 1, 1440) * 60;
      const data = { date: f.get('date') || date, subjectId: f.get('msubject'), subId: f.get('msub'), topic: (f.get('topic') || '').trim(), notes: (f.get('notes') || '').trim() };
      if (id) {
        const s = S.sessions.find(x => x.id === id);
        if (s) Object.assign(s, data, { seconds: secs });
        save(); toast('Session updated');
      } else {
        addSession({ ...data, start, seconds: secs, source }, !!f.get('review'));
        toast(`Saved ${fmtHM(secs)}`);
        onSaved && onSaved();
      }
      render();
    },
  });
  if (id) {
    $('#delSession').onclick = () => {
      const i = S.sessions.findIndex(x => x.id === id); if (i < 0) return;
      const [gone] = S.sessions.splice(i, 1); save(); closeModal(); render();
      toast('Session deleted', () => { S.sessions.splice(i, 0, gone); save(); render(); });
    };
  }
  if (!id) {
    const d = $('[data-act="modal-discard"]');
    if (d) d.onclick = () => { if (confirm('Discard this session? The time will not be saved.')) { onSaved && onSaved(); closeModal(); render(); } };
  }
}

/* ================= Render: Reviews ================= */
function renderReviews() {
  const t = today(), due = reviewsDue();
  const pending = S.reviews.filter(r => !r.mastered && r.due > t).sort((a, b) => a.due.localeCompare(b.due));
  const week = pending.filter(r => r.due <= addDays(t, 7)).length;
  const mastered = S.reviews.filter(r => r.mastered).length;
  const byDay = {};
  pending.filter(r => r.due <= addDays(t, 30)).forEach(r => (byDay[r.due] = byDay[r.due] || []).push(r));
  const notifState = !('Notification' in window) ? 'unsupported' : Notification.permission === 'granted' && S.settings.notify ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off';
  $('#tab-reviews').innerHTML = `
  <div class="row between">
    <div class="summary-line"><div><b data-count="${due.length}">${due.length}</b><span>due today</span></div><div><b data-count="${week}">${week}</b><span>next 7 days</span></div><div><b data-count="${mastered}">${mastered}</b><span>mastered</span></div></div>
    <button class="btn ghost sm" data-act="add-review" type="button">${ic('plus')}Add topic</button>
  </div>
  <div class="grid g-split mt-24">
    <div class="stack">
      ${due.length ? due.map(reviewCard).join('') : `<div class="card"><div class="empty" style="padding:6px 0">All caught up. Topics you log come back here on day ${S.settings.intervals.join(', ')}.</div></div>`}
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><span class="card-title">Upcoming</span><span class="card-sub">30 days</span></div>
        ${Object.keys(byDay).length ? Object.entries(byDay).map(([k, rs]) => `<div class="upcoming-day"><div class="ud-date">${fmtShort(k)}</div>
          <div class="ud-items">${rs.map(r => `<span class="tag" title="${esc(subjLabel(r.subjectId, r.subId))}">${esc(r.topic)}</span>`).join('')}</div></div>`).join('') : `<div class="empty" style="padding:0">Nothing scheduled.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><span class="card-title">Reminders</span></div>
        <div class="setting-row"><div class="lbl"><strong>Browser notification</strong><small>${notifState === 'on' ? 'On, while the site is open' : notifState === 'blocked' ? 'Blocked in browser settings' : notifState === 'unsupported' ? 'Not supported here' : 'Off'}</small></div>
          ${notifState === 'off' ? '<button class="btn sm" data-act="enable-notif" type="button">Enable</button>' : ''}</div>
        <div class="setting-row"><div class="lbl"><strong>Time</strong></div><input type="time" class="input" style="width:118px" value="${S.settings.reminderTime}" data-setting-text="reminderTime"></div>
        <div class="setting-row"><div class="lbl"><strong>Calendar alerts</strong><small>Import into your phone calendar</small></div><button class="btn ghost sm" data-act="export-ics" type="button">${ic('down')}.ics</button></div>
      </div>
    </div>
  </div>`;
}
function reviewCard(r) {
  const t = today(), iv = S.settings.intervals, late = diffDays(r.due, t);
  return `<div class="review-card">
    <div class="rc-top"><div class="rc-info"><h4>${esc(r.topic)}</h4>
      <div class="meta">${esc(subjLabel(r.subjectId, r.subId))}, studied ${relDay(r.studied)}${late > 0 ? `, <span class="overdue">${late} day${late > 1 ? 's' : ''} late</span>` : ''}</div>
      <div class="stage-dots" title="Review ${r.stage + 1} of ${iv.length}">${iv.map((_, i) => `<i class="${i <= r.stage ? 'on' : ''}"></i>`).join('')}</div></div>
      <div class="rc-tools">
        <button class="icon-btn bare" data-act="rev-quiz" data-id="${r.id}" type="button" title="AI quiz (Gemini)" aria-label="AI quiz">${ic('spark')}</button>
        <button class="icon-btn bare" data-act="rev-snooze" data-id="${r.id}" type="button" title="Move to tomorrow" aria-label="Move to tomorrow">${ic('later')}</button>
        <button class="icon-btn bare" data-act="rev-del" data-id="${r.id}" type="button" title="Remove" aria-label="Remove from reviews">${ic('trash')}</button>
      </div></div>
    ${r.notes ? `<details><summary>Show notes</summary><div class="notes">${esc(r.notes)}</div></details>` : ''}
    <div class="rc-actions">
      <button class="btn sm" data-act="rev-ok" data-id="${r.id}" type="button">Remembered</button>
      <button class="btn ghost sm" data-act="rev-fail" data-id="${r.id}" type="button">Forgot</button>
    </div></div>`;
}
function exportICS() {
  const t = today(), iv = S.settings.intervals;
  const byDay = {};
  S.reviews.filter(r => !r.mastered).forEach(r => {
    for (let st = r.stage; st < iv.length; st++) {
      let k = st === r.stage ? r.due : addDays(r.base, iv[st]);
      if (k < t) k = t;
      (byDay[k] = byDay[k] || []).push(r.topic);
    }
  });
  const days = Object.keys(byDay).sort();
  if (!days.length) { toast('No reviews to export yet'); return; }
  const [hh, mm] = S.settings.reminderTime.split(':');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const escI = s => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const fold = line => { const out = []; while (line.length > 73) { out.push(line.slice(0, 73)); line = ' ' + line.slice(73); } out.push(line); return out.join('\r\n'); };
  const ev = days.map(k => {
    const ds = k.replace(/-/g, '');
    const topics = [...new Set(byDay[k])];
    return ['BEGIN:VEVENT', `UID:studylab-review-${ds}@studylab`, `DTSTAMP:${stamp}`, `DTSTART:${ds}T${hh}${mm}00`, 'DURATION:PT20M',
      fold(`SUMMARY:${escI(`Recall ${topics.length} topic${topics.length > 1 ? 's' : ''} (StudyLab)`)}`),
      fold(`DESCRIPTION:${escI('Today review:\n' + topics.map(x => '- ' + x).join('\n'))}`),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Study review', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//StudyLab//Reviews//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:StudyLab reviews', ...ev, 'END:VCALENDAR'].join('\r\n');
  download(`studylab-reviews-${t}.ics`, ics, 'text/calendar');
  toast(`Exported ${days.length} review days`);
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ================= Render: Weekly targets ================= */
let weekOffset = 0;
function renderTargets() {
  const ws = addDays(weekStartKey(), weekOffset * 7), we = addDays(ws, 6), t = today();
  const wp = weekProgress(ws);
  const done = wp.reduce((a, s) => a + s.done, 0), target = wp.reduce((a, s) => a + s.weekly * 3600, 0);
  const daysLeft = t < ws ? 7 : t > we ? 0 : diffDays(t, we) + 1;
  const left = Math.max(0, target - done);
  $('#tab-targets').innerHTML = `
  <div class="row between">
    <div class="week-nav"><button class="icon-btn" data-act="week-prev" type="button" aria-label="Previous week">${ic('left')}</button><strong>${fmtShort(ws)} – ${fmtShort(we)}</strong><button class="icon-btn" data-act="week-next" type="button" aria-label="Next week" ${weekOffset >= 0 ? 'disabled' : ''}>${ic('right')}</button></div>
    <div class="row">${S.subjects.length ? '' : '<button class="btn ghost sm" data-act="sample-subject" type="button">Use an example</button>'}<button class="btn sm" data-act="add-subject" type="button">${ic('plus')}Subject</button></div>
  </div>
  ${S.subjects.length ? `
  <div class="card lime mt-24"><div class="row" style="gap:28px;flex-wrap:nowrap">${ring(target ? done / target : 0, 84, 7, (target ? Math.round((done / target) * 100) : 0) + '%')}
    <div class="stats" style="--n:4;flex:1"><div><span class="lbl">Done</span><span class="val">${fmtH(done)}<small> / ${fmtH(target, 0)}</small></span></div><div><span class="lbl">Left</span><span class="val">${fmtH(left)}</span></div><div><span class="lbl">Days left</span><span class="val">${daysLeft}</span></div><div><span class="lbl">Per day</span><span class="val">${daysLeft ? fmtH(left / daysLeft) : '—'}</span></div></div></div></div>
  <div class="grid g-2 mt-16">${wp.map(s => subjectCard(s, daysLeft)).join('')}</div>`
  : `<div class="card mt-24"><p class="muted">Add a subject with a weekly hour target, e.g. Maths 90h, split into sub-categories like Theory 30h, Practice 30h, Past papers 30h. Time you log under it fills the bars.</p></div>`}`;
}
function subjectCard(s, daysLeft) {
  const target = s.weekly * 3600, left = Math.max(0, target - s.done);
  const subSum = s.subs.reduce((a, b) => a + b.weekly, 0);
  return `<div class="card subject-card">
    <div class="subject-head">${ring(target ? s.done / target : 0, 64, 6, (target ? Math.round((s.done / target) * 100) : 0) + '%')}
      <div style="flex:1;min-width:0"><h3>${esc(s.name)}</h3><div class="card-sub">${fmtH(s.done)} of ${s.weekly}h${daysLeft && left ? `, ${fmtH(left / daysLeft)} a day to finish` : ''}</div></div>
      <button class="icon-btn bare" data-act="log-for" data-id="${s.id}" type="button" aria-label="Log time" title="Log time">${ic('plus')}</button>
      <button class="icon-btn bare" data-act="edit-subject" data-id="${s.id}" type="button" aria-label="Edit subject" title="Edit">${ic('edit')}</button></div>
    ${subSum > s.weekly ? `<div class="warn-note">Sub-categories add up to ${subSum}h, more than ${s.weekly}h.</div>` : ''}
    ${s.subs.map(b => { const bt = b.weekly * 3600; return `<div class="subcat"><div class="row between"><span>${esc(b.name)}</span><small>${fmtH(b.done)} / ${b.weekly}h</small></div>${bar(bt ? b.done / bt : 0)}</div>`; }).join('')}
    ${s.general > 0 ? `<div class="subcat"><div class="row between"><span class="muted">Unsorted</span><small>${fmtH(s.general)}</small></div></div>` : ''}
  </div>`;
}
function openSubjectModal(id = null) {
  const s = id ? subjOf(id) : { name: '', weekly: 20, subs: [] };
  const subRow = (b = { id: '', name: '', weekly: 5 }) => `<div class="sub-row"><input class="input" name="subname" value="${esc(b.name)}" placeholder="Sub-category"><input class="input" type="number" min="0" step="0.5" name="subhours" value="${b.weekly}" title="Hours per week"><button type="button" class="icon-btn bare" data-act="rm-subrow" aria-label="Remove">${ic('x')}</button><input type="hidden" name="subid" value="${b.id}"></div>`;
  openModal({
    title: id ? 'Edit subject' : 'New subject',
    body: `<div class="form-grid">
      <label class="field"><span>Name</span><input name="name" value="${esc(s.name)}" placeholder="e.g. Combined Maths" required></label>
      <label class="field"><span>Hours per week</span><input type="number" name="weekly" min="0" step="0.5" value="${s.weekly}"></label>
      <div class="field full"><span class="field-label">Sub-categories and weekly hours</span><div class="sub-rows" id="subRows">${s.subs.map(subRow).join('')}</div>
        <div class="row mt-8"><button type="button" class="btn ghost sm" id="addSubRow">${ic('plus')}Add</button><span class="card-sub" id="subSum"></span></div></div>
    </div>`,
    footer: `${id ? '<button type="button" class="btn danger" id="delSubject">Delete</button>' : ''}<span class="spacer"></span><button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn">Save</button>`,
    onSubmit: f => {
      const name = (f.get('name') || '').trim();
      if (!name) { toast('Give the subject a name'); return true; }
      const names = f.getAll('subname'), hours = f.getAll('subhours'), ids = f.getAll('subid');
      const subs = names.map((n, i) => ({ id: ids[i] || uid(), name: n.trim(), weekly: Math.max(0, +hours[i] || 0) })).filter(b => b.name);
      if (id) Object.assign(s, { name, weekly: Math.max(0, +f.get('weekly') || 0), subs });
      else S.subjects.push({ id: uid(), name, weekly: Math.max(0, +f.get('weekly') || 0), subs });
      save(); render(); toast(id ? 'Subject updated' : `Added ${name}`);
    },
  });
  const rows = $('#subRows');
  const updSum = () => { const sum = $$('[name=subhours]', rows).reduce((a, i) => a + (+i.value || 0), 0); const w = +$('[name=weekly]').value || 0; $('#subSum').textContent = $$('.sub-row', rows).length ? `${sum}h of ${w}h` : ''; };
  $('#addSubRow').onclick = () => { rows.insertAdjacentHTML('beforeend', subRow()); updSum(); $$('[name=subname]', rows).pop().focus(); };
  rows.addEventListener('click', e => { if (e.target.closest('[data-act="rm-subrow"]')) { e.target.closest('.sub-row').remove(); updSum(); } });
  $('#modalBody').addEventListener('input', updSum); updSum();
  if (!id) $('#addSubRow').click();
  const del = $('#delSubject');
  if (del) del.onclick = () => {
    if (!confirm(`Delete “${s.name}”? Logged sessions stay in your log without a subject.`)) return;
    S.subjects = S.subjects.filter(x => x.id !== id);
    S.sessions.forEach(x => { if (x.subjectId === id) { x.subjectId = ''; x.subId = ''; } });
    S.reviews.forEach(x => { if (x.subjectId === id) { x.subjectId = ''; x.subId = ''; } });
    save(); closeModal(); render(); toast('Subject deleted');
  };
}

/* ================= Render: Progress ================= */
let rangeDays = 14, calMonth = null, showTable = false;
function renderProgress() {
  const t = today();
  const days = []; for (let i = rangeDays - 1; i >= 0; i--) days.push(addDays(t, -i));
  const totals = days.map(k => ({ k, ...dayTotals(k) }));
  const sum = totals.reduce((a, d) => a + d.total, 0);
  const best = totals.reduce((b, d) => (d.total > b.total ? d : b), { total: 0, k: '' });
  const goalDays = totals.filter(d => d.total >= S.settings.dailyGoal * 3600).length;
  const bySubj = {};
  S.sessions.filter(s => s.date >= days[0]).forEach(s => { const key = s.subjectId || ''; bySubj[key] = (bySubj[key] || 0) + s.seconds; });
  const subjRows = Object.entries(bySubj).sort((a, b) => b[1] - a[1]);
  const maxSubj = subjRows[0]?.[1] || 1;
  const bySrc = { stopwatch: 0, pomodoro: 0, manual: 0 }; totals.forEach(d => { bySrc.stopwatch += d.stopwatch; bySrc.pomodoro += d.pomodoro; bySrc.manual += d.manual; });

  $('#tab-progress').innerHTML = `
  <div class="row between">
    <div class="chips">${[7, 14, 30, 90].map(n => `<button class="chip ${n === rangeDays ? 'active' : ''}" data-act="range" data-n="${n}" type="button">${n} days</button>`).join('')}</div>
    <button class="btn ghost sm" data-act="ai-insights" type="button" title="Uses your Gemini key">${ic('spark')}AI insights</button>
  </div>
  <div class="ai-out mt-16" id="aiInsightOut" hidden></div>
  <div class="card mt-16"><div class="stats" style="--n:4">
    <div><span class="lbl">Total</span><span class="val" data-count="${sum}" data-fmt="hm">${fmtHM(sum)}</span></div>
    <div><span class="lbl">Daily average</span><span class="val" data-count="${sum / rangeDays}" data-fmt="hm">${fmtHM(sum / rangeDays)}</span></div>
    <div><span class="lbl">Best day</span><span class="val" data-count="${best.total}" data-fmt="hm">${fmtHM(best.total)}</span></div>
    <div><span class="lbl">Goal reached</span><span class="val"><span data-count="${goalDays}">${goalDays}</span><small> / ${rangeDays} days</small></span></div>
  </div></div>
  <div class="card mt-16">
    <div class="card-head"><span class="card-title">Daily study time</span><button class="btn ghost sm" data-act="toggle-table" type="button">${showTable ? 'Chart' : 'Table'}</button></div>
    <div class="legend-row" style="margin-bottom:14px">${['stopwatch', 'pomodoro', 'manual'].map(s => `<span><i class="sw" style="background:${SRC[s].color}"></i>${SRC[s].label} <span class="muted">${fmtHM(bySrc[s])}</span></span>`).join('')}</div>
    ${showTable ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>Study timer</th><th>Pomodoro</th><th>Manual</th><th>Total</th></tr></thead><tbody>
      ${[...totals].reverse().map(d => `<tr><td>${fmtDate(d.k)}</td><td>${fmtHM(d.stopwatch)}</td><td>${fmtHM(d.pomodoro)}</td><td>${fmtHM(d.manual)}</td><td>${fmtHM(d.total)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="chart" id="dailyChart"></div>`}
  </div>
  <div class="grid g-split mt-16">
    <div class="card">
      <div class="card-head"><span class="card-title">By subject</span><span class="card-sub">${rangeDays} days</span></div>
      ${subjRows.length ? subjRows.map(([id, v]) => `<div class="hbar-row"><span class="nm" title="${esc(subjOf(id)?.name || 'No subject')}">${esc(subjOf(id)?.name || 'No subject')}</span><div><div class="hbar" style="width:${(v / maxSubj) * 100}%"></div></div><span class="vl">${fmtH(v)}</span></div>`).join('') : `<div class="empty">No study time in this range.</div>`}
    </div>
    ${calendarCard()}
  </div>`;
  if (!showTable) drawDailyChart($('#dailyChart'), totals);
}
function calendarCard() {
  const t = today();
  const base = calMonth || t.slice(0, 7);
  const [y, m] = base.split('-').map(Number);
  const first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
  const lead = (first.getDay() - S.settings.weekStart + 7) % 7;
  const goal = S.settings.dailyGoal * 3600;
  const dows = Array.from({ length: 7 }, (_, i) => DOW[(i + S.settings.weekStart) % 7].slice(0, 1));
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div class="day blank"></div>';
  for (let d = 1; d <= daysIn; d++) {
    const k = `${y}-${pad(m)}-${pad(d)}`, tot = dayTotals(k).total;
    const lvl = tot <= 0 ? 0 : tot >= goal ? 4 : tot >= goal * 0.66 ? 3 : tot >= goal * 0.33 ? 2 : 1;
    cells += `<div class="day l${lvl} ${k === t ? 'today' : ''} ${k > t ? 'future' : ''}" ${tot > 0 ? `data-tip-day="${k}"` : ''}>${d}</div>`;
  }
  const isCur = base === t.slice(0, 7);
  return `<div class="card lime">
    <div class="card-head"><span class="card-title">History</span>
      <div class="row" style="gap:4px"><button class="icon-btn bare" data-act="cal-prev" type="button" aria-label="Previous month">${ic('left')}</button><span style="min-width:76px;text-align:center;font-weight:500">${MON[m - 1]} ${y}</span><button class="icon-btn bare" data-act="cal-next" type="button" aria-label="Next month" ${isCur ? 'disabled' : ''}>${ic('right')}</button></div></div>
    <div class="cal">${dows.map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>
    <div class="row mt-16 card-sub" style="justify-content:center;gap:8px"><span>less</span><span class="cal-legend cal">${[0, 1, 2, 3, 4].map(l => `<span class="day l${l}"></span>`).join('')}</span><span>goal met</span></div>
  </div>`;
}
/** Stacked bar chart (SVG). One y-axis in hours; 2px gaps between segments; 4px rounded tops. */
function drawDailyChart(el, totals) {
  if (!el) return;
  const W = Math.max(320, el.clientWidth), H = 260, ml = 34, mr = 6, mt = 14, mb = 28;
  const iw = W - ml - mr, ih = H - mt - mb;
  const goalH = S.settings.dailyGoal;
  const maxH = Math.max(goalH, ...totals.map(d => d.total / 3600), 1);
  const step = maxH <= 4 ? 1 : maxH <= 8 ? 2 : maxH <= 16 ? 4 : 6;
  const top = Math.ceil(maxH / step) * step;
  const y = h => mt + ih - (h / top) * ih;
  const n = totals.length, slot = iw / n, bw = Math.max(3, Math.min(24, slot * 0.55));
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line class="grid-line" x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-text" x="${ml - 8}" y="${y(v) + 4}" text-anchor="end">${v}h</text>`;
  const labelEvery = Math.ceil(n / Math.floor(iw / 46));
  let bars = '';
  totals.forEach((d, i) => {
    const cx = ml + slot * i + slot / 2, x = cx - bw / 2;
    let acc = 0;
    const segs = ['stopwatch', 'pomodoro', 'manual'].filter(s => d[s] > 0);
    segs.forEach((s, j) => {
      const h0 = acc, h1 = acc + d[s] / 3600; acc = h1;
      const yTop = y(h1); let yBot = y(h0);
      if (j > 0) yBot -= 2;
      const hgt = Math.max(1, yBot - yTop);
      const r = j === segs.length - 1 ? Math.min(4, bw / 2, hgt) : 0;
      bars += `<path d="${roundTop(x, yTop, bw, hgt, r)}" fill="${SRC[s].color}"/>`;
    });
    if ((n - 1 - i) % labelEvery === 0) {
      const dd = parseD(d.k);
      bars += `<text class="axis-text" x="${cx}" y="${H - 8}" text-anchor="middle">${n <= 14 ? DOW[dd.getDay()].slice(0, 2) + ' ' + dd.getDate() : dd.getDate() + ' ' + MON[dd.getMonth()]}</text>`;
    }
    bars += `<rect class="hit" x="${ml + slot * i}" y="${mt}" width="${slot}" height="${ih}" rx="6" data-tip-day="${d.k}"/>`;
  });
  const goal = `<line class="goal-line" x1="${ml}" x2="${W - mr}" y1="${y(goalH)}" y2="${y(goalH)}"/><text class="goal-text" x="${W - mr}" y="${y(goalH) - 5}" text-anchor="end">goal ${goalH}h</text>`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Daily study time for the last ${n} days">${g}${goal}${bars}</svg>`;
}
function roundTop(x, y, w, h, r) {
  if (!r) return `M${x},${y}h${w}v${h}h${-w}z`;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}z`;
}

/* ================= Render: Settings ================= */
const BGS = { river: 'Mountain river', city: 'Sunny city', street: 'Evening street' };

/* ---------- your own wallpapers: kept in this browser (IndexedDB), never uploaded ---------- */
const WALLS = []; let wallsReady = false;
const wallDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('studylab-media', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('walls', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function wallStore(mode, fn) {
  const db = await wallDB();
  return new Promise((res, rej) => { const tx = db.transaction('walls', mode); const req = fn(tx.objectStore('walls')); tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error); });
}
async function loadWalls() {
  try {
    const rows = (await wallStore('readonly', st => st.getAll())) || [];
    rows.sort((a, b) => a.added - b.added).forEach(w => WALLS.push({ ...w, url: URL.createObjectURL(w.blob) }));
  } catch (e) { /* storage unavailable: built-in pictures still work */ }
  wallsReady = true; applyBg(); if (current === 'settings') render();
}
async function shrinkImage(file, max = 2400) {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', .86));
  } finally { URL.revokeObjectURL(src); }
}
async function addWalls(files) {
  let last = null, bad = 0;
  for (const f of files) {
    if (!f.type.startsWith('image/')) { bad++; continue; }
    try {
      const blob = await shrinkImage(f), w = { id: uid(), name: (f.name || 'Wallpaper').replace(/\.[^.]+$/, '').slice(0, 40), added: Date.now(), blob };
      await wallStore('readwrite', st => st.put(w));
      WALLS.push({ ...w, url: URL.createObjectURL(blob) }); last = w;
    } catch (e) { bad++; }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (last) { S.settings.bg = 'custom:' + last.id; save(); render(); }
  toast(last ? (bad ? 'Added, but some files could not be read' : 'Wallpaper added') : 'Could not read that picture');
}
async function removeWall(id) {
  const i = WALLS.findIndex(w => w.id === id); if (i < 0) return;
  const [w] = WALLS.splice(i, 1), wasOn = S.settings.bg === 'custom:' + id;
  await wallStore('readwrite', st => st.delete(id)).catch(() => {});
  if (wasOn) { S.settings.bg = 'auto'; save(); }
  render();
  toast('Wallpaper removed', async () => {
    const { url, ...row } = w; await wallStore('readwrite', st => st.put(row)).catch(() => {});
    WALLS.splice(Math.min(i, WALLS.length), 0, w); if (wasOn) { S.settings.bg = 'custom:' + id; save(); } render();
  });
}
function applyBg() {
  const v = S.settings.bg || 'auto', el = $('.bg'), custom = v.startsWith('custom:');
  const w = custom && WALLS.find(x => 'custom:' + x.id === v);
  const builtIn = v === 'auto' || !BGS[v] ? (S.settings.theme === 'dark' ? 'street' : 'river') : v;
  document.documentElement.dataset.bg = w || (custom && !wallsReady) ? 'custom' : builtIn;
  if (el) el.style.backgroundImage = w ? `url("${w.url}")` : '';
}
function renderSettings() {
  const st = S.settings;
  const notifState = !('Notification' in window) ? 'unsupported' : Notification.permission === 'granted' && st.notify ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off';
  const num = (k, label, hint, min, max, stepv = 1) => `<div class="setting-row"><div class="lbl"><strong>${label}</strong>${hint ? `<small>${hint}</small>` : ''}</div><input class="input num-input" type="number" min="${min}" max="${max}" step="${stepv}" value="${st[k]}" data-setting-num="${k}"></div>`;
  const sw = (k, label, hint) => `<div class="setting-row"><div class="lbl"><strong>${label}</strong>${hint ? `<small>${hint}</small>` : ''}</div><label class="switch"><input type="checkbox" data-setting-bool="${k}" ${st[k] ? 'checked' : ''}><span></span></label></div>`;
  $('#tab-settings').innerHTML = `
  <div class="grid g-2" style="align-items:start">
    <div class="stack">
      <div class="card">
        <div class="card-head"><span class="card-title">Background</span></div>
        <div class="bg-pick">
          ${[['auto', 'Auto', 'River by day, street at night'], ...Object.entries(BGS).map(([k, v]) => [k, v, ''])].map(([k, label, hint]) => `<button type="button" class="bgp ${(st.bg || 'auto') === k ? 'active' : ''}" data-act="set-bg" data-v="${k}" aria-pressed="${(st.bg || 'auto') === k}">
            <span class="bgp-img ${k}"></span><strong>${label}</strong>${hint ? `<small>${hint}</small>` : ''}</button>`).join('')}
          ${WALLS.map(w => `<div class="bgp-wrap"><button type="button" class="bgp ${st.bg === 'custom:' + w.id ? 'active' : ''}" data-act="set-bg" data-v="custom:${w.id}" aria-pressed="${st.bg === 'custom:' + w.id}">
            <span class="bgp-img" style="background-image:url('${w.url}')"></span><strong>${esc(w.name)}</strong><small>Your wallpaper</small></button>
            <button type="button" class="bgp-del" data-act="del-wall" data-id="${w.id}" aria-label="Remove ${esc(w.name)}" title="Remove">${ic('x')}</button></div>`).join('')}
          <label class="bgp bgp-add"><span class="bgp-img add">${ic('plus')}</span><strong>Add your own</strong><small>Any picture from your phone or PC</small>
            <input type="file" accept="image/*" multiple data-wall-input class="sr-only"></label>
        </div>
        <p class="bgp-note">Your own wallpapers stay in this browser only. They are not uploaded and not in the backup file.</p>
      </div>
      <div class="card">
        <div class="card-head"><span class="card-title">Pomodoro</span><button class="btn ghost sm" data-act="pomo-defaults" type="button">Reset to 25 / 5</button></div>
        ${num('focus', 'Focus', 'minutes', 1, 180)}
        ${num('short', 'Short break', 'minutes', 1, 60)}
        ${num('long', 'Long break', 'minutes', 1, 90)}
        ${num('every', 'Long break after', 'focus sessions', 1, 12)}
        ${sw('autoBreak', 'Auto-start breaks')}
        ${sw('autoFocus', 'Auto-start next focus')}
        <div class="setting-row"><div class="lbl"><strong>Sound</strong></div><div class="row"><button class="btn ghost sm" data-act="test-sound" type="button">Test</button><label class="switch"><input type="checkbox" data-setting-bool="sound" ${st.sound ? 'checked' : ''}><span></span></label></div></div>
        <div class="setting-row"><div class="lbl"><strong>Alarm sound</strong></div><select class="input" style="width:130px" data-alarm-tone>${Object.entries(ALARM_TONES).map(([k, v]) => `<option value="${k}" ${(st.alarmTone || 'chime') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="setting-row"><div class="lbl"><strong>Alarm volume</strong></div><input type="range" class="vol" min="0" max="100" step="5" value="${st.alarmVol ?? 80}" data-alarm-vol aria-label="Alarm volume"></div>
        ${sw('alarmRepeat', 'Repeat alarm', 'Keeps ringing until you stop it')}
      </div>
      <div class="card">
        <div class="card-head"><span class="card-title">Goals</span></div>
        ${num('dailyGoal', 'Daily goal', 'hours', 0.5, 20, 0.5)}
        <div class="setting-row"><div class="lbl"><strong>Week starts</strong></div>
          <select class="input" style="width:130px" data-setting-sel="weekStart">${[1, 0, 6].map(d => `<option value="${d}" ${st.weekStart === d ? 'selected' : ''}>${['Sunday', 'Monday', '', '', '', '', 'Saturday'][d]}</option>`).join('')}</select></div>
        <div class="setting-row"><div class="lbl"><strong>Name</strong><small>for the greeting</small></div><input class="input" style="width:170px" value="${esc(st.name)}" data-setting-text="name" placeholder="Optional"></div>
      </div>
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><span class="card-title">Spaced repetition</span></div>
        <div class="setting-row"><div class="lbl"><strong>Review days</strong><small>days after studying</small></div><input class="input" style="width:170px" value="${st.intervals.join(', ')}" data-act-input="intervals"></div>
        <div class="setting-row"><div class="lbl"><strong>Morning reminder</strong></div><input type="time" class="input" style="width:118px" value="${st.reminderTime}" data-setting-text="reminderTime"></div>
        <div class="setting-row"><div class="lbl"><strong>Notifications</strong><small>${notifState === 'on' ? 'On' : notifState === 'blocked' ? 'Blocked in browser settings' : notifState === 'unsupported' ? 'Not supported here' : 'Off'}</small></div>
          ${notifState === 'off' ? '<button class="btn sm" data-act="enable-notif" type="button">Enable</button>' : notifState === 'on' ? '<button class="btn ghost sm" data-act="disable-notif" type="button">Turn off</button>' : ''}</div>
      </div>
      <div class="card">
        <div class="card-head"><span class="card-title">AI assistant (optional)</span></div>
        <div class="form-grid">
          <label class="field full"><span>Gemini API key</span><input type="password" value="${esc(st.geminiKey)}" data-setting-text="geminiKey" placeholder="From Google AI Studio" autocomplete="off"></label>
          <label class="field full"><span>Model</span><input value="${esc(st.geminiModel)}" data-setting-text="geminiModel"></label>
        </div>
        <p class="card-sub mt-12">Stored only in this browser, sent only to Google. Enables recall quizzes and weekly insights.</p>
        <div class="row mt-12"><button class="btn ghost sm" data-act="test-ai" type="button">Test key</button><span class="card-sub" id="aiTest"></span></div>
      </div>
      <div class="card">
        <div class="card-head"><span class="card-title">Data</span><span class="card-sub">${S.sessions.length} sessions, ${S.reviews.length} topics</span></div>
        <p class="card-sub">Saved in this browser only. Export a backup to keep it safe or move it to another device.</p>
        <div class="row mt-16"><button class="btn sm" data-act="export-json" type="button">Export</button><label class="btn ghost sm" style="cursor:pointer">Import<input type="file" accept="application/json,.json" id="importFile" hidden></label><span class="spacer"></span><button class="btn danger sm" data-act="reset-all" type="button">Erase all</button></div>
      </div>
    </div>
  </div>`;
  $('#importFile').addEventListener('change', importJSON);
}
function exportJSON() { download(`studylab-backup-${today()}.json`, JSON.stringify(S, null, 2), 'application/json'); toast('Backup downloaded'); }
function importJSON(e) {
  const file = e.target.files[0]; if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!d || !Array.isArray(d.sessions) || !Array.isArray(d.subjects)) throw new Error('bad');
      if (!confirm('Replace all current data with this backup?')) return;
      const key = S.settings.geminiKey;
      localStorage.setItem(KEY, JSON.stringify(d)); S = load();
      if (!S.settings.geminiKey) S.settings.geminiKey = key;
      save(); render(); toast('Backup imported');
    } catch (err) { toast('That file is not a StudyLab backup'); }
  };
  r.readAsText(file);
}

/* ================= events ================= */
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (g) { go(g.dataset.go); return; }
  const a = e.target.closest('[data-act]');
  if (!a || a.disabled) return;
  const id = a.dataset.id;
  switch (a.dataset.act) {
    case 'sw-toggle': unlockAudio(); swToggle(); break;
    case 'sw-stop': swStop(); break;
    case 'sw-discard': { const keep = { ...S.sw, acc: swElapsed(), running: false }; swReset(); toast('Timer discarded', () => { S.sw = keep; save(); render(); }); break; }
    case 'sw-start-go': go('timer'); swStart(); break;
    case 'pomo-toggle': pomoToggle(); break;
    case 'pomo-reset': pomoReset(); break;
    case 'pomo-skip': pomoSkip(); break;
    case 'pomo-start-go': go('pomo'); pomoStart(); break;
    case 'pomo-phase':
      if (S.pomo.running && !confirm('Switch phase? The current timer will stop.')) break;
      if (S.pomo.running && S.pomo.phase === 'focus') { const el = pomoFocusElapsed(); if (el >= 60) pomoLogFocus(el); }
      pomoSetPhase(a.dataset.phase); save(); render(); break;
    case 'pomo-defaults': Object.assign(S.settings, { focus: 25, short: 5, long: 15, every: 4 }); if (!S.pomo.running) pomoSetPhase(S.pomo.phase); save(); render(); toast('Back to 25 / 5 / 15'); break;
    case 'quick-log': openQuickLog(); break;
    case 'date-view': dateView = a.dataset.v; render(); break;
    case 'set-bg': S.settings.bg = a.dataset.v; save(); render(); break;
    case 'del-wall': removeWall(id); break;
    case 'edit-session': { const s = S.sessions.find(x => x.id === id); if (s) openSessionModal({ title: 'Edit session', id, ...s }); break; }
    case 'del-session': {
      const i = S.sessions.findIndex(x => x.id === id); if (i < 0) break;
      const [gone] = S.sessions.splice(i, 1); save(); render();
      toast('Session deleted', () => { S.sessions.splice(i, 0, gone); save(); render(); }); break;
    }
    case 'log-more': logDays += 30; render(); break;
    case 'rev-ok': reviewResult(id, true); break;
    case 'rev-fail': reviewResult(id, false); break;
    case 'rev-quiz': aiQuiz(id); break;
    case 'rev-snooze': { const r = S.reviews.find(x => x.id === id); if (r) { r.due = addDays(today(), 1); save(); render(); toast('Moved to tomorrow'); } break; }
    case 'rev-del': {
      const i = S.reviews.findIndex(x => x.id === id); if (i < 0) break;
      const [gone] = S.reviews.splice(i, 1); save(); render();
      toast('Topic removed from reviews', () => { S.reviews.splice(i, 0, gone); save(); render(); }); break;
    }
    case 'add-review': openAddReview(); break;
    case 'export-ics': exportICS(); break;
    case 'enable-notif': enableNotifications(); break;
    case 'disable-notif': S.settings.notify = false; save(); render(); break;
    case 'week-prev': weekOffset--; render(); break;
    case 'week-next': weekOffset = Math.min(0, weekOffset + 1); render(); break;
    case 'add-subject': openSubjectModal(); break;
    case 'edit-subject': openSubjectModal(id); break;
    case 'sample-subject':
      S.subjects.push({ id: uid(), name: 'Mathematics', weekly: 90, subs: [{ id: uid(), name: 'Theory', weekly: 30 }, { id: uid(), name: 'Practice problems', weekly: 30 }, { id: uid(), name: 'Past papers', weekly: 30 }] });
      save(); render(); toast('Example added'); break;
    case 'log-for': openQuickLog(id); break;
    case 'timer-for': S.sw.subjectId = id; S.sw.subId = ''; save(); go('timer'); break;
    case 'range': rangeDays = +a.dataset.n; render(); break;
    case 'toggle-table': showTable = !showTable; render(); break;
    case 'cal-prev': case 'cal-next': {
      const [y, m] = (calMonth || today().slice(0, 7)).split('-').map(Number);
      const d = new Date(y, m - 1 + (a.dataset.act === 'cal-next' ? 1 : -1), 1);
      calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; render(); break;
    }
    case 'ai-insights': aiInsights(a); break;
    case 'test-sound': unlockAudio(); playPhrase('done', alarmVol()); break;
    case 'alarm-stop': stopAlarm(); break;
    case 'open-pip': openPip(a.dataset.kind); break;
    case 'open-full': openFocus(a.dataset.kind); break;
    case 'fv-close': closeFocus(); break;
    case 'fv-tab': fvKind = a.dataset.fv; updateViews(); break;
    case 'fv-toggle': viewAction(fvKind, 'toggle'); break;
    case 'fv-alt': viewAction(fvKind, 'alt'); break;
    case 'fv-pip': openPip(fvKind || 'pomo'); break;
    case 'alarm-next': stopAlarm(); if (!S.pomo.running) pomoStart(); break;
    case 'test-ai': {
      const out = $('#aiTest'); out.textContent = 'Testing…';
      gemini('Reply with exactly: OK').then(() => { out.textContent = '✓ Key works'; }).catch(err => { out.textContent = '✗ ' + err.message; });
      break;
    }
    case 'export-json': exportJSON(); break;
    case 'reset-all':
      if (confirm('Erase ALL StudyLab data in this browser? Export a backup first if you want to keep it.') && confirm('Really erase everything? This cannot be undone.')) { localStorage.removeItem(KEY); S = load(); render(); toast('All data erased'); }
      break;
  }
});
$('#bellBtn').addEventListener('click', () => go('reviews'));
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 44), { passive: true });
$('#themeBtn').addEventListener('click', () => { S.settings.theme = S.settings.theme === 'dark' ? 'light' : 'dark'; save(); render(); });
$('#backupBtn').addEventListener('click', exportJSON);

// two-way bindings for live inputs (no re-render while typing)
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.bind) {
    const [obj, key] = el.dataset.bind.split('.');
    S[obj][key] = el.type === 'checkbox' ? el.checked : el.value; save();
  }
  if (el.dataset.settingText !== undefined) { S.settings[el.dataset.settingText] = el.value.trim(); save(); }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.bind && el.type === 'checkbox') { const [o, k] = el.dataset.bind.split('.'); S[o][k] = el.checked; save(); }
  if (el.dataset.settingNum) {
    const k = el.dataset.settingNum, v = clamp(+el.value || 0, +el.min || 0, +el.max || 999);
    const untouched = !S.pomo.running && (S.pomo.remaining == null || S.pomo.remaining === pomoPhaseDur());
    S.settings[k] = k === 'dailyGoal' ? v : Math.round(v); el.value = S.settings[k];
    if (['focus', 'short', 'long'].includes(k) && untouched) pomoSetPhase(S.pomo.phase);
    save(); toast('Saved'); if (current === 'pomo') render();
  }
  if (el.dataset.settingBool) { S.settings[el.dataset.settingBool] = el.checked; save(); }
  if (el.dataset.settingSel) { S.settings[el.dataset.settingSel] = +el.value; save(); toast('Saved'); }
  if (el.dataset.settingText !== undefined) { if (el.dataset.settingText === 'reminderTime') { S.lastNotified = ''; } save(); toast('Saved'); if (el.dataset.settingText === 'name') render(); }
  if (el.dataset.actInput === 'intervals') {
    const arr = el.value.split(/[,\s]+/).map(Number).filter(n => n > 0 && n < 1000);
    const iv = [...new Set(arr)].sort((a, b) => a - b);
    if (!iv.length) { toast('Enter days like 1, 3, 7, 14, 30'); el.value = S.settings.intervals.join(', '); return; }
    S.settings.intervals = iv; el.value = iv.join(', ');
    S.reviews.forEach(r => { if (r.stage >= iv.length) { r.mastered = true; } });
    save(); toast('Review schedule saved');
  }
  const ss = el.closest('[data-subject-select]'), sb = el.closest('[data-sub-select]');
  if (ss && (ss.dataset.subjectSelect === 'sw' || ss.dataset.subjectSelect === 'pomo')) { const o = ss.dataset.subjectSelect; S[o].subjectId = ss.value; S[o].subId = ''; save(); }
  if (sb && (sb.dataset.subSelect === 'sw' || sb.dataset.subSelect === 'pomo')) { const o = sb.dataset.subSelect; S[o].subId = sb.value; save(); }
});

function openQuickLog(subjectId = '') {
  openModal({
    title: 'New entry',
    body: `<div class="form-grid">
      <label class="field full"><span>Date</span><input type="date" name="date" value="${today()}" max="${today()}"></label>
      <label class="field"><span>Hours</span><input type="number" name="h" min="0" max="24" placeholder="0"></label>
      <label class="field"><span>Minutes</span><input type="number" name="m" min="0" max="59" placeholder="0"></label>
      ${subjectFields('q', subjectId)}
      <label class="field full"><span>Topic</span><input name="topic" placeholder="What did you study?" autocomplete="off"></label>
      <label class="field full"><span>Notes</span><textarea name="notes" placeholder="Key points"></textarea></label>
      <label class="check full"><input type="checkbox" name="review" checked> Remind me to recall this</label></div>`,
    footer: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn">Save</button>`,
    onSubmit: f => {
      const secs = (+f.get('h') || 0) * 3600 + (+f.get('m') || 0) * 60;
      if (!secs) { toast('Add the time you spent'); return true; }
      const d = f.get('date') || today();
      addSession({ date: d, start: d === today() ? Date.now() : parseD(d).getTime() + 12 * 3600000, seconds: secs, source: 'manual', subjectId: f.get('qsubject'), subId: f.get('qsub'), topic: f.get('topic') || '', notes: f.get('notes') || '' }, !!f.get('review'));
      toast(`Saved ${fmtHM(secs)}`); render();
    },
  });
}
function openAddReview() {
  openModal({
    title: 'Add a topic to review',
    body: `<div class="form-grid">
      <label class="field full"><span>Topic</span><input name="topic" placeholder="e.g. Krebs cycle" autocomplete="off"></label>
      ${subjectFields('r')}
      <label class="field"><span>Studied on</span><input type="date" name="date" value="${today()}" max="${today()}"></label>
      <label class="field full"><span>Notes</span><textarea name="notes" placeholder="What you need to remember"></textarea></label></div>`,
    footer: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn">Add</button>`,
    onSubmit: f => {
      const topic = (f.get('topic') || '').trim();
      if (!topic) { toast('Enter a topic'); return true; }
      addReview({ studied: f.get('date') || today(), subjectId: f.get('rsubject'), subId: f.get('rsub'), topic, notes: f.get('notes') || '' });
      save(); render(); toast('Added to reviews');
    },
  });
}

document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.li-main[data-act]')) e.target.click(); });
// keyboard: Space toggles the visible timer
document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || !$('#modal').hidden) return;
  if (e.target.closest('input, textarea, select, button, [contenteditable]')) return;
  if (current === 'timer') { e.preventDefault(); unlockAudio(); swToggle(); }
  else if (current === 'pomo') { e.preventDefault(); pomoToggle(); }
});

/* ================= tick ================= */
let lastDay = today(), lastMinute = -1;
function tick() {
  const now = new Date();
  $('#clockTime').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $('#clockDate').textContent = `${now.getDate()} ${MON[now.getMonth()]}, ${DOW[now.getDay()]}`;
  // phase completion
  if (S.pomo.running && Date.now() >= S.pomo.endTs) { pomoComplete(Date.now() - S.pomo.endTs > 60000); updateViews(); return; }
  const sw = fmtHMS(swElapsed()), pr = fmtMS(pomoRemaining()), live = fmtHM(todayLive());
  $$('[data-live="sw"]').forEach(el => { el.textContent = sw; });
  $$('[data-live="pomo"]').forEach(el => { el.textContent = pr; });
  $$('[data-live="today-big"]').forEach(el => { el.textContent = live; });
  const tl = todayLive();
  $$('[data-live="today-long"]:not(.counting)').forEach(el => { el.innerHTML = fmtLongH(tl); });
  $$('[data-live="today-hm"]').forEach(el => { el.textContent = fmtClock(tl); });
  $$('[data-live="today-short"]').forEach(el => { el.textContent = tl > 0 ? fmtHM(tl) : 'Not started'; });
  updateDials();
  updateViews();
  document.title = S.sw.running ? `${sw} Study timer` : S.pomo.running ? `${pr} ${phaseName(S.pomo.phase)}` : 'StudyLab';
  if (now.getMinutes() !== lastMinute) {
    lastMinute = now.getMinutes();
    checkMorningReminder();
    if (today() !== lastDay) { lastDay = today(); render(); }
  }
}
setInterval(tick, 500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
let rT; window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (current === 'progress' && !showTable) drawDailyChart($('#dailyChart'), Array.from({ length: rangeDays }, (_, i) => { const k = addDays(today(), -(rangeDays - 1 - i)); return { k, ...dayTotals(k) }; })); }, 150); });
window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id !== current) go(id); });

// boot: if a Pomodoro phase ended while the page was closed, finish it (without auto-starting the next one)
if (S.pomo.running && Date.now() >= S.pomo.endTs) pomoComplete(true);

/* ================= pop-out mini window + full-screen focus view ================= */
const VIEW_IC = {
  pip: '<rect x="3" y="5" width="18" height="14" rx="2.6"/><rect x="11.5" y="11" width="7" height="5.5" rx="1.2" fill="currentColor" stroke="none"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  exitFull: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
};
const viewIc = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${VIEW_IC[n]}</svg>`;
const viewBtns = kind => `<div class="view-btns"><button type="button" class="vbtn" data-act="open-pip" data-kind="${kind}" title="Small window on top of other apps" aria-label="Open in a small window">${viewIc('pip')}</button><button type="button" class="vbtn" data-act="open-full" data-kind="${kind}" title="Full screen" aria-label="Full screen">${viewIc('full')}</button></div>`;
const VIEW_TABS = [['pomo', 'Pomodoro'], ['sw', 'Timer'], ['clock', 'Clock']];

/* what each view shows right now */
function timerView(kind) {
  const now = new Date(), alarm = !!$('#alarm') && !$('#alarm').hidden;
  if (kind === 'clock') return { kind, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, sec: pad(now.getSeconds()), label: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), sub: S.sw.running ? `Timer ${fmtHMS(swElapsed())}` : S.pomo.running ? `${phaseName(S.pomo.phase)} ${fmtMS(pomoRemaining())} left` : '', p: null, running: false, alarm };
  if (kind === 'sw') {
    const el = swElapsed(), subj = subjOf(S.sw.subjectId);
    return { kind, time: fmtHMS(el), label: S.sw.running ? 'Studying' : el > 0 ? 'Paused' : 'Ready', sub: S.sw.topic || (subj ? subjLabel(S.sw.subjectId, S.sw.subId) : `Today ${fmtHM(todayLive())} of ${S.settings.dailyGoal}h`),
      p: clamp(todayLive() / (S.settings.dailyGoal * 3600), 0, 1), running: S.sw.running, alt: 'Save', altOk: el >= 1, alarm };
  }
  const rem = pomoRemaining(), dur = pomoPhaseDur();
  return { kind, time: fmtMS(rem), label: phaseName(S.pomo.phase) + (S.pomo.running ? '' : rem < dur ? ', paused' : ''), sub: `${pomoCountToday()} of ${S.settings.every} sprints today`,
    p: clamp((dur - rem) / dur, 0, 1), running: S.pomo.running, alt: 'Skip', altOk: true, alarm, phase: S.pomo.phase };
}
function viewAction(kind, what) {
  unlockAudio();
  if (what === 'toggle') { kind === 'sw' ? swToggle() : pomoToggle(); }
  else if (what === 'alt') {
    if (kind === 'pomo') pomoSkip();
    else { if (fvKind) closeFocus(); try { window.focus(); } catch (e) { /* ignore */ } swStop(); }
  } else if (what === 'stop-alarm') stopAlarm();
  render(); updateViews();
}

/* ---- pop-out: Document Picture-in-Picture (Chrome / Edge), video PiP elsewhere ---- */
let pipWin = null, pipKind = 'pomo', pipVideo = null, pipCanvas = null;
const PIP_CSS = `
*{box-sizing:border-box;margin:0}html,body{height:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#fff;overflow:hidden;background:#0b1a3a;user-select:none}
.bg{position:fixed;inset:-30px;background:center/cover no-repeat;filter:blur(18px) saturate(1.4) brightness(.8);transform:scale(1.05)}
.wrap{position:relative;height:100%;display:flex;flex-direction:column;padding:12px 14px 12px;gap:6px;background:linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,.04));box-shadow:inset 0 1px 0 rgba(255,255,255,.3)}
.top{display:flex;align-items:center;justify-content:center;gap:8px}
.tabs{display:flex;gap:2px;padding:3px;border-radius:12px;background:rgba(0,0,0,.25);box-shadow:inset 0 0 0 .5px rgba(255,255,255,.18)}
.tabs button{border:0;background:transparent;color:rgba(255,255,255,.7);font:600 11.5px inherit;font-family:inherit;padding:5px 9px;border-radius:9px;cursor:pointer}
.tabs button.on{background:rgba(255,255,255,.92);color:#111}
.lbl{display:flex;align-items:center;justify-content:center;gap:6px;font-size:12px;font-weight:600;color:rgba(255,255,255,.92);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.lbl #lbl{overflow:hidden;text-overflow:ellipsis}.lbl .sep{opacity:.5}.lbl #sub{font-weight:500;color:rgba(255,255,255,.72);overflow:hidden;text-overflow:ellipsis}
.dot{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.5);flex:none}.run .dot{background:#4ade80;box-shadow:0 0 8px #4ade80}
.brk .dot{background:#5ac8fa;box-shadow:0 0 8px #5ac8fa}
.time{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}.time span{font-weight:600;letter-spacing:-.03em;font-variant-numeric:tabular-nums;line-height:1;white-space:nowrap;text-shadow:0 2px 18px rgba(0,0,0,.35)}
.time small{font-size:.38em;opacity:.6;margin-left:.15em;font-weight:500}

.bar{height:4px;border-radius:9px;background:rgba(255,255,255,.18);overflow:hidden}.bar i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#ffd36b,#ff9f0a);transition:width .5s}
.brk .bar i{background:linear-gradient(90deg,#7fd1ff,#2f8cff)}
.ctl{display:flex;justify-content:center;gap:10px;margin-top:2px}
.ctl button,.stop{border:0;cursor:pointer;font-family:inherit;font-weight:600;font-size:13px;border-radius:999px;padding:8px 16px;color:#fff;background:rgba(255,255,255,.18);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 0 0 .5px rgba(255,255,255,.25)}
.ctl .play{background:linear-gradient(180deg,#4b8dff,#2372f5);min-width:84px}
.ctl button:disabled{opacity:.35;cursor:default}
.stop{background:linear-gradient(180deg,#ff6a5b,#ff3b30);width:100%;padding:10px;font-size:14px;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{filter:brightness(1.15)}}
[hidden]{display:none!important}`;
function currentBgUrl() { const m = getComputedStyle($('.bg')).backgroundImage.match(/url\("?([^")]+)"?\)/); return m ? m[1] : ''; }
async function openPip(kind) {
  pipKind = kind; unlockAudio();
  if (pipWin && !pipWin.closed) { updateViews(); return; }
  if ('documentPictureInPicture' in window) {
    try {
      const w = await documentPictureInPicture.requestWindow({ width: 340, height: 220 });
      pipWin = w;
      const d = w.document;
      d.title = 'StudyLab';
      const font = d.createElement('link'); font.rel = 'stylesheet'; font.href = 'https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap'; d.head.append(font);
      const st = d.createElement('style'); st.textContent = PIP_CSS; d.head.append(st);
      d.body.innerHTML = `<div class="bg"></div><div class="wrap" id="w"><div class="top"><div class="tabs">${VIEW_TABS.map(([k, l]) => `<button type="button" data-tab="${k}">${l}</button>`).join('')}</div></div>
        <div class="time" id="time"><span></span></div><div class="lbl"><span class="dot"></span><span id="lbl"></span><span class="sep" id="sep">·</span><span id="sub"></span></div><div class="bar" id="bar"><i></i></div>
        <div class="ctl" id="ctl"><button type="button" class="play" data-do="toggle"></button><button type="button" data-do="alt"></button></div>
        <button type="button" class="stop" data-do="stop-alarm" hidden>Stop alarm</button></div>`;
      d.addEventListener('click', e => {
        const t = e.target.closest('[data-tab]'); if (t) { pipKind = t.dataset.tab; updateViews(); return; }
        const b = e.target.closest('[data-do]'); if (b && !b.disabled) viewAction(pipKind, b.dataset.do);
      });
      d.addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); if (!$('#alarm').hidden) stopAlarm(); else if (pipKind !== 'clock') viewAction(pipKind, 'toggle'); } });
      w.addEventListener('pagehide', () => { pipWin = null; });
      w.addEventListener('resize', () => paintPip());
      updateViews();
      return;
    } catch (e) { pipWin = null; }
  }
  if (document.pictureInPictureEnabled) {
    try {
      if (!pipCanvas) { pipCanvas = document.createElement('canvas'); pipCanvas.width = 640; pipCanvas.height = 360; }
      drawPipCanvas();
      if (!pipVideo) { pipVideo = document.createElement('video'); pipVideo.muted = true; pipVideo.playsInline = true; pipVideo.srcObject = pipCanvas.captureStream(4); pipVideo.addEventListener('leavepictureinpicture', () => { pipVideo.pause(); }); }
      await pipVideo.play(); await pipVideo.requestPictureInPicture();
      if ('mediaSession' in navigator) {
        const ms = navigator.mediaSession;
        ms.setActionHandler('play', () => viewAction(pipKind === 'clock' ? 'pomo' : pipKind, 'toggle'));
        ms.setActionHandler('pause', () => viewAction(pipKind === 'clock' ? 'pomo' : pipKind, 'toggle'));
        try { ms.setActionHandler('nexttrack', () => { const i = VIEW_TABS.findIndex(t => t[0] === pipKind); pipKind = VIEW_TABS[(i + 1) % 3][0]; updateViews(); }); } catch (e) { /* optional */ }
      }
      return;
    } catch (e) { /* fall through */ }
  }
  toast('This browser cannot open a small window. Full screen works instead.');
}
function drawPipCanvas() {
  const v = timerView(pipKind), c = pipCanvas.getContext('2d'), W = 640, H = 360;
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1d4fb8'); g.addColorStop(1, '#0b1a3a'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(255,255,255,.8)'; c.font = '600 26px Inter, system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(v.alarm ? "Time's up" : v.label, W / 2, 66);
  c.fillStyle = '#fff'; c.font = '600 150px Inter, system-ui, sans-serif'; c.fillText(v.time, W / 2, 230);
  if (v.p != null) { c.fillStyle = 'rgba(255,255,255,.2)'; c.fillRect(80, 282, W - 160, 8); c.fillStyle = v.phase && v.phase !== 'focus' ? '#5ac8fa' : '#ffb13b'; c.fillRect(80, 282, (W - 160) * v.p, 8); }
  c.fillStyle = 'rgba(255,255,255,.7)'; c.font = '500 22px Inter, system-ui, sans-serif'; c.fillText(v.sub || '', W / 2, 330);
}
function paintPip() {
  if (!pipWin || pipWin.closed) return;
  const d = pipWin.document, v = timerView(pipKind), $p = id => d.getElementById(id);
  const bg = currentBgUrl(); const bgEl = d.querySelector('.bg'); if (bg && bgEl.dataset.u !== bg) { bgEl.style.backgroundImage = `url("${bg}")`; bgEl.dataset.u = bg; }
  d.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === pipKind));
  const w = $p('w'); w.classList.toggle('run', v.running); w.classList.toggle('brk', v.kind === 'pomo' && v.phase !== 'focus');
  $p('lbl').textContent = v.alarm ? "Time's up" : v.label;
  const box = $p('time'), num = box.firstElementChild;
  num.innerHTML = v.kind === 'clock' ? `${v.time}<small>${v.sec}</small>` : v.time;
  $p('sub').textContent = v.sub || ''; $p('sep').hidden = !v.sub;
  // fit: as big as the box allows, never wider than the window
  num.style.fontSize = '100px';
  const fit = Math.min(100 * (box.clientWidth - 6) / num.scrollWidth, box.clientHeight * 0.92);
  num.style.fontSize = Math.max(18, Math.floor(fit)) + 'px';
  $p('bar').hidden = v.p == null; if (v.p != null) $p('bar').firstElementChild.style.width = (v.p * 100) + '%';
  const ctl = $p('ctl'); ctl.hidden = v.kind === 'clock' || v.alarm;
  const [play, alt] = ctl.children; play.textContent = v.running ? 'Pause' : 'Start'; if (v.alt) { alt.textContent = v.alt; alt.disabled = !v.altOk; }
  d.querySelector('.stop').hidden = !v.alarm;
}

/* ---- full-screen focus view (falls back to a full-page view where the browser has no full screen) ---- */
let fvKind = null, wakeLock = null;
async function openFocus(kind) {
  fvKind = kind; unlockAudio();
  const el = $('#focusView'); el.hidden = false; document.body.classList.add('fv-open');
  el.append($('#alarm'));      // so the alarm still shows inside full screen
  updateViews();
  try { if (el.requestFullscreen && !document.fullscreenElement) await el.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* full-page view is enough */ }
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { wakeLock = null; }
  setTimeout(() => $('#fvPlay').focus({ preventScroll: true }), 80);
}
function closeFocus() {
  const el = $('#focusView'); if (el.hidden) return;
  fvKind = null; document.body.append($('#alarm'));
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  document.body.classList.remove('fv-open');
  if (reduceMotion()) { el.hidden = true; return; }
  el.classList.add('closing'); setTimeout(() => { el.hidden = true; el.classList.remove('closing'); }, 280);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && fvKind) closeFocus(); });
document.addEventListener('visibilitychange', async () => { if (fvKind && document.visibilityState === 'visible' && 'wakeLock' in navigator && !wakeLock) { try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ } } });
document.addEventListener('keydown', e => {
  if (!fvKind || !$('#alarm').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeFocus(); }
  else if (e.code === 'Space' && fvKind !== 'clock' && !e.target.closest('input, select, textarea')) { e.preventDefault(); e.stopImmediatePropagation(); viewAction(fvKind, 'toggle'); }
}, true);
function paintFocus() {
  if (!fvKind) return;
  const v = timerView(fvKind), el = $('#focusView');
  const bgu = currentBgUrl(); if (el.dataset.u !== bgu) { el.dataset.u = bgu; el.style.setProperty('--fv-img', bgu ? `url("${bgu}")` : 'none'); }
  el.classList.toggle('run', v.running); el.classList.toggle('brk', v.kind === 'pomo' && v.phase !== 'focus'); el.dataset.kind = v.kind;
  $$('#focusView [data-fv]').forEach(b => { const on = b.dataset.fv === fvKind; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
  $('#fvLabel').textContent = v.label;
  $('#fvTime').innerHTML = v.kind === 'clock' ? `${v.time}<small>${v.sec}</small>` : v.time;
  $('#fvSub').textContent = v.sub || '';
  $('#fvBar').hidden = v.p == null; if (v.p != null) $('#fvBar').firstElementChild.style.width = (v.p * 100) + '%';
  $('#fvCtl').hidden = v.kind === 'clock';
  $('#fvPlay').innerHTML = `${icf(v.running ? 'pause' : 'play')}<span>${v.running ? 'Pause' : 'Start'}</span>`;
  if (v.alt) { $('#fvAlt').textContent = v.alt; $('#fvAlt').disabled = !v.altOk; }
}
function updateViews() {
  paintFocus(); paintPip();
  if (pipCanvas && document.pictureInPictureElement === pipVideo) drawPipCanvas();
}

render();
loadWalls();
document.addEventListener('change', e => {
  if (e.target.matches('[data-alarm-tone]')) { S.settings.alarmTone = e.target.value; save(); unlockAudio(); playPhrase('done', alarmVol()); }
  if (e.target.matches('[data-alarm-vol]')) { S.settings.alarmVol = +e.target.value; save(); unlockAudio(); playPhrase('done', alarmVol()); }
});
document.addEventListener('change', e => { const inp = e.target.closest('[data-wall-input]'); if (inp && inp.files.length) { addWalls([...inp.files]); inp.value = ''; } });

// installable app + offline support (only when served over http/https)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
