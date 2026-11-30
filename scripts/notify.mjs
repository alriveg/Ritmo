import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const webpush = require('web-push');

const { GIST_ID, GIST_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, TEST_MODE } = process.env;
const APP_URL = 'https://alriveg.github.io/ritmo/'; // Cambia si tu URL es distinta
const MORNING_HOUR = 8;   // 8:00 AM
const NIGHT_HOUR = 21;    // 9:30 PM
const NIGHT_MIN = 30;
const NUDGE_MIN = 30;     // Empujón +30 min

const cleanKey = (k) => k.replace(/[\s"']/g, '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
webpush.setVapidDetails('mailto:ritmo@alriveg.github.io', cleanKey(VAPID_PUBLIC_KEY), cleanKey(VAPID_PRIVATE_KEY));

async function fetchGist() {
  const res = await fetch(`https://api.github.com/gists/${GIST_ID}`, {
    headers: {
      Authorization: `Bearer ${GIST_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Ritmo-Push-Bot'
    }
  });
  if (!res.ok) throw new Error(`Gist error: ${res.status}`);
  return res.json();
}

async function saveLog(logObj) {
  await fetch(`https://api.github.com/gists/${GIST_ID}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${GIST_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Ritmo-Push-Bot'
    },
    body: JSON.stringify({
      files: { 'ritmo-notif-log.json': { content: JSON.stringify(logObj) } }
    })
  });
}

function parseHHMM(str) {
  if (!str) return null;
  const m = str.trim().toUpperCase().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (m[3] === 'PM' && h < 12) h += 12;
  if (m[3] === 'AM' && h === 12) h = 0;
  return h * 60 + min;
}

function getLocalParts(tz) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
  const hour = parseInt(parts.hour, 10) % 24;
  const minute = parseInt(parts.minute, 10);
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    nowMins: hour * 60 + minute,
    dayNum: parseInt(parts.day, 10)
  };
}

async function send(sub, title, body, tag, url = './') {
  await webpush.sendNotification(sub, JSON.stringify({
    title, body, tag, url, icon: './icon-192.png'
  }));
  console.log('Enviada:', title, '-', body);
}

const gist = await fetchGist();
const rawData = gist.files?.['ritmo-data.json']?.content;
if (!rawData) process.exit(0);

const data = JSON.parse(rawData);
const sub = data.pushSubscription;
if (!sub || !sub.endpoint) {
  console.log('Sin pushSubscription en el Gist.');
  process.exit(0);
}

const isEn = data.lang === 'en';

// Modo prueba manual
if (TEST_MODE === 'true') {
  const firstRoutine = (data.items || []).find(i => i.type === 'routine') || (data.items || [])[0];
  const testUrl = firstRoutine ? `./?routine=${encodeURIComponent(firstRoutine.name)}` : './';
  await send(
    sub,
    isEn ? 'Ritmo is ready 🔔' : 'Ritmo está listo 🔔',
    isEn ? 'Tap here to open your routines.' : 'Toca aquí para abrir tus rutinas.',
    'ritmo-test',
    testUrl
  );
  process.exit(0);
}

const tz = data.timezone || 'America/Puerto_Rico';
const { dateKey, nowMins, dayNum } = getLocalParts(tz);

let log = { date: dateKey, sent: [] };
try {
  const rawLog = gist.files?.['ritmo-notif-log.json']?.content;
  if (rawLog) {
    const parsed = JSON.parse(rawLog);
    if (parsed.date === dateKey && Array.isArray(parsed.sent)) log = parsed;
  }
} catch {}

const alreadySent = (key) => log.sent.includes(key);
const markSent = (key) => { if (!log.sent.includes(key)) log.sent.push(key); };
let changed = false;

const isTodayData = !data.todayDate || data.todayDate === dateKey;
const isRest = isTodayData && !!data.isRestDay;
const items = data.items || [];

// 1. Resumen de la mañana
const morningMins = MORNING_HOUR * 60;
if (!isRest && nowMins >= morningMins && nowMins < morningMins + 25 && !alreadySent('morning')) {
  const pendingCount = isTodayData ? items.filter(i => !i.done).length : items.length;
  if (pendingCount > 0) {
    const phrasesEs = ['Empieza con el corazón ligero.', 'Hoy te estoy echando porras.', 'Que tengas un día refrescante.', 'Un paso a la vez, tú puedes.'];
    const phrasesEn = ['Start with a light heart.', 'Cheering you on today.', 'Have a refreshing day.', "One step at a time, you've got this."];
    const idx = dayNum % phrasesEs.length;
    await send(
      sub,
      isEn ? 'Good morning ☀️' : 'Buenos días ☀️',
      isEn
        ? `You have ${pendingCount} ${pendingCount === 1 ? 'task' : 'tasks'} planned. ${phrasesEn[idx]}`
        : `Tienes ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'} hoy. ${phrasesEs[idx]}`,
      'ritmo-morning'
    );
    markSent('morning');
    changed = true;
  }
}

// 2. Cierre de la noche
const nightMins = NIGHT_HOUR * 60 + NIGHT_MIN;
if (nowMins >= nightMins && nowMins < nightMins + 25 && !alreadySent('night')) {
  await send(
    sub,
    isEn ? "Let's wrap up your day 🌙" : 'Cerremos el día 🌙',
    isEn ? 'Look back on what you finished and ease into tomorrow.' : 'Repasa lo que lograste hoy y prepárate con calma para mañana.',
    'ritmo-night'
  );
  markSent('night');
  changed = true;
}

// 3. Hora exacta de rutinas/hábitos + 4. Empujón de rescate (+30 min)
if (!isRest) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (isTodayData && item.done) continue;
    const startMins = parseHHMM(item.time);
    if (startMins === null) continue;

   const routineUrl = `./?routine=${encodeURIComponent(item.name)}`;

    const startKey = `start-${i}`;
    if (nowMins >= startMins && nowMins < startMins + 25 && !alreadySent(startKey)) {
      await send(sub, item.name, isEn ? "Let's start now!" : '¡Empecemos ahora!', `ritmo-${startKey}`, routineUrl);
      markSent(startKey);
      changed = true;
    }

    const nudgeMins = startMins + NUDGE_MIN;
    const nudgeKey = `nudge-${i}`;
    if (nowMins >= nudgeMins && nowMins < nudgeMins + 25 && !alreadySent(nudgeKey)) {
      await send(
        sub,
        isEn ? 'Thought it was too late?' : '¿Pensaste que era muy tarde?',
        isEn ? `Once you begin ${item.name}, everything will change 💪` : `En cuanto empieces ${item.name}, todo cambia 💪`,
        `ritmo-${nudgeKey}`,
        routineUrl
      );
      markSent(nudgeKey);
      changed = true;
    }
  }
}

if (changed) await saveLog(log);
