// خادم بوابة 4U: يعرض الصفحة ويرسل رسائل «تواصل معي» عبر Brevo. بلا اعتماديات.
// المتغيرات (في Coolify فقط، لا تُكتب في المستودع):
//   BREVO_API_KEY  مفتاح الإرسال. بدونه تعمل الصفحة ويختفي نموذج التواصل.
//   CONTACT_TO     صندوق الاستقبال (الافتراضي admin@4u.ax)
//   CONTACT_FROM   عنوان المرسل الموثّق في Brevo (الافتراضي admin@4u.ax)
//   TURNSTILE_SECRET  المفتاح السري لتحقق Cloudflare Turnstile. بدونه يعمل النموذج بلا تحقق.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const KEY = (process.env.BREVO_API_KEY || '').trim();
const TO = (process.env.CONTACT_TO || 'admin@4u.ax').trim();
const FROM = (process.env.CONTACT_FROM || 'admin@4u.ax').trim();
const API = process.env.BREVO_API_BASE || 'https://api.brevo.com/v3';
const TS_SECRET = (process.env.TURNSTILE_SECRET || '').trim();
const TS_SITE = (process.env.TURNSTILE_SITE_KEY || '0x4AAAAAAG9MyRsc89eh2VXU').trim(); // عام، يظهر في الصفحة
const TS_API = process.env.TURNSTILE_API || 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const PORT = Number(process.env.PORT) || 80;

const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const pageOn = page.replace('data-contact="off"', 'data-contact="on"');
const pageTs = pageOn.replace('data-turnstile=""', `data-turnstile="${TS_SITE}"`);
// «لماذا 4U؟» قسم في الصفحة نفسها له رابطه /about؛ يتغير هنا العنوان والوصف لنتائج البحث والمشاركة.
const asAbout = h => h.replace('<title>بوابة 4U</title>', '<title>لماذا 4U؟</title>')
  .replace('content="بوابة 4U"', 'content="منصة شخصية تجمع أدوات لتحليل البيانات والتحقق من جودتها، وخدمات للذكاء الاصطناعي والأتمتة."');
let ready = false, human = false;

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

// التحقق من أن المرسل إنسان. يُفعّل بعد التأكد من صحة المفتاح السري، حتى لا يمنع مفتاح خاطئ كل الزوار.
async function siteverify(token, ip) {
  const r = await fetch(TS_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: TS_SECRET, response: token, ...(ip && { remoteip: ip }) }), signal: AbortSignal.timeout(10000) });
  return r.json();
}
async function checkTurnstile() {
  if (!TS_SECRET) return console.log('turnstile: off (TURNSTILE_SECRET غير مضبوط)');
  let known = false;
  try {
    const codes = (await siteverify('check'))['error-codes'] || [];
    if (codes.some(c => /secret/.test(c))) { human = false; known = true; }
    else if (codes.includes('invalid-input-response')) { human = true; known = true; }
    console.log(`turnstile: ${human ? 'on' : 'off'}`, codes.join(','));
  } catch (e) { console.log('turnstile: check failed', e.message); }
  if (!known) setTimeout(checkTurnstile, 60 * 1000).unref();
}

// الحدود: محاولات كل زائر، ثم ما يُرسل فعلًا من الموقع كله (كل 10 دقائق وكل 24 ساعة).
const MIN10 = 10 * 60 * 1000, DAY = 24 * 60 * 60 * 1000, PER_IP = 5, TOTAL = 40, PER_DAY = 100;
let tries = [], sent = [];

// عنوان الزائر: ترويسة Cloudflare تُصدَّق فقط إن جاء الاتصال من Cloudflare فعلًا.
// من يصل إلى الخادم مباشرة يُحسب بعنوانه الحقيقي مهما كتب في الترويسة. القائمة: cloudflare.com/ips
const CF = new net.BlockList();
for (const c of '173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22'.split(' ')) CF.addSubnet(c.split('/')[0], +c.split('/')[1], 'ipv4');
for (const c of '2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32'.split(' ')) CF.addSubnet(c.split('/')[0], +c.split('/')[1], 'ipv6');
const LOCAL = new net.BlockList();
for (const c of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8']) LOCAL.addSubnet(c.split('/')[0], +c.split('/')[1], 'ipv4');
for (const c of ['::1/128', 'fc00::/7', 'fe80::/10']) LOCAL.addSubnet(c.split('/')[0], +c.split('/')[1], 'ipv6');
function visitor(req) {
  const peer = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '').trim().replace(/^::ffff:/i, '');
  const v = net.isIP(peer), cf = String(req.headers['cf-connecting-ip'] || '').trim();
  const trusted = v && [CF, LOCAL].some(l => l.check(peer, v === 6 ? 'ipv6' : 'ipv4'));
  return trusted && net.isIP(cf) ? cf : peer;
}
function tooMany(ip) {
  const now = Date.now();
  tries = tries.filter(h => now - h.t < MIN10);
  if (tries.filter(h => h.ip === ip).length >= PER_IP) return true;
  tries.push({ ip, t: now });
  if (tries.length > 5000) tries.shift();
  return false;
}
function siteFull() {
  const now = Date.now();
  sent = sent.filter(t => now - t < DAY);
  if (sent.length >= PER_DAY || sent.filter(t => now - t < MIN10).length >= TOTAL) return true;
  sent.push(now);
  return false;
}

const HEAD = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { ...HEAD, 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req, max = 32768) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { req.pause(); no(new Error('too large')); } else parts.push(c); });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
    req.on('error', no);
  });
}
// يرد ثم يقطع الاتصال، فلا يستقبل الخادم بقية طلب ضخم.
function drop(req, res) {
  res.on('finish', () => req.destroy());
  send(res, 413, { error: 'large' }, undefined, { Connection: 'close' });
}
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const when = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// شكل الرسالة: جداول وأنماط داخلية لأن برامج البريد لا تدعم غيرها.
function mail(name, email, message, date = new Date()) {
  const n = esc(name), e = esc(email), at = esc(when.format(date));
  const reply = `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent('رد على رسالتك في 4u.ax')}`;
  const font = "font-family:'Segoe UI',Tahoma,Arial,sans-serif;";
  const row = (k, v) => `<tr><td width="76" style="${font}padding:7px 0;font-size:14px;line-height:22px;color:#6b6880;vertical-align:top;text-align:right">${k}</td><td style="${font}padding:7px 0;font-size:15px;line-height:22px;color:#17152b;text-align:right">${v}</td></tr>`;
  return {
    subject: `رسالة جديدة من ${name}`,
    textContent: `رسالة جديدة من ${name}\n\n${message}\n\n----------\nالاسم: ${name}\nالبريد: ${email}\nالوقت: ${when.format(date)}`,
    htmlContent: `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body dir="rtl" style="margin:0;padding:0;background:#efedf7">
<div style="display:none;max-height:0;overflow:hidden">${esc(message.replace(/\s+/g, ' ').slice(0, 110))}</div>
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="background:#efedf7"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden">
<tr><td style="background:#17123a;padding:22px 24px"><table role="presentation" dir="rtl" cellpadding="0" cellspacing="0"><tr>
<td width="46" height="46" align="center" bgcolor="#ffffff" style="${font}width:46px;height:46px;border-radius:14px;background:#ffffff;color:#17123a;font-size:19px;font-weight:700"><span dir="ltr">4U</span></td>
<td style="padding-right:14px;text-align:right"><div style="${font}font-size:13px;line-height:20px;color:#b9a5ff">رسالة جديدة من</div><div style="${font}font-size:20px;line-height:28px;font-weight:700;color:#ffffff"><bdi>${n}</bdi></div></td>
</tr></table></td></tr>
<tr><td style="padding:26px 24px 22px"><div dir="auto" style="${font}font-size:17px;line-height:30px;color:#17152b;text-align:right;word-break:break-word">${esc(message).replace(/\r?\n/g, '<br>')}</div></td></tr>
<tr><td style="padding:0 24px"><table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e3e0ef"><tr><td colspan="2" height="8" style="font-size:0;line-height:8px">&nbsp;</td></tr>
${row('البريد', `<a dir="ltr" href="${esc(reply)}" style="color:#4b34c9;text-decoration:none;word-break:break-all">${e}</a>`)}
${row('الوقت', at)}
</table></td></tr>
<tr><td style="padding:18px 24px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#4b34c9" style="border-radius:14px;background:#4b34c9"><a href="${esc(reply)}" style="${font}display:block;padding:14px 20px;font-size:16px;line-height:24px;font-weight:700;color:#ffffff;text-decoration:none">الرد على الرسالة</a></td></tr></table></td></tr>
</table>
<div dir="rtl" style="${font}padding:16px 0 4px;font-size:13px;line-height:20px;color:#6b6880;text-align:center">من صفحة «تواصل معي» في <span dir="ltr">4u.ax</span></div>
</td></tr></table></body></html>`,
  };
}

async function contact(req, res) {
  if (Number(req.headers['content-length']) > 32768) return drop(req, res);
  if (!ready) return send(res, 503, { error: 'off' });
  let from = '';
  try { from = new URL(req.headers.origin).host; } catch {}
  if (from !== req.headers.host || !/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'origin' });
  let d;
  try { d = JSON.parse(await readBody(req)); } catch (e) { return e.message === 'too large' ? drop(req, res) : send(res, 400, { error: 'body' }); }
  if (!d || typeof d !== 'object') return send(res, 400, { error: 'body' });
  if (text(d.website, 200)) return send(res, 200, { ok: true });
  const name = text(d.name, 100).replace(/[\r\n\t]+/g, ' '), email = text(d.email, 200), message = text(d.message, 4000);
  if (!name || !message || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/.test(email)) return send(res, 400, { error: 'fields' });
  const ip = visitor(req);
  if (tooMany(ip)) return send(res, 429, { error: 'limit' });
  if (human) {
    let v;
    try { v = await siteverify(text(d.token, 2048) || 'none', net.isIP(ip) ? ip : undefined); } catch (e) { console.error('turnstile:', e.message); return send(res, 503, { error: 'verify' }); }
    if (!v.success) { console.log('turnstile: rejected', (v['error-codes'] || []).join(',')); return send(res, 403, { error: 'human' }); }
  }
  if (siteFull()) { console.error('contact: site limit reached'); return send(res, 429, { error: 'full' }); }
  try {
    const r = await fetch(API + '/smtp/email', {
      method: 'POST',
      headers: { 'api-key': KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'بوابة 4U', email: FROM },
        to: [{ email: TO }],
        replyTo: { email, name },
        ...mail(name, email, message),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) { console.error('contact: Brevo', r.status, (await r.text()).slice(0, 300)); return send(res, 502, { error: 'send' }); }
    console.log('contact: sent');
    send(res, 200, { ok: true });
  } catch (e) { console.error('contact:', e.message); send(res, 502, { error: 'send' }); }
}

if (require.main !== module) module.exports = { mail };
else http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');
  if (p === '/api/contact') return req.method === 'POST' ? contact(req, res).catch(e => { console.error(e); if (!res.headersSent) send(res, 500, { error: 'server' }); }) : send(res, 405, { error: 'method' }, undefined, { Allow: 'POST' });
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
  const html = ready ? (human ? pageTs : pageOn) : page;
  if (p === '/' || p === '/index.html') return send(res, 200, html, 'text/html; charset=utf-8');
  if (p === '/about' || p === '/about/') return send(res, 200, asAbout(html), 'text/html; charset=utf-8');
  send(res, 404, 'الصفحة غير موجودة', 'text/plain; charset=utf-8');
}).listen(PORT, () => { console.log('listening', PORT); checkKey(); checkTurnstile(); });
process.on('SIGTERM', () => process.exit(0));
