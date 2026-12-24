const V="tarixbek-v31";const FILES=["./","index.html","boot.js","version.json","style.css","app.js","data/config.js","data/books.js","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))));self.clients.claim()});
// Faqat o'z domenidagi fayllarni keshlaydi; GitHub OTA so'rovlarini keshlamaydi
self.addEventListener("fetch",e=>{if(e.request.method!=="GET"||!e.request.url.startsWith(self.location.origin))return;e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(V).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))});
