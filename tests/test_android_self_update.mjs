import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeDom() {
  const byId = new Map();
  const makeNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      innerHTML: '',
      textContent: '',
      attributes: {},
      children: [],
      parentNode: null,
      style: {},
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (this._set.has(c)) this._set.delete(c);
            else this._set.add(c);
          } else if (force) this._set.add(c);
          else this._set.delete(c);
        },
        contains(c) { return this._set.has(c); },
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') { this.id = String(v); byId.set(this.id, this); }
      },
      getAttribute(k) { return this.attributes[k] || null; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        if (child.id) byId.delete(child.id);
        child.parentNode = null;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
    };
    Object.defineProperty(node, 'id', {
      get() { return this._id || ''; },
      set(v) {
        if (this._id && byId.get(this._id) === this) byId.delete(this._id);
        this._id = String(v || '');
        if (this._id) byId.set(this._id, this);
      },
    });
    return node;
  };
  const main = makeNode('main');
  main.id = 'main-content';
  const body = makeNode('body');
  body.appendChild(main);
  const doc = {
    readyState: 'complete',
    body,
    createElement: makeNode,
    getElementById(id) {
      if (byId.has(id)) return byId.get(id);
      // Allow clicking elements injected via innerHTML for ticker/card tests
      for (const n of byId.values()) {
        if (n.innerHTML && n.innerHTML.includes(`id="${id}"`)) {
          return { id, onclick: null, addEventListener() {} };
        }
      }
      return null;
    },
    querySelector() { return null; },
    addEventListener() {},
  };
  return { doc, body, main, byId, makeNode };
}

function loadSprintModules({ isNative, platform, updaterPlugin }) {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  const m = html.match(/<script id="omniverse-sprint-modules">([\s\S]*?)<\/script>/);
  assert.ok(m, 'omniverse-sprint-modules script block must exist');
  const { doc, body, main, byId, makeNode } = makeDom();
  const win = {
    document: doc,
    location: { reload() {} },
    navigator: { onLine: true, userAgent: platform === 'ios' ? 'iPhone OS 18_0' : 'Android 15' },
    localStorage: { getItem: () => '', setItem() {} },
    history: { pushState() {}, back() {}, state: null },
    scrollTo() {},
    alert() {},
    confirm: () => true,
    addEventListener() {},
    Capacitor: isNative === undefined ? undefined : {
      isNativePlatform: () => Boolean(isNative),
      getPlatform: () => platform || '',
      Plugins: updaterPlugin ? { AppUpdater: updaterPlugin } : {},
    },
  };
  win.window = win;
  vm.runInNewContext(m[1], {
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Date,
    RegExp,
  });
  return { win, doc, body, main, byId, makeNode, mod: win.OmniverseSprintModules };
}

test('Android self-update: strict platform gate hides ticker & Hub App Updates on iOS PWA and web', async () => {
  let checkCalls = 0;
  const mockPlugin = {
    checkUpdate: async () => { checkCalls += 1; return { updateAvailable: true, versionCode: 2, versionName: '2.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2/app.apk' }; },
  };

  // 1. Plain iOS Safari / Home Screen PWA (no Capacitor)
  const webCtx = loadSprintModules({ isNative: undefined, platform: 'ios', updaterPlugin: mockPlugin });
  assert.equal(webCtx.mod.isStrictNativeAndroid(), false);
  await webCtx.mod.AppUpdater.check(true);
  assert.equal(checkCalls, 0);
  assert.equal(webCtx.doc.getElementById('omni-update-ticker'), null);
  webCtx.mod.SelfServiceHub.openTab();
  const webPanel = webCtx.doc.getElementById('omni-hub-docked-panel');
  assert.ok(webPanel.innerHTML.includes('Leaderboard'));
  assert.equal(webPanel.innerHTML.includes('App Updates'), false);
  webCtx.mod.SelfServiceHub.open('updates');
  assert.equal(webPanel.innerHTML.includes('omni-update-card'), false);

  // 2. Hypothetical native iOS Capacitor build
  const iosCap = loadSprintModules({ isNative: true, platform: 'ios', updaterPlugin: mockPlugin });
  assert.equal(iosCap.mod.isStrictNativeAndroid(), false);
  await iosCap.mod.AppUpdater.check(true);
  assert.equal(checkCalls, 0);
});

test('Android self-update: ticker marquee, dismiss behavior, Hub ordering (Leaderboard first), and permission fallback work on native Android', async () => {
  let openPermCalled = 0;
  const mockPlugin = {
    addListener: () => {},
    checkUpdate: async () => ({
      updateAvailable: true,
      installed: { versionCode: 1, versionName: '1.0', canRequestPackageInstalls: false },
      versionCode: 2,
      versionName: '2.1',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.1/lucifer-omniverse.apk',
      sha256: 'a'.repeat(64),
      changelog: 'Faster HLS playback & fixes',
    }),
    downloadAndInstall: async () => ({
      started: false,
      needsInstallPermission: true,
      message: "Allow 'Install unknown apps' for Lucifer Omniverse, then tap Update Now again.",
    }),
    openInstallPermissionSettings: async () => { openPermCalled += 1; return { opened: true }; },
  };

  const ctx = loadSprintModules({ isNative: true, platform: 'android', updaterPlugin: mockPlugin });
  assert.equal(ctx.mod.isStrictNativeAndroid(), true);
  await ctx.mod.AppUpdater.check(false);

  // Ticker rendered with exact required running text
  const ticker = ctx.doc.getElementById('omni-update-ticker');
  assert.ok(ticker, 'Ticker banner must render on Android when update is available');
  assert.ok(ticker.innerHTML.includes('A new update is available for a better experience • Tap to update'));

  // Dismiss ticker for current session without suppressing Hub App Updates row
  ctx.mod.AppUpdater._tickerDismissed = true;
  ctx.mod.AppUpdater.renderTicker();
  assert.equal(ctx.doc.getElementById('omni-update-ticker'), null);

  ctx.mod.SelfServiceHub.openTab();
  const panel = ctx.doc.getElementById('omni-hub-docked-panel');
  const lbIdx = panel.innerHTML.indexOf('data-omni-menu="leaderboard"');
  const updIdx = panel.innerHTML.indexOf('data-omni-menu="updates"');
  assert.ok(lbIdx >= 0 && updIdx > lbIdx, 'Leaderboard must remain the first option and App Updates must appear below it');
  assert.ok(panel.innerHTML.includes('NEW'));

  // Open App Updates card + highlight
  ctx.mod.AppUpdater._highlightCard = true;
  ctx.mod.SelfServiceHub.open('updates');
  assert.ok(panel.innerHTML.includes('omni-update-card-highlight'));
  assert.ok(panel.innerHTML.includes('v1.0 (1)'));
  assert.ok(panel.innerHTML.includes('v2.1 (2)'));
  assert.ok(panel.innerHTML.includes('Faster HLS playback'));

  // Permission-denied fallback surfaces Open Install Settings
  await ctx.mod.AppUpdater.startUpdate();
  assert.equal(ctx.mod.AppUpdater._needsPermission, true);
  assert.ok(panel.innerHTML.includes('Open Install Settings'));
  ctx.mod.AppUpdater.openPermissionSettings();
  assert.equal(openPermCalled, 1);

  // Up-to-date state message
  ctx.mod.AppUpdater._updateAvailable = false;
  ctx.mod.AppUpdater._checkedOnce = true;
  ctx.mod.AppUpdater._error = '';
  ctx.mod.SelfServiceHub.render();
  assert.ok(panel.innerHTML.includes("You're on the latest version"));
});

test('Android self-update: AppUpdaterPlugin registered, CSS marquee & reduced-motion present, and manifest scoped to mobile/android only', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  assert.ok(html.includes('@keyframes omni-update-marquee'));
  assert.ok(html.includes('prefers-reduced-motion: reduce'));
  assert.ok(html.includes('body.watch-player-open .omni-update-ticker'));

  const pluginJava = fs.readFileSync(
    path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'AppUpdaterPlugin.java'),
    'utf8'
  );
  assert.ok(pluginJava.includes('SHA-256'));
  assert.ok(pluginJava.includes('FileProvider.getUriForFile'));
  assert.ok(pluginJava.includes('canRequestPackageInstalls'));
  assert.ok(pluginJava.includes('ACTION_MANAGE_UNKNOWN_APP_SOURCES'));

  const mainActivity = fs.readFileSync(
    path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'lucifer', 'omniverse', 'MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActivity.includes('registerPlugin(AppUpdaterPlugin.class)'));

  const manifest = fs.readFileSync(path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES'));

  const filePaths = fs.readFileSync(path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml'), 'utf8');
  assert.ok(filePaths.includes('path="updates/"'));

  // Confirm mobile/www/index.html is in sync too
  const wwwHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');
  assert.ok(wwwHtml.includes('omni-update-marquee'));
  assert.ok(wwwHtml.includes('isStrictNativeAndroid'));
});

test('Android rollout backend: non-admin blocked; Range-GET check rejects 404 and allows 200/206; auto-clears dead canary; keeps v1.0.0/v1.1.0/v1.1.1 published history', () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  assert.ok(codeGs.includes('publishCanaryRelease: true'));
  assert.ok(codeGs.includes('promoteCanaryToStable: true'));
  assert.ok(codeGs.includes('setStableVersion: true'));
  assert.ok(codeGs.includes('rollbackStableVersion: true'));
  assert.ok(codeGs.includes('clearCanaryRelease: true'));
  assert.ok(codeGs.includes("method: 'get'"));
  assert.ok(codeGs.includes("Range: 'bytes=0-0'"));
  assert.equal(codeGs.includes("method: 'head'"), false);
  assert.ok(codeGs.includes('followRedirects: true'));
  assert.ok(codeGs.includes('muteHttpExceptions: true'));
  // Must NOT be in PUBLIC_AUTH_ACTIONS_ so session tokens resolve cleanly
  const pubBlock = codeGs.match(/var PUBLIC_AUTH_ACTIONS_ = \{[\s\S]*?\};/);
  assert.ok(pubBlock && !pubBlock[0].includes('getAndroidReleaseState'));

  const startIdx = codeGs.indexOf('var ANDROID_RELEASE_STATE_PROP_KEY_');
  const endIdx = codeGs.indexOf('// DISCOVER TOP 10 SNAPSHOT');
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const block = codeGs.slice(startIdx, endIdx);

  const props = new Map();
  const auditLogs = [];
  const probeCalls = [];
  let activeUser = { gmail: 'friend@gmail.com', role: 'user' };

  const statusMap = {
    'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.0.0/lucifer-omniverse.apk': 200,
    'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk': 206,
    'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/lucifer-omniverse.apk': 206,
    'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk': 404,
  };

  const ghReleasesPayload = [
    {
      tag_name: 'v1.1.1',
      draft: false,
      published_at: '2026-12-26T16:00:00Z',
      body: 'versionCode: 3 — Patch release',
      assets: [
        {
          name: 'lucifer-omniverse.apk',
          browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/lucifer-omniverse.apk',
        },
        {
          name: 'version.json',
          browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/version.json',
        },
      ],
    },
    {
      tag_name: 'v1.1.0',
      draft: false,
      published_at: '2026-12-26T15:43:41Z',
      body: 'versionCode: 2 — Discover & Leaderboard',
      assets: [
        {
          name: 'lucifer-omniverse.apk',
          browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk',
        },
        {
          name: 'version.json',
          browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/version.json',
        },
      ],
    },
    {
      tag_name: 'v1.0.0',
      draft: false,
      published_at: '2026-12-26T15:12:30Z',
      body: 'versionCode: 1 — Initial release',
      assets: [
        {
          name: 'app-debug.apk',
          browser_download_url: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.0.0/app-debug.apk',
        },
      ],
    },
  ];

  const sb = {
    AUTH_CONTEXT_: activeUser,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => props.set(k, String(v)),
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const u = String(url);
        if (opts && String(opts.method || '').toLowerCase() === 'get' && opts.headers && opts.headers.Range === 'bytes=0-0') {
          probeCalls.push({ url: u, opts });
          const code = Object.prototype.hasOwnProperty.call(statusMap, u) ? statusMap[u] : 404;
          return { getResponseCode: () => code, getContentText: () => '' };
        }
        if (u.includes('api.github.com/repos/lucifertheking9420/lucifer_omniverse/releases')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(ghReleasesPayload) };
        }
        if (u.endsWith('/v1.1.1/version.json')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              versionCode: 3,
              versionName: '1.1.1',
              sha256: '3'.repeat(64),
              changelog: 'Patch fix for Range-GET reachability',
            }),
          };
        }
        if (u.endsWith('/v1.1.0/version.json')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              versionCode: 2,
              versionName: '1.1.0',
              sha256: '2'.repeat(64),
              changelog: 'Discover Top 10 & Leaderboard',
            }),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '' };
      },
    },
    isAdminEmail_: (em) => em === 'owner@gmail.com',
    requireUser_: () => {
      if (!activeUser) throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      return activeUser;
    },
    requireAdmin_: () => {
      if (!activeUser || activeUser.gmail !== 'owner@gmail.com') {
        throw Object.assign(new Error('Admin access required'), { statusCode: 403 });
      }
      return activeUser;
    },
    makeError_: (msg, code, statusCode) => Object.assign(new Error(msg), { code, statusCode }),
    withScriptLock_: (fn) => fn(),
    appendAuditLog_: (a, t, s, d) => auditLogs.push({ a, t, s, d }),
  };
  vm.runInNewContext(block, sb);

  // Non-admin blocked from every mutation
  assert.throws(() => sb.publishCanaryRelease({ versionCode: 2, versionName: '1.1.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk' }), /Admin/);
  assert.throws(() => sb.promoteCanaryToStable(), /Admin/);
  assert.throws(() => sb.rollbackStableVersion(1), /Admin/);
  assert.throws(() => sb.clearCanaryRelease(), /Admin/);

  // Admin rejects non-GitHub URL, bad SHA-256, and HTTP 404 URLs
  activeUser = { gmail: 'owner@gmail.com', role: 'admin' };
  assert.throws(() => sb.publishCanaryRelease({ versionCode: 2, versionName: '2.0', apkUrl: 'https://evil.example/app.apk' }), /GitHub/);
  assert.throws(() => sb.publishCanaryRelease({ versionCode: 2, versionName: '2.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk', sha256: 'bad' }), /64-character/);
  assert.throws(
    () => sb.publishCanaryRelease({ versionCode: 3, versionName: '2.0.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk' }),
    /HTTP 404/
  );
  assert.ok(probeCalls.length >= 1);
  assert.equal(probeCalls[0].opts.method, 'get');
  assert.equal(probeCalls[0].opts.headers.Range, 'bytes=0-0');
  assert.equal(probeCalls[0].opts.followRedirects, true);
  assert.equal(probeCalls[0].opts.muteHttpExceptions, true);

  // Simulate broken pre-existing v2.0.0 (3) canary in Script Properties -> auto-cleared on getAndroidReleaseState!
  props.set('ANDROID_RELEASE_STATE_JSON', JSON.stringify({
    stable: null,
    canary: {
      versionCode: 3,
      versionName: '2.0.0',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk',
    },
    history: [{
      versionCode: 3,
      versionName: '2.0.0',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk',
    }],
  }));
  const adminView = sb.getAndroidReleaseState();
  assert.equal(adminView.canary, null);
  assert.ok(adminView.canaryClearedNotice.includes('HTTP 404'));
  // Releases dropdown contains real GitHub Releases: v1.1.1 (3), v1.1.0 (2), and legacy v1.0.0 (1) app-debug.apk (no phantom v2.0.0!)
  assert.deepEqual(
    Array.from(adminView.releases, (r) => r.versionName),
    ['1.1.1', '1.1.0', '1.0.0']
  );
  assert.deepEqual(
    Array.from(adminView.releases, (r) => r.versionCode),
    [3, 2, 1]
  );

  // promoteCanaryToStable also rejects if stored canary turned 404
  props.set('ANDROID_RELEASE_STATE_JSON', JSON.stringify({
    stable: null,
    canary: {
      versionCode: 3,
      versionName: '2.0.0',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v2.0.0/lucifer-omniverse.apk',
    },
    history: [],
  }));
  assert.throws(() => sb.promoteCanaryToStable(), /HTTP 404/);

  // clearCanaryRelease clears canary cleanly
  const cleared = sb.clearCanaryRelease();
  assert.equal(cleared.canary, null);

  // Admin publishes v1.0.0 (200) stable and v1.1.0 (206) canary
  const s1 = sb.setStableVersion({ versionCode: 1, versionName: '1.0.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.0.0/lucifer-omniverse.apk', sha256: '1'.repeat(64), changelog: 'Initial' });
  assert.equal(s1.stable.versionCode, 1);

  const c2 = sb.publishCanaryRelease({ versionCode: 2, versionName: '1.1.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk', sha256: '2'.repeat(64), changelog: 'Canary test' });
  assert.equal(c2.canary.versionCode, 2);

  // Non-admin sees ONLY stable v1 (NO canary, NO history, NO releases!)
  activeUser = { gmail: 'friend@gmail.com', role: 'user' };
  const friendView = sb.getAndroidReleaseState();
  assert.equal(friendView.isAdmin, false);
  assert.equal(friendView.stable.versionCode, 1);
  assert.equal(friendView.canary, undefined);
  assert.equal(friendView.history, undefined);
  assert.equal(friendView.releases, undefined);

  // Admin promotes canary v1.1.0 -> stable, then rolls back to v1.0.0 with downgrade warning
  activeUser = { gmail: 'owner@gmail.com', role: 'admin' };
  const prom = sb.promoteCanaryToStable();
  assert.equal(prom.stable.versionCode, 2);
  assert.equal(prom.canary, null);

  const rb = sb.rollbackStableVersion(1);
  assert.equal(rb.stable.versionCode, 1);
  assert.equal(rb.isDowngrade, true);
  assert.ok(rb.downgradeWarning.includes('INSTALL_FAILED_VERSION_DOWNGRADE'));
  assert.ok(auditLogs.length >= 5);
});

test('Android rollout UI: non-admin hides Admin Release Control & canary; admin sees only real published GitHub releases (no guessed future versions)', () => {
  const ctx = loadSprintModules({ isNative: true, platform: 'android', updaterPlugin: { addListener() {} } });
  // Non-admin state
  ctx.mod.AppUpdater._applyStatePayload({
    ok: true,
    isAdmin: false,
    stable: { versionCode: 1, versionName: '1.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1/app.apk' },
    canary: { versionCode: 9, versionName: '9.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v9/app.apk' },
    history: [{ versionCode: 1, versionName: '1.0', apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1/app.apk' }],
  }, { versionCode: 2, versionName: '2.0' });
  assert.equal(ctx.mod.AppUpdater._canary, null);
  assert.equal(ctx.mod.AppUpdater._isDowngradeTarget, true);
  assert.equal(ctx.mod.AppUpdater._versionMismatch, true);
  ctx.mod.SelfServiceHub.openTab();
  const panel = ctx.doc.getElementById('omni-hub-docked-panel');
  assert.equal(panel.innerHTML.includes('Admin Release Control'), false);
  ctx.mod.SelfServiceHub.open('releases');
  assert.equal(panel.innerHTML.includes('Canary Channel'), false);

  // Empty releases[] shows honest empty-state message (NO fake seed, NO guessed future versions!)
  ctx.mod.AppUpdater._selectedReleaseKey = '';
  ctx.mod.AppUpdater._applyStatePayload({ ok: true, isAdmin: true, releases: [] }, { versionCode: 1, versionName: '1.0.0' });
  assert.equal(ctx.mod.AppUpdater._releases.length, 0);
  const emptyHtml = ctx.mod.AppUpdater.renderAdminReleaseHtml();
  assert.equal(emptyHtml.includes('id="adm-rel-next-select"'), false);
  assert.equal(emptyHtml.includes('2.0.0 (code 2) — Major'), false);
  assert.equal(emptyHtml.includes('id="adm-rel-name"'), false);
  assert.equal(emptyHtml.includes('id="adm-rel-code"'), false);
  assert.equal(emptyHtml.includes('id="adm-rel-url"'), false);
  assert.ok(emptyHtml.includes('No published GitHub Releases found yet.'));
  assert.ok(emptyHtml.includes('This Phone: v1.0.0'));
  assert.ok(emptyHtml.includes('Live for Everyone: None'));

  // Real published GitHub releases populate dropdown with Patch label on v1.1.1 and keep v1.1.0 + v1.0.0 selectable
  ctx.mod.AppUpdater._applyStatePayload({
    ok: true,
    isAdmin: true,
    canary: {
      versionCode: 3,
      versionName: '1.1.1',
      apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/lucifer-omniverse.apk',
    },
    releases: [
      {
        versionCode: 3,
        versionName: '1.1.1',
        tag: 'v1.1.1',
        apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/lucifer-omniverse.apk',
        sha256: '3'.repeat(64),
        changelog: 'Patch release',
        publishedAt: '2026-12-26T16:00:00Z',
        source: 'github',
      },
      {
        versionCode: 2,
        versionName: '1.1.0',
        tag: 'v1.1.0',
        apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.0/lucifer-omniverse.apk',
        sha256: '4'.repeat(64),
        changelog: 'Discover Top 10 & Leaderboard',
        publishedAt: '2026-12-26T15:43:41Z',
        source: 'github',
      },
      {
        versionCode: 1,
        versionName: '1.0.0',
        tag: 'v1.0.0',
        apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.0.0/app-debug.apk',
        sha256: '6'.repeat(64),
        changelog: 'Initial release',
        publishedAt: '2026-12-26T15:12:30Z',
        source: 'github',
      },
    ],
  }, { versionCode: 1, versionName: '1.0.0' });
  const relHtml = ctx.mod.AppUpdater.renderAdminReleaseHtml();
  assert.ok(relHtml.includes('This Phone: v1.0.0'));
  assert.ok(relHtml.includes('Live for Everyone: None'));
  assert.ok(relHtml.includes('Select Version'));
  assert.ok(relHtml.includes('id="adm-rel-select"'));
  assert.ok(relHtml.includes('id="adm-rel-sync-btn"'));
  assert.ok(relHtml.includes('v1.1.1 (code 3) • Dec 26 • Patch — Canary'));
  assert.ok(relHtml.includes('v1.1.0 (code 2) • Dec 26'));
  assert.ok(relHtml.includes('v1.0.0 (code 1) • Dec 26'));
  assert.ok(relHtml.includes('Install on My Phone'));
  assert.ok(relHtml.includes('Mark as Working (Release to Everyone)'));
  assert.equal(relHtml.includes('Stage Canary'), false);
  assert.equal(relHtml.includes('Clear Canary'), false);
  assert.equal(relHtml.includes('Promote Canary to Stable'), false);
  assert.equal(relHtml.includes('Set as Stable (All Users)'), false);
  assert.ok(relHtml.includes('higher-versionCode hotfix'));

  // Code.gs registers syncGitHubReleases & clearCanaryRelease strictly as admin-only
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  assert.ok(codeGs.includes('syncGitHubReleases: true'));
  assert.ok(codeGs.includes('clearCanaryRelease: true'));
  assert.ok(codeGs.includes('function mergeAndroidReleases_('));

  // AdminConsole wires Releases tab gated to Android admin only
  const html = fs.readFileSync(path.join(ROOT, 'apps_script', 'Index.html'), 'utf8');
  assert.ok(html.includes('data-adm-tab="releases"'));
  assert.ok(html.includes('showRelTab ?'));
  assert.ok(html.includes('renderAdminReleaseHtml()'));
  assert.ok(html.includes('bindAdminReleaseEvents(el)'));
  assert.ok(html.includes('notifyAppReady'));
  assert.ok(html.includes('CapacitorUpdater'));

  // Capgo self-hosted manual mode config verified
  const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'mobile', 'capacitor.config.json'), 'utf8'));
  assert.equal(capCfg.plugins.CapacitorUpdater.autoUpdate, 'off');
  assert.equal(capCfg.plugins.CapacitorUpdater.statsUrl, '');
  assert.equal(capCfg.plugins.CapacitorUpdater.resetWhenUpdate, true);
  assert.equal(capCfg.plugins.CapacitorUpdater.appReadyTimeout, 10000);
});

test('v1.2.1 presence sanitization clamps Naruto 1095/1727 & OTA startUpdate routes eligible builds to Capgo web-bundle.zip', async () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  assert.ok(codeGs.includes('repairStalePresenceLabels: true'));
  const start = codeGs.indexOf('function getKnownSeriesEpisodeCap_(');
  const end = codeGs.indexOf('function enforceWriteRateLimit_(');
  assert.ok(start > 0 && end > start);
  const writes = [];
  const appUsers = [
    { rowNumber: 2, gmail: 'owner@gmail.com', currentAnime: 'Naruto Shippuden', currentEpLabel: 'Ep 1095 / 1727' },
    { rowNumber: 3, gmail: 'friend@gmail.com', currentAnime: 'Solo Leveling', currentEpLabel: 'Ep 7 / 12' },
  ];
  const sb = {
    AUTH_CONTEXT_: { gmail: 'owner@gmail.com', role: 'admin' },
    requireAdmin_: () => ({ gmail: 'owner@gmail.com', role: 'admin' }),
    withScriptLock_: (fn) => fn(),
    makeError_: (m) => new Error(m),
    appendAuditLog_: () => {},
    SpreadsheetApp: { getActiveSpreadsheet: () => ({}) },
    readAppUsersRows_: () => ({
      rows: appUsers,
      sheet: { getRange: (r, c) => ({ setValue: (v) => writes.push({ r, c, v }) }) },
    }),
  };
  vm.runInNewContext(codeGs.slice(start, end), sb);

  assert.equal(sb.sanitizePresenceEpLabel_('Naruto Shippuden', 'Ep 1095 / 1727', null), 'Ep 500 / 500');
  assert.equal(
    sb.sanitizePresenceEpLabel_('Naruto Shippuden', 'Ep 1095 / 1727', { currentEpisode: 96, totalEpisodes: 500 }),
    'Ep 96 / 500'
  );
  assert.equal(sb.sanitizePresenceEpLabel_('Solo Leveling', 'Ep 7 / 12', null), 'Ep 7 / 12');

  const rep = sb.repairStalePresenceLabels();
  assert.equal(rep.repairedCount, 1);
  assert.deepEqual(writes, [{ r: 2, c: 8, v: 'Ep 500 / 500' }]);

  // OTA startUpdate prefers Capgo web-bundle.zip when installed.versionCode >= minNativeVersionCode
  let capDl = 0;
  let capSet = 0;
  let apkDl = 0;
  const ctx = loadSprintModules({
    isNative: true,
    platform: 'android',
    updaterPlugin: { addListener() {}, downloadAndInstall: async () => { apkDl += 1; return { started: true }; } },
  });
  ctx.win.Capacitor.Plugins.CapacitorUpdater = {
    download: async () => { capDl += 1; return { id: 'b1' }; },
    set: async () => { capSet += 1; return {}; },
    notifyAppReady: async () => ({}),
  };
  ctx.mod.AppUpdater._installed = { versionCode: 7, versionName: '1.2.0' };
  await ctx.mod.AppUpdater.startUpdate({
    versionCode: 8,
    versionName: '1.2.1',
    minNativeVersionCode: 7,
    bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.1/web-bundle.zip',
    bundleSha256: 'a'.repeat(64),
    apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.1/lucifer-omniverse.apk',
  });
  assert.equal(capDl, 1);
  assert.equal(capSet, 1);
  assert.equal(apkDl, 0);

  // Older native shell (< minNativeVersionCode) falls back to APK installer
  ctx.mod.AppUpdater._installed = { versionCode: 6, versionName: '1.1.4' };
  await ctx.mod.AppUpdater.startUpdate({
    versionCode: 8,
    versionName: '1.2.1',
    minNativeVersionCode: 7,
    bundleUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.1/web-bundle.zip',
    bundleSha256: 'a'.repeat(64),
    apkUrl: 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.2.1/lucifer-omniverse.apk',
  });
  assert.equal(apkDl, 1);
});
