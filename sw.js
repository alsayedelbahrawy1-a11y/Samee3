/* سَمِيع — Service Worker
   الهدف: التطبيق نفسه يفتح من غير نت، من غير ما يقفل نسخة قديمة على المستخدم.
   القاعدة: HTML دائمًا من الشبكة الأول (لو فيه نت)، والكاش بديل.
   أي نشر جديد بياخد الأولوية على طول، والكاش القديم بيتشال في activate. */

const BUILD = "v80";                       /* بيتغيّر مع كل نشر */
const SHELL_CACHE = "samee3-shell-" + BUILD;
const RUNTIME_CACHE = "samee3-runtime-" + BUILD;
const SHELL = [
  "./",
  "./index.html",
  "./samee3-asr.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon.png"
];
const NET_TIMEOUT = 3500;                   /* أقصى انتظار للشبكة قبل الكاش */

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    /* كل ملف لوحده: فشل واحد مايوقفش التثبيت */
    await Promise.all(SHELL.map(async (url) => {
      try { await cache.add(new Request(url, { cache: "reload" })); } catch (e) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
    const names = await caches.keys();
    await Promise.all(names.map((n) => (keep.has(n) ? null : caches.delete(n))));
    await self.clients.claim();
  })());
});

function canonical(url) {
  /* مفتاح الكاش من غير ?v= عشان مايتكوّنش عدد لا نهائي من النسخ */
  const u = new URL(url);
  u.search = "";
  u.hash = "";
  return u.toString();
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = canonical(request.url);
  try {
    const res = await withTimeout(fetch(request, { cache: "no-store" }), NET_TIMEOUT);
    if (res && res.ok) {
      try { await cache.put(key, res.clone()); } catch (e) {}
    }
    return res;
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) return hit;
    const shell = await caches.match("./index.html") || await caches.match("./");
    if (shell) return shell;
    throw e;
  }
}

const RUNTIME_CAP = 220;                    /* حد أقصى لعدد مدخلات كاش التشغيل */

async function trimCache(cache, cap) {
  try {
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - cap; i++) await cache.delete(keys[i]);
  } catch (e) {}
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = canonical(request.url);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) {
    try { await cache.put(key, res.clone()); trimCache(cache, RUNTIME_CAP); } catch (e) {}
  }
  return res;
}

/* موديول التسميع لازم يبقى طازة: الشبكة الأول، والكاش بديل */
async function freshFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = canonical(request.url);
  try {
    const res = await withTimeout(fetch(request, { cache: "no-store" }), NET_TIMEOUT);
    if (res && res.ok) { try { await cache.put(key, res.clone()); trimCache(cache, RUNTIME_CAP); } catch (e) {} }
    return res;
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* 1) صفحة التطبيق: الشبكة الأول عشان النشر الجديد يبان على طول */
  if (req.mode === "navigate" || req.destination === "document") {
    event.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }

  /* 2) ملفات التطبيق نفسه (نفس الأصل) + الخطوط: الكاش الأول */
  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith("/samee3-asr.js")) { event.respondWith(freshFirst(req, RUNTIME_CACHE)); return; }
    if (/\.(js|css|woff2?|png|svg|webmanifest)$/.test(url.pathname)) {
      event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    }
    return;
  }

  /* 3) خطوط جوجل: الكاش الأول (بتتغيرش) */
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    return;
  }

  /* 4) بيانات صفحات المصحف: الكاش الأول كطبقة تانية بعد IndexedDB */
  if (/(cdn\.jsdelivr\.net|raw\.githubusercontent\.com)$/.test(url.hostname) && /qcf4/.test(url.pathname)) {
    event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    return;
  }

  /* 5) أي حاجة تانية (الصوت، الـAPI، الـWorker): شبكة بس، ومفيش تخزين صامت */
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "skip-waiting") self.skipWaiting();
  if (data.type === "build") {
    if (event.source) event.source.postMessage({ type: "build", build: BUILD });
  }
});
