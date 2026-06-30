// sw.js
// Service Worker for Dhanawijaya POS system to support PWA offline capabilities
const CACHE_NAME = 'dhanawijaya-pos-v20';
const ASSETS = [
  './',
  './index.html',
  './pos.html',
  './inventory.html',
  './dashboard.html',
  './css/custom.css',
  './js/config.js',
  './js/db.js',
  './js/auth.js',
  './js/pos.js',
  './js/inventory.js',
  './js/dashboard.js',
  './js/sync.js',
  './ChatGPT Image Jun 6, 2026, 01_09_16 AM.png',
  './manifest.json',
  'https://cdn.tailwindcss.com',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  'https://unpkg.com/dexie@latest/dist/dexie.js',
  'https://cdn.jsdelivr.net/npm/chart.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
];

// Install Event
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      console.log('Caching assets...');
      return cache.addAll(ASSETS).catch(err => {
        console.warn('Failed to cache some assets during install:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// Activate Event
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            console.log('Clearing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch Event
self.addEventListener('fetch', event => {
  // Only handle GET requests
  if (event.request.method !== 'GET') {
    return;
  }

  const url = event.request.url;

  // Ignore chrome-extension or other non-http/https schemes
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    return;
  }

  // Avoid caching third party API endpoints like FormSubmit or Supabase POST/GET sync operations
  if (url.includes('formsubmit.co') || url.includes('supabase.co')) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cachedResponse => {
      if (cachedResponse) {
        // Fetch new version in background to update cache (stale-while-revalidate)
        fetch(event.request).then(networkResponse => {
          if (networkResponse.status === 200) {
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, networkResponse));
          }
        }).catch(() => {/* Ignore network errors offline */});
        
        return cachedResponse;
      }

      return fetch(event.request).then(networkResponse => {
        if (!networkResponse || networkResponse.status !== 200) {
          return networkResponse;
        }

        // Cache the dynamically requested asset
        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then(cache => {
          cache.put(event.request, responseToCache);
        });

        return networkResponse;
      }).catch(err => {
        const acceptHeader = event.request.headers.get('accept');
        // Fallback for HTML pages when completely offline
        if (acceptHeader && acceptHeader.includes('text/html')) {
          return caches.match('./index.html');
        }
        throw err;
      });
    })
  );
});
