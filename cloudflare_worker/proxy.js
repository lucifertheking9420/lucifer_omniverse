/**
 * Token-Locked Stateless $0 Cloudflare Worker HLS & Media Proxy (`lucifer-hls-proxy`)
 * ---------------------------------------------------------------------------------
 * - Requires ?token=... or X-Proxy-Token header matching env.PROXY_TOKEN via
 *   constant-time SHA-256 verification (returns HTTP 403 otherwise).
 * - Supports lightweight ?ping=1 health check with CORS headers for Settings "Test Proxy".
 * - Enforces HTTPS-only public targets with SSRF protection against localhost,
 *   .local/.internal/metadata hosts, and private/loopback/link-local/reserved IPv4 & IPv6.
 * - Forwards Referer and Origin headers (from ?referer=&origin= or X-Proxy-Referer/Origin,
 *   defaulting safely to the target origin) to upstream CDNs.
 * - Streams .ts / .m4s / .mp4 / .vtt responses directly with zero buffering overhead
 *   and full CORS + OPTIONS preflight support.
 * - Rewrites relative & absolute segment, variant playlist, #EXT-X-KEY, and #EXT-X-MAP
 *   URIs inside .m3u8 playlists back through this Worker preserving token, referer, and origin.
 * - Caches raw .m3u8 playlists (60s) and media responses (300s) in Cloudflare caches.default
 *   keyed by normalized target URL + Range (never including token), re-rewriting cached
 *   playlists with the caller's current token/origin on every cache HIT.
 */

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin, X-Proxy-Token, X-Proxy-Referer, X-Proxy-Origin',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Type, Accept-Ranges, X-Omniverse-Cache',
  'Access-Control-Max-Age': '86400',
};

const M3U8_CACHE_TTL_SECONDS = 60;
const MEDIA_CACHE_TTL_SECONDS = 300;
const CACHE_KEY_ORIGIN = 'https://cache.lucifer-hls-proxy.local/';
const INTERNAL_KIND_HEADER = 'X-Omniverse-Kind';
const INTERNAL_FINAL_URL_HEADER = 'X-Omniverse-Final-Url';
const INTERNAL_STATUS_HEADER = 'X-Omniverse-Status';
const CACHE_STATUS_HEADER = 'X-Omniverse-Cache';

const URI_ATTR_RE = /URI="([^"]+)"/gi;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function textResponse(message, status = 400) {
  return new Response(message, {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Constant-time string comparison using SHA-256 digests so length & content
 * differences do not leak timing side channels.
 */
export async function constantTimeEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;

  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);

  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0 && provided.length === expected.length;
}

/**
 * Verifies a short-lived HMAC-SHA256 signed proxy token (`oms_p1.<expMs>.<hexSig>`)
 * issued by Apps Script after Google Sign-In so raw PROXY_TOKEN never leaves the server.
 */
export async function verifySignedProxyToken(provided, expectedSecret, nowMs = Date.now()) {
  if (typeof provided !== 'string' || typeof expectedSecret !== 'string') return false;
  if (!provided.startsWith('oms_p1.') || !expectedSecret) return false;
  const parts = provided.split('.');
  if (parts.length !== 3) return false;
  const expMs = Number(parts[1]);
  const providedSig = String(parts[2] || '').toLowerCase();
  if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
  if (!/^[0-9a-f]{64}$/.test(providedSig)) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(expectedSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(`oms_p1.${parts[1]}`));
  const expectedSig = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return constantTimeEqual(providedSig, expectedSig);
}

function parseIPv4Octets(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isDisallowedIPv4(octets) {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

function isDisallowedIPv6(rawHost) {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!host.includes(':')) return false;
  if (host === '::' || host === '::1') return true;

  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (host.startsWith('::ffff:')) {
    const tail = host.slice(7);
    const v4 = parseIPv4Octets(tail);
    if (v4) return isDisallowedIPv4(v4);
    const hexPair = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexPair) {
      const hi = parseInt(hexPair[1], 16);
      const lo = parseInt(hexPair[2], 16);
      return isDisallowedIPv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
    }
  }

  const firstSegment = host.split(':')[0] || '0';
  const firstVal = parseInt(firstSegment, 16);
  if (!Number.isNaN(firstVal)) {
    // fc00::/7 Unique Local Addresses
    if ((firstVal & 0xfe00) === 0xfc00) return true;
    // fe80::/10 Link-Local
    if ((firstVal & 0xffc0) === 0xfe80) return true;
    // ff00::/8 Multicast
    if ((firstVal & 0xff00) === 0xff00) return true;
  }
  return false;
}

/**
 * Validates that rawUrl is a public HTTPS URL (SSRF guard).
 * Returns normalized URL string or throws an Error with statusCode = 422.
 */
export function validatePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    const err = new Error('Missing target url parameter.');
    err.statusCode = 400;
    throw err;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    const err = new Error('Invalid target URL.');
    err.statusCode = 422;
    throw err;
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    const err = new Error('Proxy only accepts HTTPS URLs.');
    err.statusCode = 422;
    throw err;
  }

  if (parsed.username || parsed.password) {
    const err = new Error('Credentials in target URL are not permitted.');
    err.statusCode = 422;
    throw err;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    const err = new Error('Proxy refuses local or internal hostnames.');
    err.statusCode = 422;
    throw err;
  }

  const ipv4 = parseIPv4Octets(host);
  if (ipv4 && isDisallowedIPv4(ipv4)) {
    const err = new Error('Proxy refuses private, loopback, or reserved IPv4 addresses.');
    err.statusCode = 422;
    throw err;
  }

  if (host.includes(':') && isDisallowedIPv6(host)) {
    const err = new Error('Proxy refuses private, loopback, or reserved IPv6 addresses.');
    err.statusCode = 422;
    throw err;
  }

  // Single-label hosts without dots (e.g. https://redis/) are internal
  if (!host.includes('.') && !host.includes(':')) {
    const err = new Error('Proxy refuses non-public single-label hostnames.');
    err.statusCode = 422;
    throw err;
  }

  return parsed.toString();
}

/**
 * Builds a proxied Worker URL preserving token, referer, and origin.
 */
export function buildProxiedUrl(workerBaseUrl, targetUrl, { token, referer, origin }) {
  const u = new URL(workerBaseUrl);
  u.search = '';
  u.searchParams.set('url', targetUrl);
  if (referer) u.searchParams.set('referer', referer);
  if (origin) u.searchParams.set('origin', origin);
  if (token) u.searchParams.set('token', token);
  return u.toString();
}

/**
 * Rewrites relative and absolute segment/sub-playlist/key/map URIs inside an .m3u8
 * playlist to route back through the same Worker URL with token, referer, and origin.
 */
export function rewriteM3u8(playlistText, upstreamBaseUrl, workerBaseUrl, { token, referer, origin }) {
  const wrapTarget = (rawRef) => {
    const trimmed = String(rawRef || '').trim();
    if (!trimmed) return trimmed;
    let absUrl;
    try {
      absUrl = new URL(trimmed, upstreamBaseUrl).toString();
    } catch {
      return trimmed;
    }
    if (!absUrl.startsWith('https://')) {
      return trimmed;
    }
    return buildProxiedUrl(workerBaseUrl, absUrl, { token, referer, origin });
  };

  const lines = String(playlistText || '').split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const stripped = line.trim();
    if (!stripped) return line;
    if (stripped.startsWith('#')) {
      return line.replace(URI_ATTR_RE, (_, uriVal) => `URI="${wrapTarget(uriVal)}"`);
    }
    return wrapTarget(stripped);
  });

  return rewritten.join('\n');
}

function isM3u8Response(contentType, targetUrl) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('mpegurl')) return true;
  try {
    const p = new URL(targetUrl).pathname.toLowerCase();
    return p.endsWith('.m3u8') || p.endsWith('.m3u');
  } catch {
    return false;
  }
}

function resolveMediaContentType(upstreamCt, targetUrl) {
  const lowerCt = String(upstreamCt || '').toLowerCase();
  let path = '';
  try {
    path = new URL(targetUrl).pathname.toLowerCase();
  } catch {
    path = '';
  }
  if (path.endsWith('.vtt')) return 'text/vtt; charset=utf-8';
  if (!lowerCt || lowerCt === 'application/octet-stream') {
    if (path.endsWith('.ts')) return 'video/mp2t';
    if (path.endsWith('.m4s')) return 'video/iso.segment';
    if (path.endsWith('.mp4')) return 'video/mp4';
    if (path.endsWith('.m4a')) return 'audio/mp4';
    if (path.endsWith('.aac')) return 'audio/aac';
  }
  return upstreamCt || 'application/octet-stream';
}

/**
 * Builds a deterministic Cache API key strictly from normalized target URL + Range.
 * Never includes proxy token, referer, or origin so credentials never enter the cache.
 */
export function buildCacheKey(targetUrl, rangeHeader = '') {
  const normalizedUrl = new URL(targetUrl).toString();
  const normalizedRange = String(rangeHeader || '').trim().toLowerCase();
  const keyUrl = new URL(CACHE_KEY_ORIGIN);
  keyUrl.searchParams.set('url', normalizedUrl);
  if (normalizedRange) {
    keyUrl.searchParams.set('range', normalizedRange);
  }
  return new Request(keyUrl.toString(), { method: 'GET' });
}

function getDefaultCache() {
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) {
      return caches.default;
    }
  } catch {
    // Cache API unavailable (e.g. non-Workers Node runtime)
  }
  return null;
}

function scheduleCachePut(cache, cacheKey, response, ctx) {
  if (!cache || !cacheKey || !response) return;
  const putPromise = Promise.resolve()
    .then(() => cache.put(cacheKey, response))
    .catch(() => {
      // Cache write failure must never break playback
    });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(putPromise);
  }
}

export async function handleRequest(
  request,
  env = {},
  fetchImpl = fetch,
  ctx = null,
  cacheOverride = undefined
) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return textResponse('Method Not Allowed', 405);
  }

  const reqUrl = new URL(request.url);
  const expectedToken = typeof env.PROXY_TOKEN === 'string' ? env.PROXY_TOKEN.trim() : '';
  const providedToken = (
    reqUrl.searchParams.get('token') ||
    request.headers.get('X-Proxy-Token') ||
    ''
  ).trim();

  if (!expectedToken) {
    return textResponse('Forbidden: PROXY_TOKEN secret is not configured on Worker.', 403);
  }

  const tokenOk =
    (await constantTimeEqual(providedToken, expectedToken)) ||
    (await verifySignedProxyToken(providedToken, expectedToken));
  if (!tokenOk) {
    return textResponse('Forbidden: Invalid or missing proxy token.', 403);
  }

  // Lightweight ping endpoint for Apps Script "Test Proxy" verification
  if (reqUrl.searchParams.get('ping') === '1' && !reqUrl.searchParams.get('url')) {
    return jsonResponse({ ok: true, service: 'lucifer-hls-proxy' }, 200);
  }

  let targetUrl;
  try {
    targetUrl = validatePublicHttpsUrl(reqUrl.searchParams.get('url') || '');
  } catch (err) {
    return textResponse(err.message || 'Invalid target URL.', err.statusCode || 422);
  }

  const rawReferer = reqUrl.searchParams.get('referer') || request.headers.get('X-Proxy-Referer');
  const rawOrigin = reqUrl.searchParams.get('origin') || request.headers.get('X-Proxy-Origin');
  let safeReferer = '';
  let safeOrigin = '';

  try {
    if (rawReferer && rawReferer.trim()) {
      safeReferer = validatePublicHttpsUrl(rawReferer.trim());
    }
    if (rawOrigin && rawOrigin.trim()) {
      const validatedOriginUrl = validatePublicHttpsUrl(rawOrigin.trim());
      safeOrigin = new URL(validatedOriginUrl).origin;
    } else if (safeReferer) {
      safeOrigin = new URL(safeReferer).origin;
    } else {
      // Safe default: target CDN's own origin (never leak Apps Script/browser Referer)
      safeOrigin = new URL(targetUrl).origin;
      safeReferer = `${safeOrigin}/`;
    }
    if (safeOrigin && !safeReferer) {
      safeReferer = `${safeOrigin}/`;
    }
  } catch (err) {
    return textResponse(err.message || 'Invalid referer or origin URL.', err.statusCode || 422);
  }

  const clientRange = request.headers.get('Range') || '';
  const workerBaseUrl = `${reqUrl.origin}${reqUrl.pathname}`;
  const isHead = request.method === 'HEAD';
  const cache = cacheOverride !== undefined ? cacheOverride : getDefaultCache();
  const cacheKey = cache ? buildCacheKey(targetUrl, clientRange) : null;

  if (cache && cacheKey) {
    let cachedResp = null;
    try {
      cachedResp = await cache.match(cacheKey);
    } catch {
      cachedResp = null;
    }
    if (cachedResp) {
      const kind = (cachedResp.headers.get(INTERNAL_KIND_HEADER) || '').toLowerCase();
      if (kind === 'm3u8') {
        const cachedFinalUrl = cachedResp.headers.get(INTERNAL_FINAL_URL_HEADER) || targetUrl;
        let finalUrlSafe = targetUrl;
        try {
          finalUrlSafe = validatePublicHttpsUrl(cachedFinalUrl);
        } catch {
          finalUrlSafe = targetUrl;
        }
        const rawPlaylist = await cachedResp.text();
        const rewritten = rewriteM3u8(rawPlaylist, finalUrlSafe, workerBaseUrl, {
          token: providedToken,
          referer: safeReferer,
          origin: safeOrigin,
        });
        return new Response(isHead ? null : rewritten, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': `public, max-age=${M3U8_CACHE_TTL_SECONDS}`,
            [CACHE_STATUS_HEADER]: 'HIT',
          },
        });
      }

      const rawStatus = Number(cachedResp.headers.get(INTERNAL_STATUS_HEADER) || cachedResp.status || 200);
      const outStatus = rawStatus === 206 ? 206 : cachedResp.status;
      const hitHeaders = new Headers(cachedResp.headers);
      hitHeaders.delete(INTERNAL_KIND_HEADER);
      hitHeaders.delete(INTERNAL_FINAL_URL_HEADER);
      hitHeaders.delete(INTERNAL_STATUS_HEADER);
      for (const [k, v] of Object.entries(CORS_HEADERS)) {
        hitHeaders.set(k, v);
      }
      hitHeaders.set('Cache-Control', `public, max-age=${MEDIA_CACHE_TTL_SECONDS}`);
      hitHeaders.set(CACHE_STATUS_HEADER, 'HIT');
      return new Response(isHead ? null : cachedResp.body, {
        status: outStatus,
        headers: hitHeaders,
      });
    }
  }

  const upstreamHeaders = new Headers({
    'User-Agent': USER_AGENT,
    Accept: '*/*',
  });
  if (safeReferer) upstreamHeaders.set('Referer', safeReferer);
  if (safeOrigin) upstreamHeaders.set('Origin', safeOrigin);
  if (clientRange) upstreamHeaders.set('Range', clientRange);

  let upstreamResp;
  try {
    upstreamResp = await fetchImpl(targetUrl, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'follow',
    });
  } catch (err) {
    return textResponse(`Upstream fetch failed: ${err && err.message ? err.message : 'network error'}`, 502);
  }

  // Guard post-redirect URL against SSRF too
  const finalUrl = upstreamResp.url || targetUrl;
  try {
    validatePublicHttpsUrl(finalUrl);
  } catch (err) {
    return textResponse(err.message || 'Blocked redirect target.', err.statusCode || 422);
  }

  if (upstreamResp.status >= 400) {
    return textResponse(`Upstream media returned HTTP ${upstreamResp.status}.`, upstreamResp.status === 404 ? 404 : 502);
  }

  const upstreamCt = upstreamResp.headers.get('content-type') || 'application/octet-stream';

  if (isM3u8Response(upstreamCt, finalUrl)) {
    const playlistText = await upstreamResp.text();

    // Cache the raw upstream playlist (never token-rewritten output) on GET 200 responses
    if (cache && cacheKey && !isHead && upstreamResp.status === 200) {
      const cacheHeaders = new Headers({
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': `public, max-age=${M3U8_CACHE_TTL_SECONDS}`,
        [INTERNAL_KIND_HEADER]: 'm3u8',
        [INTERNAL_FINAL_URL_HEADER]: finalUrl,
      });
      scheduleCachePut(cache, cacheKey, new Response(playlistText, { status: 200, headers: cacheHeaders }), ctx);
    }

    const rewritten = rewriteM3u8(playlistText, finalUrl, workerBaseUrl, {
      token: providedToken,
      referer: safeReferer,
      origin: safeOrigin,
    });
    return new Response(isHead ? null : rewritten, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': `public, max-age=${M3U8_CACHE_TTL_SECONDS}`,
        [CACHE_STATUS_HEADER]: cache ? 'MISS' : 'BYPASS',
      },
    });
  }

  // Zero-buffering direct stream pass-through for .ts / .m4s / .mp4 / .vtt / keys
  const resolvedCt = resolveMediaContentType(upstreamCt, finalUrl);
  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set('Content-Type', resolvedCt);

  for (const h of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const val = upstreamResp.headers.get(h);
    if (val) outHeaders.set(h, val);
  }
  // iOS Safari native HLS requires Accept-Ranges: bytes for #EXT-X-BYTERANGE / #EXT-X-MAP segments
  if (!outHeaders.has('Accept-Ranges') && (upstreamResp.status === 200 || upstreamResp.status === 206)) {
    outHeaders.set('Accept-Ranges', 'bytes');
  }
  outHeaders.set('Cache-Control', `public, max-age=${MEDIA_CACHE_TTL_SECONDS}`);

  const cacheableStatus = upstreamResp.status === 200 || upstreamResp.status === 206;
  if (cache && cacheKey && !isHead && cacheableStatus && upstreamResp.body) {
    const [clientBody, cacheBody] = upstreamResp.body.tee();
    const cacheHeaders = new Headers(outHeaders);
    cacheHeaders.set(INTERNAL_KIND_HEADER, 'media');
    cacheHeaders.set(INTERNAL_STATUS_HEADER, String(upstreamResp.status));
    // Cloudflare caches.default rejects status 206 on put(); store as 200 and restore via X-Omniverse-Status
    scheduleCachePut(cache, cacheKey, new Response(cacheBody, { status: 200, headers: cacheHeaders }), ctx);
    outHeaders.set(CACHE_STATUS_HEADER, 'MISS');
    return new Response(clientBody, {
      status: upstreamResp.status,
      headers: outHeaders,
    });
  }

  outHeaders.set(CACHE_STATUS_HEADER, cache ? 'MISS' : 'BYPASS');
  return new Response(isHead ? null : upstreamResp.body, {
    status: upstreamResp.status,
    headers: outHeaders,
  });
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, fetch, ctx);
  },
};
