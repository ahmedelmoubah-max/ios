/* Deutsch A1 PWA service worker.
   - Keeps the app shell available offline.
   - Caches each visited HTML URL under its own URL (not index.html).
   - Supports an explicit full-content download for lessons, tests, images and audio.
   - Stores offline edits in the app's local queue; Firebase sync is handled by app.js. */
const VERSION = "deutsch-a1-pwa-v2";
const SHELL = VERSION + "-shell";
const RUNTIME = VERSION + "-runtime";
const OFFLINE = VERSION + "-offline-content";
const SCOPE = self.registration.scope;
const MAX_RUNTIME_ENTRIES = 240;
const OFFLINE_MANIFEST_URL = new URL("offline-assets.json", SCOPE).href;
const OFFLINE_STATUS_URL = new URL("__deutsch_a1_offline_status__.json", SCOPE).href;

const shellFiles = [
  new URL("./", SCOPE).href,
  new URL("index.html", SCOPE).href,
  new URL("manifest.json", SCOPE).href,
  new URL("offline-assets.json", SCOPE).href,
  new URL("service-worker.js", SCOPE).href,
  new URL("css/style.css", SCOPE).href,
  new URL("js/app.js", SCOPE).href,
  new URL("js/supabase-config.js", SCOPE).href,
  new URL("js/test-page-routes.js", SCOPE).href,
  new URL("js/lesson-vocabulary-images.js", SCOPE).href,
  new URL("icons/icon-192.png", SCOPE).href,
  new URL("icons/icon-512.png", SCOPE).href,
  new URL("icons/apple-touch-icon.png", SCOPE).href
];

async function cacheOne(cache, url, external = false) {
  try {
    const options = { cache: "reload" };
    if (external) options.mode = "no-cors";
    const response = await fetch(url, options);
    if (response.ok || response.type === "opaque") await cache.put(url, response);
  } catch (error) {
    console.warn("Deutsch A1 cache skipped:", url, error);
  }
}

async function trimRuntime(cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_RUNTIME_ENTRIES;
  for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    for (const url of shellFiles) await cacheOne(cache, url);

    // Cache local files and the Firebase SDK scripts referenced by index.html.
    try {
      const indexUrl = new URL("index.html", SCOPE);
      const response = await fetch(indexUrl, { cache: "reload" });
      if (response.ok) {
        await cache.put(indexUrl.href, response.clone());
        const html = await response.text();
        const refs = html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi);
        for (const match of refs) {
          try {
            const url = new URL(match[1], indexUrl);
            if (url.origin === self.location.origin && url.href.startsWith(SCOPE) && /\.(js|css)(?:$|[?#])/i.test(url.href)) {
              await cacheOne(cache, url.href);
            } else if (url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/10.12.2/")) {
              await cacheOne(cache, url.href, true);
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith("deutsch-a1-pwa-") && ![SHELL, RUNTIME, OFFLINE].includes(name)).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function serveRange(request) {
  const key = new Request(request.url);
  let full = await caches.match(key);
  if (!full) {
    const headers = new Headers(request.headers);
    headers.delete("range");
    headers.delete("if-range");
    const fullRequest = new Request(request.url, { method: "GET", headers, credentials: request.credentials });
    full = await fetch(fullRequest);
    if (!full.ok || full.status !== 200) return full;
    const cache = await caches.open(RUNTIME);
    await cache.put(key, full.clone()).catch(() => {});
    await trimRuntime(cache);
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get("range") || "");
  if (!match) return new Response(null, { status: 416 });
  const buffer = await full.clone().arrayBuffer();
  const total = buffer.byteLength;
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : total - 1;
  if (!match[1]) { start = Math.max(total - Number(match[2]), 0); end = total - 1; }
  end = Math.min(end, total - 1);
  if (start > end || start >= total) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
  const part = buffer.slice(start, end + 1);
  const headers = new Headers(full.headers);
  headers.delete("Content-Encoding");
  headers.delete("Content-MD5");
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + total);
  headers.set("Content-Length", String(part.byteLength));
  headers.set("Accept-Ranges", "bytes");
  return new Response(part, { status: 206, statusText: "Partial Content", headers });
}

async function postToClient(client, payload) {
  try { client?.postMessage(payload); } catch (_) {}
}

async function readOfflineStatus() {
  const cache = await caches.open(OFFLINE);
  const response = await cache.match(OFFLINE_STATUS_URL);
  if (!response) return null;
  try { return await response.json(); } catch (_) { return null; }
}

async function cacheOfflineContent(client) {
  let manifest;
  try {
    const response = await fetch(OFFLINE_MANIFEST_URL, { cache: "reload" });
    if (!response.ok) throw new Error("offline-assets.json could not be loaded");
    manifest = await response.json();
  } catch (error) {
    await postToClient(client, { type: "DEUTSCH_A1_OFFLINE_PROGRESS", finished: true, error: "تعذر تحميل قائمة الملفات. تأكد من الاتصال بالإنترنت." });
    return;
  }

  const assets = Array.isArray(manifest.assets) ? manifest.assets : [];
  const cache = await caches.open(OFFLINE);
  let done = 0;
  const failed = [];
  let cursor = 0;
  await postToClient(client, { type: "DEUTSCH_A1_OFFLINE_PROGRESS", started: true, done, total: assets.length, totalBytes: Number(manifest.totalBytes) || 0 });

  async function worker() {
    while (cursor < assets.length) {
      const index = cursor++;
      const path = assets[index];
      const url = new URL(path, SCOPE).href;
      try {
        const existing = await cache.match(url);
        if (!existing) {
          const response = await fetch(url, { cache: "reload" });
          if (!response.ok || response.status !== 200) throw new Error("HTTP " + response.status);
          await cache.put(url, response);
        }
      } catch (error) {
        failed.push({ path, reason: String(error?.message || error).slice(0, 120) });
      }
      done++;
      await postToClient(client, { type: "DEUTSCH_A1_OFFLINE_PROGRESS", done, total: assets.length, failed: failed.length, current: path, totalBytes: Number(manifest.totalBytes) || 0 });
    }
  }

  await Promise.all(Array.from({ length: 3 }, () => worker()));
  const status = {
    complete: failed.length === 0,
    total: assets.length,
    done,
    failedCount: failed.length,
    failed: failed.slice(0, 80),
    totalBytes: Number(manifest.totalBytes) || 0,
    savedAt: new Date().toISOString()
  };
  try { await cache.put(OFFLINE_STATUS_URL, new Response(JSON.stringify(status), { headers: { "Content-Type": "application/json" } })); } catch (_) {}
  await postToClient(client, { type: "DEUTSCH_A1_OFFLINE_PROGRESS", finished: true, ...status });
}

self.addEventListener("message", event => {
  const message = event.data || {};
  if (message.type === "DEUTSCH_A1_CACHE_OFFLINE_CONTENT") {
    event.waitUntil(cacheOfflineContent(event.source));
  } else if (message.type === "DEUTSCH_A1_GET_OFFLINE_STATUS") {
    event.waitUntil((async () => {
      const status = await readOfflineStatus();
      await postToClient(event.source, { type: "DEUTSCH_A1_OFFLINE_STATUS", status });
    })());
  }
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Firebase SDK CDN scripts: cache opaque no-cors responses as well.
  if (url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/10.12.2/")) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok || response.type === "opaque") {
          const cache = await caches.open(SHELL);
          await cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) { return cached || Response.error(); }
    })());
    return;
  }

  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;

  // Network-first navigation with the requested URL as its own cache key.
  // This prevents an offline lesson iframe from receiving index.html by mistake.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok && response.status === 200) {
          const cache = await caches.open(OFFLINE);
          await cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        const cached = await caches.match(request);
        if (cached) return cached;
        const isAppRoot = url.pathname === new URL("./", SCOPE).pathname || url.pathname.endsWith("/index.html");
        if (isAppRoot) {
          return (await caches.match(new URL("index.html", SCOPE).href)) || (await caches.match(new URL("./", SCOPE).href)) || new Response("Deutsch A1 - Offline", { status: 503 });
        }
        return new Response("Diese Seite wurde noch nicht für Offline gespeichert.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    })());
    return;
  }

  const media = /\.(mp3|m4a|ogg|wav|mp4)$/i.test(url.pathname);
  const staticFile = ["script", "style", "image", "audio", "video", "font"].includes(request.destination) ||
    /\.(js|css|png|jpe?g|webp|gif|svg|ico|mp3|m4a|ogg|wav|mp4|woff2?|ttf|pdf|json)$/i.test(url.pathname);
  if (!staticFile) return;

  event.respondWith((async () => {
    try {
      if (media && request.headers.has("range")) return await serveRange(request);
      // Query strings on local scripts/styles are cache-busters in this project.
      // Use the path-only key so the downloaded offline pack also satisfies ?v= requests.
      const stableKey = new Request(url.origin + url.pathname, { method: "GET" });
      const cached = await caches.match(stableKey) || await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.status === 200) {
        const cache = await caches.open(RUNTIME);
        await cache.put(stableKey, response.clone()).catch(() => {});
        await trimRuntime(cache);
      }
      return response;
    } catch (_) {
      return new Response("Asset not available offline", { status: 504 });
    }
  })());
});
