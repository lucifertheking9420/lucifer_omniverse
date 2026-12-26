import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CODE_GS_PATH = path.join(ROOT, 'apps_script', 'Code.gs');

function createHarness({ isAdminConfigured = true } = {}) {
  const code = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const sheets = new Map();
  const makeSheetObj = (name, initialRows = null) => {
    const rows = initialRows || Array.from({ length: 16 }, () => Array(16).fill(''));
    let hidden = false;
    const ensure = (r, c) => {
      while (rows.length <= r) rows.push(Array(16).fill(''));
      while (rows[r].length <= c) rows[r].push('');
    };
    const makeRng = (r, c, nr = 1, nc = 1) => {
      if (typeof r === 'string') {
        const m = r.match(/^([A-Z]+)(\d+)$/i);
        const ci = m ? m[1].toUpperCase().charCodeAt(0) - 64 : 1;
        const ri = m ? Number(m[2]) : 1;
        return {
          getFormula: () => { ensure(ri - 1, ci - 1); const v = String(rows[ri - 1][ci - 1] || ''); return v.startsWith('=') ? v : ''; },
          getDisplayValue: () => { ensure(ri - 1, ci - 1); return String(rows[ri - 1][ci - 1] ?? ''); },
          getValue: () => { ensure(ri - 1, ci - 1); return rows[ri - 1][ci - 1]; },
          setValue: (v) => { ensure(ri - 1, ci - 1); rows[ri - 1][ci - 1] = v; },
        };
      }
      return {
        getValues: () => Array.from({ length: nr }, (_, ri) => Array.from({ length: nc }, (__, ci) => { ensure(r - 1 + ri, c - 1 + ci); return rows[r - 1 + ri][c - 1 + ci]; })),
        getDisplayValues: () => Array.from({ length: nr }, (_, ri) => Array.from({ length: nc }, (__, ci) => { ensure(r - 1 + ri, c - 1 + ci); return String(rows[r - 1 + ri][c - 1 + ci] ?? ''); })),
        getValue: () => { ensure(r - 1, c - 1); return rows[r - 1][c - 1]; },
        getFormula: () => { ensure(r - 1, c - 1); const v = String(rows[r - 1][c - 1] || ''); return v.startsWith('=') ? v : ''; },
        getFormulas: () => Array.from({ length: nr }, (_, ri) => Array.from({ length: nc }, (__, ci) => { ensure(r - 1 + ri, c - 1 + ci); const v = String(rows[r - 1 + ri][c - 1 + ci] || ''); return v.startsWith('=') ? v : ''; })),
        setValue: (v) => { ensure(r - 1, c - 1); rows[r - 1][c - 1] = v; },
        setValues: (mat) => mat.forEach((ra, ri) => ra.forEach((v, ci) => { ensure(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = v; })),
        setFormula: (f) => { ensure(r - 1, c - 1); rows[r - 1][c - 1] = f; },
        setFontWeight: () => {},
        clearContent: () => { for (let ri = 0; ri < nr; ri++) for (let ci = 0; ci < nc; ci++) { ensure(r - 1 + ri, c - 1 + ci); rows[r - 1 + ri][c - 1 + ci] = ''; } },
      };
    };
    const sheetObj = {
      _rows: rows,
      _isHidden: () => hidden,
      getName: () => name,
      setName: (n) => { sheets.delete(name); name = n; sheets.set(n, sheetObj); },
      hideSheet: () => { hidden = true; },
      setFrozenRows: () => {},
      getLastRow: () => {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].some((v) => String(v || '').trim() !== '')) return i + 1;
        }
        return 1;
      },
      getRange: makeRng,
      deleteRow: (rowNum) => { rows.splice(rowNum - 1, 1); rows.push(Array(16).fill('')); },
    };
    return sheetObj;
  };

  const adminRows = Array.from({ length: 78 }, () => Array(16).fill(''));
  adminRows[3] = ['Total Seasons', 'Completed', '', 'Episodes', '', 'Hours', '', 'Active', '', 'Avg Rating'];
  adminRows[4] = ['=COUNTA(A9:A77)', '0', '', '89', '', '2.0', '', '1', '', '9.0'];
  adminRows[7] = ['Name', 'Cover', 'Status', 'Ep Now', 'Ep Total', 'Progress', 'Spark', 'Genre', 'Platform', 'Rating', 'Notes', 'Franchise', 'Poster', 'Synopsis', 'Year', 'Source'];
  adminRows[8] = ['Black Clover', '=MAP(A9:A77)', 'Ongoing', '89', '170', '=IF(E9>0,D9/E9,0)', '=SPARKLINE(D9)', 'Action', 'Crunchyroll', '9.0', 'Elf', 'Black Clover', '', '', '2017', ''];
  sheets.set('Anime Watchlist', makeSheetObj('Anime Watchlist', adminRows));

  const userRows = Array.from({ length: 78 }, () => Array(16).fill(''));
  userRows[3] = adminRows[3].slice();
  userRows[4] = ['1', '0', '', '5', '', '2.0', '', '1', '', '8.5'];
  userRows[7] = adminRows[7].slice();
  userRows[8] = ['Frieren', '', 'Ongoing', '5', '28', '=IF(E9>0,D9/E9,0)', '=SPARKLINE(D9)', 'Fantasy', 'Crunchyroll', '8.5', '', 'Frieren', '', '', '2023', ''];
  sheets.set('Watchlist_User_friend', makeSheetObj('Watchlist_User_friend', userRows));

  const adminTok = 'oms_test_admin_tok';
  const userTok = 'oms_test_user_tok';
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const futureIso = new Date(Date.now() + 86400_000).toISOString();
  const appUsersRows = Array.from({ length: 10 }, () => Array(13).fill(''));
  appUsersRows[0] = ['gmail', 'displayName', 'role', 'status', 'sheetName', 'proxyAllowed', 'currentAnime', 'currentEpLabel', 'lastWatchingAt', 'sessionHash', 'sessionExpiresAt', 'createdAt', 'lastActiveAt'];
  appUsersRows[1] = ['owner@gmail.com', 'Owner', 'admin', 'Active', 'Anime Watchlist', 'On', '', '', '', hash(adminTok), futureIso, '2026-01-01T00:00:00.000Z', '2026-12-26T00:00:00.000Z'];
  appUsersRows[2] = ['friend@gmail.com', 'Friend', 'user', 'Active', 'Watchlist_User_friend', 'Off', 'Frieren', 'Ep 5 / 28', '2026-12-26T00:00:00.000Z', hash(userTok), futureIso, '2026-01-01T00:00:00.000Z', '2026-12-26T00:00:00.000Z'];
  sheets.set('App Users', makeSheetObj('App Users', appUsersRows));

  const propsStore = {
    GOOGLE_CLIENT_ID: 'web-123.apps.googleusercontent.com',
    ADMIN_EMAIL: isAdminConfigured ? 'owner@gmail.com' : '',
  };
  const cacheStore = new Map();
  const makeProps = (st) => ({
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(st, k) ? st[k] : null),
    setProperty: (k, v) => { st[k] = String(v); },
    setProperties: (o) => Object.entries(o).forEach(([k, v]) => { st[k] = String(v); }),
    deleteProperty: (k) => { delete st[k]; },
  });
  const sandbox = {
    console, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_a, t) => [...crypto.createHash('sha256').update(String(t)).digest()],
      getUuid: () => crypto.randomUUID(),
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => '' }), getActiveUser: () => ({ getEmail: () => '' }) },
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getSheets: () => Array.from(sheets.values()),
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = makeSheetObj(n); sheets.set(n, s); return s; },
        deleteSheet: (sh) => { if (sh && typeof sh.getName === 'function') sheets.delete(sh.getName()); },
      }),
    },
    PropertiesService: { getScriptProperties: () => makeProps(propsStore), getUserProperties: () => makeProps({}) },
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
  const call = (body, tok = '') =>
    JSON.parse(sandbox.doPost({ parameter: {}, headers: tok ? { 'X-Session-Token': tok } : {}, postData: { contents: JSON.stringify(body) } }).getContent());
  return { sandbox, sheets, call, adminTok, userTok, propsStore };
}

test('Sprint 1: AuditLog, ErrorLog redaction, formula injection guard, player host allowlist, and RBAC denial logging', () => {
  const { sandbox, sheets, call, adminTok, userTok } = createHarness();

  // 1. Formula injection guard
  assert.equal(sandbox.sanitizeSheetFormulaText_('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sandbox.sanitizeSheetFormulaText_('+cmd|calc'), "'+cmd|calc");
  assert.equal(sandbox.sanitizeSheetFormulaText_('-1+1'), "'-1+1");
  assert.equal(sandbox.sanitizeSheetFormulaText_('@IMPORTXML()'), "'@IMPORTXML()");
  assert.equal(sandbox.sanitizeSheetFormulaText_('Black Clover'), 'Black Clover');

  // 2. Player host allowlist
  assert.equal(sandbox.isAllowedPlayerHost_('https://megaplay.buzz/embed/123'), true);
  assert.equal(sandbox.isAllowedPlayerHost_('https://sub.anikoto.cz/watch'), true);
  assert.equal(sandbox.isAllowedPlayerHost_('https://evil.example.com/exploit'), false);
  assert.equal(sandbox.isAllowedPlayerHost_('javascript:alert(1)'), false);
  assert.equal(sandbox.isAllowedPlayerHost_('http://localhost:8080/x'), false);

  // 3. Error redaction hides tokens & stack traces
  const cleaned = sandbox.redactInternalError_('Failed oms_abc1234567890 token\n    at secretFn (Code.gs:123:4)');
  assert.equal(cleaned.includes('oms_abc'), false);
  assert.equal(cleaned.includes('Code.gs:123'), false);

  // 4. Normal user calling admin-only action is rejected with 403 AND logged in hidden AuditLog
  const denied = call({ action: 'runSecuritySelfTest' }, userTok);
  assert.equal(denied.ok, false);
  assert.equal(denied.status_code, 403);
  const auditSheet = sheets.get('AuditLog');
  assert.ok(auditSheet, 'AuditLog tab should be created');
  assert.equal(auditSheet._isHidden(), true);
  assert.equal(auditSheet._rows[1][1], 'friend@gmail.com');
  assert.equal(auditSheet._rows[1][5], 'denied');

  // 5. Normal user cannot read admin tab via client-supplied sheetName
  const userBoot = call({ action: 'bootstrap', bypassCache: true, sheetName: 'Anime Watchlist' }, userTok);
  assert.equal(userBoot.ok, true);
  assert.equal(userBoot.user.sheetName, 'Watchlist_User_friend');
  assert.equal(userBoot.records[0].name, 'Frieren');

  // 6. Admin runs security self-test successfully
  const selfTest = call({ action: 'runSecuritySelfTest' }, adminTok);
  assert.equal(selfTest.ok, true);
  assert.equal(selfTest.checks.formulaInjectionBlocked, true);
  assert.equal(selfTest.checks.playerHostAllowlistBlocksBad, true);
  assert.equal(selfTest.checks.errorRedactionActive, true);
});

test('Sprint 2: AppSettings, Feedback inbox, AuditLog/ErrorLog viewer, Admin Dashboard, export/reset/archive', () => {
  const { sheets, call, adminTok, userTok } = createHarness();

  // Global settings: admin saves, normal user is denied 403
  assert.equal(call({ action: 'saveGlobalSettings', signupMode: 'approval_required' }, userTok).status_code, 403);
  const savedCfg = call({
    action: 'saveGlobalSettings',
    signupMode: 'approval_required',
    announcementEnabled: true,
    announcementText: 'Welcome to Sprint 2!',
  }, adminTok);
  assert.equal(savedCfg.ok, true);
  assert.equal(savedCfg.settings.signupMode, 'approval_required');
  assert.equal(call({ action: 'getAuthConfig' }).publicSettings.announcementText, 'Welcome to Sprint 2!');

  // Feedback inbox: user submits to 'App Feedback' (formula injection neutralized!), admin lists/resolves/deletes
  const fb = call({ action: 'submitUserFeedback', type: 'request', title: '=HACK()', message: 'Please add Mob Psycho 100', appVersion: '2.0' }, userTok);
  assert.equal(fb.ok, true);
  assert.equal(fb.sheetName, 'App Feedback');
  assert.equal(call({ action: 'listFeedback' }, userTok).status_code, 403);
  const fbList = call({ action: 'listFeedback' }, adminTok);
  assert.equal(fbList.ok, true);
  assert.equal(fbList.sheetName, 'App Feedback');
  assert.equal(fbList.items.length, 1);
  assert.equal(fbList.unreadCount, 1);
  assert.equal(fbList.items[0].title, "'=HACK()");
  assert.equal(fbList.items[0].appVersion, '2.0');
  const fbDone = call({ action: 'updateFeedbackStatus', id: fb.id, status: 'resolved', adminNote: 'Added!' }, adminTok);
  assert.equal(fbDone.status, 'resolved');
  assert.equal(call({ action: 'listFeedback' }, adminTok).unreadCount, 0);
  const fbDel = call({ action: 'deleteFeedback', id: fb.id }, adminTok);
  assert.equal(fbDel.ok, true);
  assert.equal(call({ action: 'deleteFeedback', id: fb.id }, userTok).status_code, 403);

  // Admin dashboard stats + AuditLog
  const dash = call({ action: 'getAdminDashboardStats' }, adminTok);
  assert.equal(dash.ok, true);
  assert.equal(dash.stats.totalUsers, 2);
  assert.equal(dash.stats.totalEpisodes, 94);
  const logs = call({ action: 'getAuditLog', limit: 20 }, adminTok);
  assert.equal(logs.ok, true);
  assert.ok(logs.entries.length >= 3);

  // Per-user export + reset (preserves B/F/G formulas!) + refuse resetting master admin tab
  const exp = call({ action: 'exportUserWatchlistJson', gmail: 'friend@gmail.com' }, adminTok);
  assert.equal(exp.ok, true);
  assert.equal(exp.records[0].name, 'Frieren');
  assert.equal(call({ action: 'resetUserWatchlist', gmail: 'owner@gmail.com', confirmed: true }, adminTok).ok, false);
  const rst = call({ action: 'resetUserWatchlist', gmail: 'friend@gmail.com', confirmed: true }, adminTok);
  assert.equal(rst.ok, true);
  const friendSheet = sheets.get('Watchlist_User_friend');
  assert.equal(friendSheet._rows[8][0], '');
  assert.equal(friendSheet._rows[8][5], '=IF(E9>0,D9/E9,0)');

  // Archive renames & hides friend tab without deleting data
  const arch = call({ action: 'archiveUserWatchlistTab', gmail: 'friend@gmail.com', confirmed: true }, adminTok);
  assert.equal(arch.ok, true);
  assert.match(arch.archivedName, /^Archive_/);
  assert.equal(sheets.has(arch.archivedName), true);
  assert.equal(sheets.get(arch.archivedName)._isHidden(), true);
});

test('Sprint 3: Self-service exportMyWatchlist, requestDeleteMyData, and signup/maintenance enforcement', () => {
  const { call, adminTok, userTok } = createHarness();
  const mine = call({ action: 'exportMyWatchlist' }, userTok);
  assert.equal(mine.ok, true);
  assert.equal(mine.sheetName, 'Watchlist_User_friend');
  assert.equal(mine.records[0].name, 'Frieren');

  assert.equal(call({ action: 'requestDeleteMyData', confirmed: true }, adminTok).ok, false);
  const delReq = call({ action: 'requestDeleteMyData', confirmed: true }, userTok);
  assert.equal(delReq.ok, true);
  assert.match(delReq.ticketId, /^fb_/);
});

test('Sprint 7: Opt-in leaderboard defaults OFF (zero emails exposed) and weekly digest preview works', () => {
  const { call, adminTok, userTok } = createHarness();
  const initialBoard = call({ action: 'getOptInLeaderboard' }, userTok);
  assert.equal(initialBoard.ok, true);
  assert.equal(initialBoard.defaultEnabled, false);
  assert.equal(initialBoard.leaderboard.length, 0);

  call({ action: 'saveSocialSettings', optIn: true }, adminTok);
  const optedBoard = call({ action: 'getOptInLeaderboard' }, userTok);
  assert.equal(optedBoard.leaderboard.length, 1);
  assert.equal(optedBoard.leaderboard[0].displayName, 'Owner');
  assert.equal(optedBoard.leaderboard[0].episodesWatched, 89);
  assert.equal(JSON.stringify(optedBoard).includes('@'), false);

  const digest = call({ action: 'getWeeklyDigestPreview' }, adminTok);
  assert.equal(digest.ok, true);
  assert.equal(digest.deliveryConfigured.telegram, false);
  assert.equal(digest.deliveryConfigured.email, false);
});

test('Duplicate admin entry deduplication and safe Watchlist_* cleanup preserve master & friend tabs', () => {
  const { sheets, call, adminTok, userTok } = createHarness();
  const makeDup = (name) => {
    const sh = sheets.get('Anime Watchlist');
    sheets.set(name, {
      getName: () => name,
      setName: () => {},
      hideSheet: () => {},
      _rows: sh._rows.slice(0, 1),
    });
  };
  makeDup('Watchlist_Owner_owner');
  const appUsers = sheets.get('App Users');
  // Add a duplicate admin row in App Users
  appUsers._rows[3] = ['OWNER@GMAIL.COM', 'Owner Dup', 'user', 'Active', 'Watchlist_Owner_owner', 'Off', '', '', '', '', '', '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'];

  // Non-admin cannot run cleanup or deduplicate
  assert.equal(call({ action: 'deduplicateAdminEntries' }, userTok).status_code, 403);
  assert.equal(call({ action: 'cleanupDuplicateAdminTabs', mode: 'delete', confirmed: true }, userTok).status_code, 403);

  const dedup = call({ action: 'deduplicateAdminEntries' }, adminTok);
  assert.equal(dedup.ok, true);
  assert.equal(dedup.removedCount, 1);

  const clean = call({ action: 'cleanupDuplicateAdminTabs', mode: 'delete', confirmed: true }, adminTok);
  assert.equal(clean.ok, true);
  assert.equal(clean.cleanedCount, 1);
  assert.deepEqual(clean.remainingDuplicateTabs, []);
  assert.equal(sheets.has('Watchlist_Owner_owner'), false);
  assert.equal(sheets.has('Anime Watchlist'), true);
  assert.equal(sheets.has('Watchlist_User_friend'), true);
});

test('Weekly & Monthly Leaderboard: Watch Activity Log, IST boundaries, bulk guard, Blocked exclusion & strict privacy', () => {
  const { sandbox, sheets, call, adminTok, userTok } = createHarness();

  // 1. Anime delta logging (2 episodes * 30m custom duration = 60m = 1.0h)
  assert.equal(sandbox.appendWatchActivity_({
    gmail: 'owner@gmail.com',
    displayName: 'Owner',
    mediaType: 'anime',
    title: 'Black Clover',
    unitsWatched: 2,
    durationMinutes: 60,
    source: 'tracker_update',
  }), true);

  // 2. Bulk retroactive edit (>24 episodes, manual) is skipped!
  assert.equal(sandbox.appendWatchActivity_({
    gmail: 'friend@gmail.com',
    displayName: 'Friend',
    mediaType: 'anime',
    title: 'One Piece',
    unitsWatched: 50,
    durationMinutes: 1200,
    source: 'tracker_update',
  }), false);

  // 3. Movie completion logs 1 unit + 120m
  assert.equal(sandbox.appendWatchActivity_({
    gmail: 'friend@gmail.com',
    displayName: 'Friend',
    mediaType: 'movie',
    title: 'Your Name',
    unitsWatched: 1,
    durationMinutes: 120,
    source: 'movie_complete',
  }), true);

  // 4. Hidden Watch Activity Log tab created
  const logSh = sheets.get('Watch Activity Log');
  assert.ok(logSh);
  assert.equal(logSh._isHidden(), true);

  // 5. Blocked user excluded & zero sensitive fields returned
  const blockedTok = 'oms_blocked_lb';
  const appUsers = sheets.get('App Users');
  appUsers._rows[3] = ['blk@gmail.com', 'BlockedGuy', 'user', 'Blocked', 'Watchlist_Blk', 'Off', '', '', '', crypto.createHash('sha256').update(blockedTok).digest('hex'), new Date(Date.now() + 86400_000).toISOString(), '2026-01-01T00:00:00.000Z', '2026-12-26T00:00:00.000Z'];
  sandbox.appendWatchActivity_({ gmail: 'blk@gmail.com', displayName: 'BlockedGuy', mediaType: 'anime', title: 'Hidden', unitsWatched: 10, durationMinutes: 600, source: 'player' });

  // Blocked caller gets 403
  assert.equal(call({ action: 'getLeaderboard', period: 'weekly' }, blockedTok).status_code, 403);

  // Hours sort: Friend (2.0h, 1 mov) ranks #1 ahead of Owner (1.0h, 2 ep)
  const wkHours = call({ action: 'getLeaderboard', period: 'weekly', sortBy: 'hours' }, userTok);
  assert.equal(wkHours.ok, true);
  assert.equal(wkHours.timezone, 'Asia/Kolkata');
  assert.equal(wkHours.entries.length, 2);
  assert.equal(wkHours.entries[0].displayName, 'Friend');
  assert.equal(wkHours.entries[0].hoursWatched, 2);
  assert.equal(wkHours.entries[0].unitsWatched, 1);
  assert.equal(wkHours.entries[0].moviesCount, 1);
  assert.equal(wkHours.entries[0].isMe, true);
  assert.equal(wkHours.entries[1].displayName, 'Owner');
  assert.equal(wkHours.myRank.rank, 1);
  // Strict privacy: NO gmail, NO sheetName, NO private titles!
  const serialized = JSON.stringify(wkHours);
  assert.equal(serialized.includes('@'), false);
  assert.equal(serialized.includes('Watchlist_'), false);
  assert.equal(serialized.includes('Your Name'), false);
  assert.equal(serialized.includes('Black Clover'), false);

  // Units sort: Owner (2 ep) ranks #1 ahead of Friend (1 mov)
  const wkUnits = call({ action: 'getLeaderboard', period: 'monthly', sortBy: 'units' }, adminTok);
  assert.equal(wkUnits.entries[0].displayName, 'Owner');
  assert.equal(wkUnits.entries[0].unitsWatched, 2);
  assert.equal(wkUnits.entries[0].isMe, true);

  // IST boundary sanity (Sunday 19:00 UTC = Monday 00:30 IST -> new week!)
  const sunUtcMs = Date.UTC(2026, 11, 20, 19, 0, 0);
  const b = sandbox.getIstPeriodBounds_('weekly', sunUtcMs);
  assert.match(b.rangeLabel, /^Mon Dec 21 – Sun Dec 27$/);
});

test('Watch Together rooms use CacheService only (no Watch Activity Log spam, zero emails leaked)', () => {
  const { sheets, call, adminTok, userTok } = createHarness();
  assert.equal(call({ action: 'wtCreateRoom', title: 'One Piece', episode: 1095 }).status_code, 401);

  const created = call({ action: 'wtCreateRoom', title: 'One Piece', episode: 1095, audioMode: 'dub', streamUrl: 'https://cdn.test/op.m3u8' }, adminTok);
  assert.equal(created.ok, true);
  assert.match(created.room.code, /^[A-Z0-9]{6}$/);
  assert.equal(created.room.isHost, true);
  assert.equal(created.room.isEmbedOnly, false);

  const joined = call({ action: 'wtJoinRoom', code: created.room.code }, userTok);
  assert.equal(joined.ok, true);
  assert.equal(joined.room.isHost, false);
  assert.equal(joined.room.participants.length, 2);
  assert.equal(JSON.stringify(joined).includes('@'), false);

  call({ action: 'wtSyncRoom', code: created.room.code, currentTime: 120, isPlaying: true }, adminTok);
  const guestView = call({ action: 'wtSyncRoom', code: created.room.code }, userTok);
  assert.equal(guestView.room.currentTime, 120);
  assert.equal(guestView.room.isPlaying, true);
  // Zero heartbeats written into Watch Activity Log!
  assert.equal(sheets.has('Watch Activity Log'), false);

  const left = call({ action: 'wtLeaveRoom', code: created.room.code }, adminTok);
  assert.equal(left.closed, true);
  assert.equal(call({ action: 'wtJoinRoom', code: created.room.code }, userTok).status_code, 404);
});
