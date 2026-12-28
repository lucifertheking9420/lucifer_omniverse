import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WWW_DIR = path.join(ROOT, 'mobile', 'www');

function contentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.png')) return 'image/png';
  if (filePath.endsWith('.json')) return 'application/json';
  if (filePath.endsWith('.dat')) return 'application/octet-stream';
  return 'application/octet-stream';
}

test('E2E Offline Chromium: zero duplicate offline modal, original custom player plays real MPEG-TS fixture via Blob+hls.js with readyState>=1 & zero watchResolveEpisode calls', async () => {
  assert.ok(fs.existsSync(path.join(WWW_DIR, 'vendor', 'hls.min.js')), 'Local vendor/hls.min.js must be bundled');
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');
  assert.equal(/<(script|link)[^>]+(src|href)=["']https?:\/\//i.test(html), false, 'mobile/www/index.html must have zero external <script>/<link> tags');
  assert.equal(html.includes('id="omni-offline-player"'), false, 'Duplicate standalone #omni-offline-player modal must be removed');
  assert.equal(html.includes('Offline · Ep '), false, 'Duplicate "Offline · Ep" header must be removed');

  // Generate a real minimal valid 1s H.264 + AAC MPEG-TS segment (s0000.dat)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-hls-fix-'));
  const tsPath = path.join(tmpDir, 's0000.dat');
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x112233:s=160x90:r=15:d=1',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-shortest',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k',
    '-f', 'mpegts',
    tsPath,
  ]);
  const tsBytes = fs.readFileSync(tsPath);
  const tsB64 = tsBytes.toString('base64');
  assert.equal(tsBytes[0], 0x47, 'Generated MPEG-TS fixture must start with 0x47 sync byte');

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/__local_data__/s0000.dat') {
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': tsBytes.length });
      res.end(tsBytes);
      return;
    }
    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const full = path.join(WWW_DIR, rel);
    if (!full.startsWith(WWW_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType(full) });
    fs.createReadStream(full).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-offline-e2e-'));
  const chrome = spawn('/usr/bin/google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    'about:blank',
  ]);

  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome WS')), 10000);
      const onData = (chunk) => {
        out += chunk.toString();
        const m = out.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      chrome.stderr.on('data', onData);
      chrome.stdout.on('data', onData);
    });

    ws = new WebSocket(wsUrl);
    await new Promise((r) => ws.addEventListener('open', r));

    let seq = 0;
    const pending = new Map();
    const cdp = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const pageErrors = [];
    const blockedExternal = [];
    let sessionId = '';

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      } else if (msg.method === 'Fetch.requestPaused' && sessionId) {
        const reqUrl = String(msg.params?.request?.url || '');
        const isLocal = reqUrl.startsWith(`http://127.0.0.1:${port}`) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:');
        if (isLocal) {
          void cdp('Fetch.continueRequest', { requestId: msg.params.requestId }, sessionId).catch(() => {});
        } else {
          blockedExternal.push(reqUrl);
          void cdp('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }, sessionId).catch(() => {});
        }
      }
    });

    const created = await cdp('Target.createTarget', { url: 'about:blank' });
    const attached = await cdp('Target.attachToTarget', { targetId: created.targetId, flatten: true });
    sessionId = attached.sessionId;

    await cdp('Page.enable', {}, sessionId);
    await cdp('Runtime.enable', {}, sessionId);
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);

    const seedScript = `(() => {
      try {
        Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
      } catch {}
      window.__WATCH_RESOLVE_CALLS__ = 0;
      const origFetch = window.fetch;
      window.fetch = function(url, opts) {
        const s = String(url || '');
        if (s.includes('watchResolveEpisode') || s.includes('script.google.com')) {
          if (s.includes('watchResolveEpisode') || (opts && String(opts.body || '').includes('watchResolveEpisode'))) {
            window.__WATCH_RESOLVE_CALLS__ += 1;
          }
          return Promise.reject(new Error('Failed to fetch'));
        }
        return origFetch ? origFetch.apply(this, arguments) : Promise.reject(new Error('offline'));
      };
      const boot = {
        ok: true,
        domain: 'anime',
        fetched_at: new Date().toISOString(),
        user: { gmail: 'offline@test.local', name: 'Offline Tester', role: 'user' },
        kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 76, hours_watched: 30.4, active_series: 1, average_rating: 9.0 },
        capacity: { used_slots: 1, total_slots: 69, reserved_remaining: 17 },
        records: [{
          row_number: 12,
          name: 'Dr. Stone',
          status: 'Ongoing',
          episode_watching_now: 76,
          episodes_in_season: 81,
          progress_percent: 94,
          rating: 9.0,
          genre: 'Sci-Fi, Adventure',
          cover_url: '',
        }],
      };
      const dlIdx = {
        'dr_stone:ep77:sub': {
          id: 'dl_dr_stone_ep77_sub',
          title: 'Dr. Stone',
          slug: 'dr_stone',
          episode: 77,
          audioMode: 'sub',
          rowNumber: 12,
          folderPath: 'OfflineAnime/dr_stone/Ep-77',
          storage: 'fs_data',
          format: 'hls_dat',
          playlistFile: 'm.dat',
          obfuscated: false,
          status: 'completed',
          percent: 100,
          completedAt: new Date().toISOString(),
        },
      };
      if (!localStorage.getItem('omniverse_bootstrap_cache_v1')) {
        localStorage.setItem('omniverse_bootstrap_cache_v1', JSON.stringify({ savedAt: Date.now() - 10 * 86400000, data: boot }));
        localStorage.setItem('omniverse_downloads_index_v1', JSON.stringify(dlIdx));
        localStorage.setItem('lucifer_mobile_session_token', 'offline_seeded_tok');
        localStorage.setItem('omni_swr_v2:s2:anon:ui_state', JSON.stringify({
          savedAt: Date.now(), ttlMs: 999999999,
          data: { domain: 'anime', tab: 'watchlist', watchlistFilter: 'All', updatedAt: Date.now() },
        }));
      }
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        convertFileSrc: (u) => u,
        Plugins: {
          Filesystem: {
            readFile: ({ path }) => {
              if (path.endsWith('m.dat')) {
                return Promise.resolve({ data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-TARGETDURATION:2\\n#EXTINF:1.0,\\ns0000.dat\\n#EXT-X-ENDLIST' });
              }
              if (path.endsWith('s0000.dat')) {
                return Promise.resolve({ data: ${JSON.stringify(tsB64)} });
              }
              return Promise.reject(new Error('not found'));
            },
            getUri: ({ path }) => path.endsWith('s0000.dat')
              ? Promise.resolve({ uri: 'http://127.0.0.1:${port}/__local_data__/s0000.dat' })
              : Promise.resolve({ uri: '' }),
            writeFile: () => Promise.resolve({ uri: 'file:///ok' }),
            readdir: () => Promise.resolve({ files: [] }),
          },
          SplashScreen: { hide: () => Promise.resolve() },
        },
      };
    })();`;
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: seedScript }, sessionId);

    const t0 = Date.now();
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` }, sessionId);

    let stateSnap = null;
    while (Date.now() - t0 < 2000) {
      const ev = await cdp('Runtime.evaluate', {
        expression: `JSON.stringify({
          hasHls: typeof window.Hls === 'function' && window.Hls.isSupported(),
          text: (document.getElementById('main-content')?.innerText || '').slice(0, 2000),
          dlPill: (document.querySelector('[data-list-tag-pill="Downloaded"]')?.innerText || ''),
        })`,
        returnByValue: true,
      }, sessionId);
      stateSnap = JSON.parse(ev.result.value);
      if (stateSnap.text.includes('Dr. Stone') && stateSnap.dlPill.includes('(1)')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 2000, `Offline Watchlist must paint within 2000ms (got ${elapsedMs}ms)`);
    assert.equal(stateSnap.hasHls, true, 'Local vendor/hls.min.js must load and support MSE offline');
    assert.ok(stateSnap.dlPill.includes('(1)'), `Expected Downloaded (1), got: ${stateSnap.dlPill}`);

    // Full offline reload persists Downloaded (1)
    await cdp('Page.reload', { ignoreCache: true }, sessionId);
    await new Promise((r) => setTimeout(r, 700));

    // Open downloaded episode directly inside ORIGINAL custom player & wait for real MPEG-TS decode (readyState >= 1)
    const playEval = await cdp('Runtime.evaluate', {
      expression: `(async () => {
        await window.OmniverseModules.Player.Engine.open({ title: 'Dr. Stone', slug: 'dr_stone', episode: 77, audioType: 'sub' });
        const tStart = Date.now();
        let ready = 0;
        while (Date.now() - tStart < 4000) {
          const v = document.getElementById('watch-video');
          if (v && v.readyState >= 1) { ready = v.readyState; break; }
          await new Promise((r) => setTimeout(r, 100));
        }
        const drawer = document.getElementById('watch-player-drawer');
        const ctrlBar = document.getElementById('player-controls-bar');
        const dupModal = document.getElementById('omni-offline-player');
        const nativeCtrlsVideos = document.querySelectorAll('video[controls]').length;
        const playerTxt = document.getElementById('watch-player-content')?.innerText || '';
        return JSON.stringify({
          dupModalExists: Boolean(dupModal),
          nativeCtrlsVideos,
          drawerVisible: Boolean(drawer && !drawer.classList.contains('hidden')),
          ctrlBarVisible: Boolean(ctrlBar),
          readyState: ready,
          resolveCalls: window.__WATCH_RESOLVE_CALLS__ || 0,
          hasCorsOrEmptyErr: /Network\\/CORS error|No servers loaded yet|Offline · Ep /i.test(playerTxt),
          hasErrorCard: Boolean(document.querySelector('#watch-player-content .alert-error')),
        });
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    const playSnap = JSON.parse(playEval.result.value);
    console.log('Offline ORIGINAL player playback snap:', { elapsedMs, blockedExternal: blockedExternal.length, ...playSnap });
    assert.equal(playSnap.dupModalExists, false, 'Zero duplicate #omni-offline-player modals may exist');
    assert.equal(playSnap.nativeCtrlsVideos, 0, 'Zero bare <video controls> popups may exist');
    assert.equal(playSnap.drawerVisible, true, 'Original #watch-player-drawer must be visible');
    assert.equal(playSnap.ctrlBarVisible, true, 'Original #player-controls-bar must be visible');
    assert.ok(playSnap.readyState >= 1, `Real MPEG-TS playback must reach readyState >= 1 (got ${playSnap.readyState})`);
    assert.equal(playSnap.resolveCalls, 0, 'watchResolveEpisode must NEVER be called for downloaded episode');
    assert.equal(playSnap.hasCorsOrEmptyErr, false, 'Must NEVER render CORS error / No servers loaded yet / duplicate header');
    assert.equal(playSnap.hasErrorCard, false, 'Original player must not show an error card during valid offline playback');
    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
