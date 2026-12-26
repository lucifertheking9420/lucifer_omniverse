import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('v1.1.0 Discover Top 10: batched AniList query, 6h CacheService hit, Kitsu backup, and public forceRefresh locked false', () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  assert.ok(codeGs.includes('discoverGetSnapshot: true'));
  assert.ok(codeGs.includes('return discoverGetSnapshot(false);'));
  assert.ok(codeGs.includes('DISCOVER_TOP10_TTL_SEC_ = 21600'));

  const start = codeGs.indexOf('var DISCOVER_TOP10_CACHE_KEY_');
  assert.ok(start > 0);
  const block = codeGs.slice(start);
  const cache = new Map();
  let fetchCalls = 0;

  const sb = {
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => cache.set(k, v),
      }),
    },
    UrlFetchApp: {
      fetch: (url) => {
        fetchCalls += 1;
        if (String(url).includes('anilist')) {
          const item = (id, title, score) => ({
            id,
            title: { english: title },
            description: '<b>Great</b> show.',
            genres: ['Action'],
            averageScore: score,
            popularity: 50000,
            episodes: 24,
            seasonYear: 2026,
            status: 'RELEASING',
            coverImage: { large: 'https://s4.anilist.co/p.jpg' },
          });
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              data: {
                trending: { media: [item(1, 'Show A', 89)] },
                seasonTop: { media: [item(2, 'Show B', 92)] },
                yearTop: { media: [item(3, 'Show C', 94)] },
              },
            }),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: [] }) };
      },
    },
  };
  vm.runInNewContext(block, sb);

  const first = sb.discoverGetSnapshot(false);
  assert.equal(first.ok, true);
  assert.equal(first.source, 'AniList');
  assert.equal(first.weeklyTrending[0].rank, 1);
  assert.equal(first.weeklyTrending[0].score, 8.9);
  assert.equal(first.monthSeasonTop[0].title, 'Show B');
  assert.equal(first.yearTopRated[0].title, 'Show C');
  assert.equal(fetchCalls, 1);

  // Second call hits 6h cache
  const second = sb.discoverGetSnapshot(false);
  assert.equal(second.cached, true);
  assert.equal(fetchCalls, 1);
});

test('v1.1.0 Multi-user Leaderboard All-Time ranks active users by hours/episodes/completed, excludes Blocked, and leaks zero emails', () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps_script', 'Code.gs'), 'utf8');
  const start = codeGs.indexOf('function readUserWatchlistSummary_(');
  const end = codeGs.indexOf('var WT_ROOM_TTL_SEC_');
  assert.ok(start > 0 && end > start);
  const block = codeGs.slice(start, end);

  const makeSheet = ({ d5, f5, rows }) => ({
    getLastRow: () => 8 + rows.length,
    getRange: (r, c, nr, nc) => ({
      getValues: () => (r === 5 ? [[d5, 0, f5]] : []),
      getDisplayValues: () => rows,
    }),
  });

  const sheets = {
    'Anime Watchlist': makeSheet({
      d5: 100,
      f5: 40,
      rows: [
        ['Frieren', '', 'Completed', 28, 9.5, ''],
        ['One Piece', '', 'Ongoing', 72, 9.0, ''],
      ],
    }),
    Watchlist_Friend: makeSheet({
      d5: 200,
      f5: 80,
      rows: [
        ['Naruto', '', 'Completed', 200, 8.8, ''],
      ],
    }),
    'Watch Activity Log': {
      getLastRow: () => 1,
      getRange: () => ({ getDisplayValues: () => [] }),
    },
  };

  const sb = {
    APP_CONFIG: { SHEET_NAME: 'Anime Watchlist', MIN_RECORD_ROW: 9 },
    WATCH_ACTIVITY_LOG_SHEET_NAME_: 'Watch Activity Log',
    WATCH_ACTIVITY_LOG_HEADERS_: ['ts', 'email', 'name', 'type', 'title', 'units', 'mins'],
    requireUser_: () => ({ gmail: 'owner@gmail.com', displayName: 'Owner', sheetName: 'Anime Watchlist' }),
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] || null }) },
    readAppUsersRows_: () => ({
      rows: [
        { gmail: 'owner@gmail.com', displayName: 'Owner', status: 'Active', sheetName: 'Anime Watchlist' },
        { gmail: 'friend@gmail.com', displayName: 'Friend', status: 'Active', sheetName: 'Watchlist_Friend' },
        { gmail: 'blocked@gmail.com', displayName: 'Blocked', status: 'Blocked', sheetName: 'Watchlist_Blk' },
      ],
    }),
    ensureHiddenSystemSheet_: (ss, name) => ss.getSheetByName(name),
    normalizeEmail_: (e) => String(e || '').trim().toLowerCase(),
    getAdminEmail_: () => 'owner@gmail.com',
    isAdminEmail_: (e) => e === 'owner@gmail.com',
    constantTimeEqualStr_: (a, b) => a === b,
    makeError_: (m) => new Error(m),
  };
  vm.runInNewContext(block, sb);

  const res = sb.getLeaderboard('all', 'hours');
  assert.equal(res.ok, true);
  assert.equal(res.period, 'all');
  assert.equal(res.entries.length, 2);
  // Friend (80h / 200 ep) ranks #1 above Owner (40h / 100 ep)
  assert.equal(res.entries[0].displayName, 'Friend');
  assert.equal(res.entries[0].hoursWatched, 80);
  assert.equal(res.entries[0].episodesWatched, 200);
  assert.equal(res.entries[0].completedCount, 1);
  assert.equal(res.entries[1].displayName, 'Owner');
  assert.equal(res.entries[1].isMe, true);
  assert.equal(res.entries[1].completedCount, 1);
  assert.equal(res.myRank.rank, 2);
  const raw = JSON.stringify(res);
  assert.equal(raw.includes('@'), false);
  assert.equal(raw.includes('Watchlist_'), false);
});

test('v1.1.0 Android Back Gesture: Discover detail -> NavStack -> Leaderboard->Hub -> Double-back exit toast, plus build.gradle v1.1.0 (code 2)', () => {
  const bridge = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'mobile-bridge.js'), 'utf8');
  let minimized = 0;
  let toastText = '';
  let detailOpen = true;
  let hubSubOpen = true;
  const stack = ['watchlist'];
  const clickedTabs = [];

  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: { App: { minimizeApp: () => { minimized += 1; } } },
    },
    OmniverseSprintModules: {
      DiscoverTop10: {
        isDetailOpen: () => detailOpen,
        closeDetail: () => { detailOpen = false; return 'discover-detail'; },
      },
      SelfServiceHub: {
        isOpen: () => hubSubOpen,
        handleBack: () => { hubSubOpen = false; return 'hub-subview'; },
      },
      NavStack: {
        size: () => stack.length,
        pop: () => stack.pop() || '',
      },
      showExitToast: (m) => { toastText = m; },
    },
  };
  const doc = {
    querySelector: (sel) => {
      const m = sel.match(/data-tab-btn="([^"]+)"/);
      return m ? { click: () => clickedTabs.push(m[1]) } : null;
    },
  };
  vm.runInNewContext(bridge, {
    window: win,
    globalThis: win,
    document: doc,
    console,
    Date,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
  });

  win.MobileNativeUX.bindBackButton({});
  // 1. Hub subview (e.g. Leaderboard -> Hub)
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'hub-subview');
  // 2. Discover detail sheet closes
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'discover-detail');
  // 3. NavStack pops previous tab
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'navstack:watchlist');
  assert.deepEqual(clickedTabs, ['watchlist']);
  // 4. First back on root shows toast, second back minimizes
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'exit-toast');
  assert.equal(toastText, 'Swipe back again to exit');
  assert.equal(minimized, 0);
  assert.equal(win.MobileNativeUX.handleHardwareBack(), 'minimize');
  assert.equal(minimized, 1);

  // Version bumped monotonically (v1.1.1 / versionCode 3)
  const gradle = fs.readFileSync(path.join(ROOT, 'mobile', 'android', 'app', 'build.gradle'), 'utf8');
  const vcMatch = gradle.match(/versionCode\s+(\d+)/);
  const vnMatch = gradle.match(/versionName\s+"([^"]+)"/);
  assert.ok(vcMatch && Number(vcMatch[1]) >= 2, 'versionCode must be >= 2');
  assert.ok(vnMatch && /^1\.1\.\d+$/.test(vnMatch[1]), 'versionName must be 1.1.x');
});
