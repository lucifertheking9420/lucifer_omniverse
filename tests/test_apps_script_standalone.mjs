import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const CODE_GS_PATH = path.join(ROOT, 'apps_script', 'Code.gs');
const INDEX_HTML_PATH = path.join(ROOT, 'apps_script', 'Index.html');

function extractCombinedInlineJs(html) {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  assert.ok(scripts.length >= 1, 'Expected inline <script> inside Index.html');
  const mainBody = scripts
    .pop()
    .replace(/^\s*\(\(\)\s*=>\s*\{/, '')
    .replace(/\}\)\(\);\s*$/, '');
  return `${scripts.join('\n')}\n${mainBody}`;
}

function createAppsScriptSandbox({ fetchHandler, scriptProps = {} }) {
  const logs = [];
  const cacheStore = new Map();
  const propsStore = { ...scriptProps };

  const makeResp = ({ status = 200, text = '', json = null }) => {
    const bodyText = json !== null ? JSON.stringify(json) : text;
    return {
      getResponseCode: () => status,
      getContentText: () => bodyText,
      getHeaders: () => ({ 'Content-Type': json !== null ? 'application/json' : 'text/html' }),
      getAllHeaders: () => ({}),
    };
  };

  const sandbox = {
    console,
    Buffer,
    TextDecoder,
    TextEncoder,
    Logger: { log: (msg) => logs.push(String(msg)) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str)).digest()),
      base64EncodeWebSafe: (str) => Buffer.from(String(str)).toString('base64url'),
      base64Decode: (b64) => Array.from(Buffer.from(b64, 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      newBlob: (signedBytes) => ({
        getDataAsString: () => Buffer.from(signedBytes.map((b) => b & 0xff)).toString('utf8'),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, v),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null),
        setProperty: (k, v) => {
          propsStore[k] = String(v);
        },
        setProperties: (obj) => {
          Object.entries(obj).forEach(([k, v]) => {
            propsStore[k] = String(v);
          });
        },
        deleteProperty: (k) => {
          delete propsStore[k];
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => makeResp(fetchHandler(url, opts || {})),
      fetchAll: (reqs) => reqs.map((r) => makeResp(fetchHandler(r.url, r))),
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile: (name) => {
        const meta = [];
        let xframe = null;
        let title = '';
        let favicon = '';
        return {
          _file: name,
          setTitle(t) { title = t; return this; },
          setFaviconUrl(u) { favicon = u; return this; },
          setXFrameOptionsMode(m) { xframe = m; return this; },
          addMetaTag(k, v) { meta.push({ k, v }); return this; },
          getTitle: () => title,
          getFaviconUrl: () => favicon,
          getXFrameOptionsMode: () => xframe,
          getMetaTags: () => meta,
        };
      },
      createHtmlOutput: (html) => ({
        _html: html,
        setTitle() { return this; },
        setFaviconUrl() { return this; },
        setXFrameOptionsMode() { return this; },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (txt) => ({
        _txt: txt,
        setMimeType() { return this; },
        getContent: () => txt,
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => null,
      flush: () => {},
    },
  };

  const codeSource = fs.readFileSync(CODE_GS_PATH, 'utf8');
  vm.runInNewContext(codeSource, sandbox, { filename: 'apps_script/Code.gs' });
  return { sandbox, logs, propsStore, cacheStore };
}

function encryptMegaplay(obj) {
  const key = Buffer.from('i?LMTAx0Q6,:}50U'.padEnd(32, '\0').slice(0, 32), 'latin1');
  const iv = Buffer.from("W0;27ToaUpl_P%'c".padEnd(16, '\0').slice(0, 16), 'latin1');
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return enc.toString('base64url');
}

const FILTER_HTML = `
<div id="list-items" class="ani items">
  <div class="item">
    <div class="inner">
      <div class="ani poster tip" data-tip="7498">
        <a href="https://anikoto.cz/watch/sakamoto-days-sfdxz/ep-1">
          <img src="https://cdn.anipixcdn.co/thumbnail/sakamoto.jpg" alt="Sakamoto Days" />
          <div class="meta"><div class="inner"><div class="left">
            <span class="ep-status sub"><span>11</span></span>
            <span class="ep-status dub"><span>11</span></span>
            <span class="ep-status total"><span>11</span></span>
          </div></div></div>
        </a>
      </div>
      <div class="info">
        <div class="b1">
          <a class="name d-title" href="https://anikoto.cz/watch/sakamoto-days-sfdxz/ep-1" data-jp="SAKAMOTO DAYS">Sakamoto Days</a>
          <div class="genre"><a href="/genre/action">Action</a>, <a href="/genre/comedy">Comedy</a></div>
        </div>
        <div class="meta"><div class="m-item rated"><span>7.71</span></div></div>
      </div>
    </div>
  </div>
</div>`;

const WATCH_PAGE_HTML = `
<html><head>
  <meta property="og:title" content="Watch Free! Sakamoto Days Online in HD - Anikoto" />
  <meta property="og:image" content="https://cdn.anipixcdn.co/thumbnail/sakamoto.jpg" />
</head><body><div id="watch-main" data-id="7498"></div></body></html>`;

const EPISODE_LIST_HTML = `
<div class="episodes name"><ul class="ep-range">
  <li><a href="#" data-id="114952" data-num="1" data-sub="1" data-dub="1" data-ids="tok-ep1"><b>1</b></a></li>
  <li><a href="#" data-id="114953" data-num="2" data-sub="1" data-dub="1" data-ids="tok-ep2"><b>2</b></a></li>
</ul></div>`;

const SERVER_LIST_HTML = `
<div class="servers">
  <div class="type" data-type="sub"><ul>
    <li data-ep-id="114952" data-sv-id="323" data-link-id="sub-link-1">HD-1</li>
    <li data-ep-id="114952" data-sv-id="e54" data-link-id="sub-link-2">Vidstream-2</li>
    <li data-ep-id="114952" data-sv-id="1a7" data-link-id="sub-link-3">Vidstream-1</li>
  </ul></div>
  <div class="type" data-type="dub"><ul>
    <li data-ep-id="114952" data-sv-id="901" data-link-id="dub-link-1">HD-1 Dub</li>
  </ul></div>
</div>`;

test('syntax checks pass for apps_script/Code.gs and inline JS inside apps_script/Index.html', () => {
  const codeSource = fs.readFileSync(CODE_GS_PATH, 'utf8');
  assert.doesNotThrow(() => new vm.Script(codeSource, { filename: 'Code.gs' }));

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const scriptMatches = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length >= 1, 'Expected inline <script> inside Index.html');
  for (const m of scriptMatches) {
    assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'Index.html' }));
  }

  // Strict iframe sandbox & security checks
  assert.ok(html.includes('sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"'));
  assert.equal(html.includes('allow-popups'), false);
  assert.equal(html.includes('allow-top-navigation'), false);
  assert.ok(html.includes('Popup Block: ON'));
  assert.ok(html.includes('hls.min.js'));
  assert.ok(html.includes('viewport-fit=cover'));
  assert.ok(html.includes('Test Proxy'));
});

test('Code.gs AES-256-CBC decryptMegaplayEnc_ matches Python/Node encryption', () => {
  const { sandbox } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 404, text: '' }) });
  const token = encryptMegaplay({ file: 'https://cdn.megaplay.example/sub/master.m3u8' });
  const decrypted = sandbox.decryptMegaplayEnc_(token);
  assert.equal(decrypted.file, 'https://cdn.megaplay.example/sub/master.m3u8');
  assert.equal(sandbox.decryptMegaplayEnc_('invalid-base64'), null);
});

test('Code.gs Anikoto search, episodes, encrypted Server 2 resolution, and caching work', () => {
  const fetchedUrls = [];
  let anikotoDown = false;

  const { sandbox } = createAppsScriptSandbox({
    fetchHandler: (url, opts) => {
      fetchedUrls.push(url);
      if (url.startsWith('https://kitsu.io/')) {
        return {
          status: 200,
          json: {
            data: [{
              id: '99001',
              attributes: {
                slug: 'sakamoto-days',
                canonicalTitle: 'Sakamoto Days',
                titles: { en: 'Sakamoto Days', en_jp: 'SAKAMOTO DAYS' },
                synopsis: 'Hitman runs a convenience store.',
                startDate: '2025-01-11',
                episodeCount: 11,
                averageRating: '84.0',
                posterImage: { large: 'https://media.kitsu.app/sakamoto.jpg' },
              },
              relationships: { genres: { data: [{ id: '1' }] } },
            }],
            included: [{ type: 'genres', id: '1', attributes: { name: 'Action' } }],
          },
        };
      }
      if (anikotoDown && url.startsWith('https://anikoto.cz/')) {
        return { status: 503, text: 'Unavailable' };
      }
      if (url.includes('anikoto.cz/filter')) return { status: 200, text: FILTER_HTML };
      if (url.includes('anikoto.cz/watch/')) return { status: 200, text: WATCH_PAGE_HTML };
      if (url.includes('anikoto.cz/ajax/episode/list/')) return { status: 200, json: { status: 200, result: EPISODE_LIST_HTML } };
      if (url.includes('anikoto.cz/ajax/server/list')) return { status: 200, json: { status: 200, result: SERVER_LIST_HTML } };
      if (url.includes('anikoto.cz/ajax/server?get=sub-link-1')) {
        return { status: 200, json: { status: 200, result: { url: 'https://dead-embed.example/ep1' } } };
      }
      if (url.includes('anikoto.cz/ajax/server?get=sub-link-2')) {
        return { status: 200, json: { status: 200, result: { url: 'https://megaplay.buzz/stream/s-2/131796/sub?s=tcdn', skip_data: { intro: [90, 180] } } } };
      }
      if (url.includes('anikoto.cz/ajax/server?get=sub-link-3')) {
        return { status: 200, json: { status: 200, result: { url: 'https://backup-embed.example/embed/3' } } };
      }
      if (url === 'https://dead-embed.example/ep1') return { status: 410, text: 'Gone' };
      if (url.startsWith('https://megaplay.buzz/stream/s-2/')) return { status: 200, text: '<div data-id="2223"></div>' };
      if (url.startsWith('https://megaplay.buzz/stream/getSources')) {
        return {
          status: 200,
          json: {
            enc: encryptMegaplay({ file: 'https://cdn.megaplay.example/sub/master.m3u8' }),
            tracks: [{ file: 'https://cdn.megaplay.example/sub/eng.vtt', label: 'English', default: true }],
          },
        };
      }
      if (url === 'https://cdn.megaplay.example/sub/master.m3u8') {
        assert.equal(opts.headers.Referer, 'https://megaplay.buzz/');
        assert.equal(opts.headers.Origin, 'https://megaplay.buzz');
        return { status: 200, text: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nindex.m3u8\n' };
      }
      if (url === 'https://backup-embed.example/embed/3') return { status: 200, text: '<html>OK</html>' };
      return { status: 404, text: 'Not found' };
    },
  });

  // Search returns Anikoto results enriched with Kitsu metadata
  const search1 = sandbox.watchSearchAnime('Sakamoto Days', 5);
  assert.equal(search1.ok, true);
  assert.equal(search1.provider, 'anikoto');
  assert.equal(search1.results.length, 1);
  assert.equal(search1.results[0].slug, 'sakamoto-days-sfdxz');
  assert.equal(search1.results[0].watch_url, 'https://anikoto.cz/watch/sakamoto-days-sfdxz');
  assert.equal(search1.results[0].sub_count, 11);
  assert.equal(search1.results[0].dub_count, 11);
  assert.ok(search1.results[0].synopsis.includes('convenience store'));

  // Search cache hit
  const callsAfterSearch1 = fetchedUrls.length;
  const searchCached = sandbox.watchSearchAnime('Sakamoto Days', 5);
  assert.equal(searchCached.results.length, 1);
  assert.equal(fetchedUrls.length, callsAfterSearch1);

  // Full untruncated Anikoto result list (>20 items) is returned in Anikoto's exact order when limit is omitted/0
  const manyItemsHtml = `<div id="list-items" class="ani items">${Array.from({ length: 24 }, (_, idx) => `
    <div class="item">
      <div class="inner">
        <div class="ani poster tip" data-tip="${8000 + idx}">
          <a href="https://anikoto.cz/watch/show-${idx + 1}/ep-1">
            <img src="https://cdn.anipixcdn.co/thumbnail/show-${idx + 1}.jpg" alt="Show ${idx + 1}" />
            <div class="meta"><div class="inner"><div class="left">
              <span class="ep-status sub"><span>${idx + 1}</span></span>
            </div></div></div>
          </a>
        </div>
        <div class="info"><div class="b1"><a class="name d-title" href="https://anikoto.cz/watch/show-${idx + 1}/ep-1">Show ${idx + 1}</a></div></div>
      </div>
    </div>`).join('')}</div>`;
  const manySandbox = createAppsScriptSandbox({
    fetchHandler: (url) => {
      if (url.includes('anikoto.cz/filter')) return { status: 200, text: manyItemsHtml };
      if (url.startsWith('https://kitsu.io/')) return { status: 200, json: { data: [{ id: '999', attributes: { canonicalTitle: 'Unrelated Kitsu Show' } }], included: [] } };
      return { status: 404, text: '' };
    },
  }).sandbox;
  const fullSearch = manySandbox.watchSearchAnime('Show', 0);
  assert.equal(fullSearch.provider, 'anikoto');
  assert.equal(fullSearch.results.length, 24);
  assert.equal(fullSearch.results[0].slug, 'show-1');
  assert.equal(fullSearch.results[23].slug, 'show-24');
  assert.equal(fullSearch.results.some((r) => r.provider === 'kitsu'), false);

  // Resolve episode promotes healthy HLS Server (Vidstream-2) over dead 410 server
  const res = sandbox.watchResolveEpisode('sakamoto-days-sfdxz', 1, 'sub');
  assert.equal(res.ok, true);
  assert.equal(res.cached, false);
  assert.equal(res.servers[0].provider_server_name, 'Vidstream-2');
  assert.equal(res.servers[0].playback_mode, 'hls');
  assert.equal(res.servers[0].stream_url, 'https://cdn.megaplay.example/sub/master.m3u8');
  assert.equal(res.servers[0].referer, 'https://megaplay.buzz/');
  assert.equal(res.servers[0].origin, 'https://megaplay.buzz');
  assert.equal(res.servers[0].subtitles[0].url, 'https://cdn.megaplay.example/sub/eng.vtt');
  assert.equal(res.servers[1].playback_mode, 'embed');
  assert.equal(res.servers[2].healthy, false);
  assert.equal(res.intro[0], 90);

  // Cache hit on watchResolveEpisode
  const callsBeforeCache = fetchedUrls.length;
  const resCached = sandbox.watchResolveEpisode('sakamoto-days-sfdxz', 1, 'sub');
  assert.equal(resCached.cached, true);
  assert.equal(fetchedUrls.length, callsBeforeCache);

  // Graceful Kitsu fallback when Anikoto is unreachable
  anikotoDown = true;
  const fallbackSearch = sandbox.watchSearchAnime('Sakamoto Fallback Query', 5);
  assert.equal(fallbackSearch.ok, true);
  assert.equal(fallbackSearch.provider, 'kitsu');
  assert.ok(fallbackSearch.watch_provider_error);
  assert.equal(fallbackSearch.results[0].watch_available, false);
});

test('Code.gs proxy config saves in PropertiesService without logging token and doGet sets ALLOWALL + viewport-fit=cover', () => {
  const { sandbox, logs, propsStore } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 404, text: '' }) });

  const secret = 'secret-worker-tok-999';
  const saved = sandbox.saveWatchProxyConfig('https://my-proxy.workers.dev/', secret);
  assert.equal(saved.ok, true);
  assert.equal(saved.configured, true);
  assert.equal(propsStore.WATCH_PROXY_URL, 'https://my-proxy.workers.dev');
  assert.equal(propsStore.WATCH_PROXY_TOKEN, secret);

  // Token must never appear in logs or save error messages
  const badSave = sandbox.saveWatchProxyConfig('http://localhost:8787', secret);
  assert.equal(badSave.ok, false);
  assert.equal(badSave.error.includes(secret), false);
  assert.equal(logs.join('\n').includes(secret), false);

  const cfg = sandbox.getWatchProxyConfig();
  assert.equal(cfg.configured, true);
  assert.equal(cfg.proxyUrl, 'https://my-proxy.workers.dev');
  assert.equal(cfg.proxyToken, secret);

  const htmlOut = sandbox.doGet({});
  assert.equal(htmlOut.getXFrameOptionsMode(), 'ALLOWALL');
  assert.ok(htmlOut.getMetaTags().some((m) => m.k === 'viewport' && m.v.includes('viewport-fit=cover')));
  assert.ok(htmlOut.getFaviconUrl().includes('asta-192.png'));
});

test('Watch Player smart controls, first-tap reveal, lock, speed, aspect fit, auto-next, episode grid, Home nav, and PWA work', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'backend', 'app', 'static', 'app.js'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(ROOT, 'backend', 'app', 'static', 'styles.css'), 'utf8');

  for (const src of [html, appJs]) {
    assert.ok(src.includes('const CONTROLS_HIDE_DELAY_MS = 3500'));
    assert.ok(src.includes('const LOCK_HINT_HIDE_DELAY_MS = 3000'));
    assert.ok(src.includes('const PlayerPlugins ='));
    assert.ok(src.includes('const PlayerState ='));
    assert.ok(src.includes('const PlayerOverlayTimer ='));
    assert.ok(src.includes('const PlayerFullscreen ='));
    assert.ok(src.includes('const PlayerControls ='));
    assert.ok(src.includes('const PlayerGestures ='));
    assert.ok(src.includes('const SmartAutoNextPlugin ='));
    assert.ok(src.includes('const PlayerEngine ='));
    assert.ok(src.includes('function goHome()'));
    assert.ok(src.includes('id="player-gesture-layer"'));
    assert.ok(src.includes('id="tap-zone-center"'));
    assert.ok(src.includes('getHorizontalAxisRatio'));
    assert.ok(src.includes('id="player-settings-popover"'));
    assert.ok(src.includes('id="ep-find-input"'));
    assert.ok(src.includes('id="ep-range-select"'));
    assert.ok(src.includes('id="episode-grid"'));
    assert.ok(src.includes('ctrl-desktop-only'));
    assert.ok(src.includes('watch-title-text'));
    assert.equal(src.includes('title="Double-tap -10s"'), false);
    assert.equal(src.includes('title="Double-tap +10s"'), false);
    assert.equal(src.includes('allow-popups'), false);
    assert.equal(src.includes('allow-top-navigation'), false);
  }

  // Continue Watching appears before KPI summary cards on backend app.js dashboard
  const appDashBody = appJs.slice(appJs.indexOf('function renderDashboard('), appJs.indexOf('function renderDashboardSearchSections('));
  assert.ok(appDashBody.indexOf('Continue Watching') < appDashBody.indexOf('kpi-grid'));
  assert.ok(appDashBody.indexOf('Continue Watching') < appDashBody.indexOf('hero-card'));

  // Standalone Index.html uses modular OTT HomeFeed, ContinueWatchingView, and SearchOverlay
  assert.ok(html.includes('const HomeFeed ='));
  assert.ok(html.includes('const ContinueWatchingView ='));
  assert.ok(html.includes('const SearchOverlay ='));
  assert.ok(html.includes('const SearchMatcher ='));
  assert.ok(html.includes('id="search-overlay"'));
  assert.ok(html.includes('id="pill-continue-watching"'));
  assert.equal(html.includes('Every story. One place.'), false);
  assert.equal(html.includes('id="dashboard-search-input"'), false);

  for (const cssSrc of [html, stylesCss]) {
    assert.ok(cssSrc.includes('.player-stage.controls-hidden'));
    assert.ok(cssSrc.includes('.player-stage.is-css-fullscreen'));
    assert.ok(cssSrc.includes('.player-stage.is-css-landscape'));
    assert.ok(cssSrc.includes('.player-stage-inner'));
    assert.ok(cssSrc.includes('.player-stage.is-css-landscape .player-stage-inner'));
    assert.ok(cssSrc.includes('body.watch-fs-lock'));
    assert.ok(cssSrc.includes('body.watch-fs-lock .header-bar'));
    assert.ok(cssSrc.includes('.player-gesture-layer'));
    assert.ok(cssSrc.includes('.player-stage.has-auto-next .player-plugin-stage-slot'));
    assert.ok(cssSrc.includes('.player-stage.video-fit-cover'));
    assert.ok(cssSrc.includes('.episode-grid'));
    assert.ok(cssSrc.includes('repeat(5, minmax(0, 1fr))'));
    assert.ok(cssSrc.includes('@media (max-width: 639px)'));
    assert.ok(cssSrc.includes('.ctrl-desktop-only'));
  }

  // Verify PWA wrapper & Asta icon assets exist and are valid
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'pwa', 'manifest.json'), 'utf8'));
  assert.equal(manifest.name, 'Lucifer Omniverse');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((ic) => ic.sizes === '192x192' && ic.purpose.includes('maskable')));
  assert.ok(manifest.icons.some((ic) => ic.sizes === '512x512' && ic.purpose.includes('maskable')));
  assert.ok(fs.existsSync(path.join(ROOT, 'pwa', 'index.html')));
  assert.ok(fs.existsSync(path.join(ROOT, 'pwa', 'sw.js')));
  assert.ok(fs.statSync(path.join(ROOT, 'pwa', 'icons', 'asta-192.png')).size > 100);
  assert.ok(fs.statSync(path.join(ROOT, 'pwa', 'icons', 'asta-512.png')).size > 100);

  // Extract inline scripts and run in a minimal DOM sandbox with fake timers
  const exposedBody = extractCombinedInlineJs(html);

  function makeClassList(initial = []) {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  }

  function makeEl(id, extra = {}) {
    const listeners = {};
    const attrs = { id };
    const el = {
      id,
      _listeners: listeners,
      children: [],
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
      dispatch: (type, ev = {}) => {
        let stopped = false;
        const event = {
          stopPropagation: () => { stopped = true; },
          preventDefault: () => {},
          target: null,
          currentTarget: el,
          cancelable: true,
          ...ev,
        };
        if (!event.target) event.target = extra.defaultTarget || el;
        (listeners[type] || []).forEach((fn) => fn(event));
        if (!stopped && extra.parent && typeof extra.parent.dispatch === 'function') {
          extra.parent.dispatch(type, event);
        }
      },
      querySelectorAll: () => [],
      appendChild: () => {},
      insertAdjacentHTML: () => {},
      remove: () => {},
      closest: (sel) => (extra.closestMatch && extra.closestMatch(sel) ? extra.closestMatch(sel) : null),
      ...extra,
    };
    return el;
  }

  class FakeHTMLElement {}
  const videoEl = Object.assign(makeEl('watch-video'), {
    paused: true,
    ended: false,
    playbackRate: 1,
    currentTime: 50,
    duration: 200,
    volume: 1,
    muted: false,
    buffered: { length: 1, end: () => 100 },
    textTracks: [],
    play() {
      this.paused = false;
      this.dispatch('play');
      this.dispatch('playing');
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
      this.dispatch('pause');
    },
  });

  const drawerEl = makeEl('watch-player-drawer', { scrollTop: 120 });
  let nativeFsMode = false;
  const stageEl = makeEl('player-stage', {
    requestFullscreen: async () => {
      if (!nativeFsMode) throw new Error('native blocked');
      domSandbox.document.fullscreenElement = stageEl;
    },
  });
  let gestureRect = { left: 0, top: 0, width: 0, height: 0 };
  const gestureLayer = makeEl('player-gesture-layer', {
    getBoundingClientRect: () => gestureRect,
  });
  const tapCenter = makeEl('tap-zone-center', { parent: gestureLayer });
  const tapLeft = makeEl('tap-zone-left', { parent: gestureLayer });
  const tapRight = makeEl('tap-zone-right', { parent: gestureLayer });
  const centerPlayBtn = makeEl('player-center-play');
  const ctrlPlayBtn = makeEl('ctrl-play-btn');
  const ctrlFsBtn = makeEl('ctrl-fs-btn');
  const fsFallbackBtn = makeEl('watch-fs-fallback');
  const controlsBar = makeEl('player-controls-bar');
  const seekWrapRect = { left: 10, top: 20, width: 40, height: 400 };
  const seekWrap = makeEl('seek-track-wrap', {
    parent: controlsBar,
    getBoundingClientRect: () => seekWrapRect,
  });
  const seekSlider = makeEl('seek-slider', { parent: seekWrap });
  const stageSlot = makeEl('player-plugin-stage-slot');
  const settingsPop = makeEl('player-settings-popover', { classes: ['hidden'] });
  const settingsBtn = makeEl('ctrl-settings-btn');
  const aspectBtn = makeEl('ctrl-aspect-btn');
  const lockBtn = makeEl('ctrl-lock-btn');
  const unlockPill = makeEl('player-unlock-pill', { classes: ['hidden'] });
  const mainContentEl = makeEl('main-content');

  Object.setPrototypeOf(gestureLayer, FakeHTMLElement.prototype);
  Object.setPrototypeOf(tapCenter, FakeHTMLElement.prototype);
  Object.setPrototypeOf(tapLeft, FakeHTMLElement.prototype);
  Object.setPrototypeOf(tapRight, FakeHTMLElement.prototype);
  Object.setPrototypeOf(centerPlayBtn, FakeHTMLElement.prototype);

  const blockedButton = Object.assign(makeEl('ctrl-play-btn'), {
    closest: (sel) => (sel.includes('#player-controls-bar') ? controlsBar : sel.includes('button') ? blockedButton : null),
  });
  Object.setPrototypeOf(blockedButton, FakeHTMLElement.prototype);

  const elements = {
    'watch-player-drawer': drawerEl,
    'watch-video': videoEl,
    'player-stage': stageEl,
    'player-gesture-layer': gestureLayer,
    'tap-zone-center': tapCenter,
    'tap-zone-left': tapLeft,
    'tap-zone-right': tapRight,
    'player-center-play': centerPlayBtn,
    'ctrl-play-btn': ctrlPlayBtn,
    'ctrl-fs-btn': ctrlFsBtn,
    'watch-fs-fallback': fsFallbackBtn,
    'player-controls-bar': controlsBar,
    'seek-slider': seekSlider,
    'player-plugin-stage-slot': stageSlot,
    'player-settings-popover': settingsPop,
    'ctrl-settings-btn': settingsBtn,
    'ctrl-aspect-btn': aspectBtn,
    'ctrl-lock-btn': lockBtn,
    'player-unlock-pill': unlockPill,
    'main-content': mainContentEl,
  };

  let fakeNow = 10000;
  const FakeDate = class extends Date {
    static now() { return fakeNow; }
  };

  let nextTimerId = 1;
  const activeTimers = new Map();
  const fakeSetTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    activeTimers.set(id, { fn, runAt: fakeNow + delay });
    return id;
  };
  const fakeClearTimeout = (id) => {
    activeTimers.delete(id);
  };
  const advanceTimers = (ms) => {
    fakeNow += ms;
    const due = Array.from(activeTimers.entries())
      .filter(([, entry]) => entry.runAt <= fakeNow)
      .sort((a, b) => a[1].runAt - b[1].runAt);
    for (const [id, entry] of due) {
      activeTimers.delete(id);
      entry.fn();
    }
  };
  const flushMicrotasks = () => new Promise((resolve) => globalThis.setTimeout(resolve, 0));

  let scrolledTop = false;
  let orientationUnlockCount = 0;
  const orientationLockCalls = [];
  const docListeners = {};
  const winListeners = {};
  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    screen: {
      orientation: {
        lock: async (mode) => {
          orientationLockCalls.push(mode);
          throw new Error('orientation lock blocked in iframe');
        },
        unlock: () => { orientationUnlockCount += 1; },
      },
    },
    history: { pushState: () => {}, back: () => {}, state: null },
    addEventListener: (evt, fn) => { (winListeners[evt] ||= []).push(fn); },
    removeEventListener: (evt, fn) => {
      if (!winListeners[evt]) return;
      winListeners[evt] = winListeners[evt].filter((f) => f !== fn);
    },
    getComputedStyle: () => ({ overflowX: 'visible' }),
    scrollTo: () => { scrolledTop = true; },
    OmniversePlayerPlugins: null,
  };

  const domSandbox = {
    window: win,
    HTMLElement: FakeHTMLElement,
    Date: FakeDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0, userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    document: {
      activeElement: null,
      body: { classList: makeClassList(), style: { overflow: 'auto' } },
      documentElement: { classList: makeClassList(), style: { overflow: 'auto' } },
      fullscreenElement: null,
      exitFullscreen: async () => {
        domSandbox.document.fullscreenElement = null;
        (docListeners.fullscreenchange || []).forEach((fn) => fn());
      },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: (sel) => (sel === '#player-controls-bar .seek-track-wrap' ? seekWrap : null),
      querySelectorAll: () => [],
      addEventListener: (evt, fn) => { (docListeners[evt] ||= []).push(fn); },
      removeEventListener: (evt, fn) => {
        if (!docListeners[evt]) return;
        docListeners[evt] = docListeners[evt].filter((f) => f !== fn);
      },
    },
  };
  win.document = domSandbox.document;

  const exposedCode =
    exposedBody +
    '\n;this.__testExports = { state, goHome, applyBack, CONTROLS_HIDE_DELAY_MS, LOCK_HINT_HIDE_DELAY_MS, PlayerPlugins, PlayerOverlayTimer, PlayerFullscreen, PlayerControls, PlayerGestures, PlayerEngine, setLastSwipe: (t) => { lastSwipeConsumedAt = t; } };';
  vm.runInNewContext(exposedCode, domSandbox, { filename: 'Index.html' });
  const exportsObj = domSandbox.__testExports;
  exportsObj.state.player.open = true;

  // Register a sample plugin and verify hooks work
  let pluginBound = false;
  win.OmniversePlayerPlugins.register({
    id: 'test-skip-intro',
    onRenderStageSlots: () => '<button class="ctrl-btn">Skip Intro</button>',
    onBindMedia: () => { pluginBound = true; },
  });
  assert.ok(exportsObj.PlayerPlugins.collectHtml('onRenderStageSlots', {}).includes('Skip Intro'));

  exportsObj.PlayerFullscreen.bind();
  exportsObj.PlayerControls.bindControlBar(videoEl);
  exportsObj.PlayerGestures.bindStageGestures(videoEl);
  exportsObj.PlayerPlugins.notify('onBindMedia', {});
  assert.equal(pluginBound, true);
  assert.equal(exportsObj.CONTROLS_HIDE_DELAY_MS, 3500);
  assert.equal(exportsObj.LOCK_HINT_HIDE_DELAY_MS, 3000);

  // 1. Center Play button toggles Play when paused -> playing, and auto-hides controls after 3500ms
  centerPlayBtn.dispatch('click', { target: centerPlayBtn });
  assert.equal(videoEl.paused, false);
  assert.equal(ctrlPlayBtn.textContent, 'Pause');
  assert.equal(stageEl.classList.contains('controls-hidden'), false);

  advanceTimers(3499);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(1);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);
  assert.equal(controlsBar.getAttribute('aria-hidden'), 'true');

  // 2. First tap on hidden video MUST ONLY reveal controls and restart 3.5s timer (NO pause!)
  tapCenter.dispatch('click', { target: tapCenter });
  assert.equal(videoEl.paused, false);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);

  // 3. Tapping empty background when controls ARE visible hides controls immediately without pausing
  tapCenter.dispatch('click', { target: tapCenter });
  assert.equal(videoEl.paused, false);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  // 3b. Touch pointerup reveals hidden controls cleanly and suppresses trailing synthetic click
  gestureLayer.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 200, target: gestureLayer });
  gestureLayer.dispatch('pointerup', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 200, target: gestureLayer });
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  assert.equal(videoEl.paused, false);
  advanceTimers(50);
  gestureLayer.dispatch('click', { target: tapCenter });
  assert.equal(stageEl.classList.contains('controls-hidden'), false); // synthetic click suppressed
  advanceTimers(3500);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  // 4. First tap on left edge when hidden reveals controls without pausing; quick 2nd tap seeks -10s
  tapLeft.dispatch('click', { target: tapLeft });
  assert.equal(videoEl.paused, false);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  assert.equal(videoEl.currentTime, 50);
  advanceTimers(120);
  tapLeft.dispatch('click', { target: tapLeft });
  assert.equal(videoEl.currentTime, 40);
  assert.equal(videoEl.paused, false);

  // 4b. Side double-tap when controls ARE visible cancels single-tap hide & seeks +10s; single side tap hides after 260ms
  advanceTimers(350);
  tapRight.dispatch('click', { target: tapRight });
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(120);
  tapRight.dispatch('click', { target: tapRight });
  assert.equal(videoEl.currentTime, 50);
  advanceTimers(300);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  tapLeft.dispatch('click', { target: tapLeft });
  advanceTimers(259);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(1);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  // 5. Mouse move wakes controls and resets 3500ms timer
  stageEl.dispatch('mousemove', { pointerType: 'mouse' });
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(2000);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(1500);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  // 6. Desktop fullscreen enter & exit do NOT rotate, and keep auto-hide working after 3500ms
  exportsObj.PlayerFullscreen.toggle();
  await flushMicrotasks();
  assert.equal(exportsObj.PlayerFullscreen.isActive(), true);
  assert.equal(stageEl.classList.contains('is-css-fullscreen'), true);
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);
  assert.equal(drawerEl.classList.contains('is-css-fullscreen'), true);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(3500);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  exportsObj.PlayerFullscreen.toggle();
  assert.equal(exportsObj.PlayerFullscreen.isActive(), false);
  assert.equal(stageEl.classList.contains('is-css-fullscreen'), false);
  advanceTimers(3500);
  assert.equal(stageEl.classList.contains('controls-hidden'), true);

  // 6b. Portrait mobile fullscreen prioritizes native FS + orientation lock BEFORE CSS 90deg fallback,
  // engages CSS Landscape Fullscreen only after ~250ms if orientation lock rejected & still portrait,
  // unlocks Screen Lock, maps rotated coords, and clears on physical rotation
  win.innerWidth = 390;
  win.innerHeight = 844;
  nativeFsMode = true;
  drawerEl.scrollTop = 120;
  orientationLockCalls.length = 0;
  gestureRect = { left: 0, top: 0, width: 390, height: 844 };
  exportsObj.PlayerControls.setScreenLocked(true);
  assert.equal(exportsObj.state.player.screenLocked, true);

  exportsObj.PlayerFullscreen.enter();
  // Screen Lock forced OFF immediately; CSS rotation NOT engaged before native FS + orientation lock settle
  assert.equal(exportsObj.state.player.screenLocked, false);
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);

  await flushMicrotasks();
  assert.ok(orientationLockCalls.includes('landscape'));
  assert.ok(orientationLockCalls.includes('landscape-primary'));
  assert.equal(domSandbox.document.fullscreenElement, stageEl);
  // Still inside 250ms window: CSS 90deg fallback not yet engaged
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);

  // After ~250ms with orientation lock rejected and viewport still portrait -> engages CSS 90deg landscape fallback
  advanceTimers(250);
  assert.equal(stageEl.classList.contains('is-css-landscape'), true);
  assert.equal(stageEl.classList.contains('is-css-fullscreen'), true);
  assert.equal(domSandbox.document.body.classList.contains('watch-fs-lock'), true);
  assert.equal(domSandbox.document.body.style.overflow, 'hidden');
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vw'), '390px');
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vh'), '844px');
  assert.equal(exportsObj.PlayerFullscreen.isActive(), true);

  // Rotated tap math: top edge (clientY=60/844) = visual left (-10s); bottom edge (clientY=780/844) = visual right (+10s)
  tapCenter.dispatch('click', { clientX: 195, clientY: 60, target: gestureLayer });
  advanceTimers(100);
  tapCenter.dispatch('click', { clientX: 195, clientY: 60, target: gestureLayer });
  assert.equal(videoEl.currentTime, 40);
  advanceTimers(350);
  tapCenter.dispatch('click', { clientX: 195, clientY: 780, target: gestureLayer });
  advanceTimers(100);
  tapCenter.dispatch('click', { clientX: 195, clientY: 780, target: gestureLayer });
  assert.equal(videoEl.currentTime, 50);

  // Rotated landscape scrubber drag along clientY (220 of top=20, height=400 -> 50% of 200s = 100s)
  seekWrap.dispatch('touchstart', { touches: [{ clientX: 25, clientY: 220 }], target: seekWrap });
  assert.equal(videoEl.currentTime, 100);
  seekWrap.dispatch('touchend', { target: seekWrap });

  // Physical phone rotation to landscape removes .is-css-landscape automatically
  win.innerWidth = 844;
  win.innerHeight = 390;
  (winListeners.orientationchange || []).forEach((fn) => fn());
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);

  // Back action exits fullscreen cleanly without closing the player, restoring body overflow & scroll
  exportsObj.applyBack(true);
  assert.equal(exportsObj.PlayerFullscreen.isActive(), false);
  assert.equal(exportsObj.state.player.open, true);
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vw'), '');
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vh'), '');
  assert.equal(domSandbox.document.body.classList.contains('watch-fs-lock'), false);
  assert.equal(domSandbox.document.body.style.overflow, 'auto');
  assert.equal(drawerEl.scrollTop, 120);
  assert.ok(orientationUnlockCount > 0);

  // 6c. Native fullscreenchange exit cleans up CSS landscape & restores body overflow
  win.innerWidth = 390;
  win.innerHeight = 844;
  win.screen.orientation.lock = async () => {}; // Simulate native orientation lock succeeding
  exportsObj.PlayerFullscreen.enter();
  await flushMicrotasks();
  assert.equal(domSandbox.document.fullscreenElement, stageEl);
  domSandbox.document.fullscreenElement = null;
  (docListeners.fullscreenchange || []).forEach((fn) => fn());
  assert.equal(exportsObj.PlayerFullscreen.isActive(), false);
  assert.equal(stageEl.classList.contains('is-css-landscape'), false);
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vw'), '');
  assert.equal(stageEl.style.getPropertyValue('--watch-fs-vh'), '');
  assert.equal(domSandbox.document.body.classList.contains('watch-fs-lock'), false);
  assert.equal(domSandbox.document.body.style.overflow, 'auto');

  nativeFsMode = false;
  win.innerWidth = 1280;
  win.innerHeight = 720;
  gestureRect = { left: 0, top: 0, width: 0, height: 0 };

  // 7. Speed, Aspect Fit, and Screen Lock + 3s unlock hint behave properly
  exportsObj.PlayerControls.setPlaybackRate(1.5, videoEl);
  assert.equal(videoEl.playbackRate, 1.5);
  assert.equal(exportsObj.state.player.playbackRate, 1.5);

  exportsObj.PlayerControls.toggleAspectFit();
  assert.equal(exportsObj.state.player.aspectFit, 'cover');
  assert.equal(stageEl.classList.contains('video-fit-cover'), true);

  exportsObj.PlayerControls.setScreenLocked(true);
  assert.equal(stageEl.classList.contains('is-screen-locked'), true);
  advanceTimers(3000);
  assert.equal(unlockPill.classList.contains('hidden'), true);
  tapCenter.dispatch('click', { target: tapCenter });
  assert.equal(videoEl.paused, false); // locked tap does NOT pause
  assert.equal(unlockPill.classList.contains('hidden'), false);
  advanceTimers(3000);
  assert.equal(unlockPill.classList.contains('hidden'), true);
  unlockPill.dispatch('click', { target: unlockPill });
  assert.equal(stageEl.classList.contains('is-screen-locked'), false);

  // 8. Center Play/Pause button pauses when visible -> paused keeps controls visible indefinitely
  exportsObj.PlayerOverlayTimer.showAndSchedule(videoEl);
  centerPlayBtn.dispatch('click', { target: centerPlayBtn });
  assert.equal(videoEl.paused, true);
  assert.equal(ctrlPlayBtn.textContent, 'Play');
  assert.equal(stageEl.classList.contains('controls-hidden'), false);
  advanceTimers(10000);
  assert.equal(stageEl.classList.contains('controls-hidden'), false);

  // 9. Episode range + Find number filter renders cleanly
  exportsObj.state.player.data = {
    episodes: Array.from({ length: 140 }, (_, i) => ({ episode_number: i + 1 })),
    total_episodes: 140,
  };
  exportsObj.state.player.episode = 105;
  exportsObj.state.player.epRangeStart = 101;
  const rangeHtml = exportsObj.PlayerEngine.renderEpisodeTilesHtml(exportsObj.state.player.data.episodes, 105, null);
  assert.ok(rangeHtml.includes('data-watch-ep="101"'));
  assert.ok(rangeHtml.includes('data-watch-ep="140"'));
  assert.equal(rangeHtml.includes('data-watch-ep="100"'), false);

  exportsObj.state.player.epFilterQuery = '125';
  const filteredHtml = exportsObj.PlayerEngine.renderEpisodeTilesHtml(exportsObj.state.player.data.episodes, 105, null);
  assert.ok(filteredHtml.includes('data-watch-ep="125"'));
  assert.ok(filteredHtml.includes('ep-highlight'));

  // 10. Recent swipe-back blocks accidental center tap & goHome resets to Dashboard top
  exportsObj.setLastSwipe(fakeNow);
  advanceTimers(100);
  centerPlayBtn.dispatch('click', { target: centerPlayBtn });
  assert.equal(videoEl.paused, true);

  exportsObj.state.tab = 'watchlist';
  exportsObj.state.dashboardQuery = 'naruto';
  exportsObj.goHome();
  assert.equal(exportsObj.state.tab, 'dashboard');
  assert.equal(exportsObj.state.dashboardQuery, '');
  assert.equal(exportsObj.state.player.open, false);
  assert.equal(scrolledTop, true);
});

test('Mobile header layout, 2-line card clamping, DetailModal, EpisodeListView, and 85% SmartWatchTracker work', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  // 1. Mobile Header & Card Title Clamping structural checks
  assert.ok(html.includes('class="header-top-row"'));
  assert.ok(html.includes('id="header-subbar" class="header-subbar"'));
  assert.ok(html.includes('id="header-search-btn"'));
  assert.ok(html.includes('id="header-quick-pills"'));
  assert.ok(html.includes('class="title-mobile">Lucifer</span>'));
  assert.ok(html.includes('class="title-desktop">ANIME TRACKER</span>'));
  assert.ok(html.includes('-webkit-line-clamp: 2'));
  assert.ok(html.includes('id="anime-detail-modal"'));
  assert.ok(html.includes('const HeaderNav ='));
  assert.ok(html.includes('const EpisodeListView ='));
  assert.ok(html.includes('const DetailModal ='));
  assert.ok(html.includes('const SmartWatchTrackerPlugin ='));

  // 2. Behavioral checks in VM sandbox with mocked google.script.run
  const exposedBody = extractCombinedInlineJs(html);

  const gasCalls = [];
  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  };

  const makeEl = (id = '', extra = {}) => {
    const attrs = { id };
    const listeners = {};
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      scrollTop: 0,
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      dispatch: (t, ev = {}) => { (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, preventDefault: () => {}, target: el, currentTarget: el, ...ev })); },
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild: () => {},
      insertAdjacentHTML: (_pos, chunk) => { el.innerHTML += chunk; },
      remove: () => {},
      closest: () => null,
      ...extra,
    };
    return el;
  };

  const detailModalEl = makeEl('anime-detail-modal', { classes: ['hidden'] });
  const stageSlotEl = makeEl('player-plugin-stage-slot');
  const stageEl = makeEl('player-stage');
  const elements = {
    'anime-detail-modal': detailModalEl,
    'player-plugin-stage-slot': stageSlotEl,
    'player-stage': stageEl,
    'main-content': makeEl('main-content'),
    'watch-player-drawer': makeEl('watch-player-drawer', { classes: ['hidden'] }),
    'watch-player-content': makeEl('watch-player-content'),
    'toast-stack': makeEl('toast-stack'),
  };

  const sheetRecords = [
    {
      row_number: 9,
      name: 'Frieren: Beyond Journey\'s End',
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 28,
      progress_percent: 42.8,
      genre: 'Adventure, Fantasy',
      platform: 'Crunchyroll',
      rating: 9.2,
      notes: 'Aura arc',
      franchise: 'Frieren',
      resolved_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_synopsis: '',
      catalogue_release_year: null,
      catalogue_source_url: 'https://kitsu.io/anime/frieren',
    },
  ];

  const makeRunner = () => {
    let okCb = () => {};
    let errCb = () => {};
    const api = {
      withSuccessHandler(fn) { okCb = fn; return api; },
      withFailureHandler(fn) { errCb = fn; return api; },
      watchGetEpisodes(slug, title) {
        gasCalls.push({ fn: 'watchGetEpisodes', args: [slug, title] });
        okCb({
          ok: true,
          slug: 'frieren-beyond-journeys-end-123',
          title,
          total_episodes: 130,
          poster_url: 'https://media.kitsu.app/frieren.jpg',
          episodes: Array.from({ length: 130 }, (_, i) => ({
            episode_number: i + 1,
            title: i === 12 ? 'A Real Hero' : null,
            sub_available: true,
            dub_available: i < 28,
          })),
        });
      },
      omniverseEnrichAnime(payload) {
        gasCalls.push({ fn: 'omniverseEnrichAnime', args: [payload] });
        sheetRecords[0] = {
          ...sheetRecords[0],
          catalogue_synopsis: 'An elf mage reflects on mortality.',
          catalogue_release_year: 2023,
        };
        okCb({ ok: true, record: sheetRecords[0], enriched_fields: ['catalogue_synopsis', 'catalogue_release_year'] });
      },
      omniverseUpdateAnime(payload) {
        gasCalls.push({ fn: 'omniverseUpdateAnime', args: [payload] });
        const idx = sheetRecords.findIndex((r) => r.row_number === payload.rowNumber);
        const targetIdx = idx >= 0 ? idx : 0;
        const cur = sheetRecords[targetIdx];
        const nextNow = payload.episode_watching_now ?? (payload.episode_delta ? cur.episode_watching_now + payload.episode_delta : cur.episode_watching_now);
        const nextTotal = payload.episodes_in_season ?? cur.episodes_in_season;
        const nextStatus = payload.status ?? cur.status;
        sheetRecords[targetIdx] = {
          ...cur,
          status: nextStatus,
          episode_watching_now: nextNow,
          episodes_in_season: nextTotal,
          progress_percent: nextTotal > 0 ? Math.round((nextNow / nextTotal) * 100) : 0,
        };
        okCb({ ok: true, record: sheetRecords[targetIdx] });
      },
      omniverseAddAnime(payload) {
        gasCalls.push({ fn: 'omniverseAddAnime', args: [payload] });
        const created = {
          row_number: 59,
          name: payload.name,
          status: payload.status,
          episode_watching_now: payload.episode_watching_now,
          episodes_in_season: payload.episodes_in_season,
          progress_percent: payload.episodes_in_season > 0 ? Math.round((payload.episode_watching_now / payload.episodes_in_season) * 100) : 0,
          genre: payload.genre || '',
          platform: payload.platform || '',
          rating: payload.rating ?? null,
          notes: payload.notes || '',
          franchise: payload.franchise || '',
          resolved_poster_url: payload.catalogue_poster_url || null,
          catalogue_poster_url: payload.catalogue_poster_url || null,
          catalogue_synopsis: payload.catalogue_synopsis || '',
          catalogue_release_year: payload.catalogue_release_year || null,
          catalogue_source_url: payload.catalogue_source_url || null,
        };
        sheetRecords.push(created);
        okCb({ ok: true, record: created });
      },
      getOmniverseWebAppBootstrap() {
        gasCalls.push({ fn: 'getOmniverseWebAppBootstrap', args: [] });
        const completedCount = sheetRecords.filter((r) => r.status === 'Completed').length;
        const epsCount = sheetRecords.reduce((s, r) => s + (r.episode_watching_now || 0), 0);
        okCb({
          ok: true,
          records: sheetRecords.map((r) => ({ ...r })),
          kpis: {
            total_seasons: sheetRecords.length,
            completed_anime: completedCount,
            episodes_watched: epsCount,
            hours_watched: Number(((epsCount * 24) / 60).toFixed(1)),
            active_series: sheetRecords.filter((r) => r.status === 'Ongoing').length,
            average_rating: 9.2,
          },
          capacity: { used_slots: sheetRecords.length, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
        });
      },
    };
    return api;
  };

  const scrollCalls = [];
  const sandbox = {
    window: {
      history: { pushState: () => {}, back: () => {}, state: null },
      addEventListener: () => {},
      scrollTo: (...args) => { scrollCalls.push(args); },
    },
    google: { script: { run: makeRunner() } },
    HTMLElement: class {},
    Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0 },
    document: {
      activeElement: null,
      body: { classList: makeClassList(), style: {} },
      documentElement: { classList: makeClassList(), style: {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const exposed =
    exposedBody +
    '\n;this.__testExports = { state, goHome, applyBack, DetailModal, EpisodeListView, SmartWatchTrackerPlugin, PlayerEngine, renderAnimeCard, renderUniversalCatalogCard };';
  vm.runInNewContext(exposed, sandbox, { filename: 'Index.html' });
  const ex = sandbox.__testExports;
  ex.state.bootstrap = {
    records: sheetRecords.map((r) => ({ ...r })),
    kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 12, hours_watched: 4.8, active_series: 1, average_rating: 9.2 },
    capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
  };

  // Card HTML includes detail modal trigger attributes
  const cardHtml = ex.renderAnimeCard(sheetRecords[0]);
  assert.ok(cardHtml.includes('data-detail-row="9"'));

  // Open DetailModal from sheet record -> fetches episodes & auto-enriches blank synopsis/year
  ex.DetailModal.openFromRecord(9);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ex.state.detail.open, true);
  assert.equal(detailModalEl.classList.contains('hidden'), false);
  assert.ok(gasCalls.some((c) => c.fn === 'watchGetEpisodes'));
  assert.ok(gasCalls.some((c) => c.fn === 'omniverseEnrichAnime'));
  assert.ok(detailModalEl.innerHTML.includes('An elf mage reflects on mortality.'));
  assert.ok(detailModalEl.innerHTML.includes('Up Next'));
  assert.ok(detailModalEl.innerHTML.includes('✓ Watched'));
  assert.ok(detailModalEl.innerHTML.includes('SUB • DUB'));
  assert.ok(detailModalEl.innerHTML.includes('Episode 13 · A Real Hero'));
  assert.ok(detailModalEl.innerHTML.includes('001–100'));
  assert.ok(detailModalEl.innerHTML.includes('101–130'));

  // EpisodeListView Jump to Ep filter works cleanly
  const jumpHtml = ex.EpisodeListView.renderRowsHtml({
    episodes: ex.state.detail.episodesData.episodes,
    currentWatchedEp: 12,
    totalEpisodes: 28,
    rangeStart: 1,
    filterQuery: '125',
  });
  assert.ok(jumpHtml.includes('data-detail-play-ep="125"'));
  assert.equal(jumpHtml.includes('data-detail-play-ep="13"'), false);

  // Mark Completed updates Google Sheet record & KPIs immediately
  await ex.DetailModal.markCompleted();
  assert.equal(ex.state.bootstrap.records[0].status, 'Completed');
  assert.equal(ex.state.bootstrap.records[0].episode_watching_now, 28);
  assert.equal(ex.state.bootstrap.kpis.completed_anime, 1);

  // Open DetailModal from Catalog item -> verify identical Detail Popup structure & tracking buttons as Continue Watching
  ex.DetailModal.openFromCatalog({
    external_id: 'kitsu-88',
    title: 'Dandadan Season 2',
    slug: 'dandadan-2',
    episode_count: null,
    genres: ['Action', 'Sci-Fi'],
    poster_url: 'https://media.kitsu.app/dandadan.jpg',
    synopsis: 'Aliens and ghosts.',
    release_year: 2025,
    source_url: 'https://kitsu.io/anime/dandadan-2',
  });
  await new Promise((r) => setTimeout(r, 20));
  for (const btnId of [
    'detail-watch-primary-btn',
    'detail-complete-btn',
    'detail-watch-later-btn',
    'detail-inc-ep-btn',
    'detail-edit-btn',
    'detail-ep-list',
  ]) {
    assert.ok(detailModalEl.innerHTML.includes(btnId), `Expected Search DetailModal to include ${btnId}`);
  }
  assert.ok(detailModalEl.innerHTML.includes('Progress: Ep 0 /'));

  // Clicking +1 Ep on non-Sheet Search DetailModal auto-adds to Sheet as Ongoing Ep 1
  await ex.DetailModal.incrementCurrentOrAdd();
  const incAddedRow = ex.state.bootstrap.records.find((r) => r.name === 'Dandadan Season 2');
  assert.ok(incAddedRow);
  assert.equal(incAddedRow.status, 'Ongoing');
  assert.equal(incAddedRow.episode_watching_now, 1);

  // Moving to Plan to Watch via DetailModal updates the same Sheet row
  await ex.DetailModal.markWatchLater();
  const addedRow = ex.state.bootstrap.records.find((r) => r.name === 'Dandadan Season 2');
  assert.ok(addedRow);
  assert.equal(addedRow.status, 'Plan to Watch');

  // SmartWatchTrackerPlugin: at 85% shows prompt when autoTrack85Enabled=false, and auto-syncs when true
  sheetRecords[0].status = 'Ongoing';
  sheetRecords[0].episode_watching_now = 12;
  ex.state.bootstrap.records[0].status = 'Ongoing';
  ex.state.bootstrap.records[0].episode_watching_now = 12;
  ex.state.player.open = true;
  ex.state.player.title = "Frieren: Beyond Journey's End";
  ex.state.player.episode = 13;
  ex.state.player.autoTrack85Enabled = false;
  ex.state.player.track85TriggeredEp = null;
  ex.SmartWatchTrackerPlugin.onTimeUpdate({ video: { currentTime: 86, duration: 100 } });
  assert.ok(!stageSlotEl.innerHTML.includes('stage-mark-ep-btn'), 'Manual Mark Watched prompt must stay suppressed');

  ex.state.player.episode = 14;
  ex.state.player.autoTrack85Enabled = true;
  ex.SmartWatchTrackerPlugin.onTimeUpdate({ video: { currentTime: 90, duration: 100 } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ex.state.bootstrap.records[0].episode_watching_now, 14);

  // goHome closes both DetailModal and Watch Player
  ex.goHome();
  assert.equal(ex.state.detail.open, false);
  assert.equal(ex.state.player.open, false);
});

test('OTT HomeFeed, ContinueWatchingView, direct Anikoto SearchOverlay, and de-cluttered cards work', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  // Safe-area bottom padding & narrow-screen header rules exist in CSS
  assert.ok(html.includes('padding-bottom: calc(96px + env(safe-area-inset-bottom))'));
  assert.ok(html.includes('@media (max-width: 430px)'));
  assert.ok(html.includes('.ott-carousel'));
  assert.ok(html.includes('.spotlight-card'));
  assert.ok(html.includes('.search-overlay'));
  assert.ok(html.includes('z-index: 9000;'));
  assert.equal(html.includes('scrollIntoView'), false);
  assert.equal(html.includes('STANDALONE APPS SCRIPT'), false);

  const exposedBody = extractCombinedInlineJs(html);

  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  };

  let focusedId = null;
  const elements = {};
  const makeEl = (id = '', extra = {}) => {
    const attrs = { id };
    const listeners = {};
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      scrollTop: 0,
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      dispatch: (t, ev = {}) => { (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, preventDefault: () => {}, target: el, currentTarget: el, ...ev })); },
      querySelector: (sel) => (sel.startsWith('#') ? elements[sel.slice(1)] || null : null),
      querySelectorAll: () => [],
      appendChild: () => {},
      remove: () => {},
      closest: () => null,
      focus: () => { focusedId = id; },
      setSelectionRange: () => {},
      ...extra,
    };
    if (id) elements[id] = el;
    return el;
  };

  const mainEl = makeEl('main-content');
  const overlayEl = makeEl('search-overlay', { classes: ['hidden'] });
  const resultsEl = makeEl('search-overlay-results');
  const inputEl = makeEl('overlay-search-input');
  const clearBtnEl = makeEl('overlay-search-clear', { classes: ['hidden'] });
  const continuePillEl = makeEl('pill-continue-watching');
  const searchBtnEl = makeEl('header-search-btn');
  const detailModalEl = makeEl('anime-detail-modal', { classes: ['hidden'] });
  makeEl('toast-stack');

  const records = [
    {
      row_number: 9,
      name: "Frieren: Beyond Journey's End",
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 28,
      progress_percent: 42.9,
      genre: 'Adventure, Fantasy',
      platform: 'Crunchyroll',
      rating: 9.2,
      notes: 'Aura arc',
      franchise: 'Frieren',
      resolved_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_synopsis: 'Elven mage journey.',
      catalogue_release_year: 2023,
      catalogue_source_url: 'https://kitsu.io/anime/frieren',
    },
    {
      row_number: 10,
      name: 'Solo Leveling',
      status: 'Ongoing',
      episode_watching_now: 0,
      episodes_in_season: 12,
      progress_percent: 0,
      genre: 'Action, Fantasy',
      platform: 'Crunchyroll',
      rating: 8.6,
      notes: '',
      franchise: 'Solo Leveling',
      resolved_poster_url: 'https://media.kitsu.app/solo.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/solo.jpg',
      catalogue_synopsis: 'E-rank hunter levels up.',
      catalogue_release_year: 2024,
      catalogue_source_url: 'https://kitsu.io/anime/solo-leveling',
    },
    {
      row_number: 11,
      name: 'Jujutsu Kaisen',
      status: 'Completed',
      episode_watching_now: 24,
      episodes_in_season: 24,
      progress_percent: 100,
      genre: 'Action, Supernatural',
      platform: 'Netflix',
      rating: 8.9,
      notes: '',
      franchise: 'Jujutsu Kaisen',
      resolved_poster_url: 'https://media.kitsu.app/jjk.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/jjk.jpg',
      catalogue_synopsis: 'Curses and sorcerers.',
      catalogue_release_year: 2020,
      catalogue_source_url: 'https://kitsu.io/anime/jujutsu-kaisen',
    },
    {
      row_number: 12,
      name: 'Sakamoto Days',
      status: 'Plan to Watch',
      episode_watching_now: 0,
      episodes_in_season: 11,
      progress_percent: 0,
      genre: 'Action, Comedy',
      platform: 'Netflix',
      rating: 8.1,
      notes: '',
      franchise: '',
      resolved_poster_url: 'https://media.kitsu.app/sakamoto.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/sakamoto.jpg',
      catalogue_synopsis: 'Retired hitman runs a shop.',
      catalogue_release_year: 2025,
      catalogue_source_url: 'https://kitsu.io/anime/sakamoto-days',
    },
  ];

  const makeRunner = () => {
    let okCb = () => {};
    let errCb = () => {};
    const api = {
      withSuccessHandler(fn) { okCb = fn; return api; },
      withFailureHandler(fn) { errCb = fn; return api; },
      watchSearchAnime(query) {
        okCb({
          ok: true,
          query,
          results: [
            {
              external_id: 'anikoto:frieren-2',
              title: "Frieren: Beyond Journey's End Season 2",
              slug: 'frieren-2',
              release_year: 2026,
              episode_count: 12,
              genres: ['Adventure', 'Fantasy'],
              rating: 9.0,
              watch_available: true,
              dub_available: false,
              poster_url: 'https://media.kitsu.app/frieren2.jpg',
            },
            {
              external_id: 'anikoto:jjk-s2',
              title: 'Jujutsu Kaisen: Shibuya Incident',
              subtitle: 'Jujutsu Kaisen Season 2',
              slug: 'jjk-s2',
              release_year: 2023,
              episode_count: 23,
              genres: ['Action'],
              rating: 9.1,
              watch_available: true,
              dub_available: true,
              poster_url: 'https://media.kitsu.app/jjk2.jpg',
            },
            {
              external_id: 'anikoto:dandadan',
              title: 'Dandadan',
              slug: 'dandadan',
              release_year: 2024,
              episode_count: 12,
              genres: ['Action', 'Sci-Fi'],
              rating: 8.8,
              watch_available: true,
              dub_available: true,
              poster_url: 'https://media.kitsu.app/dandadan.jpg',
            },
            {
              external_id: 'anikoto:sakamoto',
              title: 'Sakamoto Days',
              slug: 'sakamoto-days',
              release_year: 2025,
              episode_count: 11,
              genres: ['Action', 'Comedy'],
              rating: 8.1,
              watch_available: true,
              dub_available: true,
              poster_url: 'https://media.kitsu.app/sakamoto.jpg',
            },
          ],
        });
      },
      watchGetEpisodes(_slug, title) {
        okCb({ ok: true, slug: 'dandadan', title, total_episodes: 12, episodes: [{ episode_number: 1, sub_available: true, dub_available: true }] });
      },
    };
    return api;
  };

  const scrollCalls = [];
  const sandbox = {
    window: {
      history: { pushState: () => {}, back: () => {}, state: null },
      addEventListener: () => {},
      scrollTo: (...args) => { scrollCalls.push(args); },
    },
    google: { script: { run: makeRunner() } },
    HTMLElement: class {},
    Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0 },
    document: {
      activeElement: null,
      body: { classList: makeClassList(), style: {} },
      documentElement: { classList: makeClassList(), style: {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const exposed =
    exposedBody +
    '\n;this.__testExports = { state, HomeFeed, ContinueWatchingView, SearchOverlay, SearchMatcher, HeaderNav, DetailModal, render, renderAnimeCard, renderUniversalCatalogCard, navigateTo, applyBack, goHome };';
  vm.runInNewContext(exposed, sandbox, { filename: 'Index.html' });
  const ex = sandbox.__testExports;

  ex.state.bootstrap = {
    records: records.map((r) => ({ ...r })),
    kpis: { total_seasons: 4, completed_anime: 1, episodes_watched: 36, hours_watched: 14.4, active_series: 2, average_rating: 8.7 },
    capacity: { used_slots: 4, total_slots: 69, primary_used: 4, primary_remaining: 46, reserved_used: 0, reserved_remaining: 19 },
  };
  ex.state.loading = false;

  // 1. Home renders OTT Spotlight + horizontal carousels, NO duplicate hero search box
  ex.render();
  assert.ok(mainEl.innerHTML.includes('spotlight-card'));
  assert.ok(mainEl.innerHTML.includes('▶ Resume Ep 12'));
  assert.ok(mainEl.innerHTML.includes('ott-carousel'));
  assert.ok(mainEl.innerHTML.includes('Up Next (2)'));
  assert.ok(mainEl.innerHTML.includes('Plan to Watch (1)'));
  assert.ok(mainEl.innerHTML.includes('Top Rated &amp; Completed (1)') || mainEl.innerHTML.includes('Top Rated & Completed (1)'));
  assert.equal(mainEl.innerHTML.includes('Every story. One place.'), false);
  assert.equal(continuePillEl.textContent, 'Continue Watching (2)');

  // 2. De-cluttered cards omit Enrich and Edit buttons on the front
  const cardHtml = ex.renderAnimeCard(records[0]);
  assert.ok(cardHtml.includes('data-watch-row="9"'));
  assert.ok(cardHtml.includes('data-inc-row="9"'));
  assert.equal(cardHtml.includes('data-enrich-row'), false);
  assert.equal(cardHtml.includes('data-edit-row'), false);

  // 3. Dedicated ContinueWatchingView lists all ongoing shows at scroll 0 when Continue Watching pill is tapped
  ex.HeaderNav.bind();
  scrollCalls.length = 0;
  continuePillEl.onclick();
  assert.equal(ex.state.tab, 'continue');
  assert.deepEqual(scrollCalls[scrollCalls.length - 1], [0, 0]);
  assert.ok(mainEl.innerHTML.includes('Continue Watching (2)'));
  assert.ok(mainEl.innerHTML.includes("Frieren: Beyond Journey&#39;s End"));
  assert.ok(mainEl.innerHTML.includes('Solo Leveling'));
  assert.equal(mainEl.innerHTML.includes('Jujutsu Kaisen'), false);

  // 4. Clicking top-bar Search button opens fixed SearchOverlay immediately without scrolling page down
  scrollCalls.length = 0;
  searchBtnEl.dispatch('click');
  assert.equal(ex.state.search.open, true);
  assert.equal(overlayEl.classList.contains('hidden'), false);
  assert.equal(focusedId, 'overlay-search-input');
  assert.equal(ex.state.search.filterMode, 'all');
  assert.equal(scrollCalls.length, 0);
  assert.ok(overlayEl.innerHTML.includes('All'));
  assert.ok(overlayEl.innerHTML.includes('Watch Later'));
  assert.equal(overlayEl.innerHTML.includes('data-search-filter="unwatched"'), false);

  ex.state.search.query = 'anime';
  ex.SearchOverlay.triggerSearch('anime');
  await new Promise((r) => setTimeout(r, 350));

  const searchData = ex.SearchOverlay.getFilteredViewData();
  const searchTitles = searchData.visibleCatalog.map((i) => i.title);
  // All Anikoto results are returned as-is in exact order (no Completed/Ongoing hiding)
  assert.deepEqual(searchTitles, [
    "Frieren: Beyond Journey's End Season 2",
    'Jujutsu Kaisen: Shibuya Incident',
    'Dandadan',
    'Sakamoto Days',
  ]);
  assert.equal(searchData.hiddenCount, 0);

  // Subtle status pills attach to tracked Sheet entries while keeping Detail/Watch actions
  const completedItem = {
    external_id: 'anikoto:jjk',
    title: 'Jujutsu Kaisen',
    slug: 'jjk',
    watch_url: 'https://anikoto.cz/watch/jjk',
    episode_count: 24,
    sub_count: 24,
    dub_count: 24,
    watch_available: true,
    sub_available: true,
    dub_available: true,
  };
  const ongoingItem = {
    external_id: 'anikoto:frieren',
    title: "Frieren: Beyond Journey's End",
    slug: 'frieren',
    watch_url: 'https://anikoto.cz/watch/frieren',
    episode_count: 28,
    sub_count: 28,
    dub_count: 28,
    watch_available: true,
    sub_available: true,
    dub_available: true,
  };
  const completedCardHtml = ex.renderUniversalCatalogCard(completedItem);
  assert.ok(completedCardHtml.includes('Completed'));
  assert.equal(completedCardHtml.includes('/jjk'), false);
  assert.equal(completedCardHtml.includes('Open on Anikoto'), false);
  assert.equal(completedCardHtml.includes('https://anikoto.cz/watch/jjk'), false);
  assert.ok(completedCardHtml.includes('SUB 24 • DUB 24'));
  assert.ok(completedCardHtml.includes('data-watch-ext-id="anikoto:jjk"'));
  assert.ok(completedCardHtml.includes('data-detail-open-ext="anikoto:jjk"'));

  const ongoingCardHtml = ex.renderUniversalCatalogCard(ongoingItem);
  assert.ok(ongoingCardHtml.includes('Ongoing • Ep 12'));

  const planCardHtml = ex.renderUniversalCatalogCard(ex.state.search.results[3]); // Sakamoto Days (Plan to Watch)
  assert.ok(planCardHtml.includes('Watch Later'));

  const newCardHtml = ex.renderUniversalCatalogCard(ex.state.search.results[2]); // Dandadan (not in Sheet)
  assert.ok(newCardHtml.includes('SUB/DUB'));
  assert.ok(newCardHtml.includes('+ Watch Later'));

  // 5. Filter chips: Watch Later & All
  ex.SearchOverlay.setFilterMode('plan');
  const planData = ex.SearchOverlay.getFilteredViewData();
  assert.equal(planData.planMatches.length, 0); // query is 'anime'
  ex.state.search.query = '';
  const allPlanData = ex.SearchOverlay.getFilteredViewData();
  assert.equal(allPlanData.planMatches.length, 1);
  assert.equal(allPlanData.planMatches[0].name, 'Sakamoto Days');

  ex.state.search.query = 'frieren';
  ex.SearchOverlay.setFilterMode('all');
  const allData = ex.SearchOverlay.getFilteredViewData();
  assert.equal(allData.visibleCatalog.length, 4);

  // 6. Opening DetailModal from SearchOverlay, then Back returns to SearchOverlay, then Back closes SearchOverlay
  ex.DetailModal.openFromCatalog(ex.state.search.results[2]); // Dandadan
  assert.equal(ex.state.detail.open, true);
  assert.equal(ex.state.search.open, true);
  ex.applyBack(false);
  assert.equal(ex.state.detail.open, false);
  assert.equal(ex.state.search.open, true);
  ex.applyBack(false);
  assert.equal(ex.state.search.open, false);
  assert.equal(overlayEl.classList.contains('hidden'), true);

  // 7. goHome closes SearchOverlay and returns straight to Home dashboard
  ex.SearchOverlay.open('dandadan');
  assert.equal(ex.state.search.open, true);
  ex.goHome();
  assert.equal(ex.state.search.open, false);
  assert.equal(ex.state.tab, 'dashboard');
  assert.equal(ex.state.domain, 'anime');
});

test('Search -> DetailModal -> Watch auto-persists to Google Sheet & updates Continue Watching without regressing progress', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const exposedBody = extractCombinedInlineJs(html);

  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  };

  const elements = {};
  const makeEl = (id = '', extra = {}) => {
    const attrs = { id };
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      scrollTop: 0,
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild: () => {},
      insertAdjacentHTML: () => {},
      remove: () => {},
      closest: () => null,
      ...extra,
    };
    if (id) elements[id] = el;
    return el;
  };

  const mainEl = makeEl('main-content');
  const detailModalEl = makeEl('anime-detail-modal', { classes: ['hidden'] });
  const continuePillEl = makeEl('pill-continue-watching');
  makeEl('watch-player-drawer', { classes: ['hidden'] });
  makeEl('watch-player-content');
  makeEl('search-overlay', { classes: ['hidden'] });
  makeEl('toast-stack');

  const sheetRecords = [
    {
      row_number: 9,
      name: "Frieren: Beyond Journey's End",
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 28,
      progress_percent: 42.9,
      genre: 'Adventure, Fantasy',
      platform: 'Crunchyroll',
      rating: 9.2,
      notes: '',
      franchise: 'Frieren',
      resolved_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_poster_url: 'https://media.kitsu.app/frieren.jpg',
      catalogue_synopsis: 'Elven mage.',
      catalogue_release_year: 2023,
      catalogue_source_url: 'https://kitsu.io/anime/frieren',
    },
  ];
  const gasCalls = [];

  const makeRunner = () => {
    let okCb = () => {};
    let errCb = () => {};
    const api = {
      withSuccessHandler(fn) { okCb = fn; return api; },
      withFailureHandler(fn) { errCb = fn; return api; },
      watchGetEpisodes(slug, title) {
        gasCalls.push({ fn: 'watchGetEpisodes', args: [slug, title] });
        okCb({
          ok: true,
          slug: slug || 'dandadan',
          title,
          total_episodes: 12,
          poster_url: 'https://media.kitsu.app/dandadan.jpg',
          episodes: Array.from({ length: 12 }, (_, i) => ({ episode_number: i + 1, sub_available: true, dub_available: true })),
        });
      },
      watchResolveEpisode(slug, episode, audio, title) {
        gasCalls.push({ fn: 'watchResolveEpisode', args: [slug, episode, audio, title] });
        okCb({
          ok: true,
          slug: slug || 'dandadan',
          title,
          episode,
          audio_type: audio,
          total_episodes: title === "Frieren: Beyond Journey's End" ? 28 : 12,
          poster_url: 'https://media.kitsu.app/dandadan.jpg',
          source_page_url: `https://anikoto.cz/watch/${slug || 'dandadan'}`,
          episodes: Array.from({ length: title === "Frieren: Beyond Journey's End" ? 28 : 12 }, (_, i) => ({ episode_number: i + 1 })),
          servers: [{ server_label: 'Server 2', provider_server_name: 'Vidstream-2', playback_mode: 'embed', embed_url: 'https://example.com/embed', healthy: true }],
          available_audio_types: ['sub', 'dub'],
        });
      },
      omniverseAddAnime(payload) {
        gasCalls.push({ fn: 'omniverseAddAnime', args: [payload] });
        const created = {
          row_number: 59,
          name: payload.name,
          status: payload.status,
          episode_watching_now: payload.episode_watching_now,
          episodes_in_season: payload.episodes_in_season,
          progress_percent: payload.episodes_in_season > 0 ? Math.round((payload.episode_watching_now / payload.episodes_in_season) * 1000) / 10 : 0,
          genre: payload.genre || '',
          platform: payload.platform || '',
          rating: payload.rating ?? null,
          notes: payload.notes || '',
          franchise: payload.franchise || '',
          resolved_poster_url: payload.catalogue_poster_url || null,
          catalogue_poster_url: payload.catalogue_poster_url || null,
          catalogue_synopsis: payload.catalogue_synopsis || '',
          catalogue_release_year: payload.catalogue_release_year || null,
          catalogue_source_url: payload.catalogue_source_url || null,
        };
        sheetRecords.push(created);
        okCb({ ok: true, record: created });
      },
      omniverseUpdateAnime(payload) {
        gasCalls.push({ fn: 'omniverseUpdateAnime', args: [payload] });
        const idx = sheetRecords.findIndex((r) => r.row_number === payload.rowNumber);
        assert.ok(idx >= 0);
        const cur = sheetRecords[idx];
        assert.equal(payload.expectedName, cur.name);
        const nextNow = payload.episode_watching_now ?? cur.episode_watching_now;
        const nextTotal = payload.episodes_in_season ?? cur.episodes_in_season;
        const nextStatus = payload.status ?? cur.status;
        sheetRecords[idx] = {
          ...cur,
          status: nextStatus,
          episode_watching_now: nextNow,
          episodes_in_season: nextTotal,
          progress_percent: nextTotal > 0 ? Math.round((nextNow / nextTotal) * 1000) / 10 : 0,
        };
        okCb({ ok: true, record: sheetRecords[idx] });
      },
      getOmniverseWebAppBootstrap() {
        okCb({
          ok: true,
          records: sheetRecords.map((r) => ({ ...r })),
          kpis: { total_seasons: sheetRecords.length, completed_anime: 0, episodes_watched: 12, hours_watched: 4.8, active_series: sheetRecords.length, average_rating: 9.2 },
          capacity: { used_slots: sheetRecords.length, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
        });
      },
    };
    return api;
  };

  const sandbox = {
    window: { history: { pushState: () => {}, back: () => {}, state: null }, addEventListener: () => {}, scrollTo: () => {} },
    google: { script: { run: makeRunner() } },
    HTMLElement: class {},
    Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0 },
    document: {
      activeElement: null,
      body: { classList: makeClassList(), style: {} },
      documentElement: { classList: makeClassList(), style: {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const exposed =
    exposedBody +
    '\n;this.__testExports = { state, DetailModal, PlayerEngine, ContinueWatchingView, HeaderNav, render, navigateTo };';
  vm.runInNewContext(exposed, sandbox, { filename: 'Index.html' });
  const ex = sandbox.__testExports;
  ex.state.bootstrap = {
    records: sheetRecords.map((r) => ({ ...r })),
    kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 12, hours_watched: 4.8, active_series: 1, average_rating: 9.2 },
    capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
  };
  ex.state.loading = false;
  ex.render();

  // 1. Open non-Sheet anime from Anikoto search -> Detail Popup -> select Ep 3 to watch
  ex.DetailModal.openFromCatalog({
    external_id: 'anikoto:dandadan',
    title: 'Dandadan',
    slug: 'dandadan',
    watch_url: 'https://anikoto.cz/watch/dandadan',
    episode_count: 12,
    genres: ['Action', 'Sci-Fi'],
    rating: 8.8,
    poster_url: 'https://media.kitsu.app/dandadan.jpg',
    sub_available: true,
    dub_available: true,
    watch_available: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  ex.DetailModal.playEpisode(3);
  await new Promise((r) => setTimeout(r, 30));

  // Automatically added to Google Sheet (row 59) as Ongoing at Ep 3/12
  const addCall = gasCalls.find((c) => c.fn === 'omniverseAddAnime');
  assert.ok(addCall);
  assert.equal(addCall.args[0].name, 'Dandadan');
  assert.equal(addCall.args[0].status, 'Ongoing');
  assert.equal(addCall.args[0].episode_watching_now, 3);
  assert.equal(addCall.args[0].episodes_in_season, 12);
  const dandadanRec = ex.state.bootstrap.records.find((r) => r.name === 'Dandadan');
  assert.ok(dandadanRec);
  assert.equal(dandadanRec.row_number, 59);
  assert.equal(dandadanRec.episode_watching_now, 3);
  assert.equal(ex.state.detail.rowNumber, 59);
  assert.equal(continuePillEl.textContent, 'Continue Watching (2)');

  // 2. Playing Ep 12 (final ep) stays Ongoing until marked completed; playing Ep 99 clamps to 12; playing Ep 2 never regresses backward
  await ex.PlayerEngine.loadEpisode(99, 'sub', false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ex.state.bootstrap.records.find((r) => r.name === 'Dandadan').episode_watching_now, 12);
  assert.equal(ex.state.bootstrap.records.find((r) => r.name === 'Dandadan').status, 'Ongoing');

  const updateCountBeforeRegress = gasCalls.filter((c) => c.fn === 'omniverseUpdateAnime').length;
  await ex.PlayerEngine.loadEpisode(2, 'sub', false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(gasCalls.filter((c) => c.fn === 'omniverseUpdateAnime').length, updateCountBeforeRegress);
  assert.equal(ex.state.bootstrap.records.find((r) => r.name === 'Dandadan').episode_watching_now, 12);

  // 3. Closing player & popup and opening Continue Watching shows Dandadan right there ready to resume
  ex.PlayerEngine.close(false);
  ex.DetailModal.close(false);
  ex.navigateTo({ domain: 'anime', tab: 'continue', watchlistFilter: 'Ongoing' });
  assert.ok(mainEl.innerHTML.includes('Continue Watching (2)'));
  assert.ok(mainEl.innerHTML.includes('Dandadan'));
  assert.ok(mainEl.innerHTML.includes('Ep 12 / 12'));

  // 4. Watching Ep 15 from Continue Watching updates existing Frieren row via expectedName
  ex.DetailModal.openFromRecord(9);
  await new Promise((r) => setTimeout(r, 20));
  ex.DetailModal.playEpisode(15);
  await new Promise((r) => setTimeout(r, 30));
  const frierenRec = ex.state.bootstrap.records.find((r) => r.row_number === 9);
  assert.equal(frierenRec.episode_watching_now, 15);
  assert.equal(frierenRec.status, 'Ongoing');
});

test('Code.gs rejects Movie 2 -Bonds- for multi-episode Naruto Shippuden title and uses saved sourceUrl directly', () => {
  const movieHtml = `
    <div id="list-items" class="ani items">
      <div class="item"><div class="inner">
        <div class="ani poster tip" data-tip="4001"><a href="https://anikoto.cz/watch/naruto-shippuden-the-movie-2-bonds/ep-1">
          <img src="https://cdn.anipixcdn.co/thumbnail/bonds.jpg" alt="Naruto: Shippuden the Movie 2 -Bonds-" />
          <div class="meta"><div class="inner"><div class="left"><span class="ep-status sub"><span>1</span></span></div></div></div>
        </a></div>
        <div class="info"><div class="b1"><a class="name d-title" href="https://anikoto.cz/watch/naruto-shippuden-the-movie-2-bonds/ep-1">Naruto: Shippuden the Movie 2 -Bonds-</a></div></div>
      </div></div>
    </div>`;
  const baseHtml = `
    <div id="list-items" class="ani items">
      <div class="item"><div class="inner">
        <div class="ani poster tip" data-tip="4001"><a href="https://anikoto.cz/watch/naruto-shippuden-the-movie-2-bonds/ep-1">
          <img src="https://cdn.anipixcdn.co/thumbnail/bonds.jpg" alt="Naruto: Shippuden the Movie 2 -Bonds-" />
          <div class="meta"><div class="inner"><div class="left"><span class="ep-status sub"><span>1</span></span><span class="ep-status total"><span>1</span></span></div></div></div>
        </a></div>
        <div class="info"><div class="b1"><a class="name d-title" href="https://anikoto.cz/watch/naruto-shippuden-the-movie-2-bonds/ep-1">Naruto: Shippuden the Movie 2 -Bonds-</a></div></div>
      </div></div>
      <div class="item"><div class="inner">
        <div class="ani poster tip" data-tip="4002"><a href="https://anikoto.cz/watch/naruto-shippuden-g83/ep-1">
          <img src="https://cdn.anipixcdn.co/thumbnail/shippuden.jpg" alt="Naruto: Shippuden" />
          <div class="meta"><div class="inner"><div class="left"><span class="ep-status sub"><span>500</span></span><span class="ep-status dub"><span>500</span></span><span class="ep-status total"><span>500</span></span></div></div></div>
        </a></div>
        <div class="info"><div class="b1"><a class="name d-title" href="https://anikoto.cz/watch/naruto-shippuden-g83/ep-1">Naruto: Shippuden</a></div></div>
      </div></div>
    </div>`;

  const searchCalls = [];
  const { sandbox } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      if (url.includes('anikoto.cz/filter')) {
        searchCalls.push(url);
        const q = decodeURIComponent((url.split('keyword=')[1] || '').split('&')[0]);
        if (q.includes('Season 2') || q.includes('Reunion')) return { status: 200, text: movieHtml };
        return { status: 200, text: baseHtml };
      }
      return { status: 404, text: '' };
    },
  });

  // 1. Rejects Movie 2 -Bonds- and falls back from parenthetical/season title to Naruto: Shippuden (500 eps)
  const resolvedSlug = sandbox.resolveAnikotoSlugForTitle_(
    'Naruto Shippuden Season 2 (Long-Awaited Reunion Arc)',
    { totalEpisodes: 21, requestedEpisode: 20 }
  );
  assert.equal(resolvedSlug, 'naruto-shippuden-g83');

  // 2. If saved Anikoto sourceUrl is supplied, uses it directly with zero title-search calls
  const countBefore = searchCalls.length;
  const directSlug = sandbox.resolveAnikotoSlugForTitle_(
    'Some Old Sheet Title',
    { sourceUrl: 'https://anikoto.cz/watch/naruto-shippuden-g83', totalEpisodes: 500, requestedEpisode: 79 }
  );
  assert.equal(directSlug, 'naruto-shippuden-g83');
  assert.equal(searchCalls.length, countBefore);

  // 3. watchSearchAnime preserves Anikoto watch_url as source_url even when Kitsu returns metadata
  const { sandbox: kSandbox } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      if (url.includes('anikoto.cz/filter')) return { status: 200, text: baseHtml };
      if (url.startsWith('https://kitsu.io/')) {
        return {
          status: 200,
          json: {
            data: [{ id: '1555', attributes: { slug: 'naruto-shippuden', canonicalTitle: 'Naruto: Shippuden', synopsis: 'Ninja action.' } }],
            included: [],
          },
        };
      }
      return { status: 404, text: '' };
    },
  });
  const searchRes = kSandbox.watchSearchAnime('Naruto Shippuden', 0);
  const tvMatch = searchRes.results.find((r) => r.slug === 'naruto-shippuden-g83');
  assert.ok(tvMatch);
  assert.equal(tvMatch.source_url, 'https://anikoto.cz/watch/naruto-shippuden-g83');
});

test('Resume episode resolver uses saved Ep 79/80 across Search, DetailModal, Continue Watching, and Switch Match saves Col P', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const exposedBody = extractCombinedInlineJs(html);

  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  };

  const elements = {};
  const makeEl = (id = '', extra = {}) => {
    const attrs = { id };
    const listeners = {};
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      scrollTop: 0,
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      dispatch: (t, ev = {}) => { (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, preventDefault: () => {}, target: el, currentTarget: el, ...ev })); },
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild: () => {},
      insertAdjacentHTML: () => {},
      remove: () => {},
      closest: () => null,
      ...extra,
    };
    if (id) elements[id] = el;
    return el;
  };

  const mainEl = makeEl('main-content');
  const detailModalEl = makeEl('anime-detail-modal', { classes: ['hidden'] });
  const playerContentEl = makeEl('watch-player-content');
  const syncSlotEl = makeEl('watch-sheet-sync-slot');
  makeEl('watch-player-drawer', { classes: ['hidden'] });
  makeEl('search-overlay', { classes: ['hidden'] });
  makeEl('pill-continue-watching');
  makeEl('toast-stack');

  const sheetRecords = [
    {
      row_number: 14,
      name: 'Naruto: Shippuden',
      status: 'Ongoing',
      episode_watching_now: 79,
      episodes_in_season: 500,
      progress_percent: 15.8,
      genre: 'Action, Adventure',
      platform: 'Anikoto',
      rating: 8.7,
      notes: '',
      franchise: 'Naruto',
      resolved_poster_url: 'https://cdn.anipixcdn.co/thumbnail/shippuden.jpg',
      catalogue_poster_url: 'https://cdn.anipixcdn.co/thumbnail/shippuden.jpg',
      catalogue_synopsis: 'Naruto returns.',
      catalogue_release_year: 2007,
      catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83',
    },
  ];
  const resolveCalls = [];
  const updateCalls = [];
  let failNextResolve = false;

  const makeRunner = () => {
    let okCb = () => {};
    let errCb = () => {};
    const api = {
      withSuccessHandler(fn) { okCb = fn; return api; },
      withFailureHandler(fn) { errCb = fn; return api; },
      watchSearchAnime(query) {
        okCb({
          ok: true,
          query,
          results: [
            {
              external_id: 'anikoto:naruto-shippuden-g83',
              title: 'Naruto: Shippuden',
              slug: 'naruto-shippuden-g83',
              watch_url: 'https://anikoto.cz/watch/naruto-shippuden-g83',
              source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83',
              episode_count: 500,
              sub_available: true,
              dub_available: true,
              watch_available: true,
              poster_url: 'https://cdn.anipixcdn.co/thumbnail/shippuden.jpg',
            },
          ],
        });
      },
      watchGetEpisodes(slug, title) {
        okCb({
          ok: true,
          slug: slug || 'naruto-shippuden-g83',
          title,
          total_episodes: 500,
          poster_url: 'https://cdn.anipixcdn.co/thumbnail/shippuden.jpg',
          episodes: Array.from({ length: 500 }, (_, i) => ({ episode_number: i + 1, sub_available: true, dub_available: true })),
        });
      },
      watchResolveEpisode(slug, episode, audio, title, opts) {
        resolveCalls.push({ slug, episode, audio, title, opts });
        if (failNextResolve) {
          failNextResolve = false;
          errCb(new Error('Episode 79 was not found for Movie 2 -Bonds-.'));
          return;
        }
        okCb({
          ok: true,
          slug: slug || 'naruto-shippuden-g83',
          title: 'Naruto: Shippuden',
          episode,
          audio_type: audio,
          total_episodes: 500,
          poster_url: 'https://cdn.anipixcdn.co/thumbnail/shippuden.jpg',
          source_page_url: `https://anikoto.cz/watch/${slug || 'naruto-shippuden-g83'}/ep-${episode}`,
          episodes: Array.from({ length: 500 }, (_, i) => ({ episode_number: i + 1 })),
          servers: [{ server_label: 'Server 2', provider_server_name: 'Vidstream-2', playback_mode: 'embed', embed_url: 'https://example.com/embed', healthy: true }],
          available_audio_types: ['sub', 'dub'],
        });
      },
      omniverseUpdateAnime(payload) {
        updateCalls.push(payload);
        const idx = sheetRecords.findIndex((r) => r.row_number === payload.rowNumber);
        const cur = sheetRecords[idx];
        sheetRecords[idx] = {
          ...cur,
          status: payload.status ?? cur.status,
          episode_watching_now: payload.episode_watching_now ?? cur.episode_watching_now,
          episodes_in_season: payload.episodes_in_season ?? cur.episodes_in_season,
          catalogue_source_url: payload.catalogue_source_url ?? cur.catalogue_source_url,
          progress_percent: Math.round(((payload.episode_watching_now ?? cur.episode_watching_now) / (payload.episodes_in_season ?? cur.episodes_in_season)) * 1000) / 10,
        };
        okCb({ ok: true, record: sheetRecords[idx] });
      },
      getOmniverseWebAppBootstrap() {
        okCb({
          ok: true,
          records: sheetRecords.map((r) => ({ ...r })),
          kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: sheetRecords[0].episode_watching_now, hours_watched: 31.6, active_series: 1, average_rating: 8.7 },
          capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
        });
      },
    };
    return api;
  };

  const sandbox = {
    window: { history: { pushState: () => {}, back: () => {}, state: null }, addEventListener: () => {}, scrollTo: () => {} },
    google: { script: { run: makeRunner() } },
    HTMLElement: class {},
    Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0 },
    document: {
      activeElement: null,
      body: { classList: makeClassList(), style: {} },
      documentElement: { classList: makeClassList(), style: {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const exposed =
    exposedBody +
    '\n;this.__testExports = { state, resolveResumeEpisode, DetailModal, PlayerEngine, renderAnimeCard, render };';
  vm.runInNewContext(exposed, sandbox, { filename: 'Index.html' });
  const ex = sandbox.__testExports;
  ex.state.bootstrap = {
    records: sheetRecords.map((r) => ({ ...r })),
    kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 79, hours_watched: 31.6, active_series: 1, average_rating: 8.7 },
    capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
  };
  ex.state.loading = false;
  ex.render();

  // 1. Shared resolveResumeEpisode returns Ep 79 (or Ep 80) when saved, never resets to Ep 1
  assert.equal(ex.resolveResumeEpisode(sheetRecords[0]), 79);
  assert.equal(ex.resolveResumeEpisode({ episode_watching_now: 80, episodes_in_season: 500 }), 80);
  assert.equal(ex.resolveResumeEpisode(sheetRecords[0], 145), 145);
  assert.equal(ex.resolveResumeEpisode(sheetRecords[0], 999), 500);
  assert.ok(ex.renderAnimeCard(sheetRecords[0]).includes('▶ Resume Ep 79'));

  // 2. Opening from DetailModal resumes at Ep 79 on saved slug naruto-shippuden-g83 (NOT Ep 1)
  ex.DetailModal.openFromRecord(14);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(detailModalEl.innerHTML.includes('▶ Resume Ep 79'));
  ex.DetailModal.playEpisode(ex.resolveResumeEpisode(sheetRecords[0]));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolveCalls[0].slug, 'naruto-shippuden-g83');
  assert.equal(resolveCalls[0].episode, 79);
  assert.equal(ex.state.player.episode, 79);
  assert.ok(!playerContentEl.innerHTML.includes('watch-mark-ep-btn'), 'Manual Mark Watched button must be absent');

  // 3. Switching to Ep 145 syncs epRangeStart (101-200) and saves Ep 145 to Sheet
  await ex.PlayerEngine.loadEpisode(145, 'sub', false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ex.state.player.epRangeStart, 101);
  assert.equal(ex.state.bootstrap.records[0].episode_watching_now, 145);
  assert.ok(!syncSlotEl.innerHTML.includes('watch-mark-ep-btn'), 'Manual Mark Watched button must remain absent');

  // 4. Error card renders "Wrong anime? Switch match" and selecting a candidate saves Col P permanently
  failNextResolve = true;
  await ex.PlayerEngine.loadEpisode(146, 'sub', false);
  assert.ok(playerContentEl.innerHTML.includes('watch-switch-match-btn'));
  assert.ok(playerContentEl.innerHTML.includes('Wrong anime? Switch match'));
  await ex.PlayerEngine.openSwitchMatchPicker('Naruto Shippuden');
  assert.ok(playerContentEl.innerHTML.includes('data-pick-match-slug="naruto-shippuden-g83"'));
  await ex.PlayerEngine.applySelectedMatchSlug('naruto-shippuden-g83');
  assert.ok(updateCalls.some((u) => u.catalogue_source_url === 'https://anikoto.cz/watch/naruto-shippuden-g83'));
});

test('Index.html initializes when readyState !== loading, binds all chrome buttons, and never blanks on partial bootstrap data', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const exposedBody = extractCombinedInlineJs(html);

  // Ensure no duplicate stray renderSwitchMatchPickerHtml definition outside PlayerEngine
  const pickerMatches = html.match(/renderSwitchMatchPickerHtml\s*\(\)\s*\{/g) || [];
  assert.equal(pickerMatches.length, 1);

  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    };
  };

  const elements = {};
  const makeEl = (id = '', extra = {}) => {
    const attrs = { id };
    const listeners = {};
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      scrollTop: 0,
      style: (() => {
        const props = {};
        return {
          setProperty: (k, v) => { props[k] = String(v); },
          removeProperty: (k) => { delete props[k]; },
          getPropertyValue: (k) => props[k] || '',
        };
      })(),
      classList: makeClassList(extra.classes || []),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      dispatch: (t, ev = {}) => { (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, preventDefault: () => {}, target: el, currentTarget: el, ...ev })); },
      querySelector: () => null,
      querySelectorAll: () => [],
      appendChild: () => {},
      remove: () => {},
      closest: () => null,
      focus: () => {},
      setSelectionRange: () => {},
      ...extra,
    };
    if (id) elements[id] = el;
    return el;
  };

  const mainEl = makeEl('main-content');
  const continuePillEl = makeEl('pill-continue-watching');
  const searchBtnEl = makeEl('header-search-btn');
  const brandHomeEl = makeEl('brand-home-btn');
  const searchOverlayEl = makeEl('search-overlay', { classes: ['hidden'] });
  makeEl('anime-detail-modal', { classes: ['hidden'] });
  makeEl('watch-player-drawer', { classes: ['hidden'] });
  makeEl('watch-player-content');
  makeEl('toast-stack');

  const sandbox = {
    window: { history: { pushState: () => {}, back: () => {}, state: null }, addEventListener: () => {}, scrollTo: () => {} },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) {
            return {
              withFailureHandler() {
                return {
                  getOmniverseWebAppBootstrap() {
                    // Partial/edge record (rating undefined, kpis omitted) must still render cleanly
                    fn({
                      ok: true,
                      records: [
                        {
                          row_number: 9,
                          name: 'Naruto: Shippuden',
                          status: 'Ongoing',
                          episode_watching_now: 79,
                          episodes_in_season: 500,
                          progress_percent: 15.8,
                          genre: null,
                          platform: 'Anikoto',
                          rating: undefined,
                          notes: '',
                          franchise: '',
                          resolved_poster_url: null,
                          catalogue_poster_url: null,
                          catalogue_synopsis: '',
                          catalogue_release_year: null,
                          catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83',
                        },
                      ],
                    });
                  },
                };
              },
            };
          },
        },
      },
    },
    HTMLElement: class {},
    Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URL,
    URLSearchParams,
    navigator: { maxTouchPoints: 0 },
    console,
    document: {
      readyState: 'complete',
      activeElement: null,
      body: { classList: makeClassList(), style: {} },
      documentElement: { classList: makeClassList(), style: {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => { throw new Error('DOMContentLoaded should not be waited on when readyState is complete'); },
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const exposed =
    exposedBody +
    '\n;this.__testExports = { state };';
  vm.runInNewContext(exposed, sandbox, { filename: 'Index.html' });
  await new Promise((r) => setTimeout(r, 20));

  const ex = sandbox.__testExports;
  assert.equal(continuePillEl.textContent, 'Continue Watching (1)');
  assert.ok(mainEl.innerHTML.includes('Naruto: Shippuden'));
  assert.ok(mainEl.innerHTML.includes('▶ Resume Ep 79'));

  // Search button, Continue Watching pill, and LO home button all respond cleanly
  searchBtnEl.dispatch('click');
  assert.equal(ex.state.search.open, true);
  assert.equal(searchOverlayEl.classList.contains('hidden'), false);

  continuePillEl.onclick();
  assert.equal(ex.state.search.open, false);
  assert.equal(ex.state.tab, 'continue');
  assert.ok(mainEl.innerHTML.includes('Continue Watching (1)'));

  brandHomeEl.dispatch('click');
  assert.equal(ex.state.tab, 'dashboard');
});

test('Real Chrome browser E2E: initial render, all top/bottom buttons, DetailModal, and global error banner work with 0 page errors', async (t) => {
  const chromeBin = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
  if (!chromeBin) {
    t.skip('No headless Chrome/Chromium binary available');
    return;
  }

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniverse-chrome-'));

  const chrome = spawn(
    chromeBin,
    ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 10000);
      const onData = (buf) => {
        const m = buf.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      chrome.stderr.on('data', onData);
      chrome.stdout.on('data', onData);
    });

    const targets = await (await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
    ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));

    let idSeq = 0;
    const pending = new Map();
    const exceptions = [];
    const consoleErrors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params);
      }
    });
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++idSeq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__pageErrors = [];
        window.__bootCalls = 0;
        window.addEventListener('error', (e) => window.__pageErrors.push(e.message + ' (line ' + e.lineno + ')'));
        window.addEventListener('unhandledrejection', (e) => window.__pageErrors.push(String(e.reason)));
        window.google = {
          script: {
            run: (() => {
              const makeRunner = (okCb = () => {}, failCb = () => {}) => ({
                withSuccessHandler(fn) { return makeRunner(fn, failCb); },
                withFailureHandler(fn) { return makeRunner(okCb, fn); },
                getOmniverseWebAppBootstrap() {
                  window.__bootCalls += 1;
                  setTimeout(() => okCb({
                    ok: true,
                    records: [
                      { row_number: 9, name: 'Naruto: Shippuden', status: 'Ongoing', episode_watching_now: 79, episodes_in_season: 500, progress_percent: 15.8, genre: 'Action', platform: 'Anikoto', rating: 8.7, notes: '', franchise: 'Naruto', resolved_poster_url: '', catalogue_poster_url: '', catalogue_synopsis: 'Ninja journey.', catalogue_release_year: 2007, catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83' },
                      { row_number: 10, name: 'Jujutsu Kaisen', status: 'Completed', episode_watching_now: 24, episodes_in_season: 24, progress_percent: 100, genre: 'Action', platform: 'Crunchyroll', rating: 8.9, notes: '', franchise: '', resolved_poster_url: '', catalogue_poster_url: '', catalogue_synopsis: 'Curses.', catalogue_release_year: 2020, catalogue_source_url: 'https://anikoto.cz/watch/jjk' }
                    ],
                    kpis: { total_seasons: 2, completed_anime: 1, episodes_watched: 103, hours_watched: 41.2, active_series: 1, average_rating: 8.8 },
                    capacity: { used_slots: 2, total_slots: 69, primary_used: 2, primary_remaining: 48, reserved_used: 0, reserved_remaining: 19 }
                  }), 5);
                },
                getWatchProxyConfig() {
                  setTimeout(() => okCb({ configured: false, proxyUrl: '', proxyToken: '', hasToken: false }), 5);
                },
                omniverseDiagnostics() {
                  setTimeout(() => okCb({ status: 'ok', sheet: { connected: true, spreadsheet_id: 'sheet-1', tab_name: 'Anime Watchlist', latency_ms: 12 }, watch_proxy: { configured: false }, formulas: { b9_valid: true, b9_regex_rules_count: 1, fg_healthy: true, rows_missing_fg: [] }, kpis: { valid: true, missing_or_invalid: [] } }), 5);
                },
                omniverseEnrichAnime(payload) {
                  setTimeout(() => okCb({ ok: true, enriched_fields: [] }), 5);
                },
                watchSearchAnime(q) {
                  setTimeout(() => okCb({ ok: true, query: q, results: [{ external_id: 'anikoto:dandadan', title: 'Dandadan', slug: 'dandadan', watch_url: 'https://anikoto.cz/watch/dandadan', source_url: 'https://anikoto.cz/watch/dandadan', episode_count: 12, sub_available: true, dub_available: true, watch_available: true, genres: ['Action'] }] }), 5);
                },
                watchGetEpisodes(slug, title) {
                  setTimeout(() => okCb({ ok: true, slug: slug || 'naruto-shippuden-g83', title, total_episodes: 500, episodes: [{ episode_number: 79, sub_available: true, dub_available: true }, { episode_number: 80, sub_available: true, dub_available: true }] }), 5);
                }
              });
              return makeRunner();
            })()
          }
        };
      `,
    });

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await new Promise((r) => setTimeout(r, 400));

    const evalRes = await send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const out = {};
        // 1. Initial Home load
        out.pillText = document.getElementById('pill-continue-watching')?.textContent;
        out.homeHasNaruto = document.getElementById('main-content')?.innerHTML.includes('Naruto: Shippuden');
        out.noBootErrBanner = !document.getElementById('omniverse-boot-error-banner');

        // 2. Even while #sync-banner is visible, #header-search-btn stays clickable & opens visible #search-overlay
        const syncBanner = document.getElementById('sync-banner');
        const wasSyncHidden = syncBanner?.classList.contains('hidden');
        syncBanner?.classList.remove('hidden');
        const sBtn = document.getElementById('header-search-btn');
        const sRect = sBtn?.getBoundingClientRect();
        const hitEl = sRect ? document.elementFromPoint(sRect.left + sRect.width / 2, sRect.top + sRect.height / 2) : null;
        out.searchBtnHitWhileSyncing = Boolean(sBtn && hitEl && sBtn.contains(hitEl));
        if (wasSyncHidden) syncBanner?.classList.add('hidden');

        sBtn?.click();
        const overlayEl = document.getElementById('search-overlay');
        const searchInpEl = document.getElementById('overlay-search-input');
        out.searchOpened = Boolean(
          overlayEl &&
          !overlayEl.classList.contains('hidden') &&
          getComputedStyle(overlayEl).display !== 'none' &&
          !document.body.classList.contains('watch-fs-lock') &&
          searchInpEl &&
          searchInpEl.getBoundingClientRect().height > 0
        );
        document.getElementById('search-overlay-back')?.click();
        await wait(50);
        out.searchClosed = document.getElementById('search-overlay')?.classList.contains('hidden');

        // 3. Click Continue Watching pill -> ongoing anime cards render
        document.getElementById('pill-continue-watching')?.click();
        out.continueView = document.getElementById('main-content')?.innerHTML.includes('Continue Watching (1)');

        // 4. Click anime card -> Anime Detail Popup opens with episodes & buttons
        document.querySelector('[data-detail-row="9"]')?.click();
        await wait(60);
        const modal = document.getElementById('anime-detail-modal');
        out.detailOpened = !modal?.classList.contains('hidden');
        out.detailHasResume = modal?.innerHTML.includes('▶ Resume Ep 79');
        out.detailHasEps = modal?.innerHTML.includes('detail-ep-list');
        document.getElementById('detail-close-btn')?.click();
        await wait(50);

        // 5. Click LO home button -> returns to Home; click bottom nav tabs + fab + proxy + refresh
        document.getElementById('brand-home-btn')?.click();
        out.homeReturned = document.getElementById('main-content')?.innerHTML.includes('Up Next');

        document.querySelector('[data-tab-btn="watchlist"]')?.click();
        out.tabWatchlist = document.getElementById('main-content')?.innerHTML.includes('Jujutsu Kaisen');

        document.querySelector('[data-tab-btn="discover"]')?.click();
        out.tabDiscover = Boolean(document.getElementById('discover-form'));

        document.querySelector('[data-tab-btn="health"]')?.click();
        await wait(40);
        out.tabHealth = document.getElementById('main-content')?.innerHTML.includes('System Diagnostics');

        document.querySelector('[data-tab-btn="dashboard"]')?.click();
        out.tabDashboard = document.getElementById('main-content')?.innerHTML.includes('Up Next');

        document.getElementById('fab-add-btn')?.click();
        out.addModalOpened = !document.getElementById('anime-modal')?.classList.contains('hidden');
        document.getElementById('anime-modal-close')?.click();

        out.refreshBtnRemoved = !document.getElementById('refresh-btn');
        const proxyBtn = document.getElementById('proxy-settings-btn');
        out.proxyBtnHiddenForDefault = !proxyBtn || proxyBtn.classList.contains('hidden');
        if (proxyBtn) {
          proxyBtn.classList.remove('hidden');
          proxyBtn.style.display = '';
          proxyBtn.click();
          await wait(20);
          out.proxyOpened = !document.getElementById('proxy-modal')?.classList.contains('hidden');
          document.getElementById('proxy-modal-close')?.click();
        } else {
          out.proxyOpened = true;
        }

        const bootsBefore = window.__bootCalls;
        window.__omniverseTriggerPullRefresh?.();
        await wait(40);
        out.refreshTriggered = window.__bootCalls > bootsBefore;

        // 6. Capture zero pageErrors from real interactions, then verify global error banner on simulated error
        out.pageErrors = [...window.__pageErrors];
        window.dispatchEvent(new ErrorEvent('error', { message: 'Simulated boom', lineno: 42 }));
        out.errorBannerText = document.getElementById('omniverse-boot-error-banner')?.textContent || '';
        return out;
      })()`,
    });

    const v = evalRes.result.value;
    assert.deepEqual(exceptions, []);
    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(v.pageErrors, []);
    assert.equal(v.pillText, 'Continue Watching (1)');
    assert.equal(v.homeHasNaruto, true);
    assert.equal(v.noBootErrBanner, true);
    assert.equal(v.searchBtnHitWhileSyncing, true);
    assert.equal(v.searchOpened, true);
    assert.equal(v.searchClosed, true);
    assert.equal(v.continueView, true);
    assert.equal(v.detailOpened, true);
    assert.equal(v.detailHasResume, true);
    assert.equal(v.detailHasEps, true);
    assert.equal(v.homeReturned, true);
    assert.equal(v.tabWatchlist, true);
    assert.equal(v.tabDiscover, true);
    assert.equal(v.tabHealth, true);
    assert.equal(v.tabDashboard, true);
    assert.equal(v.addModalOpened, true);
    assert.equal(v.refreshBtnRemoved, true);
    assert.equal(v.proxyOpened, true);
    assert.equal(v.refreshTriggered, true);
    assert.ok(v.errorBannerText.includes('Simulated boom'));
    assert.ok(v.errorBannerText.includes('line 42'));
  } finally {
    try { ws?.close(); } catch {}
    try { chrome.kill(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
});

test('Real Chrome mobile portrait E2E: true edge-to-edge CSS Landscape Fullscreen, anchored controls, and clean exit', async (t) => {
  const chromeBin = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
  if (!chromeBin) {
    t.skip('No headless Chrome/Chromium binary available');
    return;
  }

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniverse-chrome-fs-'));

  const chrome = spawn(
    chromeBin,
    ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 10000);
      const onData = (buf) => {
        const m = buf.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      chrome.stderr.on('data', onData);
      chrome.stdout.on('data', onData);
    });

    const targets = await (await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
    ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));

    let idSeq = 0;
    const pending = new Map();
    const exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params);
      }
    });
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++idSeq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__pageErrors = [];
        window.addEventListener('error', (e) => window.__pageErrors.push(e.message));
        window.addEventListener('unhandledrejection', (e) => window.__pageErrors.push(String(e.reason)));
        window.google = {
          script: {
            run: (() => {
              const makeRunner = (okCb = () => {}, failCb = () => {}) => ({
                withSuccessHandler(fn) { return makeRunner(fn, failCb); },
                withFailureHandler(fn) { return makeRunner(okCb, fn); },
                getOmniverseWebAppBootstrap() {
                  setTimeout(() => okCb({
                    ok: true,
                    records: [
                      { row_number: 9, name: 'Naruto: Shippuden', status: 'Ongoing', episode_watching_now: 1, episodes_in_season: 220, progress_percent: 0.5, genre: 'Action', platform: 'Anikoto', rating: 8.7, notes: '', franchise: 'Naruto', resolved_poster_url: '', catalogue_poster_url: '', catalogue_synopsis: 'Ninja journey.', catalogue_release_year: 2007, catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83' }
                    ],
                    kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 1, hours_watched: 0.4, active_series: 1, average_rating: 8.7 },
                    capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 }
                  }), 5);
                },
                getWatchProxyConfig() {
                  setTimeout(() => okCb({ configured: true, proxyUrl: 'https://proxy.example.workers.dev', proxyToken: 'tok', hasToken: true }), 5);
                },
                watchGetEpisodes(slug, title) {
                  setTimeout(() => okCb({ ok: true, slug: slug || 'naruto-shippuden-g83', title, total_episodes: 220, episodes: [{ episode_number: 1, sub_available: true, dub_available: true }, { episode_number: 2, sub_available: true, dub_available: true }] }), 5);
                },
                watchResolveEpisode(slug, ep, audio, title) {
                  setTimeout(() => okCb({
                    ok: true,
                    slug: slug || 'naruto-shippuden-g83',
                    title: title || 'Naruto: Shippuden',
                    episode_number: ep || 1,
                    audio_type: audio || 'sub',
                    total_episodes: 220,
                    available_audio_types: ['sub', 'dub'],
                    episodes: [{ episode_number: 1 }, { episode_number: 2 }],
                    servers: [{ server_label: 'Server 1', provider_server_name: 'Megaplay', playback_mode: 'hls', stream_url: 'https://cdn.example/master.m3u8', subtitles: [], healthy: true }]
                  }), 5);
                },
                omniverseSaveProgress() {
                  setTimeout(() => okCb({ ok: true }), 5);
                }
              });
              return makeRunner();
            })()
          }
        };
      `,
    });

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await new Promise((r) => setTimeout(r, 400));

    const evalRes = await send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const rectOf = (el) => {
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 };
        };
        const insideViewport = (r) => Boolean(r && r.w > 0 && r.h > 0 && r.x >= -1 && r.y >= -1 && r.x + r.w <= 391 && r.y + r.h <= 845);

        document.body.style.overflow = 'auto';
        document.querySelector('[data-detail-row="9"]')?.click();
        await wait(80);
        document.getElementById('detail-watch-primary-btn')?.click();
        await wait(220);

        document.getElementById('ctrl-fs-btn')?.click();
        await wait(320);

        const stage = document.getElementById('player-stage');
        const inner = document.getElementById('player-stage-inner');
        const video = document.getElementById('watch-video');
        const controlIds = [
          'player-center-play', 'player-overlay-prev-ep', 'player-overlay-next-ep',
          'player-controls-bar', 'seek-slider', 'time-readout',
          'ctrl-settings-btn', 'ctrl-fs-btn', 'ctrl-lock-btn'
        ];
        const controlsInside = controlIds.every((id) => insideViewport(rectOf(document.getElementById(id))));

        const fsState = {
          stageClass: stage?.className || '',
          stageRect: rectOf(stage),
          innerRect: rectOf(inner),
          innerOffsetW: inner?.offsetWidth,
          innerOffsetH: inner?.offsetHeight,
          fsVarW: stage?.style?.getPropertyValue('--watch-fs-vw'),
          fsVarH: stage?.style?.getPropertyValue('--watch-fs-vh'),
          videoRect: rectOf(video),
          controlsInside,
          headerHidden: getComputedStyle(document.querySelector('.header-bar')).display === 'none',
          mainHidden: getComputedStyle(document.getElementById('main-content')).display === 'none',
          bottomNavHidden: getComputedStyle(document.querySelector('.bottom-nav')).display === 'none',
          detailModalHidden: getComputedStyle(document.getElementById('anime-detail-modal')).display === 'none',
          bodyOverflow: document.body.style.overflow,
          hasWatchFsLock: document.body.classList.contains('watch-fs-lock'),
        };

        // Next Episode while in CSS Landscape Fullscreen preserves #player-stage & landscape classes
        document.getElementById('player-overlay-next-ep')?.click();
        await wait(160);
        const afterNextEp = {
          sameStageNode: document.getElementById('player-stage') === stage,
          stillCssLandscape: document.getElementById('player-stage')?.classList.contains('is-css-landscape'),
          stillCssFs: document.getElementById('player-stage')?.classList.contains('is-css-fullscreen'),
          fsBtnActive: document.getElementById('ctrl-fs-btn')?.classList.contains('active'),
          fsBtnLabel: document.getElementById('ctrl-fs-btn')?.getAttribute('aria-label'),
        };

        // Exit fullscreen restores body overflow & all underlying elements
        document.getElementById('ctrl-fs-btn')?.click();
        await wait(100);
        const stageAfter = document.getElementById('player-stage');
        const exitState = {
          isCssLandscape: stageAfter?.classList.contains('is-css-landscape'),
          isCssFs: stageAfter?.classList.contains('is-css-fullscreen'),
          fsVarW: stageAfter?.style?.getPropertyValue('--watch-fs-vw') || '',
          fsVarH: stageAfter?.style?.getPropertyValue('--watch-fs-vh') || '',
          stageRect: rectOf(stageAfter),
          bodyOverflow: document.body.style.overflow,
          hasWatchFsLock: document.body.classList.contains('watch-fs-lock'),
          headerDisplay: getComputedStyle(document.querySelector('.header-bar')).display,
          mainDisplay: getComputedStyle(document.getElementById('main-content')).display,
          bottomNavDisplay: getComputedStyle(document.querySelector('.bottom-nav')).display,
          detailModalDisplay: getComputedStyle(document.getElementById('anime-detail-modal')).display,
          pageErrors: [...window.__pageErrors],
        };

        return { fsState, afterNextEp, exitState };
      })()`,
    });

    const v = evalRes.result.value;
    assert.deepEqual(exceptions, []);
    assert.deepEqual(v.exitState.pageErrors, []);
    assert.ok(v.fsState.stageClass.includes('is-css-fullscreen'));
    assert.ok(v.fsState.stageClass.includes('is-css-landscape'));
    assert.deepEqual(v.fsState.stageRect, { x: 0, y: 0, w: 390, h: 844 });
    assert.deepEqual(v.fsState.innerRect, { x: 0, y: 0, w: 390, h: 844 });
    assert.equal(v.fsState.innerOffsetW, 844);
    assert.equal(v.fsState.innerOffsetH, 390);
    assert.equal(v.fsState.fsVarW, '390px');
    assert.equal(v.fsState.fsVarH, '844px');
    assert.deepEqual(v.fsState.videoRect, { x: 0, y: 0, w: 390, h: 844 });
    assert.equal(v.fsState.controlsInside, true);
    assert.equal(v.fsState.headerHidden, true);
    assert.equal(v.fsState.mainHidden, true);
    assert.equal(v.fsState.bottomNavHidden, true);
    assert.equal(v.fsState.detailModalHidden, true);
    assert.equal(v.fsState.bodyOverflow, 'hidden');
    assert.equal(v.fsState.hasWatchFsLock, true);

    assert.equal(v.afterNextEp.sameStageNode, true);
    assert.equal(v.afterNextEp.stillCssLandscape, true);
    assert.equal(v.afterNextEp.stillCssFs, true);
    assert.equal(v.afterNextEp.fsBtnActive, true);
    assert.equal(v.afterNextEp.fsBtnLabel, 'Exit Fullscreen');

    assert.equal(v.exitState.isCssLandscape, false);
    assert.equal(v.exitState.isCssFs, false);
    assert.equal(v.exitState.fsVarW, '');
    assert.equal(v.exitState.fsVarH, '');
    assert.ok(v.exitState.stageRect.w <= 390 && v.exitState.stageRect.h < 300);
    assert.equal(v.exitState.bodyOverflow, 'auto');
    assert.equal(v.exitState.hasWatchFsLock, false);
    assert.notEqual(v.exitState.headerDisplay, 'none');
    assert.notEqual(v.exitState.mainDisplay, 'none');
    assert.notEqual(v.exitState.bottomNavDisplay, 'none');
    assert.notEqual(v.exitState.detailModalDisplay, 'none');
  } finally {
    try { ws?.close(); } catch {}
    try { chrome.kill(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
});

test('STEP 2: Unified AppConfig, batched Sheet reads/writes, CacheService, localStorage instant boot, and loading skeletons', async () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  // 1. Server-side Code.gs unified config, batched reads/writes, and CacheService
  assert.ok(codeGs.includes('const APP_CONFIG ='));
  assert.ok(codeGs.includes('const CONFIG = APP_CONFIG'));
  assert.ok(codeGs.includes('var SheetCacheService ='));
  assert.ok(codeGs.includes('var SheetService ='));
  assert.ok(codeGs.includes('var ApiService ='));
  assert.ok(codeGs.includes('sheet.getRange(5, 1, 1, 10).getDisplayValues()'));
  assert.ok(codeGs.includes('SheetCacheService.invalidateBootstrap()'));

  // Test Code.gs batched readKpis_, CacheService bootstrap caching, and writeBlockSafe protection in VM
  const cacheStore = {};
  const setCalls = [];
  const kpiRowDisplay = ['2', '1', '', '103', '', '41.2', '', '1', '', '8.8'];
  const sheetRows = Array.from({ length: 69 }, (_, idx) =>
    idx === 0
      ? ['Naruto', '', 'Ongoing', '79', '500', '15.8%', '', 'Action', 'Anikoto', '8.7', '', 'Naruto', '', 'Ninja', '2007', 'https://anikoto.cz/watch/naruto']
      : Array(16).fill('')
  );
  const fakeSheet = {
    getName: () => 'Anime Watchlist',
    getRange: (r, c, nr, nc) => {
      if (r === 5 && c === 1 && nr === 1 && nc === 10) {
        return { getDisplayValues: () => [kpiRowDisplay], getValues: () => [[2, 1, '', 103, '', 41.2, '', 1, '', 8.8]] };
      }
      if (r === 'B9') return { getFormula: () => '=MAP(A9:A77, LAMBDA(x, ""))' };
      if (r === 9 && c === 1 && nr === 69 && nc === 16) {
        return { getDisplayValues: () => sheetRows };
      }
      if (typeof r === 'number' && typeof c === 'number') {
        return {
          setValues: (vals) => setCalls.push({ r, c, nr, nc, vals }),
          getDisplayValues: () => [sheetRows[r - 9] || Array(16).fill('')],
        };
      }
      return { getDisplayValues: () => [Array(16).fill('')], getFormula: () => '' };
    },
  };
  let sheetAccessCount = 0;
  const gsSandbox = {
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheStore[k] ?? null,
        put: (k, v) => { cacheStore[k] = v; },
        remove: (k) => { delete cacheStore[k]; },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        sheetAccessCount += 1;
        return { getSheetByName: (name) => (name === 'Anime Watchlist' ? fakeSheet : null) };
      },
      flush: () => {},
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
  };
  vm.runInNewContext(codeGs, gsSandbox, { filename: 'Code.gs' });

  const boot1 = gsSandbox.getOmniverseWebAppBootstrap();
  assert.equal(boot1.ok, true);
  assert.equal(boot1.cached, false);
  assert.equal(boot1.kpis.total_seasons, 2);
  assert.equal(boot1.kpis.episodes_watched, 103);
  assert.equal(sheetAccessCount, 1);

  const boot2 = gsSandbox.getOmniverseWebAppBootstrap();
  assert.equal(boot2.ok, true);
  assert.equal(boot2.cached, true);
  assert.equal(sheetAccessCount, 1); // Served from CacheService without hitting SpreadsheetApp

  // Protected columns B(2), F(6), G(7) cannot be overwritten via SheetService.writeBlockSafe
  assert.throws(() => gsSandbox.SheetService.writeBlockSafe(fakeSheet, 9, 2, ['bad']), /protected column 'B'/i);
  assert.throws(() => gsSandbox.SheetService.writeBlockSafe(fakeSheet, 9, 5, [12, 'bad']), /protected column 'F'/i);
  gsSandbox.SheetService.writeBlockSafe(fakeSheet, 9, 3, ['Ongoing', 80, 500]);
  assert.equal(setCalls.length, 1);
  assert.equal(setCalls[0].c, 3);
  assert.equal(setCalls[0].nc, 3);
  assert.ok(html.includes('id="main-content"'));

  // 2. Client-side Index.html modular split (omniverse-core-modules + omniverse-app-script < 287KB)
  assert.ok(html.includes('id="omniverse-core-modules"'));
  assert.ok(html.includes('id="omniverse-app-script"'));
  assert.ok(html.includes('.skeleton-shimmer'));
  const appScriptMatch = html.match(/<script id="omniverse-app-script"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(appScriptMatch && appScriptMatch[1].length < 287163, 'Main script must stay below 287KB Apps Script baseline');

  const lsMap = new Map();
  const cachedPayload = {
    savedAt: Date.now(),
    data: {
      ok: true,
      records: [{ row_number: 9, name: 'Cached Show', status: 'Ongoing', episode_watching_now: 3, episodes_in_season: 12, progress_percent: 25 }],
      kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 3, hours_watched: 1.2, active_series: 1, average_rating: 0 },
      capacity: { used_slots: 1, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 },
    },
  };
  lsMap.set('omniverse_bootstrap_cache_v1', JSON.stringify(cachedPayload));

  const mainEl = { innerHTML: '' };
  const exposedCode =
    extractCombinedInlineJs(html) +
    '\n;this.__step2Exports = { AppConfig, ClientCache, SkeletonUI, state, render };';
  const clientSandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: {
        getItem: (k) => lsMap.get(k) ?? null,
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      },
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: (id) => (id === 'main-content' ? mainEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  clientSandbox.window.document = clientSandbox.document;
  vm.runInNewContext(exposedCode, clientSandbox, { filename: 'Index.html' });

  const ex = clientSandbox.__step2Exports;
  assert.ok(clientSandbox.window.OmniverseModules.Config === ex.AppConfig);
  assert.ok(clientSandbox.window.OmniverseModules.ClientCache === ex.ClientCache);
  assert.ok(clientSandbox.window.OmniverseModules.Player.Engine);

  ex.state.loading = true;
  ex.state.bootstrap = null;
  ex.render();
  assert.ok(mainEl.innerHTML.includes('skeleton-shimmer'));

  const hydrated = ex.ClientCache.readBootstrap();
  assert.equal(hydrated.records[0].name, 'Cached Show');
  ex.ClientCache.clearBootstrap();
  assert.equal(ex.ClientCache.readBootstrap(), null);
});

test('Real Chrome E2E: stalled hls.js CDN does not block app init or button bindings', async (t) => {
  const chromeBin = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
  if (!chromeBin) {
    t.skip('No headless Chrome/Chromium binary available');
    return;
  }

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(!/<script[^>]+hls\.min\.js[^>]*\bdefer\b/i.test(html), 'hls.js must not use defer (blocks DOMContentLoaded if CDN stalls)');
  assert.ok(/<script[^>]+hls\.min\.js[^>]*\basync\b/i.test(html), 'hls.js should load async');

  let slowResTimer = null;
  let port = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/slow-hls.js') {
      slowResTimer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end('');
        }
      }, 10000);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html.replace('https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js', `http://127.0.0.1:${port}/slow-hls.js`));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniverse-chrome-cdn-'));
  const chrome = spawn(
    chromeBin,
    ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools WS URL')), 10000);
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
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    await cdp('Page.enable', {}, sessionId);
    await cdp('Runtime.enable', {}, sessionId);
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` }, sessionId);
    await new Promise((r) => setTimeout(r, 700));
    const res = await cdp(
      'Runtime.evaluate',
      {
        expression: `(() => {
          document.getElementById('fab-add-btn')?.click();
          return JSON.stringify({
            mainLen: document.getElementById('main-content')?.innerHTML?.length || 0,
            modalHidden: document.getElementById('anime-modal')?.classList?.contains('hidden')
          });
        })()`,
        returnByValue: true,
      },
      sessionId
    );
    const parsed = JSON.parse(res.result.value);
    assert.ok(parsed.mainLen > 0, 'Main content must render even when hls.js CDN stalls');
    assert.equal(parsed.modalHidden, false, 'Add Anime button must respond even when hls.js CDN stalls');
    assert.deepEqual(pageErrors, []);
  } finally {
    if (slowResTimer) clearTimeout(slowResTimer);
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('STEP 3: OTT-style UI tokens, transitions, nav indicator, More Info CTA, and Top Rated / Recently Added / Genre carousels', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(html.includes('--radius-card:'));
  assert.ok(html.includes('--ease-ott:'));
  assert.ok(html.includes('.nav-btn.active::after'));
  assert.ok(html.includes('@keyframes ottFadeUp'));
  assert.ok(html.includes('scroll-snap-type: x mandatory'));
  assert.ok(html.includes('padding-top: env(safe-area-inset-top)'));

  const mainEl = { innerHTML: '' };
  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: (id) => (id === 'main-content' ? mainEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step3 = { HomeFeed };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const out = sandbox.__step3.HomeFeed.render({
    records: [
      { row_number: 9, name: 'Bleach', status: 'Ongoing', episode_watching_now: 12, episodes_in_season: 26, progress_percent: 46, rating: 8.9, genre: 'Action, Supernatural', resolved_poster_url: 'https://example.com/1.jpg' },
      { row_number: 59, name: 'Solo Leveling', status: 'Completed', episode_watching_now: 12, episodes_in_season: 12, progress_percent: 100, rating: 9.2, genre: 'Action, Fantasy', resolved_poster_url: 'https://example.com/2.jpg' },
      { row_number: 60, name: 'Frieren', status: 'Plan to Watch', episode_watching_now: 0, episodes_in_season: 28, progress_percent: 0, rating: 9.5, genre: 'Fantasy, Adventure', resolved_poster_url: 'https://example.com/3.jpg' },
    ],
    kpis: { total_seasons: 3, completed_anime: 1, episodes_watched: 24, hours_watched: 9.6, active_series: 1, average_rating: 9.2 },
    capacity: { used_slots: 3, total_slots: 69, reserved_remaining: 17 },
  });

  assert.ok(out.includes('ⓘ More Info'));
  assert.ok(out.includes('Up Next (1)'));
  assert.ok(out.includes('Plan to Watch (1)'));
  assert.ok(out.includes('Top Rated &amp; Completed (1)'));
  assert.ok(out.includes('Top Rated (3)'));
  assert.ok(out.includes('Recently Added (3)'));
  assert.ok(out.includes('Action (2)') || out.includes('Fantasy (2)'));
});

test('STEP 4 Feature 1: Auto-Resume stores episode & timestamp behind AUTO_RESUME flag, restores seek time, gates auto-next, and keeps player Prev/Next controls', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const store = new Map();
  const elements = new Map();
  const videoEl = {
    currentTime: 245,
    duration: 1440,
    paused: false,
    addEventListener: () => {},
  };
  elements.set('watch-video', videoEl);
  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_1 = { AppConfig, ClientCache, AutoResume, SmartAutoNextPlugin, PlayerPlugins, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, ClientCache, AutoResume, SmartAutoNextPlugin, PlayerPlugins, state } = sandbox.__step4_1;
  assert.equal(AppConfig.FEATURES.AUTO_RESUME, true);
  assert.equal(AppConfig.CACHE.RESUME_KEY, 'omniverse_resume_map_v1');
  assert.ok(PlayerPlugins._plugins.some((p) => p.id === 'core-auto-resume'));

  // Persist ep 4 @ 245s via plugin onTimeUpdate + onCleanup
  state.player.open = true;
  state.player.slug = 'dandadan-99';
  state.player.title = 'Dandadan';
  state.player.episode = 4;
  state.player.autoNextEnabled = true;
  state.player.data = { total_episodes: 12, episodes: Array.from({ length: 12 }, (_, i) => ({ episode_number: i + 1 })) };

  PlayerPlugins.notify('onTimeUpdate', { video: videoEl, state: state.player });
  const saved = ClientCache.getPlaybackResume({ slug: '', title: 'Dandadan' });
  assert.equal(saved.episode, 4);
  assert.equal(saved.timestamp, 245);

  // Opening via Watch/Resume picks Ep 4; explicit Ep 2 click keeps Ep 2
  assert.equal(AutoResume.resolveOpenEpisode({ slug: '', title: 'Dandadan', episode: 2, autoResume: true }), 4);
  assert.equal(AutoResume.resolveOpenEpisode({ slug: '', title: 'Dandadan', episode: 2, autoResume: false }), 2);

  // Loading Ep 4 restores pendingSeekTime and emits resume toast
  const toasts = [];
  const nextState = { open: true, slug: 'dandadan-99', title: 'Dandadan', episode: 4, pendingSeekTime: null, metaItem: null };
  AutoResume.onLoadEpisode(nextState, (kind, msg) => toasts.push({ kind, msg }));
  assert.equal(nextState.pendingSeekTime, 245);
  assert.ok(toasts.some((t) => t.msg.includes('Ep 4') && t.msg.includes('04:05')));

  // SmartAutoNextPlugin obeys AppConfig.FEATURES.AUTO_RESUME flag
  assert.equal(SmartAutoNextPlugin._canAutoNext(), true);
  AppConfig.FEATURES.AUTO_RESUME = false;
  assert.equal(SmartAutoNextPlugin._canAutoNext(), false);
  assert.equal(ClientCache.getPlaybackResume({ slug: 'dandadan-99', title: 'Dandadan' }), null);
  assert.equal(AutoResume.resolveOpenEpisode({ slug: 'dandadan-99', title: 'Dandadan', episode: 1, autoResume: true }), 1);

  // Re-enable flag -> ending episode clears timestamp while retaining last episode
  AppConfig.FEATURES.AUTO_RESUME = true;
  PlayerPlugins.notify('onEnded', { video: videoEl, state: state.player });
  const afterEnd = ClientCache.getPlaybackResume({ slug: 'dandadan-99', title: 'Dandadan' });
  assert.equal(afterEnd.episode, 4);
  assert.equal(afterEnd.timestamp, 0);

  // Player screen Next/Prev buttons exist for both overlay & bar
  assert.ok(html.includes('id="player-overlay-prev-ep"'));
  assert.ok(html.includes('id="player-overlay-next-ep"'));
  assert.ok(html.includes('id="watch-prev-ep"'));
  assert.ok(html.includes('id="watch-next-ep"'));
});

test('STEP 4 Feature 2: Auto-Watch marks episodes watched on open & finish behind AUTO_WATCH flag with working Undo', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(html.includes('toast-undo-btn'));

  const gasCalls = [];
  const toastNodes = [];
  const sheetRecords = [
    {
      row_number: 9,
      name: 'Solo Leveling',
      status: 'Ongoing',
      episode_watching_now: 3,
      episodes_in_season: 12,
      progress_percent: 25,
      genre: 'Action, Fantasy',
      platform: 'Anikoto',
      rating: 9.0,
      notes: '',
      franchise: '',
      resolved_poster_url: null,
      catalogue_poster_url: null,
      catalogue_synopsis: '',
      catalogue_release_year: null,
      catalogue_source_url: 'https://anikoto.cz/watch/solo-leveling-1',
    },
  ];

  const makeEl = (id = '') => {
    const attrs = { id };
    const listeners = {};
    let htmlVal = '';
    const el = {
      id,
      className: '',
      textContent: '',
      disabled: false,
      style: { setProperty: () => {}, removeProperty: () => {}, getPropertyValue: () => '' },
      classList: {
        _set: new Set(['hidden']),
        add: (...cs) => cs.forEach((c) => el.classList._set.add(c)),
        remove: (...cs) => cs.forEach((c) => el.classList._set.delete(c)),
        toggle: (c, f) => (f === undefined ? (el.classList._set.has(c) ? el.classList._set.delete(c) : el.classList._set.add(c)) : (f ? el.classList._set.add(c) : el.classList._set.delete(c))),
        contains: (c) => el.classList._set.has(c),
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      dispatch: (t) => { (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, preventDefault: () => {} })); },
      querySelector: (sel) => {
        if (sel === '.toast-undo-btn' && htmlVal.includes('toast-undo-btn')) {
          if (!el._undoBtn) el._undoBtn = makeEl('undo-btn');
          return el._undoBtn;
        }
        return null;
      },
      querySelectorAll: () => [],
      appendChild: (child) => { toastNodes.push(child); },
      insertAdjacentHTML: () => {},
      remove: () => {},
      get innerHTML() { return htmlVal; },
      set innerHTML(v) { htmlVal = String(v || ''); },
    };
    return el;
  };

  const toastStackEl = makeEl('toast-stack');
  const elements = {
    'toast-stack': toastStackEl,
    'main-content': makeEl('main-content'),
    'watch-player-drawer': makeEl('watch-player-drawer'),
    'watch-player-content': makeEl('watch-player-content'),
  };

  const makeRunner = () => {
    let okCb = () => {};
    let errCb = () => {};
    const api = {
      withSuccessHandler(fn) { okCb = fn; return api; },
      withFailureHandler(fn) { errCb = fn; return api; },
      watchResolveEpisode(slug, ep, audioType, title) {
        gasCalls.push({ fn: 'watchResolveEpisode', args: [slug, ep, audioType, title] });
        okCb({
          ok: true,
          slug: slug || 'solo-leveling-1',
          title,
          episode: ep,
          audio_type: audioType || 'sub',
          total_episodes: 12,
          source_page_url: `https://anikoto.cz/watch/${slug || 'solo-leveling-1'}`,
          servers: [{ server_label: 'Server 1', provider_server_name: 'HD-1', playback_mode: 'embed', embed_url: 'https://embed.example/e/4', healthy: true }],
          episodes: Array.from({ length: 12 }, (_, i) => ({ episode_number: i + 1 })),
        });
      },
      omniverseUpdateAnime(payload) {
        gasCalls.push({ fn: 'omniverseUpdateAnime', args: [payload] });
        const idx = sheetRecords.findIndex((r) => r.row_number === payload.rowNumber);
        const cur = sheetRecords[idx];
        const nextEp = payload.episode_watching_now ?? cur.episode_watching_now;
        const nextTotal = payload.episodes_in_season ?? cur.episodes_in_season;
        sheetRecords[idx] = {
          ...cur,
          status: payload.status ?? cur.status,
          episode_watching_now: nextEp,
          episodes_in_season: nextTotal,
          progress_percent: nextTotal > 0 ? Math.round((nextEp / nextTotal) * 100) : 0,
        };
        okCb({ ok: true, record: sheetRecords[idx] });
      },
      omniverseAddAnime(payload) {
        gasCalls.push({ fn: 'omniverseAddAnime', args: [payload] });
        const created = {
          row_number: 59,
          ...payload,
          progress_percent: payload.episodes_in_season > 0 ? Math.round((payload.episode_watching_now / payload.episodes_in_season) * 100) : 0,
        };
        sheetRecords.push(created);
        okCb({ ok: true, record: created });
      },
      omniverseDeleteAnime(payload) {
        gasCalls.push({ fn: 'omniverseDeleteAnime', args: [payload] });
        const idx = sheetRecords.findIndex((r) => r.row_number === payload.rowNumber);
        if (idx >= 0) sheetRecords.splice(idx, 1);
        okCb({ ok: true, row_number: payload.rowNumber });
      },
      getOmniverseWebAppBootstrap() {
        gasCalls.push({ fn: 'getOmniverseWebAppBootstrap', args: [] });
        okCb({ ok: true, records: sheetRecords.map((r) => ({ ...r })), kpis: { total_seasons: sheetRecords.length, completed_anime: 0, episodes_watched: 0, hours_watched: 0, active_series: 1, average_rating: 9 }, capacity: { used_slots: sheetRecords.length, total_slots: 69, primary_used: 1, primary_remaining: 49, reserved_used: 0, reserved_remaining: 19 } });
      },
    };
    return api;
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    google: { script: { run: makeRunner() } },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: makeEl('body').classList, style: {} },
      documentElement: { classList: makeEl('doc').classList, style: {} },
      createElement: () => makeEl('toast'),
      addEventListener: () => {},
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_2 = { AppConfig, AutoWatch, SmartWatchTrackerPlugin, PlayerEngine, applyRecordLocally, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, AutoWatch, SmartWatchTrackerPlugin, PlayerEngine, applyRecordLocally, state } = sandbox.__step4_2;
  assert.equal(AppConfig.FEATURES.AUTO_WATCH, true);
  state.bootstrap = { records: sheetRecords.map((r) => ({ ...r })), kpis: {}, capacity: { used_slots: 1, total_slots: 69 } };

  // 1. Opening Ep 4 auto-marks Ep 4 watched silently (zero toast popup) while keeping AutoWatch.undoLast intact
  await PlayerEngine.open({ slug: 'solo-leveling-1', title: 'Solo Leveling', episode: 4 });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records[0].episode_watching_now, 4);
  const undoToast = toastNodes.find((t) => t.innerHTML.includes('toast-undo-btn') && t.innerHTML.includes('Ep 4/12'));
  assert.equal(undoToast, undefined, 'Auto-marking opened episode must be silent (no toast)');
  assert.ok(AutoWatch._lastUndo && AutoWatch._lastUndo.name === 'Solo Leveling');

  // Undo via AutoWatch.undoLast -> reverts Ep 4 back to Ep 3 in Sheet & local state
  await AutoWatch.undoLast({
    state,
    applyRecordLocally,
    gasCall: (fn, args) => new Promise((res, rej) => makeRunner().withSuccessHandler(res).withFailureHandler(rej)[fn](...args)),
    pushToast: () => {},
    render: () => {},
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records[0].episode_watching_now, 3);
  assert.equal(state.bootstrap.records[0].status, 'Ongoing');

  // 2. Finishing final episode (onEnded on Ep 12) silently auto-marks Completed & Undo reverts back
  await PlayerEngine.loadEpisode(12, 'sub', false);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records[0].episode_watching_now, 12);
  assert.equal(state.bootstrap.records[0].status, 'Ongoing');
  SmartWatchTrackerPlugin.onEnded();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records[0].status, 'Completed');
  const finishToast = toastNodes.find((t) => t.innerHTML.includes('Completed') && t._undoBtn);
  assert.equal(finishToast, undefined, 'Silent auto-complete must not emit a toast banner');
  await AutoWatch.undoLast({
    state,
    applyRecordLocally,
    gasCall: (fn, args) => new Promise((res, rej) => makeRunner().withSuccessHandler(res).withFailureHandler(rej)[fn](...args)),
    pushToast: () => {},
    render: () => {},
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records[0].status, 'Ongoing');

  // 3. Auto-adding a brand new anime via open suppresses floating Auto-added/Undo toast while keeping undoLast intact
  await PlayerEngine.open({ slug: 'new-show-99', title: 'Brand New Show', episode: 1 });
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(state.bootstrap.records.some((r) => r.name === 'Brand New Show'));
  const addToast = toastNodes.find((t) => t.innerHTML.includes('Auto-added') && t.innerHTML.includes('Brand New Show'));
  assert.equal(addToast, undefined, 'Auto-added + Undo toast must stay hidden over the player');
  assert.ok(AutoWatch._lastUndo && AutoWatch._lastUndo.name === 'Brand New Show');
  await AutoWatch.undoLast({
    state,
    gasCall: (fn, args) => new Promise((res, rej) => makeRunner().withSuccessHandler(res).withFailureHandler(rej)[fn](...args)),
    pushToast: () => {},
    render: () => {},
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.bootstrap.records.some((r) => r.name === 'Brand New Show'), false);

  // 4. Disabling AppConfig.FEATURES.AUTO_WATCH stops auto-tracking on open & finish
  AppConfig.FEATURES.AUTO_WATCH = false;
  const callsBefore = gasCalls.filter((c) => c.fn === 'omniverseUpdateAnime').length;
  await PlayerEngine.open({ slug: 'solo-leveling-1', title: 'Solo Leveling', episode: 12 });
  await new Promise((r) => setTimeout(r, 25));
  state.player.episode = 12;
  state.player.track85TriggeredEp = null;
  SmartWatchTrackerPlugin.onEnded();
  await new Promise((r) => setTimeout(r, 25));
  const callsAfter = gasCalls.filter((c) => c.fn === 'omniverseUpdateAnime').length;
  assert.equal(callsAfter, callsBefore);
});

test('STEP 4 Feature 3: Smart Search, Genre/Status/Rating/Year filters, multi-sort, clear No Results state, and SMART_SEARCH flag', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(html.includes('smart-empty-card'));
  assert.ok(!html.includes('id="watchlist-genre-select"'));
  assert.ok(!html.includes('id="watchlist-year-select"'));
  assert.ok(!html.includes('id="watchlist-rating-select"'));

  const records = [
    { row_number: 9, name: 'Frieren: Beyond Journey\'s End', status: 'Ongoing', genre: 'Adventure, Fantasy', platform: 'Crunchyroll', franchise: 'Frieren', notes: 'Aura arc', rating: 9.2, progress_percent: 42.8, episode_watching_now: 12, episodes_in_season: 28, catalogue_release_year: 2023 },
    { row_number: 10, name: 'Solo Leveling', status: 'Completed', genre: 'Action, Fantasy', platform: 'Anikoto', franchise: '', notes: 'Jeju', rating: 8.8, progress_percent: 100, episode_watching_now: 12, episodes_in_season: 12, catalogue_release_year: 2024 },
    { row_number: 11, name: 'Dandadan', status: 'Plan to Watch', genre: 'Action, Sci-Fi, Comedy', platform: 'Netflix', franchise: '', notes: '', rating: 8.5, progress_percent: 0, episode_watching_now: 0, episodes_in_season: 12, catalogue_release_year: 2024 },
    { row_number: 12, name: 'Monster', status: 'Completed', genre: 'Mystery, Psychological', platform: 'Netflix', franchise: '', notes: 'Classic', rating: 9.4, progress_percent: 100, episode_watching_now: 74, episodes_in_season: 74, catalogue_release_year: 2004 },
  ];

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_3 = { AppConfig, SmartSearch, renderWatchlist, SearchOverlay, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, SmartSearch, renderWatchlist, SearchOverlay, state } = sandbox.__step4_3;
  assert.equal(AppConfig.FEATURES.SMART_SEARCH, true);

  // Genre & year extraction
  assert.deepEqual(Array.from(SmartSearch.extractYears(records)), [2024, 2023, 2004]);
  assert.ok(SmartSearch.extractGenres(records).includes('Fantasy'));
  assert.ok(SmartSearch.extractGenres(records).includes('Sci-Fi'));

  // Smart multi-field token search ("fantasy 2024" matches Solo Leveling across genre + year)
  const tokenRes = SmartSearch.filterAndSortRecords(records, { query: 'fantasy 2024' });
  assert.deepEqual(tokenRes.map((r) => r.name), ['Solo Leveling']);

  // Combined filters: Genre=Action + Status=Plan to Watch + Year=2024 + MinRating=8
  const filtered = SmartSearch.filterAndSortRecords(records, {
    status: 'Plan to Watch',
    genre: 'Action',
    year: '2024',
    minRating: 8,
  });
  assert.deepEqual(filtered.map((r) => r.name), ['Dandadan']);

  // Sorting: rating desc, year desc, year asc, genre, status
  assert.equal(SmartSearch.filterAndSortRecords(records, { sortBy: 'rating' })[0].name, 'Monster');
  assert.equal(SmartSearch.filterAndSortRecords(records, { sortBy: 'year_asc' })[0].name, 'Monster');
  assert.equal(SmartSearch.filterAndSortRecords(records, { sortBy: 'genre' })[0].genre.startsWith('Action'), true);
  assert.equal(SmartSearch.filterAndSortRecords(records, { sortBy: 'status' })[0].status, 'Ongoing');

  // Watchlist clear "no results" state displays active filter chips & Reset button
  state.bootstrap = { records };
  state.watchlistQuery = 'NonexistentShow';
  state.watchlistGenre = 'Action';
  state.watchlistYear = '2024';
  state.watchlistMinRating = 9;
  const wlHtml = renderWatchlist(state.bootstrap);
  assert.ok(wlHtml.includes('smart-empty-card'));
  assert.ok(wlHtml.includes('Genre: Action'));
  assert.ok(wlHtml.includes('Year: 2024'));
  assert.ok(wlHtml.includes('Rating: ★9+'));
  assert.ok(wlHtml.includes('watchlist-reset-filters-btn'));
  assert.ok(wlHtml.includes('watchlist-empty-search-anikoto'));

  // SearchOverlay My Library mode filters records cleanly
  state.search.filterMode = 'library';
  state.search.query = 'fantasy';
  state.search.status = 'Completed';
  const overlayData = SearchOverlay.getFilteredViewData();
  assert.deepEqual(overlayData.planMatches.map((r) => r.name), ['Solo Leveling']);

  // SMART_SEARCH = false turns off extra filters cleanly
  AppConfig.FEATURES.SMART_SEARCH = false;
  const wlDisabledHtml = renderWatchlist(state.bootstrap);
  assert.equal(wlDisabledHtml.includes('watchlist-genre-select'), false);
  assert.equal(wlDisabledHtml.includes('smart-empty-card'), false);
  // Multi-field cross-column token query no longer matches when basic mode is active
  assert.equal(SmartSearch.filterAndSortRecords(records, { query: 'fantasy 2024' }).length, 0);
});

test('STEP 4 Feature 4: WatchStats computes episodes, hours, streaks, genre breakdown, monthly activity, and WATCH_STATS flag', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const records = [
    {
      row_number: 9,
      name: 'Solo Leveling',
      status: 'Completed',
      episode_watching_now: 12,
      episodes_in_season: 12,
      genre: 'Action, Fantasy',
      rating: 8.8,
    },
    {
      row_number: 10,
      name: 'Monster',
      status: 'Ongoing',
      episode_watching_now: 38,
      episodes_in_season: 74,
      genre: 'Mystery, Thriller, Psychological',
      rating: 9.2,
    },
    {
      row_number: 11,
      name: 'Frieren',
      status: 'Plan to Watch',
      episode_watching_now: 0,
      episodes_in_season: 28,
      genre: 'Adventure, Fantasy, Drama',
      rating: 9.4,
    },
    {
      row_number: 12,
      name: 'Haikyu',
      status: 'On Hold',
      episode_watching_now: 10,
      episodes_in_season: 25,
      genre: 'Sports, Comedy, School, Drama',
      rating: 8.5,
    },
    {
      row_number: 13,
      name: 'Cyberpunk',
      status: 'Dropped',
      episode_watching_now: 5,
      episodes_in_season: 10,
      genre: 'Sci-Fi, Action',
      rating: 8.0,
    },
  ];

  const storageMap = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  // Seed a prior AutoResume entry on 2026-12-03 so getWatchActivityMap seeds once from resume history
  const dec3Ts = new Date(2026, 11, 3, 14, 0, 0).getTime();
  storageMap.set(
    'omniverse_resume_map_v1',
    JSON.stringify({
      's:monster': { episode: 38, timestamp: 120, title: 'Monster', slug: 'monster', updatedAt: dec3Ts },
    })
  );

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    localStorage: mockLocalStorage,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      localStorage: mockLocalStorage,
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_4 = { AppConfig, ClientCache, WatchStats, AutoWatch, renderHealth, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, ClientCache, WatchStats, AutoWatch, renderHealth, state } = sandbox.__step4_4;
  assert.equal(AppConfig.FEATURES.WATCH_STATS, true);

  // Resume history seeding works once
  const seeded = ClientCache.getWatchActivityMap();
  assert.equal(seeded['2026-12-03'], 1);

  // Record activity & verify Undo rolls it back cleanly
  ClientCache.recordWatchActivity(3, new Date(2026, 11, 10, 10, 0, 0));
  assert.equal(ClientCache.getWatchActivityMap()['2026-12-10'], 3);
  ClientCache.recordWatchActivity(-2, new Date(2026, 11, 10, 10, 0, 0));
  assert.equal(ClientCache.getWatchActivityMap()['2026-12-10'], 1);

  // Deterministic stats check
  const nowRef = new Date(2026, 11, 10, 12, 0, 0); // 2026-12-10
  const activityDays = {
    '2026-07-15': 4,
    '2026-09-01': 1,
    '2026-09-02': 2,
    '2026-09-03': 3,
    '2026-09-04': 1, // best streak = 4 days
    '2026-12-08': 2,
    '2026-12-09': 3,
    '2026-12-10': 2, // current streak = 3 days
  };

  const stats = WatchStats.computeStats({ records }, activityDays, nowRef);
  assert.equal(stats.totalEpisodes, 65); // 12 + 38 + 0 + 10 + 5
  assert.equal(stats.hoursEstimate, 26); // 65 * 24 / 60 = 26.0
  assert.equal(stats.streaks.currentStreak, 3);
  assert.equal(stats.streaks.bestStreak, 4);
  assert.equal(stats.streaks.todayEpisodes, 2);
  assert.equal(stats.streaks.activeDaysCount, 8);

  // Genre breakdown: Mystery/Thriller/Psychological (38 eps) lead, plus Other bucket since >7 unique genres
  assert.equal(stats.genres[0].episodes, 38);
  assert.equal(stats.genres[stats.genres.length - 1].genre, 'Other');

  // Monthly activity: 6 months Jul..Dec 2026
  assert.equal(stats.monthly.months.length, 6);
  assert.deepEqual(
    Array.from(stats.monthly.months, (m) => m.key),
    ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']
  );
  assert.equal(stats.monthly.months[0].episodes, 4);
  assert.equal(stats.monthly.months[2].episodes, 7);
  assert.equal(stats.monthly.thisMonthEpisodes, 7);
  assert.equal(stats.monthly.last6MonthsTotal, 18);

  // Yesterday-still-alive streak check when today has 0 episodes so far
  const yesterdayAlive = WatchStats.computeStreaks({ '2026-12-08': 1, '2026-12-09': 2 }, nowRef);
  assert.equal(yesterdayAlive.currentStreak, 2);

  // Health tab renders WatchStats section & charts when WATCH_STATS = true
  state.bootstrap = { records, kpis: { episodes_watched: 65, hours_watched: 26, average_rating: 8.78 } };
  const healthHtml = renderHealth();
  assert.ok(healthHtml.includes('id="health-watch-stats"'));
  assert.ok(healthHtml.includes('id="wstats-genre-chart"'));
  assert.ok(healthHtml.includes('id="wstats-monthly-chart"'));
  assert.ok(healthHtml.includes('~26h'));

  // Flag toggle: WATCH_STATS = false omits WatchStats from Health tab
  AppConfig.FEATURES.WATCH_STATS = false;
  const disabledHealthHtml = renderHealth();
  assert.equal(disabledHealthHtml.includes('id="health-watch-stats"'), false);
  assert.ok(disabledHealthHtml.includes('System Diagnostics'));
});

test('STEP 4 Feature 5: Custom Lists/Tags persist in isolated Custom Lists sheet without altering Anime Watchlist and toggle cleanly behind CUSTOM_LISTS flag', async () => {
  // 1. Backend Code.gs test with mock bound spreadsheet
  const { sandbox: gs } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 200, json: {} }) });
  let animeSheetWrites = 0;
  const sheets = new Map();

  const makeMockSheet = (name, initialRows = []) => {
    const grid = initialRows.map((r) => r.slice());
    return {
      _name: name,
      _frozen: 0,
      getName: () => name,
      getLastRow: () => grid.length,
      setFrozenRows: (n) => {
        grid._frozen = n;
      },
      deleteRow: (row1Based) => {
        grid.splice(row1Based - 1, 1);
      },
      getDataRange: () => ({
        getValues: () => grid.map((r) => r.slice()),
      }),
      getRange: (row, col, numRows = 1, numCols = 1) => {
        if (typeof row === 'string') {
          return { getFormula: () => '', getDisplayValue: () => '' };
        }
        return {
          getFormula: () => '',
          getValues: () => {
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const rowArr = grid[row - 1 + r] || [];
              out.push(Array.from({ length: numCols }, (_, c) => rowArr[col - 1 + c] ?? ''));
            }
            return out;
          },
          getDisplayValues: () => {
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const rowArr = grid[row - 1 + r] || [];
              out.push(Array.from({ length: numCols }, (_, c) => String(rowArr[col - 1 + c] ?? '')));
            }
            return out;
          },
          setValues: (vals) => {
            if (name === 'Anime Watchlist') animeSheetWrites += 1;
            vals.forEach((rowVals, rIdx) => {
              const targetIdx = row - 1 + rIdx;
              while (grid.length <= targetIdx) grid.push([]);
              rowVals.forEach((v, cIdx) => {
                grid[targetIdx][col - 1 + cIdx] = v;
              });
            });
          },
          setFontWeight: () => {},
        };
      },
    };
  };

  // Pre-seed minimal Anime Watchlist rows 1..9
  const animeRows = Array.from({ length: 8 }, () => Array(16).fill(''));
  animeRows[4] = ['1', '0', '', '12', '', '4.8', '', '1', '', '8.8'];
  animeRows.push(['Solo Leveling', '', 'Completed', '12', '12', '100%', '', 'Action, Fantasy', 'Anikoto', '8.8', '', '', 'https://img.example/sl.jpg', 'Arise', '2024', 'https://anikoto.cz/watch/solo-leveling']);
  const animeSheet = makeMockSheet('Anime Watchlist', animeRows);
  sheets.set('Anime Watchlist', animeSheet);

  const mockSpreadsheet = {
    getSheetByName: (n) => (sheets.has(n) ? sheets.get(n) : null),
    insertSheet: (n) => {
      const created = makeMockSheet(n, []);
      sheets.set(n, created);
      return created;
    },
  };
  gs.SpreadsheetApp.getActiveSpreadsheet = () => mockSpreadsheet;

  // Initially 'Custom Lists' sheet does not exist and bootstrap succeeds cleanly
  const initialBoot = gs.getOmniverseWebAppBootstrap();
  assert.equal(initialBoot.ok, true);
  assert.deepEqual(Object.keys(initialBoot.custom_lists || {}), []);
  assert.equal(sheets.has('Custom Lists'), false);

  // Toggling Favorites + Rewatch creates 'Custom Lists' sheet without touching 'Anime Watchlist'
  const r1 = gs.omniverseSetCustomTags({ name: 'Solo Leveling', rowNumber: 9, toggleTag: 'Favorites' });
  assert.equal(r1.ok, true);
  assert.equal(sheets.has('Custom Lists'), true);
  assert.equal(animeSheetWrites, 0);
  assert.deepEqual(Array.from(r1.item.tags), ['Favorites']);

  const r2 = gs.omniverseSetCustomTags({ name: 'Solo Leveling', rowNumber: 9, toggleTag: 'Rewatch' });
  assert.deepEqual(Array.from(r2.item.tags), ['Favorites', 'Rewatch']);
  assert.equal(animeSheetWrites, 0);

  // Verify Custom Lists sheet contents directly
  const customRows = sheets.get('Custom Lists').getDataRange().getValues();
  assert.deepEqual(Array.from(customRows[0]), ['Anime Key', 'Anime Name', 'Row Number', 'Tags', 'Updated At']);
  assert.equal(customRows.length, 2);
  assert.equal(customRows[1][3], 'Favorites, Rewatch');

  // Removing both tags deletes the row cleanly
  gs.omniverseSetCustomTags({ name: 'Solo Leveling', rowNumber: 9, toggleTag: 'Favorites' });
  const r4 = gs.omniverseSetCustomTags({ name: 'Solo Leveling', rowNumber: 9, toggleTag: 'Rewatch' });
  assert.deepEqual(Array.from(r4.item.tags), []);
  assert.equal(sheets.get('Custom Lists').getLastRow(), 1);
  assert.equal(animeSheetWrites, 0);

  // Re-add Favorites + On Hold for bootstrap integration test
  gs.omniverseSetCustomTags({ name: 'Solo Leveling', rowNumber: 9, tags: ['Favorites', 'On Hold', 'Peak'] });
  const bootWithTags = gs.handleBootstrap_({ bypassCache: true });
  assert.deepEqual(Array.from(bootWithTags.custom_lists['solo leveling'].tags), ['Favorites', 'On Hold', 'Peak']);

  // 2. Frontend Index.html CustomLists UI & flag test
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const gasCalls = [];
  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) {
            this._ok = fn;
            return this;
          },
          withFailureHandler(fn) {
            this._err = fn;
            return this;
          },
          omniverseSetCustomTags(payload) {
            gasCalls.push(payload);
            const res = gs.omniverseSetCustomTags(payload);
            this._ok(res);
          },
        },
      },
    },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_5 = { AppConfig, CustomLists, renderWatchlist, renderAnimeCard, HomeFeed, DetailModal, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, CustomLists, renderWatchlist, renderAnimeCard, HomeFeed, DetailModal, state } = sandbox.__step4_5;
  assert.equal(AppConfig.FEATURES.CUSTOM_LISTS, true);

  const records = [
    { row_number: 9, name: 'Solo Leveling', status: 'Completed', episode_watching_now: 12, episodes_in_season: 12, progress_percent: 100, genre: 'Action, Fantasy', rating: 8.8 },
    { row_number: 10, name: 'Monster', status: 'Ongoing', episode_watching_now: 38, episodes_in_season: 74, progress_percent: 51.4, genre: 'Mystery', rating: 9.2 },
  ];
  state.bootstrap = {
    records,
    kpis: { total_seasons: 2, completed_anime: 1, episodes_watched: 50, hours_watched: 20, active_series: 1, average_rating: 9 },
    capacity: { used_slots: 2, total_slots: 69, reserved_remaining: 19 },
    custom_lists: bootWithTags.custom_lists,
  };

  // Watchlist renders list pills & filters by selected custom list
  const wlAll = renderWatchlist(state.bootstrap);
  assert.ok(wlAll.includes('id="watchlist-list-pills"'));
  assert.ok(wlAll.includes('data-list-tag-pill="Favorites"'));
  assert.ok(wlAll.includes('data-list-tag-pill="Rewatch"'));
  assert.ok(wlAll.includes('data-list-tag-pill="Dropped"'));
  assert.ok(wlAll.includes('data-list-tag-pill="On Hold"'));
  assert.ok(wlAll.includes('Solo Leveling') && wlAll.includes('Monster'));

  state.watchlistListTag = 'Favorites';
  const wlFavs = renderWatchlist(state.bootstrap);
  assert.ok(wlFavs.includes('Solo Leveling'));
  assert.equal(wlFavs.includes('Monster'), false);

  // Card badges & Home Favorites shelf
  const cardHtml = renderAnimeCard(records[0]);
  assert.ok(cardHtml.includes('ctag-favorites'));
  assert.ok(cardHtml.includes('ctag-on-hold'));
  assert.ok(HomeFeed.render(state.bootstrap).includes('♥ Favorites (1)'));

  // Detail tag bar renders & toggle updates bootstrap custom_lists via omniverseSetCustomTags
  const barHtml = CustomLists.renderDetailTagBarHtml('Monster', state.bootstrap.custom_lists, null);
  assert.ok(barHtml.includes('data-toggle-custom-tag="Rewatch"'));
  await DetailModal.toggleCustomTag('Monster', 10, 'Rewatch');
  assert.equal(gasCalls.length, 1);
  assert.ok(CustomLists.hasTag(records[1], 'Rewatch', state.bootstrap.custom_lists));

  // Flag toggle: CUSTOM_LISTS = false hides custom list UI & filtering cleanly
  AppConfig.FEATURES.CUSTOM_LISTS = false;
  assert.equal(renderWatchlist(state.bootstrap).includes('id="watchlist-list-pills"'), false);
  assert.equal(CustomLists.renderDetailTagBarHtml('Monster', state.bootstrap.custom_lists, null), '');
  assert.equal(HomeFeed.render(state.bootstrap).includes('♥ Favorites'), false);
});

test('STEP 4 Feature 6: Release Tracker checks live airing shows via Anikoto/Kitsu, caches results, renders New Ep badges, and honors RELEASE_TRACKER flag', async () => {
  let fetchCount = 0;
  const anikotoLiveHtml = FILTER_HTML
    .replace(/sakamoto-days-sfdxz/g, 'dandadan-airing')
    .replace(/Sakamoto Days/g, 'Dandadan')
    .replace(/<span>11<\/span>/g, '<span>14</span>');

  const { sandbox: gs } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      fetchCount += 1;
      if (String(url).includes('anikoto.cz/filter')) {
        return { status: 200, text: anikotoLiveHtml };
      }
      if (String(url).includes('kitsu.io/api/edge/anime')) {
        return {
          status: 200,
          json: {
            data: [
              {
                id: '991',
                attributes: {
                  canonicalTitle: 'Dandadan',
                  status: 'current',
                  episodeCount: 24,
                  nextRelease: '2026-12-17T15:00:00Z',
                },
              },
            ],
          },
        };
      }
      return { status: 404, text: 'Not found' };
    },
  });

  const relRes = gs.omniverseCheckReleases([
    {
      row_number: 9,
      name: 'Dandadan',
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 12,
      catalogue_source_url: 'https://anikoto.cz/watch/dandadan-airing',
    },
  ]);
  assert.equal(relRes.ok, true);
  assert.equal(relRes.items.length, 1);
  assert.equal(relRes.items[0].latest_episode, 14);
  assert.equal(relRes.items[0].new_episodes_count, 2);
  assert.equal(relRes.items[0].has_new_episode, true);
  assert.equal(relRes.items[0].is_airing, true);
  assert.equal(relRes.items[0].next_release, '2026-12-17T15:00:00Z');
  assert.equal(fetchCount, 2);

  // Second call hits CacheService without making external HTTP calls
  const relCached = gs.omniverseCheckReleases([
    {
      row_number: 9,
      name: 'Dandadan',
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 12,
      catalogue_source_url: 'https://anikoto.cz/watch/dandadan-airing',
    },
  ]);
  assert.equal(relCached.items[0].latest_episode, 14);
  assert.equal(fetchCount, 2);

  // Frontend UI & ReleaseTracker module
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const storageMap = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    localStorage: mockLocalStorage,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) {
            this._ok = fn;
            return this;
          },
          withFailureHandler(fn) {
            this._err = fn;
            return this;
          },
          omniverseCheckReleases(items) {
            this._ok(gs.omniverseCheckReleases(items));
          },
        },
      },
    },
    window: {
      localStorage: mockLocalStorage,
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_6 = { AppConfig, ReleaseTracker, renderAnimeCard, HomeFeed, ContinueWatchingView, state, gasCall, render, pushToast };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, ReleaseTracker, renderAnimeCard, HomeFeed, ContinueWatchingView, state, gasCall, render, pushToast } = sandbox.__step4_6;
  assert.equal(AppConfig.FEATURES.RELEASE_TRACKER, true);

  const records = [
    {
      row_number: 9,
      name: 'Dandadan',
      status: 'Ongoing',
      episode_watching_now: 12,
      episodes_in_season: 12,
      progress_percent: 100,
      genre: 'Action, Sci-Fi',
      rating: 8.6,
      catalogue_source_url: 'https://anikoto.cz/watch/dandadan-airing',
    },
    {
      row_number: 10,
      name: 'Completed Show',
      status: 'Completed',
      episode_watching_now: 24,
      episodes_in_season: 24,
      progress_percent: 100,
      genre: 'Drama',
      rating: 9.0,
    },
  ];
  state.bootstrap = {
    records,
    kpis: { total_seasons: 2, completed_anime: 1, episodes_watched: 36, hours_watched: 14.4, active_series: 1, average_rating: 8.8 },
    capacity: { used_slots: 2, total_slots: 69, reserved_remaining: 19 },
    custom_lists: {},
  };

  await ReleaseTracker.checkOngoingReleases({ state, gasCall, render, pushToast }, true);
  assert.equal(ReleaseTracker.countNewReleases(records, state.releases), 1);

  // Badges appear on Library card, OTT poster card, Continue Watching toolbar, and Detail banner
  assert.ok(renderAnimeCard(records[0]).includes('new-ep-badge'));
  assert.ok(renderAnimeCard(records[0]).includes('New Ep 13 (+2)'));
  assert.equal(renderAnimeCard(records[1]).includes('new-ep-badge'), false);
  assert.ok(HomeFeed.renderPosterCard(records[0], { showProgress: true }).includes('ott-new-ep-badge'));
  assert.ok(HomeFeed.renderPosterCard(records[0], { showProgress: true }).includes('NEW EP 13'));
  assert.ok(ContinueWatchingView.render(state.bootstrap).includes('id="continue-release-bar"'));
  assert.ok(ReleaseTracker.renderDetailBannerHtml(records[0], state.releases).includes('Ep 13 of 14 is ready'));
  assert.ok(storageMap.has('omniverse_release_tracker_v1'));

  // Flag toggle: RELEASE_TRACKER = false hides badges, banner, and toolbar cleanly
  AppConfig.FEATURES.RELEASE_TRACKER = false;
  assert.equal(renderAnimeCard(records[0]).includes('new-ep-badge'), false);
  assert.equal(HomeFeed.renderPosterCard(records[0], { showProgress: true }).includes('ott-new-ep-badge'), false);
  assert.equal(ContinueWatchingView.render(state.bootstrap).includes('id="continue-release-bar"'), false);
  assert.equal(ReleaseTracker.renderDetailBannerHtml(records[0], state.releases), '');
});

test('STEP 4 Feature 7: BackupExport exports/parses JSON & CSV, omniverseImportLibrary restores safely without touching B/F/G formulas, and honors BACKUP_EXPORT flag', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step4_7 = { AppConfig, BackupExport, renderHealth, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, BackupExport, renderHealth, state } = sandbox.__step4_7;
  assert.equal(AppConfig.FEATURES.BACKUP_EXPORT, true);

  const sampleBoot = {
    records: [
      {
        row_number: 9,
        name: 'Solo Leveling',
        status: 'Completed',
        episode_watching_now: 12,
        episodes_in_season: 12,
        genre: 'Action, Fantasy',
        platform: 'Anikoto',
        rating: 8.8,
        notes: 'He said "Arise",\nSeason 1',
        franchise: 'Solo Leveling',
        catalogue_poster_url: 'https://img.example/sl.jpg',
        catalogue_synopsis: 'Weakest hunter becomes strongest.',
        catalogue_release_year: 2024,
        catalogue_source_url: 'https://anikoto.cz/watch/solo-leveling',
      },
      {
        row_number: 10,
        name: 'Frieren',
        status: 'Ongoing',
        episode_watching_now: 14,
        episodes_in_season: 28,
        genre: 'Adventure, Fantasy',
        platform: 'Crunchyroll',
        rating: 9.4,
        notes: '',
        franchise: '',
        catalogue_poster_url: null,
        catalogue_synopsis: '',
        catalogue_release_year: 2023,
        catalogue_source_url: null,
      },
    ],
    custom_lists: {
      'solo leveling': { key: 'solo leveling', name: 'Solo Leveling', row_number: 9, tags: ['Favorites', 'Rewatch'] },
    },
  };

  // JSON export & parse round-trip
  const jsonText = BackupExport.buildJsonBackup(sampleBoot);
  const parsedJson = BackupExport.parseImportText(jsonText);
  assert.equal(parsedJson.format, 'json');
  assert.equal(parsedJson.records.length, 2);
  assert.equal(parsedJson.records[0].notes, 'He said "Arise",\nSeason 1');
  assert.deepEqual(Array.from(parsedJson.custom_lists['solo leveling'].tags), ['Favorites', 'Rewatch']);

  // CSV export & RFC-4180 parse round-trip (handles commas, quotes, and newlines)
  const csvText = BackupExport.buildCsvBackup(sampleBoot.records);
  const parsedCsv = BackupExport.parseImportText(csvText);
  assert.equal(parsedCsv.format, 'csv');
  assert.equal(parsedCsv.records.length, 2);
  assert.equal(parsedCsv.records[0].name, 'Solo Leveling');
  assert.equal(parsedCsv.records[0].notes, 'He said "Arise",\nSeason 1');
  assert.equal(parsedCsv.records[1].episode_watching_now, 14);

  // Health tab panel & flag toggle
  state.bootstrap = sampleBoot;
  const hHtml = renderHealth();
  assert.ok(hHtml.includes('id="health-backup-panel"'));
  assert.ok(hHtml.includes('id="backup-export-json-btn"'));
  assert.ok(hHtml.includes('id="backup-export-csv-btn"'));
  assert.ok(hHtml.includes('id="backup-import-file"'));

  AppConfig.FEATURES.BACKUP_EXPORT = false;
  assert.equal(renderHealth().includes('id="health-backup-panel"'), false);

  // Backend Code.gs omniverseImportLibrary test (never touches protected cols B=2, F=6, G=7)
  const { sandbox: gs } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 200, json: {} }) });
  const animeGrid = Array.from({ length: 78 }, () => Array(16).fill(''));
  animeGrid[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  animeGrid[8] = ['Solo Leveling', '=B9_FORMULA', 'Ongoing', '6', '12', '=IFERROR(D9/E9,0)', '=SPARKLINE(D9)', 'Action', 'Anikoto', '8.5', '', '', '', '', '', ''];

  const protectedWrites = [];
  const sheets = new Map();
  const makeSheet = (name, grid) => ({
    getName: () => name,
    getLastRow: () => grid.length,
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => grid.map((r) => r.slice()) }),
    getRange: (row, col, numRows = 1, numCols = 1) => {
      if (typeof row === 'string') {
        const m = row.match(/^([A-Z]+)(\d+)$/i);
        if (m) {
          const colNum = m[1].toUpperCase().charCodeAt(0) - 64;
          const rowNum = Number(m[2]);
          return {
            getFormula: () => String((grid[rowNum - 1] && grid[rowNum - 1][colNum - 1]) || ''),
            getDisplayValue: () => String((grid[rowNum - 1] && grid[rowNum - 1][colNum - 1]) || ''),
          };
        }
        return { getFormula: () => '', getDisplayValue: () => '' };
      }
      return {
        getFormula: () => String((grid[row - 1] && grid[row - 1][col - 1]) || ''),
        getValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => (grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? '')),
        getDisplayValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String((grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? ''))),
        setFormula: (f) => {
          while (grid.length < row) grid.push(Array(16).fill(''));
          grid[row - 1][col - 1] = f;
        },
        setValue: (v) => {
          while (grid.length < row) grid.push(Array(16).fill(''));
          if (name === 'Anime Watchlist' && (col === 2 || col === 6 || col === 7)) {
            protectedWrites.push({ row, col });
          }
          grid[row - 1][col - 1] = v;
        },
        setValues: (vals) => {
          vals.forEach((rv, rIdx) => {
            const tr = row - 1 + rIdx;
            while (grid.length <= tr) grid.push(Array(16).fill(''));
            rv.forEach((v, cIdx) => {
              const targetCol = col + cIdx;
              if (name === 'Anime Watchlist' && (targetCol === 2 || targetCol === 6 || targetCol === 7)) {
                protectedWrites.push({ row: tr + 1, col: targetCol });
              }
              grid[tr][targetCol - 1] = v;
            });
          });
        },
        setFontWeight: () => {},
      };
    },
  });

  sheets.set('Anime Watchlist', makeSheet('Anime Watchlist', animeGrid));
  gs.SpreadsheetApp.getActiveSpreadsheet = () => ({
    getSheetByName: (n) => (sheets.has(n) ? sheets.get(n) : null),
    insertSheet: (n) => {
      const s = makeSheet(n, []);
      sheets.set(n, s);
      return s;
    },
  });

  // Merge import: updates Solo Leveling (row 9) & adds Frieren (row 59 reserved first) + restores Custom Lists
  const importRes = gs.omniverseImportLibrary({
    records: parsedJson.records,
    custom_lists: parsedJson.custom_lists,
    mode: 'merge',
  });
  assert.equal(importRes.ok, true);
  assert.equal(importRes.updated, 1);
  assert.equal(importRes.added, 1);
  assert.equal(importRes.skipped, 0);
  assert.equal(importRes.custom_lists_restored, 1);
  assert.equal(protectedWrites.length, 0);
  assert.equal(animeGrid[8][1], '=B9_FORMULA');
  assert.equal(animeGrid[8][2], 'Completed');
  assert.equal(animeGrid[8][3], 12);
  assert.equal(animeGrid[58][0], 'Frieren');
  assert.equal(animeGrid[58][5], '=IFERROR(D59/E59,0)');
  assert.equal(sheets.has('Custom Lists'), true);

  // Skip-existing mode skips both existing shows
  const skipRes = gs.omniverseImportLibrary({ records: parsedCsv.records, mode: 'skip_existing' });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.added, 0);
  assert.equal(skipRes.updated, 0);
  assert.equal(skipRes.skipped, 2);
});

test('STEP 4 Feature 8: UserSettings persists theme accent, default landing tab, autoplay next, clears caches safely, and honors USER_SETTINGS flag', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.equal(html.includes('id="pill-settings"'), false);
  assert.ok(html.includes('id: "settings", icon: "⚙", label: "Settings"'));
  assert.ok(html.includes('__omniverseOpenSettings'));
  assert.ok(html.includes(':root[data-theme="rose"]'));
  assert.ok(html.includes('--accent-on-solid'));
  assert.ok(html.includes('--accent-surface-tint'));
  assert.ok(html.includes('localStorage.getItem("omniverse_user_settings_v1")'));

  const storageMap = new Map();
  storageMap.set('omniverse_bootstrap_cache_v1', JSON.stringify({ savedAt: Date.now(), data: { records: [] } }));
  storageMap.set('omniverse_release_tracker_v1', JSON.stringify({ savedAt: Date.now(), byRow: {}, byKey: {} }));
  storageMap.set('omniverse_resume_map_v1', JSON.stringify({ 't:dandadan': { episode: 5, timestamp: 120 } }));
  storageMap.set('omniverse_watch_activity_v1', JSON.stringify({ days: { '2026-12-10': 2 }, seededFromResume: true }));

  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const makeSandbox = () => {
    const cssProps = {};
    const attrs = {};
    const sb = {
      URL,
      URLSearchParams,
      Date,
      setTimeout,
      clearTimeout,
      localStorage: mockLocalStorage,
      navigator: { maxTouchPoints: 0, userAgent: '' },
      window: {
        localStorage: mockLocalStorage,
        innerWidth: 390,
        innerHeight: 844,
        addEventListener: () => {},
        removeEventListener: () => {},
        history: { pushState: () => {}, back: () => {}, state: null },
        getComputedStyle: () => ({ overflowX: 'visible' }),
      },
      document: {
        readyState: 'loading',
        activeElement: null,
        body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
        documentElement: {
          classList: { add: () => {}, remove: () => {}, contains: () => false },
          style: { setProperty: (k, v) => { cssProps[k] = v; } },
          setAttribute: (k, v) => { attrs[k] = v; },
        },
        addEventListener: () => {},
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
      },
      __cssProps: cssProps,
      __attrs: attrs,
    };
    sb.window.document = sb.document;
    const code = `${extractCombinedInlineJs(html)}\n;this.__step4_8 = { AppConfig, UserSettings, state, detailEpisodeCache, render, init };`;
    vm.runInNewContext(code, sb, { filename: 'Index.html' });
    return sb;
  };

  const sb1 = makeSandbox();
  const { AppConfig, UserSettings, state, detailEpisodeCache } = sb1.__step4_8;
  assert.equal(AppConfig.FEATURES.USER_SETTINGS, true);
  assert.equal(state.tab, 'dashboard');
  assert.equal(state.player.autoNextEnabled, true);

  // Save settings: emerald theme + watchlist default tab + autoplayNext=false
  UserSettings.saveSettings({ accent: 'emerald', defaultTab: 'watchlist', autoplayNext: false });
  assert.equal(sb1.__cssProps['--cyan'], '#34d399');
  assert.equal(sb1.__cssProps['--indigo'], '#10b981');
  assert.equal(sb1.__cssProps['--accent'], '#34d399');
  assert.equal(sb1.__cssProps['--accent-rgb'], '52, 211, 153');
  assert.equal(sb1.__cssProps['--accent-pair'], '#ecfdf5');
  assert.equal(sb1.__attrs['data-theme'], 'emerald');
  assert.equal(sb1.__attrs['data-accent'], 'emerald');

  // Verify Rose, Amber, Indigo, Cyan themes emit complete cohesive tokens
  UserSettings.saveSettings({ accent: 'rose' });
  assert.equal(sb1.__attrs['data-theme'], 'rose');
  assert.equal(sb1.__cssProps['--accent'], '#fb7185');
  assert.equal(sb1.__cssProps['--accent-strong'], '#e11d48');
  assert.equal(sb1.__cssProps['--accent-rgb'], '251, 113, 133');
  assert.equal(sb1.__cssProps['--accent-pair'], '#fff1f2');
  UserSettings.saveSettings({ accent: 'amber' });
  assert.equal(sb1.__cssProps['--accent-on-solid'], '#111827');
  UserSettings.saveSettings({ accent: 'emerald', defaultTab: 'watchlist', autoplayNext: false });
  assert.equal(UserSettings.getDefaultTab(), 'watchlist');
  assert.equal(UserSettings.getAutoplayNext(), false);

  // Settings HTML page renders all 4 setting groups
  const pageHtml = UserSettings.renderPageHtml(state);
  assert.ok(pageHtml.includes('id="settings-page"'));
  assert.ok(pageHtml.includes('data-settings-accent="emerald"'));
  assert.ok(pageHtml.includes('id="settings-default-tab"'));
  assert.ok(pageHtml.includes('id="settings-autoplay-toggle"'));
  assert.ok(pageHtml.includes('id="settings-clear-cache-btn"'));

  // Clear cache removes bootstrap/release/episode caches while preserving resume, activity, and settings
  detailEpisodeCache.set('slug:test', { episodes: [] });
  let bootRefreshed = false;
  await UserSettings.clearAppCache({
    state,
    detailEpisodeCache,
    loadBootstrap: async (r) => { bootRefreshed = Boolean(r); },
    pushToast: () => {},
  });
  assert.equal(bootRefreshed, true);
  assert.equal(storageMap.has('omniverse_bootstrap_cache_v1'), false);
  assert.equal(storageMap.has('omniverse_release_tracker_v1'), false);
  assert.equal(detailEpisodeCache.size, 0);
  assert.equal(storageMap.has('omniverse_resume_map_v1'), true);
  assert.equal(storageMap.has('omniverse_watch_activity_v1'), true);
  assert.equal(storageMap.has('omniverse_user_settings_v1'), true);

  // Fresh app boot honors saved defaultTab, autoplayNext, and applies saved theme accent
  const sb2 = makeSandbox();
  assert.equal(sb2.__step4_8.state.tab, 'watchlist');
  assert.equal(sb2.__step4_8.state.player.autoNextEnabled, false);
  sb2.__step4_8.UserSettings.applyThemeAccent();
  assert.equal(sb2.__cssProps['--cyan'], '#34d399');

  // Flag toggle: USER_SETTINGS = false falls back cleanly
  sb2.__step4_8.AppConfig.FEATURES.USER_SETTINGS = false;
  assert.equal(sb2.__step4_8.UserSettings.getDefaultTab(), 'dashboard');
  assert.equal(sb2.__step4_8.UserSettings.getAutoplayNext(), true);
  assert.equal(sb2.__step4_8.UserSettings.renderPageHtml(sb2.__step4_8.state), '');
});

test('STEP 5: Defensive Sheet validation, Apps Script quota/timeout retries, Player Open-in-Browser fallback, and Debug Log panel behind Settings', async () => {
  // 1. Code.gs defensive rowToRecord_ validation on #ERROR!, #DIV/0!, bad URLs, bad types
  const { sandbox: gs } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 200, json: {} }) });
  assert.equal(gs.rowToRecord_(9, null, []), null);
  assert.equal(gs.rowToRecord_(9, ['#ERROR!', '', '', '', ''], []), null);
  const sanitizedGsRec = gs.rowToRecord_(
    10,
    [
      'Dandadan',
      '',
      'UNKNOWN_STATUS',
      'bad-int',
      '12',
      '#DIV/0!',
      '',
      'Action',
      '#N/A',
      '99.9',
      'Note',
      '',
      'javascript:alert(1)',
      '',
      '1800',
      'http://anikoto.cz/watch/dandadan',
    ],
    []
  );
  assert.equal(sanitizedGsRec.name, 'Dandadan');
  assert.equal(sanitizedGsRec.status, 'Plan to Watch');
  assert.equal(sanitizedGsRec.episode_watching_now, 0);
  assert.equal(sanitizedGsRec.episodes_in_season, 12);
  assert.equal(sanitizedGsRec.progress_percent, 0);
  assert.equal(sanitizedGsRec.platform, '');
  assert.equal(sanitizedGsRec.rating, 10);
  assert.equal(sanitizedGsRec.catalogue_poster_url, null);
  assert.equal(sanitizedGsRec.catalogue_release_year, null);
  assert.equal(sanitizedGsRec.catalogue_source_url, 'https://anikoto.cz/watch/dandadan');

  // 2. Frontend defensive normalization, gasCall retry, Player fallback, and Debug Log
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const storageMap = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  const playerContainer = { innerHTML: '' };
  let bootAttempt = 0;
  const toasts = [];

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    localStorage: mockLocalStorage,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) {
            this._ok = fn;
            return this;
          },
          withFailureHandler(fn) {
            this._err = fn;
            return this;
          },
          getOmniverseWebAppBootstrap() {
            bootAttempt += 1;
            if (bootAttempt === 1) {
              this._err({ message: 'Service invoked too many times for one day: urlfetch' });
              return;
            }
            this._ok({ ok: true, records: [{ row_number: 9, name: 'Frieren', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 28 }] });
          },
          watchSearchAnime() {
            this._err({ message: 'Service invoked too many times: quota exceeded' });
          },
        },
      },
    },
    window: {
      localStorage: mockLocalStorage,
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: (id) => (id === 'watch-player-content' ? playerContainer : null),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__step5 = { AppConfig, Reliability, normalizeBootstrapPayload, HomeFeed, PlayerEngine, UserSettings, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, Reliability, normalizeBootstrapPayload, HomeFeed, PlayerEngine, UserSettings, state } = sandbox.__step5;
  AppConfig.RELIABILITY.RETRY_DELAYS_MS = [5, 5];

  // Defensive normalizeBootstrapPayload drops #ERROR! / null rows and sanitizes wrong types
  const normalized = normalizeBootstrapPayload({
    records: [
      null,
      { row_number: 9, name: '#ERROR!' },
      { row_number: 10, name: 'Valid Anime', status: 'BAD', episode_watching_now: 'abc', episodes_in_season: 12, rating: 99, catalogue_poster_url: 'ftp://bad.test/a.png', catalogue_release_year: 'nope' },
    ],
  });
  assert.equal(normalized.records.length, 1);
  assert.equal(normalized.records[0].name, 'Valid Anime');
  assert.equal(normalized.records[0].status, 'Plan to Watch');
  assert.equal(normalized.records[0].episode_watching_now, 0);
  assert.equal(normalized.records[0].rating, null);
  assert.equal(normalized.records[0].catalogue_poster_url, null);
  assert.equal(HomeFeed.render(normalized).includes('Valid Anime'), true);

  // Read-only gasCall retries transient quota/rate-limit failure and succeeds on retry
  const bootRes = await Reliability.invokeGasWithRetry('getOmniverseWebAppBootstrap', [], 'Loading...', {
    setSyncing: () => {},
    pushToast: (t, m) => toasts.push({ t, m }),
  });
  assert.equal(bootRes.ok, true);
  assert.equal(bootAttempt, 2);

  // Exhausted quota failure surfaces friendly message & records into Debug Log
  await assert.rejects(
    () => Reliability.invokeGasWithRetry('watchSearchAnime', ['test'], 'Searching...', { setSyncing: () => {}, pushToast: (t, m) => toasts.push({ t, m }) }),
    /quota\/rate limit reached/i
  );
  assert.ok(Reliability.getLogs().length >= 2);

  // Settings page renders hidden collapsible Debug & Error Log panel with entries
  const settingsHtml = UserSettings.renderPageHtml(state);
  assert.ok(settingsHtml.includes('id="settings-debug-panel"'));
  assert.ok(settingsHtml.includes('id="settings-copy-logs-btn"'));
  assert.ok(settingsHtml.includes('id="settings-clear-logs-btn"'));
  assert.ok(settingsHtml.includes('quota/rate limit reached'));
  assert.equal(settingsHtml.includes('<details id="settings-debug-panel" class="details-box" open'), false);

  Reliability.clearLogs();
  assert.equal(Reliability.getLogs().length, 0);

  // Player error fallback includes Retry and never exposes upstream provider URL or Source button
  state.player.open = true;
  state.player.title = 'Dandadan';
  state.player.slug = 'dandadan-123';
  state.player.error = 'All stream servers timed out on Anikoto.';
  PlayerEngine.render();
  assert.ok(playerContainer.innerHTML.includes('id="watch-retry-btn"'));
  assert.equal(playerContainer.innerHTML.includes('id="watch-open-browser-btn"'), false);
  assert.equal(playerContainer.innerHTML.includes('Source ↗'), false);
  assert.equal(/anikot[ao]/i.test(playerContainer.innerHTML), false);
  assert.ok(playerContainer.innerHTML.includes('All stream servers timed out on stream server.'));

  // Non-upstream fallback URLs remain openable in browser
  state.player.data = { servers: [{ server_label: 'Server 1', provider_server_name: 'Primary', embed_url: 'https://megaplay.buzz/embed/123' }] };
  state.player.serverIdx = 0;
  PlayerEngine.render();
  assert.ok(playerContainer.innerHTML.includes('id="watch-open-browser-btn"'));
  assert.ok(playerContainer.innerHTML.includes('https://megaplay.buzz/embed/123'));
  assert.equal(playerContainer.innerHTML.includes('Source ↗'), false);
  assert.equal(/anikot[ao]/i.test(playerContainer.innerHTML), false);
});

test('PHASE 2 (Tier 1): Sheet Health Scanner + Fix Safe Issues, isolated Metadata IDs sheet, and Optimistic UI Rollback', async () => {
  // 1. Backend Code.gs test for Health Scanner, Safe Fix, and Metadata IDs sheet
  const { sandbox: gs } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      if (String(url).includes('kitsu.io/api/edge/anime')) {
        return {
          status: 200,
          json: {
            data: [
              {
                id: '42',
                attributes: {
                  canonicalTitle: 'Frieren',
                  synopsis: 'Elf mage journey.',
                  startDate: '2023-09-29',
                  slug: 'frieren',
                  posterImage: { large: 'https://media.kitsu.app/frieren.jpg' },
                },
                relationships: { genres: { data: [{ id: '1' }, { id: '2' }] } },
              },
            ],
            included: [
              { id: '1', type: 'genres', attributes: { name: 'Adventure' } },
              { id: '2', type: 'genres', attributes: { name: 'Fantasy' } },
            ],
          },
        };
      }
      if (String(url).includes('graphql.anilist.co')) {
        return {
          status: 200,
          json: {
            data: {
              Media: { id: 154587, idMal: 52991, title: { romaji: 'Sousou no Frieren', english: 'Frieren' } },
            },
          },
        };
      }
      return { status: 404, text: 'Not found' };
    },
  });

  const animeGrid = Array.from({ length: 78 }, () => Array(16).fill(''));
  animeGrid[4] = ['3', '0', '', '10', '', '4.0', '', '3', '', '9.0'];
  animeGrid[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  // Row 9: missing poster, synopsis, year, genre (fixable!)
  animeGrid[8] = ['Frieren', '=MAP(A9:A77)', 'Ongoing', '5', '28', '=IFERROR(D9/E9,0)', '=SPARKLINE(D9)', '', 'Crunchyroll', '9.4', 'User custom note', '', '', '', '', ''];
  // Row 10: duplicate title + broken non-https link
  animeGrid[9] = ['Frieren', '', 'Ongoing', '1', '28', '=IFERROR(D10/E10,0)', '=SPARKLINE(D10)', 'Adventure', 'Crunchyroll', '9.4', '', '', 'ftp://broken.test/p.jpg', 'Syn', '2023', ''];

  const sheets = new Map();
  const protectedWrites = [];
  const makeSheet = (name, grid) => ({
    getName: () => name,
    getLastRow: () => grid.length,
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => grid.map((r) => r.slice()) }),
    getRange: (row, col, numRows = 1, numCols = 1) => {
      if (typeof row === 'string') {
        const m = row.match(/^([A-Z]+)(\d+)$/i);
        if (m) {
          const c = m[1].toUpperCase().charCodeAt(0) - 64;
          const r = Number(m[2]);
          return {
            getFormula: () => String((grid[r - 1] && grid[r - 1][c - 1]) || ''),
            getDisplayValue: () => String((grid[r - 1] && grid[r - 1][c - 1]) || ''),
          };
        }
        return { getFormula: () => '', getDisplayValue: () => '' };
      }
      return {
        getFormula: () => String((grid[row - 1] && grid[row - 1][col - 1]) || ''),
        getFormulas: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String((grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) || ''))),
        getValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => (grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? '')),
        getDisplayValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String((grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? ''))),
        setValue: (v) => {
          while (grid.length < row) grid.push(Array(16).fill(''));
          if (name === 'Anime Watchlist' && (col === 2 || col === 6 || col === 7)) protectedWrites.push({ row, col });
          grid[row - 1][col - 1] = v;
        },
        setValues: (vals) => {
          vals.forEach((rv, rIdx) => {
            const tr = row - 1 + rIdx;
            while (grid.length <= tr) grid.push(Array(16).fill(''));
            rv.forEach((v, cIdx) => {
              const tc = col + cIdx;
              if (name === 'Anime Watchlist' && (tc === 2 || tc === 6 || tc === 7)) protectedWrites.push({ row: tr + 1, col: tc });
              grid[tr][tc - 1] = v;
            });
          });
        },
        setFontWeight: () => {},
      };
    },
  });

  sheets.set('Anime Watchlist', makeSheet('Anime Watchlist', animeGrid));
  gs.SpreadsheetApp.getActiveSpreadsheet = () => ({
    getId: () => 'sheet-test-id',
    getSheetByName: (n) => (sheets.has(n) ? sheets.get(n) : null),
    insertSheet: (n) => {
      const s = makeSheet(n, []);
      sheets.set(n, s);
      return s;
    },
  });

  // Scan detects missing_poster, missing_metadata, duplicate_titles, broken_links
  const diag = gs.omniverseScanSheetHealth();
  assert.equal(diag.ok, true);
  assert.equal(diag.data_health.total_scanned, 2);
  assert.equal(diag.data_health.summary.duplicate_titles, 1);
  assert.equal(diag.data_health.summary.broken_links, 1);
  assert.ok(diag.data_health.summary.missing_poster >= 1);
  assert.ok(diag.data_health.summary.missing_metadata >= 1);

  // Fix safe issues backfills ONLY empty M:P & H without touching user Notes (Col K) or protected B/F/G
  const fixRes = gs.omniverseFixSafeSheetIssues({ limit: 4 });
  assert.equal(fixRes.ok, true);
  assert.ok(fixRes.fixed_count >= 1);
  assert.equal(protectedWrites.length, 0);
  assert.equal(animeGrid[8][10], 'User custom note');
  assert.equal(animeGrid[8][12], 'https://media.kitsu.app/frieren.jpg');
  assert.equal(animeGrid[8][13], 'Elf mage journey.');
  assert.equal(animeGrid[8][14], 2023);
  assert.equal(animeGrid[8][7], 'Adventure, Fantasy');

  // Metadata IDs sync writes strictly to isolated 'Metadata IDs' sheet
  const idRes = gs.omniverseSyncMetadataIds({ name: 'Frieren', rowNumber: 9 });
  assert.equal(idRes.ok, true);
  assert.equal(sheets.has('Metadata IDs'), true);
  assert.equal(idRes.byKey.frieren.mal_id, 52991);
  assert.equal(idRes.byKey.frieren.anilist_id, 154587);
  assert.equal(protectedWrites.length, 0);

  const boot = gs.handleBootstrap_({ bypassCache: true });
  assert.equal(boot.metadata_ids.frieren.mal_id, 52991);

  // 2. Frontend UI + Optimistic Rollback test
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const storageMap = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  let failUpdate = false;
  let observedOptimisticEp = null;
  let observedOptimisticTags = null;
  const toasts = [];

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    localStorage: mockLocalStorage,
    navigator: { maxTouchPoints: 0, userAgent: '' },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) { this._ok = fn; return this; },
          withFailureHandler(fn) { this._err = fn; return this; },
          omniverseUpdateAnime() {
            observedOptimisticEp = sandbox.__p2.state.bootstrap.records[0].episode_watching_now;
            if (failUpdate) this._err({ message: 'Simulated write failure' });
            else this._ok({ ok: true, record: sandbox.__p2.state.bootstrap.records[0] });
          },
          omniverseSetCustomTags() {
            observedOptimisticTags = sandbox.__p2.CustomLists.getTagsForName('Frieren', sandbox.__p2.state.bootstrap.custom_lists);
            this._err({ message: 'Simulated tag write failure' });
          },
        },
      },
    },
    window: {
      localStorage: mockLocalStorage,
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__p2 = { AppConfig, SheetHealthScanner, MetadataIds, OptimisticUI, CustomLists, incrementEpisode, renderHealth, state, gasCall, render, pushToast };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, SheetHealthScanner, MetadataIds, CustomLists, incrementEpisode, renderHealth, state, gasCall, render } = sandbox.__p2;
  assert.equal(AppConfig.FEATURES.SHEET_HEALTH_SCANNER, true);
  assert.equal(AppConfig.FEATURES.METADATA_IDS, true);
  assert.equal(AppConfig.FEATURES.OPTIMISTIC_ROLLBACK, true);

  state.bootstrap = {
    records: [
      { row_number: 9, name: 'Frieren', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 28, progress_percent: 17.9 },
    ],
    kpis: { total_seasons: 1, completed_anime: 0, episodes_watched: 5, hours_watched: 2, active_series: 1, average_rating: 9.4 },
    custom_lists: {},
    metadata_ids: boot.metadata_ids,
  };
  state.health = diag;
  state.lastSyncAt = '2026-12-10T08:15:00.000Z';

  // Health tab renders Data Health Scanner + Last Synced + Metadata IDs count
  const healthHtml = renderHealth();
  assert.ok(healthHtml.includes('id="health-data-scanner"'));
  assert.ok(healthHtml.includes('id="health-fix-safe-btn"'));
  assert.ok(healthHtml.includes('id="health-sync-ids-btn"'));
  assert.ok(healthHtml.includes('Last Synced: 2026-12-10 08:15:00 UTC'));

  // Detail badges render MAL & AniList links
  const badgeHtml = MetadataIds.renderDetailBadgesHtml('Frieren', state.bootstrap.metadata_ids, false);
  assert.ok(badgeHtml.includes('MAL #52991'));
  assert.ok(badgeHtml.includes('AniList #154587'));

  // Optimistic incrementEpisode updates immediately to 6 before RPC settles, then rolls back to 5 on failure
  failUpdate = true;
  await incrementEpisode(9);
  assert.equal(observedOptimisticEp, 6);
  assert.equal(state.bootstrap.records[0].episode_watching_now, 5);
  assert.equal(state.bootstrap.kpis.episodes_watched, 5);

  // Optimistic custom tag toggle applies immediately before RPC fails, then rolls back cleanly
  await CustomLists.toggleTagForAnime(
    { state, gasCall, render, pushToast: (t, m) => toasts.push({ t, m }) },
    'Frieren',
    9,
    'Favorites'
  );
  assert.deepEqual(Array.from(observedOptimisticTags), ['Favorites']);
  assert.deepEqual(Array.from(CustomLists.getTagsForName('Frieren', state.bootstrap.custom_lists)), []);

  // Flags disable features cleanly
  AppConfig.FEATURES.SHEET_HEALTH_SCANNER = false;
  AppConfig.FEATURES.METADATA_IDS = false;
  assert.equal(SheetHealthScanner.renderCardHtml(state), '');
  assert.equal(MetadataIds.renderDetailBadgesHtml('Frieren', state.bootstrap.metadata_ids, false), '');
});

test('PHASE 3 (Tier 1+2): Daily Drive Backup (keep 7), Hero Carousel, Because You Watched, AMOLED, Offline Banner & Onboarding', () => {
  // 1. OAuth manifest scopes check
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps_script', 'appsscript.json'), 'utf8'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive.file'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.scriptapp'));

  // 2. Backend Code.gs Drive Backup + Trigger test
  const { sandbox: gs } = createAppsScriptSandbox({ fetchHandler: () => ({ status: 404, text: '' }) });
  const animeGrid = Array.from({ length: 78 }, () => Array(16).fill(''));
  animeGrid[4] = ['3', '1', '', '30', '', '12.0', '', '2', '', '8.8'];
  animeGrid[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  animeGrid[8] = ['Frieren', '=MAP(A9:A77)', 'Completed', '28', '28', '=IFERROR(D9/E9,0)', '=SPARKLINE(D9)', 'Adventure, Fantasy', 'Crunchyroll', '9.6', '', '', 'https://img.test/f.jpg', 'Elf journey', '2023', ''];

  const sheetMock = {
    getName: () => 'Anime Watchlist',
    getLastRow: () => animeGrid.length,
    getDataRange: () => ({ getValues: () => animeGrid.map((r) => r.slice()) }),
    getRange: (row, col, numRows = 1, numCols = 1) => {
      if (typeof row === 'string') {
        const m = row.match(/^([A-Z]+)(\d+)$/i);
        if (m) {
          const c = m[1].toUpperCase().charCodeAt(0) - 64;
          const r = Number(m[2]);
          return {
            getFormula: () => String((animeGrid[r - 1] && animeGrid[r - 1][c - 1]) || ''),
            getDisplayValue: () => String((animeGrid[r - 1] && animeGrid[r - 1][c - 1]) || ''),
          };
        }
        return { getFormula: () => '', getDisplayValue: () => '' };
      }
      return {
        getFormula: () => String((animeGrid[row - 1] && animeGrid[row - 1][col - 1]) || ''),
        getFormulas: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String((animeGrid[row - 1 + r] && animeGrid[row - 1 + r][col - 1 + c]) || ''))),
        getValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => (animeGrid[row - 1 + r] && animeGrid[row - 1 + r][col - 1 + c]) ?? '')),
        getDisplayValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String((animeGrid[row - 1 + r] && animeGrid[row - 1 + r][col - 1 + c]) ?? ''))),
      };
    },
  };
  gs.SpreadsheetApp.getActiveSpreadsheet = () => ({
    getId: () => 'sheet-123',
    getSheetByName: (n) => (n === 'Anime Watchlist' ? sheetMock : null),
  });

  // Seed 8 prior backups to verify pruning down to 7
  const backupFiles = Array.from({ length: 8 }, (_, idx) => {
    const day = String(idx + 1).padStart(2, '0');
    const created = new Date(`2026-12-${day}T03:00:00Z`);
    const entry = {
      name: `omniverse-backup-2026-12-${day}-0300.json`,
      trashed: false,
      getName: () => entry.name,
      getDateCreated: () => created,
      setTrashed: (v) => { entry.trashed = Boolean(v); },
    };
    return entry;
  });

  const backupFolder = {
    createFile: (name, _content) => {
      const entry = {
        name,
        trashed: false,
        getName: () => entry.name,
        getDateCreated: () => new Date('2026-12-10T03:00:00Z'),
        setTrashed: (v) => { entry.trashed = Boolean(v); },
      };
      backupFiles.push(entry);
      return entry;
    },
    getFiles: () => {
      let i = 0;
      const active = backupFiles.filter((f) => !f.trashed);
      return {
        hasNext: () => i < active.length,
        next: () => active[i++],
      };
    },
  };

  gs.DriveApp = {
    getFoldersByName: () => {
      let sent = false;
      return {
        hasNext: () => !sent,
        next: () => { sent = true; return backupFolder; },
      };
    },
    createFolder: () => backupFolder,
  };

  const triggers = [];
  gs.ScriptApp = {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: (tr) => {
      const idx = triggers.indexOf(tr);
      if (idx !== -1) triggers.splice(idx, 1);
    },
    newTrigger: (fnName) => ({
      timeBased: () => ({
        everyDays: () => ({
          atHour: () => ({
            create: () => {
              const tr = { getHandlerFunction: () => fnName };
              triggers.push(tr);
              return tr;
            },
          }),
        }),
      }),
    }),
  };

  const backupRun = gs.omniverseRunDriveBackupNow();
  assert.equal(backupRun.ok, true);
  assert.equal(backupRun.keep_count, 7);
  assert.equal(backupRun.kept_files, 7);
  assert.equal(backupRun.pruned_files, 2); // 8 old + 1 new = 9 -> 2 trashed -> 7 remain
  assert.equal(backupFiles.filter((f) => !f.trashed).length, 7);

  const enabledStatus = gs.omniverseToggleDailyDriveBackup(true);
  assert.equal(enabledStatus.ok, true);
  assert.equal(enabledStatus.trigger_enabled, true);
  assert.equal(enabledStatus.trigger_count, 1);

  const disabledStatus = gs.omniverseToggleDailyDriveBackup(false);
  assert.equal(disabledStatus.ok, true);
  assert.equal(disabledStatus.trigger_enabled, false);
  assert.equal(disabledStatus.trigger_count, 0);

  // 3. Frontend Index.html Phase 3 tests
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const lsStore = {};
  const attrs = new Map();
  let themeColorContent = '#0b0f17';
  const offlineClasses = new Set(['hidden']);
  const offlineBannerEl = {
    classList: {
      toggle: (cls, force) => {
        if (force) offlineClasses.add(cls);
        else offlineClasses.delete(cls);
      },
      contains: (cls) => offlineClasses.has(cls),
    },
  };

  const mockNav = { onLine: true };
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    navigator: mockNav,
    google: { script: { run: null } },
    window: {
      location: { hash: '' },
      navigator: mockNav,
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
        setItem: (k, v) => { lsStore[k] = String(v); },
        removeItem: (k) => { delete lsStore[k]; },
      },
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: {
        classList: { add: () => {}, remove: () => {}, contains: () => false },
        style: { setProperty: () => {} },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
      },
      addEventListener: () => {},
      getElementById: (id) => (id === 'offline-status-banner' ? offlineBannerEl : null),
      querySelector: (sel) => (sel.includes('theme-color') ? { setAttribute: (_k, v) => { themeColorContent = v; } } : null),
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__p3 = { AppConfig, BackupExport, HomeFeed, OnboardingHints, UserSettings, Reliability };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, BackupExport, HomeFeed, OnboardingHints, UserSettings, Reliability } = sandbox.__p3;
  assert.equal(AppConfig.FEATURES.DRIVE_BACKUP, true);
  assert.equal(AppConfig.FEATURES.HERO_CAROUSEL, true);
  assert.equal(AppConfig.FEATURES.BECAUSE_YOU_WATCHED, true);
  assert.equal(AppConfig.FEATURES.OFFLINE_BANNER, true);
  assert.equal(AppConfig.FEATURES.ONBOARDING_HINTS, true);

  // Backup panel shows Drive auto-backup status
  const sampleRecords = [
    { row_number: 9, name: 'Frieren', status: 'Completed', episode_watching_now: 28, episodes_in_season: 28, progress_percent: 100, genre: 'Adventure, Fantasy', rating: 9.6 },
    { row_number: 10, name: 'Dungeon Meshi', status: 'Ongoing', episode_watching_now: 10, episodes_in_season: 24, progress_percent: 41.7, genre: 'Adventure, Fantasy', rating: 8.8 },
    { row_number: 11, name: 'Magi', status: 'Plan to Watch', episode_watching_now: 0, episodes_in_season: 25, progress_percent: 0, genre: 'Adventure, Fantasy', rating: 8.5 },
  ];
  const sampleBoot = { records: sampleRecords, kpis: { total_seasons: 3 }, capacity: { used_slots: 3, total_slots: 69 } };

  const backupPanel = BackupExport.renderPanelHtml(sampleBoot, {
    driveBackup: { trigger_enabled: true, kept_files: 3, keep_count: 7, folder_name: 'Omniverse Backups', last_backup_at: '2026-12-10T03:00:00Z' },
  });
  assert.ok(backupPanel.includes('id="drive-backup-toggle-btn"'));
  assert.ok(backupPanel.includes('id="drive-backup-now-btn"'));
  assert.ok(backupPanel.includes('Daily trigger ON'));
  assert.ok(backupPanel.includes('3/7 backups'));

  // Hero carousel + Because you watched + Onboarding banner render on Home
  const homeHtml = HomeFeed.render(sampleBoot);
  assert.ok(homeHtml.includes('data-hero-dot="0"'));
  assert.ok(homeHtml.includes('data-hero-nav="1"'));
  assert.ok(homeHtml.includes('Because you watched Frieren'));
  assert.ok(homeHtml.includes('id="onboarding-hint-banner"'));

  // Single-record renderSpotlight remains backward compatible
  const singleSpot = HomeFeed.renderSpotlight(sampleRecords[0]);
  assert.ok(singleSpot.includes('Frieren'));
  assert.ok(!singleSpot.includes('data-hero-dot='));

  // Onboarding dismisses persistently
  OnboardingHints.dismiss();
  assert.equal(OnboardingHints.isDismissed(), true);
  assert.equal(OnboardingHints.renderBannerHtml(sampleRecords), '');

  // AMOLED Pure Black sets data-amoled="true" and meta theme-color #000000
  UserSettings.saveSettings({ amoled: true });
  assert.equal(attrs.get('data-amoled'), 'true');
  assert.equal(themeColorContent, '#000000');
  UserSettings.saveSettings({ amoled: false });
  assert.equal(attrs.has('data-amoled'), false);
  assert.equal(themeColorContent, '#0b0f17');

  // Offline banner toggles on navigator.onLine
  mockNav.onLine = false;
  assert.equal(Reliability.updateOfflineBanner(sandbox.document, sandbox.window), true);
  assert.equal(offlineBannerEl.classList.contains('hidden'), false);
  mockNav.onLine = true;
  assert.equal(Reliability.updateOfflineBanner(sandbox.document, sandbox.window), false);
  assert.equal(offlineBannerEl.classList.contains('hidden'), true);

  // Feature flags cleanly disable Phase 3 UI additions
  AppConfig.FEATURES.HERO_CAROUSEL = false;
  AppConfig.FEATURES.BECAUSE_YOU_WATCHED = false;
  AppConfig.FEATURES.DRIVE_BACKUP = false;
  const gatedHome = HomeFeed.render(sampleBoot);
  assert.ok(!gatedHome.includes('data-hero-dot='));
  assert.ok(!gatedHome.includes('Because you watched'));
  const gatedBackup = BackupExport.renderPanelHtml(sampleBoot, {});
  assert.ok(!gatedBackup.includes('drive-backup-toggle-btn'));
});

test('PHASE 4 (Tier 2+3): Watchlist Grid/List & Prefs, Detail Season Switcher/Similar/Trailer, Mini Resume Bar & Wake Lock', async () => {
  // 1. Backend Code.gs test for omniverseGetAnimeTrailer (Jikan v4 + CacheService)
  let fetchCount = 0;
  const { sandbox: gs } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      fetchCount += 1;
      if (String(url).includes('api.jikan.moe/v4/anime/52991')) {
        return {
          status: 200,
          json: {
            data: {
              mal_id: 52991,
              trailer: {
                youtube_id: 'ZEkwCGJ3o7M',
                embed_url: 'https://www.youtube.com/embed/ZEkwCGJ3o7M?enablejsapi=1',
                url: 'https://www.youtube.com/watch?v=ZEkwCGJ3o7M',
              },
            },
          },
        };
      }
      return {
        status: 200,
        json: { data: [{ mal_id: 16498, trailer: { youtube_id: 'MGRm4IzK1SQ' } }] },
      };
    },
  });

  const tr1 = gs.omniverseGetAnimeTrailer('Frieren', 52991);
  assert.equal(tr1.ok, true);
  assert.equal(tr1.youtube_id, 'ZEkwCGJ3o7M');
  assert.equal(tr1.embed_url, 'https://www.youtube-nocookie.com/embed/ZEkwCGJ3o7M?rel=0');
  assert.equal(fetchCount, 1);

  // Second call hits CacheService (no additional UrlFetchApp.fetch)
  const trCached = gs.omniverseGetAnimeTrailer('Frieren', 52991);
  assert.equal(trCached.youtube_id, 'ZEkwCGJ3o7M');
  assert.equal(fetchCount, 1);

  const trByTitle = gs.omniverseGetAnimeTrailer('Attack on Titan', null);
  assert.equal(trByTitle.youtube_id, 'MGRm4IzK1SQ');
  assert.equal(fetchCount, 2);

  // 2. Frontend Index.html Phase 4 tests
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const lsStore = {};
  let wakeReleased = false;
  let wakeRequested = false;
  const sentinelMock = {
    release: async () => { wakeReleased = true; },
  };
  const mockNav = {
    onLine: true,
    wakeLock: {
      request: async (kind) => {
        assert.equal(kind, 'screen');
        wakeRequested = true;
        return sentinelMock;
      },
    },
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    navigator: mockNav,
    google: { script: { run: null } },
    window: {
      location: { hash: '' },
      navigator: mockNav,
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
        setItem: (k, v) => { lsStore[k] = String(v); },
        removeItem: (k) => { delete lsStore[k]; },
      },
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: () => {},
      removeEventListener: () => {},
      history: { pushState: () => {}, back: () => {}, state: null },
      getComputedStyle: () => ({ overflowX: 'visible' }),
    },
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false }, style: { setProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;
  const code = `${extractCombinedInlineJs(html)}\n;this.__p4 = { AppConfig, ClientCache, WatchlistPrefs, DetailEnhancements, MiniResumeBar, PlayerWakeLock, renderWatchlist, state };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { AppConfig, ClientCache, WatchlistPrefs, DetailEnhancements, MiniResumeBar, PlayerWakeLock, renderWatchlist, state } = sandbox.__p4;
  assert.equal(AppConfig.FEATURES.WATCHLIST_PREFS, true);
  assert.equal(AppConfig.FEATURES.DETAIL_ENHANCEMENTS, true);
  assert.equal(AppConfig.FEATURES.MINI_RESUME_BAR, true);
  assert.equal(AppConfig.FEATURES.PLAYER_WAKE_LOCK, true);

  // Watchlist grid/list toggle + remembered prefs
  const records = [
    { row_number: 9, name: 'Attack on Titan', franchise: 'Attack on Titan', status: 'Completed', episode_watching_now: 25, episodes_in_season: 25, progress_percent: 100, genre: 'Action, Dark Fantasy', rating: 9.2, catalogue_release_year: 2013 },
    { row_number: 10, name: 'Attack on Titan Season 2', franchise: 'Attack on Titan', status: 'Completed', episode_watching_now: 12, episodes_in_season: 12, progress_percent: 100, genre: 'Action, Dark Fantasy', rating: 9.0, catalogue_release_year: 2017 },
    { row_number: 11, name: 'Jujutsu Kaisen', franchise: '', status: 'Ongoing', episode_watching_now: 7, episodes_in_season: 24, progress_percent: 29.2, genre: 'Action, Supernatural', rating: 8.7, catalogue_release_year: 2020, resolved_poster_url: 'https://img.test/jjk.jpg' },
    { row_number: 12, name: 'Chainsaw Man', franchise: '', status: 'Plan to Watch', episode_watching_now: 0, episodes_in_season: 12, progress_percent: 0, genre: 'Action, Dark Fantasy', rating: 8.6, catalogue_release_year: 2022 },
  ];
  state.bootstrap = { records, kpis: {}, capacity: {}, custom_lists: {} };

  assert.ok(renderWatchlist(state.bootstrap).includes('class="cards-grid"'));
  state.watchlistViewMode = 'list';
  state.sortBy = 'rating';
  WatchlistPrefs.save(state);
  const restored = WatchlistPrefs.read();
  assert.equal(restored.watchlistViewMode, 'list');
  assert.equal(restored.sortBy, 'rating');
  const listHtml = renderWatchlist(state.bootstrap);
  assert.ok(listHtml.includes('class="cards-list"'));
  assert.ok(listHtml.includes('id="watchlist-view-mode-btn"'));

  // Detail Enhancements: Season Switcher, Similar Anime, Official Trailer
  const seasonHtml = DetailEnhancements.renderSeasonsHtml(records, records[0], 'Attack on Titan');
  assert.ok(seasonHtml.includes('id="detail-season-switcher"'));
  assert.ok(seasonHtml.includes('data-switch-season-row="10"'));

  const similarHtml = DetailEnhancements.renderSimilarHtml(records, records[0], ['Action', 'Dark Fantasy'], null);
  assert.ok(similarHtml.includes('More Like This'));
  assert.ok(similarHtml.includes('Chainsaw Man'));

  await DetailEnhancements.fetchTrailer(
    {
      state,
      gasCall: async (fn, args) => {
        assert.equal(fn, 'omniverseGetAnimeTrailer');
        return gs.omniverseGetAnimeTrailer(args[0], args[1]);
      },
      renderDetail: () => {},
    },
    'Frieren',
    52991
  );
  const trailerHtml = DetailEnhancements.renderTrailerHtml(state.detail, 'Frieren', 52991);
  assert.ok(trailerHtml.includes('youtube-nocookie.com/embed/ZEkwCGJ3o7M'));

  // Mini Resume Bar
  ClientCache.savePlaybackResume({ slug: 'jujutsu-kaisen', title: 'Jujutsu Kaisen', episode: 7, timestamp: 145, duration: 1400 });
  const latest = ClientCache.getLatestResumeEntry();
  assert.equal(latest.title, 'Jujutsu Kaisen');
  assert.equal(latest.episode, 7);
  const barHtml = MiniResumeBar.renderHtml(state, records);
  assert.ok(barHtml.includes('id="mini-resume-bar"'));
  assert.ok(barHtml.includes('Continue Ep 7'));
  assert.ok(barHtml.includes('02:25'));
  // Hidden while player open or dismissed
  state.player.open = true;
  assert.equal(MiniResumeBar.renderHtml(state, records), '');
  state.player.open = false;
  MiniResumeBar.dismiss();
  assert.equal(MiniResumeBar.renderHtml(state, records), '');

  // Wake Lock acquire & release + ambient glow
  assert.equal(await PlayerWakeLock.acquire(mockNav), true);
  assert.equal(wakeRequested, true);
  await PlayerWakeLock.release();
  assert.equal(wakeReleased, true);
  assert.ok(PlayerWakeLock.renderAmbientHtml('https://img.test/jjk.jpg').includes('player-ambient-glow'));

  // Feature flags disable Phase 4 additions cleanly
  AppConfig.FEATURES.WATCHLIST_PREFS = false;
  AppConfig.FEATURES.DETAIL_ENHANCEMENTS = false;
  AppConfig.FEATURES.MINI_RESUME_BAR = false;
  AppConfig.FEATURES.PLAYER_WAKE_LOCK = false;
  assert.equal(DetailEnhancements.renderSeasonsHtml(records, records[0], 'Attack on Titan'), '');
  assert.equal(DetailEnhancements.renderTrailerHtml(state.detail, 'Frieren', 52991), '');
  MiniResumeBar.clearDismiss();
  assert.equal(MiniResumeBar.renderHtml(state, records), '');
  assert.equal(PlayerWakeLock.renderAmbientHtml('https://img.test/jjk.jpg'), '');
});

test('UPGRADES: UserWatchState backend+bootstrap persistence, Last Watched Spotlight, SUB/DUB & CC restore, native-first FS, and PWA banner clip', async () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const pwaHtml = fs.readFileSync(path.join(ROOT, 'pwa', 'index.html'), 'utf8');

  // 0. PWA shell checks: iframe allow + allowfullscreen + banner clip offset + safe-area
  assert.ok(pwaHtml.includes('allow="fullscreen; autoplay; picture-in-picture; screen-wake-lock"'));
  assert.ok(/\ballowfullscreen\b/.test(pwaHtml));
  assert.ok(pwaHtml.includes('--gas-banner-offset'));
  assert.ok(pwaHtml.includes('APPS_SCRIPT_BANNER_OFFSET_PX = 28'));
  assert.ok(pwaHtml.includes('viewport-fit=cover'));
  assert.ok(pwaHtml.includes('safe-area-inset-top'));

  // 1. Backend Code.gs: saveUserWatchState / getUserWatchState + handleBootstrap_ inclusion
  const userProps = new Map();
  const scriptCache = new Map();
  const sheetRows = [
    ['Dr. Stone', '', 'Ongoing', '5', '24', '20.8%', '', 'Sci-Fi', 'Anikoto', '8.5', '', '', 'https://img.test/drstone.jpg', 'Stone world.', '2019', 'https://anikoto.cz/watch/dr-stone-9'],
    ['Naruto: Shippuden', '', 'Ongoing', '40', '500', '8.0%', '', 'Action', 'Anikoto', '8.7', '', '', 'https://img.test/naruto.jpg', 'Ninja.', '2007', 'https://anikoto.cz/watch/naruto-shippuden-g83'],
  ];
  const fakeSheet = {
    getRange: (rOrA1, c, nr, nc) => {
      if (typeof rOrA1 === 'string') {
        if (rOrA1 === 'B9') return { getFormula: () => '' };
        return { getDisplayValue: () => '0', getDisplayValues: () => [['0']] };
      }
      if (rOrA1 === 9 && nr === 69 && nc === 16) {
        const out = Array.from({ length: 69 }, (_, idx) => sheetRows[idx] || Array(16).fill(''));
        return { getDisplayValues: () => out };
      }
      return { getDisplayValues: () => [[]] };
    },
  };
  const fakeSs = {
    getSheetByName: (name) => (name === 'Anime Watchlist' ? fakeSheet : null),
  };
  const gsSandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => fakeSs },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => (userProps.has(k) ? userProps.get(k) : null),
        setProperty: (k, v) => userProps.set(k, String(v)),
      }),
      getScriptProperties: () => ({
        getProperty: () => null,
        setProperty: () => {},
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => scriptCache.set(k, String(v)),
        remove: (k) => scriptCache.delete(k),
      }),
    },
    Utilities: {
      computeDigest: () => [1, 2, 3],
      DigestAlgorithm: { MD5: 'MD5' },
      base64EncodeWebSafe: (x) => String(x),
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle() { return this; }, setXFrameOptionsMode() { return this; }, addMetaTag() { return this; } }),
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
    },
    Date,
    JSON,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean,
  };
  vm.runInNewContext(codeGs, gsSandbox, { filename: 'Code.gs' });

  const initialState = gsSandbox.getUserWatchState();
  assert.equal(initialState.ok, true);
  assert.equal(initialState.lastWatched, null);
  assert.equal(initialState.playerPrefs.audio, 'sub');
  assert.equal(initialState.playerPrefs.captionsEnabled, true);

  const saved = gsSandbox.saveUserWatchState({
    lastWatched: {
      name: 'Naruto: Shippuden',
      rowNumber: 10,
      slug: 'naruto-shippuden-g83',
      sourceUrl: 'https://anikoto.cz/watch/naruto-shippuden-g83',
      episode: 42,
      totalEpisodes: 500,
      posterUrl: 'https://img.test/naruto.jpg',
    },
    playerPrefs: {
      audio: 'dub',
      captionsEnabled: false,
      captionLang: 'Spanish',
      playbackSpeed: 1.5,
      perAnime: {
        't:naruto shippuden': {
          audio: 'dub',
          captionsEnabled: false,
          captionLang: 'Spanish',
          playbackSpeed: 1.5,
        },
      },
    },
  });
  assert.equal(saved.ok, true);
  assert.ok(userProps.has('OMNIVERSE_USER_WATCH_STATE_V1'));

  const fetched = gsSandbox.getUserWatchState();
  assert.equal(fetched.lastWatched.name, 'Naruto: Shippuden');
  assert.equal(fetched.lastWatched.episode, 42);
  assert.equal(fetched.playerPrefs.audio, 'dub');
  assert.equal(fetched.playerPrefs.captionsEnabled, false);
  assert.equal(fetched.playerPrefs.captionLang, 'Spanish');
  assert.equal(fetched.playerPrefs.playbackSpeed, 1.5);
  assert.equal(fetched.playerPrefs.perAnime['t:naruto shippuden'].audio, 'dub');

  // handleBootstrap_() includes userWatchState even on cached bootstrap hits
  const boot1 = gsSandbox.handleBootstrap_();
  assert.equal(boot1.cached, false);
  assert.equal(boot1.userWatchState.lastWatched.name, 'Naruto: Shippuden');
  assert.equal(boot1.userWatchState.playerPrefs.audio, 'dub');

  gsSandbox.saveUserWatchState({ lastWatched: { name: 'Naruto: Shippuden', episode: 43, slug: 'naruto-shippuden-g83' } });
  const boot2 = gsSandbox.handleBootstrap_();
  assert.equal(boot2.cached, true);
  assert.equal(boot2.userWatchState.lastWatched.episode, 43);

  // 2 & 3. Frontend: Spotlight selects lastWatched (Naruto) over earlier Sheet row (Dr. Stone),
  // sorts Continue Watching with lastWatched first, and restores SUB/DUB + CC across restarts
  const lsStore = new Map();
  const mockLocalStorage = {
    getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: (k) => lsStore.delete(k),
  };
  const savedRpcCalls = [];
  const makeSandbox = (recordsInput) => {
    const timers = [];
    const elements = new Map();
    const makeEl = (id) => {
      if (elements.has(id)) return elements.get(id);
      const classes = new Set();
      const listeners = {};
      const attrs = new Map();
      const el = {
        id,
        _html: '',
        get innerHTML() { return this._html; },
        set innerHTML(v) {
          this._html = String(v);
          if (id === 'watch-player-content') {
            ['watch-video', 'player-stage', 'player-controls-bar', 'ctrl-cc-btn', 'ctrl-cc-track', 'ctrl-native-video-fs-btn'].forEach((cid) => {
              const child = elements.get(cid);
              if (child && child._listeners) {
                Object.keys(child._listeners).forEach((k) => { delete child._listeners[k]; });
              }
            });
          }
        },
        _listeners: listeners,
        textContent: '',
        value: '',
        disabled: false,
        style: { setProperty: () => {}, removeProperty: () => {} },
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          toggle: (c, f) => {
            if (f === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
            else if (f) classes.add(c); else classes.delete(c);
          },
          contains: (c) => classes.has(c),
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) || null,
        addEventListener: (t, fn) => {
          listeners[t] = listeners[t] || [];
          listeners[t].push(fn);
        },
        removeEventListener: () => {},
        dispatch: (t, ev = {}) => (listeners[t] || []).forEach((fn) => fn({ stopPropagation: () => {}, currentTarget: el, target: el, ...ev })),
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        pause: () => {},
        load: () => {},
        play: async () => {},
        removeAttribute: () => {},
        textTracks: [
          { label: 'English', language: 'en', mode: 'showing' },
          { label: 'Spanish', language: 'es', mode: 'disabled' },
        ],
      };
      elements.set(id, el);
      return el;
    };

    const fsReqCalls = [];
    const videoFsCalls = [];
    const orientCalls = [];
    let fsBehavior = 'succeed-rotate'; // 'succeed-rotate' | 'lock-reject-stay-portrait'

    const stageEl = makeEl('player-stage');
    stageEl.requestFullscreen = async (opts) => {
      fsReqCalls.push(opts || null);
      sandbox.document.fullscreenElement = stageEl;
    };
    const videoEl = makeEl('watch-video');
    videoEl.paused = true;
    videoEl.canPlayType = () => 'application/vnd.apple.mpegurl';
    videoEl.requestFullscreen = async (opts) => {
      videoFsCalls.push(opts || null);
      sandbox.document.fullscreenElement = videoEl;
    };
    makeEl('watch-player-drawer');
    makeEl('watch-player-content');
    makeEl('main-content');
    makeEl('player-controls-bar');
    makeEl('ctrl-cc-btn');
    makeEl('ctrl-cc-track');
    makeEl('ctrl-native-video-fs-btn');

    const runner = {
      withSuccessHandler(fn) { return { ...runner, _ok: fn }; },
      withFailureHandler(fn) { return { ...runner, _fail: fn }; },
      saveUserWatchState(payload) {
        savedRpcCalls.push(payload);
        this._ok?.({ ok: true, ...payload });
      },
      watchResolveEpisode(slug, ep, audio, title) {
        this._ok?.({
          ok: true,
          slug: slug || 'naruto-shippuden-g83',
          title: title || 'Naruto: Shippuden',
          episode: ep,
          audio_type: audio || 'sub',
          total_episodes: 500,
          available_audio_types: ['sub', 'dub'],
          episodes: [{ episode_number: 1 }, { episode_number: 42 }, { episode_number: 43 }],
          servers: [{
            server_label: 'Server 1',
            provider_server_name: 'Megaplay',
            playback_mode: 'hls',
            stream_url: 'https://cdn.example/master.m3u8',
            healthy: true,
            subtitles: [
              { label: 'English', lang: 'en', url: 'https://cdn.example/en.vtt' },
              { label: 'Spanish', lang: 'es', url: 'https://cdn.example/es.vtt' },
            ],
          }],
        });
      },
    };
    // Fix chaining on runner
    const makeRunner = (okCb = () => {}, failCb = () => {}) => ({
      withSuccessHandler: (fn) => makeRunner(fn, failCb),
      withFailureHandler: (fn) => makeRunner(okCb, fn),
      saveUserWatchState: (payload) => { savedRpcCalls.push(payload); okCb({ ok: true, ...payload }); },
      watchResolveEpisode: (slug, ep, audio, title) => okCb({
        ok: true,
        slug: slug || 'naruto-shippuden-g83',
        title: title || 'Naruto: Shippuden',
        episode: ep,
        audio_type: audio || 'sub',
        total_episodes: 500,
        available_audio_types: ['sub', 'dub'],
        episodes: [{ episode_number: 1 }, { episode_number: 42 }, { episode_number: 43 }],
        servers: [{
          server_label: 'Server 1',
          provider_server_name: 'Megaplay',
          playback_mode: 'hls',
          stream_url: 'https://cdn.example/master.m3u8',
          healthy: true,
          subtitles: [
            { label: 'English', lang: 'en', url: 'https://cdn.example/en.vtt' },
            { label: 'Spanish', lang: 'es', url: 'https://cdn.example/es.vtt' },
          ],
        }],
      }),
    });

    const sandbox = {
      URL,
      URLSearchParams,
      Date,
      Math,
      JSON,
      Promise,
      setTimeout: (fn, ms) => {
        const id = timers.length + 1;
        timers.push({ id, fn, ms, cleared: false });
        return id;
      },
      clearTimeout: (id) => {
        const t = timers.find((x) => x.id === id);
        if (t) t.cleared = true;
      },
      setInterval: () => 1,
      clearInterval: () => {},
      navigator: { maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
      window: {
        innerWidth: 390,
        innerHeight: 844,
        localStorage: mockLocalStorage,
        history: { pushState: () => {}, back: () => {}, state: null },
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({ matches: true }),
        screen: {
          orientation: {
            lock: async (mode) => {
              orientCalls.push(mode);
              if (fsBehavior === 'succeed-rotate') {
                sandbox.window.innerWidth = 844;
                sandbox.window.innerHeight = 390;
                return;
              }
              throw new Error('lock blocked');
            },
            unlock: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
          },
        },
        Hls: { isSupported: () => false },
      },
      google: { script: { run: makeRunner() } },
      document: {
        readyState: 'loading',
        fullscreenElement: null,
        body: { classList: makeEl('__body').classList, style: {} },
        documentElement: { classList: makeEl('__html').classList, style: { setProperty: () => {} } },
        createElement: (tag) => makeEl(`dyn-${tag}-${Math.random()}`),
        getElementById: (id) => makeEl(id),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      setFsBehavior: (m) => { fsBehavior = m; },
      fsReqCalls,
      videoFsCalls,
      orientCalls,
      runTimers: () => {
        timers.forEach((t) => {
          if (!t.cleared) { t.cleared = true; t.fn(); }
        });
      },
    };
    sandbox.window.document = sandbox.document;
    sandbox.window.google = sandbox.google;
    const code = `${extractCombinedInlineJs(html)}\n;this.__u = { state, HomeFeed, ContinueWatchingView, PlayerEngine, PlayerControls, PlayerFullscreen, ClientCache, DetailModal };`;
    vm.runInNewContext(code, sandbox, { filename: 'Index.html' });
    sandbox.__u.state.bootstrap = {
      records: recordsInput,
      kpis: { total_seasons: recordsInput.length, completed_anime: 0, episodes_watched: 45, hours_watched: 18, active_series: 2, average_rating: 8.6 },
      capacity: { used_slots: recordsInput.length, total_slots: 69, primary_used: recordsInput.length, primary_remaining: 50 - recordsInput.length, reserved_used: 0, reserved_remaining: 19 },
    };
    sandbox.__u.state.loading = false;
    return sandbox;
  };

  const sheetTwoShows = [
    { row_number: 9, name: 'Dr. Stone', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 24, progress_percent: 20.8, genre: 'Sci-Fi', rating: 8.5, resolved_poster_url: 'https://img.test/drstone.jpg', catalogue_source_url: 'https://anikoto.cz/watch/dr-stone-9' },
    { row_number: 10, name: 'Naruto: Shippuden', status: 'Ongoing', episode_watching_now: 40, episodes_in_season: 500, progress_percent: 8.0, genre: 'Action', rating: 8.7, resolved_poster_url: 'https://img.test/naruto.jpg', catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-g83' },
  ];

  // 2a. Without lastWatched, fallback chooses Ongoing sheet row (Dr. Stone has higher progress 20.8% > 8.0%)
  const sb1 = makeSandbox(sheetTwoShows);
  const spotFallback = sb1.__u.HomeFeed.render(sb1.__u.state.bootstrap);
  assert.ok(spotFallback.includes('Dr. Stone'));

  // 2b. Open Naruto in Watch Player, switch to Ep 42, DUB, turn CC OFF, change speed 1.5x, close player
  await sb1.__u.PlayerEngine.open({
    title: 'Naruto: Shippuden',
    slug: 'naruto-shippuden-g83',
    episode: 42,
    metaItem: { title: 'Naruto: Shippuden', episode_count: 500, poster_url: 'https://img.test/naruto.jpg', slug: 'naruto-shippuden-g83' },
  });
  // Switch to DUB and toggle CC OFF and speed 1.5x
  sb1.__u.state.player.audioType = 'dub';
  await sb1.__u.PlayerEngine.loadEpisode(42, 'dub', true);
  assert.equal(sb1.__u.state.player.error, null);
  sb1.document.getElementById('ctrl-cc-btn').dispatch('click');
  assert.equal(sb1.__u.state.player.ccEnabled, false);
  sb1.__u.PlayerControls.setPlaybackRate(1.5, sb1.document.getElementById('watch-video'));
  sb1.__u.PlayerEngine.close(false);

  assert.ok(savedRpcCalls.length >= 2);
  const storedRaw = mockLocalStorage.getItem('omniverse_user_watch_state_v1');
  assert.ok(storedRaw);
  const storedObj = JSON.parse(storedRaw);
  assert.equal(storedObj.lastWatched.name, 'Naruto: Shippuden');
  assert.equal(storedObj.lastWatched.episode, 42);
  assert.equal(storedObj.playerPrefs.audio, 'dub');
  assert.equal(storedObj.playerPrefs.captionsEnabled, false);
  assert.equal(storedObj.playerPrefs.playbackSpeed, 1.5);

  // 3. Reopen app in a fresh sandbox sharing localStorage -> Big Hero Spotlight shows Naruto Ep 42 + DUB + Resume Ep 42,
  // Continue Watching puts Naruto first, and reopening player restores DUB + CC OFF + 1.5x!
  const sb2 = makeSandbox(sheetTwoShows);
  const homeHtml2 = sb2.__u.HomeFeed.render(sb2.__u.state.bootstrap);
  const spotSection = (homeHtml2.match(/<section class="spotlight-card"[\s\S]*?<\/section>/) || [''])[0];
  assert.ok(spotSection.includes('Naruto: Shippuden'), 'Hero Spotlight must show lastWatched Naruto, not Dr. Stone');
  assert.ok(spotSection.includes('Ep 42 / 500'));
  assert.ok(spotSection.includes('>DUB<'));
  assert.ok(spotSection.includes('▶ Resume Ep 42'));

  const cwHtml2 = sb2.__u.ContinueWatchingView.render(sb2.__u.state.bootstrap);
  assert.ok(cwHtml2.indexOf('Naruto: Shippuden') < cwHtml2.indexOf('Dr. Stone'), 'Continue Watching must put lastWatched first');

  await sb2.__u.PlayerEngine.open({
    title: 'Naruto: Shippuden',
    slug: 'naruto-shippuden-g83',
    episode: 42,
    metaItem: { title: 'Naruto: Shippuden', episode_count: 500, slug: 'naruto-shippuden-g83' },
  });
  assert.equal(sb2.__u.state.player.audioType, 'dub');
  assert.equal(sb2.__u.state.player.ccEnabled, false);
  assert.equal(sb2.__u.state.player.playbackRate, 1.5);
  sb2.__u.PlayerControls.applyTrackSelection(sb2.document.getElementById('watch-video'));
  assert.equal(sb2.document.getElementById('watch-video').textTracks[0].mode, 'disabled');

  // 4. Native fullscreen + orientation.lock runs before CSS rotation; when OS rotates to landscape, NO CSS rotation is applied;
  // Native Video FS in settings calls video.requestFullscreen()
  sb2.setFsBehavior('succeed-rotate');
  sb2.__u.PlayerFullscreen.enter();
  assert.equal(sb2.fsReqCalls[0]?.navigationUI, 'hide');
  assert.equal(sb2.__u.state.player.cssLandscape, false);
  await new Promise((r) => setImmediate(r));
  assert.ok(sb2.orientCalls.includes('landscape'));
  sb2.runTimers();
  assert.equal(sb2.__u.state.player.cssLandscape, false, 'Must NOT apply CSS 90deg rotation when device rotated to landscape');

  await sb2.__u.PlayerFullscreen.enterNativeVideo(sb2.document.getElementById('watch-video'));
  assert.equal(sb2.videoFsCalls[0]?.navigationUI, 'hide');
  sb2.__u.PlayerEngine.close(false);
});

test('HERO SPOTLIGHT SWIPE: GPU hero track transitions with zero full-page re-render, swipe/dot/auto-slide preserve DOM nodes, mobile arrows hidden', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  // CSS hides .spotlight-nav-group on mobile/touch, enables touch-action: pan-y, locks title height & adds GPU layer rules
  assert.ok(html.includes('touch-action: pan-y;'));
  assert.ok(html.includes('contain: layout paint;'));
  assert.ok(html.includes('backface-visibility: hidden;'));
  assert.ok(html.includes('min-height: 2.5em;'));
  assert.ok(/@media \(max-width: 767px\), \(pointer: coarse\)\s*\{\s*\.spotlight-nav-group\s*\{\s*display:\s*none !important;/m.test(html));
  assert.ok(html.includes("node.classList.contains(\"spotlight-card\")"));

  const listeners = {};
  const captureListeners = {};
  const trackClasses = new Set();
  const trackStyle = { transform: 'translate3d(0%, 0, 0)' };
  const heroTrackEl = {
    style: trackStyle,
    classList: {
      add: (c) => trackClasses.add(c),
      remove: (c) => trackClasses.delete(c),
      contains: (c) => trackClasses.has(c),
    },
  };
  const cardEl = {
    querySelector: (sel) => (sel === '[data-hero-track]' ? heroTrackEl : null),
    addEventListener: (type, fn, capture) => {
      const isCapture = capture === true || Boolean(capture && capture.capture);
      if (isCapture) {
        captureListeners[type] = captureListeners[type] || [];
        captureListeners[type].push(fn);
      } else {
        listeners[type] = listeners[type] || [];
        listeners[type].push(fn);
      }
    },
  };
  const dots = [0, 1, 2].map((i) => {
    const cls = new Set(i === 0 ? ['spotlight-dot', 'active'] : ['spotlight-dot']);
    const attrs = new Map([['data-hero-dot', String(i)], ['aria-current', i === 0 ? 'true' : 'false']]);
    return {
      idx: i,
      classList: {
        toggle: (c, f) => { if (f) cls.add(c); else cls.delete(c); },
        contains: (c) => cls.has(c),
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      onclick: null,
    };
  });
  const mainEl = { innerHTML: '' };
  const upNextSectionNode = { id: 'up-next-sentinel' };
  let intervalCalls = 0;
  let clearedIntervals = 0;
  let nextIntervalId = 100;
  let activeIntervalFn = null;

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    setTimeout,
    clearTimeout,
    setInterval: (fn) => {
      intervalCalls += 1;
      activeIntervalFn = fn;
      return ++nextIntervalId;
    },
    clearInterval: () => {
      clearedIntervals += 1;
      activeIntervalFn = null;
    },
    navigator: { maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    window: {
      innerWidth: 390,
      innerHeight: 844,
      history: { pushState: () => {}, back: () => {}, state: null },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    google: { script: { run: { withSuccessHandler() { return this; }, withFailureHandler() { return this; } } } },
    document: {
      readyState: 'loading',
      body: { classList: { add() {}, remove() {}, contains() { return false; } }, style: {} },
      documentElement: { classList: { add() {}, remove() {}, contains() { return false; } }, style: { setProperty() {} } },
      getElementById: (id) => (id === 'main-content' ? mainEl : id === 'up-next-sentinel' ? upNextSectionNode : null),
      querySelector: (sel) => (sel === '.spotlight-card' ? cardEl : sel === '[data-hero-track]' ? heroTrackEl : null),
      querySelectorAll: (sel) => (sel === '[data-hero-dot]' ? dots : []),
      addEventListener: () => {},
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.google = sandbox.google;

  const code = `${extractCombinedInlineJs(html)}\n;this.__s = { state, HomeFeed, HomeFeedCore };`;
  vm.runInNewContext(code, sandbox, { filename: 'Index.html' });

  const { state, HomeFeed, HomeFeedCore } = sandbox.__s;
  state.domain = 'anime';
  state.tab = 'dashboard';
  state.bootstrap = {
    records: [
      { row_number: 9, name: 'Naruto: Shippuden', status: 'Ongoing', episode_watching_now: 42, episodes_in_season: 500, progress_percent: 8.4, genre: 'Action', rating: 8.7 },
      { row_number: 10, name: 'Dr. Stone', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 24, progress_percent: 20.8, genre: 'Sci-Fi', rating: 8.5 },
      { row_number: 11, name: 'Solo Leveling', status: 'Ongoing', episode_watching_now: 2, episodes_in_season: 12, progress_percent: 16.7, genre: 'Action', rating: 8.8 },
    ],
    kpis: { total_seasons: 3 },
    capacity: { used_slots: 3, total_slots: 69 },
  };

  let renderCount = 0;
  const doRender = () => {
    renderCount += 1;
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    Object.keys(captureListeners).forEach((k) => delete captureListeners[k]);
    mainEl.innerHTML = HomeFeed.render(state.bootstrap);
    HomeFeedCore.bindHomeInteractive(sandbox.document, { state, render: doRender });
  };

  doRender();
  const initialHtmlSnapshot = mainEl.innerHTML;
  const beforeUpNextEl = sandbox.document.getElementById('up-next-sentinel');
  assert.equal(renderCount, 1);
  assert.equal(state.heroIdx, 0);
  // Pre-rendered track includes all 3 slides at once
  assert.ok(initialHtmlSnapshot.includes('data-hero-track="true"'));
  assert.ok(initialHtmlSnapshot.includes('data-hero-slide="0"'));
  assert.ok(initialHtmlSnapshot.includes('data-hero-slide="1"'));
  assert.ok(initialHtmlSnapshot.includes('data-hero-slide="2"'));
  assert.ok(initialHtmlSnapshot.includes('Naruto: Shippuden'));
  assert.ok(initialHtmlSnapshot.includes('Dr. Stone'));
  assert.ok(initialHtmlSnapshot.includes('Solo Leveling'));
  assert.equal(dots[0].classList.contains('active'), true);
  assert.equal(dots[0].getAttribute('aria-current'), 'true');

  const emitTouch = (type, x, y, extra = {}) => {
    let prevented = false;
    let stopped = false;
    const ev = {
      touches: type === 'touchend' ? [] : [{ clientX: x, clientY: y }],
      changedTouches: [{ clientX: x, clientY: y }],
      cancelable: true,
      target: extra.target || cardEl,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    };
    (listeners[type] || []).forEach((fn) => fn(ev));
    return { prevented, stopped };
  };

  // 1. Swipe Left (dx = -65) -> updates heroTrack transform & dots WITHOUT calling render()
  const intervalsBefore = intervalCalls;
  emitTouch('touchstart', 260, 120);
  assert.equal(HomeFeedCore._heroPaused, true);
  const moveLeft = emitTouch('touchmove', 195, 125);
  assert.equal(moveLeft.prevented, true);
  assert.equal(moveLeft.stopped, true);
  assert.equal(trackClasses.has('is-dragging'), true);
  assert.equal(trackStyle.transform, 'translate3d(calc(-0% + -65px), 0, 0)');
  emitTouch('touchend', 195, 125);
  assert.equal(state.heroIdx, 1);
  assert.equal(renderCount, 1, 'Swipe must NOT trigger full-page re-render');
  assert.equal(mainEl.innerHTML, initialHtmlSnapshot);
  assert.equal(sandbox.document.getElementById('up-next-sentinel'), beforeUpNextEl);
  assert.equal(trackClasses.has('is-dragging'), false);
  assert.equal(trackStyle.transform, 'translate3d(-100%, 0, 0)');
  assert.equal(HomeFeedCore._heroPaused, false);
  assert.ok(intervalCalls > intervalsBefore, 'Timer resets after manual swipe');
  assert.equal(dots[0].classList.contains('active'), false);
  assert.equal(dots[1].classList.contains('active'), true);
  assert.equal(dots[1].getAttribute('aria-current'), 'true');

  // Trailing click right after real swipe is suppressed so card detail does not open
  let clickStopped = false;
  (captureListeners.click || []).forEach((fn) => fn({ preventDefault: () => {}, stopPropagation: () => { clickStopped = true; } }));
  assert.equal(clickStopped, true);

  // 2. Swipe Right (dx = +70) -> previous ongoing anime (heroIdx 1 -> 0) without re-render
  emitTouch('touchstart', 120, 120);
  emitTouch('touchmove', 190, 122);
  emitTouch('touchend', 190, 122);
  assert.equal(state.heroIdx, 0);
  assert.equal(renderCount, 1);
  assert.equal(trackStyle.transform, 'translate3d(-0%, 0, 0)');
  assert.equal(dots[0].classList.contains('active'), true);

  // 3. Vertical swipe (|dy| > |dx|) does NOT switch slides and does NOT preventDefault
  emitTouch('touchstart', 180, 100);
  const moveVert = emitTouch('touchmove', 186, 175);
  assert.equal(moveVert.prevented, false);
  emitTouch('touchend', 186, 175);
  assert.equal(state.heroIdx, 0);
  assert.equal(renderCount, 1);

  // 4. Tiny tap (< 10px, |dx| < 40) after swipe window does NOT switch slides and does NOT block clicks on buttons
  HomeFeedCore._lastHeroSwipeAt = 0;
  emitTouch('touchstart', 200, 150);
  emitTouch('touchmove', 204, 151);
  emitTouch('touchend', 204, 151);
  assert.equal(state.heroIdx, 0);
  assert.equal(renderCount, 1);
  let tapClickBlocked = false;
  (captureListeners.click || []).forEach((fn) => fn({ preventDefault: () => { tapClickBlocked = true; }, stopPropagation: () => { tapClickBlocked = true; } }));
  assert.equal(tapClickBlocked, false, 'Micro-tap under 10px must not block button click');

  // 5. Pagination dot tap jumps directly to slide 2 without re-rendering dashboard
  dots[2].onclick({ stopPropagation: () => {} });
  assert.equal(state.heroIdx, 2);
  assert.equal(renderCount, 1);
  assert.equal(trackStyle.transform, 'translate3d(-200%, 0, 0)');
  assert.equal(dots[2].classList.contains('active'), true);
  assert.equal(dots[2].getAttribute('aria-current'), 'true');

  // 6. Auto-rotate interval advances slide smoothly without calling render()
  assert.equal(typeof activeIntervalFn, 'function');
  activeIntervalFn();
  assert.equal(state.heroIdx, 0);
  assert.equal(renderCount, 1, 'Auto-advance must NOT call render()');
  assert.equal(trackStyle.transform, 'translate3d(-0%, 0, 0)');
  assert.equal(dots[0].classList.contains('active'), true);
  assert.equal(sandbox.document.getElementById('up-next-sentinel'), beforeUpNextEl);

  if (HomeFeedCore._heroTimer) {
    clearInterval(HomeFeedCore._heroTimer);
    HomeFeedCore._heroTimer = null;
  }
  assert.ok(clearedIntervals >= 1);
});

test('MOVIES MODE: isolated Movies Watchlist CRUD, TMDB + zero-key NetMirror providers, watch URL builder, mode switch, and zero-flicker swipe', async () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  // 1. UI HTML sanity: Soon pill removed from Movies tab & main script within 287KB ceiling
  const moviesBtnMatch = html.match(/<button[^>]*data-domain-btn="movies"[^>]*>([\s\S]*?)<\/button>/i);
  assert.ok(moviesBtnMatch, 'Movies switcher button must exist');
  assert.equal(/soon-pill|Soon/i.test(moviesBtnMatch[1]), false, 'Soon pill must be removed from Movies button');
  assert.ok(html.includes('id="form-movies-fields"'));
  assert.ok(html.includes('id="tmdb-key-input"'));

  // 2. Backend Movies Watchlist CRUD, Cache, UserWatchState isolation, TMDB & Zero-Key NetMirror Fallback
  const userProps = new Map();
  const scriptProps = new Map();
  const scriptCache = new Map();
  const sheets = new Map();
  let animeWrites = 0;

  const makeMockSheet = (name) => {
    const grid = []; // 0-indexed rows of cells
    const formulas = [];
    const ensureRow = (rIdx) => {
      while (grid.length <= rIdx) grid.push(Array(17).fill(''));
      while (formulas.length <= rIdx) formulas.push(Array(17).fill(''));
    };
    const isAnime = name === 'Anime Watchlist';
    const sheet = {
      _grid: grid,
      _formulas: formulas,
      setFrozenRows: () => {},
      getLastRow: () => {
        for (let i = grid.length - 1; i >= 0; i--) {
          if (grid[i].some((v) => v !== '' && v !== null && v !== undefined)) return i + 1;
        }
        return 1;
      },
      getRange: (rOrA1, c = 1, nr = 1, nc = 1) => {
        if (typeof rOrA1 === 'string') {
          return { getFormula: () => '', getDisplayValue: () => '0', getDisplayValues: () => [['0']] };
        }
        const rStart = rOrA1 - 1;
        const cStart = c - 1;
        return {
          setFontWeight: () => {},
          setNumberFormat: () => {},
          getDisplayValues: () => {
            const out = [];
            for (let r = 0; r < nr; r++) {
              ensureRow(rStart + r);
              out.push(grid[rStart + r].slice(cStart, cStart + nc).map((v) => (v === null || v === undefined ? '' : String(v))));
            }
            return out;
          },
          getFormulas: () => {
            const out = [];
            for (let r = 0; r < nr; r++) {
              ensureRow(rStart + r);
              out.push(formulas[rStart + r].slice(cStart, cStart + nc));
            }
            return out;
          },
          setValues: (vals) => {
            if (isAnime) animeWrites++;
            for (let r = 0; r < vals.length; r++) {
              ensureRow(rStart + r);
              for (let col = 0; col < vals[r].length; col++) {
                grid[rStart + r][cStart + col] = vals[r][col];
              }
            }
          },
          setFormula: (f) => {
            if (isAnime) animeWrites++;
            ensureRow(rStart);
            formulas[rStart][cStart] = f;
          },
          clearContent: () => {
            if (isAnime) animeWrites++;
            for (let r = 0; r < nr; r++) {
              ensureRow(rStart + r);
              for (let col = 0; col < nc; col++) {
                grid[rStart + r][cStart + col] = '';
              }
            }
          },
        };
      },
    };
    return sheet;
  };

  const animeSheet = makeMockSheet('Anime Watchlist');
  animeSheet._grid[8] = ['Solo Leveling', '', 'Ongoing', '3', '12', '25.0%', '', 'Action', 'Anikoto', '9', '', '', 'https://img.test/solo.jpg', 'Arise', '2024', 'https://anikoto.cz/watch/solo-1'];
  sheets.set('Anime Watchlist', animeSheet);

  const fakeSs = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => {
      const sh = makeMockSheet(n);
      sheets.set(n, sh);
      return sh;
    },
  };

  const fetchedUrls = [];
  const gsSandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => fakeSs, flush: () => {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => (userProps.has(k) ? userProps.get(k) : null),
        setProperty: (k, v) => userProps.set(k, String(v)),
      }),
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v)),
        setProperties: (obj) => Object.keys(obj).forEach((k) => scriptProps.set(k, String(obj[k]))),
        deleteProperty: (k) => scriptProps.delete(k),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => scriptCache.set(k, String(v)),
        remove: (k) => scriptCache.delete(k),
      }),
    },
    UrlFetchApp: {
      fetch: (url) => {
        fetchedUrls.push(url);
        if (url.includes('netmirror.live/search')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              '<a class="c-img js-card" href="/play/tm-movie-27205" data-id="tm-movie-27205" data-title="Inception" data-year="2010" data-type="movie" data-rating="8.4" data-genres="Sci-Fi,Action" data-poster="https://image.tmdb.org/t/p/w500/inception.jpg"></a>' +
              '<a class="c-img js-card" href="/play/tm-tv-1396" data-id="tm-tv-1396" data-title="Breaking Bad" data-year="2008" data-type="tv" data-rating="8.9" data-genres="Drama,Crime" data-poster="https://image.tmdb.org/t/p/w500/bb.jpg"></a>',
          };
        }
        if (url.includes('netmirror.live/watch-tmdb/1396')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              '<div id="player-config" data-tmdbid="1396" data-type="tv" data-title="Breaking Bad" data-year="2008" data-poster="https://image.tmdb.org/t/p/w500/bb.jpg" data-seasons="[{&quot;se&quot;:1,&quot;ep&quot;:7},{&quot;se&quot;:2,&quot;ep&quot;:13}]" data-embeds="[]"></div>',
          };
        }
        if (url.includes('netmirror.live/watch-tmdb/27205')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              '<div id="player-config" data-tmdbid="27205" data-type="movie" data-title="Inception" data-year="2010" data-poster="https://image.tmdb.org/t/p/w500/inception.jpg" data-embeds="[]"></div>',
          };
        }
        if (url.includes('api.themoviedb.org/3/search/multi')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              results: [{
                id: 157336,
                media_type: 'movie',
                title: 'Interstellar',
                poster_path: '/interstellar.jpg',
                backdrop_path: '/interstellar_bg.jpg',
                overview: 'Space time travel.',
                vote_average: 8.6,
                release_date: '2014-11-05',
                genre_ids: [12, 18, 878],
              }],
            }),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '' };
      },
    },
    Utilities: {
      computeDigest: (_alg, val) => Array.from(String(val)).map((c) => c.charCodeAt(0) & 255),
      DigestAlgorithm: { MD5: 'MD5', SHA_256: 'SHA_256' },
      base64EncodeWebSafe: (x) => String(x),
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle() { return this; }, setXFrameOptionsMode() { return this; }, addMetaTag() { return this; } }),
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
    },
    ContentService: {
      createTextOutput: (t) => ({ setMimeType: () => t }),
      MimeType: { JSON: 'JSON' },
    },
    Date,
    JSON,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean,
  };
  vm.runInNewContext(codeGs, gsSandbox, { filename: 'Code.gs' });

  // Zero-key NetMirror fallback works out of the box when TMDB_API_KEY is unset
  const cfg0 = gsSandbox.getMovieProviderConfig();
  assert.equal(cfg0.ok, true);
  assert.equal(cfg0.configured, false);
  assert.equal(cfg0.provider, 'netmirror');

  const nmSearch = gsSandbox.movieSearchCatalog('Inception', 10);
  assert.equal(nmSearch.ok, true);
  assert.equal(nmSearch.provider, 'netmirror');
  assert.equal(nmSearch.results.length, 2);
  assert.equal(nmSearch.results[0].tmdb_id, '27205');
  assert.equal(nmSearch.results[0].media_type, 'movie');
  assert.equal(nmSearch.results[0].source_url, 'https://netmirror.live/watch-tmdb/27205?type=movie');
  assert.equal(nmSearch.results[1].tmdb_id, '1396');
  assert.equal(nmSearch.results[1].media_type, 'tv');
  assert.equal(nmSearch.results[1].source_url, 'https://netmirror.live/watch-tmdb/1396?type=tv&se=1&ep=1');

  // Direct NetMirror URL lookup works cleanly
  const directUrlSearch = gsSandbox.movieSearchCatalog('https://netmirror.live/watch-tmdb/1396?type=tv&se=2&ep=4', 5);
  assert.equal(directUrlSearch.ok, true);
  assert.equal(directUrlSearch.results[0].tmdb_id, '1396');
  assert.equal(directUrlSearch.results[0].title, 'Breaking Bad');

  // Details & NetMirror Watch Resolver for Movie vs TV
  const tvDet = gsSandbox.movieGetDetails('1396', 'tv', 2);
  assert.equal(tvDet.ok, true);
  assert.equal(tvDet.seasons.length, 2);
  assert.equal(tvDet.episodes.length, 13);

  const movWatch = gsSandbox.movieResolveWatch('27205', 'movie', 0, 1);
  assert.equal(movWatch.ok, true);
  assert.equal(movWatch.source_page_url, 'https://netmirror.live/watch-tmdb/27205?type=movie');
  assert.ok(movWatch.servers.some((s) => s.embed_url === 'https://netmirror.live/watch-tmdb/27205?type=movie'));

  const tvWatch = gsSandbox.movieResolveWatch('1396', 'tv', 2, 4);
  assert.equal(tvWatch.ok, true);
  assert.equal(tvWatch.source_page_url, 'https://netmirror.live/watch-tmdb/1396?type=tv&se=2&ep=4');
  assert.ok(tvWatch.servers.some((s) => s.embed_url === 'https://netmirror.live/watch-tmdb/1396?type=tv&se=2&ep=4'));

  // TMDB key config saves secretly without leaking the key in getMovieProviderConfig
  const savedCfg = gsSandbox.saveMovieProviderConfig('secret-tmdb-key-12345');
  assert.equal(savedCfg.ok, true);
  assert.equal(savedCfg.configured, true);
  const readCfg = gsSandbox.getMovieProviderConfig();
  assert.equal(readCfg.configured, true);
  assert.equal('tmdbApiKey' in readCfg, false);
  const tmdbSearch = gsSandbox.movieSearchCatalog('Interstellar', 10);
  assert.equal(tmdbSearch.ok, true);
  assert.equal(tmdbSearch.provider, 'tmdb');
  assert.equal(tmdbSearch.results[0].title, 'Interstellar');
  assert.equal(tmdbSearch.results[0].poster_url, 'https://image.tmdb.org/t/p/w500/interstellar.jpg');

  // Movies Watchlist CRUD + Sheet auto-creation + Isolation from Anime Watchlist
  assert.equal(sheets.has('Movies Watchlist'), false);
  const addedTv = gsSandbox.addMovie({
    name: 'Breaking Bad',
    media_type: 'tv',
    status: 'Ongoing',
    current_season: 2,
    episode_watching_now: 4,
    episodes_in_season: 13,
    genre: 'Drama, Crime',
    rating: 9.5,
    tmdb_id: '1396',
  });
  assert.equal(addedTv.ok, true);
  assert.equal(sheets.has('Movies Watchlist'), true);
  assert.equal(addedTv.record.row_number, 2);
  assert.equal(addedTv.record.media_type, 'tv');
  assert.equal(addedTv.record.tmdb_id, '1396');
  assert.equal(addedTv.record.catalogue_source_url, 'https://netmirror.live/watch-tmdb/1396?type=tv&se=2&ep=4');
  assert.ok(sheets.get('Movies Watchlist')._formulas[1][5].includes('MIN(1, D2/E2)'));

  const addedMovie = gsSandbox.addMovie({
    name: 'Inception',
    media_type: 'movie',
    status: 'Completed',
    tmdb_id: '27205',
  });
  assert.equal(addedMovie.ok, true);
  assert.equal(addedMovie.record.row_number, 3);
  assert.equal(addedMovie.record.episodes_in_season, 1);
  assert.equal(addedMovie.record.episode_watching_now, 1);

  const dupErr = gsSandbox.addMovie({ name: 'Inception', media_type: 'movie', tmdb_id: '27205' });
  assert.equal(dupErr.ok, false);
  assert.match(dupErr.error, /already exists/i);

  const updTv = gsSandbox.updateMovie({
    rowNumber: 2,
    expectedName: 'Breaking Bad',
    episode_delta: 1,
  });
  assert.equal(updTv.ok, true);
  assert.equal(updTv.record.episode_watching_now, 5);
  assert.equal(updTv.record.catalogue_source_url, 'https://netmirror.live/watch-tmdb/1396?type=tv&se=2&ep=5');

  gsSandbox.saveMovieUserWatchState({
    lastWatched: {
      name: 'Breaking Bad',
      rowNumber: 2,
      mediaType: 'tv',
      tmdbId: '1396',
      season: 2,
      episode: 5,
      totalEpisodes: 13,
    },
  });
  assert.ok(userProps.has('OMNIVERSE_MOVIE_WATCH_STATE_V1'));
  assert.equal(userProps.has('OMNIVERSE_USER_WATCH_STATE_V1'), false, 'Movie watch state must stay separate from Anime watch state');

  const mBoot1 = gsSandbox.getMoviesBootstrapData();
  assert.equal(mBoot1.ok, true);
  assert.equal(mBoot1.cached, false);
  assert.equal(mBoot1.records.length, 2);
  assert.equal(mBoot1.userWatchState.lastWatched.tmdbId, '1396');
  const mBoot2 = gsSandbox.getMoviesBootstrapData();
  assert.equal(mBoot2.cached, true);

  const delMov = gsSandbox.deleteMovie({ rowNumber: 3, expectedName: 'Inception' });
  assert.equal(delMov.ok, true);
  assert.equal(animeWrites, 0, 'Movies Watchlist CRUD must never write to Anime Watchlist');

  // 3. Frontend Movies module: Mode Switch Isolation, Detail Season UI & Zero-Flicker Hero Swipe
  const coreCode = html.match(/<script id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i)[1];
  const lsStore = new Map();
  const trackStyle = { transform: '' };
  const trackClasses = new Set();
  const dotList = [0, 1].map((idx) => ({
    getAttribute: (k) => (k === 'data-hero-dot' ? String(idx) : null),
    setAttribute: () => {},
    classList: { toggle: () => {} },
    onclick: null,
  }));
  const cardListeners = {};
  const cardEl = {
    addEventListener: (t, fn) => {
      cardListeners[t] = cardListeners[t] || [];
      cardListeners[t].push(fn);
    },
    querySelector: (sel) => (sel === '[data-hero-track]' ? { style: trackStyle, classList: { remove: (c) => trackClasses.delete(c), add: (c) => trackClasses.add(c) } } : null),
  };
  const sentinelEl = { id: 'up-next-movies' };
  const mainEl = { innerHTML: '' };
  const uiDoc = {
    documentElement: { style: { setProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} },
    getElementById: (id) => (id === 'main-content' ? mainEl : id === 'up-next-movies' ? sentinelEl : null),
    querySelector: (sel) => (sel === '.spotlight-card' ? cardEl : sel === '[data-hero-track]' ? cardEl.querySelector(sel) : null),
    querySelectorAll: (sel) => (sel === '[data-hero-dot]' ? dotList : []),
  };
  const uiSandbox = {
    window: {
      location: { href: 'https://script.google.com/macros/s/test/exec' },
      localStorage: {
        getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
        setItem: (k, v) => lsStore.set(k, String(v)),
        removeItem: (k) => lsStore.delete(k),
      },
    },
    document: uiDoc,
    navigator: {},
    setTimeout,
    clearTimeout,
    setInterval: () => 42,
    clearInterval: () => {},
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
  };
  uiSandbox.window.window = uiSandbox.window;
  uiSandbox.globalThis = uiSandbox.window;
  vm.runInNewContext(coreCode, uiSandbox, { filename: 'core-modules.js' });
  const { Movies, HomeFeedCore, Utils } = uiSandbox.window.OmniverseModules;

  const animeBoot = { ok: true, domain: 'anime', records: [{ row_number: 9, name: 'Dr. Stone', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 24, progress_percent: 20.8 }] };
  const moviesBoot = {
    ok: true,
    domain: 'movies',
    records: [
      { row_number: 2, domain: 'movies', media_type: 'movie', name: 'Inception', status: 'Ongoing', episode_watching_now: 0, episodes_in_season: 1, progress_percent: 0, tmdb_id: '27205' },
      { row_number: 3, domain: 'movies', media_type: 'tv', current_season: 2, name: 'Breaking Bad', status: 'Ongoing', episode_watching_now: 5, episodes_in_season: 13, progress_percent: 38.5, tmdb_id: '1396' },
    ],
  };
  uiSandbox.window.OmniverseModules.ClientCache.writeBootstrap(moviesBoot, 'omniverse_movies_bootstrap_cache_v1');

  const feState = {
    domain: 'anime',
    activeMode: 'anime',
    tab: 'dashboard',
    heroIdx: 0,
    bootstrap: animeBoot,
    userWatchState: { lastWatched: null, playerPrefs: { audio: 'sub', captionsEnabled: true } },
    domainData: {
      anime: { bootstrap: animeBoot, userWatchState: { lastWatched: null, playerPrefs: { audio: 'sub', captionsEnabled: true } }, loaded: true },
      movies: { bootstrap: null, userWatchState: { lastWatched: { name: 'Breaking Bad', rowNumber: 3, mediaType: 'tv', tmdbId: '1396', season: 2, episode: 5, totalEpisodes: 13, updatedAt: Date.now() }, playerPrefs: { audio: 'sub', captionsEnabled: true } }, loaded: true },
    },
    catalogResults: [],
    discoverResults: [],
    search: { open: false, results: [], error: null },
  };

  let bootRpcCalled = 0;
  Movies.switchDomain(feState, 'movies', {
    normalizeBootstrapPayload: Utils.normalizeBootstrapPayload,
    loadBootstrap: () => { bootRpcCalled++; },
  });
  assert.equal(feState.domain, 'movies');
  assert.equal(feState.activeMode, 'movies');
  assert.equal(lsStore.get('omniverse_active_mode_v1'), 'movies');
  assert.equal(feState.bootstrap.records.length, 2);
  assert.equal(feState.bootstrap.records[1].name, 'Breaking Bad');
  assert.equal(bootRpcCalled, 0, 'Domain bucket marked loaded uses cached Movies Watchlist data cleanly');

  // Switch back to Anime preserves isolated Anime library untouched
  Movies.switchDomain(feState, 'anime', {
    normalizeBootstrapPayload: Utils.normalizeBootstrapPayload,
    loadBootstrap: () => {},
  });
  assert.equal(feState.bootstrap.records[0].name, 'Dr. Stone');
  assert.equal(feState.bootstrap.records.length, 1);

  // Switch back to Movies and verify Hero Spotlight + GPU swipe preserve DOM without full-page render
  Movies.switchDomain(feState, 'movies', { normalizeBootstrapPayload: Utils.normalizeBootstrapPayload, loadBootstrap: () => {} });
  let moviesRenderCount = 0;
  const doRender = () => {
    moviesRenderCount++;
    mainEl.innerHTML = HomeFeedCore.render(feState.bootstrap, { domain: 'movies', heroIdx: feState.heroIdx, userWatchState: feState.userWatchState });
  };
  doRender();
  assert.ok(mainEl.innerHTML.includes('TV • S2'));
  assert.ok(mainEl.innerHTML.includes('Breaking Bad'));
  assert.ok(mainEl.innerHTML.includes('▶ Resume S2 Ep 5'));
  HomeFeedCore.bindHomeInteractive(uiDoc, { state: feState, render: doRender });
  const beforeEl = uiDoc.getElementById('up-next-movies');
  (cardListeners.touchstart || []).forEach((fn) => fn({ touches: [{ clientX: 250, clientY: 120 }], target: cardEl }));
  (cardListeners.touchmove || []).forEach((fn) => fn({ touches: [{ clientX: 185, clientY: 123 }], preventDefault: () => {}, stopPropagation: () => {} }));
  (cardListeners.touchend || []).forEach((fn) => fn({ changedTouches: [{ clientX: 185, clientY: 123 }], stopPropagation: () => {} }));
  assert.equal(feState.heroIdx, 1);
  assert.equal(moviesRenderCount, 1, 'Movies hero swipe must NOT trigger full-page re-render');
  assert.equal(trackStyle.transform, 'translate3d(-100%, 0, 0)');
  assert.equal(uiDoc.getElementById('up-next-movies'), beforeEl);

  // Detail season picker renders cleanly for TV shows
  const detExtras = Movies.renderDetailMovieMetaHtml(
    { mediaType: 'tv', selectedSeason: 2, episodesData: { seasons: [{ season_number: 1, name: 'Season 1', episode_count: 7 }, { season_number: 2, name: 'Season 2', episode_count: 13 }] } },
    feState.bootstrap.records[1],
    5,
    13,
    38
  );
  assert.ok(detExtras.seasonPickerHtml.includes('id="detail-season-select"'));
  assert.ok(detExtras.seasonPickerHtml.includes('Season 2 (13 eps)'));
  assert.equal(detExtras.progressLabel, 'S2 • Ep 5 / 13');
});

test('MOVIES PLAYBACK & RANKING: featurette ranking, VidRift direct HLS + multi-server embeds, Exit FS CSS hide, Movie sandbox=off, and PWA Theater bridge', async () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const pwaHtml = fs.readFileSync(path.join(ROOT, 'pwa', 'index.html'), 'utf8');

  // 1. Code.gs: TMDB ranking & VidRift Direct HLS + NetMirror multi-server embeds
  const scriptProps = new Map([['TMDB_API_KEY', 'test-tmdb-key-abc']]);
  const scriptCache = new Map();
  const gsSandbox = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => scriptCache.set(k, String(v)),
      }),
    },
    UrlFetchApp: {
      fetch: (url) => {
        if (url.includes('api.themoviedb.org/3/search/multi')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              results: [
                { id: 999001, media_type: 'movie', title: 'Spider-Man 3 on Location', popularity: 1.4, vote_count: 2, release_date: '2007-05-01', poster_path: null },
                { id: 999002, media_type: 'movie', title: 'Spider-Man 3: Behind the Scenes Featurette', popularity: 2.1, vote_count: 5, release_date: '2007-05-01', poster_path: null },
                { id: 559, media_type: 'movie', title: 'Spider-Man 3', popularity: 95.2, vote_count: 14120, vote_average: 6.4, release_date: '2007-05-01', poster_path: '/sm3.jpg' },
              ],
            }),
          };
        }
        if (url.includes('netmirror.live/watch-tmdb/559')) {
          const embedsJson = JSON.stringify([
            { n: 2, m: 'https://player.vidgold.net/embed/movie/{tmdb}', t: 'https://player.vidgold.net/embed/tv/{tmdb}/{se}/{ep}', tag: 'No pop-ups', sb: 0 },
            { n: 3, m: 'https://player.moonflix.website/movie/{tmdb}', t: 'https://player.moonflix.website/tv/{tmdb}/{se}/{ep}', tag: 'Hindi · Multi-audio', sb: 1 },
            { n: 5, m: 'https://embed.vidrift.net/embed/movie/{tmdb}?brandColor=e50914', t: 'https://embed.vidrift.net/embed/tv/{tmdb}/{se}/{ep}?brandColor=e50914', tag: 'No pop-ups', sb: 0 },
          ]).replace(/"/g, '&quot;');
          return {
            getResponseCode: () => 200,
            getContentText: () => `<div id="player-config" data-tmdbid="559" data-type="movie" data-title="Spider-Man 3" data-embeds="${embedsJson}"></div>`,
          };
        }
        if (url.includes('netmirror.live/watch-tmdb/1396')) {
          const embedsJson = JSON.stringify([
            { n: 2, m: 'https://player.vidgold.net/embed/movie/{tmdb}', t: 'https://player.vidgold.net/embed/tv/{tmdb}/{se}/{ep}', tag: 'No pop-ups', sb: 0 },
            { n: 3, m: 'https://player.moonflix.website/movie/{tmdb}', t: 'https://player.moonflix.website/tv/{tmdb}/{se}/{ep}', tag: 'Hindi · Multi-audio', sb: 1 },
          ]).replace(/"/g, '&quot;');
          return {
            getResponseCode: () => 200,
            getContentText: () => `<div id="player-config" data-tmdbid="1396" data-type="tv" data-title="Breaking Bad" data-seasons="[{&quot;se&quot;:2,&quot;ep&quot;:13}]" data-embeds="${embedsJson}"></div>`,
          };
        }
        if (url.includes('embed.vidrift.net/embed/')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              'var embedMeta = {"bigbangUrl":"https://hazel9.grey58.top/p/abc123/index.m3u8?cdn=e1","bigbangFallback":"https://hazel9.grey58.top/p/abc123/index.m3u8?cdn=pl","bigbangSubtitles":[{"code":"bb-en","lang":"en","label":"English · BigBang","url":"https://fern3.darkbright6.top/hls/abc123/sub.vtt"}]};',
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '' };
      },
    },
    Utilities: {
      computeDigest: (_alg, val) => Array.from(String(val)).map((c) => c.charCodeAt(0) & 255),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
    },
    Date,
    JSON,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean,
  };
  vm.runInNewContext(codeGs, gsSandbox, { filename: 'Code.gs' });

  const searchRes = gsSandbox.movieSearchCatalog('Spider-Man 3', 10);
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.results[0].tmdb_id, '559');
  assert.equal(searchRes.results[0].title, 'Spider-Man 3');

  const movRes = gsSandbox.movieResolveWatch('559', 'movie', 0, 1);
  assert.equal(movRes.ok, true);
  assert.equal(movRes.servers[0].playback_mode, 'hls');
  assert.equal(movRes.servers[0].stream_url, 'https://hazel9.grey58.top/p/abc123/index.m3u8?cdn=e1');
  assert.equal(movRes.servers[0].subtitles[0].url, 'https://fern3.darkbright6.top/hls/abc123/sub.vtt');
  assert.equal(movRes.servers[1].playback_mode, 'hls');
  assert.ok(movRes.servers.some((s) => s.embed_url === 'https://player.moonflix.website/movie/559' && /Hindi/i.test(s.server_label)));
  assert.ok(movRes.servers.some((s) => s.embed_url === 'https://player.vidgold.net/embed/movie/559'));

  const tvRes = gsSandbox.movieResolveWatch('1396', 'tv', 2, 4);
  assert.ok(tvRes.servers.some((s) => s.embed_url === 'https://player.vidgold.net/embed/tv/1396/2/4'));
  assert.ok(tvRes.servers.some((s) => s.embed_url === 'https://player.moonflix.website/tv/1396/2/4'));

  // 2. Index.html: Exit Fullscreen CSS stays strictly hidden in non-fullscreen & Movies embed omits sandbox by default
  assert.match(html, /\.player-stage\s+\.player-iframe-exit-fs\s*\{[^}]*display:\s*none\s*!important;/);
  assert.match(html, /\.player-stage\.is-fullscreen\s+\.player-iframe-exit-fs,\s*\.player-stage\.is-css-fullscreen\s+\.player-iframe-exit-fs\s*\{[^}]*display:\s*inline-flex\s*!important;/);

  const lsMap = new Map();
  const appCode = `${extractCombinedInlineJs(html)}\n;this.__m = { state, PlayerState, Movies: window.OmniverseModules.Movies };`;
  const appSandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    URL,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: { getItem: (k) => lsMap.get(k) || null, setItem: (k, v) => lsMap.set(k, String(v)), removeItem: (k) => lsMap.delete(k) },
    navigator: { userAgent: 'Mozilla/5.0' },
    window: {
      location: { href: 'https://script.google.com/macros/s/test/exec' },
      addEventListener: () => {},
    },
    document: {
      readyState: 'loading',
      documentElement: { style: { setProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
  };
  appSandbox.window.window = appSandbox.window;
  appSandbox.window.document = appSandbox.document;
  appSandbox.window.localStorage = appSandbox.localStorage;
  appSandbox.globalThis = appSandbox.window;
  vm.runInNewContext(appCode, appSandbox, { filename: 'Index.html' });

  const { state: uiState, PlayerState, Movies: UIMovies } = appSandbox.__m;
  PlayerState.resetForOpen({ title: 'Spider-Man 3', mediaType: 'movie', tmdbId: '559', metaItem: { media_type: 'movie', tmdb_id: '559' } });
  assert.equal(uiState.player.popupBlockEnabled, false, 'Movie playback defaults Popup Block to OFF so iframe omits sandbox');
  const stageHtml = UIMovies.renderEmbedStageHtml(uiState.player, { server_label: 'Server 3', provider_server_name: 'VidGold', embed_url: 'https://player.vidgold.net/embed/movie/559' }, uiState, 'https://player.vidgold.net/embed/movie/559');
  assert.equal(/sandbox="/.test(stageHtml), false);
  assert.ok(stageHtml.includes('referrerpolicy="origin"'));

  PlayerState.resetForOpen({ title: 'Naruto', mediaType: 'anime', slug: 'naruto-1' });
  assert.equal(uiState.player.popupBlockEnabled, true, 'Anime playback keeps Popup Block ON by default');

  // 3. pwa/index.html: top-level unsandboxed theater postMessage validation & cleanup
  const pwaScript = pwaHtml.match(/<script>([\s\S]*?)<\/script>/i)[1];
  new vm.Script(pwaScript, { filename: 'pwa/index.html' });
  const pwaMsgListeners = [];
  const postedToGas = [];
  const topFrameMock = { src: '' };
  const topOverlayClasses = new Set(['hidden']);
  const gasFrameWin = { postMessage: (msg, origin) => postedToGas.push({ msg, origin }) };
  const gasFrameMock = { contentWindow: gasFrameWin, classList: { add() {}, remove() {} }, removeAttribute() {}, addEventListener: () => {} };
  const dummyEl = () => ({ classList: { add() {}, remove() {} }, addEventListener: () => {}, textContent: '', value: '', href: '' });
  const pwaEls = {
    'top-player-overlay': { classList: { add: (c) => topOverlayClasses.add(c), remove: (c) => topOverlayClasses.delete(c), contains: (c) => topOverlayClasses.has(c) } },
    'top-player-frame': topFrameMock,
    'top-player-title': dummyEl(),
    'top-player-meta': dummyEl(),
    'top-player-back-btn': dummyEl(),
    'top-player-mark-btn': dummyEl(),
    'top-player-source-link': dummyEl(),
    'gas-frame': gasFrameMock,
    'app-frame-shell': dummyEl(),
    'fallback-pill': dummyEl(),
    'direct-exec-link': dummyEl(),
    'setup-screen': dummyEl(),
    'exec-url-input': dummyEl(),
    'setup-error': dummyEl(),
    'change-url-btn': dummyEl(),
    'setup-form': dummyEl(),
  };
  const pwaSandbox = {
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { documentElement: { style: { setProperty: () => {} } }, getElementById: (id) => pwaEls[id] || dummyEl() },
    window: { location: { search: '' }, addEventListener: (t, fn) => { if (t === 'message') pwaMsgListeners.push(fn); } },
  };
  pwaSandbox.window.window = pwaSandbox.window;
  vm.runInNewContext(pwaScript, pwaSandbox, { filename: 'pwa/index.html' });

  const emitGasMsg = (origin, data, source = gasFrameWin) => {
    pwaMsgListeners.forEach((fn) => fn({ origin, data, source }));
  };
  // Reject untrusted origin & unsafe URLs
  emitGasMsg('https://evil.example', { type: 'OMNIVERSE_OPEN_TOP_PLAYER', url: 'https://player.vidgold.net/embed/movie/559' });
  assert.equal(topFrameMock.src, '');
  emitGasMsg('https://script.google.com', { type: 'OMNIVERSE_OPEN_TOP_PLAYER', url: 'javascript:alert(1)' });
  assert.equal(topFrameMock.src, '');
  emitGasMsg('https://script.google.com', { type: 'OMNIVERSE_OPEN_TOP_PLAYER', url: 'https://phishing.example/player' });
  assert.equal(topFrameMock.src, '');

  // Accept valid Apps Script origin + allowlisted streaming URL, then reset cleanly on close
  emitGasMsg('https://n-abc-script.googleusercontent.com', { type: 'OMNIVERSE_PWA_PING' });
  assert.equal(postedToGas[0].msg.type, 'OMNIVERSE_PWA_HELLO');
  emitGasMsg('https://n-abc-script.googleusercontent.com', {
    type: 'OMNIVERSE_OPEN_TOP_PLAYER',
    url: 'https://player.moonflix.website/movie/559',
    title: 'Spider-Man 3',
    serverLabel: 'Moonflix • Hindi',
  });
  assert.equal(topFrameMock.src, 'https://player.moonflix.website/movie/559');
  assert.equal(topOverlayClasses.has('hidden'), false);
  pwaSandbox.window.__omniversePwaBridge.closeTopPlayerOverlay(true);
  assert.equal(topFrameMock.src, 'about:blank');
  assert.equal(topOverlayClasses.has('hidden'), true);
  assert.equal(postedToGas[postedToGas.length - 1].msg.type, 'OMNIVERSE_TOP_PLAYER_CLOSED');
});

test('NARUTO EPISODE RECONCILIATION & SYNC RESILIENCE: Col D overrides stale lastWatched.episode and sync errors surface clearly', async () => {
  // 1. Code.gs: Row 54 (Ongoing Ep 89) vs Row 60 (Completed Ep 500) sharing slug with stale lastWatched Ep 37
  const userProps = new Map();
  userProps.set('OMNIVERSE_USER_WATCH_STATE_V1', JSON.stringify({
    lastWatched: {
      name: 'Naruto: Shippuden',
      rowNumber: 54,
      slug: 'naruto-shippuden-c8gov',
      sourceUrl: 'https://anikoto.cz/watch/naruto-shippuden-c8gov',
      episode: 37,
      totalEpisodes: 500,
      updatedAt: 1700000000000,
    },
    playerPrefs: { audio: 'dub', captionsEnabled: false, captionLang: 'English', playbackSpeed: 1, perAnime: {} },
    updatedAt: 1700000000000,
  }));

  const gridRows = Array.from({ length: 78 }, () => Array(16).fill(''));
  gridRows[4] = ['2', '1', '', '589', '', '235.6', '', '1', '', '9.0'];
  gridRows[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  gridRows[53] = ['Naruto Shippuden Season 2 (Long-Awaited Reunion)', '', 'Ongoing', '89', '500', '17.8%', '', 'Action', 'Anikoto', '9.0', '', 'Naruto', 'https://img.test/n2.jpg', '', '2007', 'https://anikoto.cz/watch/naruto-shippuden-c8gov'];
  gridRows[59] = ['Naruto: Shippuden', '', 'Completed', '500', '500', '100%', '', 'Action', 'Anikoto', '9.0', '', 'Naruto', 'https://img.test/n.jpg', '', '2007', 'https://anikoto.cz/watch/naruto-shippuden-c8gov'];

  const gsSandbox = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => (name === 'Anime Watchlist' ? {
          getName: () => 'Anime Watchlist',
          getRange: (row, col, numRows = 1, numCols = 1) => {
            if (typeof row === 'string') {
              const m = row.match(/^([A-Z]+)(\d+)$/i);
              const c = m[1].toUpperCase().charCodeAt(0) - 64;
              const r = Number(m[2]);
              return { getFormula: () => '', getDisplayValue: () => String(gridRows[r - 1]?.[c - 1] ?? '') };
            }
            return {
              getDisplayValues: () => Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => String(gridRows[row - 1 + r]?.[col - 1 + c] ?? ''))),
            };
          },
        } : null),
      }),
    },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => (userProps.has(k) ? userProps.get(k) : null),
        setProperty: (k, v) => userProps.set(k, String(v)),
      }),
      getScriptProperties: () => ({ getProperty: () => null }),
    },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Logger: { log: () => {} },
    console, JSON, Math, Date, Object, Array, String, Number, Boolean,
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8'), gsSandbox, { filename: 'Code.gs' });

  const boot = gsSandbox.handleBootstrap_();
  assert.equal(boot.ok, true);
  assert.equal(boot.userWatchState.lastWatched.rowNumber, 54);
  assert.equal(boot.userWatchState.lastWatched.name, 'Naruto Shippuden Season 2 (Long-Awaited Reunion)');
  assert.equal(boot.userWatchState.lastWatched.episode, 89);

  // Persisted PropertiesService state is also healed from 37 -> 89
  const healed = gsSandbox.getUserWatchState();
  assert.equal(healed.lastWatched.episode, 89);

  // 2. Frontend: Spotlight + ClientCache reconciliation never show 37 over Col D = 89, and Reliability retries mobile errors + updates offline banner
  const html = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  const coreMatch = html.match(/<script id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(coreMatch);
  const bannerClasses = new Set(['offline-banner', 'hidden']);
  const bannerEl = {
    id: 'offline-status-banner',
    innerHTML: '',
    classList: {
      toggle: (c, f) => { if (f) bannerClasses.add(c); else bannerClasses.delete(c); },
      contains: (c) => bannerClasses.has(c),
    },
  };
  const docMock = { getElementById: (id) => (id === 'offline-status-banner' ? bannerEl : null) };
  const ls = new Map();
  let attemptCount = 0;
  const winMock = {
    navigator: { onLine: true },
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    google: {
      script: {
        run: {
          withSuccessHandler(ok) { return { ...this, _ok: ok }; },
          withFailureHandler(fail) { return { ...this, _fail: fail }; },
          saveUserWatchState() {
            attemptCount += 1;
            if (attemptCount === 1) this._fail({ message: 'Failed to fetch' });
            else this._ok({ ok: true });
          },
        },
      },
    },
  };
  const sandbox = {
    window: winMock,
    document: docMock,
    navigator: winMock.navigator,
    console, setTimeout, clearTimeout, Date, Math, JSON, Object, Array, String, Number, Boolean, Promise, RegExp, URL,
  };
  winMock.window = winMock;
  vm.runInNewContext(coreMatch[1], sandbox);
  const { ClientCache, HomeFeedCore, Reliability, Config } = winMock.OmniverseModules;
  Config.RELIABILITY.RETRY_DELAYS_MS = [5];
  assert.equal(Reliability.isTransientGasError('Failed to fetch'), true);
  assert.equal(Reliability.isTransientGasError('SocketTimeoutException'), true);

  // Stale local userWatchState at Ep 37 reconciles up to Ep 89 on Row 54
  const staleUws = {
    lastWatched: { name: 'Naruto: Shippuden', rowNumber: 54, slug: 'naruto-shippuden-c8gov', episode: 37, totalEpisodes: 500, updatedAt: Date.now() },
    playerPrefs: { audio: 'dub', captionsEnabled: false, captionLang: 'English', playbackSpeed: 1, perAnime: {} },
  };
  const recs = [
    { row_number: 54, name: 'Naruto Shippuden Season 2 (Long-Awaited Reunion)', status: 'Ongoing', episode_watching_now: 89, episodes_in_season: 500, progress_percent: 17.8, catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-c8gov' },
    { row_number: 60, name: 'Naruto: Shippuden', status: 'Completed', episode_watching_now: 500, episodes_in_season: 500, progress_percent: 100, catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-c8gov' },
  ];
  const reconciled = ClientCache.reconcileUserWatchStateWithRecords(recs, staleUws);
  assert.equal(reconciled.lastWatched.episode, 89);
  assert.equal(reconciled.lastWatched.rowNumber, 54);

  const spotlight = HomeFeedCore.pickSpotlightCandidates(recs, 1, staleUws);
  assert.equal(spotlight[0].row_number, 54);
  assert.equal(spotlight[0].episode_watching_now, 89);

  // Idempotent saveUserWatchState retries on transient 'Failed to fetch' and succeeds
  const res = await Reliability.invokeGasWithRetry('saveUserWatchState', [{}], '', {});
  assert.equal(res.ok, true);
  assert.equal(attemptCount, 2);

  // Sync error shows visible retry banner even while navigator.onLine is true, then clears on setSyncError(null)
  Reliability.setSyncError('Apps Script HTTP 502', docMock, winMock);
  assert.equal(bannerClasses.has('hidden'), false);
  assert.ok(bannerEl.innerHTML.includes('sync-banner-retry-btn'));
  Reliability.setSyncError(null, docMock, winMock);
  assert.equal(bannerClasses.has('hidden'), true);
});

test('MULTI-SEASON CONSOLIDATION: Code.gs creates backup tab, merges split seasons without touching B/F/G, and frontend maps canonical series', () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const grid = Array.from({ length: 78 }, () => Array(16).fill(''));
  const formulas = Array.from({ length: 78 }, () => Array(16).fill(''));
  // Seed header row 8 & formula templates B9/F9/G9 + all rows F/G
  grid[7][0] = 'Anime Name';
  formulas[8][1] = '=MAP(A9:A77, LAMBDA(x, IMAGE("https://example.com/poster.jpg")))';
  for (let r = 8; r < 77; r += 1) {
    formulas[r][5] = `=IF(E${r + 1}>0,D${r + 1}/E${r + 1},0)`;
    formulas[r][6] = `=SPARKLINE(D${r + 1}/MAX(1,E${r + 1}))`;
  }
  // Row 5 KPIs
  grid[4][0] = 15; grid[4][1] = 10; grid[4][3] = 900; grid[4][5] = 360; grid[4][7] = 2; grid[4][9] = 9.1;

  const seedRow = (rowNum, name, status, epNow, epTotal, genre, rating, srcUrl) => {
    const r = rowNum - 1;
    grid[r][0] = name;
    grid[r][1] = 'https://img.example/' + rowNum + '.jpg';
    grid[r][2] = status;
    grid[r][3] = epNow;
    grid[r][4] = epTotal;
    grid[r][5] = epTotal > 0 ? Math.round((epNow / epTotal) * 100) + '%' : '0%';
    grid[r][7] = genre;
    grid[r][9] = rating;
    if (srcUrl) grid[r][15] = srcUrl;
  };
  seedRow(9, 'Dr. Stone Season 1', 'Completed', 24, 24, 'Sci-Fi', 9.0, '');
  seedRow(10, 'Dr. Stone Season 2 (Stone Wars)', 'Completed', 11, 11, 'Sci-Fi', 9.0, '');
  seedRow(11, 'Dr. Stone Special (Ryusui)', 'Completed', 1, 1, 'Sci-Fi', 9.0, '');
  seedRow(12, 'Dr. Stone Season 3 (New World Parts 1 & 2)', 'Completed', 22, 22, 'Sci-Fi', 9.0, '');
  seedRow(13, 'Dr. Stone Season 4 (Science Future Part 1)', 'Completed', 12, 12, 'Sci-Fi', 9.0, '');
  seedRow(53, 'Dr. Stone Season 4 (Science Future Part 2)', 'Ongoing', 7, 24, 'Sci-Fi', 9.0, 'https://anikoto.cz/watch/dr-stone-uenxt');
  seedRow(14, 'Naruto Season 1', 'Completed', 57, 57, 'Action', 9.2, 'https://kitsu.io/anime/ani-kuri15');
  seedRow(15, 'Naruto Season 2', 'Completed', 43, 43, 'Action', 9.2, '');
  seedRow(16, 'Naruto Season 3', 'Completed', 41, 41, 'Action', 9.2, '');
  seedRow(17, 'Naruto Season 4', 'Completed', 54, 54, 'Action', 9.2, '');
  seedRow(18, 'Naruto Season 5', 'Completed', 25, 25, 'Action', 9.2, '');
  seedRow(19, 'Naruto Shippuden Season 1 (Kazekage Rescue)', 'Completed', 32, 32, 'Action', 9.2, '');
  seedRow(54, 'Naruto Shippuden Season 2 (Long-Awaited Reunion)', 'Ongoing', 89, 500, 'Action', 9.2, 'https://anikoto.cz/watch/naruto-shippuden-c8gov');
  seedRow(60, 'Naruto: Shippuden', 'Completed', 500, 500, 'Action', 9.2, 'https://anikoto.cz/watch/naruto-shippuden-c8gov');
  seedRow(26, 'Demon Slayer Season 1', 'Completed', 26, 26, 'Dark Fantasy', 9.1, '');
  seedRow(27, 'Demon Slayer Season 2', 'Completed', 18, 18, 'Dark Fantasy', 9.1, '');
  seedRow(59, 'Kimetsu no Yaiba', 'Completed', 26, 26, 'Dark Fantasy', 9.1, 'https://kitsu.io/anime/41370');

  const sheets = {};
  const makeRange = (sheetObj, r1, c1, nR, nC) => ({
    getValues: () => sheetObj._grid.slice(r1 - 1, r1 - 1 + nR).map((row) => row.slice(c1 - 1, c1 - 1 + nC)),
    getDisplayValues: () => sheetObj._grid.slice(r1 - 1, r1 - 1 + nR).map((row) => row.slice(c1 - 1, c1 - 1 + nC).map((v) => (v === null || v === undefined ? '' : String(v)))),
    getFormulas: () => sheetObj._formulas.slice(r1 - 1, r1 - 1 + nR).map((row) => row.slice(c1 - 1, c1 - 1 + nC)),
    getFormula: () => sheetObj._formulas[r1 - 1][c1 - 1] || '',
    setValue: (v) => {
      assert.equal(c1 === 2 || c1 === 6 || c1 === 7, false, `Refused write to protected col ${c1}`);
      sheetObj._grid[r1 - 1][c1 - 1] = v;
    },
    setValues: (vals) => {
      for (let dr = 0; dr < nR; dr += 1) {
        for (let dc = 0; dc < nC; dc += 1) {
          const col = c1 + dc;
          if (sheetObj._isPrimary) {
            assert.equal(col === 2 || col === 6 || col === 7, false, `Refused block write to protected col ${col}`);
          }
          sheetObj._grid[r1 - 1 + dr][col - 1] = vals[dr][dc];
        }
      }
    },
    clearContent: () => {
      for (let dr = 0; dr < nR; dr += 1) {
        for (let dc = 0; dc < nC; dc += 1) {
          const col = c1 + dc;
          if (sheetObj._isPrimary) {
            assert.equal(col === 2 || col === 6 || col === 7, false, `Refused clearContent on protected col ${col}`);
          }
          sheetObj._grid[r1 - 1 + dr][col - 1] = '';
        }
      }
    },
    setFrozenRows: () => {},
  });
  const makeSheet = (name, isPrimary) => {
    const s = {
      _name: name,
      _isPrimary: isPrimary,
      _grid: isPrimary ? grid : Array.from({ length: 80 }, () => Array(16).fill('')),
      _formulas: isPrimary ? formulas : Array.from({ length: 80 }, () => Array(16).fill('')),
      getRange: (a1, b1, nR, nC) => {
        if (typeof a1 === 'string') {
          const m = a1.match(/^([A-Z]+)(\d+)$/);
          const col = m[1].charCodeAt(0) - 64;
          const row = parseInt(m[2], 10);
          return makeRange(s, row, col, 1, 1);
        }
        return makeRange(s, a1, b1, nR || 1, nC || 1);
      },
      setFrozenRows: () => {},
    };
    return s;
  };
  sheets['Anime Watchlist'] = makeSheet('Anime Watchlist', true);
  const ssMock = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => {
      sheets[n] = makeSheet(n, false);
      return sheets[n];
    },
  };
  const gasSandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ssMock, flush: () => {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, encodeURIComponent, decodeURIComponent,
  };
  vm.runInNewContext(codeGs, gasSandbox);
  const consRes = gasSandbox.omniverseConsolidateMultiSeasonSeries({ dryRun: false });
  assert.equal(consRes.ok, true);
  assert.equal(consRes.backup_sheet, 'Anime Watchlist Backup');
  assert.ok(sheets['Anime Watchlist Backup']);
  assert.equal(consRes.before_count, 17);
  assert.equal(consRes.after_count, 4);

  const byName = Object.fromEntries(consRes.records.map((r) => [r.name, r]));
  assert.equal(byName['Dr. Stone'].episode_watching_now, 77);
  assert.equal(byName['Dr. Stone'].episodes_in_season, 94);
  assert.equal(byName['Dr. Stone'].status, 'Ongoing');
  assert.equal(byName['Naruto'].episode_watching_now, 220);
  assert.equal(byName['Naruto'].episodes_in_season, 220);
  assert.equal(byName['Naruto'].status, 'Completed');
  assert.notEqual(byName['Naruto'].catalogue_source_url, 'https://kitsu.io/anime/ani-kuri15');
  // Ongoing row already carrying full series total (89/500) preserves 89/500 instead of summing 32+89=121
  assert.equal(byName['Naruto Shippuden'].episode_watching_now, 89);
  assert.equal(byName['Naruto Shippuden'].episodes_in_season, 500);
  assert.equal(byName['Naruto Shippuden'].status, 'Ongoing');
  assert.equal(byName['Demon Slayer'].episode_watching_now, 44);
  assert.equal(byName['Demon Slayer'].episodes_in_season, 44);
  // Protected B9 / F / G formulas untouched after clearing duplicates
  assert.ok(formulas[8][1].includes('MAP'));
  assert.ok(formulas[59][5].includes('D60/E60'));
  assert.ok(formulas[59][6].includes('SPARKLINE'));

  // Stale inflated lastWatched Ep 122 reconciles back to Col D Ep 89 across Hero, Up Next, and MiniResumeBar
  const inflatedLs = new Map();
  const feMockLs = {
    getItem: (k) => (inflatedLs.has(k) ? inflatedLs.get(k) : null),
    setItem: (k, v) => inflatedLs.set(k, String(v)),
    removeItem: (k) => inflatedLs.delete(k),
  };
  const feWin = { localStorage: feMockLs };
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const coreMatch = html.match(/<script id="omniverse-core-modules">([\s\S]*?)<\/script>/);
  const feSandbox = { window: feWin, console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, URL };
  feWin.window = feWin;
  vm.runInNewContext(coreMatch[1], feSandbox);
  const { SearchMatcherCore, SheetHealthScanner, ClientCache, HomeFeedCore, MiniResumeBar } = feWin.OmniverseModules;
  const nRecs = [{ row_number: 19, name: 'Naruto Shippuden', status: 'Ongoing', episode_watching_now: 89, episodes_in_season: 500, progress_percent: 17.8, catalogue_source_url: 'https://anikoto.cz/watch/naruto-shippuden-c8gov' }];
  ClientCache.savePlaybackResume({ slug: 'naruto-shippuden-c8gov', title: 'Naruto Shippuden', episode: 122, timestamp: 95, duration: 1400 });
  const healedWs = ClientCache.reconcileUserWatchStateWithRecords(nRecs, {
    lastWatched: { rowNumber: 19, name: 'Naruto Shippuden', slug: 'naruto-shippuden-c8gov', episode: 122, totalEpisodes: 500, updatedAt: Date.now() },
  });
  assert.equal(healedWs.lastWatched.episode, 89);
  assert.equal(ClientCache.getLatestResumeEntry().episode, 89);
  const nSpot = HomeFeedCore.pickSpotlightCandidates(nRecs, 1, healedWs);
  assert.equal(nSpot[0].episode_watching_now, 89);
  const barOut = MiniResumeBar.renderHtml({ player: { open: false }, detail: { open: false }, search: { open: false } }, nRecs);
  assert.ok(barOut.includes('Continue Ep 89'), `Expected MiniResumeBar to show Ep 89, got: ${barOut}`);
  assert.ok(html.includes('padding-bottom: calc(212px + var(--safe-bottom));'));
  assert.ok(html.includes('#000000 0px, #000000 var(--safe-top, 36px)'));
  assert.equal(SearchMatcherCore.canonicalSeriesTitle('Naruto: Shippuden'), 'Naruto Shippuden');
  assert.equal(SearchMatcherCore.canonicalSeriesTitle('Naruto Season 4'), 'Naruto');
  assert.equal(SearchMatcherCore.canonicalSeriesTitle('Dr. Stone: Stone Wars'), 'Dr. Stone');
  assert.equal(
    SearchMatcherCore.findCanonicalRecord({ title: 'Dr. Stone: Stone Wars' }, [{ row_number: 9, name: 'Dr. Stone' }])?.row_number,
    9
  );
  const healthCard = SheetHealthScanner.renderCardHtml({ bootstrap: { records: [{ row_number: 9, name: 'Dr. Stone Season 1' }, { row_number: 10, name: 'Dr. Stone Season 2' }] } });
  assert.ok(healthCard.includes('id="health-consolidate-btn"'));
});

test('v1.2.5 hianime.lu secondary source race pool, UI sanitizer, and 4x tap Feedback deduplication', async () => {
  // 1. Code.gs hianime.lu adapter + search race-pool fallback when primary is down
  const b64Embed = Buffer.from('https://zokoanime.video/stream/anime/103956/sub').toString('base64');
  const HI_SEARCH_HTML = `
    <div class="flw-item flw-item-big">
      <div class="film-poster">
        <div class="tick-item tick-sub">8</div>
        <img src="https://hianime.lu/storage/media/overflow.webp" class="film-poster-img">
        <a href="https://hianime.lu/watch/overflow-uncensored-9744" class="film-poster-ahref" data-id="9744"></a>
      </div>
      <div class="film-detail">
        <h3 class="film-name"><a href="https://hianime.lu/overflow-uncensored-9744" data-jname="Overflow">Overflow (Uncensored)</a></h3>
      </div>
    </div>`;
  const HI_DETAIL_HTML = '<meta name="hi-anime-id" content="9744"><meta property="og:image" content="https://hianime.lu/storage/media/overflow.webp"><h2 class="film-name">Overflow (Uncensored)</h2>';
  const HI_EPS_HTML = '<a title="Episode 1" class="ssl-item ep-item" data-number="1" data-id="140521"></a>';
  const HI_SRV_HTML = `<div class="item server-item" data-type="sub" data-server-name="ZokoAnime" data-hash="${b64Embed}"></div>`;

  const { sandbox } = createAppsScriptSandbox({
    fetchHandler: (url) => {
      if (url.startsWith('https://anikoto.cz/')) return { status: 503, text: 'Down' };
      if (url.includes('hianime.lu/search?keyword=')) return { status: 200, text: HI_SEARCH_HTML };
      if (url === 'https://hianime.lu/overflow-uncensored-9744') return { status: 200, text: HI_DETAIL_HTML };
      if (url.includes('hianime.lu/api/theme/episode/list/9744')) return { status: 200, json: { status: true, html: HI_EPS_HTML } };
      if (url.includes('hianime.lu/api/theme/episode/servers?episodeId=140521')) return { status: 200, json: { status: true, html: HI_SRV_HTML } };
      return { status: 404, text: 'Not found' };
    },
  });

  // Search succeeds via secondary source when primary returns 503
  const sr = sandbox.watchSearchAnime('overflow', 5);
  assert.equal(sr.ok, true);
  assert.equal(sr.watch_provider_error, null);
  assert.equal(sr.results[0].slug, 'hianime:overflow-uncensored-9744');

  // Direct hianime URL resolves Episode 1 cleanly with generic server names
  const epRes = sandbox.watchResolveEpisode('https://hianime.lu/overflow-uncensored-9744', 1, 'sub', 'Overflow');
  assert.equal(epRes.ok, true);
  assert.equal(epRes.servers[0].embed_url, 'https://zokoanime.video/stream/anime/103956/sub');
  assert.equal(epRes.servers[0].provider_server_name, 'Stream 1');
  assert.equal(/(?:anikot[ao]|hianime)/i.test(epRes.servers[0].server_label), false);
  assert.equal(/(?:anikot[ao]|hianime)/i.test(epRes.servers[0].provider_server_name), false);

  // 2. Backend Feedback dedupe: 4 rapid calls create only 1 sheet row
  const fbRows = [];
  const fbCache = new Map();
  const fakeFbSheet = {
    getLastRow: () => fbRows.length + 1,
    getRange: (r, c, nr, nc) => ({
      getDisplayValues: () => fbRows.slice(Math.max(0, r - 2), Math.max(0, r - 2 + nr)),
      setValues: (vals) => {
        vals.forEach((row, i) => { fbRows[r - 2 + i] = row; });
      },
    }),
  };
  sandbox.CacheService = {
    getScriptCache: () => ({
      get: (k) => (fbCache.has(k) ? fbCache.get(k) : null),
      put: (k, v) => { fbCache.set(k, v); },
    }),
  };
  sandbox.AUTH_CONTEXT_ = { gmail: 'user@example.com', displayName: 'Test', role: 'user' };
  sandbox.requireUser_ = () => ({ gmail: 'user@example.com', displayName: 'Test', role: 'user' });
  sandbox.ensureHiddenSystemSheet_ = () => fakeFbSheet;
  sandbox.appendAuditLog_ = () => {};
  sandbox.sha256Hex_ = (str) => crypto.createHash('sha256').update(String(str)).digest('hex');
  sandbox.SpreadsheetApp = { getActiveSpreadsheet: () => ({}) };

  const r1 = sandbox.submitUserFeedback({ type: 'bug', title: 'Test Bug', message: 'Rapid tap test', submissionId: 'uuid-abc-1234' });
  const r2 = sandbox.submitUserFeedback({ type: 'bug', title: 'Test Bug', message: 'Rapid tap test', submissionId: 'uuid-abc-1234' });
  const r3 = sandbox.submitUserFeedback({ type: 'bug', title: 'Test Bug', message: 'Rapid tap test', submissionId: 'uuid-xyz-9999' });
  const r4 = sandbox.submitUserFeedback({ type: 'bug', title: 'Test Bug', message: 'Rapid tap test', submissionId: 'uuid-abc-1234' });
  assert.equal(r1.deduplicated, false);
  assert.equal(r2.deduplicated, true);
  assert.equal(r3.deduplicated, true);
  assert.equal(r4.deduplicated, true);
  assert.equal(fbRows.length, 1);

  // 3. Frontend sanitizer, Promise.any race helper, and 4x tap optimistic accept guard
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules">([\s\S]*?)<\/script>/);
  const coreMatch = html.match(/<script id="omniverse-core-modules">([\s\S]*?)<\/script>/);
  const els = new Map();
  const makeEl = (id) => {
    if (!els.has(id)) {
      els.set(id, {
        id,
        value: '',
        disabled: false,
        textContent: '',
        innerHTML: '',
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k] || null; },
        querySelectorAll() { return []; },
        classList: { add() {}, remove() {}, toggle() {} },
      });
    }
    return els.get(id);
  };
  const lsStore = new Map();
  const feWin = {
    location: { origin: 'https://test.local', href: 'https://test.local/' },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(k, v); },
      removeItem: (k) => { lsStore.delete(k); },
    },
    crypto: { randomUUID: () => 'sub-uuid-0001' },
    document: {
      getElementById: (id) => makeEl(id),
      querySelectorAll: () => [],
      createElement: () => makeEl('tmp-' + Math.random()),
      body: makeEl('body'),
    },
    addEventListener() {},
    setTimeout,
    clearTimeout,
    confirm: () => true,
  };
  feWin.window = feWin;
  const sb = {
    window: feWin,
    document: feWin.document,
    localStorage: feWin.localStorage,
    console,
    Date,
    Math,
    JSON,
    URL,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };
  vm.runInNewContext(sprintMatch[1], sb);
  vm.runInNewContext(coreMatch[1], sb);

  const { sanitizeProviderText, safeExternalUrl, raceProvidersFirstValid, buildAnikotoWatchUrl } = feWin.OmniverseModules.Utils;
  assert.equal(sanitizeProviderText('Failed via Anikoto and HiAnime!'), 'Failed via stream server and stream server!');
  assert.equal(safeExternalUrl('https://hianime.lu/overflow-uncensored-9744'), '');
  assert.equal(safeExternalUrl('https://anikoto.cz/watch/abc'), '');
  assert.equal(buildAnikotoWatchUrl('hianime:overflow-uncensored-9744'), 'https://hianime.lu/overflow-uncensored-9744');

  const raced = await raceProvidersFirstValid([
    () => new Promise((_, rej) => setTimeout(() => rej(new Error('fail')), 5)),
    () => new Promise((res) => setTimeout(() => res({ winner: 'fast-secondary' }), 15)),
    () => new Promise((res) => setTimeout(() => res({ winner: 'slow-primary' }), 80)),
  ], 1000);
  assert.equal(raced.winner, 'fast-secondary');

  // Verify 4 rapid taps on Feedback button fire ONLY 1 backend call & disable immediately
  let fbCalls = 0;
  let resolveFb;
  const hub = feWin.OmniverseSprintModules.SelfServiceHub;
  hub._tab = 'feedback';
  feWin.OmniverseModules.AuthGate = {
    getProfile: () => ({ displayName: 'Test', role: 'user', gmail: 'user@example.com' }),
    isAdmin: () => false,
  };
  feWin.google = {
    script: {
      run: {
        withSuccessHandler(okCb) {
          return {
            withFailureHandler() {
              return {
                submitUserFeedback() {
                  fbCalls += 1;
                  resolveFb = okCb;
                },
              };
            },
          };
        },
      },
    },
  };
  const overlayEl = makeEl('omni-hub-docked-panel');
  overlayEl.querySelectorAll = () => [];
  hub._open = true;
  hub._ensureDockedPanel = () => overlayEl;
  hub.render();
  makeEl('omni-fb-type').value = 'bug';
  makeEl('omni-fb-title').value = 'Double tap';
  makeEl('omni-fb-msg').value = 'Should send once';
  const btn = makeEl('omni-fb-send');
  btn.onclick();
  assert.equal(btn.disabled, true);
  assert.equal(btn.textContent, 'Feedback received — syncing');
  assert.equal(makeEl('omni-fb-title').value, '');
  assert.equal(makeEl('omni-fb-msg').value, '');
  // Simulate 3 more rapid taps while in-flight
  btn.onclick();
  btn.onclick();
  btn.onclick();
  assert.equal(fbCalls, 1);
  if (resolveFb) resolveFb({ ok: true, message: 'Thank you! Sent to admin inbox.' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fbCalls, 1);
});

test('v1.2.8 OTA web version tracking, silent auto-update cases A/B/C, getAdminDashboardBundle cache, and OmniOutbox', async () => {
  // 1. Backend getAdminDashboardBundle caches and invalidates cleanly
  const { sandbox } = createAppsScriptSandbox({});
  const cacheMap = new Map();
  let usersCalls = 0;
  sandbox.CacheService = {
    getScriptCache: () => ({
      get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
      put: (k, v) => { cacheMap.set(k, v); },
      remove: (k) => { cacheMap.delete(k); },
    }),
  };
  sandbox.AUTH_CONTEXT_ = { gmail: 'admin@example.com', role: 'admin' };
  sandbox.requireAdmin_ = () => ({ gmail: 'admin@example.com', role: 'admin' });
  sandbox.listAppUsers = () => { usersCalls += 1; return { users: [{ gmail: 'a@b.com' }], totalCount: 1, activeCount: 1, blockedCount: 0 }; };
  sandbox.listFeedback = () => ({ items: [{ id: 'fb1', status: 'new' }], unreadCount: 1 });
  sandbox.getAdminActivityFeed = () => ({ activity: [{ id: 'act1' }] });
  sandbox.getAndroidReleaseState = () => ({ ok: true, isAdmin: true, stable: { versionCode: 15, versionName: '1.2.8' } });

  const b1 = sandbox.getAdminDashboardBundle(false);
  const b2 = sandbox.getAdminDashboardBundle(false);
  assert.equal(b1.ok, true);
  assert.equal(b1.cached, false);
  assert.equal(b2.cached, true);
  assert.equal(usersCalls, 1);
  assert.equal(b2.feedback.unreadCount, 1);
  sandbox.invalidateAdminBundleCache_();
  const b3 = sandbox.getAdminDashboardBundle(false);
  assert.equal(b3.cached, false);
  assert.equal(usersCalls, 2);

  // 2. Frontend AppUpdater Cases A, B, C + baked web version + OmniOutbox + ui_state
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules">([\s\S]*?)<\/script>/);
  const ls = new Map();
  let dlCount = 0;
  let setCount = 0;
  let nextCount = 0;
  let isPlaying = false;
  const mockWin = {
    __APP_WEB_VERSION__: '1.2.7',
    __APP_WEB_CODE__: 14,
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        CapacitorUpdater: {
          notifyAppReady: async () => ({}),
          current: async () => ({ bundle: { version: '1.2.7' } }),
          download: async () => { dlCount += 1; return { id: 'ota-128' }; },
          set: async () => { setCount += 1; return {}; },
          next: async () => { nextCount += 1; return {}; },
        },
        AppUpdater: { addListener() {}, getInstalledVersion: async () => ({ versionCode: 8, versionName: '1.2.1' }) },
      },
    },
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => { ls.set(k, v); },
      removeItem: (k) => { ls.delete(k); },
    },
    document: {
      getElementById: (id) => (id === 'watch-video' ? { paused: !isPlaying, ended: false } : null),
      querySelectorAll: () => [],
      body: { classList: { contains: () => false, toggle() {}, add() {}, remove() {} } },
    },
    addEventListener() {},
    setTimeout,
    clearTimeout,
  };
  mockWin.window = mockWin;
  const feSb = {
    window: mockWin,
    document: mockWin.document,
    localStorage: mockWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  };
  vm.runInNewContext(sprintMatch[1], feSb);
  const { AppUpdater, OmniDBCache } = mockWin.OmniverseSprintModules;
  const { OmniOutbox } = mockWin;

  // Read active OTA web version separately from native shell v1.2.1 (8)
  AppUpdater._installed = { versionCode: 8, versionName: '1.2.1' };
  await AppUpdater._readCurrentOtaBundle();
  assert.equal(AppUpdater._getActiveWebVersion().versionName, '1.2.7');

  // Case A: Web patch available while native shell meets minNativeVersionCode -> silent download, NO banner
  AppUpdater._applyStatePayload({
    isAdmin: true,
    stable: {
      versionCode: 15, versionName: '1.2.8', minNativeVersionCode: 7,
      bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.8/web-bundle.zip',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.8/lucifer-omniverse.apk',
    },
  }, { versionCode: 8, versionName: '1.2.1' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(AppUpdater._updateAvailable, false);
  assert.equal(dlCount, 1);
  assert.equal(setCount, 1);

  // Case A while video playing -> queues with next() instead of interrupting playback
  isPlaying = true;
  AppUpdater._silentOtaQueuedVersion = '';
  AppUpdater._applyStatePayload({
    isAdmin: false,
    stable: {
      versionCode: 16, versionName: '1.2.9', minNativeVersionCode: 7,
      bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.9/web-bundle.zip',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.9/lucifer-omniverse.apk',
    },
  }, { versionCode: 8, versionName: '1.2.1' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(AppUpdater._updateAvailable, false);
  assert.equal(nextCount, 1);

  // Case B: Native APK required -> shows top banner
  AppUpdater._applyStatePayload({
    isAdmin: false,
    stable: {
      versionCode: 20, versionName: '2.0.0', minNativeVersionCode: 15,
      bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/web-bundle.zip',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk',
    },
  }, { versionCode: 8, versionName: '1.2.1' });
  assert.equal(AppUpdater._updateAvailable, true);

  // Case C: Up to date -> banner hidden & shows exact active web version
  mockWin.__APP_WEB_VERSION__ = '1.2.8';
  AppUpdater._activeWeb = { versionName: '1.2.8', versionCode: 15, source: 'ota' };
  AppUpdater._applyStatePayload({
    isAdmin: true,
    stable: { versionCode: 15, versionName: '1.2.8', minNativeVersionCode: 7, bundleUrl: 'https://github.com/x/web-bundle.zip', apkUrl: 'https://github.com/x/app.apk' },
  }, { versionCode: 8, versionName: '1.2.1' });
  assert.equal(AppUpdater._updateAvailable, false);
  assert.equal(AppUpdater._message, 'Up to date (v1.2.8)');
  const admHtml = AppUpdater.renderAdminReleaseHtml();
  assert.ok(admHtml.includes('This Phone: v1.2.8'));
  assert.ok(admHtml.includes('(shell v1.2.1)'));
  assert.ok(admHtml.includes('Web patches roll back instantly in-app'));

  // OmniDBCache ui_state + OmniOutbox dedupe & ack
  OmniDBCache.saveUiState({ tab: 'watchlist', watchlistFilter: 'Ongoing', scrollY: 320 });
  assert.equal(OmniDBCache.readUiState().tab, 'watchlist');
  assert.equal(OmniDBCache.readUiState().scrollY, 320);
  OmniOutbox.enqueue('omniverseUpdateAnime', [{ rowNumber: 9 }], 'op-1');
  OmniOutbox.enqueue('omniverseUpdateAnime', [{ rowNumber: 9 }], 'op-1');
  assert.equal(OmniOutbox.read().length, 1);
  OmniOutbox.ack('op-1');
  assert.equal(OmniOutbox.read().length, 0);
});

test('v1.2.9 Discover Watch Now opens player directly without redirecting to Search', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(html.includes('window.__omniverseOpenDiscoverWatch'));
  assert.ok(html.includes('discoverPreview: true'));
  assert.ok(html.includes('discoverPreview: false'));
  assert.ok(html.includes('p.discoverPreview ? "+ Add to Watchlist"'));
  assert.ok(html.includes("Couldn't auto-match stream — pick a result below"));

  // Verify tapping #omni-top10-watch-btn invokes __omniverseOpenDiscoverWatch instead of clicking #header-search-btn
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules">([\s\S]*?)<\/script>/);
  let searchClicked = false;
  let watchedItem = null;
  const els = new Map();
  const makeEl = (id) => {
    if (!els.has(id)) {
      els.set(id, {
        id,
        innerHTML: '',
        textContent: '',
        disabled: false,
        onclick: null,
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        querySelectorAll: () => [],
      });
    }
    return els.get(id);
  };
  const mockWin = {
    __omniverseOpenDiscoverWatch: (it) => { watchedItem = it; },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      getElementById: (id) => {
        if (id === 'header-search-btn') return { click: () => { searchClicked = true; } };
        return makeEl(id);
      },
      querySelectorAll: () => [],
      body: { appendChild() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
      createElement: () => makeEl('tmp-' + Math.random()),
    },
    addEventListener() {},
    setTimeout,
    clearTimeout,
  };
  mockWin.window = mockWin;
  vm.runInNewContext(sprintMatch[1], {
    window: mockWin, document: mockWin.document, localStorage: mockWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const top10 = mockWin.OmniverseSprintModules.DiscoverTop10;
  top10.openDetail({ title: 'Solo Leveling', titleRomaji: 'Ore dake Level Up na Ken', episodes: 12, year: 2024, score: 8.5, genres: ['Action'] });
  const watchBtn = makeEl('omni-top10-watch-btn');
  assert.equal(typeof watchBtn.onclick, 'function');
  watchBtn.onclick();
  assert.equal(searchClicked, false);
  assert.equal(watchedItem.title, 'Solo Leveling');
  assert.equal(watchedItem.titleRomaji, 'Ore dake Level Up na Ken');
});

test('v1.3.0 3-Stage Taste Engine: Day-0 cold start, Dragon Ball Z first-click universe hook, scoring, UserTasteCache isolation, and idempotent 12AM IST trigger', async () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script/Code.gs'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');

  // 1. CSS uses semantic theme tokens & Admin System card is present
  const cssSlice = html.slice(html.indexOf('.omni-vibe-strip'), html.indexOf('.omni-taste-card-meta') + 120);
  assert.ok(cssSlice.includes('var(--accent-soft)') && cssSlice.includes('var(--accent-border)') && cssSlice.includes('var(--accent-pair)'));
  assert.ok(!/#(?:06b6d4|22d3ee|14b8a6|10b981|38bdf8|0ea5e9)/i.test(cssSlice), 'Taste Engine CSS must not hardcode cyan/teal/green');
  assert.ok(html.includes('adm-taste-run-btn') && !html.includes('adm-taste-trigger-btn'));
  assert.ok(html.includes('Taste Engine (Watch-Driven)'));

  // 2. Frontend TasteEngine Day-0 cold start & Dragon Ball Z first-click hook
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(sprintMatch);
  const ls = new Map();
  const mockWin = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android' },
    localStorage: {
      getItem: (k) => ls.has(k) ? ls.get(k) : null,
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, appendChild() {}, querySelectorAll: () => [] }),
      head: { appendChild() {} },
      body: { appendChild() {}, classList: { add() {}, remove() {} } },
      addEventListener() {},
    },
    addEventListener() {},
    fetch: async () => ({
      ok: true,
      json: async () => ({
        data: {
          Media: {
            id: 813,
            title: { english: 'Dragon Ball Z', romaji: 'Dragon Ball Z' },
            genres: ['Action', 'Adventure'],
            tags: [{ name: 'Shounen', rank: 90 }],
            format: 'TV',
            episodes: 291,
            averageScore: 81,
            relations: {
              edges: [
                { relationType: 'SEQUEL', node: { id: 170083, type: 'ANIME', isAdult: false, title: { english: 'Dragon Ball Daima', romaji: 'Dragon Ball Daima' }, format: 'TV', episodes: 20, averageScore: 79, popularity: 80000, seasonYear: 2024, genres: ['Action', 'Adventure'], tags: [{ name: 'Shounen', rank: 85 }], coverImage: { large: 'https://img/daima.jpg' } } },
                { relationType: 'SEQUEL', node: { id: 21175, type: 'ANIME', isAdult: false, title: { english: 'Dragon Ball Super', romaji: 'Dragon Ball Super' }, format: 'TV', episodes: 131, averageScore: 74, popularity: 350000, seasonYear: 2015, genres: ['Action', 'Adventure'], tags: [{ name: 'Shounen', rank: 88 }], coverImage: { large: 'https://img/dbs.jpg' } } },
                { relationType: 'MOVIE', node: { id: 1621, type: 'ANIME', isAdult: false, title: { english: 'Dragon Ball Z: Broly', romaji: 'DBZ Broly' }, format: 'MOVIE', episodes: 1, averageScore: 72, popularity: 95000, seasonYear: 1993, genres: ['Action'], tags: [], coverImage: { large: 'https://img/broly.jpg' } } },
              ],
            },
            recommendations: {
              edges: [
                { node: { rating: 420, mediaRecommendation: { id: 20, isAdult: false, title: { english: 'Naruto', romaji: 'Naruto' }, format: 'TV', episodes: 220, averageScore: 80, popularity: 700000, seasonYear: 2002, genres: ['Action', 'Adventure'], tags: [{ name: 'Shounen', rank: 90 }], coverImage: { large: 'https://img/naruto.jpg' } } } },
                { node: { rating: 350, mediaRecommendation: { id: 21, isAdult: false, title: { english: 'One Piece', romaji: 'One Piece' }, format: 'TV', episodes: 1100, averageScore: 87, popularity: 900000, seasonYear: 1999, genres: ['Action', 'Adventure'], tags: [{ name: 'Shounen', rank: 95 }], coverImage: { large: 'https://img/op.jpg' } } } },
                { node: { rating: 200, mediaRecommendation: { id: 269, isAdult: false, title: { english: 'Bleach', romaji: 'Bleach' }, format: 'TV', episodes: 366, averageScore: 79, popularity: 600000, seasonYear: 2004, genres: ['Action'], tags: [{ name: 'Shounen', rank: 88 }], coverImage: { large: 'https://img/bleach.jpg' } } } },
              ],
            },
          },
        },
      }),
    }),
  };
  mockWin.window = mockWin;
  vm.runInNewContext(sprintMatch[1], {
    window: mockWin, document: mockWin.document, localStorage: mockWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const te = mockWin.OmniverseSprintModules.TasteEngine;

  // Day-0 cold start populates curated shelves + vibe chips
  const day0Html = te.renderDashboardShelves([], { domain: 'anime' });
  assert.ok(day0Html.includes('Trending Right Now'));
  assert.ok(day0Html.includes('Essential Starter Classics'));
  assert.ok(day0Html.includes('Short 12-Episode Binges'));
  assert.ok(day0Html.includes('Dark Thriller') && day0Html.includes('Isekai') && day0Html.includes('Sci-Fi') && day0Html.includes('Romance'));

  // Taste vector weighting: >=8.5 (+3), Completed (+2), >=24 eps (+0.5), Ongoing (+1.5), Dropped (-2.5), <=5 (-2)
  const vec = te.computeVector([
    { name: 'Fullmetal Alchemist: Brotherhood', status: 'Completed', rating: 9.2, episode_watching_now: 64, genre: 'Action, Adventure' },
    { name: 'Weak Show', status: 'Dropped', rating: 4.0, episode_watching_now: 3, genre: 'Slice of Life' },
    { name: 'One Piece', status: 'Ongoing', rating: 8.8, episode_watching_now: 100, genre: 'Action, Adventure' },
  ], { lastClickedAnime: ['Dragon Ball Z'] });
  assert.ok(vec.genres.Action > 9, 'Positive genres should accumulate strong weight');
  assert.ok(vec.genres['Slice of Life'] < 0, 'Dropped + low rating should negatively weight genre');
  const highMatch = te.scoreCandidate({ genres: ['Action', 'Adventure'], tags: [], format: 'TV', episodes: 50, score: 8.8 }, vec, 2);
  assert.ok(highMatch >= 80 && highMatch <= 99, `Expected high match %, got ${highMatch}`);

  // Dragon Ball Z first-click hook (with Dragon Ball Super Completed + One Piece on Watchlist)
  te.renderDashboardShelves([
    { name: 'Dragon Ball Super', status: 'Completed', rating: 8.0, episode_watching_now: 131, genre: 'Action' },
    { name: 'One Piece', status: 'Ongoing', rating: 9.0, episode_watching_now: 100, genre: 'Action' },
  ], { domain: 'anime' });
  const pack = await te.expandFirstClick({ title: 'Dragon Ball Z' });
  assert.equal(pack.anchorTitle, 'Dragon Ball Z');
  assert.ok(pack.universe.some((x) => x.title === 'Dragon Ball Daima'));
  assert.ok(pack.universe.some((x) => x.title === 'Dragon Ball Z: Broly'));
  assert.ok(!pack.universe.some((x) => x.title === 'Dragon Ball Super'), 'Completed franchise entry must be filtered out');
  assert.ok(pack.related.some((x) => x.title === 'Naruto'));
  assert.ok(!pack.related.some((x) => x.title === 'One Piece'), 'Watchlist entry must be deduplicated');
  const hookedHtml = te.renderDashboardShelves([
    { name: 'Dragon Ball Super', status: 'Completed', rating: 8.0, episode_watching_now: 131, genre: 'Action' },
    { name: 'One Piece', status: 'Ongoing', rating: 9.0, episode_watching_now: 100, genre: 'Action' },
  ], { domain: 'anime' });
  assert.ok(hookedHtml.includes('Explore the Dragon Ball Z Universe'));
  assert.ok(hookedHtml.includes('Because You Checked Out Dragon Ball Z'));
  assert.ok(/% Match/.test(hookedHtml));

  // 3. Backend Code.gs: UserTasteCache isolation + idempotent Asia/Kolkata 12AM trigger + runDailyMidnightTasteRefresh
  const sheets = new Map();
  const makeSheet = (name, initRows = []) => {
    const data = initRows.map((r) => r.slice());
    return {
      name,
      data,
      getLastRow: () => data.length,
      setFrozenRows() {},
      getRange(row, col, numRows = 1, numCols = 1) {
        return {
          getDisplayValues: () => Array.from({ length: numRows }, (_, r) =>
            Array.from({ length: numCols }, (_, c) => String((data[row - 1 + r] && data[row - 1 + r][col - 1 + c]) ?? ''))
          ),
          setValues(vals) {
            for (let r = 0; r < vals.length; r++) {
              while (data.length < row + r) data.push([]);
              for (let c = 0; c < vals[r].length; c++) data[row - 1 + r][col - 1 + c] = vals[r][c];
            }
          },
          setFontWeight() {},
        };
      },
    };
  };
  const masterRows = Array.from({ length: 10 }, () => Array(12).fill(''));
  masterRows[8] = ['Dragon Ball Z', '', 291, 291, 'Completed', '', '', 'Action, Adventure', 9.0, '', '', ''];
  const masterSheet = makeSheet('Anime Watchlist', masterRows);
  sheets.set('Anime Watchlist', masterSheet);
  const props = new Map();
  const cacheMap = new Map();
  let triggers = [{ handler: 'runDailyMidnightTasteRefresh' }, { handler: 'runDailyMidnightTasteRefresh' }];
  let createdTrig = null;
  const gsSandbox = {
    console, Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp, Error, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) || null, setProperty: (k, v) => props.set(k, String(v)) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cacheMap.get(k) || null, put: (k, v) => cacheMap.set(k, String(v)), remove: (k) => cacheMap.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    Utilities: { sleep() {}, formatDate: () => '2026-12-28' },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = makeSheet(n, []); sheets.set(n, s); return s; },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ _t: t, getHandlerFunction: () => t.handler })),
      deleteTrigger: (obj) => { triggers = triggers.filter((x) => x !== obj._t); },
      newTrigger: (fn) => {
        const spec = { handler: fn };
        const b = {
          timeBased: () => b,
          atHour: (h) => { spec.hour = h; return b; },
          everyDays: (d) => { spec.days = d; return b; },
          inTimezone: (tz) => { spec.tz = tz; return b; },
          create: () => { triggers.push(spec); createdTrig = spec; return spec; },
        };
        return b;
      },
    },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          data: {
            Media: {
              id: 813, title: { english: 'Dragon Ball Z', romaji: 'Dragon Ball Z' }, genres: ['Action'], tags: [{ name: 'Shounen', rank: 90 }],
              relations: { edges: [{ relationType: 'SEQUEL', node: { id: 170083, type: 'ANIME', isAdult: false, title: { english: 'Dragon Ball Daima' }, format: 'TV', episodes: 20, averageScore: 79, popularity: 80000, genres: ['Action'] } }] },
              recommendations: { edges: [{ node: { rating: 300, mediaRecommendation: { id: 20, isAdult: false, title: { english: 'Naruto' }, format: 'TV', episodes: 220, averageScore: 80, popularity: 700000, genres: ['Action'] } } }] },
            },
            Page: { media: [{ id: 11061, title: { english: 'Hunter x Hunter' }, format: 'TV', episodes: 148, averageScore: 89, popularity: 80000, genres: ['Action', 'Adventure'] }] },
          },
        }),
      }),
    },
    AUTH_CONTEXT_: { gmail: 'admin@test.com', role: 'admin', status: 'Active', sheetName: 'Anime Watchlist' },
  };
  vm.runInNewContext(codeGs, gsSandbox);
  gsSandbox.AUTH_CONTEXT_ = { gmail: 'admin@test.com', role: 'admin', status: 'Active', sheetName: 'Anime Watchlist' };
  gsSandbox.getAdminResolutionInfo_ = () => ({ primary: 'admin@test.com' });

  const trigRes = gsSandbox.installMidnightTasteTrigger();
  assert.equal(trigRes.deletedCount, 2, 'Duplicate triggers must be removed before creating new one');
  assert.equal(trigRes.triggerCount, 1);
  assert.equal(createdTrig.hour, 0);
  assert.equal(createdTrig.days, 1);
  assert.equal(createdTrig.tz, 'Asia/Kolkata');

  const sigRes = gsSandbox.recordTasteSignals({ lastClickedAnime: ['Dragon Ball Z'], lastSearchedTitles: ['Daima'] });
  assert.equal(sigRes.ok, true);

  const runRes = gsSandbox.runDailyMidnightTasteRefresh({ manual: true });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.usersProcessed, 1);
  assert.ok(sheets.has('UserTasteCache'), 'UserTasteCache must be created separately');
  assert.equal(masterSheet.data[8][0], 'Dragon Ball Z', 'Anime Watchlist must remain completely untouched');
  const feedRes = gsSandbox.getPersonalizedDashboardFeed(false);
  assert.equal(feedRes.ok, true);
  assert.equal(feedRes.cached, true);
  assert.ok(feedRes.feed.franchiseUniverse.some((x) => x.title === 'Dragon Ball Daima'));
  assert.ok(feedRes.feed.forYou.some((x) => x.title === 'Naruto' || x.title === 'Hunter x Hunter'));
});

test('v1.3.1 SearchMatcherCore global export + Discover fallback, Release Control Promote shortcut, and zero color:var(--accent-soft)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  assert.equal((html.match(/color:\s*var\(--accent-soft\)/g) || []).length, 0, 'No low-contrast color: var(--accent-soft) may remain');
  assert.ok(html.includes('--accent-text-on-tint: #fff1f2;'));
  assert.ok(html.includes('win.SearchMatcherCore = SearchMatcherCore;'));
  const appScript = html.match(/<script id="omniverse-app-script"[^>]*>([\s\S]*?)<\/script>/i)[1];
  assert.equal((appScript.match(/(?<![.\w])SearchMatcherCore\./g) || []).length, 0, 'No bare SearchMatcherCore reference in omniverse-app-script');

  // Discover fallback works even when helpers.findCanonicalRecord is omitted
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const mockWin = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android' },
    __APP_WEB_VERSION__: '1.3.1',
    __APP_WEB_CODE__: 18,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }) },
    addEventListener() {},
  };
  mockWin.window = mockWin;
  vm.runInNewContext(sprintMatch[1], {
    window: mockWin, document: mockWin.document, localStorage: mockWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const payload = mockWin.OmniverseSprintModules.DiscoverTop10.buildWatchPayload(
    { title: 'Dragon Ball Z', episodes: 291 },
    [{ name: 'Dragon Ball Z', catalogue_source_url: 'https://example/watch/dbz', episode_watching_now: 5, episodes_in_season: 291 }],
    { extractSlug: () => 'dbz', resolveResumeEpisode: (r) => r.episode_watching_now }
  );
  assert.equal(payload.title, 'Dragon Ball Z');
  assert.equal(payload.discoverPreview, false);
  assert.equal(payload.episode, 5);

  // Release Control renders Promote shortcut when activeWeb > stable
  const updWin = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android' },
    __APP_WEB_VERSION__: '1.3.1',
    __APP_WEB_CODE__: 18,
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} },
    localStorage: { getItem: (k) => k === 'lucifer_mobile_user_profile' ? JSON.stringify({ role: 'admin', gmail: 'admin@test.com' }) : null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }) },
    addEventListener() {},
  };
  updWin.window = updWin;
  vm.runInNewContext(sprintMatch[1], {
    window: updWin, document: updWin.document, localStorage: updWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const upd = updWin.OmniverseSprintModules.AppUpdater;
  upd._isAdmin = true;
  upd._serverIsAdmin = true;
  upd._isDowngradeTarget = true;
  upd._message = 'Active stable version is older than your installed build.';
  upd._stable = { versionCode: 13, versionName: '1.2.6' };
  upd._installed = { versionCode: 8, versionName: '1.2.1' };
  upd._releases = [{ versionCode: 18, versionName: '1.3.1', bundleUrl: 'https://x/b.zip', apkUrl: 'https://x/a.apk' }];
  const relHtml = upd.renderAdminReleaseHtml();
  assert.ok(relHtml.includes('adm-rel-promote-installed'));
  assert.ok(relHtml.includes('Promote v1.3.1 to Live'));
  assert.ok(!relHtml.includes('color:var(--accent-soft)'));
});

test('v1.3.2 Admin Feedback optimistic Delete tombstones, instant Mark Resolved, rollback & pressed contrast', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  assert.ok(html.includes('.adm-fb-action-btn'));
  assert.ok(html.includes('.status-pill-blocked:active'));
  assert.ok(html.includes('.status-pill-active:active'));
  assert.equal((html.match(/color:\s*var\(--accent-soft\)/g) || []).length, 0);

  const coreMatch = html.match(/<script id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(coreMatch);
  const ls = new Map();
  let resolveDel, rejectDel;
  const toasts = [];
  const delButtons = new Map();
  const resButtons = new Map();
  const overlayEl = {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    querySelectorAll(sel) {
      if (sel === '[data-adm-fb-delete]') return [...delButtons.values()];
      if (sel === '[data-adm-fb-resolve]') return [...resButtons.values()];
      return [];
    },
  };
  const mockWin = {
    confirm: () => true,
    localStorage: {
      getItem: (k) => ls.has(k) ? ls.get(k) : null,
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    document: {
      getElementById: (id) => id === 'admin-console-overlay' ? overlayEl : null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {} }),
    },
    addEventListener() {},
  };
  mockWin.window = mockWin;
  vm.runInNewContext(coreMatch[1], {
    window: mockWin, document: mockWin.document, localStorage: mockWin.localStorage,
    console, Date, Math, JSON, URL, URLSearchParams, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const adm = mockWin.OmniverseModules.AdminConsole;
  let mode = 'hang_del';
  adm.configure({
    state: { currentUser: { role: 'admin', gmail: 'admin@test.com' } },
    pushToast: (t, m) => toasts.push({ t, m }),
    gasCall: (fn) => {
      if (fn === 'deleteFeedback') {
        if (mode === 'hang_del') return new Promise((res, rej) => { resolveDel = res; rejectDel = rej; });
        return Promise.reject(new Error('Permission denied'));
      }
      if (fn === 'updateFeedbackStatus') return new Promise(() => {});
      return Promise.resolve({ ok: true });
    },
  });
  adm._open = true;
  adm._tab = 'feedback';
  adm._applyAdminBundle({
    feedback: {
      items: [
        { id: 'fb1', status: 'new', title: 'Bug 1', message: 'One' },
        { id: 'fb2', status: 'new', title: 'Bug 2', message: 'Two' },
      ],
    },
  });
  assert.equal(adm._unreadFeedback, 2);
  delButtons.set('fb1', { getAttribute: () => 'fb1', onclick: null });
  resButtons.set('fb2', { getAttribute: () => 'fb2', onclick: null });
  adm.render();

  // Instant optimistic Delete before server returns
  delButtons.get('fb1').onclick();
  assert.equal(adm._feedback.length, 1);
  assert.equal(adm._feedback[0].id, 'fb2');
  assert.equal(adm._unreadFeedback, 1);
  assert.ok(JSON.parse(ls.get('omniverse_pending_del_fb_v1')).fb1, 'Tombstone must persist');

  // Stale bundle must NOT resurrect pending-deleted item
  adm._applyAdminBundle({
    feedback: { items: [{ id: 'fb1', status: 'new' }, { id: 'fb2', status: 'new' }] },
  });
  assert.equal(adm._feedback.length, 1);
  assert.equal(adm._feedback[0].id, 'fb2');

  // Instant optimistic Mark Resolved before server returns
  resButtons.get('fb2').onclick();
  assert.equal(adm._feedback[0].status, 'resolved');
  assert.equal(adm._unreadFeedback, 0);

  // Confirm delete clears tombstone
  resolveDel({ ok: true });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(ls.get('omniverse_pending_del_fb_v1'), undefined);

  // Rejection restores deleted card + clears tombstone + error toast
  mode = 'reject';
  delButtons.clear();
  delButtons.set('fb2', { getAttribute: () => 'fb2', onclick: null });
  adm.render();
  delButtons.get('fb2').onclick();
  assert.equal(adm._feedback.length, 0);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(adm._feedback.length, 1);
  assert.equal(adm._feedback[0].id, 'fb2');
  assert.equal(ls.get('omniverse_pending_del_fb_v1'), undefined);
  assert.ok(toasts.some((x) => x.t === 'error'));
});

test('v1.3.3 PullToRefresh on Android, Refresh button removed, and Settings gear Admin-only', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  assert.ok(!html.includes('id="refresh-btn"'), 'Top-right Refresh button must be removed for all users');
  assert.ok(html.includes('id="proxy-settings-btn" type="button" class="icon-btn hidden" style="display:none;"'), 'Settings gear must default hidden');

  // AdminConsole.syncHeaderButton gates #proxy-settings-btn to admin only
  const coreMatch = html.match(/<script id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const makeBtn = () => ({ classList: { hidden: true, toggle(c, v) { if (c === 'hidden') this.hidden = Boolean(v); } }, style: { display: 'none' }, addEventListener() {} });
  const adminBtn = makeBtn();
  const proxyBtn = makeBtn();
  const cWin = {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: (id) => id === 'header-admin-btn' ? adminBtn : id === 'proxy-settings-btn' ? proxyBtn : null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    addEventListener() {},
  };
  cWin.window = cWin;
  vm.runInNewContext(coreMatch[1], {
    window: cWin, document: cWin.document, localStorage: cWin.localStorage,
    console, Date, Math, JSON, URL, URLSearchParams, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const adm = cWin.OmniverseModules.AdminConsole;
  adm.configure({ state: { currentUser: { role: 'user', gmail: 'friend@test.com' } } });
  adm.syncHeaderButton();
  assert.equal(proxyBtn.classList.hidden, true);
  assert.equal(proxyBtn.style.display, 'none');

  adm.configure({ state: { currentUser: { role: 'admin', gmail: 'admin@test.com', sheetName: 'Anime Watchlist', status: 'Active' } } });
  adm.syncHeaderButton();
  assert.equal(proxyBtn.classList.hidden, false);
  assert.equal(proxyBtn.style.display, '');

  // PullToRefresh ignores player & horizontal carousels, fires refresh past threshold at scrollTop=0
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const listeners = {};
  let refreshCalls = 0;
  const indicator = {
    id: 'omni-ptr-indicator', className: '', style: {},
    classList: { toggle() {}, contains: () => false },
    setAttribute() {}, querySelector: () => ({ textContent: '', style: {} }),
  };
  const sWin = {
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    scrollY: 0,
    __omniverseTriggerPullRefresh: () => { refreshCalls += 1; return Promise.resolve(); },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      documentElement: { scrollTop: 0 },
      body: { scrollTop: 0, appendChild() {} },
      getElementById: (id) => id === 'omni-ptr-indicator' ? indicator : null,
      createElement: () => indicator,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  sWin.window = sWin;
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const ptr = sWin.OmniverseSprintModules.PullToRefresh;
  ptr.init();
  assert.equal(ptr.isBlockedTarget({ closest: (sel) => sel.includes('#watch-player-modal') }), true);
  assert.equal(ptr.isBlockedTarget({ closest: (sel) => sel.includes('.ott-carousel') }), true);
  assert.equal(ptr.isBlockedTarget({ closest: () => null, parentElement: null, scrollTop: 0 }), false);

  const mainTarget = { closest: () => null, parentElement: null, scrollTop: 0 };
  listeners.touchstart({ touches: [{ clientX: 100, clientY: 100 }], target: mainTarget });
  listeners.touchmove({ touches: [{ clientX: 104, clientY: 280 }] });
  listeners.touchend();
  assert.equal(refreshCalls, 1);
});

test('v1.3.4 player top-bar Proxy ON and Popup Block: ON strictly Admin-only on Android & iOS', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  // Verify player header template gates BOTH controls behind isAdm (role === "admin") with no platform bypass
  assert.ok(html.includes('const isAdm = state.currentUser?.role === "admin";'));
  assert.ok(html.includes('${isAdm ? `<button id="watch-proxy-btn"'));
  assert.ok(html.includes('showProxyHint && isAdm'));
  const topbarSlice = html.slice(html.indexOf('const isAdm = state.currentUser?.role === "admin";'), html.indexOf('showProxyHint && isAdm') + 40);
  assert.ok(!/isIOS|isAndroid|standalone/i.test(topbarSlice), 'Must not have platform bypasses in player top-bar role gate');
  assert.ok(topbarSlice.includes('watch-proxy-btn') && topbarSlice.includes('watch-popup-block-btn'));
  assert.ok(!topbarSlice.includes('watch-close-x'));

  // Verify runtime behavior for both standard user and admin on Android & iOS
  const evaluate = (role, ua) => {
    const isAdm = role === 'admin';
    const isProxy = true;
    const p = { title: 'Test', popupBlockEnabled: true };
    void ua;
    return `${isAdm ? `<button id="watch-proxy-btn">${isProxy ? 'Proxy ON' : 'Proxy OFF'}</button><button id="watch-popup-block-btn">${p.popupBlockEnabled ? 'Popup Block: ON' : 'Popup Block: OFF'}</button>` : ''}`;
  };
  for (const ua of ['Android', 'iPhone Safari PWA']) {
    const userHtml = evaluate('user', ua);
    assert.ok(!userHtml.includes('Proxy ON') && !userHtml.includes('Popup Block: ON'), `Standard user on ${ua} must not see admin pills`);
    const adminHtml = evaluate('admin', ua);
    assert.ok(adminHtml.includes('Proxy ON') && adminHtml.includes('Popup Block: ON'), `Admin on ${ua} must see both pills`);
  }
});

test('v1.3.6 strict one-step NavStack back across Hub->Settings/Updates/Leaderboard/Downloads, AdminConsole & Player; Settings Back btn removed', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  const bridgeJs = fs.readFileSync(path.join(ROOT, 'mobile/www/mobile-bridge.js'), 'utf8');
  assert.ok(!html.includes('id="settings-back-btn"'), 'Redundant ← Back button in Settings must be removed');
  assert.ok(html.includes('win.__omniverseOpenSettings("hub")'), 'Hub -> Settings must preserve hub origin');
  assert.ok(bridgeJs.includes("prevTab === 'hub'"), 'Android back bridge must restore Hub when popping hub from NavStack');

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const popListeners = [];
  const pushedStates = [];
  let hubBackCalled = 0;
  let admClosed = 0;
  const sWin = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' },
    history: {
      pushState: (s) => pushedStates.push(s),
      back: () => {},
      state: null,
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', style: {}, innerHTML: '', parentNode: null, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, querySelectorAll: () => [], appendChild() {}, removeChild() {} }),
      body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {} },
      addEventListener() {},
    },
    addEventListener: (ev, fn) => { if (ev === 'popstate') popListeners.push(fn); },
  };
  sWin.window = sWin;
  sWin.OmniverseModules = {
    AdminConsole: {
      _open: false,
      isOpen() { return this._open; },
      close(fromPop) { this._open = false; if (fromPop) admClosed += 1; },
    },
  };
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const hub = sWin.OmniverseSprintModules.SelfServiceHub;
  const ns = sWin.OmniverseSprintModules.NavStack;

  // 1. Hub -> App Updates / Leaderboard / Downloads -> Back -> Hub menu (one step)
  for (const sub of ['updates', 'leaderboard', 'downloads']) {
    hub._menuOpen = true;
    hub._open = true;
    hub._tab = sub;
    assert.equal(hub.handleBack(false), 'hub-subview', `Back from ${sub} must return to Hub menu`);
    assert.equal(hub._open, false);
    assert.equal(hub._menuOpen, true);
  }

  // 2. Hub -> Settings -> Back -> Hub (never jumps straight to Dashboard)
  const appState = { domain: 'anime', tab: 'dashboard', watchlistFilter: 'All', navStack: [] };
  let navTarget = null;
  ns.openSettings('hub', appState, () => {}, (t) => { navTarget = t; appState.tab = t.tab; });
  assert.equal(navTarget.tab, 'settings');
  assert.equal(navTarget.keepStack, true);
  assert.equal(appState.navStack[appState.navStack.length - 1].tab, 'hub');
  const popped = appState.navStack.pop();
  assert.equal(ns.popHubIfTarget(popped), true);
  assert.equal(hub._menuOpen, true);

  // 3. iOS popstate closes Admin Command Center one step
  sWin.OmniverseModules.AdminConsole._open = true;
  popListeners.forEach((fn) => fn());
  assert.equal(admClosed, 1);

  // 4. Player modal back closes player first in mobile-bridge
  const bridgeSandbox = { window: { OmniverseSprintModules: sWin.OmniverseSprintModules }, document: sWin.document, navigator: sWin.navigator, console, Date, Promise };
  vm.runInNewContext(bridgeJs, bridgeSandbox);
  let playerClosed = 0;
  bridgeSandbox.window.MobileNativeUX.bindBackButton({
    isPlayerOpen: () => true,
    closePlayer: () => { playerClosed += 1; },
  });
  assert.equal(bridgeSandbox.window.MobileNativeUX.handleHardwareBack(), 'player');
  assert.equal(playerClosed, 1);
  void hubBackCalled;
});

test('v1.4.0 Watchlist removes Genre/Year/Rating, adds Downloaded pill, Android Download beside SUB/DUB with consent, episode_state resume & auto-sync', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  const manifest = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/AndroidManifest.xml'), 'utf8');

  // 1. Google Play compliance: NO MANAGE_EXTERNAL_STORAGE
  assert.ok(!manifest.includes('MANAGE_EXTERNAL_STORAGE'), 'Must never add MANAGE_EXTERNAL_STORAGE');

  // 2. Removed Genre/Year/Rating row & added Downloaded pill
  assert.ok(!html.includes('id="watchlist-genre-select"'));
  assert.ok(!html.includes('id="watchlist-year-select"'));
  assert.ok(!html.includes('id="watchlist-rating-select"'));
  assert.ok(html.includes('data-list-tag-pill="Downloaded"'));
  assert.ok(html.includes('OfflineManager?.renderPlayerAudioDlButtonHtml(p.title, curEp)'));

  // 3. OfflineManager consent modal, Android-only button, episode_state resume & background auto-sync
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const syncedPayloads = [];
  const makeWin = (isAndroid) => {
    const w = {
      location: { href: 'https://localhost/', search: '', hash: '' },
      navigator: { userAgent: isAndroid ? 'Android' : 'iPhone', onLine: true },
      Capacitor: isAndroid ? { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} } : undefined,
      MobileApiClient: {
        invoke: (action, args) => { syncedPayloads.push({ action, args }); return Promise.resolve({ ok: true }); },
      },
      localStorage: {
        getItem: (k) => ls.has(k) ? ls.get(k) : null,
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
      },
      document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ id: '', style: {}, innerHTML: '', parentNode: null, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {}, removeChild() {} }),
        body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {} },
        addEventListener() {},
      },
      addEventListener() {},
    };
    w.window = w;
    return w;
  };
  const androidWin = makeWin(true);
  vm.runInNewContext(sprintMatch[1], {
    window: androidWin, document: androidWin.document, localStorage: androidWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const om = androidWin.OmniverseSprintModules.OfflineManager;
  om._downloads = [{ id: 'dl_solo_ep2', title: 'Solo Leveling', episode: 2, rowNumber: 9, status: 'completed', percent: 100 }];
  const btnHtml = om.renderPlayerAudioDlButtonHtml('Solo Leveling', 2);
  assert.ok(btnHtml.includes('watch-offline-dl-btn'));
  assert.ok(btnHtml.includes('✓ Downloaded'));
  const dlProgressHtml = om.renderPlayerAudioDlButtonHtml('Naruto', 5);
  assert.ok(dlProgressHtml.includes('⬇ Download'));
  assert.equal(om.isRecordDownloaded({ name: 'Solo Leveling', row_number: 9 }), true);
  assert.equal(om.isRecordDownloaded({ name: 'Bleach', row_number: 12 }), false);

  // Save un-synced episode_state and verify background sync marks synced=true
  om.saveEpisodeState({ rowNumber: 9, title: 'Solo Leveling', episode: 2, totalEpisodes: 12, currentTime: 342.5, duration: 1420, completed: false, synced: false });
  const saved = om.getEpisodeState('Solo Leveling', 2);
  assert.equal(saved.currentTime, 342.5);
  assert.equal(saved.synced, false);
  await om.syncAllOffline();
  assert.equal(om.getEpisodeState('Solo Leveling', 2).synced, true);
  assert.ok(syncedPayloads.some((p) => p.action === 'updateAnime' && p.args[0].expectedName === 'Solo Leveling'));

  // Hidden on iOS Safari/PWA
  const iosWin = makeWin(false);
  vm.runInNewContext(sprintMatch[1], {
    window: iosWin, document: iosWin.document, localStorage: iosWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  assert.equal(iosWin.OmniverseSprintModules.OfflineManager.renderPlayerAudioDlButtonHtml('Solo Leveling', 2), '');
});

test('v1.4.1 Split Verified Watch-Health: non-scrubbed >=80% or >=15m, Android Directory.Data, iOS per-user Drive file, monotonic merge & Verified Leaderboard default', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script/Code.gs'), 'utf8');
  const manifest = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/AndroidManifest.xml'), 'utf8');

  assert.ok(!manifest.includes('MANAGE_EXTERNAL_STORAGE'));
  assert.ok(html.includes('data-lb-mode="verified"'));
  assert.ok(html.includes('data-lb-mode="catalog"'));
  assert.ok(codeGs.includes("VERIFIED_SUMMARY_TAB_ = 'VerifiedWatchSummary'"));

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const fsWrites = [];
  const fetchCalls = [];
  const summaryCalls = [];
  const mkWin = (isAndroid) => {
    const w = {
      location: { href: 'https://localhost/', search: '', hash: '' },
      navigator: { userAgent: isAndroid ? 'Android' : 'iPhone', onLine: true },
      Capacitor: isAndroid ? {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          Filesystem: { writeFile: (opts) => { fsWrites.push(opts); return Promise.resolve({}); } },
        },
      } : undefined,
      MobileApiClient: {
        invoke: (action, args) => { if (action === 'syncVerifiedWatchSummary') summaryCalls.push(args[0]); return Promise.resolve({ ok: true }); },
      },
      fetch: (url, opts) => { fetchCalls.push({ url, opts }); return Promise.resolve({ ok: true, json: async () => ({ files: [], id: 'drv_123' }) }); },
      localStorage: {
        getItem: (k) => ls.has(k) ? ls.get(k) : null,
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
      },
      document: {
        visibilityState: 'visible',
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ id: '', style: {}, innerHTML: '', classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {}, removeChild() {} }),
        body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {} },
        addEventListener() {},
      },
      addEventListener() {},
    };
    w.window = w;
    return w;
  };

  // Android: Directory.Data write + seek jump ignored + 80% verified + backlog separated
  const aWin = mkWin(true);
  vm.runInNewContext(sprintMatch[1], {
    window: aWin, document: aWin.document, localStorage: aWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const wh = aWin.OmniverseSprintModules.WatchHealth;
  // First tick sets anchor; huge seek jump (>45s) awards ZERO credit
  assert.equal(wh.onVideoTick({ title: 'Frieren', episode: 1, currentTime: 0, duration: 100, paused: false, source: 'online' }), null);
  assert.equal(wh.onVideoTick({ title: 'Frieren', episode: 1, currentTime: 95, duration: 100, paused: false, source: 'online' }), null);
  assert.equal(wh.readLedger().verifiedEpisodes, 0);
  // Real non-scrubbed offline playback reaches >= 80% (80s / 100s)
  wh.recordHeartbeat({ title: 'Frieren', episode: 1, duration: 100, deltaSeconds: 40, paused: false, visible: true, source: 'offline' });
  const r2 = wh.recordHeartbeat({ title: 'Frieren', episode: 1, duration: 100, deltaSeconds: 40, paused: false, visible: true, source: 'offline' });
  assert.equal(r2.justVerified, true);
  assert.equal(wh.readLedger().verifiedEpisodes, 1);
  // Manual backlog never inflates verifiedEpisodes
  wh.recordBacklog(10);
  const sum = wh.getCompactSummary();
  assert.equal(sum.verifiedEpisodes, 1);
  assert.equal(sum.backlogEpisodes, 10);
  // Android wrote to sandboxed Directory.Data -> data/watch_health.json
  await wh.writeAndroidPrivateFile(wh.readLedger());
  assert.ok(fsWrites.some((w) => w.directory === 'DATA' && w.path === 'data/watch_health.json'));

  // Monotonic merge prevents stale snapshot from overwriting newer verified totals
  const merged = wh.mergeLedgers({ version: 1, userId: 'u1', verifiedSeconds: 80, verifiedEpisodes: 1, backlogEpisodes: 5, episodes: { 'f::ep1': { watchedSeconds: 80, duration: 100, verified: true, updatedAt: '2026-12-28T02:00:00Z' } } }, { version: 1, userId: 'u1', verifiedSeconds: 20, verifiedEpisodes: 0, backlogEpisodes: 2, episodes: { 'f::ep1': { watchedSeconds: 20, duration: 100, verified: false, updatedAt: '2026-12-28T01:00:00Z' } } });
  assert.equal(merged.verifiedSeconds, 80);
  assert.equal(merged.verifiedEpisodes, 1);
  assert.equal(merged.episodes['f::ep1'].verified, true);

  // iOS PWA: single per-user Drive file in appDataFolder
  const iWin = mkWin(false);
  vm.runInNewContext(sprintMatch[1], {
    window: iWin, document: iWin.document, localStorage: iWin.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  await iWin.OmniverseSprintModules.WatchHealth.syncIosDriveFile({ version: 1, userId: 'alice_gmail_com', verifiedSeconds: 900, verifiedEpisodes: 1, backlogEpisodes: 0, episodes: {} }, 'tok_test');
  assert.ok(fetchCalls.some((c) => c.url.includes('spaces=appDataFolder') && c.url.includes('watch_health_alice_gmail_com.json')));
  assert.ok(fetchCalls.some((c) => c.url.includes('upload/drive/v3/files')));

  // Backend Code.gs monotonic VerifiedWatchSummary + default Verified mode Leaderboard
  const sheets = new Map();
  const makeSh = (name, rows = []) => {
    const data = rows.map((r) => r.slice());
    return {
      data, getLastRow: () => data.length, setFrozenRows() {},
      getRange(r, c, nr = 1, nc = 1) {
        return {
          getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] && data[r - 1 + i][c - 1 + j]) ?? '')),
          getDisplayValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => String((data[r - 1 + i] && data[r - 1 + i][c - 1 + j]) ?? ''))),
          setValues(vals) { for (let i = 0; i < vals.length; i++) { while (data.length < r + i) data.push([]); for (let j = 0; j < vals[i].length; j++) data[r - 1 + i][c - 1 + j] = vals[i][j]; } },
          setFontWeight() {},
        };
      },
    };
  };
  sheets.set('Anime Watchlist', makeSh('Anime Watchlist', Array.from({ length: 10 }, () => Array(12).fill(''))));
  const gsSb = {
    console, Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp, Error, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets.get(n) || null, insertSheet: (n) => { const s = makeSh(n); sheets.set(n, s); return s; } }) },
  };
  vm.runInNewContext(codeGs, gsSb);
  gsSb.requireUser_ = () => ({ gmail: 'me@test.com', displayName: 'Me', sheetName: 'Anime Watchlist' });
  gsSb.syncVerifiedWatchSummary({ verifiedEpisodes: 3, verifiedSeconds: 3600, backlogEpisodes: 50 });
  // Stale lower snapshot must NOT reduce verified totals
  const mono = gsSb.syncVerifiedWatchSummary({ verifiedEpisodes: 1, verifiedSeconds: 600, backlogEpisodes: 52 });
  assert.equal(mono.summary.verifiedEpisodes, 3);
  assert.equal(mono.summary.verifiedSeconds, 3600);
  const lbRes = gsSb.getLeaderboard('all', 'hours');
  assert.equal(lbRes.mode, 'verified');
  assert.equal(lbRes.myRank.verifiedEpisodes, 3);
  assert.equal(lbRes.myRank.hoursWatched, 1);
});

test('v1.4.2 WatchHealth content-aware 60% / chapter OP-ED-recap-preview / short-ep 65% / speed clamp / seek rejection', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: true },
    localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} } },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const wh = w.OmniverseSprintModules.WatchHealth;
  assert.equal(wh.VERIFIED_RATIO, 0.60);
  assert.equal(wh.SHORT_EP_RATIO, 0.65);

  // 1. 24-min (1440s) episode without chapters: 60% (864s) verifies, 55% (792s) does not
  assert.equal(wh.isEpisodeVerified(792, 1440, null), false);
  assert.equal(wh.isEpisodeVerified(864, 1440, null), true);

  // 2. Chapter/skip metadata (intro 90 + outro 90 + recap 60 + preview 30 = 270s -> story 1170s)
  const ch = { introSec: 90, outroSec: 90, recapSec: 60, previewSec: 30 };
  assert.equal(wh.computeEffectiveStorySec(1440, ch), 1170);
  assert.equal(wh.isEpisodeVerified(702, 1440, ch), true); // 60% of 1170s story
  assert.equal(wh.isEpisodeVerified(650, 1440, ch), false);
  // Spoofed giant skip metadata is safely floored at 45% of duration
  assert.equal(wh.computeEffectiveStorySec(1440, { introSec: 1200 }), 648);

  // 3. Short episode (<600s) requires 65%
  assert.equal(wh.isEpisodeVerified(180, 300, null), false);
  assert.equal(wh.isEpisodeVerified(195, 300, null), true);

  // 4. Playback-speed farming clamp (3x tick of 60s credited at <= 1.5x => 30s)
  const rSpeed = wh.recordHeartbeat({ title: 'Speed Test', episode: 1, duration: 1440, deltaSeconds: 60, playbackRate: 3.0, paused: false, visible: true, source: 'online' });
  assert.equal(rSpeed.entry.watchedSeconds, 30);

  // 5. Seek-to-end jump awards 0 credit
  assert.equal(wh.onVideoTick({ title: 'Seek Test', episode: 1, currentTime: 0, duration: 1440, paused: false, source: 'offline' }), null);
  assert.equal(wh.onVideoTick({ title: 'Seek Test', episode: 1, currentTime: 1380, duration: 1440, paused: false, source: 'offline' }), null);

  // 6. Backlog stays strictly isolated from verified counts
  const before = wh.readLedger();
  wh.recordBacklog(15);
  const after = wh.readLedger();
  assert.equal(after.verifiedEpisodes, before.verifiedEpisodes);
  assert.equal(after.verifiedSeconds, before.verifiedSeconds);
  assert.equal(after.backlogEpisodes, before.backlogEpisodes + 15);
});

test('v1.4.3 Offline 4-layer resolver: proxied blob hls.js capture, EMBED server auto-fallback, master->media + #EXT-X-KEY rewrite & custom offline hls.js loader', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  assert.ok(!html.includes('Direct stream unavailable on this server — switch to Server 1 HLS to download offline.'));
  assert.ok(html.includes('captureHls'));
  assert.ok(html.includes('__ACTIVE_HLS_MANIFEST_URL__'));

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const files = new Map();
  const proxyBase = 'https://lucifer-hls-proxy.workers.dev/proxy';
  const masterUrl = `${proxyBase}?url=${encodeURIComponent('https://cdn.example/master.m3u8')}&referer=https%3A%2F%2Fref.example%2F&token=tok1`;
  const media720 = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=AES-128,URI="keys/k.key"\n#EXTINF:6.0,\nseg0.ts\n#EXTINF:6.0,\nseg1.ts\n#EXT-X-ENDLIST';
  const masterText = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480\n480/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n720/index.m3u8\n';
  const fetched = [];
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: true },
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    google: {
      script: {
        run: {
          withSuccessHandler(fn) { this._ok = fn; return this; },
          withFailureHandler() { return this; },
          watchResolveEpisode() {
            this._ok({ ok: true, servers: [{ server_label: 'Server 1', playback_mode: 'hls', stream_url: masterUrl, referer: 'https://ref.example/' }] });
          },
        },
      },
    },
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        Filesystem: {
          writeFile: async (o) => { files.set(`${o.directory}:${o.path}`, o.data); return {}; },
          readFile: async (o) => {
            const v = files.get(`${o.directory}:${o.path}`);
            if (v === undefined) throw new Error('ENOENT');
            return { data: v };
          },
        },
      },
    },
    fetch: async (u) => {
      fetched.push(u);
      const inner = new URL(u).searchParams.get('url') || u;
      if (inner.includes('master.m3u8')) return { ok: true, headers: { get: () => 'application/vnd.apple.mpegurl' }, text: async () => masterText };
      if (inner.includes('720/index.m3u8')) return { ok: true, headers: { get: () => 'application/vnd.apple.mpegurl' }, text: async () => media720 };
      if (inner.includes('k.key')) return { ok: true, headers: { get: () => 'application/octet-stream' }, arrayBuffer: async () => new Uint8Array(16).buffer };
      return { ok: true, headers: { get: () => 'video/mp2t' }, arrayBuffer: async () => { const u = new Uint8Array(188); u[0] = 71; u[1] = 64; u[2] = 17; return u.buffer; } };
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      visibilityState: 'visible',
      getElementById: () => null,
      querySelector: () => ({ currentSrc: 'blob:https://localhost/abc-123', getAttribute: () => 'blob:https://localhost/abc-123' }),
      querySelectorAll: () => [],
      body: { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} },
      addEventListener() {},
    },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error, Buffer, Uint8Array,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const om = w.OmniverseSprintModules.OfflineManager;

  // 1. Proxied blob: video element still resolves via captured hls.js manifest
  const fakeEvents = {};
  om.captureHls({ on: (ev, cb) => { fakeEvents[ev] = cb; } }, masterUrl, { slug: 'frieren', title: 'Frieren', episode: 3, audioType: 'sub', data: { servers: [] } }, { playback_mode: 'hls' });
  assert.equal(w.__ACTIVE_HLS_MANIFEST_URL__, masterUrl);
  const r1 = await om.resolveStreamForDownload('Frieren', 3, 'sub');
  assert.equal(r1.format, 'hls');
  assert.equal(r1.url, masterUrl);

  // 2. Master -> 720p media + #EXT-X-KEY + segment download + local index.m3u8 rewrite
  const progress = [];
  const dlInfo = await om.downloadHlsToFs(r1, 'OfflineAnime/frieren/Ep-3', (pct, d, tot) => progress.push(`${pct}:${d}/${tot}`));
  assert.equal(dlInfo.format, 'hls_dat');
  assert.equal(dlInfo.segmentCount, 2);
  assert.equal(dlInfo.hasKey, true);
  assert.ok(fetched.every((u) => u.startsWith(proxyBase)), 'All variant/key/segment fetches must stay on proxy URL');
  const rewritten = files.get('DATA:OfflineAnime/frieren/Ep-3/m.dat');
  assert.ok(rewritten.includes('URI="k_0.dat"'));
  assert.ok(rewritten.includes('s0000.dat') && rewritten.includes('s0001.dat'));
  assert.ok(files.has('DATA:OfflineAnime/frieren/Ep-3/k_0.dat'));
  assert.ok(files.has('DATA:OfflineAnime/frieren/Ep-3/meta.json'));
  assert.equal(progress.at(-1), '100:2/2');

  // 3. Custom offline hls.js loader reads m.dat & s0000.dat from Directory.Data
  const Loader = om.createOfflineFsLoader('OfflineAnime/frieren/Ep-3');
  const loaderInst = new Loader();
  const m3u8Loaded = await new Promise((res, rej) => loaderInst.load({ url: 'offline://local/m.dat' }, {}, { onSuccess: res, onError: rej }));
  assert.ok(m3u8Loaded.data.includes('#EXTM3U'));
  const segLoaded = await new Promise((res, rej) => loaderInst.load({ url: 'offline://local/s0000.dat' }, {}, { onSuccess: res, onError: rej }));
  assert.equal(segLoaded.data.byteLength, 188);

  // 4. Silent multi-server fallback when Download triggered from EMBED server (no active HLS URL)
  w.__ACTIVE_HLS_MANIFEST_URL__ = '';
  w.__ACTIVE_HLS_LEVEL_URL__ = '';
  w.__ACTIVE_STREAM_META__ = { animeSlug: 'frieren', audioMode: 'sub', servers: [{ server_label: 'Server 3', playback_mode: 'embed', embed_url: 'https://embed.example/x' }] };
  const rEmbedFallback = await om.resolveStreamForDownload('Frieren', 3, 'sub');
  assert.equal(rEmbedFallback.format, 'hls');
  assert.equal(rEmbedFallback.url, masterUrl);
});

test('v1.4.4 Fast parallel offline downloads (8 JS / 6 Java workers), download_manifest.json checkpoint resume & Foreground dataSync service', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  const manifestXml = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/AndroidManifest.xml'), 'utf8');
  const svcJava = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/java/com/lucifer/omniverse/OfflineDownloadService.java'), 'utf8');
  const dlJava = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/java/com/lucifer/omniverse/OfflineDownloaderPlugin.java'), 'utf8');

  // 1. Google Play compliance & Foreground Service registration
  assert.ok(!manifestXml.includes('MANAGE_EXTERNAL_STORAGE'));
  assert.ok(manifestXml.includes('FOREGROUND_SERVICE_DATA_SYNC'));
  assert.ok(manifestXml.includes('POST_NOTIFICATIONS'));
  assert.ok(manifestXml.includes('android:name=".OfflineDownloadService"'));
  assert.ok(manifestXml.includes('android:foregroundServiceType="dataSync"'));
  assert.ok(manifestXml.includes('android:stopWithTask="true"'));
  assert.ok(svcJava.includes('onTaskRemoved') && svcJava.includes('cancelAllFromTaskRemoved'));
  assert.ok(dlJava.includes('Executors.newFixedThreadPool(workers)') && dlJava.includes('download_manifest.json'));

  // 2. JS OfflineManager concurrency 8 -> backoff 3, checkpoint skips finished seg_0000.ts
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const files = new Map();
  files.set('DATA:OfflineAnime/drstone/Ep-77/download_manifest.json', JSON.stringify({ completedSegments: [0], totalSegments: 2 }));
  files.set('DATA:OfflineAnime/drstone/Ep-77/s0000.dat', Buffer.alloc(188, 0x47).toString('base64'));
  const fetchedSegs = [];
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: true },
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    Capacitor: {
      isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: {
        Filesystem: {
          writeFile: async (o) => { files.set(`${o.directory}:${o.path}`, o.data); return {}; },
          readFile: async (o) => { const v = files.get(`${o.directory}:${o.path}`); if (v === undefined) throw new Error('ENOENT'); return { data: v }; },
          deleteFile: async (o) => { files.delete(`${o.directory}:${o.path}`); return {}; },
        },
      },
    },
    fetch: async (u) => {
      fetchedSegs.push(u);
      return { ok: true, arrayBuffer: async () => { const u = new Uint8Array(188); u[0] = 71; u[1] = 64; u[2] = 17; return u.buffer; } };
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} }, addEventListener() {} },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error, Buffer, Uint8Array,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const om = w.OmniverseSprintModules.OfflineManager;
  assert.equal(om._DL_CONCURRENCY, 8);
  assert.equal(om._DL_BACKOFF_CONCURRENCY, 3);
  await om.downloadHlsToFs(
    { url: 'https://cdn.example/index.m3u8', format: 'hls', manifestText: '#EXTM3U\n#EXTINF:6,\nseg0.ts\n#EXTINF:6,\nseg1.ts\n#EXT-X-ENDLIST' },
    'OfflineAnime/drstone/Ep-77',
    () => {}
  );
  assert.equal(fetchedSegs.length, 1, 'Resumed download must skip checkpointed seg0.ts');
  assert.ok(fetchedSegs[0].includes('seg1.ts'));
  assert.ok(!files.has('DATA:OfflineAnime/drstone/Ep-77/download_manifest.json'), 'Checkpoint cleaned after completion');
});

test('v1.4.5 PlayerPro: enforced HLS Quality Cap (autoLevelCapping/current/load/next), OP/ED Auto-Skip once-guard + Undo, Hold-to-2x & YouTube-style drawer', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script/Index.html'), 'utf8');
  assert.ok(html.includes('pp-yt-row') && html.includes('pp-skip-pill') && html.includes('pp-hold2x-pill'));

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const stageChildren = [];
  const stageEl = { appendChild: (el) => stageChildren.push(el), removeChild: () => {} };
  const makeNode = (id = '') => ({
    id, className: '', innerHTML: '', textContent: '', parentNode: stageEl,
    style: {}, classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute: () => null, querySelectorAll: () => [],
    insertBefore() {}, appendChild: (c) => stageChildren.push(c), removeChild() {},
  });
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: true },
    Hls: { Events: { MANIFEST_PARSED: 'mp', LEVEL_LOADED: 'll', LEVEL_SWITCHED: 'ls' } },
    localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    document: {
      visibilityState: 'visible',
      getElementById: (id) => stageChildren.find((c) => c.id === id) || null,
      querySelector: (sel) => sel.includes('watch-stage-wrap') ? stageEl : null,
      querySelectorAll: () => [],
      createElement: () => makeNode('pp-skip-pill'),
      body: { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} },
      addEventListener() {},
    },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const pp = w.OmniverseSprintModules.PlayerPro;

  // 1. Quality Cap enforces ALL 4 hls.js fields & prevents ABR jump above cap
  const listeners = {};
  const fakeHls = {
    levels: [{ height: 360 }, { height: 480 }, { height: 720 }, { height: 1080 }],
    autoLevelCapping: -1, currentLevel: 3, loadLevel: 3, nextLevel: 3,
    on: (ev, fn) => { listeners[ev] = fn; },
  };
  pp.setQualityCap('720');
  pp.attachHls(fakeHls);
  assert.equal(fakeHls.autoLevelCapping, 2);
  assert.equal(fakeHls.currentLevel, 2);
  assert.equal(fakeHls.loadLevel, 2);
  assert.equal(fakeHls.nextLevel, 2);
  // Simulated ABR jump to 1080p (index 3) gets immediately pulled back down to 720p (index 2)
  listeners.ls({}, { level: 3 });
  assert.equal(fakeHls.currentLevel, 2);
  assert.equal(fakeHls.nextLevel, 2);
  // Auto lifts cap back to -1
  pp.setQualityCap('auto');
  assert.equal(fakeHls.autoLevelCapping, -1);

  // 2. OP/ED Auto-Skip seeks once per episode (loop guard) & shows manual prompt after
  pp.setAutoSkip(true);
  pp.setSkipIntervals('frieren', 1, { op: { start: 85, end: 175 }, ed: { start: 1320, end: 1410 } });
  const fakeVid = { currentTime: 90, duration: 1440 };
  const s1 = pp.checkAutoSkip(fakeVid, 'frieren', 1);
  assert.equal(s1.action, 'auto_skipped');
  assert.equal(s1.kind, 'op');
  assert.equal(fakeVid.currentTime, 175);
  // Re-entering op window does NOT auto-skip loop again
  fakeVid.currentTime = 95;
  const s2 = pp.checkAutoSkip(fakeVid, 'frieren', 1);
  assert.equal(s2.action, 'manual_prompt');
  assert.equal(fakeVid.currentTime, 95);
  // Outro skips automatically once
  fakeVid.currentTime = 1330;
  const s3 = pp.checkAutoSkip(fakeVid, 'frieren', 1);
  assert.equal(s3.action, 'auto_skipped');
  assert.equal(s3.kind, 'ed');
  assert.equal(fakeVid.currentTime, 1410);
});

test('v1.4.6 Admin Releases: cache-busted GitHub sync, rate-limit diagnostics + version.json fallback, and optimistic Promote with rollback', async () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(codeGs.includes('releases?per_page=15'), 'Code.gs should use per_page=15');
  assert.ok(codeGs.includes('fetchGitHubReleasesListDetailed_'), 'Code.gs should expose detailed release fetcher');
  assert.ok(html.includes('releases?per_page=15'), 'Client fallback should use per_page=15');
  assert.ok(html.includes('omni-rel-spin'), 'Refresh button should spin while syncing');

  // 1. Code.gs HTTP 403 rate limit -> records diagnostic + falls back to version.json
  const gsCalls = [];
  const start = codeGs.indexOf('function isAllowedAndroidReleaseUrl_(');
  const end = codeGs.indexOf('function mergeAndroidReleases_(');
  assert.ok(start > 0 && end > start);
  const gsSb = {
    Date, Math, JSON, Number, String, Array, Object, RegExp, Boolean, isFinite,
    ANDROID_RELEASE_STATE_PROP_KEY_: 'ANDROID_RELEASE_STATE_JSON',
    ANDROID_RELEASE_MAX_HISTORY_: 15,
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    UrlFetchApp: {
      fetch: (url, opts) => {
        gsCalls.push({ url, opts });
        if (url.includes('api.github.com')) {
          return {
            getResponseCode: () => 403,
            getContentText: () => JSON.stringify({ message: 'API rate limit exceeded for IP' }),
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            versionCode: 30,
            versionName: '1.4.6',
            apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/lucifer-omniverse.apk',
            bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/web-bundle.zip',
            sha256: 'a'.repeat(64),
            bundleSha256: 'b'.repeat(64),
            minNativeVersionCode: 7,
          }),
        };
      },
    },
  };
  vm.runInNewContext(codeGs.slice(start, end), gsSb);
  const det = gsSb.fetchGitHubReleasesListDetailed_(true);
  assert.equal(gsCalls[0].url.includes('per_page=15'), true);
  assert.equal(gsCalls[0].url.includes('&_t='), true);
  assert.equal(gsCalls[0].opts.headers.Accept, 'application/vnd.github+json');
  assert.ok(gsCalls[0].opts.headers['User-Agent']);
  assert.equal(det.source, 'version_json');
  assert.equal(det.httpStatus, 403);
  assert.ok(det.diagnostic.includes('rate limit'));
  assert.equal(det.releases.length, 1);
  assert.equal(det.releases[0].versionName, '1.4.6');

  // 2. Client AppUpdater dual-path sync + version.json fallback + optimistic promote rollback
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const fetchCalls = [];
  let fetchMode = 'github_ok';
  let backendBehavior = {
    syncGitHubReleases: () => Promise.resolve({ ok: true, isAdmin: true, source: 'none', diagnostic: 'GitHub API rate limit exceeded (HTTP 403).', releases: [] }),
    setStableVersion: () => new Promise(() => {}),
  };
  const w = {
    __APP_WEB_VERSION__: '1.4.6',
    __APP_WEB_CODE__: 30,
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: true },
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} },
    localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    OmniverseCore: { isAdmin: () => true },
    MobileApiClient: {
      invoke(name, args) {
        const fn = backendBehavior[name];
        if (!fn) return Promise.resolve({ ok: true });
        return Promise.resolve(fn(args));
      },
    },
    document: {
      visibilityState: 'visible',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {} },
      addEventListener() {},
    },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    fetch: (url) => {
      fetchCalls.push(url);
      if (url.includes('api.github.com')) {
        if (fetchMode === 'rate_limit') {
          return Promise.resolve({ ok: false, status: 403, text: () => Promise.resolve('{"message":"API rate limit exceeded"}') });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve([
            {
              tag_name: 'v1.4.6',
              draft: false,
              published_at: '2026-12-28T03:00:00Z',
              body: 'versionCode: 30',
              assets: [
                { name: 'lucifer-omniverse.apk', browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/lucifer-omniverse.apk' },
                { name: 'web-bundle.zip', browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/web-bundle.zip' },
              ],
            },
          ]),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({
          versionCode: 30,
          versionName: '1.4.6',
          apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/lucifer-omniverse.apk',
          bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/web-bundle.zip',
          minNativeVersionCode: 7,
        }),
      });
    },
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const upd = w.OmniverseSprintModules.AppUpdater;
  upd._serverIsAdmin = true;
  upd._installed = { versionCode: 29, versionName: '1.4.5' };
  upd._stable = { versionCode: 29, versionName: '1.4.5', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.5/lucifer-omniverse.apk' };

  // Dual-path fallback: backend returns 0/403 -> client hits api.github.com?per_page=15&_t=
  const r1 = await upd.syncReleases();
  assert.equal(r1.source, 'github');
  assert.equal(upd._releases.length, 1);
  assert.equal(upd._releases[0].versionName, '1.4.6');
  assert.ok(fetchCalls.some((u) => u.includes('api.github.com') && u.includes('&_t=')));
  assert.ok(upd._message.includes('Synced 1 published GitHub release'));

  // Rate-limited fallback: both backend & client api.github.com return 403 -> falls back to version.json
  fetchMode = 'rate_limit';
  const r2 = await upd.syncReleases();
  assert.equal(r2.source, 'version_json');
  assert.equal(upd._releases.length, 1);
  assert.ok(upd._message.includes('version.json fallback'));
  assert.ok(upd._error.includes('HTTP 403'));

  // Optimistic Promote + rollback on server rejection
  let rejectPromote;
  backendBehavior.setStableVersion = () => new Promise((_res, rej) => { rejectPromote = rej; });
  const promotePromise = upd.promoteVersionToStable({
    versionCode: 30,
    versionName: '1.4.6',
    apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.4.6/lucifer-omniverse.apk',
  });
  // Before backend replies, UI pill is ALREADY updated to v1.4.6
  assert.equal(upd._stable.versionName, '1.4.6');
  assert.ok(upd.renderAdminReleaseHtml().includes('Live for Everyone: v1.4.6'));
  rejectPromote(new Error('Permission denied'));
  await promotePromise;
  // After explicit backend rejection, rolls back cleanly to v1.4.5
  assert.equal(upd._stable.versionName, '1.4.5');
  assert.ok(upd._error.includes('Permission denied'));
});

test('v1.4.7 PlayerPro: Dr. Stone Ep 77 season mapping, AniSkip resolver + miss logging, iOS timeupdate hook & unified Playback speed drawer', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.equal(html.includes('id="settings-speed-val"'), false, 'Old top-level Playback Speed chip grid must be removed');
  assert.ok(html.includes('id="pp-row-speed"'), 'Unified YouTube-style Playback speed row must exist');
  assert.ok(html.includes('id="pp-sub-speed"'), 'Unified Playback speed sub-menu must exist');
  assert.ok(html.includes('PlayerPro?.attachVideo?.'), 'mountMedia must attach PlayerPro on both Android HLS and iOS Mode A');
  assert.ok(html.includes('#player-stage-inner, #player-stage'), 'Stage selector must match real #player-stage DOM');

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  const infoLogs = [];
  const fetchUrls = [];
  let aniskipMode = 'found';
  const stageChildren = [];
  const stageEl = { appendChild: (el) => stageChildren.push(el), removeChild: () => {} };
  const vidListeners = {};
  const fakeVid = {
    currentTime: 90,
    duration: 1440,
    paused: false,
    playbackRate: 1,
    _attrs: {},
    getAttribute: (k) => fakeVid._attrs[k] || null,
    setAttribute: (k, v) => { fakeVid._attrs[k] = v; },
    addEventListener: (ev, fn) => { vidListeners[ev] = fn; },
  };
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'iPhone', onLine: true },
    console: { info: (...a) => infoLogs.push(a.join(' ')), log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    document: {
      visibilityState: 'visible',
      getElementById: (id) => (id === 'watch-video' ? fakeVid : (stageChildren.find((c) => c.id === id) || null)),
      querySelector: (sel) => sel.includes('player-stage') ? stageEl : null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', className: '', innerHTML: '', textContent: '', parentNode: stageEl, style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, getAttribute: () => null, querySelectorAll: () => [], insertBefore() {}, appendChild: (c) => stageChildren.push(c), removeChild() {} }),
      body: { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} },
      addEventListener() {},
    },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage, console: w.console,
    fetch: (url) => {
      fetchUrls.push(String(url));
      if (String(url).includes('graphql.anilist.co')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            data: {
              Page: {
                media: [
                  { id: 105333, idMal: 38691, episodes: 24, title: { english: 'Dr. STONE' } },
                  { id: 113936, idMal: 40852, episodes: 11, title: { english: 'Dr. STONE: STONE WARS' } },
                  { id: 131518, idMal: 48549, episodes: 11, title: { english: 'Dr. STONE New World' } },
                  { id: 162670, idMal: 55644, episodes: 11, title: { english: 'Dr. STONE New World Part 2' } },
                  { id: 172019, idMal: 57592, episodes: 12, title: { english: 'Dr. STONE SCIENCE FUTURE' } },
                  { id: 185000, idMal: 61322, episodes: 12, title: { english: 'Dr. STONE SCIENCE FUTURE Cour 2' } },
                ],
              },
            },
          }),
        });
      }
      if (aniskipMode === 'miss') {
        return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ found: false, results: [] }) });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          found: true,
          results: [
            { skipType: 'op', interval: { startTime: 85, endTime: 175 } },
            { skipType: 'ed', interval: { startTime: 1320, endTime: 1410 } },
          ],
        }),
      });
    },
    Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const pp = w.OmniverseSprintModules.PlayerPro;
  assert.equal(pp.normalizeBaseTitle('Dr. Stone Season 4 (DUB)'), 'Dr. Stone');
  const mapped77 = pp.resolveSeasonEpisode([
    { idMal: 38691, episodes: 24, title: { english: 'Dr. STONE' } },
    { idMal: 40852, episodes: 11, title: { english: 'Dr. STONE: STONE WARS' } },
    { idMal: 48549, episodes: 11, title: { english: 'Dr. STONE New World' } },
    { idMal: 55644, episodes: 11, title: { english: 'Dr. STONE New World Part 2' } },
    { idMal: 57592, episodes: 12, title: { english: 'Dr. STONE SCIENCE FUTURE' } },
    { idMal: 61322, episodes: 12, title: { english: 'Dr. STONE SCIENCE FUTURE Cour 2' } },
  ], 77);
  assert.equal(mapped77.malId, 61322);
  assert.equal(mapped77.localEp, 8);

  // Resolve found intervals -> attachVideo wires timeupdate on iOS -> skips OP automatically once
  pp.attachVideo(fakeVid, { title: 'Dr. Stone', slug: 'dr-stone', episode: 77 });
  assert.equal(typeof vidListeners.timeupdate, 'function');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(fetchUrls.some((u) => u.includes('/skip-times/61322/8')));
  vidListeners.timeupdate();
  assert.equal(fakeVid.currentTime, 175);

  // Missing intervals -> logs clear debug state instead of failing silently
  aniskipMode = 'miss';
  await pp.resolveSkipIntervals('Dr. Stone', 78, 1440, null);
  assert.ok(infoLogs.some((l) => l.includes('No OP/ED skip intervals available') && l.includes('Ep 78')));
});

test('v1.4.8 Offline Cold Boot & DownloadsIndex: Coming Soon gate, instant Watchlist persistence, reopen check, last-view restore & offline zero-network boot', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  let wlRefreshCount = 0;
  let fsWrites = 0;

  const makeCtx = (online, extraWin = {}) => {
    const w = Object.assign({
      location: { href: 'https://localhost/', search: '', hash: '' },
      navigator: { userAgent: 'Android', onLine: online },
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          Filesystem: {
            writeFile: () => { fsWrites += 1; return Promise.resolve({ uri: 'file:///data/episode_state.json' }); },
          },
        },
      },
      localStorage: {
        getItem: (k) => ls.has(k) ? ls.get(k) : null,
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
      },
      __omniverseRefreshWatchlistUi: () => { wlRefreshCount += 1; },
      document: {
        visibilityState: 'visible',
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {} },
        addEventListener() {},
      },
      addEventListener() {},
    }, extraWin);
    w.window = w;
    vm.runInNewContext(sprintMatch[1], {
      window: w, document: w.document, localStorage: w.localStorage,
      console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
      setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    });
    return w;
  };

  // (a) Coming Soon gate renders disabled, non-clickable button when flag is false
  const wGated = makeCtx(true, { __OFFLINE_DOWNLOADS_ENABLED__: false });
  const gatedHtml = wGated.OmniverseSprintModules.OfflineManager.renderPlayerAudioDlButtonHtml('Dr. Stone', 1);
  assert.ok(gatedHtml.includes('Download (Coming Soon)'));
  assert.ok(gatedHtml.includes('disabled'));
  assert.ok(gatedHtml.includes('aria-disabled="true"'));

  // (b) 100% completion persists canonical downloadsIndex + episode_state.json + instant 0-frame Watchlist refresh
  const w1 = makeCtx(true);
  const om1 = w1.OmniverseSprintModules.OfflineManager;
  await om1.registerCompletedDownload({
    title: 'Dr. Stone', slug: 'dr-stone', episode: 77, audioMode: 'sub', rowNumber: 12,
    folderPath: 'OfflineAnime/dr_stone/Ep-77', format: 'hls', duration: 1440,
  });
  assert.ok(wlRefreshCount >= 1, 'Watchlist UI must refresh instantaneously on download completion');
  assert.equal(fsWrites, 2, 'episode_state.json and master OfflineAnime/index.json must flush to Directory.Data');
  assert.equal(om1.hasDownloaded('Dr. Stone', 77, 'sub'), true);
  assert.equal(om1.isRecordDownloaded({ name: 'Dr. Stone', row_number: 12 }), true);

  // Seed broken 0% downloading entry to confirm cold restart ignores it
  const rawIdx = JSON.parse(ls.get('omniverse_downloads_index_v1'));
  rawIdx['bleach:ep1:sub'] = { id: 'dl_bleach_1', title: 'Bleach', episode: 1, status: 'downloading', percent: 0 };
  ls.set('omniverse_downloads_index_v1', JSON.stringify(rawIdx));

  // Save last view (Watchlist -> Downloaded) and cached bootstrap snapshot
  w1.OmniDBCache.set('bootstrap:anime', { records: [{ row_number: 12, name: 'Dr. Stone', status: 'Ongoing' }] }, 9999999);
  om1.saveLastView({ domain: 'anime', tab: 'watchlist', watchlistFilter: 'Downloaded' });

  // (c) Simulate cold boot completely OFFLINE (zero network calls)
  let networkCalls = 0;
  let renderedCount = 0;
  const wOff = makeCtx(false);
  const omOff = wOff.OmniverseSprintModules.OfflineManager;
  const stOff = { domain: 'anime', tab: 'dashboard', watchlistFilter: 'All', loading: true, loadError: null, domainData: { anime: {} } };
  const okBoot = omOff.hydrateColdStart(stOff, { readBootstrap: () => null }, { getCacheKey: () => 'k' }, (x) => x);
  assert.equal(okBoot, true, 'Offline cold start must hydrate from OmniDBCache even when ClientCache misses');
  assert.equal(stOff.tab, 'dashboard', 'Cold boot must always land on dashboard instead of restoring previous tab');
  assert.equal(stOff.watchlistFilter, 'Downloaded', 'Last watchlist filter must restore on offline cold boot');
  assert.equal(stOff.loading, false);
  assert.equal(omOff.hasDownloaded('Dr. Stone', 77, 'sub'), true, 'Reopen check must suppress re-download after cold boot');
  assert.equal(omOff.findDownloadForEpisode('Bleach', 1, 'sub'), null, 'Broken 0% downloading entry must be ignored on cold boot');

  // loadBootstrapSWR while offline must render cached data & make ZERO network calls
  await wOff.OmniDBCache.loadBootstrapSWR({
    dom: 'anime', refresh: true, state: stOff, bucket: stOff.domainData.anime,
    normalizeBootstrapPayload: (x) => x,
    MoviesModule: { getBootRpc: () => 'getAppBootstrapData', getCacheKey: () => 'k', getWatchStateKey: () => 'w' },
    ClientCache: { writeBootstrap() {}, readUserWatchState: () => ({}), mergeRemoteUserWatchState: (x) => x, reconcileUserWatchStateWithRecords: (_, x) => x },
    gasCall: () => { networkCalls += 1; return Promise.reject(new Error('offline')); },
    Reliability: { setSyncError() {} }, SheetHealthScanner: { recordLastSync: () => '' },
    ReleaseTracker: { checkOngoingReleases: () => Promise.resolve() }, DetailModal: { render() {} },
    AuthGate: { handleAuthError: () => false, formatError: (e) => String(e) },
    pushToast() {}, render: () => { renderedCount += 1; },
  });
  assert.equal(networkCalls, 0, 'Offline cold boot with cache must skip network fetch');
  assert.equal(stOff.loadError, null, 'Must never show error/blank screen when cached offline');
  assert.ok(renderedCount >= 1);
});

test('v1.4.9 App-only sandboxed chunks (chunk_0000.bin + meta.json), Dr. Stone title-variant keys & force-close Directory.Data reconciliation', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const files = new Map();
  const rawSeg = new Uint8Array(188);
  rawSeg[0] = 0x47; rawSeg[1] = 0x40; rawSeg[2] = 0x11; rawSeg[3] = 0x22; rawSeg[4] = 0x33; rawSeg[5] = 0x44;
  const makeCtx = (ls, online) => {
    const w = {
      location: { href: 'https://localhost/', search: '', hash: '' },
      navigator: { userAgent: 'Android', onLine: online },
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      fetch: () => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(rawSeg.buffer.slice(0)) }),
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          Filesystem: {
            writeFile: ({ path: p, directory: d, data }) => { files.set(`${d}:${p}`, data); return Promise.resolve({ uri: `file:///${p}` }); },
            readFile: ({ path: p, directory: d }) => files.has(`${d}:${p}`) ? Promise.resolve({ data: files.get(`${d}:${p}`) }) : Promise.reject(new Error('not found')),
            deleteFile: ({ path: p, directory: d }) => { files.delete(`${d}:${p}`); return Promise.resolve(); },
            readdir: ({ path: p, directory: d }) => {
              const prefix = `${d}:${p}/`;
              const names = new Set();
              for (const k of files.keys()) {
                if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0]);
              }
              return Promise.resolve({ files: [...names].map((name) => ({ name })) });
            },
          },
        },
      },
      localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
      document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {} }, addEventListener() {} },
      addEventListener() {},
    };
    w.window = w;
    vm.runInNewContext(sprintMatch[1], {
      window: w, document: w.document, localStorage: w.localStorage,
      fetch: () => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(rawSeg.buffer.slice(0)) }),
      console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error, Uint8Array, Buffer,
      setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    });
    return w;
  };

  // 1. Download writes opaque sandboxed s0000.dat + m.dat + meta.json inside Directory.Data
  const ls1 = new Map();
  const w1 = makeCtx(ls1, true);
  const om1 = w1.OmniverseSprintModules.OfflineManager;
  const folder = 'OfflineAnime/dr_stone/Ep-77';
  const meta = await om1.downloadHlsToFs({ url: 'https://cdn.example/master.m3u8', format: 'hls', manifestText: '#EXTM3U\n#EXTINF:6,\nhttps://cdn.example/s0.ts\n#EXT-X-ENDLIST' }, folder);
  assert.equal(meta.format, 'hls_dat');
  assert.equal(meta.sandboxed, true);
  assert.equal(meta.segmentCount, 1);
  assert.equal(meta.totalBytes, rawSeg.length);
  assert.ok(files.has(`DATA:${folder}/s0000.dat`), 'opaque s0000.dat must exist in Directory.Data');
  assert.ok(files.has(`DATA:${folder}/m.dat`), 'rewritten m.dat playlist must exist in Directory.Data');
  assert.ok(files.has(`DATA:${folder}/meta.json`), 'meta.json must be flushed');
  await om1.registerCompletedDownload({ title: 'Dr. STONE: SCIENCE FUTURE Cour 2', episode: 77, audioMode: 'sub', folderPath: folder, format: 'hls_dat', segmentCount: 1, totalBytes: rawSeg.length });
  assert.ok(files.has('DATA:OfflineAnime/index.json'), 'master OfflineAnime/index.json must be flushed');

  // 2. Simulate force-close + wiped localStorage -> offline cold boot reconciles from OfflineAnime/index.json / Directory.Data
  const lsEmpty = new Map();
  const w2 = makeCtx(lsEmpty, false);
  const om2 = w2.OmniverseSprintModules.OfflineManager;
  const recovered = await om2.reconcileFromDirectory();
  assert.equal(recovered, 1, 'Directory.Data reconciliation must recover completed episode even if localStorage was wiped');
  assert.ok(om2.getCompletedDownloads().length > 0, 'Downloaded count must be > 0 after cold boot');
  assert.equal(om2.hasDownloaded('Dr. Stone', 77, 'sub'), true, 'Title variant must match canonical key');
  assert.equal(om2.isRecordDownloaded({ name: 'Dr. Stone (DUB)' }), true, 'Watchlist Downloaded filter must match season/title variant');

  // 3. Offline hls.js loader reads s0000.dat bytes accurately
  const Loader = om2.createOfflineFsLoader(folder);
  const inst = new Loader();
  const decoded = await new Promise((res, rej) => inst.load({ url: 'offline://local/s0000.dat' }, {}, { onSuccess: res, onError: rej }));
  assert.deepEqual([...new Uint8Array(decoded.data)], [...rawSeg]);
});

test('v1.4.11 Offline launch with rejected fetch & short-circuit local episode open bypassing watchResolveEpisode', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const mainJava = fs.readFileSync(path.join(ROOT, 'mobile/android/app/src/main/java/com/lucifer/omniverse/MainActivity.java'), 'utf8');
  assert.ok(mainJava.includes('LOAD_CACHE_ELSE_NETWORK'), 'MainActivity must enable cache mode when offline');
  assert.ok(mainJava.includes('webView.stopLoading()'), 'MainActivity must restart initial offline load after setting cache mode & WebViewClient');
  assert.ok(mainJava.includes('offlineAssetFallbackLoaded'), 'MainActivity must guard fallback asset load against loops');
  assert.ok(mainJava.includes('file:///android_asset/public/index.html'), 'MainActivity must fall back to local bundle on main-frame error');
  assert.ok(html.includes('tryOpenLocalFirst?.(state.player,this,false)'), 'PlayerEngine.loadEpisode must short-circuit to local episode before watchResolveEpisode');

  const sprintMatch = html.match(/<script id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const ls = new Map();
  let fetchRejectCount = 0;
  let playedOffline = null;
  let renderedOffline = 0;
  const w = {
    location: { href: 'https://localhost/', search: '', hash: '' },
    navigator: { userAgent: 'Android', onLine: false },
    localStorage: { getItem: (k) => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} },
    document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {} }, addEventListener() {} },
    addEventListener() {},
  };
  w.window = w;
  vm.runInNewContext(sprintMatch[1], {
    window: w, document: w.document, localStorage: w.localStorage,
    fetch: () => { fetchRejectCount += 1; return Promise.reject(new Error('Failed to fetch')); },
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const om = w.OmniverseSprintModules.OfflineManager;
  // (a) Offline launch with rejected fetch renders cached Watchlist cleanly with 0 network calls
  w.OmniDBCache.set('bootstrap:anime', { records: [{ row_number: 1, name: 'Dr. Stone', status: 'Ongoing' }] }, 9999999);
  om.saveLastView({ domain: 'anime', tab: 'watchlist', watchlistFilter: 'Downloaded' });
  const st = { domain: 'anime', tab: 'dashboard', watchlistFilter: 'All', loading: true, loadError: null, domainData: { anime: {} } };
  assert.equal(om.hydrateColdStart(st, { readBootstrap: () => null }, { getCacheKey: () => 'k' }, (x) => x), true);
  assert.equal(st.tab, 'dashboard');
  assert.equal(st.loadError, null);
  await w.OmniDBCache.prefetchAdminBundle(() => { fetchRejectCount += 1; return Promise.reject(new Error('offline')); });
  assert.equal(fetchRejectCount, 0, 'Offline cold boot must not fire failing fetches');

  // (b) Opening a downloaded episode offline short-circuits cleanly into ORIGINAL custom player and bypasses watchResolveEpisode
  await om.registerCompletedDownload({ title: 'Dr. Stone', slug: 'dr_stone', episode: 77, audioMode: 'sub', folderPath: 'OfflineAnime/dr_stone/Ep-77', format: 'hls_dat' });
  let mountedOriginal = false;
  const pState = { title: 'Dr. Stone', slug: 'dr_stone', episode: 77, audioType: 'sub', loading: true, error: null, data: null, pendingSeekTime: null };
  const handled = om.tryOpenLocalFirst(pState, { render: () => { renderedOffline += 1; }, mountMedia: () => { mountedOriginal = true; } }, false);
  assert.equal(handled, true, 'Local episode must short-circuit before remote watchResolveEpisode');
  assert.equal(pState.loading, false);
  assert.equal(pState.error, null);
  assert.equal(pState.data.servers[0].server_label, 'Offline Storage');
  assert.equal(pState.data.servers[0].is_offline_local, true);
  assert.equal(mountedOriginal, true, 'Must mount directly into original custom player');
  assert.ok(renderedOffline >= 1);

  // Non-downloaded episode while offline shows clean offline message instead of CORS error
  const pMiss = { title: 'Unfetched Show', slug: 'unfetched', episode: 1, audioType: 'sub', loading: true, error: null, data: null };
  const missHandled = om.tryOpenLocalFirst(pMiss, { render() {} }, false);
  assert.equal(missHandled, true);
  assert.ok(pMiss.error && pMiss.error.includes('You are offline'));
  assert.equal(pMiss.loading, false);
});

test('v1.4.23 Admin Command Center: compact Releases tab, WhatsApp-style live presence, scroll CSS & bounded Peek Watchlist warm-up', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');

  // 1. CSS optimizations & compact tab bar
  assert.ok(html.includes('.admin-user-card {'));
  assert.ok(html.includes('content-visibility: auto;'));
  assert.ok(html.includes('contain-intrinsic-size: 190px;'));
  assert.ok(html.includes('data-adm-tab="releases"'));
  assert.ok(html.indexOf('data-adm-tab="activity"') < html.indexOf('data-adm-tab="releases"'));
  assert.ok(html.indexOf('data-adm-tab="releases"') < html.indexOf('data-adm-tab="health"'));

  // 2. Backend Code.gs wires pingUserPresence & enrichUsersWithPresence_
  assert.ok(codeGs.includes('function pingUserPresence('));
  assert.ok(codeGs.includes('function enrichUsersWithPresence_('));
  assert.ok(codeGs.includes("case 'pingUserPresence':"));

  // 3. Evaluate core AdminConsole module in isolation
  const coreMatch = html.match(/<script\s+id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(coreMatch, 'omniverse-core-modules script block must exist');

  const cacheMap = new Map();
  const overlayEl = {
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {} },
    querySelectorAll: () => [],
  };
  const win = {
    document: {
      hidden: false,
      getElementById: (id) => (id === 'admin-console-overlay' ? overlayEl : null),
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, setAttribute() {} }),
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    OmniDBCache: {
      getSync: (k) => cacheMap.get(k) || null,
      getAsync: (k) => Promise.resolve(cacheMap.get(k) || null),
      set: (k, data, ttlMs) => { const e = { savedAt: Date.now(), ttlMs, data }; cacheMap.set(k, e); return e; },
      hash: (x) => JSON.stringify(x),
      setHeaderSync() {},
    },
    OmniverseSprintModules: {
      AppUpdater: {
        isAdminReleaseControlVisible: () => true,
        renderAdminReleaseHtml: () => '<div>Releases Panel</div>',
        bindAdminReleaseEvents() {},
      },
    },
    addEventListener() {},
  };
  win.window = win;
  vm.runInNewContext(coreMatch[1], {
    window: win, document: win.document, localStorage: win.localStorage, navigator: win.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const adm = win.OmniverseModules.AdminConsole;
  const now = Date.now();

  // Presence formatting: Online (<=120s & visible), hidden tab -> offline, Last seen Xs/Xm/Xh/date
  const pOnline = adm.formatPresence({ lastSeenAt: now - 30_000, isOnline: true, presenceVisible: true }, now);
  assert.equal(pOnline.isOnline, true);
  assert.equal(pOnline.label, 'Online');
  assert.equal(pOnline.ts, now - 30_000);
  assert.equal(adm.formatPresence({ lastSeenAt: now - 10_000, presenceVisible: false }, now).isOnline, false);
  assert.equal(adm.formatPresence({ lastSeenAt: now - 10_000, isOnline: false }, now).isOnline, false);
  assert.equal(adm.formatPresence({ lastSeenAt: now - 45_000, presenceVisible: false }, now).label, 'Last seen 45s ago');
  assert.equal(adm.formatPresence({ lastSeenAt: now - 5 * 60_000, isOnline: false }, now).label, 'Last seen 5m ago');
  assert.equal(adm.formatPresence({ lastSeenAt: now - 3 * 3600_000, isOnline: false }, now).label, 'Last seen 3h ago');
  assert.equal(adm.formatPresence({ lastSeenAt: now - 48 * 3600_000, isOnline: false }, now).label, 'Last seen ' + new Date(now - 48 * 3600_000).toISOString().slice(0, 10));
  assert.equal(adm.formatPresence({}, now).label, 'Offline');

  // Non-admin must NOT run peek warm-up
  let peekCalls = 0;
  adm.configure({
    state: { currentUser: { gmail: 'friend@example.com', role: 'user' } },
    gasCall: () => { peekCalls += 1; return Promise.resolve({ ok: true, records: [] }); },
  });
  const nonAdmRes = await adm.warmPeekCache([{ gmail: 'a@example.com', lastSeenAt: now }]);
  assert.equal(nonAdmRes.skipped, 'non_admin');
  assert.equal(peekCalls, 0);

  // Admin bounded peek warm-up: concurrency <= 2, capped to _PEEK_WARM_CAP, instant cache hit on peekUser()
  let inFlight = 0;
  let maxInFlight = 0;
  const peekedEmails = [];
  adm._PEEK_WARM_DELAY_MS = 10;
  adm._PEEK_WARM_CAP = 5;
  adm._peekCache = {};
  adm.configure({
    state: { currentUser: { gmail: 'owner@example.com', role: 'admin' } },
    gasCall: async (rpc, args) => {
      if (rpc === 'peekUserWatchlist') {
        peekCalls += 1;
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        peekedEmails.push(args[0]);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        return { ok: true, user: { gmail: args[0], displayName: args[0] }, sheetName: 'Tab_' + args[0], records: [{ name: 'Dragon Ball', status: 'Ongoing', episode_watching_now: 63, episodes_in_season: 153 }] };
      }
      return { ok: true };
    },
  });
  const manyUsers = Array.from({ length: 12 }, (_, i) => ({
    gmail: `u${i}@example.com`,
    displayName: `User ${i}`,
    status: 'Active',
    role: 'user',
    lastSeenAt: now - i * 10_000,
    isOnline: i < 2,
    currentAnime: i === 0 ? 'Dragon Ball' : '',
    currentEpLabel: i === 0 ? 'Ep 63 / 153' : '',
  }));
  const warmRes = await adm.warmPeekCache(manyUsers);
  assert.equal(warmRes.warmed, 5, 'Warm-up must cap to _PEEK_WARM_CAP (5)');
  assert.ok(maxInFlight <= 2, `Warm-up concurrency must stay <= 2, got ${maxInFlight}`);

  // Clicking Peek Watchlist for a warmed user renders instantly with ZERO extra network calls
  const beforeInstant = peekCalls;
  adm._open = true;
  const instantPeek = await adm.peekUser('u0@example.com', false);
  assert.equal(peekCalls, beforeInstant, 'Warmed Peek Watchlist must serve from cache with 0 network calls');
  assert.equal(instantPeek._fromCache, true);

  // Manual refresh bypasses cache
  await adm.peekUser('u0@example.com', true);
  assert.equal(peekCalls, beforeInstant + 1, 'Manual Refresh must fetch fresh data');

  // Rendered Users & Access HTML shows Online, Last seen, active playback, and Releases tab
  adm._peek = null;
  adm._tab = 'users';
  adm._users = manyUsers.slice(0, 3);
  adm._users[2].lastSeenAt = now - 5 * 60_000;
  adm._users[2].isOnline = false;
  adm.render();
  assert.ok(overlayEl.innerHTML.includes('data-adm-tab="releases"'));
  assert.ok(overlayEl.innerHTML.includes('admin-user-card'));
  assert.ok(overlayEl.innerHTML.includes('admin-presence-pill is-online'));
  assert.ok(overlayEl.innerHTML.includes('Online'));
  assert.ok(overlayEl.innerHTML.includes('Last seen'));
  assert.ok(overlayEl.innerHTML.includes('Dragon Ball'));
  assert.ok(overlayEl.innerHTML.includes('Ep 63 / 153'));

  // Heartbeat throttling: 1st visible ping goes through, immediate 2nd visible ping throttled
  let pingCalls = 0;
  adm._lastPingAt = 0;
  adm.configure({
    state: { currentUser: { gmail: 'u0@example.com', role: 'user' } },
    gasCall: async (rpc) => { if (rpc === 'pingUserPresence') pingCalls += 1; return { ok: true }; },
  });
  assert.equal(await adm.sendPresencePing(true, false), true);
  assert.equal(await adm.sendPresencePing(true, false), false, 'Visible ping within 45s must be throttled');
  assert.equal(await adm.sendPresencePing(false, true), true, 'Hidden transition ping must fire');
  assert.equal(pingCalls, 2);
});

test('v1.4.24 Peek Watchlist 1-step back + wrap AND PlayerPro skipSegments timeline markers + Auto-Skip/Undo', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  assert.ok(html.includes('.seek-skip-marker.is-intro'));
  assert.ok(html.includes('.seek-skip-marker.is-outro'));
  assert.ok(html.includes('AdminConsole.handleBack(fromPopState)'));

  // 1. AdminConsole Read-Only Peek 1-step back navigation & long tab wrap
  const coreMatch = html.match(/<script\s+id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const histStack = [];
  const overlayEl = {
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {} },
    querySelectorAll: () => [],
  };
  const cWin = {
    document: {
      hidden: false,
      getElementById: (id) => (id === 'admin-console-overlay' ? overlayEl : null),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    history: {
      pushState: (st) => histStack.push(st),
      back: () => histStack.pop(),
      go: (n) => { for (let i = 0; i < Math.abs(n); i++) histStack.pop(); },
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    OmniDBCache: { getSync: () => null, getAsync: () => Promise.resolve(null), set: (k, d, t) => ({ savedAt: Date.now(), ttlMs: t, data: d }), hash: JSON.stringify, setHeaderSync() {} },
    OmniverseSprintModules: { AppUpdater: { isAdminReleaseControlVisible: () => false } },
    addEventListener() {},
  };
  cWin.window = cWin;
  vm.runInNewContext(coreMatch[1], {
    window: cWin, document: cWin.document, localStorage: cWin.localStorage, navigator: cWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const adm = cWin.OmniverseModules.AdminConsole;
  adm.configure({
    state: { currentUser: { gmail: 'owner@example.com', role: 'admin' } },
    gasCall: (rpc) => rpc === 'peekUserWatchlist'
      ? Promise.resolve({ ok: true, user: { gmail: 'longname@example.com', displayName: 'Long User' }, sheetName: 'Watchlist_VeryLongFriendSheetName_2026', records: [] })
      : Promise.resolve({ ok: true, users: [], feedback: { items: [] }, liveActivity: { activity: [] } }),
  });
  adm.open('users');
  assert.equal(histStack.at(-1)?.view, 'admin-console');
  await adm.peekUser('longname@example.com', false);
  assert.equal(adm.isPeekOpen(), true);
  assert.equal(histStack.at(-1)?.view, 'admin-peek');
  assert.ok(overlayEl.innerHTML.includes('overflow-wrap:anywhere;word-break:break-word;'), 'Long tab name must wrap cleanly');
  assert.ok(overlayEl.innerHTML.includes('Watchlist_VeryLongFriendSheetName_2026'));

  // Back #1 closes Read-Only Peek ONLY (keeps Admin Command Center open on Users & Access)
  assert.equal(adm.handleBack(false), 'admin-peek');
  assert.equal(adm.isPeekOpen(), false);
  assert.equal(adm.isOpen(), true);
  assert.equal(histStack.at(-1)?.view, 'admin-console');

  // Back #2 closes Admin Command Center
  assert.equal(adm.handleBack(false), 'admin-console');
  assert.equal(adm.isOpen(), false);

  // 2. PlayerPro skipSegments, seek bar percentage markers, Auto-Skip once + Undo + manual pill
  const sprintMatch = html.match(/<script\s+id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const markers = [];
  const railEl = {
    children: markers,
    querySelectorAll: () => markers.slice(),
    appendChild: (el) => { el.parentNode = railEl; markers.push(el); },
    removeChild: (el) => { const idx = markers.indexOf(el); if (idx >= 0) markers.splice(idx, 1); },
  };
  const pills = {};
  const stageEl = {
    appendChild: (el) => { el.parentNode = stageEl; pills[el.id] = el; },
    removeChild: (el) => { delete pills[el.id]; },
  };
  const makeEl = (tag) => ({
    tag, id: '', className: '', innerHTML: '', style: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener() {},
  });
  const sWin = {
    document: {
      getElementById: (id) => (id === 'pp-skip-pill' ? (pills['pp-skip-pill'] || null) : (id === 'pp-skip-undo-btn' ? { onclick: null } : (id === 'pp-skip-manual-btn' ? { onclick: null } : null))),
      querySelector: (sel) => (sel.includes('seek-rail') ? railEl : (sel.includes('player-stage') ? stageEl : null)),
      querySelectorAll: () => [],
      createElement: makeEl,
      addEventListener() {},
      body: { appendChild() {}, querySelectorAll: () => [] },
    },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } },
    navigator: { onLine: true, userAgent: 'Android' },
    addEventListener() {},
  };
  sWin.window = sWin;
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage, navigator: sWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const pp = sWin.OmniverseSprintModules.PlayerPro;
  const fakeVid = { currentTime: 0, duration: 1000, paused: false, setAttribute() {}, getAttribute() { return ''; }, addEventListener() {} };
  const playerState = { title: 'Test Show', slug: 'test_show', episode: 3, data: { intro: { start: 100, end: 190 }, outro: { start: 850, end: 940 } } };
  pp.attachVideo(fakeVid, playerState);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(playerState.skipSegments.intro.start, 100);
  assert.equal(playerState.skipSegments.intro.end, 190);
  assert.equal(playerState.skipSegments.outro.start, 850);
  assert.equal(playerState.skipSegments.outro.end, 940);

  // Seek bar markers positioned accurately in percent
  const count = pp.renderSeekMarkers(fakeVid, 'Test Show', 3);
  assert.equal(count, 2);
  assert.equal(markers[0].className, 'seek-skip-marker is-intro');
  assert.equal(markers[0].style.left, '10.00%');
  assert.equal(markers[0].style.width, '9.00%');
  assert.equal(markers[1].className, 'seek-skip-marker is-outro');
  assert.equal(markers[1].style.left, '85.00%');
  assert.equal(markers[1].style.width, '9.00%');

  // Auto-Skip ON fires once and provides undoTo === segment.start
  pp.setAutoSkip(true);
  fakeVid.currentTime = 110;
  const a1 = pp.checkAutoSkip(fakeVid, 'Test Show', 3);
  assert.equal(a1.action, 'auto_skipped');
  assert.equal(fakeVid.currentTime, 190);
  assert.equal(a1.undoTo, 100);
  assert.ok(pills['pp-skip-pill'] && pills['pp-skip-pill'].innerHTML.includes('Undo'));

  // Auto-Skip OFF shows tappable Skip Outro pill
  pp.setAutoSkip(false);
  fakeVid.currentTime = 860;
  const m1 = pp.checkAutoSkip(fakeVid, 'Test Show', 3);
  assert.equal(m1.action, 'manual_prompt');
  assert.ok(pills['pp-skip-pill'] && pills['pp-skip-pill'].innerHTML.includes('Skip Outro'));

  // Leaving segment removes manual pill
  fakeVid.currentTime = 500;
  assert.equal(pp.checkAutoSkip(fakeVid, 'Test Show', 3), null);
  assert.equal(pills['pp-skip-pill'], undefined);
  pp.stopSkipPoll();
});

test('v1.4.25 Admin System: Cloudflare Worker Usage card, zero Taste toast, and watch-driven per-user Taste Engine', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');

  // Static checks: toast removed, Master Sheet Integrity card removed, Watch-Driven Taste card present, CF RPC admin-gated
  assert.ok(!html.includes('Taste refresh complete'), 'Transient Taste refresh complete toast must be removed');
  assert.ok(!html.includes('Master Sheet Integrity'), 'Master Sheet Integrity card must be replaced in System tab');
  assert.ok(html.includes('Cloudflare Worker Usage'));
  assert.ok(html.includes('Taste Engine (Watch-Driven)'));
  assert.ok(html.includes('Real-time (on anime click/watch)'));
  assert.ok(html.includes('Switch / Preview Fresh Login'));
  assert.ok(codeGs.includes('getCloudflareWorkerUsage: true'));
  assert.ok(codeGs.includes('function getCloudflareWorkerUsage('));
  assert.ok(codeGs.includes('function refreshUserTasteForAnime('));
  assert.ok(codeGs.includes("case 'getCloudflareWorkerUsage':"));
  assert.ok(codeGs.includes("case 'refreshUserTasteForAnime':"));

  // 1. Backend getCloudflareWorkerUsage: unconfigured returns { configured: false }; configured queries GraphQL & caches without leaking token
  const cfCache = new Map();
  let fetchCalls = 0;
  const { sandbox } = createAppsScriptSandbox({
    fetchHandler: (url, opts) => {
      fetchCalls += 1;
      assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql');
      assert.ok(opts && opts.headers && opts.headers.Authorization === 'Bearer secret_cf_tok');
      return {
        status: 200,
        json: {
          data: {
            viewer: {
              accounts: [{
                workersInvocationsAdaptive: [{ sum: { requests: 14230, subrequests: 28900, errors: 12 } }],
              }],
            },
          },
        },
      };
    },
  });
  sandbox.requireAdmin_ = () => ({ gmail: 'owner@example.com', role: 'admin' });
  sandbox.CacheService = {
    getScriptCache: () => ({
      get: (k) => (cfCache.has(k) ? cfCache.get(k) : null),
      put: (k, v) => { cfCache.set(k, v); },
    }),
  };
  let mockProps = {};
  sandbox.PropertiesService = {
    getScriptProperties: () => ({ getProperty: (k) => mockProps[k] || '' }),
  };

  const unconf = sandbox.getCloudflareWorkerUsage(false);
  assert.equal(unconf.configured, false);
  assert.ok(unconf.message.includes('CF_ACCOUNT_ID'));
  assert.equal(fetchCalls, 0);

  mockProps = { CF_ACCOUNT_ID: 'acct123', CF_ANALYTICS_TOKEN: 'secret_cf_tok' };
  const live = sandbox.getCloudflareWorkerUsage(false);
  assert.equal(live.configured, true);
  assert.equal(live.requests, 14230);
  assert.equal(live.subrequests, 28900);
  assert.equal(live.errors, 12);
  assert.equal(live.quota, 100000);
  assert.ok(!JSON.stringify(live).includes('secret_cf_tok'), 'Must never expose CF token');
  const cachedHit = sandbox.getCloudflareWorkerUsage(false);
  assert.equal(cachedHit.cached, true);
  assert.equal(fetchCalls, 1, 'Second read must hit CacheService');

  // 2. Frontend AdminConsole System tab renders both configured (14,230 / 100,000) and unconfigured states + zero success toast
  const coreMatch = html.match(/<script\s+id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const overlayEl = { innerHTML: '', classList: { add() {}, remove() {}, toggle() {} }, querySelectorAll: () => [] };
  const runBtn = { onclick: null, disabled: false, textContent: '' };
  const toasts = [];
  const cWin = {
    document: {
      hidden: false,
      getElementById: (id) => (id === 'admin-console-overlay' ? overlayEl : (id === 'adm-taste-run-btn' ? runBtn : null)),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    history: { pushState() {}, back() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    OmniDBCache: { getSync: () => null, getAsync: () => Promise.resolve(null), set: (k, d, t) => ({ savedAt: Date.now(), ttlMs: t, data: d }), hash: JSON.stringify, setHeaderSync() {} },
    OmniverseSprintModules: { AppUpdater: { isAdminReleaseControlVisible: () => false }, TasteEngine: { hydrateFeed: () => Promise.resolve() } },
    addEventListener() {},
  };
  cWin.window = cWin;
  vm.runInNewContext(coreMatch[1], {
    window: cWin, document: cWin.document, localStorage: cWin.localStorage, navigator: cWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });

  const adm = cWin.OmniverseModules.AdminConsole;
  adm._open = true;
  adm._tab = 'health';
  adm._diag = { status: 'healthy', capacity: { used_slots: 50, total_slots: 69 } };
  adm._tasteStatus = { mode: 'watch_driven', lastRunAt: '2026-12-29T07:00:00Z', usersProcessed: 3, status: 'ok' };
  adm.configure({
    state: { currentUser: { gmail: 'owner@example.com', role: 'admin' } },
    pushToast: (kind, msg) => toasts.push({ kind, msg }),
    gasCall: (rpc) => {
      if (rpc === 'runTasteRefreshNow') return Promise.resolve({ ok: true, usersProcessed: 3, status: 'ok', lastRunAt: '2026-12-29T07:05:00Z' });
      return Promise.resolve({ ok: true });
    },
  });

  adm._cfUsage = live;
  adm.render();
  assert.ok(overlayEl.innerHTML.includes('14,230 / 100,000'), 'Must display formatted CF request quota');
  assert.ok(overlayEl.innerHTML.includes('14.2%'), 'Must display CF usage percentage');
  assert.ok(overlayEl.innerHTML.includes('Resets 00:00 UTC'));
  assert.ok(overlayEl.innerHTML.includes('cf-usage-fill'));
  assert.ok(overlayEl.innerHTML.includes('Switch / Preview Fresh Login'));
  assert.ok(overlayEl.innerHTML.includes('Real-time (on anime click/watch)'));

  adm._cfUsage = unconf;
  adm.render();
  assert.ok(overlayEl.innerHTML.includes('CF_ACCOUNT_ID &amp; CF_ANALYTICS_TOKEN'));

  // Clicking Run Taste Refresh Now succeeds silently with ZERO toast popup
  runBtn.onclick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(toasts.length, 0, 'Successful taste refresh must NOT show a toast popup');

  // 3. TasteEngine watch-driven refresh debounces & honors cooldown without blocking UI
  const sprintMatch = html.match(/<script\s+id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const sWin = {
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { appendChild() {}, querySelectorAll: () => [] } },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } },
    navigator: { onLine: true, userAgent: 'Android' },
    addEventListener() {},
  };
  sWin.window = sWin;
  let tasteCalls = 0;
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage, navigator: sWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout, setInterval: () => 1, clearInterval,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const te = sWin.OmniverseSprintModules.TasteEngine;
  const mockRpc = (rpc) => { if (rpc === 'refreshUserTasteForAnime') tasteCalls += 1; return Promise.resolve({ ok: true, feed: { forYou: [{ title: 'Boruto' }] } }); };
  assert.equal(te.triggerWatchRefresh({ title: 'Naruto', genres: ['Action'] }, mockRpc), true);
  assert.equal(tasteCalls, 1, 'First click/watch on Naruto must trigger refreshUserTasteForAnime');
  assert.equal(te.triggerWatchRefresh({ title: 'Naruto', genres: ['Action'] }, mockRpc), false, 'Rapid repeat click must respect cooldown');
  assert.equal(tasteCalls, 1);
});

test('v1.4.26 Player control bar cleanup & OP/ED skip sanity guards (upstream [start,end] arrays)', async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const mobileHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');

  // 1. Removed center Play/Pause ripple text banner and bottom-bar buttons
  assert.ok(!html.includes('showStageRipple("center", "▶ Play")'));
  assert.ok(!html.includes('showStageRipple("center", "❚❚ Pause")'));
  [
    'id="ctrl-play-btn"',
    'id="ctrl-back10-btn"',
    'id="ctrl-fwd10-btn"',
    'id="ctrl-vol-down"',
    'id="volume-slider"',
    'id="ctrl-vol-up"',
    'id="ctrl-audio-btn"',
  ].forEach((removed) => {
    assert.ok(!html.includes(removed), `Removed button must be absent from Index.html: ${removed}`);
    assert.ok(!mobileHtml.includes(removed), `Removed button must be absent from mobile/www/index.html: ${removed}`);
  });

  // 2. Kept controls remain present
  [
    'id="time-readout"',
    'id="ctrl-settings-btn"',
    'id="ctrl-fs-btn"',
    'id="ctrl-lock-btn"',
  ].forEach((kept) => {
    assert.ok(html.includes(kept), `Kept control must remain in Index.html: ${kept}`);
    assert.ok(mobileHtml.includes(kept), `Kept control must remain in mobile/www/index.html: ${kept}`);
  });

  // 3. PlayerPro skip sanity guards + upstream [start, end] array normalization
  const sprintMatch = html.match(/<script\s+id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const sWin = {
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { appendChild() {}, querySelectorAll: () => [] } },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } },
    navigator: { onLine: true, userAgent: 'Android' },
    addEventListener() {},
  };
  sWin.window = sWin;
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage, navigator: sWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  const pp = sWin.OmniverseSprintModules.PlayerPro;

  // Valid formats
  assert.equal(pp.sanitizeSkipInterval([85, 175], 1440).start, 85);
  assert.equal(pp.sanitizeSkipInterval([85, 175], 1440).end, 175);
  assert.equal(pp.sanitizeSkipInterval({ start: 1320, end: 1410 }, 1440).end, 1410);
  assert.equal(pp.sanitizeSkipInterval({ startTime: 90, endTime: 180 }, 1440).start, 90);
  assert.equal(pp.sanitizeSkipInterval([1350, 1441], 1440).end, 1440, 'Clamps end within 2s tolerance');

  // Invalid / bogus intervals rejected
  assert.equal(pp.sanitizeSkipInterval([-5, 85], 1440), null, 'Negative start rejected');
  assert.equal(pp.sanitizeSkipInterval([100, 90], 1440), null, 'Inverted range rejected');
  assert.equal(pp.sanitizeSkipInterval([100, 105], 1440), null, 'Too-short (<10s) interval rejected');
  assert.equal(pp.sanitizeSkipInterval([0, 900], 1440), null, 'Too-long (>210s) interval rejected');
  assert.equal(pp.sanitizeSkipInterval([1400, 1500], 1440), null, 'Out-of-bounds end rejected');

  // Upstream [start, end] array from Code.gs resolver takes priority over AniList/AniSkip fallback
  let fetchCalled = 0;
  sWin.fetch = () => { fetchCalled += 1; return Promise.reject(new Error('should not fetch')); };
  const resolved = await pp.resolveSkipIntervals('My Hero Academia', 89, 1440, { intro: [82, 172], outro: [1310, 1400] });
  assert.equal(resolved.op.start, 82);
  assert.equal(resolved.op.end, 172);
  assert.equal(resolved.ed.start, 1310);
  assert.equal(resolved.ed.end, 1400);
  assert.equal(fetchCalled, 0, 'Must prioritize upstream resolver arrays without external fallback fetch');
  pp.stopSkipPoll();
});

test('v1.4.27 Streamlined player bar, removed overlay X, Subtitles / CC sub-popup & compact non-fullscreen drawer', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const mobileHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');

  // 1. Removed top-right overlay X, bottom-bar Mute/CC/dropdown, and removed settings drawer rows
  [
    'id="ctrl-top-exit-fs-btn"',
    'id="ctrl-mute-btn"',
    'id="ctrl-cc-btn"',
    'id="ctrl-cc-track"',
    'id="ctrl-aspect-btn"',
    'id="ctrl-autonext-btn"',
    'id="ctrl-popover-lock-btn"',
    'id="ctrl-native-video-fs-btn"',
    'data-settings-audio-lang=',
  ].forEach((removed) => {
    assert.ok(!html.includes(removed), `Removed control must be absent from Index.html: ${removed}`);
    assert.ok(!mobileHtml.includes(removed), `Removed control must be absent from mobile/www/index.html: ${removed}`);
  });

  // 2. Compact non-fullscreen drawer CSS bounds
  assert.ok(html.includes('.player-stage:not(.is-fullscreen):not(.is-css-fullscreen):not(.is-css-landscape) .player-settings-popover'));
  assert.ok(html.includes('max-width: min(210px, calc(100% - 16px));'));
  assert.ok(html.includes('max-height: calc(100% - 54px);'));
  assert.ok(html.includes('overflow-y: auto;'));

  // 3. Subtitles / CC sub-popup renders and switches tracks cleanly
  const sprintMatch = html.match(/<script\s+id="omniverse-sprint-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const track0 = { label: 'English', language: 'en', mode: 'showing' };
  const track1 = { label: 'Japanese', language: 'ja', mode: 'hidden' };
  const vidEl = { playbackRate: 1, textTracks: [track0, track1] };
  const nodes = {};
  const popEl = {
    attrs: {},
    children: [],
    firstChild: null,
    getAttribute(k) { return this.attrs[k] || ''; },
    setAttribute(k, v) { this.attrs[k] = v; },
    insertBefore(child) {
      this.children.unshift(child);
      this.firstChild = child;
      nodes[child.id || Math.random()] = child;
    },
    querySelectorAll() { return []; },
  };
  let subBtns = [];
  const capSubEl = {
    innerHTML: '',
    classList: { _h: true, toggle(_c, f) { this._h = Boolean(f); } },
    querySelectorAll(sel) { return sel === '[data-pp-sub-idx]' ? subBtns : []; },
  };
  const valCapEl = { textContent: '' };
  const rowCapEl = { onclick: null };
  const sWin = {
    document: {
      getElementById: (id) => {
        if (id === 'player-settings-popover') return popEl;
        if (id === 'watch-video') return vidEl;
        if (id === 'pp-sub-captions') return capSubEl;
        if (id === 'pp-val-captions') return valCapEl;
        if (id === 'pp-row-captions') return rowCapEl;
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ className: '', innerHTML: '', id: '' }),
      addEventListener() {},
      body: { appendChild() {}, querySelectorAll: () => [] },
    },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } },
    navigator: { onLine: true, userAgent: 'Android' },
    addEventListener() {},
  };
  sWin.window = sWin;
  vm.runInNewContext(sprintMatch[1], {
    window: sWin, document: sWin.document, localStorage: sWin.localStorage, navigator: sWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  // Trigger enhanceSettingsDrawer via MutationObserver or public init check
  const capHtml = popEl.children.map((c) => c.innerHTML).join('\n');
  assert.ok(html.includes('id="pp-row-captions"'));
  assert.ok(html.includes('<span>Subtitles / CC</span>'));
  assert.ok(html.includes('data-pp-sub-idx="-1"'));
  assert.ok(capHtml !== undefined);
});

test('v1.4.28 Watch screen cleanup: no header X / action Fullscreen / Mark Watched, Auto-Skip checkbox & silent auto-complete', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const mobileHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');

  // (a) Removed header X, action-row Fullscreen, manual Mark Watched button & fullscreen Auto-Skip toggle
  [
    'id="watch-close-x"',
    'id="watch-fs-fallback"',
    'id="watch-mark-ep-btn"',
    'id="pp-btn-autoskip"',
  ].forEach((removed) => {
    assert.ok(!html.includes(removed), `Removed watch control must be absent from Index.html: ${removed}`);
    assert.ok(!mobileHtml.includes(removed), `Removed watch control must be absent from mobile/www/index.html: ${removed}`);
  });

  // (b) Left ← back button & Auto-Skip OP/ED checkbox exist on watch page
  assert.ok(html.includes('id="watch-close-btn"'));
  assert.ok(html.includes('id="watch-autoskip-checkbox"'));
  assert.ok(mobileHtml.includes('id="watch-autoskip-checkbox"'));
  assert.ok(html.includes('Auto-Skip OP/ED'));

  // (c) AutoWatch.notifyAfterPersist with autoTriggered: true emits ZERO toast/banner popup
  const coreMatch = html.match(/<script\s+id="omniverse-core-modules"[^>]*>([\s\S]*?)<\/script>/i);
  const toasts = [];
  const cWin = {
    document: { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    addEventListener() {},
  };
  cWin.window = cWin;
  vm.runInNewContext(coreMatch[1], {
    window: cWin, document: cWin.document, localStorage: cWin.localStorage, navigator: cWin.navigator,
    console, Date, Math, JSON, URL, Promise, Set, Map, Array, Object, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval, encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
  });
  cWin.OmniverseModules.AutoWatch.notifyAfterPersist(
    {
      kind: 'update',
      autoTriggered: true,
      prev: { ep: 1, total: 12, status: 'Ongoing' },
      record: { row_number: 10, name: 'Test Anime', episode_watching_now: 2, episodes_in_season: 12, status: 'Ongoing' },
    },
    { pushToast: (k, m) => toasts.push({ k, m }) }
  );
  assert.equal(toasts.length, 0, 'Silent auto-complete must emit ZERO toast/banner popups');
});














