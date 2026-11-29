import test from 'node:test';
import assert from 'node:assert/strict';

import {
  constantTimeEqual,
  handleRequest,
  rewriteM3u8,
  validatePublicHttpsUrl,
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
  assert.equal(captured[2].headers.origin, 'https://cdn.megaplay.example');
  assert.equal(captured[2].headers.referer, 'https://cdn.megaplay.example/');
});
