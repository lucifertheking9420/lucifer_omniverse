import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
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
  return 'application/octet-stream';
}

test('E2E Offline Chromium: 100% external traffic blocked, local hls.js loaded, Watchlist + Downloaded (1) render <2000ms, reload persists, local playback bypasses watchResolveEpisode', async () => {
  assert.ok(fs.existsSync(path.join(WWW_DIR, 'vendor', 'hls.min.js')), 'Local vendor/hls.min.js must be bundled');
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');
  assert.equal(/<(script|link)[^>]+(src|href)=["']https?:\/\//i.test(html), false, 'mobile/www/index.html must have zero external <script>/<link> tags');

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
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
  const chromeBin = '/usr/bin/google-chrome';
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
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
          status: 'completed',
          percent: 100,
          completedAt: new Date().toISOString(),
        },
      };
      if (!localStorage.getItem('omniverse_bootstrap_cache_v1')) {
        // Use a 10-day-old savedAt to prove offline cache never expires into a blank screen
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
            readFile: ({ path }) => path.endsWith('m.dat')
              ? Promise.resolve({ data: '#EXTM3U\\n#EXTINF:6,\\ns0000.dat\\n#EXT-X-ENDLIST' })
              : Promise.resolve({ data: 'AA==' }),
            getUri: () => Promise.resolve({ uri: '' }),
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

    // Poll up to 2000ms for Watchlist + Downloaded (1)
    let stateSnap = null;
    while (Date.now() - t0 < 2000) {
      const ev = await cdp('Runtime.evaluate', {
        expression: `JSON.stringify({
          hasHls: typeof window.Hls === 'function',
          lsKeys: Object.keys(localStorage),
          onLine: navigator.onLine,
          readBootOk: Boolean(window.OmniverseModules?.Utils?.ClientCache?.readBootstrap?.() || window.OmniverseSprintModules?.OfflineManager?.getCompletedDownloads?.().length),
          dlCount: window.OmniverseSprintModules?.OfflineManager?.getCompletedDownloads?.().length || 0,
          text: (document.getElementById('main-content')?.innerText || '').slice(0, 2000),
          dlPill: (document.querySelector('[data-list-tag-pill="Downloaded"]')?.innerText || ''),
        })`,
        returnByValue: true,
      }, sessionId);
      stateSnap = JSON.parse(ev.result.value);
      if (stateSnap.text.includes('Dr. Stone') && stateSnap.dlPill.includes('1')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const elapsedMs = Date.now() - t0;
    console.log('E2E snap:', { elapsedMs, hasHls: stateSnap.hasHls, lsKeys: stateSnap.lsKeys, onLine: stateSnap.onLine, dlCount: stateSnap.dlCount, dlPill: stateSnap.dlPill, pageErrors, blockedExternalCount: blockedExternal.length, textSample: stateSnap.text.slice(0, 300) });
    assert.ok(elapsedMs < 2000, `Offline Watchlist must paint within 2000ms (got ${elapsedMs}ms)`);
    assert.equal(stateSnap.hasHls, true, 'Local vendor/hls.min.js must load with zero external network');
    assert.ok(stateSnap.text.includes('Dr. Stone'), 'Watchlist must display cached Dr. Stone offline');
    assert.ok(stateSnap.dlPill.includes('(1)'), `Expected Downloaded (1), got: ${stateSnap.dlPill}`);
    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);

    // Full offline reload persists Downloaded (1)
    await cdp('Page.reload', { ignoreCache: true }, sessionId);
    await new Promise((r) => setTimeout(r, 800));
    const reloadEval = await cdp('Runtime.evaluate', {
      expression: `JSON.stringify({
        dlPill: (document.querySelector('[data-list-tag-pill="Downloaded"]')?.innerText || ''),
        hasDrStone: (document.getElementById('main-content')?.innerText || '').includes('Dr. Stone'),
      })`,
      returnByValue: true,
    }, sessionId);
    const reloadSnap = JSON.parse(reloadEval.result.value);
    assert.equal(reloadSnap.hasDrStone, true, 'Dr. Stone must persist across full offline reload');
    assert.ok(reloadSnap.dlPill.includes('(1)'), `Downloaded (1) must persist across full offline reload, got: ${reloadSnap.dlPill}`);

    // Opening downloaded episode bypasses watchResolveEpisode & launches #omni-offline-player with zero CORS error card
    const playEval = await cdp('Runtime.evaluate', {
      expression: `(async () => {
        await window.OmniverseModules.Player.Engine.open({ title: 'Dr. Stone', slug: 'dr_stone', episode: 77, audioType: 'sub' });
        await new Promise((r) => setTimeout(r, 150));
        const offEl = document.getElementById('omni-offline-player');
        const playerTxt = document.getElementById('watch-player-content')?.innerText || '';
        return JSON.stringify({
          offlineVisible: Boolean(offEl && !offEl.classList.contains('hidden')),
          resolveCalls: window.__WATCH_RESOLVE_CALLS__ || 0,
          hasCorsError: /Network\\/CORS error|No servers loaded yet/i.test(playerTxt),
        });
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    const playSnap = JSON.parse(playEval.result.value);
    assert.equal(playSnap.offlineVisible, true, 'Offline player must open immediately for downloaded episode');
    assert.equal(playSnap.resolveCalls, 0, 'watchResolveEpisode must NEVER be called for downloaded episode');
    assert.equal(playSnap.hasCorsError, false, 'Must NEVER render Network/CORS error or No servers loaded yet');
    assert.deepEqual(pageErrors, [], `Expected zero page errors after playback, got: ${pageErrors.join('; ')}`);
    console.log(`Offline E2E PASSED in ${elapsedMs}ms | blocked external requests: ${blockedExternal.length} | resolveCalls: ${playSnap.resolveCalls}`);
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
