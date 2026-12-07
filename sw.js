/* EL ANKBOT - service worker.
   وظيفته حاجتين:
   1) يخلي كروم يسمح بتثبيت اللوحة كبرنامج (manifest + service worker).
   2) يخلي اللوحة تفتح لو النت قطع (من الكاش).
   قاعدة مهمة: الصفحات وملفات الجافاسكريبت بتتجاب من النت الأول (network-first)
   عشان أي تعديل في اللوحة يوصلك على طول ومفيش نسخة قديمة عالقة.
   الكاش-أول (cache-first) للأيقونات والصور بس، لأنها مش بتتغير. */
"use strict";

var VERSION = "ankbot-v1";

var CORE = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-512-maskable.png",
  "/apple-touch-icon.png"
];

var IMAGES = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif|woff2?|ttf|otf)$/i;

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(CORE.map(function (url) {
        return cache.add(new Request(url, { cache: "reload" })).catch(function () {});
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isPage(request, url) {
  if (request.mode === "navigate") return true;
  var accept = request.headers.get("accept") || "";
  if (accept.indexOf("text/html") !== -1) return true;
  return url.pathname === "/" || /\.html$/.test(url.pathname);
}

function networkFirst(request) {
  return fetch(request).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(request, copy); }).catch(function () {});
    }
    return res;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) {
      return hit || caches.match("/index.html", { ignoreSearch: true }) || Response.error();
    });
  });
}

function cacheFirst(request) {
  return caches.match(request, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(request).then(function (res) {
      if (res && res.ok && res.type === "basic") {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(request, copy); }).catch(function () {});
      }
      return res;
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  /* أي حاجة بره الموقع (ntfy وأي خدمة تانية) تتساب زي ما هي */
  if (url.origin !== self.location.origin) return;

  if (isPage(request, url)) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (IMAGES.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  /* باقي الملفات (جافاسكريبت، CSS، manifest) من النت الأول كمان */
  event.respondWith(networkFirst(request));
});
