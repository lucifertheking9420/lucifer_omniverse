/* ============================================================================
 * Lucifer Omniverse — Capacitor Mobile Bridge
 * - MobileApiClient: replaces google.script.run using CapacitorHttp (with fetch fallback)
 * - Dual-persists settings to localStorage + @capacitor/preferences (SharedPreferences)
 * - HLS media bypass & safe URL resolution so .m3u8/.ts never resolve to localhost
 * - MobileNativeUX: YouTube-style Landscape Fullscreen + StatusBar + Hardware Back Button
 * ============================================================================ */
(function (global) {
  'use strict';

  // Public /exec endpoint & Web OAuth Client ID only (NO admin/proxy/TMDB secrets ever stored in Git)
  var DEFAULT_PUBLIC_EXEC_URL =
    'https://script.google.com/macros/s/AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg/exec';
  var DEFAULT_PUBLIC_GOOGLE_WEB_CLIENT_ID =
    '277365407499-gb2skd59rui6bpk83hh65g6f1ov7eea5.apps.googleusercontent.com';

  var STORAGE_KEYS = {
    EXEC_URL: 'lucifer_mobile_exec_url',
    API_KEY: 'lucifer_mobile_api_key',
    PROXY_URL: 'lucifer_mobile_proxy_url',
    PROXY_TOKEN: 'lucifer_mobile_proxy_token',
    TMDB_API_KEY: 'lucifer_mobile_tmdb_api_key',
    SESSION_TOKEN: 'lucifer_mobile_session_token',
    USER_PROFILE: 'lucifer_mobile_user_profile',
  };

  var ALL_SETTING_KEYS = [
    STORAGE_KEYS.EXEC_URL,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.PROXY_URL,
    STORAGE_KEYS.PROXY_TOKEN,
    STORAGE_KEYS.TMDB_API_KEY,
    STORAGE_KEYS.SESSION_TOKEN,
    STORAGE_KEYS.USER_PROFILE,
  ];

  var _pluginOverrides = null;
  var _memCache = Object.create(null);
  var _readyPromise = null;

  function setPluginOverrides(overrides) {
    _pluginOverrides = overrides || null;
  }

  function resetStateForTests() {
    _memCache = Object.create(null);
    _readyPromise = null;
  }

  function getCapacitor() {
    if (_pluginOverrides && _pluginOverrides.Capacitor) return _pluginOverrides.Capacitor;
    return global && global.Capacitor ? global.Capacitor : null;
  }

  function getPlugin(name) {
    if (_pluginOverrides && _pluginOverrides[name]) return _pluginOverrides[name];
    var cap = getCapacitor();
    if (cap && cap.Plugins && cap.Plugins[name]) return cap.Plugins[name];
    return null;
  }

  function getPreferencesPlugin() {
    var p = getPlugin('Preferences');
    if (p && typeof p.get === 'function' && typeof p.set === 'function') {
      return p;
    }
    return null;
  }

  function getStorage() {
    try {
      return global && global.localStorage ? global.localStorage : null;
    } catch (_err) {
      return null;
    }
  }

  function readSetting(key) {
    if (Object.prototype.hasOwnProperty.call(_memCache, key) && _memCache[key]) {
      return String(_memCache[key]).trim();
    }
    var ls = getStorage();
    if (ls && typeof ls.getItem === 'function') {
      try {
        var val = String(ls.getItem(key) || '').trim();
        if (val) {
          _memCache[key] = val;
          return val;
        }
      } catch (_err) {}
    }
    return '';
  }

  function syncSettingToPreferences(key, cleanVal) {
    var prefs = getPreferencesPlugin();
    if (!prefs) return Promise.resolve();
    try {
      if (cleanVal) {
        return Promise.resolve(prefs.set({ key: key, value: cleanVal })).catch(function () {});
      }
      if (typeof prefs.remove === 'function') {
        return Promise.resolve(prefs.remove({ key: key })).catch(function () {});
      }
      return Promise.resolve(prefs.set({ key: key, value: '' })).catch(function () {});
    } catch (_err) {
      return Promise.resolve();
    }
  }

  function writeSetting(key, value) {
    var clean = value === null || value === undefined ? '' : String(value).trim();
    if (clean) {
      _memCache[key] = clean;
    } else {
      delete _memCache[key];
    }
    var ls = getStorage();
    if (ls) {
      try {
        if (clean && typeof ls.setItem === 'function') ls.setItem(key, clean);
        else if (!clean && typeof ls.removeItem === 'function') ls.removeItem(key);
      } catch (_err) {}
    }
    void syncSettingToPreferences(key, clean);
    return clean;
  }

  function hydratePreferences(force) {
    if (_readyPromise && !force) return _readyPromise;
    var prefs = getPreferencesPlugin();
    var ls = getStorage();

    var work = Promise.resolve().then(function () {
      if (!prefs) return getAllSettings();
      return Promise.all(
        ALL_SETTING_KEYS.map(function (key) {
          return Promise.resolve(prefs.get({ key: key }))
            .then(function (res) {
              var prefVal = res && res.value !== null && res.value !== undefined ? String(res.value).trim() : '';
              var lsVal = '';
              if (ls && typeof ls.getItem === 'function') {
                try {
                  lsVal = String(ls.getItem(key) || '').trim();
                } catch (_err) {}
              }
              if (prefVal) {
                _memCache[key] = prefVal;
                if (ls && typeof ls.setItem === 'function' && lsVal !== prefVal) {
                  try {
                    ls.setItem(key, prefVal);
                  } catch (_err) {}
                }
              } else if (lsVal) {
                _memCache[key] = lsVal;
                return syncSettingToPreferences(key, lsVal);
              }
            })
            .catch(function () {});
        })
      ).then(function () {
        return getAllSettings();
      });
    });

    // Never let Preferences hydration hang app boot
    var guarded =
      typeof setTimeout === 'function'
        ? Promise.race([
            work,
            new Promise(function (resolve) {
              setTimeout(function () {
                resolve(getAllSettings());
              }, 1800);
            }),
          ]).catch(function () {
            return getAllSettings();
          })
        : work.catch(function () {
            return getAllSettings();
          });

    _readyPromise = guarded;
    return guarded;
  }

  function isValidExecUrl(raw) {
    try {
      var u = new URL(String(raw || '').trim());
      return u.protocol === 'https:' && /^([a-z0-9-]+\.)?script\.google\.com$/i.test(u.hostname);
    } catch (_err) {
      return false;
    }
  }

  function isValidHttpsUrl(raw) {
    try {
      var u = new URL(String(raw || '').trim());
      return u.protocol === 'https:' && Boolean(u.hostname);
    } catch (_err) {
      return false;
    }
  }

  function getConfig() {
    var execUrl = readSetting(STORAGE_KEYS.EXEC_URL);
    var apiKey = readSetting(STORAGE_KEYS.API_KEY);
    var effectiveUrl = execUrl || (!isNativeAndroid() ? DEFAULT_PUBLIC_EXEC_URL : '');
    return {
      execUrl: effectiveUrl,
      apiKey: apiKey,
      configured: isValidExecUrl(effectiveUrl),
    };
  }

  function saveConfig(execUrl, apiKey) {
    var cleanUrl = String(execUrl || '').trim();
    var cleanKey = apiKey === null || apiKey === undefined ? '' : String(apiKey).trim();
    if (cleanUrl && !isValidExecUrl(cleanUrl)) {
      throw new Error('Enter a valid https://script.google.com/macros/s/.../exec URL.');
    }
    writeSetting(STORAGE_KEYS.EXEC_URL, cleanUrl);
    writeSetting(STORAGE_KEYS.API_KEY, cleanKey);
    return getConfig();
  }

  function clearConfig() {
    writeSetting(STORAGE_KEYS.EXEC_URL, '');
    writeSetting(STORAGE_KEYS.API_KEY, '');
    return getConfig();
  }

  function getProxyConfig() {
    var proxyUrl = readSetting(STORAGE_KEYS.PROXY_URL).replace(/\/+$/, '');
    var proxyToken = readSetting(STORAGE_KEYS.PROXY_TOKEN);
    return {
      proxyUrl: proxyUrl,
      proxyToken: proxyToken,
      hasToken: Boolean(proxyToken),
      configured: Boolean(isValidHttpsUrl(proxyUrl) && proxyToken),
    };
  }

  function saveProxyConfig(proxyUrl, proxyToken) {
    var cleanUrl = String(proxyUrl || '').trim().replace(/\/+$/, '');
    var cleanToken = proxyToken === null || proxyToken === undefined ? '' : String(proxyToken).trim();
    if (cleanUrl && !isValidHttpsUrl(cleanUrl)) {
      throw new Error('Enter a valid HTTPS Cloudflare Worker URL.');
    }
    writeSetting(STORAGE_KEYS.PROXY_URL, cleanUrl);
    writeSetting(STORAGE_KEYS.PROXY_TOKEN, cleanToken);
    return getProxyConfig();
  }

  function clearProxyConfig() {
    writeSetting(STORAGE_KEYS.PROXY_URL, '');
    writeSetting(STORAGE_KEYS.PROXY_TOKEN, '');
    return getProxyConfig();
  }

  function getTmdbKey() {
    return readSetting(STORAGE_KEYS.TMDB_API_KEY);
  }

  function saveTmdbKey(tmdbKey) {
    return writeSetting(STORAGE_KEYS.TMDB_API_KEY, tmdbKey);
  }

  function clearTmdbKey() {
    return writeSetting(STORAGE_KEYS.TMDB_API_KEY, '');
  }

  function getSessionToken() {
    return readSetting(STORAGE_KEYS.SESSION_TOKEN);
  }

  function getUserProfile() {
    var raw = readSetting(STORAGE_KEYS.USER_PROFILE);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (parsed.role === 'admin') {
        parsed.sheetName = 'Anime Watchlist';
        parsed.status = 'Active';
      }
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  function getSession() {
    var token = getSessionToken();
    var user = getUserProfile();
    return {
      sessionToken: token,
      user: user,
      hasSession: Boolean(token),
      isAdmin: Boolean(user && user.role === 'admin'),
    };
  }

  function saveSession(token, user) {
    var cleanToken = String(token || '').trim();
    var normalizedUser = user && typeof user === 'object' ? Object.assign({}, user) : null;
    if (normalizedUser && normalizedUser.role === 'admin') {
      normalizedUser.sheetName = 'Anime Watchlist';
      normalizedUser.status = 'Active';
    }
    writeSetting(STORAGE_KEYS.SESSION_TOKEN, cleanToken);
    writeSetting(STORAGE_KEYS.USER_PROFILE, normalizedUser ? JSON.stringify(normalizedUser) : '');
    return getSession();
  }

  function clearSession() {
    writeSetting(STORAGE_KEYS.SESSION_TOKEN, '');
    writeSetting(STORAGE_KEYS.USER_PROFILE, '');
    return getSession();
  }

  function getEffectiveAuthExecUrl(overrideUrl) {
    var clean = String(overrideUrl || '').trim();
    if (isValidExecUrl(clean)) return clean;
    var cfg = getConfig();
    if (cfg.configured) return cfg.execUrl;
    return DEFAULT_PUBLIC_EXEC_URL;
  }

  function getAllSettings() {
    var cfg = getConfig();
    var proxy = getProxyConfig();
    var session = getSession();
    return {
      execUrl: cfg.execUrl,
      apiKey: cfg.apiKey,
      configured: cfg.configured,
      proxyUrl: proxy.proxyUrl,
      proxyToken: proxy.proxyToken,
      proxyConfigured: proxy.configured,
      tmdbApiKey: getTmdbKey(),
      hasSession: session.hasSession,
      user: session.user,
    };
  }

  function isNativeAndroid() {
    var cap = getCapacitor();
    if (!cap) return false;
    try {
      if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
      if (typeof cap.getPlatform === 'function') return cap.getPlatform() === 'android';
    } catch (_err) {}
    return Boolean(getPlugin('CapacitorHttp') && global && global.androidBridge);
  }

  function buildRequestPayload(fnName, args, apiKey, sessionToken) {
    var argList = Array.isArray(args) ? args : [];
    var payload = {
      action: String(fnName || '').trim(),
      args: argList,
    };
    if (argList.length === 1 && argList[0] && typeof argList[0] === 'object' && !Array.isArray(argList[0])) {
      var obj = argList[0];
      Object.keys(obj).forEach(function (k) {
        if (k !== 'action' && k !== 'args' && payload[k] === undefined) {
          payload[k] = obj[k];
        }
      });
    }
    if (sessionToken) {
      payload.sessionToken = sessionToken;
    }
    if (apiKey) {
      payload.apiKey = apiKey;
    }
    return payload;
  }

  function parseResponseData(rawData, statusCode, finalUrl, execUrl) {
    var text = typeof rawData === 'string' ? rawData : '';
    var data = rawData && typeof rawData === 'object' ? rawData : null;

    if (!data && text) {
      var trimmed = text.trim();
      var lower = trimmed.toLowerCase();
      if (
        String(finalUrl || '').toLowerCase().indexOf('accounts.google.com') !== -1 ||
        lower.indexOf('servicelogin') !== -1 ||
        (lower.indexOf('<title>sign in') !== -1 && lower.indexOf('google') !== -1)
      ) {
        throw new Error(
          'Apps Script returned a Google Sign-In page. Redeploy the Web App with "Execute as: Me" and "Who has access: Anyone" (protected by MOBILE_API_KEY).'
        );
      }
      if (trimmed.charAt(0) === '<') {
        if (String(execUrl || '').replace(/\/+$/, '').slice(-4) === '/dev') {
          throw new Error('URL ends with /dev. Use your deployed /exec Web App URL.');
        }
        throw new Error('Apps Script returned HTML (HTTP ' + (statusCode || 200) + ') instead of JSON. Check your /exec URL and deployment.');
      }
      try {
        data = JSON.parse(trimmed);
      } catch (_parseErr) {
        throw new Error('Invalid JSON response from Apps Script (HTTP ' + (statusCode || 200) + ').');
      }
    }

    if (!data || typeof data !== 'object') {
      throw new Error('Empty or invalid response from Apps Script (HTTP ' + (statusCode || 200) + ').');
    }

    var effectiveStatus = Number(data.status_code || statusCode || 200);
    if (data.ok === false || data.success === false) {
      var errMsg = String(data.error || 'Apps Script request failed.');
      var errCode = String(data.code || data.error_code || '');
      if (effectiveStatus === 401 || effectiveStatus === 403 || errCode === 'blocked') {
        var authErr = new Error('Auth failed (' + effectiveStatus + '): ' + errMsg + ' Check MOBILE_API_KEY in ⚙ Settings.');
        authErr.statusCode = effectiveStatus;
        authErr.code = errCode || (effectiveStatus === 403 ? 'forbidden' : 'unauthorized');
        var isInvalidSession =
          errCode === 'blocked' ||
          errCode === 'session_expired' ||
          errCode === 'session_invalid' ||
          (errCode === 'unauthorized' && /session|sign in/i.test(errMsg)) ||
          /session invalid|revoked|expired/i.test(errMsg);
        if (isInvalidSession) {
          authErr.message = errMsg;
          // Clear ONLY local sessionToken/userProfile; keep /exec, proxyUrl, proxyToken, and tmdbApiKey strictly intact
          clearSession();
        }
        if (global && typeof global.__omniverseOnAuthError === 'function') {
          try {
            global.__omniverseOnAuthError(authErr);
          } catch (_cbErr) {}
        }
        throw authErr;
      }
      var appErr = new Error(errMsg);
      appErr.statusCode = effectiveStatus;
      appErr.code = errCode;
      throw appErr;
    }
    if (statusCode >= 400) {
      throw new Error('Apps Script HTTP ' + statusCode + ': ' + (data.error || 'Request failed.'));
    }
    return data;
  }

  function getHeaderCaseInsensitive(headers, targetKey) {
    if (!headers || typeof headers !== 'object') return '';
    var lowerTarget = String(targetKey || '').toLowerCase();
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i]).toLowerCase() === lowerTarget) {
        return String(headers[keys[i]] || '').trim();
      }
    }
    return '';
  }

  function requestViaCapacitorHttp(httpPlugin, url, headers, bodyObj, timeoutMs) {
    function followRedirect(res, currentUrl, hop) {
      var status = Number(res && res.status ? res.status : 0);
      var loc = getHeaderCaseInsensitive(res && res.headers, 'location');
      if (status >= 300 && status < 400 && loc && hop < 5) {
        var nextUrl = loc;
        try {
          nextUrl = new URL(loc, currentUrl).toString();
        } catch (_e) {}
        return httpPlugin
          .request({
            url: nextUrl,
            method: 'GET',
            headers: { Accept: 'application/json' },
            disableRedirects: true,
            connectTimeout: timeoutMs,
            readTimeout: timeoutMs,
          })
          .then(function (nextRes) {
            return followRedirect(nextRes, nextUrl, hop + 1);
          });
      }
      return res;
    }

    return httpPlugin
      .request({
        url: url,
        method: 'POST',
        headers: headers,
        data: bodyObj,
        disableRedirects: true,
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      })
      .then(function (res) {
        return followRedirect(res, url, 0);
      });
  }

  function getUnpatchedFetch(explicitFetchFn) {
    if (explicitFetchFn) return explicitFetchFn;
    if (global && typeof global.CapacitorWebFetch === 'function') {
      return global.CapacitorWebFetch.bind(global);
    }
    if (global && typeof global.fetch === 'function') {
      return global.fetch.bind(global);
    }
    return null;
  }

  function formatNetworkError(err, action) {
    var raw = err && err.message ? String(err.message) : String(err || 'Network error');
    if (/load failed|failed to fetch|networkerror|network request failed/i.test(raw)) {
      var ctx = action ? ' (' + action + ')' : '';
      return new Error(
        'Network/CORS error reaching Apps Script' +
          ctx +
          ': ' +
          raw +
          '. Check internet access, ad blockers / Private Relay, and that the Web App is deployed as "Execute as: Me" / "Who has access: Anyone".'
      );
    }
    return err instanceof Error ? err : new Error(raw);
  }

  function requestViaFetch(fetchFn, url, headers, bodyObj) {
    // Strictly CORS-simple headers only so iOS Safari never triggers an OPTIONS preflight
    // against Google Apps Script /exec (sessionToken & apiKey travel inside the JSON body).
    var fetchHeaders = {
      'Content-Type': 'text/plain;charset=utf-8',
    };
    return fetchFn(url, {
      method: 'POST',
      headers: fetchHeaders,
      body: JSON.stringify(bodyObj),
      redirect: 'follow',
    })
      .then(function (resp) {
        return resp.text().then(function (txt) {
          return {
            status: resp.status,
            url: resp.url || url,
            data: txt,
          };
        });
      })
      .catch(function (err) {
        try {
          if (global && global.console && typeof global.console.error === 'function') {
            global.console.error('[MobileApiClient] fetch failed', bodyObj && bodyObj.action, url, err);
          }
        } catch (_logErr) {}
        throw formatNetworkError(err, bodyObj && bodyObj.action);
      });
  }

  /* ============================================================================
   * HLS & Media Request Resolution + CapacitorHttp Bypass
   * ============================================================================ */
  function unwrapCapacitorInterceptorUrl(rawUrl) {
    var s = String(rawUrl || '').trim();
    if (!s) return s;
    try {
      var u = new URL(s);
      if (u.pathname.indexOf('/_capacitor_http_interceptor_') !== -1) {
        var inner = u.searchParams.get('u');
        if (inner) return inner;
      }
    } catch (_err) {}
    return s;
  }

  function isMediaRequestUrl(rawUrl) {
    var unwrapped = unwrapCapacitorInterceptorUrl(rawUrl);
    if (!unwrapped) return false;
    var lower = unwrapped.toLowerCase();
    if (/\.(m3u8|ts|m4s|m4a|mp4|webm|vtt|srt|key)(\?|#|$)/i.test(lower)) return true;
    try {
      var u = new URL(unwrapped);
      var proxy = getProxyConfig();
      if (proxy.proxyUrl) {
        var pu = new URL(proxy.proxyUrl);
        if (u.origin === pu.origin) return true;
      }
      if (/\.workers\.dev$/i.test(u.hostname) && u.searchParams.has('url')) return true;
    } catch (_err) {}
    return false;
  }

  function installMediaFetchBypass() {
    if (!global || typeof global.CapacitorWebFetch !== 'function' || typeof global.fetch !== 'function') {
      return false;
    }
    if (global.fetch.__omniverseMediaBypass) return true;
    var patchedFetch = global.fetch;
    var nativeWebFetch = global.CapacitorWebFetch.bind(global);
    var wrappedFetch = function (resource, options) {
      var rawUrl =
        typeof resource === 'string'
          ? resource
          : resource && typeof resource.url === 'string'
          ? resource.url
          : '';
      if (rawUrl && isMediaRequestUrl(rawUrl)) {
        var cleanUrl = unwrapCapacitorInterceptorUrl(rawUrl);
        if (typeof resource === 'string') {
          return nativeWebFetch(cleanUrl, options);
        }
        return nativeWebFetch(cleanUrl || resource, options);
      }
      return patchedFetch(resource, options);
    };
    wrappedFetch.__omniverseMediaBypass = true;
    global.fetch = wrappedFetch;
    return true;
  }

  function buildWorkerProxyUrl(targetUrl, opts) {
    var cleanTarget = String(targetUrl || '').trim();
    var proxyUrl = String((opts && opts.proxyUrl) || '').trim().replace(/\/+$/, '');
    var proxyToken = String((opts && opts.proxyToken) || '').trim();
    if (!cleanTarget || !isValidHttpsUrl(proxyUrl) || !proxyToken) {
      return cleanTarget;
    }
    try {
      var targetParsed = new URL(cleanTarget);
      var workerParsed = new URL(proxyUrl);
      if (targetParsed.origin === workerParsed.origin && targetParsed.pathname === workerParsed.pathname) {
        if (!targetParsed.searchParams.get('token')) {
          targetParsed.searchParams.set('token', proxyToken);
        }
        return targetParsed.toString();
      }
      workerParsed.search = '';
      workerParsed.searchParams.set('url', cleanTarget);
      if (opts && opts.referer) workerParsed.searchParams.set('referer', opts.referer);
      if (opts && opts.origin) workerParsed.searchParams.set('origin', opts.origin);
      workerParsed.searchParams.set('token', proxyToken);
      return workerParsed.toString();
    } catch (_err) {
      return cleanTarget;
    }
  }

  function resolveHlsRequestUrl(reqUrl, opts) {
    var o = opts || {};
    var clean = unwrapCapacitorInterceptorUrl(reqUrl);
    if (!clean) return clean;

    var storedProxy = getProxyConfig();
    var proxyUrl = String(o.proxyUrl !== undefined ? o.proxyUrl : storedProxy.proxyUrl || '').trim().replace(/\/+$/, '');
    var proxyToken = String(o.proxyToken !== undefined ? o.proxyToken : storedProxy.proxyToken || '').trim();
    var upstreamBase = String(o.upstreamBaseUrl || o.sourceUrl || '').trim();

    var loc = global && global.location ? global.location : null;
    var locOrigin = String(o.appOrigin || (loc && loc.origin) || '').trim();
    var locPathname = String(o.appPathname || (loc && loc.pathname) || '/').trim();
    var locBaseDir = locOrigin
      ? locOrigin + (locPathname.endsWith('/') ? locPathname : locPathname.replace(/[^/]*$/, ''))
      : '';

    var resolved = clean;
    if (upstreamBase && isValidHttpsUrl(upstreamBase)) {
      var parsedReq = null;
      try {
        parsedReq = new URL(clean, upstreamBase);
      } catch (_err) {}

      if (parsedReq) {
        var reqIsLocalAppOrigin =
          parsedReq.hostname === 'localhost' ||
          parsedReq.hostname === '127.0.0.1' ||
          (locOrigin && parsedReq.origin === locOrigin);

        if (reqIsLocalAppOrigin) {
          var relRef = '';
          if (locBaseDir && clean.indexOf(locBaseDir) === 0) {
            relRef = clean.slice(locBaseDir.length);
          } else if (clean.indexOf(parsedReq.origin + '/') === 0) {
            relRef = clean.slice(parsedReq.origin.length + 1);
          } else {
            relRef = parsedReq.pathname.replace(/^\/+/, '') + parsedReq.search + parsedReq.hash;
          }
          try {
            resolved = new URL(relRef || '.', upstreamBase).toString();
          } catch (_e2) {
            resolved = parsedReq.toString();
          }
        } else {
          resolved = parsedReq.toString();
        }
      }
    }

    if (proxyUrl && proxyToken && /^https:\/\//i.test(resolved)) {
      return buildWorkerProxyUrl(resolved, {
        proxyUrl: proxyUrl,
        proxyToken: proxyToken,
        referer: o.referer || '',
        origin: o.origin || '',
      });
    }
    return resolved;
  }

  function extractUpstreamFromProxyUrl(maybeProxyUrl) {
    try {
      var u = new URL(String(maybeProxyUrl || '').trim());
      var inner = u.searchParams.get('url');
      if (inner && /^https:\/\//i.test(inner)) return inner;
    } catch (_err) {}
    return '';
  }

  function createHlsConfig(opts) {
    var o = opts || {};
    var storedProxy = getProxyConfig();
    var proxyUrl = String(o.proxyUrl !== undefined ? o.proxyUrl : storedProxy.proxyUrl || '').trim().replace(/\/+$/, '');
    var proxyToken = String(o.proxyToken !== undefined ? o.proxyToken : storedProxy.proxyToken || '').trim();
    var stateTracker = {
      sourceUrl: String(o.sourceUrl || '').trim(),
      upstreamBaseUrl: String(o.sourceUrl || '').trim(),
      proxyUrl: proxyUrl,
      proxyToken: proxyToken,
      referer: String(o.referer || '').trim(),
      origin: String(o.origin || '').trim(),
      appOrigin: o.appOrigin,
      appPathname: o.appPathname,
    };

    var config = {
      xhrSetup: function (xhr) {
        try {
          xhr.withCredentials = false;
        } catch (_err) {}
      },
    };

    var BaseLoader = o.BaseLoader || (global && global.Hls && global.Hls.DefaultConfig && global.Hls.DefaultConfig.loader);
    if (typeof BaseLoader === 'function') {
      var SafeHlsLoader = function (hlsConfig) {
        BaseLoader.call(this, hlsConfig);
        this._baseLoaderInstance = new BaseLoader(hlsConfig);
      };
      SafeHlsLoader.prototype = Object.create(BaseLoader.prototype);
      SafeHlsLoader.prototype.constructor = SafeHlsLoader;
      SafeHlsLoader.prototype.destroy = function () {
        if (this._baseLoaderInstance && typeof this._baseLoaderInstance.destroy === 'function') {
          this._baseLoaderInstance.destroy();
        }
        if (typeof BaseLoader.prototype.destroy === 'function') {
          BaseLoader.prototype.destroy.call(this);
        }
      };
      SafeHlsLoader.prototype.abort = function () {
        if (this._baseLoaderInstance && typeof this._baseLoaderInstance.abort === 'function') {
          this._baseLoaderInstance.abort();
        }
      };
      SafeHlsLoader.prototype.load = function (context, loaderConfig, callbacks) {
        var ctx = context || {};
        var rewrittenUrl = resolveHlsRequestUrl(ctx.url, stateTracker);
        ctx.url = rewrittenUrl;

        // If CapacitorHttp patched window.XMLHttpRequest, temporarily run loader using unpatched XHR
        var patchedXhr = global ? global.XMLHttpRequest : null;
        var capWebXhrCtor =
          global && global.CapacitorWebXMLHttpRequest && typeof global.CapacitorWebXMLHttpRequest.constructor === 'function'
            ? global.CapacitorWebXMLHttpRequest.constructor
            : null;

        var wrappedCallbacks = Object.assign({}, callbacks || {}, {
          onSuccess: function (response, stats, successCtx, networkDetails) {
            if (response && typeof response === 'object') {
              var respUrl = unwrapCapacitorInterceptorUrl(response.url || '');
              var isLocalResp = false;
              try {
                if (respUrl) {
                  var ru = new URL(respUrl);
                  isLocalResp =
                    ru.hostname === 'localhost' ||
                    ru.hostname === '127.0.0.1' ||
                    Boolean(global && global.location && ru.origin === global.location.origin && !isMediaRequestUrl(respUrl));
                }
              } catch (_err) {}
              if (!respUrl || isLocalResp) {
                response.url = rewrittenUrl;
              } else {
                response.url = respUrl;
              }
              if (successCtx && (successCtx.type === 'manifest' || successCtx.type === 'level')) {
                var extracted = extractUpstreamFromProxyUrl(response.url) || response.url;
                if (/^https:\/\//i.test(extracted)) {
                  stateTracker.upstreamBaseUrl = extracted;
                }
              }
            }
            if (callbacks && typeof callbacks.onSuccess === 'function') {
              return callbacks.onSuccess(response, stats, successCtx, networkDetails);
            }
          },
        });

        var runner = this._baseLoaderInstance || BaseLoader.prototype;
        if (capWebXhrCtor && patchedXhr && patchedXhr !== capWebXhrCtor) {
          global.XMLHttpRequest = capWebXhrCtor;
          try {
            return runner.load.call(this._baseLoaderInstance, ctx, loaderConfig, wrappedCallbacks);
          } finally {
            global.XMLHttpRequest = patchedXhr;
          }
        }
        return runner.load.call(this._baseLoaderInstance, ctx, loaderConfig, wrappedCallbacks);
      };
      config.loader = SafeHlsLoader;
    }

    return config;
  }

  installMediaFetchBypass();

  if (global) {
    global.OMNIVERSE_PUBLIC_EXEC_URL = DEFAULT_PUBLIC_EXEC_URL;
    if (!global.OMNIVERSE_GOOGLE_CLIENT_ID) {
      global.OMNIVERSE_GOOGLE_CLIENT_ID = DEFAULT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    }
  }
  var MobileApiClient = {
    STORAGE_KEYS: STORAGE_KEYS,
    DEFAULT_PUBLIC_EXEC_URL: DEFAULT_PUBLIC_EXEC_URL,
    DEFAULT_PUBLIC_GOOGLE_WEB_CLIENT_ID: DEFAULT_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    isValidExecUrl: isValidExecUrl,
    ready: function () {
      return hydratePreferences(false);
    },
    hydratePreferences: hydratePreferences,
    getConfig: getConfig,
    saveConfig: saveConfig,
    clearConfig: clearConfig,
    getSession: getSession,
    getSessionToken: getSessionToken,
    getUserProfile: getUserProfile,
    saveSession: saveSession,
    clearSession: clearSession,
    hasSession: function () {
      return Boolean(getSessionToken());
    },
    getProxyConfig: getProxyConfig,
    saveProxyConfig: saveProxyConfig,
    clearProxyConfig: clearProxyConfig,
    getTmdbKey: getTmdbKey,
    saveTmdbKey: saveTmdbKey,
    clearTmdbKey: clearTmdbKey,
    getAllSettings: getAllSettings,
    isConfigured: function () {
      return getConfig().configured;
    },
    isMediaRequestUrl: isMediaRequestUrl,
    unwrapCapacitorInterceptorUrl: unwrapCapacitorInterceptorUrl,
    resolveHlsRequestUrl: resolveHlsRequestUrl,
    createHlsConfig: createHlsConfig,
    buildRequestPayload: buildRequestPayload,
    invoke: function (fnName, args, opts) {
      var o = opts || {};
      var cfg = getConfig();
      var isPublicAuthCall =
        fnName === 'getAuthConfig' ||
        fnName === 'authGoogleSignIn' ||
        fnName === 'authCompleteOnboarding';
      var execUrl = String(
        o.execUrl !== undefined
          ? o.execUrl
          : isPublicAuthCall || !isNativeAndroid()
          ? getEffectiveAuthExecUrl()
          : cfg.execUrl || ''
      ).trim();
      var sessionToken = String(o.sessionToken !== undefined ? o.sessionToken : getSessionToken() || '').trim();
      var apiKey = String(o.apiKey !== undefined ? o.apiKey : cfg.apiKey || '').trim();
      if (!isValidExecUrl(execUrl)) {
        return Promise.reject(
          new Error('Apps Script /exec URL not configured. Open ⚙ Settings to connect your backend.')
        );
      }
      var bodyObj = buildRequestPayload(fnName, args, apiKey, sessionToken);
      var timeoutMs = Number(o.timeoutMs || 28000);
      var httpPlugin = getPlugin('CapacitorHttp');
      var useNativeHttp = Boolean(httpPlugin && typeof httpPlugin.request === 'function' && (isNativeAndroid() || o.preferCapacitorHttp));

      var headers = {
        Accept: 'application/json',
        'Content-Type': useNativeHttp ? 'application/json' : 'text/plain;charset=utf-8',
      };
      if (sessionToken) {
        headers['X-Session-Token'] = sessionToken;
      }
      if (apiKey) {
        headers['X-Api-Key'] = apiKey;
      }

      var fetchFn = getUnpatchedFetch(o.fetchFn);
      var runFetchFallback = function () {
        if (!fetchFn) {
          return Promise.reject(new Error('No HTTP client (CapacitorHttp or fetch) available.'));
        }
        // Zero custom headers (no X-Session-Token / X-Api-Key / Accept) to prevent CORS OPTIONS preflight on iOS Safari.
        // Apps Script reads sessionToken and apiKey directly from the JSON payload body.
        var fetchHeaders = {
          'Content-Type': 'text/plain;charset=utf-8',
        };
        return requestViaFetch(fetchFn, execUrl, fetchHeaders, bodyObj).then(function (res) {
          return parseResponseData(res.data, res.status, res.url || execUrl, execUrl);
        });
      };

      if (useNativeHttp) {
        return requestViaCapacitorHttp(httpPlugin, execUrl, headers, bodyObj, timeoutMs)
          .then(function (res) {
            return parseResponseData(res.data, res.status, res.url || execUrl, execUrl);
          })
          .catch(function (nativeErr) {
            var msg =
              nativeErr instanceof Error
                ? nativeErr.message
                : String((nativeErr && (nativeErr.message || nativeErr.errorMessage)) || nativeErr || 'Native HTTP request failed.');
            var isAuthOrAppErr = /^Auth failed \((401|403)\)|Apps Script returned a Google Sign-In page/i.test(msg);
            var isTransportOrRedirectErr =
              !isAuthOrAppErr &&
              /timeout|timed out|socket|connect|unable to resolve|unknownhost|ssl|econn|network|empty or invalid response|apps script http 405|apps script http 5\d\d|invalid json|returned html/i.test(
                msg
              );
            if (isTransportOrRedirectErr && fetchFn) {
              return runFetchFallback();
            }
            throw nativeErr instanceof Error ? nativeErr : new Error(msg);
          });
      }

      return runFetchFallback();
    },
    getAuthConfig: function (opts) {
      return this.invoke('getAuthConfig', [], Object.assign({}, opts || {}, { execUrl: getEffectiveAuthExecUrl(opts && opts.execUrl), apiKey: '', sessionToken: '' }));
    },
    signInWithGoogle: function (idToken, opts) {
      return this.invoke(
        'authGoogleSignIn',
        [{ idToken: String(idToken || '').trim() }],
        Object.assign({}, opts || {}, { execUrl: getEffectiveAuthExecUrl(opts && opts.execUrl), apiKey: '', sessionToken: '' })
      ).then(function (res) {
        if (res && res.user && res.user.role === 'admin') {
          res.needsOnboarding = false;
          res.user = Object.assign({}, res.user, {
            role: 'admin',
            status: 'Active',
            sheetName: 'Anime Watchlist',
          });
        }
        if (res && res.ok && !res.needsOnboarding && res.sessionToken) {
          writeSetting(STORAGE_KEYS.EXEC_URL, getEffectiveAuthExecUrl(opts && opts.execUrl));
          saveSession(res.sessionToken, res.user || null);
        }
        return res;
      });
    },
    completeOnboarding: function (idToken, displayName, opts) {
      return this.invoke(
        'authCompleteOnboarding',
        [{ idToken: String(idToken || '').trim(), displayName: String(displayName || '').trim() }],
        Object.assign({}, opts || {}, { execUrl: getEffectiveAuthExecUrl(opts && opts.execUrl), apiKey: '', sessionToken: '' })
      ).then(function (res) {
        if (res && res.user && res.user.role === 'admin') {
          res.needsOnboarding = false;
          res.user = Object.assign({}, res.user, {
            role: 'admin',
            status: 'Active',
            sheetName: 'Anime Watchlist',
          });
        }
        if (res && res.ok && res.sessionToken) {
          writeSetting(STORAGE_KEYS.EXEC_URL, getEffectiveAuthExecUrl(opts && opts.execUrl));
          saveSession(res.sessionToken, res.user || null);
        }
        return res;
      });
    },
    signOut: function (opts) {
      var token = getSessionToken();
      clearSession();
      try {
        var ls = global && global.localStorage;
        if (ls && typeof ls.removeItem === 'function') {
          [
            'omniverse_bootstrap_cache_v1',
            'omniverse_movies_bootstrap_cache_v1',
            'omniverse:bootstrap:v1',
            'omniverse:movies:bootstrap:v1',
            'omniverse_active_tab',
            'omniverse_sheet_name',
          ].forEach(function (k) { ls.removeItem(k); });
        }
      } catch (_lsErr) {}
      if (!token) return Promise.resolve({ ok: true });
      return this.invoke(
        'authSignOut',
        [],
        Object.assign({}, opts || {}, { execUrl: getEffectiveAuthExecUrl(opts && opts.execUrl), sessionToken: token, apiKey: '' })
      ).catch(function () {
        return { ok: true };
      });
    },
    listAppUsers: function (opts) {
      return this.invoke('listAppUsers', [], opts);
    },
    setUserAccessStatus: function (gmail, status, opts) {
      return this.invoke('setUserAccessStatus', [gmail, status], opts);
    },
    setUserProxyAccess: function (gmail, allowed, opts) {
      return this.invoke('setUserProxyAccess', [gmail, Boolean(allowed)], opts);
    },
    forceSignOutUser: function (gmail, opts) {
      return this.invoke('forceSignOutUser', [gmail], opts);
    },
    peekUserWatchlist: function (gmail, opts) {
      return this.invoke('peekUserWatchlist', [gmail], opts);
    },
    getAdminActivityFeed: function (opts) {
      return this.invoke('getAdminActivityFeed', [], opts);
    },
    testConnection: function (execUrlOverride, apiKeyOverride, opts) {
      var cfg = getConfig();
      var targetUrl = String(execUrlOverride !== undefined ? execUrlOverride : cfg.execUrl || '').trim();
      var targetKey = String(apiKeyOverride !== undefined ? apiKeyOverride : cfg.apiKey || '').trim();
      if (!isValidExecUrl(targetUrl)) {
        return Promise.reject(new Error('Enter a valid https://script.google.com/macros/s/.../exec URL first.'));
      }
      return this.invoke('runBackendDiagnostics', [], Object.assign({}, opts || {}, { execUrl: targetUrl, apiKey: targetKey })).then(
        function (res) {
          return {
            ok: true,
            status: res.status || 'healthy',
            sheetName: (res.sheet && res.sheet.tab_name) || 'Anime Watchlist',
            totalSlots: (res.capacity && res.capacity.total_slots) || 69,
            usedSlots: (res.capacity && res.capacity.used_slots) || 0,
            proxyConfigured: Boolean(res.watch_proxy && res.watch_proxy.configured),
            raw: res,
          };
        }
      );
    },
  };

  // Start hydrating native Preferences immediately on load
  (function runOneTimeStaleTabCacheCleanup() {
    try {
      if (global && global.navigator && global.navigator.onLine === false) return;
      var ls = global && global.localStorage;
      if (!ls || ls.getItem('omniverse_auth_route_reset_v2') === '1') return;
      // Preserve /exec, proxy URL, PROXY_TOKEN, and TMDB_API_KEY strictly untouched
      var staleTab = Boolean(ls.getItem('omniverse_active_tab') || ls.getItem('omniverse_sheet_name'));
      ls.removeItem('omniverse_active_tab');
      ls.removeItem('omniverse_sheet_name');
      var profRaw = ls.getItem(STORAGE_KEYS.USER_PROFILE) || '';
      var profStale = false;
      if (profRaw) {
        try {
          var prof = JSON.parse(profRaw);
          profStale = Boolean(prof && ((prof.role && prof.role !== 'admin') || /^Watchlist_/i.test(String(prof.sheetName || ''))));
        } catch (_pe) { profStale = true; }
      }
      [
        'omniverse_bootstrap_cache_v1',
        'omniverse_movies_bootstrap_cache_v1',
        'omniverse:bootstrap:v1',
        'omniverse:movies:bootstrap:v1',
      ].forEach(function (k) {
        var raw = ls.getItem(k);
        if (!raw) return;
        if (staleTab || profStale) { ls.removeItem(k); return; }
        try {
          var parsed = JSON.parse(raw);
          var cu = parsed && (parsed.user || (parsed.data && parsed.data.user));
          if ((cu && cu.role && cu.role !== 'admin') || (cu && /^Watchlist_/i.test(String(cu.sheetName || '')))) {
            ls.removeItem(k);
          }
        } catch (_ce) {}
      });
      ls.setItem('omniverse_auth_route_reset_v2', '1');
    } catch (_e) {}
  })();
  void hydratePreferences(false);

  var _backListenerHandle = null;
  var _backHandlers = null;
  var _lastKnownStatusBarDp = 36;
  var _statusBarHiddenByFs = false;

  function applyStatusBarCssVars(topDp, bottomDp, barVisible) {
    var docEl = global && global.document && global.document.documentElement ? global.document.documentElement : null;
    if (!docEl || !docEl.style || typeof docEl.style.setProperty !== 'function') {
      return 0;
    }
    var visible = barVisible !== false && !_statusBarHiddenByFs;
    var numericTop = Number(topDp);
    if (visible && Number.isFinite(numericTop) && numericTop > 0) {
      _lastKnownStatusBarDp = Math.round(numericTop);
    }
    var appliedTop = visible
      ? Number.isFinite(numericTop) && numericTop >= 0
        ? Math.round(numericTop)
        : _lastKnownStatusBarDp
      : 0;

    if (visible) {
      docEl.removeAttribute('data-status-bar-hidden');
    } else {
      docEl.setAttribute('data-status-bar-hidden', 'true');
    }
    docEl.style.setProperty('--status-bar-height', appliedTop + 'px');

    var numericBottom = Number(bottomDp);
    if (!visible) {
      docEl.style.setProperty('--nav-bar-height', '0px');
    } else if (Number.isFinite(numericBottom) && numericBottom >= 0) {
      docEl.style.setProperty('--nav-bar-height', Math.round(numericBottom) + 'px');
    }
    return appliedTop;
  }

  function syncStatusBarInset() {
    var nativeBridge = global && global.OmniverseAndroid ? global.OmniverseAndroid : null;
    if (nativeBridge && typeof nativeBridge.getStatusBarHeight === 'function') {
      try {
        var measured = typeof nativeBridge.hasMeasuredInsets === 'function' ? Boolean(nativeBridge.hasMeasuredInsets()) : true;
        var visible = typeof nativeBridge.isStatusBarVisible === 'function' ? Boolean(nativeBridge.isStatusBarVisible()) : true;
        var bottomDp = typeof nativeBridge.getBottomInsetHeight === 'function' ? Number(nativeBridge.getBottomInsetHeight()) : 0;
        var topDp = Number(nativeBridge.getStatusBarHeight());
        if (measured) {
          return applyStatusBarCssVars(topDp, bottomDp, visible);
        }
      } catch (_err) {}
    }
    if (isNativeAndroid()) {
      return applyStatusBarCssVars(_statusBarHiddenByFs ? 0 : _lastKnownStatusBarDp, 0, !_statusBarHiddenByFs);
    }
    return applyStatusBarCssVars(0, 0, true);
  }

  global.__omniverseApplyNativeInsets = function (topDp, bottomDp, barVisible) {
    return applyStatusBarCssVars(topDp, bottomDp, barVisible);
  };

  syncStatusBarInset();
  if (global && typeof global.addEventListener === 'function') {
    global.addEventListener('DOMContentLoaded', syncStatusBarInset);
    global.addEventListener('resize', syncStatusBarInset);
    global.addEventListener('orientationchange', function () {
      syncStatusBarInset();
      if (typeof setTimeout === 'function') setTimeout(syncStatusBarInset, 120);
    });
  }

  var MobileNativeUX = {
    isNativeMobile: isNativeAndroid,
    syncStatusBarInset: syncStatusBarInset,
    enterLandscapeFullscreen: function () {
      _statusBarHiddenByFs = true;
      applyStatusBarCssVars(0, 0, false);
      var nativeBridge = global && global.OmniverseAndroid ? global.OmniverseAndroid : null;
      if (nativeBridge && typeof nativeBridge.setImmersiveFullscreen === 'function') {
        try {
          nativeBridge.setImmersiveFullscreen(true);
        } catch (_err) {}
      }
      var orientationPlugin = getPlugin('ScreenOrientation');
      var statusBarPlugin = getPlugin('StatusBar');
      var orientPromise = Promise.resolve(false);
      if (orientationPlugin && typeof orientationPlugin.lock === 'function') {
        try {
          orientPromise = Promise.resolve(orientationPlugin.lock({ orientation: 'landscape' }))
            .then(function () {
              return true;
            })
            .catch(function () {
              return false;
            });
        } catch (_err) {
          orientPromise = Promise.resolve(false);
        }
      }
      if (statusBarPlugin && typeof statusBarPlugin.hide === 'function') {
        try {
          Promise.resolve(statusBarPlugin.hide()).catch(function () {});
        } catch (_err) {}
      }
      return orientPromise;
    },
    exitLandscapeFullscreen: function () {
      _statusBarHiddenByFs = false;
      var nativeBridge = global && global.OmniverseAndroid ? global.OmniverseAndroid : null;
      if (nativeBridge && typeof nativeBridge.setImmersiveFullscreen === 'function') {
        try {
          nativeBridge.setImmersiveFullscreen(false);
        } catch (_err) {}
      }
      var orientationPlugin = getPlugin('ScreenOrientation');
      var statusBarPlugin = getPlugin('StatusBar');
      var orientPromise = Promise.resolve();
      if (orientationPlugin) {
        try {
          if (typeof orientationPlugin.unlock === 'function') {
            orientPromise = Promise.resolve(orientationPlugin.unlock()).catch(function () {
              if (typeof orientationPlugin.lock === 'function') {
                return Promise.resolve(orientationPlugin.lock({ orientation: 'portrait' }))
                  .then(function () {
                    if (typeof orientationPlugin.unlock === 'function') {
                      return orientationPlugin.unlock();
                    }
                  })
                  .catch(function () {});
              }
            });
          }
        } catch (_err) {
          if (typeof orientationPlugin.lock === 'function') {
            try {
              orientPromise = Promise.resolve(orientationPlugin.lock({ orientation: 'portrait' })).catch(function () {});
            } catch (_e2) {}
          }
        }
      }
      if (statusBarPlugin && typeof statusBarPlugin.show === 'function') {
        try {
          Promise.resolve(statusBarPlugin.show())
            .then(function () {
              syncStatusBarInset();
            })
            .catch(function () {});
        } catch (_err) {}
      }
      syncStatusBarInset();
      if (typeof setTimeout === 'function') setTimeout(syncStatusBarInset, 120);
      return orientPromise;
    },
    handleHardwareBack: function () {
      var h = _backHandlers;
      var appPlugin = getPlugin('App');
      if (h) {
        if (typeof h.isFullscreen === 'function' && h.isFullscreen()) {
          if (typeof h.exitFullscreen === 'function') h.exitFullscreen();
          return 'fullscreen';
        }
        if (typeof h.isPlayerOpen === 'function' && h.isPlayerOpen()) {
          if (typeof h.closePlayer === 'function') h.closePlayer();
          return 'player';
        }
        if (typeof h.isAdminConsoleOpen === 'function' && h.isAdminConsoleOpen()) {
          if (typeof h.closeAdminConsole === 'function') return h.closeAdminConsole() || 'admin-console';
          return 'admin-console';
        }
        if (global && global.OmniverseSprintModules && global.OmniverseSprintModules.WatchTogether && typeof global.OmniverseSprintModules.WatchTogether.isOpen === 'function' && global.OmniverseSprintModules.WatchTogether.isOpen()) {
          return global.OmniverseSprintModules.WatchTogether.handleBack() || 'watch-together';
        }
        if (typeof h.isAdminSuiteOpen === 'function' && h.isAdminSuiteOpen()) {
          var sRes = typeof h.closeAdminSuite === 'function' ? h.closeAdminSuite() : 'admin-suite';
          return sRes || 'admin-suite';
        }
        if (global && global.OmniverseSprintModules && global.OmniverseSprintModules.AdminSuite && typeof global.OmniverseSprintModules.AdminSuite.isOpen === 'function' && global.OmniverseSprintModules.AdminSuite.isOpen()) {
          return global.OmniverseSprintModules.AdminSuite.handleBack() || 'admin-suite';
        }
        if (typeof h.isHubOpen === 'function' && h.isHubOpen()) {
          var hRes = typeof h.closeHub === 'function' ? h.closeHub() : 'hub';
          return hRes || 'hub';
        }
        if (global && global.OmniverseSprintModules && global.OmniverseSprintModules.SelfServiceHub && typeof global.OmniverseSprintModules.SelfServiceHub.isOpen === 'function' && global.OmniverseSprintModules.SelfServiceHub.isOpen()) {
          return global.OmniverseSprintModules.SelfServiceHub.handleBack() || 'hub';
        }
        if (typeof h.isOnboardingOpen === 'function' && h.isOnboardingOpen()) {
          if (typeof h.closeOnboarding === 'function') h.closeOnboarding();
          return 'onboarding';
        }
        if (typeof h.isProxyModalOpen === 'function' && h.isProxyModalOpen()) {
          if (typeof h.closeProxyModal === 'function') h.closeProxyModal();
          return 'settings-modal';
        }
        if (typeof h.isFormOpen === 'function' && h.isFormOpen()) {
          if (typeof h.closeForm === 'function') h.closeForm();
          return 'form-modal';
        }
        if (global && global.OmniverseSprintModules && global.OmniverseSprintModules.DiscoverTop10 && typeof global.OmniverseSprintModules.DiscoverTop10.isDetailOpen === 'function' && global.OmniverseSprintModules.DiscoverTop10.isDetailOpen()) {
          return global.OmniverseSprintModules.DiscoverTop10.closeDetail() || 'discover-detail';
        }
        if (typeof h.isDetailOpen === 'function' && h.isDetailOpen()) {
          if (typeof h.closeDetail === 'function') h.closeDetail();
          return 'detail';
        }
        if (typeof h.isSearchOpen === 'function' && h.isSearchOpen()) {
          if (typeof h.closeSearch === 'function') h.closeSearch();
          return 'search';
        }
        // Pop centralized NavStack before jumping straight to Home
        if (global && global.OmniverseSprintModules && global.OmniverseSprintModules.NavStack && typeof global.OmniverseSprintModules.NavStack.size === 'function' && global.OmniverseSprintModules.NavStack.size() > 0) {
          var prevTab = global.OmniverseSprintModules.NavStack.pop();
          if (prevTab === 'hub' && global.OmniverseSprintModules.SelfServiceHub && typeof global.OmniverseSprintModules.SelfServiceHub.openTab === 'function') {
            global.OmniverseSprintModules.SelfServiceHub.openTab();
            return 'navstack:hub';
          }
          var tabBtn = typeof document !== 'undefined' && prevTab ? document.querySelector('[data-tab-btn="' + prevTab + '"]') : null;
          if (tabBtn && typeof tabBtn.click === 'function') {
            tabBtn.click();
            return 'navstack:' + prevTab;
          }
        }
        if (typeof h.canGoBack === 'function' && h.canGoBack() && typeof h.applyBack === 'function') {
          h.applyBack();
          return 'navigate-back';
        }
        if (typeof h.isNonHomeTab === 'function' && h.isNonHomeTab() && typeof h.goHome === 'function') {
          h.goHome();
          return 'home';
        }
      }
      // Double-back-to-exit confirmation toast on root when showExitToast is available
      if (global && global.OmniverseSprintModules && typeof global.OmniverseSprintModules.showExitToast === 'function' && isNativeAndroid()) {
        var nowMs = Date.now();
        if (!this._lastBackExitAt || nowMs - this._lastBackExitAt > 2000) {
          this._lastBackExitAt = nowMs;
          global.OmniverseSprintModules.showExitToast('Swipe back again to exit');
          return 'exit-toast';
        }
        this._lastBackExitAt = 0;
      }
      if (appPlugin && typeof appPlugin.minimizeApp === 'function') {
        appPlugin.minimizeApp();
        return 'minimize';
      }
      if (appPlugin && typeof appPlugin.exitApp === 'function') {
        appPlugin.exitApp();
        return 'exit';
      }
      return 'noop';
    },
    bindBackButton: function (handlers) {
      _backHandlers = handlers || null;
      var appPlugin = getPlugin('App');
      if (!appPlugin || typeof appPlugin.addListener !== 'function') {
        return Promise.resolve(null);
      }
      if (_backListenerHandle && typeof _backListenerHandle.remove === 'function') {
        try {
          _backListenerHandle.remove();
        } catch (_err) {}
        _backListenerHandle = null;
      }
      var self = this;
      return Promise.resolve(
        appPlugin.addListener('backButton', function () {
          self.handleHardwareBack();
        })
      )
        .then(function (handle) {
          _backListenerHandle = handle;
          return handle;
        })
        .catch(function () {
          return null;
        });
    },
    bindMobileConnectionModal: function (doc, hooks) {
      var d = doc || (typeof document !== 'undefined' ? document : null);
      if (!d) return;
      var urlInp = d.getElementById('mobile-exec-url-input');
      var keyInp = d.getElementById('mobile-api-key-input');
      var feedback = d.getElementById('mobile-conn-feedback');
      var testBtn = d.getElementById('mobile-test-conn-btn');
      var saveBtn = d.getElementById('mobile-save-conn-btn');
      var clearBtn = d.getElementById('mobile-clear-conn-btn');
      var cfg = getConfig();

      if (urlInp) urlInp.value = cfg.execUrl || '';
      if (keyInp) keyInp.value = cfg.apiKey || '';
      if (feedback) {
        feedback.className = cfg.configured ? 'alert-success' : 'hidden';
        feedback.textContent = cfg.configured ? 'Connected /exec URL saved locally.' : '';
      }

      if (testBtn && !testBtn._mobileBound) {
        testBtn._mobileBound = true;
        testBtn.addEventListener('click', function () {
          var u = urlInp ? urlInp.value.trim() : '';
          var k = keyInp ? keyInp.value.trim() : '';
          if (feedback) {
            feedback.className = 'empty-box';
            feedback.textContent = 'Testing Apps Script connection & API key...';
          }
          MobileApiClient.testConnection(u, k)
            .then(function (info) {
              if (feedback) {
                feedback.className = 'alert-success';
                feedback.textContent =
                  '✓ Connected to "' +
                  info.sheetName +
                  '" (' +
                  info.usedSlots +
                  '/' +
                  info.totalSlots +
                  ' slots, status: ' +
                  info.status +
                  ').';
              }
            })
            .catch(function (err) {
              if (feedback) {
                feedback.className = 'alert-error';
                feedback.textContent = err && err.message ? err.message : String(err);
              }
            });
        });
      }

      if (saveBtn && !saveBtn._mobileBound) {
        saveBtn._mobileBound = true;
        saveBtn.addEventListener('click', function () {
          try {
            var u = urlInp ? urlInp.value.trim() : '';
            var k = keyInp ? keyInp.value.trim() : '';
            var saved = saveConfig(u, k);
            if (feedback) {
              feedback.className = saved.configured ? 'alert-success' : 'empty-box';
              feedback.textContent = saved.configured
                ? '✓ Connection saved locally. Syncing watchlist...'
                : 'Connection URL cleared.';
            }
            if (hooks && typeof hooks.pushToast === 'function') {
              hooks.pushToast('success', saved.configured ? 'Mobile backend connection saved.' : 'Mobile connection cleared.');
            }
            if (saved.configured && hooks && typeof hooks.onConnected === 'function') {
              hooks.onConnected();
            }
          } catch (err) {
            if (feedback) {
              feedback.className = 'alert-error';
              feedback.textContent = err && err.message ? err.message : String(err);
            }
          }
        });
      }

      if (clearBtn && !clearBtn._mobileBound) {
        clearBtn._mobileBound = true;
        clearBtn.addEventListener('click', function () {
          clearConfig();
          if (urlInp) urlInp.value = '';
          if (keyInp) keyInp.value = '';
          if (feedback) {
            feedback.className = 'empty-box';
            feedback.textContent = 'Saved /exec URL and MOBILE_API_KEY cleared.';
          }
          if (hooks && typeof hooks.pushToast === 'function') {
            hooks.pushToast('success', 'Mobile connection settings cleared.');
          }
        });
      }
    },
  };

  // Native Android Credential Manager Google Sign-In bridge (avoids WebView 403 disallowed_useragent)
  var _pendingNativeAuth = null;
  global.__omniverseOnNativeGoogleToken = function (idToken, errorMessage) {
    var pending = _pendingNativeAuth;
    _pendingNativeAuth = null;
    if (!pending) return;
    if (pending.timer && typeof clearTimeout === 'function') {
      clearTimeout(pending.timer);
    }
    if (idToken) {
      pending.resolve(String(idToken));
    } else {
      pending.reject(new Error(String(errorMessage || 'Google Sign-In canceled.')));
    }
  };

  if (global && global.OmniverseGoogleAuth && typeof global.OmniverseGoogleAuth.signIn === 'function') {
    global.MobileAuth = {
      isNativeGoogleAuth: true,
      googleSignIn: function (webClientId) {
        return new Promise(function (resolve, reject) {
          if (_pendingNativeAuth && typeof _pendingNativeAuth.reject === 'function') {
            _pendingNativeAuth.reject(new Error('Replaced by a newer Google Sign-In request.'));
          }
          var timer =
            typeof setTimeout === 'function'
              ? setTimeout(function () {
                  if (_pendingNativeAuth && _pendingNativeAuth.resolve === resolve) {
                    _pendingNativeAuth = null;
                    reject(new Error('Google Sign-In timed out.'));
                  }
                }, 90000)
              : null;
          _pendingNativeAuth = { resolve: resolve, reject: reject, timer: timer };
          try {
            global.OmniverseGoogleAuth.signIn(String(webClientId || '').trim());
          } catch (err) {
            if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
            _pendingNativeAuth = null;
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      },
    };
  }

  global.MobileApiClient = MobileApiClient;
  global.MobileNativeUX = MobileNativeUX;
  global.__OmniverseMobileTestHooks = {
    setPluginOverrides: setPluginOverrides,
    parseResponseData: parseResponseData,
    resetStateForTests: resetStateForTests,
    installMediaFetchBypass: installMediaFetchBypass,
  };
})(typeof window !== 'undefined' ? window : globalThis);
