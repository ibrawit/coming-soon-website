// خادم بوابة 4U: يعرض الصفحة ويرسل رسائل «تواصل معي» عبر Brevo. بلا اعتماديات.
// المتغيرات (في Coolify فقط، لا تُكتب في المستودع):
//   BREVO_API_KEY  مفتاح الإرسال. بدونه تعمل الصفحة ويختفي نموذج التواصل.
//   CONTACT_TO     صندوق الاستقبال (الافتراضي admin@4u.ax)
//   CONTACT_FROM   عنوان المرسل الموثّق في Brevo (الافتراضي admin@4u.ax)
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const KEY = (process.env.BREVO_API_KEY || '').trim();
const TO = (process.env.CONTACT_TO || 'admin@4u.ax').trim();
const FROM = (process.env.CONTACT_FROM || 'admin@4u.ax').trim();
const API = process.env.BREVO_API_BASE || 'https://api.brevo.com/v3';
const PORT = Number(process.env.PORT) || 80;

const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const pageOn = page.replace('data-contact="off"', 'data-contact="on"');
let ready = false;

// النموذج يظهر فقط بعد أن يقبل Brevo المفتاح. الفحص من مورد Transactional email
// لأن المفتاح المقيّد لا يصل إلى /account. ويتكرر يوميًا: يخفي النموذج إن أُلغي المفتاح،
// ويبقيه مستخدمًا (Brevo ينهي المفتاح بعد 90 يومًا بلا استخدام).
async function checkKey() {
  if (!KEY) return console.log('contact: off (BREVO_API_KEY غير مضبوط)');
  try {
    const r = await fetch(API + '/smtp/statistics/aggregatedReport?days=1', { headers: { 'api-key': KEY }, signal: AbortSignal.timeout(10000) });
    const why = r.ok ? '' : (await r.text()).slice(0, 200);
    if (r.ok) ready = true;
    else if (r.status === 401 || r.status === 403) ready = false;
    console.log(`contact: ${ready ? 'on' : 'off'}${r.ok ? '' : ` (Brevo ${r.status}: ${why})`}`);
  } catch (e) { console.log('contact: check failed', e.message); }
  setTimeout(checkKey, ready ? 24 * 60 * 60 * 1000 : 60 * 1000).unref();
}

const WINDOW = 10 * 60 * 1000, PER_IP = 5, TOTAL = 40;
let hits = [];
function limited(ip) {
  const now = Date.now();
  hits = hits.filter(h => now - h.t < WINDOW);
  if (hits.length >= TOTAL || hits.filter(h => h.ip === ip).length >= PER_IP) return true;
  hits.push({ ip, t: now });
  return false;
}

const HEAD = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { ...HEAD, 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req, max = 32768) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n <= max) parts.push(c); });
    req.on('end', () => n > max ? no(new Error('too large')) : ok(Buffer.concat(parts).toString('utf8')));
    req.on('error', no);
  });
}
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

async function contact(req, res) {
  if (!ready) return send(res, 503, { error: 'off' });
  let from = '';
  try { from = new URL(req.headers.origin).host; } catch {}
  if (from !== req.headers.host || !/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'origin' });
  let d;
  try { d = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'body' }); }
  if (!d || typeof d !== 'object') return send(res, 400, { error: 'body' });
  if (text(d.website, 200)) return send(res, 200, { ok: true });
  const name = text(d.name, 100).replace(/[\r\n\t]+/g, ' '), email = text(d.email, 200), message = text(d.message, 4000);
  if (!name || !message || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/.test(email)) return send(res, 400, { error: 'fields' });
  if (limited(req.headers['cf-connecting-ip'] || req.socket.remoteAddress)) return send(res, 429, { error: 'limit' });
  try {
    const r = await fetch(API + '/smtp/email', {
      method: 'POST',
      headers: { 'api-key': KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'بوابة 4U', email: FROM },
        to: [{ email: TO }],
        replyTo: { email, name },
        subject: `رسالة من ${name} عبر 4u.ax`,
        textContent: `الاسم: ${name}\nالبريد: ${email}\n\n${message}\n\n--\nوصلت من نموذج «تواصل معي» في 4u.ax. اضغط «رد» للرد على المرسل.`,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) { console.error('contact: Brevo', r.status, (await r.text()).slice(0, 300)); return send(res, 502, { error: 'send' }); }
    console.log('contact: sent');
    send(res, 200, { ok: true });
  } catch (e) { console.error('contact:', e.message); send(res, 502, { error: 'send' }); }
}

http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');
  if (p === '/api/contact') return req.method === 'POST' ? contact(req, res).catch(e => { console.error(e); if (!res.headersSent) send(res, 500, { error: 'server' }); }) : send(res, 405, { error: 'method' }, undefined, { Allow: 'POST' });
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
  if (p === '/' || p === '/index.html') return send(res, 200, ready ? pageOn : page, 'text/html; charset=utf-8');
  send(res, 404, 'الصفحة غير موجودة', 'text/plain; charset=utf-8');
}).listen(PORT, () => { console.log('listening', PORT); checkKey(); });
process.on('SIGTERM', () => process.exit(0));
