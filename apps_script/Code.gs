/**
 * @OnlyCurrentDoc
 */
/**
 * ============================================================================
 * ANIME TRACKER — HYBRID APPS SCRIPT BACKEND + PYTHON JSON BRIDGE
 * ============================================================================
 * Target Spreadsheet Tab: 'Anime Watchlist' (Header: Row 8, Records: Rows 9-77)
 * User-editable Columns: A, C, D, E, H, I, J, K, L
 * Protected Formula Columns: B (Cover MAP/IMAGE), F (Progress %), G (Sparkline)
 * Franchise metadata: L (Writable, optional)
 * Catalogue metadata: M:P (poster URL, synopsis, release year, source URL)
 * F/G may be initialized by addAnime() / handleAdd_() only when provisioning a
 * blank reserved row (59-77) or missing F/G from Row 9 templates.
 *
 * Supports BOTH:
 *   1. Direct browser HTML tracker via `doGet(e)` + `google.script.run.*`
 *   2. Python FastAPI UI/UX via `doPost(e)` and `doGet(e)` (`?mode=json&action=...`)
 * ============================================================================
 */

// Custom Asta (Black Clover) app favicon URL for Google Apps Script web app shortcuts
const APP_ICON_URL = 'https://raw.githubusercontent.com/lucifertheking9420/lucifer_omniverse/main/pwa/icons/asta-192.png';

// Unified global configuration constants (single source of truth; legacy CONFIG / OMNIVERSE_CONFIG aliases preserved)
const APP_CONFIG = {
  SHEET_NAME: 'Anime Watchlist',
  CUSTOM_LISTS_SHEET_NAME: 'Custom Lists',
  METADATA_IDS_SHEET_NAME: 'Metadata IDs',
  DRIVE_BACKUP_FOLDER: 'Omniverse Backups',
  DRIVE_BACKUP_KEEP: 7,
  DRIVE_BACKUP_PROP_KEY: 'OMNIVERSE_DRIVE_BACKUP_META',
  USER_WATCH_STATE_PROP_KEY: 'OMNIVERSE_USER_WATCH_STATE_V1',
  CUSTOM_LIST_TAGS: ['Favorites', 'Rewatch', 'Dropped', 'On Hold'],
  HEADER_ROW: 8,
  MIN_RECORD_ROW: 9,
  MAX_RECORD_ROW: 77,
  ACTIVE_END_ROW: 58,
  RESERVED_START_ROW: 59,
  INITIAL_BASELINE_COUNT: 50,
  LOCK_TIMEOUT_MS: 15000,
  VALID_STATUSES: ['Completed', 'Ongoing', 'Plan to Watch', 'On Hold', 'Dropped'],
  COLUMNS: {
    NAME: 1,         // Col A (Writable)
    COVER: 2,        // Col B (PROTECTED - Array Formula spill)
    STATUS: 3,       // Col C (Writable)
    CURRENT_EP: 4,   // Col D (Writable)
    TOTAL_EP: 5,     // Col E (Writable)
    PROGRESS_PCT: 6, // Col F (PROTECTED - Progress Formula)
    SPARKLINE: 7,    // Col G (PROTECTED - Sparkline Formula)
    GENRE: 8,        // Col H (Writable)
    PLATFORM: 9,     // Col I (Writable)
    RATING: 10,      // Col J (Writable)
    NOTES: 11,       // Col K (Writable)
    FRANCHISE: 12,   // Col L (Writable, optional)
    POSTER_URL: 13,  // Col M (Catalogue poster URL; never writes to protected B)
    SYNOPSIS: 14,    // Col N (Catalogue synopsis)
    RELEASE_YEAR: 15,// Col O (Catalogue release year)
    SOURCE_URL: 16   // Col P (Catalogue source URL)
  },
  PROTECTED_COLS: { 2: 'B', 6: 'F', 7: 'G' },
  KPIS: {
    TOTAL_SEASONS: 'A5',
    COMPLETED_ANIME: 'B5',
    EPISODES_WATCHED: 'D5',
    HOURS_WATCHED: 'F5',
    ACTIVE_SERIES: 'H5',
    AVERAGE_RATING: 'J5'
  },
  CACHE: {
    BOOTSTRAP_KEY: 'omniverse:sheet:bootstrap:v2',
    MOVIES_BOOTSTRAP_KEY: 'omniverse:movies:bootstrap:v1',
    BOOTSTRAP_TTL_SECONDS: 120,
    MAX_BYTES: 95000,
    WATCH_TTL_SECONDS: 300
  },
  MOVIES_SHEET_NAME: 'Movies Watchlist',
  MOVIES_HEADER_ROW: 1,
  MOVIES_MIN_RECORD_ROW: 2,
  MOVIE_WATCH_STATE_PROP_KEY: 'OMNIVERSE_MOVIE_WATCH_STATE_V1',
  TMDB_API_KEY_PROP: 'TMDB_API_KEY',
  MOBILE_API_KEY_PROP: 'MOBILE_API_KEY',
  GOOGLE_CLIENT_ID_PROP: 'GOOGLE_CLIENT_ID',
  ADMIN_EMAIL_PROP: 'ADMIN_EMAIL',
  APP_USERS_SHEET_NAME: 'App Users',
  SESSION_TTL_DAYS: 30,
  WRITE_RATE_LIMIT_MAX: 30,
  WRITE_RATE_LIMIT_WINDOW_SEC: 60,
  NETMIRROR_BASE_URL: 'https://netmirror.live',
  WATCH_PROXY_PROPS: {
    URL_KEY: 'WATCH_PROXY_URL',
    TOKEN_KEY: 'WATCH_PROXY_TOKEN'
  },
  ANIKOTO: {
    BASE_URL: 'https://anikoto.cz',
    CACHE_TTL_SECONDS: 300,
    USER_AGENT: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    MEGAPLAY_KEY_STR: 'i?LMTAx0Q6,:}50U',
    MEGAPLAY_IV_STR: "W0;27ToaUpl_P%'c"
  },
  HIANIME: {
    BASE_URL: 'https://hianime.lu',
    CACHE_TTL_SECONDS: 300,
    USER_AGENT: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  }
};

// Legacy alias preserved for backward compatibility
const CONFIG = APP_CONFIG;

// ============================================================================
// 1. CONNECTION & SETUP
// ============================================================================

/**
 * One-time setup check verifying the bound spreadsheet and 'Anime Watchlist' tab.
 * Uses @OnlyCurrentDoc so no spreadsheet ID needs to be stored.
 */
function initializeTracker() {
  try {
    const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!activeSpreadsheet) {
      throw new Error('No active spreadsheet context. Run this setup from the copied Anime Tracker spreadsheet.');
    }

    const sheet = activeSpreadsheet.getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) {
      throw new Error(`Target sheet '${CONFIG.SHEET_NAME}' was not found in this workbook.`);
    }

    return {
      success: true,
      message: `Tracker connected to the bound workbook and '${CONFIG.SHEET_NAME}' was found. No spreadsheet ID was stored.`
    };
  } catch (err) {
    return {
      success: false,
      error: 'Initialization failed: ' + err.message
    };
  }
}

/**
 * Resolves only the spreadsheet this bound script is attached to.
 */
function getSpreadsheet_() {
  const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!activeSpreadsheet) {
    throw new Error('No active spreadsheet context. This restricted backend must run from its bound spreadsheet.');
  }
  return activeSpreadsheet;
}

/**
 * Internal resolver to fetch the target 'Anime Watchlist' sheet.
 */
function getTargetSheet_() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    throw new Error(`Critical Error: Sheet '${CONFIG.SHEET_NAME}' not found.`);
  }
  return sheet;
}

// ============================================================================
// 2. READ OPERATIONS (ORIGINAL HTML TRACKER COMPATIBLE)
// ============================================================================

/**
 * Reads all populated anime entries from 'Anime Watchlist' across rows 9–77.
 */
function getTrackerData() {
  try {
    const sheet = getTargetSheet_();
    const numRows = CONFIG.MAX_RECORD_ROW - CONFIG.MIN_RECORD_ROW + 1;

    const dataRange = sheet.getRange(CONFIG.MIN_RECORD_ROW, 1, numRows, 16);
    const values = dataRange.getValues();
    const displayValues = dataRange.getDisplayValues();

    const posterMap = extractPosterCatalog_(sheet);
    const hasCatalogueMetadata = hasCatalogueMetadataColumns_(sheet);

    const records = [];

    for (let i = 0; i < values.length; i++) {
      const rowNum = CONFIG.MIN_RECORD_ROW + i;
      const rawName = values[i][CONFIG.COLUMNS.NAME - 1];

      if (rawName !== null && rawName !== undefined && typeof rawName === 'string' && rawName.trim() !== '') {
        const name = rawName.trim();
        const currentEp = Number(values[i][CONFIG.COLUMNS.CURRENT_EP - 1]) || 0;
        const totalEp = Number(values[i][CONFIG.COLUMNS.TOTAL_EP - 1]) || 0;
        const remainingEp = Math.max(0, totalEp - currentEp);

        const formulaPosterUrl = resolvePosterUrl_(name, posterMap);
        const storedPosterUrl = hasCatalogueMetadata ? safeCatalogImageUrl_(values[i][CONFIG.COLUMNS.POSTER_URL - 1]) : '';
        const posterUrl = storedPosterUrl || formulaPosterUrl;
        const posterResolved = posterUrl !== null && posterUrl !== '';

        records.push({
          rowNumber: rowNum,
          name: name,
          coverUrl: posterUrl,
          posterResolved: posterResolved,
          status: values[i][CONFIG.COLUMNS.STATUS - 1] || 'Ongoing',
          currentEpisode: currentEp,
          totalEpisodes: totalEp,
          remainingEpisodes: remainingEp,
          progressPercent: displayValues[i][CONFIG.COLUMNS.PROGRESS_PCT - 1] || '0.0%',
          genre: values[i][CONFIG.COLUMNS.GENRE - 1] || '',
          platform: values[i][CONFIG.COLUMNS.PLATFORM - 1] || '',
          rating: typeof values[i][CONFIG.COLUMNS.RATING - 1] === 'number' ? values[i][CONFIG.COLUMNS.RATING - 1] : 0,
          notes: values[i][CONFIG.COLUMNS.NOTES - 1] || '',
          franchise: values[i][CONFIG.COLUMNS.FRANCHISE - 1] || '',
          synopsis: hasCatalogueMetadata ? String(values[i][CONFIG.COLUMNS.SYNOPSIS - 1] || '') : '',
          releaseYear: hasCatalogueMetadata ? String(values[i][CONFIG.COLUMNS.RELEASE_YEAR - 1] || '') : '',
          sourceUrl: hasCatalogueMetadata ? String(values[i][CONFIG.COLUMNS.SOURCE_URL - 1] || '') : ''
        });
      }
    }

    return {
      success: true,
      count: records.length,
      data: records
    };
  } catch (err) {
    return {
      success: false,
      error: 'Failed to retrieve tracker records: ' + err.message
    };
  }
}

/**
 * Reads calculated KPI statistics directly from the formula summary block (Rows 4-6).
 */
function getDashboardStatistics() {
  try {
    const sheet = getTargetSheet_();

    // Batched read of Row 5 (A5:J5) replaces 6 individual sheet.getRange().getValue() round-trips
    const kpiRow = sheet.getRange(5, 1, 1, 10).getValues()[0];
    const rawStats = {
      totalSeasons: kpiRow[0],
      completedAnime: kpiRow[1],
      episodesWatched: kpiRow[3],
      hoursWatched: kpiRow[5],
      activeSeries: kpiRow[7],
      averageRating: kpiRow[9]
    };
    /* Deprecated cell-by-cell KPI reads (kept commented per Golden Rule):
    const rawStats = {
      totalSeasons: sheet.getRange(CONFIG.KPIS.TOTAL_SEASONS).getValue(),
      completedAnime: sheet.getRange(CONFIG.KPIS.COMPLETED_ANIME).getValue(),
      episodesWatched: sheet.getRange(CONFIG.KPIS.EPISODES_WATCHED).getValue(),
      hoursWatched: sheet.getRange(CONFIG.KPIS.HOURS_WATCHED).getValue(),
      activeSeries: sheet.getRange(CONFIG.KPIS.ACTIVE_SERIES).getValue(),
      averageRating: sheet.getRange(CONFIG.KPIS.AVERAGE_RATING).getValue()
    };
    */

    const isStrictFiniteNumber = (val) => typeof val === 'number' && Number.isFinite(val) && !isNaN(val) && val >= 0;

    const invalidKpis = [];
    for (const [key, val] of Object.entries(rawStats)) {
      if (!isStrictFiniteNumber(val)) {
        invalidKpis.push(`${key} (received: ${JSON.stringify(val)})`);
      }
    }

    if (invalidKpis.length > 0) {
      throw new Error(`KPI validation failed: The following KPI cells did not return valid finite non-negative numbers: ${invalidKpis.join(', ')}`);
    }

    return {
      success: true,
      stats: {
        totalSeasons: rawStats.totalSeasons,
        completedAnime: rawStats.completedAnime,
        episodesWatched: rawStats.episodesWatched,
        hoursWatched: rawStats.hoursWatched,
        activeSeries: rawStats.activeSeries,
        averageRating: Number(rawStats.averageRating.toFixed(2))
      }
    };
  } catch (err) {
    return {
      success: false,
      error: 'Failed to read dashboard statistics: ' + err.message
    };
  }
}

/**
 * Returns dashboard and library data in one google.script.run request.
 */
function getAppBootstrapData() {
  const tracker = getTrackerData();
  if (!tracker || !tracker.success) {
    return { success: false, error: tracker && tracker.error ? tracker.error : 'Could not load tracker data.' };
  }
  const statsResult = getDashboardStatistics();
  return {
    success: true,
    data: tracker.data || [],
    count: Number(tracker.count || 0),
    stats: statsResult && statsResult.success ? statsResult.stats : null,
    statsError: statsResult && !statsResult.success ? statsResult.error : null
  };
}

/**
 * Retrieves a single anime season record by its row number.
 */
function getAnimeById(rowNumber, expectedName) {
  try {
    if (!expectedName || typeof expectedName !== 'string' || expectedName.trim() === '') {
      throw new Error('Mandatory Verification Failed: expectedName must be provided to query an anime record.');
    }

    const row = validateRowRange_(rowNumber);
    const sheet = getTargetSheet_();

    const rowValues = sheet.getRange(row, 1, 1, 16).getValues()[0];
    const displayValues = sheet.getRange(row, 1, 1, 16).getDisplayValues()[0];
    const hasCatalogueMetadata = hasCatalogueMetadataColumns_(sheet);
    const currentName = String(rowValues[CONFIG.COLUMNS.NAME - 1]).trim();

    if (!currentName) {
      throw new Error(`Row ${row} does not contain an anime record.`);
    }

    if (currentName.toLowerCase() !== String(expectedName).trim().toLowerCase()) {
      throw new Error(`Concurrency mismatch: Row ${row} contains '${currentName}', expected '${expectedName}'.`);
    }

    const currentEp = Number(rowValues[CONFIG.COLUMNS.CURRENT_EP - 1]) || 0;
    const totalEp = Number(rowValues[CONFIG.COLUMNS.TOTAL_EP - 1]) || 0;

    const posterMap = extractPosterCatalog_(sheet);
    const formulaPosterUrl = resolvePosterUrl_(currentName, posterMap);
    const storedPosterUrl = hasCatalogueMetadata ? safeCatalogImageUrl_(rowValues[CONFIG.COLUMNS.POSTER_URL - 1]) : '';
    const posterUrl = storedPosterUrl || formulaPosterUrl;
    const posterResolved = posterUrl !== null && posterUrl !== '';

    return {
      success: true,
      data: {
        rowNumber: row,
        name: currentName,
        coverUrl: posterUrl,
        posterResolved: posterResolved,
        status: rowValues[CONFIG.COLUMNS.STATUS - 1] || 'Ongoing',
        currentEpisode: currentEp,
        totalEpisodes: totalEp,
        remainingEpisodes: Math.max(0, totalEp - currentEp),
        progressPercent: displayValues[CONFIG.COLUMNS.PROGRESS_PCT - 1] || '0.0%',
        genre: rowValues[CONFIG.COLUMNS.GENRE - 1] || '',
        platform: rowValues[CONFIG.COLUMNS.PLATFORM - 1] || '',
        rating: typeof rowValues[CONFIG.COLUMNS.RATING - 1] === 'number' ? rowValues[CONFIG.COLUMNS.RATING - 1] : 0,
        notes: rowValues[CONFIG.COLUMNS.NOTES - 1] || '',
        franchise: rowValues[CONFIG.COLUMNS.FRANCHISE - 1] || '',
        synopsis: hasCatalogueMetadata ? String(rowValues[CONFIG.COLUMNS.SYNOPSIS - 1] || '') : '',
        releaseYear: hasCatalogueMetadata ? String(rowValues[CONFIG.COLUMNS.RELEASE_YEAR - 1] || '') : '',
        sourceUrl: hasCatalogueMetadata ? String(rowValues[CONFIG.COLUMNS.SOURCE_URL - 1] || '') : ''
      }
    };
  } catch (err) {
    return {
      success: false,
      error: err.message
    };
  }
}

// ============================================================================
// 3. WRITE OPERATIONS (ORIGINAL HTML TRACKER COMPATIBLE)
// ============================================================================

/**
 * Updates an existing anime record with concurrency protection.
 * Writes ONLY individual changed cells in columns A, C, D, E, H, I, J, K, L, M:P.
 */
function updateAnime(payload) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    lockAcquired = lock.tryLock(CONFIG.LOCK_TIMEOUT_MS);
    if (!lockAcquired) {
      throw new Error('Server is currently busy with another operation. Please retry in a few seconds.');
    }

    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid payload received.');
    }

    const row = validateRowRange_(payload.rowNumber);
    const expectedName = String(payload.expectedName || '').trim();
    if (!expectedName) {
      throw new Error('Mandatory Verification Failed: expectedName is required.');
    }

    const sheet = getTargetSheet_();
    const currentRowValues = sheet.getRange(row, 1, 1, 16).getValues()[0];
    const actualName = String(currentRowValues[CONFIG.COLUMNS.NAME - 1]).trim();

    if (actualName.toLowerCase() !== expectedName.toLowerCase()) {
      throw new Error(`Verification failed. Row ${row} currently holds '${actualName}', but requested update was for '${expectedName}'.`);
    }

    if (payload.name !== undefined) {
      const candidateName = String(payload.name).trim();
      if (!candidateName) {
        throw new Error('Anime Name cannot be empty.');
      }
      if (candidateName.toLowerCase() !== actualName.toLowerCase()) {
        const existingNames = getPopulatedAnimeNames_(sheet);
        const isDuplicate = existingNames.some(item => item.row !== row && item.name.toLowerCase() === candidateName.toLowerCase());
        if (isDuplicate) {
          throw new Error(`Duplicate Title Rejected: An anime titled '${candidateName}' already exists.`);
        }
      }
    }

    const existingCurrentEp = Number(currentRowValues[CONFIG.COLUMNS.CURRENT_EP - 1]) || 0;
    const existingTotalEp = Number(currentRowValues[CONFIG.COLUMNS.TOTAL_EP - 1]) || 0;
    const existingStatus = String(currentRowValues[CONFIG.COLUMNS.STATUS - 1] || 'Ongoing').trim();

    const validatedData = validateInputFields_(payload, false, existingCurrentEp, existingTotalEp, existingStatus);
    const catalogueFields = validateCatalogueMetadata_(payload, false);
    if (Object.keys(catalogueFields).length) ensureCatalogueMetadataColumns_(sheet);

    const changesMade = [];

    if (validatedData.name !== undefined && validatedData.name !== actualName) {
      sheet.getRange(row, CONFIG.COLUMNS.NAME).setValue(validatedData.name);
      changesMade.push('name');
    }

    if (validatedData.status !== undefined && validatedData.status !== currentRowValues[CONFIG.COLUMNS.STATUS - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.STATUS).setValue(validatedData.status);
      changesMade.push('status');
    }

    if (validatedData.currentEpisode !== undefined && validatedData.currentEpisode !== currentRowValues[CONFIG.COLUMNS.CURRENT_EP - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.CURRENT_EP).setValue(validatedData.currentEpisode);
      changesMade.push('currentEpisode');
    }

    if (validatedData.totalEpisodes !== undefined && validatedData.totalEpisodes !== currentRowValues[CONFIG.COLUMNS.TOTAL_EP - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.TOTAL_EP).setValue(validatedData.totalEpisodes);
      changesMade.push('totalEpisodes');
    }

    if (validatedData.genre !== undefined && validatedData.genre !== currentRowValues[CONFIG.COLUMNS.GENRE - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.GENRE).setValue(validatedData.genre);
      changesMade.push('genre');
    }

    if (validatedData.platform !== undefined && validatedData.platform !== currentRowValues[CONFIG.COLUMNS.PLATFORM - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.PLATFORM).setValue(validatedData.platform);
      changesMade.push('platform');
    }

    if (validatedData.rating !== undefined && validatedData.rating !== currentRowValues[CONFIG.COLUMNS.RATING - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.RATING).setValue(validatedData.rating);
      changesMade.push('rating');
    }

    if (validatedData.notes !== undefined && validatedData.notes !== currentRowValues[CONFIG.COLUMNS.NOTES - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.NOTES).setValue(validatedData.notes);
      changesMade.push('notes');
    }

    if (validatedData.franchise !== undefined && validatedData.franchise !== currentRowValues[CONFIG.COLUMNS.FRANCHISE - 1]) {
      sheet.getRange(row, CONFIG.COLUMNS.FRANCHISE).setValue(validatedData.franchise);
      changesMade.push('franchise');
    }

    const metadataColumnByKey = {
      posterUrl: CONFIG.COLUMNS.POSTER_URL,
      synopsis: CONFIG.COLUMNS.SYNOPSIS,
      releaseYear: CONFIG.COLUMNS.RELEASE_YEAR,
      sourceUrl: CONFIG.COLUMNS.SOURCE_URL
    };
    Object.keys(catalogueFields).forEach(key => {
      const col = metadataColumnByKey[key];
      const value = catalogueFields[key];
      if (String(value) !== String(currentRowValues[col - 1] ?? '')) {
        sheet.getRange(row, col).setValue(value);
        changesMade.push(key);
      }
    });

    SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();

    if (validatedData.currentEpisode !== undefined && validatedData.currentEpisode > existingCurrentEp) {
      var legacyDelta = validatedData.currentEpisode - existingCurrentEp;
      var legacyEpMins = resolveEpisodeDurationMinutes_(payload);
      appendWatchActivity_({
        mediaType: 'anime',
        title: validatedData.name || actualName,
        unitsWatched: legacyDelta,
        durationMinutes: legacyDelta * legacyEpMins,
        source: String(payload.source || 'tracker_update'),
        liveWatch: Boolean(payload.liveWatch),
      });
    }

    return {
      success: true,
      message: `Record on row ${row} updated successfully.`,
      updatedFields: changesMade
    };

  } catch (err) {
    return {
      success: false,
      error: 'Update failed: ' + err.message
    };
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

/**
 * Adds a new anime entry to the sheet, prioritizing reserved rows 59–77.
 */
function addAnime(payload) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    lockAcquired = lock.tryLock(CONFIG.LOCK_TIMEOUT_MS);
    if (!lockAcquired) {
      throw new Error('Server is currently busy with another operation. Please retry in a few seconds.');
    }

    const validatedData = validateInputFields_(payload, true, null, null, null);
    const sheet = getTargetSheet_();
    ensureCatalogueMetadataColumns_(sheet);
    const catalogueFields = validateCatalogueMetadata_(payload, true);

    const existingRecords = getPopulatedAnimeNames_(sheet);
    const candidateLower = validatedData.name.toLowerCase();
    const isDuplicate = existingRecords.some(r => r.name.toLowerCase() === candidateLower);
    if (isDuplicate) {
      throw new Error(`Duplicate Title Rejected: An anime titled '${validatedData.name}' already exists in row ${existingRecords.find(r => r.name.toLowerCase() === candidateLower).row}.`);
    }

    const colARange = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.NAME, CONFIG.MAX_RECORD_ROW - CONFIG.MIN_RECORD_ROW + 1, 1);
    const colAValues = colARange.getValues();

    let targetRow = null;

    for (let r = CONFIG.RESERVED_START_ROW; r <= CONFIG.MAX_RECORD_ROW; r++) {
      const idx = r - CONFIG.MIN_RECORD_ROW;
      const cellVal = String(colAValues[idx][0]).trim();
      if (!cellVal) {
        targetRow = r;
        break;
      }
    }

    if (!targetRow) {
      for (let r = CONFIG.MIN_RECORD_ROW; r < CONFIG.RESERVED_START_ROW; r++) {
        const idx = r - CONFIG.MIN_RECORD_ROW;
        const cellVal = String(colAValues[idx][0]).trim();
        if (!cellVal) {
          targetRow = r;
          break;
        }
      }
    }

    if (!targetRow) {
      return {
        success: false,
        error: 'Capacity Reached: All rows 9–77 are populated. In Stage 1, automatic row expansion beyond row 77 is disabled to preserve spreadsheet structure.'
      };
    }

    const targetFCell = sheet.getRange(targetRow, CONFIG.COLUMNS.PROGRESS_PCT);
    const targetGCell = sheet.getRange(targetRow, CONFIG.COLUMNS.SPARKLINE);
    let targetFFormula = targetFCell.getFormula();
    let targetGFormula = targetGCell.getFormula();

    const targetHasValidFormulas =
      isProgressFormula_(targetFFormula, targetRow) && isSparklineFormula_(targetGFormula);

    let initializeReservedFormulas = false;
    if (!targetHasValidFormulas) {
      const fIsTrulyBlank = !targetFFormula && (targetFCell.getValue() === '' || targetFCell.getValue() === null);
      const gIsTrulyBlank = !targetGFormula && (targetGCell.getValue() === '' || targetGCell.getValue() === null);

      if (targetRow >= CONFIG.RESERVED_START_ROW && fIsTrulyBlank && gIsTrulyBlank) {
        const templateFCell = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.PROGRESS_PCT);
        const templateGCell = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.SPARKLINE);
        const templateFFormula = templateFCell.getFormula();
        const templateGFormula = templateGCell.getFormula();

        if (!isProgressFormula_(templateFFormula, CONFIG.MIN_RECORD_ROW) || !isSparklineFormula_(templateGFormula)) {
          throw new Error('Formula Protection Error: The existing row-9 F/G formula templates are not valid. Reserved-row provisioning was aborted.');
        }

        const templateFFormulaR1C1 = templateFCell.getFormulaR1C1();
        const templateGFormulaR1C1 = templateGCell.getFormulaR1C1();
        if (!templateFFormulaR1C1 || !templateGFormulaR1C1) {
          throw new Error('Formula Protection Error: Could not safely read the row-9 F/G formula templates.');
        }

        sheet.getRange(targetRow, CONFIG.COLUMNS.PROGRESS_PCT, 1, 2)
          .setFormulasR1C1([[templateFFormulaR1C1, templateGFormulaR1C1]]);

        targetFFormula = targetFCell.getFormula();
        targetGFormula = targetGCell.getFormula();
        initializeReservedFormulas =
          isProgressFormula_(targetFFormula, targetRow) && isSparklineFormula_(targetGFormula);

        if (!initializeReservedFormulas) {
          throw new Error(`Formula Protection Error: Could not initialize valid F/G formulas in reserved row ${targetRow}. No anime data was written.`);
        }
      } else {
        throw new Error(`Formula Protection Error: Target row ${targetRow} has missing, partial, or unexpected content in protected F/G cells. Operation aborted without overwriting them.`);
      }
    }

    // Batched writes on writable contiguous ranges A, C:E, H:P (never touching protected B, F, G)
    sheet.getRange(targetRow, CONFIG.COLUMNS.NAME, 1, 1).setValues([[validatedData.name]]);
    sheet.getRange(targetRow, CONFIG.COLUMNS.STATUS, 1, 3).setValues([[
      validatedData.status,
      validatedData.currentEpisode,
      validatedData.totalEpisodes
    ]]);
    sheet.getRange(targetRow, CONFIG.COLUMNS.GENRE, 1, 9).setValues([[
      validatedData.genre,
      validatedData.platform,
      validatedData.rating,
      validatedData.notes,
      validatedData.franchise,
      catalogueFields.posterUrl || '',
      catalogueFields.synopsis || '',
      catalogueFields.releaseYear || '',
      catalogueFields.sourceUrl || ''
    ]]);
    /* Deprecated cell-by-cell addAnime writes (kept commented per Golden Rule):
    sheet.getRange(targetRow, CONFIG.COLUMNS.NAME).setValue(validatedData.name);
    sheet.getRange(targetRow, CONFIG.COLUMNS.STATUS).setValue(validatedData.status);
    sheet.getRange(targetRow, CONFIG.COLUMNS.CURRENT_EP).setValue(validatedData.currentEpisode);
    sheet.getRange(targetRow, CONFIG.COLUMNS.TOTAL_EP).setValue(validatedData.totalEpisodes);
    sheet.getRange(targetRow, CONFIG.COLUMNS.GENRE).setValue(validatedData.genre);
    sheet.getRange(targetRow, CONFIG.COLUMNS.PLATFORM).setValue(validatedData.platform);
    sheet.getRange(targetRow, CONFIG.COLUMNS.RATING).setValue(validatedData.rating);
    sheet.getRange(targetRow, CONFIG.COLUMNS.NOTES).setValue(validatedData.notes);
    sheet.getRange(targetRow, CONFIG.COLUMNS.FRANCHISE).setValue(validatedData.franchise);
    sheet.getRange(targetRow, CONFIG.COLUMNS.POSTER_URL).setValue(catalogueFields.posterUrl || '');
    sheet.getRange(targetRow, CONFIG.COLUMNS.SYNOPSIS).setValue(catalogueFields.synopsis || '');
    sheet.getRange(targetRow, CONFIG.COLUMNS.RELEASE_YEAR).setValue(catalogueFields.releaseYear || '');
    sheet.getRange(targetRow, CONFIG.COLUMNS.SOURCE_URL).setValue(catalogueFields.sourceUrl || '');
    */

    SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();

    return {
      success: true,
      message: `Anime '${validatedData.name}' created at row ${targetRow}.`,
      rowNumber: targetRow
    };

  } catch (err) {
    return {
      success: false,
      error: 'Add failed: ' + err.message
    };
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

/**
 * Deletes an anime record without deleting the sheet row or formula columns.
 * Clears ONLY columns A, C, D, E, H, I, J, K, L, M:P. Leaves B, F, and G intact.
 */
function deleteAnime(payload) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    lockAcquired = lock.tryLock(CONFIG.LOCK_TIMEOUT_MS);
    if (!lockAcquired) {
      throw new Error('Server is currently busy with another operation. Please retry in a few seconds.');
    }

    if (!payload || !payload.confirmed) {
      throw new Error('Explicit confirmation (confirmed: true) is required to delete a record.');
    }

    const row = validateRowRange_(payload.rowNumber);
    const expectedName = String(payload.expectedName || '').trim();
    if (!expectedName) {
      throw new Error('Mandatory Verification Failed: expectedName is required to confirm deletion.');
    }

    const sheet = getTargetSheet_();
    const actualName = String(sheet.getRange(row, CONFIG.COLUMNS.NAME).getValue()).trim();

    if (actualName.toLowerCase() !== expectedName.toLowerCase()) {
      throw new Error(`Verification mismatch: Row ${row} contains '${actualName}', but deletion was requested for '${expectedName}'.`);
    }

    sheet.getRange(row, CONFIG.COLUMNS.NAME).clearContent();
    sheet.getRange(row, CONFIG.COLUMNS.STATUS, 1, 3).clearContent();
    sheet.getRange(row, CONFIG.COLUMNS.GENRE, 1, 4).clearContent();
    sheet.getRange(row, CONFIG.COLUMNS.FRANCHISE).clearContent();
    if (hasCatalogueMetadataColumns_(sheet)) {
      sheet.getRange(row, CONFIG.COLUMNS.POSTER_URL, 1, 4).clearContent();
    }

    SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();

    return {
      success: true,
      message: `Record '${expectedName}' on row ${row} cleared successfully. Formula columns were preserved.`
    };

  } catch (err) {
    return {
      success: false,
      error: 'Delete failed: ' + err.message
    };
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

// ============================================================================
// 4. DIAGNOSTICS & VERIFICATION (LIFECYCLE COMPATIBLE)
// ============================================================================

function runBackendDiagnostics() {
  const diagnostic = {
    timestamp: new Date().toISOString(),
    checks: {},
    failures: [],
    warnings: [],
    status: 'FAILED'
  };

  try {
    diagnostic.checks.boundSpreadsheetContext = true;

    let sheet;
    try {
      sheet = getTargetSheet_();
      diagnostic.checks.sheetAccessible = true;
    } catch (e) {
      diagnostic.failures.push('Check 2 Failed: Cannot access target sheet: ' + e.message);
      diagnostic.checks.sheetAccessible = false;
      diagnostic.status = 'FAILED';
      return { success: false, diagnostic: diagnostic };
    }

    const totalCapacity = CONFIG.MAX_RECORD_ROW - CONFIG.MIN_RECORD_ROW + 1;
    const colAValues = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.NAME, totalCapacity, 1).getValues();

    let totalActiveRecords = 0;
    let initialBlockRecords = 0;
    let reservedBlockRecords = 0;

    for (let i = 0; i < totalCapacity; i++) {
      const rowNum = CONFIG.MIN_RECORD_ROW + i;
      const val = String(colAValues[i][0] || '').trim();

      if (val !== '') {
        totalActiveRecords++;
        if (rowNum <= CONFIG.ACTIVE_END_ROW) {
          initialBlockRecords++;
        } else {
          reservedBlockRecords++;
        }
      }
    }

    const availableSlots = totalCapacity - totalActiveRecords;

    diagnostic.checks.capacity = {
      totalAllocatedRows: totalCapacity,
      totalActiveRecords: totalActiveRecords,
      initialBlockActiveRecords: initialBlockRecords,
      reservedBlockActiveRecords: reservedBlockRecords,
      availableSlotsRemaining: availableSlots,
      initialBaseline: CONFIG.INITIAL_BASELINE_COUNT
    };

    if (availableSlots === 0) {
      diagnostic.warnings.push('Capacity Notice: All 69 record slots (rows 9–77) are occupied. Further additions will require row expansion.');
    }

    const statsResult = getDashboardStatistics();
    if (!statsResult.success) {
      diagnostic.failures.push('Check 4 Failed: Could not read dashboard statistics: ' + statsResult.error);
      diagnostic.checks.kpiCellsValid = false;
    } else {
      diagnostic.checks.kpiCellsValid = true;
      diagnostic.checks.kpiValues = statsResult.stats;

      if (statsResult.stats.totalSeasons !== totalActiveRecords) {
        diagnostic.warnings.push(`Reconciliation Notice: Total active records (${totalActiveRecords}) does not match Total Seasons KPI (${statsResult.stats.totalSeasons}).`);
      }
    }

    const b9FormulaUpper = sheet.getRange('B9').getFormula().toUpperCase();
    const b9Valid = b9FormulaUpper.includes('MAP') && b9FormulaUpper.includes('IMAGE');
    diagnostic.checks.b9MasterMapImageFormula = b9Valid;
    if (!b9Valid) {
      diagnostic.failures.push("Check 5 Failed: Cell B9 does not contain both 'MAP' and 'IMAGE' formulas.");
    }

    const allFormulas = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.PROGRESS_PCT, totalCapacity, 2).getFormulas();
    const allFGValues = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.PROGRESS_PCT, totalCapacity, 2).getValues();

    let rowsWithValidFProgressFormula = 0;
    let rowsWithValidGSparklineFormula = 0;
    let missingOrCorruptFCount = 0;
    let missingOrCorruptGCount = 0;
    let intentionallyBlankReservedRows = 0;

    for (let i = 0; i < totalCapacity; i++) {
      const rowNum = CONFIG.MIN_RECORD_ROW + i;
      const fFormula = allFormulas[i][0];
      const gFormula = allFormulas[i][1];
      const fValue = allFGValues[i][0];
      const gValue = allFGValues[i][1];
      const isReserved = rowNum >= CONFIG.RESERVED_START_ROW;
      const hasRecord = String(colAValues[i][0] || '').trim() !== '';

      const fValid = isProgressFormula_(fFormula, rowNum);
      const gValid = isSparklineFormula_(gFormula);
      const bothFormulaCellsBlank = !fFormula && !gFormula &&
        (fValue === '' || fValue === null) && (gValue === '' || gValue === null);

      if (isReserved && !hasRecord && bothFormulaCellsBlank) {
        intentionallyBlankReservedRows++;
        continue;
      }

      if (fValid) rowsWithValidFProgressFormula++;
      else missingOrCorruptFCount++;

      if (gValid) rowsWithValidGSparklineFormula++;
      else missingOrCorruptGCount++;
    }

    diagnostic.checks.formulaIntegrity = {
      totalRowsAudited: totalCapacity,
      baselineRowsRequired: CONFIG.ACTIVE_END_ROW - CONFIG.MIN_RECORD_ROW + 1,
      rowsWithValidFProgressFormula: rowsWithValidFProgressFormula,
      rowsWithValidGSparklineFormula: rowsWithValidGSparklineFormula,
      intentionallyBlankReservedRows: intentionallyBlankReservedRows,
      corruptFCount: missingOrCorruptFCount,
      corruptGCount: missingOrCorruptGCount
    };

    if (missingOrCorruptFCount > 0) {
      diagnostic.failures.push(`Check 6 Failed: ${missingOrCorruptFCount} row(s) require a valid progress formula in Column F. Rows 9–58 always require it; populated or previously provisioned reserved rows also require it.`);
    }
    if (missingOrCorruptGCount > 0) {
      diagnostic.failures.push(`Check 7 Failed: ${missingOrCorruptGCount} row(s) require a valid SPARKLINE formula in Column G. Rows 9–58 always require it; populated or previously provisioned reserved rows also require it.`);
    }

    diagnostic.status = diagnostic.failures.length === 0 ? 'HEALTHY_PASS' : 'FAILED';
    Logger.log(JSON.stringify(diagnostic, null, 2));

    return {
      success: diagnostic.status === 'HEALTHY_PASS',
      diagnostic: diagnostic
    };

  } catch (err) {
    diagnostic.status = 'FAILED';
    diagnostic.failures.push('Unexpected Diagnostic Error: ' + err.message);
    Logger.log('Diagnostic Exception: ' + err.message);
    return {
      success: false,
      diagnostic: diagnostic
    };
  }
}

// ============================================================================
// 5. INTERNAL HELPER FUNCTIONS
// ============================================================================

function validateRowRange_(row) {
  const rowNum = Number(row);

  if (isNaN(rowNum) || !Number.isInteger(rowNum) || rowNum < CONFIG.MIN_RECORD_ROW || rowNum > CONFIG.MAX_RECORD_ROW) {
    throw new Error(`Row ${row} is out of permitted bounds (${CONFIG.MIN_RECORD_ROW}–${CONFIG.MAX_RECORD_ROW}). Overwriting headers or metadata is strictly forbidden.`);
  }
  return rowNum;
}

function isProgressFormula_(formula, row) {
  if (!formula || typeof formula !== 'string' || !Number.isInteger(Number(row))) return false;
  const rowNum = Number(row);
  const pattern = new RegExp(`(?<![A-Z0-9_])\\$?D\\$?${rowNum}\\s*\\/\\s*\\$?E\\$?${rowNum}(?![A-Z0-9_])`, 'i');
  return pattern.test(formula);
}

function isSparklineFormula_(formula) {
  if (!formula || typeof formula !== 'string') return false;
  return formula.toUpperCase().includes('SPARKLINE');
}

function getPopulatedAnimeNames_(sheet) {
  const numRows = CONFIG.MAX_RECORD_ROW - CONFIG.MIN_RECORD_ROW + 1;
  const values = sheet.getRange(CONFIG.MIN_RECORD_ROW, CONFIG.COLUMNS.NAME, numRows, 1).getValues();
  const list = [];

  for (let i = 0; i < values.length; i++) {
    const val = String(values[i][0]).trim();
    if (val !== '') {
      list.push({
        row: CONFIG.MIN_RECORD_ROW + i,
        name: val
      });
    }
  }
  return list;
}

function validateInputFields_(data, isNewRecord, fallbackCurrentEp, fallbackTotalEp, fallbackStatus) {
  if (!data || typeof data !== 'object') {
    throw new Error('Missing request data.');
  }

  const validated = {};

  if (isNewRecord || data.name !== undefined) {
    const name = String(data.name || '').trim();
    if (!name) throw new Error('Anime Name cannot be empty.');
    validated.name = name;
  }

  let effectiveStatus = fallbackStatus || 'Ongoing';
  if (isNewRecord || data.status !== undefined) {
    const status = String(data.status || 'Ongoing').trim();
    if (!CONFIG.VALID_STATUSES.includes(status)) {
      throw new Error(`Invalid status '${status}'. Allowed values: ${CONFIG.VALID_STATUSES.join(', ')}.`);
    }
    validated.status = status;
    effectiveStatus = status;
  }

  let cur = data.currentEpisode !== undefined ? Number(data.currentEpisode) : fallbackCurrentEp;
  let tot = data.totalEpisodes !== undefined ? Number(data.totalEpisodes) : fallbackTotalEp;

  if (isNewRecord) {
    if (data.currentEpisode === undefined) cur = 0;
    if (data.totalEpisodes === undefined) tot = 1;
  }

  if (data.currentEpisode !== undefined || isNewRecord) {
    if (isNaN(cur) || cur < 0 || !Number.isInteger(cur)) {
      throw new Error(`Invalid Episode Value: Episode Watching Now (${cur}) must be a non-negative integer.`);
    }
    validated.currentEpisode = cur;
  }

  if (data.totalEpisodes !== undefined || data.status !== undefined || isNewRecord) {
    const allowUnknownTotal = String(effectiveStatus).trim() === 'Plan to Watch';
    const minimumTotal = allowUnknownTotal ? 0 : 1;
    if (tot !== null && tot !== undefined && (isNaN(tot) || tot < minimumTotal || !Number.isInteger(tot))) {
      throw new Error(`Invalid Episode Value: Total Episodes (${tot}) must be an integer >= ${minimumTotal}. Use 0 only for Plan to Watch when the count is unknown.`);
    }
    if (data.totalEpisodes !== undefined || isNewRecord) {
      validated.totalEpisodes = tot;
    }
  }

  if (cur !== null && tot !== null && cur !== undefined && tot !== undefined) {
    if (tot > 0 && cur > tot) {
      throw new Error(`Episode Validation Failed: Current episode (${cur}) cannot exceed total episodes in season (${tot}). Constraint: 0 <= currentEpisode <= totalEpisodes.`);
    }
    if (tot === 0 && cur > 0) {
      throw new Error(`Episode Validation Failed: Current episode (${cur}) cannot exceed total episodes in season (${tot}). Constraint: 0 <= currentEpisode <= totalEpisodes.`);
    }
  }

  if (isNewRecord || data.genre !== undefined) {
    validated.genre = String(data.genre || 'Action / Shonen').trim();
  }

  if (isNewRecord || data.platform !== undefined) {
    validated.platform = String(data.platform || 'Crunchyroll').trim();
  }

  if (isNewRecord || data.rating !== undefined) {
    const rate = data.rating === undefined ? 0 : Number(data.rating);
    if (isNaN(rate) || rate < 0 || rate > 10) {
      throw new Error('Rating must be a numeric score between 0.0 and 10.0.');
    }
    validated.rating = Number(rate.toFixed(1));
  }

  if (isNewRecord || data.notes !== undefined) {
    validated.notes = String(data.notes || '').trim();
  }

  if (isNewRecord || data.franchise !== undefined) {
    validated.franchise = String(data.franchise || '').trim();
  }

  return validated;
}

const CATALOGUE_METADATA_HEADERS = [
  'Catalogue Poster URL',
  'Catalogue Synopsis',
  'Catalogue Release Year',
  'Catalogue Source URL'
];

function hasCatalogueMetadataColumns_(sheet) {
  const headers = sheet.getRange(CONFIG.HEADER_ROW, CONFIG.COLUMNS.POSTER_URL, 1, 4).getDisplayValues()[0]
    .map(value => String(value || '').trim());
  return CATALOGUE_METADATA_HEADERS.every((expected, index) => headers[index] === expected);
}

function ensureCatalogueMetadataColumns_(sheet) {
  const range = sheet.getRange(CONFIG.HEADER_ROW, CONFIG.COLUMNS.POSTER_URL, 1, 4);
  const headers = range.getDisplayValues()[0].map(value => String(value || '').trim());
  const conflicts = headers.map((value, index) => value && value !== CATALOGUE_METADATA_HEADERS[index]
    ? 'Column ' + String.fromCharCode(77 + index) + ' already has header "' + value + '"'
    : '').filter(Boolean);
  if (conflicts.length) {
    throw new Error('Cannot add catalogue metadata without overwriting existing columns: ' + conflicts.join('; ') +
      '. Keep your existing columns and place these four app metadata headers in unused columns, or tell me the current headers so I can map them safely.');
  }
  CATALOGUE_METADATA_HEADERS.forEach((header, index) => {
    if (!headers[index]) sheet.getRange(CONFIG.HEADER_ROW, CONFIG.COLUMNS.POSTER_URL + index).setValue(header);
  });
}

function validateCatalogueMetadata_(payload, isNewRecord) {
  const result = {};
  const has = key => Object.prototype.hasOwnProperty.call(payload, key);
  if (isNewRecord || has('posterUrl')) {
    const value = String(payload.posterUrl || '').trim();
    if (value && !/^https:\/\//i.test(value)) throw new Error('Catalogue poster URL must use HTTPS.');
    result.posterUrl = value;
  }
  if (isNewRecord || has('synopsis')) {
    const value = String(payload.synopsis || '').trim();
    if (value.length > 4000) throw new Error('Catalogue synopsis cannot exceed 4,000 characters.');
    result.synopsis = value;
  }
  if (isNewRecord || has('releaseYear')) {
    const value = String(payload.releaseYear || '').trim();
    if (value && !/^\d{4}$/.test(value)) throw new Error('Catalogue release year must be a four-digit year.');
    result.releaseYear = value;
  }
  if (isNewRecord || has('sourceUrl')) {
    const value = String(payload.sourceUrl || '').trim();
    if (value && !/^https:\/\//i.test(value)) throw new Error('Catalogue source URL must use HTTPS.');
    if (value.length > 1000) throw new Error('Catalogue source URL is too long.');
    result.sourceUrl = value;
  }
  return result;
}

function extractPosterCatalog_(sheet) {
  const map = Object.create(null);
  try {
    const formula = sheet.getRange('B9').getFormula();
    if (!formula) return map;

    const regex = /REGEXMATCH\s*\(\s*a\s*,\s*"([^"]+)"\s*\)\s*,\s*"(https?:\/\/[^"\s]+)"/gi;
    let match;
    while ((match = regex.exec(formula)) !== null) {
      const pattern = match[1].trim();
      const posterUrl = match[2].trim();
      if (pattern && /^https?:\/\//i.test(posterUrl)) {
        map[pattern] = posterUrl;
      }
    }
  } catch (e) {
    // Fail safe
  }
  return map;
}

function resolvePosterUrl_(animeName, posterMap) {
  if (typeof animeName !== 'string' || !animeName.trim() || !posterMap) return null;

  for (const pattern of Object.keys(posterMap)) {
    const posterUrl = posterMap[pattern];
    if (typeof posterUrl !== 'string' || !/^https?:\/\//i.test(posterUrl)) continue;

    try {
      const matcher = new RegExp(pattern, 'i');
      if (matcher.test(animeName)) return posterUrl;
    } catch (e) {
      // Ignore malformed pattern
    }
  }
  return null;
}

function runReadTests() {
  const tracker = getTrackerData();
  const dashboard = getDashboardStatistics();

  Logger.log('===== TRACKER READ TEST =====');
  Logger.log(JSON.stringify({
    success: tracker.success,
    count: tracker.count,
    sampleRecords: tracker.data
      ? tracker.data.slice(0, 3).map(a => ({
          name: a.name,
          row: a.rowNumber,
          status: a.status,
          currentEpisode: a.currentEpisode,
          totalEpisodes: a.totalEpisodes
        }))
      : null,
    error: tracker.error || null
  }, null, 2));

  Logger.log('===== DASHBOARD READ TEST =====');
  Logger.log(JSON.stringify(dashboard, null, 2));
}

function runSafeUpdateRoundTripTest() {
  const row = 9;
  const expectedName = 'Dr. Stone Season 1';
  const before = getAnimeById(row, expectedName);

  if (!before.success) {
    throw new Error('Could not read test record: ' + before.error);
  }

  const originalNotes = before.data.notes;
  const temporaryNotes = originalNotes + ' [TEMP TEST]';

  let updateSucceeded = false;

  try {
    const update = updateAnime({
      rowNumber: row,
      expectedName: expectedName,
      notes: temporaryNotes
    });

    if (!update.success) {
      throw new Error(update.error);
    }

    updateSucceeded = true;

    const changed = getAnimeById(row, expectedName);

    if (!changed.success || changed.data.notes !== temporaryNotes) {
      throw new Error('Temporary update could not be verified.');
    }

    Logger.log('Temporary update verified successfully.');

  } finally {
    if (updateSucceeded) {
      const restore = updateAnime({
        rowNumber: row,
        expectedName: expectedName,
        notes: originalNotes
      });

      if (!restore.success) {
        throw new Error(
          'IMPORTANT: Original note restoration failed: ' + restore.error
        );
      }

      const finalCheck = getAnimeById(row, expectedName);

      if (!finalCheck.success ||
          finalCheck.data.notes !== originalNotes) {
        throw new Error('Original note restoration could not be verified.');
      }

      Logger.log('Original note restored and verified.');
    }
  }

  Logger.log('UPDATE ROUND-TRIP TEST PASSED');
}

function runSafeAddAnimeTest() {
  const sheet = getTargetSheet_();
  const testName = 'TEST ANIME - DELETE ME';

  const existing = sheet.getRange('A59:A77').getValues();
  if (existing.some(row => String(row[0]).trim() === testName)) {
    throw new Error('Test anime already exists. Test stopped.');
  }

  const result = addAnime({
    name: testName,
    status: 'Ongoing',
    currentEpisode: 3,
    totalEpisodes: 12,
    genre: 'Action / Test',
    platform: 'Test Platform',
    rating: 8.5,
    notes: 'Temporary backend test record'
  });

  Logger.log('ADD RESULT: ' + JSON.stringify(result));

  if (!result.success) {
    throw new Error(result.error);
  }

  const row = result.rowNumber;
  const record = getAnimeById(row, testName);

  if (!record.success) {
    throw new Error('Record verification failed: ' + record.error);
  }

  const fFormula = sheet.getRange(row, 6).getFormula();
  const gFormula = sheet.getRange(row, 7).getFormula();

  Logger.log('ADDED ROW: ' + row);
  Logger.log('RECORD: ' + JSON.stringify(record.data));
  Logger.log('PROGRESS FORMULA: ' + fFormula);
  Logger.log('SPARKLINE FORMULA: ' + gFormula);

  if (!fFormula || !gFormula) {
    throw new Error('Missing progress or Sparkline formula.');
  }

  if (record.data.currentEpisode !== 3 ||
      record.data.totalEpisodes !== 12) {
    throw new Error('Episode values do not match.');
  }

  Logger.log('ADD ANIME TEST PASSED');
  Logger.log('TEST RECORD LEFT IN PLACE FOR DELETE TEST');
}

function runSafeDeleteAnimeTest() {
  const sheet = getTargetSheet_();
  const row = 59;
  const name = 'TEST ANIME - DELETE ME';

  const before = getAnimeById(row, name);

  if (!before.success) {
    throw new Error('Temporary test record not found.');
  }

  const result = deleteAnime({
    rowNumber: row,
    expectedName: name,
    confirmed: true
  });

  Logger.log('DELETE RESULT: ' + JSON.stringify(result));

  if (!result.success) {
    throw new Error(result.error);
  }

  const nameAfter = sheet.getRange(row, 1).getValue();
  const fFormula = sheet.getRange(row, 6).getFormula();
  const gFormula = sheet.getRange(row, 7).getFormula();

  Logger.log('NAME AFTER DELETE: ' + nameAfter);
  Logger.log('F59 FORMULA PRESERVED: ' + !!fFormula);
  Logger.log('G59 FORMULA PRESERVED: ' + !!gFormula);

  if (nameAfter !== '' || !fFormula || !gFormula) {
    throw new Error('Deletion cleanup or formula preservation failed.');
  }

  Logger.log('DELETE ANIME TEST PASSED');
}

// ============================================================================
// 6. REPLACEABLE ANIME CATALOGUE PROVIDERS (ORIGINAL HTML TRACKER COMPATIBLE)
// ============================================================================

const CATALOG_CONFIG = {
  KITSU_BASE: 'https://kitsu.io/api/edge/anime',
  MAL_BASE: 'https://api.myanimelist.net/v2/anime',
  CACHE_SECONDS: 21600,
  RESULT_LIMIT: 12,
  MAX_QUERY_LENGTH: 80
};

function getCatalogProviderStatus() {
  const malClientId = PropertiesService.getScriptProperties().getProperty('MAL_CLIENT_ID');
  return {
    success: true,
    providers: [
      { name: 'Kitsu', mode: 'Public anime catalogue · no API key required', enabled: true },
      { name: 'MyAnimeList', mode: malClientId ? 'Official API · Client ID configured' : 'Optional · add your own MAL Client ID in Settings', enabled: Boolean(malClientId) },
      { name: 'Website importer', mode: 'Import public HTTPS anime information pages', enabled: true }
    ]
  };
}

function searchKitsuCatalog(query) {
  try {
    const q = validateCatalogQuery_(query);
    const cache = CacheService.getScriptCache();
    const cacheKey = 'kitsu:' + Utilities.base64EncodeWebSafe(q.toLowerCase()).slice(0, 150);
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const url = CATALOG_CONFIG.KITSU_BASE +
      '?filter%5Btext%5D=' + encodeURIComponent(q) +
      '&page%5Blimit%5D=' + CATALOG_CONFIG.RESULT_LIMIT + '&include=genres';
    const response = UrlFetchApp.fetch(url, {
      method: 'get', muteHttpExceptions: true, followRedirects: true,
      headers: { Accept: 'application/vnd.api+json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' }
    });
    const status = response.getResponseCode();
    if (status < 200 || status >= 300) throw new Error('Kitsu returned HTTP ' + status + '.');

    const body = JSON.parse(response.getContentText());
    const included = body.included || [];
    const genreById = Object.create(null);
    included.forEach(item => {
      if (item.type === 'genres' && item.id) genreById[String(item.id)] = item.attributes && item.attributes.name;
    });

    const data = (body.data || []).map(item => {
      const a = item.attributes || {};
      const titleMap = a.titles || {};
      const primaryTitle = a.canonicalTitle || titleMap.en || titleMap.en_jp || titleMap.ja_jp || '';
      const aliases = Object.keys(titleMap).map(k => titleMap[k]).filter(Boolean).filter(t => t !== primaryTitle);
      const rel = item.relationships && item.relationships.genres && item.relationships.genres.data || [];
      const genres = rel.map(g => genreById[String(g.id)]).filter(Boolean);
      const poster = a.posterImage && (a.posterImage.original || a.posterImage.large || a.posterImage.medium) || '';
      return {
        id: 'kitsu:' + item.id, provider: 'Kitsu', providerId: String(item.id),
        title: primaryTitle, alternativeTitles: aliases,
        synopsis: a.synopsis || '', posterUrl: safeCatalogImageUrl_(poster),
        episodes: Number.isInteger(Number(a.episodeCount)) && Number(a.episodeCount) > 0 ? Number(a.episodeCount) : 0,
        genres: genres, year: a.startDate ? String(a.startDate).slice(0, 4) : '',
        subtype: a.subtype || '', sourceUrl: 'https://kitsu.io/anime/' + encodeURIComponent(String(item.id))
      };
    }).filter(item => item.title);

    const result = { success: true, provider: 'Kitsu', data: data };
    cache.put(cacheKey, JSON.stringify(result), CATALOG_CONFIG.CACHE_SECONDS);
    return result;
  } catch (err) {
    return { success: false, provider: 'Kitsu', data: [], error: 'Kitsu search failed: ' + err.message };
  }
}

function searchMyAnimeListCatalog(query) {
  try {
    const clientId = PropertiesService.getScriptProperties().getProperty('MAL_CLIENT_ID');
    if (!clientId) return { success: true, skipped: true, provider: 'MyAnimeList', data: [] };

    const q = validateCatalogQuery_(query);
    const cache = CacheService.getScriptCache();
    const cacheKey = 'mal:' + Utilities.base64EncodeWebSafe(q.toLowerCase()).slice(0, 150);
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const fields = 'id,title,main_picture,alternative_titles,start_date,num_episodes,genres,synopsis,media_type';
    const url = CATALOG_CONFIG.MAL_BASE + '?q=' + encodeURIComponent(q) +
      '&limit=' + CATALOG_CONFIG.RESULT_LIMIT + '&fields=' + encodeURIComponent(fields);
    const response = UrlFetchApp.fetch(url, {
      method: 'get', muteHttpExceptions: true, followRedirects: true,
      headers: { 'X-MAL-CLIENT-ID': clientId, Accept: 'application/json' }
    });
    const status = response.getResponseCode();
    if (status < 200 || status >= 300) throw new Error('MyAnimeList returned HTTP ' + status + '.');
    const body = JSON.parse(response.getContentText());

    const data = (body.data || []).map(row => {
      const a = row.node || {};
      const pic = a.main_picture || {};
      const alt = a.alternative_titles || {};
      return {
        id: 'mal:' + a.id, provider: 'MyAnimeList', providerId: String(a.id),
        title: a.title || '', alternativeTitles: [].concat(alt.en || [], alt.ja || [], alt.synonyms || []).filter(Boolean),
        synopsis: a.synopsis || '', posterUrl: safeCatalogImageUrl_(pic.large || pic.medium || ''),
        episodes: Number.isInteger(Number(a.num_episodes)) && Number(a.num_episodes) > 0 ? Number(a.num_episodes) : 0,
        genres: (a.genres || []).map(g => g.name).filter(Boolean),
        year: a.start_date ? String(a.start_date).slice(0, 4) : '',
        subtype: a.media_type || '', sourceUrl: 'https://myanimelist.net/anime/' + encodeURIComponent(String(a.id))
      };
    }).filter(item => item.title);

    const result = { success: true, provider: 'MyAnimeList', data: data };
    cache.put(cacheKey, JSON.stringify(result), CATALOG_CONFIG.CACHE_SECONDS);
    return result;
  } catch (err) {
    return { success: false, provider: 'MyAnimeList', data: [], error: 'MyAnimeList search failed: ' + err.message };
  }
}

function saveMyAnimeListClientId(clientId) {
  try {
    const value = String(clientId || '').trim();
    if (!value || value.length > 200 || /\s/.test(value)) throw new Error('Enter a valid MyAnimeList Client ID.');
    PropertiesService.getScriptProperties().setProperty('MAL_CLIENT_ID', value);
    return { success: true, message: 'MyAnimeList Client ID saved in Apps Script properties.' };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function validateCatalogQuery_(query) {
  const q = String(query || '').trim();
  if (q.length < 2) throw new Error('Enter at least 2 characters.');
  if (q.length > CATALOG_CONFIG.MAX_QUERY_LENGTH) throw new Error('Search query is too long.');
  return q;
}

function safeCatalogImageUrl_(value) {
  const url = String(value || '').trim();
  return /^https:\/\//i.test(url) ? url : '';
}

function importAnimeFromWebsite(inputUrl) {
  try {
    let currentUrl = String(inputUrl || '').trim();
    if (!currentUrl || currentUrl.length > 2048) throw new Error('Enter a valid public HTTPS page URL.');

    let response = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      validatePublicHttpsUrl_(currentUrl);
      response = UrlFetchApp.fetch(currentUrl, {
        method: 'get', muteHttpExceptions: true, followRedirects: false,
        headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; AnimeTrackerImporter/1.0)' }
      });
      const status = response.getResponseCode();
      if ([301, 302, 303, 307, 308].includes(status)) {
        const headers = response.getAllHeaders();
        const location = headers.Location || headers.location;
        if (!location) throw new Error('The website redirected without a destination URL.');
        currentUrl = resolveRedirectUrl_(currentUrl, String(location));
        continue;
      }
      if (status < 200 || status >= 300) throw new Error('The website returned HTTP ' + status + '.');
      break;
    }
    if (!response || [301, 302, 303, 307, 308].includes(response.getResponseCode())) {
      throw new Error('Too many website redirects.');
    }

    const contentType = String(response.getHeaders()['Content-Type'] || response.getHeaders()['content-type'] || '').toLowerCase();
    if (contentType && contentType.indexOf('html') === -1) throw new Error('This link does not appear to be an HTML information page.');
    const html = response.getContentText();
    if (!html || html.length > 1500000) throw new Error('The page is empty or too large to import safely.');

    const jsonLd = extractJsonLd_(html);
    const title = getMetaContent_(html, 'og:title') || getMetaContent_(html, 'twitter:title') ||
      (jsonLd.name || '') || stripHtml_(firstMatch_(html, /<title[^>]*>([\s\S]*?)<\/title>/i)) || '';
    if (!title) throw new Error('Could not find an anime title on this page. Try another anime information page.');

    const synopsis = getMetaContent_(html, 'og:description') || getMetaContent_(html, 'description') || jsonLd.description || '';
    const poster = getMetaContent_(html, 'og:image') || getMetaContent_(html, 'twitter:image') || jsonLd.image || '';
    const genreText = getMetaContent_(html, 'keywords');
    const genres = Array.isArray(jsonLd.genre) ? jsonLd.genre : (jsonLd.genre ? [jsonLd.genre] : genreText.split(',').map(s => s.trim()).filter(Boolean));
    const rawEpisodes = jsonLd.numberOfEpisodes || jsonLd.episodeCount || '';
    const episodes = Number.isInteger(Number(rawEpisodes)) && Number(rawEpisodes) > 0 ? Number(rawEpisodes) : 0;
    const dateText = jsonLd.datePublished || jsonLd.startDate || getMetaContent_(html, 'article:published_time') || '';

    return {
      success: true,
      data: {
        id: 'website:' + currentUrl, provider: 'Website import', title: decodeHtmlEntities_(title),
        alternativeTitles: [], synopsis: decodeHtmlEntities_(synopsis).slice(0, 3000),
        posterUrl: safeCatalogImageUrl_(poster), episodes: episodes,
        genres: genres.slice(0, 12).map(g => String(g).trim()).filter(Boolean),
        year: dateText ? String(dateText).slice(0, 4) : '',
        subtype: '', sourceUrl: currentUrl
      }
    };
  } catch (err) {
    return { success: false, error: 'Website import failed: ' + err.message };
  }
}

function validatePublicHttpsUrl_(value) {
  if (!/^https:\/\//i.test(value)) throw new Error('Only public HTTPS links are supported.');
  const match = value.match(/^https:\/\/([^\/?#:@]+)(?::\d+)?(?:[\/?#]|$)/i);
  if (!match) throw new Error('Invalid website URL.');
  const host = match[1].toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host === 'metadata.google.internal' ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.indexOf('.') === -1) {
    throw new Error('Private, local and IP-address hosts are not allowed.');
  }
}

function resolveRedirectUrl_(fromUrl, location) {
  if (/^https:\/\//i.test(location)) return location;
  if (location.indexOf('//') === 0) return 'https:' + location;
  const base = fromUrl.match(/^(https:\/\/[^/]+)/i);
  if (!base) throw new Error('Could not resolve redirect destination.');
  if (location.charAt(0) === '/') return base[1] + location;
  const path = fromUrl.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '/');
  return path + location;
}

function getMetaContent_(html, key) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const wanted = String(key).toLowerCase();
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    const nameMatch = tag.match(/\b(?:property|name)\s*=\s*(["'])(.*?)\1/i);
    const contentMatch = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i);
    if (nameMatch && contentMatch && nameMatch[2].toLowerCase() === wanted) return decodeHtmlEntities_(contentMatch[2]);
  }
  return '';
}

function extractJsonLd_(html) {
  const scripts = html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  for (let i = 0; i < scripts.length; i++) {
    const raw = scripts[i].replace(/^<script\b[^>]*>/i, '').replace(/<\/script>\s*$/i, '').trim();
    try {
      const parsed = JSON.parse(raw);
      const candidates = Array.isArray(parsed) ? parsed : (parsed['@graph'] || [parsed]);
      for (let j = 0; j < candidates.length; j++) {
        const obj = candidates[j];
        if (obj && (obj.name || obj.description || obj.numberOfEpisodes || obj.episodeCount)) return obj;
      }
    } catch (e) { /* ignore malformed JSON-LD block */ }
  }
  return {};
}

function firstMatch_(text, regex) {
  const m = String(text || '').match(regex);
  return m ? m[1] : '';
}

function stripHtml_(value) {
  return decodeHtmlEntities_(String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function decodeHtmlEntities_(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
}

function testWatchLaterEpisodeValidation() {
  const watchLater = validateInputFields_({
    name: 'TEST WATCH LATER', status: 'Plan to Watch', currentEpisode: 0,
    totalEpisodes: 0, genre: 'Test', platform: 'Not selected', rating: 0,
    notes: 'Validation only', franchise: ''
  }, true, null, null, null);
  if (watchLater.totalEpisodes !== 0) throw new Error('Plan to Watch must preserve unknown episode count as 0.');

  let ongoingRejected = false;
  try {
    validateInputFields_({
      name: 'TEST ONGOING', status: 'Ongoing', currentEpisode: 0,
      totalEpisodes: 0, genre: 'Test', platform: 'Not selected', rating: 0,
      notes: '', franchise: ''
    }, true, null, null, null);
  } catch (err) { ongoingRejected = true; }
  if (!ongoingRejected) throw new Error('Ongoing anime with unknown total must be rejected.');
  Logger.log('WATCH LATER 0-EPISODE VALIDATION PASSED; ONGOING REJECTION PASSED.');
}

function testKitsuCatalogSearch() {
  const result = searchKitsuCatalog('naruto');
  Logger.log(JSON.stringify({
    success: result.success,
    provider: result.provider,
    count: (result.data || []).length,
    firstTitle: result.data && result.data[0] ? result.data[0].title : null,
    error: result.error || null
  }, null, 2));
  if (!result.success) throw new Error(result.error || 'Kitsu search failed.');
  Logger.log('KITSU CATALOG SEARCH TEST PASSED.');
}

function enrichAnimeMetadata(rowNumber, expectedName) {
  try {
    const row = validateRowRange_(rowNumber);
    const name = String(expectedName || '').trim();
    if (!name) throw new Error('Expected anime title is required.');

    const sheet = getTargetSheet_();
    const rowValues = sheet.getRange(row, 1, 1, 16).getValues()[0];
    const actualName = String(rowValues[CONFIG.COLUMNS.NAME - 1] || '').trim();
    if (!actualName || actualName.toLowerCase() !== name.toLowerCase()) {
      throw new Error('Anime row changed. Refresh the library and try again.');
    }

    ensureCatalogueMetadataColumns_(sheet);
    const existingPoster = String(rowValues[CONFIG.COLUMNS.POSTER_URL - 1] || '').trim();
    const existingSynopsis = String(rowValues[CONFIG.COLUMNS.SYNOPSIS - 1] || '').trim();
    const existingYear = String(rowValues[CONFIG.COLUMNS.RELEASE_YEAR - 1] || '').trim();
    const existingSource = String(rowValues[CONFIG.COLUMNS.SOURCE_URL - 1] || '').trim();
    if (existingPoster && existingSynopsis) {
      const current = getAnimeById(row, actualName);
      return { success: true, found: true, alreadyComplete: true, data: current.data };
    }

    const result = searchKitsuCatalog(actualName);
    if (!result || !result.success) throw new Error(result && result.error || 'Kitsu lookup failed.');
    const key = normalizeAnimeTitle_(actualName);
    const match = (result.data || []).find(item => {
      const titles = [item.title].concat(item.alternativeTitles || []);
      return titles.some(title => normalizeAnimeTitle_(title) === key);
    });
    if (!match) {
      return { success: true, found: false, message: 'No exact Kitsu match was found. The library record was left unchanged.' };
    }

    const updates = [
      [CONFIG.COLUMNS.POSTER_URL, existingPoster, safeCatalogImageUrl_(match.posterUrl)],
      [CONFIG.COLUMNS.SYNOPSIS, existingSynopsis, String(match.synopsis || '').trim()],
      [CONFIG.COLUMNS.RELEASE_YEAR, existingYear, String(match.year || '').slice(0, 4)],
      [CONFIG.COLUMNS.SOURCE_URL, existingSource, String(match.sourceUrl || '').trim()]
    ];
    updates.forEach(([column, existing, candidate]) => {
      if (!existing && candidate) sheet.getRange(row, column).setValue(candidate);
    });
    SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();

    const current = getAnimeById(row, actualName);
    if (!current || !current.success) throw new Error(current && current.error || 'Could not reload the enriched record.');
    return { success: true, found: true, data: current.data };
  } catch (err) {
    return { success: false, error: 'Catalogue enrichment failed: ' + err.message };
  }
}

function normalizeAnimeTitle_(value) {
  return String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function testCatalogProviderStatus() {
  const result = getCatalogProviderStatus();
  Logger.log(JSON.stringify(result, null, 2));
}

function testTrackerDataOutput() {
  const result = getTrackerData();
  Logger.log(JSON.stringify(result, null, 2));
}

function testMetadataSummary() {
  const result = getTrackerData();
  const data = result.data || [];
  const summary = {
    success: result.success,
    totalRecords: data.length,
    recordsWithFranchise: data.filter(x => x.franchise).length,
    recordsWithSynopsis: data.filter(x => x.synopsis).length,
    recordsWithReleaseYear: data.filter(x => x.releaseYear).length,
    recordsWithSourceUrl: data.filter(x => x.sourceUrl).length,
    sampleRecord: data.find(x => x.synopsis || x.releaseYear || x.sourceUrl) || null
  };
  Logger.log(JSON.stringify(summary, null, 2));
}

// ============================================================================
// 7. PYTHON FASTAPI JSON BRIDGE (doGet / doPost ON THE SAME /exec URL)
// ============================================================================

var OMNIVERSE_CONFIG = {
  ANIME_SHEET_TAB: APP_CONFIG.SHEET_NAME,
  HEADER_ROW: APP_CONFIG.HEADER_ROW,
  FIRST_RECORD_ROW: APP_CONFIG.MIN_RECORD_ROW,
  PRIMARY_END_ROW: APP_CONFIG.ACTIVE_END_ROW,
  RESERVED_START_ROW: APP_CONFIG.RESERVED_START_ROW,
  LAST_RECORD_ROW: APP_CONFIG.MAX_RECORD_ROW,
  KPI_CELLS: {
    total_seasons: APP_CONFIG.KPIS.TOTAL_SEASONS,
    completed_anime: APP_CONFIG.KPIS.COMPLETED_ANIME,
    episodes_watched: APP_CONFIG.KPIS.EPISODES_WATCHED,
    hours_watched: APP_CONFIG.KPIS.HOURS_WATCHED,
    active_series: APP_CONFIG.KPIS.ACTIVE_SERIES,
    average_rating: APP_CONFIG.KPIS.AVERAGE_RATING,
  },
  ALLOWED_STATUSES: APP_CONFIG.VALID_STATUSES,
  PROTECTED_COLS: APP_CONFIG.PROTECTED_COLS,
  CUSTOM_LISTS_SHEET_NAME: APP_CONFIG.CUSTOM_LISTS_SHEET_NAME,
  METADATA_IDS_SHEET_NAME: APP_CONFIG.METADATA_IDS_SHEET_NAME,
  CUSTOM_LIST_TAGS: APP_CONFIG.CUSTOM_LIST_TAGS,
};

function getCurrentAuthContext_() {
  return AUTH_CONTEXT_;
}

function getCurrentUserKey_() {
  if (!AUTH_CONTEXT_ || AUTH_CONTEXT_.role === 'admin' || !AUTH_CONTEXT_.userKey) {
    return 'admin';
  }
  return AUTH_CONTEXT_.userKey;
}

function isCurrentUserAdmin_() {
  return !AUTH_CONTEXT_ || AUTH_CONTEXT_.role === 'admin';
}

function requireAdmin_(actionLabel) {
  if (!isCurrentUserAdmin_()) {
    try {
      if (typeof appendAuditLog_ === 'function') {
        appendAuditLog_(actionLabel || CURRENT_ACTION_ || 'admin_action', 'rbac', 'denied', 'Non-admin attempted admin-only action');
      }
    } catch (_aErr) {}
    throw makeError_(
      'Forbidden: admin access required' + (actionLabel ? ' for ' + actionLabel : '') + '.',
      'forbidden',
      403
    );
  }
}

function scopedCacheKey_(baseKey) {
  var uk = getCurrentUserKey_();
  return uk === 'admin' ? baseKey : baseKey + ':' + uk;
}

function scopedPropKey_(baseKey) {
  var uk = getCurrentUserKey_();
  return uk === 'admin' ? baseKey : baseKey + ':' + uk;
}

var SheetCacheService = {
  getBootstrap: function () {
    try {
      if (typeof CacheService === 'undefined') return null;
      var raw = CacheService.getScriptCache().get(scopedCacheKey_(APP_CONFIG.CACHE.BOOTSTRAP_KEY));
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_err) {
      return null;
    }
  },
  setBootstrap: function (payload) {
    try {
      if (typeof CacheService === 'undefined' || !payload) return;
      var serialized = JSON.stringify(payload);
      if (serialized.length <= APP_CONFIG.CACHE.MAX_BYTES) {
        CacheService.getScriptCache().put(
          scopedCacheKey_(APP_CONFIG.CACHE.BOOTSTRAP_KEY),
          serialized,
          APP_CONFIG.CACHE.BOOTSTRAP_TTL_SECONDS
        );
      }
    } catch (_err) {}
  },
  invalidateBootstrap: function () {
    try {
      if (typeof CacheService === 'undefined') return;
      CacheService.getScriptCache().remove(scopedCacheKey_(APP_CONFIG.CACHE.BOOTSTRAP_KEY));
    } catch (_err) {}
  },
};

var SheetService = {
  getAnimeSheet: function () {
    return getAnimeSheet_();
  },
  writeBlockSafe: function (sheet, rowNum, startCol, rowValues) {
    for (var offset = 0; offset < rowValues.length; offset++) {
      var colNum = startCol + offset;
      if (OMNIVERSE_CONFIG.PROTECTED_COLS[colNum]) {
        throw makeError_(
          "Refused write to protected column '" + OMNIVERSE_CONFIG.PROTECTED_COLS[colNum] + "'.",
          'protected_cell_violation',
          500
        );
      }
    }
    sheet.getRange(rowNum, startCol, 1, rowValues.length).setValues([rowValues]);
  },
};

var ApiService = {
  dispatch: function (action, payload) {
    return dispatchAction_(action, payload);
  },
};

function constantTimeEqualStr_(a, b) {
  var strA = String(a === null || a === undefined ? '' : a);
  var strB = String(b === null || b === undefined ? '' : b);
  var len = Math.max(strA.length, strB.length);
  var diff = strA.length ^ strB.length;
  for (var i = 0; i < len; i++) {
    var ca = i < strA.length ? strA.charCodeAt(i) : 0;
    var cb = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

function extractMobileApiKey_(e, payloadOrParams) {
  if (e && e.headers && typeof e.headers === 'object') {
    var headerKeys = Object.keys(e.headers);
    for (var i = 0; i < headerKeys.length; i++) {
      if (String(headerKeys[i]).toLowerCase() === 'x-api-key') {
        var hv = String(e.headers[headerKeys[i]] || '').trim();
        if (hv) return hv;
      }
    }
  }
  if (payloadOrParams && typeof payloadOrParams === 'object') {
    var pv = payloadOrParams.apiKey !== undefined ? payloadOrParams.apiKey : payloadOrParams.api_key;
    if (pv !== undefined && pv !== null && String(pv).trim()) {
      return String(pv).trim();
    }
  }
  if (e && e.parameter && typeof e.parameter === 'object') {
    var qv = e.parameter.apiKey !== undefined ? e.parameter.apiKey : e.parameter.api_key;
    if (qv !== undefined && qv !== null && String(qv).trim()) {
      return String(qv).trim();
    }
  }
  return '';
}

function verifyMobileApiKey_(e, payloadOrParams) {
  if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getScriptProperties !== 'function') {
    return true;
  }
  var propKey = APP_CONFIG.MOBILE_API_KEY_PROP || 'MOBILE_API_KEY';
  var configured = String(PropertiesService.getScriptProperties().getProperty(propKey) || '').trim();
  if (!configured) {
    return true;
  }
  var provided = extractMobileApiKey_(e, payloadOrParams);
  if (!provided) {
    throw makeError_('Unauthorized: missing X-Api-Key or apiKey.', 'unauthorized', 401);
  }
  if (!constantTimeEqualStr_(provided, configured)) {
    throw makeError_('Forbidden: invalid API key.', 'forbidden', 403);
  }
  return true;
}

/**
 * Stores MOBILE_API_KEY in Script Properties for the Capacitor mobile JSON bridge.
 * Never logs or echoes the secret key.
 */
function setMobileApiKey(apiKey) {
  try {
    var cleanKey = apiKey === null || apiKey === undefined ? '' : String(apiKey).trim();
    if (!cleanKey || cleanKey.length > 512 || /\s/.test(cleanKey)) {
      throw new Error('Provide a non-empty MOBILE_API_KEY without spaces (max 512 chars).');
    }
    var propKey = APP_CONFIG.MOBILE_API_KEY_PROP || 'MOBILE_API_KEY';
    PropertiesService.getScriptProperties().setProperty(propKey, cleanKey);
    return {
      ok: true,
      success: true,
      configured: true,
      message: 'MOBILE_API_KEY saved in Script Properties.',
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      configured: false,
      error: 'Failed to save MOBILE_API_KEY: ' + (err && err.message ? err.message : String(err)),
    };
  }
}

/**
 * Clears MOBILE_API_KEY from Script Properties.
 */
function clearMobileApiKey() {
  try {
    var propKey = APP_CONFIG.MOBILE_API_KEY_PROP || 'MOBILE_API_KEY';
    PropertiesService.getScriptProperties().deleteProperty(propKey);
    return {
      ok: true,
      success: true,
      configured: false,
      message: 'MOBILE_API_KEY cleared from Script Properties.',
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      configured: false,
      error: 'Failed to clear MOBILE_API_KEY: ' + (err && err.message ? err.message : String(err)),
    };
  }
}

// ============================================================================
// 7b. MULTI-USER GOOGLE SIGN-IN, `App Users` REGISTRY & PER-USER TAB ISOLATION
// ============================================================================

var AUTH_CONTEXT_ = null;
var CURRENT_ACTION_ = '';

var AUDIT_LOG_SHEET_NAME_ = 'AuditLog';
var ERROR_LOG_SHEET_NAME_ = 'ErrorLog';
var AUDIT_LOG_HEADERS_ = ['timestamp', 'actorEmail', 'actorRole', 'action', 'target', 'status', 'detail'];
var ERROR_LOG_HEADERS_ = ['timestamp', 'action', 'actorEmail', 'code', 'message'];

var ALLOWED_PLAYER_HOSTS_ = [
  'anikoto.cz',
  'hianime.lu',
  'zokoanime.video',
  'megaplay.buzz',
  'netmirror.live',
  'vidrift.net',
  'vidgold.net',
  'moonflix.website',
  'moonflix.info',
  'vidbolt.xyz',
  'vidbolt.st',
  'vidly.pro',
  'vumeto.xyz',
  'playapi1.pages.dev',
  'playapi.cyou',
  'vidfast.pro',
  'vidcore.org',
  'vidnest.fun',
  'vidvault.tech',
  'filmu.in',
  'peachify.net',
  'youtube.com',
  'youtube-nocookie.com',
  'workers.dev',
];

function sanitizeSheetFormulaText_(raw) {
  var s = String(raw === null || raw === undefined ? '' : raw);
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function redactInternalError_(rawMsg) {
  var s = String(rawMsg === null || rawMsg === undefined ? '' : rawMsg);
  // Strip stack traces, internal file/line refs, and long bearer/token-like strings
  s = s.split('\n')[0];
  s = s.replace(/\bat\s+[A-Za-z0-9_$.]+\s*\([^)]*\)/g, '');
  s = s.replace(/oms_[A-Za-z0-9_-]{8,}/g, '[redacted-session]');
  s = s.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]');
  s = s.replace(/[A-Za-z0-9_-]{40,}/g, function (m) {
    return /script\.google\.com|googleusercontent\.com|workers\.dev/i.test(s) ? m : m.slice(0, 8) + '…';
  });
  return s.trim().slice(0, 320) || 'An unexpected error occurred.';
}

function isAllowedPlayerHost_(rawUrl) {
  var s = String(rawUrl || '').trim();
  if (!s) return false;
  var m = s.match(/^https:\/\/([a-z0-9.-]+)(?::\d+)?(?:\/|$|\?|#)/i);
  if (!m) return false;
  var host = String(m[1] || '').toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  for (var i = 0; i < ALLOWED_PLAYER_HOSTS_.length; i++) {
    var allow = ALLOWED_PLAYER_HOSTS_[i];
    if (host === allow || host.endsWith('.' + allow)) return true;
  }
  return false;
}

function ensureHiddenSystemSheet_(ss, sheetName, headers) {
  if (!ss) return null;
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet && typeof ss.insertSheet === 'function') {
    sheet = ss.insertSheet(sheetName);
    if (headers && headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      try {
        if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
        var hdr = sheet.getRange(1, 1, 1, headers.length);
        if (typeof hdr.setFontWeight === 'function') hdr.setFontWeight('bold');
      } catch (_hErr) {}
    }
    try {
      if (typeof sheet.hideSheet === 'function') sheet.hideSheet();
    } catch (_hideErr) {}
  }
  return sheet || null;
}

function appendAuditLog_(action, target, status, detail, explicitActor) {
  try {
    if (typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.getActiveSpreadsheet !== 'function') return false;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return false;
    var sheet = ensureHiddenSystemSheet_(ss, AUDIT_LOG_SHEET_NAME_, AUDIT_LOG_HEADERS_);
    if (!sheet) return false;
    var actorEmail = (explicitActor && explicitActor.gmail) || (AUTH_CONTEXT_ && AUTH_CONTEXT_.gmail) || 'anonymous';
    var actorRole = (explicitActor && explicitActor.role) || (AUTH_CONTEXT_ && AUTH_CONTEXT_.role) || 'anonymous';
    var nextRow = Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
    var safeDetail = redactInternalError_(detail || '').slice(0, 240);
    sheet.getRange(nextRow, 1, 1, AUDIT_LOG_HEADERS_.length).setValues([[
      new Date().toISOString(),
      sanitizeSheetFormulaText_(String(actorEmail).slice(0, 120)),
      sanitizeSheetFormulaText_(String(actorRole).slice(0, 24)),
      sanitizeSheetFormulaText_(String(action || '').slice(0, 64)),
      sanitizeSheetFormulaText_(String(target || '').slice(0, 120)),
      sanitizeSheetFormulaText_(String(status || 'ok').slice(0, 24)),
      sanitizeSheetFormulaText_(safeDetail),
    ]]);
    return true;
  } catch (_err) {
    return false;
  }
}

function appendErrorLog_(action, code, message) {
  try {
    if (typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.getActiveSpreadsheet !== 'function') return false;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return false;
    var sheet = ensureHiddenSystemSheet_(ss, ERROR_LOG_SHEET_NAME_, ERROR_LOG_HEADERS_);
    if (!sheet) return false;
    var nextRow = Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
    var actorEmail = (AUTH_CONTEXT_ && AUTH_CONTEXT_.gmail) || 'anonymous';
    sheet.getRange(nextRow, 1, 1, ERROR_LOG_HEADERS_.length).setValues([[
      new Date().toISOString(),
      sanitizeSheetFormulaText_(String(action || CURRENT_ACTION_ || 'unknown').slice(0, 64)),
      sanitizeSheetFormulaText_(String(actorEmail).slice(0, 120)),
      sanitizeSheetFormulaText_(String(code || 'error').slice(0, 48)),
      sanitizeSheetFormulaText_(redactInternalError_(message || '')),
    ]]);
    return true;
  } catch (_err) {
    return false;
  }
}

function requireUser_(actionLabel) {
  if (!AUTH_CONTEXT_ || !AUTH_CONTEXT_.authenticated) {
    appendAuditLog_(actionLabel || CURRENT_ACTION_ || 'unknown', 'auth', 'denied', 'Missing authenticated user context');
    throw makeError_('Unauthorized: please sign in with Google.', 'unauthorized', 401);
  }
  return AUTH_CONTEXT_;
}

function runSecuritySelfTest() {
  requireAdmin_('runSecuritySelfTest');
  var formulaBlocked = sanitizeSheetFormulaText_('=IMPORTXML("x","y")').charAt(0) === "'" &&
    sanitizeSheetFormulaText_('+1+1').charAt(0) === "'" &&
    sanitizeSheetFormulaText_('@SUM(A1)').charAt(0) === "'";
  var hostCheckGood = isAllowedPlayerHost_('https://megaplay.buzz/embed/123');
  var hostCheckBad = !isAllowedPlayerHost_('https://evil.example.com/phish') &&
    !isAllowedPlayerHost_('javascript:alert(1)') &&
    !isAllowedPlayerHost_('http://localhost/admin');
  var redacted = redactInternalError_('Boom oms_secret1234567890\n    at secretFn (Code.gs:99:1)');
  var noLeak = redacted.indexOf('oms_secret') === -1 && redacted.indexOf('Code.gs:99') === -1;
  appendAuditLog_('runSecuritySelfTest', 'security', 'ok', 'formula=' + formulaBlocked + ' host=' + (hostCheckGood && hostCheckBad) + ' redact=' + noLeak);
  return {
    ok: Boolean(formulaBlocked && hostCheckGood && hostCheckBad && noLeak),
    success: true,
    checks: {
      formulaInjectionBlocked: formulaBlocked,
      playerHostAllowlistGood: hostCheckGood,
      playerHostAllowlistBlocksBad: hostCheckBad,
      errorRedactionActive: noLeak,
      adminOnlyGateActive: true,
      allowedHostCount: ALLOWED_PLAYER_HOSTS_.length,
    },
    checkedAt: new Date().toISOString(),
  };
}

var APP_SETTINGS_SHEET_NAME_ = 'AppSettings';
var APP_SETTINGS_HEADERS_ = ['key', 'value', 'updatedAt'];
var FEEDBACK_SHEET_NAME_ = 'App Feedback';
var LEGACY_FEEDBACK_SHEET_NAME_ = 'Feedback';
var FEEDBACK_HEADERS_ = ['id', 'timestamp', 'gmail', 'displayName', 'type', 'message', 'status', 'appVersion', 'title', 'adminNote', 'updatedAt'];
var APP_VERSION_ = '2.0';

var DEFAULT_GLOBAL_SETTINGS_ = {
  signupMode: 'open', // open | invite_only | approval_required
  inviteAllowlist: '',
  maintenanceMode: false,
  maintenanceMessage: 'Lucifer Omniverse is briefly undergoing maintenance. Please check back shortly.',
  announcementEnabled: false,
  announcementText: '',
  announcementVersion: '1',
};

function readGlobalSettings_(optionalSs) {
  var out = Object.assign({}, DEFAULT_GLOBAL_SETTINGS_);
  try {
    var ss = optionalSs || (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function' ? SpreadsheetApp.getActiveSpreadsheet() : null);
    if (!ss) return out;
    var sheet = ss.getSheetByName(APP_SETTINGS_SHEET_NAME_);
    if (!sheet) return out;
    var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
    if (lastRow < 2) return out;
    var rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i][0] || '').trim();
      var v = String(rows[i][1] || '');
      if (k === 'signupMode' && (v === 'open' || v === 'invite_only' || v === 'approval_required')) out.signupMode = v;
      else if (k === 'inviteAllowlist') out.inviteAllowlist = v;
      else if (k === 'maintenanceMode') out.maintenanceMode = v === 'true' || v === '1';
      else if (k === 'maintenanceMessage' && v) out.maintenanceMessage = v;
      else if (k === 'announcementEnabled') out.announcementEnabled = v === 'true' || v === '1';
      else if (k === 'announcementText') out.announcementText = v;
      else if (k === 'announcementVersion' && v) out.announcementVersion = v;
    }
  } catch (_err) {}
  return out;
}

function getPublicGlobalSettings_(optionalSs) {
  var s = readGlobalSettings_(optionalSs);
  return {
    signupMode: s.signupMode,
    maintenanceMode: s.maintenanceMode,
    maintenanceMessage: s.maintenanceMode ? s.maintenanceMessage : '',
    announcementEnabled: s.announcementEnabled && Boolean(s.announcementText),
    announcementText: s.announcementEnabled ? s.announcementText : '',
    announcementVersion: s.announcementVersion,
  };
}

function getGlobalSettings() {
  requireAdmin_('getGlobalSettings');
  return { ok: true, success: true, settings: readGlobalSettings_() };
}

function saveGlobalSettings(input) {
  requireAdmin_('saveGlobalSettings');
  var p = input && typeof input === 'object' ? input : {};
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var cur = readGlobalSettings_(ss);
    var nextMode = p.signupMode !== undefined ? String(p.signupMode).trim().toLowerCase() : cur.signupMode;
    if (nextMode !== 'open' && nextMode !== 'invite_only' && nextMode !== 'approval_required') {
      throw makeError_("signupMode must be 'open', 'invite_only', or 'approval_required'.", 'validation_rule_error', 422);
    }
    var next = {
      signupMode: nextMode,
      inviteAllowlist: p.inviteAllowlist !== undefined
        ? String(p.inviteAllowlist || '').split(/[,;\n]+/).map(normalizeEmail_).filter(Boolean).join(',')
        : cur.inviteAllowlist,
      maintenanceMode: p.maintenanceMode !== undefined ? parseBoolFlag_(p.maintenanceMode, false) : cur.maintenanceMode,
      maintenanceMessage: p.maintenanceMessage !== undefined ? String(p.maintenanceMessage || '').trim().slice(0, 280) : cur.maintenanceMessage,
      announcementEnabled: p.announcementEnabled !== undefined ? parseBoolFlag_(p.announcementEnabled, false) : cur.announcementEnabled,
      announcementText: p.announcementText !== undefined ? String(p.announcementText || '').trim().slice(0, 280) : cur.announcementText,
      announcementVersion: p.announcementText !== undefined && p.announcementText !== cur.announcementText
        ? String((parseInt(cur.announcementVersion, 10) || 1) + 1)
        : cur.announcementVersion,
    };
    var sheet = ensureHiddenSystemSheet_(ss, APP_SETTINGS_SHEET_NAME_, APP_SETTINGS_HEADERS_);
    var nowIso = new Date().toISOString();
    var matrix = Object.keys(next).map(function (k) {
      return [k, sanitizeSheetFormulaText_(String(next[k])), nowIso];
    });
    sheet.getRange(2, 1, matrix.length, 3).setValues(matrix);
    appendAuditLog_('saveGlobalSettings', APP_SETTINGS_SHEET_NAME_, 'ok', 'signupMode=' + next.signupMode + ' maint=' + next.maintenanceMode);
    return { ok: true, success: true, settings: next };
  });
}

function isEmailInAllowlist_(email, allowlistCsv) {
  var target = normalizeEmail_(email);
  if (!target || !allowlistCsv) return false;
  var parts = String(allowlistCsv).split(/[,;\n]+/).map(normalizeEmail_).filter(Boolean);
  for (var i = 0; i < parts.length; i++) {
    if (constantTimeEqualStr_(target, parts[i])) return true;
  }
  return false;
}

function submitUserFeedback(payload) {
  var user = requireUser_('submitUserFeedback');
  var p = payload && typeof payload === 'object' ? payload : {};
  var rawType = String(p.type || 'feedback').trim().toLowerCase();
  var allowedTypes = { feedback: true, bug: true, request: true };
  var type = allowedTypes[rawType] ? rawType : 'feedback';
  var title = String(p.title || '').trim().slice(0, 120);
  var message = String(p.message || '').trim().slice(0, 1000);
  var appVersion = String(p.appVersion || APP_VERSION_).trim().slice(0, 32);
  var rawSubId = String(p.submissionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (!message && !title) {
    throw makeError_('Please enter a short title or message.', 'validation_rule_error', 422);
  }
  return withScriptLock_(function () {
    var cache = null;
    try { cache = CacheService.getScriptCache(); } catch (_cErr) { cache = null; }
    var id = rawSubId
      ? 'fb_' + sha256Hex_(user.gmail + ':' + rawSubId).slice(0, 10)
      : 'fb_' + sha256Hex_(user.gmail + ':' + Date.now() + ':' + Math.random()).slice(0, 10);
    var subCacheKey = rawSubId ? ('fbsub:' + sha256Hex_(user.gmail + ':' + rawSubId).slice(0, 24)) : '';
    var contentHashKey = 'fbdup:' + sha256Hex_(
      user.gmail.toLowerCase() + '|' + type + '|' + title.toLowerCase() + '|' + message.toLowerCase()
    ).slice(0, 24);

    if (cache) {
      if (subCacheKey) {
        var cachedSubId = cache.get(subCacheKey);
        if (cachedSubId) {
          return {
            ok: true,
            success: true,
            deduplicated: true,
            id: cachedSubId,
            status: 'new',
            sheetName: FEEDBACK_SHEET_NAME_,
            message: 'Feedback already received.',
          };
        }
      }
      var cachedDupId = cache.get(contentHashKey);
      if (cachedDupId) {
        return {
          ok: true,
          success: true,
          deduplicated: true,
          id: cachedDupId,
          status: 'new',
          sheetName: FEEDBACK_SHEET_NAME_,
          message: 'Feedback already received.',
        };
      }
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var sheet = ensureHiddenSystemSheet_(ss, FEEDBACK_SHEET_NAME_, FEEDBACK_HEADERS_);
    var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;

    // Fallback dedupe scan against recent rows if CacheService was cold/evicted
    if (lastRow >= 2 && typeof sheet.getRange === 'function') {
      var scanStart = Math.max(2, lastRow - 19);
      var scanCount = lastRow - scanStart + 1;
      var recentRows = [];
      try {
        var rng = sheet.getRange(scanStart, 1, scanCount, FEEDBACK_HEADERS_.length);
        if (rng && typeof rng.getDisplayValues === 'function') recentRows = rng.getDisplayValues() || [];
        else if (rng && typeof rng.getValues === 'function') recentRows = rng.getValues() || [];
      } catch (_rErr) { recentRows = []; }
      var nowMs = Date.now();
      var normGmail = user.gmail.toLowerCase();
      var normTitle = sanitizeSheetFormulaText_(title).toLowerCase();
      var normMsg = sanitizeSheetFormulaText_(message).toLowerCase();
      for (var ri = recentRows.length - 1; ri >= 0; ri--) {
        var rr = recentRows[ri];
        if (!rr || !rr[0]) continue;
        var rowId = String(rr[0]).trim();
        if (rawSubId && rowId === id) {
          if (cache && subCacheKey) try { cache.put(subCacheKey, rowId, 3600); } catch (_p1) {}
          return {
            ok: true,
            success: true,
            deduplicated: true,
            id: rowId,
            status: 'new',
            sheetName: FEEDBACK_SHEET_NAME_,
            message: 'Feedback already received.',
          };
        }
        var rowTsMs = Date.parse(String(rr[1] || ''));
        if (
          !isNaN(rowTsMs) &&
          nowMs - rowTsMs < 60000 &&
          String(rr[2] || '').trim().toLowerCase() === normGmail &&
          String(rr[4] || '').trim().toLowerCase() === type &&
          String(rr[8] || '').trim().toLowerCase() === normTitle &&
          String(rr[5] || '').trim().toLowerCase() === normMsg
        ) {
          if (cache) try { cache.put(contentHashKey, rowId, 60); } catch (_p2) {}
          return {
            ok: true,
            success: true,
            deduplicated: true,
            id: rowId,
            status: 'new',
            sheetName: FEEDBACK_SHEET_NAME_,
            message: 'Feedback already received.',
          };
        }
      }
    }

    var nowIso = new Date().toISOString();
    var nextRow = Math.max(2, lastRow + 1);
    sheet.getRange(nextRow, 1, 1, FEEDBACK_HEADERS_.length).setValues([[
      id,
      nowIso,
      sanitizeSheetFormulaText_(user.gmail),
      sanitizeSheetFormulaText_(user.displayName || ''),
      type,
      sanitizeSheetFormulaText_(message),
      'new',
      sanitizeSheetFormulaText_(appVersion),
      sanitizeSheetFormulaText_(title),
      '',
      nowIso,
    ]]);
    if (cache) {
      try {
        if (subCacheKey) cache.put(subCacheKey, id, 3600);
        cache.put(contentHashKey, id, 60);
      } catch (_pErr) {}
    }
    appendAuditLog_('submitUserFeedback', id, 'ok', 'type=' + type);
    invalidateAdminBundleCache_();
    return { ok: true, success: true, deduplicated: false, id: id, status: 'new', sheetName: FEEDBACK_SHEET_NAME_, message: 'Thank you! Sent to admin inbox.' };
  });
}

function listFeedback() {
  requireAdmin_('listFeedback');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  var sheet = ensureHiddenSystemSheet_(ss, FEEDBACK_SHEET_NAME_, FEEDBACK_HEADERS_);
  // One-time safe migration if any legacy 'Feedback' rows exist
  try {
    var leg = ss.getSheetByName(LEGACY_FEEDBACK_SHEET_NAME_);
    if (leg && leg.getLastRow() >= 2 && sheet.getLastRow() < 2) {
      var legRows = leg.getRange(2, 1, leg.getLastRow() - 1, 10).getDisplayValues();
      var migrated = legRows
        .filter(function (r) { return Boolean(String(r[0] || '').trim()); })
        .map(function (r) {
          return [r[0], r[1], r[2], r[3], r[4], r[6], r[7] || 'new', APP_VERSION_, r[5], r[8] || '', r[9] || r[1]];
        });
      if (migrated.length) {
        sheet.getRange(2, 1, migrated.length, FEEDBACK_HEADERS_.length).setValues(migrated);
      }
    }
  } catch (_migErr) {}
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
  if (lastRow < 2) return { ok: true, success: true, sheetName: FEEDBACK_SHEET_NAME_, items: [], unreadCount: 0 };
  var rows = sheet.getRange(2, 1, lastRow - 1, FEEDBACK_HEADERS_.length).getDisplayValues();
  var unreadCount = 0;
  var items = rows
    .filter(function (r) { return Boolean(String(r[0] || '').trim()); })
    .map(function (r, idx) {
      var st = String(r[6] || 'new').trim().toLowerCase();
      if (st === 'new') unreadCount += 1;
      return {
        rowNumber: 2 + idx,
        id: r[0], timestamp: r[1], gmail: r[2], displayName: r[3],
        type: r[4], message: r[5], status: st || 'new', appVersion: r[7] || APP_VERSION_,
        title: r[8] || '', adminNote: r[9] || '', updatedAt: r[10] || '',
      };
    })
    .reverse();
  return { ok: true, success: true, sheetName: FEEDBACK_SHEET_NAME_, items: items, unreadCount: unreadCount };
}

function updateFeedbackStatus(id, status, adminNote) {
  requireAdmin_('updateFeedbackStatus');
  var targetId = String(id || '').trim();
  var cleanSt = String(status || '').trim().toLowerCase();
  if (cleanSt !== 'new' && cleanSt !== 'seen' && cleanSt !== 'resolved' && cleanSt !== 'done') {
    throw makeError_("Status must be 'new', 'seen', 'resolved', or 'done'.", 'validation_rule_error', 422);
  }
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureHiddenSystemSheet_(ss, FEEDBACK_SHEET_NAME_, FEEDBACK_HEADERS_);
    var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
    if (lastRow < 2) throw makeError_('Feedback item not found.', 'not_found', 404);
    var rows = sheet.getRange(2, 1, lastRow - 1, FEEDBACK_HEADERS_.length).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === targetId) {
        var nowIso = new Date().toISOString();
        sheet.getRange(2 + i, 7).setValue(cleanSt);
        if (adminNote !== undefined) {
          sheet.getRange(2 + i, 10).setValue(sanitizeSheetFormulaText_(String(adminNote || '').slice(0, 300)));
        }
        sheet.getRange(2 + i, 11).setValue(nowIso);
        appendAuditLog_('updateFeedbackStatus', targetId, 'ok', 'status=' + cleanSt);
        invalidateAdminBundleCache_();
        return { ok: true, success: true, id: targetId, status: cleanSt };
      }
    }
    throw makeError_('Feedback item not found.', 'not_found', 404);
  });
}

function deleteFeedback(id) {
  requireAdmin_('deleteFeedback');
  var targetId = String(id || '').trim();
  if (!targetId) throw makeError_('Feedback id is required.', 'validation_rule_error', 422);
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureHiddenSystemSheet_(ss, FEEDBACK_SHEET_NAME_, FEEDBACK_HEADERS_);
    var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
    if (lastRow < 2) throw makeError_('Feedback item not found.', 'not_found', 404);
    var rows = sheet.getRange(2, 1, lastRow - 1, FEEDBACK_HEADERS_.length).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === targetId) {
        var rowNum = 2 + i;
        if (typeof sheet.deleteRow === 'function') {
          sheet.deleteRow(rowNum);
        } else {
          sheet.getRange(rowNum, 1, 1, FEEDBACK_HEADERS_.length).clearContent();
        }
        appendAuditLog_('deleteFeedback', targetId, 'ok', 'deleted row ' + rowNum);
        invalidateAdminBundleCache_();
        return { ok: true, success: true, deletedId: targetId };
      }
    }
    throw makeError_('Feedback item not found.', 'not_found', 404);
  });
}

function deduplicateAdminEntries() {
  requireAdmin_('deduplicateAdminEntries');
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var reg = readAppUsersRows_(ss, true);
    var adminInfo = getAdminResolutionInfo_(ss);
    var adminRows = [];
    for (var i = 0; i < reg.rows.length; i++) {
      var r = reg.rows[i];
      var match = r.role === 'admin' || adminInfo.emails.some(function (em) { return constantTimeEqualStr_(normalizeEmail_(r.gmail), em); });
      if (match) adminRows.push(r);
    }
    if (!adminRows.length) {
      return { ok: true, success: true, removedCount: 0, message: 'No admin rows found to deduplicate.' };
    }
    // Keep the original row (prefer one already pointing to 'Anime Watchlist', else earliest rowNumber)
    var keeper = adminRows.find(function (r) { return r.sheetName === APP_CONFIG.SHEET_NAME; }) || adminRows[0];
    var bestSessionHash = keeper.sessionHash || '';
    var bestSessionExp = keeper.sessionExpiresAt || '';
    var dupRows = adminRows.filter(function (r) { return r.rowNumber !== keeper.rowNumber; });
    for (var d = 0; d < dupRows.length; d++) {
      if (!bestSessionHash && dupRows[d].sessionHash) {
        bestSessionHash = dupRows[d].sessionHash;
        bestSessionExp = dupRows[d].sessionExpiresAt;
      }
    }
    writeAppUserRow_(reg.sheet, keeper.rowNumber, Object.assign({}, keeper, {
      gmail: normalizeEmail_(keeper.gmail),
      role: 'admin',
      status: 'Active',
      sheetName: APP_CONFIG.SHEET_NAME,
      proxyAllowed: true,
      sessionHash: bestSessionHash,
      sessionExpiresAt: bestSessionExp,
      lastActiveAt: new Date().toISOString(),
    }));
    // Delete duplicate admin rows bottom-up so row indexes stay accurate
    dupRows.sort(function (a, b) { return b.rowNumber - a.rowNumber; });
    for (var j = 0; j < dupRows.length; j++) {
      if (typeof reg.sheet.deleteRow === 'function') {
        reg.sheet.deleteRow(dupRows[j].rowNumber);
      } else {
        reg.sheet.getRange(dupRows[j].rowNumber, 1, 1, APP_USERS_HEADERS_.length).clearContent();
      }
    }
    appendAuditLog_('deduplicateAdminEntries', 'App Users', 'ok', 'removed=' + dupRows.length);
    return {
      ok: true,
      success: true,
      removedCount: dupRows.length,
      keptRow: keeper.rowNumber,
      sheetName: APP_CONFIG.SHEET_NAME,
      message: dupRows.length ? 'Removed ' + dupRows.length + ' duplicate admin row(s); kept original Anime Watchlist entry.' : 'Only 1 clean admin entry exists.',
    };
  });
}

function cleanupDuplicateAdminTabs(mode, confirmed) {
  requireAdmin_('cleanupDuplicateAdminTabs');
  if (!parseBoolFlag_(confirmed, false)) {
    throw makeError_('Explicit confirmation required to clean up duplicate admin tabs.', 'validation_rule_error', 422);
  }
  var cleanMode = String(mode || 'delete').trim().toLowerCase() === 'archive' ? 'archive' : 'delete';
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var reg = readAppUsersRows_(ss, true);
    var adminInfo = getAdminResolutionInfo_(ss);
    var candidates = findDuplicateAdminWatchlistTabs_(ss, adminInfo.emails, reg.rows);
    // Strict safety guard: NEVER touch master sheets, system tabs, or non-admin Watchlist_* tabs
    var protectedNames = {};
    [APP_CONFIG.SHEET_NAME, APP_CONFIG.MOVIES_SHEET_NAME || 'Movies Watchlist', 'App Users', FEEDBACK_SHEET_NAME_, AUDIT_LOG_SHEET_NAME_, ERROR_LOG_SHEET_NAME_, APP_SETTINGS_SHEET_NAME_, 'Custom Lists', 'Metadata IDs'].forEach(function (n) {
      if (n) protectedNames[String(n).toLowerCase()] = true;
    });
    var cleaned = [];
    var stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    for (var i = 0; i < candidates.length; i++) {
      var tabName = candidates[i];
      if (!/^Watchlist_/i.test(tabName) || protectedNames[tabName.toLowerCase()]) continue;
      // Extra guard: verify no non-admin active user owns this tab
      var ownedByNonAdmin = reg.rows.some(function (r) { return r.role !== 'admin' && r.sheetName === tabName; });
      if (ownedByNonAdmin) continue;
      var sheet = ss.getSheetByName(tabName);
      if (!sheet) continue;
      if (cleanMode === 'archive' && typeof sheet.setName === 'function') {
        var archName = 'Archive_' + safeSheetNameSegment_(tabName.replace(/^Watchlist_/i, ''), 20) + '_' + stamp;
        sheet.setName(archName);
        try { if (typeof sheet.hideSheet === 'function') sheet.hideSheet(); } catch (_hErr) {}
        cleaned.push({ tab: tabName, action: 'archived', archivedAs: archName });
      } else if (typeof ss.deleteSheet === 'function') {
        ss.deleteSheet(sheet);
        cleaned.push({ tab: tabName, action: 'deleted' });
      }
    }
    var remaining = findDuplicateAdminWatchlistTabs_(ss, adminInfo.emails, reg.rows);
    appendAuditLog_('cleanupDuplicateAdminTabs', 'tabs', 'ok', 'mode=' + cleanMode + ' count=' + cleaned.length);
    return {
      ok: true,
      success: true,
      mode: cleanMode,
      cleaned: cleaned,
      cleanedCount: cleaned.length,
      remainingDuplicateTabs: remaining,
      message: cleaned.length ? ('Cleaned ' + cleaned.length + ' duplicate admin tab(s) via ' + cleanMode + '.') : 'No duplicate admin tabs found.',
    };
  });
}

function readTailSheetRows_(ss, sheetName, headers, limit) {
  var sheet = ensureHiddenSystemSheet_(ss, sheetName, headers);
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
  if (lastRow < 2) return [];
  var maxRows = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
  var total = lastRow - 1;
  var startRow = Math.max(2, lastRow - maxRows + 1);
  var count = Math.min(total, maxRows);
  var values = sheet.getRange(startRow, 1, count, headers.length).getDisplayValues();
  return values.reverse().map(function (r) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) obj[headers[c]] = r[c] || '';
    return obj;
  });
}

function getAuditLog(limit) {
  requireAdmin_('getAuditLog');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  return { ok: true, success: true, entries: readTailSheetRows_(ss, AUDIT_LOG_SHEET_NAME_, AUDIT_LOG_HEADERS_, limit || 100) };
}

function getErrorLog(limit) {
  requireAdmin_('getErrorLog');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  return { ok: true, success: true, entries: readTailSheetRows_(ss, ERROR_LOG_SHEET_NAME_, ERROR_LOG_HEADERS_, limit || 100) };
}

var ADMIN_BUNDLE_CACHE_KEY_ = 'omniverse:admin:bundle:v1';
var ADMIN_BUNDLE_CACHE_TTL_SEC_ = 120;

function invalidateAdminBundleCache_() {
  try {
    if (typeof CacheService !== 'undefined') {
      CacheService.getScriptCache().remove(ADMIN_BUNDLE_CACHE_KEY_);
    }
  } catch (_e) {}
}

function getAdminDashboardBundle(forceRefresh) {
  requireAdmin_('getAdminDashboardBundle');
  var cache = null;
  try {
    if (typeof CacheService !== 'undefined') cache = CacheService.getScriptCache();
  } catch (_cErr) { cache = null; }
  if (!forceRefresh && cache) {
    try {
      var raw = cache.get(ADMIN_BUNDLE_CACHE_KEY_);
      if (raw) {
        var hit = JSON.parse(raw);
        if (hit && typeof hit === 'object') {
          hit.cached = true;
          if (hit.users && Array.isArray(hit.users.users)) {
            hit.users.users = enrichUsersWithPresence_(hit.users.users);
          }
          if (hit.liveActivity && Array.isArray(hit.liveActivity.activity)) {
            hit.liveActivity.activity = enrichUsersWithPresence_(hit.liveActivity.activity);
          }
          return hit;
        }
      }
    } catch (_rErr) {}
  }
  var usersRes = null;
  var feedbackRes = null;
  var activityRes = null;
  var releaseRes = null;
  try { usersRes = listAppUsers(); } catch (_uErr) { usersRes = { users: [], totalCount: 0, activeCount: 0, blockedCount: 0 }; }
  try { feedbackRes = listFeedback(); } catch (_fErr) { feedbackRes = { items: [], unreadCount: 0 }; }
  try { activityRes = getAdminActivityFeed(); } catch (_aErr) { activityRes = { activity: [] }; }
  try { releaseRes = getAndroidReleaseState(); } catch (_relErr) { releaseRes = { ok: false, isAdmin: true }; }
  var bundle = {
    ok: true,
    success: true,
    cached: false,
    fetchedAt: new Date().toISOString(),
    users: usersRes,
    feedback: feedbackRes,
    liveActivity: activityRes,
    releaseConfig: releaseRes,
  };
  if (cache) {
    try {
      var serialized = JSON.stringify(bundle);
      if (serialized.length < 95000) cache.put(ADMIN_BUNDLE_CACHE_KEY_, serialized, ADMIN_BUNDLE_CACHE_TTL_SEC_);
    } catch (_pErr) {}
  }
  return bundle;
}

function getAdminDashboardStats() {
  requireAdmin_('getAdminDashboardStats');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  var reg = readAppUsersRows_(ss, true);
  var now = Date.now();
  var dayMs = 86400000;
  var activeToday = 0;
  var active7d = 0;
  var newSignups7d = 0;
  var pendingCount = 0;
  var suspendedCount = 0;
  var totalEpisodes = 0;
  var animeFreq = {};
  for (var i = 0; i < reg.rows.length; i++) {
    var u = reg.rows[i];
    if (u.status === 'Pending') pendingCount += 1;
    else if (u.status === 'Blocked' || u.status === 'Suspended') suspendedCount += 1;
    var la = Date.parse(u.lastActiveAt || '') || 0;
    if (la && now - la <= dayMs) activeToday += 1;
    if (la && now - la <= 7 * dayMs) active7d += 1;
    var cr = Date.parse(u.createdAt || '') || 0;
    if (cr && now - cr <= 7 * dayMs) newSignups7d += 1;
    if (u.currentAnime) animeFreq[u.currentAnime] = (animeFreq[u.currentAnime] || 0) + 1;
    try {
      var tn = u.role === 'admin' ? APP_CONFIG.SHEET_NAME : u.sheetName;
      var sh = tn ? ss.getSheetByName(tn) : null;
      if (sh) {
        var epSum = Number(String(sh.getRange('D5').getDisplayValue() || '0').replace(/,/g, '')) || 0;
        totalEpisodes += epSum;
      }
    } catch (_epErr) {}
  }
  var topAnime = Object.keys(animeFreq)
    .map(function (t) { return { name: t, watchers: animeFreq[t] }; })
    .sort(function (a, b) { return b.watchers - a.watchers; })
    .slice(0, 5);
  var errCount = 0;
  var fbNewCount = 0;
  try {
    var eSh = ss.getSheetByName(ERROR_LOG_SHEET_NAME_);
    if (eSh) errCount = Math.max(0, (eSh.getLastRow() || 1) - 1);
    var fSh = ss.getSheetByName(FEEDBACK_SHEET_NAME_);
    if (fSh && fSh.getLastRow() >= 2) {
      var fVals = fSh.getRange(2, 7, fSh.getLastRow() - 1, 1).getDisplayValues();
      for (var fi = 0; fi < fVals.length; fi++) {
        if (String(fVals[fi][0] || '').trim().toLowerCase() === 'new') fbNewCount += 1;
      }
    }
  } catch (_cntErr) {}
  return {
    ok: true,
    success: true,
    stats: {
      totalUsers: reg.rows.length,
      activeToday: activeToday,
      active7d: active7d,
      newSignups7d: newSignups7d,
      pendingCount: pendingCount,
      suspendedCount: suspendedCount,
      totalEpisodes: totalEpisodes,
      topAnime: topAnime,
      errorCount: errCount,
      newFeedbackCount: fbNewCount,
      settings: getPublicGlobalSettings_(ss),
    },
  };
}

function exportUserWatchlistJson(gmail) {
  requireAdmin_('exportUserWatchlistJson');
  var targetEmail = normalizeEmail_(gmail);
  var peek = peekUserWatchlist(targetEmail);
  appendAuditLog_('exportUserWatchlist', targetEmail, 'ok', 'records=' + ((peek.records || []).length));
  return {
    ok: true,
    success: true,
    exportedAt: new Date().toISOString(),
    user: peek.user,
    sheetName: peek.sheetName,
    records: peek.records || [],
  };
}

function resetUserWatchlist(gmail, confirmed) {
  requireAdmin_('resetUserWatchlist');
  if (!parseBoolFlag_(confirmed, false)) {
    throw makeError_('Explicit confirmation required to reset user watchlist.', 'validation_rule_error', 422);
  }
  var targetEmail = normalizeEmail_(gmail);
  if (isAdminEmail_(targetEmail)) {
    throw makeError_('Master admin watchlist cannot be reset via user reset tool.', 'validation_rule_error', 422);
  }
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var found = findAppUserByGmail_(ss, targetEmail, false);
    if (!found.row) throw makeError_('User not found.', 'not_found', 404);
    if (found.row.role === 'admin' || found.row.sheetName === APP_CONFIG.SHEET_NAME) {
      throw makeError_('Master admin watchlist cannot be reset.', 'validation_rule_error', 422);
    }
    var sheet = found.row.sheetName ? ss.getSheetByName(found.row.sheetName) : null;
    if (!sheet) throw makeError_('User watchlist tab not found.', 'not_found', 404);
    var numRows = APP_CONFIG.MAX_RECORD_ROW - APP_CONFIG.MIN_RECORD_ROW + 1;
    // Clear ONLY writable columns (A, C:E, H:P); strictly preserve protected B/F/G formulas
    sheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 1, numRows, 1).clearContent();
    sheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 3, numRows, 3).clearContent();
    sheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 8, numRows, 9).clearContent();
    appendAuditLog_('resetUserWatchlist', targetEmail, 'ok', 'tab=' + found.row.sheetName);
    return { ok: true, success: true, message: 'Reset writable rows on ' + found.row.sheetName + ' (formulas preserved).' };
  });
}

function archiveUserWatchlistTab(gmail, confirmed) {
  requireAdmin_('archiveUserWatchlistTab');
  if (!parseBoolFlag_(confirmed, false)) {
    throw makeError_('Explicit confirmation required to archive user tab.', 'validation_rule_error', 422);
  }
  var targetEmail = normalizeEmail_(gmail);
  if (isAdminEmail_(targetEmail)) {
    throw makeError_('Master admin watchlist cannot be archived.', 'validation_rule_error', 422);
  }
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var found = findAppUserByGmail_(ss, targetEmail, false);
    if (!found.row) throw makeError_('User not found.', 'not_found', 404);
    if (found.row.role === 'admin' || found.row.sheetName === APP_CONFIG.SHEET_NAME) {
      throw makeError_('Master admin watchlist cannot be archived.', 'validation_rule_error', 422);
    }
    var oldName = found.row.sheetName;
    var sheet = oldName ? ss.getSheetByName(oldName) : null;
    var stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    var archivedName = 'Archive_' + safeSheetNameSegment_(oldName.replace(/^Watchlist_/i, ''), 20) + '_' + stamp;
    if (sheet && typeof sheet.setName === 'function') {
      sheet.setName(archivedName);
      try { if (typeof sheet.hideSheet === 'function') sheet.hideSheet(); } catch (_hErr) {}
    }
    writeAppUserRow_(found.sheet, found.row.rowNumber, Object.assign({}, found.row, {
      status: 'Blocked',
      sheetName: archivedName,
      sessionHash: '',
      sessionExpiresAt: '',
      lastActiveAt: new Date().toISOString(),
    }));
    appendAuditLog_('archiveUserWatchlistTab', targetEmail, 'ok', oldName + ' -> ' + archivedName);
    return { ok: true, success: true, archivedName: archivedName, message: 'Archived ' + oldName + ' to ' + archivedName + ' (data preserved).' };
  });
}

function exportMyWatchlist() {
  var user = requireUser_('exportMyWatchlist');
  var boot = handleBootstrap_({ bypassCache: true });
  appendAuditLog_('exportMyWatchlist', user.sheetName, 'ok', 'records=' + ((boot.records || []).length));
  return {
    ok: true,
    success: true,
    exportedAt: new Date().toISOString(),
    sheetName: user.role === 'admin' ? APP_CONFIG.SHEET_NAME : user.sheetName,
    records: boot.records || [],
    kpis: boot.kpis || {},
  };
}

function requestDeleteMyData(confirmed) {
  var user = requireUser_('requestDeleteMyData');
  if (!parseBoolFlag_(confirmed, false)) {
    throw makeError_('Please confirm data deletion request.', 'validation_rule_error', 422);
  }
  if (user.role === 'admin') {
    throw makeError_('Admin master watchlist cannot be deleted from self-service.', 'validation_rule_error', 422);
  }
  var fb = submitUserFeedback({
    type: 'feedback',
    title: 'Data Deletion Request',
    message: 'User requested account/tab deletion (tab: ' + user.sheetName + '). Soft-hold active for admin review & undo window.',
  });
  appendAuditLog_('requestDeleteMyData', user.gmail, 'ok', 'ticket=' + fb.id);
  return {
    ok: true,
    success: true,
    ticketId: fb.id,
    message: 'Your deletion request was submitted for admin review. Nothing is deleted immediately (undo window active).',
  };
}

var WATCH_ACTIVITY_LOG_SHEET_NAME_ = 'Watch Activity Log';
var WATCH_ACTIVITY_LOG_HEADERS_ = ['timestamp', 'gmail', 'displayName', 'mediaType', 'title', 'unitsWatched', 'durationMinutes', 'source'];
var IST_OFFSET_MS_ = 5.5 * 3600 * 1000;
var MONTH_NAMES_FULL_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var MONTH_NAMES_SHORT_ = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var DAY_NAMES_SHORT_ = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function resolveEpisodeDurationMinutes_(payload) {
  var p = payload && typeof payload === 'object' ? payload : {};
  var candidates = [p.durationMinutes, p.duration_minutes, p.episodeLengthMinutes, p.episode_length_minutes, p.episodeLength, p.episode_length];
  for (var i = 0; i < candidates.length; i++) {
    var n = Number(candidates[i]);
    if (isFinite(n) && n >= 1 && n <= 240) return Math.round(n);
  }
  return 24;
}

function resolveMovieDurationMinutes_(payload) {
  var p = payload && typeof payload === 'object' ? payload : {};
  var candidates = [p.durationMinutes, p.duration_minutes, p.movieRuntimeMinutes, p.movie_runtime_minutes, p.runtime, p.runtimeMinutes];
  for (var i = 0; i < candidates.length; i++) {
    var n = Number(candidates[i]);
    if (isFinite(n) && n >= 1 && n <= 480) return Math.round(n);
  }
  return 110;
}

/**
 * Appends a timestamped watch event to the hidden 'Watch Activity Log' tab.
 * Designed to run safely under an existing LockService lock; never writes to protected B/F/G cols.
 */
function appendWatchActivity_(entry) {
  try {
    if (!entry || typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.getActiveSpreadsheet !== 'function') return false;
    var units = parseInt(entry.unitsWatched, 10) || 0;
    if (units <= 0) return false;
    var source = String(entry.source || 'tracker_update').trim();
    var mediaType = String(entry.mediaType || 'anime').trim().toLowerCase() === 'movie' ? 'movie' : 'anime';
    var isLive = Boolean(entry.liveWatch) || source === 'player';
    // Backlog / bulk import guard: skip huge single manual edits (>24 episodes) unless live player watch
    if (mediaType === 'anime' && !isLive && units > 24) return false;
    var durMins = Number(entry.durationMinutes);
    if (!isFinite(durMins) || durMins <= 0) {
      durMins = mediaType === 'movie' ? units * 110 : units * 24;
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return false;
    var sheet = ensureHiddenSystemSheet_(ss, WATCH_ACTIVITY_LOG_SHEET_NAME_, WATCH_ACTIVITY_LOG_HEADERS_);
    if (!sheet) return false;
    var actorEmail = normalizeEmail_(entry.gmail || (AUTH_CONTEXT_ && AUTH_CONTEXT_.gmail) || getAdminEmail_() || 'admin');
    var actorName = String(entry.displayName || (AUTH_CONTEXT_ && AUTH_CONTEXT_.displayName) || actorEmail.split('@')[0] || 'Viewer').trim();
    var nextRow = Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
    sheet.getRange(nextRow, 1, 1, WATCH_ACTIVITY_LOG_HEADERS_.length).setValues([[
      entry.timestamp || new Date().toISOString(),
      sanitizeSheetFormulaText_(actorEmail.slice(0, 120)),
      sanitizeSheetFormulaText_(actorName.slice(0, 48)),
      mediaType,
      sanitizeSheetFormulaText_(String(entry.title || '').slice(0, 140)),
      units,
      Math.round(durMins),
      sanitizeSheetFormulaText_(source.slice(0, 32)),
    ]]);
    return true;
  } catch (_err) {
    return false;
  }
}

function getIstPeriodBounds_(period, nowMs) {
  var cleanPeriod = String(period || 'weekly').trim().toLowerCase() === 'monthly' ? 'monthly' : 'weekly';
  var refMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
  var ist = new Date(refMs + IST_OFFSET_MS_);
  var y = ist.getUTCFullYear();
  var m = ist.getUTCMonth();
  var d = ist.getUTCDate();
  if (cleanPeriod === 'monthly') {
    var startIstMs = Date.UTC(y, m, 1, 0, 0, 0, 0);
    return {
      period: 'monthly',
      startMs: startIstMs - IST_OFFSET_MS_,
      endMs: refMs,
      rangeLabel: MONTH_NAMES_FULL_[m] + ' ' + y,
    };
  }
  // Monday 00:00:00 IST (getUTCDay: 0=Sun..6=Sat -> Mon offset = (dow + 6) % 7)
  var dow = ist.getUTCDay();
  var daysSinceMonday = (dow + 6) % 7;
  var monIst = new Date(Date.UTC(y, m, d - daysSinceMonday, 0, 0, 0, 0));
  var sunIst = new Date(Date.UTC(y, m, d - daysSinceMonday + 6, 23, 59, 59, 999));
  var rangeLabel =
    DAY_NAMES_SHORT_[monIst.getUTCDay()] + ' ' + MONTH_NAMES_SHORT_[monIst.getUTCMonth()] + ' ' + monIst.getUTCDate() +
    ' – ' +
    DAY_NAMES_SHORT_[sunIst.getUTCDay()] + ' ' + MONTH_NAMES_SHORT_[sunIst.getUTCMonth()] + ' ' + sunIst.getUTCDate();
  return {
    period: 'weekly',
    startMs: monIst.getTime() - IST_OFFSET_MS_,
    endMs: refMs,
    rangeLabel: rangeLabel,
  };
}

/**
 * Privacy-safe weekly/monthly leaderboard aggregated in IST (Asia/Kolkata).
 * Excludes Blocked/Suspended/Pending users and NEVER returns gmail, sheetName, or titles.
 */
function readUserWatchlistSummary_(ss, sheetName, fallbackMinutesFromLog) {
  var out = {
    episodesWatched: 0,
    hoursWatched: 0,
    completedCount: 0,
    avgRating: 0,
  };
  if (!ss || !sheetName) return out;
  var sh = null;
  try { sh = ss.getSheetByName(String(sheetName)); } catch (_e) { return out; }
  if (!sh || typeof sh.getLastRow !== 'function') return out;
  var lastRow = sh.getLastRow();
  var kpiEp = 0;
  var kpiHrs = 0;
  try {
    var kpiVals = sh.getRange(5, 4, 1, 3).getValues()[0]; // D5:F5 (D5=ep, F5=hours)
    if (kpiVals) {
      var d5 = Number(kpiVals[0]);
      var f5 = Number(kpiVals[2]);
      if (isFinite(d5) && d5 > 0) kpiEp = Math.round(d5);
      if (isFinite(f5) && f5 > 0) kpiHrs = Number(f5.toFixed(1));
    }
  } catch (_kErr) {}

  var rowEpSum = 0;
  var completed = 0;
  var ratingSum = 0;
  var ratingCnt = 0;
  if (lastRow >= APP_CONFIG.MIN_RECORD_ROW) {
    var rowCount = Math.min(lastRow - APP_CONFIG.MIN_RECORD_ROW + 1, 500);
    try {
      var vals = sh.getRange(APP_CONFIG.MIN_RECORD_ROW, 1, rowCount, 6).getDisplayValues();
      for (var r = 0; r < vals.length; r++) {
        var title = String(vals[r][0] || '').trim();
        if (!title) continue;
        var status = String(vals[r][2] || '').trim(); // Col C
        var epVal = Number(vals[r][3]); // Col D
        var ratingVal = Number(vals[r][4]); // Col E
        if (isFinite(epVal) && epVal > 0) rowEpSum += Math.round(epVal);
        if (status.toLowerCase() === 'completed') completed += 1;
        if (isFinite(ratingVal) && ratingVal > 0 && ratingVal <= 10) {
          ratingSum += ratingVal;
          ratingCnt += 1;
        }
      }
    } catch (_rErr) {}
  }

  var finalEp = Math.max(rowEpSum, kpiEp);
  var calcHrs = Number(((finalEp * 24) / 60).toFixed(1));
  var logHrs = Number(((Number(fallbackMinutesFromLog) || 0) / 60).toFixed(1));
  var finalHrs = kpiHrs > 0 ? kpiHrs : Math.max(calcHrs, logHrs);
  out.episodesWatched = finalEp;
  out.hoursWatched = Number(finalHrs.toFixed(1));
  out.completedCount = completed;
  out.avgRating = ratingCnt > 0 ? Number((ratingSum / ratingCnt).toFixed(2)) : 0;
  return out;
}

var VERIFIED_SUMMARY_TAB_ = 'VerifiedWatchSummary';
var VERIFIED_SUMMARY_HEADERS_ = ['email', 'verifiedEpisodes', 'verifiedSeconds', 'backlogEpisodes', 'updatedAt'];

function readVerifiedSummaryMap_(ss) {
  var map = {};
  if (!ss) return map;
  var sh = ss.getSheetByName(VERIFIED_SUMMARY_TAB_);
  if (!sh) return map;
  var lastRow = typeof sh.getLastRow === 'function' ? sh.getLastRow() : 1;
  if (lastRow < 2) return map;
  var vals = sh.getRange(2, 1, lastRow - 1, VERIFIED_SUMMARY_HEADERS_.length).getDisplayValues();
  for (var i = 0; i < vals.length; i++) {
    var em = normalizeEmail_(vals[i][0]);
    if (!em) continue;
    map[em] = {
      rowNumber: 2 + i,
      email: em,
      verifiedEpisodes: Math.max(0, Number(vals[i][1]) || 0),
      verifiedSeconds: Math.max(0, Number(vals[i][2]) || 0),
      backlogEpisodes: Math.max(0, Number(vals[i][3]) || 0),
      updatedAt: String(vals[i][4] || ''),
    };
  }
  return map;
}

function syncVerifiedWatchSummary(summary) {
  var me = requireUser_('syncVerifiedWatchSummary');
  var email = normalizeEmail_(me.gmail);
  if (!email) throw makeError_('Authenticated user email required.', 'auth_error', 401);
  var src = (summary && typeof summary === 'object') ? summary : {};
  var inEp = Math.max(0, Math.floor(Number(src.verifiedEpisodes) || 0));
  var inSec = Math.max(0, Math.floor(Number(src.verifiedSeconds) || 0));
  var inBacklog = Math.max(0, Math.floor(Number(src.backlogEpisodes) || 0));
  var nowIso = new Date().toISOString();

  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var sh = ss.getSheetByName(VERIFIED_SUMMARY_TAB_);
    if (!sh) {
      sh = ss.insertSheet(VERIFIED_SUMMARY_TAB_);
      sh.getRange(1, 1, 1, VERIFIED_SUMMARY_HEADERS_.length).setValues([VERIFIED_SUMMARY_HEADERS_]);
      try { sh.getRange(1, 1, 1, VERIFIED_SUMMARY_HEADERS_.length).setFontWeight('bold'); } catch (_f) {}
      try { if (typeof sh.setFrozenRows === 'function') sh.setFrozenRows(1); } catch (_z) {}
    }
    var map = readVerifiedSummaryMap_(ss);
    var prev = map[email];
    // Monotonic merge so stale offline snapshots never overwrite newer verified totals
    var nextEp = prev ? Math.max(prev.verifiedEpisodes, inEp) : inEp;
    var nextSec = prev ? Math.max(prev.verifiedSeconds, inSec) : inSec;
    var nextBacklog = Math.max(0, inBacklog);
    var rowVals = [[email, nextEp, nextSec, nextBacklog, nowIso]];
    if (prev && prev.rowNumber >= 2) sh.getRange(prev.rowNumber, 1, 1, 5).setValues(rowVals);
    else sh.getRange((sh.getLastRow ? sh.getLastRow() : 1) + 1, 1, 1, 5).setValues(rowVals);
    return {
      ok: true,
      success: true,
      summary: {
        email: email,
        verifiedEpisodes: nextEp,
        verifiedSeconds: nextSec,
        backlogEpisodes: nextBacklog,
        updatedAt: nowIso,
      },
    };
  });
}

function getLeaderboard(period, sortBy, mode) {
  var me = requireUser_('getLeaderboard');
  var cleanMode = String(mode || 'verified').trim().toLowerCase() === 'catalog' ? 'catalog' : 'verified';
  var cleanPeriod = String(period || 'all').trim().toLowerCase();
  var isAllTime = (cleanPeriod === 'all' || cleanPeriod === 'alltime' || cleanPeriod === 'all_time' || cleanPeriod === 'overall');
  var cleanSort = String(sortBy || 'hours').trim().toLowerCase() === 'units' || String(sortBy || '').trim().toLowerCase() === 'episodes'
    ? 'units'
    : 'hours';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);

  var reg = readAppUsersRows_(ss, false);
  var activeByEmail = {};
  var sheetByEmail = {};
  var blockedEmails = {};
  for (var i = 0; i < reg.rows.length; i++) {
    var u = reg.rows[i];
    var em = normalizeEmail_(u.gmail);
    if (!em) continue;
    var st = String(u.status || 'Active').trim().toLowerCase();
    if (st === 'blocked' || st === 'suspended' || st === 'pending') {
      blockedEmails[em] = true;
    } else {
      activeByEmail[em] = u.displayName || em.split('@')[0];
      if (u.sheetName) sheetByEmail[em] = String(u.sheetName);
    }
  }

  var myEmail = normalizeEmail_(me.gmail);
  if (myEmail && !activeByEmail[myEmail]) {
    activeByEmail[myEmail] = me.displayName || 'Viewer';
    if (me.sheetName) sheetByEmail[myEmail] = String(me.sheetName);
  }
  var adminEmail = normalizeEmail_(getAdminEmail_ ? getAdminEmail_() : '');
  if (adminEmail && !sheetByEmail[adminEmail] && !blockedEmails[adminEmail]) {
    if (!activeByEmail[adminEmail]) activeByEmail[adminEmail] = 'Admin';
    sheetByEmail[adminEmail] = APP_CONFIG.SHEET_NAME;
  }

  if (isAllTime) {
    // Sum any Watch Activity Log minutes per user as telemetry floor
    var logMinsByEmail = {};
    var logUnitsByEmail = {};
    var allLogSheet = ensureHiddenSystemSheet_(ss, WATCH_ACTIVITY_LOG_SHEET_NAME_, WATCH_ACTIVITY_LOG_HEADERS_);
    var allLogLast = allLogSheet && typeof allLogSheet.getLastRow === 'function' ? allLogSheet.getLastRow() : 1;
    if (allLogSheet && allLogLast >= 2) {
      var allRows = allLogSheet.getRange(2, 1, allLogLast - 1, WATCH_ACTIVITY_LOG_HEADERS_.length).getDisplayValues();
      for (var ar = 0; ar < allRows.length; ar++) {
        var aem = normalizeEmail_(allRows[ar][1]);
        if (!aem || blockedEmails[aem]) continue;
        logUnitsByEmail[aem] = (logUnitsByEmail[aem] || 0) + (Number(allRows[ar][5]) || 0);
        logMinsByEmail[aem] = (logMinsByEmail[aem] || 0) + (Number(allRows[ar][6]) || 0);
      }
    }

    var allEmails = Object.keys(activeByEmail);
    var verifiedMap = typeof readVerifiedSummaryMap_ === 'function' ? readVerifiedSummaryMap_(ss) : {};
    var allList = [];
    for (var ui = 0; ui < allEmails.length; ui++) {
      var userEm = allEmails[ui];
      if (blockedEmails[userEm]) continue;
      var shName = sheetByEmail[userEm] || (isAdminEmail_(userEm) ? APP_CONFIG.SHEET_NAME : '');
      var summary = readUserWatchlistSummary_(ss, shName, logMinsByEmail[userEm] || 0);
      var catEp = Math.max(summary.episodesWatched, logUnitsByEmail[userEm] || 0);
      var catHrs = summary.hoursWatched;
      if (catHrs <= 0 && catEp > 0) catHrs = Number(((catEp * 24) / 60).toFixed(1));
      var vs = verifiedMap[userEm] || { verifiedEpisodes: 0, verifiedSeconds: 0, backlogEpisodes: catEp };
      var vEp = vs.verifiedEpisodes;
      var vHrs = Number((vs.verifiedSeconds / 3600).toFixed(1));
      var rankEp = cleanMode === 'verified' ? vEp : catEp;
      var rankHrs = cleanMode === 'verified' ? vHrs : catHrs;
      allList.push({
        _email: userEm,
        displayName: activeByEmail[userEm] || 'Viewer',
        unitsWatched: rankEp,
        episodesWatched: rankEp,
        hoursWatched: rankHrs,
        verifiedEpisodes: vEp,
        verifiedHours: vHrs,
        backlogEpisodes: Math.max(0, vs.backlogEpisodes || Math.max(0, catEp - vEp)),
        catalogEpisodes: catEp,
        catalogHours: catHrs,
        animeEpisodes: rankEp,
        moviesCount: 0,
        completedCount: summary.completedCount,
        avgRating: summary.avgRating,
        isMe: Boolean(myEmail && constantTimeEqualStr_(userEm, myEmail)),
      });
    }

    allList.sort(function (a, b) {
      if (cleanSort === 'units') {
        if (b.episodesWatched !== a.episodesWatched) return b.episodesWatched - a.episodesWatched;
        if (b.hoursWatched !== a.hoursWatched) return b.hoursWatched - a.hoursWatched;
        return b.completedCount - a.completedCount;
      }
      if (b.hoursWatched !== a.hoursWatched) return b.hoursWatched - a.hoursWatched;
      if (b.episodesWatched !== a.episodesWatched) return b.episodesWatched - a.episodesWatched;
      return b.completedCount - a.completedCount;
    });

    var allSanitized = [];
    var allMyRank = null;
    for (var ai = 0; ai < allList.length; ai++) {
      var item = {
        rank: ai + 1,
        displayName: allList[ai].displayName,
        unitsWatched: allList[ai].unitsWatched,
        episodesWatched: allList[ai].episodesWatched,
        hoursWatched: allList[ai].hoursWatched,
        verifiedEpisodes: allList[ai].verifiedEpisodes,
        verifiedHours: allList[ai].verifiedHours,
        backlogEpisodes: allList[ai].backlogEpisodes,
        catalogEpisodes: allList[ai].catalogEpisodes,
        catalogHours: allList[ai].catalogHours,
        animeEpisodes: allList[ai].animeEpisodes,
        moviesCount: allList[ai].moviesCount,
        completedCount: allList[ai].completedCount,
        avgRating: allList[ai].avgRating,
        isMe: allList[ai].isMe,
      };
      if (item.isMe) allMyRank = item;
      allSanitized.push(item);
    }
    if (!allMyRank) {
      allMyRank = {
        rank: allSanitized.length + 1,
        displayName: me.displayName || 'You',
        unitsWatched: 0,
        episodesWatched: 0,
        hoursWatched: 0,
        animeEpisodes: 0,
        moviesCount: 0,
        completedCount: 0,
        avgRating: 0,
        isMe: true,
      };
    }
    return {
      ok: true,
      success: true,
      period: 'all',
      mode: cleanMode,
      sortBy: cleanSort,
      rangeLabel: cleanMode === 'verified' ? 'All Time (Verified Playback)' : 'All Time (Catalog / Backlog)',
      timezone: 'Asia/Kolkata',
      entries: allSanitized,
      totalParticipants: allSanitized.length,
      myRank: allMyRank,
    };
  }

  var bounds = getIstPeriodBounds_(period);
  var buckets = {};
  var logSheet = ensureHiddenSystemSheet_(ss, WATCH_ACTIVITY_LOG_SHEET_NAME_, WATCH_ACTIVITY_LOG_HEADERS_);
  var lastRow = logSheet && typeof logSheet.getLastRow === 'function' ? logSheet.getLastRow() : 1;
  if (logSheet && lastRow >= 2) {
    var rows = logSheet.getRange(2, 1, lastRow - 1, WATCH_ACTIVITY_LOG_HEADERS_.length).getDisplayValues();
    for (var r = 0; r < rows.length; r++) {
      var tsMs = Date.parse(rows[r][0] || '');
      if (!tsMs || !isFinite(tsMs) || tsMs < bounds.startMs || tsMs > bounds.endMs) continue;
      var email = normalizeEmail_(rows[r][1]);
      if (!email || blockedEmails[email]) continue;
      var mType = String(rows[r][3] || 'anime').trim().toLowerCase() === 'movie' ? 'movie' : 'anime';
      var units = Number(rows[r][5]) || 0;
      var mins = Number(rows[r][6]) || 0;
      if (units <= 0 && mins <= 0) continue;
      if (!buckets[email]) {
        buckets[email] = {
          email: email,
          displayName: activeByEmail[email] || String(rows[r][2] || '').trim() || 'Viewer',
          unitsWatched: 0,
          totalMinutes: 0,
          animeEpisodes: 0,
          moviesCount: 0,
          earliestReachedMs: tsMs,
        };
      }
      var b = buckets[email];
      b.unitsWatched += units;
      b.totalMinutes += mins;
      if (mType === 'movie') b.moviesCount += units;
      else b.animeEpisodes += units;
      if (tsMs < b.earliestReachedMs) b.earliestReachedMs = tsMs;
    }
  }

  var list = Object.keys(buckets).map(function (em) {
    var b = buckets[em];
    return {
      _email: em,
      _earliest: b.earliestReachedMs,
      displayName: b.displayName,
      unitsWatched: b.unitsWatched,
      hoursWatched: Number((b.totalMinutes / 60).toFixed(1)),
      animeEpisodes: b.animeEpisodes,
      moviesCount: b.moviesCount,
      isMe: Boolean(myEmail && constantTimeEqualStr_(em, myEmail)),
    };
  });

  list.sort(function (a, b) {
    if (cleanSort === 'units') {
      if (b.unitsWatched !== a.unitsWatched) return b.unitsWatched - a.unitsWatched;
      if (b.hoursWatched !== a.hoursWatched) return b.hoursWatched - a.hoursWatched;
      return a._earliest - b._earliest;
    }
    if (b.hoursWatched !== a.hoursWatched) return b.hoursWatched - a.hoursWatched;
    if (b.unitsWatched !== a.unitsWatched) return b.unitsWatched - a.unitsWatched;
    return a._earliest - b._earliest;
  });

  var sanitized = [];
  var myRank = null;
  for (var idx = 0; idx < list.length; idx++) {
    var entry = {
      rank: idx + 1,
      displayName: list[idx].displayName,
      unitsWatched: list[idx].unitsWatched,
      hoursWatched: list[idx].hoursWatched,
      animeEpisodes: list[idx].animeEpisodes,
      moviesCount: list[idx].moviesCount,
      isMe: list[idx].isMe,
    };
    if (entry.isMe) myRank = entry;
    sanitized.push(entry);
  }

  if (!myRank) {
    myRank = {
      rank: sanitized.length + 1,
      displayName: me.displayName || (activeByEmail[myEmail] || 'You'),
      unitsWatched: 0,
      hoursWatched: 0,
      animeEpisodes: 0,
      moviesCount: 0,
      isMe: true,
    };
  }

  return {
    ok: true,
    success: true,
    period: bounds.period,
    sortBy: cleanSort,
    rangeLabel: bounds.rangeLabel,
    timezone: 'Asia/Kolkata',
    entries: sanitized,
    totalParticipants: sanitized.length,
    myRank: myRank,
  };
}

var WT_ROOM_TTL_SEC_ = 21600; // 6 hours in CacheService (zero Sheet writes per heartbeat)
var WT_CODE_CHARS_ = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function wtNormalizeCode_(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function wtCacheKey_(code) {
  return 'omniverse:wt:' + code;
}

function wtGenerateCode_() {
  var code = '';
  for (var i = 0; i < 6; i++) {
    code += WT_CODE_CHARS_.charAt(Math.floor(Math.random() * WT_CODE_CHARS_.length));
  }
  return code;
}

function wtReadRoom_(code) {
  var clean = wtNormalizeCode_(code);
  if (!clean || typeof CacheService === 'undefined') return null;
  var raw = CacheService.getScriptCache().get(wtCacheKey_(clean));
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_e) {
    return null;
  }
}

function wtWriteRoom_(room) {
  if (!room || !room.code || typeof CacheService === 'undefined') return;
  CacheService.getScriptCache().put(wtCacheKey_(room.code), JSON.stringify(room), WT_ROOM_TTL_SEC_);
}

function wtSanitizeRoomForClient_(room, callerGmail) {
  var me = normalizeEmail_(callerGmail);
  var isHost = Boolean(me && constantTimeEqualStr_(me, normalizeEmail_(room.hostGmail)));
  var now = Date.now();
  var participants = (room.participants || [])
    .filter(function (p) { return p && (!p.lastSeenAt || now - p.lastSeenAt < 120000); })
    .map(function (p) {
      return {
        displayName: String(p.displayName || 'Viewer'),
        isHost: Boolean(p.isHost),
      };
    });
  return {
    code: room.code,
    isHost: isHost,
    hostName: String(room.hostName || 'Host'),
    title: String(room.title || 'Anime Session'),
    mediaType: room.mediaType === 'movie' ? 'movie' : 'anime',
    episode: Number(room.episode) || 1,
    audioMode: String(room.audioMode || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub',
    streamUrl: String(room.streamUrl || ''),
    isEmbedOnly: Boolean(room.isEmbedOnly),
    currentTime: Number(room.currentTime) || 0,
    isPlaying: Boolean(room.isPlaying),
    updatedAt: Number(room.updatedAt) || now,
    participants: participants,
  };
}

function wtCreateRoom(payload) {
  var me = requireUser_('wtCreateRoom');
  var p = payload && typeof payload === 'object' ? payload : {};
  var code = wtGenerateCode_();
  for (var tries = 0; tries < 5 && wtReadRoom_(code); tries++) code = wtGenerateCode_();
  var rawStream = String(p.streamUrl || '').trim();
  var validStream = /^https:\/\//i.test(rawStream) ? rawStream : '';
  var isEmbed = !validStream || !/\.(m3u8|mp4)(\?|$)/i.test(validStream);
  var now = Date.now();
  var room = {
    code: code,
    hostGmail: normalizeEmail_(me.gmail),
    hostName: String(me.displayName || 'Host').slice(0, 32),
    title: sanitizeSheetFormulaText_(String(p.title || 'Anime Session').trim().slice(0, 120)),
    mediaType: String(p.mediaType || 'anime').toLowerCase() === 'movie' ? 'movie' : 'anime',
    episode: Math.max(1, parseInt(p.episode, 10) || 1),
    audioMode: String(p.audioMode || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub',
    streamUrl: validStream,
    isEmbedOnly: isEmbed,
    currentTime: Math.max(0, Number(p.currentTime) || 0),
    isPlaying: Boolean(p.isPlaying),
    updatedAt: now,
    participants: [{ id: sha256Hex_(me.gmail).slice(0, 12), displayName: String(me.displayName || 'Host').slice(0, 32), isHost: true, lastSeenAt: now }],
  };
  wtWriteRoom_(room);
  return { ok: true, success: true, room: wtSanitizeRoomForClient_(room, me.gmail) };
}

function wtJoinRoom(code) {
  var me = requireUser_('wtJoinRoom');
  var clean = wtNormalizeCode_(code);
  if (!clean) throw makeError_('Enter a valid 6-character room code.', 'validation_rule_error', 422);
  var room = wtReadRoom_(clean);
  if (!room) throw makeError_('Room ' + clean + ' not found or expired.', 'not_found', 404);
  var myId = sha256Hex_(me.gmail).slice(0, 12);
  var isHost = constantTimeEqualStr_(normalizeEmail_(me.gmail), normalizeEmail_(room.hostGmail));
  var now = Date.now();
  var parts = (room.participants || []).filter(function (p) { return p && p.id !== myId && (!p.lastSeenAt || now - p.lastSeenAt < 120000); });
  parts.push({ id: myId, displayName: String(me.displayName || 'Guest').slice(0, 32), isHost: isHost, lastSeenAt: now });
  room.participants = parts.slice(-16);
  wtWriteRoom_(room);
  return { ok: true, success: true, room: wtSanitizeRoomForClient_(room, me.gmail) };
}

function wtSyncRoom(payload) {
  var me = requireUser_('wtSyncRoom');
  var p = payload && typeof payload === 'object' ? payload : {};
  var clean = wtNormalizeCode_(p.code);
  if (!clean) throw makeError_('Room code is required.', 'validation_rule_error', 422);
  var room = wtReadRoom_(clean);
  if (!room) throw makeError_('Room ' + clean + ' ended or expired.', 'not_found', 404);
  var myId = sha256Hex_(me.gmail).slice(0, 12);
  var isHost = constantTimeEqualStr_(normalizeEmail_(me.gmail), normalizeEmail_(room.hostGmail));
  var now = Date.now();
  if (isHost) {
    if (p.currentTime !== undefined && isFinite(Number(p.currentTime))) {
      room.currentTime = Math.max(0, Number(p.currentTime));
    }
    if (p.isPlaying !== undefined) room.isPlaying = Boolean(p.isPlaying);
    if (p.title) room.title = sanitizeSheetFormulaText_(String(p.title).trim().slice(0, 120));
    if (p.episode !== undefined) room.episode = Math.max(1, parseInt(p.episode, 10) || room.episode);
    if (p.streamUrl !== undefined) {
      var rs = String(p.streamUrl || '').trim();
      room.streamUrl = /^https:\/\//i.test(rs) ? rs : '';
      room.isEmbedOnly = !room.streamUrl || !/\.(m3u8|mp4)(\?|$)/i.test(room.streamUrl);
    }
    room.updatedAt = now;
  }
  var parts = (room.participants || []).filter(function (x) { return x && x.id !== myId && (!x.lastSeenAt || now - x.lastSeenAt < 120000); });
  parts.push({ id: myId, displayName: String(me.displayName || (isHost ? 'Host' : 'Guest')).slice(0, 32), isHost: isHost, lastSeenAt: now });
  room.participants = parts.slice(-16);
  // Intentionally NO Watch Activity Log write on sync heartbeats
  wtWriteRoom_(room);
  return { ok: true, success: true, room: wtSanitizeRoomForClient_(room, me.gmail) };
}

function wtLeaveRoom(code) {
  var me = requireUser_('wtLeaveRoom');
  var clean = wtNormalizeCode_(code);
  if (!clean) return { ok: true, success: true };
  var room = wtReadRoom_(clean);
  if (!room) return { ok: true, success: true };
  var myId = sha256Hex_(me.gmail).slice(0, 12);
  var isHost = constantTimeEqualStr_(normalizeEmail_(me.gmail), normalizeEmail_(room.hostGmail));
  if (isHost && typeof CacheService !== 'undefined') {
    CacheService.getScriptCache().remove(wtCacheKey_(clean));
    return { ok: true, success: true, closed: true };
  }
  room.participants = (room.participants || []).filter(function (x) { return x && x.id !== myId; });
  wtWriteRoom_(room);
  return { ok: true, success: true, closed: false };
}

function saveSocialSettings(optIn) {
  var user = requireUser_('saveSocialSettings');
  var enabled = parseBoolFlag_(optIn, false);
  var propKey = 'omniverse:social_optin:' + getCurrentUserKey_();
  try {
    if (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function') {
      PropertiesService.getScriptProperties().setProperty(propKey, enabled ? '1' : '0');
    }
  } catch (_e) {}
  appendAuditLog_('saveSocialSettings', user.gmail, 'ok', 'optIn=' + enabled);
  return { ok: true, success: true, optIn: enabled };
}

function getOptInLeaderboard() {
  requireUser_('getOptInLeaderboard');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  var reg = readAppUsersRows_(ss, false);
  var props = typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function'
    ? PropertiesService.getScriptProperties()
    : null;
  var entries = [];
  for (var i = 0; i < reg.rows.length; i++) {
    var u = reg.rows[i];
    if (u.status !== 'Active') continue;
    var uk = u.role === 'admin' ? 'admin' : sha256Hex_(u.gmail).slice(0, 12);
    var optedIn = props ? props.getProperty('omniverse:social_optin:' + uk) === '1' : false;
    if (!optedIn) continue;
    var epCount = 0;
    try {
      var tn = u.role === 'admin' ? APP_CONFIG.SHEET_NAME : u.sheetName;
      var sh = tn ? ss.getSheetByName(tn) : null;
      if (sh) epCount = Number(String(sh.getRange('D5').getDisplayValue() || '0').replace(/,/g, '')) || 0;
    } catch (_epErr) {}
    // Privacy: NEVER expose user emails on leaderboard
    entries.push({
      displayName: u.displayName || 'Viewer',
      episodesWatched: epCount,
      isAdmin: u.role === 'admin',
    });
  }
  entries.sort(function (a, b) { return b.episodesWatched - a.episodesWatched; });
  return { ok: true, success: true, defaultEnabled: false, leaderboard: entries.slice(0, 25) };
}

function getWeeklyDigestPreview() {
  var user = requireUser_('getWeeklyDigestPreview');
  var boot = handleBootstrap_();
  var ongoing = (boot.records || []).filter(function (r) { return r.status === 'Ongoing'; });
  var hasTelegram = false;
  var hasResend = false;
  try {
    var sp = PropertiesService.getScriptProperties();
    hasTelegram = Boolean(sp.getProperty('TELEGRAM_BOT_TOKEN') && sp.getProperty('TELEGRAM_CHAT_ID'));
    hasResend = Boolean(sp.getProperty('RESEND_API_KEY'));
  } catch (_e) {}
  return {
    ok: true,
    success: true,
    deliveryConfigured: { telegram: hasTelegram, email: hasResend },
    preview: {
      user: user.displayName,
      totalSeasons: (boot.kpis && boot.kpis.total_seasons) || 0,
      episodesWatched: (boot.kpis && boot.kpis.episodes_watched) || 0,
      ongoingCount: ongoing.length,
      ongoingTitles: ongoing.slice(0, 5).map(function (r) { return r.name; }),
    },
  };
}

var APP_USERS_HEADERS_ = [
  'gmail',
  'displayName',
  'role',
  'status',
  'sheetName',
  'proxyAllowed',
  'currentAnime',
  'currentEpLabel',
  'lastWatchingAt',
  'sessionHash',
  'sessionExpiresAt',
  'createdAt',
  'lastActiveAt',
];

var PUBLIC_AUTH_ACTIONS_ = {
  getAuthConfig: true,
  authGoogleSignIn: true,
  googleSignIn: true,
  authCompleteOnboarding: true,
  completeOnboarding: true,
  discoverGetSnapshot: true,
  discoverGetGenre: true,
};

var ADMIN_ONLY_ACTIONS_ = {
  listAppUsers: true,
  getUsers: true,
  setUserAccessStatus: true,
  setUserProxyAccess: true,
  forceSignOutUser: true,
  peekUserWatchlist: true,
  getAdminActivityFeed: true,
  runBackendDiagnostics: true,
  omniverseDiagnostics: true,
  diagnostics: true,
  saveWatchProxyConfig: true,
  saveMovieProviderConfig: true,
  toggleDriveBackup: true,
  omniverseToggleDailyDriveBackup: true,
  runDriveBackupNow: true,
  omniverseRunDriveBackupNow: true,
  getDriveBackupStatus: true,
  omniverseGetDriveBackupStatus: true,
  consolidateSeries: true,
  consolidateMultiSeasonSeries: true,
  omniverseConsolidateMultiSeasonSeries: true,
  fixSafeSheetIssues: true,
  omniverseFixSafeSheetIssues: true,
  importLibrary: true,
  omniverseImportLibrary: true,
  syncMetadataIds: true,
  omniverseSyncMetadataIds: true,
  getMetadataIds: true,
  omniverseGetMetadataIds: true,
  runSecuritySelfTest: true,
  getGlobalSettings: true,
  saveGlobalSettings: true,
  listFeedback: true,
  getFeedback: true,
  updateFeedbackStatus: true,
  deleteFeedback: true,
  deduplicateAdminEntries: true,
  cleanupDuplicateAdminTabs: true,
  getAuditLog: true,
  getErrorLog: true,
  getAdminDashboardBundle: true,
  getAdminDashboardStats: true,
  exportUserWatchlistJson: true,
  resetUserWatchlist: true,
  archiveUserWatchlistTab: true,
  publishCanaryRelease: true,
  promoteCanaryToStable: true,
  setStableVersion: true,
  rollbackStableVersion: true,
  syncGitHubReleases: true,
  clearCanaryRelease: true,
  repairStalePresenceLabels: true,
  runTasteRefreshNow: true,
  installMidnightTasteTrigger: true,
  getTasteRefreshStatus: true,
  getCloudflareWorkerUsage: true,
};

var RATE_LIMITED_WRITE_ACTIONS_ = {
  add: true,
  addAnime: true,
  omniverseAddAnime: true,
  update: true,
  updateAnime: true,
  omniverseUpdateAnime: true,
  delete: true,
  deleteAnime: true,
  omniverseDeleteAnime: true,
  enrich: true,
  enrichAnimeMetadata: true,
  omniverseEnrichAnime: true,
  addMovie: true,
  updateMovie: true,
  deleteMovie: true,
  setCustomTags: true,
  omniverseSetCustomTags: true,
  saveUserWatchState: true,
  saveMovieUserWatchState: true,
  submitUserFeedback: true,
  recordTasteSignals: true,
  syncVerifiedWatchSummary: true,
};

function normalizeEmail_(email) {
  return String(email === null || email === undefined ? '' : email).trim().toLowerCase();
}

function getConfiguredGoogleClientIds_() {
  try {
    if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getScriptProperties !== 'function') {
      return [];
    }
    var raw = String(
      PropertiesService.getScriptProperties().getProperty(APP_CONFIG.GOOGLE_CLIENT_ID_PROP || 'GOOGLE_CLIENT_ID') || ''
    ).trim();
    if (!raw) return [];
    return raw
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  } catch (_err) {
    return [];
  }
}

function getAdminResolutionInfo_(optionalSs) {
  var seen = {};
  var out = [];
  var source = 'none';
  function pushEmail(raw, srcLabel) {
    var clean = normalizeEmail_(raw);
    if (!clean || clean.indexOf('@') === -1 || seen[clean]) return;
    seen[clean] = true;
    out.push(clean);
    if (source === 'none' && srcLabel) source = srcLabel;
  }
  try {
    if (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function') {
      var rawProp = String(
        PropertiesService.getScriptProperties().getProperty(APP_CONFIG.ADMIN_EMAIL_PROP || 'ADMIN_EMAIL') || ''
      );
      if (rawProp) {
        rawProp.split(/[,;\n]+/).forEach(function (em) {
          pushEmail(em, 'script_property');
        });
      }
    }
  } catch (_err) {}
  try {
    if (typeof Session !== 'undefined' && typeof Session.getEffectiveUser === 'function') {
      pushEmail(Session.getEffectiveUser().getEmail(), 'session_effective_user');
    }
  } catch (_e2) {}
  try {
    if (typeof Session !== 'undefined' && typeof Session.getActiveUser === 'function') {
      pushEmail(Session.getActiveUser().getEmail(), 'session_active_user');
    }
  } catch (_e3) {}
  try {
    // Reuse caller-supplied ss to avoid extra getActiveSpreadsheet() calls during batched bootstrap reads
    var ss = optionalSs !== undefined
      ? optionalSs
      : (out.length === 0 && typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function'
          ? SpreadsheetApp.getActiveSpreadsheet()
          : null);
    if (ss && typeof ss.getOwner === 'function') {
      var owner = ss.getOwner();
      if (owner && typeof owner.getEmail === 'function') {
        pushEmail(owner.getEmail(), 'spreadsheet_owner');
      }
    }
  } catch (_e4) {}
  return {
    emails: out,
    primary: out.length > 0 ? out[0] : '',
    source: source,
  };
}

function getAdminEmails_() {
  return getAdminResolutionInfo_().emails;
}

function getAdminEmail_() {
  return getAdminResolutionInfo_().primary;
}

function buildAuthDiag_(resolvedEmail, isAdmin, targetSheetName, adminInfo) {
  var info = adminInfo || getAdminResolutionInfo_();
  var diag = {
    resolvedEmail: normalizeEmail_(resolvedEmail),
    adminEmailSource: info.source,
    isAdmin: Boolean(isAdmin),
    targetSheetName: String(targetSheetName || ''),
  };
  try {
    if (typeof Logger !== 'undefined' && typeof Logger.log === 'function') {
      Logger.log('[OmniverseAuth] ' + JSON.stringify(diag));
    }
  } catch (_logErr) {}
  return diag;
}

function isAdminEmail_(email) {
  var normalized = normalizeEmail_(email);
  if (!normalized) return false;
  var admins = getAdminEmails_();
  for (var i = 0; i < admins.length; i++) {
    if (constantTimeEqualStr_(normalized, admins[i])) return true;
  }
  return false;
}

function findDuplicateAdminWatchlistTabs_(ss, adminEmails, appUserRows) {
  if (!ss || typeof ss.getSheets !== 'function') return [];
  var allSheets = ss.getSheets() || [];
  var prefixes = {};
  var seenTabs = {};
  var flagged = [];
  var explicitAdminTabs = {};

  (adminEmails || []).forEach(function (em) {
    var seg = safeSheetNameSegment_(String(normalizeEmail_(em)).split('@')[0], 12).toLowerCase();
    if (seg && seg.length >= 3) prefixes[seg] = true;
  });
  (appUserRows || []).forEach(function (row) {
    if (!row) return;
    if (isAdminEmail_(row.gmail)) {
      var seg = safeSheetNameSegment_(String(normalizeEmail_(row.gmail)).split('@')[0], 12).toLowerCase();
      if (seg && seg.length >= 3) prefixes[seg] = true;
      if (row.sheetName && /^Watchlist_/i.test(row.sheetName)) {
        explicitAdminTabs[row.sheetName] = true;
      }
    }
  });

  var prefixKeys = Object.keys(prefixes);
  for (var i = 0; i < allSheets.length; i++) {
    var s = allSheets[i];
    if (!s || typeof s.getName !== 'function') continue;
    var tabName = String(s.getName() || '').trim();
    if (!tabName || tabName === APP_CONFIG.SHEET_NAME || !/^Watchlist_/i.test(tabName) || seenTabs[tabName]) {
      continue;
    }
    var lower = tabName.toLowerCase();
    var matched = Boolean(explicitAdminTabs[tabName]);
    if (!matched) {
      for (var p = 0; p < prefixKeys.length; p++) {
        var escPrefix = prefixKeys[p].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp('(?:^|_)' + escPrefix + '(?:_\\d+)?$').test(lower)) {
          matched = true;
          break;
        }
      }
    }
    if (matched) {
      seenTabs[tabName] = true;
      flagged.push(tabName);
    }
  }
  return flagged;
}

function sha256Hex_(input) {
  var text = String(input === null || input === undefined ? '' : input);
  if (typeof Utilities !== 'undefined' && typeof Utilities.computeDigest === 'function') {
    var digest = Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      text,
      Utilities.Charset.UTF_8
    );
    var hex = '';
    for (var i = 0; i < digest.length; i++) {
      var b = digest[i] < 0 ? digest[i] + 256 : digest[i];
      var h = b.toString(16);
      hex += h.length === 1 ? '0' + h : h;
    }
    return hex;
  }
  throw makeError_('SHA-256 hashing unavailable in runtime.', 'configuration_error', 500);
}

function generateOpaqueSessionToken_() {
  var u1 = typeof Utilities !== 'undefined' && Utilities.getUuid ? Utilities.getUuid() : String(Date.now());
  var u2 = typeof Utilities !== 'undefined' && Utilities.getUuid ? Utilities.getUuid() : String(Date.now() + 1);
  var u3 = typeof Utilities !== 'undefined' && Utilities.getUuid ? Utilities.getUuid() : String(Date.now() + 2);
  return 'oms_' + sha256Hex_(u1 + '|' + u2 + '|' + u3 + '|' + Date.now()).slice(0, 48) + '_' + u1.replace(/-/g, '').slice(0, 16);
}

function extractSessionToken_(e, payloadOrParams) {
  if (e && e.headers && typeof e.headers === 'object') {
    var headerKeys = Object.keys(e.headers);
    for (var i = 0; i < headerKeys.length; i++) {
      var hk = String(headerKeys[i]).toLowerCase();
      if (hk === 'x-session-token') {
        var hv = String(e.headers[headerKeys[i]] || '').trim();
        if (hv) return hv;
      }
      if (hk === 'authorization') {
        var av = String(e.headers[headerKeys[i]] || '').trim();
        if (/^bearer\s+/i.test(av)) {
          var bt = av.replace(/^bearer\s+/i, '').trim();
          if (bt) return bt;
        }
      }
    }
  }
  if (payloadOrParams && typeof payloadOrParams === 'object') {
    var pv = payloadOrParams.sessionToken !== undefined ? payloadOrParams.sessionToken : payloadOrParams.session_token;
    if (pv !== undefined && pv !== null && String(pv).trim()) {
      return String(pv).trim();
    }
  }
  if (e && e.parameter && typeof e.parameter === 'object') {
    var qv = e.parameter.sessionToken !== undefined ? e.parameter.sessionToken : e.parameter.session_token;
    if (qv !== undefined && qv !== null && String(qv).trim()) {
      return String(qv).trim();
    }
  }
  return '';
}

function sanitizeDisplayName_(raw) {
  var clean = String(raw === null || raw === undefined ? '' : raw)
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length < 2) {
    throw makeError_('Please enter a display name (at least 2 characters).', 'validation_rule_error', 422);
  }
  if (clean.length > 32) {
    clean = clean.slice(0, 32).trim();
  }
  return clean.replace(/^[=+\-@]+/, '').trim() || 'User';
}

function safeSheetNameSegment_(raw, maxLen) {
  var cleaned = String(raw === null || raw === undefined ? '' : raw)
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) cleaned = 'User';
  return cleaned.slice(0, maxLen || 16).replace(/_+$/g, '') || 'User';
}

function buildUniqueUserSheetName_(ss, displayName, gmail) {
  var namePart = safeSheetNameSegment_(displayName, 18);
  var emailPrefix = safeSheetNameSegment_(String(gmail || '').split('@')[0], 12);
  var base = 'Watchlist_' + namePart + '_' + emailPrefix;
  if (!ss || !ss.getSheetByName(base)) return base;
  var n = 2;
  while (n < 100 && ss.getSheetByName(base + '_' + n)) {
    n += 1;
  }
  return base + '_' + n;
}

function buildUserMoviesSheetName_(animeSheetName) {
  if (!animeSheetName || animeSheetName === APP_CONFIG.SHEET_NAME) {
    return APP_CONFIG.MOVIES_SHEET_NAME || 'Movies Watchlist';
  }
  return 'Movies_' + String(animeSheetName).replace(/^Watchlist_/, '');
}

function ensureAppUsersSheet_(ss, createIfMissing) {
  if (!ss) return null;
  var tabName = APP_CONFIG.APP_USERS_SHEET_NAME || 'App Users';
  var sheet = ss.getSheetByName(tabName);
  if (!sheet && createIfMissing !== false) {
    sheet = ss.insertSheet(tabName);
    sheet.getRange(1, 1, 1, APP_USERS_HEADERS_.length).setValues([APP_USERS_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    try {
      var hdr = sheet.getRange(1, 1, 1, APP_USERS_HEADERS_.length);
      if (typeof hdr.setFontWeight === 'function') hdr.setFontWeight('bold');
    } catch (_hdrErr) {}
    try {
      if (typeof sheet.hideSheet === 'function') sheet.hideSheet();
    } catch (_hideErr) {}
    return sheet;
  }
  // Auto-migrate legacy 9-column App Users header to 13-column layout without losing rows
  if (sheet) {
    try {
      var hdrVals = sheet.getRange(1, 1, 1, APP_USERS_HEADERS_.length).getDisplayValues()[0] || [];
      if (String(hdrVals[5] || '').trim() === 'sessionHash') {
        var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
        if (lastRow >= 2) {
          var oldRows = sheet.getRange(2, 1, lastRow - 1, 9).getDisplayValues();
          var migrated = oldRows.map(function (r) {
            var isAdm = String(r[2] || '').trim().toLowerCase() === 'admin';
            return [
              r[0] || '', r[1] || '', r[2] || 'user', r[3] || 'Active', r[4] || '',
              isAdm ? 'On' : 'Off', '', '', '',
              r[5] || '', r[6] || '', r[7] || '', r[8] || '',
            ];
          });
          sheet.getRange(2, 1, migrated.length, APP_USERS_HEADERS_.length).setValues(migrated);
        }
        sheet.getRange(1, 1, 1, APP_USERS_HEADERS_.length).setValues([APP_USERS_HEADERS_]);
      }
    } catch (_migErr) {}
  }
  return sheet || null;
}

function parseBoolFlag_(raw, fallback) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim().toLowerCase();
  if (!s) return Boolean(fallback);
  return s === 'on' || s === 'true' || s === '1' || s === 'yes' || s === 'allowed';
}

function readAppUsersRows_(ss, createIfMissing) {
  var sheet = ensureAppUsersSheet_(ss, createIfMissing !== false);
  if (!sheet) return { sheet: null, rows: [] };
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
  if (lastRow < 2) return { sheet: sheet, rows: [] };
  var values = sheet.getRange(2, 1, lastRow - 1, APP_USERS_HEADERS_.length).getDisplayValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var gmail = normalizeEmail_(r[0]);
    if (!gmail) continue;
    var role = String(r[2] || 'user').trim().toLowerCase() === 'admin' ? 'admin' : 'user';
    rows.push({
      rowNumber: 2 + i,
      gmail: gmail,
      displayName: String(r[1] || '').trim(),
      role: role,
      status: String(r[3] || 'Active').trim().toLowerCase() === 'blocked' ? 'Blocked' : 'Active',
      sheetName: String(r[4] || '').trim(),
      proxyAllowed: role === 'admin' ? true : parseBoolFlag_(r[5], false),
      currentAnime: String(r[6] || '').trim(),
      currentEpLabel: String(r[7] || '').trim(),
      lastWatchingAt: String(r[8] || '').trim(),
      sessionHash: String(r[9] || '').trim(),
      sessionExpiresAt: String(r[10] || '').trim(),
      createdAt: String(r[11] || '').trim(),
      lastActiveAt: String(r[12] || '').trim(),
    });
  }
  return { sheet: sheet, rows: rows };
}

function sanitizePublicUser_(row) {
  if (!row) return null;
  return {
    gmail: row.gmail,
    displayName: row.displayName || row.gmail.split('@')[0],
    role: row.role === 'admin' ? 'admin' : 'user',
    status: row.status === 'Blocked' ? 'Blocked' : 'Active',
    sheetName: row.sheetName || '',
    proxyAllowed: row.role === 'admin' ? true : Boolean(row.proxyAllowed),
    currentAnime: row.currentAnime || '',
    currentEpLabel: row.currentEpLabel || '',
    lastWatchingAt: row.lastWatchingAt || '',
    createdAt: row.createdAt || '',
    lastActiveAt: row.lastActiveAt || '',
  };
}

function findAppUserByGmail_(ss, gmail, createIfMissing) {
  var target = normalizeEmail_(gmail);
  if (!target) return { sheet: null, row: null };
  var reg = readAppUsersRows_(ss, createIfMissing);
  for (var i = 0; i < reg.rows.length; i++) {
    if (reg.rows[i].gmail === target) {
      return { sheet: reg.sheet, row: reg.rows[i] };
    }
  }
  return { sheet: reg.sheet, row: null };
}

function findAppUserBySessionHash_(ss, sessionHash) {
  if (!sessionHash) return { sheet: null, row: null };
  var reg = readAppUsersRows_(ss, false);
  for (var i = 0; i < reg.rows.length; i++) {
    var candidate = reg.rows[i].sessionHash;
    if (candidate && constantTimeEqualStr_(candidate, sessionHash)) {
      return { sheet: reg.sheet, row: reg.rows[i] };
    }
  }
  return { sheet: reg.sheet, row: null };
}

function writeAppUserRow_(sheet, rowNumber, rec) {
  var role = rec.role === 'admin' ? 'admin' : 'user';
  var values = [[
    normalizeEmail_(rec.gmail),
    String(rec.displayName || '').trim(),
    role,
    rec.status === 'Blocked' ? 'Blocked' : 'Active',
    String(rec.sheetName || '').trim(),
    role === 'admin' ? 'On' : (rec.proxyAllowed ? 'On' : 'Off'),
    String(rec.currentAnime || '').trim(),
    String(rec.currentEpLabel || '').trim(),
    String(rec.lastWatchingAt || '').trim(),
    String(rec.sessionHash || '').trim(),
    String(rec.sessionExpiresAt || '').trim(),
    String(rec.createdAt || '').trim(),
    String(rec.lastActiveAt || '').trim(),
  ]];
  sheet.getRange(rowNumber, 1, 1, APP_USERS_HEADERS_.length).setValues(values);
}

function upsertAppUser_(ss, rec) {
  var found = findAppUserByGmail_(ss, rec.gmail, true);
  var sheet = found.sheet;
  if (!sheet) {
    throw makeError_("Unable to access 'App Users' registry tab.", 'configuration_error', 500);
  }
  var nowIso = new Date().toISOString();
  var targetRow = found.row
    ? found.row.rowNumber
    : Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
  var merged = {
    gmail: normalizeEmail_(rec.gmail),
    displayName: rec.displayName !== undefined ? rec.displayName : (found.row ? found.row.displayName : ''),
    role: rec.role !== undefined ? rec.role : (found.row ? found.row.role : 'user'),
    status: rec.status !== undefined ? rec.status : (found.row ? found.row.status : 'Active'),
    sheetName: rec.sheetName !== undefined ? rec.sheetName : (found.row ? found.row.sheetName : ''),
    proxyAllowed: rec.proxyAllowed !== undefined ? Boolean(rec.proxyAllowed) : (found.row ? Boolean(found.row.proxyAllowed) : rec.role === 'admin'),
    currentAnime: rec.currentAnime !== undefined ? rec.currentAnime : (found.row ? found.row.currentAnime : ''),
    currentEpLabel: rec.currentEpLabel !== undefined ? rec.currentEpLabel : (found.row ? found.row.currentEpLabel : ''),
    lastWatchingAt: rec.lastWatchingAt !== undefined ? rec.lastWatchingAt : (found.row ? found.row.lastWatchingAt : ''),
    sessionHash: rec.sessionHash !== undefined ? rec.sessionHash : (found.row ? found.row.sessionHash : ''),
    sessionExpiresAt: rec.sessionExpiresAt !== undefined ? rec.sessionExpiresAt : (found.row ? found.row.sessionExpiresAt : ''),
    createdAt: (found.row && found.row.createdAt) || rec.createdAt || nowIso,
    lastActiveAt: rec.lastActiveAt !== undefined ? rec.lastActiveAt : nowIso,
  };
  writeAppUserRow_(sheet, targetRow, merged);
  merged.rowNumber = targetRow;
  return merged;
}

/**
 * Provisions a clean per-user watchlist tab inside the same workbook:
 * clones ONLY KPI formulas (Row 5), headers (Row 8), and F/G formula templates (Rows 9-77).
 * NEVER copies the admin's personal anime records or B9 cover image formulas.
 */
function provisionUserWatchlistTab_(ss, displayName, gmail) {
  var sourceSheet = ss.getSheetByName(APP_CONFIG.SHEET_NAME);
  if (!sourceSheet) {
    throw makeError_("Template worksheet '" + APP_CONFIG.SHEET_NAME + "' not found.", 'configuration_error', 503);
  }
  var newSheetName = buildUniqueUserSheetName_(ss, displayName, gmail);
  var targetSheet = ss.insertSheet(newSheetName);

  // Copy header row (Row 8) and KPI formulas (Row 5) labels/structure without anime rows
  try {
    var headers = sourceSheet.getRange(APP_CONFIG.HEADER_ROW, 1, 1, 16).getValues();
    targetSheet.getRange(APP_CONFIG.HEADER_ROW, 1, 1, 16).setValues(headers);
    if (typeof targetSheet.setFrozenRows === 'function') {
      targetSheet.setFrozenRows(APP_CONFIG.HEADER_ROW);
    }
  } catch (_hdrErr) {}

  // Copy Row 5 KPI formulas and Row 4 labels safely
  try {
    var r4 = sourceSheet.getRange(4, 1, 1, 10).getDisplayValues();
    targetSheet.getRange(4, 1, 1, 10).setValues(r4);
    var r5Formulas = sourceSheet.getRange(5, 1, 1, 10).getFormulas();
    if (r5Formulas && r5Formulas[0]) {
      for (var kc = 0; kc < r5Formulas[0].length; kc++) {
        if (r5Formulas[0][kc]) {
          targetSheet.getRange(5, kc + 1).setFormula(r5Formulas[0][kc]);
        }
      }
    }
  } catch (_kpiErr) {}

  // Clone Row 9 F (progress %) and G (sparkline) formula templates down to Rows 9-77
  var templateF = '';
  var templateG = '';
  try {
    var fg = sourceSheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 6, 1, 2).getFormulas()[0] || [];
    templateF = String(fg[0] || '').trim();
    templateG = String(fg[1] || '').trim();
  } catch (_fgReadErr) {}

  var numRows = APP_CONFIG.MAX_RECORD_ROW - APP_CONFIG.MIN_RECORD_ROW + 1;
  var fCol = [];
  var gCol = [];
  for (var i = 0; i < numRows; i++) {
    var rn = APP_CONFIG.MIN_RECORD_ROW + i;
    var fFormula = templateF
      ? shiftRowFormula_(templateF, APP_CONFIG.MIN_RECORD_ROW, rn)
      : '=IF(E' + rn + '>0, MIN(1, D' + rn + '/E' + rn + '), 0)';
    var gFormula = templateG
      ? shiftRowFormula_(templateG, APP_CONFIG.MIN_RECORD_ROW, rn)
      : '=IF(E' + rn + '>0, SPARKLINE(D' + rn + ', {"charttype","bar";"max",E' + rn + ';"color1","#22d3ee"}), "")';
    fCol.push([fFormula]);
    gCol.push([gFormula]);
  }
  try {
    var fRange = targetSheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 6, numRows, 1);
    if (typeof fRange.setFormulas === 'function') fRange.setFormulas(fCol);
    else {
      for (var fi = 0; fi < numRows; fi++) {
        targetSheet.getRange(APP_CONFIG.MIN_RECORD_ROW + fi, 6).setFormula(fCol[fi][0]);
      }
    }
    if (typeof fRange.setNumberFormat === 'function') fRange.setNumberFormat('0.0%');

    var gRange = targetSheet.getRange(APP_CONFIG.MIN_RECORD_ROW, 7, numRows, 1);
    if (typeof gRange.setFormulas === 'function') gRange.setFormulas(gCol);
    else {
      for (var gi = 0; gi < numRows; gi++) {
        targetSheet.getRange(APP_CONFIG.MIN_RECORD_ROW + gi, 7).setFormula(gCol[gi][0]);
      }
    }
  } catch (_fgWriteErr) {}

  // Title banner in A1
  try {
    targetSheet.getRange(1, 1).setValue(displayName + "'s Anime Watchlist");
  } catch (_titleErr) {}

  return newSheetName;
}

/**
 * Verifies a Google Sign-In ID token strictly server-side using Google's tokeninfo endpoint.
 * Validates HTTP 200, email_verified === true, iss, exp, and aud against GOOGLE_CLIENT_ID.
 * Never trusts any client-supplied email string.
 */
function verifyGoogleIdToken_(idToken) {
  var token = String(idToken === null || idToken === undefined ? '' : idToken).trim();
  if (!token || token.split('.').length !== 3) {
    throw makeError_('Invalid Google Sign-In ID token format.', 'unauthorized', 401);
  }
  var allowedAudiences = getConfiguredGoogleClientIds_();
  if (allowedAudiences.length === 0) {
    throw makeError_(
      'GOOGLE_CLIENT_ID is not configured in Apps Script PropertiesService.',
      'configuration_error',
      503
    );
  }

  var resp;
  try {
    resp = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
      { muteHttpExceptions: true }
    );
  } catch (err) {
    throw makeError_(
      'Unable to verify Google Sign-In token: ' + (err && err.message ? err.message : String(err)),
      'upstream_error',
      502
    );
  }

  var status = typeof resp.getResponseCode === 'function' ? resp.getResponseCode() : 500;
  if (status !== 200) {
    throw makeError_('Google Sign-In token rejected by Google (HTTP ' + status + ').', 'unauthorized', 401);
  }

  var info;
  try {
    info = JSON.parse(String(resp.getContentText() || '{}'));
  } catch (_parseErr) {
    throw makeError_('Malformed tokeninfo response from Google.', 'upstream_error', 502);
  }

  var iss = String(info.iss || '').trim();
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw makeError_('Invalid Google token issuer.', 'unauthorized', 401);
  }

  var aud = String(info.aud || '').trim();
  var audMatch = false;
  for (var i = 0; i < allowedAudiences.length; i++) {
    if (constantTimeEqualStr_(aud, allowedAudiences[i])) {
      audMatch = true;
      break;
    }
  }
  if (!audMatch) {
    throw makeError_(
      'Google token audience mismatch. Add both your Web OAuth Client ID and Android OAuth Client ID (comma-separated, Web first) to GOOGLE_CLIENT_ID in Script Properties.',
      'forbidden',
      403
    );
  }

  var expSec = Number(info.exp || 0);
  if (!expSec || !isFinite(expSec) || expSec * 1000 <= Date.now()) {
    throw makeError_('Google Sign-In token has expired. Please sign in again.', 'unauthorized', 401);
  }

  var emailVerified = info.email_verified === true || String(info.email_verified || '').toLowerCase() === 'true';
  if (!emailVerified) {
    throw makeError_('Google account email is not verified.', 'forbidden', 403);
  }

  var gmail = normalizeEmail_(info.email);
  if (!gmail || gmail.indexOf('@') === -1) {
    throw makeError_('Google token did not include a verified email address.', 'unauthorized', 401);
  }

  return {
    gmail: gmail,
    googleName: String(info.name || info.given_name || '').trim(),
    picture: String(info.picture || '').trim(),
  };
}

function issueSessionForUser_(ss, userRec) {
  var sessionToken = generateOpaqueSessionToken_();
  var sessionHash = sha256Hex_(sessionToken);
  var ttlDays = Number(APP_CONFIG.SESSION_TTL_DAYS || 30);
  var expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  var nowIso = new Date().toISOString();

  var saved = upsertAppUser_(ss, Object.assign({}, userRec, {
    sessionHash: sessionHash,
    sessionExpiresAt: expiresAt,
    lastActiveAt: nowIso,
  }));

  return {
    sessionToken: sessionToken,
    expiresAt: expiresAt,
    user: sanitizePublicUser_(saved),
  };
}

function handleGetAuthConfig_() {
  var clientIds = getConfiguredGoogleClientIds_();
  var hasMobileKey = false;
  try {
    if (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function') {
      hasMobileKey = Boolean(
        String(PropertiesService.getScriptProperties().getProperty(APP_CONFIG.MOBILE_API_KEY_PROP || 'MOBILE_API_KEY') || '').trim()
      );
    }
  } catch (_err) {}
  // Strictly expose a single trimmed Web OAuth Client ID (never comma-separated)
  var webClientId = String(clientIds[0] || '').trim();
  var adminInfo = getAdminResolutionInfo_();
  return {
    ok: true,
    success: true,
    googleAuthEnabled: clientIds.length > 0,
    googleWebClientId: webClientId,
    googleClientId: webClientId,
    clientIdCount: clientIds.length,
    hasGoogleClientId: clientIds.length > 0,
    isAdminConfigured: adminInfo.emails.length > 0,
    adminEmailSource: adminInfo.source,
    authRequired: clientIds.length > 0 || hasMobileKey,
    publicSettings: getPublicGlobalSettings_(),
  };
}

function handleAuthGoogleSignIn_(payload) {
  var p = payload || {};
  var verified = verifyGoogleIdToken_(p.idToken || p.credential || '');
  var verifiedGmail = normalizeEmail_(verified.gmail);
  var adminInfo = getAdminResolutionInfo_();
  var adminMatchedByEmail = adminInfo.emails.some(function (em) { return constantTimeEqualStr_(verifiedGmail, em); });

  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    }
    var found = findAppUserByGmail_(ss, verifiedGmail, true);
    var existing = found.row;
    var isAdmin = adminMatchedByEmail || Boolean(existing && existing.role === 'admin');

    // Admin-first resolution: NEVER trigger onboarding, block, or tab provisioning for admin
    if (isAdmin) {
      var authDiag = buildAuthDiag_(verifiedGmail, true, APP_CONFIG.SHEET_NAME, adminInfo);
      var duplicateTabs = [];
      try {
        var adminList = adminInfo.emails.slice();
        if (adminList.indexOf(verifiedGmail) === -1) adminList.push(verifiedGmail);
        duplicateTabs = findDuplicateAdminWatchlistTabs_(ss, adminList, existing ? [existing] : []);
      } catch (_dupErr) {}
      var adminIssued = issueSessionForUser_(ss, {
        gmail: verifiedGmail,
        displayName: (existing && existing.displayName) || verified.googleName || 'Admin',
        role: 'admin',
        status: 'Active',
        sheetName: APP_CONFIG.SHEET_NAME,
        proxyAllowed: true,
      });
      appendAuditLog_('login', APP_CONFIG.SHEET_NAME, 'ok', 'admin_google_signin', { gmail: verifiedGmail, role: 'admin' });
      return Object.assign(
        { ok: true, success: true, needsOnboarding: false, duplicateAdminTabs: duplicateTabs, authDiag: authDiag },
        adminIssued
      );
    }

    if (existing && existing.status === 'Blocked') {
      throw makeError_('Access restricted by admin.', 'blocked', 403);
    }

    var globalSettings = getPublicGlobalSettings_(ss);
    if (globalSettings.maintenanceMode) {
      throw makeError_(globalSettings.maintenanceMessage || 'Maintenance in progress.', 'maintenance', 503);
    }

    if (!existing || !existing.sheetName) {
      var rawSettings = readGlobalSettings_(ss);
      if (rawSettings.signupMode === 'invite_only' && !isEmailInAllowlist_(verifiedGmail, rawSettings.inviteAllowlist)) {
        appendAuditLog_('signup_blocked', verifiedGmail, 'denied', 'invite_only_not_allowlisted', { gmail: verifiedGmail, role: 'guest' });
        throw makeError_('This app is currently invite-only. Ask the admin to add your Gmail.', 'invite_required', 403);
      }
      if (rawSettings.signupMode === 'approval_required') {
        upsertAppUser_(ss, {
          gmail: verifiedGmail,
          displayName: verified.googleName || verifiedGmail.split('@')[0],
          role: 'user',
          status: 'Pending',
          sheetName: '',
          proxyAllowed: false,
        });
        appendAuditLog_('signup_pending', verifiedGmail, 'ok', 'awaiting_admin_approval', { gmail: verifiedGmail, role: 'pending' });
        return {
          ok: true,
          success: true,
          needsOnboarding: false,
          pendingApproval: true,
          gmail: verifiedGmail,
          message: 'Your account is waiting for admin approval. Check back soon!',
        };
      }
      var pendingDiag = buildAuthDiag_(verifiedGmail, false, '', adminInfo);
      return {
        ok: true,
        success: true,
        needsOnboarding: true,
        gmail: verifiedGmail,
        suggestedName: verified.googleName || verifiedGmail.split('@')[0],
        role: 'user',
        authDiag: pendingDiag,
      };
    }

    var userDiag = buildAuthDiag_(verifiedGmail, false, existing.sheetName, adminInfo);
    var issued = issueSessionForUser_(ss, existing);
    appendAuditLog_('login', existing.sheetName, 'ok', 'user_google_signin', { gmail: verifiedGmail, role: 'user' });
    return Object.assign({ ok: true, success: true, needsOnboarding: false, authDiag: userDiag }, issued);
  });
}

function handleAuthCompleteOnboarding_(payload) {
  var p = payload || {};
  var verified = verifyGoogleIdToken_(p.idToken || p.credential || '');
  var verifiedGmail = normalizeEmail_(verified.gmail);
  var displayName = sanitizeDisplayName_(p.displayName || p.name || '');
  var adminInfo = getAdminResolutionInfo_();
  var adminMatchedByEmail = adminInfo.emails.some(function (em) { return constantTimeEqualStr_(verifiedGmail, em); });

  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    }
    var found = findAppUserByGmail_(ss, verifiedGmail, true);
    var existing = found.row;
    var isAdmin = adminMatchedByEmail || Boolean(existing && existing.role === 'admin');

    if (isAdmin) {
      var adminDiag = buildAuthDiag_(verifiedGmail, true, APP_CONFIG.SHEET_NAME, adminInfo);
      var adminIssued = issueSessionForUser_(ss, {
        gmail: verifiedGmail,
        displayName: displayName || (existing && existing.displayName) || verified.googleName || 'Admin',
        role: 'admin',
        status: 'Active',
        sheetName: APP_CONFIG.SHEET_NAME,
        proxyAllowed: true,
      });
      return Object.assign({ ok: true, success: true, needsOnboarding: false, authDiag: adminDiag }, adminIssued);
    }

    if (existing && existing.status === 'Blocked') {
      throw makeError_('Access restricted by admin.', 'blocked', 403);
    }

    var targetSheetName = (existing && existing.sheetName) || provisionUserWatchlistTab_(ss, displayName, verifiedGmail);
    var userDiag = buildAuthDiag_(verifiedGmail, false, targetSheetName, adminInfo);

    var issued = issueSessionForUser_(ss, {
      gmail: verifiedGmail,
      displayName: displayName,
      role: 'user',
      status: 'Active',
      sheetName: targetSheetName,
    });
    return Object.assign({ ok: true, success: true, needsOnboarding: false, authDiag: userDiag }, issued);
  });
}

function handleAuthSignOut_(e, payload) {
  var token = extractSessionToken_(e, payload);
  if (!token) return { ok: true, success: true };
  var hash = sha256Hex_(token);
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return { ok: true, success: true };
    var found = findAppUserBySessionHash_(ss, hash);
    if (found.row && found.sheet) {
      writeAppUserRow_(found.sheet, found.row.rowNumber, Object.assign({}, found.row, {
        sessionHash: '',
        sessionExpiresAt: '',
        lastActiveAt: new Date().toISOString(),
      }));
    }
    return { ok: true, success: true };
  });
}

var USER_PRESENCE_CACHE_TTL_SEC_ = 21600; // 6h in CacheService (zero Sheet writes per heartbeat)
var USER_PRESENCE_ONLINE_MS_ = 120000;    // 2 min active window

function presenceCacheKey_(gmail) {
  return 'omniverse:presence:' + sha256Hex_(normalizeEmail_(gmail)).slice(0, 16);
}

function readPresenceMap_(users) {
  var out = {};
  var list = Array.isArray(users) ? users : [];
  if (!list.length) return out;
  var cache = null;
  try {
    if (typeof CacheService !== 'undefined') cache = CacheService.getScriptCache();
  } catch (_cErr) { cache = null; }
  if (!cache) return out;
  try {
    var keyToEmail = {};
    var keys = [];
    for (var i = 0; i < list.length; i++) {
      var em = normalizeEmail_(list[i] && list[i].gmail);
      if (!em) continue;
      var k = presenceCacheKey_(em);
      if (!keyToEmail[k]) {
        keyToEmail[k] = em;
        keys.push(k);
      }
    }
    if (!keys.length) return out;
    var rawMap = (typeof cache.getAll === 'function') ? cache.getAll(keys) : null;
    if (rawMap && typeof rawMap === 'object') {
      for (var rk in rawMap) {
        if (!Object.prototype.hasOwnProperty.call(rawMap, rk) || !rawMap[rk]) continue;
        try {
          var parsed = JSON.parse(rawMap[rk]);
          if (parsed && typeof parsed === 'object' && keyToEmail[rk]) out[keyToEmail[rk]] = parsed;
        } catch (_pErr) {}
      }
      return out;
    }
    for (var j = 0; j < keys.length; j++) {
      var val = cache.get(keys[j]);
      if (!val) continue;
      try {
        var p2 = JSON.parse(val);
        if (p2 && typeof p2 === 'object') out[keyToEmail[keys[j]]] = p2;
      } catch (_pErr2) {}
    }
  } catch (_rErr) {}
  return out;
}

function enrichUsersWithPresence_(users) {
  var list = Array.isArray(users) ? users : [];
  var pMap = readPresenceMap_(list);
  var now = Date.now();
  return list.map(function (u) {
    if (!u || typeof u !== 'object') return u;
    var em = normalizeEmail_(u.gmail);
    var p = em ? pMap[em] : null;
    var fallbackTs = Date.parse(u.lastActiveAt || '') || 0;
    var lastSeenAt = (p && Number(p.lastSeenAt) > 0) ? Number(p.lastSeenAt) : fallbackTs;
    var isVis = p ? (p.visible !== false) : false;
    var isOnline = Boolean(p && isVis && lastSeenAt > 0 && (now - lastSeenAt) <= USER_PRESENCE_ONLINE_MS_);
    return Object.assign({}, u, {
      lastSeenAt: lastSeenAt,
      isOnline: isOnline,
      presenceVisible: isVis,
    });
  });
}

function pingUserPresence(visible) {
  var me = requireUser_('pingUserPresence');
  var isVis = visible !== false;
  var now = Date.now();
  var key = presenceCacheKey_(me.gmail);
  try {
    if (typeof CacheService !== 'undefined') {
      var cache = CacheService.getScriptCache();
      var ts = now;
      if (!isVis) {
        var prevRaw = cache.get(key);
        if (prevRaw) {
          try {
            var prev = JSON.parse(prevRaw);
            if (prev && Number(prev.lastSeenAt) > 0) ts = Number(prev.lastSeenAt);
          } catch (_pe) {}
        }
      }
      cache.put(key, JSON.stringify({ lastSeenAt: ts, visible: isVis }), USER_PRESENCE_CACHE_TTL_SEC_);
      return { ok: true, success: true, lastSeenAt: ts, isOnline: isVis };
    }
  } catch (_cErr) {}
  return { ok: true, success: true, lastSeenAt: now, isOnline: isVis };
}

function touchUserLastActiveThrottled_(sheet, row) {
  if (!sheet || !row) return;
  try {
    var cacheKey = 'omniverse:lastactive:' + sha256Hex_(row.gmail).slice(0, 16);
    if (typeof CacheService !== 'undefined') {
      var cache = CacheService.getScriptCache();
      if (cache.get(cacheKey)) return;
      cache.put(cacheKey, '1', 300);
    }
    var nowIso = new Date().toISOString();
    sheet.getRange(row.rowNumber, 13).setValue(nowIso);
  } catch (_err) {}
}

function getKnownSeriesEpisodeCap_(title) {
  var s = String(title || '').trim().toLowerCase();
  if (/^naruto[\s:]*shippuden\b/.test(s)) return 500;
  if (s === 'naruto' || /^naruto\s+(?:season|s\d|\()/.test(s)) return 220;
  if (/^bleach\b/.test(s) && !/thousand[- ]year/.test(s)) return 366;
  if (/^fullmetal alchemist[:\s]+brotherhood\b/.test(s)) return 64;
  if (/^death note\b/.test(s)) return 37;
  return 0;
}

function sanitizePresenceEpLabel_(animeTitle, epLabel, rowMeta) {
  var raw = String(epLabel || '').trim();
  if (!raw) return '';
  if (rowMeta && rowMeta.isFranchiseRollup) return raw;
  var m = raw.match(/^(?:Ep\s*)?(\d+)(?:\s*\/\s*(\d+))?$/i);
  if (!m) return raw;
  var cur = parseInt(m[1], 10);
  var tot = m[2] ? parseInt(m[2], 10) : 0;
  var cap = getKnownSeriesEpisodeCap_(animeTitle);
  var metaCur = rowMeta && Number(rowMeta.currentEpisode) > 0 ? Math.floor(Number(rowMeta.currentEpisode)) : 0;
  var metaTot = rowMeta && Number(rowMeta.totalEpisodes) > 0 ? Math.floor(Number(rowMeta.totalEpisodes)) : 0;
  if (metaCur > 0 && (!cap || metaCur <= cap)) cur = metaCur;
  if (metaTot > 0 && (!cap || metaTot <= cap)) tot = metaTot;
  if (cap > 0) {
    if (tot > cap) tot = cap;
    if (cur > cap) cur = (metaCur > 0 && metaCur <= cap) ? metaCur : cap;
  }
  if (tot > 0 && cur > tot) cur = tot;
  return 'Ep ' + Math.max(0, cur) + (tot > 0 ? ' / ' + tot : '');
}

function recordUserWatchingActivity_(animeTitle, epLabel, rowMeta) {
  try {
    if (!AUTH_CONTEXT_ || !AUTH_CONTEXT_.gmail || AUTH_CONTEXT_.gmail === 'admin') return;
    var cleanTitle = String(animeTitle || '').trim();
    if (!cleanTitle) return;
    var cleanEp = sanitizePresenceEpLabel_(cleanTitle, epLabel, rowMeta);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return;
    var found = findAppUserByGmail_(ss, AUTH_CONTEXT_.gmail, false);
    if (!found.row || !found.sheet) return;
    var nowIso = new Date().toISOString();
    found.sheet.getRange(found.row.rowNumber, 7, 1, 3).setValues([[cleanTitle, cleanEp, nowIso]]);
    found.sheet.getRange(found.row.rowNumber, 13).setValue(nowIso);
  } catch (_err) {}
}

function repairStalePresenceLabels() {
  var admin = requireAdmin_('repairStalePresenceLabels');
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
    var reg = readAppUsersRows_(ss, false);
    var repaired = [];
    for (var i = 0; i < reg.rows.length; i++) {
      var u = reg.rows[i];
      if (!u || !u.currentAnime || !u.currentEpLabel) continue;
      var sanitized = sanitizePresenceEpLabel_(u.currentAnime, u.currentEpLabel, null);
      if (sanitized !== u.currentEpLabel) {
        reg.sheet.getRange(u.rowNumber, 8).setValue(sanitized);
        repaired.push({ gmail: u.gmail, anime: u.currentAnime, before: u.currentEpLabel, after: sanitized });
      }
    }
    appendAuditLog_('repairStalePresenceLabels', 'app_users', 'ok', 'repaired=' + repaired.length, admin);
    return { ok: true, success: true, repairedCount: repaired.length, repaired: repaired };
  });
}

function enforceWriteRateLimit_(action) {
  if (!RATE_LIMITED_WRITE_ACTIONS_[action]) return;
  try {
    if (typeof CacheService === 'undefined') return;
    var cache = CacheService.getScriptCache();
    var uk = getCurrentUserKey_();
    var bucket = Math.floor(Date.now() / ((APP_CONFIG.WRITE_RATE_LIMIT_WINDOW_SEC || 60) * 1000));
    var key = 'omniverse:rl:' + uk + ':' + bucket;
    var maxWrites = isCurrentUserAdmin_()
      ? (APP_CONFIG.WRITE_RATE_LIMIT_MAX || 30) * 2
      : (APP_CONFIG.WRITE_RATE_LIMIT_MAX || 30);
    var cur = parseInt(cache.get(key) || '0', 10) || 0;
    if (cur >= maxWrites) {
      throw makeError_(
        'Too many updates in a short time. Please wait a moment and retry.',
        'rate_limited',
        429
      );
    }
    cache.put(key, String(cur + 1), APP_CONFIG.WRITE_RATE_LIMIT_WINDOW_SEC || 60);
  } catch (err) {
    if (err && err.code === 'rate_limited') throw err;
  }
}

function resolveRequestAuth_(e, payloadOrParams, action) {
  if (PUBLIC_AUTH_ACTIONS_[action]) {
    return null;
  }

  var sessionToken = extractSessionToken_(e, payloadOrParams);
  if (sessionToken) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    }
    var sessionHash = sha256Hex_(sessionToken);
    var found = findAppUserBySessionHash_(ss, sessionHash);
    if (!found.row) {
      throw makeError_('Session invalid or revoked. Please sign in again.', 'session_expired', 403);
    }
    var userRow = found.row;
    var isAdmin = isAdminEmail_(userRow.gmail);
    if (!isAdmin && userRow.status === 'Blocked') {
      // Immediately clear sessionHash so any active or copied token dies permanently
      try {
        writeAppUserRow_(found.sheet, userRow.rowNumber, Object.assign({}, userRow, {
          sessionHash: '',
          sessionExpiresAt: '',
          lastActiveAt: new Date().toISOString(),
        }));
      } catch (_clrErr) {}
      throw makeError_('Access restricted by admin.', 'blocked', 403);
    }
    var expMs = Date.parse(userRow.sessionExpiresAt || '');
    if (!expMs || !isFinite(expMs) || expMs <= Date.now()) {
      throw makeError_('Session expired. Please sign in again.', 'session_expired', 403);
    }
    // Auto-repair any drifted admin row in App Users back to master 'Anime Watchlist'
    if (
      isAdmin &&
      (userRow.role !== 'admin' ||
        userRow.status !== 'Active' ||
        userRow.sheetName !== APP_CONFIG.SHEET_NAME ||
        !userRow.proxyAllowed)
    ) {
      try {
        userRow = Object.assign({}, userRow, {
          role: 'admin',
          status: 'Active',
          sheetName: APP_CONFIG.SHEET_NAME,
          proxyAllowed: true,
          lastActiveAt: new Date().toISOString(),
        });
        writeAppUserRow_(found.sheet, userRow.rowNumber, userRow);
      } catch (_repairErr) {}
    } else {
      touchUserLastActiveThrottled_(found.sheet, userRow);
    }

    var resolvedSheetName = isAdmin ? APP_CONFIG.SHEET_NAME : userRow.sheetName;
    if (!resolvedSheetName) {
      throw makeError_('User watchlist tab is not provisioned.', 'forbidden', 403);
    }
    var sessionDiag = buildAuthDiag_(userRow.gmail, isAdmin, resolvedSheetName, getAdminResolutionInfo_(ss));
    return {
      authenticated: true,
      method: 'google_session',
      gmail: userRow.gmail,
      displayName: userRow.displayName || userRow.gmail.split('@')[0],
      role: isAdmin ? 'admin' : 'user',
      status: 'Active',
      proxyAllowed: isAdmin ? true : Boolean(userRow.proxyAllowed),
      sheetName: resolvedSheetName,
      moviesSheetName: buildUserMoviesSheetName_(resolvedSheetName),
      userKey: isAdmin ? 'admin' : sha256Hex_(userRow.gmail).slice(0, 12),
      authDiag: sessionDiag,
    };
  }

  // Backward-compatible MOBILE_API_KEY path (always resolves strictly to Admin)
  var propKey = APP_CONFIG.MOBILE_API_KEY_PROP || 'MOBILE_API_KEY';
  var configuredKey = '';
  try {
    if (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function') {
      configuredKey = String(PropertiesService.getScriptProperties().getProperty(propKey) || '').trim();
    }
  } catch (_err) {}

  var providedKey = extractMobileApiKey_(e, payloadOrParams);
  if (configuredKey) {
    if (!providedKey) {
      throw makeError_('Unauthorized: sign in with Google or provide MOBILE_API_KEY.', 'unauthorized', 401);
    }
    if (!constantTimeEqualStr_(providedKey, configuredKey)) {
      throw makeError_('Forbidden: invalid API key.', 'forbidden', 403);
    }
    return {
      authenticated: true,
      method: 'mobile_api_key',
      gmail: getAdminEmail_() || 'admin',
      displayName: 'Admin',
      role: 'admin',
      status: 'Active',
      sheetName: APP_CONFIG.SHEET_NAME,
      moviesSheetName: APP_CONFIG.MOVIES_SHEET_NAME || 'Movies Watchlist',
      userKey: 'admin',
    };
  }

  // If GOOGLE_CLIENT_ID is set (multi-user mode) without MOBILE_API_KEY, require Google Sign-In
  if (getConfiguredGoogleClientIds_().length > 0) {
    throw makeError_('Unauthorized: please sign in with Google.', 'unauthorized', 401);
  }

  return {
    authenticated: true,
    method: 'open_dev',
    gmail: getAdminEmail_() || 'admin',
    displayName: 'Admin',
    role: 'admin',
    status: 'Active',
    sheetName: APP_CONFIG.SHEET_NAME,
    moviesSheetName: APP_CONFIG.MOVIES_SHEET_NAME || 'Movies Watchlist',
    userKey: 'admin',
  };
}

function listAppUsers() {
  requireAdmin_('listAppUsers');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
  }
  var reg = readAppUsersRows_(ss, true);
  var users = enrichUsersWithPresence_(reg.rows.map(sanitizePublicUser_));
  var activeCount = 0;
  var blockedCount = 0;
  for (var i = 0; i < users.length; i++) {
    if (users[i].status === 'Blocked') blockedCount += 1;
    else activeCount += 1;
  }
  var duplicateAdminTabs = [];
  try {
    duplicateAdminTabs = findDuplicateAdminWatchlistTabs_(ss, getAdminEmails_(), reg.rows);
  } catch (_dupListErr) {}
  return {
    ok: true,
    success: true,
    sheetName: APP_CONFIG.APP_USERS_SHEET_NAME || 'App Users',
    users: users,
    totalCount: users.length,
    activeCount: activeCount,
    blockedCount: blockedCount,
    duplicateAdminTabs: duplicateAdminTabs,
  };
}

function setUserProxyAccess(gmail, allowed) {
  requireAdmin_('setUserProxyAccess');
  invalidateAdminBundleCache_();
  var targetEmail = normalizeEmail_(gmail);
  if (!targetEmail || targetEmail.indexOf('@') === -1) {
    throw makeError_('Provide a valid user Gmail address.', 'validation_rule_error', 422);
  }
  var flag = parseBoolFlag_(allowed, Boolean(allowed));
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    var found = findAppUserByGmail_(ss, targetEmail, true);
    if (!found.row) throw makeError_("User '" + targetEmail + "' not found in App Users.", 'not_found', 404);
    var updated = Object.assign({}, found.row, {
      proxyAllowed: found.row.role === 'admin' ? true : flag,
      lastActiveAt: new Date().toISOString(),
    });
    writeAppUserRow_(found.sheet, found.row.rowNumber, updated);
    appendAuditLog_('forceSignOutUser', targetEmail, 'ok', 'session_revoked');
    return {
      ok: true,
      success: true,
      user: sanitizePublicUser_(updated),
      message: 'Cloudflare Proxy access for ' + targetEmail + ' set to ' + (updated.proxyAllowed ? 'ON' : 'OFF') + '.',
    };
  });
}

function forceSignOutUser(gmail) {
  requireAdmin_('forceSignOutUser');
  invalidateAdminBundleCache_();
  var targetEmail = normalizeEmail_(gmail);
  if (!targetEmail || targetEmail.indexOf('@') === -1) {
    throw makeError_('Provide a valid user Gmail address.', 'validation_rule_error', 422);
  }
  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    var found = findAppUserByGmail_(ss, targetEmail, true);
    if (!found.row) throw makeError_("User '" + targetEmail + "' not found in App Users.", 'not_found', 404);
    var updated = Object.assign({}, found.row, {
      sessionHash: '',
      sessionExpiresAt: '',
      lastActiveAt: new Date().toISOString(),
    });
    writeAppUserRow_(found.sheet, found.row.rowNumber, updated);
    appendAuditLog_('forceSignOutUser', targetEmail, 'ok', 'session_revoked');
    return {
      ok: true,
      success: true,
      user: sanitizePublicUser_(updated),
      message: 'Forced sign-out for ' + targetEmail + ' (account stays Active, tab preserved).',
    };
  });
}

function peekUserWatchlist(gmail) {
  requireAdmin_('peekUserWatchlist');
  var targetEmail = normalizeEmail_(gmail);
  if (!targetEmail || targetEmail.indexOf('@') === -1) {
    throw makeError_('Provide a valid user Gmail address.', 'validation_rule_error', 422);
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
  var found = findAppUserByGmail_(ss, targetEmail, false);
  if (!found.row) throw makeError_("User '" + targetEmail + "' not found in App Users.", 'not_found', 404);
  var tabName = found.row.role === 'admin' ? APP_CONFIG.SHEET_NAME : found.row.sheetName;
  var sheet = tabName ? ss.getSheetByName(tabName) : null;
  if (!sheet) {
    return { ok: true, success: true, user: sanitizePublicUser_(found.row), sheetName: tabName || '', records: [] };
  }
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var values = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 16).getDisplayValues();
  var records = [];
  for (var i = 0; i < numRows; i++) {
    try {
      var rec = rowToRecord_(OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i, values[i], b9Rules);
      if (rec) records.push(rec);
    } catch (_rErr) {}
  }
  appendAuditLog_('view_as', targetEmail, 'ok', 'read_only_peek:' + tabName);
  return {
    ok: true,
    success: true,
    readOnly: true,
    user: sanitizePublicUser_(found.row),
    sheetName: tabName,
    records: records,
  };
}

function getAdminActivityFeed() {
  requireAdmin_('getAdminActivityFeed');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
  var reg = readAppUsersRows_(ss, true);
  var items = enrichUsersWithPresence_(reg.rows.map(sanitizePublicUser_))
    .filter(function (u) { return Boolean(u.currentAnime || u.lastWatchingAt || u.lastActiveAt || u.lastSeenAt); })
    .sort(function (a, b) {
      var ta = Math.max(Number(a.lastSeenAt) || 0, Date.parse(a.lastWatchingAt || a.lastActiveAt || '') || 0);
      var tb = Math.max(Number(b.lastSeenAt) || 0, Date.parse(b.lastWatchingAt || b.lastActiveAt || '') || 0);
      return tb - ta;
    });
  return {
    ok: true,
    success: true,
    activity: items,
    fetched_at: new Date().toISOString(),
  };
}

function setUserAccessStatus(gmail, status) {
  requireAdmin_('setUserAccessStatus');
  invalidateAdminBundleCache_();
  var targetEmail = normalizeEmail_(gmail);
  if (!targetEmail || targetEmail.indexOf('@') === -1) {
    throw makeError_('Provide a valid user Gmail address.', 'validation_rule_error', 422);
  }
  var cleanStatus = String(status || '').trim().toLowerCase();
  if (cleanStatus !== 'active' && cleanStatus !== 'blocked') {
    throw makeError_("Status must be 'Active' or 'Blocked'.", 'validation_rule_error', 422);
  }
  var normalizedStatus = cleanStatus === 'blocked' ? 'Blocked' : 'Active';
  if (normalizedStatus === 'Blocked' && isAdminEmail_(targetEmail)) {
    throw makeError_('Admin account cannot be blocked.', 'validation_rule_error', 422);
  }

  return withScriptLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
    }
    var found = findAppUserByGmail_(ss, targetEmail, true);
    if (!found.row) {
      throw makeError_("User '" + targetEmail + "' not found in App Users.", 'not_found', 404);
    }
    if (found.row.role === 'admin' && normalizedStatus === 'Blocked') {
      throw makeError_('Admin account cannot be blocked.', 'validation_rule_error', 422);
    }

    // Block clears sessionHash immediately (kills active/copied tokens) WITHOUT deleting user's tab
    var updatedRec = Object.assign({}, found.row, {
      status: normalizedStatus,
      sessionHash: normalizedStatus === 'Blocked' ? '' : found.row.sessionHash,
      sessionExpiresAt: normalizedStatus === 'Blocked' ? '' : found.row.sessionExpiresAt,
      lastActiveAt: new Date().toISOString(),
    });
    writeAppUserRow_(found.sheet, found.row.rowNumber, updatedRec);
    appendAuditLog_('setUserAccessStatus', targetEmail, 'ok', 'status=' + normalizedStatus);
    return {
      ok: true,
      success: true,
      user: sanitizePublicUser_(updatedRec),
      message:
        normalizedStatus === 'Blocked'
          ? 'Blocked ' + targetEmail + ' and revoked active sessions (tab preserved).'
          : 'Unblocked ' + targetEmail + '. Previous watchlist tab access restored.',
    };
  });
}

/**
 * Serves the existing HTML tracker when visited directly in a browser, OR
 * returns structured JSON when `?mode=json` or `?action=...` is provided.
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var wantsJson = String(params.mode || '').toLowerCase() === 'json' || Boolean(params.action);
  if (wantsJson) {
    var prevCtx = AUTH_CONTEXT_;
    var prevAction = CURRENT_ACTION_;
    try {
      var action = String(params.action || 'diagnostics').trim();
      CURRENT_ACTION_ = action;
      AUTH_CONTEXT_ = resolveRequestAuth_(e, params, action);
      if (AUTH_CONTEXT_ && AUTH_CONTEXT_.role === 'admin' && params && typeof params === 'object') {
        delete params.sheetName;
        delete params.sheet_name;
      }
      if (ADMIN_ONLY_ACTIONS_[action]) requireAdmin_(action);
      enforceWriteRateLimit_(action);
      if (action === 'authSignOut') {
        return jsonOutput_(handleAuthSignOut_(e, params));
      }
      return jsonOutput_(dispatchAction_(action, params));
    } catch (err) {
      return jsonErrorOutput_(err);
    } finally {
      AUTH_CONTEXT_ = prevCtx;
      CURRENT_ACTION_ = prevAction;
    }
  }
  return renderHtmlTracker_(e);
}

/**
 * JSON/Form POST bridge consumed by Python FastAPI backend and Capacitor mobile app.
 */
function doPost(e) {
  var prevCtx = AUTH_CONTEXT_;
  var prevAction = CURRENT_ACTION_;
  try {
    var payload = parsePostPayload_(e);
    var action = String(payload.action || '').trim();
    if (!action) {
      throw makeError_("Missing required 'action' field in POST payload.", 'validation_rule_error', 422);
    }
    CURRENT_ACTION_ = action;
    AUTH_CONTEXT_ = resolveRequestAuth_(e, payload, action);
    if (AUTH_CONTEXT_ && AUTH_CONTEXT_.role === 'admin' && payload && typeof payload === 'object') {
      delete payload.sheetName;
      delete payload.sheet_name;
    }
    if (ADMIN_ONLY_ACTIONS_[action]) requireAdmin_(action);
    enforceWriteRateLimit_(action);
    if (action === 'authSignOut') {
      return jsonOutput_(handleAuthSignOut_(e, payload));
    }
    return jsonOutput_(dispatchAction_(action, payload));
  } catch (err) {
    return jsonErrorOutput_(err);
  } finally {
    AUTH_CONTEXT_ = prevCtx;
    CURRENT_ACTION_ = prevAction;
  }
}

function renderHtmlTracker_(e) {
  try {
    var out = HtmlService.createHtmlOutputFromFile('Index')
      .setTitle('Anime Tracker — Lucifer Omniverse')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
    if (APP_ICON_URL && typeof out.setFaviconUrl === 'function') {
      out.setFaviconUrl(APP_ICON_URL);
    }
    return out;
  } catch (_missingHtml) {
    var html =
      '<!doctype html><html><body style="font-family:sans-serif;background:#0b0f17;color:#e2e8f0;padding:24px;">' +
      '<h2>lucifer_omniverse Apps Script Bridge Active</h2>' +
      '<p>Use <code>?mode=json&amp;action=diagnostics</code> for JSON diagnostics or connect your Python UI via <code>APPS_SCRIPT_WEB_APP_URL</code>.</p>' +
      '</body></html>';
    var fallbackOut = HtmlService.createHtmlOutput(html)
      .setTitle('lucifer_omniverse Bridge')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    if (APP_ICON_URL && typeof fallbackOut.setFaviconUrl === 'function') {
      fallbackOut.setFaviconUrl(APP_ICON_URL);
    }
    return fallbackOut;
  }
}

function parsePostPayload_(e) {
  var body = {};
  try {
    if (e && e.postData && e.postData.contents) {
      var contentType = String(e.postData.type || '').toLowerCase();
      var raw = String(e.postData.contents || '').replace(/^\uFEFF/, '').trim();
      if (raw) {
        var looksJsonObject = raw.charAt(0) === '{';
        var isJsonType = contentType.indexOf('application/json') !== -1;
        var isPlainType = contentType.indexOf('text/plain') !== -1;
        if (looksJsonObject || isJsonType || (isPlainType && looksJsonObject)) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            body = parsed;
          } else {
            throw makeError_('POST JSON payload must be an object.', 'validation_rule_error', 422);
          }
        } else if (e.parameter && e.parameter.payload) {
          body = JSON.parse(String(e.parameter.payload));
        }
      }
    }
    if ((!body || Object.keys(body).length === 0) && e && e.parameter) {
      if (e.parameter.payload) {
        body = JSON.parse(String(e.parameter.payload));
      } else {
        body = Object.assign({}, e.parameter);
      }
    }
  } catch (parseErr) {
    if (parseErr && parseErr.code) throw parseErr;
    throw makeError_('Invalid JSON payload in POST body: ' + parseErr.message, 'validation_rule_error', 422);
  }
  return body || {};
}

function dispatchAction_(action, payload) {
  var args = Array.isArray(payload && payload.args) ? payload.args : null;
  var argObj = function () {
    return (args && args[0] && typeof args[0] === 'object') ? args[0] : (payload || {});
  };
  switch (action) {
    case 'getAuthConfig':
      return handleGetAuthConfig_();
    case 'authGoogleSignIn':
    case 'googleSignIn':
      return handleAuthGoogleSignIn_(argObj());
    case 'authCompleteOnboarding':
    case 'completeOnboarding':
      return handleAuthCompleteOnboarding_(argObj());
    case 'authMe':
    case 'getSessionInfo':
      return {
        ok: true,
        success: true,
        user: AUTH_CONTEXT_
          ? {
              gmail: AUTH_CONTEXT_.gmail,
              displayName: AUTH_CONTEXT_.displayName,
              role: AUTH_CONTEXT_.role,
              status: AUTH_CONTEXT_.status,
              sheetName: AUTH_CONTEXT_.sheetName,
            }
          : { gmail: getAdminEmail_() || 'admin', displayName: 'Admin', role: 'admin', status: 'Active', sheetName: APP_CONFIG.SHEET_NAME },
      };
    case 'listAppUsers':
    case 'getUsers':
      return listAppUsers();
    case 'setUserAccessStatus':
      return setUserAccessStatus(
        args ? args[0] : (payload && payload.gmail),
        args ? args[1] : (payload && payload.status)
      );
    case 'setUserProxyAccess':
      return setUserProxyAccess(
        args ? args[0] : (payload && payload.gmail),
        args ? args[1] : (payload && payload.proxyAllowed !== undefined ? payload.proxyAllowed : payload && payload.allowed)
      );
    case 'forceSignOutUser':
      return forceSignOutUser(args ? args[0] : (payload && payload.gmail));
    case 'peekUserWatchlist':
      return peekUserWatchlist(args ? args[0] : (payload && payload.gmail));
    case 'getAdminActivityFeed':
      return getAdminActivityFeed();
    case 'pingUserPresence':
      return pingUserPresence(args ? args[0] : (payload && payload.visible));
    case 'runSecuritySelfTest':
      return runSecuritySelfTest();
    case 'checkPlayerHost':
      return {
        ok: true,
        allowed: isAllowedPlayerHost_(args ? args[0] : (payload && payload.url)),
      };
    case 'getGlobalSettings':
      return getGlobalSettings();
    case 'saveGlobalSettings':
      return saveGlobalSettings(args ? args[0] : payload);
    case 'getPublicSettings':
      return { ok: true, success: true, settings: getPublicGlobalSettings_() };
    case 'submitUserFeedback':
      return submitUserFeedback(args ? args[0] : payload);
    case 'listFeedback':
    case 'getFeedback':
      return listFeedback();
    case 'updateFeedbackStatus':
      return updateFeedbackStatus(
        args ? args[0] : (payload && payload.id),
        args ? args[1] : (payload && payload.status),
        args ? args[2] : (payload && payload.adminNote)
      );
    case 'deleteFeedback':
      return deleteFeedback(args ? args[0] : (payload && payload.id));
    case 'deduplicateAdminEntries':
      return deduplicateAdminEntries();
    case 'cleanupDuplicateAdminTabs':
      return cleanupDuplicateAdminTabs(
        args ? args[0] : (payload && payload.mode),
        args ? args[1] : (payload && payload.confirmed)
      );
    case 'getAuditLog':
      return getAuditLog(args ? args[0] : (payload && payload.limit));
    case 'getErrorLog':
      return getErrorLog(args ? args[0] : (payload && payload.limit));
    case 'getAdminDashboardBundle':
      return getAdminDashboardBundle(Boolean(args && args[0]));
    case 'getAdminDashboardStats':
      return getAdminDashboardStats();
    case 'exportUserWatchlistJson':
      return exportUserWatchlistJson(args ? args[0] : (payload && payload.gmail));
    case 'resetUserWatchlist':
      return resetUserWatchlist(args ? args[0] : (payload && payload.gmail), args ? args[1] : (payload && payload.confirmed));
    case 'archiveUserWatchlistTab':
      return archiveUserWatchlistTab(args ? args[0] : (payload && payload.gmail), args ? args[1] : (payload && payload.confirmed));
    case 'exportMyWatchlist':
      return exportMyWatchlist();
    case 'requestDeleteMyData':
      return requestDeleteMyData(args ? args[0] : (payload && payload.confirmed));
    case 'saveSocialSettings':
      return saveSocialSettings(args ? args[0] : (payload && payload.optIn));
    case 'getOptInLeaderboard':
      return getOptInLeaderboard();
    case 'getLeaderboard':
      return getLeaderboard(
        args ? args[0] : (payload && payload.period),
        args ? args[1] : (payload && payload.sortBy),
        args ? args[2] : (payload && payload.mode)
      );
    case 'syncVerifiedWatchSummary':
      return syncVerifiedWatchSummary(args ? args[0] : (payload && payload.summary ? payload.summary : payload));
    case 'wtCreateRoom':
      return wtCreateRoom(args ? args[0] : payload);
    case 'wtJoinRoom':
      return wtJoinRoom(args ? args[0] : (payload && payload.code));
    case 'wtSyncRoom':
      return wtSyncRoom(args ? args[0] : payload);
    case 'wtLeaveRoom':
      return wtLeaveRoom(args ? args[0] : (payload && payload.code));
    case 'getWeeklyDigestPreview':
      return getWeeklyDigestPreview();
    case 'getAndroidReleaseState':
      return getAndroidReleaseState();
    case 'publishCanaryRelease':
      return publishCanaryRelease(args ? args[0] : payload);
    case 'promoteCanaryToStable':
      return promoteCanaryToStable();
    case 'setStableVersion':
      return setStableVersion(args ? args[0] : payload);
    case 'rollbackStableVersion':
      return rollbackStableVersion(args ? args[0] : (payload && payload.versionCode));
    case 'syncGitHubReleases':
      return syncGitHubReleases();
    case 'clearCanaryRelease':
      return clearCanaryRelease();
    case 'repairStalePresenceLabels':
      return repairStalePresenceLabels();
    case 'discoverGetSnapshot':
      return discoverGetSnapshot(false);
    case 'discoverGetGenre':
      return discoverGetGenre(args ? args[0] : (payload && payload.genre));
    case 'recordTasteSignals':
      return recordTasteSignals(args ? args[0] : (payload && payload.signals ? payload.signals : payload));
    case 'getPersonalizedDashboardFeed':
      return getPersonalizedDashboardFeed(Boolean(args ? args[0] : (payload && payload.forceRefresh)));
    case 'runTasteRefreshNow':
      return runTasteRefreshNow();
    case 'installMidnightTasteTrigger':
      return installMidnightTasteTrigger();
    case 'getTasteRefreshStatus':
      return getTasteRefreshStatus();
    case 'getCloudflareWorkerUsage':
      return getCloudflareWorkerUsage(Boolean(args && args[0]));
    case 'refreshUserTasteForAnime':
      return refreshUserTasteForAnime(
        args ? args[0] : (payload && payload.animeTitle),
        args ? args[1] : (payload && payload.genres)
      );
    case 'ping':
    case 'mobilePing':
      return {
        ok: true,
        success: true,
        app: 'Lucifer Omniverse',
        authenticated: true,
        role: AUTH_CONTEXT_ ? AUTH_CONTEXT_.role : 'admin',
        sheetName: AUTH_CONTEXT_ ? AUTH_CONTEXT_.sheetName : APP_CONFIG.SHEET_NAME,
        timestamp: new Date().toISOString(),
      };
    case 'bootstrap':
    case 'getData':
    case 'getAppBootstrapData':
      return handleBootstrap_(argObj());
    case 'getOmniverseWebAppBootstrap':
      return getOmniverseWebAppBootstrap();
    case 'getStats':
      return handleGetStats_();
    case 'getById':
      return handleGetById_(argObj());
    case 'diagnostics':
      return handleDiagnostics_();
    case 'runBackendDiagnostics':
    case 'omniverseDiagnostics':
      return omniverseDiagnostics();
    case 'searchKitsu':
    case 'omniverseSearchKitsu':
      return handleSearchKitsu_(args ? { q: args[0], limit: args[1] } : payload);
    case 'watchSearch':
    case 'watchSearchAnime':
      return watchSearchAnime(
        args ? args[0] : (payload.q || payload.query || ''),
        args ? args[1] : payload.limit
      );
    case 'watchEpisodes':
    case 'watchGetEpisodes':
      return watchGetEpisodes(
        args ? args[0] : (payload.slug || ''),
        args ? args[1] : (payload.title || ''),
        args && args[2] && typeof args[2] === 'object' ? args[2] : {
          requestedEpisode: payload.requestedEpisode,
          totalEpisodes: payload.totalEpisodes,
          sourceUrl: payload.sourceUrl,
        }
      );
    case 'watchResolve':
    case 'watchResolveEpisode':
      return watchResolveEpisode(
        args ? args[0] : (payload.slug || ''),
        args ? args[1] : (payload.episode || 1),
        args ? args[2] : (payload.audio || payload.audio_type || 'sub'),
        args ? args[3] : (payload.title || ''),
        args && args[4] && typeof args[4] === 'object' ? args[4] : {
          totalEpisodes: payload.totalEpisodes,
          sourceUrl: payload.sourceUrl,
        }
      );
    case 'add':
    case 'addAnime':
    case 'omniverseAddAnime':
      return withScriptLock_(function () {
        return handleAdd_(argObj());
      });
    case 'update':
    case 'updateAnime':
    case 'omniverseUpdateAnime':
      return withScriptLock_(function () {
        return handleUpdate_(argObj());
      });
    case 'delete':
    case 'deleteAnime':
    case 'omniverseDeleteAnime':
      return withScriptLock_(function () {
        return handleDelete_(argObj());
      });
    case 'enrich':
    case 'enrichAnimeMetadata':
    case 'omniverseEnrichAnime':
      return withScriptLock_(function () {
        var enrichPayload = args
          ? (typeof args[0] === 'object' ? args[0] : { rowNumber: args[0], expectedName: args[1] })
          : (payload || {});
        return handleEnrich_(enrichPayload);
      });
    case 'getCustomLists':
    case 'omniverseGetCustomLists':
      return handleGetCustomLists_();
    case 'setCustomTags':
    case 'omniverseSetCustomTags':
      return withScriptLock_(function () {
        return handleSetCustomTags_(argObj());
      });
    case 'checkReleases':
    case 'omniverseCheckReleases':
      return handleCheckReleases_(args ? args[0] : (payload && payload.items ? payload.items : payload));
    case 'importLibrary':
    case 'omniverseImportLibrary':
      return withScriptLock_(function () {
        return handleImportLibrary_(argObj());
      });
    case 'getMetadataIds':
    case 'omniverseGetMetadataIds':
      return handleGetMetadataIds_();
    case 'syncMetadataIds':
    case 'omniverseSyncMetadataIds':
      return withScriptLock_(function () {
        return handleSyncMetadataIds_(argObj());
      });
    case 'scanSheetHealth':
    case 'omniverseScanSheetHealth':
      return handleDiagnostics_();
    case 'fixSafeSheetIssues':
    case 'omniverseFixSafeSheetIssues':
      return withScriptLock_(function () {
        return handleFixSafeSheetIssues_(argObj());
      });
    case 'getDriveBackupStatus':
    case 'omniverseGetDriveBackupStatus':
      return getDriveBackupStatus_();
    case 'toggleDriveBackup':
    case 'omniverseToggleDailyDriveBackup':
      return toggleDailyDriveBackup_(Boolean(args ? args[0] : (payload && payload.enable)));
    case 'runDriveBackupNow':
    case 'omniverseRunDriveBackupNow':
      return withScriptLock_(function () {
        return runDailyDriveBackup();
      });
    case 'consolidateSeries':
    case 'consolidateMultiSeasonSeries':
    case 'omniverseConsolidateMultiSeasonSeries':
      return withScriptLock_(function () {
        return handleConsolidateMultiSeason_(argObj());
      });
    case 'getAnimeTrailer':
    case 'omniverseGetAnimeTrailer':
      return handleGetAnimeTrailer_(
        args ? args[0] : (payload && payload.title),
        args ? args[1] : (payload && payload.malId)
      );
    case 'getUserWatchState':
      return getUserWatchState();
    case 'saveUserWatchState':
      return saveUserWatchState(args ? args[0] : (payload && payload.state ? payload.state : payload));
    case 'getWatchProxyConfig':
      return getWatchProxyConfig();
    case 'saveWatchProxyConfig':
      return saveWatchProxyConfig(
        args ? args[0] : payload.proxyUrl,
        args ? args[1] : payload.proxyToken
      );
    case 'moviesBootstrap':
    case 'getMoviesBootstrapData':
      return getMoviesBootstrapData(argObj());
    case 'addMovie':
      return withScriptLock_(function () {
        return addMovie_(argObj());
      });
    case 'updateMovie':
      return withScriptLock_(function () {
        return updateMovie_(argObj());
      });
    case 'deleteMovie':
      return withScriptLock_(function () {
        return deleteMovie_(argObj());
      });
    case 'getMovieUserWatchState':
      return getMovieUserWatchState();
    case 'saveMovieUserWatchState':
      return saveMovieUserWatchState(args ? args[0] : (payload && payload.state ? payload.state : payload));
    case 'getMovieProviderConfig':
      return getMovieProviderConfig();
    case 'saveMovieProviderConfig':
      return saveMovieProviderConfig(
        args ? args[0] : (payload && payload.tmdbApiKey !== undefined ? payload.tmdbApiKey : payload)
      );
    case 'movieSearchCatalog':
      return movieSearchCatalog(
        args ? args[0] : (payload.q || payload.query || ''),
        args ? args[1] : payload.limit
      );
    case 'movieGetDetails':
      return movieGetDetails(
        args ? args[0] : (payload.tmdbId || payload.tmdb_id),
        args ? args[1] : (payload.mediaType || payload.media_type),
        args ? args[2] : payload.season
      );
    case 'movieResolveWatch':
      return movieResolveWatch(
        args ? args[0] : (payload.tmdbId || payload.tmdb_id),
        args ? args[1] : (payload.mediaType || payload.media_type),
        args ? args[2] : payload.season,
        args ? args[3] : payload.episode
      );
    default:
      throw makeError_("Unsupported action '" + action + "'.", 'validation_rule_error', 422);
  }
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    throw makeError_('Sheet is busy processing another update; retry in a moment.', 'optimistic_lock_conflict', 409);
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function getAnimeSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
  }
  // Strictly resolve target tab from server-side AUTH_CONTEXT_ (never client payload)
  var targetTab = OMNIVERSE_CONFIG.ANIME_SHEET_TAB;
  if (AUTH_CONTEXT_ && AUTH_CONTEXT_.role !== 'admin' && AUTH_CONTEXT_.sheetName) {
    targetTab = AUTH_CONTEXT_.sheetName;
  }
  var sheet = ss.getSheetByName(targetTab);
  if (!sheet) {
    throw makeError_(
      "Worksheet '" + targetTab + "' not found.",
      'configuration_error',
      503
    );
  }
  return { ss: ss, sheet: sheet };
}

function handleBootstrap_(options) {
  var bypassCache = Boolean(options && options.bypassCache);
  if (!bypassCache) {
    var cachedBoot = SheetCacheService.getBootstrap();
    if (cachedBoot && Array.isArray(cachedBoot.records)) {
      var cachedUws = reconcileUserWatchStateWithRecords_(getUserWatchState(), cachedBoot.records, scopedPropKey_(USER_WATCH_STATE_KEY));
      var cachedUser = AUTH_CONTEXT_
        ? {
            gmail: AUTH_CONTEXT_.gmail,
            displayName: AUTH_CONTEXT_.displayName,
            role: AUTH_CONTEXT_.role,
            status: AUTH_CONTEXT_.status,
            sheetName: AUTH_CONTEXT_.role === 'admin' ? OMNIVERSE_CONFIG.ANIME_SHEET_TAB : AUTH_CONTEXT_.sheetName,
          }
        : cachedBoot.user;
      var cachedDiag = (AUTH_CONTEXT_ && AUTH_CONTEXT_.authDiag)
        ? AUTH_CONTEXT_.authDiag
        : cachedBoot.authDiag;
      return Object.assign({}, cachedBoot, {
        cached: true,
        userWatchState: cachedUws,
        user: cachedUser,
        authDiag: cachedDiag,
      });
    }
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var kpis = readKpis_(sheet);
  var b9Formula = String(sheet.getRange('B9').getFormula() || '');
  var b9Rules = extractB9Rules_(b9Formula);

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var values = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 16).getDisplayValues();

  var records = [];
  var populatedRows = [];
  var skippedBadRows = [];
  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    try {
      var rec = rowToRecord_(rowNum, values[i], b9Rules);
      if (rec) {
        records.push(rec);
        populatedRows.push(rowNum);
      }
    } catch (rowParseErr) {
      skippedBadRows.push({
        row_number: rowNum,
        error: rowParseErr && rowParseErr.message ? rowParseErr.message : String(rowParseErr),
      });
    }
  }

  var customListsByKey = {};
  if (isCurrentUserAdmin_()) {
    try {
      customListsByKey = readCustomListsMap_(ctx.ss).byKey;
    } catch (_customErr) {
      customListsByKey = {};
    }
  }

  var metadataIdsByKey = {};
  if (isCurrentUserAdmin_()) {
    try {
      metadataIdsByKey = readMetadataIdsMap_(ctx.ss).byKey;
    } catch (_metaIdErr) {
      metadataIdsByKey = {};
    }
  }

  var adminInfo = getAdminResolutionInfo_(ctx.ss);
  var activeUser = AUTH_CONTEXT_
    ? {
        gmail: AUTH_CONTEXT_.gmail,
        displayName: AUTH_CONTEXT_.displayName,
        role: AUTH_CONTEXT_.role,
        status: AUTH_CONTEXT_.status,
        sheetName: AUTH_CONTEXT_.role === 'admin' ? OMNIVERSE_CONFIG.ANIME_SHEET_TAB : AUTH_CONTEXT_.sheetName,
      }
    : { gmail: adminInfo.primary || 'admin', displayName: 'Admin', role: 'admin', status: 'Active', sheetName: OMNIVERSE_CONFIG.ANIME_SHEET_TAB };
  var bootDiag = (AUTH_CONTEXT_ && AUTH_CONTEXT_.authDiag)
    ? AUTH_CONTEXT_.authDiag
    : buildAuthDiag_(activeUser.gmail, activeUser.role === 'admin', activeUser.sheetName, adminInfo);

  var reconciledUws = reconcileUserWatchStateWithRecords_(getUserWatchState(), records, scopedPropKey_(USER_WATCH_STATE_KEY));
  var result = {
    ok: true,
    domain: 'anime',
    kpis: kpis.summary,
    records: records,
    capacity: computeCapacity_(populatedRows),
    custom_lists: customListsByKey,
    metadata_ids: metadataIdsByKey,
    userWatchState: reconciledUws,
    user: activeUser,
    authDiag: bootDiag,
    row_warnings: skippedBadRows,
    b9_rules_count: b9Rules.length,
    fetched_at: new Date().toISOString(),
    cached: false,
  };
  SheetCacheService.setBootstrap(result);
  return result;
}

function handleGetStats_() {
  var boot = handleBootstrap_();
  return {
    ok: true,
    kpis: boot.kpis,
    capacity: boot.capacity,
    total_records: boot.records.length,
    fetched_at: boot.fetched_at,
  };
}

function handleGetById_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var rowVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var rec = rowToRecord_(rowNum, rowVals, b9Rules);
  if (!rec) {
    throw makeError_('Row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  return { ok: true, record: rec };
}

function handleAdd_(payload) {
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;

  var name = SeriesConsolidator_.normalizeNewSeriesName(String(payload.name || '').trim());
  if (!name) {
    throw makeError_('Anime name cannot be blank.', 'validation_rule_error', 422);
  }

  var status = normalizeStatus_(payload.status || 'Plan to Watch');
  var epNow = parseNonNegInt_(
    payload.episode_watching_now !== undefined ? payload.episode_watching_now : payload.currentEpisode,
    0
  );
  var epTotal = parseNonNegInt_(
    payload.episodes_in_season !== undefined ? payload.episodes_in_season : payload.totalEpisodes,
    0
  );
  validateBusinessRules_(status, epNow, epTotal);

  var ratingVal = parseOptionalRating_(payload.rating);
  var yearVal = parseOptionalYear_(payload.catalogue_release_year);

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();
  var normalizedNew = name.toLowerCase();
  var canonicalNew = SeriesConsolidator_.resolveCanonicalMeta(name, payload.catalogue_source_url || '');
  var emptyReserved = null;
  var emptyPrimary = null;

  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var existingName = String(colAVals[i][0] || '').trim();
    if (existingName) {
      var existingCanonical = SeriesConsolidator_.resolveCanonicalMeta(existingName, '');
      var isSameUnifiedSeries =
        existingName.toLowerCase() === normalizedNew ||
        (canonicalNew.canonicalKey &&
          existingCanonical.canonicalKey === canonicalNew.canonicalKey &&
          SeriesConsolidator_.shouldPreventDuplicateSeasonAdd(String(payload.name || ''), existingName));
      if (isSameUnifiedSeries) {
        throw makeError_(
          "Anime '" + existingName + "' already exists at row " + rowNum + '.',
          'duplicate_entry',
          409,
          { existing_row: rowNum, existing_name: existingName }
        );
      }
    } else if (rowNum >= OMNIVERSE_CONFIG.RESERVED_START_ROW && emptyReserved === null) {
      emptyReserved = rowNum;
    } else if (rowNum <= OMNIVERSE_CONFIG.PRIMARY_END_ROW && emptyPrimary === null) {
      emptyPrimary = rowNum;
    }
  }

  var targetRow = emptyReserved !== null ? emptyReserved : emptyPrimary;
  if (targetRow === null) {
    throw makeError_(
      'All ' + numRows + ' slots (rows ' + OMNIVERSE_CONFIG.FIRST_RECORD_ROW + '-' + OMNIVERSE_CONFIG.LAST_RECORD_ROW + ') are full.',
      'sheet_capacity_full',
      409
    );
  }

  // Initialize blank F/G formulas from row 9 templates BEFORE writing data
  ensureFGFormulas_(sheet, targetRow);
  ensureBlankMetadataHeaders_(sheet);

  // Write ONLY writable columns: A (1), C:E (3..5), H:P (8..16). NEVER touch B, F, or G.
  writeCellSafe_(sheet, targetRow, 1, name);
  sheet.getRange(targetRow, 3, 1, 3).setValues([[status, epNow, epTotal]]);
  sheet.getRange(targetRow, 8, 1, 9).setValues([[
    String(payload.genre || '').trim(),
    String(payload.platform || '').trim(),
    ratingVal,
    String(payload.notes || '').trim(),
    String(payload.franchise || '').trim(),
    sanitizeHttps_(payload.catalogue_poster_url),
    String(payload.catalogue_synopsis || '').trim(),
    yearVal,
    sanitizeHttps_(payload.catalogue_source_url),
  ]]);

  SpreadsheetApp.flush();
  SheetCacheService.invalidateBootstrap();
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var createdRow = sheet.getRange(targetRow, 1, 1, 16).getDisplayValues()[0];
  var createdRec = rowToRecord_(targetRow, createdRow, b9Rules);
  if (createdRec && createdRec.name) {
    recordUserWatchingActivity_(
      createdRec.name,
      'Ep ' + (createdRec.episode_watching_now || 0) + (createdRec.episodes_in_season ? ' / ' + createdRec.episodes_in_season : '')
    );
  }
  return { ok: true, record: createdRec };
}

function handleUpdate_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || '').trim();
  if (!expectedName) {
    throw makeError_('expectedName is required for optimistic row verification.', 'validation_rule_error', 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var current = rowToRecord_(rowNum, currentVals, b9Rules);
  if (!current) {
    throw makeError_('Row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  if (current.name.trim() !== expectedName) {
    throw makeError_(
      'Row ' + rowNum + " holds '" + current.name + "', expected '" + expectedName + "'.",
      'optimistic_lock_conflict',
      409,
      { row_number: rowNum, actual_name: current.name, expected_name: expectedName }
    );
  }

  var nextName = hasField_(payload, 'name') && payload.name !== null
    ? String(payload.name).trim()
    : current.name;
  if (!nextName) {
    throw makeError_('Anime name cannot be blank.', 'validation_rule_error', 422);
  }

  var nextStatus = hasField_(payload, 'status') && payload.status !== null
    ? normalizeStatus_(payload.status)
    : current.status;

  var nextEpTotal = hasField_(payload, 'episodes_in_season') && payload.episodes_in_season !== null
    ? parseNonNegIntStrict_(payload.episodes_in_season, 'episodes_in_season')
    : (hasField_(payload, 'totalEpisodes') && payload.totalEpisodes !== null
      ? parseNonNegIntStrict_(payload.totalEpisodes, 'totalEpisodes')
      : current.episodes_in_season);

  var nextEpNow = current.episode_watching_now;
  if (hasField_(payload, 'episode_delta') && payload.episode_delta !== null) {
    var delta = parseInt(payload.episode_delta, 10);
    if (isNaN(delta)) {
      throw makeError_('episode_delta must be a valid integer.', 'validation_rule_error', 422);
    }
    nextEpNow = current.episode_watching_now + delta;
  } else if (hasField_(payload, 'episode_watching_now') && payload.episode_watching_now !== null) {
    nextEpNow = parseNonNegIntStrict_(payload.episode_watching_now, 'episode_watching_now');
  } else if (hasField_(payload, 'currentEpisode') && payload.currentEpisode !== null) {
    nextEpNow = parseNonNegIntStrict_(payload.currentEpisode, 'currentEpisode');
  }

  validateBusinessRules_(nextStatus, nextEpNow, nextEpTotal);

  if (nextName.toLowerCase() !== current.name.toLowerCase()) {
    var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
    var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();
    for (var i = 0; i < numRows; i++) {
      var otherRow = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
      if (otherRow === rowNum) continue;
      var otherName = String(colAVals[i][0] || '').trim();
      if (otherName && otherName.toLowerCase() === nextName.toLowerCase()) {
        throw makeError_("Anime '" + nextName + "' already exists at row " + otherRow + '.', 'duplicate_entry', 409);
      }
    }
  }

  // Batched updates on contiguous writable blocks A (1), C:E (3..5), H:P (8..16); NEVER touch B, F, or G.
  var nextGenreVal = hasField_(payload, 'genre') ? String(payload.genre || '').trim() : current.genre;
  var nextPlatformVal = hasField_(payload, 'platform') ? String(payload.platform || '').trim() : current.platform;
  var nextRatingVal = hasField_(payload, 'rating')
    ? parseOptionalRating_(payload.rating)
    : (current.rating === null ? '' : current.rating);
  var nextNotesVal = hasField_(payload, 'notes') ? String(payload.notes || '').trim() : current.notes;
  var nextFranchiseVal = hasField_(payload, 'franchise') ? String(payload.franchise || '').trim() : current.franchise;
  var nextPosterVal = hasField_(payload, 'catalogue_poster_url')
    ? sanitizeHttps_(payload.catalogue_poster_url)
    : (current.catalogue_poster_url || '');
  var nextSynVal = hasField_(payload, 'catalogue_synopsis')
    ? String(payload.catalogue_synopsis || '').trim()
    : current.catalogue_synopsis;
  var nextYearVal = hasField_(payload, 'catalogue_release_year')
    ? parseOptionalYear_(payload.catalogue_release_year)
    : (current.catalogue_release_year === null ? '' : current.catalogue_release_year);
  var nextSrcVal = hasField_(payload, 'catalogue_source_url')
    ? sanitizeHttps_(payload.catalogue_source_url)
    : (current.catalogue_source_url || '');

  if (nextName !== current.name) {
    SheetService.writeBlockSafe(sheet, rowNum, 1, [nextName]);
  }
  if (
    nextStatus !== current.status ||
    nextEpNow !== current.episode_watching_now ||
    nextEpTotal !== current.episodes_in_season
  ) {
    SheetService.writeBlockSafe(sheet, rowNum, 3, [nextStatus, nextEpNow, nextEpTotal]);
  }
  var curRatingCompare = current.rating === null ? '' : current.rating;
  var curYearCompare = current.catalogue_release_year === null ? '' : current.catalogue_release_year;
  if (
    nextGenreVal !== current.genre ||
    nextPlatformVal !== current.platform ||
    nextRatingVal !== curRatingCompare ||
    nextNotesVal !== current.notes ||
    nextFranchiseVal !== current.franchise ||
    nextPosterVal !== (current.catalogue_poster_url || '') ||
    nextSynVal !== current.catalogue_synopsis ||
    nextYearVal !== curYearCompare ||
    nextSrcVal !== (current.catalogue_source_url || '')
  ) {
    SheetService.writeBlockSafe(sheet, rowNum, 8, [
      nextGenreVal,
      nextPlatformVal,
      nextRatingVal,
      nextNotesVal,
      nextFranchiseVal,
      nextPosterVal,
      nextSynVal,
      nextYearVal,
      nextSrcVal,
    ]);
  }
  /* Deprecated cell-by-cell handleUpdate_ writes (kept commented per Golden Rule):
  if (nextName !== current.name) writeCellSafe_(sheet, rowNum, 1, nextName);
  if (nextStatus !== current.status) writeCellSafe_(sheet, rowNum, 3, nextStatus);
  if (nextEpNow !== current.episode_watching_now) writeCellSafe_(sheet, rowNum, 4, nextEpNow);
  if (nextEpTotal !== current.episodes_in_season) writeCellSafe_(sheet, rowNum, 5, nextEpTotal);
  ...
  */

  SpreadsheetApp.flush();
  SheetCacheService.invalidateBootstrap();
  var updatedRow = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var updatedRec = rowToRecord_(rowNum, updatedRow, b9Rules);
  var epDeltaLogged = nextEpNow - (current.episode_watching_now || 0);
  if (epDeltaLogged > 0) {
    var epUnitMins = resolveEpisodeDurationMinutes_(payload);
    appendWatchActivity_({
      mediaType: 'anime',
      title: (updatedRec && updatedRec.name) || nextName,
      unitsWatched: epDeltaLogged,
      durationMinutes: epDeltaLogged * epUnitMins,
      source: String(payload.source || 'tracker_update'),
      liveWatch: Boolean(payload.liveWatch),
    });
  }
  if (updatedRec && updatedRec.name) {
    recordUserWatchingActivity_(
      updatedRec.name,
      'Ep ' + (updatedRec.episode_watching_now || 0) + (updatedRec.episodes_in_season ? ' / ' + updatedRec.episodes_in_season : '')
    );
  }
  return { ok: true, record: updatedRec };
}

function handleDelete_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || '').trim();
  if (!expectedName) {
    throw makeError_('expectedName is required for safe deletion.', 'validation_rule_error', 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var actualName = String(currentVals[0] || '').trim();
  if (!actualName) {
    throw makeError_('Row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  if (actualName !== expectedName) {
    throw makeError_(
      'Row ' + rowNum + " holds '" + actualName + "', expected '" + expectedName + "'.",
      'optimistic_lock_conflict',
      409,
      { row_number: rowNum, actual_name: actualName, expected_name: expectedName }
    );
  }

  // Clear ONLY writable ranges A, C:E, H:P. NEVER clear B, F, or G formulas.
  sheet.getRange(rowNum, 1, 1, 1).clearContent();
  sheet.getRange(rowNum, 3, 1, 3).clearContent();
  sheet.getRange(rowNum, 8, 1, 9).clearContent();
  SpreadsheetApp.flush();
  SheetCacheService.invalidateBootstrap();

  return {
    ok: true,
    row_number: rowNum,
    cleared_name: actualName,
    cleared_columns: ['A', 'C', 'D', 'E', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'],
    message: 'Cleared writable cells for row ' + rowNum + ' while preserving B, F, G formulas.',
  };
}

function handleEnrich_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || '').trim();
  if (!expectedName) {
    throw makeError_('expectedName is required for enrichment.', 'validation_rule_error', 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var current = rowToRecord_(rowNum, currentVals, b9Rules);
  if (!current) {
    throw makeError_('Row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  if (current.name.trim() !== expectedName) {
    throw makeError_(
      'Row ' + rowNum + " holds '" + current.name + "', expected '" + expectedName + "'.",
      'optimistic_lock_conflict',
      409
    );
  }

  var item = payload.catalog_item || null;
  if (!item) {
    var searchRes = handleSearchKitsu_({
      q: String(payload.query || current.name),
      external_id: payload.external_id || '',
      limit: 1,
    });
    if (!searchRes.results || searchRes.results.length === 0) {
      throw makeError_("No Kitsu catalog match found for '" + current.name + "'.", 'catalog_provider_error', 502);
    }
    item = searchRes.results[0];
  }

  ensureBlankMetadataHeaders_(sheet);
  var enrichedFields = [];
  var mpValues = [
    current.catalogue_poster_url || '',
    current.catalogue_synopsis || '',
    current.catalogue_release_year === null ? '' : current.catalogue_release_year,
    current.catalogue_source_url || '',
  ];
  if (!current.catalogue_poster_url && item.poster_url) {
    var safePoster = sanitizeHttps_(item.poster_url);
    if (safePoster) {
      mpValues[0] = safePoster;
      enrichedFields.push('catalogue_poster_url');
    }
  }
  if (!current.catalogue_synopsis && item.synopsis) {
    mpValues[1] = String(item.synopsis).trim();
    enrichedFields.push('catalogue_synopsis');
  }
  if (current.catalogue_release_year === null && item.release_year !== null && item.release_year !== undefined) {
    var yr = parseOptionalYear_(item.release_year);
    if (yr !== '') {
      mpValues[2] = yr;
      enrichedFields.push('catalogue_release_year');
    }
  }
  if (!current.catalogue_source_url && item.source_url) {
    var safeSrc = sanitizeHttps_(item.source_url);
    if (safeSrc) {
      mpValues[3] = safeSrc;
      enrichedFields.push('catalogue_source_url');
    }
  }
  if (enrichedFields.length > 0) {
    SheetService.writeBlockSafe(sheet, rowNum, 13, mpValues);
    SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();
  }
  /* Deprecated cell-by-cell handleEnrich_ writes (kept commented per Golden Rule):
  if (!current.catalogue_poster_url && item.poster_url) { writeCellSafe_(sheet, rowNum, 13, ...); }
  ...
  */
  var updatedRow = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  return {
    ok: true,
    record: rowToRecord_(rowNum, updatedRow, b9Rules),
    enriched_fields: enrichedFields,
    provider: 'kitsu',
    matched_title: item.title || null,
  };
}

function handleDiagnostics_() {
  var startMs = Date.now();
  var ctx = getAnimeSheet_();
  var ss = ctx.ss;
  var sheet = ctx.sheet;
  var kpis = readKpis_(sheet);

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();
  var b9Formula = String(sheet.getRange('B9').getFormula() || '');
  var b9Rules = extractB9Rules_(b9Formula);
  var b9Upper = b9Formula.toUpperCase();
  var b9Valid = b9Upper.indexOf('MAP') !== -1 && b9Upper.indexOf('IMAGE') !== -1;
  var fgFormulas = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 6, numRows, 2).getFormulas();

  var f9Present = isProgressFormula_(String(fgFormulas[0][0] || ''), OMNIVERSE_CONFIG.FIRST_RECORD_ROW);
  var g9Present = isSparklineFormula_(String(fgFormulas[0][1] || ''));
  var populatedRows = [];
  var rowsMissingFg = [];

  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var hasName = String(colAVals[i][0] || '').trim().length > 0;
    if (hasName) {
      populatedRows.push(rowNum);
      var fStr = String(fgFormulas[i][0] || '').trim();
      var gStr = String(fgFormulas[i][1] || '').trim();
      if (!isProgressFormula_(fStr, rowNum) || !isSparklineFormula_(gStr)) {
        rowsMissingFg.push(rowNum);
      }
    }
  }

  var fgHealthy = f9Present && g9Present && rowsMissingFg.length === 0;
  var overallStatus = (kpis.health.valid && b9Valid && fgHealthy) ? 'healthy' : 'degraded';
  var dataHealth = null;
  try {
    dataHealth = scanSheetHealthIssues_(sheet, b9Rules);
  } catch (_scanErr) {
    dataHealth = null;
  }

  return {
    ok: true,
    status: overallStatus,
    sheet: {
      connected: true,
      spreadsheet_id: ss.getId(),
      tab_name: sheet.getName(),
      latency_ms: Date.now() - startMs,
      error: null,
      credential_source: 'Google Apps Script Web App (/exec)',
    },
    kpis: kpis.health,
    formulas: {
      b9_valid: b9Valid,
      b9_regex_rules_count: b9Rules.length,
      fg_healthy: fgHealthy,
      f9_present: f9Present,
      g9_present: g9Present,
      rows_missing_fg: rowsMissingFg,
    },
    capacity: computeCapacity_(populatedRows),
    data_health: dataHealth,
    checked_at: new Date().toISOString(),
  };
}

function handleSearchKitsu_(payload) {
  var externalId = String(payload.external_id || '').trim();
  var q = String(payload.q || payload.query || '').trim();
  if (!externalId && q.length < 2) {
    throw makeError_('Search query must be at least 2 characters.', 'validation_rule_error', 422);
  }
  var limit = Math.max(1, Math.min(20, parseInt(payload.limit || 10, 10) || 10));
  var url = externalId
    ? 'https://kitsu.io/api/edge/anime/' + encodeURIComponent(externalId) + '?include=genres'
    : 'https://kitsu.io/api/edge/anime?filter[text]=' + encodeURIComponent(q) + '&page[limit]=' + limit + '&include=genres';

  var resp = UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    headers: { Accept: 'application/vnd.api+json' },
  });
  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
    throw makeError_('Kitsu API returned HTTP ' + resp.getResponseCode(), 'catalog_provider_error', 502);
  }
  var raw = JSON.parse(resp.getContentText());
  var genreMap = {};
  (raw.included || []).forEach(function (entry) {
    if (entry.type === 'genres' && entry.attributes && entry.attributes.name) {
      genreMap[String(entry.id)] = String(entry.attributes.name).trim();
    }
  });
  var entries = Array.isArray(raw.data) ? raw.data : (raw.data ? [raw.data] : []);
  var results = entries.map(function (item) {
    var attrs = item.attributes || {};
    var titles = attrs.titles || {};
    var title = attrs.canonicalTitle || titles.en || titles.en_jp || titles.ja_jp || 'Untitled';
    var posterImages = attrs.posterImage || {};
    var poster = sanitizeHttps_(posterImages.large || posterImages.medium || posterImages.original || '');
    var slug = attrs.slug || item.id;
    var genres = (((item.relationships || {}).genres || {}).data || [])
      .map(function (ref) { return genreMap[String(ref.id)]; })
      .filter(Boolean);
    var startDate = String(attrs.startDate || '');
    var year = startDate.length >= 4 ? parseInt(startDate.slice(0, 4), 10) : null;
    var avg = attrs.averageRating ? Math.round((parseFloat(attrs.averageRating) / 10) * 100) / 100 : null;
    return {
      external_id: String(item.id),
      provider: 'kitsu',
      domain: 'anime',
      title: String(title).trim(),
      subtitle: titles.en_jp && titles.en_jp !== title ? String(titles.en_jp).trim() : null,
      synopsis: String(attrs.synopsis || '').trim(),
      release_year: isNaN(year) ? null : year,
      episode_count: typeof attrs.episodeCount === 'number' ? attrs.episodeCount : null,
      status: attrs.status || null,
      rating: avg,
      genres: genres,
      poster_url: poster || null,
      source_url: slug ? 'https://kitsu.io/anime/' + slug : null,
    };
  });
  return { ok: true, domain: 'anime', provider: 'kitsu', query: q, results: results };
}

/* ---------------- JSON Bridge Internal Helpers ---------------- */

function writeCellSafe_(sheet, rowNum, colNum, value) {
  if (OMNIVERSE_CONFIG.PROTECTED_COLS[colNum]) {
    throw makeError_(
      "Refused write to protected column '" + OMNIVERSE_CONFIG.PROTECTED_COLS[colNum] + "'.",
      'protected_cell_violation',
      500
    );
  }
  sheet.getRange(rowNum, colNum).setValue(value);
}

function ensureBlankMetadataHeaders_(sheet) {
  var headers = sheet.getRange(OMNIVERSE_CONFIG.HEADER_ROW, 13, 1, 4).getDisplayValues()[0];
  for (var i = 0; i < CATALOGUE_METADATA_HEADERS.length; i++) {
    if (!String(headers[i] || '').trim()) {
      sheet.getRange(OMNIVERSE_CONFIG.HEADER_ROW, 13 + i).setValue(CATALOGUE_METADATA_HEADERS[i]);
    }
  }
}

function ensureFGFormulas_(sheet, targetRow) {
  var f9 = String(sheet.getRange('F9').getFormula() || '').trim();
  var g9 = String(sheet.getRange('G9').getFormula() || '').trim();
  var curF = String(sheet.getRange(targetRow, 6).getFormula() || '').trim();
  var curG = String(sheet.getRange(targetRow, 7).getFormula() || '').trim();

  if (!curF && f9.charAt(0) === '=') {
    sheet.getRange(targetRow, 6).setFormula(shiftRowFormula_(f9, OMNIVERSE_CONFIG.FIRST_RECORD_ROW, targetRow));
  }
  if (!curG && g9.charAt(0) === '=') {
    sheet.getRange(targetRow, 7).setFormula(shiftRowFormula_(g9, OMNIVERSE_CONFIG.FIRST_RECORD_ROW, targetRow));
  }
}

function shiftRowFormula_(formula, fromRow, toRow) {
  if (fromRow === toRow) return formula;
  var out = '';
  var inQuote = false;
  var i = 0;
  var rowStr = String(fromRow);
  while (i < formula.length) {
    var ch = formula.charAt(i);
    if (ch === '"') {
      inQuote = !inQuote;
      out += ch;
      i++;
      continue;
    }
    var prevCh = i > 0 ? formula.charAt(i - 1) : '';
    var atBoundary = !prevCh || !/[A-Z0-9_$]/i.test(prevCh);
    if (!inQuote && atBoundary) {
      var slice = formula.slice(i);
      var m = slice.match(/^(\$?[A-Z]{1,3})(\$?)([0-9]+)\b/i);
      if (m) {
        var colPart = m[1];
        var dollarRow = m[2];
        var numPart = m[3];
        if (!dollarRow && numPart === rowStr) {
          out += colPart + String(toRow);
        } else {
          out += m[0];
        }
        i += m[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function readKpis_(sheet) {
  var keys = Object.keys(OMNIVERSE_CONFIG.KPI_CELLS);
  var colIndexByKey = {
    total_seasons: 0,
    completed_anime: 1,
    episodes_watched: 3,
    hours_watched: 5,
    active_series: 7,
    average_rating: 9,
  };
  var kpiDisplayRow = sheet.getRange(5, 1, 1, 10).getDisplayValues()[0];
  var raw = {};
  var values = {};
  var missing = [];

  keys.forEach(function (k) {
    var cellRef = OMNIVERSE_CONFIG.KPI_CELLS[k];
    var display = String(kpiDisplayRow[colIndexByKey[k]] || '').trim();
    /* Deprecated individual KPI cell read (kept commented per Golden Rule):
    var display = String(sheet.getRange(cellRef).getDisplayValue() || '').trim();
    */
    raw[cellRef] = display;
    var cleaned = display.replace(/,/g, '').replace(/%$/, '').trim();
    var num = parseFloat(cleaned);
    if (!display || isNaN(num)) {
      values[k] = 0;
      missing.push(cellRef);
    } else {
      values[k] = num;
    }
  });

  return {
    summary: {
      total_seasons: values.total_seasons,
      completed_anime: values.completed_anime,
      episodes_watched: values.episodes_watched,
      hours_watched: Math.round(values.hours_watched * 100) / 100,
      active_series: values.active_series,
      average_rating: Math.round(values.average_rating * 100) / 100,
      raw: raw,
    },
    health: {
      valid: missing.length === 0,
      missing_or_invalid: missing,
      values: raw,
    },
  };
}

function extractB9Rules_(b9Formula) {
  if (!b9Formula) return [];
  var rules = [];
  var re = /REGEXMATCH\s*\([^,]+,\s*"([^"]+)"\s*\)\s*,\s*"(https?:\/\/[^"]+)"/gi;
  var match;
  while ((match = re.exec(b9Formula)) !== null) {
    rules.push({ pattern: match[1], url: match[2] });
  }
  return rules;
}

function resolveB9Poster_(title, b9Rules) {
  for (var i = 0; i < b9Rules.length; i++) {
    var pat = b9Rules[i].pattern.replace(/^\(\?i\)/, '');
    try {
      if (new RegExp(pat, 'i').test(title)) {
        return b9Rules[i].url;
      }
    } catch (_ignored) {}
  }
  return null;
}

function cleanSheetText_(val) {
  if (val === null || val === undefined) return '';
  var s = String(val).trim();
  if (/^#(?:ERROR!|N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NUM!)$/i.test(s)) return '';
  return s;
}

function rowToRecord_(rowNum, row, b9Rules) {
  if (!Array.isArray(row)) return null;
  var name = cleanSheetText_(row[0]);
  if (!name) return null;

  var status = normalizeStatus_(cleanSheetText_(row[2]));
  var epNow = parseNonNegInt_(row[3], 0);
  var epTotal = parseNonNegInt_(row[4], 0);
  var pct = parseProgress_(cleanSheetText_(row[5]), epNow, epTotal);
  var ratingRaw = cleanSheetText_(row[9]).replace(/,/g, '');
  var rating = ratingRaw ? parseFloat(ratingRaw) : null;
  if (rating !== null && !isFinite(rating)) rating = null;
  if (rating !== null) rating = Math.max(0, Math.min(10, Math.round(rating * 100) / 100));

  var catPoster = sanitizeHttps_(cleanSheetText_(row[12])) || null;
  var catYearRaw = cleanSheetText_(row[14]);
  var catYear = catYearRaw ? parseInt(catYearRaw, 10) : null;
  if (catYear !== null && (isNaN(catYear) || catYear < 1900 || catYear > 2100)) catYear = null;
  var catSource = sanitizeHttps_(cleanSheetText_(row[15])) || null;

  var resolvedPoster = catPoster;
  var posterSource = catPoster ? 'catalogue' : 'none';
  if (!resolvedPoster) {
    var fallback = resolveB9Poster_(name, Array.isArray(b9Rules) ? b9Rules : []);
    if (fallback) {
      resolvedPoster = sanitizeHttps_(fallback) || null;
      if (resolvedPoster) posterSource = 'sheet_b9_rule';
    }
  }

  return {
    row_number: rowNum,
    slot_tier: rowNum >= OMNIVERSE_CONFIG.RESERVED_START_ROW ? 'reserved' : 'primary',
    name: name,
    status: status,
    episode_watching_now: epNow,
    episodes_in_season: epTotal,
    progress_percent: pct,
    genre: cleanSheetText_(row[7]),
    platform: cleanSheetText_(row[8]),
    rating: rating,
    notes: cleanSheetText_(row[10]),
    franchise: cleanSheetText_(row[11]),
    catalogue_poster_url: catPoster,
    catalogue_synopsis: cleanSheetText_(row[13]),
    catalogue_release_year: catYear,
    catalogue_source_url: catSource,
    resolved_poster_url: resolvedPoster,
    poster_source: posterSource,
  };
}

function computeCapacity_(populatedRows) {
  var primaryTotal = OMNIVERSE_CONFIG.PRIMARY_END_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var reservedTotal = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.RESERVED_START_ROW + 1;
  var primaryUsed = 0;
  var reservedUsed = 0;
  populatedRows.forEach(function (r) {
    if (r >= OMNIVERSE_CONFIG.RESERVED_START_ROW) reservedUsed++;
    else primaryUsed++;
  });
  var totalSlots = primaryTotal + reservedTotal;
  var usedSlots = primaryUsed + reservedUsed;
  return {
    total_slots: totalSlots,
    used_slots: usedSlots,
    remaining_slots: totalSlots - usedSlots,
    primary_used: primaryUsed,
    primary_remaining: primaryTotal - primaryUsed,
    reserved_used: reservedUsed,
    reserved_remaining: reservedTotal - reservedUsed,
  };
}

function parseRowNumber_(val) {
  var num = parseInt(val, 10);
  if (isNaN(num) || num < OMNIVERSE_CONFIG.FIRST_RECORD_ROW || num > OMNIVERSE_CONFIG.LAST_RECORD_ROW) {
    throw makeError_(
      'row_number must be between ' + OMNIVERSE_CONFIG.FIRST_RECORD_ROW + ' and ' + OMNIVERSE_CONFIG.LAST_RECORD_ROW + '.',
      'validation_rule_error',
      422
    );
  }
  return num;
}

function normalizeStatus_(raw) {
  var cleaned = String(raw || '').trim().toLowerCase();
  for (var i = 0; i < OMNIVERSE_CONFIG.ALLOWED_STATUSES.length; i++) {
    if (OMNIVERSE_CONFIG.ALLOWED_STATUSES[i].toLowerCase() === cleaned) {
      return OMNIVERSE_CONFIG.ALLOWED_STATUSES[i];
    }
  }
  return 'Plan to Watch';
}

function validateBusinessRules_(status, epNow, epTotal) {
  if (epNow < 0 || epTotal < 0) {
    throw makeError_('Episode counts must be >= 0.', 'validation_rule_error', 422);
  }
  if (epTotal === 0 && status !== 'Plan to Watch') {
    throw makeError_("episodes_in_season must be >= 1 unless status is 'Plan to Watch'.", 'validation_rule_error', 422);
  }
  if (epTotal > 0 && epNow > epTotal) {
    throw makeError_('episode_watching_now (' + epNow + ') cannot exceed episodes_in_season (' + epTotal + ').', 'validation_rule_error', 422);
  }
  if (epTotal === 0 && epNow > 0) {
    throw makeError_('episode_watching_now (' + epNow + ') cannot exceed episodes_in_season (0).', 'validation_rule_error', 422);
  }
}

function parseOptionalRating_(val) {
  if (val === undefined || val === null || val === '') return '';
  var num = Number(val);
  if (isNaN(num) || num < 0 || num > 10) {
    throw makeError_('rating must be a number between 0 and 10.', 'validation_rule_error', 422);
  }
  return Math.round(num * 100) / 100;
}

function parseOptionalYear_(val) {
  if (val === undefined || val === null || val === '') return '';
  var num = Number(val);
  if (isNaN(num) || !Number.isInteger(num) || num < 1900 || num > 2100) {
    throw makeError_('catalogue_release_year must be an integer between 1900 and 2100.', 'validation_rule_error', 422);
  }
  return num;
}

function parseNonNegInt_(val, fallback) {
  if (val === undefined || val === null || String(val).trim() === '') return fallback;
  var n = parseInt(String(val).replace(/,/g, ''), 10);
  return isNaN(n) || n < 0 ? fallback : n;
}

function parseNonNegIntStrict_(val, fieldName) {
  var num = Number(val);
  if (isNaN(num) || !Number.isInteger(num) || num < 0) {
    throw makeError_(fieldName + ' must be a non-negative integer.', 'validation_rule_error', 422);
  }
  return num;
}

function parseProgress_(rawF, epNow, epTotal) {
  if (rawF) {
    var cleaned = rawF.trim();
    var isPct = cleaned.charAt(cleaned.length - 1) === '%';
    var num = parseFloat(cleaned.replace(/%$/, '').trim());
    if (!isNaN(num)) {
      if (isPct) return Math.round(Math.max(0, Math.min(100, num)) * 10) / 10;
      if (num >= 0 && num <= 1 && (epTotal === 0 || epNow <= epTotal)) {
        return Math.round(num * 1000) / 10;
      }
      return Math.round(Math.max(0, Math.min(100, num)) * 10) / 10;
    }
  }
  if (epTotal > 0) {
    return Math.round(Math.max(0, Math.min(100, (epNow / epTotal) * 100)) * 10) / 10;
  }
  return 0;
}

function sanitizeHttps_(url) {
  if (!url) return '';
  var cleaned = String(url).trim();
  if (cleaned.indexOf('http://') === 0) cleaned = 'https://' + cleaned.slice(7);
  return cleaned.indexOf('https://') === 0 ? cleaned : '';
}

function hasField_(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function makeError_(message, code, statusCode, context) {
  var err = new Error(message);
  err.code = code || 'apps_script_error';
  err.statusCode = statusCode || 400;
  err.context = context || {};
  return err;
}

function jsonOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonErrorOutput_(err) {
  var errCode = (err && err.code) || 'apps_script_error';
  var statusCode = (err && err.statusCode) || 400;
  var safeMsg = redactInternalError_(err && err.message ? err.message : String(err));
  if (statusCode >= 500 || (statusCode !== 401 && statusCode !== 403 && statusCode !== 422)) {
    appendErrorLog_(CURRENT_ACTION_ || 'unknown', errCode, err && err.message ? err.message : String(err));
  }
  return jsonOutput_({
    ok: false,
    success: false,
    error: safeMsg,
    code: errCode,
    error_code: errCode,
    status_code: statusCode,
    context: (err && err.context) || {},
  });
}


// ============================================================================
// 8. WATCH PROXY CONFIG (SCRIPT PROPERTIES) & WEB APP RPC WRAPPERS
// ============================================================================

var WATCH_PROXY_PROPS = APP_CONFIG.WATCH_PROXY_PROPS;

/**
 * Mints a short-lived HMAC-SHA256 signed proxy token (`oms_p1.<expMs>.<hexSig>`)
 * so approved non-admin sessions never receive the raw master PROXY_TOKEN secret.
 */
function mintShortLivedProxyToken_(masterSecret, ttlMs) {
  var secret = String(masterSecret || '').trim();
  if (!secret || typeof Utilities === 'undefined' || typeof Utilities.computeHmacSha256Signature !== 'function') {
    return '';
  }
  var expMs = Date.now() + Number(ttlMs || 6 * 60 * 60 * 1000);
  var payload = 'oms_p1.' + expMs;
  var sigBytes =
    Utilities.Charset && Utilities.Charset.UTF_8
      ? Utilities.computeHmacSha256Signature(payload, secret, Utilities.Charset.UTF_8)
      : Utilities.computeHmacSha256Signature(payload, secret);
  var hex = sigBytes
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    })
    .join('');
  return payload + '.' + hex;
}

/**
 * Returns Cloudflare Worker HLS proxy settings from Script Properties
 * with a non-secret `proxyStatusReason` code on every branch.
 * Never logs or exposes WATCH_PROXY_TOKEN to non-admin clients.
 */
function getWatchProxyConfig() {
  var isAdmin = isCurrentUserAdmin_();
  var autoForUsers = false;
  var props = null;
  try {
    props = PropertiesService.getScriptProperties();
    autoForUsers =
      String(props.getProperty('AUTO_SIGNED_PROXY_FOR_USERS') || '').trim().toLowerCase() === 'true';
  } catch (_pErr) {
    return {
      success: false,
      ok: false,
      configured: false,
      proxyUrl: '',
      proxyToken: '',
      hasToken: false,
      proxyStatusReason: 'MISSING_SECRET',
      error: 'Failed to read Script Properties.',
    };
  }
  var proxyAllowed = isAdmin || Boolean(AUTH_CONTEXT_ && AUTH_CONTEXT_.proxyAllowed) || Boolean(AUTH_CONTEXT_ && autoForUsers);
  if (!proxyAllowed) {
    return {
      success: true,
      ok: true,
      configured: false,
      proxyUrl: '',
      proxyToken: '',
      hasToken: false,
      restricted: true,
      proxyStatusReason: AUTH_CONTEXT_ ? 'USER_NOT_ALLOWED' : 'EXPIRED_SESSION',
    };
  }
  try {
    if (!props) props = PropertiesService.getScriptProperties();
    var proxyUrl = String(props.getProperty(WATCH_PROXY_PROPS.URL_KEY) || '').trim().replace(/\/+$/, '');
    var proxyToken = String(props.getProperty(WATCH_PROXY_PROPS.TOKEN_KEY) || '').trim();
    var signedEnabled =
      String(props.getProperty('PROXY_SIGNED_TOKENS_ENABLED') || '').trim().toLowerCase() === 'true';
    if (!proxyUrl || !/^https:\/\/[^/?#]+/i.test(proxyUrl)) {
      return {
        success: true,
        ok: true,
        configured: false,
        proxyUrl: '',
        proxyToken: '',
        hasToken: false,
        proxyStatusReason: 'MISSING_WORKER_URL',
      };
    }
    if (!proxyToken) {
      return {
        success: true,
        ok: true,
        configured: false,
        proxyUrl: proxyUrl,
        proxyToken: '',
        hasToken: false,
        proxyStatusReason: 'MISSING_SECRET',
      };
    }
    if (!isAdmin) {
      if (signedEnabled) {
        var signedTok = mintShortLivedProxyToken_(proxyToken, 6 * 60 * 60 * 1000);
        return {
          success: true,
          ok: true,
          configured: Boolean(signedTok),
          proxyUrl: proxyUrl,
          proxyToken: signedTok,
          hasToken: Boolean(signedTok),
          shortLived: Boolean(signedTok),
          proxyStatusReason: signedTok ? 'READY_SIGNED' : 'MINT_FAILED',
        };
      }
      return {
        success: true,
        ok: true,
        configured: true,
        proxyUrl: proxyUrl,
        proxyToken: '',
        hasToken: false,
        shortLived: false,
        managedServerSide: true,
        proxyStatusReason: 'DISABLED_BY_FLAG',
      };
    }
    if (AUTH_CONTEXT_ && signedEnabled) {
      var adminSignedTok = mintShortLivedProxyToken_(proxyToken, 6 * 60 * 60 * 1000);
      return {
        success: true,
        ok: true,
        configured: Boolean(adminSignedTok),
        proxyUrl: proxyUrl,
        proxyToken: adminSignedTok,
        hasToken: Boolean(adminSignedTok),
        shortLived: Boolean(adminSignedTok),
        proxyStatusReason: adminSignedTok ? 'READY_SIGNED' : 'MINT_FAILED',
      };
    }
    return {
      success: true,
      ok: true,
      configured: true,
      proxyUrl: proxyUrl,
      proxyToken: proxyToken,
      hasToken: true,
      proxyStatusReason: 'READY_RAW',
    };
  } catch (err) {
    return {
      success: false,
      ok: false,
      configured: false,
      proxyUrl: '',
      proxyToken: '',
      hasToken: false,
      proxyStatusReason: 'MINT_FAILED',
      error: 'Failed to read watch proxy settings: ' + err.message,
    };
  }
}

/**
 * Saves or clears WATCH_PROXY_URL and WATCH_PROXY_TOKEN in Script Properties.
 * Never logs or echoes the secret token in error messages.
 */
function saveWatchProxyConfig(proxyUrl, proxyToken) {
  requireAdmin_('saveWatchProxyConfig');
  try {
    var props = PropertiesService.getScriptProperties();
    var cleanUrl = String(proxyUrl || '').trim().replace(/[?#].*$/, '');
    if (cleanUrl.charAt(cleanUrl.length - 1) === '/') {
      cleanUrl = cleanUrl.slice(0, -1);
    }
    var rawToken = proxyToken === null || proxyToken === undefined ? '' : String(proxyToken).trim();

    if (!cleanUrl && !rawToken) {
      props.deleteProperty(WATCH_PROXY_PROPS.URL_KEY);
      props.deleteProperty(WATCH_PROXY_PROPS.TOKEN_KEY);
      return {
        success: true,
        ok: true,
        configured: false,
        proxyUrl: '',
        hasToken: false,
        message: 'Watch proxy settings cleared.',
      };
    }

    if (!cleanUrl || cleanUrl.length > 500) {
      throw new Error('Enter a valid public HTTPS Cloudflare Worker URL.');
    }
    validatePublicHttpsUrl_(cleanUrl);

    var cleanToken = rawToken;
    if (cleanToken === '__KEEP_EXISTING__') {
      cleanToken = String(props.getProperty(WATCH_PROXY_PROPS.TOKEN_KEY) || '').trim();
    }
    if (!cleanToken || cleanToken.length > 512 || /\s/.test(cleanToken)) {
      throw new Error('Enter a valid non-empty proxy token without spaces.');
    }

    var nextProps = {};
    nextProps[WATCH_PROXY_PROPS.URL_KEY] = cleanUrl;
    nextProps[WATCH_PROXY_PROPS.TOKEN_KEY] = cleanToken;
    props.setProperties(nextProps, false);

    return {
      success: true,
      ok: true,
      configured: true,
      proxyUrl: cleanUrl,
      hasToken: true,
      message: 'Watch proxy configuration saved in Script Properties.',
    };
  } catch (err) {
    return {
      success: false,
      ok: false,
      error: 'Failed to save proxy config: ' + err.message,
    };
  }
}

var USER_WATCH_STATE_KEY = APP_CONFIG.USER_WATCH_STATE_PROP_KEY || 'OMNIVERSE_USER_WATCH_STATE_V1';
var MOVIE_WATCH_STATE_KEY = APP_CONFIG.MOVIE_WATCH_STATE_PROP_KEY || 'OMNIVERSE_MOVIE_WATCH_STATE_V1';

function sanitizeWatchStateUrl_(value) {
  var raw = String(value || '').trim();
  if (!raw || raw.length > 500) return '';
  return /^https:\/\/[^\s]+$/i.test(raw) ? raw : '';
}

function normalizeLastWatchedEntry_(raw, options) {
  if (!raw || typeof raw !== 'object') return null;
  var isMovie = Boolean(options && options.isMovie);
  var name = String(raw.name || raw.title || '').trim().slice(0, 200);
  var slug = String(raw.slug || '').trim().slice(0, 200);
  var tmdbIdRaw = String(raw.tmdbId !== undefined ? raw.tmdbId : (raw.tmdb_id || '')).replace(/[^0-9]/g, '').slice(0, 24);
  if (!name && !slug && !tmdbIdRaw) return null;
  var minRow = isMovie ? (APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2) : APP_CONFIG.MIN_RECORD_ROW;
  var maxRow = isMovie ? 10000 : APP_CONFIG.MAX_RECORD_ROW;
  var rowNum = Number(raw.rowNumber !== undefined ? raw.rowNumber : raw.row_number);
  var rowNumber =
    Number.isFinite(rowNum) && rowNum >= minRow && rowNum <= maxRow
      ? Math.floor(rowNum)
      : null;
  var ep = Math.max(1, Math.floor(Number(raw.episode) || 1));
  var totalEp = Math.max(0, Math.floor(Number(raw.totalEpisodes !== undefined ? raw.totalEpisodes : raw.total_episodes) || 0));
  var ts = Number(raw.updatedAt);
  var entry = {
    name: name || slug || ('TMDB #' + tmdbIdRaw),
    rowNumber: rowNumber,
    slug: slug,
    sourceUrl: sanitizeWatchStateUrl_(raw.sourceUrl !== undefined ? raw.sourceUrl : raw.source_url),
    episode: ep,
    totalEpisodes: totalEp,
    posterUrl: sanitizeWatchStateUrl_(raw.posterUrl !== undefined ? raw.posterUrl : raw.poster_url),
    updatedAt: Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : Date.now(),
  };
  var mediaTypeRaw = String(raw.mediaType !== undefined ? raw.mediaType : (raw.media_type || '')).toLowerCase();
  if (isMovie || mediaTypeRaw === 'movie' || mediaTypeRaw === 'tv') {
    entry.mediaType = mediaTypeRaw === 'tv' ? 'tv' : 'movie';
  }
  if (isMovie || tmdbIdRaw) {
    entry.tmdbId = tmdbIdRaw;
  }
  var seasonRaw = raw.season !== undefined ? raw.season : raw.current_season;
  if (isMovie || (seasonRaw !== undefined && seasonRaw !== null && seasonRaw !== '')) {
    var seNum = Math.max(0, Math.floor(Number(seasonRaw) || 0));
    entry.season = entry.mediaType === 'tv' ? Math.max(1, seNum || 1) : seNum;
  }
  return entry;
}

function normalizePlayerPrefEntry_(raw, fallback) {
  var base = fallback || { audio: 'sub', captionsEnabled: true, captionLang: 'English', playbackSpeed: 1 };
  var obj = raw && typeof raw === 'object' ? raw : {};
  var rawAudio = String(obj.audio || '').toLowerCase();
  var audio = rawAudio === 'dub' ? 'dub' : rawAudio === 'sub' ? 'sub' : base.audio;
  var captionsEnabled = obj.captionsEnabled !== undefined ? Boolean(obj.captionsEnabled) : Boolean(base.captionsEnabled);
  var captionLang = typeof obj.captionLang === 'string' ? obj.captionLang.trim().slice(0, 64) : base.captionLang;
  var spd = obj.playbackSpeed !== undefined ? Number(obj.playbackSpeed) : Number(base.playbackSpeed);
  var playbackSpeed = Number.isFinite(spd) && spd >= 0.25 && spd <= 4 ? spd : 1;
  return {
    audio: audio,
    captionsEnabled: captionsEnabled,
    captionLang: captionLang,
    playbackSpeed: playbackSpeed,
  };
}

function normalizeUserWatchState_(raw, options) {
  var obj = raw && typeof raw === 'object' ? raw : {};
  var lastWatched = normalizeLastWatchedEntry_(obj.lastWatched, options);
  var rawPrefs = obj.playerPrefs && typeof obj.playerPrefs === 'object' ? obj.playerPrefs : {};
  var basePrefs = normalizePlayerPrefEntry_(rawPrefs, {
    audio: 'sub',
    captionsEnabled: true,
    captionLang: 'English',
    playbackSpeed: 1,
  });
  var rawPerAnime = rawPrefs.perAnime && typeof rawPrefs.perAnime === 'object' ? rawPrefs.perAnime : {};
  var perKeys = Object.keys(rawPerAnime).filter(function (k) {
    return k && rawPerAnime[k] && typeof rawPerAnime[k] === 'object';
  });
  perKeys.sort(function (a, b) {
    return (Number(rawPerAnime[b].updatedAt) || 0) - (Number(rawPerAnime[a].updatedAt) || 0);
  });
  var perAnime = {};
  perKeys.slice(0, 40).forEach(function (k) {
    var cleanKey = String(k).trim().slice(0, 120);
    if (!cleanKey) return;
    var entry = normalizePlayerPrefEntry_(rawPerAnime[k], basePrefs);
    var ts = Number(rawPerAnime[k].updatedAt);
    entry.updatedAt = Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : 0;
    perAnime[cleanKey] = entry;
  });
  var updatedAt = Number(obj.updatedAt);
  return {
    lastWatched: lastWatched,
    playerPrefs: {
      audio: basePrefs.audio,
      captionsEnabled: basePrefs.captionsEnabled,
      captionLang: basePrefs.captionLang,
      playbackSpeed: basePrefs.playbackSpeed,
      perAnime: perAnime,
    },
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : null,
  };
}

function readUserWatchState_(propKey, options) {
  var empty = normalizeUserWatchState_(null, options);
  try {
    if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getUserProperties !== 'function') {
      return Object.assign({ ok: true, success: true }, empty);
    }
    var raw = PropertiesService.getUserProperties().getProperty(propKey);
    if (!raw) {
      return Object.assign({ ok: true, success: true }, empty);
    }
    var parsed = JSON.parse(raw);
    return Object.assign({ ok: true, success: true }, normalizeUserWatchState_(parsed, options));
  } catch (err) {
    return Object.assign({ ok: false, success: false, error: err && err.message ? err.message : String(err) }, empty);
  }
}

function writeUserWatchState_(propKey, state, options) {
  try {
    var incoming = state && typeof state === 'object' ? state : {};
    var current = readUserWatchState_(propKey, options);
    var nextLastWatched = current.lastWatched;
    if (incoming.lastWatched === null) {
      nextLastWatched = null;
    } else if (incoming.lastWatched && typeof incoming.lastWatched === 'object') {
      var cand = normalizeLastWatchedEntry_(incoming.lastWatched, options);
      if (cand) {
        if (current.lastWatched && (
          (cand.tmdbId && current.lastWatched.tmdbId && cand.tmdbId === current.lastWatched.tmdbId) ||
          (cand.slug && current.lastWatched.slug && cand.slug === current.lastWatched.slug) ||
          (cand.name && current.lastWatched.name && cand.name.toLowerCase() === current.lastWatched.name.toLowerCase())
        )) {
          if (!cand.rowNumber && current.lastWatched.rowNumber) cand.rowNumber = current.lastWatched.rowNumber;
          if (!cand.slug && current.lastWatched.slug) cand.slug = current.lastWatched.slug;
          if (!cand.tmdbId && current.lastWatched.tmdbId) cand.tmdbId = current.lastWatched.tmdbId;
          if (!cand.mediaType && current.lastWatched.mediaType) cand.mediaType = current.lastWatched.mediaType;
          if (!cand.season && current.lastWatched.season) cand.season = current.lastWatched.season;
          if (!cand.sourceUrl && current.lastWatched.sourceUrl) cand.sourceUrl = current.lastWatched.sourceUrl;
          if (!cand.totalEpisodes && current.lastWatched.totalEpisodes) cand.totalEpisodes = current.lastWatched.totalEpisodes;
          if (!cand.posterUrl && current.lastWatched.posterUrl) cand.posterUrl = current.lastWatched.posterUrl;
        }
        nextLastWatched = cand;
      }
    }

    var curPrefs = current.playerPrefs || normalizeUserWatchState_(null, options).playerPrefs;
    var incPrefs = incoming.playerPrefs && typeof incoming.playerPrefs === 'object' ? incoming.playerPrefs : {};
    var mergedPerAnime = Object.assign({}, curPrefs.perAnime || {});
    if (incPrefs.perAnime && typeof incPrefs.perAnime === 'object') {
      Object.keys(incPrefs.perAnime).forEach(function (k) {
        var entry = incPrefs.perAnime[k];
        if (!k || !entry || typeof entry !== 'object') return;
        var norm = normalizePlayerPrefEntry_(entry, curPrefs);
        norm.updatedAt = Number(entry.updatedAt) > 0 ? Math.floor(Number(entry.updatedAt)) : Date.now();
        mergedPerAnime[String(k).trim().slice(0, 120)] = norm;
      });
    }
    var mergedGlobal = normalizePlayerPrefEntry_(incPrefs, curPrefs);
    var normalized = normalizeUserWatchState_({
      lastWatched: nextLastWatched,
      playerPrefs: {
        audio: mergedGlobal.audio,
        captionsEnabled: mergedGlobal.captionsEnabled,
        captionLang: mergedGlobal.captionLang,
        playbackSpeed: mergedGlobal.playbackSpeed,
        perAnime: mergedPerAnime,
      },
      updatedAt: Date.now(),
    }, options);

    if (typeof PropertiesService !== 'undefined' && typeof PropertiesService.getUserProperties === 'function') {
      PropertiesService.getUserProperties().setProperty(propKey, JSON.stringify(normalized));
    }
    return Object.assign({ ok: true, success: true }, normalized);
  } catch (err) {
    return {
      ok: false,
      success: false,
      error: 'Failed to save user watch state: ' + (err && err.message ? err.message : String(err)),
    };
  }
}

function extractSlugForWatchState_(rawUrlOrSlug) {
  var s = String(rawUrlOrSlug || '').trim();
  if (!s) return '';
  var m = s.match(/\/watch\/([^/?#]+)/i);
  return (m ? m[1] : s).toLowerCase();
}

/**
 * Reconciles userWatchState.lastWatched against authoritative Sheet records (Col D)
 * so stale/regressed lastWatched episodes (e.g. Ep 37 when Col D is 89) never mask
 * higher progress on Ongoing/active rows, and persists the healed state.
 */
function reconcileUserWatchStateWithRecords_(uws, records, propKey) {
  if (!uws || !uws.lastWatched || !Array.isArray(records) || !records.length) {
    return uws;
  }
  var lw = uws.lastWatched;
  var lwName = String(lw.name || '').trim().toLowerCase();
  var lwSlug = extractSlugForWatchState_(lw.slug || lw.sourceUrl);
  var matched = null;

  if (lw.rowNumber) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (Number(r.row_number) === Number(lw.rowNumber)) {
        var rName = String(r.name || '').trim().toLowerCase();
        var rSlug = extractSlugForWatchState_(r.catalogue_source_url);
        if ((lwName && rName === lwName) || (lwSlug && rSlug && rSlug === lwSlug)) {
          matched = r;
          break;
        }
      }
    }
  }
  if (!matched && lwName) {
    for (var j = 0; j < records.length; j++) {
      if (String(records[j].name || '').trim().toLowerCase() === lwName) {
        matched = records[j];
        break;
      }
    }
  }
  if (!matched && lwSlug) {
    // Prefer non-Completed (e.g. Ongoing) rows when multiple rows share a series slug
    for (var k = 0; k < records.length; k++) {
      if (records[k].status !== 'Completed' && extractSlugForWatchState_(records[k].catalogue_source_url) === lwSlug) {
        matched = records[k];
        break;
      }
    }
    if (!matched) {
      for (var m = 0; m < records.length; m++) {
        if (extractSlugForWatchState_(records[m].catalogue_source_url) === lwSlug) {
          matched = records[m];
          break;
        }
      }
    }
  }

  if (!matched) return uws;

  var sheetEp = Math.floor(Number(matched.episode_watching_now) || 0);
  var sheetTotal = Math.floor(Number(matched.episodes_in_season) || 0);
  var lwEp = Math.floor(Number(lw.episode) || 1);
  var changed = false;

  if (matched.status !== 'Completed' && sheetEp > 0 && (lwEp < sheetEp || lwEp > sheetEp + 5)) {
    lw.episode = sheetEp;
    changed = true;
  }
  if (Number(lw.rowNumber) !== Number(matched.row_number)) {
    lw.rowNumber = matched.row_number;
    changed = true;
  }
  if (matched.name && lw.name !== matched.name) {
    lw.name = matched.name;
    changed = true;
  }
  if (sheetTotal > 0 && Number(lw.totalEpisodes) !== sheetTotal) {
    lw.totalEpisodes = sheetTotal;
    changed = true;
  }

  if (changed) {
    uws.updatedAt = Date.now();
    lw.updatedAt = uws.updatedAt;
    if (propKey && typeof PropertiesService !== 'undefined' && typeof PropertiesService.getUserProperties === 'function') {
      try {
        var toStore = normalizeUserWatchState_(uws, { isMovie: propKey === MOVIE_WATCH_STATE_KEY });
        PropertiesService.getUserProperties().setProperty(propKey, JSON.stringify(toStore));
      } catch (_err) {}
    }
  }
  return uws;
}

/**
 * Reads per-user last-watched anime & player preferences from PropertiesService.getUserProperties().
 */
function getUserWatchState() {
  return readUserWatchState_(scopedPropKey_(USER_WATCH_STATE_KEY), { isMovie: false });
}

/**
 * Merges and persists per-user last-watched anime & player preferences into PropertiesService.getUserProperties().
 */
function saveUserWatchState(state) {
  var saved = writeUserWatchState_(scopedPropKey_(USER_WATCH_STATE_KEY), state, { isMovie: false });
  try {
    var lw = saved && saved.lastWatched;
    if (lw && lw.name) {
      var epLabel = 'Ep ' + (lw.episode || 1) + (lw.totalEpisodes ? ' / ' + lw.totalEpisodes : '');
      recordUserWatchingActivity_(lw.name, epLabel, {
        currentEpisode: lw.episode || 0,
        totalEpisodes: lw.totalEpisodes || 0,
      });
    }
  } catch (_actErr) {}
  return saved;
}

function getMovieUserWatchState() {
  return readUserWatchState_(scopedPropKey_(MOVIE_WATCH_STATE_KEY), { isMovie: true });
}

function saveMovieUserWatchState(state) {
  return writeUserWatchState_(scopedPropKey_(MOVIE_WATCH_STATE_KEY), state, { isMovie: true });
}

/**
 * Combined bootstrap payload for standalone Index.html via google.script.run.
 */
function getOmniverseWebAppBootstrap() {
  try {
    var boot = handleBootstrap_();
    var proxyCfg = getWatchProxyConfig();
    boot.proxyConfig = proxyCfg;
    boot.proxyStatusReason = (proxyCfg && proxyCfg.proxyStatusReason) || 'UNKNOWN';
    return boot;
  } catch (err) {
    return {
      ok: false,
      success: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

function omniverseAddAnime(payload) {
  try {
    return withScriptLock_(function () {
      return handleAdd_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseUpdateAnime(payload) {
  try {
    return withScriptLock_(function () {
      return handleUpdate_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseDeleteAnime(payload) {
  try {
    return withScriptLock_(function () {
      return handleDelete_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseEnrichAnime(payload) {
  try {
    return withScriptLock_(function () {
      return handleEnrich_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseDiagnostics() {
  try {
    var diag = handleDiagnostics_();
    var proxyCfg = getWatchProxyConfig();
    diag.watch_proxy = {
      configured: Boolean(proxyCfg && proxyCfg.configured),
      proxy_url: (proxyCfg && proxyCfg.proxyUrl) || null,
      proxy_status_reason: (proxyCfg && proxyCfg.proxyStatusReason) || 'UNKNOWN',
    };
    return diag;
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseSearchKitsu(query, limit) {
  try {
    return handleSearchKitsu_({ q: String(query || ''), limit: limit || 8 });
  } catch (err) {
    return { ok: false, success: false, results: [], error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * STEP 4 Feature 5: Custom Lists / Tags ('Custom Lists' isolated sheet)
 * ============================================================================ */

function normalizeCustomListKey_(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeCustomTags_(rawTags) {
  var list = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags || '')
        .split(',')
        .map(function (s) { return s.trim(); });
  var canonical = {};
  (APP_CONFIG.CUSTOM_LIST_TAGS || []).forEach(function (t) {
    canonical[t.toLowerCase()] = t;
  });
  var seen = {};
  var out = [];
  list.forEach(function (raw) {
    var clean = String(raw || '').replace(/[\r\n,]+/g, ' ').trim().slice(0, 32);
    if (!clean) return;
    var lk = clean.toLowerCase();
    if (seen[lk]) return;
    seen[lk] = true;
    out.push(canonical[lk] || clean);
  });
  return out.slice(0, 10);
}

function getCustomListsSheet_(ss, createIfMissing) {
  if (!ss) return null;
  var name = APP_CONFIG.CUSTOM_LISTS_SHEET_NAME || 'Custom Lists';
  var sheet = ss.getSheetByName(name);
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, 5).setValues([['Anime Key', 'Anime Name', 'Row Number', 'Tags', 'Updated At']]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    try {
      var hdr = sheet.getRange(1, 1, 1, 5);
      if (typeof hdr.setFontWeight === 'function') hdr.setFontWeight('bold');
    } catch (_hdrErr) {}
  }
  return sheet || null;
}

function readCustomListsMap_(ss) {
  var sheet = getCustomListsSheet_(ss, false);
  var byKey = {};
  var items = [];
  if (!sheet) return { byKey: byKey, items: items };
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 0;
  if (lastRow < 2) return { byKey: byKey, items: items };
  var values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  for (var i = 0; i < values.length; i++) {
    var row = values[i] || [];
    var animeName = String(row[1] || '').trim();
    var key = normalizeCustomListKey_(row[0] || animeName);
    var tags = normalizeCustomTags_(row[3]);
    if (!key || tags.length === 0) continue;
    var rowNum = parseInt(row[2], 10);
    var entry = {
      sheet_row: i + 2,
      key: key,
      name: animeName || key,
      row_number: !isNaN(rowNum) && rowNum > 0 ? rowNum : null,
      tags: tags,
      updated_at: row[4] ? String(row[4]) : '',
    };
    byKey[key] = entry;
    items.push(entry);
  }
  return { byKey: byKey, items: items };
}

function handleGetCustomLists_() {
  if (!isCurrentUserAdmin_()) {
    return {
      ok: true,
      sheet_name: 'Custom Lists',
      tags_catalog: APP_CONFIG.CUSTOM_LIST_TAGS || [],
      items: [],
      byKey: {},
    };
  }
  var ctx = getAnimeSheet_();
  var data = readCustomListsMap_(ctx.ss);
  return {
    ok: true,
    sheet_name: APP_CONFIG.CUSTOM_LISTS_SHEET_NAME || 'Custom Lists',
    tags_catalog: APP_CONFIG.CUSTOM_LIST_TAGS || [],
    items: data.items,
    byKey: data.byKey,
  };
}

function handleSetCustomTags_(payload) {
  requireAdmin_('setCustomTags');
  var p = payload || {};
  var name = String(p.name || '').trim();
  if (!name) {
    throw makeError_('Anime name is required to update custom tags.', 'validation_rule_error', 422);
  }
  var key = normalizeCustomListKey_(name);
  if (!key) {
    throw makeError_('Invalid anime key for custom tags.', 'validation_rule_error', 422);
  }
  var ctx = getAnimeSheet_();
  var sheet = getCustomListsSheet_(ctx.ss, true);
  var existingData = readCustomListsMap_(ctx.ss);
  var current = existingData.byKey[key];
  var nextTags;
  if (p.toggleTag) {
    var toggleClean = normalizeCustomTags_([p.toggleTag])[0];
    if (!toggleClean) {
      throw makeError_('Invalid custom tag name.', 'validation_rule_error', 422);
    }
    var curList = (current && current.tags ? current.tags : []).slice();
    var idx = curList.findIndex(function (t) { return t.toLowerCase() === toggleClean.toLowerCase(); });
    if (idx >= 0) curList.splice(idx, 1);
    else curList.push(toggleClean);
    nextTags = normalizeCustomTags_(curList);
  } else {
    nextTags = normalizeCustomTags_(p.tags || []);
  }

  var rowNumInt = parseInt(p.rowNumber, 10);
  var safeRowNum = !isNaN(rowNumInt) && rowNumInt > 0 ? rowNumInt : (current && current.row_number ? current.row_number : '');
  var nowIso = new Date().toISOString();

  if (current && current.sheet_row) {
    if (nextTags.length === 0) {
      if (typeof sheet.deleteRow === 'function') {
        sheet.deleteRow(current.sheet_row);
      } else {
        sheet.getRange(current.sheet_row, 1, 1, 5).setValues([['', '', '', '', '']]);
      }
    } else {
      sheet.getRange(current.sheet_row, 1, 1, 5).setValues([[key, name, safeRowNum, nextTags.join(', '), nowIso]]);
    }
  } else if (nextTags.length > 0) {
    var nextRow = Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
    sheet.getRange(nextRow, 1, 1, 5).setValues([[key, name, safeRowNum, nextTags.join(', '), nowIso]]);
  }

  SheetCacheService.invalidateBootstrap();
  var refreshed = readCustomListsMap_(ctx.ss);
  return {
    ok: true,
    sheet_name: APP_CONFIG.CUSTOM_LISTS_SHEET_NAME || 'Custom Lists',
    item: refreshed.byKey[key] || { key: key, name: name, row_number: safeRowNum || null, tags: [], updated_at: nowIso },
    byKey: refreshed.byKey,
  };
}

function omniverseGetCustomLists() {
  try {
    return handleGetCustomLists_();
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseSetCustomTags(payload) {
  try {
    return withScriptLock_(function () {
      return handleSetCustomTags_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * STEP 4 Feature 6: Release Tracker (Anikoto + Kitsu parallel release check)
 * ============================================================================ */

function handleCheckReleases_(rawItems) {
  var items = Array.isArray(rawItems) ? rawItems : [];
  if (!items.length) {
    try {
      var boot = handleBootstrap_();
      items = (boot && Array.isArray(boot.records) ? boot.records : []).filter(function (r) {
        return r.status === 'Ongoing';
      });
    } catch (_bootErr) {
      items = [];
    }
  }
  var capped = items
    .filter(function (it) { return it && String(it.name || it.title || '').trim(); })
    .slice(0, 15);
  if (!capped.length) {
    return { ok: true, checked_at: new Date().toISOString(), items: [], byRow: {}, byKey: {} };
  }

  var ttlSec = 1800;
  var nowIso = new Date().toISOString();
  var results = [];
  var uncached = [];

  capped.forEach(function (it) {
    var name = String(it.name || it.title || '').trim();
    var slug = extractAnikotoSlug_(it.catalogue_source_url || it.source_url || it.slug || '');
    var watchedEp = parseNonNegInt_(it.episode_watching_now, 0);
    var sheetTotal = parseNonNegInt_(it.episodes_in_season, 0);
    var cKey = watchCacheKey_('rel1:', (slug || name.toLowerCase()));
    var cached = watchCacheGet_(cKey);
    if (cached) {
      var latCached = Math.max(Number(cached.latest_episode || 0), sheetTotal);
      results.push({
        row_number: it.row_number || it.rowNumber || null,
        key: normalizeCustomListKey_(name),
        name: name,
        watched_episode: watchedEp,
        sheet_total: sheetTotal,
        latest_episode: latCached,
        new_episodes_count: Math.max(0, latCached - watchedEp),
        has_new_episode: Boolean(latCached > watchedEp && (cached.is_airing || String(it.status || 'Ongoing') === 'Ongoing')),
        is_airing: Boolean(cached.is_airing),
        next_release: cached.next_release || null,
        source: cached.source || 'cache',
        checked_at: cached.checked_at || nowIso,
      });
    } else {
      uncached.push({
        item: it,
        name: name,
        slug: slug,
        watchedEp: watchedEp,
        sheetTotal: sheetTotal,
        cacheKey: cKey,
      });
    }
  });

  if (uncached.length) {
    var reqs = [];
    uncached.forEach(function (entry) {
      var q = encodeURIComponent(entry.name);
      reqs.push({
        url: ANIKOTO_CONFIG.BASE_URL + '/filter?keyword=' + q,
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: watchHeaders_(false, null),
      });
      reqs.push({
        url: 'https://kitsu.io/api/edge/anime?filter[text]=' + q + '&page[limit]=3',
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: { Accept: 'application/vnd.api+json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' },
      });
    });

    var resps = watchFetchAllSafe_(reqs);
    uncached.forEach(function (entry, idx) {
      var aResp = resps[idx * 2];
      var kResp = resps[idx * 2 + 1];
      var anikotoLatest = 0;
      if (aResp && !aResp._error && aResp.getResponseCode() >= 200 && aResp.getResponseCode() < 300) {
        var parsed = parseAnikotoFilterHtml_(aResp.getContentText(), ANIKOTO_CONFIG.BASE_URL);
        var matched = null;
        if (entry.slug) {
          matched = parsed.find(function (p) { return p.slug === entry.slug; }) || null;
        }
        if (!matched && parsed.length) {
          var bestScore = -1;
          parsed.forEach(function (p) {
            var sc = watchTitleScore_(entry.name, p.title);
            if (sc > bestScore) {
              bestScore = sc;
              matched = p;
            }
          });
          if (bestScore < 50) matched = null;
        }
        if (matched) {
          anikotoLatest = Math.max(matched.sub_count || 0, matched.dub_count || 0, matched.total_count || 0);
        }
      }

      var isAiring = false;
      var nextRelease = null;
      var kitsuEpCount = 0;
      if (kResp && !kResp._error && kResp.getResponseCode() >= 200 && kResp.getResponseCode() < 300) {
        try {
          var kData = JSON.parse(kResp.getContentText()).data || [];
          var bestK = null;
          var bestKScore = -1;
          kData.forEach(function (kd) {
            var attrs = kd.attributes || {};
            var t = attrs.canonicalTitle || (attrs.titles && (attrs.titles.en || attrs.titles.en_jp)) || '';
            var sc = watchTitleScore_(entry.name, t);
            if (sc > bestKScore) {
              bestKScore = sc;
              bestK = attrs;
            }
          });
          if (bestK && bestKScore >= 40) {
            isAiring = String(bestK.status || '').toLowerCase() === 'current';
            nextRelease = bestK.nextRelease ? String(bestK.nextRelease) : null;
            kitsuEpCount = typeof bestK.episodeCount === 'number' ? bestK.episodeCount : 0;
          }
        } catch (_kErr) {}
      }

      var effectiveAiring = isAiring || String(entry.item.status || 'Ongoing') === 'Ongoing';
      var liveLatest = anikotoLatest > 0 ? anikotoLatest : entry.sheetTotal;
      var payloadCache = {
        latest_episode: liveLatest,
        kitsu_episode_count: kitsuEpCount,
        is_airing: effectiveAiring,
        next_release: nextRelease,
        source: anikotoLatest > 0 ? 'anikoto' : (isAiring ? 'kitsu' : 'sheet'),
        checked_at: nowIso,
      };
      watchCachePut_(entry.cacheKey, payloadCache, ttlSec);

      var finalLatest = Math.max(liveLatest, entry.sheetTotal);
      results.push({
        row_number: entry.item.row_number || entry.item.rowNumber || null,
        key: normalizeCustomListKey_(entry.name),
        name: entry.name,
        watched_episode: entry.watchedEp,
        sheet_total: entry.sheetTotal,
        latest_episode: finalLatest,
        new_episodes_count: Math.max(0, finalLatest - entry.watchedEp),
        has_new_episode: Boolean(finalLatest > entry.watchedEp && effectiveAiring),
        is_airing: effectiveAiring,
        next_release: nextRelease,
        source: payloadCache.source,
        checked_at: nowIso,
      });
    });
  }

  var byRow = {};
  var byKey = {};
  results.forEach(function (r) {
    if (r.row_number) byRow[String(r.row_number)] = r;
    if (r.key) byKey[r.key] = r;
  });
  return {
    ok: true,
    checked_at: nowIso,
    items: results,
    byRow: byRow,
    byKey: byKey,
  };
}

function omniverseCheckReleases(items) {
  try {
    return handleCheckReleases_(items);
  } catch (err) {
    return { ok: false, success: false, items: [], byRow: {}, byKey: {}, error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * STEP 4 Feature 7: Backup / Import Library (JSON & CSV restore)
 * ============================================================================ */

function handleImportLibrary_(payload) {
  var p = payload || {};
  var rawRecords = Array.isArray(p.records) ? p.records : [];
  if (!rawRecords.length && !(p.custom_lists && typeof p.custom_lists === 'object')) {
    throw makeError_('Backup payload contains no anime records to import.', 'validation_rule_error', 422);
  }

  var mode = String(p.mode || 'merge').toLowerCase() === 'skip_existing' ? 'skip_existing' : 'merge';
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();

  var existingByKey = {};
  var emptyReserved = [];
  var emptyPrimary = [];
  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var existingName = String(colAVals[i][0] || '').trim();
    if (existingName) {
      existingByKey[existingName.toLowerCase()] = rowNum;
    } else if (rowNum >= OMNIVERSE_CONFIG.RESERVED_START_ROW) {
      emptyReserved.push(rowNum);
    } else {
      emptyPrimary.push(rowNum);
    }
  }
  var freeSlots = emptyReserved.concat(emptyPrimary);
  ensureBlankMetadataHeaders_(sheet);

  var added = 0;
  var updated = 0;
  var skipped = 0;
  var errors = [];
  var maxImport = Math.min(rawRecords.length, numRows);

  for (var idx = 0; idx < maxImport; idx++) {
    var item = rawRecords[idx];
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    var name = String(item.name || item.title || '').trim();
    if (!name) {
      skipped += 1;
      continue;
    }
    try {
      var status = normalizeStatus_(item.status || 'Plan to Watch');
      var epNow = parseNonNegInt_(
        item.episode_watching_now !== undefined ? item.episode_watching_now : item.currentEpisode,
        0
      );
      var epTotal = parseNonNegInt_(
        item.episodes_in_season !== undefined ? item.episodes_in_season : item.totalEpisodes,
        0
      );
      validateBusinessRules_(status, epNow, epTotal);
      var ratingVal = parseOptionalRating_(item.rating);
      var yearVal = parseOptionalYear_(item.catalogue_release_year !== undefined ? item.catalogue_release_year : item.release_year);
      var metaBlock = [
        String(item.genre || '').trim(),
        String(item.platform || '').trim(),
        ratingVal,
        String(item.notes || '').trim(),
        String(item.franchise || '').trim(),
        sanitizeHttps_(item.catalogue_poster_url || item.poster_url),
        String(item.catalogue_synopsis || item.synopsis || '').trim(),
        yearVal,
        sanitizeHttps_(item.catalogue_source_url || item.source_url),
      ];

      var lk = name.toLowerCase();
      if (existingByKey[lk]) {
        if (mode === 'skip_existing') {
          skipped += 1;
          continue;
        }
        var existRow = existingByKey[lk];
        SheetService.writeBlockSafe(sheet, existRow, 3, [status, epNow, epTotal]);
        SheetService.writeBlockSafe(sheet, existRow, 8, metaBlock);
        updated += 1;
      } else {
        if (!freeSlots.length) {
          errors.push("Skipped '" + name + "': Sheet capacity (" + numRows + ' slots) is full.');
          continue;
        }
        var targetRow = freeSlots.shift();
        ensureFGFormulas_(sheet, targetRow);
        writeCellSafe_(sheet, targetRow, 1, name);
        SheetService.writeBlockSafe(sheet, targetRow, 3, [status, epNow, epTotal]);
        SheetService.writeBlockSafe(sheet, targetRow, 8, metaBlock);
        existingByKey[lk] = targetRow;
        added += 1;
      }
    } catch (rowErr) {
      errors.push(name + ': ' + (rowErr && rowErr.message ? rowErr.message : String(rowErr)));
    }
  }

  var customRestored = 0;
  if (p.custom_lists && typeof p.custom_lists === 'object' && !Array.isArray(p.custom_lists)) {
    Object.keys(p.custom_lists).forEach(function (k) {
      var entry = p.custom_lists[k];
      if (!entry || !entry.name || !Array.isArray(entry.tags) || !entry.tags.length) return;
      try {
        handleSetCustomTags_({
          name: entry.name,
          rowNumber: existingByKey[String(entry.name).trim().toLowerCase()] || entry.row_number || null,
          tags: entry.tags,
        });
        customRestored += 1;
      } catch (_tagErr) {}
    });
  }

  if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
    SpreadsheetApp.flush();
  }
  SheetCacheService.invalidateBootstrap();

  return {
    ok: true,
    added: added,
    updated: updated,
    skipped: skipped,
    custom_lists_restored: customRestored,
    errors: errors,
    total_processed: added + updated + skipped,
  };
}

function omniverseImportLibrary(payload) {
  try {
    return withScriptLock_(function () {
      return handleImportLibrary_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * PHASE 2 (Tier 1): Sheet Health Scanner & Safe Fix + Isolated Metadata IDs
 * ============================================================================ */

function scanSheetHealthIssues_(sheet, b9Rules) {
  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var values = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 16).getDisplayValues();
  var seenByName = {};
  var issues = [];
  var summary = {
    missing_poster: 0,
    missing_metadata: 0,
    duplicate_titles: 0,
    broken_links: 0,
  };
  var totalScanned = 0;
  var fixableCount = 0;

  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var rawRow = values[i] || [];
    var rawName = cleanSheetText_(rawRow[0]);
    if (!rawName) continue;
    totalScanned += 1;

    var rec = rowToRecord_(rowNum, rawRow, b9Rules);
    if (!rec) continue;

    var lk = normalizeCustomListKey_(rawName);
    if (seenByName[lk]) {
      summary.duplicate_titles += 1;
      issues.push({
        row_number: rowNum,
        name: rawName,
        type: 'duplicate_titles',
        severity: 'warn',
        fixable: false,
        message: 'Duplicate title also on row ' + seenByName[lk],
      });
    } else {
      seenByName[lk] = rowNum;
    }

    var rawPoster = cleanSheetText_(rawRow[12]);
    var rawSource = cleanSheetText_(rawRow[15]);
    var badPoster = Boolean(rawPoster && !sanitizeHttps_(rawPoster));
    var badSource = Boolean(rawSource && !sanitizeHttps_(rawSource));
    if (badPoster || badSource) {
      summary.broken_links += 1;
      issues.push({
        row_number: rowNum,
        name: rawName,
        type: 'broken_links',
        severity: 'warn',
        fixable: Boolean((rawPoster && /^http:\/\//i.test(rawPoster)) || (rawSource && /^http:\/\//i.test(rawSource))),
        message: (badPoster ? 'Invalid poster URL (Col M)' : '') + (badPoster && badSource ? ' & ' : '') + (badSource ? 'Invalid source URL (Col P)' : ''),
      });
    }

    var missingPoster = !rec.resolved_poster_url;
    var missingMeta = !rec.catalogue_synopsis || rec.catalogue_release_year === null || !rec.genre;
    if (missingPoster) {
      summary.missing_poster += 1;
      issues.push({
        row_number: rowNum,
        name: rawName,
        type: 'missing_poster',
        severity: 'info',
        fixable: true,
        message: 'Missing poster artwork (Col M / B9)',
      });
    }
    if (missingMeta) {
      summary.missing_metadata += 1;
      issues.push({
        row_number: rowNum,
        name: rawName,
        type: 'missing_metadata',
        severity: 'info',
        fixable: true,
        message: 'Empty metadata fields (' + [!rec.genre ? 'Genre' : '', !rec.catalogue_synopsis ? 'Synopsis' : '', rec.catalogue_release_year === null ? 'Year' : ''].filter(Boolean).join(', ') + ')',
      });
    }
    if (missingPoster || missingMeta) fixableCount += 1;
  }

  return {
    total_scanned: totalScanned,
    issues_count: issues.length,
    fixable_count: fixableCount,
    summary: summary,
    issues: issues.slice(0, 80),
  };
}

function handleFixSafeSheetIssues_(payload) {
  var limit = Math.max(1, Math.min(12, parseInt((payload && payload.limit) || 8, 10) || 8));
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));
  var scan = scanSheetHealthIssues_(sheet, b9Rules);
  var candidateRows = {};
  (scan.issues || []).forEach(function (iss) {
    if (iss.fixable && iss.row_number && !candidateRows[iss.row_number]) {
      candidateRows[iss.row_number] = iss.name;
    }
  });
  var rowNums = Object.keys(candidateRows).map(Number).sort(function (a, b) { return a - b; }).slice(0, limit);
  var fixedRows = [];
  var errors = [];

  rowNums.forEach(function (rNum) {
    var rName = candidateRows[rNum];
    try {
      var res = handleEnrich_({ rowNumber: rNum, expectedName: rName });
      var currentVals = sheet.getRange(rNum, 1, 1, 16).getDisplayValues()[0];
      var curRec = rowToRecord_(rNum, currentVals, b9Rules);
      var extraFields = (res && res.enriched_fields ? res.enriched_fields : []).slice();
      if (curRec && !curRec.genre) {
        var kRes = handleSearchKitsu_({ q: rName, limit: 1 });
        var firstItem = kRes && kRes.results && kRes.results[0];
        if (firstItem && Array.isArray(firstItem.genres) && firstItem.genres.length) {
          SheetService.writeBlockSafe(sheet, rNum, 8, [firstItem.genres.slice(0, 3).join(', ')]);
          extraFields.push('genre');
        }
      }
      if (extraFields.length) {
        fixedRows.push({ row_number: rNum, name: rName, fields: extraFields });
      }
    } catch (fixErr) {
      errors.push(rName + ': ' + (fixErr && fixErr.message ? fixErr.message : String(fixErr)));
    }
  });

  if (fixedRows.length > 0) {
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();
  }
  var afterScan = scanSheetHealthIssues_(sheet, b9Rules);
  return {
    ok: true,
    fixed_count: fixedRows.length,
    fixed_rows: fixedRows,
    remaining_fixable: afterScan.fixable_count,
    data_health: afterScan,
    errors: errors,
  };
}

function omniverseScanSheetHealth() {
  try {
    return handleDiagnostics_();
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseFixSafeSheetIssues(payload) {
  try {
    return withScriptLock_(function () {
      return handleFixSafeSheetIssues_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function getMetadataIdsSheet_(ss, createIfMissing) {
  if (!ss) return null;
  var name = APP_CONFIG.METADATA_IDS_SHEET_NAME || 'Metadata IDs';
  var sheet = ss.getSheetByName(name);
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, 6).setValues([['Anime Key', 'Anime Name', 'Row Number', 'MAL ID', 'AniList ID', 'Updated At']]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    try {
      var hdr = sheet.getRange(1, 1, 1, 6);
      if (typeof hdr.setFontWeight === 'function') hdr.setFontWeight('bold');
    } catch (_hdrErr) {}
  }
  return sheet || null;
}

function readMetadataIdsMap_(ss) {
  var sheet = getMetadataIdsSheet_(ss, false);
  var byKey = {};
  var items = [];
  if (!sheet) return { byKey: byKey, items: items };
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 0;
  if (lastRow < 2) return { byKey: byKey, items: items };
  var values = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  for (var i = 0; i < values.length; i++) {
    var row = values[i] || [];
    var animeName = String(row[1] || '').trim();
    var key = normalizeCustomListKey_(row[0] || animeName);
    if (!key) continue;
    var malId = parseInt(row[3], 10);
    var anilistId = parseInt(row[4], 10);
    if ((isNaN(malId) || malId <= 0) && (isNaN(anilistId) || anilistId <= 0)) continue;
    var rowNum = parseInt(row[2], 10);
    var entry = {
      sheet_row: i + 2,
      key: key,
      name: animeName || key,
      row_number: !isNaN(rowNum) && rowNum > 0 ? rowNum : null,
      mal_id: !isNaN(malId) && malId > 0 ? malId : null,
      anilist_id: !isNaN(anilistId) && anilistId > 0 ? anilistId : null,
      updated_at: row[5] ? String(row[5]) : '',
    };
    byKey[key] = entry;
    items.push(entry);
  }
  return { byKey: byKey, items: items };
}

function resolveExternalIdsForAnime_(title) {
  var cleaned = String(title || '').trim();
  if (!cleaned) return null;
  var cacheKey = watchCacheKey_('extids:', cleaned.toLowerCase());
  var cached = watchCacheGet_(cacheKey);
  if (cached) return cached;

  var found = null;
  try {
    var gql = 'query ($search: String) { Media(search: $search, type: ANIME, sort: SEARCH_MATCH) { id idMal title { romaji english } } }';
    var resp = UrlFetchApp.fetch('https://graphql.anilist.co', {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({ query: gql, variables: { search: cleaned } }),
      headers: { Accept: 'application/json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' },
    });
    if (resp.getResponseCode() >= 200 && resp.getResponseCode() < 300) {
      var media = JSON.parse(resp.getContentText())?.data?.Media;
      if (media && (media.id || media.idMal)) {
        found = {
          anilist_id: media.id ? Number(media.id) : null,
          mal_id: media.idMal ? Number(media.idMal) : null,
          source: 'anilist',
        };
      }
    }
  } catch (_aniErr) {}

  if (!found) {
    try {
      var jResp = UrlFetchApp.fetch('https://api.jikan.moe/v4/anime?q=' + encodeURIComponent(cleaned) + '&limit=1', {
        method: 'get',
        muteHttpExceptions: true,
        headers: { Accept: 'application/json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' },
      });
      if (jResp.getResponseCode() >= 200 && jResp.getResponseCode() < 300) {
        var jData = JSON.parse(jResp.getContentText()).data;
        if (Array.isArray(jData) && jData[0] && jData[0].mal_id) {
          found = { mal_id: Number(jData[0].mal_id), anilist_id: null, source: 'jikan' };
        }
      }
    } catch (_jikErr) {}
  }

  if (found) watchCachePut_(cacheKey, found, 86400);
  return found;
}

function handleGetMetadataIds_() {
  var ctx = getAnimeSheet_();
  var data = readMetadataIdsMap_(ctx.ss);
  return {
    ok: true,
    sheet_name: APP_CONFIG.METADATA_IDS_SHEET_NAME || 'Metadata IDs',
    items: data.items,
    byKey: data.byKey,
  };
}

function handleSyncMetadataIds_(payload) {
  var p = payload || {};
  var ctx = getAnimeSheet_();
  var sheet = getMetadataIdsSheet_(ctx.ss, true);
  var existingData = readMetadataIdsMap_(ctx.ss);
  var nowIso = new Date().toISOString();
  var targets = [];

  if (p.batch) {
    var limit = Math.max(1, Math.min(10, parseInt(p.limit || 6, 10) || 6));
    var boot = handleBootstrap_();
    (boot.records || []).forEach(function (r) {
      var lk = normalizeCustomListKey_(r.name);
      var ex = existingData.byKey[lk];
      if (!ex || (!ex.mal_id && !ex.anilist_id)) {
        targets.push({ name: r.name, rowNumber: r.row_number });
      }
    });
    targets = targets.slice(0, limit);
  } else {
    var name = String(p.name || '').trim();
    if (!name) throw makeError_('Anime name is required for Metadata ID sync.', 'validation_rule_error', 422);
    targets.push({
      name: name,
      rowNumber: p.rowNumber || null,
      mal_id: p.mal_id ? parseInt(p.mal_id, 10) : null,
      anilist_id: p.anilist_id ? parseInt(p.anilist_id, 10) : null,
    });
  }

  var synced = [];
  var errors = [];
  targets.forEach(function (t) {
    var key = normalizeCustomListKey_(t.name);
    if (!key) return;
    var cur = existingData.byKey[key];
    var malId = t.mal_id || (cur && cur.mal_id) || null;
    var anilistId = t.anilist_id || (cur && cur.anilist_id) || null;
    if (!malId || !anilistId) {
      var resolved = resolveExternalIdsForAnime_(t.name);
      if (resolved) {
        if (!malId && resolved.mal_id) malId = resolved.mal_id;
        if (!anilistId && resolved.anilist_id) anilistId = resolved.anilist_id;
      }
    }
    if (!malId && !anilistId) {
      errors.push("No MAL/AniList ID match found for '" + t.name + "'.");
      return;
    }
    var safeRow = t.rowNumber ? parseInt(t.rowNumber, 10) : (cur && cur.row_number ? cur.row_number : '');
    if (cur && cur.sheet_row) {
      sheet.getRange(cur.sheet_row, 1, 1, 6).setValues([[key, t.name, safeRow || '', malId || '', anilistId || '', nowIso]]);
    } else {
      var nextRow = Math.max(2, (typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1) + 1);
      sheet.getRange(nextRow, 1, 1, 6).setValues([[key, t.name, safeRow || '', malId || '', anilistId || '', nowIso]]);
      existingData = readMetadataIdsMap_(ctx.ss);
    }
    synced.push({ key: key, name: t.name, mal_id: malId, anilist_id: anilistId });
  });

  if (synced.length > 0) {
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
    SheetCacheService.invalidateBootstrap();
  }
  var refreshed = readMetadataIdsMap_(ctx.ss);
  return {
    ok: true,
    sheet_name: APP_CONFIG.METADATA_IDS_SHEET_NAME || 'Metadata IDs',
    synced_count: synced.length,
    synced: synced,
    errors: errors,
    byKey: refreshed.byKey,
  };
}

function omniverseGetMetadataIds() {
  try {
    return handleGetMetadataIds_();
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseSyncMetadataIds(payload) {
  try {
    return withScriptLock_(function () {
      return handleSyncMetadataIds_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * PHASE 3 (Tier 1 completion): Daily Automatic Drive Backup (keep last 7)
 * ============================================================================ */

function getDriveBackupFolder_() {
  if (typeof DriveApp === 'undefined') {
    throw makeError_('DriveApp service is unavailable.', 'configuration_error', 503);
  }
  var folderName = APP_CONFIG.DRIVE_BACKUP_FOLDER || 'Omniverse Backups';
  var iter = DriveApp.getFoldersByName(folderName);
  if (iter.hasNext()) return iter.next();
  return DriveApp.createFolder(folderName);
}

function findDailyBackupTriggers_() {
  if (typeof ScriptApp === 'undefined' || typeof ScriptApp.getProjectTriggers !== 'function') return [];
  return ScriptApp.getProjectTriggers().filter(function (tr) {
    return typeof tr.getHandlerFunction === 'function' && tr.getHandlerFunction() === 'runDailyDriveBackup';
  });
}

function getDriveBackupStatus_() {
  var triggers = [];
  var triggerError = null;
  try {
    triggers = findDailyBackupTriggers_();
  } catch (trErr) {
    triggerError = trErr && trErr.message ? trErr.message : String(trErr);
  }
  var meta = null;
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(APP_CONFIG.DRIVE_BACKUP_PROP_KEY || 'OMNIVERSE_DRIVE_BACKUP_META');
    if (raw) meta = JSON.parse(raw);
  } catch (_mErr) {
    meta = null;
  }
  return {
    ok: true,
    folder_name: APP_CONFIG.DRIVE_BACKUP_FOLDER || 'Omniverse Backups',
    keep_count: APP_CONFIG.DRIVE_BACKUP_KEEP || 7,
    trigger_enabled: triggers.length > 0,
    trigger_count: triggers.length,
    trigger_error: triggerError,
    last_backup_at: (meta && meta.last_backup_at) || null,
    last_file_name: (meta && meta.last_file_name) || null,
    kept_files: (meta && meta.kept_files) || 0,
  };
}

function runDailyDriveBackup() {
  var boot = handleBootstrap_({ bypassCache: true });
  var folder = getDriveBackupFolder_();
  var now = new Date();
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var stamp =
    now.getUTCFullYear() +
    '-' +
    pad(now.getUTCMonth() + 1) +
    '-' +
    pad(now.getUTCDate()) +
    '-' +
    pad(now.getUTCHours()) +
    pad(now.getUTCMinutes());
  var fileName = 'omniverse-backup-' + stamp + '.json';
  var backupObj = {
    version: 1,
    app: 'lucifer_omniverse',
    sheet: APP_CONFIG.SHEET_NAME,
    exported_at: now.toISOString(),
    total_records: (boot.records || []).length,
    records: boot.records || [],
    custom_lists: boot.custom_lists || {},
    metadata_ids: boot.metadata_ids || {},
  };

  folder.createFile(fileName, JSON.stringify(backupObj, null, 2), 'application/json');

  var files = [];
  var fIter = folder.getFiles();
  while (fIter.hasNext()) {
    var f = fIter.next();
    var fn = typeof f.getName === 'function' ? String(f.getName()) : '';
    if (fn.indexOf('omniverse-backup-') === 0) {
      var createdMs = typeof f.getDateCreated === 'function' && f.getDateCreated() ? f.getDateCreated().getTime() : 0;
      files.push({ file: f, name: fn, createdMs: createdMs });
    }
  }
  files.sort(function (a, b) {
    return b.createdMs - a.createdMs || b.name.localeCompare(a.name);
  });

  var keepMax = APP_CONFIG.DRIVE_BACKUP_KEEP || 7;
  var pruned = 0;
  for (var i = keepMax; i < files.length; i++) {
    try {
      if (typeof files[i].file.setTrashed === 'function') {
        files[i].file.setTrashed(true);
        pruned += 1;
      }
    } catch (_pruneErr) {}
  }

  var keptCount = Math.min(files.length, keepMax);
  var meta = {
    last_backup_at: now.toISOString(),
    last_file_name: fileName,
    kept_files: keptCount,
    pruned_files: pruned,
  };
  try {
    PropertiesService.getScriptProperties().setProperty(APP_CONFIG.DRIVE_BACKUP_PROP_KEY || 'OMNIVERSE_DRIVE_BACKUP_META', JSON.stringify(meta));
  } catch (_propErr) {}

  var status = getDriveBackupStatus_();
  return Object.assign({}, status, {
    ok: true,
    created_file: fileName,
    pruned_files: pruned,
    total_records: backupObj.total_records,
  });
}

function toggleDailyDriveBackup_(enable) {
  if (typeof ScriptApp === 'undefined') {
    throw makeError_('ScriptApp trigger service is unavailable.', 'configuration_error', 503);
  }
  var existing = findDailyBackupTriggers_();
  existing.forEach(function (tr) {
    ScriptApp.deleteTrigger(tr);
  });
  if (enable) {
    ScriptApp.newTrigger('runDailyDriveBackup').timeBased().everyDays(1).atHour(3).create();
  }
  return getDriveBackupStatus_();
}

function omniverseGetDriveBackupStatus() {
  try {
    return getDriveBackupStatus_();
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseToggleDailyDriveBackup(enable) {
  try {
    return toggleDailyDriveBackup_(Boolean(enable));
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseRunDriveBackupNow() {
  try {
    return withScriptLock_(function () {
      return runDailyDriveBackup();
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

/* ============================================================================
 * MULTI-SEASON SERIES CONSOLIDATION (ANIKOTO UNIFIED SERIES + SAFE BACKUP)
 * ============================================================================ */

var SeriesConsolidator_ = {
  CURATED_SERIES: [
    {
      pattern: /^naruto[\s:]*shippuden\b/i,
      canonicalTitle: 'Naruto Shippuden',
      canonicalKey: 'naruto shippuden',
      franchise: 'Naruto',
      knownTotalFloor: 500,
    },
    {
      pattern: /^naruto(?:\s*(?:seasons?|s\d+|\(\d{4}\)))?\b(?!.*shippuden)/i,
      exactCheck: function (low) {
        return low === 'naruto' || /^naruto\s+(?:seasons?\s*\d|s\d|\(\d{4})/i.test(low);
      },
      canonicalTitle: 'Naruto',
      canonicalKey: 'naruto',
      franchise: 'Naruto',
      knownTotalFloor: 220,
    },
    {
      pattern: /^dr\.?\s*stone\b/i,
      canonicalTitle: 'Dr. Stone',
      canonicalKey: 'dr stone',
      franchise: 'Dr. Stone',
    },
    {
      pattern: /^(?:my hero academia|boku no hero academia)\b/i,
      canonicalTitle: 'My Hero Academia',
      canonicalKey: 'my hero academia',
      franchise: 'My Hero Academia',
    },
    {
      pattern: /^bleach\b/i,
      excludePattern: /\b(?:movie|memories in the rain|fade to black|hell verse|diamonddust|sealed sword|karaburi)\b/i,
      canonicalTitle: 'Bleach',
      canonicalKey: 'bleach',
      franchise: 'Bleach',
      knownTotalFloor: 366,
    },
    {
      pattern: /^one piece\b/i,
      excludePattern: /\b(?:movie|film|stampede|strong world)\b/i,
      canonicalTitle: 'One Piece',
      canonicalKey: 'one piece',
      franchise: 'One Piece',
    },
    {
      pattern: /^(?:demon slayer|kimetsu no yaiba)\b/i,
      excludePattern: /\b(?:movie|hinokami|kimetsu gakuen)\b/i,
      canonicalTitle: 'Demon Slayer',
      canonicalKey: 'demon slayer',
      franchise: 'Demon Slayer',
    },
    {
      pattern: /^jujutsu kaisen\b/i,
      excludePattern: /\b(?:movie|0)\b/i,
      canonicalTitle: 'Jujutsu Kaisen',
      canonicalKey: 'jujutsu kaisen',
      franchise: 'Jujutsu Kaisen',
    },
    {
      pattern: /^(?:attack on titan|shingeki no kyojin)\b/i,
      excludePattern: /\b(?:junior high|movie|10-pun)\b/i,
      canonicalTitle: 'Attack on Titan',
      canonicalKey: 'attack on titan',
      franchise: 'Attack on Titan',
    },
    {
      pattern: /^code geass\b/i,
      excludePattern: /\b(?:akito|recap|movie)\b/i,
      canonicalTitle: 'Code Geass',
      canonicalKey: 'code geass',
      franchise: 'Code Geass',
    },
    {
      pattern: /^(?:mobile suit\s+)?gundam[:\s]+(?:the\s+)?witch from mercury\b/i,
      canonicalTitle: 'Gundam: Witch from Mercury',
      canonicalKey: 'gundam witch from mercury',
      franchise: 'Gundam: Witch from Mercury',
    },
    {
      pattern: /^avatar(?:\s+book\b|\s*:\s*the last airbender)/i,
      canonicalTitle: 'Avatar: The Last Airbender',
      canonicalKey: 'avatar the last airbender',
      franchise: 'Avatar',
    },
    {
      pattern: /^hunter\s*[x×]\s*hunter\b/i,
      canonicalTitle: 'Hunter x Hunter',
      canonicalKey: 'hunter x hunter',
      franchise: 'Hunter x Hunter',
      knownTotalFloor: 148,
    },
    {
      pattern: /^black clover\b/i,
      excludePattern: /\b(?:movie|sword of the wizard king)\b/i,
      canonicalTitle: 'Black Clover',
      canonicalKey: 'black clover',
      franchise: 'Black Clover',
      knownTotalFloor: 170,
    },
  ],

  normalizeKey: function (raw) {
    return String(raw || '')
      .toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[–—]/g, '-')
      .replace(/×/g, 'x')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  },

  extractSeasonOrder: function (name) {
    var s = String(name || '');
    var bookMatch = s.match(/\b(?:book|season|seasons|s|part|cour)\s*(\d+)/i);
    if (bookMatch) return parseInt(bookMatch[1], 10) || 1;
    var ordMatch = s.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i);
    if (ordMatch) return parseInt(ordMatch[1], 10) || 1;
    if (/\bfinal\s+season\b/i.test(s)) return 90;
    if (/\bspecial\b/i.test(s)) return 3;
    var romanMatch = s.match(/\s+(II|III|IV|V|VI)$/i);
    if (romanMatch) {
      var map = { II: 2, III: 3, IV: 4, V: 5, VI: 6 };
      return map[romanMatch[1].toUpperCase()] || 2;
    }
    return 1;
  },

  stripSeasonSuffix: function (rawTitle) {
    var s = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    if (!s) return { clean: '', stripped: false };
    // Never strip "(Movie)" or "(Film)" titles into TV series accidentally
    if (/\((?:movie|film)\)\s*$/i.test(s)) {
      return { clean: s, stripped: false };
    }
    var prev = s;
    for (var pass = 0; pass < 3; pass++) {
      var next = s
        .replace(/\s*\((?:season\s*\d+[^)]*|\d{4}\s+series|tv\s+series)\)\s*$/i, '')
        .replace(/\s*(?:[:\-–—]\s*)?(?:the\s+final\s+season|final\s+season)(?:\s+parts?\s*\d+[^()]*)?(?:\s*\([^)]*\))?\s*$/i, '')
        .replace(/\s*(?:[:\-–—]\s*)?(?:seasons?\s*\d+(?:\s*[-–—&,]\s*\d+)*|s\d+|part\s*\d+|cour\s*\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*\([^)]*\))?\s*$/i, '')
        .replace(/\s+(?:tv\s+series|book\s+\d+(?::.*)?)\s*$/i, '')
        .replace(/\s+(?:II|III|IV|V|VI)\s*$/i, '')
        .replace(/[:\-–—]+\s*$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!next || next === s || next.length < 3) break;
      s = next;
    }
    return { clean: s, stripped: s.toLowerCase() !== prev.toLowerCase() };
  },

  resolveCanonicalMeta: function (name, sourceUrl) {
    var cleanName = String(name || '').replace(/\s+/g, ' ').trim();
    var low = cleanName.toLowerCase();
    for (var i = 0; i < this.CURATED_SERIES.length; i++) {
      var rule = this.CURATED_SERIES[i];
      if (rule.excludePattern && rule.excludePattern.test(cleanName)) continue;
      var matched = rule.exactCheck ? rule.exactCheck(low) : rule.pattern.test(cleanName);
      if (matched) {
        return {
          canonicalTitle: rule.canonicalTitle,
          canonicalKey: rule.canonicalKey,
          franchise: rule.franchise,
          knownTotalFloor: rule.knownTotalFloor || 0,
          hasSeasonTag: cleanName.toLowerCase() !== rule.canonicalTitle.toLowerCase(),
          seasonOrder: this.extractSeasonOrder(cleanName),
        };
      }
    }
    var strippedInfo = this.stripSeasonSuffix(cleanName);
    var cTitle = strippedInfo.clean || cleanName;
    return {
      canonicalTitle: cTitle,
      canonicalKey: this.normalizeKey(cTitle),
      franchise: '',
      knownTotalFloor: 0,
      hasSeasonTag: strippedInfo.stripped,
      seasonOrder: this.extractSeasonOrder(cleanName),
    };
  },

  normalizeNewSeriesName: function (rawName) {
    var clean = String(rawName || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    // Keep explicit non-S1 sequel names (e.g. "Dandadan Season 2") when adding standalone; strip "Season 1", "TV Series", "(2011 Series)"
    var simplified = clean
      .replace(/\s*\((?:2011\s+series|tv\s+series)\)\s*$/i, '')
      .replace(/\s+(?:season\s*1|s1|part\s*1|1st\s+season|tv\s+series)(?:\s*\([^)]*\))?\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    return simplified || clean;
  },

  shouldPreventDuplicateSeasonAdd: function (incomingName, existingName) {
    var metaIn = this.resolveCanonicalMeta(incomingName, '');
    var metaEx = this.resolveCanonicalMeta(existingName, '');
    if (!metaIn.canonicalKey || metaIn.canonicalKey !== metaEx.canonicalKey) return false;
    return metaIn.hasSeasonTag || this.normalizeKey(incomingName) === this.normalizeKey(existingName);
  },

  isRedundantPlaceholderRow: function (rec, allRowsInGroup) {
    if (!rec || allRowsInGroup.length < 2) return false;
    var recMeta = this.resolveCanonicalMeta(rec.name, rec.catalogue_source_url);
    var seasonRows = allRowsInGroup.filter(function (other) {
      if (!other || other.row_number === rec.row_number) return false;
      var om = SeriesConsolidator_.resolveCanonicalMeta(other.name, other.catalogue_source_url);
      return om.hasSeasonTag;
    });
    if (!seasonRows.length) return false;
    if (!recMeta.hasSeasonTag && Number(rec.row_number) >= OMNIVERSE_CONFIG.RESERVED_START_ROW) {
      return true;
    }
    if (rec.slot_tier === 'reserved' && Number(rec.episode_watching_now) === Number(rec.episodes_in_season)) {
      var hasOngoingSibling = seasonRows.some(function (s) {
        return s.status === 'Ongoing' && Number(s.episodes_in_season) === Number(rec.episodes_in_season);
      });
      if (hasOngoingSibling) return true;
      var matchesSeasonOneTotal = seasonRows.some(function (s) {
        return Number(s.episodes_in_season) === Number(rec.episodes_in_season) && Number(s.episode_watching_now) === Number(rec.episode_watching_now);
      });
      if (matchesSeasonOneTotal) return true;
    }
    return false;
  },

  isBadKitsuUrl: function (url) {
    var s = String(url || '').toLowerCase();
    return s.indexOf('ani-kuri15') !== -1 || s.indexOf('10-pun-de-oitsukeru') !== -1;
  },

  mergeGroup: function (groupRows, anikotoFloorResolver) {
    var sorted = groupRows.slice().sort(function (a, b) {
      var ma = SeriesConsolidator_.resolveCanonicalMeta(a.name, a.catalogue_source_url);
      var mb = SeriesConsolidator_.resolveCanonicalMeta(b.name, b.catalogue_source_url);
      return (ma.seasonOrder - mb.seasonOrder) || (Number(a.row_number) - Number(b.row_number));
    });
    var meta0 = this.resolveCanonicalMeta(sorted[0].name, sorted[0].catalogue_source_url);

    // Prefer lowest primary-block row as the kept target row
    var primarySorted = sorted.slice().sort(function (a, b) {
      var pa = Number(a.row_number) < OMNIVERSE_CONFIG.RESERVED_START_ROW ? 0 : 1;
      var pb = Number(b.row_number) < OMNIVERSE_CONFIG.RESERVED_START_ROW ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return Number(a.row_number) - Number(b.row_number);
    });
    var keepRow = primarySorted[0];
    var clearRows = sorted.filter(function (r) { return r.row_number !== keepRow.row_number; });

    var included = sorted.filter(function (r) {
      return !SeriesConsolidator_.isRedundantPlaceholderRow(r, sorted);
    });
    if (!included.length) included = [keepRow];

    var watchedSum = 0;
    var totalSum = 0;
    var maxSingleTotal = 0;
    included.forEach(function (r) {
      var w = Math.max(0, Number(r.episode_watching_now) || 0);
      var t = Math.max(0, Number(r.episodes_in_season) || 0);
      watchedSum += w;
      totalSum += t;
      if (t > maxSingleTotal) maxSingleTotal = t;
    });

    var liveFloor = typeof anikotoFloorResolver === 'function' ? Number(anikotoFloorResolver(meta0, sorted) || 0) : 0;
    var knownFloor = Math.max(meta0.knownTotalFloor || 0, liveFloor);

    // Keep the active ongoing row's real episode count/total rather than inflating summed franchise totals
    // (e.g. Naruto Shippuden 96/500 instead of 1095/1727).
    var mergedTotal = totalSum;
    var activeOngoingRows = included.filter(function (r) { return r.status === 'Ongoing'; });
    if (knownFloor > 0 && activeOngoingRows.length > 0 && totalSum > knownFloor) {
      var fullSeriesOngoing = activeOngoingRows.filter(function (r) {
        return Number(r.episodes_in_season) >= knownFloor;
      })[0];
      var chosenOngoing = fullSeriesOngoing || activeOngoingRows.sort(function (a, b) {
        return (Number(b.episodes_in_season) || 0) - (Number(a.episodes_in_season) || 0);
      })[0];
      mergedTotal = Math.max(knownFloor, Math.min(Number(chosenOngoing.episodes_in_season) || knownFloor, maxSingleTotal >= knownFloor ? maxSingleTotal : knownFloor));
      watchedSum = Math.max(0, Number(chosenOngoing.episode_watching_now) || 0);
    } else if (knownFloor > 0 && maxSingleTotal >= knownFloor && totalSum > maxSingleTotal) {
      mergedTotal = Math.max(knownFloor, maxSingleTotal);
    } else if (knownFloor > mergedTotal && included.some(function (r) { return String(r.catalogue_source_url || '').indexOf('anikoto.cz') !== -1; })) {
      mergedTotal = knownFloor;
    }
    if (mergedTotal < watchedSum) mergedTotal = watchedSum;

    var hasOngoing = included.some(function (r) { return r.status === 'Ongoing'; });
    var allCompleted = included.every(function (r) { return r.status === 'Completed'; });
    var hasOnHold = included.some(function (r) { return r.status === 'On Hold'; });
    var hasDropped = included.some(function (r) { return r.status === 'Dropped'; });

    var mergedStatus = 'Plan to Watch';
    if (hasOngoing || (watchedSum > 0 && watchedSum < mergedTotal)) {
      mergedStatus = 'Ongoing';
    } else if (allCompleted && mergedTotal > 0) {
      mergedStatus = 'Completed';
      watchedSum = mergedTotal;
    } else if (hasOnHold) {
      mergedStatus = 'On Hold';
    } else if (hasDropped) {
      mergedStatus = 'Dropped';
    } else if (watchedSum >= mergedTotal && mergedTotal > 0) {
      mergedStatus = 'Completed';
      watchedSum = mergedTotal;
    }
    validateBusinessRules_(mergedStatus, watchedSum, mergedTotal);

    var pickFirstText = function (field) {
      for (var j = 0; j < sorted.length; j++) {
        var val = String(sorted[j][field] || '').trim();
        if (val) return val;
      }
      return '';
    };

    // Rating: average non-zero ratings
    var ratingSum = 0;
    var ratingCount = 0;
    included.forEach(function (r) {
      if (typeof r.rating === 'number' && r.rating > 0) {
        ratingSum += r.rating;
        ratingCount += 1;
      }
    });
    var mergedRating = ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : '';

    // Notes: deduplicate non-empty unique notes
    var noteList = [];
    included.forEach(function (r) {
      var n = String(r.notes || '').trim();
      if (n && noteList.indexOf(n) === -1) noteList.push(n);
    });
    var mergedNotes = noteList.join(' • ').slice(0, 400);

    // Poster: preserve existing catalogue_poster_url OR resolved_poster_url before renaming Col A
    var mergedPoster = '';
    for (var pi = 0; pi < sorted.length; pi++) {
      var candP = sanitizeHttps_(sorted[pi].catalogue_poster_url) || sanitizeHttps_(sorted[pi].resolved_poster_url);
      if (candP && !this.isBadKitsuUrl(sorted[pi].catalogue_source_url)) {
        mergedPoster = candP;
        break;
      }
    }
    if (!mergedPoster) {
      for (var pj = 0; pj < sorted.length; pj++) {
        var anyP = sanitizeHttps_(sorted[pj].resolved_poster_url) || sanitizeHttps_(sorted[pj].catalogue_poster_url);
        if (anyP) { mergedPoster = anyP; break; }
      }
    }

    // Release year: earliest valid year (ignore bad Kitsu match years if Anikoto match exists)
    var minYear = null;
    sorted.forEach(function (r) {
      if (SeriesConsolidator_.isBadKitsuUrl(r.catalogue_source_url)) return;
      var y = parseInt(r.catalogue_release_year, 10);
      if (!isNaN(y) && y >= 1960 && y <= 2100 && (minYear === null || y < minYear)) {
        minYear = y;
      }
    });

    // Source URL: strictly prefer anikoto.cz watch URL, else non-bad Kitsu URL
    var mergedSourceUrl = '';
    for (var si = 0; si < sorted.length; si++) {
      var u = sanitizeHttps_(sorted[si].catalogue_source_url);
      if (u && u.indexOf('anikoto.cz/watch/') !== -1) {
        mergedSourceUrl = u;
        break;
      }
    }
    if (!mergedSourceUrl) {
      for (var sj = 0; sj < sorted.length; sj++) {
        var u2 = sanitizeHttps_(sorted[sj].catalogue_source_url);
        if (u2 && !this.isBadKitsuUrl(u2)) {
          mergedSourceUrl = u2;
          break;
        }
      }
    }

    var mergedFranchise = pickFirstText('franchise') || meta0.franchise || meta0.canonicalTitle;

    return {
      canonicalKey: meta0.canonicalKey,
      canonicalTitle: meta0.canonicalTitle,
      keepRowNumber: keepRow.row_number,
      clearRowNumbers: clearRows.map(function (r) { return r.row_number; }),
      sourceNames: sorted.map(function (r) { return r.name + ' (' + r.episode_watching_now + '/' + r.episodes_in_season + ')'; }),
      mergedPayload: {
        name: meta0.canonicalTitle,
        status: mergedStatus,
        episode_watching_now: watchedSum,
        episodes_in_season: mergedTotal,
        genre: pickFirstText('genre'),
        platform: pickFirstText('platform'),
        rating: mergedRating,
        notes: mergedNotes,
        franchise: mergedFranchise,
        catalogue_poster_url: mergedPoster,
        catalogue_synopsis: pickFirstText('catalogue_synopsis'),
        catalogue_release_year: minYear !== null ? minYear : '',
        catalogue_source_url: mergedSourceUrl,
      },
    };
  },
};

function createPreConsolidationBackup_(ss, sheet) {
  var now = new Date();
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var stamp =
    now.getUTCFullYear() +
    pad(now.getUTCMonth() + 1) +
    pad(now.getUTCDate()) +
    '-' +
    pad(now.getUTCHours()) +
    pad(now.getUTCMinutes()) +
    pad(now.getUTCSeconds());
  var backupTabName = 'Anime Watchlist Backup';
  if (ss.getSheetByName(backupTabName)) {
    backupTabName = 'Anime Watchlist Backup ' + stamp;
  }
  var backupSheet = ss.insertSheet(backupTabName);
  var srcRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.HEADER_ROW + 1;
  var vals = sheet.getRange(OMNIVERSE_CONFIG.HEADER_ROW, 1, srcRows, 16).getDisplayValues();
  backupSheet.getRange(1, 1, srcRows, 16).setValues(vals);
  if (typeof backupSheet.setFrozenRows === 'function') backupSheet.setFrozenRows(1);

  var driveResult = null;
  try {
    driveResult = runDailyDriveBackup();
  } catch (drvErr) {
    driveResult = { ok: false, error: drvErr && drvErr.message ? drvErr.message : String(drvErr) };
  }
  return {
    backup_sheet: backupTabName,
    rows_snapshotted: srcRows,
    drive_backup: driveResult,
  };
}

function handleConsolidateMultiSeason_(options) {
  var opts = options && typeof options === 'object' ? options : {};
  var dryRun = Boolean(opts.dryRun);
  var ctx = getAnimeSheet_();
  var ss = ctx.ss;
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange('B9').getFormula() || ''));

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var displayRows = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 16).getDisplayValues();
  var currentRecords = [];
  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var rec = rowToRecord_(rowNum, displayRows[i], b9Rules);
    if (rec) currentRecords.push(rec);
  }

  var groupsByKey = {};
  var groupOrder = [];
  currentRecords.forEach(function (rec) {
    var meta = SeriesConsolidator_.resolveCanonicalMeta(rec.name, rec.catalogue_source_url);
    var key = meta.canonicalKey || ('row:' + rec.row_number);
    if (!groupsByKey[key]) {
      groupsByKey[key] = [];
      groupOrder.push(key);
    }
    groupsByKey[key].push(rec);
  });

  var planItems = [];
  var clearedRowsTotal = [];
  groupOrder.forEach(function (key) {
    var grp = groupsByKey[key];
    var merged = SeriesConsolidator_.mergeGroup(grp);
    var needsRename = grp.length === 1 && grp[0].name !== merged.canonicalTitle;
    if (grp.length > 1 || needsRename) {
      planItems.push(merged);
      clearedRowsTotal = clearedRowsTotal.concat(merged.clearRowNumbers);
    }
  });

  if (dryRun) {
    return {
      ok: true,
      success: true,
      dry_run: true,
      before_count: currentRecords.length,
      after_count: currentRecords.length - clearedRowsTotal.length,
      merged_groups: planItems,
      cleared_rows: clearedRowsTotal,
    };
  }

  var backupInfo = createPreConsolidationBackup_(ss, sheet);
  if (!planItems.length) {
    return {
      ok: true,
      success: true,
      dry_run: false,
      already_consolidated: true,
      backup_sheet: backupInfo.backup_sheet,
      drive_backup: backupInfo.drive_backup,
      before_count: currentRecords.length,
      after_count: currentRecords.length,
      merged_groups: [],
      cleared_rows: [],
      records: currentRecords,
      kpis: readKpis_(sheet).summary,
    };
  }

  ensureBlankMetadataHeaders_(sheet);

  planItems.forEach(function (plan) {
    var targetRow = plan.keepRowNumber;
    var p = plan.mergedPayload;
    ensureFGFormulas_(sheet, targetRow);
    writeCellSafe_(sheet, targetRow, 1, p.name);
    SheetService.writeBlockSafe(sheet, targetRow, 3, [p.status, p.episode_watching_now, p.episodes_in_season]);
    SheetService.writeBlockSafe(sheet, targetRow, 8, [
      p.genre || '',
      p.platform || '',
      p.rating === '' ? '' : p.rating,
      p.notes || '',
      p.franchise || '',
      p.catalogue_poster_url || '',
      p.catalogue_synopsis || '',
      p.catalogue_release_year === '' ? '' : p.catalogue_release_year,
      p.catalogue_source_url || '',
    ]);

    plan.clearRowNumbers.forEach(function (clrRow) {
      // Clear ONLY writable ranges A, C:E, H:P. NEVER clear B, F, or G formulas.
      sheet.getRange(clrRow, 1, 1, 1).clearContent();
      sheet.getRange(clrRow, 3, 1, 3).clearContent();
      sheet.getRange(clrRow, 8, 1, 9).clearContent();
    });
  });

  SpreadsheetApp.flush();
  SheetCacheService.invalidateBootstrap();

  var refreshedBoot = handleBootstrap_({ bypassCache: true });

  // Update UserWatchState lastWatched if it pointed to any merged row
  try {
    var uws = getUserWatchState();
    if (uws && uws.lastWatched && uws.lastWatched.name) {
      var lwMeta = SeriesConsolidator_.resolveCanonicalMeta(uws.lastWatched.name, uws.lastWatched.sourceUrl || '');
      var matchConsolidated = (refreshedBoot.records || []).filter(function (r) {
        return SeriesConsolidator_.resolveCanonicalMeta(r.name, r.catalogue_source_url).canonicalKey === lwMeta.canonicalKey;
      })[0];
      if (matchConsolidated) {
        var nextLw = Object.assign({}, uws.lastWatched, {
          name: matchConsolidated.name,
          rowNumber: matchConsolidated.row_number,
          episode: matchConsolidated.episode_watching_now > 0 ? matchConsolidated.episode_watching_now : uws.lastWatched.episode,
          totalEpisodes: matchConsolidated.episodes_in_season || uws.lastWatched.totalEpisodes,
          sourceUrl: matchConsolidated.catalogue_source_url || uws.lastWatched.sourceUrl || '',
        });
        saveUserWatchState({ lastWatched: nextLw });
      }
    }
  } catch (_uwsErr) {}

  return {
    ok: true,
    success: true,
    dry_run: false,
    already_consolidated: false,
    backup_sheet: backupInfo.backup_sheet,
    drive_backup: backupInfo.drive_backup,
    before_count: currentRecords.length,
    after_count: (refreshedBoot.records || []).length,
    merged_groups: planItems.map(function (p) {
      return {
        canonical_title: p.canonicalTitle,
        kept_row: p.keepRowNumber,
        cleared_rows: p.clearRowNumbers,
        merged_from: p.sourceNames,
        result_status: p.mergedPayload.status,
        result_episode: p.mergedPayload.episode_watching_now,
        result_total: p.mergedPayload.episodes_in_season,
      };
    }),
    cleared_rows: clearedRowsTotal,
    records: refreshedBoot.records,
    kpis: refreshedBoot.kpis,
  };
}

function consolidateMultiSeasonSeries(options) {
  try {
    return withScriptLock_(function () {
      return handleConsolidateMultiSeason_(options || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function omniverseConsolidateMultiSeasonSeries(options) {
  return consolidateMultiSeasonSeries(options);
}

/* ============================================================================
 * PHASE 4 (Tier 2): Official Trailer Lookup (Jikan v4 + CacheService)
 * ============================================================================ */

function handleGetAnimeTrailer_(title, malId) {
  var cleaned = String(title || '').trim();
  var numericMalId = Number(malId) > 0 ? Math.floor(Number(malId)) : null;
  if (!cleaned && !numericMalId) {
    throw makeError_('Title or MAL ID is required for trailer lookup.', 'validation_rule_error', 422);
  }
  var cacheKey = watchCacheKey_(
    'trailer:',
    numericMalId ? 'mal:' + numericMalId : normalizeCustomListKey_(cleaned)
  );
  var cached = watchCacheGet_(cacheKey);
  if (cached) return cached;

  var media = null;
  try {
    var apiUrl = numericMalId
      ? 'https://api.jikan.moe/v4/anime/' + numericMalId
      : 'https://api.jikan.moe/v4/anime?q=' + encodeURIComponent(cleaned) + '&limit=1';
    var resp = UrlFetchApp.fetch(apiUrl, {
      method: 'get',
      muteHttpExceptions: true,
      headers: { Accept: 'application/json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' },
    });
    if (resp.getResponseCode() >= 200 && resp.getResponseCode() < 300) {
      var parsed = JSON.parse(resp.getContentText());
      media = Array.isArray(parsed && parsed.data) ? parsed.data[0] : (parsed && parsed.data) || null;
    }
  } catch (_err) {
    media = null;
  }

  var tr = (media && media.trailer) || null;
  var ytId = (tr && tr.youtube_id && String(tr.youtube_id).trim()) || null;
  if (!ytId && tr && tr.embed_url) {
    var m = String(tr.embed_url).match(/\/embed\/([A-Za-z0-9_-]{6,})/);
    if (m) ytId = m[1];
  }
  var result = {
    ok: true,
    mal_id: (media && media.mal_id ? Number(media.mal_id) : numericMalId) || null,
    youtube_id: ytId,
    embed_url: ytId ? 'https://www.youtube-nocookie.com/embed/' + ytId + '?rel=0' : null,
    watch_url: ytId ? 'https://www.youtube.com/watch?v=' + ytId : ((tr && tr.url) || null),
    source: 'jikan',
  };
  watchCachePut_(cacheKey, result, 86400);
  return result;
}

function omniverseGetAnimeTrailer(title, malId) {
  try {
    return handleGetAnimeTrailer_(title, malId);
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

// ============================================================================
// 9. ANIKOTO STREAM PROVIDER & AES-256-CBC DECRYPTION (UrlFetchApp + Cache)
// ============================================================================

var ANIKOTO_CONFIG = APP_CONFIG.ANIKOTO;
var HIANIME_CONFIG = APP_CONFIG.HIANIME;

function isHiAnimeRef_(raw) {
  var s = String(raw || '').trim().toLowerCase();
  return s.indexOf('hianime:') === 0 || s.indexOf('hianime.lu/') !== -1 || s.indexOf('hianime.') !== -1;
}

function extractHiAnimeSlug_(raw) {
  var val = String(raw || '').trim();
  if (!val) return '';
  if (val.toLowerCase().indexOf('hianime:') === 0) val = val.slice(8).trim();
  var m = val.match(/hianime\.[^/]+\/(?:watch\/)?([^/?#]+)/i);
  if (m && m[1]) return m[1].replace(/^\/+|\/+$/g, '').trim();
  if (!/^https?:\/\//i.test(val) && val.indexOf('/') === -1) return val.replace(/^\/+|\/+$/g, '').trim();
  return '';
}

function extractHiAnimeIdFromSlug_(slug) {
  var clean = extractHiAnimeSlug_(slug);
  var m = clean.match(/-(\d+)$/);
  return m ? m[1] : '';
}

function decodeBase64HttpsUrl_(b64) {
  var raw = String(b64 || '').trim();
  if (!raw) return '';
  try {
    var padded = raw;
    while (padded.length % 4 !== 0) padded += '=';
    var decodedBytes = Utilities.base64Decode(padded);
    var text = Utilities.newBlob(decodedBytes).getDataAsString('UTF-8').trim();
    if (/^https:\/\/[^\s"'<>]+$/i.test(text)) return text;
  } catch (_e) {}
  return '';
}

function parseHiAnimeSearchHtml_(htmlText, baseUrl) {
  var cleanBase = String(baseUrl || HIANIME_CONFIG.BASE_URL).replace(/\/+$/, '');
  var blocks = String(htmlText || '').split(/<div\s+class="flw-item\b/i);
  var items = [];
  var seen = {};
  for (var i = 1; i < blocks.length; i++) {
    var blk = blocks[i];
    var hrefM = blk.match(/<h3[^>]*class=["'][^"']*film-name[^"']*["'][^>]*>\s*<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!hrefM) continue;
    var slug = extractHiAnimeSlug_(hrefM[1]);
    if (!slug || seen[slug]) continue;
    seen[slug] = true;

    var title = cleanHtmlText_(hrefM[2].replace(/<[^>]+>/g, ' '));
    if (!title) continue;
    var jpM = hrefM[0].match(/data-jname=["']([^"']+)["']/i);
    var subtitle = jpM ? cleanHtmlText_(jpM[1]) : null;
    if (subtitle === title) subtitle = null;

    var idM = blk.match(/class=["'][^"']*film-poster-ahref[^"']*["'][^>]*data-id=["'](\d+)["']/i) ||
              blk.match(/data-id=["'](\d+)["']/i);
    var imgM = blk.match(/<img[^>]+src=["']([^"']+)["']/i);
    var subM = blk.match(/class=["'][^"']*tick-sub[^"']*["'][^>]*>[\s\S]*?(\d+)/i);
    var dubM = blk.match(/class=["'][^"']*tick-dub[^"']*["'][^>]*>[\s\S]*?(\d+)/i);
    var epsM = blk.match(/class=["'][^"']*tick-eps[^"']*["'][^>]*>[\s\S]*?(\d+)/i);
    var subCnt = subM ? parseInt(subM[1], 10) : null;
    var dubCnt = dubM ? parseInt(dubM[1], 10) : null;
    var epsCnt = epsM ? parseInt(epsM[1], 10) : null;
    var watchUrl = cleanBase + '/' + slug;
    items.push({
      external_id: 'hianime:' + slug,
      provider: 'hianime',
      domain: 'anime',
      title: title,
      subtitle: subtitle,
      slug: 'hianime:' + slug,
      watch_url: watchUrl,
      anime_id: idM ? idM[1] : extractHiAnimeIdFromSlug_(slug) || null,
      poster_url: imgM ? (safeCatalogImageUrl_(imgM[1]) || imgM[1]) : null,
      synopsis: '',
      release_year: null,
      episode_count: epsCnt || subCnt || dubCnt || null,
      sub_count: subCnt,
      dub_count: dubCnt,
      total_count: epsCnt,
      rating: null,
      genres: [],
      source_url: watchUrl,
      sub_available: (subCnt || 0) > 0 || dubCnt === null,
      dub_available: (dubCnt || 0) > 0,
      watch_available: true,
    });
  }
  return items;
}

function parseHiAnimeEpisodesHtml_(epHtml) {
  var episodes = [];
  var seen = {};
  var re = /<a\b([^>]*class=["'][^"']*ep-item[^"']*["'][^>]*)>/gi;
  var m;
  while ((m = re.exec(String(epHtml || ''))) !== null) {
    var attrs = m[1];
    var numM = attrs.match(/data-number=["'](\d+)["']/i);
    var idM = attrs.match(/data-id=["'](\d+)["']/i);
    if (!numM || !idM) continue;
    var epNum = parseInt(numM[1], 10);
    if (seen[epNum]) continue;
    seen[epNum] = true;
    var titleM = attrs.match(/title=["']([^"']+)["']/i);
    episodes.push({
      episode_number: epNum,
      label: String(epNum),
      title: titleM ? cleanHtmlText_(titleM[1]) : ('Episode ' + epNum),
      servers_token: idM[1],
      sub_available: true,
      dub_available: false,
    });
  }
  episodes.sort(function (a, b) { return a.episode_number - b.episode_number; });
  return episodes;
}

function parseHiAnimeServersHtml_(srvHtml) {
  var grouped = { sub: [], dub: [] };
  var re = /<div\b([^>]*class=["'][^"']*server-item[^"']*["'][^>]*)>/gi;
  var m;
  while ((m = re.exec(String(srvHtml || ''))) !== null) {
    var attrs = m[1];
    var typeM = attrs.match(/data-type=["']([^"']+)["']/i);
    var hashM = attrs.match(/data-hash=["']([^"']+)["']/i);
    if (!typeM || !hashM) continue;
    var audioKey = String(typeM[1]).trim().toLowerCase().indexOf('dub') === 0 ? 'dub' : 'sub';
    var embedUrl = decodeBase64HttpsUrl_(hashM[1]);
    if (!embedUrl) continue;
    grouped[audioKey].push({ embed_url: embedUrl });
  }
  return grouped;
}

function fetchHiAnimeEpisodesBundle_(slugOrUrl) {
  var cleanSlug = extractHiAnimeSlug_(slugOrUrl);
  if (!cleanSlug) throw new Error('Invalid stream identifier.');
  var cKey = watchCacheKey_('he1:', cleanSlug.toLowerCase());
  var cached = watchCacheGet_(cKey);
  if (cached) return Object.assign({}, cached, { cached: true });

  var pageUrl = HIANIME_CONFIG.BASE_URL + '/' + cleanSlug;
  var pageResp = UrlFetchApp.fetch(pageUrl, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: watchHeaders_(false, null),
  });
  if (pageResp.getResponseCode() < 200 || pageResp.getResponseCode() >= 300) {
    throw new Error('Stream server temporarily unavailable (HTTP ' + pageResp.getResponseCode() + ').');
  }
  var pageHtml = pageResp.getContentText();
  var idM = pageHtml.match(/<meta[^>]+name=["']hi-anime-id["'][^>]+content=["'](\d+)["']/i);
  var animeId = idM ? idM[1] : extractHiAnimeIdFromSlug_(cleanSlug);
  if (!animeId) throw new Error("Could not resolve stream ID for slug '" + cleanSlug + "'.");

  var titleM = pageHtml.match(/<h2[^>]*class=["'][^"']*film-name[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i) ||
               pageHtml.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  var parsedTitle = titleM ? cleanHtmlText_(titleM[1].replace(/<[^>]+>/g, ' ')) : cleanSlug;
  parsedTitle = parsedTitle.replace(/\s*English\s+SUB\s+at\s+HiAnime\s*$/i, '').replace(/\s*at\s+HiAnime\s*$/i, '').trim() || cleanSlug;

  var posterM = pageHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  var posterUrl = posterM ? String(posterM[1]).trim() : null;

  var epResp = UrlFetchApp.fetch(HIANIME_CONFIG.BASE_URL + '/api/theme/episode/list/' + animeId, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: watchHeaders_(true, pageUrl),
  });
  if (epResp.getResponseCode() < 200 || epResp.getResponseCode() >= 300) {
    throw new Error('Stream server episode list temporarily unavailable (HTTP ' + epResp.getResponseCode() + ').');
  }
  var epJson = JSON.parse(epResp.getContentText());
  var episodes = parseHiAnimeEpisodesHtml_(epJson && epJson.html ? String(epJson.html) : '');
  if (!episodes.length) throw new Error("No episodes currently available for '" + parsedTitle + "'.");

  var bundle = {
    success: true,
    ok: true,
    slug: 'hianime:' + cleanSlug,
    title: parsedTitle,
    anime_id: animeId,
    poster_url: posterUrl,
    total_episodes: episodes.length,
    episodes: episodes,
    cached: false,
  };
  watchCachePut_(cKey, bundle, HIANIME_CONFIG.CACHE_TTL_SECONDS);
  return bundle;
}

function resolveHiAnimeEpisodeBundle_(slugOrUrl, episode, audio) {
  var cleanSlug = extractHiAnimeSlug_(slugOrUrl);
  var epNum = Math.max(1, parseInt(episode || 1, 10) || 1);
  var reqAudio = String(audio || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';

  var cKey = watchCacheKey_('hr1:', cleanSlug.toLowerCase() + ':' + epNum + ':' + reqAudio);
  var cached = watchCacheGet_(cKey);
  if (cached) return Object.assign({}, cached, { cached: true });

  var epBundle = fetchHiAnimeEpisodesBundle_(cleanSlug);
  var targetEp = null;
  for (var i = 0; i < epBundle.episodes.length; i++) {
    if (epBundle.episodes[i].episode_number === epNum) { targetEp = epBundle.episodes[i]; break; }
  }
  if (!targetEp) throw new Error('Episode ' + epNum + " was not found for '" + epBundle.title + "'.");

  var watchRef = HIANIME_CONFIG.BASE_URL + '/watch/' + cleanSlug + '?ep=' + targetEp.servers_token;
  var srvResp = UrlFetchApp.fetch(
    HIANIME_CONFIG.BASE_URL + '/api/theme/episode/servers?episodeId=' + encodeURIComponent(targetEp.servers_token),
    {
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true,
      headers: watchHeaders_(true, watchRef),
    }
  );
  if (srvResp.getResponseCode() < 200 || srvResp.getResponseCode() >= 300) {
    throw new Error('Stream server list temporarily unavailable (HTTP ' + srvResp.getResponseCode() + ').');
  }
  var srvJson = JSON.parse(srvResp.getContentText());
  var parsed = parseHiAnimeServersHtml_(srvJson && srvJson.html ? String(srvJson.html) : '');
  var availableAudio = [];
  if (parsed.sub.length) availableAudio.push('sub');
  if (parsed.dub.length) availableAudio.push('dub');
  if (!availableAudio.length) availableAudio = ['sub'];

  var selectedAudio = availableAudio.indexOf(reqAudio) !== -1 ? reqAudio : availableAudio[0];
  var candidates = (parsed[selectedAudio] || []).slice(0, 4);
  if (!candidates.length) throw new Error('No stream servers returned for Episode ' + epNum + '.');

  var servers = candidates.map(function (c, idx) {
    var parts = parseUrlParts_(c.embed_url);
    var rank = idx + 1;
    return {
      server_rank: rank,
      server_label: 'Server ' + rank + (rank === 1 ? ' (Primary)' : ''),
      provider_server_name: 'Stream ' + rank,
      playback_mode: 'embed',
      stream_url: c.embed_url,
      embed_url: c.embed_url,
      requires_proxy: false,
      referer: HIANIME_CONFIG.BASE_URL + '/',
      origin: parts ? parts.origin : HIANIME_CONFIG.BASE_URL,
      healthy: true,
    };
  });

  var resolved = {
    success: true,
    ok: true,
    slug: 'hianime:' + cleanSlug,
    title: epBundle.title,
    anime_id: epBundle.anime_id,
    poster_url: epBundle.poster_url,
    episode: epNum,
    total_episodes: epBundle.total_episodes,
    audio_type: selectedAudio,
    available_audio: availableAudio,
    source_page_url: watchRef,
    servers: servers,
    episodes: epBundle.episodes,
    cached: false,
  };
  watchCachePut_(cKey, resolved, HIANIME_CONFIG.CACHE_TTL_SECONDS);
  return resolved;
}

function resolveHiAnimeSlugForTitle_(title) {
  var cleaned = String(title || '').trim();
  if (!cleaned) return '';
  var resp = UrlFetchApp.fetch(HIANIME_CONFIG.BASE_URL + '/search?keyword=' + encodeURIComponent(cleaned), {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: watchHeaders_(false, null),
  });
  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) return '';
  var hits = parseHiAnimeSearchHtml_(resp.getContentText(), HIANIME_CONFIG.BASE_URL);
  if (!hits.length) return '';
  var norm = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var qn = norm(cleaned);
  hits.sort(function (a, b) {
    var as = norm(a.title) === qn ? 100 : (norm(a.title).indexOf(qn) !== -1 ? 75 : 10);
    var bs = norm(b.title) === qn ? 100 : (norm(b.title).indexOf(qn) !== -1 ? 75 : 10);
    return bs - as;
  });
  return hits[0].slug || '';
}

/**
 * Pure-JS AES-256-CBC + PKCS7 decryption for MegaPlay/VidTube `enc` payloads.
 * Byte-for-byte equivalent to Python cryptography AES-256-CBC with:
 *   key = b"i?LMTAx0Q6,:}50U".ljust(32, b"\x00")[:32]
 *   iv  = b"W0;27ToaUpl_P%'c".ljust(16, b"\x00")[:16]
 */
var AES_SBOX_ = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
];

var AES_INV_SBOX_ = (function () {
  var inv = new Array(256);
  for (var i = 0; i < 256; i++) inv[AES_SBOX_[i]] = i;
  return inv;
})();

var AES_RCON_ = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

function gfMul_(a, b) {
  var p = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

function aes256ExpandKey_(keyBytes) {
  var w = new Array(240);
  var i;
  for (i = 0; i < 32; i++) w[i] = keyBytes[i] & 0xff;
  var bytesGenerated = 32;
  var rconIter = 0;
  var temp = [0, 0, 0, 0];
  while (bytesGenerated < 240) {
    for (i = 0; i < 4; i++) temp[i] = w[bytesGenerated - 4 + i];
    if (bytesGenerated % 32 === 0) {
      var t = temp[0];
      temp[0] = AES_SBOX_[temp[1]] ^ AES_RCON_[rconIter++];
      temp[1] = AES_SBOX_[temp[2]];
      temp[2] = AES_SBOX_[temp[3]];
      temp[3] = AES_SBOX_[t];
    } else if (bytesGenerated % 32 === 16) {
      for (i = 0; i < 4; i++) temp[i] = AES_SBOX_[temp[i]];
    }
    for (i = 0; i < 4; i++) {
      w[bytesGenerated] = w[bytesGenerated - 32] ^ temp[i];
      bytesGenerated++;
    }
  }
  return w;
}

function aes256DecryptBlock_(block, roundKeys) {
  var s = block.slice(0, 16);
  var i, c, r;

  function addRoundKey(round) {
    var off = round * 16;
    for (var k = 0; k < 16; k++) s[k] ^= roundKeys[off + k];
  }

  addRoundKey(14);
  for (var round = 13; round >= 0; round--) {
    // InvShiftRows (column-major state s[col*4 + row])
    var t1 = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t1;
    var t2a = s[2], t2b = s[6]; s[2] = s[10]; s[6] = s[14]; s[10] = t2a; s[14] = t2b;
    var t3 = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t3;

    // InvSubBytes
    for (i = 0; i < 16; i++) s[i] = AES_INV_SBOX_[s[i]];

    addRoundKey(round);

    if (round > 0) {
      // InvMixColumns
      for (c = 0; c < 4; c++) {
        var o = c * 4;
        var s0 = s[o], s1 = s[o + 1], s2 = s[o + 2], s3 = s[o + 3];
        s[o]     = gfMul_(s0, 0x0e) ^ gfMul_(s1, 0x0b) ^ gfMul_(s2, 0x0d) ^ gfMul_(s3, 0x09);
        s[o + 1] = gfMul_(s0, 0x09) ^ gfMul_(s1, 0x0e) ^ gfMul_(s2, 0x0b) ^ gfMul_(s3, 0x0d);
        s[o + 2] = gfMul_(s0, 0x0d) ^ gfMul_(s1, 0x09) ^ gfMul_(s2, 0x0e) ^ gfMul_(s3, 0x0b);
        s[o + 3] = gfMul_(s0, 0x0b) ^ gfMul_(s1, 0x0d) ^ gfMul_(s2, 0x09) ^ gfMul_(s3, 0x0e);
      }
    }
  }
  return s;
}

function base64UrlToBytes_(b64u) {
  var b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  if (typeof Utilities !== 'undefined' && Utilities.base64Decode) {
    var signed = Utilities.base64Decode(b64);
    return signed.map(function (b) { return b & 0xff; });
  }
  if (typeof Buffer !== 'undefined') {
    return Array.from(Buffer.from(b64, 'base64'));
  }
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = [];
  for (var i = 0; i < b64.length; i += 4) {
    var n = (chars.indexOf(b64[i]) << 18) | (chars.indexOf(b64[i + 1]) << 12) |
            ((b64[i + 2] === '=' ? 0 : chars.indexOf(b64[i + 2])) << 6) |
            (b64[i + 3] === '=' ? 0 : chars.indexOf(b64[i + 3]));
    out.push((n >> 16) & 0xff);
    if (b64[i + 2] !== '=') out.push((n >> 8) & 0xff);
    if (b64[i + 3] !== '=') out.push(n & 0xff);
  }
  return out;
}

function bytesToUtf8String_(bytes) {
  if (typeof Utilities !== 'undefined' && Utilities.newBlob) {
    var signed = bytes.map(function (b) { return b > 127 ? b - 256 : b; });
    return Utilities.newBlob(signed).getDataAsString('UTF-8');
  }
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  }
  return String.fromCharCode.apply(null, bytes);
}

function asciiPaddedBytes_(str, length) {
  var out = new Array(length);
  for (var i = 0; i < length; i++) {
    out[i] = i < str.length ? (str.charCodeAt(i) & 0xff) : 0;
  }
  return out;
}

function decryptMegaplayEnc_(encB64u) {
  if (!encB64u || typeof encB64u !== 'string') return null;
  try {
    var raw = base64UrlToBytes_(encB64u);
    if (!raw.length || raw.length % 16 !== 0) return null;
    var keyBytes = asciiPaddedBytes_(ANIKOTO_CONFIG.MEGAPLAY_KEY_STR, 32);
    var ivBytes = asciiPaddedBytes_(ANIKOTO_CONFIG.MEGAPLAY_IV_STR, 16);
    var roundKeys = aes256ExpandKey_(keyBytes);

    var plainPadded = [];
    var prevBlock = ivBytes;
    for (var offset = 0; offset < raw.length; offset += 16) {
      var block = raw.slice(offset, offset + 16);
      var dec = aes256DecryptBlock_(block, roundKeys);
      for (var j = 0; j < 16; j++) {
        plainPadded.push(dec[j] ^ prevBlock[j]);
      }
      prevBlock = block;
    }

    var padLen = plainPadded[plainPadded.length - 1];
    if (!padLen || padLen < 1 || padLen > 16 || padLen > plainPadded.length) return null;
    for (var p = plainPadded.length - padLen; p < plainPadded.length; p++) {
      if (plainPadded[p] !== padLen) return null;
    }

    var unpadded = plainPadded.slice(0, plainPadded.length - padLen);
    var text = bytesToUtf8String_(unpadded);
    var parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_err) {
    return null;
  }
}

function cleanHtmlText_(raw) {
  return decodeHtmlEntities_(String(raw || '')).replace(/\s+/g, ' ').trim();
}

function parseHtmlAttrs_(attrText) {
  var map = {};
  var re = /([a-zA-Z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  var m;
  while ((m = re.exec(attrText || '')) !== null) {
    var key = m[1].toLowerCase();
    var val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    map[key] = decodeHtmlEntities_(val);
  }
  return map;
}

function extractAnikotoSlug_(href) {
  var m = String(href || '').match(/\/watch\/([^/?#]+)/i);
  if (!m) return null;
  var slug = m[1].replace(/^\/+|\/+$/g, '').trim();
  return slug || null;
}

function resolveWatchUrl_(baseUrl, relOrAbs) {
  var val = String(relOrAbs || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  var cleanBase = String(baseUrl || ANIKOTO_CONFIG.BASE_URL).replace(/\/+$/, '');
  if (val.charAt(0) === '/') return cleanBase + val;
  return cleanBase + '/' + val;
}

/**
 * Stateful HTML parser matching _AnikotoFilterParser in backend/app/providers/anikoto.py.
 */
function parseAnikotoFilterHtml_(htmlText, baseUrl) {
  var items = [];
  var inList = false;
  var listDepth = 0;
  var current = null;
  var itemDepth = 0;
  var captureMode = null;
  var captureBuf = [];

  var tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  var tok;
  while ((tok = tokenRe.exec(String(htmlText || ''))) !== null) {
    if (tok[4] !== undefined) {
      if (current && captureMode && captureMode !== 'rated_div') {
        captureBuf.push(tok[4]);
      }
      continue;
    }

    var isClosing = tok[1] === '/';
    var tag = tok[2].toLowerCase();
    var rawAttrs = tok[3] || '';
    var isSelfClosing = rawAttrs.trim().slice(-1) === '/' || tag === 'img' || tag === 'br' || tag === 'hr' || tag === 'input' || tag === 'meta' || tag === 'link';

    if (!isClosing) {
      var attrs = parseHtmlAttrs_(rawAttrs);
      var classes = String(attrs['class'] || '').split(/\s+/).filter(Boolean);
      var hasClass = function (c) { return classes.indexOf(c) !== -1; };

      if (tag === 'div' && attrs.id === 'list-items') {
        inList = true;
        listDepth = 1;
        continue;
      }
      if (!inList) continue;

      if (tag === 'div' && !isSelfClosing) {
        listDepth += 1;
      }

      if (tag === 'div' && hasClass('item') && current === null) {
        current = {
          anime_id: null,
          slug: null,
          watch_url: null,
          poster_url: null,
          title: '',
          subtitle: null,
          sub_count: null,
          dub_count: null,
          total_count: null,
          genres: [],
          rating: null,
        };
        itemDepth = 1;
        continue;
      }
      if (current === null) continue;

      if (tag === 'div' && !isSelfClosing) {
        itemDepth += 1;
      }

      if (hasClass('poster') && attrs['data-tip'] && !current.anime_id) {
        current.anime_id = String(attrs['data-tip']).trim();
      }

      if (tag === 'a') {
        var href = attrs.href || '';
        if (href.indexOf('/watch/') !== -1 && !current.slug) {
          var slug = extractAnikotoSlug_(href);
          if (slug) {
            current.slug = slug;
            current.watch_url = String(baseUrl || ANIKOTO_CONFIG.BASE_URL).replace(/\/+$/, '') + '/watch/' + slug;
          }
        }
        if (hasClass('name') || hasClass('d-title')) {
          if (attrs['data-jp']) current.subtitle = cleanHtmlText_(attrs['data-jp']);
          captureMode = 'title';
          captureBuf = [];
        } else if (href.indexOf('/genre/') !== -1) {
          captureMode = 'genre';
          captureBuf = [];
        }
      } else if (tag === 'img' && !current.poster_url) {
        var src = attrs.src || attrs['data-src'] || '';
        if (src) current.poster_url = resolveWatchUrl_(baseUrl, src);
        if (!current.title && attrs.alt) current.title = cleanHtmlText_(attrs.alt);
      } else if (tag === 'span') {
        if (hasClass('ep-status')) {
          if (hasClass('sub')) { captureMode = 'sub_count'; captureBuf = []; }
          else if (hasClass('dub')) { captureMode = 'dub_count'; captureBuf = []; }
          else if (hasClass('total')) { captureMode = 'total_count'; captureBuf = []; }
        } else if (captureMode === 'rated_div') {
          captureMode = 'rating';
          captureBuf = [];
        }
      } else if (tag === 'div' && hasClass('rated')) {
        captureMode = 'rated_div';
      }
    } else {
      if (!inList) continue;
      if (current !== null && captureMode) {
        var text = cleanHtmlText_(captureBuf.join(''));
        if (tag === 'a' && captureMode === 'title') {
          if (text) current.title = text;
          captureMode = null;
        } else if (tag === 'a' && captureMode === 'genre') {
          if (text) current.genres.push(text);
          captureMode = null;
        } else if (tag === 'span' && captureMode === 'sub_count') {
          var sc = parseInt(text.replace(/[^0-9]/g, ''), 10);
          current.sub_count = isNaN(sc) ? null : sc;
          captureMode = null;
        } else if (tag === 'span' && captureMode === 'dub_count') {
          var dc = parseInt(text.replace(/[^0-9]/g, ''), 10);
          current.dub_count = isNaN(dc) ? null : dc;
          captureMode = null;
        } else if (tag === 'span' && captureMode === 'total_count') {
          var tc = parseInt(text.replace(/[^0-9]/g, ''), 10);
          current.total_count = isNaN(tc) ? null : tc;
          captureMode = null;
        } else if (tag === 'span' && captureMode === 'rating') {
          var rt = parseFloat(text);
          current.rating = isNaN(rt) ? null : Math.round(rt * 100) / 100;
          captureMode = null;
        }
      }

      if (tag === 'div') {
        if (current !== null) {
          itemDepth -= 1;
          if (itemDepth <= 0) {
            if (current.slug && current.title) items.push(current);
            current = null;
            captureMode = null;
          }
        }
        listDepth -= 1;
        if (listDepth <= 0) inList = false;
      }
    }
  }
  return items;
}

/**
 * Parses episode anchors from /ajax/episode/list/{id}.
 */
function parseAnikotoEpisodesHtml_(epHtml) {
  var episodes = [];
  var anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  var m;
  while ((m = anchorRe.exec(String(epHtml || ''))) !== null) {
    var attrs = parseHtmlAttrs_(m[1]);
    var numRaw = attrs['data-num'] || attrs['data-slug'] || '';
    var epNum = parseInt(String(numRaw).replace(/[^0-9]/g, ''), 10);
    var epId = String(attrs['data-id'] || '').trim();
    var ids = String(attrs['data-ids'] || '').trim();
    if (isNaN(epNum) || epNum < 1 || !ids) continue;

    var rawTitle = cleanHtmlText_(String(m[2] || '').replace(/<[^>]+>/g, ' '));
    var cleanedTitle = rawTitle && rawTitle !== String(epNum) ? rawTitle : null;
    episodes.push({
      episode_number: epNum,
      title: cleanedTitle,
      episode_id: epId,
      sub_available: String(attrs['data-sub'] || '1') === '1',
      dub_available: String(attrs['data-dub'] || '0') === '1',
      servers_token: ids,
    });
  }
  episodes.sort(function (a, b) { return a.episode_number - b.episode_number; });
  return episodes;
}

/**
 * Parses Sub/Dub server items from /ajax/server/list?servers=...
 */
function parseAnikotoServersHtml_(srvHtml) {
  var serversByType = { sub: [], dub: [] };
  var currentType = null;
  var typeDepth = 0;
  var curLi = null;
  var liBuf = [];

  var tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  var tok;
  while ((tok = tokenRe.exec(String(srvHtml || ''))) !== null) {
    if (tok[4] !== undefined) {
      if (curLi !== null) liBuf.push(tok[4]);
      continue;
    }
    var isClosing = tok[1] === '/';
    var tag = tok[2].toLowerCase();
    var rawAttrs = tok[3] || '';

    if (!isClosing) {
      var attrs = parseHtmlAttrs_(rawAttrs);
      var classes = String(attrs['class'] || '').split(/\s+/).filter(Boolean);
      if (tag === 'div' && classes.indexOf('type') !== -1 && (attrs['data-type'] === 'sub' || attrs['data-type'] === 'dub')) {
        currentType = attrs['data-type'];
        typeDepth = 1;
        continue;
      }
      if (currentType !== null && tag === 'div') {
        typeDepth += 1;
      }
      if (tag === 'li' && currentType !== null) {
        var linkId = String(attrs['data-link-id'] || '').trim();
        if (linkId) {
          curLi = {
            link_id: linkId,
            sv_id: String(attrs['data-sv-id'] || '').trim(),
            ep_id: String(attrs['data-ep-id'] || '').trim(),
          };
          liBuf = [];
        }
      }
    } else {
      if (tag === 'li' && curLi !== null && currentType !== null) {
        var fallback = 'Server ' + (serversByType[currentType].length + 1);
        curLi.name = cleanHtmlText_(liBuf.join('')) || fallback;
        serversByType[currentType].push(curLi);
        curLi = null;
      }
      if (tag === 'div' && currentType !== null) {
        typeDepth -= 1;
        if (typeDepth <= 0) currentType = null;
      }
    }
  }
  return serversByType;
}

function watchCacheKey_(prefix, raw) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(raw || ''));
  var hex = digest.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
  return prefix + hex.slice(0, 40);
}

function watchCacheGet_(key) {
  try {
    var raw = CacheService.getScriptCache().get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_e) {
    return null;
  }
}

function watchCachePut_(key, obj, ttlSeconds) {
  try {
    var serialized = JSON.stringify(obj);
    if (serialized.length < 95000) {
      CacheService.getScriptCache().put(key, serialized, ttlSeconds || ANIKOTO_CONFIG.CACHE_TTL_SECONDS);
    }
  } catch (_e) {
    // Ignore cache overflow/transient failures
  }
}

function watchHeaders_(ajax, referer) {
  var hdrs = {
    'User-Agent': ANIKOTO_CONFIG.USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
    Accept: ajax
      ? 'application/json, text/javascript, */*; q=0.01'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };
  if (ajax) hdrs['X-Requested-With'] = 'XMLHttpRequest';
  if (referer) hdrs.Referer = referer;
  return hdrs;
}

function watchFetchAllSafe_(requests) {
  if (!requests || !requests.length) return [];
  try {
    return UrlFetchApp.fetchAll(requests);
  } catch (_batchErr) {
    return requests.map(function (req) {
      try {
        return UrlFetchApp.fetch(req.url, req);
      } catch (singleErr) {
        return { _error: singleErr && singleErr.message ? singleErr.message : String(singleErr) };
      }
    });
  }
}

function watchTitleScore_(query, candidate) {
  var norm = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var q = norm(query);
  var c = norm(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.indexOf(q) === 0 || c.indexOf(q) !== -1) return 75;
  var qWords = q.split(/\s+/);
  var cSet = {};
  c.split(/\s+/).forEach(function (w) { cSet[w] = true; });
  var hits = 0;
  qWords.forEach(function (w) { if (cSet[w]) hits++; });
  return Math.floor((50 * hits) / qWords.length);
}

/**
 * Searches Anikoto.cz directly (preserving all parsed results & order),
 * enriching matched entries with Kitsu metadata (graceful Kitsu fallback on error).
 * Cached 5 minutes in CacheService.getScriptCache().
 */
function watchSearchAnime(query, limit) {
  var cleaned = String(query || '').trim();
  var parsedLimit = limit === undefined || limit === null || limit === '' ? 0 : parseInt(limit, 10);
  var maxItems = !isNaN(parsedLimit) && parsedLimit > 0 ? Math.min(100, parsedLimit) : 0;
  if (!cleaned) {
    return { success: true, ok: true, query: '', provider: 'anikoto', watch_provider_error: null, results: [] };
  }

  var cacheKey = watchCacheKey_('ws2:', cleaned.toLowerCase() + ':' + maxItems);
  var cached = watchCacheGet_(cacheKey);
  if (cached) return cached;

  var kitsuLimit = maxItems > 0 ? Math.min(20, maxItems) : 20;
  var anikotoUrl = ANIKOTO_CONFIG.BASE_URL + '/filter?keyword=' + encodeURIComponent(cleaned);
  var hianimeUrl = HIANIME_CONFIG.BASE_URL + '/search?keyword=' + encodeURIComponent(cleaned);
  var kitsuUrl = 'https://kitsu.io/api/edge/anime?filter[text]=' + encodeURIComponent(cleaned) + '&page[limit]=' + kitsuLimit + '&include=genres';

  var reqs = [
    {
      url: anikotoUrl,
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true,
      headers: watchHeaders_(false, null),
    },
    {
      url: hianimeUrl,
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true,
      headers: watchHeaders_(false, null),
    },
  ];
  if (cleaned.length >= 2) {
    reqs.push({
      url: kitsuUrl,
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true,
      headers: { Accept: 'application/vnd.api+json', 'User-Agent': 'AnimeTrackerPersonalApp/1.0' },
    });
  }

  var responses = watchFetchAllSafe_(reqs);
  var anikotoResp = responses[0];
  var hianimeResp = responses.length > 1 ? responses[1] : null;
  var kitsuResp = responses.length > 2 ? responses[2] : null;

  var watchErr = null;
  var watchItems = [];
  if (!anikotoResp || anikotoResp._error) {
    watchErr = 'Failed to reach stream server: ' + (anikotoResp && anikotoResp._error ? anikotoResp._error : 'network error');
  } else {
    var aCode = anikotoResp.getResponseCode();
    if (aCode < 200 || aCode >= 300) {
      watchErr = 'Stream server temporarily unavailable (HTTP ' + aCode + ').';
    } else {
      var parsedItems = parseAnikotoFilterHtml_(anikotoResp.getContentText(), ANIKOTO_CONFIG.BASE_URL);
      var slicedItems = maxItems > 0 ? parsedItems.slice(0, maxItems) : parsedItems;
      watchItems = slicedItems.map(function (raw) {
        var epTotal = raw.total_count || raw.sub_count || raw.dub_count || null;
        return {
          external_id: 'anikoto:' + raw.slug,
          provider: 'anikoto',
          domain: 'anime',
          title: raw.title,
          subtitle: raw.subtitle && raw.subtitle !== raw.title ? raw.subtitle : null,
          slug: raw.slug,
          watch_url: raw.watch_url,
          anime_id: raw.anime_id,
          poster_url: safeCatalogImageUrl_(raw.poster_url) || raw.poster_url || null,
          synopsis: '',
          release_year: null,
          episode_count: epTotal,
          sub_count: raw.sub_count,
          dub_count: raw.dub_count,
          total_count: raw.total_count,
          rating: raw.rating,
          genres: (raw.genres || []).slice(0, 5),
          source_url: raw.watch_url,
          sub_available: (raw.sub_count || 0) > 0 || raw.dub_count === null,
          dub_available: (raw.dub_count || 0) > 0,
          watch_available: true,
        };
      });
    }
  }

  // Merge secondary source hits from the same parallel race pool
  if (hianimeResp && !hianimeResp._error && hianimeResp.getResponseCode() >= 200 && hianimeResp.getResponseCode() < 300) {
    var hiParsed = parseHiAnimeSearchHtml_(hianimeResp.getContentText(), HIANIME_CONFIG.BASE_URL);
    if (hiParsed.length) {
      var seenWatchNorm = {};
      var normW = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
      watchItems.forEach(function (w) { seenWatchNorm[normW(w.title)] = true; });
      hiParsed.forEach(function (h) {
        var hk = normW(h.title);
        if (!watchItems.length || !seenWatchNorm[hk]) {
          watchItems.push(h);
          seenWatchNorm[hk] = true;
        }
      });
      if (maxItems > 0) watchItems = watchItems.slice(0, maxItems);
      if (watchItems.length) watchErr = null;
    }
  }

  var metaItems = [];
  if (kitsuResp && !kitsuResp._error && kitsuResp.getResponseCode() >= 200 && kitsuResp.getResponseCode() < 300) {
    try {
      var kBody = JSON.parse(kitsuResp.getContentText());
      var genreMap = {};
      (kBody.included || []).forEach(function (g) {
        if (g.type === 'genres' && g.attributes && g.attributes.name) {
          genreMap[String(g.id)] = String(g.attributes.name).trim();
        }
      });
      metaItems = (kBody.data || []).map(function (item) {
        var attrs = item.attributes || {};
        var titles = attrs.titles || {};
        var title = attrs.canonicalTitle || titles.en || titles.en_jp || titles.ja_jp || '';
        var posters = attrs.posterImage || {};
        var poster = safeCatalogImageUrl_(posters.large || posters.medium || posters.original || '');
        var genres = (((item.relationships || {}).genres || {}).data || []).map(function (r) { return genreMap[String(r.id)]; }).filter(Boolean);
        var startDate = String(attrs.startDate || '');
        var yr = startDate.length >= 4 ? parseInt(startDate.slice(0, 4), 10) : null;
        var avg = attrs.averageRating ? Math.round((parseFloat(attrs.averageRating) / 10) * 100) / 100 : null;
        return {
          external_id: String(item.id),
          provider: 'kitsu',
          domain: 'anime',
          title: String(title).trim(),
          subtitle: titles.en_jp && titles.en_jp !== title ? String(titles.en_jp).trim() : null,
          slug: null,
          watch_url: null,
          anime_id: null,
          poster_url: poster || null,
          synopsis: String(attrs.synopsis || '').trim(),
          release_year: isNaN(yr) ? null : yr,
          episode_count: typeof attrs.episodeCount === 'number' ? attrs.episodeCount : null,
          rating: avg,
          genres: genres,
          source_url: attrs.slug ? 'https://kitsu.io/anime/' + attrs.slug : 'https://kitsu.io/anime/' + item.id,
          sub_available: true,
          dub_available: false,
          watch_available: false,
        };
      }).filter(function (m) { return Boolean(m.title); });
    } catch (_parseErr) {
      metaItems = [];
    }
  }

  var normKey = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var metaByNorm = {};
  metaItems.forEach(function (m) {
    var k = normKey(m.title);
    if (k && !metaByNorm[k]) metaByNorm[k] = m;
  });

  var merged = [];
  watchItems.forEach(function (w) {
    var k = normKey(w.title);
    var meta = metaByNorm[k] || (w.subtitle ? metaByNorm[normKey(w.subtitle)] : null);
    if (meta) {
      merged.push({
        external_id: w.external_id,
        provider: w.provider,
        domain: w.domain,
        title: w.title,
        subtitle: w.subtitle,
        slug: w.slug,
        watch_url: w.watch_url,
        anime_id: w.anime_id,
        poster_url: w.poster_url || meta.poster_url,
        synopsis: w.synopsis || meta.synopsis,
        release_year: w.release_year || meta.release_year,
        episode_count: w.episode_count || meta.episode_count,
        sub_count: w.sub_count,
        dub_count: w.dub_count,
        total_count: w.total_count,
        rating: w.rating !== null && w.rating !== undefined ? w.rating : meta.rating,
        genres: w.genres && w.genres.length ? w.genres : meta.genres,
        source_url: w.watch_url || w.source_url || meta.source_url,
        sub_available: w.sub_available,
        dub_available: w.dub_available,
        watch_available: true,
      });
    } else {
      merged.push(w);
    }
  });

  if (!watchItems.length && watchErr) {
    merged = maxItems > 0 ? metaItems.slice(0, maxItems) : metaItems.slice();
  }

  var response = {
    success: true,
    ok: true,
    query: cleaned,
    provider: watchItems.length || !watchErr ? 'anikoto' : 'kitsu',
    watch_provider_error: watchErr,
    results: maxItems > 0 ? merged.slice(0, maxItems) : merged,
  };
  if (!watchErr) {
    watchCachePut_(cacheKey, response, ANIKOTO_CONFIG.CACHE_TTL_SECONDS);
  }
  return response;
}

function buildAnikotoFallbackQueries_(title) {
  var cleaned = String(title || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  var list = [cleaned];
  var noParens = cleaned.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (noParens && list.indexOf(noParens) === -1) list.push(noParens);
  var noSeason = (noParens || cleaned)
    .replace(/\b(?:the\s+final\s+season|final\s+season|season\s+\d+|part\s+\d+|cour\s+\d+|s\d+|\d+(?:st|nd|rd|th)\s+season)\b/gi, ' ')
    .replace(/[:\-–—]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (noSeason && noSeason.length >= 3 && list.indexOf(noSeason) === -1) list.push(noSeason);
  var dashBase = (noSeason || noParens || cleaned).split(/\s+[-–—]\s+/)[0].trim();
  if (dashBase && dashBase.length >= 4 && list.indexOf(dashBase) === -1) list.push(dashBase);
  return list;
}

function isAnikotoSpecialOrMovie_(item) {
  if (!item) return false;
  var t = String(item.title || '');
  if (/\b(?:movie|ova|ona|specials?|recap|film)\b/i.test(t)) return true;
  var epCount = Number(item.episode_count || item.total_count || item.sub_count || item.dub_count || 0) || 0;
  return epCount === 1;
}

function scoreAnikotoCandidate_(cleanedTitle, baseTitle, candidate, reqEp, sheetTotal, sheetWantsSpecial) {
  var candTitle = String(candidate.title || '');
  var candEp = Number(candidate.episode_count || candidate.total_count || candidate.sub_count || candidate.dub_count || 0) || 0;
  var baseScore = Math.max(watchTitleScore_(cleanedTitle, candTitle), watchTitleScore_(baseTitle, candTitle));
  var score = baseScore;
  if (reqEp > 1) {
    if (candEp >= reqEp) score += 40;
    else if (candEp > 0 && candEp < reqEp) score -= 35;
  } else if (sheetTotal > 1) {
    if (candEp >= sheetTotal) score += 25;
    else if (candEp > 1) score += 10;
  }
  if (candEp > 1) score += 10;
  if (!sheetWantsSpecial && !isAnikotoSpecialOrMovie_(candidate)) score += 10;
  if (candidate.sub_available) score += 2;
  return score;
}

function resolveAnikotoSlugForTitle_(title, opts) {
  var options = opts && typeof opts === 'object' ? opts : {};
  if (options.sourceUrl) {
    var fromUrl = extractAnikotoSlug_(options.sourceUrl);
    if (fromUrl) return fromUrl;
  }
  var cleaned = String(title || '').trim();
  if (!cleaned) throw new Error('Anime title or slug is required.');

  var reqEp = options.requestedEpisode ? Math.max(1, parseInt(options.requestedEpisode, 10) || 1) : 1;
  var sheetTotal = options.totalEpisodes ? Math.max(0, parseInt(options.totalEpisodes, 10) || 0) : 0;
  var isMultiEpisodeSeries = sheetTotal > 1 || reqEp > 1;
  var sheetWantsSpecial = /\b(?:movie|ova|ona|specials?|recap|film)\b/i.test(cleaned);

  var queries = buildAnikotoFallbackQueries_(cleaned);
  var baseTitle = queries[queries.length - 1] || cleaned;
  var seenSlugs = {};
  var validCandidates = [];

  for (var qi = 0; qi < queries.length; qi++) {
    var searchRes = watchSearchAnime(queries[qi], 0);
    var results = searchRes && Array.isArray(searchRes.results) ? searchRes.results : [];
    for (var ri = 0; ri < results.length; ri++) {
      var item = results[ri];
      if (!item || !item.slug || seenSlugs[item.slug]) continue;
      seenSlugs[item.slug] = true;
      if (isMultiEpisodeSeries && !sheetWantsSpecial && isAnikotoSpecialOrMovie_(item)) {
        continue;
      }
      validCandidates.push(item);
    }

    // Stop early if we already found a strong TV match with enough episodes
    var hasStrongMatch = validCandidates.some(function (cand) {
      var candEp = Number(cand.episode_count || cand.total_count || cand.sub_count || cand.dub_count || 0) || 0;
      var tScore = Math.max(watchTitleScore_(cleaned, cand.title), watchTitleScore_(baseTitle, cand.title));
      var epOk = reqEp > 1 ? candEp >= reqEp : (!isMultiEpisodeSeries || candEp === 0 || candEp > 1);
      return tScore >= 75 && epOk;
    });
    if (hasStrongMatch) break;
  }

  if (!validCandidates.length) {
    throw new Error("No matching TV series found on stream server for '" + cleaned + "'.");
  }

  validCandidates.sort(function (a, b) {
    return scoreAnikotoCandidate_(cleaned, baseTitle, b, reqEp, sheetTotal, sheetWantsSpecial) -
      scoreAnikotoCandidate_(cleaned, baseTitle, a, reqEp, sheetTotal, sheetWantsSpecial);
  });
  return validCandidates[0].slug;
}

/**
 * Resolves the full episode list from anikoto.cz for a slug (or fallback title).
 * Cached 5 minutes in CacheService.getScriptCache().
 */
function fetchAnikotoSingleSlugBundle_(resolvedSlug) {
  var singleKey = watchCacheKey_('we1:', String(resolvedSlug || '').toLowerCase());
  var singleCached = watchCacheGet_(singleKey);
  if (singleCached) {
    return Object.assign({}, singleCached, { cached: true });
  }

  var watchUrl = ANIKOTO_CONFIG.BASE_URL + '/watch/' + resolvedSlug;
  var pageResp = UrlFetchApp.fetch(watchUrl, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: watchHeaders_(false, null),
  });
  if (pageResp.getResponseCode() < 200 || pageResp.getResponseCode() >= 300) {
    throw new Error('Stream server temporarily unavailable (HTTP ' + pageResp.getResponseCode() + ').');
  }
  var pageHtml = pageResp.getContentText();

  var idMatch = pageHtml.match(/id=["']watch-main["'][^>]*data-id=["']([^"']+)["']/i) ||
                pageHtml.match(/data-id=["'](\d+)["']/i);
  if (!idMatch) {
    throw new Error("Could not resolve stream ID for slug '" + resolvedSlug + "'.");
  }
  var animeId = String(idMatch[1]).trim();

  var titleMatch = pageHtml.match(/<h1[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
                   pageHtml.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
  var parsedTitle = titleMatch ? cleanHtmlText_(titleMatch[1].replace(/<[^>]+>/g, ' ')) : resolvedSlug;
  parsedTitle = parsedTitle.replace(/^Watch Free!\s*/i, '').replace(/\s*Online in HD - Anikoto$/i, '').trim() || resolvedSlug;

  var posterMatch = pageHtml.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
  var posterUrl = posterMatch ? String(posterMatch[1]).trim() : null;

  var epResp = UrlFetchApp.fetch(ANIKOTO_CONFIG.BASE_URL + '/ajax/episode/list/' + animeId, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: watchHeaders_(true, watchUrl),
  });
  if (epResp.getResponseCode() < 200 || epResp.getResponseCode() >= 300) {
    throw new Error('Stream server episode list temporarily unavailable (HTTP ' + epResp.getResponseCode() + ').');
  }
  var epJson = JSON.parse(epResp.getContentText());
  var episodes = parseAnikotoEpisodesHtml_(epJson && epJson.result ? String(epJson.result) : '');
  if (!episodes.length) {
    throw new Error("No episodes currently available for '" + parsedTitle + "'.");
  }

  var bundle = {
    success: true,
    ok: true,
    slug: resolvedSlug,
    title: parsedTitle,
    anime_id: animeId,
    poster_url: posterUrl,
    total_episodes: episodes.length,
    episodes: episodes,
    cached: false,
  };
  watchCachePut_(singleKey, bundle, ANIKOTO_CONFIG.CACHE_TTL_SECONDS);
  return bundle;
}

function anikotoSeasonSortRank_(title, slug) {
  var t = String(title || '').toLowerCase();
  var s = String(slug || '').toLowerCase();
  var combined = t + ' ' + s;
  var m = combined.match(/(?:season|cour)\s*[-:]?\s*(\d+)/i) || combined.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i);
  var rank = m ? parseInt(m[1], 10) * 10 : 10;
  if (/\bstone wars\b/.test(combined)) rank = 20;
  else if (/\bryuusui\b/.test(combined)) rank = 25;
  else if (/\bnew world\b/.test(combined)) rank = 30;
  else if (/\bscience future\b/.test(combined)) rank = 40;
  else if (/\bentertainment district\b/.test(combined)) rank = 22;
  else if (/\bswordsmith village\b/.test(combined)) rank = 30;
  else if (/\bhashira training\b/.test(combined)) rank = 40;
  else if (/\bshibuya incident\b/.test(combined)) rank = 20;
  else if (/\bculling game\b/.test(combined)) rank = 30;
  else if (/\bfinal season\b/.test(combined)) rank = 45;
  else if (/\br2\b/.test(combined)) rank = 20;
  var partMatch = combined.match(/\bpart\s*[-:]?\s*(\d+)/i);
  if (partMatch) rank += parseInt(partMatch[1], 10) || 1;
  return rank;
}

function maybeStitchAnikotoMultiSeasons_(primaryBundle, searchTitle, options) {
  var reqEp = options && options.requestedEpisode ? Math.max(1, parseInt(options.requestedEpisode, 10) || 1) : 1;
  var sheetTotal = options && options.totalEpisodes ? Math.max(0, parseInt(options.totalEpisodes, 10) || 0) : 0;
  var primaryCount = (primaryBundle.episodes || []).length;
  if (primaryCount >= reqEp && (!sheetTotal || primaryCount >= sheetTotal - 1)) {
    return primaryBundle;
  }

  var baseTitle = searchTitle || primaryBundle.title || '';
  var canonical = SeriesConsolidator_.resolveCanonicalMeta(baseTitle, '');
  if (!canonical.canonicalKey) return primaryBundle;

  var stitchedKey = watchCacheKey_('we_stitch:', canonical.canonicalKey + ':' + primaryBundle.slug.toLowerCase());
  var stitchedCached = watchCacheGet_(stitchedKey);
  if (stitchedCached && Array.isArray(stitchedCached.episodes) && stitchedCached.episodes.length >= primaryCount) {
    return Object.assign({}, stitchedCached, { cached: true });
  }

  var searchRes = watchSearchAnime(canonical.canonicalTitle, 0);
  var results = searchRes && Array.isArray(searchRes.results) ? searchRes.results : [];
  var candidates = [{
    slug: primaryBundle.slug,
    title: primaryBundle.title,
    episode_count: primaryCount,
  }];
  var seenSlugs = {};
  seenSlugs[primaryBundle.slug] = true;

  results.forEach(function (item) {
    if (!item || !item.slug || seenSlugs[item.slug]) return;
    if (/\b(?:movie|ova|ona|recap|film|preview|chibi)\b/i.test(item.title || '')) return;
    var im = SeriesConsolidator_.resolveCanonicalMeta(item.title, item.watch_url || '');
    if (im.canonicalKey !== canonical.canonicalKey) return;
    var epCount = Number(item.episode_count || item.total_count || item.sub_count || item.dub_count || 0) || 0;
    // Allow 1-ep TV bridge special like Ryusui, otherwise require TV multi-ep entries
    if (epCount === 1 && !/\bryuusui\b/i.test(item.title || '')) return;
    seenSlugs[item.slug] = true;
    candidates.push({ slug: item.slug, title: item.title, episode_count: epCount });
  });

  if (candidates.length < 2) return primaryBundle;

  candidates.sort(function (a, b) {
    return (anikotoSeasonSortRank_(a.title, a.slug) - anikotoSeasonSortRank_(b.title, b.slug)) ||
      String(a.title).localeCompare(String(b.title));
  });

  var stitchedEpisodes = [];
  var targetNeed = Math.max(reqEp, sheetTotal);
  for (var i = 0; i < candidates.length && i < 7; i++) {
    var cand = candidates[i];
    var subBundle = cand.slug === primaryBundle.slug ? primaryBundle : null;
    if (!subBundle) {
      try {
        subBundle = fetchAnikotoSingleSlugBundle_(cand.slug);
      } catch (_subErr) {
        subBundle = null;
      }
    }
    if (!subBundle || !Array.isArray(subBundle.episodes)) continue;
    var offset = stitchedEpisodes.length;
    subBundle.episodes.forEach(function (ep) {
      stitchedEpisodes.push({
        episode_number: offset + ep.episode_number,
        season_episode_number: ep.episode_number,
        season_slug: subBundle.slug,
        season_title: subBundle.title,
        title: ep.title,
        episode_id: ep.episode_id,
        sub_available: ep.sub_available,
        dub_available: ep.dub_available,
        servers_token: ep.servers_token,
      });
    });
    if (targetNeed > 0 && stitchedEpisodes.length >= targetNeed && i >= candidates.length - 1) break;
  }

  if (stitchedEpisodes.length <= primaryCount) return primaryBundle;

  var out = Object.assign({}, primaryBundle, {
    title: canonical.canonicalTitle || primaryBundle.title,
    total_episodes: stitchedEpisodes.length,
    episodes: stitchedEpisodes,
    multi_season_stitched: true,
    cached: false,
  });
  watchCachePut_(stitchedKey, out, ANIKOTO_CONFIG.CACHE_TTL_SECONDS);
  return out;
}

function watchGetEpisodes(slug, title, opts) {
  var options = opts && typeof opts === 'object' ? opts : {};
  var rawSlug = String(slug || '').trim();
  var srcUrl = String(options.sourceUrl || '').trim();
  if (isHiAnimeRef_(rawSlug) || isHiAnimeRef_(srcUrl)) {
    try {
      return fetchHiAnimeEpisodesBundle_(isHiAnimeRef_(rawSlug) ? rawSlug : srcUrl);
    } catch (hiErr) {
      if (!title) {
        return { success: false, ok: false, error: hiErr && hiErr.message ? hiErr.message : String(hiErr) };
      }
    }
  }
  try {
    var resolvedSlug = rawSlug.indexOf('/watch/') !== -1 ? (extractAnikotoSlug_(rawSlug) || '') : rawSlug.replace(/^\/+|\/+$/g, '').trim();
    if (!resolvedSlug && srcUrl) {
      resolvedSlug = extractAnikotoSlug_(srcUrl) || '';
    }
    if (!resolvedSlug) {
      resolvedSlug = resolveAnikotoSlugForTitle_(title, options);
    }

    var primaryBundle = fetchAnikotoSingleSlugBundle_(resolvedSlug);
    return maybeStitchAnikotoMultiSeasons_(primaryBundle, title, options);
  } catch (err) {
    // Race-pool fallback to secondary source when primary fails
    if (title) {
      try {
        var hiSlug = resolveHiAnimeSlugForTitle_(title);
        if (hiSlug) return fetchHiAnimeEpisodesBundle_(hiSlug);
      } catch (_fbErr) {}
    }
    return {
      success: false,
      ok: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

function parseWatchTracks_(rawTracks) {
  var subtitles = [];
  if (!Array.isArray(rawTracks)) return subtitles;
  for (var i = 0; i < rawTracks.length; i++) {
    var tr = rawTracks[i];
    if (tr && typeof tr === 'object' && tr.file) {
      var label = String(tr.label || ('Track ' + (i + 1)));
      subtitles.push({
        url: String(tr.file),
        label: label,
        lang: label.toLowerCase().indexOf('eng') !== -1 ? 'en' : label.slice(0, 2).toLowerCase(),
        default: Boolean(tr.default) || label.toLowerCase().indexOf('english') !== -1,
      });
    }
  }
  return subtitles;
}

function parseUrlParts_(rawUrl) {
  var m = String(rawUrl || '').trim().match(/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?/i);
  if (!m) return null;
  var scheme = m[1].toLowerCase();
  var host = m[2];
  var path = m[3] || '/';
  var query = m[4] || '';
  return {
    scheme: scheme,
    host: host,
    origin: scheme + '://' + host,
    referer: scheme + '://' + host + '/',
    path: path,
    query: query,
  };
}

function parseQueryParam_(queryStr, paramName) {
  var q = String(queryStr || '').replace(/^\?/, '');
  if (!q) return '';
  var parts = q.split('&');
  for (var i = 0; i < parts.length; i++) {
    var kv = parts[i].split('=');
    if (decodeURIComponent(kv[0] || '') === paramName) {
      return decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
    }
  }
  return '';
}

function isDirectMediaUrl_(urlStr) {
  return /\.(?:m3u8|mp4)(?:[?#].*)?$/i.test(String(urlStr || '').trim());
}

/**
 * Resolves Server 1 (HD-1), Server 2 (Vidstream-2), and Server 3 (Vidstream-1)
 * streams/embeds for an episode, decrypting MegaPlay/VidTube AES-256-CBC `enc`
 * payloads and probing extracted .m3u8 URLs with required Referer/Origin.
 */
function watchResolveEpisode(slug, episode, audio, title, opts) {
  var options = opts && typeof opts === 'object' ? opts : {};
  var epNum = Math.max(1, parseInt(episode || 1, 10) || 1);
  var rawSlug = String(slug || '').trim();
  var srcUrl = String(options.sourceUrl || '').trim();
  if (isHiAnimeRef_(rawSlug) || isHiAnimeRef_(srcUrl)) {
    try {
      return resolveHiAnimeEpisodeBundle_(isHiAnimeRef_(rawSlug) ? rawSlug : srcUrl, epNum, audio);
    } catch (hiResErr) {
      if (!title) {
        return { success: false, ok: false, error: hiResErr && hiResErr.message ? hiResErr.message : String(hiResErr) };
      }
    }
  }
  try {
    var resolvedSlug = rawSlug.indexOf('/watch/') !== -1 ? (extractAnikotoSlug_(rawSlug) || '') : rawSlug.replace(/^\/+|\/+$/g, '').trim();
    if (!resolvedSlug && srcUrl) {
      resolvedSlug = extractAnikotoSlug_(srcUrl) || '';
    }
    if (!resolvedSlug) {
      resolvedSlug = resolveAnikotoSlugForTitle_(title, Object.assign({ requestedEpisode: epNum }, options));
    }
    var reqAudio = String(audio || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';

    var cacheKey = watchCacheKey_('wr:', resolvedSlug.toLowerCase() + ':' + epNum + ':' + reqAudio);
    var cached = watchCacheGet_(cacheKey);
    if (cached) {
      return Object.assign({}, cached, { cached: true });
    }

    var epBundle = watchGetEpisodes(resolvedSlug, title, Object.assign({ requestedEpisode: epNum }, options));
    if (!epBundle || !epBundle.ok) {
      throw new Error((epBundle && epBundle.error) || 'Failed to load episode list.');
    }

    var targetEp = null;
    for (var i = 0; i < epBundle.episodes.length; i++) {
      if (epBundle.episodes[i].episode_number === epNum) {
        targetEp = epBundle.episodes[i];
        break;
      }
    }
    if (!targetEp) {
      throw new Error('Episode ' + epNum + " was not found for '" + epBundle.title + "'.");
    }

    var epSlug = targetEp.season_slug || epBundle.slug;
    var epFetchNum = targetEp.season_episode_number || epNum;
    var watchEpUrl = ANIKOTO_CONFIG.BASE_URL + '/watch/' + epSlug + '/ep-' + epFetchNum;
    var srvResp = UrlFetchApp.fetch(
      ANIKOTO_CONFIG.BASE_URL + '/ajax/server/list?servers=' + encodeURIComponent(targetEp.servers_token),
      {
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: watchHeaders_(true, watchEpUrl),
      }
    );
    if (srvResp.getResponseCode() < 200 || srvResp.getResponseCode() >= 300) {
      throw new Error('Stream server list temporarily unavailable (HTTP ' + srvResp.getResponseCode() + ').');
    }
    var srvJson = JSON.parse(srvResp.getContentText());
    var parsedServers = parseAnikotoServersHtml_(srvJson && srvJson.result ? String(srvJson.result) : '');

    var availableAudio = [];
    if (parsedServers.sub.length) availableAudio.push('sub');
    if (parsedServers.dub.length) availableAudio.push('dub');
    if (!availableAudio.length) availableAudio = ['sub'];

    var selectedAudio = availableAudio.indexOf(reqAudio) !== -1 ? reqAudio : availableAudio[0];
    var candidates = (parsedServers[selectedAudio] || []).slice(0, 4);
    if (!candidates.length) {
      throw new Error("No server candidates returned for '" + epBundle.title + "' Ep " + epNum + '.');
    }

    // Step 1: Parallel fetch /ajax/server?get={link_id} for up to 4 candidates
    var ajaxRequests = candidates.map(function (srv) {
      return {
        url: ANIKOTO_CONFIG.BASE_URL + '/ajax/server?get=' + encodeURIComponent(srv.link_id),
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: watchHeaders_(true, watchEpUrl),
      };
    });
    var ajaxResponses = watchFetchAllSafe_(ajaxRequests);

    var intro = null;
    var outro = null;
    var directCollected = [];
    var embedQueue = [];

    for (var cIdx = 0; cIdx < candidates.length; cIdx++) {
      var rawSrv = candidates[cIdx];
      var aResp = ajaxResponses[cIdx];
      if (!aResp || aResp._error || aResp.getResponseCode() < 200 || aResp.getResponseCode() >= 300) continue;

      var embJson;
      try {
        embJson = JSON.parse(aResp.getContentText());
      } catch (_e) {
        continue;
      }
      var resultObj = embJson && embJson.result;
      if (!resultObj || typeof resultObj !== 'object') continue;

      var rawUrl = String(resultObj.url || '').trim();
      if (!rawUrl) continue;

      if (resultObj.skip_data && typeof resultObj.skip_data === 'object') {
        if (intro === null && Array.isArray(resultObj.skip_data.intro)) {
          intro = resultObj.skip_data.intro.slice(0, 2).map(Number);
        }
        if (outro === null && Array.isArray(resultObj.skip_data.outro)) {
          outro = resultObj.skip_data.outro.slice(0, 2).map(Number);
        }
      }

      var subtitles = parseWatchTracks_(resultObj.tracks);
      var sourcesObj = resultObj.sources;
      var directStream = null;
      if (sourcesObj && !Array.isArray(sourcesObj) && typeof sourcesObj === 'object' && sourcesObj.file) {
        directStream = String(sourcesObj.file).trim();
      } else if (Array.isArray(sourcesObj) && sourcesObj.length && sourcesObj[0] && sourcesObj[0].file) {
        directStream = String(sourcesObj[0].file).trim() || null;
      } else if (isDirectMediaUrl_(rawUrl)) {
        directStream = rawUrl;
      }

      var rank = cIdx + 1;
      if (directStream) {
        var directMode = /\.mp4(?:[?#].*)?$/i.test(directStream) ? 'mp4' : 'hls';
        directCollected.push({
          server_rank: rank,
          server_label: 'Server ' + rank + (rank === 1 ? ' (Primary)' : ''),
          provider_server_name: rawSrv.name,
          audio_type: selectedAudio,
          link_id: rawSrv.link_id,
          playback_mode: directMode,
          stream_url: directStream,
          embed_url: rawUrl !== directStream ? rawUrl : null,
          referer: watchEpUrl,
          origin: ANIKOTO_CONFIG.BASE_URL,
          requires_proxy: false,
          healthy: true,
          health_note: null,
          subtitles: subtitles,
        });
      } else {
        embedQueue.push({
          rank: rank,
          rawSrv: rawSrv,
          rawUrl: rawUrl,
          subtitles: subtitles,
          parts: parseUrlParts_(rawUrl),
        });
      }
    }

    // Step 2: Parallel fetch embed pages for non-direct candidates
    var validEmbedQueue = embedQueue.filter(function (item) { return Boolean(item.parts); });
    embedQueue.forEach(function (item) {
      if (!item.parts) {
        directCollected.push({
          server_rank: item.rank,
          server_label: 'Server ' + item.rank,
          provider_server_name: item.rawSrv.name,
          audio_type: selectedAudio,
          link_id: item.rawSrv.link_id,
          playback_mode: 'embed',
          stream_url: null,
          embed_url: item.rawUrl,
          allow_sandbox: false,
          referer: watchEpUrl,
          origin: ANIKOTO_CONFIG.BASE_URL,
          requires_proxy: false,
          healthy: false,
          health_note: 'Invalid embed URL',
          subtitles: item.subtitles,
        });
      }
    });

    var embedPageResps = watchFetchAllSafe_(validEmbedQueue.map(function (item) {
      return {
        url: item.rawUrl,
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: watchHeaders_(false, watchEpUrl),
      };
    }));

    // Step 3: Parallel fetch /stream/getSources or /videojs/stream/getSources
    var gsQueue = [];
    for (var eIdx = 0; eIdx < validEmbedQueue.length; eIdx++) {
      var qItem = validEmbedQueue[eIdx];
      var eResp = embedPageResps[eIdx];
      qItem.embedStatus = eResp && !eResp._error ? eResp.getResponseCode() : 0;
      qItem.embedError = eResp && eResp._error ? eResp._error : null;
      qItem.embedHtml = eResp && !eResp._error ? (eResp.getContentText() || '') : '';
      qItem.extractedTracks = [];
      qItem.candidateStream = null;

      if (!qItem.embedError && qItem.embedStatus !== 404 && qItem.embedStatus !== 410 && qItem.embedStatus < 500) {
        var dataIdMatch = qItem.embedHtml.match(/data-id=["']([^"']+)["']/i);
        if (dataIdMatch) {
          var fileId = String(dataIdMatch[1]).trim();
          var gsPath = qItem.parts.path.indexOf('/videojs/') !== -1 ? '/videojs/stream/getSources' : '/stream/getSources';
          var sParam = parseQueryParam_(qItem.parts.query, 's');
          var gsUrl = qItem.parts.origin + gsPath + '?id=' + encodeURIComponent(fileId) + (sParam ? '&s=' + encodeURIComponent(sParam) : '');
          qItem.gsIdx = gsQueue.length;
          gsQueue.push({
            url: gsUrl,
            method: 'get',
            muteHttpExceptions: true,
            followRedirects: true,
            headers: watchHeaders_(true, qItem.rawUrl),
          });
        }
      }
    }

    var gsResps = watchFetchAllSafe_(gsQueue);

    // Step 4: Decrypt enc / extract .m3u8 and prepare CDN probe requests
    var probeQueue = [];
    for (var gIdx = 0; gIdx < validEmbedQueue.length; gIdx++) {
      var item = validEmbedQueue[gIdx];
      if (item.gsIdx !== undefined) {
        var gsResp = gsResps[item.gsIdx];
        if (gsResp && !gsResp._error && gsResp.getResponseCode() >= 200 && gsResp.getResponseCode() < 300) {
          try {
            var gsData = JSON.parse(gsResp.getContentText());
            if (gsData && typeof gsData === 'object') {
              item.extractedTracks = parseWatchTracks_(gsData.tracks);
              var srcObj = gsData.sources;
              if (srcObj && !Array.isArray(srcObj) && typeof srcObj === 'object' && srcObj.file) {
                item.candidateStream = String(srcObj.file).trim();
              } else if (Array.isArray(srcObj) && srcObj.length && srcObj[0] && srcObj[0].file) {
                item.candidateStream = String(srcObj[0].file).trim() || null;
              } else if (typeof gsData.enc === 'string' && gsData.enc) {
                var decrypted = decryptMegaplayEnc_(gsData.enc);
                if (decrypted && typeof decrypted.file === 'string') {
                  item.candidateStream = decrypted.file.trim();
                }
              }
            }
          } catch (_gsParseErr) {
            item.candidateStream = null;
          }
        }
      }

      if (!item.candidateStream && item.embedHtml && item.embedStatus < 400) {
        var directM3u8 = item.embedHtml.match(/(https?:\/\/[^"'\s<>]+\.m3u8(?:\?[^"'\s<>]*)?)/i);
        if (directM3u8) item.candidateStream = directM3u8[1];
      }

      if (item.candidateStream) {
        item.probeIdx = probeQueue.length;
        probeQueue.push({
          url: item.candidateStream,
          method: 'get',
          muteHttpExceptions: true,
          followRedirects: true,
          headers: Object.assign({}, watchHeaders_(false, item.parts.referer), {
            Origin: item.parts.origin,
            Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*',
          }),
        });
      }
    }

    var probeResps = watchFetchAllSafe_(probeQueue);

    // Step 5: Build final WatchServerSource entries for embed queue
    for (var fIdx = 0; fIdx < validEmbedQueue.length; fIdx++) {
      var vItem = validEmbedQueue[fIdx];
      var mergedTracks = vItem.subtitles && vItem.subtitles.length ? vItem.subtitles : vItem.extractedTracks;
      var extractedStream = null;
      var healthy = false;
      var healthNote = null;

      if (vItem.embedError) {
        healthy = false;
        healthNote = 'Embed unreachable: ' + vItem.embedError;
      } else if (vItem.embedStatus === 404 || vItem.embedStatus === 410 || vItem.embedStatus >= 500) {
        healthy = false;
        healthNote = 'Embed returned HTTP ' + vItem.embedStatus;
      } else if (vItem.candidateStream && vItem.probeIdx !== undefined) {
        var pResp = probeResps[vItem.probeIdx];
        if (pResp && !pResp._error) {
          var pCode = pResp.getResponseCode();
          var pText = pResp.getContentText() || '';
          if (pCode >= 200 && pCode < 300 && (pText.indexOf('#EXTM3U') !== -1 || /\.mp4(?:[?#].*)?$/i.test(vItem.candidateStream))) {
            extractedStream = vItem.candidateStream;
            healthy = true;
          } else {
            healthy = true;
            healthNote = 'Stream CDN returned HTTP ' + pCode;
          }
        } else {
          healthy = true;
          healthNote = 'Stream probe failed: ' + (pResp && pResp._error ? pResp._error : 'network error');
        }
      } else {
        healthy = vItem.embedStatus >= 200 && vItem.embedStatus < 400;
        healthNote = vItem.embedStatus < 400 ? null : 'HTTP ' + vItem.embedStatus;
      }

      if (extractedStream) {
        var extMode = /\.mp4(?:[?#].*)?$/i.test(extractedStream) ? 'mp4' : 'hls';
        directCollected.push({
          server_rank: vItem.rank,
          server_label: 'Server ' + vItem.rank + (vItem.rank === 1 ? ' (Primary)' : ''),
          provider_server_name: vItem.rawSrv.name,
          audio_type: selectedAudio,
          link_id: vItem.rawSrv.link_id,
          playback_mode: extMode,
          stream_url: extractedStream,
          embed_url: vItem.rawUrl,
          referer: vItem.parts.referer,
          origin: vItem.parts.origin,
          requires_proxy: true,
          healthy: true,
          health_note: null,
          subtitles: mergedTracks,
        });
      } else {
        directCollected.push({
          server_rank: vItem.rank,
          server_label: 'Server ' + vItem.rank + (vItem.rank === 1 ? ' (Primary)' : ''),
          provider_server_name: vItem.rawSrv.name,
          audio_type: selectedAudio,
          link_id: vItem.rawSrv.link_id,
          playback_mode: 'embed',
          stream_url: null,
          embed_url: vItem.rawUrl,
          allow_sandbox: false,
          referer: vItem.parts.referer,
          origin: vItem.parts.origin,
          requires_proxy: false,
          healthy: healthy,
          health_note: healthNote,
          subtitles: mergedTracks,
        });
      }
    }

    // Prefer healthy direct HLS/MP4 servers first, then healthy embeds, then unhealthy fallbacks
    directCollected.sort(function (a, b) {
      var ha = a.healthy ? 0 : 1;
      var hb = b.healthy ? 0 : 1;
      if (ha !== hb) return ha - hb;
      var ma = (a.playback_mode === 'hls' || a.playback_mode === 'mp4') ? 0 : 1;
      var mb = (b.playback_mode === 'hls' || b.playback_mode === 'mp4') ? 0 : 1;
      if (ma !== mb) return ma - mb;
      return a.server_rank - b.server_rank;
    });

    var finalServers = directCollected.slice(0, 3).map(function (srv, idx) {
      var rank = idx + 1;
      return Object.assign({}, srv, {
        server_rank: rank,
        server_label: 'Server ' + rank + (rank === 1 ? ' (Primary)' : ''),
      });
    });

    if (!finalServers.length) {
      throw new Error("No playable servers returned for '" + epBundle.title + "' Episode " + epNum + ' (' + selectedAudio.toUpperCase() + ').');
    }

    var resolved = {
      success: true,
      ok: true,
      slug: epBundle.slug,
      title: epBundle.title,
      anime_id: epBundle.anime_id,
      poster_url: epBundle.poster_url,
      episode: epNum,
      audio_type: selectedAudio,
      available_audio_types: availableAudio,
      total_episodes: epBundle.total_episodes,
      episodes: epBundle.episodes,
      servers: finalServers,
      intro: intro,
      outro: outro,
      season_slug: epSlug,
      season_episode_number: epFetchNum,
      source_page_url: watchEpUrl,
      cached: false,
    };
    watchCachePut_(cacheKey, resolved, ANIKOTO_CONFIG.CACHE_TTL_SECONDS);
    return resolved;
  } catch (err) {
    // Race-pool fallback to secondary source when primary fails
    if (title) {
      try {
        var hiSlug = resolveHiAnimeSlugForTitle_(title);
        if (hiSlug) return resolveHiAnimeEpisodeBundle_(hiSlug, epNum, audio);
      } catch (_fbErr) {}
    }
    return {
      success: false,
      ok: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

// ============================================================================
// 10. MOVIES & TV WATCHLIST BACKEND + TMDB / NETMIRROR PROVIDERS
// ============================================================================

var TMDB_GENRE_MAP_ = {
  12: 'Adventure',
  14: 'Fantasy',
  16: 'Animation',
  18: 'Drama',
  27: 'Horror',
  28: 'Action',
  35: 'Comedy',
  36: 'History',
  37: 'Western',
  53: 'Thriller',
  80: 'Crime',
  99: 'Documentary',
  878: 'Sci-Fi',
  9648: 'Mystery',
  10402: 'Music',
  10749: 'Romance',
  10751: 'Family',
  10752: 'War',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
  10770: 'TV Movie',
};

var MOVIES_SHEET_HEADERS_ = [
  'Title',
  'Media Type',
  'Status',
  'Current Episode',
  'Total Episodes',
  'Progress %',
  'Sparkline',
  'Genre',
  'Platform',
  'Rating',
  'Notes',
  'Current Season',
  'Poster URL',
  'Synopsis',
  'Release Year',
  'Source URL',
  'TMDB ID',
];

function invalidateMoviesBootstrapCache_() {
  try {
    if (typeof CacheService !== 'undefined') {
      CacheService.getScriptCache().remove(scopedCacheKey_(APP_CONFIG.CACHE.MOVIES_BOOTSTRAP_KEY));
    }
  } catch (_err) {}
}

function getMoviesSheetCtx_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw makeError_('No active Spreadsheet bound to this Apps Script project.', 'configuration_error', 503);
  }
  var sheet = ensureMoviesSheet_(ss, createIfMissing !== false);
  if (!sheet) {
    throw makeError_(
      "Worksheet '" + ((AUTH_CONTEXT_ && AUTH_CONTEXT_.moviesSheetName) || APP_CONFIG.MOVIES_SHEET_NAME) + "' not found.",
      'configuration_error',
      503
    );
  }
  return { ss: ss, sheet: sheet };
}

function ensureMoviesSheet_(ss, createIfMissing) {
  if (!ss) return null;
  var name = (AUTH_CONTEXT_ && AUTH_CONTEXT_.role === 'user' && AUTH_CONTEXT_.moviesSheetName)
    ? AUTH_CONTEXT_.moviesSheetName
    : (APP_CONFIG.MOVIES_SHEET_NAME || 'Movies Watchlist');
  var sheet = ss.getSheetByName(name);
  if (!sheet && createIfMissing !== false) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, MOVIES_SHEET_HEADERS_.length).setValues([MOVIES_SHEET_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    try {
      var hdr = sheet.getRange(1, 1, 1, MOVIES_SHEET_HEADERS_.length);
      if (typeof hdr.setFontWeight === 'function') hdr.setFontWeight('bold');
    } catch (_hdrErr) {}
  }
  return sheet || null;
}

function ensureMovieFGFormulas_(sheet, rowNum) {
  if (!sheet || rowNum < (APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2)) return;
  try {
    var rRange = sheet.getRange(rowNum, 6, 1, 2);
    var formulas = typeof rRange.getFormulas === 'function' ? rRange.getFormulas()[0] : ['', ''];
    if (!String(formulas[0] || '').trim()) {
      var fRange = sheet.getRange(rowNum, 6);
      fRange.setFormula('=IF(E' + rowNum + '>0, MIN(1, D' + rowNum + '/E' + rowNum + '), 0)');
      if (typeof fRange.setNumberFormat === 'function') fRange.setNumberFormat('0.0%');
    }
    if (!String(formulas[1] || '').trim()) {
      sheet.getRange(rowNum, 7).setFormula(
        '=IF(E' + rowNum + '>0, SPARKLINE(D' + rowNum + ', {"charttype","bar";"max",E' + rowNum + ';"color1","#22d3ee"}), "")'
      );
    }
  } catch (_err) {}
}

function normalizeMovieMediaType_(raw) {
  var v = String(raw || '').trim().toLowerCase();
  return v === 'tv' || v === 'series' || v === 'show' || v === 'web series' ? 'tv' : 'movie';
}

function buildNetMirrorWatchUrl_(tmdbId, mediaType, season, episode) {
  var id = String(tmdbId || '').replace(/[^0-9]/g, '');
  if (!id) return '';
  var type = normalizeMovieMediaType_(mediaType);
  var base = (APP_CONFIG.NETMIRROR_BASE_URL || 'https://netmirror.live') + '/watch-tmdb/' + id + '?type=' + type;
  if (type === 'tv') {
    var se = Math.max(1, Math.floor(Number(season) || 1));
    var ep = Math.max(1, Math.floor(Number(episode) || 1));
    return base + '&se=' + se + '&ep=' + ep;
  }
  return base;
}

function parseMovieSearchInput_(rawQuery) {
  var q = String(rawQuery || '').trim();
  if (!q) return null;
  var mUrl = q.match(/netmirror\.[^/]+\/watch-tmdb\/(\d+)(?:\?[^#]*type=(movie|tv))?/i) ||
    q.match(/\/watch-tmdb\/(\d+)(?:\?[^#]*type=(movie|tv))?/i);
  if (mUrl && mUrl[1]) {
    var seM = q.match(/[?&]se=(\d+)/i);
    var epM = q.match(/[?&]ep=(\d+)/i);
    return {
      tmdbId: mUrl[1],
      mediaType: mUrl[2] ? normalizeMovieMediaType_(mUrl[2]) : null,
      season: seM ? Math.max(1, parseInt(seM[1], 10)) : 1,
      episode: epM ? Math.max(1, parseInt(epM[1], 10)) : 1,
    };
  }
  var mPlay = q.match(/\/play\/tm-(movie|tv)-(\d+)/i);
  if (mPlay && mPlay[2]) {
    return { tmdbId: mPlay[2], mediaType: normalizeMovieMediaType_(mPlay[1]), season: 1, episode: 1 };
  }
  var mTmdb = q.match(/^tmdb:(?:(movie|tv):)?(\d{2,10})$/i);
  if (mTmdb && mTmdb[2]) {
    return {
      tmdbId: mTmdb[2],
      mediaType: mTmdb[1] ? normalizeMovieMediaType_(mTmdb[1]) : null,
      season: 1,
      episode: 1,
    };
  }
  if (/^\d{2,10}$/.test(q)) {
    return { tmdbId: q, mediaType: null, season: 1, episode: 1 };
  }
  return null;
}

function extractTmdbIdFromRecordPayload_(payload, sourceUrl) {
  var direct = String((payload && (payload.tmdb_id !== undefined ? payload.tmdb_id : payload.tmdbId)) || '').replace(/[^0-9]/g, '');
  if (direct) return direct;
  var parsed = parseMovieSearchInput_(sourceUrl || '');
  return parsed && parsed.tmdbId ? parsed.tmdbId : '';
}

function movieRowToRecord_(rowNum, row) {
  if (!Array.isArray(row)) return null;
  var name = cleanSheetText_(row[0]);
  if (!name) return null;

  var mediaType = normalizeMovieMediaType_(cleanSheetText_(row[1]));
  var status = normalizeStatus_(cleanSheetText_(row[2]));
  var epNow = parseNonNegInt_(row[3], 0);
  var epTotal = parseNonNegInt_(row[4], mediaType === 'movie' && status !== 'Plan to Watch' ? 1 : 0);
  var pct = parseProgress_(cleanSheetText_(row[5]), epNow, epTotal);
  var ratingRaw = cleanSheetText_(row[9]).replace(/,/g, '');
  var rating = ratingRaw ? parseFloat(ratingRaw) : null;
  if (rating !== null && !isFinite(rating)) rating = null;
  if (rating !== null) rating = Math.max(0, Math.min(10, Math.round(rating * 100) / 100));

  var seasonRaw = parseNonNegInt_(row[11], mediaType === 'tv' ? 1 : 0);
  var currentSeason = mediaType === 'tv' ? Math.max(1, seasonRaw || 1) : 0;
  var catPoster = sanitizeHttps_(cleanSheetText_(row[12])) || null;
  var catYearRaw = cleanSheetText_(row[14]);
  var catYear = catYearRaw ? parseInt(catYearRaw, 10) : null;
  if (catYear !== null && (isNaN(catYear) || catYear < 1900 || catYear > 2100)) catYear = null;
  var tmdbId = cleanSheetText_(row[16]).replace(/[^0-9]/g, '');
  var catSource = sanitizeHttps_(cleanSheetText_(row[15])) || (tmdbId ? buildNetMirrorWatchUrl_(tmdbId, mediaType, currentSeason, epNow || 1) : null);

  return {
    row_number: rowNum,
    domain: 'movies',
    slot_tier: 'primary',
    name: name,
    media_type: mediaType,
    status: status,
    episode_watching_now: epNow,
    episodes_in_season: epTotal,
    progress_percent: pct,
    genre: cleanSheetText_(row[7]),
    platform: cleanSheetText_(row[8]) || 'NetMirror',
    rating: rating,
    notes: cleanSheetText_(row[10]),
    current_season: currentSeason,
    franchise: mediaType === 'tv' ? 'Season ' + currentSeason : 'Movie',
    catalogue_poster_url: catPoster,
    catalogue_synopsis: cleanSheetText_(row[13]),
    catalogue_release_year: catYear,
    catalogue_source_url: catSource,
    resolved_poster_url: catPoster,
    poster_source: catPoster ? 'tmdb_catalogue' : 'none',
    tmdb_id: tmdbId,
  };
}

function buildMoviesSummary_(records) {
  var totalEntries = records.length;
  var completed = 0;
  var active = 0;
  var unitsWatched = 0;
  var hoursWatched = 0;
  var ratingSum = 0;
  var ratingCount = 0;
  records.forEach(function (r) {
    if (r.status === 'Completed') completed++;
    if (r.status === 'Ongoing') active++;
    var ep = Number(r.episode_watching_now) || 0;
    unitsWatched += ep;
    hoursWatched += ep * (r.media_type === 'tv' ? 0.75 : 2.0);
    if (typeof r.rating === 'number' && isFinite(r.rating)) {
      ratingSum += r.rating;
      ratingCount++;
    }
  });
  return {
    total_seasons: totalEntries,
    completed_anime: completed,
    episodes_watched: unitsWatched,
    hours_watched: Math.round(hoursWatched * 100) / 100,
    active_series: active,
    average_rating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : 0,
    raw: {},
  };
}

function parseMovieRowNumber_(val) {
  var minRow = APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2;
  var num = parseInt(val, 10);
  if (isNaN(num) || num < minRow || num > 10000) {
    throw makeError_(
      'Movie row_number must be between ' + minRow + ' and 10000.',
      'validation_rule_error',
      422
    );
  }
  return num;
}

function getMoviesBootstrapData(options) {
  try {
    var bypassCache = Boolean(options && options.bypassCache);
    if (!bypassCache && typeof CacheService !== 'undefined') {
      try {
        var rawCached = CacheService.getScriptCache().get(scopedCacheKey_(APP_CONFIG.CACHE.MOVIES_BOOTSTRAP_KEY));
        if (rawCached) {
          var cachedBoot = JSON.parse(rawCached);
          if (cachedBoot && Array.isArray(cachedBoot.records)) {
            var movProxyCached = getWatchProxyConfig();
            return Object.assign({}, cachedBoot, {
              cached: true,
              userWatchState: getMovieUserWatchState(),
              providerConfig: getMovieProviderConfig(),
              proxyConfig: movProxyCached,
              proxyStatusReason: (movProxyCached && movProxyCached.proxyStatusReason) || 'UNKNOWN',
            });
          }
        }
      } catch (_cacheErr) {}
    }

    var ctx = getMoviesSheetCtx_(true);
    var sheet = ctx.sheet;
    var minRow = APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2;
    var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
    var records = [];
    if (lastRow >= minRow) {
      var numRows = lastRow - minRow + 1;
      var values = sheet.getRange(minRow, 1, numRows, 17).getDisplayValues();
      for (var i = 0; i < values.length; i++) {
        var rec = movieRowToRecord_(minRow + i, values[i]);
        if (rec) records.push(rec);
      }
    }

    var usedSlots = records.length;
    var totalSlots = Math.max(usedSlots + 50, 200);
    var result = {
      ok: true,
      success: true,
      domain: 'movies',
      sheet_name: APP_CONFIG.MOVIES_SHEET_NAME,
      kpis: buildMoviesSummary_(records),
      records: records,
      capacity: {
        total_slots: totalSlots,
        used_slots: usedSlots,
        remaining_slots: totalSlots - usedSlots,
        primary_used: usedSlots,
        primary_remaining: totalSlots - usedSlots,
        reserved_used: 0,
        reserved_remaining: 0,
      },
      custom_lists: {},
      metadata_ids: {},
      userWatchState: getMovieUserWatchState(),
      providerConfig: getMovieProviderConfig(),
      fetched_at: new Date().toISOString(),
      cached: false,
    };

    try {
      if (typeof CacheService !== 'undefined') {
        var serialized = JSON.stringify(result);
        if (serialized.length <= APP_CONFIG.CACHE.MAX_BYTES) {
          CacheService.getScriptCache().put(
            scopedCacheKey_(APP_CONFIG.CACHE.MOVIES_BOOTSTRAP_KEY),
            serialized,
            APP_CONFIG.CACHE.BOOTSTRAP_TTL_SECONDS
          );
        }
      }
    } catch (_putErr) {}

    var movProxyFresh = getWatchProxyConfig();
    return Object.assign({}, result, {
      proxyConfig: movProxyFresh,
      proxyStatusReason: (movProxyFresh && movProxyFresh.proxyStatusReason) || 'UNKNOWN',
    });
  } catch (err) {
    return {
      ok: false,
      success: false,
      domain: 'movies',
      error: err && err.message ? err.message : String(err),
    };
  }
}

function addMovie_(payload) {
  var p = payload && typeof payload === 'object' ? payload : {};
  var ctx = getMoviesSheetCtx_(true);
  var sheet = ctx.sheet;

  var name = String(p.name || p.title || '').trim();
  if (!name) {
    throw makeError_('Movie or TV show title cannot be blank.', 'validation_rule_error', 422);
  }
  var mediaType = normalizeMovieMediaType_(p.media_type || p.mediaType);
  var status = normalizeStatus_(p.status || 'Plan to Watch');
  var rawEpTotal = p.episodes_in_season !== undefined ? p.episodes_in_season : p.totalEpisodes;
  var epTotal = parseNonNegInt_(rawEpTotal, mediaType === 'movie' ? (status === 'Plan to Watch' ? 0 : 1) : (status === 'Plan to Watch' ? 0 : 1));
  if (mediaType === 'movie' && epTotal === 0 && status !== 'Plan to Watch') epTotal = 1;

  var rawEpNow = p.episode_watching_now !== undefined ? p.episode_watching_now : p.currentEpisode;
  var epNow = parseNonNegInt_(rawEpNow, status === 'Completed' && epTotal > 0 ? epTotal : 0);
  validateBusinessRules_(status, epNow, epTotal);

  var currentSeason = mediaType === 'tv'
    ? Math.max(1, parseNonNegInt_(p.current_season !== undefined ? p.current_season : p.season, 1) || 1)
    : 0;
  var ratingVal = parseOptionalRating_(p.rating);
  var yearVal = parseOptionalYear_(p.catalogue_release_year);
  var rawSrcUrl = sanitizeHttps_(p.catalogue_source_url || p.sourceUrl);
  var tmdbId = extractTmdbIdFromRecordPayload_(p, rawSrcUrl);
  var srcUrl = rawSrcUrl || (tmdbId ? buildNetMirrorWatchUrl_(tmdbId, mediaType, currentSeason || 1, epNow || 1) : '');

  var minRow = APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2;
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 1;
  var scanCount = Math.max(0, lastRow - minRow + 1);
  var targetRow = lastRow >= minRow ? lastRow + 1 : minRow;
  if (scanCount > 0) {
    var existingVals = sheet.getRange(minRow, 1, scanCount, 17).getDisplayValues();
    var firstEmpty = null;
    for (var i = 0; i < existingVals.length; i++) {
      var rNum = minRow + i;
      var exName = cleanSheetText_(existingVals[i][0]);
      var exType = normalizeMovieMediaType_(cleanSheetText_(existingVals[i][1]));
      var exTmdb = cleanSheetText_(existingVals[i][16]).replace(/[^0-9]/g, '');
      if (!exName) {
        if (firstEmpty === null) firstEmpty = rNum;
        continue;
      }
      if ((tmdbId && exTmdb && tmdbId === exTmdb && exType === mediaType) ||
          (exName.toLowerCase() === name.toLowerCase() && exType === mediaType)) {
        throw makeError_(
          "'" + name + "' already exists in Movies Watchlist at row " + rNum + '.',
          'duplicate_entry',
          409,
          { existing_row: rNum }
        );
      }
    }
    if (firstEmpty !== null) targetRow = firstEmpty;
  }

  ensureMovieFGFormulas_(sheet, targetRow);
  sheet.getRange(targetRow, 1, 1, 5).setValues([[name, mediaType, status, epNow, epTotal]]);
  sheet.getRange(targetRow, 8, 1, 10).setValues([[
    String(p.genre || '').trim(),
    String(p.platform || 'NetMirror').trim() || 'NetMirror',
    ratingVal,
    String(p.notes || '').trim(),
    currentSeason,
    sanitizeHttps_(p.catalogue_poster_url),
    String(p.catalogue_synopsis || '').trim(),
    yearVal,
    srcUrl,
    tmdbId,
  ]]);

  SpreadsheetApp.flush();
  invalidateMoviesBootstrapCache_();
  var createdRow = sheet.getRange(targetRow, 1, 1, 17).getDisplayValues()[0];
  return { ok: true, success: true, record: movieRowToRecord_(targetRow, createdRow) };
}

function updateMovie_(payload) {
  var p = payload && typeof payload === 'object' ? payload : {};
  var rowNum = parseMovieRowNumber_(p.rowNumber || p.row_number || p.id);
  var expectedName = String(p.expectedName || p.expected_name || '').trim();
  if (!expectedName) {
    throw makeError_('expectedName is required for optimistic row verification.', 'validation_rule_error', 422);
  }

  var ctx = getMoviesSheetCtx_(true);
  var sheet = ctx.sheet;
  var currentVals = sheet.getRange(rowNum, 1, 1, 17).getDisplayValues()[0];
  var current = movieRowToRecord_(rowNum, currentVals);
  if (!current) {
    throw makeError_('Movies Watchlist row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  if (current.name.trim() !== expectedName) {
    throw makeError_(
      'Row ' + rowNum + " holds '" + current.name + "', expected '" + expectedName + "'.",
      'optimistic_lock_conflict',
      409,
      { row_number: rowNum, actual_name: current.name, expected_name: expectedName }
    );
  }

  var nextName = hasField_(p, 'name') && p.name !== null ? String(p.name).trim() : current.name;
  if (!nextName) {
    throw makeError_('Title cannot be blank.', 'validation_rule_error', 422);
  }
  var nextType = hasField_(p, 'media_type') || hasField_(p, 'mediaType')
    ? normalizeMovieMediaType_(p.media_type !== undefined ? p.media_type : p.mediaType)
    : current.media_type;
  var nextStatus = hasField_(p, 'status') && p.status !== null ? normalizeStatus_(p.status) : current.status;

  var nextEpTotal = hasField_(p, 'episodes_in_season') && p.episodes_in_season !== null
    ? parseNonNegIntStrict_(p.episodes_in_season, 'episodes_in_season')
    : (hasField_(p, 'totalEpisodes') && p.totalEpisodes !== null
      ? parseNonNegIntStrict_(p.totalEpisodes, 'totalEpisodes')
      : current.episodes_in_season);
  if (nextType === 'movie' && nextEpTotal === 0 && nextStatus !== 'Plan to Watch') nextEpTotal = 1;

  var nextEpNow = current.episode_watching_now;
  if (hasField_(p, 'episode_delta') && p.episode_delta !== null) {
    var delta = parseInt(p.episode_delta, 10);
    if (isNaN(delta)) throw makeError_('episode_delta must be a valid integer.', 'validation_rule_error', 422);
    nextEpNow = current.episode_watching_now + delta;
  } else if (hasField_(p, 'episode_watching_now') && p.episode_watching_now !== null) {
    nextEpNow = parseNonNegIntStrict_(p.episode_watching_now, 'episode_watching_now');
  } else if (hasField_(p, 'currentEpisode') && p.currentEpisode !== null) {
    nextEpNow = parseNonNegIntStrict_(p.currentEpisode, 'currentEpisode');
  }
  validateBusinessRules_(nextStatus, nextEpNow, nextEpTotal);

  var nextSeason = current.current_season;
  if (hasField_(p, 'current_season') || hasField_(p, 'season')) {
    var rawS = p.current_season !== undefined ? p.current_season : p.season;
    nextSeason = nextType === 'tv' ? Math.max(1, parseNonNegInt_(rawS, 1) || 1) : 0;
  } else if (nextType === 'tv' && nextSeason < 1) {
    nextSeason = 1;
  } else if (nextType === 'movie') {
    nextSeason = 0;
  }

  var nextTmdbId = hasField_(p, 'tmdb_id') || hasField_(p, 'tmdbId')
    ? String(p.tmdb_id !== undefined ? p.tmdb_id : (p.tmdbId || '')).replace(/[^0-9]/g, '')
    : (current.tmdb_id || '');
  var nextGenreVal = hasField_(p, 'genre') ? String(p.genre || '').trim() : current.genre;
  var nextPlatformVal = hasField_(p, 'platform') ? (String(p.platform || '').trim() || 'NetMirror') : current.platform;
  var nextRatingVal = hasField_(p, 'rating') ? parseOptionalRating_(p.rating) : (current.rating === null ? '' : current.rating);
  var nextNotesVal = hasField_(p, 'notes') ? String(p.notes || '').trim() : current.notes;
  var nextPosterVal = hasField_(p, 'catalogue_poster_url')
    ? sanitizeHttps_(p.catalogue_poster_url)
    : (current.catalogue_poster_url || '');
  var nextSynVal = hasField_(p, 'catalogue_synopsis')
    ? String(p.catalogue_synopsis || '').trim()
    : current.catalogue_synopsis;
  var nextYearVal = hasField_(p, 'catalogue_release_year')
    ? parseOptionalYear_(p.catalogue_release_year)
    : (current.catalogue_release_year === null ? '' : current.catalogue_release_year);
  var nextSrcVal = hasField_(p, 'catalogue_source_url')
    ? sanitizeHttps_(p.catalogue_source_url)
    : (current.catalogue_source_url || '');
  if (!nextSrcVal && nextTmdbId) {
    nextSrcVal = buildNetMirrorWatchUrl_(nextTmdbId, nextType, nextSeason || 1, nextEpNow || 1);
  } else if (nextTmdbId && /netmirror\.[^/]+\/watch-tmdb\//i.test(nextSrcVal) && !hasField_(p, 'catalogue_source_url')) {
    nextSrcVal = buildNetMirrorWatchUrl_(nextTmdbId, nextType, nextSeason || 1, nextEpNow || 1);
  }
  if (!nextTmdbId && nextSrcVal) {
    nextTmdbId = extractTmdbIdFromRecordPayload_(p, nextSrcVal);
  }

  var minRow = APP_CONFIG.MOVIES_MIN_RECORD_ROW || 2;
  var lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : rowNum;
  if (lastRow >= minRow) {
    var existingVals = sheet.getRange(minRow, 1, lastRow - minRow + 1, 17).getDisplayValues();
    for (var i = 0; i < existingVals.length; i++) {
      var otherRow = minRow + i;
      if (otherRow === rowNum) continue;
      var oName = cleanSheetText_(existingVals[i][0]);
      if (!oName) continue;
      var oType = normalizeMovieMediaType_(cleanSheetText_(existingVals[i][1]));
      var oTmdb = cleanSheetText_(existingVals[i][16]).replace(/[^0-9]/g, '');
      if ((nextTmdbId && oTmdb && nextTmdbId === oTmdb && oType === nextType) ||
          (oName.toLowerCase() === nextName.toLowerCase() && oType === nextType)) {
        throw makeError_("'" + nextName + "' already exists at row " + otherRow + '.', 'duplicate_entry', 409);
      }
    }
  }

  ensureMovieFGFormulas_(sheet, rowNum);
  sheet.getRange(rowNum, 1, 1, 5).setValues([[nextName, nextType, nextStatus, nextEpNow, nextEpTotal]]);
  sheet.getRange(rowNum, 8, 1, 10).setValues([[
    nextGenreVal,
    nextPlatformVal,
    nextRatingVal,
    nextNotesVal,
    nextSeason,
    nextPosterVal,
    nextSynVal,
    nextYearVal,
    nextSrcVal,
    nextTmdbId,
  ]]);

  SpreadsheetApp.flush();
  invalidateMoviesBootstrapCache_();
  if (nextType === 'movie' && nextStatus === 'Completed' && current.status !== 'Completed') {
    appendWatchActivity_({
      mediaType: 'movie',
      title: nextName,
      unitsWatched: 1,
      durationMinutes: resolveMovieDurationMinutes_(p),
      source: String(p.source || 'movie_complete'),
      liveWatch: Boolean(p.liveWatch) || p.source === 'player',
    });
  } else if (nextType !== 'movie' && nextEpNow > (current.episode_watching_now || 0)) {
    var movEpDelta = nextEpNow - (current.episode_watching_now || 0);
    appendWatchActivity_({
      mediaType: 'anime',
      title: nextName,
      unitsWatched: movEpDelta,
      durationMinutes: movEpDelta * resolveEpisodeDurationMinutes_(p),
      source: String(p.source || 'tracker_update'),
      liveWatch: Boolean(p.liveWatch),
    });
  }
  var updatedRow = sheet.getRange(rowNum, 1, 1, 17).getDisplayValues()[0];
  return { ok: true, success: true, record: movieRowToRecord_(rowNum, updatedRow) };
}

function deleteMovie_(payload) {
  var p = payload && typeof payload === 'object' ? payload : {};
  var rowNum = parseMovieRowNumber_(p.rowNumber || p.row_number || p.id);
  var expectedName = String(p.expectedName || p.expected_name || '').trim();
  if (!expectedName) {
    throw makeError_('expectedName is required for safe deletion.', 'validation_rule_error', 422);
  }
  var ctx = getMoviesSheetCtx_(false);
  var sheet = ctx.sheet;
  var currentVals = sheet.getRange(rowNum, 1, 1, 17).getDisplayValues()[0];
  var actualName = cleanSheetText_(currentVals[0]);
  if (!actualName) {
    throw makeError_('Movies Watchlist row ' + rowNum + ' is empty.', 'row_not_found', 404);
  }
  if (actualName !== expectedName) {
    throw makeError_(
      'Row ' + rowNum + " holds '" + actualName + "', expected '" + expectedName + "'.",
      'optimistic_lock_conflict',
      409,
      { row_number: rowNum, actual_name: actualName, expected_name: expectedName }
    );
  }

  sheet.getRange(rowNum, 1, 1, 5).clearContent();
  sheet.getRange(rowNum, 8, 1, 10).clearContent();
  SpreadsheetApp.flush();
  invalidateMoviesBootstrapCache_();

  return {
    ok: true,
    success: true,
    row_number: rowNum,
    cleared_name: actualName,
    message: 'Cleared Movies Watchlist row ' + rowNum + '.',
  };
}

function addMovie(payload) {
  try {
    return withScriptLock_(function () {
      return addMovie_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function updateMovie(payload) {
  try {
    return withScriptLock_(function () {
      return updateMovie_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function deleteMovie(payload) {
  try {
    return withScriptLock_(function () {
      return deleteMovie_(payload || {});
    });
  } catch (err) {
    return { ok: false, success: false, error: err && err.message ? err.message : String(err) };
  }
}

function readTmdbApiKey_() {
  try {
    if (typeof PropertiesService === 'undefined' || typeof PropertiesService.getScriptProperties !== 'function') {
      return '';
    }
    return String(PropertiesService.getScriptProperties().getProperty(APP_CONFIG.TMDB_API_KEY_PROP || 'TMDB_API_KEY') || '').trim();
  } catch (_err) {
    return '';
  }
}

function getMovieProviderConfig() {
  // Never expose admin TMDB_API_KEY to non-admin Google users; NetMirror works with zero key
  if (!isCurrentUserAdmin_()) {
    return {
      ok: true,
      success: true,
      configured: false,
      hasKey: false,
      provider: 'netmirror',
      restricted: true,
    };
  }
  try {
    var key = readTmdbApiKey_();
    return {
      ok: true,
      success: true,
      configured: Boolean(key),
      hasKey: Boolean(key),
      provider: key ? 'tmdb+netmirror' : 'netmirror',
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      configured: false,
      hasKey: false,
      provider: 'netmirror',
      error: err && err.message ? err.message : String(err),
    };
  }
}

function saveMovieProviderConfig(tmdbApiKey) {
  requireAdmin_('saveMovieProviderConfig');
  try {
    var props = PropertiesService.getScriptProperties();
    var propKey = APP_CONFIG.TMDB_API_KEY_PROP || 'TMDB_API_KEY';
    var raw = tmdbApiKey === null || tmdbApiKey === undefined ? '' : String(tmdbApiKey).trim();
    if (!raw) {
      props.deleteProperty(propKey);
      return {
        ok: true,
        success: true,
        configured: false,
        hasKey: false,
        provider: 'netmirror',
        message: 'TMDB API key cleared. Using zero-key NetMirror search fallback.',
      };
    }
    if (raw === '__KEEP_EXISTING__') {
      var cur = readTmdbApiKey_();
      if (!cur) {
        throw new Error('No existing TMDB API key is saved.');
      }
      return {
        ok: true,
        success: true,
        configured: true,
        hasKey: true,
        provider: 'tmdb+netmirror',
        message: 'Existing TMDB API key retained.',
      };
    }
    if (raw.length < 8 || raw.length > 256 || /\s/.test(raw)) {
      throw new Error('Enter a valid non-empty TMDB API key without spaces.');
    }
    props.setProperty(propKey, raw);
    return {
      ok: true,
      success: true,
      configured: true,
      hasKey: true,
      provider: 'tmdb+netmirror',
      message: 'TMDB API key saved in Script Properties.',
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      error: 'Failed to save movie provider config: ' + (err && err.message ? err.message : String(err)),
    };
  }
}

function fetchMovieTextSafe_(url, extraHeaders) {
  var hdrs = Object.assign(
    {
      'User-Agent': ANIKOTO_CONFIG.USER_AGENT,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'application/json, text/html;q=0.9,*/*;q=0.8',
    },
    extraHeaders || {}
  );
  var resp = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: hdrs,
    muteHttpExceptions: true,
    followRedirects: true,
  });
  return {
    code: resp.getResponseCode(),
    text: resp.getContentText() || '',
  };
}

function tmdbFetchJson_(pathAndQuery, apiKey) {
  var sep = pathAndQuery.indexOf('?') === -1 ? '?' : '&';
  var url = 'https://api.themoviedb.org/3' + pathAndQuery + sep + 'api_key=' + encodeURIComponent(apiKey);
  var res = fetchMovieTextSafe_(url, { Accept: 'application/json' });
  if (res.code < 200 || res.code >= 300) {
    throw new Error('TMDB API returned HTTP ' + res.code);
  }
  return JSON.parse(res.text);
}

function parseNetMirrorPlayerConfig_(html) {
  var m = String(html || '').match(/<div\b[^>]*id=["']player-config["']([^>]*)>/i);
  if (!m) return null;
  var attrs = parseHtmlAttrs_(m[1] || '');
  var seasons = [];
  var embeds = [];
  try {
    if (attrs['data-seasons']) seasons = JSON.parse(attrs['data-seasons']);
  } catch (_sErr) {}
  try {
    if (attrs['data-embeds']) embeds = JSON.parse(attrs['data-embeds']);
  } catch (_eErr) {}
  return {
    tmdbId: String(attrs['data-tmdbid'] || '').replace(/[^0-9]/g, ''),
    mediaType: attrs['data-type'] ? normalizeMovieMediaType_(attrs['data-type']) : '',
    title: cleanHtmlText_(attrs['data-title'] || ''),
    posterUrl: sanitizeHttps_(attrs['data-poster'] || ''),
    year: parseInt(attrs['data-year'] || '', 10) || null,
    seasons: Array.isArray(seasons) ? seasons : [],
    embeds: Array.isArray(embeds) ? embeds : [],
  };
}

function mapTmdbItemToCatalog_(item) {
  if (!item || typeof item !== 'object') return null;
  var mediaType = normalizeMovieMediaType_(item.media_type || (item.first_air_date ? 'tv' : 'movie'));
  var id = String(item.id || '').replace(/[^0-9]/g, '');
  var title = String(item.title || item.name || item.original_title || item.original_name || '').trim();
  if (!id || !title) return null;
  var dateStr = String(item.release_date || item.first_air_date || '').trim();
  var yr = /^\d{4}/.test(dateStr) ? parseInt(dateStr.slice(0, 4), 10) : null;
  var poster = item.poster_path ? 'https://image.tmdb.org/t/p/w500' + item.poster_path : null;
  var backdrop = item.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + item.backdrop_path : null;
  var genres = [];
  if (Array.isArray(item.genres)) {
    genres = item.genres.map(function (g) { return g && g.name; }).filter(Boolean);
  } else if (Array.isArray(item.genre_ids)) {
    genres = item.genre_ids.map(function (gid) { return TMDB_GENRE_MAP_[gid] || ''; }).filter(Boolean);
  }
  var rating = typeof item.vote_average === 'number' && item.vote_average > 0
    ? Math.round(item.vote_average * 10) / 10
    : null;
  var epCount = mediaType === 'movie'
    ? 1
    : (Number(item.number_of_episodes) > 0 ? Math.floor(Number(item.number_of_episodes)) : 0);

  return {
    tmdb_id: id,
    id: 'tmdb:' + mediaType + ':' + id,
    media_type: mediaType,
    title: title,
    poster_url: poster,
    backdrop_url: backdrop,
    synopsis: String(item.overview || '').trim(),
    rating: rating,
    popularity: Number(item.popularity) || 0,
    vote_count: Math.max(0, Math.floor(Number(item.vote_count) || 0)),
    release_year: yr,
    genres: genres.slice(0, 4),
    episode_count: epCount,
    season_count: mediaType === 'tv' ? (Number(item.number_of_seasons) || 1) : 0,
    source_url: buildNetMirrorWatchUrl_(id, mediaType, 1, 1),
    provider: 'TMDB',
  };
}

function scoreMovieSearchCandidate_(item, query) {
  var qNorm = String(query || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  var tNorm = String((item && item.title) || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  var score = 0;
  if (qNorm && tNorm === qNorm) score += 10000;
  else if (qNorm && tNorm.indexOf(qNorm) === 0) score += 2500;
  else if (qNorm && tNorm.indexOf(qNorm) !== -1) score += 800;

  var featuretteRe = /\b(on location|making of|behind the scenes|featurette|special feature|bloopers?|gag reel|documentary)\b/i;
  var votes = Number(item && item.vote_count) || 0;
  var pop = Number(item && item.popularity) || 0;
  if (featuretteRe.test(String((item && item.title) || '')) && !featuretteRe.test(String(query || '')) && votes < 50) {
    score -= 50000;
  }
  score += Math.min(4000, Math.log10(votes + 1) * 900);
  score += Math.min(2000, pop * 8);
  if (item && item.poster_url) score += 250;
  if (item && item.release_year && String(query || '').indexOf(String(item.release_year)) !== -1) {
    score += 1500;
  }
  return score;
}

function searchNetMirrorHtml_(query, limit) {
  var base = APP_CONFIG.NETMIRROR_BASE_URL || 'https://netmirror.live';
  var res = fetchMovieTextSafe_(base + '/search?q=' + encodeURIComponent(query));
  if (res.code < 200 || res.code >= 400) return [];
  var re = /<a\b([^>]*class="[^"]*js-card[^"]*"[^>]*)>/gi;
  var out = [];
  var seen = {};
  var m;
  var maxItems = Math.max(1, Math.min(20, Number(limit) || 12));
  while ((m = re.exec(res.text)) !== null && out.length < 40) {
    var attrs = parseHtmlAttrs_(m[1] || '');
    var rawId = String(attrs['data-id'] || '');
    var href = String(attrs.href || '');
    var parsedType = attrs['data-type'] ? normalizeMovieMediaType_(attrs['data-type']) : 'movie';
    var tmdbId = '';
    var mId = rawId.match(/^tm-(movie|tv)-(\d+)$/i) || href.match(/\/play\/tm-(movie|tv)-(\d+)/i);
    if (mId && mId[2]) {
      parsedType = normalizeMovieMediaType_(mId[1]);
      tmdbId = mId[2];
    } else {
      var wMatch = href.match(/\/watch-tmdb\/(\d+)/i);
      if (wMatch && wMatch[1]) tmdbId = wMatch[1];
    }
    if (!tmdbId) continue;
    var dedupKey = parsedType + ':' + tmdbId;
    if (seen[dedupKey]) continue;
    seen[dedupKey] = true;
    var title = cleanHtmlText_(attrs['data-title'] || '');
    if (!title) continue;
    var yr = /^\d{4}/.test(String(attrs['data-year'] || '')) ? parseInt(String(attrs['data-year']).slice(0, 4), 10) : null;
    var rt = parseFloat(String(attrs['data-rating'] || ''));
    var genres = String(attrs['data-genres'] || '')
      .split(',')
      .map(function (g) { return g.trim(); })
      .filter(Boolean);
    var poster = sanitizeHttps_(attrs['data-poster'] || '') || null;
    out.push({
      tmdb_id: tmdbId,
      id: 'tmdb:' + parsedType + ':' + tmdbId,
      media_type: parsedType,
      title: title,
      poster_url: poster,
      backdrop_url: null,
      synopsis: '',
      rating: !isNaN(rt) && rt > 0 ? Math.round(rt * 10) / 10 : null,
      release_year: yr,
      genres: genres.slice(0, 4),
      episode_count: parsedType === 'movie' ? 1 : 0,
      season_count: parsedType === 'tv' ? 1 : 0,
      source_url: buildNetMirrorWatchUrl_(tmdbId, parsedType, 1, 1),
      provider: 'NetMirror',
    });
  }
  if (out.length > 1) {
    out = out
      .map(function (it, idx) { return { it: it, idx: idx, score: scoreMovieSearchCandidate_(it, query) }; })
      .sort(function (a, b) {
        if ((b.score < 0) !== (a.score < 0)) return b.score - a.score;
        if (Math.abs(b.score - a.score) >= 1000) return b.score - a.score;
        return a.idx - b.idx;
      })
      .map(function (wrap) { return wrap.it; })
      .slice(0, maxItems);
  }
  return out;
}

function movieSearchCatalog(query, limit) {
  try {
    var q = String(query || '').trim();
    var maxItems = Math.max(1, Math.min(20, Number(limit) || 12));
    if (!q) {
      return { ok: true, success: true, query: '', provider: readTmdbApiKey_() ? 'tmdb' : 'netmirror', results: [], cached: false };
    }
    var tmdbKey = readTmdbApiKey_();
    var cacheKey = watchCacheKey_('movie:search:v1:', (tmdbKey ? 't:' : 'n:') + q.toLowerCase() + ':' + maxItems);
    var cached = watchCacheGet_(cacheKey);
    if (cached && Array.isArray(cached.results)) {
      return Object.assign({}, cached, { cached: true });
    }

    var results = [];
    var usedProvider = tmdbKey ? 'tmdb' : 'netmirror';
    var direct = parseMovieSearchInput_(q);
    if (direct && direct.tmdbId) {
      var typesToTry = direct.mediaType ? [direct.mediaType] : ['movie', 'tv'];
      typesToTry.forEach(function (tp) {
        try {
          var det = movieGetDetails(direct.tmdbId, tp, direct.season || 1);
          if (det && det.ok && det.title) {
            results.push({
              tmdb_id: direct.tmdbId,
              id: 'tmdb:' + tp + ':' + direct.tmdbId,
              media_type: tp,
              title: det.title,
              poster_url: det.poster_url || null,
              backdrop_url: det.backdrop_url || null,
              synopsis: det.synopsis || '',
              rating: det.rating || null,
              release_year: det.release_year || null,
              genres: det.genres || [],
              episode_count: det.total_episodes || (tp === 'movie' ? 1 : 0),
              season_count: Array.isArray(det.seasons) && det.seasons.length ? det.seasons.length : (tp === 'tv' ? 1 : 0),
              source_url: buildNetMirrorWatchUrl_(direct.tmdbId, tp, direct.season || 1, direct.episode || 1),
              provider: det.provider || (tmdbKey ? 'TMDB' : 'NetMirror'),
            });
          }
        } catch (_dErr) {}
      });
      if (!results.length) {
        var fallbackTp = direct.mediaType || 'movie';
        results.push({
          tmdb_id: direct.tmdbId,
          id: 'tmdb:' + fallbackTp + ':' + direct.tmdbId,
          media_type: fallbackTp,
          title: (fallbackTp === 'tv' ? 'TV Show' : 'Movie') + ' #' + direct.tmdbId,
          poster_url: null,
          backdrop_url: null,
          synopsis: '',
          rating: null,
          release_year: null,
          genres: [],
          episode_count: fallbackTp === 'movie' ? 1 : 0,
          season_count: fallbackTp === 'tv' ? 1 : 0,
          source_url: buildNetMirrorWatchUrl_(direct.tmdbId, fallbackTp, direct.season || 1, direct.episode || 1),
          provider: 'NetMirror',
        });
      }
      var directPayload = {
        ok: true,
        success: true,
        query: q,
        provider: usedProvider,
        results: results.slice(0, maxItems),
        cached: false,
      };
      watchCachePut_(cacheKey, directPayload, APP_CONFIG.CACHE.WATCH_TTL_SECONDS || 300);
      return directPayload;
    }

    if (tmdbKey) {
      try {
        var tmdbData = tmdbFetchJson_('/search/multi?include_adult=false&language=en-US&query=' + encodeURIComponent(q), tmdbKey);
        var items = Array.isArray(tmdbData && tmdbData.results) ? tmdbData.results : [];
        var rawMapped = [];
        items.forEach(function (it) {
          if (it.media_type !== 'movie' && it.media_type !== 'tv') return;
          var mapped = mapTmdbItemToCatalog_(it);
          if (mapped) rawMapped.push(mapped);
        });
        rawMapped.sort(function (a, b) {
          return scoreMovieSearchCandidate_(b, q) - scoreMovieSearchCandidate_(a, q);
        });
        results = rawMapped.slice(0, maxItems);
      } catch (_tmdbErr) {
        results = [];
      }
    }

    if (!results.length) {
      usedProvider = 'netmirror';
      results = searchNetMirrorHtml_(q, maxItems);
    }

    var out = {
      ok: true,
      success: true,
      query: q,
      provider: usedProvider,
      results: results,
      cached: false,
    };
    watchCachePut_(cacheKey, out, APP_CONFIG.CACHE.WATCH_TTL_SECONDS || 300);
    return out;
  } catch (err) {
    return {
      ok: false,
      success: false,
      query: String(query || ''),
      results: [],
      error: err && err.message ? err.message : String(err),
    };
  }
}

function movieGetDetails(tmdbId, mediaType, seasonNumber) {
  try {
    var cleanId = String(tmdbId || '').replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('A valid numeric TMDB ID is required.');
    var type = normalizeMovieMediaType_(mediaType);
    var seasonNum = type === 'tv' ? Math.max(1, Math.floor(Number(seasonNumber) || 1)) : 0;
    var cacheKey = 'movie:details:v1:' + type + ':' + cleanId + ':s' + seasonNum;
    var cached = watchCacheGet_(cacheKey);
    if (cached && cached.ok) {
      return Object.assign({}, cached, { cached: true });
    }

    var tmdbKey = readTmdbApiKey_();
    var out = null;
    if (tmdbKey) {
      try {
        var baseData = tmdbFetchJson_('/' + type + '/' + cleanId + '?language=en-US', tmdbKey);
        baseData.media_type = type;
        var mapped = mapTmdbItemToCatalog_(baseData);
        var seasons = [];
        var episodes = [];
        var totalEp = 1;
        if (type === 'tv') {
          var rawSeasons = Array.isArray(baseData.seasons) ? baseData.seasons : [];
          seasons = rawSeasons
            .filter(function (s) { return Number(s && s.season_number) > 0; })
            .map(function (s) {
              return {
                season_number: Number(s.season_number),
                name: String(s.name || ('Season ' + s.season_number)),
                episode_count: Number(s.episode_count) || 0,
                air_date: String(s.air_date || ''),
              };
            });
          if (!seasons.length && rawSeasons.length) {
            seasons = rawSeasons.map(function (s) {
              return {
                season_number: Number(s.season_number) || 1,
                name: String(s.name || 'Season 1'),
                episode_count: Number(s.episode_count) || 0,
                air_date: String(s.air_date || ''),
              };
            });
          }
          var targetSe = seasons.some(function (s) { return s.season_number === seasonNum; })
            ? seasonNum
            : (seasons[0] ? seasons[0].season_number : seasonNum);
          var seData = tmdbFetchJson_('/tv/' + cleanId + '/season/' + targetSe + '?language=en-US', tmdbKey);
          var rawEps = Array.isArray(seData && seData.episodes) ? seData.episodes : [];
          episodes = rawEps.map(function (ep, idx) {
            var epNo = Number(ep.episode_number) || (idx + 1);
            return {
              number: epNo,
              episode_number: epNo,
              season_number: targetSe,
              title: String(ep.name || ('Episode ' + epNo)).trim(),
              overview: String(ep.overview || '').trim(),
              still_url: ep.still_path ? 'https://image.tmdb.org/t/p/w300' + ep.still_path : null,
              watch_url: buildNetMirrorWatchUrl_(cleanId, 'tv', targetSe, epNo),
            };
          });
          totalEp = episodes.length || (Number(baseData.number_of_episodes) || 0);
          seasonNum = targetSe;
        } else {
          episodes = [{
            number: 1,
            episode_number: 1,
            season_number: 0,
            title: mapped ? mapped.title : 'Full Movie',
            overview: mapped ? mapped.synopsis : '',
            still_url: mapped ? mapped.backdrop_url : null,
            watch_url: buildNetMirrorWatchUrl_(cleanId, 'movie', 0, 1),
          }];
        }

        out = {
          ok: true,
          success: true,
          tmdb_id: cleanId,
          media_type: type,
          title: (mapped && mapped.title) || ('TMDB #' + cleanId),
          poster_url: (mapped && mapped.poster_url) || null,
          backdrop_url: (mapped && mapped.backdrop_url) || null,
          synopsis: (mapped && mapped.synopsis) || '',
          rating: mapped ? mapped.rating : null,
          release_year: mapped ? mapped.release_year : null,
          runtime: Number(baseData.runtime) || null,
          genres: mapped ? mapped.genres : [],
          season_number: seasonNum,
          seasons: seasons,
          episodes: episodes,
          total_episodes: totalEp,
          source_url: buildNetMirrorWatchUrl_(cleanId, type, seasonNum, 1),
          provider: 'TMDB',
          cached: false,
        };
      } catch (_tmdbDetErr) {
        out = null;
      }
    }

    if (!out) {
      var nmUrl = buildNetMirrorWatchUrl_(cleanId, type, seasonNum || 1, 1);
      var nmRes = fetchMovieTextSafe_(nmUrl);
      var cfg = nmRes.code >= 200 && nmRes.code < 400 ? parseNetMirrorPlayerConfig_(nmRes.text) : null;
      var seList = [];
      var epList = [];
      if (type === 'tv') {
        var rawSe = (cfg && Array.isArray(cfg.seasons) && cfg.seasons.length)
          ? cfg.seasons
          : [{ se: seasonNum || 1, ep: 12 }];
        seList = rawSe.map(function (s) {
          var sn = Math.max(1, Number(s && (s.se !== undefined ? s.se : s.season_number)) || 1);
          var ec = Math.max(1, Number(s && (s.ep !== undefined ? s.ep : s.episode_count)) || 1);
          return { season_number: sn, name: 'Season ' + sn, episode_count: ec, air_date: '' };
        });
        var matchedSe = seList.filter(function (s) { return s.season_number === seasonNum; })[0] || seList[0];
        seasonNum = matchedSe ? matchedSe.season_number : seasonNum;
        var count = matchedSe ? matchedSe.episode_count : 1;
        for (var e = 1; e <= count; e++) {
          epList.push({
            number: e,
            episode_number: e,
            season_number: seasonNum,
            title: 'Episode ' + e,
            overview: '',
            still_url: null,
            watch_url: buildNetMirrorWatchUrl_(cleanId, 'tv', seasonNum, e),
          });
        }
      } else {
        epList.push({
          number: 1,
          episode_number: 1,
          season_number: 0,
          title: (cfg && cfg.title) || ('Movie #' + cleanId),
          overview: '',
          still_url: null,
          watch_url: buildNetMirrorWatchUrl_(cleanId, 'movie', 0, 1),
        });
      }
      out = {
        ok: true,
        success: true,
        tmdb_id: cleanId,
        media_type: type,
        title: (cfg && cfg.title) || ((type === 'tv' ? 'TV Show' : 'Movie') + ' #' + cleanId),
        poster_url: (cfg && cfg.posterUrl) || null,
        backdrop_url: null,
        synopsis: '',
        rating: null,
        release_year: (cfg && cfg.year) || null,
        runtime: null,
        genres: [],
        season_number: seasonNum,
        seasons: seList,
        episodes: epList,
        total_episodes: epList.length,
        source_url: nmUrl,
        provider: 'NetMirror',
        cached: false,
      };
    }

    watchCachePut_(cacheKey, out, APP_CONFIG.CACHE.WATCH_TTL_SECONDS || 300);
    return out;
  } catch (err) {
    return {
      ok: false,
      success: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

function hydrateNetMirrorEmbedTemplate_(rawTpl, tmdbId, type, se, ep) {
  var tpl = String(rawTpl || '').trim();
  if (!tpl) return '';
  var hydrated = tpl
    .replace(/\{tmdb\}/gi, String(tmdbId || ''))
    .replace(/\{se\}/gi, String(Math.max(1, Number(se) || 1)))
    .replace(/\{ep\}/gi, String(Math.max(1, Number(ep) || 1)));
  return sanitizeHttps_(hydrated);
}

function identifyMovieEmbedProvider_(url, tag) {
  var lower = String(url || '').toLowerCase();
  var name = 'Mirror';
  if (lower.indexOf('vidrift') !== -1) name = 'VidRift';
  else if (lower.indexOf('vidgold') !== -1) name = 'VidGold';
  else if (lower.indexOf('moonflix') !== -1) name = 'Moonflix';
  else if (lower.indexOf('vidbolt') !== -1) name = 'VidBolt';
  else if (lower.indexOf('vidly') !== -1) name = 'VidLy';
  else if (lower.indexOf('vumeto') !== -1) name = 'Vumeto';
  else if (lower.indexOf('playapi') !== -1) name = 'PlayApi1';
  else if (lower.indexOf('netmirror') !== -1) name = 'NetMirror';
  var cleanTag = String(tag || '').replace(/[^\w\s·•-]/g, '').trim();
  return { name: name, tag: cleanTag };
}

function extractVidRiftHls_(vidriftUrl) {
  var empty = { hlsUrl: '', fallbackHlsUrl: '', subtitles: [] };
  if (!vidriftUrl) return empty;
  try {
    var baseRef = APP_CONFIG.NETMIRROR_BASE_URL || 'https://netmirror.live';
    var res = fetchMovieTextSafe_(vidriftUrl, { Referer: baseRef + '/' });
    if (res.code < 200 || res.code >= 400 || !res.text) return empty;
    var html = String(res.text);
    var hlsUrl = '';
    var fallbackHlsUrl = '';
    var subtitles = [];
    var metaMatch = html.match(/var\s+embedMeta\s*=\s*(\{[\s\S]*?\})\s*;/i);
    if (metaMatch && metaMatch[1]) {
      try {
        var metaObj = JSON.parse(metaMatch[1]);
        hlsUrl = sanitizeWatchStateUrl_(metaObj.bigbangUrl || '');
        fallbackHlsUrl = sanitizeWatchStateUrl_(metaObj.bigbangFallback || '');
        if (Array.isArray(metaObj.bigbangSubtitles)) {
          metaObj.bigbangSubtitles.forEach(function (sub) {
            if (!sub || !sub.url) return;
            var resolvedSub = sub.url.charAt(0) === '/' ? 'https://embed.vidrift.net' + sub.url : sub.url;
            var cleanSub = sanitizeWatchStateUrl_(resolvedSub);
            if (!cleanSub) return;
            subtitles.push({
              url: cleanSub,
              lang: String(sub.lang || sub.code || 'en').trim(),
              label: String(sub.label || sub.lang || 'English').trim(),
            });
          });
        }
      } catch (_jsonErr) {}
    }
    if (!hlsUrl) {
      var bbMatch = html.match(/"bigbangUrl"\s*:\s*"(https:\/\/[^"]+\.m3u8[^"]*)"/i);
      if (bbMatch && bbMatch[1]) hlsUrl = sanitizeWatchStateUrl_(bbMatch[1].replace(/\\\//g, '/'));
    }
    if (!fallbackHlsUrl) {
      var fbMatch = html.match(/"bigbangFallback"\s*:\s*"(https:\/\/[^"]+\.m3u8[^"]*)"/i);
      if (fbMatch && fbMatch[1]) fallbackHlsUrl = sanitizeWatchStateUrl_(fbMatch[1].replace(/\\\//g, '/'));
    }
    if (!hlsUrl) {
      var anyM3u8 = html.match(/https:\/\/[^"'\s<>\\]+\.m3u8(?:\?[^"'\s<>\\]*)?/i);
      if (anyM3u8 && anyM3u8[0]) hlsUrl = sanitizeWatchStateUrl_(anyM3u8[0]);
    }
    return { hlsUrl: hlsUrl, fallbackHlsUrl: fallbackHlsUrl, subtitles: subtitles };
  } catch (_err) {
    return empty;
  }
}

function movieResolveWatch(tmdbId, mediaType, season, episode) {
  try {
    var cleanId = String(tmdbId || '').replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('A valid numeric TMDB ID is required for playback.');
    var type = normalizeMovieMediaType_(mediaType);
    var se = type === 'tv' ? Math.max(1, Math.floor(Number(season) || 1)) : 0;
    var ep = Math.max(1, Math.floor(Number(episode) || 1));
    var cacheKey = 'movie:watch:v2:' + type + ':' + cleanId + ':s' + se + ':e' + ep;
    var cached = watchCacheGet_(cacheKey);
    if (cached && cached.ok && Array.isArray(cached.servers) && cached.servers.length) {
      return Object.assign({}, cached, { cached: true });
    }

    var watchUrl = buildNetMirrorWatchUrl_(cleanId, type, se, ep);
    var title = '';
    var cfg = null;
    var pageM3u8Url = '';
    try {
      var res = fetchMovieTextSafe_(watchUrl);
      if (res.code >= 200 && res.code < 400 && res.text) {
        cfg = parseNetMirrorPlayerConfig_(res.text);
        if (cfg && cfg.title) title = cfg.title;
        var m3u8Match = res.text.match(/https:\/\/[^"'\s<>]+\.m3u8(?:\?[^"'\s<>]*)?/i);
        if (m3u8Match && m3u8Match[0]) pageM3u8Url = sanitizeWatchStateUrl_(m3u8Match[0]);
      }
    } catch (_fetchErr) {}

    var mirrorServers = [];
    var seenEmbedUrls = {};
    var vidriftUrl = '';
    if (cfg && Array.isArray(cfg.embeds)) {
      cfg.embeds.forEach(function (em, idx) {
        var tpl = typeof em === 'string'
          ? em
          : (em && (type === 'tv' ? (em.t || em.url || em.src || em.embed_url || em.link) : (em.m || em.url || em.src || em.embed_url || em.link))
              ? (type === 'tv' ? (em.t || em.url || em.src || em.embed_url || em.link) : (em.m || em.url || em.src || em.embed_url || em.link))
              : '');
        var cleanEmbedUrl = hydrateNetMirrorEmbedTemplate_(tpl, cleanId, type, se, ep);
        if (!cleanEmbedUrl || cleanEmbedUrl === watchUrl || seenEmbedUrls[cleanEmbedUrl]) return;
        seenEmbedUrls[cleanEmbedUrl] = true;
        var idInfo = identifyMovieEmbedProvider_(cleanEmbedUrl, em && (em.tag || em.name || em.label));
        if (!vidriftUrl && idInfo.name === 'VidRift') vidriftUrl = cleanEmbedUrl;
        mirrorServers.push({
          providerName: idInfo.name,
          tag: idInfo.tag || ('Mirror ' + (idx + 1)),
          embedUrl: cleanEmbedUrl,
          hindi: /hindi/i.test(idInfo.tag || ''),
        });
      });
    }
    if (!vidriftUrl) {
      vidriftUrl = 'https://embed.vidrift.net/embed/' + (type === 'tv' ? 'tv/' + cleanId + '/' + se + '/' + ep : 'movie/' + cleanId) + '?brandColor=e50914';
    }

    var vidriftHls = extractVidRiftHls_(vidriftUrl);
    var primaryHls = vidriftHls.hlsUrl || pageM3u8Url;
    var backupHls = vidriftHls.fallbackHlsUrl && vidriftHls.fallbackHlsUrl !== primaryHls ? vidriftHls.fallbackHlsUrl : '';

    var servers = [];
    if (primaryHls) {
      servers.push({
        server_rank: servers.length + 1,
        server_label: 'Server ' + (servers.length + 1) + ' • Direct HLS (No pop-ups)',
        provider_server_name: vidriftHls.hlsUrl ? 'VidRift HLS' : 'NetMirror HLS',
        audio_type: 'sub',
        playback_mode: 'hls',
        stream_url: primaryHls,
        embed_url: vidriftUrl,
        referer: 'https://embed.vidrift.net/',
        origin: 'https://embed.vidrift.net',
        requires_proxy: false,
        healthy: true,
        health_note: null,
        subtitles: vidriftHls.subtitles || [],
      });
    }
    if (backupHls) {
      servers.push({
        server_rank: servers.length + 1,
        server_label: 'Server ' + (servers.length + 1) + ' • Direct HLS Backup',
        provider_server_name: 'VidRift HLS Backup',
        audio_type: 'sub',
        playback_mode: 'hls',
        stream_url: backupHls,
        embed_url: vidriftUrl,
        referer: 'https://embed.vidrift.net/',
        origin: 'https://embed.vidrift.net',
        requires_proxy: false,
        healthy: true,
        health_note: null,
        subtitles: vidriftHls.subtitles || [],
      });
    }

    // Prioritize Hindi / Multi-audio and No pop-ups embeds cleanly after Direct HLS
    mirrorServers.sort(function (a, b) {
      if (a.hindi !== b.hindi) return a.hindi ? -1 : 1;
      var aNoPop = /no pop/i.test(a.tag) ? 0 : 1;
      var bNoPop = /no pop/i.test(b.tag) ? 0 : 1;
      return aNoPop - bNoPop;
    });

    mirrorServers.forEach(function (ms) {
      var rank = servers.length + 1;
      servers.push({
        server_rank: rank,
        server_label: 'Server ' + rank + ' (' + ms.providerName + (ms.tag ? ' · ' + ms.tag : '') + ')',
        provider_server_name: ms.providerName + (ms.tag ? ' • ' + ms.tag : ''),
        audio_type: ms.hindi ? 'dub' : 'sub',
        playback_mode: 'embed',
        stream_url: null,
        embed_url: ms.embedUrl,
        referer: watchUrl,
        origin: APP_CONFIG.NETMIRROR_BASE_URL || 'https://netmirror.live',
        requires_proxy: false,
        healthy: true,
        health_note: null,
        subtitles: [],
      });
    });

    servers.push({
      server_rank: servers.length + 1,
      server_label: 'Server ' + (servers.length + 1) + ' (NetMirror Direct)',
      provider_server_name: 'NetMirror',
      audio_type: 'sub',
      playback_mode: 'embed',
      stream_url: null,
      embed_url: watchUrl,
      referer: watchUrl,
      origin: APP_CONFIG.NETMIRROR_BASE_URL || 'https://netmirror.live',
      requires_proxy: false,
      healthy: true,
      health_note: null,
      subtitles: [],
    });

    var seasons = [];
    var episodes = [];
    if (cfg && type === 'tv' && Array.isArray(cfg.seasons) && cfg.seasons.length) {
      seasons = cfg.seasons.map(function (s) {
        var sn = Math.max(1, Number(s && (s.se !== undefined ? s.se : s.season_number)) || 1);
        var ec = Math.max(1, Number(s && (s.ep !== undefined ? s.ep : s.episode_count)) || 1);
        return { season_number: sn, name: 'Season ' + sn, episode_count: ec };
      });
      var curSe = seasons.filter(function (s) { return s.season_number === se; })[0] || seasons[0];
      var epCount = curSe ? curSe.episode_count : ep;
      for (var k = 1; k <= epCount; k++) {
        episodes.push({
          number: k,
          episode_number: k,
          season_number: se,
          title: 'Episode ' + k,
          watch_url: buildNetMirrorWatchUrl_(cleanId, 'tv', se, k),
        });
      }
    }

    var resolved = {
      ok: true,
      success: true,
      tmdb_id: cleanId,
      media_type: type,
      season: se,
      episode: ep,
      title: title || ((type === 'tv' ? 'TV Show' : 'Movie') + ' #' + cleanId),
      poster_url: (cfg && cfg.posterUrl) || null,
      total_episodes: episodes.length || (type === 'movie' ? 1 : ep),
      seasons: seasons,
      episodes: episodes,
      servers: servers.slice(0, 9),
      source_page_url: watchUrl,
      audio_type: 'sub',
      available_audio_types: ['sub'],
      cached: false,
    };
    watchCachePut_(cacheKey, resolved, APP_CONFIG.CACHE.WATCH_TTL_SECONDS || 300);
    return resolved;
  } catch (err) {
    return {
      ok: false,
      success: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

// ============================================================================
// ANDROID-ONLY RELEASE ROLLOUT STATE (Canary / Stable / History / Rollback)
// Stored strictly in Script Properties — zero Sheet/Watchlist writes.
// ============================================================================

var ANDROID_RELEASE_STATE_PROP_KEY_ = 'ANDROID_RELEASE_STATE_JSON';
var ANDROID_RELEASE_MAX_HISTORY_ = 15;
var ANDROID_RELEASE_DOWNGRADE_NOTE_ =
  'Android blocks in-place installs when the target versionCode is lower than the installed versionCode (INSTALL_FAILED_VERSION_DOWNGRADE). ' +
  'To roll back devices already on a newer build without uninstalling, publish a hotfix build with a higher versionCode containing the reverted code.';

function isAllowedAndroidReleaseUrl_(rawUrl) {
  var u = String(rawUrl || '').trim();
  if (!u || !/^https:\/\//i.test(u)) return false;
  var m = u.match(/^https:\/\/([^\/:?#]+)(?:[\/:?#]|$)/i);
  if (!m) return false;
  var host = String(m[1] || '').toLowerCase();
  return (
    host === 'github.com' ||
    host === 'raw.githubusercontent.com' ||
    host === 'objects.githubusercontent.com' ||
    host === 'release-assets.githubusercontent.com' ||
    /\.githubusercontent\.com$/.test(host)
  );
}

function validateAndroidReleaseEntry_(raw) {
  var src = (raw && typeof raw === 'object') ? raw : {};
  var code = Number(src.versionCode);
  if (!isFinite(code) || Math.floor(code) !== code || code < 1) {
    throw makeError_('versionCode must be a positive integer.', 'validation_rule_error', 422);
  }
  var vName = String(src.versionName || '').trim().slice(0, 32);
  if (!vName) {
    throw makeError_('versionName is required.', 'validation_rule_error', 422);
  }
  var apkUrl = String(src.apkUrl || '').trim();
  if (!isAllowedAndroidReleaseUrl_(apkUrl)) {
    throw makeError_('apkUrl must be an https:// GitHub Releases URL.', 'validation_rule_error', 422);
  }
  var sha = String(src.sha256 || '').trim().toLowerCase();
  if (sha && !/^[0-9a-f]{64}$/.test(sha)) {
    throw makeError_('sha256 must be empty or a 64-character lowercase hex digest.', 'validation_rule_error', 422);
  }
  var changelog = String(src.changelog || '').trim().slice(0, 500);
  var bundleUrl = String(src.bundleUrl || '').trim();
  if (bundleUrl && !isAllowedAndroidReleaseUrl_(bundleUrl)) {
    throw makeError_('bundleUrl must be an https:// GitHub Releases URL.', 'validation_rule_error', 422);
  }
  var bundleSha = String(src.bundleSha256 || '').trim().toLowerCase();
  if (bundleSha && !/^[0-9a-f]{64}$/.test(bundleSha)) {
    throw makeError_('bundleSha256 must be empty or a 64-character lowercase hex digest.', 'validation_rule_error', 422);
  }
  var minNativeRaw = Number(src.minNativeVersionCode || 0);
  var minNative = isFinite(minNativeRaw) && minNativeRaw >= 1 ? Math.floor(minNativeRaw) : 0;
  return {
    versionCode: code,
    versionName: vName,
    apkUrl: apkUrl,
    sha256: sha,
    bundleUrl: bundleUrl,
    bundleSha256: bundleSha,
    minNativeVersionCode: minNative,
    changelog: changelog,
    updatedAt: new Date().toISOString(),
  };
}

function verifyAndroidApkUrlReachable_(rawUrl) {
  var u = String(rawUrl || '').trim();
  if (!isAllowedAndroidReleaseUrl_(u)) {
    return {
      ok: false,
      status: 0,
      error: 'apkUrl must be an https:// GitHub Releases URL.',
    };
  }
  if (typeof UrlFetchApp === 'undefined' || typeof UrlFetchApp.fetch !== 'function') {
    return {
      ok: false,
      status: 0,
      error: 'UrlFetchApp is unavailable to verify APK reachability.',
    };
  }
  try {
    var resp = UrlFetchApp.fetch(u, {
      method: 'get',
      followRedirects: true,
      muteHttpExceptions: true,
      headers: {
        Range: 'bytes=0-0',
        'User-Agent': 'LuciferOmniverseUpdater/1.0',
      },
    });
    var code = Number((resp && typeof resp.getResponseCode === 'function') ? resp.getResponseCode() : 0);
    if (code === 200 || code === 206) {
      return { ok: true, status: code };
    }
    return {
      ok: false,
      status: code,
      error: 'APK URL is not reachable (HTTP ' + code + '). Publish the GitHub Release containing lucifer-omniverse.apk first.',
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: 'Could not verify APK URL reachability: ' + String((err && err.message) || err),
    };
  }
}

function assertAndroidApkUrlReachable_(rawUrl) {
  var check = verifyAndroidApkUrlReachable_(rawUrl);
  if (!check.ok) {
    throw makeError_(check.error, 'validation_rule_error', 422);
  }
  return check;
}

function autoClearDeadCanary_(st, ghList, actor) {
  if (!st || !st.canary || !st.canary.apkUrl) {
    return { state: st, clearedNotice: '' };
  }
  var canaryUrl = String(st.canary.apkUrl || '').trim();
  var inGh = (Array.isArray(ghList) ? ghList : []).some(function (r) {
    return r && String(r.apkUrl || '').trim() === canaryUrl;
  });
  if (inGh) {
    return { state: st, clearedNotice: '' };
  }
  var check = verifyAndroidApkUrlReachable_(canaryUrl);
  if (check.status === 404 || check.status === 410) {
    var removedLabel = 'v' + String(st.canary.versionName || st.canary.versionCode) + ' (' + String(st.canary.versionCode || '') + ')';
    var updated = withScriptLock_(function () {
      var latest = readAndroidReleaseState_();
      if (latest.canary && String(latest.canary.apkUrl || '').trim() === canaryUrl) {
        var saved = writeAndroidReleaseState_({
          stable: latest.stable,
          canary: null,
          history: latest.history,
        });
        appendAuditLog_('autoClearDeadCanary', 'android_release', 'ok', removedLabel + ' HTTP ' + check.status, actor || null);
        return saved;
      }
      return latest;
    });
    return {
      state: updated,
      clearedNotice: 'Removed unavailable canary ' + removedLabel + ' (HTTP ' + check.status + '). Select a published GitHub Release below.',
    };
  }
  return { state: st, clearedNotice: '' };
}

function readAndroidReleaseState_() {
  var empty = { stable: null, canary: null, history: [] };
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(ANDROID_RELEASE_STATE_PROP_KEY_);
    if (!raw) return empty;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      stable: parsed.stable && typeof parsed.stable === 'object' ? parsed.stable : null,
      canary: parsed.canary && typeof parsed.canary === 'object' ? parsed.canary : null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, ANDROID_RELEASE_MAX_HISTORY_) : [],
    };
  } catch (_err) {
    return empty;
  }
}

function writeAndroidReleaseState_(stateObj) {
  var clean = {
    stable: stateObj.stable || null,
    canary: stateObj.canary || null,
    history: Array.isArray(stateObj.history) ? stateObj.history.slice(0, ANDROID_RELEASE_MAX_HISTORY_) : [],
  };
  var serialized = JSON.stringify(clean);
  while (serialized.length > 8500 && clean.history.length > 1) {
    clean.history.pop();
    serialized = JSON.stringify(clean);
  }
  if (serialized.length > 8900) {
    throw makeError_('Release state exceeds Script Properties storage limit.', 'validation_rule_error', 422);
  }
  PropertiesService.getScriptProperties().setProperty(ANDROID_RELEASE_STATE_PROP_KEY_, serialized);
  return clean;
}

function pushReleaseHistory_(history, entry, channel) {
  if (!entry || !entry.versionCode) return Array.isArray(history) ? history : [];
  var list = Array.isArray(history) ? history.slice() : [];
  var filtered = list.filter(function (item) {
    return !(item && Number(item.versionCode) === Number(entry.versionCode) && String(item.apkUrl || '') === String(entry.apkUrl || ''));
  });
  filtered.unshift({
    versionCode: Number(entry.versionCode),
    versionName: String(entry.versionName || ''),
    apkUrl: String(entry.apkUrl || ''),
    sha256: String(entry.sha256 || ''),
    changelog: String(entry.changelog || '').slice(0, 500),
    channel: String(channel || 'stable'),
    recordedAt: new Date().toISOString(),
  });
  return filtered.slice(0, ANDROID_RELEASE_MAX_HISTORY_);
}

var GITHUB_RELEASES_API_URL_ = 'https://api.github.com/repos/lucifertheking9420/lucifer_omniverse/releases?per_page=15';
var GITHUB_LATEST_VERSION_JSON_URL_ = 'https://github.com/lucifertheking9420/lucifer_omniverse/releases/latest/download/version.json';
var GITHUB_RELEASES_CACHE_KEY_ = 'omniverse_gh_releases_v1';
var GITHUB_RELEASES_CACHE_TTL_SEC_ = 300;
var GITHUB_MANIFEST_ENRICH_LIMIT_ = 6;

function extractGitHubApiError_(code, bodyText) {
  var detail = '';
  try {
    var parsed = JSON.parse(String(bodyText || '{}'));
    if (parsed && parsed.message) detail = String(parsed.message).trim();
  } catch (_e) {}
  if (!detail && bodyText) detail = String(bodyText).trim().slice(0, 140);
  if (code === 403 && /rate limit/i.test(detail)) {
    return 'GitHub API rate limit exceeded (HTTP 403).';
  }
  return 'GitHub API HTTP ' + code + (detail ? ': ' + detail : '');
}

function getGitHubRequestHeaders_(includeAccept) {
  var headers = {
    'User-Agent': 'LuciferOmniverseUpdater/1.0',
  };
  if (includeAccept) {
    headers.Accept = 'application/vnd.github+json';
    headers['X-GitHub-Api-Version'] = '2022-11-28';
  }
  try {
    var props = (typeof PropertiesService !== 'undefined' && PropertiesService.getScriptProperties)
      ? PropertiesService.getScriptProperties()
      : null;
    var tok = props ? String(props.getProperty('GITHUB_TOKEN') || '').trim() : '';
    if (tok) headers.Authorization = 'Bearer ' + tok;
  } catch (_tErr) {}
  return headers;
}

function fetchGitHubVersionJsonFallback_(forceRefresh) {
  try {
    if (typeof UrlFetchApp === 'undefined' || typeof UrlFetchApp.fetch !== 'function') return [];
    var url = GITHUB_LATEST_VERSION_JSON_URL_ + (forceRefresh ? ('?_t=' + Date.now()) : '');
    var resp = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: getGitHubRequestHeaders_(false),
    });
    if (resp.getResponseCode() !== 200) return [];
    var text = String(resp.getContentText() || '');
    if (!text || text.length > 8192) return [];
    var mJson = JSON.parse(text);
    if (!mJson || !mJson.apkUrl || !isAllowedAndroidReleaseUrl_(mJson.apkUrl)) return [];
    var vCode = Number(mJson.versionCode || 0);
    if (!isFinite(vCode) || vCode < 1) return [];
    var vName = String(mJson.versionName || vCode).replace(/^v/i, '').trim() || String(vCode);
    var bundleUrl = (mJson.bundleUrl && isAllowedAndroidReleaseUrl_(mJson.bundleUrl)) ? String(mJson.bundleUrl) : '';
    return [{
      versionCode: Math.floor(vCode),
      versionName: vName,
      tag: 'v' + vName,
      apkUrl: String(mJson.apkUrl),
      sha256: /^[0-9a-f]{64}$/i.test(String(mJson.sha256 || '').trim()) ? String(mJson.sha256).trim().toLowerCase() : '',
      bundleUrl: bundleUrl,
      bundleSha256: /^[0-9a-f]{64}$/i.test(String(mJson.bundleSha256 || '').trim()) ? String(mJson.bundleSha256).trim().toLowerCase() : '',
      minNativeVersionCode: Number(mJson.minNativeVersionCode || 0) >= 1 ? Math.floor(Number(mJson.minNativeVersionCode)) : 0,
      changelog: String(mJson.changelog || '').trim().slice(0, 500),
      publishedAt: new Date().toISOString(),
      source: 'version_json',
    }];
  } catch (_fbErr) {
    return [];
  }
}

function fetchGitHubReleasesListDetailed_(forceRefresh) {
  var cache = (typeof CacheService !== 'undefined') ? CacheService.getScriptCache() : null;
  if (cache && !forceRefresh) {
    try {
      var cached = cache.get(GITHUB_RELEASES_CACHE_KEY_);
      if (cached) {
        var parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { releases: parsed, source: 'cache', httpStatus: 200, diagnostic: '' };
        }
      }
    } catch (_cpErr) {}
  }
  if (typeof UrlFetchApp === 'undefined' || typeof UrlFetchApp.fetch !== 'function') {
    return { releases: [], source: 'none', httpStatus: 0, diagnostic: 'UrlFetchApp unavailable.' };
  }
  var apiUrl = GITHUB_RELEASES_API_URL_ + (forceRefresh ? ('&_t=' + Date.now()) : '');
  var statusCode = 0;
  var diagnostic = '';
  try {
    var resp = UrlFetchApp.fetch(apiUrl, {
      muteHttpExceptions: true,
      headers: getGitHubRequestHeaders_(true),
    });
    statusCode = Number(resp.getResponseCode() || 0);
    var bodyText = String(resp.getContentText() || '');
    if (statusCode !== 200) {
      diagnostic = extractGitHubApiError_(statusCode, bodyText);
      var fbOnErr = fetchGitHubVersionJsonFallback_(forceRefresh);
      if (fbOnErr.length > 0) {
        return { releases: fbOnErr, source: 'version_json', httpStatus: statusCode, diagnostic: diagnostic };
      }
      return { releases: [], source: 'none', httpStatus: statusCode, diagnostic: diagnostic };
    }
    var rawList = JSON.parse(bodyText || '[]');
    if (!Array.isArray(rawList)) {
      diagnostic = 'GitHub API returned an unexpected non-list response.';
      var fbBad = fetchGitHubVersionJsonFallback_(forceRefresh);
      if (fbBad.length > 0) {
        return { releases: fbBad, source: 'version_json', httpStatus: statusCode, diagnostic: diagnostic };
      }
      return { releases: [], source: 'none', httpStatus: statusCode, diagnostic: diagnostic };
    }
    var out = [];
    var enrichedCount = 0;
    for (var i = 0; i < rawList.length; i++) {
      var rel = rawList[i];
      if (!rel || rel.draft) continue;
      var assets = Array.isArray(rel.assets) ? rel.assets : [];
      var apkAsset = null;
      var fallbackApkAsset = null;
      var bundleAsset = null;
      var manifestAsset = null;
      for (var a = 0; a < assets.length; a++) {
        var as = assets[a];
        var nm = String((as && as.name) || '').toLowerCase();
        if (!apkAsset && nm === 'lucifer-omniverse.apk' && isAllowedAndroidReleaseUrl_(as.browser_download_url)) {
          apkAsset = as;
        } else if (!fallbackApkAsset && nm.slice(-4) === '.apk' && isAllowedAndroidReleaseUrl_(as.browser_download_url)) {
          fallbackApkAsset = as;
        } else if (!bundleAsset && nm === 'web-bundle.zip' && isAllowedAndroidReleaseUrl_(as.browser_download_url)) {
          bundleAsset = as;
        } else if (!manifestAsset && nm === 'version.json' && isAllowedAndroidReleaseUrl_(as.browser_download_url)) {
          manifestAsset = as;
        }
      }
      if (!apkAsset) apkAsset = fallbackApkAsset;
      if (!apkAsset) continue;
      var tag = String(rel.tag_name || '').trim();
      var vName = tag.replace(/^v/i, '') || '1.0.0';
      var vCode = 0;
      var sha256 = '';
      var bundleSha256 = '';
      var minNativeVersionCode = 0;
      var changelog = String(rel.body || '').trim().slice(0, 500);
      var codeMatchEarly = String(rel.body || '').match(/versionCode\s*[:=]\s*(\d+)/i);
      if (codeMatchEarly) vCode = Number(codeMatchEarly[1]);
      var shouldFetchManifest = Boolean(manifestAsset && (enrichedCount < GITHUB_MANIFEST_ENRICH_LIMIT_ || !vCode));
      if (shouldFetchManifest) {
        enrichedCount++;
        try {
          var mUrl = manifestAsset.browser_download_url + (forceRefresh ? ('?_t=' + Date.now()) : '');
          var mResp = UrlFetchApp.fetch(mUrl, {
            muteHttpExceptions: true,
            headers: getGitHubRequestHeaders_(false),
          });
          if (mResp.getResponseCode() === 200) {
            var mText = String(mResp.getContentText() || '');
            if (mText.length <= 8192) {
              var mJson = JSON.parse(mText);
              if (mJson && Number(mJson.versionCode) >= 1) vCode = Math.floor(Number(mJson.versionCode));
              if (mJson && mJson.versionName) vName = String(mJson.versionName).replace(/^v/i, '').slice(0, 32);
              if (mJson && /^[0-9a-f]{64}$/i.test(String(mJson.sha256 || '').trim())) {
                sha256 = String(mJson.sha256).trim().toLowerCase();
              }
              if (mJson && /^[0-9a-f]{64}$/i.test(String(mJson.bundleSha256 || '').trim())) {
                bundleSha256 = String(mJson.bundleSha256).trim().toLowerCase();
              }
              if (mJson && Number(mJson.minNativeVersionCode) >= 1) {
                minNativeVersionCode = Math.floor(Number(mJson.minNativeVersionCode));
              }
              if (mJson && mJson.changelog) changelog = String(mJson.changelog).trim().slice(0, 500);
            }
          }
        } catch (_mErr) {}
      }
      if (!vCode) {
        vCode = Math.max(1, rawList.length - i);
      }
      if (!sha256) {
        var shaMatch = String(rel.body || '').match(/\b([0-9a-f]{64})\b/i);
        if (shaMatch) sha256 = shaMatch[1].toLowerCase();
      }
      out.push({
        versionCode: vCode,
        versionName: vName,
        tag: tag,
        apkUrl: String(apkAsset.browser_download_url),
        sha256: sha256,
        bundleUrl: bundleAsset ? String(bundleAsset.browser_download_url) : '',
        bundleSha256: bundleSha256,
        minNativeVersionCode: minNativeVersionCode,
        changelog: changelog,
        publishedAt: String(rel.published_at || rel.created_at || ''),
        source: 'github',
      });
    }
    if (out.length === 0) {
      var fbEmpty = fetchGitHubVersionJsonFallback_(forceRefresh);
      if (fbEmpty.length > 0) {
        return { releases: fbEmpty, source: 'version_json', httpStatus: 200, diagnostic: 'GitHub API returned 0 matching APK releases; loaded live version.json.' };
      }
      return { releases: [], source: 'none', httpStatus: 200, diagnostic: 'GitHub API returned 0 published APK releases.' };
    }
    if (cache) {
      try { cache.put(GITHUB_RELEASES_CACHE_KEY_, JSON.stringify(out), GITHUB_RELEASES_CACHE_TTL_SEC_); } catch (_cErr) {}
    }
    return { releases: out, source: 'github', httpStatus: 200, diagnostic: '' };
  } catch (err) {
    diagnostic = 'GitHub Releases fetch error: ' + String((err && err.message) || err);
    var fbCatch = fetchGitHubVersionJsonFallback_(forceRefresh);
    if (fbCatch.length > 0) {
      return { releases: fbCatch, source: 'version_json', httpStatus: statusCode, diagnostic: diagnostic };
    }
    return { releases: [], source: 'none', httpStatus: statusCode, diagnostic: diagnostic };
  }
}

function fetchGitHubReleasesList_(forceRefresh) {
  return fetchGitHubReleasesListDetailed_(forceRefresh).releases;
}

function mergeAndroidReleases_(ghList, historyList) {
  var byKey = {};
  var merged = [];
  var add = function (item) {
    if (!item || !item.versionCode || !item.apkUrl) return;
    var key = String(item.versionCode) + '|' + String(item.apkUrl);
    if (byKey[key]) {
      if (!byKey[key].sha256 && item.sha256) byKey[key].sha256 = item.sha256;
      if (!byKey[key].publishedAt && (item.publishedAt || item.recordedAt)) byKey[key].publishedAt = item.publishedAt || item.recordedAt;
      return;
    }
    var clean = {
      versionCode: Number(item.versionCode),
      versionName: String(item.versionName || '').replace(/^v/i, '') || String(item.versionCode),
      tag: String(item.tag || ('v' + String(item.versionName || '').replace(/^v/i, ''))),
      apkUrl: String(item.apkUrl),
      sha256: String(item.sha256 || '').toLowerCase(),
      changelog: String(item.changelog || '').slice(0, 500),
      publishedAt: String(item.publishedAt || item.recordedAt || ''),
      channel: String(item.channel || ''),
      source: String(item.source || 'history'),
    };
    byKey[key] = clean;
    merged.push(clean);
  };
  (Array.isArray(ghList) ? ghList : []).forEach(add);
  (Array.isArray(historyList) ? historyList : []).forEach(add);
  merged.sort(function (a, b) {
    if (b.versionCode !== a.versionCode) return b.versionCode - a.versionCode;
    return String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
  });
  return merged;
}

function sortAndroidReleases_(list) {
  var out = Array.isArray(list) ? list.slice() : [];
  out.sort(function (a, b) {
    if (Number(b.versionCode || 0) !== Number(a.versionCode || 0)) {
      return Number(b.versionCode || 0) - Number(a.versionCode || 0);
    }
    return String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
  });
  return out;
}

function syncGitHubReleases() {
  var admin = requireAdmin_('syncGitHubReleases');
  var st = readAndroidReleaseState_();
  var detail = fetchGitHubReleasesListDetailed_(true);
  var gh = sortAndroidReleases_(detail.releases);
  var cleanup = autoClearDeadCanary_(st, gh, admin);
  st = cleanup.state;
  appendAuditLog_(
    'syncGitHubReleases',
    'android_release',
    detail.source === 'none' && detail.diagnostic ? 'warn' : 'ok',
    'github=' + gh.length + ' source=' + detail.source + (detail.diagnostic ? (' diag=' + detail.diagnostic.slice(0, 120)) : ''),
    admin
  );
  var msg = cleanup.clearedNotice || (
    detail.source === 'github'
      ? ('Synced ' + gh.length + ' published GitHub release(s).')
      : detail.source === 'version_json'
        ? ('Loaded live release from version.json fallback' + (detail.diagnostic ? (' (' + detail.diagnostic + ')') : '') + '.')
        : (detail.diagnostic || ('Synced ' + gh.length + ' published GitHub release(s).'))
  );
  return {
    ok: true,
    success: true,
    isAdmin: true,
    channel: 'admin',
    source: detail.source,
    httpStatus: detail.httpStatus,
    diagnostic: detail.diagnostic,
    message: msg,
    canaryClearedNotice: cleanup.clearedNotice,
    stable: st.stable,
    canary: st.canary,
    history: st.history,
    releases: gh,
    downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
  };
}

function clearCanaryRelease() {
  var admin = requireAdmin_('clearCanaryRelease');
  if (typeof invalidateAdminBundleCache_ === 'function') invalidateAdminBundleCache_();
  return withScriptLock_(function () {
    var st = readAndroidReleaseState_();
    var hadCanary = st.canary ? ('v' + String(st.canary.versionName || st.canary.versionCode) + ' (' + String(st.canary.versionCode || '') + ')') : 'none';
    var saved = writeAndroidReleaseState_({
      stable: st.stable,
      canary: null,
      history: st.history,
    });
    var gh = sortAndroidReleases_(fetchGitHubReleasesList_(false));
    appendAuditLog_('clearCanaryRelease', 'android_release', 'ok', hadCanary, admin);
    return {
      ok: true,
      success: true,
      isAdmin: true,
      channel: 'admin',
      message: hadCanary === 'none' ? 'No canary release was staged.' : ('Cleared canary ' + hadCanary + '.'),
      stable: saved.stable,
      canary: saved.canary,
      history: saved.history,
      releases: gh,
      downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
    };
  });
}

function getAndroidReleaseState() {
  var user = requireUser_('getAndroidReleaseState');
  var st = readAndroidReleaseState_();
  var isAdm = isAdminEmail_(user.gmail);
  if (!isAdm) {
    return {
      ok: true,
      success: true,
      isAdmin: false,
      channel: 'stable',
      stable: st.stable,
    };
  }
  var detail = fetchGitHubReleasesListDetailed_(false);
  var gh = sortAndroidReleases_(detail.releases);
  var cleanup = autoClearDeadCanary_(st, gh, user);
  st = cleanup.state;
  return {
    ok: true,
    success: true,
    isAdmin: true,
    channel: 'admin',
    releasesSource: detail.source,
    releasesDiagnostic: detail.diagnostic,
    canaryClearedNotice: cleanup.clearedNotice,
    stable: st.stable,
    canary: st.canary,
    history: st.history,
    releases: gh,
    downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
  };
}

function publishCanaryRelease(entry) {
  var admin = requireAdmin_('publishCanaryRelease');
  if (typeof invalidateAdminBundleCache_ === 'function') invalidateAdminBundleCache_();
  var clean = validateAndroidReleaseEntry_(entry);
  assertAndroidApkUrlReachable_(clean.apkUrl);
  return withScriptLock_(function () {
    var st = readAndroidReleaseState_();
    var nextHistory = pushReleaseHistory_(st.history, clean, 'canary');
    var saved = writeAndroidReleaseState_({
      stable: st.stable,
      canary: clean,
      history: nextHistory,
    });
    var gh = sortAndroidReleases_(fetchGitHubReleasesList_(false));
    appendAuditLog_('publishCanaryRelease', 'android_release', 'ok', 'v' + clean.versionName + ' (' + clean.versionCode + ')', admin);
    return {
      ok: true,
      success: true,
      message: 'Published canary v' + clean.versionName + ' (' + clean.versionCode + ') for admin testing.',
      stable: saved.stable,
      canary: saved.canary,
      history: saved.history,
      releases: gh,
      downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
    };
  });
}

function promoteCanaryToStable() {
  var admin = requireAdmin_('promoteCanaryToStable');
  if (typeof invalidateAdminBundleCache_ === 'function') invalidateAdminBundleCache_();
  var snapshot = readAndroidReleaseState_();
  if (!snapshot.canary || !snapshot.canary.versionCode) {
    throw makeError_('No canary build is currently staged to promote.', 'validation_rule_error', 422);
  }
  assertAndroidApkUrlReachable_(snapshot.canary.apkUrl);
  return withScriptLock_(function () {
    var st = readAndroidReleaseState_();
    if (!st.canary || !st.canary.versionCode) {
      throw makeError_('No canary build is currently staged to promote.', 'validation_rule_error', 422);
    }
    var promoted = Object.assign({}, st.canary, { updatedAt: new Date().toISOString() });
    var nextHistory = st.history;
    if (st.stable) {
      nextHistory = pushReleaseHistory_(nextHistory, st.stable, 'stable');
    }
    nextHistory = pushReleaseHistory_(nextHistory, promoted, 'stable');
    var saved = writeAndroidReleaseState_({
      stable: promoted,
      canary: null,
      history: nextHistory,
    });
    var gh = sortAndroidReleases_(fetchGitHubReleasesList_(false));
    appendAuditLog_('promoteCanaryToStable', 'android_release', 'ok', 'v' + promoted.versionName + ' (' + promoted.versionCode + ')', admin);
    return {
      ok: true,
      success: true,
      message: 'Promoted v' + promoted.versionName + ' (' + promoted.versionCode + ') to stable for all Android users.',
      stable: saved.stable,
      canary: saved.canary,
      history: saved.history,
      releases: gh,
      downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
    };
  });
}

function setStableVersion(entryOrVersionCode) {
  var admin = requireAdmin_('setStableVersion');
  if (typeof invalidateAdminBundleCache_ === 'function') invalidateAdminBundleCache_();
  var preState = readAndroidReleaseState_();
  var target = null;
  if (entryOrVersionCode && typeof entryOrVersionCode === 'object' && entryOrVersionCode.apkUrl) {
    target = validateAndroidReleaseEntry_(entryOrVersionCode);
  } else {
    var codeNum = (entryOrVersionCode && typeof entryOrVersionCode === 'object')
      ? Number(entryOrVersionCode.versionCode)
      : Number(entryOrVersionCode);
    if (!isFinite(codeNum) || codeNum < 1) {
      throw makeError_('Provide a valid versionCode from history or a full release object.', 'validation_rule_error', 422);
    }
    var match = (preState.history || []).filter(function (item) {
      return item && Number(item.versionCode) === codeNum;
    })[0];
    if (!match) {
      throw makeError_('Version code ' + codeNum + ' was not found in release history.', 'not_found', 404);
    }
    target = validateAndroidReleaseEntry_(match);
  }
  assertAndroidApkUrlReachable_(target.apkUrl);
  return withScriptLock_(function () {
    var st = readAndroidReleaseState_();
    var prevStableCode = st.stable ? Number(st.stable.versionCode || 0) : 0;
    var isDowngrade = prevStableCode > 0 && target.versionCode < prevStableCode;
    var nextHistory = st.history;
    if (st.stable) {
      nextHistory = pushReleaseHistory_(nextHistory, st.stable, 'stable');
    }
    nextHistory = pushReleaseHistory_(nextHistory, target, 'stable');
    var saved = writeAndroidReleaseState_({
      stable: target,
      canary: null,
      history: nextHistory,
    });
    var gh = sortAndroidReleases_(fetchGitHubReleasesList_(false));
    appendAuditLog_(
      isDowngrade ? 'rollbackStableVersion' : 'setStableVersion',
      'android_release',
      'ok',
      'v' + target.versionName + ' (' + target.versionCode + ')' + (isDowngrade ? ' downgradeFrom=' + prevStableCode : ''),
      admin
    );
    return {
      ok: true,
      success: true,
      isDowngrade: isDowngrade,
      downgradeWarning: isDowngrade ? ANDROID_RELEASE_DOWNGRADE_NOTE_ : '',
      message: (isDowngrade ? 'Rolled back' : 'Set') + ' stable channel to v' + target.versionName + ' (' + target.versionCode + ').',
      stable: saved.stable,
      canary: saved.canary,
      history: saved.history,
      releases: gh,
      downgradeNote: ANDROID_RELEASE_DOWNGRADE_NOTE_,
    };
  });
}

function rollbackStableVersion(versionCode) {
  return setStableVersion(versionCode);
}

// ============================================================================
// DISCOVER TOP 10 SNAPSHOT (AniList GraphQL Batched + Kitsu Backup, 6h Cache)
// ============================================================================

var DISCOVER_TOP10_CACHE_KEY_ = 'omniverse_discover_top10_v2';
var DISCOVER_GENRE_CACHE_PREFIX_ = 'omniverse_discover_genre_v1_';
var DISCOVER_TOP10_TTL_SEC_ = 21600; // 6 hours in CacheService
var DISCOVER_GENRES_ = [
  'Action',
  'Fantasy',
  'Sci-Fi',
  'Thriller',
  'Mystery',
  'Romance',
  'Slice of Life',
  'Supernatural',
  'Comedy',
  'Psychological',
];

function getCurrentAnimeSeason_(dateObj) {
  var m = (dateObj || new Date()).getUTCMonth(); // 0..11
  if (m <= 2) return 'WINTER';
  if (m <= 5) return 'SPRING';
  if (m <= 8) return 'SUMMER';
  return 'FALL';
}

function mapAniListTop10Node_(m, idx) {
  if (!m) return null;
  var title = (m.title && (m.title.english || m.title.romaji)) || '';
  if (!title) return null;
  var desc = String(m.description || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 380);
  return {
    rank: idx + 1,
    id: Number(m.id || 0),
    title: String(title),
    name: String(title),
    synopsis: desc,
    genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : [],
    score: m.averageScore ? Number((Number(m.averageScore) / 10).toFixed(1)) : null,
    rating: m.averageScore ? Number((Number(m.averageScore) / 10).toFixed(1)) : null,
    popularity: Number(m.popularity || 0),
    episodes: m.episodes ? Number(m.episodes) : null,
    year: m.seasonYear ? Number(m.seasonYear) : null,
    status: String(m.status || ''),
    posterUrl: (m.coverImage && (m.coverImage.large || m.coverImage.medium)) || '',
    coverUrl: (m.coverImage && (m.coverImage.large || m.coverImage.medium)) || '',
    source: 'AniList',
  };
}

function fetchDiscoverTop10AniList_() {
  var now = new Date();
  var year = now.getUTCFullYear();
  var season = getCurrentAnimeSeason_(now);
  var query =
    'query ($year: Int, $season: MediaSeason) {' +
    ' trending: Page(perPage: 10) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ...F } }' +
    ' seasonTop: Page(perPage: 10) { media(type: ANIME, season: $season, seasonYear: $year, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false, popularity_greater: 1000) { ...F } }' +
    ' yearTop: Page(perPage: 10) { media(type: ANIME, seasonYear: $year, sort: SCORE_DESC, isAdult: false, popularity_greater: 5000) { ...F } }' +
    ' underrated: Page(perPage: 10) { media(type: ANIME, averageScore_greater: 78, popularity_lesser: 85000, popularity_greater: 3000, sort: SCORE_DESC, isAdult: false) { ...F } }' +
    ' hyped: Page(perPage: 20) { media(type: ANIME, popularity_greater: 150000, averageScore_lesser: 76, sort: POPULARITY_DESC, isAdult: false) { ...F } }' +
    '}' +
    'fragment F on Media { id title { english romaji } description(asHtml: false) genres averageScore popularity episodes seasonYear status coverImage { large medium } }';

  var resp = UrlFetchApp.fetch('https://graphql.anilist.co', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ query: query, variables: { year: year, season: season } }),
    muteHttpExceptions: true,
    headers: { Accept: 'application/json', 'User-Agent': 'LuciferOmniverse/1.1.2' },
  });
  if (resp.getResponseCode() !== 200) throw new Error('AniList HTTP ' + resp.getResponseCode());
  var json = JSON.parse(resp.getContentText() || '{}');
  var d = json.data || {};
  var mapPage = function (p) {
    return (p && Array.isArray(p.media) ? p.media : []).slice(0, 10).map(mapAniListTop10Node_).filter(Boolean);
  };
  var underratedList = mapPage(d.underrated).map(function (it, idx) {
    return Object.assign({}, it, { rank: idx + 1, badge: 'Hidden Gem' });
  });
  var rawHyped = (d.hyped && Array.isArray(d.hyped.media) ? d.hyped.media : [])
    .map(mapAniListTop10Node_)
    .filter(Boolean);
  rawHyped.sort(function (a, b) {
    var sa = (a.score === null || a.score === undefined) ? 10 : Number(a.score);
    var sb = (b.score === null || b.score === undefined) ? 10 : Number(b.score);
    if (sa !== sb) return sa - sb; // Biggest hype-vs-rating gap first
    return Number(b.popularity || 0) - Number(a.popularity || 0);
  });
  var overratedList = rawHyped.slice(0, 10).map(function (it, idx) {
    var badge = it.score !== null ? ('Mega Hype • ★ ' + it.score) : 'Mega Hype';
    return Object.assign({}, it, { rank: idx + 1, badge: badge });
  });
  return {
    ok: true,
    success: true,
    source: 'AniList',
    year: year,
    season: season,
    updatedAt: now.toISOString(),
    genres: DISCOVER_GENRES_,
    weeklyTrending: mapPage(d.trending),
    monthSeasonTop: mapPage(d.seasonTop),
    yearTopRated: mapPage(d.yearTop),
    underratedGems: underratedList,
    overratedHyped: overratedList,
    cached: false,
  };
}

function fetchDiscoverTop10Kitsu_() {
  var mapItem = function (item, idx) {
    var attr = (item && item.attributes) || {};
    var title = attr.canonicalTitle || (attr.titles && (attr.titles.en || attr.titles.en_jp)) || '';
    if (!title) return null;
    var score = attr.averageRating ? Number((Number(attr.averageRating) / 10).toFixed(1)) : null;
    var yearStr = String(attr.startDate || '').slice(0, 4);
    var poster = (attr.posterImage && (attr.posterImage.large || attr.posterImage.medium || attr.posterImage.small)) || '';
    return {
      rank: idx + 1,
      id: Number((item && item.id) || 0),
      title: String(title),
      name: String(title),
      synopsis: String(attr.synopsis || '').slice(0, 380),
      genres: [],
      score: score,
      rating: score,
      popularity: Number(attr.userCount || 0),
      episodes: attr.episodeCount ? Number(attr.episodeCount) : null,
      year: yearStr ? Number(yearStr) : null,
      status: String(attr.status || ''),
      posterUrl: poster,
      coverUrl: poster,
      source: 'Kitsu',
    };
  };
  var rTrend = UrlFetchApp.fetch('https://kitsu.io/api/edge/trending/anime?limit=10', { muteHttpExceptions: true });
  var rPop = UrlFetchApp.fetch('https://kitsu.io/api/edge/anime?sort=-averageRating&page[limit]=10&filter[status]=current', { muteHttpExceptions: true });
  var rYear = UrlFetchApp.fetch('https://kitsu.io/api/edge/anime?sort=-averageRating&page[limit]=10&filter[seasonYear]=' + new Date().getUTCFullYear(), { muteHttpExceptions: true });
  var parseData = function (r) {
    if (!r || r.getResponseCode() !== 200) return [];
    var j = JSON.parse(r.getContentText() || '{}');
    return (Array.isArray(j.data) ? j.data : []).slice(0, 10).map(mapItem).filter(Boolean);
  };
  var trend = parseData(rTrend);
  var month = parseData(rPop);
  var yearList = parseData(rYear);
  var underrated = (yearList.length ? yearList : month).map(function (it, idx) {
    return Object.assign({}, it, { rank: idx + 1, badge: 'Hidden Gem' });
  });
  var overrated = trend.slice().sort(function (a, b) {
    return Number(a.score || 10) - Number(b.score || 10);
  }).slice(0, 10).map(function (it, idx) {
    return Object.assign({}, it, { rank: idx + 1, badge: it.score !== null ? ('Mega Hype • ★ ' + it.score) : 'Mega Hype' });
  });
  return {
    ok: true,
    success: true,
    source: 'Kitsu',
    year: new Date().getUTCFullYear(),
    season: getCurrentAnimeSeason_(new Date()),
    updatedAt: new Date().toISOString(),
    genres: DISCOVER_GENRES_,
    weeklyTrending: trend,
    monthSeasonTop: month.length ? month : trend,
    yearTopRated: yearList.length ? yearList : month,
    underratedGems: underrated,
    overratedHyped: overrated,
    cached: false,
  };
}

function discoverGetSnapshot(forceRefresh) {
  var cache = (typeof CacheService !== 'undefined') ? CacheService.getScriptCache() : null;
  if (cache && !forceRefresh) {
    try {
      var raw = cache.get(DISCOVER_TOP10_CACHE_KEY_);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.weeklyTrending) && parsed.weeklyTrending.length) {
          return Object.assign({}, parsed, { cached: true });
        }
      }
    } catch (_cErr) {}
  }
  var snap = null;
  try {
    snap = fetchDiscoverTop10AniList_();
  } catch (_aErr) {
    snap = fetchDiscoverTop10Kitsu_();
  }
  if (cache && snap) {
    try { cache.put(DISCOVER_TOP10_CACHE_KEY_, JSON.stringify(snap), DISCOVER_TOP10_TTL_SEC_); } catch (_pErr) {}
  }
  return snap;
}

function discoverGetGenre(rawGenre) {
  var wanted = String(rawGenre || '').trim();
  var matched = '';
  for (var i = 0; i < DISCOVER_GENRES_.length; i++) {
    if (DISCOVER_GENRES_[i].toLowerCase() === wanted.toLowerCase()) {
      matched = DISCOVER_GENRES_[i];
      break;
    }
  }
  if (!matched) {
    throw makeError_('Unsupported genre. Choose one of: ' + DISCOVER_GENRES_.join(', '), 'validation_rule_error', 422);
  }
  var cacheKey = DISCOVER_GENRE_CACHE_PREFIX_ + matched.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  var cache = (typeof CacheService !== 'undefined') ? CacheService.getScriptCache() : null;
  if (cache) {
    try {
      var cachedRaw = cache.get(cacheKey);
      if (cachedRaw) {
        var cachedObj = JSON.parse(cachedRaw);
        if (cachedObj && Array.isArray(cachedObj.items) && cachedObj.items.length) {
          return Object.assign({}, cachedObj, { cached: true });
        }
      }
    } catch (_gErr) {}
  }
  var items = [];
  var source = 'AniList';
  try {
    var query =
      'query ($genre: String) {' +
      ' Page(perPage: 15) { media(type: ANIME, genre: $genre, sort: SCORE_DESC, popularity_greater: 2000, isAdult: false) {' +
      ' id title { english romaji } description(asHtml: false) genres averageScore popularity episodes seasonYear status coverImage { large medium }' +
      ' } }' +
      '}';
    var resp = UrlFetchApp.fetch('https://graphql.anilist.co', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ query: query, variables: { genre: matched } }),
      muteHttpExceptions: true,
      headers: { Accept: 'application/json', 'User-Agent': 'LuciferOmniverse/1.1.2' },
    });
    if (resp.getResponseCode() !== 200) throw new Error('AniList HTTP ' + resp.getResponseCode());
    var json = JSON.parse(resp.getContentText() || '{}');
    var list = (json.data && json.data.Page && Array.isArray(json.data.Page.media)) ? json.data.Page.media : [];
    items = list.slice(0, 15).map(mapAniListTop10Node_).filter(Boolean);
  } catch (_aErr) {
    source = 'Kitsu';
    var kUrl = 'https://kitsu.io/api/edge/anime?sort=-averageRating&page[limit]=15&filter[categories]=' + encodeURIComponent(matched.toLowerCase());
    var kr = UrlFetchApp.fetch(kUrl, { muteHttpExceptions: true });
    if (kr && kr.getResponseCode() === 200) {
      var kj = JSON.parse(kr.getContentText() || '{}');
      items = (Array.isArray(kj.data) ? kj.data : []).slice(0, 15).map(function (item, idx) {
        var attr = (item && item.attributes) || {};
        var title = attr.canonicalTitle || (attr.titles && (attr.titles.en || attr.titles.en_jp)) || '';
        if (!title) return null;
        var score = attr.averageRating ? Number((Number(attr.averageRating) / 10).toFixed(1)) : null;
        var yearStr = String(attr.startDate || '').slice(0, 4);
        var poster = (attr.posterImage && (attr.posterImage.large || attr.posterImage.medium || attr.posterImage.small)) || '';
        return {
          rank: idx + 1,
          id: Number((item && item.id) || 0),
          title: String(title),
          name: String(title),
          synopsis: String(attr.synopsis || '').slice(0, 380),
          genres: [matched],
          score: score,
          rating: score,
          popularity: Number(attr.userCount || 0),
          episodes: attr.episodeCount ? Number(attr.episodeCount) : null,
          year: yearStr ? Number(yearStr) : null,
          status: String(attr.status || ''),
          posterUrl: poster,
          coverUrl: poster,
          source: 'Kitsu',
        };
      }).filter(Boolean);
    }
  }
  var out = {
    ok: true,
    success: true,
    genre: matched,
    source: source,
    updatedAt: new Date().toISOString(),
    items: items,
    cached: false,
  };
  if (cache && items.length) {
    try { cache.put(cacheKey, JSON.stringify(out), DISCOVER_TOP10_TTL_SEC_); } catch (_cpErr) {}
  }
  return out;
}

/* ============================================================================
 * 3-STAGE OTT AI/ML TASTE & RECOMMENDATION ENGINE (ISOLATED UserTasteCache)
 * Never touches Anime Watchlist (Rows 9-77, B/F/G, A5:J5) or Movies Watchlist.
 * ============================================================================ */
var TASTE_CACHE_TAB_ = 'UserTasteCache';
var TASTE_CACHE_HEADERS_ = ['email', 'tasteProfileJson', 'dailyFeedJson', 'updatedAt'];
var TASTE_SIGNALS_PROP_PREFIX_ = 'OMNIVERSE_TASTE_SIGNALS_V1_';
var TASTE_META_PROP_KEY_ = 'OMNIVERSE_TASTE_META_V1';
var TASTE_FEED_CACHE_PREFIX_ = 'OMNIVERSE_TASTE_FEED_V1_';
var TASTE_FEED_CACHE_TTL_SEC_ = 21600;
var TASTE_TRIGGER_HANDLER_ = 'runDailyMidnightTasteRefresh';
var TASTE_ANILIST_PACE_MS_ = 750;
var TASTE_MAX_RUNTIME_MS_ = 270000;
var TASTE_UNIVERSE_RELATIONS_ = {
  SEQUEL: true,
  PREQUEL: true,
  SIDE_STORY: true,
  SPIN_OFF: true,
  ALTERNATIVE: true,
  MOVIE: true,
};

function tasteNormalizeTitle_(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(season|cour|part|chapter|arc)\s*\d+\b/g, ' ')
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tasteFranchiseBase_(raw) {
  var n = tasteNormalizeTitle_(raw);
  if (!n) return '';
  return n
    .replace(/\b(z|kai|gt|super|daima|shippuden|brotherhood|final|movie|ova|special|uncensored|remastered|ii|iii|iv)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || n;
}

function tasteCurrentEmail_() {
  if (typeof AUTH_CONTEXT_ !== 'undefined' && AUTH_CONTEXT_ && AUTH_CONTEXT_.gmail) {
    return normalizeEmail_(AUTH_CONTEXT_.gmail);
  }
  return 'admin';
}

function tasteSignalsPropKey_(email) {
  var safe = normalizeEmail_(email || tasteCurrentEmail_()).replace(/[^a-z0-9]+/g, '_').slice(0, 60);
  return TASTE_SIGNALS_PROP_PREFIX_ + (safe || 'admin');
}

function tasteFeedCacheKey_(email) {
  var safe = normalizeEmail_(email || tasteCurrentEmail_()).replace(/[^a-z0-9]+/g, '_').slice(0, 60);
  return TASTE_FEED_CACHE_PREFIX_ + (safe || 'admin');
}

function readUserTasteSignals_(email) {
  var empty = { lastClickedAnime: [], lastSearchedTitles: [], watchHistory: [], updatedAt: '' };
  try {
    if (typeof PropertiesService === 'undefined') return empty;
    var raw = PropertiesService.getScriptProperties().getProperty(tasteSignalsPropKey_(email));
    if (!raw) return empty;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      lastClickedAnime: Array.isArray(parsed.lastClickedAnime) ? parsed.lastClickedAnime.slice(0, 20) : [],
      lastSearchedTitles: Array.isArray(parsed.lastSearchedTitles) ? parsed.lastSearchedTitles.slice(0, 20) : [],
      watchHistory: Array.isArray(parsed.watchHistory) ? parsed.watchHistory.slice(0, 20) : [],
      updatedAt: String(parsed.updatedAt || ''),
    };
  } catch (_err) {
    return empty;
  }
}

function recordTasteSignals(signals) {
  var email = tasteCurrentEmail_();
  var src = (signals && typeof signals === 'object') ? signals : {};
  var prev = readUserTasteSignals_(email);
  var dedupeStrList = function (nextArr, prevArr, maxN) {
    var out = [];
    var seen = {};
    var pushOne = function (v) {
      var s = '';
      if (typeof v === 'string') s = v.trim();
      else if (v && typeof v === 'object') s = String(v.title || v.name || '').trim();
      if (!s) return;
      s = s.slice(0, 120);
      var k = tasteNormalizeTitle_(s);
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push(s);
    };
    (Array.isArray(nextArr) ? nextArr : []).forEach(pushOne);
    (Array.isArray(prevArr) ? prevArr : []).forEach(pushOne);
    return out.slice(0, maxN || 20);
  };
  var merged = {
    lastClickedAnime: dedupeStrList(src.lastClickedAnime, prev.lastClickedAnime, 20),
    lastSearchedTitles: dedupeStrList(src.lastSearchedTitles, prev.lastSearchedTitles, 20),
    watchHistory: dedupeStrList(src.watchHistory, prev.watchHistory, 20),
    updatedAt: new Date().toISOString(),
  };
  try {
    if (typeof PropertiesService !== 'undefined') {
      PropertiesService.getScriptProperties().setProperty(tasteSignalsPropKey_(email), JSON.stringify(merged));
    }
  } catch (_pErr) {}
  return { ok: true, success: true, signals: merged };
}

function getOrCreateUserTasteCacheSheet_(ss, createIfMissing) {
  if (!ss) return null;
  var sh = ss.getSheetByName(TASTE_CACHE_TAB_);
  if (!sh && createIfMissing !== false) {
    sh = ss.insertSheet(TASTE_CACHE_TAB_);
    sh.getRange(1, 1, 1, TASTE_CACHE_HEADERS_.length).setValues([TASTE_CACHE_HEADERS_]);
    try { sh.getRange(1, 1, 1, TASTE_CACHE_HEADERS_.length).setFontWeight('bold'); } catch (_fErr) {}
    try { if (typeof sh.setFrozenRows === 'function') sh.setFrozenRows(1); } catch (_zErr) {}
  }
  return sh;
}

function readUserTasteCacheRow_(ss, email) {
  var sh = getOrCreateUserTasteCacheSheet_(ss, false);
  if (!sh) return null;
  var lastRow = typeof sh.getLastRow === 'function' ? sh.getLastRow() : 1;
  if (lastRow < 2) return null;
  var target = normalizeEmail_(email);
  var vals = sh.getRange(2, 1, lastRow - 1, TASTE_CACHE_HEADERS_.length).getDisplayValues();
  for (var i = 0; i < vals.length; i++) {
    if (normalizeEmail_(vals[i][0]) === target) {
      var prof = null;
      var feed = null;
      try { prof = vals[i][1] ? JSON.parse(vals[i][1]) : null; } catch (_p) {}
      try { feed = vals[i][2] ? JSON.parse(vals[i][2]) : null; } catch (_f) {}
      return {
        rowNumber: 2 + i,
        email: target,
        tasteProfile: prof,
        dailyFeed: feed,
        updatedAt: String(vals[i][3] || ''),
      };
    }
  }
  return null;
}

function upsertUserTasteCacheRow_(ss, email, profileObj, feedObj, updatedIso) {
  var sh = getOrCreateUserTasteCacheSheet_(ss, true);
  if (!sh) return null;
  var target = normalizeEmail_(email);
  var clampJson = function (obj, maxLen) {
    var s = JSON.stringify(obj || {});
    if (s.length <= maxLen) return s;
    var copy = JSON.parse(s);
    ['forYou', 'franchiseUniverse', 'becauseYouWatched', 'hiddenGems', 'moodSwitch'].forEach(function (k) {
      if (Array.isArray(copy[k]) && copy[k].length > 8) copy[k] = copy[k].slice(0, 8);
    });
    return JSON.stringify(copy).slice(0, maxLen);
  };
  var rowVals = [[
    target,
    clampJson(profileObj, 40000),
    clampJson(feedObj, 46000),
    updatedIso || new Date().toISOString(),
  ]];
  var lastRow = typeof sh.getLastRow === 'function' ? sh.getLastRow() : 1;
  var existingRow = -1;
  if (lastRow >= 2) {
    var emails = sh.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < emails.length; i++) {
      if (normalizeEmail_(emails[i][0]) === target) { existingRow = 2 + i; break; }
    }
  }
  if (existingRow > 0) sh.getRange(existingRow, 1, 1, 4).setValues(rowVals);
  else sh.getRange(lastRow + 1, 1, 1, 4).setValues(rowVals);
  return { email: target, updatedAt: rowVals[0][3] };
}

function tasteReadMeta_() {
  try {
    if (typeof PropertiesService === 'undefined') return {};
    var raw = PropertiesService.getScriptProperties().getProperty(TASTE_META_PROP_KEY_);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (_e) {
    return {};
  }
}

function tasteWriteMeta_(meta) {
  try {
    if (typeof PropertiesService === 'undefined') return;
    PropertiesService.getScriptProperties().setProperty(TASTE_META_PROP_KEY_, JSON.stringify(meta || {}));
  } catch (_e) {}
}

function tasteCountTriggers_() {
  if (typeof ScriptApp === 'undefined' || typeof ScriptApp.getProjectTriggers !== 'function') return 0;
  try {
    var trs = ScriptApp.getProjectTriggers() || [];
    var c = 0;
    for (var i = 0; i < trs.length; i++) {
      if (trs[i] && trs[i].getHandlerFunction && trs[i].getHandlerFunction() === TASTE_TRIGGER_HANDLER_) c += 1;
    }
    return c;
  } catch (_e) {
    return 0;
  }
}

function installMidnightTasteTrigger() {
  if (typeof ScriptApp === 'undefined') {
    throw makeError_('ScriptApp trigger service is unavailable.', 'configuration_error', 503);
  }
  var deletedCount = 0;
  var trs = ScriptApp.getProjectTriggers() || [];
  for (var i = 0; i < trs.length; i++) {
    if (trs[i] && trs[i].getHandlerFunction && trs[i].getHandlerFunction() === TASTE_TRIGGER_HANDLER_) {
      ScriptApp.deleteTrigger(trs[i]);
      deletedCount += 1;
    }
  }
  ScriptApp.newTrigger(TASTE_TRIGGER_HANDLER_)
    .timeBased()
    .atHour(0)
    .everyDays(1)
    .inTimezone('Asia/Kolkata')
    .create();
  var count = tasteCountTriggers_();
  return {
    ok: true,
    success: true,
    installed: true,
    handler: TASTE_TRIGGER_HANDLER_,
    deletedCount: deletedCount,
    triggerCount: count,
    triggerTimezone: 'Asia/Kolkata',
    triggerHour: 0,
    scheduleLabel: 'Daily 12:00 AM IST',
  };
}

function getTasteRefreshStatus() {
  requireAdmin_('getTasteRefreshStatus');
  var meta = tasteReadMeta_();
  return {
    ok: true,
    success: true,
    mode: 'watch_driven',
    lastRunAt: meta.lastRunAt || '',
    usersProcessed: Number(meta.usersProcessed || 0),
    status: meta.status || 'never',
    elapsedMs: Number(meta.elapsedMs || 0),
    checkpointed: Boolean(meta.checkpointed),
    triggerCount: tasteCountTriggers_(),
    scheduleLabel: 'Real-time (on anime click/watch)',
  };
}

var CF_USAGE_CACHE_KEY_ = 'omniverse:cf_worker_usage_v1';
var CF_USAGE_CACHE_TTL_SEC_ = 360; // 6 min cache
var CF_FREE_DAILY_QUOTA_ = 100000;

function getCloudflareWorkerUsage(forceRefresh) {
  requireAdmin_('getCloudflareWorkerUsage');
  var cache = null;
  try {
    if (typeof CacheService !== 'undefined') cache = CacheService.getScriptCache();
  } catch (_cErr) { cache = null; }
  if (!forceRefresh && cache) {
    try {
      var hitRaw = cache.get(CF_USAGE_CACHE_KEY_);
      if (hitRaw) {
        var hit = JSON.parse(hitRaw);
        if (hit && typeof hit === 'object') {
          hit.cached = true;
          return hit;
        }
      }
    } catch (_rErr) {}
  }
  var props = (typeof PropertiesService !== 'undefined') ? PropertiesService.getScriptProperties() : null;
  var accountId = props ? String(props.getProperty('CF_ACCOUNT_ID') || '').trim() : '';
  var apiToken = props ? String(props.getProperty('CF_ANALYTICS_TOKEN') || '').trim() : '';
  if (!accountId || !apiToken) {
    return {
      ok: true,
      success: true,
      configured: false,
      quota: CF_FREE_DAILY_QUOTA_,
      requests: 0,
      subrequests: 0,
      errors: 0,
      message: 'Add CF_ACCOUNT_ID & CF_ANALYTICS_TOKEN in Apps Script Properties to view live quota.',
    };
  }
  var now = new Date();
  var dayStart = now.toISOString().slice(0, 10) + 'T00:00:00Z';
  var dayEnd = now.toISOString();
  var gqlQuery = 'query($accountTag:string!,$start:Time!,$end:Time!){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:$start,datetime_leq:$end}){sum{requests subrequests errors}}}}}';
  try {
    var resp = UrlFetchApp.fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + apiToken },
      payload: JSON.stringify({
        query: gqlQuery,
        variables: { accountTag: accountId, start: dayStart, end: dayEnd },
      }),
      muteHttpExceptions: true,
    });
    var code = resp.getResponseCode();
    var json = JSON.parse(resp.getContentText() || '{}');
    if (code < 200 || code >= 300 || (Array.isArray(json.errors) && json.errors.length)) {
      var errTxt = (Array.isArray(json.errors) && json.errors[0] && json.errors[0].message)
        ? String(json.errors[0].message).slice(0, 160)
        : ('HTTP ' + code);
      return { ok: true, success: true, configured: true, quota: CF_FREE_DAILY_QUOTA_, error: errTxt, fetchedAt: dayEnd };
    }
    var accts = (json.data && json.data.viewer && Array.isArray(json.data.viewer.accounts)) ? json.data.viewer.accounts : [];
    var rows = (accts[0] && Array.isArray(accts[0].workersInvocationsAdaptive)) ? accts[0].workersInvocationsAdaptive : [];
    var requests = 0;
    var subrequests = 0;
    var errors = 0;
    for (var i = 0; i < rows.length; i++) {
      var s = (rows[i] && rows[i].sum) || {};
      requests += Number(s.requests || 0);
      subrequests += Number(s.subrequests || 0);
      errors += Number(s.errors || 0);
    }
    var result = {
      ok: true,
      success: true,
      configured: true,
      cached: false,
      quota: CF_FREE_DAILY_QUOTA_,
      requests: Math.round(requests),
      subrequests: Math.round(subrequests),
      errors: Math.round(errors),
      dayUtc: now.toISOString().slice(0, 10),
      fetchedAt: dayEnd,
    };
    if (cache) {
      try { cache.put(CF_USAGE_CACHE_KEY_, JSON.stringify(result), CF_USAGE_CACHE_TTL_SEC_); } catch (_wErr) {}
    }
    return result;
  } catch (err) {
    return {
      ok: true,
      success: true,
      configured: true,
      quota: CF_FREE_DAILY_QUOTA_,
      error: String((err && err.message) || 'Cloudflare GraphQL query failed.').slice(0, 160),
      fetchedAt: dayEnd,
    };
  }
}

var TASTE_EVENT_COOLDOWN_SEC_ = 180; // 3 min per user + anime

function refreshUserTasteForAnime(animeTitle, genres) {
  var me = requireUser_('refreshUserTasteForAnime');
  var email = normalizeEmail_(me.gmail);
  var title = String(animeTitle || '').trim().slice(0, 120);
  if (!title) return { ok: true, success: true, skipped: 'empty_title' };
  var normT = tasteNormalizeTitle_(title).slice(0, 32) || 'anime';
  var cache = null;
  try {
    if (typeof CacheService !== 'undefined') cache = CacheService.getScriptCache();
  } catch (_cErr) { cache = null; }
  var cdKey = 'omniverse:taste_cd:' + sha256Hex_(email).slice(0, 12) + ':' + normT;
  if (cache) {
    try {
      if (cache.get(cdKey)) return { ok: true, success: true, skipped: 'cooldown', animeTitle: title };
      cache.put(cdKey, '1', TASTE_EVENT_COOLDOWN_SEC_);
    } catch (_cdErr) {}
  }
  try {
    var curSig = readUserTasteSignals_(email) || {};
    var nextClicked = [title].concat((curSig.lastClickedAnime || []).filter(function (x) { return tasteNormalizeTitle_(x) !== tasteNormalizeTitle_(title); })).slice(0, 20);
    var nextHist = [title].concat((curSig.watchHistory || []).filter(function (x) { return tasteNormalizeTitle_(x) !== tasteNormalizeTitle_(title); })).slice(0, 20);
    var mergedSig = {
      lastClickedAnime: nextClicked,
      lastSearchedTitles: Array.isArray(curSig.lastSearchedTitles) ? curSig.lastSearchedTitles.slice(0, 20) : [],
      watchHistory: nextHist,
      lastGenres: Array.isArray(genres) ? genres.slice(0, 6) : [],
    };
    if (cache) {
      try { cache.put('omniverse:taste_sig:' + sha256Hex_(email).slice(0, 16), JSON.stringify(mergedSig), 21600); } catch (_sigErr) {}
    }
  } catch (_sErr) {}
  var runRes = runDailyMidnightTasteRefresh({ manual: false, targetEmail: email, animeTitle: title });
  var refreshed = getPersonalizedDashboardFeed(false);
  return Object.assign({}, runRes, {
    animeTitle: title,
    feed: refreshed && refreshed.feed ? refreshed.feed : null,
    tasteProfile: refreshed && refreshed.tasteProfile ? refreshed.tasteProfile : null,
  });
}

function tasteBuildVector_(records, signals) {
  var genres = {};
  var tags = {};
  var formatCounts = { TV: 0, MOVIE: 0, OVA: 0 };
  var epTotal = 0;
  var epSamples = 0;
  var addMap = function (map, key, w) {
    var k = String(key || '').trim();
    if (!k) return;
    map[k] = (map[k] || 0) + w;
  };
  var recs = Array.isArray(records) ? records : [];
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i] || {};
    var status = String(r.status || '').trim().toLowerCase();
    var rating = (r.rating !== null && r.rating !== undefined && r.rating !== '') ? Number(r.rating) : NaN;
    var epsDone = Number(r.episode_watching_now || 0);
    var w = 0;
    if (status === 'dropped') w -= 2.5;
    else if (status === 'completed') w += 2.0;
    else if (status === 'ongoing' || status === 'watching') w += 1.5;
    if (!isNaN(rating)) {
      if (rating >= 8.5) w += 3.0;
      else if (rating > 0 && rating <= 5.0) w -= 2.0;
    }
    if (status === 'completed' && epsDone >= 24) w += 0.5;
    if (w === 0) continue;
    var gs = String(r.genre || '').split(/[,/|]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    gs.forEach(function (g) { addMap(genres, g, w); });
    if (r.sub_tags && Array.isArray(r.sub_tags)) {
      r.sub_tags.forEach(function (t) { addMap(tags, t, w); });
    }
    if (w > 0) {
      var fmt = epsDone === 1 ? 'MOVIE' : 'TV';
      formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
      if (epsDone > 0) { epTotal += epsDone; epSamples += 1; }
    }
  }
  var sig = signals || {};
  (Array.isArray(sig.lastClickedAnime) ? sig.lastClickedAnime : []).slice(0, 10).forEach(function (t) {
    addMap(tags, 'signal:' + tasteNormalizeTitle_(t), 1.0);
  });
  var topGenres = Object.keys(genres).sort(function (a, b) { return genres[b] - genres[a]; });
  var topTags = Object.keys(tags).filter(function (k) { return k.indexOf('signal:') !== 0; }).sort(function (a, b) { return tags[b] - tags[a]; });
  return {
    genres: genres,
    tags: tags,
    topGenres: topGenres.filter(function (g) { return genres[g] > 0; }).slice(0, 5),
    secondaryGenres: topGenres.filter(function (g) { return genres[g] > 0; }).slice(2, 6),
    avoidGenres: topGenres.filter(function (g) { return genres[g] < 0; }).slice(0, 3),
    topTags: topTags.filter(function (t) { return tags[t] > 0; }).slice(0, 8),
    avgLength: epSamples ? Math.round(epTotal / epSamples) : 12,
    preferredFormat: formatCounts.MOVIE > formatCounts.TV ? 'MOVIE' : 'TV',
    updatedAt: new Date().toISOString(),
  };
}

function tasteScoreCandidate_(cand, vector, recOverlap) {
  var vec = vector || { genres: {}, tags: {}, avgLength: 12, preferredFormat: 'TV' };
  var maxG = 1;
  Object.keys(vec.genres || {}).forEach(function (k) {
    var v = Math.abs(vec.genres[k] || 0);
    if (v > maxG) maxG = v;
  });
  var cGenres = Array.isArray(cand.genres) ? cand.genres : [];
  var gScore = 0;
  if (cGenres.length) {
    var sumG = 0;
    for (var i = 0; i < cGenres.length; i++) {
      sumG += ((vec.genres && vec.genres[cGenres[i]]) || 0) / maxG;
    }
    gScore = Math.max(0, Math.min(1, 0.4 + (sumG / cGenres.length) * 0.6));
  } else gScore = 0.45;
  var cTags = Array.isArray(cand.tags) ? cand.tags : [];
  var tScore = 0.35;
  if (cTags.length && vec.topTags && vec.topTags.length) {
    var matches = 0;
    for (var j = 0; j < cTags.length; j++) {
      if (vec.topTags.indexOf(cTags[j]) >= 0) matches += 1;
    }
    tScore = Math.min(1, 0.25 + (matches / Math.min(4, vec.topTags.length)) * 0.75);
  }
  var rScore = Math.max(0, Math.min(1, (Number(recOverlap || 0)) / 2));
  var fScore = 0.6;
  if (cand.format && vec.preferredFormat && String(cand.format).toUpperCase() === vec.preferredFormat) fScore = 0.9;
  var eps = Number(cand.episodes || 0);
  if (eps > 0 && vec.avgLength > 0 && Math.abs(eps - vec.avgLength) <= 14) fScore = Math.min(1, fScore + 0.1);
  var qRaw = Number(cand.score || (cand.averageScore ? cand.averageScore / 10 : 7.0));
  var qScore = Math.max(0, Math.min(1, (qRaw - 5) / 5));
  var total = (gScore * 0.35) + (tScore * 0.25) + (rScore * 0.25) + (fScore * 0.10) + (qScore * 0.05);
  return Math.max(60, Math.min(99, Math.round(60 + total * 39)));
}

function tasteMapNode_(m, extra) {
  if (!m || !m.title) return null;
  var title = m.title.english || m.title.romaji || m.title.native || '';
  if (!title) return null;
  var score = m.averageScore ? Number((Number(m.averageScore) / 10).toFixed(1)) : null;
  var aliases = [m.title.english, m.title.romaji, m.title.native].filter(Boolean);
  var tagNames = Array.isArray(m.tags)
    ? m.tags.filter(function (t) { return t && t.name && (t.rank === undefined || t.rank >= 60); }).slice(0, 6).map(function (t) { return t.name; })
    : [];
  return Object.assign({
    id: Number(m.id || 0),
    title: String(title),
    name: String(title),
    titleEnglish: m.title.english || '',
    titleRomaji: m.title.romaji || '',
    titleNative: m.title.native || '',
    aliases: aliases,
    format: String(m.format || ''),
    episodes: m.episodes ? Number(m.episodes) : null,
    year: m.seasonYear ? Number(m.seasonYear) : null,
    status: String(m.status || ''),
    score: score,
    rating: score,
    popularity: Number(m.popularity || 0),
    genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : [],
    tags: tagNames,
    posterUrl: (m.coverImage && (m.coverImage.large || m.coverImage.medium)) || '',
    coverUrl: (m.coverImage && (m.coverImage.large || m.coverImage.medium)) || '',
    synopsis: String(m.description || '').replace(/<[^>]*>/g, '').slice(0, 320),
    source: 'AniList',
  }, extra || {});
}

function tasteAniListFetch_(query, variables, paceState) {
  var st = paceState || { lastAt: 0 };
  var now = Date.now();
  var waitMs = TASTE_ANILIST_PACE_MS_ - (now - (st.lastAt || 0));
  if (waitMs > 0 && typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function') {
    Utilities.sleep(waitMs);
  }
  st.lastAt = Date.now();
  var payload = JSON.stringify({ query: query, variables: variables || {} });
  for (var attempt = 0; attempt < 2; attempt++) {
    var resp = UrlFetchApp.fetch('https://graphql.anilist.co', {
      method: 'post',
      contentType: 'application/json',
      payload: payload,
      muteHttpExceptions: true,
      headers: { Accept: 'application/json', 'User-Agent': 'LuciferOmniverse/1.3.0' },
    });
    var code = resp ? resp.getResponseCode() : 0;
    if (code === 200) return JSON.parse(resp.getContentText() || '{}');
    if (code === 429 && attempt === 0 && typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function') {
      Utilities.sleep(2500);
      continue;
    }
    throw new Error('AniList HTTP ' + code);
  }
  return {};
}

function tasteFetchMediaGraph_(title, paceState) {
  var query =
    'query ($search: String) {' +
    ' Media(search: $search, type: ANIME, isAdult: false) {' +
    '  id title { english romaji native } genres tags { name rank } format episodes averageScore' +
    '  relations { edges { relationType node { id type isAdult title { english romaji native } format episodes averageScore popularity seasonYear status genres tags { name rank } coverImage { large medium } description(asHtml: false) } } }' +
    '  recommendations(sort: RATING_DESC, perPage: 15) { edges { node { rating mediaRecommendation { id isAdult title { english romaji native } format episodes averageScore popularity seasonYear status genres tags { name rank } coverImage { large medium } description(asHtml: false) } } } }' +
    ' }' +
    '}';
  var json = tasteAniListFetch_(query, { search: String(title || '').slice(0, 120) }, paceState);
  var media = json && json.data && json.data.Media ? json.data.Media : null;
  if (!media) return { anchor: null, universe: [], recs: [] };
  var universe = [];
  var relEdges = (media.relations && Array.isArray(media.relations.edges)) ? media.relations.edges : [];
  for (var i = 0; i < relEdges.length; i++) {
    var ed = relEdges[i];
    if (!ed || !ed.node || ed.node.type !== 'ANIME' || ed.node.isAdult) continue;
    if (!TASTE_UNIVERSE_RELATIONS_[ed.relationType]) continue;
    var mappedU = tasteMapNode_(ed.node, { relationType: ed.relationType });
    if (mappedU) universe.push(mappedU);
  }
  var relRank = { SEQUEL: 0, ALTERNATIVE: 1, PREQUEL: 2, SPIN_OFF: 3, SIDE_STORY: 4, MOVIE: 5 };
  universe.sort(function (a, b) {
    var ra = relRank[a.relationType] !== undefined ? relRank[a.relationType] : 9;
    var rb = relRank[b.relationType] !== undefined ? relRank[b.relationType] : 9;
    if (ra !== rb) return ra - rb;
    return Number(b.year || 0) - Number(a.year || 0);
  });
  var recs = [];
  var recEdges = (media.recommendations && Array.isArray(media.recommendations.edges)) ? media.recommendations.edges : [];
  for (var j = 0; j < recEdges.length; j++) {
    var rNode = recEdges[j] && recEdges[j].node && recEdges[j].node.mediaRecommendation;
    if (!rNode || rNode.isAdult) continue;
    var mappedR = tasteMapNode_(rNode, { recVotes: Number((recEdges[j].node && recEdges[j].node.rating) || 0) });
    if (mappedR) recs.push(mappedR);
  }
  return { anchor: tasteMapNode_(media), universe: universe, recs: recs };
}

function tasteFetchGenreDiscovery_(genres, daySeed, paceState) {
  var list = Array.isArray(genres) && genres.length ? genres.slice(0, 3) : ['Action', 'Thriller'];
  var page = (Number(daySeed || 0) % 3) + 1;
  var query =
    'query ($genreIn: [String], $page: Int) {' +
    ' Page(page: $page, perPage: 20) {' +
    '  media(type: ANIME, genre_in: $genreIn, averageScore_greater: 71, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false) {' +
    '   id title { english romaji native } format episodes averageScore popularity seasonYear status genres tags { name rank } coverImage { large medium } description(asHtml: false)' +
    '  }' +
    ' }' +
    '}';
  var json = tasteAniListFetch_(query, { genreIn: list, page: page }, paceState);
  var arr = (json && json.data && json.data.Page && Array.isArray(json.data.Page.media)) ? json.data.Page.media : [];
  return arr.map(function (n) { return tasteMapNode_(n); }).filter(Boolean);
}

function tasteReadWatchlistRowsReadOnly_(ss, tabName) {
  var sh = ss.getSheetByName(tabName);
  if (!sh) return [];
  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var vals = sh.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 12).getDisplayValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var r = vals[i];
    var name = String(r[0] || '').trim();
    if (!name) continue;
    out.push({
      name: name,
      episode_watching_now: Number(r[3] || 0) || 0,
      episodes_in_season: Number(r[2] || 0) || 0,
      status: String(r[4] || '').trim(),
      genre: String(r[7] || '').trim(),
      rating: r[8] !== '' ? Number(r[8]) : null,
    });
  }
  return out;
}

function getPersonalizedDashboardFeed(forceRefresh) {
  var email = tasteCurrentEmail_();
  var cacheKey = tasteFeedCacheKey_(email);
  var cache = (typeof CacheService !== 'undefined') ? CacheService.getScriptCache() : null;
  var meta = tasteReadMeta_();
  if (!forceRefresh && cache) {
    try {
      var raw = cache.get(cacheKey);
      if (raw) {
        var hit = JSON.parse(raw);
        if (hit && hit.feed) {
          hit.cached = true;
          hit.lastMidnightRunAt = meta.lastRunAt || '';
          return hit;
        }
      }
    } catch (_cErr) {}
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var row = ss ? readUserTasteCacheRow_(ss, email) : null;
  var resp = {
    ok: true,
    success: true,
    cached: false,
    tasteProfile: row ? row.tasteProfile : null,
    feed: row ? row.dailyFeed : null,
    updatedAt: row ? row.updatedAt : '',
    lastMidnightRunAt: meta.lastRunAt || '',
    signals: readUserTasteSignals_(email),
  };
  if (cache && resp.feed) {
    try {
      var ser = JSON.stringify(resp);
      if (ser.length < 95000) cache.put(cacheKey, ser, TASTE_FEED_CACHE_TTL_SEC_);
    } catch (_pErr) {}
  }
  return resp;
}

function runDailyMidnightTasteRefresh(options) {
  var startedAt = Date.now();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw makeError_('No active Spreadsheet bound.', 'configuration_error', 503);
  var reg = readAppUsersRows_(ss, false);
  var targets = [];
  var seenEmails = {};
  var adminInfo = getAdminResolutionInfo_(ss);
  var adminEmail = normalizeEmail_(adminInfo && adminInfo.primary ? adminInfo.primary : 'admin');
  targets.push({ email: adminEmail || 'admin', sheetName: OMNIVERSE_CONFIG.ANIME_SHEET_TAB });
  seenEmails[adminEmail || 'admin'] = true;
  (reg.rows || []).forEach(function (u) {
    if (!u || u.status === 'Blocked') return;
    var em = normalizeEmail_(u.gmail);
    if (!em || seenEmails[em]) return;
    seenEmails[em] = true;
    targets.push({ email: em, sheetName: u.role === 'admin' ? OMNIVERSE_CONFIG.ANIME_SHEET_TAB : u.sheetName });
  });

  var targetFilter = (options && options.targetEmail) ? normalizeEmail_(options.targetEmail) : '';
  if (targetFilter) {
    targets = targets.filter(function (tgt) { return normalizeEmail_(tgt.email) === targetFilter; });
    if (!targets.length) {
      var foundTgt = findAppUserByGmail_(ss, targetFilter, false);
      if (foundTgt && foundTgt.row) {
        targets.push({ email: targetFilter, sheetName: foundTgt.row.role === 'admin' ? OMNIVERSE_CONFIG.ANIME_SHEET_TAB : foundTgt.row.sheetName });
      }
    }
  }

  var dayStr = Utilities ? Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd') : new Date().toISOString().slice(0, 10);
  var daySeed = dayStr.split('').reduce(function (a, ch) { return a + ch.charCodeAt(0); }, 0);
  var paceState = { lastAt: 0 };
  var processed = 0;
  var checkpointed = false;
  var cache = (typeof CacheService !== 'undefined') ? CacheService.getScriptCache() : null;

  for (var t = 0; t < targets.length; t++) {
    if (Date.now() - startedAt > TASTE_MAX_RUNTIME_MS_) {
      checkpointed = true;
      break;
    }
    var tgt = targets[t];
    var records = tgt.sheetName ? tasteReadWatchlistRowsReadOnly_(ss, tgt.sheetName) : [];
    var signals = readUserTasteSignals_(tgt.email);
    var vector = tasteBuildVector_(records, signals);

    // Watchlist deduplication index (English/Romaji/normalized)
    var watchKeys = {};
    var completedKeys = {};
    records.forEach(function (r) {
      var nk = tasteNormalizeTitle_(r.name);
      if (!nk) return;
      watchKeys[nk] = true;
      if (String(r.status || '').toLowerCase() === 'completed') completedKeys[nk] = true;
    });
    var isOnWatchlist = function (cand) {
      var arr = [cand.title, cand.titleEnglish, cand.titleRomaji, cand.titleNative].concat(Array.isArray(cand.aliases) ? cand.aliases : []);
      for (var k = 0; k < arr.length; k++) {
        var nk = tasteNormalizeTitle_(arr[k]);
        if (nk && watchKeys[nk]) return true;
      }
      return false;
    };
    var isCompleted = function (cand) {
      var arr = [cand.title, cand.titleEnglish, cand.titleRomaji, cand.titleNative];
      for (var k = 0; k < arr.length; k++) {
        var nk = tasteNormalizeTitle_(arr[k]);
        if (nk && completedKeys[nk]) return true;
      }
      return false;
    };

    // Pick top 3-5 diverse seeds (rating >= 8 / ongoing / recent clicks)
    var seedRows = records.slice().sort(function (a, b) {
      return (Number(b.rating || 0) - Number(a.rating || 0));
    });
    var seedTitles = [];
    var seenSeedKeys = {};
    var pushSeed = function (name) {
      var nk = tasteNormalizeTitle_(name);
      if (!nk || seenSeedKeys[nk] || seedTitles.length >= 4) return;
      seenSeedKeys[nk] = true;
      seedTitles.push(name);
    };
    (signals.lastClickedAnime || []).slice(0, 2).forEach(pushSeed);
    seedRows.slice(0, 6).forEach(function (r) { pushSeed(r.name); });
    if (!seedTitles.length) seedTitles = ['Fullmetal Alchemist: Brotherhood', 'Attack on Titan'];

    var franchiseSeed = seedTitles[0] || '';
    var franchiseItems = [];
    var recMap = {};
    var anchorBecauseTitle = seedTitles[0] || '';
    var becauseItems = [];

    for (var sIdx = 0; sIdx < seedTitles.length; sIdx++) {
      if (Date.now() - startedAt > TASTE_MAX_RUNTIME_MS_) { checkpointed = true; break; }
      try {
        var graph = tasteFetchMediaGraph_(seedTitles[sIdx], paceState);
        if (sIdx === 0 && graph.universe.length) {
          franchiseSeed = (graph.anchor && graph.anchor.title) || seedTitles[0];
          franchiseItems = graph.universe.filter(function (u) { return !isCompleted(u); }).slice(0, 12);
          becauseItems = graph.recs.filter(function (r) { return !isOnWatchlist(r); }).slice(0, 12);
          anchorBecauseTitle = franchiseSeed;
        }
        graph.recs.forEach(function (rc) {
          if (!rc || isOnWatchlist(rc)) return;
          var rk = String(rc.id || tasteNormalizeTitle_(rc.title));
          if (!recMap[rk]) recMap[rk] = { item: rc, overlap: 1 };
          else recMap[rk].overlap += 1;
        });
      } catch (_gErr) {}
    }

    var genrePool = [];
    try {
      genrePool = tasteFetchGenreDiscovery_(vector.topGenres, daySeed, paceState);
    } catch (_gpErr) {}
    var moodPool = [];
    if (vector.secondaryGenres && vector.secondaryGenres.length) {
      try {
        moodPool = tasteFetchGenreDiscovery_(vector.secondaryGenres, daySeed + 1, paceState);
      } catch (_mpErr) {}
    }

    var candidateMap = {};
    Object.keys(recMap).forEach(function (rk) {
      var entry = recMap[rk];
      var item = Object.assign({}, entry.item, {
        matchPercent: tasteScoreCandidate_(entry.item, vector, entry.overlap),
      });
      candidateMap[rk] = item;
    });
    genrePool.forEach(function (gc) {
      if (isOnWatchlist(gc)) return;
      var gk = String(gc.id || tasteNormalizeTitle_(gc.title));
      if (!candidateMap[gk]) {
        candidateMap[gk] = Object.assign({}, gc, {
          matchPercent: tasteScoreCandidate_(gc, vector, 0),
        });
      }
    });

    var ranked = Object.keys(candidateMap).map(function (k) { return candidateMap[k]; })
      .sort(function (a, b) { return (b.matchPercent || 0) - (a.matchPercent || 0) || (b.score || 0) - (a.score || 0); });

    var forYou = ranked.slice(0, 15);
    var hiddenGems = ranked.filter(function (it) {
      return Number(it.score || 0) >= 7.5 && Number(it.popularity || 0) > 0 && Number(it.popularity || 0) < 120000;
    }).slice(0, 12);
    var moodSwitch = moodPool.filter(function (it) { return !isOnWatchlist(it); }).map(function (it) {
      return Object.assign({}, it, { matchPercent: tasteScoreCandidate_(it, vector, 0) });
    }).slice(0, 12);
    var scoredBecause = becauseItems.map(function (it) {
      return Object.assign({}, it, { matchPercent: tasteScoreCandidate_(it, vector, 1) });
    });
    var updatedIso = new Date().toISOString();
    var dailyFeed = {
      dayKey: dayStr,
      updatedAt: updatedIso,
      franchiseSeed: franchiseSeed,
      becauseSeed: anchorBecauseTitle,
      forYou: forYou,
      franchiseUniverse: franchiseItems,
      becauseYouWatched: scoredBecause,
      hiddenGems: hiddenGems,
      moodSwitch: moodSwitch,
      tasteSummary: {
        topGenres: vector.topGenres,
        secondaryGenres: vector.secondaryGenres,
        topTags: vector.topTags,
        preferredFormat: vector.preferredFormat,
      },
    };
    withScriptLock_(function () {
      upsertUserTasteCacheRow_(ss, tgt.email, vector, dailyFeed, updatedIso);
    });
    if (cache) {
      try {
        var cachedObj = {
          ok: true,
          success: true,
          cached: false,
          tasteProfile: vector,
          feed: dailyFeed,
          updatedAt: updatedIso,
          lastMidnightRunAt: updatedIso,
        };
        var ser = JSON.stringify(cachedObj);
        if (ser.length < 95000) cache.put(tasteFeedCacheKey_(tgt.email), ser, TASTE_FEED_CACHE_TTL_SEC_);
      } catch (_cwErr) {}
    }
    processed += 1;
  }

  var meta = {
    lastRunAt: new Date().toISOString(),
    usersProcessed: processed,
    status: checkpointed ? 'checkpointed' : 'ok',
    elapsedMs: Date.now() - startedAt,
    checkpointed: checkpointed,
    manual: Boolean(options && options.manual),
  };
  tasteWriteMeta_(meta);
  return Object.assign({ ok: true, success: true, triggerCount: tasteCountTriggers_() }, meta);
}

function runTasteRefreshNow() {
  requireAdmin_('runTasteRefreshNow');
  return runDailyMidnightTasteRefresh({ manual: true });
}
