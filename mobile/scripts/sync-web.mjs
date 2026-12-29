#!/usr/bin/env node
/**
 * Builds mobile/www/index.html from apps_script/Index.html with Capacitor native hooks:
 * - MobileApiClient transport (CapacitorHttp + fetch fallback) instead of google.script.run
 * - Editable Apps Script /exec URL + MOBILE_API_KEY in ⚙ Settings modal + Settings page
 * - True YouTube-style Landscape Fullscreen via @capacitor/screen-orientation & @capacitor/status-bar
 * - Hardware/gesture Back button routing via @capacitor/app
 * - Local bundled Asta icon assets
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(MOBILE_DIR, '..');
const SRC_HTML = path.join(ROOT_DIR, 'apps_script', 'Index.html');
const OUT_HTML = path.join(MOBILE_DIR, 'www', 'index.html');
const SRC_ICON_192 = path.join(ROOT_DIR, 'pwa', 'icons', 'asta-192.png');
const SRC_ICON_512 = path.join(ROOT_DIR, 'pwa', 'icons', 'asta-512.png');
const SRC_OG_BANNER = path.join(ROOT_DIR, 'pwa', 'icons', 'og-banner.png');
const OUT_ASSETS_DIR = path.join(MOBILE_DIR, 'www', 'assets');
const LIVE_SITE_URL = 'https://lucifertheking9420.github.io/lucifer_omniverse/';
const OG_IMAGE_URL = `${LIVE_SITE_URL}assets/og-banner.png`;
const OG_DESCRIPTION =
  'Personal Anime OTT &amp; Tracker — Top 10 Discover charts, multi-user Leaderboard, and ad-free streaming.';

function replaceOnce(src, target, replacement, label) {
  const idx = src.indexOf(target);
  if (idx === -1) {
    throw new Error(`sync-web.mjs: Anchor not found for "${label}"`);
  }
  return src.slice(0, idx) + replacement + src.slice(idx + target.length);
}

function readAppVersionFromGradle() {
  const gradlePath = path.join(MOBILE_DIR, 'android', 'app', 'build.gradle');
  try {
    const text = fs.readFileSync(gradlePath, 'utf8');
    const codeM = text.match(/^\s*versionCode\s+(\d+)/m);
    const nameM = text.match(/^\s*versionName\s+"([^"]+)"/m);
    return {
      versionCode: codeM ? Number(codeM[1]) : 0,
      versionName: nameM ? String(nameM[1]).replace(/^v/i, '') : '0.0.0',
    };
  } catch {
    return { versionCode: 0, versionName: '0.0.0' };
  }
}

export function buildMobileHtml(rawHtml) {
  let html = rawHtml;
  const appVer = readAppVersionFromGradle();

  // 0. Bake active OTA web bundle version separately from native APK shell version
  html = replaceOnce(
    html,
    '    <meta name="theme-color" content="#000000" />',
    '    <meta name="theme-color" content="#000000" />\n' +
      `    <script>window.__APP_WEB_VERSION__ = ${JSON.stringify(appVer.versionName)}; window.__APP_WEB_CODE__ = ${Number(appVer.versionCode) || 0};</script>`,
    'bake __APP_WEB_VERSION__ and __APP_WEB_CODE__'
  );

  // 1. Local icon assets + title
  html = replaceOnce(
    html,
    '    <link rel="icon" type="image/png" href="https://raw.githubusercontent.com/lucifertheking9420/lucifer_omniverse/main/pwa/icons/asta-192.png" />\n' +
      '    <link rel="apple-touch-icon" href="https://raw.githubusercontent.com/lucifertheking9420/lucifer_omniverse/main/pwa/icons/asta-192.png" />\n' +
      '    <title>Anime Tracker — Lucifer Omniverse</title>',
    '    <link rel="icon" type="image/png" href="./assets/asta-192.png" />\n' +
      '    <link rel="apple-touch-icon" href="./assets/asta-192.png" />\n' +
      '    <title>Lucifer Omniverse</title>\n' +
      `    <meta name="description" content="${OG_DESCRIPTION}" />\n` +
      '    <meta property="og:type" content="website" />\n' +
      '    <meta property="og:site_name" content="Lucifer Omniverse" />\n' +
      `    <meta property="og:url" content="${LIVE_SITE_URL}" />\n` +
      '    <meta property="og:title" content="Lucifer Omniverse" />\n' +
      `    <meta property="og:description" content="${OG_DESCRIPTION}" />\n` +
      `    <meta property="og:image" content="${OG_IMAGE_URL}" />\n` +
      '    <meta property="og:image:type" content="image/png" />\n' +
      '    <meta property="og:image:width" content="1200" />\n' +
      '    <meta property="og:image:height" content="630" />\n' +
      '    <meta property="og:image:alt" content="Lucifer Omniverse — Personal Anime OTT &amp; Tracker" />\n' +
      '    <meta name="twitter:card" content="summary_large_image" />\n' +
      '    <meta name="twitter:title" content="Lucifer Omniverse" />\n' +
      `    <meta name="twitter:description" content="${OG_DESCRIPTION}" />\n` +
      `    <meta name="twitter:image" content="${OG_IMAGE_URL}" />`,
    'head icons & title'
  );

  // 1b. Default Android status-bar CSS fallback in mobile bundle (overridden live by MainActivity/mobile-bridge.js)
  html = replaceOnce(
    html,
    '        --status-bar-height: 0px;\n        --nav-bar-height: 0px;',
    '        --status-bar-height: 36px;\n        --nav-bar-height: 0px;',
    'mobile default status-bar-height CSS fallback'
  );

  // 2. Inject mobile-bridge.js before locally bundled vendor hls.js & core modules
  html = replaceOnce(
    html,
    '    <script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js" async></script>',
    '    <script src="./mobile-bridge.js?v=ios-native-v2"></script>\n    <script src="./vendor/hls.min.js" defer></script>',
    'mobile-bridge script tag'
  );

  // 2b. Inject YouTube-style mobile player CSS (clean non-FS chrome, double-tap seek feedback, smooth touch scrubber)
  html = replaceOnce(
    html,
    '      .player-stage .player-iframe-exit-fs {\n' +
      '        display: none !important;\n' +
      '        position: absolute;\n' +
      '        top: 10px;\n' +
      '        right: 10px;\n' +
      '        z-index: 12;\n' +
      '      }',
    '      body.watch-player-open .bottom-nav,\n' +
      '      body.watch-player-open .nav-fab,\n' +
      '      body.watch-player-open #mini-resume-bar-slot,\n' +
      '      body.watch-player-open #mini-resume-bar {\n' +
      '        display: none !important;\n' +
      '      }\n\n' +
      '      .player-stage:not(.is-fullscreen):not(.is-css-fullscreen):not(.is-css-landscape):not(.is-screen-locked) .player-top-overlay {\n' +
      '        display: none !important;\n' +
      '      }\n\n' +
      '      .player-stage.is-fullscreen .player-top-overlay,\n' +
      '      .player-stage.is-css-fullscreen .player-top-overlay,\n' +
      '      .player-stage.is-css-landscape .player-top-overlay {\n' +
      '        left: 0;\n' +
      '        right: 0;\n' +
      '        top: 0;\n' +
      '        padding: max(10px, var(--safe-top, 0px)) max(14px, env(safe-area-inset-right)) 14px max(14px, env(safe-area-inset-left));\n' +
      '        justify-content: space-between;\n' +
      '        background: linear-gradient(to bottom, rgba(2, 6, 23, 0.88), rgba(2, 6, 23, 0.45) 65%, transparent);\n' +
      '      }\n\n' +
      '      .player-fs-title {\n' +
      '        font-size: 13px;\n' +
      '        font-weight: 800;\n' +
      '        color: #f8fafc;\n' +
      '        white-space: nowrap;\n' +
      '        overflow: hidden;\n' +
      '        text-overflow: ellipsis;\n' +
      '        max-width: 64vw;\n' +
      '        text-shadow: 0 1px 4px rgba(0, 0, 0, 0.75);\n' +
      '      }\n\n' +
      '      .player-stage:not(.is-fullscreen):not(.is-css-fullscreen):not(.is-css-landscape) .player-fs-title,\n' +
      '      .player-stage:not(.is-fullscreen):not(.is-css-fullscreen):not(.is-css-landscape) #ctrl-top-exit-fs-btn {\n' +
      '        display: none !important;\n' +
      '      }\n\n' +
      '      /* Final specificity lock: on iOS Web/PWA Mode A native HLS, hide ALL custom overlays */\n' +
      '      body.ios-native-player-active .player-top-overlay,\n' +
      '      body.ios-native-player-active .player-fs-title,\n' +
      '      body.ios-native-player-active #ctrl-top-exit-fs-btn,\n' +
      '      body.ios-native-player-active #ctrl-audio-btn,\n' +
      '      body.ios-native-player-active #player-controls-bar,\n' +
      '      body.ios-native-player-active #player-center-cluster,\n' +
      '      body.ios-native-player-active #player-gesture-layer,\n' +
      '      body.ios-native-player-active .seek-track-wrap,\n' +
      '      body.ios-native-player-active #player-settings-popover {\n' +
      '        display: none !important;\n' +
      '        visibility: hidden !important;\n' +
      '        pointer-events: none !important;\n' +
      '      }\n\n' +
      '      .seek-track-wrap { height: 24px !important; }\n' +
      '      .seek-slider { height: 24px !important; }\n' +
      '      .seek-slider::-webkit-slider-thumb { width: 16px !important; height: 16px !important; }\n\n' +
      '      .player-stage .player-iframe-exit-fs {\n' +
      '        display: none !important;\n' +
      '        position: absolute;\n' +
      '        top: 10px;\n' +
      '        right: 10px;\n' +
      '        z-index: 12;\n' +
      '      }',
    'mobile YouTube player CSS'
  );

  // 3. Inject Mobile Apps Script Connection UI inside ⚙ Settings modal (#proxy-modal)
  html = replaceOnce(
    html,
    '          <div class="modal-header">\n' +
      '            <div>\n' +
      '              <h2>Ad-Free HLS Proxy Settings</h2>\n' +
      '              <p>Saved in Apps Script PropertiesService • Enables Mode A (hls.js)</p>\n' +
      '            </div>\n' +
      '            <button id="proxy-modal-close" type="button" class="icon-btn" aria-label="Close">✕</button>\n' +
      '          </div>',
    '          <div class="modal-header">\n' +
      '            <div>\n' +
      '              <h2>Settings &amp; Connection</h2>\n' +
      '              <p>Managed automatically • Advanced options for Admin only</p>\n' +
      '            </div>\n' +
      '            <button id="proxy-modal-close" type="button" class="icon-btn" aria-label="Close">✕</button>\n' +
      '          </div>\n' +
      '          <div id="mobile-connection-box" class="form-stack hidden" style="border-bottom:1px solid var(--border);padding-bottom:14px;margin-bottom:14px;">\n' +
      '            <div style="font-size:13px;font-weight:800;color:var(--cyan);">Apps Script Backend (/exec)</div>\n' +
      '            <p class="muted-note" style="margin:0;">Persisted natively on this device • Survives OTA UI updates</p>\n' +
      '            <div id="mobile-conn-feedback" class="hidden"></div>\n' +
      '            <label class="field">\n' +
      '              <span>Apps Script Web App URL (/exec)</span>\n' +
      '              <input id="mobile-exec-url-input" type="url" placeholder="https://script.google.com/macros/s/.../exec" autocomplete="off" />\n' +
      '            </label>\n' +
      '            <label class="field">\n' +
      '              <span>Mobile API Key (MOBILE_API_KEY)</span>\n' +
      '              <input id="mobile-api-key-input" type="password" placeholder="Optional unless MOBILE_API_KEY is set in Script Properties" autocomplete="off" />\n' +
      '            </label>\n' +
      '            <div class="modal-footer">\n' +
      '              <button id="mobile-test-conn-btn" type="button" class="btn-secondary">Test Connection</button>\n' +
      '              <div class="footer-right">\n' +
      '                <button id="mobile-clear-conn-btn" type="button" class="btn-ghost">Clear</button>\n' +
      '                <button id="mobile-save-conn-btn" type="button" class="btn-primary">Save Connection</button>\n' +
      '              </div>\n' +
      '            </div>\n' +
      '          </div>',
    'proxy modal mobile connection section'
  );

  // 4. Wire Reliability.invokeGasWithRetry to MobileApiClient when google.script.run is unavailable
  html = replaceOnce(
    html,
    '                var g = (win && win.google) || (typeof google !== "undefined" ? google : null);\n' +
      '                if (!g || !g.script || !g.script.run) {\n' +
      '                  reject(new Error("google.script.run is unavailable outside Google Apps Script."));\n' +
      '                  return;\n' +
      '                }',
    '                var g = (win && win.google) || (typeof google !== "undefined" ? google : null);\n' +
      '                if (!g || !g.script || !g.script.run) {\n' +
      '                  if (win && win.MobileApiClient && typeof win.MobileApiClient.invoke === "function") {\n' +
      '                    win.MobileApiClient.invoke(fnName, args).then(resolve, reject);\n' +
      '                    return;\n' +
      '                  }\n' +
      '                  reject(new Error("google.script.run is unavailable outside Google Apps Script."));\n' +
      '                  return;\n' +
      '                }',
    'Reliability MobileApiClient invoke'
  );

  // 5. Add Backend Connection card in UserSettings page as well
  html = replaceOnce(
    html,
    "              '<div class=\"panel-card\"><h3>Cache &amp; Proxy</h3>' +",
    "              '<div class=\"panel-card\"><h3>Mobile Backend &amp; Proxy</h3>' +\n" +
      "              '<div class=\"settings-row\" style=\"margin-bottom:10px;\">' +\n" +
      "              '<div><div style=\"font-size:13px;font-weight:700;\">Apps Script /exec Connection</div><div class=\"hero-sub\">' +\n" +
      "              (win && win.MobileApiClient && win.MobileApiClient.isConfigured() ? 'Connected /exec URL configured' : 'Not configured — tap to enter /exec URL &amp; MOBILE_API_KEY') +\n" +
      "              '</div></div>' +\n" +
      "              '<button id=\"settings-open-mobile-conn-btn\" type=\"button\" class=\"btn-chip btn-chip-cyan\">Backend ⚙</button>' +\n" +
      "              '</div>' +",
    'UserSettings mobile connection row'
  );
  html = replaceOnce(
    html,
    '            var proxyBtn = doc.getElementById("settings-open-proxy-btn");\n' +
      '            if (proxyBtn && typeof deps.openProxyModal === "function") {\n' +
      '              proxyBtn.onclick = function () { void deps.openProxyModal(); };\n' +
      '            }',
    '            var proxyBtn = doc.getElementById("settings-open-proxy-btn");\n' +
      '            if (proxyBtn && typeof deps.openProxyModal === "function") {\n' +
      '              proxyBtn.onclick = function () { void deps.openProxyModal(); };\n' +
      '            }\n' +
      '            var mobileConnBtn = doc.getElementById("settings-open-mobile-conn-btn");\n' +
      '            if (mobileConnBtn && typeof deps.openProxyModal === "function") {\n' +
      '              mobileConnBtn.onclick = function () { void deps.openProxyModal(); };\n' +
      '            }',
    'UserSettings bindPage mobile conn button'
  );

  // 6. Wire Capacitor ScreenOrientation + StatusBar inside PlayerFullscreen & PlayerHelpers
  html = replaceOnce(
    html,
    '          async _lockLandscape() {\n' +
      '            try {\n' +
      '              const orientation = window.screen?.orientation;\n' +
      '              const lockFn = orientation?.lock;\n' +
      '              if (typeof lockFn === "function") {\n' +
      '                try {\n' +
      '                  await lockFn.call(orientation, "landscape");\n' +
      '                  return true;\n' +
      '                } catch {\n' +
      '                  try {\n' +
      '                    await lockFn.call(orientation, "landscape-primary");\n' +
      '                    return true;\n' +
      '                  } catch {}\n' +
      '                }\n' +
      '              }\n' +
      '            } catch {}\n' +
      '            return false;\n' +
      '          },\n' +
      '          _unlockOrientation() {\n' +
      '            try {\n' +
      '              window.screen?.orientation?.unlock?.();\n' +
      '            } catch {}\n' +
      '          },',
    '          async _lockLandscape() {\n' +
      '            try {\n' +
      '              if (window.MobileNativeUX && typeof window.MobileNativeUX.enterLandscapeFullscreen === "function") {\n' +
      '                const nativeLocked = await window.MobileNativeUX.enterLandscapeFullscreen();\n' +
      '                if (nativeLocked) return true;\n' +
      '              }\n' +
      '            } catch {}\n' +
      '            try {\n' +
      '              const orientation = window.screen?.orientation;\n' +
      '              const lockFn = orientation?.lock;\n' +
      '              if (typeof lockFn === "function") {\n' +
      '                try {\n' +
      '                  await lockFn.call(orientation, "landscape");\n' +
      '                  return true;\n' +
      '                } catch {\n' +
      '                  try {\n' +
      '                    await lockFn.call(orientation, "landscape-primary");\n' +
      '                    return true;\n' +
      '                  } catch {}\n' +
      '                }\n' +
      '              }\n' +
      '            } catch {}\n' +
      '            return false;\n' +
      '          },\n' +
      '          _unlockOrientation() {\n' +
      '            try {\n' +
      '              if (window.MobileNativeUX && typeof window.MobileNativeUX.exitLandscapeFullscreen === "function") {\n' +
      '                void window.MobileNativeUX.exitLandscapeFullscreen();\n' +
      '              }\n' +
      '            } catch {}\n' +
      '            try {\n' +
      '              window.screen?.orientation?.unlock?.();\n' +
      '            } catch {}\n' +
      '          },',
    'PlayerFullscreen Capacitor orientation & status bar'
  );

  // Ensure enterStageFullscreenWithLock triggers Capacitor ScreenOrientation + StatusBar immediately
  // and expands edge-to-edge without portrait-box clipping when system rotates to landscape
  html = replaceOnce(
    html,
    '              var lockPromise = (nativeOk || hasNativeEl) && fsCtrl._wantsLandscape\n' +
      '                ? fsCtrl._lockLandscape()\n' +
      '                : Promise.resolve(false);\n' +
      '              return lockPromise.then(function (locked) {\n' +
      '                if (!stateObj.player.open || !fsCtrl._pendingFsEnter) return;\n' +
      '                if (fsCtrl.getNativeElement()) fsCtrl._hadNativeFs = true;\n' +
      '                if (!fsCtrl.isPortraitViewport()) {\n' +
      '                  fsCtrl._pendingFsEnter = false;\n' +
      '                  stateObj.player.cssLandscape = false;\n' +
      '                  stateObj.player.cssFullscreen = !(nativeOk && fsCtrl.getNativeElement());\n' +
      '                  fsCtrl.syncUi();\n' +
      '                  return;\n' +
      '                }\n' +
      '                if (!fsCtrl._wantsLandscape) {\n' +
      '                  fsCtrl._pendingFsEnter = false;\n' +
      '                  if (!nativeOk && !fsCtrl.getNativeElement()) fsCtrl.enterCssFallback(false);\n' +
      '                  else fsCtrl.syncUi();\n' +
      '                  return;\n' +
      '                }\n' +
      '                if (nativeOk && locked) {\n' +
      '                  fsCtrl._pendingFsEnter = false;\n' +
      '                  stateObj.player.cssLandscape = false;\n' +
      '                  stateObj.player.cssFullscreen = false;\n' +
      '                  fsCtrl.syncUi();\n' +
      '                  return;\n' +
      '                }\n' +
      '                fsCtrl._schedulePortraitLandscapeFallback(250);\n' +
      '              });',
    '              var lockPromise = fsCtrl._wantsLandscape\n' +
      '                ? fsCtrl._lockLandscape()\n' +
      '                : Promise.resolve(false);\n' +
      '              return lockPromise.then(function (locked) {\n' +
      '                if (!stateObj.player.open || !fsCtrl._pendingFsEnter) return;\n' +
      '                if (fsCtrl.getNativeElement()) fsCtrl._hadNativeFs = true;\n' +
      '                if (!fsCtrl.isPortraitViewport() || locked) {\n' +
      '                  fsCtrl._pendingFsEnter = false;\n' +
      '                  stateObj.player.cssLandscape = false;\n' +
      '                  stateObj.player.cssFullscreen = !(nativeOk && fsCtrl.getNativeElement());\n' +
      '                  fsCtrl.syncUi();\n' +
      '                  return;\n' +
      '                }\n' +
      '                if (!fsCtrl._wantsLandscape) {\n' +
      '                  fsCtrl._pendingFsEnter = false;\n' +
      '                  if (!nativeOk && !fsCtrl.getNativeElement()) fsCtrl.enterCssFallback(false);\n' +
      '                  else fsCtrl.syncUi();\n' +
      '                  return;\n' +
      '                }\n' +
      '                fsCtrl._schedulePortraitLandscapeFallback(250);\n' +
      '              });',
    'PlayerHelpers native landscape fullscreen lock'
  );

  // 6b. YouTube-style consecutive double-tap seek stacking, SUB/DUB quick toggle, and watch-player-open body class
  html = replaceOnce(
    html,
    '          seekRelative(deltaSeconds, videoEl = null) {\n' +
      '            const video = videoEl || document.getElementById("watch-video");\n' +
      '            if (!video || !Number.isFinite(video.duration)) return;\n' +
      '            video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + deltaSeconds));\n' +
      '            this.showStageRipple(deltaSeconds < 0 ? "left" : "right", deltaSeconds < 0 ? "-10s" : "+10s");\n' +
      '            this.syncFromVideo(video);\n' +
      '            PlayerOverlayTimer.onUserActivity(video);\n' +
      '          },',
    '          _seekBurstDir: 0,\n' +
      '          _seekBurstTotal: 0,\n' +
      '          _seekBurstAt: 0,\n' +
      '          seekRelative(deltaSeconds, videoEl = null) {\n' +
      '            const video = videoEl || document.getElementById("watch-video");\n' +
      '            if (!video || !Number.isFinite(video.duration)) return;\n' +
      '            const dir = deltaSeconds < 0 ? -1 : 1;\n' +
      '            const now = Date.now();\n' +
      '            if (this._seekBurstDir === dir && now - this._seekBurstAt < 800) {\n' +
      '              this._seekBurstTotal += deltaSeconds;\n' +
      '            } else {\n' +
      '              this._seekBurstDir = dir;\n' +
      '              this._seekBurstTotal = deltaSeconds;\n' +
      '            }\n' +
      '            this._seekBurstAt = now;\n' +
      '            video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + deltaSeconds));\n' +
      '            const badge = dir < 0 ? `◀◀ ${this._seekBurstTotal}s` : `+${this._seekBurstTotal}s ▶▶`;\n' +
      '            this.showStageRipple(dir < 0 ? "left" : "right", badge);\n' +
      '            this.syncFromVideo(video);\n' +
      '            PlayerOverlayTimer.onUserActivity(video);\n' +
      '          },',
    'PlayerControls seekRelative stacking feedback'
  );

  html = replaceOnce(
    html,
    '            document.getElementById("ctrl-fs-btn")?.addEventListener("click", (e) => {\n' +
      '              e.stopPropagation();\n' +
      '              this.toggleFullscreen();\n' +
      '            });',
    '            document.getElementById("ctrl-fs-btn")?.addEventListener("click", (e) => {\n' +
      '              e.stopPropagation();\n' +
      '              this.toggleFullscreen();\n' +
      '            });\n' +
      '            document.getElementById("ctrl-top-exit-fs-btn")?.addEventListener("click", (e) => {\n' +
      '              e.stopPropagation();\n' +
      '              PlayerFullscreen.exit();\n' +
      '            });\n' +
      '            document.getElementById("ctrl-audio-btn")?.addEventListener("click", (e) => {\n' +
      '              e.stopPropagation();\n' +
      '              const langs = state.player.data?.available_audio_types || [];\n' +
      '              if (langs.length < 2) {\n' +
      '                PlayerOverlayTimer.onUserActivity(video);\n' +
      '                return;\n' +
      '              }\n' +
      '              const nextLang = state.player.audioType === "dub" ? "sub" : "dub";\n' +
      '              if (langs.includes(nextLang)) {\n' +
      '                state.player.audioType = nextLang;\n' +
      '                persistUserWatchState(buildPlayerWatchStatePatch({ includeLastWatched: true }), { immediate: true });\n' +
      '                void PlayerEngine.loadEpisode(state.player.episode, nextLang, true);\n' +
      '              }\n' +
      '            });',
    'PlayerControls bind audio & exit-fs'
  );

  // player-open & watch-player-open classes are managed directly in apps_script/Index.html

  html = replaceOnce(
    html,
    '                      <div class="player-top-overlay">\n' +
      '                        <button id="ctrl-lock-btn" type="button" class="ctrl-btn ${p.screenLocked ? "active" : ""}" aria-label="Lock Screen Touch Controls" title="Lock Touch Controls">🔒 Lock</button>\n' +
      '                      </div>',
    '                      <div class="player-top-overlay">\n' +
      '                        <span class="player-fs-title">${esc(p.title || "Watch Player")} • Ep ${curEp}</span>\n' +
      '                        <div style="display:flex;align-items:center;gap:6px;">\n' +
      '                          <button id="ctrl-lock-btn" type="button" class="ctrl-btn ${p.screenLocked ? "active" : ""}" aria-label="Lock Screen Touch Controls" title="Lock Touch Controls">🔒 Lock</button>\n' +
      '                          <button id="ctrl-top-exit-fs-btn" type="button" class="ctrl-btn" aria-label="Exit Fullscreen" title="Exit Fullscreen">✕</button>\n' +
      '                        </div>\n' +
      '                      </div>',
    'player-top-overlay fullscreen title & exit'
  );

  html = replaceOnce(
    html,
    '                            <button id="ctrl-cc-btn" type="button" class="ctrl-btn ${p.ccEnabled ? "active" : ""}">CC</button>',
    '                            <button id="ctrl-audio-btn" type="button" class="ctrl-btn ${((data?.available_audio_types || []).length > 1) ? "active" : ""}" aria-label="Toggle SUB or DUB" title="Toggle SUB / DUB">${esc((p.audioType || "sub").toUpperCase())}</button>\n' +
      '                            <button id="ctrl-cc-btn" type="button" class="ctrl-btn ${p.ccEnabled ? "active" : ""}">CC</button>',
    'ctrl-audio-btn in player-controls-bar'
  );

  // 7. Bind Mobile connection controls inside openProxyModal()
  html = replaceOnce(
    html,
    '          const isAdmModal = AuthGate.syncProxyModalForRole(document, state);\n' +
      '          updateHeaderAndNavChrome();\n' +
      '          MoviesModule.bindProxyModalTmdb(document, { state, gasCall, pushToast });\n' +
      '          if (isAdmModal && !state.proxyConfigLoaded) {',
    '          const isAdmModal = AuthGate.syncProxyModalForRole(document, state);\n' +
      '          updateHeaderAndNavChrome();\n' +
      '          if (isAdmModal) {\n' +
      '            try {\n' +
      '              window.MobileNativeUX?.bindMobileConnectionModal(document, {\n' +
      '                pushToast,\n' +
      '                onConnected: () => {\n' +
      '                  closeProxyModal();\n' +
      '                  void loadBootstrap(true, state.domain);\n' +
      '                },\n' +
      '              });\n' +
      '            } catch {}\n' +
      '          }\n' +
      '          MoviesModule.bindProxyModalTmdb(document, { state, gasCall, pushToast });\n' +
      '          if (isAdmModal && !state.proxyConfigLoaded && (!window.MobileApiClient || window.MobileApiClient.isConfigured())) {',
    'openProxyModal bind mobile connection'
  );

  // 8. Add Connection Settings button to initial loadError card
  html = replaceOnce(
    html,
    '                  <div class="btn-group" style="justify-content:center;">\n' +
      '                    <button id="retry-boot-btn" type="button" class="btn-primary">Retry</button>\n' +
      '                    <button id="open-diag-btn" type="button" class="btn-ghost">Open Diagnostics</button>\n' +
      '                  </div>',
    '                  <div class="btn-group" style="justify-content:center;">\n' +
      '                    <button id="open-mobile-settings-btn" type="button" class="btn-primary">⚙ Connection Settings</button>\n' +
      '                    <button id="retry-boot-btn" type="button" class="btn-secondary">Retry</button>\n' +
      '                    <button id="open-diag-btn" type="button" class="btn-ghost">Open Diagnostics</button>\n' +
      '                  </div>',
    'loadError connection settings button'
  );
  html = replaceOnce(
    html,
    '          document.getElementById("retry-boot-btn")?.addEventListener("click", () => void loadBootstrap(true));',
    '          document.getElementById("open-mobile-settings-btn")?.addEventListener("click", () => void openProxyModal());\n' +
      '          document.getElementById("retry-boot-btn")?.addEventListener("click", () => void loadBootstrap(true));',
    'bind open-mobile-settings-btn'
  );

  // 9. Hook Capacitor hardware/gesture Back button & skip initial network bootstrap if URL not set yet
  html = replaceOnce(
    html,
    '          try {\n' +
      '            setupWatchKeyboardShortcuts();\n' +
      '          } catch (err) {\n' +
      '            console.error("Keyboard init error:", err);\n' +
      '          }',
    '          try {\n' +
      '            setupWatchKeyboardShortcuts();\n' +
      '          } catch (err) {\n' +
      '            console.error("Keyboard init error:", err);\n' +
      '          }\n' +
      '          try {\n' +
      '            window.MobileNativeUX?.bindBackButton({\n' +
      '              isFullscreen: () => state.player.open && PlayerFullscreen.isActive(),\n' +
      '              exitFullscreen: () => PlayerFullscreen.exit(),\n' +
      '              isPlayerOpen: () => state.player.open,\n' +
      '              closePlayer: () => closeWatchPlayer(false),\n' +
      '              isAdminConsoleOpen: () => typeof AdminConsole !== "undefined" && AdminConsole.isOpen(),\n' +
      '              closeAdminConsole: () => { if (typeof AdminConsole !== "undefined") return (typeof AdminConsole.handleBack === "function" ? AdminConsole.handleBack(false) : (AdminConsole.close(), "admin-console")); },\n' +
      '              isOnboardingOpen: () => state.authGateMode === "onboarding",\n' +
      '              closeOnboarding: () => { if (typeof AuthGate !== "undefined") void AuthGate.showLogin(""); },\n' +
      '              isProxyModalOpen: () => state.proxyModalOpen,\n' +
      '              closeProxyModal: () => closeProxyModal(),\n' +
      '              isFormOpen: () => state.formOpen,\n' +
      '              closeForm: () => closeAnimeModal(),\n' +
      '              isDetailOpen: () => state.detail.open,\n' +
      '              closeDetail: () => DetailModal.close(false),\n' +
      '              isSearchOpen: () => state.search.open,\n' +
      '              closeSearch: () => SearchOverlay.close(false),\n' +
      '              isNonHomeTab: () => state.tab !== "dashboard",\n' +
      '              canGoBack: () => canGoBack(),\n' +
      '              applyBack: () => applyBack(false),\n' +
      '              goHome: () => goHome(),\n' +
      '            });\n' +
      '          } catch (err) {\n' +
      '            console.error("Mobile back button bind error:", err);\n' +
      '          }',
    'init bindBackButton'
  );

  html = replaceOnce(
    html,
    '          if (cachedBoot) {\n' +
      '            state.bootstrap = normalizeBootstrapPayload({ ...cachedBoot, domain: state.domain });\n' +
      '            if (state.domainData?.[state.domain]) state.domainData[state.domain].bootstrap = state.bootstrap;\n' +
      '            state.loading = false;\n' +
      '            render();\n' +
      '            if (state.tab === "health" && state.domain === "anime") void loadHealth();\n' +
      '            void loadBootstrap(true, state.domain);\n' +
      '          } else {\n' +
      '            if (state.tab === "health" && state.domain === "anime") void loadHealth();\n' +
      '            void loadBootstrap(false, state.domain);\n' +
      '          }',
    '          const startMobileBootstrap = () => {\n' +
      '            try {\n' +
      '              const savedProxy = window.MobileApiClient?.getProxyConfig?.();\n' +
      '              if (savedProxy?.configured && !state.proxyConfig?.proxyUrl) {\n' +
      '                state.proxyConfig = savedProxy;\n' +
      '                state.proxyConfigLoaded = true;\n' +
      '              }\n' +
      '            } catch {}\n' +
      '            if (window.MobileApiClient && !window.MobileApiClient.hasSession() && !(window.MobileApiClient.getConfig().apiKey) && !(cachedBoot && navigator.onLine === false)) {\n' +
      '              state.loading = false;\n' +
      '              render();\n' +
      '              if (typeof AuthGate !== "undefined" && typeof AuthGate.showLogin === "function") {\n' +
      '                void AuthGate.showLogin();\n' +
      '              } else {\n' +
      '                state.loadError = "Connect your Google Apps Script /exec URL and optional MOBILE_API_KEY in ⚙ Settings to load your watchlist.";\n' +
      '                render();\n' +
      '                void openProxyModal();\n' +
      '              }\n' +
      '            } else if (cachedBoot) {\n' +
      '              state.bootstrap = normalizeBootstrapPayload({ ...cachedBoot, domain: state.domain });\n' +
      '              if (typeof ClientCache.reconcileUserWatchStateWithRecords === "function") {\n' +
      '                state.userWatchState = ClientCache.reconcileUserWatchStateWithRecords(\n' +
      '                  state.bootstrap.records,\n' +
      '                  state.userWatchState,\n' +
      '                  MoviesModule.getWatchStateKey(state.domain)\n' +
      '                );\n' +
      '              }\n' +
      '              if (state.domainData?.[state.domain]) {\n' +
      '                state.domainData[state.domain].bootstrap = state.bootstrap;\n' +
      '                state.domainData[state.domain].userWatchState = state.userWatchState;\n' +
      '              }\n' +
      '              state.loading = false;\n' +
      '              render();\n' +
      '              if (state.tab === "health" && state.domain === "anime") void loadHealth();\n' +
      '              void loadBootstrap(true, state.domain);\n' +
      '            } else {\n' +
      '              if (state.tab === "health" && state.domain === "anime") void loadHealth();\n' +
      '              void loadBootstrap(false, state.domain);\n' +
      '            }\n' +
      '            if (window.MobileApiClient?.hasSession?.()) {\n' +
      '              void window.OmniverseModules?.PlayerHelpers?.ensureIosProxyConfig?.(state, gasCall, isProxyConfigured);\n' +
      '            }\n' +
      '          };\n' +
      '          if (window.MobileApiClient && typeof window.MobileApiClient.ready === "function") {\n' +
      '            void window.MobileApiClient.ready().then(startMobileBootstrap, startMobileBootstrap);\n' +
      '          } else {\n' +
      '            startMobileBootstrap();\n' +
      '          }',
    'init first-launch mobile setup prompt'
  );

  // 10. Persist Cloudflare Worker URL, PROXY_TOKEN & TMDB_API_KEY via @capacitor/preferences and wire safe hls.js loader
  html = replaceOnce(
    html,
    '                deps.gasCall("saveMovieProviderConfig", [keyVal], "Saving TMDB API Key...").then(function (res) {\n' +
      '                  if (inp) inp.value = "";\n' +
      '                  updateUi(res);\n' +
      '                  deps.pushToast("success", (res && res.message) || "TMDB API Key saved.");\n' +
      '                }).catch(function (err) {\n' +
      '                  deps.pushToast("error", err && err.message ? err.message : "Failed to save TMDB key.");\n' +
      '                });\n' +
      '              };\n' +
      '            }\n' +
      '            if (clearBtn) {\n' +
      '              clearBtn.onclick = function () {\n' +
      '                deps.gasCall("saveMovieProviderConfig", [""], "Clearing TMDB API Key...").then(function (res) {\n' +
      '                  if (inp) inp.value = "";\n' +
      '                  updateUi(res);\n' +
      '                  deps.pushToast("success", (res && res.message) || "TMDB API Key cleared.");\n' +
      '                }).catch(function (err) {\n' +
      '                  deps.pushToast("error", err && err.message ? err.message : "Failed to clear TMDB key.");\n' +
      '                });\n' +
      '              };\n' +
      '            }',
    '                deps.gasCall("saveMovieProviderConfig", [keyVal], "Saving TMDB API Key...").then(function (res) {\n' +
      '                  try { window.MobileApiClient?.saveTmdbKey?.(keyVal); } catch (_e) {}\n' +
      '                  if (inp) inp.value = "";\n' +
      '                  updateUi(res);\n' +
      '                  deps.pushToast("success", (res && res.message) || "TMDB API Key saved.");\n' +
      '                }).catch(function (err) {\n' +
      '                  deps.pushToast("error", err && err.message ? err.message : "Failed to save TMDB key.");\n' +
      '                });\n' +
      '              };\n' +
      '            }\n' +
      '            if (clearBtn) {\n' +
      '              clearBtn.onclick = function () {\n' +
      '                deps.gasCall("saveMovieProviderConfig", [""], "Clearing TMDB API Key...").then(function (res) {\n' +
      '                  try { window.MobileApiClient?.clearTmdbKey?.(); } catch (_e) {}\n' +
      '                  if (inp) inp.value = "";\n' +
      '                  updateUi(res);\n' +
      '                  deps.pushToast("success", (res && res.message) || "TMDB API Key cleared.");\n' +
      '                }).catch(function (err) {\n' +
      '                  deps.pushToast("error", err && err.message ? err.message : "Failed to clear TMDB key.");\n' +
      '                });\n' +
      '              };\n' +
      '            }',
    'Mobile TMDB key native persistence'
  );

  html = replaceOnce(
    html,
    '        function isProxyConfigured() {\n' +
      '          return Boolean(state.proxyConfig?.proxyUrl && state.proxyConfig?.proxyToken);\n' +
      '        }\n\n' +
      '        function buildProxiedUrl(targetUrl, referer, origin) {\n' +
      '          if (!targetUrl || !isProxyConfigured()) return targetUrl;\n' +
      '          const u = new URL(state.proxyConfig.proxyUrl);\n' +
      '          u.search = "";\n' +
      '          u.searchParams.set("url", targetUrl);\n' +
      '          if (referer) u.searchParams.set("referer", referer);\n' +
      '          if (origin) u.searchParams.set("origin", origin);\n' +
      '          u.searchParams.set("token", state.proxyConfig.proxyToken);\n' +
      '          return u.toString();\n' +
      '        }',
    '        function getEffectiveProxyConfig() {\n' +
      '          if (state.proxyConfig?.proxyUrl && state.proxyConfig?.proxyToken) {\n' +
      '            return state.proxyConfig;\n' +
      '          }\n' +
      '          try {\n' +
      '            const mobileProxy = window.MobileApiClient?.getProxyConfig?.();\n' +
      '            if (mobileProxy?.configured) return mobileProxy;\n' +
      '          } catch {}\n' +
      '          return state.proxyConfig || { configured: false, proxyUrl: "", proxyToken: "", hasToken: false };\n' +
      '        }\n\n' +
      '        function isProxyConfigured() {\n' +
      '          const cfg = getEffectiveProxyConfig();\n' +
      '          return Boolean(cfg?.proxyUrl && cfg?.proxyToken);\n' +
      '        }\n\n' +
      '        function buildProxiedUrl(targetUrl, referer, origin) {\n' +
      '          const cfg = getEffectiveProxyConfig();\n' +
      '          if (!targetUrl || !cfg?.proxyUrl || !cfg?.proxyToken) return targetUrl;\n' +
      '          const u = new URL(cfg.proxyUrl);\n' +
      '          u.search = "";\n' +
      '          u.searchParams.set("url", targetUrl);\n' +
      '          if (referer) u.searchParams.set("referer", referer);\n' +
      '          if (origin) u.searchParams.set("origin", origin);\n' +
      '          u.searchParams.set("token", cfg.proxyToken);\n' +
      '          return u.toString();\n' +
      '        }',
    'Mobile proxy config fallback helper'
  );

  html = replaceOnce(
    html,
    'if (boot.proxyConfig) { state.proxyConfig = boot.proxyConfig; state.proxyConfigLoaded = true; }',
    '            if (boot.proxyConfig) {\n' +
      '              if (boot.proxyConfig.proxyStatusReason || boot.proxyStatusReason) {\n' +
      '                try { Reliability.setProxyStatusReason(boot.proxyConfig.proxyStatusReason || boot.proxyStatusReason); } catch {}\n' +
      '              }\n' +
      '              const isIosProxySession = Boolean(window.OmniverseModules?.PlayerHelpers?.isIOSWeb?.());\n' +
      '              if (boot.proxyConfig.proxyUrl && boot.proxyConfig.proxyToken) {\n' +
      '                state.proxyConfig = boot.proxyConfig;\n' +
      '                state.proxyConfigLoaded = true;\n' +
      '                if (!isIosProxySession && !boot.proxyConfig.shortLived) {\n' +
      '                  try { window.MobileApiClient?.saveProxyConfig?.(boot.proxyConfig.proxyUrl, boot.proxyConfig.proxyToken); } catch {}\n' +
      '                }\n' +
      '              } else {\n' +
      '                const localProxy = !isIosProxySession ? window.MobileApiClient?.getProxyConfig?.() : null;\n' +
      '                if (localProxy?.configured) {\n' +
      '                  state.proxyConfig = localProxy;\n' +
      '                  state.proxyConfigLoaded = true;\n' +
      '                } else {\n' +
      '                  state.proxyConfig = boot.proxyConfig;\n' +
      '                  state.proxyConfigLoaded = true;\n' +
      '                }\n' +
      '              }\n' +
      '            }',
    'loadBootstrap proxy native sync'
  );

  html = replaceOnce(
    html,
    '              const res = await gasCall("saveWatchProxyConfig", ["", ""], "Clearing Watch Proxy Settings...");\n' +
      '              state.proxyConfig = { configured: false, proxyUrl: "", proxyToken: "", hasToken: false };',
    '              const res = await gasCall("saveWatchProxyConfig", ["", ""], "Clearing Watch Proxy Settings...");\n' +
      '              try { window.MobileApiClient?.clearProxyConfig?.(); } catch {}\n' +
      '              state.proxyConfig = { configured: false, proxyUrl: "", proxyToken: "", hasToken: false };',
    'proxy-clear-btn native persistence'
  );

  html = replaceOnce(
    html,
    '              const res = await gasCall("saveWatchProxyConfig", [proxyUrl, proxyToken], "Saving Watch Proxy Settings...");\n' +
      '              state.proxyConfig = {\n' +
      '                configured: Boolean(res.configured),\n' +
      '                proxyUrl: res.proxyUrl || "",\n' +
      '                proxyToken: proxyToken,\n' +
      '                hasToken: Boolean(res.hasToken),\n' +
      '              };',
    '              const res = await gasCall("saveWatchProxyConfig", [proxyUrl, proxyToken], "Saving Watch Proxy Settings...");\n' +
      '              try { window.MobileApiClient?.saveProxyConfig?.(res.proxyUrl || proxyUrl, proxyToken); } catch {}\n' +
      '              state.proxyConfig = {\n' +
      '                configured: Boolean(res.configured),\n' +
      '                proxyUrl: res.proxyUrl || "",\n' +
      '                proxyToken: proxyToken,\n' +
      '                hasToken: Boolean(res.hasToken),\n' +
      '              };',
    'proxy-form native persistence'
  );

  html = replaceOnce(
    html,
    '            } else if (activeSrv.playback_mode === "hls" && window.Hls && window.Hls.isSupported()) {\n' +
      '              const hls = new window.Hls({\n' +
      '                enableWorker: true,\n' +
      '                startLevel: -1,\n' +
      '                maxBufferLength: 30,\n' +
      '                maxMaxBufferLength: 60,\n' +
      '              });',
    '            } else if (activeSrv.playback_mode === "hls" && window.Hls && window.Hls.isSupported()) {\n' +
      '              const effectiveProxy = getEffectiveProxyConfig();\n' +
      '              const mobileHlsCfg =\n' +
      '                window.MobileApiClient && typeof window.MobileApiClient.createHlsConfig === "function"\n' +
      '                  ? window.MobileApiClient.createHlsConfig({\n' +
      '                      sourceUrl: rawUrl,\n' +
      '                      proxyUrl: effectiveProxy?.proxyUrl || "",\n' +
      '                      proxyToken: effectiveProxy?.proxyToken || "",\n' +
      '                      referer: activeSrv.referer || "",\n' +
      '                      origin: activeSrv.origin || "",\n' +
      '                      BaseLoader: window.Hls.DefaultConfig && window.Hls.DefaultConfig.loader,\n' +
      '                    })\n' +
      '                  : {};\n' +
      '              const hls = new window.Hls({\n' +
      '                enableWorker: true,\n' +
      '                startLevel: -1,\n' +
      '                maxBufferLength: 30,\n' +
      '                maxMaxBufferLength: 60,\n' +
      '                ...mobileHlsCfg,\n' +
      '              });',
    'PlayerEngine safe HLS loader & proxy URL resolution'
  );

  return html;
}

export function extractScriptsSyntaxCheck(html) {
  const scriptRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let count = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    count += 1;
    const body = match[1];
    new vm.Script(body, { filename: `mobile_www_inline_${count}.js` });
  }
  return count;
}

function main() {
  const rawHtml = fs.readFileSync(SRC_HTML, 'utf8');
  const mobileHtml = buildMobileHtml(rawHtml);
  const inlineScriptCount = extractScriptsSyntaxCheck(mobileHtml);

  fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
  fs.writeFileSync(OUT_HTML, mobileHtml, 'utf8');

  fs.mkdirSync(OUT_ASSETS_DIR, { recursive: true });
  if (fs.existsSync(SRC_ICON_192)) {
    fs.copyFileSync(SRC_ICON_192, path.join(OUT_ASSETS_DIR, 'asta-192.png'));
  }
  if (fs.existsSync(SRC_ICON_512)) {
    fs.copyFileSync(SRC_ICON_512, path.join(OUT_ASSETS_DIR, 'asta-512.png'));
  }
  if (fs.existsSync(SRC_OG_BANNER)) {
    fs.copyFileSync(SRC_OG_BANNER, path.join(OUT_ASSETS_DIR, 'og-banner.png'));
  }

  console.log(`Synced mobile/www/index.html (${inlineScriptCount} inline scripts syntax-checked)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
