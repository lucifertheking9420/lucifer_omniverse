import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCacheKey,
  constantTimeEqual,
  handleRequest,
  rewriteM3u8,
  validatePublicHttpsUrl,
  verifySignedProxyToken,
} from '../cloudflare_worker/proxy.js';

const SECRET_TOKEN = 'super-secret-omniverse-token-12345';
const WORKER_BASE = 'https://omniverse-hls-proxy.test.workers.dev/';

test('constantTimeEqual compares tokens accurately', async () => {
  assert.equal(await constantTimeEqual(SECRET_TOKEN, SECRET_TOKEN), true);
  assert.equal(await constantTimeEqual(SECRET_TOKEN, 'super-secret-omniverse-token-12346'), false);
  assert.equal(await constantTimeEqual(SECRET_TOKEN, 'short'), false);
  assert.equal(await constantTimeEqual('', SECRET_TOKEN), false);
});

test('proxy rejects missing, invalid, or unconfigured tokens with 403', async () => {
  const target = 'https://cdn.megaplay.example/sub/master.m3u8';

  const resMissing = await handleRequest(
    new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}`),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(resMissing.status, 403);

  const resWrong = await handleRequest(
    new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}&token=wrong-token`),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(resWrong.status, 403);

  const resNoSecret = await handleRequest(
    new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}&token=${SECRET_TOKEN}`),
    {}
  );
  assert.equal(resNoSecret.status, 403);
});

test('proxy handles OPTIONS preflight and authenticated ping', async () => {
  const optRes = await handleRequest(new Request(WORKER_BASE, { method: 'OPTIONS' }), {
    PROXY_TOKEN: SECRET_TOKEN,
  });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

  const pingRes = await handleRequest(
    new Request(`${WORKER_BASE}?ping=1&token=${encodeURIComponent(SECRET_TOKEN)}`),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(pingRes.status, 200);
  const pingJson = await pingRes.json();
  assert.equal(pingJson.ok, true);

  const headerAuthRes = await handleRequest(
    new Request(`${WORKER_BASE}?ping=1`, {
      headers: { 'X-Proxy-Token': SECRET_TOKEN },
    }),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(headerAuthRes.status, 200);
  assert.equal((await headerAuthRes.json()).ok, true);
});

test('SSRF guard blocks non-HTTPS, localhost, private IPs, and metadata endpoints', async () => {
  const blockedTargets = [
    'http://cdn.example.com/video.m3u8',
    'https://localhost/secret.m3u8',
    'https://sub.localhost/secret.m3u8',
    'https://127.0.0.1/secret.m3u8',
    'https://10.0.0.5/internal.m3u8',
    'https://172.16.5.1/internal.m3u8',
    'https://192.168.1.10/router.m3u8',
    'https://169.254.169.254/latest/meta-data/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://[::1]/secret.m3u8',
    'https://[fc00::1]/secret.m3u8',
    'https://[::ffff:127.0.0.1]/secret.m3u8',
    'https://internal-service/stream.m3u8',
  ];

  for (const bad of blockedTargets) {
    assert.throws(() => validatePublicHttpsUrl(bad), `Expected SSRF block for ${bad}`);
    const resp = await handleRequest(
      new Request(`${WORKER_BASE}?url=${encodeURIComponent(bad)}&token=${encodeURIComponent(SECRET_TOKEN)}`),
      { PROXY_TOKEN: SECRET_TOKEN }
    );
    assert.equal(resp.status, 422, `Expected 422 for ${bad}`);
  }
});

test('rewriteM3u8 rewrites relative, absolute, KEY, and MAP URIs preserving token, referer, and origin', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="subs/eng.m3u8"',
    '#EXT-X-KEY:METHOD=AES-128,URI="/keys/enc.key"',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-STREAM-INF:BANDWIDTH=1970736',
    'index-f1-v1-a1.m3u8',
    'https://cdn2.example.com/alt/720p.m3u8?exp=999',
  ].join('\n');

  const out = rewriteM3u8(
    master,
    'https://cdn.megaplay.example/sub/master.m3u8',
    'https://omniverse-hls-proxy.test.workers.dev/',
    {
      token: SECRET_TOKEN,
      referer: 'https://megaplay.buzz/',
      origin: 'https://megaplay.buzz',
    }
  );

  const lines = out.split('\n');
  assert.ok(lines[1].includes('URI="https://omniverse-hls-proxy.test.workers.dev/?'));
  assert.ok(lines[1].includes(encodeURIComponent('https://cdn.megaplay.example/sub/subs/eng.m3u8')));
  assert.ok(lines[2].includes(encodeURIComponent('https://cdn.megaplay.example/keys/enc.key')));
  assert.ok(lines[3].includes(encodeURIComponent('https://cdn.megaplay.example/sub/init.mp4')));
  assert.ok(lines[5].startsWith('https://omniverse-hls-proxy.test.workers.dev/?'));
  assert.ok(lines[5].includes(`url=${encodeURIComponent('https://cdn.megaplay.example/sub/index-f1-v1-a1.m3u8')}`));
  assert.ok(lines[5].includes(`referer=${encodeURIComponent('https://megaplay.buzz/')}`));
  assert.ok(lines[5].includes(`origin=${encodeURIComponent('https://megaplay.buzz')}`));
  assert.ok(lines[5].includes(`token=${encodeURIComponent(SECRET_TOKEN)}`));
  assert.ok(lines[6].includes(encodeURIComponent('https://cdn2.example.com/alt/720p.m3u8?exp=999')));
});

test('proxy forwards Referer/Origin headers, rewrites m3u8, and streams vtt/ts responses', async () => {
  const captured = [];
  const fakeFetch = async (url, init) => {
    captured.push({ url, headers: Object.fromEntries(init.headers.entries()) });
    if (url.endsWith('.m3u8')) {
      return new Response('#EXTM3U\nseg-001.ts\n', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      });
    }
    return new Response('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello\n', {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '41' },
    });
  };

  const m3u8Url = `${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/sub/master.m3u8')}&referer=${encodeURIComponent('https://megaplay.buzz/')}&origin=${encodeURIComponent('https://megaplay.buzz')}&token=${encodeURIComponent(SECRET_TOKEN)}`;
  const m3u8Resp = await handleRequest(new Request(m3u8Url), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch);
  assert.equal(m3u8Resp.status, 200);
  assert.equal(m3u8Resp.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(captured[0].headers.referer, 'https://megaplay.buzz/');
  assert.equal(captured[0].headers.origin, 'https://megaplay.buzz');
  const m3u8Body = await m3u8Resp.text();
  assert.ok(m3u8Body.includes(encodeURIComponent('https://cdn.megaplay.example/sub/seg-001.ts')));
  assert.ok(m3u8Body.includes(`token=${encodeURIComponent(SECRET_TOKEN)}`));

  const vttUrl = `${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/sub/eng.vtt')}&referer=${encodeURIComponent('https://megaplay.buzz/')}&token=${encodeURIComponent(SECRET_TOKEN)}`;
  const vttResp = await handleRequest(new Request(vttUrl), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch);
  assert.equal(vttResp.status, 200);
  assert.equal(vttResp.headers.get('Content-Type'), 'text/vtt; charset=utf-8');
  assert.equal(vttResp.headers.get('Access-Control-Allow-Origin'), '*');
  assert.ok((await vttResp.text()).startsWith('WEBVTT'));

  // Default origin/referer fallback when neither referer nor origin param is passed
  const tsUrl = `${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/sub/seg-002.ts')}&token=${encodeURIComponent(SECRET_TOKEN)}`;
  const tsResp = await handleRequest(new Request(tsUrl), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch);
  assert.equal(tsResp.status, 200);
  assert.equal(tsResp.headers.get('Content-Type'), 'video/mp2t');
  assert.equal(tsResp.headers.get('Accept-Ranges'), 'bytes', 'iOS Safari HLS requires Accept-Ranges: bytes');
  assert.equal(captured[2].headers.origin, 'https://cdn.megaplay.example');
  assert.equal(captured[2].headers.referer, 'https://cdn.megaplay.example/');

  // #EXT-X-MEDIA subtitle track URI rewriting for iOS native HLS
  const withSub = '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="subs/en.m3u8"\n';
  const rwSub = rewriteM3u8(withSub, 'https://cdn.megaplay.example/master.m3u8', WORKER_BASE, {
    token: 'oms_p1.9999999999999.abc',
    referer: 'https://megaplay.buzz/',
    origin: 'https://megaplay.buzz',
  });
  assert.ok(rwSub.includes(`${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/subs/en.m3u8')}`));
  assert.ok(rwSub.includes('token=oms_p1.9999999999999.abc'));
});

function createFakeCache() {
  const store = new Map();
  const pending = [];
  const ctx = {
    waitUntil(promise) {
      pending.push(promise);
    },
    async flush() {
      await Promise.all(pending.splice(0));
    },
  };
  const cache = {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const entry = store.get(key);
      if (!entry) return undefined;
      return new Response(entry.body.slice(0), {
        status: entry.status,
        headers: new Headers(entry.headers),
      });
    },
    async put(req, resp) {
      const key = typeof req === 'string' ? req : req.url;
      const buf = new Uint8Array(await resp.arrayBuffer());
      store.set(key, {
        status: resp.status,
        headers: [...resp.headers.entries()],
        body: buf,
      });
    },
  };
  return { cache, ctx };
}

test('proxy accepts valid short-lived HMAC-signed tokens and rejects expired/tampered ones', async () => {
  const expValid = Date.now() + 60_000;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(SECRET_TOKEN),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sign = async (exp) => {
    const buf = await crypto.subtle.sign('HMAC', key, enc.encode(`oms_p1.${exp}`));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  };

  const validTok = `oms_p1.${expValid}.${await sign(expValid)}`;
  const expPast = Date.now() - 60_000;
  const expiredTok = `oms_p1.${expPast}.${await sign(expPast)}`;
  const tamperedTok = `${validTok.slice(0, -1)}${validTok.endsWith('0') ? '1' : '0'}`;

  assert.equal(await verifySignedProxyToken(validTok, SECRET_TOKEN), true);
  assert.equal(await verifySignedProxyToken(expiredTok, SECRET_TOKEN), false);
  assert.equal(await verifySignedProxyToken(tamperedTok, SECRET_TOKEN), false);

  const okResp = await handleRequest(
    new Request(`${WORKER_BASE}?ping=1&token=${encodeURIComponent(validTok)}`),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(okResp.status, 200);

  const expResp = await handleRequest(
    new Request(`${WORKER_BASE}?ping=1&token=${encodeURIComponent(expiredTok)}`),
    { PROXY_TOKEN: SECRET_TOKEN }
  );
  assert.equal(expResp.status, 403);
});

test('buildCacheKey normalizes target URL + Range and never includes token/referer/origin', () => {
  const k1 = buildCacheKey('https://cdn.megaplay.example:443/sub/seg-1.ts', 'Bytes=0-1023');
  const k2 = buildCacheKey('https://cdn.megaplay.example/sub/seg-1.ts', 'bytes=0-1023');
  const k3 = buildCacheKey('https://cdn.megaplay.example/sub/seg-1.ts', 'bytes=1024-2047');

  assert.equal(k1.method, 'GET');
  assert.equal(k1.url, k2.url);
  assert.notEqual(k1.url, k3.url);
  assert.ok(!k1.url.includes('token'));
  assert.ok(!k1.url.includes('referer'));
  assert.ok(!k1.url.includes('origin'));
  assert.ok(k1.url.includes('range=bytes%3D0-1023'));
});

test('caches.default stores raw .m3u8 without token and re-rewrites on HIT with current token', async () => {
  const { cache, ctx } = createFakeCache();
  let upstreamCalls = 0;
  const fakeFetch = async () => {
    upstreamCalls += 1;
    return new Response('#EXTM3U\nseg-001.ts\n', {
      status: 200,
      headers: { 'content-type': 'application/vnd.apple.mpegurl' },
    });
  };

  const target = 'https://cdn.megaplay.example/sub/master.m3u8';
  const req1 = new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}&token=${encodeURIComponent(SECRET_TOKEN)}`);
  const res1 = await handleRequest(req1, { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch, ctx, cache);
  await ctx.flush();

  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('X-Omniverse-Cache'), 'MISS');
  assert.equal(upstreamCalls, 1);
  assert.ok((await res1.text()).includes(`token=${encodeURIComponent(SECRET_TOKEN)}`));

  // Verify raw cached entry does NOT contain the proxy token in key or body
  assert.equal(cache.store.size, 1);
  const [[cachedKey, cachedEntry]] = [...cache.store.entries()];
  assert.ok(!cachedKey.includes(SECRET_TOKEN));
  assert.ok(!new TextDecoder().decode(cachedEntry.body).includes(SECRET_TOKEN));

  // Unauthenticated request MUST still be rejected with 403 even with cached entry
  const unauthRes = await handleRequest(
    new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}&token=wrong`),
    { PROXY_TOKEN: SECRET_TOKEN },
    fakeFetch,
    ctx,
    cache
  );
  assert.equal(unauthRes.status, 403);
  assert.equal(upstreamCalls, 1);

  // Rotated token hits cache and re-rewrites URIs with the new token
  const rotatedToken = 'rotated-secret-token-67890';
  const res2 = await handleRequest(
    new Request(`${WORKER_BASE}?url=${encodeURIComponent(target)}&token=${encodeURIComponent(rotatedToken)}`),
    { PROXY_TOKEN: rotatedToken },
    fakeFetch,
    ctx,
    cache
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get('X-Omniverse-Cache'), 'HIT');
  assert.equal(upstreamCalls, 1);
  const body2 = await res2.text();
  assert.ok(body2.includes(`token=${encodeURIComponent(rotatedToken)}`));
  assert.ok(!body2.includes(SECRET_TOKEN));
});

test('caches.default caches media and Range (206) responses cleanly without leaking internal headers', async () => {
  const { cache, ctx } = createFakeCache();
  let upstreamCalls = 0;
  const fakeFetch = async (url, init) => {
    upstreamCalls += 1;
    const range = init.headers.get('Range');
    if (range === 'bytes=0-3') {
      return new Response('ABCD', {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-3/10',
          'content-length': '4',
          'accept-ranges': 'bytes',
        },
      });
    }
    if (url.includes('missing')) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response('FULLDATA01', {
      status: 200,
      headers: {
        'content-type': 'video/mp2t',
        'content-length': '10',
      },
    });
  };

  // Range 206 MISS -> HIT
  const mp4Url = `${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/sub/clip.mp4')}&token=${encodeURIComponent(SECRET_TOKEN)}`;
  const r1 = await handleRequest(
    new Request(mp4Url, { headers: { Range: 'bytes=0-3' } }),
    { PROXY_TOKEN: SECRET_TOKEN },
    fakeFetch,
    ctx,
    cache
  );
  await ctx.flush();
  assert.equal(r1.status, 206);
  assert.equal(r1.headers.get('X-Omniverse-Cache'), 'MISS');
  assert.equal(await r1.text(), 'ABCD');
  assert.equal(r1.headers.get('Content-Range'), 'bytes 0-3/10');
  assert.equal(r1.headers.get('X-Omniverse-Status'), null);

  const r2 = await handleRequest(
    new Request(mp4Url, { headers: { Range: 'bytes=0-3' } }),
    { PROXY_TOKEN: SECRET_TOKEN },
    fakeFetch,
    ctx,
    cache
  );
  assert.equal(r2.status, 206);
  assert.equal(r2.headers.get('X-Omniverse-Cache'), 'HIT');
  assert.equal(await r2.text(), 'ABCD');
  assert.equal(r2.headers.get('Content-Range'), 'bytes 0-3/10');
  assert.equal(r2.headers.get('X-Omniverse-Status'), null);
  assert.equal(r2.headers.get('X-Omniverse-Kind'), null);
  assert.equal(upstreamCalls, 1);

  // Full 200 has separate cache key from Range request
  const rFull = await handleRequest(new Request(mp4Url), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch, ctx, cache);
  await ctx.flush();
  assert.equal(rFull.status, 200);
  assert.equal(rFull.headers.get('X-Omniverse-Cache'), 'MISS');
  assert.equal(await rFull.text(), 'FULLDATA01');
  assert.equal(upstreamCalls, 2);

  // HEAD request hits cached GET entry without overwriting it
  const rHead = await handleRequest(
    new Request(mp4Url, { method: 'HEAD' }),
    { PROXY_TOKEN: SECRET_TOKEN },
    fakeFetch,
    ctx,
    cache
  );
  assert.equal(rHead.status, 200);
  assert.equal(rHead.headers.get('X-Omniverse-Cache'), 'HIT');
  assert.equal(await rHead.text(), '');
  assert.equal(upstreamCalls, 2);

  // 404 responses are never cached
  const missUrl = `${WORKER_BASE}?url=${encodeURIComponent('https://cdn.megaplay.example/sub/missing.ts')}&token=${encodeURIComponent(SECRET_TOKEN)}`;
  const m1 = await handleRequest(new Request(missUrl), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch, ctx, cache);
  await ctx.flush();
  const m2 = await handleRequest(new Request(missUrl), { PROXY_TOKEN: SECRET_TOKEN }, fakeFetch, ctx, cache);
  assert.equal(m1.status, 404);
  assert.equal(m2.status, 404);
  assert.equal(upstreamCalls, 4);
});
