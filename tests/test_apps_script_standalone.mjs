import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const CODE_GS_PATH = path.join(ROOT, 'apps_script', 'Code.gs');
const INDEX_HTML_PATH = path.join(ROOT, 'apps_script', 'Index.html');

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
        return {
          _file: name,
          setTitle(t) { title = t; return this; },
          setXFrameOptionsMode(m) { xframe = m; return this; },
          addMetaTag(k, v) { meta.push({ k, v }); return this; },
          getTitle: () => title,
          getXFrameOptionsMode: () => xframe,
          getMetaTags: () => meta,
        };
      },
      createHtmlOutput: (html) => ({
        _html: html,
        setTitle() { return this; },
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

  // Search merges Anikoto + Kitsu
  const search1 = sandbox.watchSearchAnime('Sakamoto Days', 5);
  assert.equal(search1.ok, true);
  assert.equal(search1.provider, 'anikoto');
  assert.equal(search1.results[0].slug, 'sakamoto-days-sfdxz');
  assert.ok(search1.results[0].synopsis.includes('convenience store'));

  // Search cache hit
  const callsAfterSearch1 = fetchedUrls.length;
  const searchCached = sandbox.watchSearchAnime('Sakamoto Days', 5);
  assert.equal(searchCached.results.length, 1);
  assert.equal(fetchedUrls.length, callsAfterSearch1);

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
});
