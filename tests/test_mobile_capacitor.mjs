import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const CODE_GS_PATH = path.join(ROOT, 'apps_script', 'Code.gs');
const MOBILE_DIR = path.join(ROOT, 'mobile');
const MOBILE_HTML_PATH = path.join(MOBILE_DIR, 'www', 'index.html');
const MOBILE_BRIDGE_PATH = path.join(MOBILE_DIR, 'www', 'mobile-bridge.js');

function createAppsScriptBridgeSandbox({ scriptProps = {}, userProps = {}, sheetRows = null } = {}) {
  const logs = [];
  const propsStore = { ...scriptProps };
  const userPropsStore = { ...userProps };
  const cacheStore = new Map();

  const grid =
    sheetRows ||
    (() => {
      const rows = Array.from({ length: 78 }, () => Array(16).fill(''));
      rows[4] = ['1', '0', '', '5', '', '2.0', '', '1', '', '9.0'];
      rows[7] = [
        'Name',
        'Cover',
        'Status',
        'Ep Now',
        'Ep Total',
        'Progress',
        'Spark',
        'Genre',
        'Platform',
        'Rating',
        'Notes',
        'Franchise',
        'Poster',
        'Synopsis',
        'Year',
        'Source',
      ];
      rows[8] = [
        'Black Clover',
        '=MAP(A9:A77)',
        'Ongoing',
        '5',
        '170',
        '=IFERROR(D9/E9,0)',
        '=SPARKLINE(D9)',
        'Action, Fantasy',
        'Crunchyroll',
        '8.9',
        'Elf Arc',
        'Black Clover',
        'https://img.test/asta.jpg',
        'Asta seeks the Wizard King title.',
        '2017',
        'https://anikoto.cz/watch/black-clover',
      ];
      return rows;
    })();

  const makeRange = (row, col, numRows = 1, numCols = 1) => {
    if (typeof row === 'string') {
      const m = row.match(/^([A-Z]+)(\d+)$/i);
      if (m) {
        const c = m[1].toUpperCase().charCodeAt(0) - 64;
        const r = Number(m[2]);
        return {
          getFormula: () => String((grid[r - 1] && grid[r - 1][c - 1]) || ''),
          getDisplayValue: () => String((grid[r - 1] && grid[r - 1][c - 1]) || ''),
          getValue: () => (grid[r - 1] && grid[r - 1][c - 1]) ?? '',
        };
      }
      return { getFormula: () => '', getDisplayValue: () => '', getValue: () => '' };
    }
    return {
      getFormula: () => String((grid[row - 1] && grid[row - 1][col - 1]) || ''),
      getFormulas: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => String((grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) || ''))
        ),
      getValues: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => (grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? '')
        ),
      getDisplayValues: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => String((grid[row - 1 + r] && grid[row - 1 + r][col - 1 + c]) ?? ''))
        ),
      setValue: (v) => {
        if (grid[row - 1]) grid[row - 1][col - 1] = v;
      },
      setFormula: (f) => {
        if (grid[row - 1]) grid[row - 1][col - 1] = f;
      },
      setValues: (vals) => {
        vals.forEach((rVals, rOff) => {
          rVals.forEach((v, cOff) => {
            if (grid[row - 1 + rOff]) grid[row - 1 + rOff][col - 1 + cOff] = v;
          });
        });
      },
      clearContent: () => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            if (grid[row - 1 + r]) grid[row - 1 + r][col - 1 + c] = '';
          }
        }
      },
    };
  };

  const sheetMock = {
    getName: () => 'Anime Watchlist',
    getLastRow: () => grid.length,
    getRange: makeRange,
  };

  const makePropsApi = (store) => ({
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => {
      store[k] = String(v);
    },
    setProperties: (obj) => {
      Object.entries(obj).forEach(([k, v]) => {
        store[k] = String(v);
      });
    },
    deleteProperty: (k) => {
      delete store[k];
    },
  });

  const sandbox = {
    console,
    Buffer,
    TextDecoder,
    TextEncoder,
    Logger: { log: (msg) => logs.push(String(msg)) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: () => [],
      base64EncodeWebSafe: (s) => Buffer.from(String(s)).toString('base64url'),
      base64Decode: (b) => Array.from(Buffer.from(b, 'base64')),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, v),
        remove: (k) => cacheStore.delete(k),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => makePropsApi(propsStore),
      getUserProperties: () => makePropsApi(userPropsStore),
    },
    UrlFetchApp: {
      fetch: () => ({ getResponseCode: () => 404, getContentText: () => '', getHeaders: () => ({}) }),
      fetchAll: () => [],
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile: (name) => ({
        _file: name,
        setTitle() {
          return this;
        },
        setFaviconUrl() {
          return this;
        },
        setXFrameOptionsMode() {
          return this;
        },
        addMetaTag() {
          return this;
        },
      }),
      createHtmlOutput: (html) => ({
        _html: html,
        setTitle() {
          return this;
        },
        setFaviconUrl() {
          return this;
        },
        setXFrameOptionsMode() {
          return this;
        },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (txt) => ({
        _txt: txt,
        _mime: null,
        setMimeType(m) {
          this._mime = m;
          return this;
        },
        getMimeType() {
          return this._mime;
        },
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
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getId: () => 'sheet-mobile-test',
        getSheetByName: (name) => (name === 'Anime Watchlist' ? sheetMock : null),
      }),
      flush: () => {},
    },
  };

  vm.runInNewContext(fs.readFileSync(CODE_GS_PATH, 'utf8'), sandbox, { filename: 'apps_script/Code.gs' });
  return { sandbox, logs, propsStore, userPropsStore, grid };
}

function loadMobileBridgeContext({ plugins = {}, storage = {}, fetchImpl = null } = {}) {
  const lsStore = new Map(Object.entries(storage));
  const win = {
    URL,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => lsStore.set(k, String(v)),
      removeItem: (k) => lsStore.delete(k),
    },
    fetch: fetchImpl,
    Capacitor: plugins.Capacitor || null,
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(fs.readFileSync(MOBILE_BRIDGE_PATH, 'utf8'), win, {
    filename: 'mobile/www/mobile-bridge.js',
  });
  if (Object.keys(plugins).length) {
    win.__OmniverseMobileTestHooks.setPluginOverrides(plugins);
  }
  return { win, lsStore };
}

test('Mobile web bundle JS and Code.gs pass syntax checks cleanly', () => {
  const codeGs = fs.readFileSync(CODE_GS_PATH, 'utf8');
  new vm.Script(codeGs, { filename: 'apps_script/Code.gs' });

  const bridgeJs = fs.readFileSync(MOBILE_BRIDGE_PATH, 'utf8');
  new vm.Script(bridgeJs, { filename: 'mobile/www/mobile-bridge.js' });

  const mobileHtml = fs.readFileSync(MOBILE_HTML_PATH, 'utf8');
  const scripts = [...mobileHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2, 'Expected inline scripts in mobile/www/index.html');
  scripts.forEach((m, idx) => {
    new vm.Script(m[1], { filename: `mobile_www_script_${idx + 1}.js` });
  });
});

test('Code.gs JSON API bridge enforces MOBILE_API_KEY auth while keeping HTML doGet intact', () => {
  const { sandbox, logs, propsStore } = createAppsScriptBridgeSandbox();
  const secret = 'astra-grimoire-5-leaf-999';

  // 1. Set MOBILE_API_KEY without logging or exposing secret
  const setRes = sandbox.setMobileApiKey(secret);
  assert.equal(setRes.ok, true);
  assert.equal(setRes.configured, true);
  assert.equal(propsStore.MOBILE_API_KEY, secret);
  assert.equal(JSON.stringify(setRes).includes(secret), false);
  assert.equal(logs.join('\n').includes(secret), false);

  // 2. HTML doGet() still works normally without API key
  const htmlOut = sandbox.doGet({});
  assert.equal(htmlOut._file, 'Index');

  // 3. Missing API key on JSON doGet & doPost -> 401
  const missingGet = JSON.parse(sandbox.doGet({ parameter: { mode: 'json', action: 'diagnostics' } }).getContent());
  assert.equal(missingGet.ok, false);
  assert.equal(missingGet.status_code, 401);

  const missingPost = JSON.parse(
    sandbox.doPost({ postData: { contents: JSON.stringify({ action: 'bootstrap' }) } }).getContent()
  );
  assert.equal(missingPost.ok, false);
  assert.equal(missingPost.status_code, 401);

  // 4. Invalid API key -> 403
  const badKeyPost = JSON.parse(
    sandbox
      .doPost({
        headers: { 'X-Api-Key': 'wrong-secret' },
        postData: { contents: JSON.stringify({ action: 'bootstrap' }) },
      })
      .getContent()
  );
  assert.equal(badKeyPost.ok, false);
  assert.equal(badKeyPost.status_code, 403);

  // 5. Valid X-Api-Key header unlocks JSON endpoints and never leaks secret in diagnostics
  const diagOut = sandbox.doGet({
    headers: { 'X-Api-Key': secret },
    parameter: { mode: 'json', action: 'runBackendDiagnostics' },
  });
  assert.equal(diagOut.getMimeType(), 'JSON');
  const diagJson = JSON.parse(diagOut.getContent());
  assert.equal(diagJson.ok, true);
  assert.equal(JSON.stringify(diagJson).includes(secret), false);

  // 6. Valid apiKey body param works for bootstrap, proxy config, and userWatchState
  const bootJson = JSON.parse(
    sandbox
      .doPost({
        postData: { contents: JSON.stringify({ action: 'getAppBootstrapData', apiKey: secret }) },
      })
      .getContent()
  );
  assert.equal(bootJson.ok, true);
  assert.equal(bootJson.records[0].name, 'Black Clover');

  const saveProxyJson = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            action: 'saveWatchProxyConfig',
            args: ['https://omniverse-proxy.workers.dev', 'tok-123456'],
            apiKey: secret,
          }),
        },
      })
      .getContent()
  );
  assert.equal(saveProxyJson.ok, true);
  assert.equal(saveProxyJson.configured, true);

  const getProxyJson = JSON.parse(
    sandbox
      .doPost({
        headers: { 'x-api-key': secret },
        postData: { contents: JSON.stringify({ action: 'getWatchProxyConfig' }) },
      })
      .getContent()
  );
  assert.equal(getProxyJson.proxyUrl, 'https://omniverse-proxy.workers.dev');

  const saveWsJson = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            action: 'saveUserWatchState',
            args: [{ playerPrefs: { audio: 'dub', captionsEnabled: true, playbackSpeed: 1.25 } }],
            apiKey: secret,
          }),
        },
      })
      .getContent()
  );
  assert.equal(saveWsJson.ok, true);

  const getWsJson = JSON.parse(
    sandbox.doGet({ parameter: { mode: 'json', action: 'getUserWatchState', apiKey: secret } }).getContent()
  );
  assert.equal(getWsJson.playerPrefs.audio, 'dub');
  assert.equal(getWsJson.playerPrefs.playbackSpeed, 1.25);

  // 7. CRUD add / update / delete via JSON bridge (respects Col B/F/G protection & Row 9-77)
  const addJson = JSON.parse(
    sandbox
      .doPost({
        headers: { 'X-Api-Key': secret },
        postData: {
          contents: JSON.stringify({
            action: 'addAnime',
            args: [{ name: 'Frieren', status: 'Completed', episode_watching_now: 28, episodes_in_season: 28 }],
          }),
        },
      })
      .getContent()
  );
  assert.equal(addJson.ok, true);
  assert.equal(addJson.record.name, 'Frieren');

  // 8. clearMobileApiKey removes protection cleanly
  const clearRes = sandbox.clearMobileApiKey();
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.configured, false);
  const openBoot = JSON.parse(
    sandbox.doPost({ postData: { contents: JSON.stringify({ action: 'bootstrap' }) } }).getContent()
  );
  assert.equal(openBoot.ok, true);
});

test('MobileApiClient routes payloads via CapacitorHttp (with 302 redirect) and fetch fallback', async () => {
  const capCalls = [];
  const capHttpMock = {
    request: async (req) => {
      capCalls.push(req);
      if (req.method === 'POST') {
        return {
          status: 302,
          headers: { Location: 'https://script.googleusercontent.com/macros/echo?lib=test' },
          data: '',
        };
      }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { ok: true, status: 'healthy', sheet: { tab_name: 'Anime Watchlist' }, capacity: { used_slots: 12, total_slots: 69 } },
      };
    },
  };

  const { win } = loadMobileBridgeContext({
    plugins: {
      Capacitor: { isNativePlatform: () => true, Plugins: { CapacitorHttp: capHttpMock } },
      CapacitorHttp: capHttpMock,
    },
  });

  win.MobileApiClient.saveConfig('https://script.google.com/macros/s/AKfycbTest123/exec', 'mob-secret-1');
  const diag = await win.MobileApiClient.testConnection();
  assert.equal(diag.ok, true);
  assert.equal(diag.sheetName, 'Anime Watchlist');
  assert.equal(capCalls.length, 2);
  assert.equal(capCalls[0].method, 'POST');
  assert.equal(capCalls[0].headers['X-Api-Key'], 'mob-secret-1');
  assert.equal(capCalls[0].data.action, 'runBackendDiagnostics');
  assert.equal(capCalls[0].data.apiKey, 'mob-secret-1');
  assert.equal(capCalls[1].method, 'GET');

  // Desktop/browser fetch fallback
  const fetchCalls = [];
  const { win: webWin } = loadMobileBridgeContext({
    storage: {
      lucifer_mobile_exec_url: 'https://script.google.com/macros/s/AKfycbTest123/exec',
      lucifer_mobile_api_key: 'web-secret-2',
    },
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        status: 200,
        url,
        text: async () => JSON.stringify({ ok: true, servers: [{ server_label: 'HD-1', hls_url: 'https://cdn.test/m.m3u8' }] }),
      };
    },
  });

  const resolved = await webWin.MobileApiClient.invoke('watchResolveEpisode', ['black-clover', 1, 'sub', 'Black Clover', {}]);
  assert.equal(resolved.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.redirect, 'follow');
  assert.equal(fetchCalls[0].init.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.equal(fetchCalls[0].init.headers['X-Api-Key'], undefined, 'browser fetch must not send X-Api-Key (CORS preflight)');
  assert.equal(fetchCalls[0].init.headers['X-Session-Token'], undefined, 'browser fetch must not send X-Session-Token (CORS preflight)');
  const sentBody = JSON.parse(fetchCalls[0].init.body);
  assert.equal(sentBody.action, 'watchResolveEpisode');
  assert.deepEqual(sentBody.args, ['black-clover', 1, 'sub', 'Black Clover', {}]);
  assert.equal(sentBody.apiKey, 'web-secret-2');
});

test('MobileNativeUX wires ScreenOrientation + StatusBar fullscreen and hardware Back button priority', async () => {
  const events = [];
  let registeredBackCb = null;

  const plugins = {
    ScreenOrientation: {
      lock: async (opts) => events.push(`orient:lock:${opts.orientation}`),
      unlock: async () => events.push('orient:unlock'),
    },
    StatusBar: {
      hide: async () => events.push('statusbar:hide'),
      show: async () => events.push('statusbar:show'),
    },
    App: {
      addListener: async (ev, cb) => {
        events.push(`app:listen:${ev}`);
        if (ev === 'backButton') registeredBackCb = cb;
        return { remove: () => events.push('app:remove') };
      },
      exitApp: () => events.push('app:exit'),
    },
  };

  const { win } = loadMobileBridgeContext({ plugins });

  const locked = await win.MobileNativeUX.enterLandscapeFullscreen();
  assert.equal(locked, true);
  await win.MobileNativeUX.exitLandscapeFullscreen();
  assert.deepEqual(events, ['orient:lock:landscape', 'statusbar:hide', 'orient:unlock', 'statusbar:show']);

  // Back button priority chain: Fullscreen -> Player -> Detail -> Search -> Sub-view -> Exit
  const uiState = { fullscreen: true, player: true, detail: true, search: true, subview: true };
  await win.MobileNativeUX.bindBackButton({
    isFullscreen: () => uiState.fullscreen,
    exitFullscreen: () => {
      uiState.fullscreen = false;
      events.push('back:exitFullscreen');
    },
    isPlayerOpen: () => uiState.player,
    closePlayer: () => {
      uiState.player = false;
      events.push('back:closePlayer');
    },
    isDetailOpen: () => uiState.detail,
    closeDetail: () => {
      uiState.detail = false;
      events.push('back:closeDetail');
    },
    isSearchOpen: () => uiState.search,
    closeSearch: () => {
      uiState.search = false;
      events.push('back:closeSearch');
    },
    canGoBack: () => uiState.subview,
    applyBack: () => {
      uiState.subview = false;
      events.push('back:home');
    },
  });

  assert.equal(typeof registeredBackCb, 'function');
  for (let i = 0; i < 6; i++) registeredBackCb();

  assert.deepEqual(events.slice(4), [
    'app:listen:backButton',
    'back:exitFullscreen',
    'back:closePlayer',
    'back:closeDetail',
    'back:closeSearch',
    'back:home',
    'app:exit',
  ]);
});

test('Capacitor Android project, Manifest, WebChromeClient, Asta icons, and GitHub Actions APK workflow are configured', () => {
  const capCfg = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'capacitor.config.json'), 'utf8'));
  assert.equal(capCfg.appId, 'com.lucifer.omniverse');
  assert.equal(capCfg.appName, 'Lucifer Omniverse');

  const manifest = fs.readFileSync(
    path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.ok(manifest.includes('android:configChanges="orientation|screenSize|screenLayout|keyboardHidden|uiMode"'));
  assert.ok(manifest.includes('android:hardwareAccelerated="true"'));

  const mainActivity = fs.readFileSync(
    path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActivity.includes('onShowCustomView'));
  assert.ok(mainActivity.includes('onHideCustomView'));

  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'assets', 'asta-source.png')));
  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi', 'ic_launcher.png')));
  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi', 'ic_launcher_foreground.png')));
  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'res', 'drawable', 'splash.png')));
  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'www', 'assets', 'asta-192.png')));
  assert.ok(fs.existsSync(path.join(MOBILE_DIR, 'www', 'assets', 'og-banner.png')));
  assert.equal(
    fs.existsSync(path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'res', 'drawable-v24', 'ic_launcher_foreground.xml')),
    false
  );

  const mobileHtml = fs.readFileSync(MOBILE_HTML_PATH, 'utf8');
  const headSection = mobileHtml.split('</head>')[0];
  [
    '<meta property="og:type" content="website" />',
    '<meta property="og:url" content="https://lucifertheking9420.github.io/lucifer_omniverse/" />',
    '<meta property="og:title" content="Lucifer Omniverse" />',
    '<meta property="og:description" content="Personal Anime OTT &amp; Tracker — Top 10 Discover charts, multi-user Leaderboard, and ad-free streaming." />',
    '<meta property="og:image" content="https://lucifertheking9420.github.io/lucifer_omniverse/assets/og-banner.png" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    '<meta name="twitter:title" content="Lucifer Omniverse" />',
    '<meta name="twitter:description" content="Personal Anime OTT &amp; Tracker — Top 10 Discover charts, multi-user Leaderboard, and ad-free streaming." />',
    '<meta name="twitter:image" content="https://lucifertheking9420.github.io/lucifer_omniverse/assets/og-banner.png" />',
  ].forEach((tag) => {
    assert.ok(headSection.includes(tag), `Expected meta tag in <head>: ${tag}`);
  });
  [
    'id="tap-zone-left"',
    'id="tap-zone-center"',
    'id="tap-zone-right"',
    'id="seek-slider"',
    'id="time-readout"',
    'id="player-overlay-prev-ep"',
    'id="player-overlay-next-ep"',
    'id="ctrl-mute-btn"',
    'id="ctrl-cc-btn"',
    'id="ctrl-settings-btn"',
    'id="ctrl-fs-btn"',
    'MobileNativeUX.enterLandscapeFullscreen',
    'MobileNativeUX.exitLandscapeFullscreen',
    'body.watch-player-open .nav-fab',
    '.player-stage:not(.is-fullscreen):not(.is-css-fullscreen):not(.is-css-landscape):not(.is-screen-locked) .player-top-overlay',
  ].forEach((token) => {
    assert.ok(mobileHtml.includes(token), `Expected YouTube player token in mobile/www/index.html: ${token}`);
  });

  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-android-apk.yml'), 'utf8');
  assert.ok(workflow.includes('npm ci'));
  assert.ok(workflow.includes('npx cap sync android'));
  assert.ok(workflow.includes('./gradlew assembleDebug'));
  assert.ok(workflow.includes('lucifer-omniverse.apk'));

  // OTA GitHub Pages workflow + Capacitor server.url + MainActivity WebView media compatibility
  assert.equal(capCfg.server.url, 'https://lucifertheking9420.github.io/lucifer_omniverse/');
  assert.ok(Array.isArray(capCfg.server.allowNavigation));
  assert.ok(capCfg.server.allowNavigation.includes('script.google.com'));
  assert.ok(capCfg.server.allowNavigation.includes('*.googleusercontent.com'));
  assert.ok(capCfg.server.allowNavigation.includes('*.workers.dev'));
  assert.ok(capCfg.server.allowNavigation.includes('megaplay.buzz'));

  assert.ok(mainActivity.includes('setMediaPlaybackRequiresUserGesture(false)'));
  assert.ok(mainActivity.includes('MIXED_CONTENT_ALWAYS_ALLOW'));
  assert.ok(mainActivity.includes('setAcceptThirdPartyCookies'));
  assert.ok(mainActivity.includes('shouldOverrideUrlLoading'));
  assert.ok(mainActivity.includes('"; wv)"'));

  const pagesWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy-web.yml'), 'utf8');
  assert.ok(pagesWorkflow.includes('apps_script/Index.html'));
  assert.ok(pagesWorkflow.includes('mobile/www/**'));
  assert.ok(pagesWorkflow.includes('node scripts/sync-web.mjs'));
  assert.ok(pagesWorkflow.includes('actions/deploy-pages@v4'));

  const mobilePkg = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'package.json'), 'utf8'));
  assert.ok(mobilePkg.dependencies['@capacitor/preferences']);
});

test('MobileApiClient persists all settings to @capacitor/preferences and restores across origin changes', async () => {
  const prefStore = new Map();
  const prefsMock = {
    get: async ({ key }) => ({ value: prefStore.has(key) ? prefStore.get(key) : null }),
    set: async ({ key, value }) => {
      prefStore.set(key, String(value));
    },
    remove: async ({ key }) => {
      prefStore.delete(key);
    },
  };

  const { win, lsStore } = loadMobileBridgeContext({
    plugins: {
      Capacitor: { isNativePlatform: () => true, Plugins: { Preferences: prefsMock } },
      Preferences: prefsMock,
    },
  });

  win.MobileApiClient.saveConfig('https://script.google.com/macros/s/AKfycbTest123/exec', 'mob-key-123');
  win.MobileApiClient.saveProxyConfig('https://lucifer-hls-proxy.lucifertheking9420.workers.dev', 'proxy-tok-999');
  win.MobileApiClient.saveTmdbKey('tmdb-abc-777');

  // Allow async Preferences.set promises to flush
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(prefStore.get('lucifer_mobile_exec_url'), 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(prefStore.get('lucifer_mobile_api_key'), 'mob-key-123');
  assert.equal(prefStore.get('lucifer_mobile_proxy_url'), 'https://lucifer-hls-proxy.lucifertheking9420.workers.dev');
  assert.equal(prefStore.get('lucifer_mobile_proxy_token'), 'proxy-tok-999');
  assert.equal(prefStore.get('lucifer_mobile_tmdb_api_key'), 'tmdb-abc-777');

  // Simulate origin change (fresh WebView with empty localStorage, same native SharedPreferences)
  lsStore.clear();
  win.__OmniverseMobileTestHooks.resetStateForTests();
  assert.equal(win.MobileApiClient.isConfigured(), false);

  const restored = await win.MobileApiClient.ready();
  assert.equal(restored.configured, true);
  assert.equal(restored.execUrl, 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(restored.apiKey, 'mob-key-123');
  assert.equal(restored.proxyUrl, 'https://lucifer-hls-proxy.lucifertheking9420.workers.dev');
  assert.equal(restored.proxyToken, 'proxy-tok-999');
  assert.equal(restored.tmdbApiKey, 'tmdb-abc-777');
  assert.equal(lsStore.get('lucifer_mobile_exec_url'), 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(lsStore.get('lucifer_mobile_proxy_token'), 'proxy-tok-999');
  assert.equal(lsStore.get('lucifer_mobile_tmdb_api_key'), 'tmdb-abc-777');
});

test('MobileApiClient HLS loader & fetch bypass prevent localhost URL rewrites and preserve Worker proxy', async () => {
  const fetchLogs = [];
  const capPatchedFetch = async (url) => {
    fetchLogs.push({ kind: 'capacitor', url: String(url) });
    return { status: 200, url: String(url), text: async () => '' };
  };
  const nativeWebFetch = async (url) => {
    fetchLogs.push({ kind: 'native', url: String(url) });
    return { status: 200, url: String(url), text: async () => '' };
  };

  function FakeNativeXhr() {}
  function FakePatchedXhr() {}
  const loaderCalls = [];
  function FakeBaseLoader() {}
  FakeBaseLoader.prototype.load = function (ctx, _cfg, cbs) {
    loaderCalls.push({
      url: ctx.url,
      usedNativeXhr: globalThis.XMLHttpRequest === FakeNativeXhr,
    });
    cbs.onSuccess({ url: 'https://localhost/fake-response', data: '#EXTM3U' }, {}, ctx, {});
  };
  FakeBaseLoader.prototype.destroy = function () {};
  FakeBaseLoader.prototype.abort = function () {};

  const lsStore = new Map();
  const win = {
    URL,
    location: { origin: 'https://lucifertheking9420.github.io', pathname: '/lucifer_omniverse/' },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => lsStore.set(k, String(v)),
      removeItem: (k) => lsStore.delete(k),
    },
    fetch: capPatchedFetch,
    CapacitorWebFetch: nativeWebFetch,
    XMLHttpRequest: FakePatchedXhr,
    CapacitorWebXMLHttpRequest: { constructor: FakeNativeXhr },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(fs.readFileSync(MOBILE_BRIDGE_PATH, 'utf8'), win, {
    filename: 'mobile/www/mobile-bridge.js',
  });

  // 1. Media URLs bypass CapacitorHttp fetch patch, non-media still uses normal fetch
  await win.fetch('https://localhost/_capacitor_http_interceptor_?u=https%3A%2F%2Fcdn.test%2Fep1%2Fseg001.ts');
  await win.fetch('https://api.example.com/data.json');
  assert.equal(fetchLogs[0].kind, 'native');
  assert.equal(fetchLogs[0].url, 'https://cdn.test/ep1/seg001.ts');
  assert.equal(fetchLogs[1].kind, 'capacitor');

  // 2. resolveHlsRequestUrl rebases localhost / GitHub Pages relative paths to upstream & routes through Worker
  const resolvedSeg = win.MobileApiClient.resolveHlsRequestUrl(
    'https://localhost/seg-002.ts',
    {
      sourceUrl: 'https://cdn.example.com/streams/ep1/master.m3u8',
      proxyUrl: 'https://lucifer-hls-proxy.lucifertheking9420.workers.dev',
      proxyToken: 'tok-abc',
      referer: 'https://megaplay.buzz/',
      origin: 'https://megaplay.buzz',
      appOrigin: 'https://lucifertheking9420.github.io',
      appPathname: '/lucifer_omniverse/',
    }
  );
  const parsed = new URL(resolvedSeg);
  assert.equal(parsed.origin, 'https://lucifer-hls-proxy.lucifertheking9420.workers.dev');
  assert.equal(parsed.searchParams.get('url'), 'https://cdn.example.com/streams/ep1/seg-002.ts');
  assert.equal(parsed.searchParams.get('token'), 'tok-abc');
  assert.equal(parsed.searchParams.get('referer'), 'https://megaplay.buzz/');

  // 3. createHlsConfig loader restores response.url (never localhost) and uses FakeBaseLoader
  const hlsCfg = win.MobileApiClient.createHlsConfig({
    sourceUrl: 'https://cdn.example.com/streams/ep1/master.m3u8',
    proxyUrl: 'https://lucifer-hls-proxy.lucifertheking9420.workers.dev',
    proxyToken: 'tok-abc',
    BaseLoader: FakeBaseLoader,
  });
  const loader = new hlsCfg.loader({});
  let capturedRespUrl = null;
  loader.load(
    { url: 'https://lucifertheking9420.github.io/lucifer_omniverse/720p/index.m3u8', type: 'level' },
    {},
    { onSuccess: (resp) => { capturedRespUrl = resp.url; } }
  );
  assert.equal(loaderCalls.length, 1);
  assert.ok(loaderCalls[0].url.startsWith('https://lucifer-hls-proxy.lucifertheking9420.workers.dev/'));
  assert.ok(capturedRespUrl.startsWith('https://lucifer-hls-proxy.lucifertheking9420.workers.dev/'));
});

test('MobileApiClient handles multi-hop 302 redirects, falls back to fetch on CapacitorHttp transport errors, and preserves credentials on failure', async () => {
  const prefStore = new Map();
  const prefsMock = {
    get: async ({ key }) => ({ value: prefStore.has(key) ? prefStore.get(key) : null }),
    set: async ({ key, value }) => { prefStore.set(key, String(value)); },
    remove: async ({ key }) => { prefStore.delete(key); },
  };
  let capShouldFailTransport = false;
  const capCalls = [];
  const capHttpMock = {
    request: async (req) => {
      capCalls.push(req);
      if (capShouldFailTransport) {
        throw new Error('java.net.SocketTimeoutException: timeout');
      }
      if (req.method === 'POST') {
        assert.equal(req.disableRedirects, true);
        return { status: 302, headers: { Location: '/macros/echo?step=1' }, data: '' };
      }
      if (req.url.includes('step=1')) {
        return { status: 302, headers: { Location: 'https://script.googleusercontent.com/macros/echo?final=1' }, data: '' };
      }
      return { status: 200, headers: { 'content-type': 'application/json' }, data: { ok: true, records: [{ name: 'Naruto' }] } };
    },
  };

  let fetchCalls = 0;
  let fetchShouldFail = false;
  const { win, lsStore } = loadMobileBridgeContext({
    plugins: {
      Capacitor: { isNativePlatform: () => true, Plugins: { CapacitorHttp: capHttpMock, Preferences: prefsMock } },
      CapacitorHttp: capHttpMock,
      Preferences: prefsMock,
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      if (fetchShouldFail) {
        return { status: 401, url: 'https://script.google.com/exec', text: async () => JSON.stringify({ ok: false, status_code: 401, error: 'bad key' }) };
      }
      return { status: 200, url: 'https://script.googleusercontent.com/echo', text: async () => JSON.stringify({ ok: true, fallback: true }) };
    },
  });

  win.MobileApiClient.saveConfig('https://script.google.com/macros/s/AKfycbTest123/exec', 'keep-me-key');
  win.MobileApiClient.saveProxyConfig('https://lucifer-hls-proxy.lucifertheking9420.workers.dev', 'keep-proxy-tok');

  // 1. Multi-hop 302 chain resolves cleanly
  const res1 = await win.MobileApiClient.invoke('bootstrap', []);
  assert.equal(res1.ok, true);
  assert.equal(capCalls.length, 3);
  assert.equal(capCalls[2].url, 'https://script.googleusercontent.com/macros/echo?final=1');

  // 2. CapacitorHttp SocketTimeoutException falls back to fetch
  capShouldFailTransport = true;
  const res2 = await win.MobileApiClient.invoke('bootstrap', []);
  assert.equal(res2.ok, true);
  assert.equal(res2.fallback, true);
  assert.equal(fetchCalls, 1);

  // 3. Even if both fail (e.g. 401), stored credentials are NEVER wiped
  fetchShouldFail = true;
  await assert.rejects(() => win.MobileApiClient.invoke('bootstrap', []), /Auth failed \(401\)/);
  assert.equal(win.MobileApiClient.getConfig().execUrl, 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(win.MobileApiClient.getConfig().apiKey, 'keep-me-key');
  assert.equal(win.MobileApiClient.getProxyConfig().proxyToken, 'keep-proxy-tok');
  assert.equal(lsStore.get('lucifer_mobile_exec_url'), 'https://script.google.com/macros/s/AKfycbTest123/exec');
});

test('Status bar inset sync (--status-bar-height / --safe-top) clears headers, banners, modals & player drawer across portrait and fullscreen transitions', async () => {
  const cssVars = new Map();
  const docAttrs = new Map();
  const docMock = {
    documentElement: {
      style: {
        setProperty: (k, v) => cssVars.set(k, v),
      },
      setAttribute: (k, v) => docAttrs.set(k, v),
      removeAttribute: (k) => docAttrs.delete(k),
    },
  };
  const win = {
    URL,
    setTimeout,
    clearTimeout,
    document: docMock,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        StatusBar: { hide: async () => {}, show: async () => {} },
        ScreenOrientation: { lock: async () => {}, unlock: async () => {} },
      },
    },
    OmniverseAndroid: {
      hasMeasuredInsets: () => true,
      isStatusBarVisible: () => true,
      getStatusBarHeight: () => 38,
      getBottomInsetHeight: () => 24,
    },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(fs.readFileSync(MOBILE_BRIDGE_PATH, 'utf8'), win, {
    filename: 'mobile/www/mobile-bridge.js',
  });

  // Initial load reads native 38dp status bar and 24dp nav bar
  assert.equal(cssVars.get('--status-bar-height'), '38px');
  assert.equal(cssVars.get('--nav-bar-height'), '24px');
  assert.equal(docAttrs.has('data-status-bar-hidden'), false);

  // Entering landscape fullscreen clears --status-bar-height to 0px
  await win.MobileNativeUX.enterLandscapeFullscreen();
  assert.equal(cssVars.get('--status-bar-height'), '0px');
  assert.equal(docAttrs.get('data-status-bar-hidden'), 'true');

  // Exiting landscape fullscreen restores native 38px clearance
  await win.MobileNativeUX.exitLandscapeFullscreen();
  assert.equal(cssVars.get('--status-bar-height'), '38px');
  assert.equal(docAttrs.has('data-status-bar-hidden'), false);

  // Verify MainActivity.java and mobile/www/index.html wire safe-top everywhere
  const mainActivity = fs.readFileSync(
    path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActivity.includes('setOnApplyWindowInsetsListener'));
  assert.ok(mainActivity.includes('setDecorFitsSystemWindows(getWindow(), false)'));
  assert.ok(mainActivity.includes('Color.BLACK'));
  assert.ok(mainActivity.includes('BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE'));
  assert.ok(mainActivity.includes('OmniverseAndroid'));
  assert.ok(mainActivity.includes('__omniverseApplyNativeInsets'));

  const mobileHtml = fs.readFileSync(MOBILE_HTML_PATH, 'utf8');
  [
    '--status-bar-height: 36px;',
    '--safe-top: max(env(safe-area-inset-top, 0px), var(--status-bar-height, 0px));',
    'padding-top: calc(var(--safe-top, 36px) + 8px);',
    'padding-top: max(12px, env(safe-area-inset-top));',
    'padding-top: max(12px, var(--safe-top));',
    'html.player-open,',
    'body.player-open {',
    'height: 100dvh !important;',
    'overscroll-behavior: none !important;',
    'padding: 2px 2px calc(16px + env(safe-area-inset-bottom));',
    'height: 2.5px;',
    'body.has-mini-resume .app-shell',
    'backdrop-filter: blur(18px) saturate(140%);',
    'padding: calc(10px + var(--safe-top)) 12px 10px;',
    'padding-top: max(12px, var(--safe-top));',
  ].forEach((token) => {
    assert.ok(mobileHtml.includes(token), `Expected safe-top CSS token in mobile/www/index.html: ${token}`);
  });
  assert.ok(!mobileHtml.includes('margin: 0 -14px;'), 'watch-topbar must not use negative horizontal margins that clip on mobile');
  assert.ok(mobileHtml.includes('.watch-topbar-actions #watch-close-x'), 'close button should stay pinned right without flex-end left clipping');

  // Verify consistent debug keystore step in APK workflow & direct-to-phone script
  const apkWf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-android-apk.yml'), 'utf8');
  assert.ok(apkWf.includes('ANDROID_DEBUG_KEYSTORE_BASE64'));
  assert.ok(apkWf.includes('debug.keystore'));

  const phoneScript = fs.readFileSync(path.join(MOBILE_DIR, 'scripts', 'push-and-sync-phone.sh'), 'utf8');
  assert.ok(phoneScript.includes('install -r'));
  assert.ok(phoneScript.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE'));
  assert.ok(phoneScript.includes('am force-stop'));
  assert.ok(phoneScript.includes('clasp'));
  assert.ok(phoneScript.includes('Deploy Live Web UI (GitHub Pages)'));
});

test('Multi-user Google Sign-In, App Users registry, per-user tab isolation, PROXY_TOKEN guard & Block/Unblock', () => {
  const sheets = new Map();
  const makeSheetObj = (name, initialRows = null) => {
    const rows = initialRows || Array.from({ length: 78 }, () => Array(16).fill(''));
    let hidden = false;
    const ensureRow = (rIdx) => {
      while (rows.length <= rIdx) rows.push(Array(16).fill(''));
    };
    const makeRng = (row, col, numRows = 1, numCols = 1) => {
      if (typeof row === 'string') {
        const m = row.match(/^([A-Z]+)(\d+)$/i);
        const c = m ? m[1].toUpperCase().charCodeAt(0) - 64 : 1;
        const r = m ? Number(m[2]) : 1;
        return {
          getFormula: () => String((rows[r - 1] && rows[r - 1][c - 1]) || ''),
          getDisplayValue: () => String((rows[r - 1] && rows[r - 1][c - 1]) || ''),
          getValue: () => (rows[r - 1] && rows[r - 1][c - 1]) ?? '',
          setValue: (v) => { ensureRow(r - 1); rows[r - 1][c - 1] = v; },
        };
      }
      return {
        getFormula: () => String((rows[row - 1] && rows[row - 1][col - 1]) || ''),
        getFormulas: () =>
          Array.from({ length: numRows }, (_, r) =>
            Array.from({ length: numCols }, (_, c) => String((rows[row - 1 + r] && rows[row - 1 + r][col - 1 + c]) || ''))
          ),
        getValues: () =>
          Array.from({ length: numRows }, (_, r) =>
            Array.from({ length: numCols }, (_, c) => (rows[row - 1 + r] && rows[row - 1 + r][col - 1 + c]) ?? '')
          ),
        getDisplayValues: () =>
          Array.from({ length: numRows }, (_, r) =>
            Array.from({ length: numCols }, (_, c) => String((rows[row - 1 + r] && rows[row - 1 + r][col - 1 + c]) ?? ''))
          ),
        setValue: (v) => { ensureRow(row - 1); rows[row - 1][col - 1] = v; },
        setFormula: (f) => { ensureRow(row - 1); rows[row - 1][col - 1] = f; },
        setFormulas: (mat) => {
          mat.forEach((rv, ro) => {
            ensureRow(row - 1 + ro);
            rv.forEach((v, co) => { rows[row - 1 + ro][col - 1 + co] = v; });
          });
        },
        setValues: (mat) => {
          mat.forEach((rv, ro) => {
            ensureRow(row - 1 + ro);
            rv.forEach((v, co) => { rows[row - 1 + ro][col - 1 + co] = v; });
          });
        },
        setNumberFormat: () => {},
        setFontWeight: () => {},
        clearContent: () => {
          for (let r = 0; r < numRows; r++) {
            for (let c = 0; c < numCols; c++) {
              if (rows[row - 1 + r]) rows[row - 1 + r][col - 1 + c] = '';
            }
          }
        },
      };
    };
    return {
      _rows: rows,
      _isHidden: () => hidden,
      getName: () => name,
      hideSheet: () => { hidden = true; },
      setFrozenRows: () => {},
      getLastRow: () => {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].some((v) => String(v || '').trim() !== '')) return i + 1;
        }
        return 1;
      },
      getRange: makeRng,
    };
  };

  const adminRows = Array.from({ length: 78 }, () => Array(16).fill(''));
  adminRows[3] = ['Total Seasons', 'Completed', '', 'Episodes', '', 'Hours', '', 'Active', '', 'Avg Rating'];
  adminRows[4] = ['=COUNTA(A9:A77)', '0', '', '=SUM(D9:D77)', '', '2.0', '', '1', '', '8.9'];
  adminRows[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  adminRows[8] = ['Black Clover', '=MAP(A9:A77)', 'Ongoing', '89', '170', '=IF(E9>0,D9/E9,0)', '=SPARKLINE(D9)', 'Action', 'Crunchyroll', '8.9', 'Elf', 'Black Clover', '', '', '2017', ''];
  sheets.set('Anime Watchlist', makeSheetObj('Anime Watchlist', adminRows));

  const propsStore = {
    GOOGLE_CLIENT_ID: 'web-client-123.apps.googleusercontent.com,android-client-456.apps.googleusercontent.com',
    ADMIN_EMAIL: 'owner@gmail.com',
    MOBILE_API_KEY: 'admin-mobile-key-999',
    WATCH_PROXY_URL: 'https://lucifer-hls-proxy.test.workers.dev',
    WATCH_PROXY_TOKEN: 'secret-proxy-tok-xyz',
    TMDB_API_KEY: 'secret-tmdb-key-abc',
  };
  const userPropsStore = {};
  const cacheStore = new Map();
  const makeProps = (store) => ({
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); },
    setProperties: (obj) => { Object.entries(obj).forEach(([k, v]) => { store[k] = String(v); }); },
    deleteProperty: (k) => { delete store[k]; },
  });

  const futureExp = String(Math.floor(Date.now() / 1000) + 3600);
  const pastExp = String(Math.floor(Date.now() / 1000) - 3600);
  const tokenPayloads = {
    'hdr.admin.sig': { iss: 'https://accounts.google.com', aud: 'web-client-123.apps.googleusercontent.com', exp: futureExp, email_verified: 'true', email: 'owner@gmail.com', name: 'Lucifer' },
    'hdr.alex.sig': { iss: 'https://accounts.google.com', aud: 'android-client-456.apps.googleusercontent.com', exp: futureExp, email_verified: true, email: 'alex.friend@gmail.com', name: 'Alex' },
    'hdr.badaud.sig': { iss: 'https://accounts.google.com', aud: 'wrong-client.apps.googleusercontent.com', exp: futureExp, email_verified: true, email: 'bad@gmail.com', name: 'Bad' },
    'hdr.expired.sig': { iss: 'https://accounts.google.com', aud: 'web-client-123.apps.googleusercontent.com', exp: pastExp, email_verified: true, email: 'exp@gmail.com', name: 'Exp' },
    'hdr.unver.sig': { iss: 'https://accounts.google.com', aud: 'web-client-123.apps.googleusercontent.com', exp: futureExp, email_verified: false, email: 'unv@gmail.com', name: 'Unv' },
  };

  const sandbox = {
    console,
    Date,
    JSON,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg, text) => [...crypto.createHash('sha256').update(String(text)).digest()],
      getUuid: () => crypto.randomUUID(),
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'owner@gmail.com' }),
      getActiveUser: () => ({ getEmail: () => '' }),
    },
    UrlFetchApp: {
      fetch: (url) => {
        const u = new URL(url);
        const tok = u.searchParams.get('id_token');
        const info = tokenPayloads[tok];
        if (!info) return { getResponseCode: () => 400, getContentText: () => '{"error":"invalid_token"}' };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(info) };
      },
    },
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getSheets: () => Array.from(sheets.values()),
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => {
          const s = makeSheetObj(n);
          sheets.set(n, s);
          return s;
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => makeProps(propsStore),
      getUserProperties: () => makeProps(userPropsStore),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
      }),
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => {
        const out = { _txt: txt, setMimeType() { return out; }, getContent() { return out._txt; } };
        return out;
      },
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutput: () => ({ setTitle() { return this; }, setXFrameOptionsMode() { return this; } }),
      createHtmlOutputFromFile: () => ({ setTitle() { return this; }, setXFrameOptionsMode() { return this; }, addMetaTag() { return this; } }),
    },
  };
  vm.runInNewContext(fs.readFileSync(CODE_GS_PATH, 'utf8'), sandbox, { filename: 'apps_script/Code.gs' });
  const callPost = (body, headers = {}) =>
    JSON.parse(sandbox.doPost({ headers, postData: { contents: JSON.stringify(body) } }).getContent());

  // 1. Unauthenticated rejected & getAuthConfig exposes safe public fields only
  const authCfg = callPost({ action: 'getAuthConfig' });
  assert.equal(authCfg.ok, true);
  assert.equal(authCfg.googleAuthEnabled, true);
  assert.equal(authCfg.googleWebClientId, 'web-client-123.apps.googleusercontent.com');
  assert.equal(authCfg.googleClientId, 'web-client-123.apps.googleusercontent.com');

  const unauth = callPost({ action: 'bootstrap' });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status_code, 401);

  // Verify MainActivity.java wires native Credential Manager & OmniverseGoogleAuth bridge
  const mainActivitySrc = fs.readFileSync(
    path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActivitySrc.includes('OmniverseGoogleAuth'));
  assert.ok(mainActivitySrc.includes('CredentialManager'));
  assert.ok(mainActivitySrc.includes('GetSignInWithGoogleOption'));
  assert.ok(mainActivitySrc.includes('GetGoogleIdOption'));
  assert.ok(mainActivitySrc.includes('setFilterByAuthorizedAccounts(false)'));
  assert.ok(mainActivitySrc.includes('openExternalUrl'));
  assert.ok(mainActivitySrc.includes('__omniverseOnNativeGoogleToken'));

  // 2. Bad aud / expired / unverified email rejected
  assert.equal(callPost({ action: 'authGoogleSignIn', idToken: 'hdr.badaud.sig' }).ok, false);
  assert.equal(callPost({ action: 'authGoogleSignIn', idToken: 'hdr.expired.sig' }).ok, false);
  assert.equal(callPost({ action: 'authGoogleSignIn', idToken: 'hdr.unver.sig' }).ok, false);

  // 3. New friend Gmail -> needsOnboarding: true
  const firstSignIn = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.alex.sig' });
  assert.equal(firstSignIn.ok, true);
  assert.equal(firstSignIn.needsOnboarding, true);
  assert.equal(firstSignIn.gmail, 'alex.friend@gmail.com');

  // 4. Complete onboarding -> provisions isolated tab + hidden App Users + SHA-256 sessionHash only
  const onboarded = callPost({ action: 'authCompleteOnboarding', idToken: 'hdr.alex.sig', displayName: 'Alex' });
  assert.equal(onboarded.ok, true);
  assert.equal(onboarded.user.role, 'user');
  assert.equal(onboarded.user.sheetName, 'Watchlist_Alex_alex_friend');
  const appUsersSheet = sheets.get('App Users');
  assert.ok(appUsersSheet, 'App Users tab must exist');
  assert.equal(appUsersSheet._isHidden(), true, 'App Users tab must be hidden');
  const storedHash = appUsersSheet._rows[1][9];
  assert.equal(storedHash, crypto.createHash('sha256').update(onboarded.sessionToken).digest('hex'));
  assert.notEqual(storedHash, onboarded.sessionToken);

  // Friend's tab must NOT contain admin's Black Clover row, and MUST have Row 9-77 F/G formulas
  const alexSheet = sheets.get('Watchlist_Alex_alex_friend');
  assert.ok(alexSheet);
  assert.equal(alexSheet._rows[8][0], '');
  assert.match(alexSheet._rows[8][5], /D9/);
  assert.match(alexSheet._rows[76][5], /D77/);

  // 5. Friend bootstrap is empty + cannot override sheetName + does NOT receive admin PROXY_TOKEN/TMDB_API_KEY
  const alexBoot = callPost({ action: 'bootstrap', sheetName: 'Anime Watchlist' }, { 'X-Session-Token': onboarded.sessionToken });
  assert.equal(alexBoot.ok, true);
  assert.equal(alexBoot.records.length, 0);
  const alexProxy = callPost({ action: 'getWatchProxyConfig' }, { 'X-Session-Token': onboarded.sessionToken });
  assert.equal(alexProxy.configured, false);
  assert.equal(alexProxy.proxyToken, '');
  assert.equal(alexProxy.restricted, true);
  const alexTmdb = callPost({ action: 'getMovieProviderConfig' }, { 'X-Session-Token': onboarded.sessionToken });
  assert.equal(alexTmdb.hasKey, false);
  assert.equal(alexTmdb.restricted, true);
  // Friend cannot call admin endpoints
  assert.equal(callPost({ action: 'listAppUsers' }, { 'X-Session-Token': onboarded.sessionToken }).status_code, 403);

  // 6. Friend writes "Solo Leveling" ONLY to Watchlist_Alex_alex_friend (admin Anime Watchlist stays Black Clover)
  const addFriend = callPost(
    { action: 'addAnime', sheetName: 'Anime Watchlist', name: 'Solo Leveling', status: 'Ongoing', episode_watching_now: 7, episodes_in_season: 12 },
    { 'X-Session-Token': onboarded.sessionToken }
  );
  assert.equal(addFriend.ok, true);
  const friendRowIdx = addFriend.record.row_number - 1;
  assert.equal(alexSheet._rows[friendRowIdx][0], 'Solo Leveling');
  assert.equal(sheets.get('Anime Watchlist')._rows[8][0], 'Black Clover');
  assert.equal(sheets.get('Anime Watchlist')._rows[friendRowIdx][0], '');

  // 7. Admin MOBILE_API_KEY still works & sees Black Clover + listAppUsers (without sessionHash)
  const adminUsers = callPost({ action: 'listAppUsers' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(adminUsers.ok, true);
  assert.equal(adminUsers.users.length, 1);
  assert.equal(adminUsers.users[0].gmail, 'alex.friend@gmail.com');
  assert.equal(adminUsers.users[0].sessionHash, undefined);
  const adminBoot = callPost({ action: 'bootstrap' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(adminBoot.records[0].name, 'Black Clover');

  // 8. Admin BLOCKS friend -> sessionHash cleared, active token dies instantly with 403 blocked, tab preserved!
  const blockRes = callPost(
    { action: 'setUserAccessStatus', gmail: 'alex.friend@gmail.com', status: 'Blocked' },
    { 'X-Api-Key': 'admin-mobile-key-999' }
  );
  assert.equal(blockRes.ok, true);
  assert.equal(appUsersSheet._rows[1][3], 'Blocked');
  assert.equal(appUsersSheet._rows[1][9], '');
  const blockedCall = callPost({ action: 'bootstrap' }, { 'X-Session-Token': onboarded.sessionToken });
  assert.equal(blockedCall.ok, false);
  assert.equal(blockedCall.status_code, 403);
  const blockedSignIn = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.alex.sig' });
  assert.equal(blockedSignIn.ok, false);
  assert.equal(blockedSignIn.code, 'blocked');
  assert.equal(alexSheet._rows[friendRowIdx][0], 'Solo Leveling');

  // 9. Admin UNBLOCKS friend -> friend signs in again and regains exact previous tab & progress!
  const unblockRes = callPost(
    { action: 'setUserAccessStatus', gmail: 'alex.friend@gmail.com', status: 'Active' },
    { 'X-Api-Key': 'admin-mobile-key-999' }
  );
  assert.equal(unblockRes.ok, true);
  const reSignIn = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.alex.sig' });
  assert.equal(reSignIn.ok, true);
  assert.equal(reSignIn.needsOnboarding, false);
  const reBoot = callPost({ action: 'bootstrap', bypassCache: true }, { 'X-Session-Token': reSignIn.sessionToken });
  assert.equal(reBoot.ok, true);
  assert.equal(reBoot.records[0].name, 'Solo Leveling');

  // 10. Manual edit of Status -> Blocked directly in App Users sheet kills active token immediately!
  appUsersSheet._rows[1][3] = 'Blocked';
  const manualBlocked = callPost({ action: 'bootstrap' }, { 'X-Session-Token': reSignIn.sessionToken });
  assert.equal(manualBlocked.ok, false);
  assert.equal(manualBlocked.code, 'blocked');
  assert.equal(manualBlocked.status_code, 403);
  assert.equal(appUsersSheet._rows[1][9], '');

  // 10b. Sprint v2 Admin controls: proxyAllowed opt-in, forceSignOut, peekUserWatchlist & Live Activity Feed
  callPost({ action: 'setUserAccessStatus', gmail: 'alex.friend@gmail.com', status: 'Active' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  const alexFresh = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.alex.sig' });
  assert.equal(alexFresh.ok, true);
  assert.equal(callPost({ action: 'getWatchProxyConfig' }, { 'X-Session-Token': alexFresh.sessionToken }).configured, false);
  const grantProxy = callPost({ action: 'setUserProxyAccess', gmail: 'alex.friend@gmail.com', allowed: true }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(grantProxy.ok, true);
  assert.equal(grantProxy.user.proxyAllowed, true);
  const grantedAlexProxy = callPost({ action: 'getWatchProxyConfig' }, { 'X-Session-Token': alexFresh.sessionToken });
  assert.equal(grantedAlexProxy.configured, true);
  assert.equal(grantedAlexProxy.proxyToken, '', 'non-admin must never receive raw master PROXY_TOKEN');
  // Non-admin RBAC lockdown on diagnostics, getUsers, and getFeedback (even if sheet role cell is tampered)
  const origAlexRole = appUsersSheet._rows[1][2];
  appUsersSheet._rows[1][2] = 'admin';
  for (const lockedAction of ['runBackendDiagnostics', 'diagnostics', 'getUsers', 'getFeedback']) {
    const denied = callPost({ action: lockedAction }, { 'X-Session-Token': alexFresh.sessionToken });
    assert.equal(denied.ok, false, `${lockedAction} must deny non-admin even with tampered sheet role`);
    assert.equal(denied.status_code, 403, `${lockedAction} must return 403`);
  }
  appUsersSheet._rows[1][2] = origAlexRole;

  const peekRes = callPost({ action: 'peekUserWatchlist', gmail: 'alex.friend@gmail.com' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(peekRes.ok, true);
  assert.equal(peekRes.readOnly, true);
  assert.equal(peekRes.records[0].name, 'Solo Leveling');

  const actFeed = callPost({ action: 'getAdminActivityFeed' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(actFeed.ok, true);
  assert.equal(actFeed.activity[0].currentAnime, 'Solo Leveling');
  assert.match(actFeed.activity[0].currentEpLabel, /Ep 7/);

  const fsoRes = callPost({ action: 'forceSignOutUser', gmail: 'alex.friend@gmail.com' }, { 'X-Api-Key': 'admin-mobile-key-999' });
  assert.equal(fsoRes.ok, true);
  assert.equal(appUsersSheet._rows[1][3], 'Active');
  assert.equal(appUsersSheet._rows[1][9], '');
  assert.equal(callPost({ action: 'bootstrap' }, { 'X-Session-Token': alexFresh.sessionToken }).status_code, 403);

  // 11. MobileApiClient clears session automatically on blocked 403
  let authErrCaught = null;
  const { win } = loadMobileBridgeContext({
    storage: {
      lucifer_mobile_exec_url: 'https://script.google.com/macros/s/AKfycbTest123/exec',
      lucifer_mobile_session_token: 'oms_live_token',
      lucifer_mobile_user_profile: JSON.stringify({ gmail: 'alex.friend@gmail.com', role: 'user' }),
    },
    fetchImpl: async (url) => ({
      status: 403,
      url,
      text: async () => JSON.stringify({ ok: false, status_code: 403, code: 'blocked', error: 'Access restricted by admin.' }),
    }),
  });
  win.__omniverseOnAuthError = (err) => { authErrCaught = err; };
  assert.equal(win.MobileApiClient.hasSession(), true);
  assert.throws(() => {
    win.__OmniverseMobileTestHooks.parseResponseData(
      JSON.stringify({ ok: false, status_code: 403, code: 'blocked', error: 'Access restricted by admin.' }),
      403,
      'https://script.google.com/macros/s/AKfycbTest123/exec',
      'https://script.google.com/macros/s/AKfycbTest123/exec'
    );
  }, /Access restricted by admin/);
  assert.equal(win.MobileApiClient.hasSession(), false);
  assert.equal(authErrCaught?.code, 'blocked');
});

test('Admin-first Google Sign-In auto-repairs drifted App Users row, skips onboarding, refuses blocking admin, and reports duplicate tabs without deleting them', () => {
  const code = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const sheets = new Map();
  const makeSheetObj = (name, initialRows = null) => {
    const rows = initialRows || Array.from({ length: 78 }, () => Array(16).fill(''));
    const ensureCell = (r, c) => {
      while (rows.length <= r) rows.push(Array(16).fill(''));
      while (rows[r].length <= c) rows[r].push('');
    };
    const makeRng = (r, c, nr = 1, nc = 1) => {
      if (typeof r === 'string') {
        const m = r.match(/^([A-Z]+)(\d+)$/i);
        const colIdx = m ? m[1].toUpperCase().charCodeAt(0) - 64 : 1;
        const rowIdx = m ? Number(m[2]) : 1;
        return {
          getFormula: () => { ensureCell(rowIdx - 1, colIdx - 1); const v = String(rows[rowIdx - 1][colIdx - 1] || ''); return v.startsWith('=') ? v : ''; },
          getDisplayValue: () => { ensureCell(rowIdx - 1, colIdx - 1); return String(rows[rowIdx - 1][colIdx - 1] ?? ''); },
          getValue: () => { ensureCell(rowIdx - 1, colIdx - 1); return rows[rowIdx - 1][colIdx - 1]; },
          setValue: (v) => { ensureCell(rowIdx - 1, colIdx - 1); rows[rowIdx - 1][colIdx - 1] = v; },
        };
      }
      return ({
      getValues: () =>
        Array.from({ length: nr }, (_, ri) =>
          Array.from({ length: nc }, (__, ci) => {
            ensureCell(r - 1 + ri, c - 1 + ci);
            return rows[r - 1 + ri][c - 1 + ci];
          })
        ),
      getDisplayValues: () =>
        Array.from({ length: nr }, (_, ri) =>
          Array.from({ length: nc }, (__, ci) => {
            ensureCell(r - 1 + ri, c - 1 + ci);
            const v = rows[r - 1 + ri][c - 1 + ci];
            return v === null || v === undefined ? '' : String(v);
          })
        ),
      getValue: () => { ensureCell(r - 1, c - 1); return rows[r - 1][c - 1]; },
      getFormula: () => { ensureCell(r - 1, c - 1); const v = String(rows[r - 1][c - 1] || ''); return v.startsWith('=') ? v : ''; },
      getFormulas: () =>
        Array.from({ length: nr }, (_, ri) =>
          Array.from({ length: nc }, (__, ci) => {
            ensureCell(r - 1 + ri, c - 1 + ci);
            const v = String(rows[r - 1 + ri][c - 1 + ci] || '');
            return v.startsWith('=') ? v : '';
          })
        ),
      getFormulaR1C1: () => '=IF(RC[1]>0, MIN(1, RC[-1]/RC[1]), 0)',
      setValue: (v) => { ensureCell(r - 1, c - 1); rows[r - 1][c - 1] = v; },
      setValues: (vals) => {
        vals.forEach((rowArr, ri) => rowArr.forEach((v, ci) => { ensureCell(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = v; }));
      },
      setFormula: (f) => { ensureCell(r - 1, c - 1); rows[r - 1][c - 1] = f; },
      setFormulas: (vals) => {
        vals.forEach((rowArr, ri) => rowArr.forEach((v, ci) => { ensureCell(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = v; }));
      },
      setFormulasR1C1: (vals) => {
        vals.forEach((rowArr, ri) => rowArr.forEach((v, ci) => { ensureCell(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = v; }));
      },
      setNumberFormat: () => {},
      setFontWeight: () => {},
      clearContent: () => {
        for (let ri = 0; ri < nr; ri++) for (let ci = 0; ci < nc; ci++) { ensureCell(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = ''; }
      },
    });
    };
    return {
      _rows: rows,
      getName: () => name,
      hideSheet: () => {},
      setFrozenRows: () => {},
      getLastRow: () => {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].some((v) => String(v || '').trim() !== '')) return i + 1;
        }
        return 1;
      },
      getRange: makeRng,
    };
  };

  const adminRows = Array.from({ length: 78 }, () => Array(16).fill(''));
  adminRows[3] = ['Total Seasons', 'Completed', '', 'Episodes', '', 'Hours', '', 'Active', '', 'Avg Rating'];
  adminRows[4] = ['=COUNTA(A9:A77)', '0', '', '=SUM(D9:D77)', '', '2.0', '', '1', '', '8.9'];
  adminRows[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  adminRows[8] = ['Black Clover', '=MAP(A9:A77)', 'Ongoing', '89', '170', '=IF(E9>0,D9/E9,0)', '=SPARKLINE(D9)', 'Action', 'Crunchyroll', '8.9', 'Elf', 'Black Clover', '', '', '2017', ''];
  sheets.set('Anime Watchlist', makeSheetObj('Anime Watchlist', adminRows));
  // Simulate a duplicate Watchlist_* tab previously created for admin email
  sheets.set('Watchlist_Owner_owner', makeSheetObj('Watchlist_Owner_owner'));
  // Simulate a friend tab that must NOT be flagged
  sheets.set('Watchlist_Alex_alex_friend', makeSheetObj('Watchlist_Alex_alex_friend'));

  // Simulate App Users row where admin was previously drifted to role='user', status='Blocked', sheetName='Watchlist_Owner_owner'
  const appUsersRows = Array.from({ length: 10 }, () => Array(13).fill(''));
  appUsersRows[0] = ['gmail', 'displayName', 'role', 'status', 'sheetName', 'proxyAllowed', 'currentAnime', 'currentEpLabel', 'lastWatchingAt', 'sessionHash', 'sessionExpiresAt', 'createdAt', 'lastActiveAt'];
  const driftedToken = 'oms_drifted_admin_tok';
  const driftedHash = crypto.createHash('sha256').update(driftedToken).digest('hex');
  const futureIso = new Date(Date.now() + 86400_000).toISOString();
  appUsersRows[1] = ['owner@gmail.com', 'Owner', 'user', 'Blocked', 'Watchlist_Owner_owner', 'Off', '', '', '', driftedHash, futureIso, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'];
  appUsersRows[2] = ['alex.friend@gmail.com', 'Alex', 'user', 'Active', 'Watchlist_Alex_alex_friend', 'Off', '', '', '', '', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'];
  sheets.set('App Users', makeSheetObj('App Users', appUsersRows));

  const propsStore = {
    GOOGLE_CLIENT_ID: 'web-client-123.apps.googleusercontent.com',
    ADMIN_EMAIL: '  SecondaryAdmin@gmail.com , OWNER@GMAIL.COM ',
    MOBILE_API_KEY: 'admin-mobile-key-999',
  };
  const userPropsStore = {};
  const cacheStore = new Map();
  const makeProps = (store) => ({
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); },
    setProperties: (obj) => { Object.entries(obj).forEach(([k, v]) => { store[k] = String(v); }); },
    deleteProperty: (k) => { delete store[k]; },
  });
  const futureExp = String(Math.floor(Date.now() / 1000) + 3600);
  const sandbox = {
    console, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg, text) => [...crypto.createHash('sha256').update(String(text)).digest()],
      getUuid: () => crypto.randomUUID(),
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => '' }),
      getActiveUser: () => ({ getEmail: () => '' }),
    },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          iss: 'https://accounts.google.com',
          aud: 'web-client-123.apps.googleusercontent.com',
          exp: futureExp,
          email_verified: true,
          email: 'Owner@Gmail.com',
          name: 'Lucifer Owner',
        }),
      }),
    },
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getSheets: () => Array.from(sheets.values()),
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = makeSheetObj(n); sheets.set(n, s); return s; },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => makeProps(propsStore),
      getUserProperties: () => makeProps(userPropsStore),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({ setMimeType() { return this; }, getContent: () => txt }),
    },
  };
  vm.runInNewContext(code, sandbox, { filename: 'apps_script/Code.gs' });
  const callPost = (body, headers = {}) =>
    JSON.parse(sandbox.doPost({ parameter: {}, headers, postData: { contents: JSON.stringify(body) } }).getContent());

  const tabsBefore = Array.from(sheets.keys()).sort();

  // 1. getAuthConfig exposes isAdminConfigured + adminEmailSource without leaking any email
  const cfg = callPost({ action: 'getAuthConfig' });
  assert.equal(cfg.isAdminConfigured, true);
  assert.equal(cfg.adminEmailSource, 'script_property');
  assert.equal(JSON.stringify(cfg).toLowerCase().includes('owner@gmail.com'), false);

  // 2. Existing drifted session token auto-repairs row to role='admin', Active, 'Anime Watchlist'
  //    and ignores client-supplied sheetName override
  const repairedBoot = callPost(
    { action: 'bootstrap', bypassCache: true, sheetName: 'Watchlist_Owner_owner' },
    { 'X-Session-Token': driftedToken }
  );
  assert.equal(repairedBoot.ok, true);
  assert.equal(repairedBoot.user.role, 'admin');
  assert.equal(repairedBoot.user.sheetName, 'Anime Watchlist');
  assert.equal(repairedBoot.authDiag.resolvedEmail, 'owner@gmail.com');
  assert.equal(repairedBoot.authDiag.adminEmailSource, 'script_property');
  assert.equal(repairedBoot.authDiag.isAdmin, true);
  assert.equal(repairedBoot.authDiag.targetSheetName, 'Anime Watchlist');
  assert.equal(repairedBoot.records[0].name, 'Black Clover');
  assert.equal(appUsersRows[1][2], 'admin');
  assert.equal(appUsersRows[1][3], 'Active');
  assert.equal(appUsersRows[1][4], 'Anime Watchlist');
  assert.equal(appUsersRows[1][5], 'On');

  // 3. Re-drift row & verify authGoogleSignIn skips onboarding, repairs row, creates ZERO new tabs, reports duplicate
  appUsersRows[1][2] = 'user';
  appUsersRows[1][3] = 'Blocked';
  appUsersRows[1][4] = 'Watchlist_Owner_owner';
  const signIn = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.owner.sig' });
  assert.equal(signIn.ok, true);
  assert.equal(signIn.needsOnboarding, false);
  assert.equal(signIn.user.role, 'admin');
  assert.equal(signIn.user.status, 'Active');
  assert.equal(signIn.user.sheetName, 'Anime Watchlist');
  const watchlistTabs = () => Array.from(sheets.keys()).filter((n) => n !== 'AuditLog' && n !== 'ErrorLog').sort();
  assert.deepEqual(watchlistTabs(), tabsBefore);
  assert.deepEqual(signIn.duplicateAdminTabs, ['Watchlist_Owner_owner']);

  // 4. authCompleteOnboarding also refuses to create a tab for admin
  const onb = callPost({ action: 'authCompleteOnboarding', idToken: 'hdr.owner.sig', displayName: 'Lucifer' });
  assert.equal(onb.ok, true);
  assert.equal(onb.user.role, 'admin');
  assert.equal(onb.user.sheetName, 'Anime Watchlist');
  assert.deepEqual(watchlistTabs(), tabsBefore);

  // 5. Attempting to block admin is rejected (even uppercase)
  const blk = callPost({ action: 'setUserAccessStatus', gmail: 'OWNER@GMAIL.COM', status: 'Blocked' }, { 'X-Session-Token': onb.sessionToken });
  assert.equal(blk.ok, false);
  assert.equal(appUsersRows[1][3], 'Active');

  // 6. listAppUsers reports duplicateAdminTabs without deleting it
  const usersRes = callPost({ action: 'listAppUsers' }, { 'X-Session-Token': onb.sessionToken });
  assert.equal(usersRes.ok, true);
  assert.deepEqual(usersRes.duplicateAdminTabs, ['Watchlist_Owner_owner']);
  assert.equal(sheets.has('Watchlist_Owner_owner'), true);
  assert.equal(sheets.has('Watchlist_Alex_alex_friend'), true);

  // 7. MobileApiClient one-time migration clears ONLY stale bootstrap/tab cache & preserves all credentials
  const { win, lsStore } = loadMobileBridgeContext({
    storage: {
      lucifer_mobile_exec_url: 'https://script.google.com/macros/s/AKfycbTest123/exec',
      lucifer_mobile_proxy_url: 'https://lucifer-hls-proxy.test.workers.dev',
      lucifer_mobile_proxy_token: 'keep-proxy-tok',
      lucifer_mobile_tmdb_api_key: 'keep-tmdb-key',
      omniverse_bootstrap_cache_v1: '{"stale":true}',
      omniverse_active_tab: 'Watchlist_Owner_owner',
    },
  });
  assert.equal(lsStore.has('omniverse_bootstrap_cache_v1'), false);
  assert.equal(lsStore.has('omniverse_active_tab'), false);
  assert.equal(lsStore.get('omniverse_auth_route_reset_v2'), '1');
  assert.equal(lsStore.get('lucifer_mobile_exec_url'), 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(lsStore.get('lucifer_mobile_proxy_url'), 'https://lucifer-hls-proxy.test.workers.dev');
  assert.equal(lsStore.get('lucifer_mobile_proxy_token'), 'keep-proxy-tok');
  assert.equal(lsStore.get('lucifer_mobile_tmdb_api_key'), 'keep-tmdb-key');
  win.MobileApiClient.saveSession('tok-adm', { gmail: 'owner@gmail.com', role: 'admin', status: 'Blocked', sheetName: 'Watchlist_Owner_owner' });
  assert.equal(win.MobileApiClient.getUserProfile().sheetName, 'Anime Watchlist');
  assert.equal(win.MobileApiClient.getUserProfile().status, 'Active');

  // 8. spreadsheet_owner fallback resolves admin even when ADMIN_EMAIL and Session return empty
  delete propsStore.ADMIN_EMAIL;
  const origGetSheetObj = sandbox.SpreadsheetApp.getActiveSpreadsheet;
  sandbox.SpreadsheetApp.getActiveSpreadsheet = () => Object.assign(origGetSheetObj(), {
    getOwner: () => ({ getEmail: () => 'Owner@Gmail.com' }),
  });
  const ownerCfg = callPost({ action: 'getAuthConfig' });
  assert.equal(ownerCfg.isAdminConfigured, true);
  assert.equal(ownerCfg.adminEmailSource, 'spreadsheet_owner');
  const ownerSignIn = callPost({ action: 'authGoogleSignIn', idToken: 'hdr.owner.sig' });
  assert.equal(ownerSignIn.ok, true);
  assert.equal(ownerSignIn.user.role, 'admin');
  assert.equal(ownerSignIn.authDiag.adminEmailSource, 'spreadsheet_owner');
  assert.equal(ownerSignIn.authDiag.targetSheetName, 'Anime Watchlist');
  assert.equal(ownerSignIn.authDiag.isAdmin, true);
});

test('Android hardware back closes WatchTogether, AdminSuite and Omniverse Hub sub-tab/overlay before minimizing app', () => {
  let minimized = 0;
  let wtOpen = true;
  let hubOpen = true;
  let hubTab = 'feedback';
  let suiteOpen = true;
  const { win } = loadMobileBridgeContext({
    plugins: {
      Capacitor: { isNativePlatform: () => true, Plugins: { App: { minimizeApp: () => { minimized += 1; } } } },
      App: { minimizeApp: () => { minimized += 1; } },
    },
  });
  win.OmniverseSprintModules = {
    WatchTogether: {
      isOpen: () => wtOpen,
      handleBack: () => { wtOpen = false; return 'watch-together'; },
    },
    AdminSuite: {
      isOpen: () => suiteOpen,
      handleBack: () => { suiteOpen = false; return 'admin-suite'; },
    },
    SelfServiceHub: {
      isOpen: () => hubOpen,
      handleBack: () => {
        if (hubTab !== 'profile') { hubTab = 'profile'; return 'hub-tab'; }
        hubOpen = false;
        return 'hub';
      },
    },
  };
  win.MobileNativeUX.bindBackButton({});
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'watch-together');
  assert.equal(wtOpen, false);
  assert.equal(minimized, 0);
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'admin-suite');
  assert.equal(minimized, 0);
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'hub-tab');
  assert.equal(hubTab, 'profile');
  assert.equal(hubOpen, true);
  assert.equal(minimized, 0);
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'hub');
  assert.equal(hubOpen, false);
  assert.equal(minimized, 0);
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'minimize');
  assert.equal(minimized, 1);

  // Verify OfflineDownloaderPlugin exists and is registered in MainActivity.java
  const pluginPath = path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'OfflineDownloaderPlugin.java');
  assert.ok(fs.existsSync(pluginPath), 'OfflineDownloaderPlugin.java must exist');
  const mainAct = fs.readFileSync(path.join(MOBILE_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'MainActivity.java'), 'utf8');
  assert.ok(mainAct.includes('registerPlugin(OfflineDownloaderPlugin.class)'), 'MainActivity must register OfflineDownloaderPlugin');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  assert.ok(indexHtml.indexOf('id: "leaderboard"') < indexHtml.indexOf('id: "downloads"'), 'Leaderboard must be first in docked Hub tab');
  assert.ok(indexHtml.includes('id="nav-hub-btn"'), 'Docked center Hub tab must exist in bottom nav');
  assert.ok(indexHtml.includes('id="nav-together-btn"'), 'Watch Together tab must replace Health in bottom nav');
  assert.ok(indexHtml.includes('omni-hub-docked-panel'), 'Hub must render as a docked panel inside main-content');
  assert.ok(indexHtml.includes('body.omni-hub-tab-active'), 'Active Hub tab must keep bottom nav visible and hide non-Hub panels');
  assert.equal(indexHtml.includes('class="omni-chrome-menu"'), false, 'Floating Hub popup menu must be removed');
  assert.equal(indexHtml.includes('class="omni-menu-backdrop"'), false, 'Blurred Hub backdrop must be removed');
  assert.equal(indexHtml.includes('id="omni-qk-close"'), false, 'Hub popup Close button must be removed');
  assert.equal(indexHtml.includes('id="omni-hub-close"'), false, 'Hub sub-view popup Close button must be removed');
  assert.equal(/1 movie\s*=\s*1 ep/i.test(indexHtml), false, 'Leaderboard UI must not show "1 movie = 1 ep" copy');
  assert.equal(indexHtml.includes('class="omni-hub-fab"'), false, 'Floating Hub pill must be removed');
});

test('403 session invalid/revoked clears ONLY sessionToken/profile, preserves /exec & proxy secrets, and bakes public Web Client ID', () => {
  let caughtErr = null;
  const { win, lsStore } = loadMobileBridgeContext({
    storage: {
      lucifer_mobile_exec_url: 'https://script.google.com/macros/s/AKfycbTest123/exec',
      lucifer_mobile_proxy_url: 'https://lucifer-hls-proxy.test.workers.dev',
      lucifer_mobile_proxy_token: 'keep-proxy-tok-403',
      lucifer_mobile_tmdb_api_key: 'keep-tmdb-403',
      lucifer_mobile_session_token: 'oms_revoked_123',
      lucifer_mobile_user_profile: JSON.stringify({ role: 'admin', sheetName: 'Anime Watchlist' }),
    },
  });
  win.__omniverseOnAuthError = (e) => { caughtErr = e; };
  assert.ok(win.OMNIVERSE_GOOGLE_CLIENT_ID.endsWith('.apps.googleusercontent.com'));
  assert.ok(win.MobileApiClient.DEFAULT_PUBLIC_EXEC_URL.endsWith('/exec'));
  assert.throws(() => {
    win.__OmniverseMobileTestHooks.parseResponseData(
      JSON.stringify({ ok: false, status_code: 403, code: 'unauthorized', error: 'Session invalid or revoked. Please sign in again.' }),
      403,
      'https://script.google.com/macros/s/AKfycbTest123/exec',
      'https://script.google.com/macros/s/AKfycbTest123/exec'
    );
  }, /Session invalid or revoked/);
  assert.equal(win.MobileApiClient.hasSession(), false);
  assert.equal(lsStore.get('lucifer_mobile_exec_url'), 'https://script.google.com/macros/s/AKfycbTest123/exec');
  assert.equal(lsStore.get('lucifer_mobile_proxy_url'), 'https://lucifer-hls-proxy.test.workers.dev');
  assert.equal(lsStore.get('lucifer_mobile_proxy_token'), 'keep-proxy-tok-403');
  assert.equal(lsStore.get('lucifer_mobile_tmdb_api_key'), 'keep-tmdb-403');
  assert.equal(caughtErr?.statusCode, 403);
});

test('iOS Safari CORS-safe POST omits custom headers, defaults public /exec & OAuth on fresh session, formats Load failed, and Code.gs parses text/plain + application/json', async () => {
  const fetchCalls = [];
  const { win } = loadMobileBridgeContext({
    storage: {},
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        status: 200,
        url: 'https://script.googleusercontent.com/macros/echo?lib=safari',
        text: async () => JSON.stringify({ ok: true, success: true, records: [] }),
      };
    },
  });

  // Fresh browser/iOS session has public /exec URL & Web OAuth Client ID initialized by default
  assert.equal(win.MobileApiClient.isConfigured(), true);
  assert.equal(win.MobileApiClient.getConfig().execUrl, win.MobileApiClient.DEFAULT_PUBLIC_EXEC_URL);
  assert.equal(win.OMNIVERSE_PUBLIC_EXEC_URL, win.MobileApiClient.DEFAULT_PUBLIC_EXEC_URL);
  assert.equal(win.OMNIVERSE_GOOGLE_CLIENT_ID, win.MobileApiClient.DEFAULT_PUBLIC_GOOGLE_WEB_CLIENT_ID);

  // Save session token (simulates friend immediately after Google Sign-In)
  win.MobileApiClient.saveSession('oms_friend_tok_safari', {
    role: 'user',
    status: 'Active',
    gmail: 'friend@gmail.com',
    sheetName: 'Watchlist_friend',
  });

  const bootRes = await win.MobileApiClient.invoke('bootstrap', []);
  assert.equal(bootRes.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, win.MobileApiClient.DEFAULT_PUBLIC_EXEC_URL);
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.redirect, 'follow');
  const headerKeys = Object.keys(fetchCalls[0].init.headers).map((k) => k.toLowerCase());
  assert.deepEqual(headerKeys, ['content-type'], 'Safari POST must send only Content-Type header (zero OPTIONS preflight)');
  assert.equal(fetchCalls[0].init.headers['Content-Type'], 'text/plain;charset=utf-8');
  const body = JSON.parse(fetchCalls[0].init.body);
  assert.equal(body.action, 'bootstrap');
  assert.equal(body.sessionToken, 'oms_friend_tok_safari');

  // Simulated iOS Safari bare "Load failed" error becomes clear actionable Network/CORS message
  const { win: errWin } = loadMobileBridgeContext({
    storage: {},
    fetchImpl: async () => {
      throw new TypeError('Load failed');
    },
  });
  await assert.rejects(
    () => errWin.MobileApiClient.invoke('bootstrap', []),
    /Network\/CORS error reaching Apps Script \(bootstrap\): Load failed/
  );

  // Backend doPost(e) parses text/plain;charset=utf-8 (with BOM) and application/json cleanly
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  const fnMatch = codeGs.match(/function parsePostPayload_\(e\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'parsePostPayload_ must exist in apps_script/Code.gs');
  const parseSandbox = {
    makeError_: (message, code, statusCode) => Object.assign(new Error(message), { code, statusCode }),
  };
  vm.runInNewContext(fnMatch[0], parseSandbox);

  const plainParsed = parseSandbox.parsePostPayload_({
    postData: {
      type: 'text/plain;charset=utf-8',
      contents: '\uFEFF' + JSON.stringify({ action: 'bootstrap', sessionToken: 'oms_123' }),
    },
    parameter: {},
  });
  assert.equal(plainParsed.action, 'bootstrap');
  assert.equal(plainParsed.sessionToken, 'oms_123');

  const jsonParsed = parseSandbox.parsePostPayload_({
    postData: {
      type: 'application/json',
      contents: JSON.stringify({ action: 'getAuthConfig', args: [] }),
    },
    parameter: {},
  });
  assert.equal(jsonParsed.action, 'getAuthConfig');
  assert.deepEqual(Array.from(jsonParsed.args), []);
});

test('Strict fail-closed Admin UI and zero-manual-setup non-admin settings modal hide secret fields', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  const mobileHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');

  // Admin shield button defaults hidden + display:none in markup
  assert.match(indexHtml, /id="header-admin-btn"[^>]*class="[^"]*\bhidden\b[^"]*"[^>]*style="display:none;"/);
  assert.match(mobileHtml, /id="header-admin-btn"[^>]*class="[^"]*\bhidden\b[^"]*"[^>]*style="display:none;"/);

  // No fail-open `!u || u.role === "admin"` checks remain for admin UI
  assert.equal(indexHtml.includes('return !u || u.role === "admin";'), false, 'isAdminUser must fail closed');
  assert.equal(indexHtml.includes('var isAdmin = !u || u.role === "admin";'), false, 'renderAccountAndAdminHtml must fail closed');
  assert.equal(indexHtml.includes('Boolean(u && u.role !== "admin")'), false, 'syncHeaderButton must fail closed');
  assert.equal(mobileHtml.includes('id="auth-admin-key-link"'), false, 'login screen must not expose Admin API Key Setup button');

  // Zero-manual-setup non-admin summary + collapsed admin-only advanced settings exist
  assert.ok(mobileHtml.includes('id="non-admin-connection-summary"'));
  assert.ok(mobileHtml.includes('id="admin-advanced-settings"'));
  assert.match(mobileHtml, /id="mobile-connection-box" class="form-stack hidden"/);

  // Verify Code.gs derives isAdmin strictly from isAdminEmail_ (not tampered row role)
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  assert.equal(codeGs.includes("isAdminEmail_(userRow.gmail) || userRow.role === 'admin'"), false);
  assert.ok(codeGs.includes('runBackendDiagnostics: true'));
  assert.ok(codeGs.includes('diagnostics: true'));
  assert.ok(codeGs.includes('getUsers: true'));
  assert.ok(codeGs.includes('getFeedback: true'));
});

test('iOS PWA Mode B omits sandbox on anti-sandbox embed hosts (e.g. megaplay.buzz / One Piece) and keeps external-tab fallback', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');

  // Extract shouldSandboxEmbed / NO_SANDBOX_EMBED_HOST_RE / isNoSandboxEmbedUrl / renderEmbedStageHtml from Index.html
  const m = indexHtml.match(/(NO_SANDBOX_EMBED_HOST_RE:[\s\S]*?renderEmbedStageHtml: function[\s\S]*?\n          \},)/);
  assert.ok(m, 'renderEmbedStageHtml with NO_SANDBOX_EMBED_HOST_RE must exist');
  const sandboxCtx = {
    URL,
    esc: (v) => String(v ?? '').replace(/"/g, '&quot;'),
    isAllowedTopPlayerUrl: () => false,
    PlayerHelpers: { isIOSWeb: () => false },
  };
  const helper = vm.runInNewContext(`({ ${m[1]} })`, sandboxCtx);

  // iOS Web shows inline popup-free choice before allowing unsandboxed third-party embed
  const iosHelper = vm.runInNewContext(`({ ${m[1]} })`, {
    ...sandboxCtx,
    PlayerHelpers: { isIOSWeb: () => true },
  });
  const iosChoiceHtml = iosHelper.renderEmbedStageHtml(
    { mediaType: 'anime', popupBlockEnabled: true },
    { embed_url: 'https://megaplay.buzz/stream/s-2/12345/sub', allow_sandbox: false, server_label: 'Server 2', provider_server_name: 'HD-2' },
    {},
    'https://anikoto.cz/watch/one-piece'
  );
  assert.ok(iosChoiceHtml.includes('Try Next HLS Server'));
  assert.ok(iosChoiceHtml.includes('Allow Embed Without Sandbox (May Trigger Popups)'));
  assert.equal(iosChoiceHtml.includes('<iframe'), false);

  // One Piece / megaplay.buzz auto-omits sandbox even when popupBlockEnabled is true
  const mpHtml = helper.renderEmbedStageHtml(
    { mediaType: 'anime', popupBlockEnabled: true },
    { embed_url: 'https://megaplay.buzz/stream/s-2/12345/sub', server_label: 'Server 2', provider_server_name: 'HD-2' },
    {},
    'https://anikoto.cz/watch/one-piece'
  );
  assert.equal(mpHtml.includes('sandbox='), false, 'megaplay.buzz embed must NOT carry sandbox attribute');

  // Per-server allow_sandbox: false omits sandbox on any host
  const perSrvHtml = helper.renderEmbedStageHtml(
    { mediaType: 'anime', popupBlockEnabled: true },
    { embed_url: 'https://unknown-player.example/embed/1', allow_sandbox: false, server_label: 'Server 3', provider_server_name: 'Embed' },
    {},
    'https://unknown-player.example/embed/1'
  );
  assert.equal(perSrvHtml.includes('sandbox='), false, 'allow_sandbox: false must omit sandbox attribute');

  // Unknown sandbox-friendly host still keeps strict sandbox when popupBlockEnabled is true
  const safeHtml = helper.renderEmbedStageHtml(
    { mediaType: 'anime', popupBlockEnabled: true },
    { embed_url: 'https://generic-safe.example/embed/1', server_label: 'Server 4', provider_server_name: 'Safe' },
    {},
    'https://generic-safe.example/embed/1'
  );
  assert.ok(safeHtml.includes('sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"'));

  // Code.gs marks third-party anime embeds allow_sandbox: false
  assert.ok(codeGs.includes('allow_sandbox: false'));
  assert.ok(indexHtml.includes('Open in External Tab ↗'));
});

test('isIOSWeb isolates native <video> HLS playback, smart HLS-first failover, and inline embed choice without affecting Android', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  const m = indexHtml.match(/var PlayerHelpers = \{([\s\S]*?\n          mountIosNativeHls:[\s\S]*?\n          \},)/);
  assert.ok(m, 'PlayerHelpers iOS methods must exist');

  const makeHelpers = (winObj) => vm.runInNewContext(`({ ${m[1]} })`, { win: winObj });

  // iPhone Safari Web -> true
  const ios = makeHelpers({ navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 } });
  assert.equal(ios.isIOSWeb(), true);

  // Android Capacitor native -> false (100% untouched)
  const androidNative = makeHelpers({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15)', platform: 'Linux armv8l', maxTouchPoints: 5 },
  });
  assert.equal(androidNative.isIOSWeb(), false);

  // iOS prioritizes HLS over embed on initial pick and failover
  const servers = [
    { server_label: 'Server 1', playback_mode: 'embed', embed_url: 'https://megaplay.buzz/stream/1', healthy: true },
    { server_label: 'Server 2', playback_mode: 'hls', stream_url: 'https://cdn.example/a.m3u8', healthy: true },
    { server_label: 'Server 3', playback_mode: 'hls', stream_url: 'https://cdn.example/b.m3u8', healthy: true },
  ];
  assert.equal(ios.pickPreferredServerIdx(servers), 1);
  assert.equal(ios.pickNextServerIdx(servers, 1, { 1: true }), 2);
  assert.equal(ios.pickNextServerIdx(servers, 2, { 1: true, 2: true }), 0);

  // Android keeps existing first-healthy behavior
  assert.equal(androidNative.pickPreferredServerIdx(servers), 0);

  // mountIosNativeHls sets playsinline + webkit-playsinline + controls and calls load()
  const attrs = {};
  let loaded = false;
  const fakeVideo = {
    src: '',
    setAttribute: (k, v) => { attrs[k] = v; },
    load: () => { loaded = true; },
    addEventListener: () => {},
  };
  ios.mountIosNativeHls(fakeVideo, 'https://lucifer-hls-proxy.workers.dev/?url=https%3A%2F%2Fcdn.example%2Fa.m3u8&token=oms_p1.123.abc', servers[1], () => {}, () => {});
  assert.equal(loaded, true);
  assert.equal(attrs.playsinline, '');
  assert.equal(attrs['webkit-playsinline'], '');
  assert.equal(attrs.controls, '');
  assert.ok(fakeVideo.src.includes('token=oms_p1.123.abc'));
});

test('getWatchProxyConfig reports non-secret proxyStatusReason across all branches and AUTO_SIGNED_PROXY_FOR_USERS issues oms_p1 tokens', () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  const mintMatch = codeGs.match(/function mintShortLivedProxyToken_\(masterSecret, ttlMs\) \{[\s\S]*?\n\}/);
  const cfgMatch = codeGs.match(/function getWatchProxyConfig\(\) \{[\s\S]*?\n\}/);
  assert.ok(mintMatch && cfgMatch);

  const runCfg = (propsMap, authCtx) => {
    const sb = {
      AUTH_CONTEXT_: authCtx,
      WATCH_PROXY_PROPS: { URL_KEY: 'WATCH_PROXY_URL', TOKEN_KEY: 'WATCH_PROXY_TOKEN' },
      isCurrentUserAdmin_: () => Boolean(authCtx && authCtx.role === 'admin'),
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (Object.prototype.hasOwnProperty.call(propsMap, k) ? propsMap[k] : ''),
        }),
      },
      Utilities: {
        Charset: { UTF_8: 'UTF_8' },
        computeHmacSha256Signature: (val, key) => {
          const buf = crypto.createHmac('sha256', key).update(val, 'utf8').digest();
          return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
        },
      },
    };
    vm.runInNewContext(`${mintMatch[0]}\n${cfgMatch[0]}`, sb);
    return sb.getWatchProxyConfig();
  };

  const userCtx = { role: 'user', proxyAllowed: false };
  const adminCtx = { role: 'admin', proxyAllowed: true };

  // 1. User not allowed when AUTO_SIGNED_PROXY_FOR_USERS is unset
  assert.equal(runCfg({ WATCH_PROXY_URL: 'https://w.example', WATCH_PROXY_TOKEN: 'sec' }, userCtx).proxyStatusReason, 'USER_NOT_ALLOWED');
  // 2. Missing Worker URL
  assert.equal(runCfg({ AUTO_SIGNED_PROXY_FOR_USERS: 'true', PROXY_SIGNED_TOKENS_ENABLED: 'true', WATCH_PROXY_TOKEN: 'sec' }, userCtx).proxyStatusReason, 'MISSING_WORKER_URL');
  // 3. Missing secret
  assert.equal(runCfg({ AUTO_SIGNED_PROXY_FOR_USERS: 'true', PROXY_SIGNED_TOKENS_ENABLED: 'true', WATCH_PROXY_URL: 'https://w.example' }, userCtx).proxyStatusReason, 'MISSING_SECRET');
  // 4. Disabled by flag
  const disabled = runCfg({ AUTO_SIGNED_PROXY_FOR_USERS: 'true', WATCH_PROXY_URL: 'https://w.example', WATCH_PROXY_TOKEN: 'sec' }, userCtx);
  assert.equal(disabled.proxyStatusReason, 'DISABLED_BY_FLAG');
  assert.equal(disabled.proxyToken, '');
  // 5. Ready signed for user when both flags true (never returns raw secret)
  const readyUser = runCfg({ AUTO_SIGNED_PROXY_FOR_USERS: 'true', PROXY_SIGNED_TOKENS_ENABLED: 'true', WATCH_PROXY_URL: 'https://w.example/', WATCH_PROXY_TOKEN: 'super-secret' }, userCtx);
  assert.equal(readyUser.proxyStatusReason, 'READY_SIGNED');
  assert.equal(readyUser.shortLived, true);
  assert.match(readyUser.proxyToken, /^oms_p1\.\d+\.[0-9a-f]{64}$/);
  assert.equal(readyUser.proxyToken.includes('super-secret'), false);
  // 6. Ready signed for admin too when PROXY_SIGNED_TOKENS_ENABLED = true
  const readyAdmin = runCfg({ PROXY_SIGNED_TOKENS_ENABLED: 'true', WATCH_PROXY_URL: 'https://w.example', WATCH_PROXY_TOKEN: 'super-secret' }, adminCtx);
  assert.equal(readyAdmin.proxyStatusReason, 'READY_SIGNED');
  assert.equal(readyAdmin.proxyToken.includes('super-secret'), false);
});

test('iOS Mode A removes custom overlays, delegates fullscreen to webkitEnterFullscreen, and keeps native <track> captions without touching Android', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  assert.ok(indexHtml.includes('.player-stage.is-ios-native-hls #player-controls-bar'));
  assert.ok(indexHtml.includes('.player-stage.is-ios-native-hls #player-gesture-layer'));
  assert.ok(indexHtml.includes('display: none !important;'));

  const m = indexHtml.match(/var PlayerHelpers = \{([\s\S]*?\n          mountIosNativeHls:[\s\S]*?\n          \},)/);
  assert.ok(m);

  let scrolledTo = null;
  const ios = vm.runInNewContext(`({ ${m[1]} })`, {
    win: {
      scrollY: 320,
      scrollTo: (_x, y) => { scrolledTo = y; },
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
    },
  });
  const android = vm.runInNewContext(`({ ${m[1]} })`, {
    win: {
      Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15)', platform: 'Linux armv8l', maxTouchPoints: 5 },
    },
  });

  // Strict platform isolation
  assert.equal(ios.isIosNativeModeA({}, { playback_mode: 'hls' }, true), true);
  assert.equal(ios.isIosNativeModeA({}, { playback_mode: 'embed' }, true), false);
  assert.equal(android.isIosNativeModeA({}, { playback_mode: 'hls' }, true), false);

  // Clean native <video> HTML with proxied <track> and zero custom overlay DOM
  const track = '<track kind="subtitles" label="English" srclang="en" src="https://w.example/?url=sub.vtt&token=oms_p1.1.a" default />';
  const html = ios.renderIosNativeVideoHtml(track);
  assert.ok(html.includes('controls crossorigin="anonymous"'));
  assert.ok(html.includes('playsinline webkit-playsinline'));
  assert.ok(html.includes(track));
  assert.equal(html.includes('player-controls-bar'), false);
  assert.equal(html.includes('player-gesture-layer'), false);

  // Native webkitEnterFullscreen + webkitbeginfullscreen / webkitendfullscreen scroll restore
  const listeners = {};
  let enteredNative = false;
  const fakeVideo = {
    readyState: 1,
    webkitEnterFullscreen: () => { enteredNative = true; },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  const st = { player: { isFullscreen: false, cssFullscreen: true, cssLandscape: true } };
  assert.equal(ios.enterIosNativeFullscreen(fakeVideo, st), true);
  assert.equal(enteredNative, true);
  listeners.webkitbeginfullscreen();
  assert.equal(st.player.isFullscreen, true);
  assert.equal(st.player.cssFullscreen, false);
  assert.equal(st.player.cssLandscape, false);
  listeners.webkitendfullscreen();
  assert.equal(st.player.isFullscreen, false);
  assert.equal(scrolledTo, 320);

  // Android never invokes webkitEnterFullscreen through iOS helper
  assert.equal(android.enterIosNativeFullscreen(fakeVideo, st), false);

  // iOS readyState < 1 queues loadedmetadata -> webkitEnterFullscreen and STILL returns true (never CSS rotated FS)
  const pendingListeners = {};
  let delayedFs = false;
  let toastMsg = '';
  const loadingVideo = {
    readyState: 0,
    webkitSupportsFullscreen: true,
    play: async () => {},
    webkitEnterFullscreen: () => { delayedFs = true; },
    addEventListener: (ev, fn) => { pendingListeners[ev] = fn; },
  };
  assert.equal(ios.enterIosNativeFullscreen(loadingVideo, st, (_t, m) => { toastMsg = m; }), true);
  assert.ok(toastMsg.includes('Tap Play once') || toastMsg.includes('Loading stream'));
  pendingListeners.loadedmetadata();
  assert.equal(delayedFs, true);

  // Published mobile/www/index.html + pwa/sw.js cache bump checks
  const mobileHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');
  const swJs = fs.readFileSync(path.join(ROOT, 'pwa', 'sw.js'), 'utf8');
  assert.ok(mobileHtml.includes('body.ios-native-player-active'));
  assert.ok(mobileHtml.includes('mobile-bridge.js?v=ios-native-v2'));
  assert.ok(swJs.includes('lucifer-omniverse-pwa-v2'));
});
