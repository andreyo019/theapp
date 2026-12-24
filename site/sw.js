import { get, set, queueAnswer, flushOutbox } from './db.js';
import { call } from './api.js';

const CACHE = 'uni-tasks-1';
const FILES = [
  './', 'style.css', 'app.js', 'api.js', 'db.js', 'format.js', 'manifest.webmanifest',
  'vendor/golos-text-latin.woff2', 'vendor/golos-text-cyrillic.woff2', 'vendor/qrcode.mjs',
  'icons/icon-192.png', 'icons/badge.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

// Newest files first, stored ones when there is no (or a very slow) connection.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const stored = await cache.match(request, { ignoreSearch: true });
    try {
      const response = await fetch(request, stored ? { signal: AbortSignal.timeout(4000) } : undefined);
      if (response.ok) event.waitUntil(cache.put(request.url.split(/[?#]/)[0], response.clone()));
      return response;
    } catch (error) {
      if (stored) return stored;
      throw error;
    }
  })());
});

self.addEventListener('push', (event) => {
  const message = event.data.json();
  event.waitUntil(Promise.all([
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      renotify: true,
      icon: 'icons/icon-192.png',
      badge: 'icons/badge.png',
      data: { taskId: message.taskId, day: message.day },
      actions: message.buttons
        ? [{ action: 'yes', title: 'Yes' }, { action: 'no', title: 'No' }] : [],
    }),
    tellPages(),
  ]));
});

self.addEventListener('notificationclick', (event) => {
  const { taskId, day } = event.notification.data || {};
  event.notification.close();
  event.waitUntil(event.action
    ? answer({ id: taskId, reply: event.action, askDay: day })
    : openTask(taskId));
});

// Stored first, so an answer tapped without a connection is not lost.
async function answer(reply) {
  await queueAnswer(reply);
  try {
    await flushOutbox(call);
  } catch {
    if (self.registration.sync) await self.registration.sync.register('outbox');
  }
  await tellPages();
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'outbox') event.waitUntil(flushOutbox(call).then(tellPages));
});

async function tellPages(message = { type: 'changed' }) {
  for (const page of await self.clients.matchAll({ type: 'window' })) page.postMessage(message);
}

async function openTask(taskId) {
  const [page] = await self.clients.matchAll({ type: 'window' });
  if (page) {
    page.postMessage({ type: 'open', taskId });
    return page.focus();
  }
  return self.clients.openWindow(taskId ? `./?task=${encodeURIComponent(taskId)}` : './');
}

// Browsers sometimes replace the notification address on their own.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const state = await get('state');
    if (!state) return;
    const subscription = await self.registration.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: state.vapidPublicKey,
    });
    await call('subscribe', { subscription: subscription.toJSON() });
    await set('endpoint', subscription.endpoint);
  })());
});
