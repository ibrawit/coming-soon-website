# بوابة 4U
الصفحة الرئيسية لنطاق 4u.ax، ومعها نموذج «تواصل معي». تُنشر عبر Docker + Coolify من الفرع `main`.

- `index.html`: الصفحة كاملة.
- `server.js`: يعرض الصفحة ويرسل الرسائل عبر Brevo.

المتغيرات في Coolify (Runtime فقط، لا تُكتب هنا): `BREVO_API_KEY`، واختياريًا `CONTACT_TO` و`CONTACT_FROM` (كلاهما `admin@4u.ax` افتراضيًا). بدون المفتاح يختفي نموذج التواصل وتبقى الخدمات.

مفتاح Brevo مقيّد: `Transactional email = All` والباقي `None`.

التحقق من الإنسان: Cloudflare Turnstile، ومفتاحه السري في `TURNSTILE_SECRET` (Runtime فقط). بدونه يعمل النموذج بلا تحقق. الحدود: 5 محاولات لكل زائر و40 رسالة للموقع كل 10 دقائق، و100 رسالة كل 24 ساعة.
