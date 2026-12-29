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

test('Step 3 Zero-Network Real-Media E2E: OfflineHlsLoader blocks ALL XHR/fetch/blob/_capacitor_file_, plays real 2-seg unencrypted + AES-128 MPEG-TS with readyState>=2, duration>0 & zero fatal errors', async () => {
  assert.ok(fs.existsSync(path.join(WWW_DIR, 'vendor', 'hls.min.js')), 'Local vendor/hls.min.js must be bundled');
  const html = fs.readFileSync(path.join(WWW_DIR, 'index.html'), 'utf8');
  assert.equal(/<(script|link)[^>]+(src|href)=["']https?:\/\//i.test(html), false, 'Zero external <script>/<link> tags');
  assert.equal(html.includes('id="omni-offline-player"'), false, 'Zero duplicate standalone offline modal');

  // Generate 2 real valid 1-second H.264/AAC MPEG-TS segments via ffmpeg
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-zero-net-'));
  const makeTs = (colorHex, outName) => {
    const p = path.join(tmpDir, outName);
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=${colorHex}:s=160x90:r=15:d=1`,
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
      '-shortest',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k',
      '-f', 'mpegts',
      p,
    ]);
    return fs.readFileSync(p);
  };
  const ts0 = makeTs('0x112233', 's0.ts');
  const ts1 = makeTs('0x224466', 's1.ts');
  const ts0B64 = ts0.toString('base64');
  const ts1B64 = ts1.toString('base64');

  // AES-128 encrypted copies (IV = 0 for seq 0, IV = 1 for seq 1)
  const aesKey = crypto.randomBytes(16);
  const encSeg = (buf, seq) => {
    const iv = Buffer.alloc(16, 0);
    iv.writeUInt32BE(seq, 12);
    const c = crypto.createCipheriv('aes-128-cbc', aesKey, iv);
    return Buffer.concat([c.update(buf), c.final()]);
  };
  const enc0 = encSeg(ts0, 0).toString('base64');
  const enc1 = encSeg(ts1, 1).toString('base64');
  const keyB64 = aesKey.toString('base64');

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

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-zero-net-chr-'));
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
        const isStaticLocal = reqUrl.startsWith(`http://127.0.0.1:${port}/`);
        if (isStaticLocal) {
          void cdp('Fetch.continueRequest', { requestId: msg.params.requestId }, sessionId).catch(() => {});
        } else {
          // Abort 100% of external, other 127.0.0.1 ports (46807!), _capacitor_file_, and offline.lucifer.local requests!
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
      window.confirm = () => { throw new Error('window.confirm forbidden'); };
      window.__FORBIDDEN_NET_CALLS__ = [];
      window.__WATCH_RESOLVE_CALLS__ = 0;

      // POISON XMLHttpRequest for ALL offline playback URLs (external, 127.0.0.1:46807, blob:, _capacitor_file_, offline.lucifer.local)
      const OrigXHR = window.XMLHttpRequest;
      window.XMLHttpRequest = function() {
        const x = new OrigXHR();
        const origOpen = x.open;
        x.open = function(method, url) {
          const s = String(url || '');
          if (/127\\.0\\.0\\.1:46807|^blob:|_capacitor_file_|offline\\.lucifer\\.local|script\\.google\\.com|anikoto|hianime/i.test(s)) {
            window.__FORBIDDEN_NET_CALLS__.push('XHR:' + s);
            throw new Error('FORBIDDEN_OFFLINE_XHR: ' + s);
          }
          return origOpen.apply(this, arguments);
        };
        return x;
      };

      // POISON fetch() for ALL offline playback URLs
      const origFetch = window.fetch;
      window.fetch = function(url, opts) {
        const s = String(url || '');
        if (s.includes('watchResolveEpisode') || (opts && String(opts.body || '').includes('watchResolveEpisode'))) {
          window.__WATCH_RESOLVE_CALLS__ += 1;
        }
        if (/127\\.0\\.0\\.1:46807|^blob:|_capacitor_file_|offline\\.lucifer\\.local|script\\.google\\.com|stale-dr-stone/i.test(s)) {
          window.__FORBIDDEN_NET_CALLS__.push('FETCH:' + s);
          return Promise.reject(new Error('FORBIDDEN_OFFLINE_FETCH: ' + s));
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
          localPlayUrl: 'http://127.0.0.1:46807/dl_mha_89/index.m3u8',
          localUrl: 'http://127.0.0.1:46807/dl_mha_89/index.m3u8',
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
        'frieren:ep_5_sub': {
          key: 'frieren:ep_5_sub', id: 'dl_legacy_frieren_ep5', title: 'Frieren', animeTitle: 'Frieren',
          slug: 'frieren', asciiSlug: 'frieren', episode: 5, totalEpisodes: 28, audioMode: 'sub',
          rowNumber: 15,
          // Trap: native Java plugin record with NO folderPath and poisoned 127.0.0.1:46807 localPlayUrl!
          localPlayUrl: 'http://127.0.0.1:46807/dl_legacy_frieren_ep5/index.m3u8',
          localUrl: 'http://127.0.0.1:46807/dl_legacy_frieren_ep5/index.m3u8',
          totalBytes: 104857600, bytesDownloaded: 104857600, status: 'completed', percent: 100,
        },
      };

      // Native-accurate Capacitor Filesystem enforcing exact Android DATA vs EXTERNAL & Base64 binary vs UTF-8 text semantics
      const fsStore = new Map([
        ['DATA:OfflineAnime/my_hero_academia/ep_89_dub/m.dat', { isText: true, data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-PLAYLIST-TYPE:VOD\\n#EXT-X-TARGETDURATION:2\\n#EXT-X-MEDIA-SEQUENCE:0\\n#EXT-X-KEY:METHOD=AES-128,URI="k_0.dat"\\n#EXTINF:1.0,\\ns0000.dat\\n#EXTINF:1.0,\\ns0001.dat\\n#EXT-X-ENDLIST' }],
        ['DATA:OfflineAnime/my_hero_academia/ep_89_dub/k_0.dat', { isText: false, data: ${JSON.stringify(keyB64)} }],
        ['DATA:OfflineAnime/my_hero_academia/ep_89_dub/s0000.dat', { isText: false, data: ${JSON.stringify(enc0)} }],
        ['DATA:OfflineAnime/my_hero_academia/ep_89_dub/s0001.dat', { isText: false, data: ${JSON.stringify(enc1)} }],
        ['DATA:OfflineAnime/dr_stone/ep_77_dub/m.dat', { isText: true, data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-PLAYLIST-TYPE:VOD\\n#EXT-X-TARGETDURATION:2\\n#EXTINF:1.0,\\ns0000.dat\\n#EXTINF:1.0,\\ns0001.dat\\n#EXT-X-ENDLIST' }],
        ['DATA:OfflineAnime/dr_stone/ep_77_dub/s0000.dat', { isText: false, data: ${JSON.stringify(ts0B64)} }],
        ['DATA:OfflineAnime/dr_stone/ep_77_dub/s0001.dat', { isText: false, data: ${JSON.stringify(ts1B64)} }],
        // Legacy native plugin EXTERNAL folder with poisoned 127.0.0.1:46807 URLs inside index.m3u8!
        ['EXTERNAL:offline_anime/dl_legacy_frieren_ep5/index.m3u8', { isText: true, data: '#EXTM3U\\n#EXT-X-VERSION:3\\n#EXT-X-PLAYLIST-TYPE:VOD\\n#EXT-X-TARGETDURATION:2\\n#EXTINF:1.0,\\nhttp://127.0.0.1:46807/dl_legacy_frieren_ep5/seg_00000.ts\\n#EXTINF:1.0,\\nhttp://127.0.0.1:46807/dl_legacy_frieren_ep5/seg_00001.ts\\n#EXT-X-ENDLIST' }],
        ['EXTERNAL:offline_anime/dl_legacy_frieren_ep5/seg_00000.ts', { isText: false, data: ${JSON.stringify(ts0B64)} }],
        ['EXTERNAL:offline_anime/dl_legacy_frieren_ep5/seg_00001.ts', { isText: false, data: ${JSON.stringify(ts1B64)} }],
      ]);

      if (!localStorage.getItem('omniverse_bootstrap_cache_v1')) {
        localStorage.setItem('omniverse_bootstrap_cache_v1', JSON.stringify({ savedAt: Date.now() - 10 * 86400000, data: boot }));
        localStorage.setItem('omniverse_downloads_index_v1', JSON.stringify(dlIdx));
        localStorage.setItem('lucifer_mobile_session_token', 'offline_seeded_tok');
        localStorage.setItem('omni_swr_v2:s2:anon:ui_state', JSON.stringify({
          savedAt: Date.now(), ttlMs: 999999999,
          data: { domain: 'anime', tab: 'watchlist', watchlistFilter: 'All', updatedAt: Date.now() },
        }));
      }

      window.__DELETED_NATIVE_IDS__ = [];
      window.__CLEARED_NATIVE__ = false;
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        convertFileSrc: () => { throw new Error('convertFileSrc must NOT be called during offline playback!'); },
        Plugins: {
          OfflineDownloader: {
            listDownloads: () => Promise.resolve({
              ok: true,
              downloads: [{
                id: 'dl_legacy_frieren_ep5', title: 'Frieren', episode: 5, audioMode: 'sub',
                status: 'completed', percent: 100, totalBytes: 104857600, bytesDownloaded: 104857600,
                localPlayUrl: 'http://127.0.0.1:46807/dl_legacy_frieren_ep5/index.m3u8',
              }],
            }),
            deleteDownload: ({ id }) => { window.__DELETED_NATIVE_IDS__.push(id); return Promise.resolve({ ok: true }); },
            clearAllDownloads: () => { window.__CLEARED_NATIVE__ = true; return Promise.resolve({ ok: true }); },
            addListener: () => Promise.resolve({ remove: () => {} }),
          },
          Filesystem: {
            writeFile: ({ path, data, encoding, directory }) => {
              const dir = directory || 'DATA';
              const isTxt = /\\.(json)$/.test(path) || path.endsWith('m.dat') || path.endsWith('.m3u8');
              if (isTxt && encoding !== 'utf8') return Promise.reject(new Error('Text file must use encoding: utf8 -> ' + path));
              if (!isTxt && encoding) return Promise.reject(new Error('Binary file must NOT specify encoding -> ' + path));
              if (!isTxt && /^data:/i.test(String(data))) return Promise.reject(new Error('Binary file must NOT include data: prefix -> ' + path));
              fsStore.set(dir + ':' + path, { isText: isTxt, data: String(data) });
              return Promise.resolve({ uri: 'file:///data/' + dir + '/' + path });
            },
            readFile: ({ path, encoding, directory }) => {
              const dir = directory || 'DATA';
              const ent = fsStore.get(dir + ':' + path);
              if (!ent) return Promise.reject(new Error('File not found: ' + dir + ':' + path));
              if (ent.isText && encoding !== 'utf8') return Promise.reject(new Error('Text read must pass encoding: utf8 -> ' + path));
              if (!ent.isText && encoding) return Promise.reject(new Error('Binary read must NOT pass encoding -> ' + path));
              return Promise.resolve({ data: ent.data });
            },
            rmdir: ({ path, directory }) => {
              const prefix = (directory || 'DATA') + ':' + path;
              for (const k of [...fsStore.keys()]) { if (k.startsWith(prefix)) fsStore.delete(k); }
              return Promise.resolve();
            },
            readdir: () => Promise.resolve({ files: [] }),
          },
          SplashScreen: { hide: () => Promise.resolve() },
        },
      };
    })();`;
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: seedScript }, sessionId);

    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` }, sessionId);
    await new Promise((r) => setTimeout(r, 600));

    // Helper: open episode & assert MANIFEST_PARSED, FRAG_LOADED, FRAG_BUFFERED, readyState >= 2, duration > 0, zero fatal errors!
    const runPlayback = async (title, ep, aud) => {
      const ev = await cdp('Runtime.evaluate', {
        expression: `(async () => {
          const evs = { parsed: false, fragLoaded: false, fragBuffered: false, fatalErrs: [], loadSrcs: [] };
          const OrigHls = window.Hls;
          window.Hls = function(cfg) {
            const inst = new OrigHls(cfg);
            const origLoad = inst.loadSource.bind(inst);
            inst.loadSource = (u) => { evs.loadSrcs.push(String(u)); return origLoad(u); };
            inst.on(OrigHls.Events.MANIFEST_PARSED, () => { evs.parsed = true; });
            inst.on(OrigHls.Events.FRAG_LOADED, () => { evs.fragLoaded = true; });
            inst.on(OrigHls.Events.FRAG_BUFFERED, () => { evs.fragBuffered = true; });
            inst.on(OrigHls.Events.ERROR, (_, d) => { if (d && d.fatal) evs.fatalErrs.push(d.details); });
            return inst;
          };
          window.Hls.Events = OrigHls.Events;
          window.Hls.isSupported = OrigHls.isSupported;
          window.OmniverseSprintModules.OfflineManager.playOffline(window.OmniverseSprintModules.OfflineManager.getLocalEpisode(${JSON.stringify(title)}, ${ep}, ${JSON.stringify(aud)}));
          const t0 = Date.now();
          let ready = 0;
          let dur = 0;
          while (Date.now() - t0 < 5000) {
            const v = document.getElementById('watch-video');
            if (v && v.readyState >= 2 && v.duration > 0) {
              ready = v.readyState;
              dur = v.duration;
              if (evs.parsed && evs.fragLoaded && evs.fragBuffered) break;
            }
            await new Promise((r) => setTimeout(r, 40));
          }
          window.Hls = OrigHls;
          const header = document.getElementById('watch-player-content')?.querySelector('.watch-title-text')?.innerText || '';
          const txt = document.getElementById('watch-player-content')?.innerText || '';
          window.OmniverseModules.Player.Engine.close(false);
          return JSON.stringify({
            ready, dur, evs, header,
            hasErrText: /manifestLoadError|fragLoadError|Legacy offline format|Network\\/CORS/i.test(txt),
            forbiddenCalls: window.__FORBIDDEN_NET_CALLS__.slice(),
            resolveCalls: window.__WATCH_RESOLVE_CALLS__,
          });
        })()`,
        awaitPromise: true, returnByValue: true,
      }, sessionId);
      return JSON.parse(ev.result.value);
    };

    // 1. Byte-for-byte round-trip check via writeOfflineBinary / readOfflineBinary
    const rt = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const src = new Uint8Array(256);
        for (let i = 0; i < 256; i++) src[i] = i;
        await om.writeOfflineBinary('OfflineAnime/_rt/test.dat', src.buffer);
        const back = new Uint8Array(await om.readOfflineBinary('OfflineAnime/_rt/test.dat'));
        return JSON.stringify({ match: back.length === 256 && back.every((v, i) => v === i) });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    assert.equal(rt.match, true, 'writeOfflineBinary/readOfflineBinary must be byte-for-byte lossless');

    // 2. Real 2-segment AES-128 Encrypted HLS (My Hero Academia Ep 89)
    const aesRes = await runPlayback('My Hero Academia', 89, 'dub');
    console.log('AES-128 Zero-Net playback:', aesRes);
    assert.ok(aesRes.ready >= 2, `AES-128 readyState must be >= 2, got ${aesRes.ready}`);
    assert.ok(aesRes.dur > 0, `AES-128 duration must be > 0, got ${aesRes.dur}`);
    assert.equal(aesRes.evs.fragLoaded, true, 'FRAG_LOADED must fire');
    assert.equal(aesRes.evs.fragBuffered, true, 'FRAG_BUFFERED must fire');
    assert.deepEqual(aesRes.evs.fatalErrs, [], 'Zero fatal hls.js errors');
    assert.ok(aesRes.evs.loadSrcs.length === 1 && aesRes.evs.loadSrcs[0].startsWith('https://offline.lucifer.local/'), `Expected virtual-origin URL, got: ${aesRes.evs.loadSrcs}`);
    assert.equal(aesRes.hasErrText, false);
    assert.deepEqual(aesRes.forbiddenCalls, [], 'Zero XHR/fetch/blob/_capacitor_file_ calls allowed');
    assert.equal(aesRes.resolveCalls, 0);

    // 3. Real 2-segment Unencrypted HLS (Dr. Stone Ep 77)
    const plainRes = await runPlayback('Dr. Stone', 77, 'dub');
    console.log('Unencrypted Zero-Net playback:', plainRes);
    assert.ok(plainRes.ready >= 2, `Unencrypted readyState must be >= 2, got ${plainRes.ready}`);
    assert.ok(plainRes.dur > 0, `Unencrypted duration must be > 0, got ${plainRes.dur}`);
    assert.equal(plainRes.evs.fragLoaded, true);
    assert.equal(plainRes.evs.fragBuffered, true);
    assert.deepEqual(plainRes.evs.fatalErrs, []);
    assert.ok(plainRes.evs.loadSrcs.length === 1 && plainRes.evs.loadSrcs[0].startsWith('https://offline.lucifer.local/'));
    assert.ok(plainRes.header.includes('Dr. Stone') && plainRes.header.includes('77'));
    assert.deepEqual(plainRes.forbiddenCalls, []);

    // 4. Legacy native Java plugin record (NO folderPath, poisoned 127.0.0.1:46807 localPlayUrl + 127.0.0.1 segment URIs inside index.m3u8!)
    const legacyRes = await runPlayback('Frieren', 5, 'sub');
    console.log('Legacy native EXTERNAL Zero-Net playback:', legacyRes);
    assert.ok(legacyRes.ready >= 2, `Legacy EXTERNAL readyState must be >= 2, got ${legacyRes.ready}`);
    assert.ok(legacyRes.dur > 0, `Legacy EXTERNAL duration must be > 0, got ${legacyRes.dur}`);
    assert.equal(legacyRes.evs.fragLoaded, true);
    assert.equal(legacyRes.evs.fragBuffered, true);
    assert.deepEqual(legacyRes.evs.fatalErrs, []);
    assert.ok(legacyRes.evs.loadSrcs.length === 1 && legacyRes.evs.loadSrcs[0].startsWith('https://offline.lucifer.local/'), `Legacy must use virtual origin, got: ${legacyRes.evs.loadSrcs}`);
    assert.equal(legacyRes.hasErrText, false);
    assert.deepEqual(legacyRes.forbiddenCalls, [], 'ZERO 127.0.0.1:46807 calls allowed!');

    // 5. Stale __ACTIVE_STREAM_META__ isolation check (Dr. Stone -> My Hero Academia Ep 89)
    const specCheck = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        window.__ACTIVE_STREAM_META__ = {
          animeSlug: 'dr_stone_uenxt', title: 'Dr. Stone', episode: 77, audioMode: 'dub',
          servers: [{ stream_url: 'http://stale-dr-stone.invalid/master.m3u8', playback_mode: 'hls' }],
        };
        window.__ACTIVE_HLS_MANIFEST_URL__ = 'http://stale-dr-stone.invalid/master.m3u8';
        window.__ACTIVE_HLS_LEVEL_URL__ = 'http://stale-dr-stone.invalid/720p.m3u8';
        const om = window.OmniverseSprintModules.OfflineManager;
        const spec = om.buildDownloadSpec({ title: 'My Hero Academia', episode: 89, audioMode: 'dub' });
        const staleResolved = await om.resolveStreamForDownload('My Hero Academia', 89, 'dub');
        return JSON.stringify({ spec, staleResolved, forbidden: window.__FORBIDDEN_NET_CALLS__.slice() });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('Stale slug isolation check:', specCheck);
    assert.ok(specCheck.spec.id.includes('my_hero_academia') && !specCheck.spec.id.includes('dr_stone'), `Download ID must never inherit stale slug: ${specCheck.spec.id}`);
    assert.ok(specCheck.spec.folderPath.includes('my_hero_academia') && !specCheck.spec.folderPath.includes('dr_stone'));
    assert.equal(specCheck.staleResolved, null, 'Must NOT pick stale Dr. Stone HLS URL for My Hero Academia!');
    assert.deepEqual(specCheck.forbidden, []);

    // 6. Regression: late-bound registerPlugin('Filesystem') + unimplemented Filesystem falling through to OfflineDownloader.readFile + diagnostic keys
    const fsFallbackRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const savedCap = window.Capacitor;
        const realFs = savedCap.Plugins.Filesystem;
        const epItem = om.getLocalEpisode('Dr. Stone', 77, 'dub');
        // Case A: Capacitor.Plugins.Filesystem is MISSING; only registerPlugin('Filesystem') exists!
        om._fsPluginCache = null;
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: { App: {}, Preferences: {}, OfflineDownloader: savedCap.Plugins.OfflineDownloader },
          registerPlugin: (name) => name === 'Filesystem' ? realFs : {},
        };
        const viaReg = await om.resolveOfflineEpisodeSource(epItem);
        // Case B: registerPlugin('Filesystem') throws "not implemented", OfflineDownloader.readFile handles it!
        om._fsPluginCache = null;
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: {
            App: {},
            Preferences: {},
            OfflineDownloader: { readFile: realFs.readFile },
          },
          registerPlugin: () => ({ readFile: () => Promise.reject(new Error('"Filesystem" plugin is not implemented on android')) }),
        };
        const viaNativeDl = await om.resolveOfflineEpisodeSource(epItem);
        // Case C: Truly absent -> diagnostic message includes probed plugin keys!
        om._fsPluginCache = null;
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: { App: {}, Preferences: {}, StatusBar: {} },
        };
        let absentErr = '';
        try { await om.resolveOfflineEpisodeSource(epItem); } catch (e) { absentErr = e.message; }
        om._fsPluginCache = null;
        window.Capacitor = savedCap;
        return JSON.stringify({
          viaRegFsName: viaReg.fsName,
          viaRegOk: viaReg.rawM3u8.startsWith('#EXTM3U'),
          viaNativeFsName: viaNativeDl.fsName,
          viaNativeOk: viaNativeDl.rawM3u8.startsWith('#EXTM3U'),
          absentErr,
        });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('fs_init fallback regression:', fsFallbackRes);
    assert.equal(fsFallbackRes.viaRegFsName, 'registerPlugin(Filesystem)');
    assert.equal(fsFallbackRes.viaRegOk, true);
    assert.equal(fsFallbackRes.viaNativeFsName, 'OfflineDownloader');
    assert.equal(fsFallbackRes.viaNativeOk, true);
    assert.ok(fsFallbackRes.absentErr.includes('Saved with older format'), `Expected clean older-format msg: ${fsFallbackRes.absentErr}`);

    // Play Dr. Stone Ep 77 via ONLY registerPlugin('Filesystem') (Plugins.Filesystem undefined!)
    const regPlayRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const savedCap = window.Capacitor;
        const realFs = savedCap.Plugins.Filesystem;
        om._fsPluginCache = null;
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: { App: {}, Preferences: {} },
          registerPlugin: (name) => name === 'Filesystem' ? realFs : {},
        };
        const evs = { fragLoaded: false, fragBuffered: false, fatalErrs: [] };
        const OrigHls = window.Hls;
        window.Hls = function(cfg) {
          const inst = new OrigHls(cfg);
          inst.on(OrigHls.Events.FRAG_LOADED, () => { evs.fragLoaded = true; });
          inst.on(OrigHls.Events.FRAG_BUFFERED, () => { evs.fragBuffered = true; });
          inst.on(OrigHls.Events.ERROR, (_, d) => { if (d && d.fatal) evs.fatalErrs.push(d.details); });
          return inst;
        };
        window.Hls.Events = OrigHls.Events;
        window.Hls.isSupported = OrigHls.isSupported;
        om.mountOfflineIntoOriginalPlayer({
          id: 'dl_drs_77', key: 'dr_stone:ep_77_dub', title: 'Dr. Stone', slug: 'dr_stone',
          episode: 77, audioMode: 'dub', folderPath: 'OfflineAnime/dr_stone/ep_77_dub',
          dirPath: 'OfflineAnime/dr_stone/ep_77_dub', playlistFile: 'm.dat', format: 'hls_dat', formatVersion: 2,
        }, document.createElement('video'), {}, { render: () => {} }, () => {});
        const t0 = Date.now();
        while (Date.now() - t0 < 3000 && !(evs.fragLoaded && evs.fragBuffered)) {
          await new Promise((r) => setTimeout(r, 40));
        }
        window.Hls = OrigHls;
        om._fsPluginCache = null;
        window.Capacitor = savedCap;
        return JSON.stringify(evs);
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('registerPlugin playback check:', regPlayRes);
    assert.equal(regPlayRes.fragLoaded, true);
    assert.equal(regPlayRes.fragBuffered, true);
    assert.deepEqual(regPlayRes.fatalErrs, []);

    // 7. Hub -> Downloads totals (830.8 MB = 295.7 + 435.1 + 100.0), Delete (X), and Clear All
    const delRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        window.OmniverseSprintModules.SelfServiceHub.open('downloads');
        const before = {
          used: document.getElementById('omni-dl-used-badge')?.innerText || '',
          saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
        };
        document.querySelector('[data-dl-del="my_hero_academia:ep_89_dub"]')?.click();
        await new Promise((r) => setTimeout(r, 150));
        const afterOne = {
          used: document.getElementById('omni-dl-used-badge')?.innerText || '',
          saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
          deletedNative: window.__DELETED_NATIVE_IDS__.slice(),
        };
        document.getElementById('omni-dl-clear')?.click();
        document.getElementById('omni-dl-clear-confirm')?.click();
        await new Promise((r) => setTimeout(r, 150));
        const afterAll = {
          used: document.getElementById('omni-dl-used-badge')?.innerText || '',
          saved: document.getElementById('omni-dl-saved-count')?.innerText || '',
          cnt: window.OmniverseSprintModules.OfflineManager.getCompletedDownloads().length,
          clearedNative: window.__CLEARED_NATIVE__,
        };
        return JSON.stringify({ before, afterOne, afterAll });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('Delete / Clear All totals:', delRes);
    assert.ok(delRes.before.used.includes('830.8 MB') && delRes.before.saved.includes('3 saved'));
    assert.ok(delRes.afterOne.used.includes('535.1 MB') && delRes.afterOne.saved.includes('2 saved') && delRes.afterOne.deletedNative.includes('dl_mha_89'));
    assert.ok(delRes.afterAll.used.includes('0 B') && delRes.afterAll.saved.includes('0 saved') && delRes.afterAll.cnt === 0 && delRes.afterAll.clearedNative === true);

    // 8. Live restart-free Offline <-> Online switching & debounced single-flight sync queue drain
    const netSyncRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const nsc = window.OmniverseSprintModules.NetSyncController;
        const om = window.OmniverseSprintModules.OfflineManager;
        const banner = document.getElementById('offline-status-banner');
        const states = [];
        nsc.onStateChange((ev) => states.push(ev));

        // 1. Offline boot state
        const offlineAtBoot = nsc.isOffline();
        const bannerVisibleAtBoot = Boolean(banner && !banner.classList.contains('hidden'));

        // 2. Enqueue pending episode progress while offline; confirm syncAllOffline refuses to send
        om.enqueueProgress({ title: 'Solo Mini Series', rowNumber: 22, mediaType: 'anime', nextEp: 2, durationMinutes: 24 });
        const qBefore = om.getQueue().length;
        const syncedWhileOffline = await om.syncAllOffline();

        // 3. Flaky reconnect (probe fails) stays offline!
        let onlineFlag = true;
        Object.defineProperty(navigator, 'onLine', { get: () => onlineFlag, configurable: true });
        window.__OMNI_NET_PROBE__ = async () => false;
        window.dispatchEvent(new Event('online'));
        await new Promise((r) => setTimeout(r, 900));
        const stillOfflineAfterFailedProbe = nsc.isOffline();
        const bannerStillVisibleAfterFail = Boolean(banner && !banner.classList.contains('hidden'));

        // 4. Real reconnect: mock MobileApiClient + google.script.run counter & fire rapid online + visibilitychange bursts
        let backendCalls = 0;
        const origMobile = window.MobileApiClient;
        window.MobileApiClient = Object.assign({}, origMobile || {}, {
          isConfigured: () => true,
          invoke: (action) => { backendCalls += 1; return new Promise((res) => setTimeout(() => res({ ok: true, action }), 40)); },
        });
        window.google = {
          script: {
            run: {
              withSuccessHandler(cb) {
                return {
                  withFailureHandler() {
                    return {
                      updateAnime: () => { backendCalls += 1; setTimeout(() => cb({ ok: true }), 40); },
                      updateMovie: () => { backendCalls += 1; setTimeout(() => cb({ ok: true }), 40); },
                      syncVerifiedWatchSummary: () => { backendCalls += 1; setTimeout(() => cb({ ok: true }), 40); },
                    };
                  },
                };
              },
            },
          },
        };
        window.__OMNI_NET_PROBE__ = async () => true;
        window.dispatchEvent(new Event('offline'));
        const bannerAfterOfflineEvt = Boolean(banner && !banner.classList.contains('hidden'));
        window.dispatchEvent(new Event('online'));
        await new Promise((r) => setTimeout(r, 100));
        window.dispatchEvent(new Event('online'));
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => setTimeout(r, 1100));
        window.MobileApiClient = origMobile;

        const onlineAfterReconnect = !nsc.isOffline();
        const bannerHiddenAfterReconnect = Boolean(banner && banner.classList.contains('hidden'));
        const qAfter = om.getQueue().length;
        // 5. Re-offline toggle works immediately without restart
        onlineFlag = false;
        window.dispatchEvent(new Event('offline'));
        const backOfflineImmediate = nsc.isOffline() && Boolean(banner && !banner.classList.contains('hidden'));

        return JSON.stringify({
          offlineAtBoot, bannerVisibleAtBoot, qBefore, syncedWhileOffline,
          stillOfflineAfterFailedProbe, bannerStillVisibleAfterFail,
          bannerAfterOfflineEvt, onlineAfterReconnect, bannerHiddenAfterReconnect,
          qAfter, backendCalls, backOfflineImmediate, states,
        });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('Live NetSyncController E2E:', netSyncRes);
    assert.equal(netSyncRes.offlineAtBoot, true);
    assert.equal(netSyncRes.bannerVisibleAtBoot, true);
    assert.equal(netSyncRes.qBefore, 1);
    assert.equal(netSyncRes.syncedWhileOffline, 0);
    assert.equal(netSyncRes.stillOfflineAfterFailedProbe, true);
    assert.equal(netSyncRes.bannerStillVisibleAfterFail, true);
    assert.equal(netSyncRes.bannerAfterOfflineEvt, true);
    assert.equal(netSyncRes.onlineAfterReconnect, true);
    assert.equal(netSyncRes.bannerHiddenAfterReconnect, true);
    assert.equal(netSyncRes.qAfter, 0);
    assert.ok(netSyncRes.backendCalls >= 1, 'Expected reconnect flush to invoke backend');
    assert.equal(netSyncRes.backOfflineImmediate, true);

    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v1.4.19 Dual-Environment E2E: shell v1.2.1 (NO Filesystem -> IndexedDB download + reload + playback + Ep 1/8 + Delete) + new APK (FS probe) + 360px error wrap', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-dual-env-'));
  const makeTs = (colorHex, outName) => {
    const p = path.join(tmpDir, outName);
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=${colorHex}:s=160x90:r=15:d=1`,
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
      '-shortest',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k',
      '-f', 'mpegts',
      p,
    ]);
    return fs.readFileSync(p);
  };
  const ts0 = makeTs('0x223344', 's0.ts');
  const ts1 = makeTs('0x335577', 's1.ts');
  const aesKey = crypto.randomBytes(16);
  const encSeg = (buf, seq) => {
    const iv = Buffer.alloc(16, 0);
    iv.writeUInt32BE(seq, 12);
    const c = crypto.createCipheriv('aes-128-cbc', aesKey, iv);
    return Buffer.concat([c.update(buf), c.final()]);
  };
  const enc0 = encSeg(ts0, 0);
  const enc1 = encSeg(ts1, 1);

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/media/plain.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:1.0,\nplain_0.ts\n#EXTINF:1.0,\nplain_1.ts\n#EXT-X-ENDLIST\n');
      return;
    }
    if (reqPath === '/media/plain_0.ts') { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(ts0); return; }
    if (reqPath === '/media/plain_1.ts') { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(ts1); return; }
    if (reqPath === '/media/aes.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-KEY:METHOD=AES-128,URI="aes.key"\n#EXTINF:1.0,\naes_0.ts\n#EXTINF:1.0,\naes_1.ts\n#EXT-X-ENDLIST\n');
      return;
    }
    if (reqPath === '/media/aes.key') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(aesKey); return; }
    if (reqPath === '/media/aes_0.ts') { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(enc0); return; }
    if (reqPath === '/media/aes_1.ts') { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(enc1); return; }
    if (reqPath === '/media/en.srt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('1\n00:00:00,000 --> 00:00:02,000\nHello offline SUB!\n'); return; }
    if (reqPath === '/media/sub_master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.srt"\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360,SUBTITLES="subs"\nplain.m3u8\n');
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

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-dual-chr-'));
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
        if (m) { clearTimeout(timer); resolve(m[1]); }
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
        if (reqUrl.startsWith(`http://127.0.0.1:${port}/`)) {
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
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true }, sessionId);
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);

    // Exact shell v1.2.1 simulation: NO Filesystem, NO registerPlugin!
    const seedV121 = `(() => {
      const boot = {
        ok: true, domain: 'anime', fetched_at: new Date().toISOString(),
        user: { gmail: 'v121@test.local', name: 'Shell v1.2.1 User', role: 'user' },
        kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 1, hours_watched: 0.4, active_series: 1, average_rating: 8.5 },
        capacity: { used_slots: 1, total_slots: 69, reserved_remaining: 17 },
        records: [
          { row_number: 22, name: 'Solo Mini Series', status: 'Ongoing', episode_watching_now: 1, episodes_in_season: 8, progress_percent: 13, rating: 8.5, genre: 'Action' },
        ],
      };
      if (!localStorage.getItem('omniverse_bootstrap_cache_v1')) {
        localStorage.setItem('omniverse_bootstrap_cache_v1', JSON.stringify({ savedAt: Date.now(), data: boot }));
        localStorage.setItem('lucifer_mobile_session_token', 'tok_v121');
        localStorage.setItem('omni_swr_v2:s2:anon:ui_state', JSON.stringify({
          savedAt: Date.now(), ttlMs: 999999999,
          data: { domain: 'anime', tab: 'watchlist', watchlistFilter: 'All', updatedAt: Date.now() },
        }));
      }
      // Exact plugin list reported by the user's phone screenshot!
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          CapacitorUpdater: {},
          AppUpdater: {},
          OfflineDownloader: {},
          CapacitorCookies: {},
          WebView: {},
          Preferences: {},
        },
      };
    })();`;
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: seedV121 }, sessionId);
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` }, sessionId);
    await new Promise((r) => setTimeout(r, 500));

    // Download BOTH unencrypted+SRT subtitle (Ep 1) & AES-128 without subtitles (Ep 2) via IDB backend on shell v1.2.1!
    const dlIdb = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const backend = await om.selectStorageBackend(true);
        const masterTxt = await (await fetch('http://127.0.0.1:${port}/media/sub_master.m3u8')).text();
        const aesTxt = await (await fetch('http://127.0.0.1:${port}/media/aes.m3u8')).text();
        const spec1 = om.buildDownloadSpec({ title: 'Solo Mini Series', episode: 1, audioMode: 'sub', rowNumber: 22 });
        const spec2 = om.buildDownloadSpec({ title: 'Solo Mini Series', episode: 2, audioMode: 'sub', rowNumber: 22 });
        const m1 = await om.downloadHlsToIdb({
          url: 'http://127.0.0.1:${port}/media/sub_master.m3u8', format: 'hls', manifestText: masterTxt,
          subtitles: [{ url: 'http://127.0.0.1:${port}/media/en.srt', label: 'English', lang: 'en', format: 'srt' }],
        }, spec1.id);
        await om.registerCompletedDownload({
          id: spec1.id, title: 'Solo Mini Series', slug: spec1.slug, episode: 1, totalEpisodes: 0,
          audioMode: 'sub', rowNumber: 22, storageBackend: backend, storage: 'idb', chunkPrefix: spec1.id + '::',
          format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', subtitles: m1.subtitles, totalBytes: m1.totalBytes,
        });
        const m2 = await om.downloadHlsToIdb({ url: 'http://127.0.0.1:${port}/media/aes.m3u8', format: 'hls', manifestText: aesTxt }, spec2.id);
        await om.registerCompletedDownload({
          id: spec2.id, title: 'Solo Mini Series', slug: spec2.slug, episode: 2, totalEpisodes: 8,
          audioMode: 'sub', rowNumber: 22, storageBackend: backend, storage: 'idb', chunkPrefix: spec2.id + '::',
          format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', subtitles: m2.subtitles, totalBytes: m2.totalBytes,
        });
        const savedVtt = await om.idbGetChunk(spec1.id + '::sub_0.vtt');
        const assVtt = om.convertToWebVtt('[Script Info]\\nDialogue: 0,0:00:01.20,0:00:03.50,Default,,0,0,0,,{\\\\i1}ASS line\\\\Ntwo', 'track.ass');
        return JSON.stringify({ backend, count: om.getCompletedDownloads().length, b1: m1.totalBytes, b2: m2.totalBytes, subs1: m1.subtitles, subs2: m2.subtitles, savedVtt, assVtt });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('shell v1.2.1 IDB download:', dlIdb);
    assert.equal(dlIdb.backend, 'idb', 'shell v1.2.1 without Filesystem must select idb');
    assert.equal(dlIdb.count, 2);
    assert.ok(dlIdb.b1 > 1000 && dlIdb.b2 > 1000);
    assert.equal(dlIdb.subs1.length, 1);
    assert.equal(dlIdb.subs1[0].file, 'sub_0.vtt');
    assert.ok(dlIdb.savedVtt && dlIdb.savedVtt.startsWith('WEBVTT') && dlIdb.savedVtt.includes('00:00:00.000 --> 00:00:02.000') && dlIdb.savedVtt.includes('Hello offline SUB!'));
    assert.ok(dlIdb.assVtt.startsWith('WEBVTT') && dlIdb.assVtt.includes('00:00:01.200 --> 00:00:03.500') && dlIdb.assVtt.includes('ASS line\ntwo'));
    assert.equal(dlIdb.subs2.length, 0);

    // FULL OFFLINE RELOAD (simulates app force-close & Airplane Mode reopen on shell v1.2.1!)
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` }, sessionId);
    await new Promise((r) => setTimeout(r, 600));

    const playIdb = async (ep) => JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const local = om.getLocalEpisode('Solo Mini Series', ${ep}, 'sub');
        const evs = { parsed: false, fragLoaded: false, fragBuffered: false, fatalErrs: [], loadSrcs: [] };
        const OrigHls = window.Hls;
        window.Hls = function(cfg) {
          const inst = new OrigHls(cfg);
          const origLoad = inst.loadSource.bind(inst);
          inst.loadSource = (u) => { evs.loadSrcs.push(String(u)); return origLoad(u); };
          inst.on(OrigHls.Events.MANIFEST_PARSED, () => { evs.parsed = true; });
          inst.on(OrigHls.Events.FRAG_LOADED, () => { evs.fragLoaded = true; });
          inst.on(OrigHls.Events.FRAG_BUFFERED, () => { evs.fragBuffered = true; });
          inst.on(OrigHls.Events.ERROR, (_, d) => { if (d && d.fatal) evs.fatalErrs.push(d.details); });
          return inst;
        };
        window.Hls.Events = OrigHls.Events;
        window.Hls.isSupported = OrigHls.isSupported;
        om.playOffline(local);
        const t0 = Date.now();
        let ready = 0, dur = 0;
        while (Date.now() - t0 < 5000) {
          const v = document.getElementById('watch-video');
          if (v && v.readyState >= 2 && v.duration > 0) {
            ready = v.readyState; dur = v.duration;
            if (evs.parsed && evs.fragLoaded && evs.fragBuffered) break;
          }
          await new Promise((r) => setTimeout(r, 40));
        }
        window.Hls = OrigHls;
        const header = document.getElementById('watch-player-content')?.querySelector('.watch-title-text')?.innerText || '';
        const errTxt = document.getElementById('watch-player-content')?.querySelector('.alert-error')?.innerText || '';
        await new Promise((r) => setTimeout(r, 80));
        const vid = document.getElementById('watch-video');
        const allTrackEls = vid ? [...vid.querySelectorAll('track')] : [];
        const trackEls = vid ? [...vid.querySelectorAll('track[data-omni-offline-sub="1"]')] : [];
        const trackSrcs = trackEls.map((t) => String(t.getAttribute('src') || ''));
        const trackKinds = trackEls.map((t) => String(t.getAttribute('kind') || ''));
        const hasDeadEmptyTrack = allTrackEls.some((t) => !String(t.getAttribute('src') || '').trim());
        const blobMime = trackSrcs[0] ? await fetch(trackSrcs[0]).then((r) => r.headers.get('content-type') || '').catch(() => '') : '';
        const modeBefore = (trackEls[0] && trackEls[0].track) ? trackEls[0].track.mode : ((vid && vid.textTracks && vid.textTracks.length) ? vid.textTracks[0].mode : '');
        const tOff = om.toggleOfflineSubtitles(vid, false);
        const modeOff = (trackEls[0] && trackEls[0].track) ? trackEls[0].track.mode : ((vid && vid.textTracks && vid.textTracks.length) ? vid.textTracks[0].mode : '');
        const tOn = om.toggleOfflineSubtitles(vid, true);
        const modeOn = (trackEls[0] && trackEls[0].track) ? trackEls[0].track.mode : ((vid && vid.textTracks && vid.textTracks.length) ? vid.textTracks[0].mode : '');
        const subNotice = document.getElementById('omni-offline-sub-notice')?.textContent || '';
        window.OmniverseModules.Player.Engine.close(false);
        return JSON.stringify({ backend: local.storageBackend, ready, dur, evs, header, errTxt, allTrackCount: allTrackEls.length, trackCount: trackEls.length, trackKinds, hasDeadEmptyTrack, blobMime, trackSrcs, modeBefore, modeOff, modeOn, tOff, tOn, subNotice });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);

    const p1 = await playIdb(1);
    const p2 = await playIdb(2);
    console.log('shell v1.2.1 IDB plain Ep 1 (with SUB):', p1);
    console.log('shell v1.2.1 IDB AES-128 Ep 2 (no SUB):', p2);
    assert.equal(p1.backend, 'idb');
    assert.ok(p1.ready >= 2 && p1.dur > 0 && p1.evs.fragLoaded && p1.evs.fragBuffered);
    assert.deepEqual(p1.evs.fatalErrs, []);
    assert.equal(p1.errTxt, '');
    assert.ok(p1.header.includes('Ep 1/8'), `Expected true total Ep 1/8 from cached watchlist, got: ${p1.header}`);
    assert.equal(p1.trackCount, 1, 'Ep 1 must attach offline <track> element');
    assert.equal(p1.allTrackCount, 1, 'Ep 1 must NOT leave any stale empty <track src=""> elements');
    assert.equal(p1.hasDeadEmptyTrack, false, 'No empty <track src=""> may be rendered');
    assert.equal(p1.trackKinds[0], 'subtitles', 'Offline track must have kind="subtitles"');
    assert.ok(p1.trackSrcs[0].startsWith('blob:'), `Offline track must use blob: URL, got: ${p1.trackSrcs[0]}`);
    assert.ok(p1.blobMime.includes('text/vtt'), `Offline track blob must be text/vtt, got: ${p1.blobMime}`);
    assert.equal(p1.modeBefore, 'showing');
    assert.equal(p1.modeOff, 'hidden');
    assert.equal(p1.modeOn, 'showing');
    assert.ok(p2.ready >= 2 && p2.dur > 0 && p2.evs.fragLoaded && p2.evs.fragBuffered);
    assert.deepEqual(p2.evs.fatalErrs, []);
    assert.ok(p2.evs.loadSrcs[0].startsWith('https://offline.lucifer.local/'));
    assert.equal(p2.trackCount, 0);
    assert.equal(p2.tOff.reason, 'no_offline_sub');
    assert.equal(p2.subNotice, 'No offline SUB saved');

    // 360px Mobile CSS Overflow Check on REAL rendered legacy error card
    const wrapRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        let legacyMsg = '';
        try { await om.resolveOfflineEpisodeSource({ id: 'dl_old_legacy_no_chunks', title: 'Old Show', episode: 1, audioMode: 'sub' }); } catch (e) { legacyMsg = e.message; }
        await om.registerCompletedDownload({
          id: 'dl_old_legacy_no_chunks', title: 'Old Show', slug: 'old_show', episode: 1, totalEpisodes: 8,
          audioMode: 'sub', storageBackend: 'fs', storage: 'fs_data', folderPath: 'OfflineAnime/old_show/ep_1_sub',
          format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', totalBytes: 1024,
        });
        om.playOffline(om.getLocalEpisode('Old Show', 1, 'sub'));
        await new Promise((r) => setTimeout(r, 200));
        const ov = document.querySelector('#watch-player-content .player-loading-overlay');
        const al = document.querySelector('#watch-player-content .alert-error');
        const renderedErr = al ? al.innerText : '';
        // Also measure with an ultra-long unbreakable diagnostic string at 360px!
        if (al) {
          const msgDiv = al.querySelector('div');
          if (msgDiv) msgDiv.textContent = '[stage=manifest, details=Offline_storage_plugin_unavailable_AppUpdater,OfflineDownloader,CapacitorCookies,WebView,Preferences;registerPlugin=false]';
        }
        await new Promise((r) => setTimeout(r, 30));
        const res = {
          legacyMsg,
          renderedErr,
          ovScrollW: ov ? ov.scrollWidth : -1, ovClientW: ov ? ov.clientWidth : -1,
          alScrollW: al ? al.scrollWidth : -1, alClientW: al ? al.clientWidth : -1,
        };
        window.OmniverseModules.Player.Engine.close(false);
        await om.deleteEpisode('old_show:ep_1_sub');
        return JSON.stringify(res);
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('360px wrap & legacy msg:', wrapRes);
    assert.ok(wrapRes.legacyMsg.includes('Saved with older format'), wrapRes.legacyMsg);
    assert.ok(wrapRes.renderedErr.includes('Saved with older format'), wrapRes.renderedErr);
    assert.ok(wrapRes.alClientW > 0 && wrapRes.alScrollW <= wrapRes.alClientW + 1, `alert-error overflows at 360px: ${wrapRes.alScrollW} > ${wrapRes.alClientW}`);
    assert.ok(wrapRes.ovClientW > 0 && wrapRes.ovScrollW <= wrapRes.ovClientW + 1, `overlay overflows at 360px: ${wrapRes.ovScrollW} > ${wrapRes.ovClientW}`);

    // Delete / Clear All on IDB leaves 0 saved & 0 B used
    const clrRes = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        await om.deleteEpisode('solo_mini_series:ep_1_sub');
        const after1 = om.getCompletedDownloads().length;
        await om.clearAll();
        const afterAll = om.getCompletedDownloads().length;
        const left = await om.idbGetChunk('dl_solo_mini_series_ep_2_sub::m.dat');
        return JSON.stringify({ after1, afterAll, totalBytes: om._totalBytes, left });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('shell v1.2.1 IDB delete/clear:', clrRes);
    assert.equal(clrRes.after1, 1);
    assert.equal(clrRes.afterAll, 0);
    assert.equal(clrRes.totalBytes, 0);
    assert.equal(clrRes.left, null);

    // New APK (v1.4.18+) Simulation: live Filesystem write/read/delete probe selects 'fs'
    const fsSim = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        const mem = new Map();
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: {
            Filesystem: {
              writeFile: ({ path, data }) => { mem.set(path, String(data)); return Promise.resolve({ uri: 'file://' + path }); },
              readFile: ({ path }) => mem.has(path) ? Promise.resolve({ data: mem.get(path) }) : Promise.reject(new Error('missing')),
              deleteFile: ({ path }) => { mem.delete(path); return Promise.resolve(); },
              rmdir: ({ path }) => { for (const k of [...mem.keys()]) { if (k.startsWith(path)) mem.delete(k); } return Promise.resolve(); },
            },
          },
        };
        const backend = await om.selectStorageBackend(true);
        const plainTxt = await (await fetch('http://127.0.0.1:${port}/media/plain.m3u8')).text();
        const meta = await om.downloadHlsToFs({ url: 'http://127.0.0.1:${port}/media/plain.m3u8', format: 'hls', manifestText: plainTxt }, 'OfflineAnime/fs_show/ep_1_sub');
        await om.registerCompletedDownload({
          id: 'dl_fs_show_ep_1_sub', title: 'FS Show', slug: 'fs_show', episode: 1, totalEpisodes: 12,
          audioMode: 'sub', storageBackend: backend, storage: 'fs_data',
          folderPath: 'OfflineAnime/fs_show/ep_1_sub', dirPath: 'OfflineAnime/fs_show/ep_1_sub',
          format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', totalBytes: meta.totalBytes,
        });
        const src = await om.resolveOfflineEpisodeSource(om.getLocalEpisode('FS Show', 1, 'sub'));
        await om.clearAll();
        return JSON.stringify({ backend, srcBackend: src.backend, hasM3u8: src.rawM3u8.startsWith('#EXTM3U'), countAfterClear: om.getCompletedDownloads().length });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('New APK (FS probe) check:', fsSim);
    assert.equal(fsSim.backend, 'fs');
    assert.equal(fsSim.srcBackend, 'fs');
    assert.equal(fsSim.hasM3u8, true);
    assert.equal(fsSim.countAfterClear, 0);

    // Cold Boot -> ALWAYS Dashboard (preserving downloadsIndex) + Background Resume -> Keeps Discover
    const navCheck = JSON.parse((await cdp('Runtime.evaluate', {
      expression: `(async () => {
        const om = window.OmniverseSprintModules.OfflineManager;
        await om.registerCompletedDownload({
          id: 'dl_keep_me_ep_1_sub', title: 'Keep Me', slug: 'keep_me', episode: 1, totalEpisodes: 12,
          audioMode: 'sub', storageBackend: 'idb', storage: 'idb', chunkPrefix: 'dl_keep_me_ep_1_sub::',
          format: 'hls_dat', formatVersion: 2, playlistFile: 'm.dat', totalBytes: 2048,
        });
        // Persist previously closed tab = discover
        window.OmniDBCache.saveUiState({ domain: 'anime', tab: 'discover', watchlistFilter: 'All' });
        const coldState = { domain: 'anime', tab: 'discover', watchlistFilter: 'All', loading: true, loadError: null, domainData: { anime: {} } };
        om.hydrateColdStart(coldState, { readBootstrap: () => null }, { getCacheKey: () => 'k' }, (x) => x);
        const coldTab = coldState.tab;
        const keptDownloads = om.getCompletedDownloads().length;
        // Now simulate user switching to Discover, backgrounding, and resuming via visibilitychange + appStateChange
        const discBtn = document.querySelector('[data-tab-btn="discover"]');
        if (discBtn) discBtn.click();
        await new Promise((r) => setTimeout(r, 50));
        const beforeResumeActive = document.querySelector('.nav-btn.active')?.getAttribute('data-tab-btn') || '';
        document.dispatchEvent(new Event('visibilitychange'));
        const appPl = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
        if (appPl && typeof appPl.emit === 'function') appPl.emit('appStateChange', { isActive: true });
        await new Promise((r) => setTimeout(r, 50));
        const afterResumeActive = document.querySelector('.nav-btn.active')?.getAttribute('data-tab-btn') || '';
        await om.deleteEpisode('keep_me:ep_1_sub');
        return JSON.stringify({ coldTab, keptDownloads, beforeResumeActive, afterResumeActive });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId)).result.value);
    console.log('Cold boot & resume tab check:', navCheck);
    assert.equal(navCheck.coldTab, 'dashboard', 'Cold boot must always land on Dashboard even if ui_state saved discover');
    assert.equal(navCheck.keptDownloads, 1, 'Cold boot must preserve cached downloadsIndex');
    assert.equal(navCheck.beforeResumeActive, 'discover', 'User must be on Discover before backgrounding');
    assert.equal(navCheck.afterResumeActive, 'discover', 'Background resume must stay on Discover');

    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
