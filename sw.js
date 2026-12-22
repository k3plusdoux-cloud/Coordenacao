// Coordenação: guarda o app para abrir sem internet. Dados da planilha não passam por aqui.
const VERSAO = 'coord-v10';
const ARQUIVOS = ['./', 'index.html', 'parser.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'img/logo-kn.png', 'img/porto3.jpg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API do Google vai direto
  // rede primeiro (pega atualização do app), cache se estiver offline
  e.respondWith(
    fetch(e.request).then(r => {
      const copia = r.clone();
      caches.open(VERSAO).then(c => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
