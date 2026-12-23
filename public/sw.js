// Guarda só o aspeto da aplicação; os dados vêm sempre do servidor.
const C='frota-1',F=['/fontes.css','/ligacao.js','/app.js','/icon-192.png','/fonts/o400.woff2','/fonts/o600.woff2','/fonts/o700.woff2','/fonts/o800.woff2','/offline.html'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(F)))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 e.respondWith(fetch(e.request).catch(async()=>await caches.match(u.pathname)||(e.request.mode==='navigate'?caches.match('/offline.html'):Response.error())))});
