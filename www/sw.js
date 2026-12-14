const V="tarix-v22";
const FILES=["./","index.html","boot.js","auth.js","cloud.js","version.json","style.css","app.js","data/config.js","data/books.js","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png"];
const APP_URLS=new Set(FILES.map(file=>new URL(file,self.location.href).href));

self.addEventListener("install",event=>{
  event.waitUntil(caches.open(V).then(cache=>cache.addAll(FILES.map(file=>new Request(new URL(file,self.location.href),{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(key=>key.startsWith("tarix-")&&key!==V).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()));
});

// Keep one complete packaged version offline; GitHub OTA and account data are
// never cached here. A failed HTTP response must not replace a working asset.
self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET")return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin)return;
  url.search="";
  if(!APP_URLS.has(url.href))return;
  event.respondWith((async()=>{
    const cache=await caches.open(V);
    const saved=await cache.match(url.href);
    if(saved)return saved;
    const response=await fetch(event.request);
    if(response.ok)await cache.put(url.href,response.clone()).catch(()=>{});
    return response;
  })());
});
