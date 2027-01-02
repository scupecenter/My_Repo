// Service worker of Sham EPM for Web Push (item 13). It only shows a fixed, generic notice and opens the inbox. The push message carries no
// site, task or record text; the detail is read in the app after sign-in. The bell and the e-mail are not affected.
// Only a same-origin path may be opened: '//evil.example' and '/\\evil.example' start with '/' but leave the site.
const safeUrl = (value) => {
  if (typeof value !== 'string') return '/inbox';
  try { const u = new URL(value, self.location.origin); return u.origin === self.location.origin ? u.pathname + u.search + u.hash : '/inbox'; } catch (_e) { return '/inbox'; }
};
self.addEventListener('push', (event) => {
  let url = '/inbox';
  try { const d = event.data ? event.data.json() : null; if (d) url = safeUrl(d.url); } catch (_e) { /* fixed notice below */ }
  event.waitUntil(self.registration.showNotification('Sham EPM', { body: 'You have a new notification. / لديك إشعار جديد.', tag: 'gsdn-notification', renotify: true, data: { url }, dir: 'auto' }));
  event.waitUntil(self.registration.showNotification('GSDN Workspace', { body: 'You have a new notification. / لديك إشعار جديد.', tag: 'gsdn-notification', renotify: true, data: { url }, dir: 'auto' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) { c.navigate(url).catch(() => undefined); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});

/* Field mode service worker (contract 0.15.340). It caches ONLY the app shell: the page and its built files, which are the same for every user.
 * It never touches /api/: no answer of the server is stored here, so nothing of one person can reach another on a shared device. The lists a person sees
 * offline are kept by the app itself in a database of that person (see src/lib/fieldOutbox.ts) and wiped on sign-out.
 * FT-01: that rule is unchanged for the offline records and tasks — the register catalogue, the records and the task lists are per-user IndexedDB
 * snapshots (Field.tsx useKept, cache hours of the setting), never service-worker cache entries. Only the shell is cached here.
 * It is registered by the app only while the setting ui.features > field_pwa.enabled is on, and removed when it is turned off. */
const SHELL = 'sham-field-shell-v1';
const SHELL_FILES = ['/index.html', '/manifest.webmanifest', '/icons/icon-192.png'];
/* Caches with the alternate field prefix are also deleted, so the shell cache does not leak. */
const LEGACY_PREFIX = 'gsdn-field-';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => (k.startsWith('sham-field-') || k.startsWith(LEGACY_PREFIX)) && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'wipe') e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('sham-field-') || k.startsWith(LEGACY_PREFIX)).map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    // the page: the network first, the cached shell when there is no connection
    e.respondWith(fetch(req).catch(() => caches.match('/index.html').then((r) => r || Response.error())));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest') {
    // built files have a hash in the name: the cached copy is the right one
    e.respondWith(
      caches.open(SHELL).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) void c.put(req, res.clone()); return res; }))),
    );
  }
});
