/* ============================================================================
 * Lucifer Omniverse — Capacitor Mobile Bridge
 * - MobileApiClient: replaces google.script.run using CapacitorHttp (with fetch fallback)
 * - MobileNativeUX: YouTube-style Landscape Fullscreen + StatusBar + Hardware Back Button
 * ============================================================================ */
(function (global) {
  'use strict';

  var STORAGE_KEYS = {
    EXEC_URL: 'lucifer_mobile_exec_url',
    API_KEY: 'lucifer_mobile_api_key',
  };

  var _pluginOverrides = null;

  function setPluginOverrides(overrides) {
    _pluginOverrides = overrides || null;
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

  function getStorage() {
    try {
      return global && global.localStorage ? global.localStorage : null;
    } catch (_err) {
      return null;
    }
  }

  function isValidExecUrl(raw) {
    try {
      var u = new URL(String(raw || '').trim());
      return u.protocol === 'https:' && /^([a-z0-9-]+\.)?script\.google\.com$/i.test(u.hostname);
    } catch (_err) {
      return false;
    }
  }

  function getConfig() {
    var ls = getStorage();
    var execUrl = '';
    var apiKey = '';
    try {
      if (ls && typeof ls.getItem === 'function') {
        execUrl = String(ls.getItem(STORAGE_KEYS.EXEC_URL) || '').trim();
        apiKey = String(ls.getItem(STORAGE_KEYS.API_KEY) || '').trim();
      }
    } catch (_err) {}
    return {
      execUrl: execUrl,
      apiKey: apiKey,
      configured: isValidExecUrl(execUrl),
    };
  }

  function saveConfig(execUrl, apiKey) {
    var cleanUrl = String(execUrl || '').trim();
    var cleanKey = apiKey === null || apiKey === undefined ? '' : String(apiKey).trim();
    if (cleanUrl && !isValidExecUrl(cleanUrl)) {
      throw new Error('Enter a valid https://script.google.com/macros/s/.../exec URL.');
    }
    var ls = getStorage();
    if (ls) {
      if (cleanUrl) ls.setItem(STORAGE_KEYS.EXEC_URL, cleanUrl);
      else ls.removeItem(STORAGE_KEYS.EXEC_URL);
      if (cleanKey) ls.setItem(STORAGE_KEYS.API_KEY, cleanKey);
      else ls.removeItem(STORAGE_KEYS.API_KEY);
    }
    return getConfig();
  }

  function clearConfig() {
    var ls = getStorage();
    if (ls) {
      try {
        ls.removeItem(STORAGE_KEYS.EXEC_URL);
        ls.removeItem(STORAGE_KEYS.API_KEY);
      } catch (_err) {}
    }
    return getConfig();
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

  function buildRequestPayload(fnName, args, apiKey) {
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
      if (effectiveStatus === 401 || effectiveStatus === 403) {
        throw new Error('Auth failed (' + effectiveStatus + '): ' + errMsg + ' Check MOBILE_API_KEY in ⚙ Settings.');
      }
      throw new Error(errMsg);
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
    return httpPlugin
      .request({
        url: url,
        method: 'POST',
        headers: headers,
        data: bodyObj,
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      })
      .then(function (res) {
        var status = Number(res && res.status ? res.status : 0);
        var loc = getHeaderCaseInsensitive(res && res.headers, 'location');
        if (status >= 300 && status < 400 && loc) {
          return httpPlugin.request({
            url: loc,
            method: 'GET',
            headers: { Accept: 'application/json' },
            connectTimeout: timeoutMs,
            readTimeout: timeoutMs,
          });
        }
        return res;
      });
  }

  function requestViaFetch(fetchFn, url, headers, bodyObj) {
    // Use text/plain for cross-origin browser fetch fallback to avoid CORS preflight failures on GAS,
    // while keeping X-Api-Key in headers when explicitly provided or tested.
    var fetchHeaders = Object.assign({}, headers);
    return fetchFn(url, {
      method: 'POST',
      headers: fetchHeaders,
      body: JSON.stringify(bodyObj),
      redirect: 'follow',
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        return {
          status: resp.status,
          url: resp.url || url,
          data: txt,
        };
      });
    });
  }

  var MobileApiClient = {
    STORAGE_KEYS: STORAGE_KEYS,
    isValidExecUrl: isValidExecUrl,
    getConfig: getConfig,
    saveConfig: saveConfig,
    clearConfig: clearConfig,
    isConfigured: function () {
      return getConfig().configured;
    },
    buildRequestPayload: buildRequestPayload,
    invoke: function (fnName, args, opts) {
      var o = opts || {};
      var cfg = getConfig();
      var execUrl = String(o.execUrl !== undefined ? o.execUrl : cfg.execUrl || '').trim();
      var apiKey = String(o.apiKey !== undefined ? o.apiKey : cfg.apiKey || '').trim();
      if (!isValidExecUrl(execUrl)) {
        return Promise.reject(
          new Error('Apps Script /exec URL not configured. Open ⚙ Settings to connect your backend.')
        );
      }
      var bodyObj = buildRequestPayload(fnName, args, apiKey);
      var timeoutMs = Number(o.timeoutMs || 28000);
      var httpPlugin = getPlugin('CapacitorHttp');
      var useNativeHttp = Boolean(httpPlugin && typeof httpPlugin.request === 'function' && (isNativeAndroid() || o.preferCapacitorHttp));

      var headers = {
        Accept: 'application/json',
        'Content-Type': useNativeHttp ? 'application/json' : 'text/plain;charset=utf-8',
      };
      if (apiKey) {
        headers['X-Api-Key'] = apiKey;
      }

      if (useNativeHttp) {
        return requestViaCapacitorHttp(httpPlugin, execUrl, headers, bodyObj, timeoutMs).then(function (res) {
          return parseResponseData(res.data, res.status, res.url || execUrl, execUrl);
        });
      }

      var fetchFn = o.fetchFn || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
      if (!fetchFn) {
        return Promise.reject(new Error('No HTTP client (CapacitorHttp or fetch) available.'));
      }
      return requestViaFetch(fetchFn, execUrl, headers, bodyObj).then(function (res) {
        return parseResponseData(res.data, res.status, res.url || execUrl, execUrl);
      });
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

  var _backListenerHandle = null;
  var _backHandlers = null;

  var MobileNativeUX = {
    isNativeMobile: isNativeAndroid,
    enterLandscapeFullscreen: function () {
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
          Promise.resolve(statusBarPlugin.show()).catch(function () {});
        } catch (_err) {}
      }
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
        if (typeof h.isProxyModalOpen === 'function' && h.isProxyModalOpen()) {
          if (typeof h.closeProxyModal === 'function') h.closeProxyModal();
          return 'settings-modal';
        }
        if (typeof h.isFormOpen === 'function' && h.isFormOpen()) {
          if (typeof h.closeForm === 'function') h.closeForm();
          return 'form-modal';
        }
        if (typeof h.isDetailOpen === 'function' && h.isDetailOpen()) {
          if (typeof h.closeDetail === 'function') h.closeDetail();
          return 'detail';
        }
        if (typeof h.isSearchOpen === 'function' && h.isSearchOpen()) {
          if (typeof h.closeSearch === 'function') h.closeSearch();
          return 'search';
        }
        if (typeof h.canGoBack === 'function' && h.canGoBack() && typeof h.applyBack === 'function') {
          h.applyBack();
          return 'navigate-back';
        }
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

  global.MobileApiClient = MobileApiClient;
  global.MobileNativeUX = MobileNativeUX;
  global.__OmniverseMobileTestHooks = {
    setPluginOverrides: setPluginOverrides,
    parseResponseData: parseResponseData,
  };
})(typeof window !== 'undefined' ? window : globalThis);
