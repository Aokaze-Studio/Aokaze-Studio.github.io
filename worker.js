// MIT License
// Copyright (c) 2026 Zhyllan Fyllah (Jirankun) - Aokaze Studio

// Aokaze Appteka proxy worker
// Environment: https://api-aokaze.zhyllanfyllah.my.id
//
// Fixed-purpose proxy for the Appteka store (appteka.store) — NOT an open
// proxy. Clients (the Osu! Panel app and the Aokaze Store site) never send an
// arbitrary endpoint URL; they send a `package` name (or an appteka.store
// API URL that is strictly validated) and THIS worker decides what to fetch.
//
// ── ROUTES ──
//   GET /app-info?package=<pkg>
//       → Appteka api/1/app/info?package=...&locale=id — always the LATEST
//         version. Used by the app's update check and by the store detail
//         page when opened with ?pckg=.
//   GET /endpoint?endpoint=<url>
//       → RESTRICTED passthrough — only host `appteka.store` AND path
//         starting with `/api/1/` are forwarded (store list page + version
//         switching). Anything else → 403. This is NOT a general proxy.
//   GET /health → { status: 'ok' }
//
// ── ANTI-ABUSE ──
//   • Origin allowlist — hanya origin situs resmi (dan localhost untuk dev)
//     yang boleh memanggil dari browser. Request TANPA header Origin (app
//     native, server-side, curl) tetap diizinkan. Origin lain → 403.
//   • Rate limit per-IP per-route (in-memory, sliding window).
//   • Caching upstream (Cache API, TTL 5 menit) — request yang sama tidak
//     diteruskan ke Appteka, hemat kuota upstream & worker.
//
// ── DEPLOY ──
// Cloudflare dashboard → Workers & Pages → proxy-app → Edit code → paste →
// Deploy. No environment variables or secrets are needed.
// This file is the canonical worker source; js/appteka.js points the site at
// it via WORKER_URL.

const APPTEKA_HOST = 'appteka.store';
const APPTEKA_API_PREFIX = '/api/1/';
const APPTEKA_INFO_PATH = '/api/1/app/info';

// Headers Appteka expects from a browser-ish client.
const APPTEKA_FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Referer': 'https://appteka.store/',
};

// ── Origin allowlist ──
// Situs resmi (root + subdomain store) + localhost untuk pengembangan lokal.
// Request tanpa header Origin (app native, server-side) tidak dicek — selalu
// diizinkan.
const ALLOWED_ORIGINS = new Set([
  'https://zhyllanfyllah.my.id',
  'https://aokazestudio.zhyllanfyllah.my.id',
]);

// Kunci CORS per request: echo Origin yang diizinkan, atau '*' bila tidak
// ada Origin (client non-browser). Vary: Origin penting agar cache browser
// tidak mencampur respons antar-origin.
function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

// localhost / 127.0.0.1 dengan port apa pun → izinkan (development).
function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function json(data, status = 200, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' },
  });
}

// ── Rate limit (in-memory, sliding window) ──
// Per-IP per-route, per-isolate — cukup untuk menahan penyalahgunaan ringan.
const RATE_LIMIT = {
  appInfo: { max: 60, windowMs: 60_000 },   // update check app + halaman detail
  endpoint: { max: 30, windowMs: 60_000 },  // list store + ganti versi
};
const rateHits = new Map();

function isRateLimited(key, max, windowMs) {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateHits.get(key) || []).filter((t) => t > cutoff);

  if (timestamps.length >= max) {
    rateHits.set(key, timestamps);
    return true;
  }

  timestamps.push(now);
  rateHits.set(key, timestamps);
  return false;
}

// ── Upstream fetch + cache ──
// Cache API (per-zone) dengan TTL 5 menit. Hanya respons sukses (200) yang
// di-cache; error tetap diteruskan apa adanya.
const CACHE_TTL_SECONDS = 300;

async function fetchUpstreamCached(target) {
  const cache = caches.default;
  const cacheKey = new Request(target, { method: 'GET' });

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const body = await cached.text();
      return { body, status: cached.status, hit: true };
    }
  } catch (e) {
    // Cache tidak tersedia — lanjutkan tanpa cache.
  }

  const resp = await fetch(target, { headers: APPTEKA_FETCH_HEADERS });
  const body = await resp.text();

  if (resp.status === 200) {
    try {
      await cache.put(cacheKey, new Response(body, {
        status: resp.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `s-maxage=${CACHE_TTL_SECONDS}`,
        },
      }));
    } catch (e) {
      // Gagal menyimpan cache — respons tetap dikirim.
    }
  }

  return { body, status: resp.status, hit: false };
}

function upstreamResponse(body, status, origin) {
  return new Response(body, {
    status,
    headers: {
      ...corsHeaders(origin),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}

// ── GET /app-info?package=... — latest version by package ──
async function handleAppInfo(request, origin) {
  const url = new URL(request.url);
  const pkg = url.searchParams.get('package');
  if (!pkg || !/^[A-Za-z0-9_.-]+$/.test(pkg) || pkg.length > 128) {
    return json({ error: 'Invalid or missing package' }, 400, origin);
  }

  const target =
    `https://${APPTEKA_HOST}${APPTEKA_INFO_PATH}` +
    `?package=${encodeURIComponent(pkg)}&locale=id`;

  const { body, status } = await fetchUpstreamCached(target);
  return upstreamResponse(body, status, origin);
}

// ── GET /endpoint?endpoint=<url> — RESTRICTED passthrough ──
// Only appteka.store `/api/1/*` URLs may be forwarded (store list page,
// version switching). Keeps the site working without an open proxy.
async function handleEndpoint(request, origin) {
  const url = new URL(request.url);
  const raw = url.searchParams.get('endpoint');
  if (!raw) return json({ error: 'Missing endpoint' }, 400, origin);

  let target;
  try {
    target = new URL(raw);
  } catch {
    return json({ error: 'Invalid endpoint' }, 400, origin);
  }

  if (target.hostname !== APPTEKA_HOST || !target.pathname.startsWith(APPTEKA_API_PREFIX)) {
    return json({ error: 'Endpoint not allowed' }, 403, origin);
  }

  const { body, status } = await fetchUpstreamCached(target.toString());
  return upstreamResponse(body, status, origin);
}

// ── Main ──
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method;

    const origin = request.headers.get('Origin');

    // Tolak origin yang tidak diizinkan SEBELUM kerja apa pun — hemat kuota.
    if (origin && !isAllowedOrigin(origin)) {
      return json({ error: 'Origin not allowed' }, 403, origin);
    }

    // CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(origin) });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

    if (path === '/app-info' && method === 'GET') {
      if (isRateLimited(`appinfo:${ip}`, RATE_LIMIT.appInfo.max, RATE_LIMIT.appInfo.windowMs)) {
        return json({ error: 'Too many requests, try again later' }, 429, origin);
      }
      return handleAppInfo(request, origin).catch((e) =>
        json({ error: 'Internal error', detail: e.message }, 500, origin),
      );
    }

    if (path === '/endpoint' && method === 'GET') {
      if (isRateLimited(`endpoint:${ip}`, RATE_LIMIT.endpoint.max, RATE_LIMIT.endpoint.windowMs)) {
        return json({ error: 'Too many requests, try again later' }, 429, origin);
      }
      return handleEndpoint(request, origin).catch((e) =>
        json({ error: 'Internal error', detail: e.message }, 500, origin),
      );
    }

    // Health check
    if ((path === '/' || path === '/health') && method === 'GET') {
      return json({ status: 'ok', service: 'aokaze-appteka-proxy' }, 200, origin);
    }

    return json({ error: 'Not found' }, 404, origin);
  },
};
