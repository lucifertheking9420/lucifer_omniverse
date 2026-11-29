/**
 * lucifer_omniverse — Google Apps Script JSON + HTML Bridge
 *
 * Preserves all Anime Watchlist spreadsheet rules:
 *   - Tab: "Anime Watchlist" (Header row 8, KPI row 5: A5, B5, D5, F5, H5, J5)
 *   - Record rows: 9-77 (9-58 primary, 59-77 reserved)
 *   - Writable columns: A, C, D, E, H, I, J, K, L and M:P
 *   - Protected formula columns (NEVER overwritten on writes/clears): B, F, G
 *   - New additions prioritize reserved rows 59-77, initialize blank F/G from F9/G9 first
 *   - Optimistic expectedName verification on update / delete / enrich
 */

var OMNIVERSE_CONFIG = {
  ANIME_SHEET_TAB: "Anime Watchlist",
  HEADER_ROW: 8,
  FIRST_RECORD_ROW: 9,
  PRIMARY_END_ROW: 58,
  RESERVED_START_ROW: 59,
  LAST_RECORD_ROW: 77,
  KPI_CELLS: {
    total_seasons: "A5",
    completed_anime: "B5",
    episodes_watched: "D5",
    hours_watched: "F5",
    active_series: "H5",
    average_rating: "J5",
  },
  ALLOWED_STATUSES: ["Completed", "Ongoing", "Plan to Watch", "On Hold", "Dropped"],
  PROTECTED_COLS: { 2: "B", 6: "F", 7: "G" },
};

/**
 * Browser visits return your HTML tracker; `?mode=json` or `?action=...` returns JSON for Python.
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var wantsJson = String(params.mode || "").toLowerCase() === "json" || Boolean(params.action);
  if (wantsJson) {
    try {
      var action = String(params.action || "diagnostics").trim();
      return jsonOutput_(dispatchAction_(action, params));
    } catch (err) {
      return jsonErrorOutput_(err);
    }
  }
  return renderHtmlTracker_(e);
}

/**
 * JSON/Form POST bridge consumed directly by the Python FastAPI backend (AppsScriptGateway).
 */
function doPost(e) {
  try {
    var payload = parsePostPayload_(e);
    var action = String(payload.action || "").trim();
    if (!action) {
      throw makeError_("Missing required 'action' field in POST payload.", "validation_rule_error", 422);
    }
    return jsonOutput_(dispatchAction_(action, payload));
  } catch (err) {
    return jsonErrorOutput_(err);
  }
}

/**
 * Serves your existing Apps Script HTML UI if an Index.html file exists in the project.
 * Keep or replace this body with your existing HTML tracker renderer if customized.
 */
function renderHtmlTracker_(e) {
  try {
    return HtmlService.createTemplateFromFile("Index")
      .evaluate()
      .setTitle("Anime Tracker — Lucifer Omniverse")
      .addMetaTag("viewport", "width=device-width, initial-scale=1");
  } catch (_missingTemplate) {
    var html =
      '<!doctype html><html><body style="font-family:sans-serif;background:#0b0f17;color:#e2e8f0;padding:24px;">' +
      "<h2>lucifer_omniverse Apps Script Bridge Active</h2>" +
      "<p>Use <code>?mode=json&amp;action=diagnostics</code> for JSON diagnostics or connect your Python UI via <code>APPS_SCRIPT_WEB_APP_URL</code>.</p>" +
      "</body></html>";
    return HtmlService.createHtmlOutput(html).setTitle("lucifer_omniverse Bridge");
  }
}

function parsePostPayload_(e) {
  var body = {};
  if (e && e.postData && e.postData.contents) {
    var raw = String(e.postData.contents || "").trim();
    if (raw) {
      if (raw.charAt(0) === "{") {
        body = JSON.parse(raw);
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
  return body || {};
}

function dispatchAction_(action, payload) {
  switch (action) {
    case "bootstrap":
    case "getData":
      return handleBootstrap_();
    case "getStats":
      return handleGetStats_();
    case "getById":
      return handleGetById_(payload);
    case "diagnostics":
      return handleDiagnostics_();
    case "searchKitsu":
      return handleSearchKitsu_(payload);
    case "add":
      return withScriptLock_(function () {
        return handleAdd_(payload);
      });
    case "update":
      return withScriptLock_(function () {
        return handleUpdate_(payload);
      });
    case "delete":
      return withScriptLock_(function () {
        return handleDelete_(payload);
      });
    case "enrich":
      return withScriptLock_(function () {
        return handleEnrich_(payload);
      });
    default:
      throw makeError_("Unsupported action '" + action + "'.", "validation_rule_error", 422);
  }
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    throw makeError_("Sheet is busy processing another update; retry in a moment.", "optimistic_lock_conflict", 409);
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
    throw makeError_("No active Spreadsheet bound to this Apps Script project.", "configuration_error", 503);
  }
  var sheet = ss.getSheetByName(OMNIVERSE_CONFIG.ANIME_SHEET_TAB);
  if (!sheet) {
    throw makeError_(
      "Worksheet '" + OMNIVERSE_CONFIG.ANIME_SHEET_TAB + "' not found.",
      "configuration_error",
      503
    );
  }
  return { ss: ss, sheet: sheet };
}

function handleBootstrap_() {
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var kpis = readKpis_(sheet);
  var b9Formula = String(sheet.getRange("B9").getFormula() || "");
  var b9Rules = extractB9Rules_(b9Formula);

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var values = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 16).getDisplayValues();

  var records = [];
  var populatedRows = [];
  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var rec = rowToRecord_(rowNum, values[i], b9Rules);
    if (rec) {
      records.push(rec);
      populatedRows.push(rowNum);
    }
  }

  return {
    ok: true,
    domain: "anime",
    kpis: kpis.summary,
    records: records,
    capacity: computeCapacity_(populatedRows),
    b9_rules_count: b9Rules.length,
    fetched_at: new Date().toISOString(),
  };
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
  var b9Rules = extractB9Rules_(String(sheet.getRange("B9").getFormula() || ""));
  var rowVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var rec = rowToRecord_(rowNum, rowVals, b9Rules);
  if (!rec) {
    throw makeError_("Row " + rowNum + " is empty.", "row_not_found", 404);
  }
  return { ok: true, record: rec };
}

function handleAdd_(payload) {
  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;

  var name = String(payload.name || "").trim();
  if (!name) {
    throw makeError_("Anime name cannot be blank.", "validation_rule_error", 422);
  }

  var status = normalizeStatus_(payload.status || "Plan to Watch");
  var epNow = parseNonNegInt_(
    payload.episode_watching_now !== undefined ? payload.episode_watching_now : payload.currentEpisode,
    0
  );
  var epTotal = parseNonNegInt_(
    payload.episodes_in_season !== undefined ? payload.episodes_in_season : payload.totalEpisodes,
    0
  );
  validateBusinessRules_(status, epNow, epTotal);

  var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
  var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();
  var normalizedNew = name.toLowerCase();
  var emptyReserved = null;
  var emptyPrimary = null;

  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var existingName = String(colAVals[i][0] || "").trim();
    if (existingName) {
      if (existingName.toLowerCase() === normalizedNew) {
        throw makeError_(
          "Anime '" + name + "' already exists at row " + rowNum + ".",
          "duplicate_entry",
          409,
          { existing_row: rowNum }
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
      "All " + numRows + " slots (rows " + OMNIVERSE_CONFIG.FIRST_RECORD_ROW + "-" + OMNIVERSE_CONFIG.LAST_RECORD_ROW + ") are full.",
      "sheet_capacity_full",
      409
    );
  }

  // Initialize blank F/G formulas from row 9 templates BEFORE writing data
  ensureFGFormulas_(sheet, targetRow);

  var ratingVal = (payload.rating !== undefined && payload.rating !== null && payload.rating !== "")
    ? Number(payload.rating)
    : "";
  var yearVal = (payload.catalogue_release_year !== undefined && payload.catalogue_release_year !== null && payload.catalogue_release_year !== "")
    ? Number(payload.catalogue_release_year)
    : "";

  // Write ONLY writable columns: A (1), C:E (3..5), H:P (8..16). NEVER touch B, F, or G.
  writeCellSafe_(sheet, targetRow, 1, name);
  sheet.getRange(targetRow, 3, 1, 3).setValues([[status, epNow, epTotal]]);
  sheet.getRange(targetRow, 8, 1, 9).setValues([[
    String(payload.genre || "").trim(),
    String(payload.platform || "").trim(),
    ratingVal,
    String(payload.notes || "").trim(),
    String(payload.franchise || "").trim(),
    sanitizeHttps_(payload.catalogue_poster_url),
    String(payload.catalogue_synopsis || "").trim(),
    yearVal,
    sanitizeHttps_(payload.catalogue_source_url),
  ]]);

  SpreadsheetApp.flush();
  var b9Rules = extractB9Rules_(String(sheet.getRange("B9").getFormula() || ""));
  var createdRow = sheet.getRange(targetRow, 1, 1, 16).getDisplayValues()[0];
  return { ok: true, record: rowToRecord_(targetRow, createdRow, b9Rules) };
}

function handleUpdate_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || "").trim();
  if (!expectedName) {
    throw makeError_("expectedName is required for optimistic row verification.", "validation_rule_error", 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange("B9").getFormula() || ""));
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var current = rowToRecord_(rowNum, currentVals, b9Rules);
  if (!current) {
    throw makeError_("Row " + rowNum + " is empty.", "row_not_found", 404);
  }
  if (current.name.trim() !== expectedName) {
    throw makeError_(
      "Row " + rowNum + " holds '" + current.name + "', expected '" + expectedName + "'.",
      "optimistic_lock_conflict",
      409,
      { row_number: rowNum, actual_name: current.name, expected_name: expectedName }
    );
  }

  var nextName = hasField_(payload, "name") && payload.name !== null
    ? String(payload.name).trim()
    : current.name;
  if (!nextName) {
    throw makeError_("Anime name cannot be blank.", "validation_rule_error", 422);
  }

  var nextStatus = hasField_(payload, "status") && payload.status !== null
    ? normalizeStatus_(payload.status)
    : current.status;

  var nextEpTotal = hasField_(payload, "episodes_in_season") && payload.episodes_in_season !== null
    ? parseNonNegInt_(payload.episodes_in_season, current.episodes_in_season)
    : (hasField_(payload, "totalEpisodes") && payload.totalEpisodes !== null
      ? parseNonNegInt_(payload.totalEpisodes, current.episodes_in_season)
      : current.episodes_in_season);

  var nextEpNow = current.episode_watching_now;
  if (hasField_(payload, "episode_delta") && payload.episode_delta !== null) {
    nextEpNow = current.episode_watching_now + parseInt(payload.episode_delta, 10);
  } else if (hasField_(payload, "episode_watching_now") && payload.episode_watching_now !== null) {
    nextEpNow = parseNonNegInt_(payload.episode_watching_now, current.episode_watching_now);
  } else if (hasField_(payload, "currentEpisode") && payload.currentEpisode !== null) {
    nextEpNow = parseNonNegInt_(payload.currentEpisode, current.episode_watching_now);
  }

  validateBusinessRules_(nextStatus, nextEpNow, nextEpTotal);

  if (nextName.toLowerCase() !== current.name.toLowerCase()) {
    var numRows = OMNIVERSE_CONFIG.LAST_RECORD_ROW - OMNIVERSE_CONFIG.FIRST_RECORD_ROW + 1;
    var colAVals = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 1, numRows, 1).getDisplayValues();
    for (var i = 0; i < numRows; i++) {
      var otherRow = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
      if (otherRow === rowNum) continue;
      var otherName = String(colAVals[i][0] || "").trim();
      if (otherName && otherName.toLowerCase() === nextName.toLowerCase()) {
        throw makeError_("Anime '" + nextName + "' already exists at row " + otherRow + ".", "duplicate_entry", 409);
      }
    }
  }

  // Cell-level updates on writable columns ONLY
  if (nextName !== current.name) writeCellSafe_(sheet, rowNum, 1, nextName);
  if (nextStatus !== current.status) writeCellSafe_(sheet, rowNum, 3, nextStatus);
  if (nextEpNow !== current.episode_watching_now) writeCellSafe_(sheet, rowNum, 4, nextEpNow);
  if (nextEpTotal !== current.episodes_in_season) writeCellSafe_(sheet, rowNum, 5, nextEpTotal);

  if (hasField_(payload, "genre")) writeCellSafe_(sheet, rowNum, 8, String(payload.genre || "").trim());
  if (hasField_(payload, "platform")) writeCellSafe_(sheet, rowNum, 9, String(payload.platform || "").trim());
  if (hasField_(payload, "rating")) {
    var rVal = (payload.rating !== null && payload.rating !== "") ? Number(payload.rating) : "";
    writeCellSafe_(sheet, rowNum, 10, rVal);
  }
  if (hasField_(payload, "notes")) writeCellSafe_(sheet, rowNum, 11, String(payload.notes || "").trim());
  if (hasField_(payload, "franchise")) writeCellSafe_(sheet, rowNum, 12, String(payload.franchise || "").trim());
  if (hasField_(payload, "catalogue_poster_url")) {
    writeCellSafe_(sheet, rowNum, 13, sanitizeHttps_(payload.catalogue_poster_url));
  }
  if (hasField_(payload, "catalogue_synopsis")) {
    writeCellSafe_(sheet, rowNum, 14, String(payload.catalogue_synopsis || "").trim());
  }
  if (hasField_(payload, "catalogue_release_year")) {
    var yVal = (payload.catalogue_release_year !== null && payload.catalogue_release_year !== "")
      ? Number(payload.catalogue_release_year)
      : "";
    writeCellSafe_(sheet, rowNum, 15, yVal);
  }
  if (hasField_(payload, "catalogue_source_url")) {
    writeCellSafe_(sheet, rowNum, 16, sanitizeHttps_(payload.catalogue_source_url));
  }

  SpreadsheetApp.flush();
  var updatedRow = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  return { ok: true, record: rowToRecord_(rowNum, updatedRow, b9Rules) };
}

function handleDelete_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || "").trim();
  if (!expectedName) {
    throw makeError_("expectedName is required for safe deletion.", "validation_rule_error", 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var actualName = String(currentVals[0] || "").trim();
  if (!actualName) {
    throw makeError_("Row " + rowNum + " is empty.", "row_not_found", 404);
  }
  if (actualName !== expectedName) {
    throw makeError_(
      "Row " + rowNum + " holds '" + actualName + "', expected '" + expectedName + "'.",
      "optimistic_lock_conflict",
      409,
      { row_number: rowNum, actual_name: actualName, expected_name: expectedName }
    );
  }

  // Clear ONLY writable ranges A, C:E, H:P. NEVER clear B, F, or G formulas.
  sheet.getRange(rowNum, 1, 1, 1).clearContent();
  sheet.getRange(rowNum, 3, 1, 3).clearContent();
  sheet.getRange(rowNum, 8, 1, 9).clearContent();
  SpreadsheetApp.flush();

  return {
    ok: true,
    row_number: rowNum,
    cleared_name: actualName,
    cleared_columns: ["A", "C", "D", "E", "H", "I", "J", "K", "L", "M", "N", "O", "P"],
    message: "Cleared writable cells for row " + rowNum + " while preserving B, F, G formulas.",
  };
}

function handleEnrich_(payload) {
  var rowNum = parseRowNumber_(payload.rowNumber || payload.row_number || payload.id);
  var expectedName = String(payload.expectedName || payload.expected_name || "").trim();
  if (!expectedName) {
    throw makeError_("expectedName is required for enrichment.", "validation_rule_error", 422);
  }

  var ctx = getAnimeSheet_();
  var sheet = ctx.sheet;
  var b9Rules = extractB9Rules_(String(sheet.getRange("B9").getFormula() || ""));
  var currentVals = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  var current = rowToRecord_(rowNum, currentVals, b9Rules);
  if (!current) {
    throw makeError_("Row " + rowNum + " is empty.", "row_not_found", 404);
  }
  if (current.name.trim() !== expectedName) {
    throw makeError_(
      "Row " + rowNum + " holds '" + current.name + "', expected '" + expectedName + "'.",
      "optimistic_lock_conflict",
      409
    );
  }

  var item = payload.catalog_item || null;
  if (!item) {
    var searchRes = handleSearchKitsu_({
      q: String(payload.query || current.name),
      external_id: payload.external_id || "",
      limit: 1,
    });
    if (!searchRes.results || searchRes.results.length === 0) {
      throw makeError_("No Kitsu catalog match found for '" + current.name + "'.", "catalog_provider_error", 502);
    }
    item = searchRes.results[0];
  }

  var enrichedFields = [];
  if (!current.catalogue_poster_url && item.poster_url) {
    writeCellSafe_(sheet, rowNum, 13, sanitizeHttps_(item.poster_url));
    enrichedFields.push("catalogue_poster_url");
  }
  if (!current.catalogue_synopsis && item.synopsis) {
    writeCellSafe_(sheet, rowNum, 14, String(item.synopsis).trim());
    enrichedFields.push("catalogue_synopsis");
  }
  if (current.catalogue_release_year === null && item.release_year !== null && item.release_year !== undefined) {
    writeCellSafe_(sheet, rowNum, 15, Number(item.release_year));
    enrichedFields.push("catalogue_release_year");
  }
  if (!current.catalogue_source_url && item.source_url) {
    writeCellSafe_(sheet, rowNum, 16, sanitizeHttps_(item.source_url));
    enrichedFields.push("catalogue_source_url");
  }

  SpreadsheetApp.flush();
  var updatedRow = sheet.getRange(rowNum, 1, 1, 16).getDisplayValues()[0];
  return {
    ok: true,
    record: rowToRecord_(rowNum, updatedRow, b9Rules),
    enriched_fields: enrichedFields,
    provider: "kitsu",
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
  var b9Formula = String(sheet.getRange("B9").getFormula() || "");
  var b9Rules = extractB9Rules_(b9Formula);
  var b9Valid = b9Formula.toUpperCase().indexOf("=MAP(") === 0;
  var fgFormulas = sheet.getRange(OMNIVERSE_CONFIG.FIRST_RECORD_ROW, 6, numRows, 2).getFormulas();

  var f9Present = String(fgFormulas[0][0] || "").trim().charAt(0) === "=";
  var g9Present = String(fgFormulas[0][1] || "").trim().charAt(0) === "=";
  var populatedRows = [];
  var rowsMissingFg = [];

  for (var i = 0; i < numRows; i++) {
    var rowNum = OMNIVERSE_CONFIG.FIRST_RECORD_ROW + i;
    var hasName = String(colAVals[i][0] || "").trim().length > 0;
    if (hasName) {
      populatedRows.push(rowNum);
      var fStr = String(fgFormulas[i][0] || "").trim();
      var gStr = String(fgFormulas[i][1] || "").trim();
      if (fStr.charAt(0) !== "=" || gStr.charAt(0) !== "=") {
        rowsMissingFg.push(rowNum);
      }
    }
  }

  var fgHealthy = f9Present && g9Present && rowsMissingFg.length === 0;
  var overallStatus = (kpis.health.valid && b9Valid && fgHealthy) ? "healthy" : "degraded";

  return {
    ok: true,
    status: overallStatus,
    sheet: {
      connected: true,
      spreadsheet_id: ss.getId(),
      tab_name: sheet.getName(),
      latency_ms: Date.now() - startMs,
      error: null,
      credential_source: "Google Apps Script Web App (/exec)",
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
    checked_at: new Date().toISOString(),
  };
}

function handleSearchKitsu_(payload) {
  var externalId = String(payload.external_id || "").trim();
  var q = String(payload.q || payload.query || "").trim();
  var limit = Math.max(1, Math.min(20, parseInt(payload.limit || 10, 10) || 10));
  var url = externalId
    ? "https://kitsu.io/api/edge/anime/" + encodeURIComponent(externalId) + "?include=genres"
    : "https://kitsu.io/api/edge/anime?filter[text]=" + encodeURIComponent(q) + "&page[limit]=" + limit + "&include=genres";

  var resp = UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    headers: { Accept: "application/vnd.api+json" },
  });
  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
    throw makeError_("Kitsu API returned HTTP " + resp.getResponseCode(), "catalog_provider_error", 502);
  }
  var raw = JSON.parse(resp.getContentText());
  var genreMap = {};
  (raw.included || []).forEach(function (entry) {
    if (entry.type === "genres" && entry.attributes && entry.attributes.name) {
      genreMap[String(entry.id)] = String(entry.attributes.name).trim();
    }
  });
  var entries = Array.isArray(raw.data) ? raw.data : (raw.data ? [raw.data] : []);
  var results = entries.map(function (item) {
    var attrs = item.attributes || {};
    var titles = attrs.titles || {};
    var title = attrs.canonicalTitle || titles.en || titles.en_jp || titles.ja_jp || "Untitled";
    var posterImages = attrs.posterImage || {};
    var poster = sanitizeHttps_(posterImages.large || posterImages.medium || posterImages.original || "");
    var slug = attrs.slug || item.id;
    var genres = (((item.relationships || {}).genres || {}).data || [])
      .map(function (ref) { return genreMap[String(ref.id)]; })
      .filter(Boolean);
    var startDate = String(attrs.startDate || "");
    var year = startDate.length >= 4 ? parseInt(startDate.slice(0, 4), 10) : null;
    var avg = attrs.averageRating ? Math.round((parseFloat(attrs.averageRating) / 10) * 100) / 100 : null;
    return {
      external_id: String(item.id),
      provider: "kitsu",
      domain: "anime",
      title: String(title).trim(),
      subtitle: titles.en_jp && titles.en_jp !== title ? String(titles.en_jp).trim() : null,
      synopsis: String(attrs.synopsis || "").trim(),
      release_year: isNaN(year) ? null : year,
      episode_count: typeof attrs.episodeCount === "number" ? attrs.episodeCount : null,
      status: attrs.status || null,
      rating: avg,
      genres: genres,
      poster_url: poster || null,
      source_url: slug ? "https://kitsu.io/anime/" + slug : null,
    };
  });
  return { ok: true, domain: "anime", provider: "kitsu", query: q, results: results };
}

/* ---------------- Internal Helpers ---------------- */

function writeCellSafe_(sheet, rowNum, colNum, value) {
  if (OMNIVERSE_CONFIG.PROTECTED_COLS[colNum]) {
    throw makeError_(
      "Refused write to protected column '" + OMNIVERSE_CONFIG.PROTECTED_COLS[colNum] + "'.",
      "protected_cell_violation",
      500
    );
  }
  sheet.getRange(rowNum, colNum).setValue(value);
}

function ensureFGFormulas_(sheet, targetRow) {
  var f9 = String(sheet.getRange("F9").getFormula() || "").trim();
  var g9 = String(sheet.getRange("G9").getFormula() || "").trim();
  var curF = String(sheet.getRange(targetRow, 6).getFormula() || "").trim();
  var curG = String(sheet.getRange(targetRow, 7).getFormula() || "").trim();

  if (!curF && f9.charAt(0) === "=") {
    sheet.getRange(targetRow, 6).setFormula(shiftRowFormula_(f9, OMNIVERSE_CONFIG.FIRST_RECORD_ROW, targetRow));
  }
  if (!curG && g9.charAt(0) === "=") {
    sheet.getRange(targetRow, 7).setFormula(shiftRowFormula_(g9, OMNIVERSE_CONFIG.FIRST_RECORD_ROW, targetRow));
  }
}

function shiftRowFormula_(formula, fromRow, toRow) {
  if (fromRow === toRow) return formula;
  var out = "";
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
    if (!inQuote) {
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
  var raw = {};
  var values = {};
  var missing = [];

  keys.forEach(function (k) {
    var cellRef = OMNIVERSE_CONFIG.KPI_CELLS[k];
    var display = String(sheet.getRange(cellRef).getDisplayValue() || "").trim();
    raw[cellRef] = display;
    var cleaned = display.replace(/,/g, "").replace(/%$/, "").trim();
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
    var pat = b9Rules[i].pattern.replace(/^\(\?i\)/, "");
    try {
      if (new RegExp(pat, "i").test(title)) {
        return b9Rules[i].url;
      }
    } catch (_ignored) {}
  }
  return null;
}

function rowToRecord_(rowNum, row, b9Rules) {
  var name = String(row[0] || "").trim();
  if (!name) return null;

  var status = normalizeStatus_(row[2]);
  var epNow = parseNonNegInt_(row[3], 0);
  var epTotal = parseNonNegInt_(row[4], 0);
  var pct = parseProgress_(String(row[5] || ""), epNow, epTotal);
  var ratingRaw = String(row[9] || "").replace(/,/g, "").trim();
  var rating = ratingRaw ? parseFloat(ratingRaw) : null;
  if (rating !== null && isNaN(rating)) rating = null;
  if (rating !== null) rating = Math.max(0, Math.min(10, Math.round(rating * 100) / 100));

  var catPoster = String(row[12] || "").trim() || null;
  var catYearRaw = String(row[14] || "").trim();
  var catYear = catYearRaw ? parseInt(catYearRaw, 10) : null;
  if (catYear !== null && isNaN(catYear)) catYear = null;
  var catSource = String(row[15] || "").trim() || null;

  var resolvedPoster = catPoster;
  var posterSource = catPoster ? "catalogue" : "none";
  if (!resolvedPoster) {
    var fallback = resolveB9Poster_(name, b9Rules);
    if (fallback) {
      resolvedPoster = fallback;
      posterSource = "sheet_b9_rule";
    }
  }

  return {
    row_number: rowNum,
    slot_tier: rowNum >= OMNIVERSE_CONFIG.RESERVED_START_ROW ? "reserved" : "primary",
    name: name,
    status: status,
    episode_watching_now: epNow,
    episodes_in_season: epTotal,
    progress_percent: pct,
    genre: String(row[7] || "").trim(),
    platform: String(row[8] || "").trim(),
    rating: rating,
    notes: String(row[10] || "").trim(),
    franchise: String(row[11] || "").trim(),
    catalogue_poster_url: catPoster,
    catalogue_synopsis: String(row[13] || "").trim(),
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
      "row_number must be between " + OMNIVERSE_CONFIG.FIRST_RECORD_ROW + " and " + OMNIVERSE_CONFIG.LAST_RECORD_ROW + ".",
      "validation_rule_error",
      422
    );
  }
  return num;
}

function normalizeStatus_(raw) {
  var cleaned = String(raw || "").trim().toLowerCase();
  for (var i = 0; i < OMNIVERSE_CONFIG.ALLOWED_STATUSES.length; i++) {
    if (OMNIVERSE_CONFIG.ALLOWED_STATUSES[i].toLowerCase() === cleaned) {
      return OMNIVERSE_CONFIG.ALLOWED_STATUSES[i];
    }
  }
  return "Plan to Watch";
}

function validateBusinessRules_(status, epNow, epTotal) {
  if (epNow < 0 || epTotal < 0) {
    throw makeError_("Episode counts must be >= 0.", "validation_rule_error", 422);
  }
  if (epTotal === 0 && status !== "Plan to Watch") {
    throw makeError_("episodes_in_season must be >= 1 unless status is 'Plan to Watch'.", "validation_rule_error", 422);
  }
  if (epTotal > 0 && epNow > epTotal) {
    throw makeError_("episode_watching_now (" + epNow + ") cannot exceed episodes_in_season (" + epTotal + ").", "validation_rule_error", 422);
  }
}

function parseNonNegInt_(val, fallback) {
  if (val === undefined || val === null || String(val).trim() === "") return fallback;
  var n = parseInt(String(val).replace(/,/g, ""), 10);
  return isNaN(n) || n < 0 ? fallback : n;
}

function parseProgress_(rawF, epNow, epTotal) {
  if (rawF) {
    var cleaned = rawF.trim();
    var isPct = cleaned.charAt(cleaned.length - 1) === "%";
    var num = parseFloat(cleaned.replace(/%$/, "").trim());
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
  if (!url) return "";
  var cleaned = String(url).trim();
  if (cleaned.indexOf("http://") === 0) cleaned = "https://" + cleaned.slice(7);
  return cleaned.indexOf("https://") === 0 ? cleaned : "";
}

function hasField_(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function makeError_(message, code, statusCode, context) {
  var err = new Error(message);
  err.code = code || "apps_script_error";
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
  return jsonOutput_({
    ok: false,
    error: err && err.message ? err.message : String(err),
    error_code: (err && err.code) || "apps_script_error",
    status_code: (err && err.statusCode) || 400,
    context: (err && err.context) || {},
  });
}
