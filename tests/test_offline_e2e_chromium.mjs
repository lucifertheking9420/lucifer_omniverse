import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  return 'application/octet-stream';
}

test('E2E Offline Chromium (6 scenarios): Unencrypted + AES-128 HLS, 404 fLoader fallback, zero cross-contamination, 730.8 MB total, instant Delete (X) & Clear All without window.confirm', async () => {
  assert.ok(fs.existsSync(path.join(WWW_DIR, 'vendor', 'hls.min.js')), 'Local vendor/hls.min.js must be bundled');
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');
  assert.equal(/<(script|link)[^>]+(src|href)=["']https?:\/\//i.test(html), false, 'mobile/www/index.html must have zero external <script>/<link> tags');
  assert.equal(html.includes('id="omni-offline-player"'), false, 'Duplicate standalone #omni-offline-player modal must be removed');

  // Generate a real minimal valid 1s H.264 + AAC MPEG-TS segment AND AES-128 encrypted copy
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
  assert.equal(tsBytes[0], 0x47, 'MPEG-TS fixture must start with 0x47');

  const aesKey = crypto.randomBytes(16);
  const aesIv = Buffer.alloc(16, 0);
  const cipher = crypto.createCipheriv('aes-128-cbc', aesKey, aesIv);
  const encBytes = Buffer.concat([cipher.update(tsBytes), cipher.final()]);
  const encB64 = encBytes.toString('base64');
  const keyB64 = aesKey.toString('base64');

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/__local_data__/s0000.dat') {
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': tsBytes.length });
      res.end(tsBytes);
      return;
    }
    if (reqPath === '/__local_data__/missing_404.dat') {
      res.writeHead(404);
      res.end('Simulated convertFileSrc 404');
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

    const mhaBytes = Math.round(295.7 * 1024 * 1024);
    const drsBytes = Math.round(435.1 * 1024 * 1024);

    const seedScript = `(() => {
      try { Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); } catch {}
      // Poison window.confirm to prove Delete (X) and Clear All NEVER rely on native confirm()
      window.confirm = () => { throw new Error('window.confirm must NEVER be called!'); };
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
        ok: true, domain: 'anime', fetched_at: new Date().toISOString(),
        user: { gmail: 'offline@test.local', name: 'Offline Tester', role: 'user' },
        kpis: { total_seasons: 2, completed_anime: 0, episodes_watched: 165, hours_watched: 66, active_series: 2, average_rating: 9.0 },
        capacity: { used_slots: 2, total_slots: 69, reserved_remaining: 17 },
        records: [
          { row_number: 10, name: 'My Hero Academia', status: 'Ongoing', episode_watching_now: 88, episodes_in_season: 116, progress_percent: 76, rating: 8.6, genre: 'Action' },
          { row_number: 12, name: 'Dr. Stone', status: 'Ongoing', episode_watching_now: 76, episodes_in_season: 94, progress_percent: 81, rating: 9.0, genre: 'Sci-Fi' },
        ],
      };
      const dlIdx = {
        'my_hero_academia:ep_89_dub': {
          key: 'my_hero_academia:ep_89_dub', id: 'dl_mha_89', title: 'My Hero Academia', animeTitle: 'My Hero Academia',
          slug: 'my_hero_academia', asciiSlug: 'my_hero_academia', episode: 89, totalEpisodes: 116, audioMode: 'dub',
          rowNumber: 10, dirPath: 'OfflineAnime/my_hero_academia/ep_89_dub', folderPath: 'OfflineAnime/my_hero_academia/ep_89_dub',
          storage: 'fs_data', format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', obfuscated: false,
          totalBytes: ${mhaBytes}, bytesDownloaded: ${mhaBytes}, status: 'completed', percent: 100,
        },
        'dr_stone:ep_77_dub': {
          key: 'dr_stone:ep_77_dub', id: 'dl_drs_77', title: 'Dr. Stone', animeTitle: 'Dr. Stone',
          slug: 'dr_stone', asciiSlug: 'dr_stone', episode: 77, totalEpisodes: 94, audioMode: 'dub',
          rowNumber: 12, dirPath: 'OfflineAnime/dr_stone/ep_77_dub', folderPath: 'OfflineAnime/dr_stone/ep_77_dub',
          storage: 'fs_data', format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', obfuscated: false,
          totalBytes: ${drsBytes}, bytesDownloaded: ${drsBytes}, status: 'completed', percent: 100,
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
      window.__SIM_404_MODE__ = false;
      window.__SIM_FS_DELETED__ = JSON.parse(localStorage.getItem('__sim_fs_deleted') || '{}');
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        convertFileSrc: (u) => u,
        Plugins: {
          Filesystem: {
            readFile: ({ path }) => {
              if (window.__SIM_FS_DELETED__['all']) return Promise.reject(new Error('not found'));
              if (path.includes('my_hero_academia') && window.__SIM_FS_DELETED__['mha']) return Promise.reject(new Error('not found'));
              // AES-128 encrypted fixture on MHA Ep 89
              if (path.includes('my_hero_academia') && path.endsWith('m.dat')) {
                return Promise.resolve({ data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-PLAYLIST-TYPE:VOD\\n#EXT-X-TARGETDURATION:2\\n#EXT-X-MEDIA-SEQUENCE:0\\n#EXT-X-KEY:METHOD=AES-128,URI="k_0.dat",IV=0x00000000000000000000000000000000\\n#EXTINF:1.0,\\ns0000.dat\\n#EXT-X-ENDLIST' });
              }
              if (path.includes('my_hero_academia') && path.endsWith('k_0.dat')) return Promise.resolve({ data: ${JSON.stringify(keyB64)} });
              if (path.includes('my_hero_academia') && path.endsWith('s0000.dat')) return Promise.resolve({ data: ${JSON.stringify(encB64)} });
              // Unencrypted fixture on Dr. Stone Ep 77 (used to prove 404 fallback fLoader!)
              if (path.includes('dr_stone') && path.endsWith('m.dat')) {
                return Promise.resolve({ data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-PLAYLIST-TYPE:VOD\\n#EXT-X-TARGETDURATION:2\\n#EXTINF:1.0,\\ns0000.dat\\n#EXT-X-ENDLIST' });
              }
              if (path.includes('dr_stone') && path.endsWith('s0000.dat')) return Promise.resolve({ data: ${JSON.stringify(tsB64)} });
              return Promise.reject(new Error('not found'));
            },
            getUri: ({ path }) => {
              if (window.__SIM_404_MODE__ && path.endsWith('s0000.dat')) {
                return Promise.resolve({ uri: 'http://127.0.0.1:${port}/__local_data__/missing_404.dat' });
              }
              if (path.includes('dr_stone') && path.endsWith('s0000.dat')) {
                return Promise.resolve({ uri: 'http://127.0.0.1:${port}/__local_data__/s0000.dat' });
              }
              return Promise.resolve({ uri: '' });
            },
            rmdir: ({ path }) => {
              if (path === 'OfflineAnime') window.__SIM_FS_DELETED__['all'] = true;
              if (path.includes('my_hero_academia')) window.__SIM_FS_DELETED__['mha'] = true;
              localStorage.setItem('__sim_fs_deleted', JSON.stringify(window.__SIM_FS_DELETED__));
              return Promise.resolve();
            },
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
    while (Date.now() - t0 < 2500) {
      const ev = await cdp('Runtime.evaluate', { expression: `document.querySelector('[data-list-tag-pill="Downloaded"]')?.innerText || ''`, returnByValue: true }, sessionId);
      if (String(ev.result.value).includes('(2)')) break;
      await new Promise((r) => setTimeout(r, 80));
    }

    // Scenario 1 + 3a: Open AES-128 encrypted My Hero Academia Ep 89 (total 116) -> verify readyState>=1 & zero Legacy error
    const s1 = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        window.OmniverseSprintModules.OfflineManager.playOffline(window.OmniverseSprintModules.OfflineManager.getLocalEpisode('My Hero Academia', 89, 'dub'));
        const t = Date.now();
        let ready = 0;
        while (Date.now() - t < 4000) {
          const v = document.getElementById('watch-video');
          if (v && v.readyState >= 1) { ready = v.readyState; break; }
          await new Promise((r) => setTimeout(r, 80));
        }
        const txt = document.getElementById('watch-player-content')?.innerText || '';
        const ep = window.OmniverseModules.Player.State?.episode;
        window.OmniverseModules.Player.Engine.close(false);
        return JSON.stringify({ ready, ep, txt: txt.slice(0, 300), hasLegacy: /Legacy offline format/i.test(txt), resolveCalls: window.__WATCH_RESOLVE_CALLS__ });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('Scenario 1 snap:', s1);
    assert.ok(s1.ready >= 1, `Scenario 1 (AES-128 MHA Ep 89) must reach readyState>=1, got ${s1.ready}`);
    assert.equal(s1.hasLegacy, false, 'Must NEVER show Legacy offline format on v2 AES-128 download');
    assert.equal(s1.resolveCalls, 0);

    // Scenario 2 + 3b: Force convertFileSrc 404 -> prove fLoader fallback plays Dr. Stone Ep 77 (total 94) with ZERO MHA Ep 89 contamination!
    const s2 = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        window.__SIM_404_MODE__ = true;
        window.OmniverseSprintModules.OfflineManager.playOffline(window.OmniverseSprintModules.OfflineManager.getLocalEpisode('Dr. Stone', 77, 'dub'));
        const t = Date.now();
        let ready = 0;
        while (Date.now() - t < 4000) {
          const v = document.getElementById('watch-video');
          if (v && v.readyState >= 1) { ready = v.readyState; break; }
          await new Promise((r) => setTimeout(r, 80));
        }
        const header = document.getElementById('watch-player-content')?.querySelector('.watch-title-text')?.innerText || '';
        const title = window.OmniverseModules.Player.Engine ? document.getElementById('watch-player-content')?.innerText.slice(0, 200) : '';
        window.OmniverseModules.Player.Engine.close(false);
        return JSON.stringify({ ready, header, hasMhaLeak: /Ep 89|116|My Hero/i.test(header + title) });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    assert.ok(s2.ready >= 1, `Scenario 2 (convertFileSrc 404 -> fLoader fallback) must reach readyState>=1, got ${s2.ready}`);
    assert.equal(s2.hasMhaLeak, false, `Scenario 3: Dr. Stone must NOT inherit MHA Ep 89 / 116! header=${s2.header}`);
    assert.ok(s2.header.includes('Dr. Stone') && s2.header.includes('77'), `Header must show Dr. Stone Ep 77, got: ${s2.header}`);

    // Scenario 4: Open Hub -> Offline Downloads & assert exact total: 730.8 MB used & 2 saved
    const s4 = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(() => {
        window.OmniverseSprintModules.SelfServiceHub.open('downloads');
        return JSON.stringify({
          used: document.getElementById('omni-dl-used-badge')?.innerText || '',
          saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
        });
      })()`,
      returnByValue: true,
    }, sessionId)).result.value);
    assert.ok(s4.used.includes('730.8 MB'), `Scenario 4: Expected 730.8 MB used, got: ${s4.used}`);
    assert.ok(s4.saved.includes('2 saved'), `Scenario 4: Expected 2 saved, got: ${s4.saved}`);

    // Scenario 5: Single Delete (X) with window.confirm throwing -> immediate removal & persists across reload
    await cdp('Runtime.evaluate', {
      expression: `document.querySelector('[data-dl-del="my_hero_academia:ep_89_dub"]')?.click()`,
      returnByValue: true,
    }, sessionId);
    await new Promise((r) => setTimeout(r, 250));
    const s5 = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `JSON.stringify({
        used: document.getElementById('omni-dl-used-badge')?.innerText || '',
        saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
      })`,
      returnByValue: true,
    }, sessionId)).result.value);
    assert.ok(s5.used.includes('435.1 MB'), `Scenario 5: Expected 435.1 MB after deleting MHA, got: ${s5.used}`);
    assert.ok(s5.saved.includes('1 saved'), `Scenario 5: Expected 1 saved after deleting MHA, got: ${s5.saved}`);

    await cdp('Page.reload', { ignoreCache: true }, sessionId);
    await new Promise((r) => setTimeout(r, 500));
    const s5r = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(() => {
        document.querySelector('[data-tab-btn="watchlist"]')?.click();
        return JSON.stringify({
          cnt: window.OmniverseSprintModules.OfflineManager.getCompletedDownloads().length,
          pill: document.querySelector('[data-list-tag-pill="Downloaded"]')?.innerText || '',
          used: window.OmniverseSprintModules.OfflineManager.recomputeTotalBytes(),
        });
      })()`,
      returnByValue: true,
    }, sessionId)).result.value);
    assert.equal(s5r.cnt, 1, 'Scenario 5 reload: only Dr. Stone must remain after MHA delete');
    assert.ok(s5r.pill.includes('(1)'), `Scenario 5 reload: Expected Downloaded (1), got: ${s5r.pill}`);

    // Scenario 6: Clear All (in-app confirm toggle, ZERO window.confirm) -> 0 saved, 0 MB used, Downloaded (0)
    await cdp('Runtime.evaluate', {
      expression: `(() => {
        window.OmniverseSprintModules.SelfServiceHub.open('downloads');
        document.getElementById('omni-dl-clear')?.click();
        document.getElementById('omni-dl-clear-confirm')?.click();
      })()`,
      returnByValue: true,
    }, sessionId);
    await new Promise((r) => setTimeout(r, 250));
    const s6 = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `JSON.stringify({
        used: document.getElementById('omni-dl-used-badge')?.innerText || '',
        saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
        cnt: window.OmniverseSprintModules.OfflineManager.getCompletedDownloads().length,
      })`,
      returnByValue: true,
    }, sessionId)).result.value);
    assert.equal(s6.cnt, 0);
    assert.ok(s6.used.includes('0 B') || s6.used.includes('0.0 MB') || s6.used.includes('0 MB'), `Expected 0 used, got: ${s6.used}`);
    assert.ok(s6.saved.includes('0 saved'), `Expected 0 saved, got: ${s6.saved}`);

    assert.deepEqual(pageErrors, [], `Expected zero page errors across all 6 scenarios, got: ${pageErrors.join('; ')}`);
    console.log('ALL 6 OFFLINE E2E SCENARIOS PASSED:', { s1, s2, s4, s5, s6 });
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
