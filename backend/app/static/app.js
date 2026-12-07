(() => {
  const CFG = window.__OMNIVERSE_CONFIG__ || {
    apiPrefix: "/api/v1",
    storageMode: "Google Apps Script (/exec)",
    appsScriptConfigured: false,
    spreadsheetId: "",
    animeTab: "Anime Watchlist",
    statuses: ["Ongoing", "Completed", "Plan to Watch", "On Hold", "Dropped"],
  };

  const AUTH_KEY = "omniverse_auth_config";
  const state = {
    domain: "anime",
    tab: "dashboard",
    watchlistFilter: "All",
    sortBy: "row",
    groupByFranchise: false,
    dashboardQuery: "",
    watchlistQuery: "",
    discoverQuery: "",
    discoverResults: [],
    discoverLoading: false,
    discoverError: null,
    catalogResults: [],
    catalogLoading: false,
    catalogError: null,
    bootstrap: null,
    loading: true,
    loadError: null,
    health: null,
    healthLoading: false,
    healthError: null,
    navStack: [],
    formOpen: false,
    authModalOpen: false,
    editingRecord: null,
    addingCatalogKey: null,
    updatingRows: {},
    enrichingRows: {},
    syncCount: 0,
    player: {
      open: false,
      loading: false,
      error: null,
      slug: "",
      title: "",
      episode: 1,
      audioType: "sub",
      serverIdx: 0,
      data: null,
      failedServers: {},
      fallbackPrompt: null,
      metaItem: null,
      mediaType: "anime",
      hlsInstance: null,
      iframeTimer: null,
      pendingSeekTime: null,
      ccEnabled: true,
      selectedTrackIdx: 0,
      playing: false,
      controlsVisible: true,
      isFullscreen: false,
      cssFullscreen: false,
      cssLandscape: false,
      screenLocked: false,
      lockHintVisible: false,
      settingsOpen: false,
      aspectFit: "contain",
      autoNextEnabled: true,
      autoNextCountdown: null,
      autoNextCancelledEp: null,
      epRangeStart: 1,
      epFilterQuery: "",
      playbackRate: 1,
      currentTime: 0,
      duration: 0,
      bufferedPct: 0,
      volume: 1,
      muted: false,
      useProxy: false,
      popupBlockEnabled: true,
      savingToSheet: false,
      rippleDir: null,
    },
  };

  let catalogDebounceTimer = null;
  let catalogSeq = 0;
  let lastSwipeConsumedAt = 0;

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getAuthConfig() {
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      return raw ? JSON.parse(raw) : { mode: "none", token: "" };
    } catch {
      return { mode: "none", token: "" };
    }
  }

  function saveAuthConfig(cfg) {
    localStorage.setItem(AUTH_KEY, JSON.stringify(cfg));
  }

  function setSyncing(delta, label) {
    state.syncCount = Math.max(0, state.syncCount + delta);
    const banner = document.getElementById("sync-banner");
    const txt = document.getElementById("sync-banner-text");
    if (!banner) return;
    if (state.syncCount > 0) {
      if (label && txt) txt.textContent = label;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function pushToast(type, text) {
    const stack = document.getElementById("toast-stack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast-item ${type}`;
    el.textContent = text;
    stack.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  }

  async function apiRequest(path, init = {}, label = "Syncing with Google Apps Script...") {
    const auth = getAuthConfig();
    const headers = new Headers(init.headers || {});
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (auth.mode === "api_key" && auth.token) {
      headers.set("X-API-Key", auth.token);
    } else if (auth.mode === "bearer" && auth.token) {
      headers.set("Authorization", `Bearer ${auth.token}`);
    }

    setSyncing(1, label);
    try {
      const resp = await fetch(`${CFG.apiPrefix}${path}`, { ...init, headers });
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("application/json") && !ct.includes("+json")) {
        throw new Error(`Unexpected non-JSON response (HTTP ${resp.status}).`);
      }
      const data = await resp.json();
      if (!resp.ok) {
        const msg =
          typeof data.detail === "string"
            ? data.detail
            : Array.isArray(data.detail) && data.detail[0]?.msg
            ? data.detail[0].msg
            : `Request failed (HTTP ${resp.status})`;
        throw new Error(msg);
      }
      return data;
    } finally {
      setSyncing(-1);
    }
  }

  function normalizeTitle(t) {
    return String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function isInWatchlist(item) {
    const records = state.bootstrap?.records || [];
    const tKey = normalizeTitle(item.title);
    const sKey = item.subtitle ? normalizeTitle(item.subtitle) : "";
    return records.some((r) => {
      const n = normalizeTitle(r.name);
      return (
        n === tKey ||
        (sKey && n === sKey) ||
        (item.source_url && r.catalogue_source_url === item.source_url)
      );
    });
  }

  function buildQuickAddPayload(item, targetStatus) {
    const knownEps = typeof item.episode_count === "number" && item.episode_count > 0 ? item.episode_count : null;
    let epNow = 0;
    let epTotal = 0;
    if (targetStatus === "Ongoing") {
      epTotal = knownEps ?? 1;
      epNow = 0;
    } else if (targetStatus === "Plan to Watch") {
      epTotal = knownEps ?? 0;
      epNow = 0;
    } else {
      epTotal = knownEps ?? 1;
      epNow = epTotal;
    }
    return {
      name: String(item.title || "").trim(),
      status: targetStatus,
      episode_watching_now: epNow,
      episodes_in_season: epTotal,
      genre: (item.genres || []).slice(0, 3).join(", "),
      platform: "",
      rating: null,
      notes: "",
      franchise: "",
      catalogue_poster_url: item.poster_url || null,
      catalogue_synopsis: String(item.synopsis || "").trim(),
      catalogue_release_year: item.release_year || null,
      catalogue_source_url: item.source_url || null,
    };
  }

  /* ---------------- Navigation & Mobile Gesture Back ---------------- */
  let internalBrowserDepth = 0;

  function canGoBack() {
    if (state.player.open || state.formOpen || state.authModalOpen) return true;
    if (state.domain === "anime" && state.tab === "dashboard" && state.dashboardQuery.trim()) return true;
    if (state.domain === "anime" && state.tab === "watchlist" && state.watchlistQuery.trim()) return true;
    if (state.navStack.length > 0) return true;
    return state.domain !== "anime" || state.tab !== "dashboard";
  }

  function navigateTo(next) {
    const cur = {
      domain: state.domain,
      tab: state.tab,
      watchlistFilter: state.watchlistFilter,
    };
    if (cur.domain === next.domain && cur.tab === next.tab && cur.watchlistFilter === next.watchlistFilter) {
      return;
    }
    state.navStack.push(cur);
    if (state.navStack.length > 25) state.navStack.shift();
    if (window.history?.pushState) {
      internalBrowserDepth += 1;
      window.history.pushState({ omniverseInternal: true }, "");
    }
    state.domain = next.domain;
    state.tab = next.tab;
    state.watchlistFilter = next.watchlistFilter;
    if (next.tab === "health" && !state.health && !state.healthLoading) {
      void loadHealth();
    }
    render();
  }

  function goHome() {
    if (state.authModalOpen) closeAuthModal();
    if (state.formOpen) closeAnimeModal();
    if (state.player.open) closeWatchPlayer(false);
    state.dashboardQuery = "";
    state.watchlistQuery = "";
    state.catalogResults = [];
    state.catalogError = null;
    state.navStack = [];
    state.domain = "anime";
    state.tab = "dashboard";
    state.watchlistFilter = "All";
    render();
    try {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      try {
        window.scrollTo(0, 0);
      } catch {}
    }
  }

  function applyBack(fromPopState = false) {
    if (state.player.open && PlayerFullscreen.isActive()) {
      PlayerFullscreen.exit();
      return;
    }
    if (state.player.open) {
      closeWatchPlayer(fromPopState);
      return;
    }
    if (state.formOpen) {
      closeAnimeModal();
      return;
    }
    if (state.authModalOpen) {
      closeAuthModal();
      return;
    }
    if (state.domain === "anime" && state.tab === "dashboard" && state.dashboardQuery.trim()) {
      state.dashboardQuery = "";
      state.catalogResults = [];
      render();
      return;
    }
    if (state.domain === "anime" && state.tab === "watchlist" && state.watchlistQuery.trim()) {
      state.watchlistQuery = "";
      state.catalogResults = [];
      render();
      return;
    }
    if (state.navStack.length > 0) {
      const prev = state.navStack.pop();
      state.domain = prev.domain;
      state.tab = prev.tab;
      state.watchlistFilter = prev.watchlistFilter;
      render();
      if (!fromPopState && internalBrowserDepth > 0 && window.history.state?.omniverseInternal) {
        internalBrowserDepth -= 1;
        window.history.back();
      }
      return;
    }
    if (state.domain !== "anime" || state.tab !== "dashboard") {
      state.domain = "anime";
      state.tab = "dashboard";
      state.watchlistFilter = "All";
      render();
    }
  }

  window.addEventListener("popstate", () => {
    if (internalBrowserDepth > 0) internalBrowserDepth -= 1;
    applyBack(true);
  });

  function setupEdgeSwipeBack() {
    const indicator = document.getElementById("swipe-back-indicator");
    const label = document.getElementById("swipe-back-label");
    let active = false;
    let startX = 0;
    let startY = 0;
    let lock = "pending";
    let ready = false;

    function hasScrolledXParent(target) {
      let node = target instanceof HTMLElement ? target : null;
      while (node && node !== document.body) {
        if (
          node.classList.contains("seek-track-wrap") ||
          node.classList.contains("seek-slider") ||
          node.classList.contains("volume-slider") ||
          node.classList.contains("episode-strip")
        ) {
          return true;
        }
        const st = window.getComputedStyle(node);
        if ((st.overflowX === "auto" || st.overflowX === "scroll") && node.scrollWidth > node.clientWidth + 2 && node.scrollLeft > 0) {
          return true;
        }
        node = node.parentElement;
      }
      return false;
    }

    function resetSwipe() {
      active = false;
      lock = "pending";
      ready = false;
      if (indicator) {
        indicator.classList.add("hidden");
        indicator.classList.remove("ready");
      }
    }

    window.addEventListener(
      "touchstart",
      (e) => {
        if (!canGoBack() || e.touches.length !== 1) return resetSwipe();
        const t = e.touches[0];
        const touchCapable = navigator.maxTouchPoints > 0 || "ontouchstart" in window;
        if (t.clientX > 28 || (window.innerWidth >= 768 && !touchCapable)) return resetSwipe();
        if (hasScrolledXParent(e.target)) return resetSwipe();
        active = true;
        startX = t.clientX;
        startY = t.clientY;
        lock = "pending";
        ready = false;
      },
      { passive: true }
    );

    window.addEventListener(
      "touchmove",
      (e) => {
        if (!active || e.touches.length !== 1) return;
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        if (lock === "pending") {
          if (dx < -6 || (Math.abs(dy) >= 8 && Math.abs(dy) > Math.abs(dx) * 0.85)) {
            resetSwipe();
            return;
          }
          if (dx >= 12 && dx > Math.abs(dy) * 1.25) {
            lock = "horizontal";
          }
        }
        if (lock === "horizontal") {
          lastSwipeConsumedAt = Date.now();
          if (e.cancelable) e.preventDefault();
          ready = dx >= 72;
          if (indicator && label) {
            const top = Math.max(72, Math.min(window.innerHeight - 90, startY - 22));
            const tx = Math.min(54, Math.max(0, dx) * 0.55) - 10;
            indicator.style.top = `${top}px`;
            indicator.style.transform = `translate3d(${tx}px, 0, 0)`;
            indicator.classList.remove("hidden");
            indicator.classList.toggle("ready", ready);
            label.textContent = ready ? "Release to go back" : "Back";
          }
        }
      },
      { passive: false }
    );

    window.addEventListener(
      "touchend",
      () => {
        if (!active) return;
        const shouldBack = lock === "horizontal" && ready && canGoBack();
        if (lock === "horizontal") lastSwipeConsumedAt = Date.now();
        resetSwipe();
        if (shouldBack) applyBack(false);
      },
      { passive: true }
    );
    window.addEventListener("touchcancel", resetSwipe, { passive: true });
  }

  /* ---------------- Data Actions ---------------- */
  async function loadBootstrap(refresh = false) {
    state.loading = !state.bootstrap;
    state.loadError = null;
    render();
    try {
      state.bootstrap = await apiRequest(
        `/anime/bootstrap${refresh ? "?refresh=true" : ""}`,
        {},
        refresh ? "Refreshing Anime Watchlist via Apps Script..." : "Loading Anime Watchlist from Google Apps Script..."
      );
    } catch (err) {
      state.loadError = err instanceof Error ? err.message : "Failed to load watchlist.";
    } finally {
      state.loading = false;
      render();
    }
  }

  async function loadHealth() {
    state.healthLoading = true;
    state.healthError = null;
    render();
    try {
      state.health = await apiRequest("/health", {}, "Running Google Apps Script & Sheet diagnostics...");
    } catch (err) {
      state.healthError = err instanceof Error ? err.message : "Diagnostics failed.";
    } finally {
      state.healthLoading = false;
      render();
    }
  }

  function triggerUniversalCatalogSearch(rawQuery) {
    const q = rawQuery.trim();
    if (catalogDebounceTimer) clearTimeout(catalogDebounceTimer);
    if (q.length < 2) {
      state.catalogResults = [];
      state.catalogLoading = false;
      state.catalogError = null;
      renderSearchSectionsOnly();
      return;
    }
    state.catalogLoading = true;
    state.catalogError = null;
    renderSearchSectionsOnly();

    const seq = ++catalogSeq;
    catalogDebounceTimer = setTimeout(async () => {
      try {
        const res = await apiRequest(
          `/watch/search?q=${encodeURIComponent(q)}&limit=10`,
          {},
          "Searching Anikoto + Kitsu catalogue..."
        );
        if (seq !== catalogSeq) return;
        state.catalogResults = res.results || [];
      } catch (err) {
        if (seq !== catalogSeq) return;
        state.catalogResults = [];
        state.catalogError = err instanceof Error ? err.message : "Catalog search failed.";
      } finally {
        if (seq === catalogSeq) {
          state.catalogLoading = false;
          renderSearchSectionsOnly();
        }
      }
    }, 350);
  }

  async function incrementEpisode(rowNumber) {
    const rec = state.bootstrap?.records.find((r) => r.row_number === rowNumber);
    if (!rec || state.updatingRows[rowNumber]) return;
    state.updatingRows[rowNumber] = true;
    render();
    try {
      await apiRequest(
        `/anime/${rowNumber}`,
        {
          method: "PATCH",
          body: JSON.stringify({ expected_name: rec.name, episode_delta: 1 }),
        },
        `Saving +1 Ep for ${rec.name} via Apps Script...`
      );
      pushToast("success", `${rec.name}: Ep ${rec.episode_watching_now + 1}`);
      await loadBootstrap(true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to update episode.");
    } finally {
      delete state.updatingRows[rowNumber];
      render();
    }
  }

  async function enrichRow(rowNumber, expectedName, externalId) {
    state.enrichingRows[rowNumber] = true;
    render();
    try {
      const res = await apiRequest(
        `/anime/${rowNumber}/enrich`,
        {
          method: "POST",
          body: JSON.stringify({ expected_name: expectedName, external_id: externalId || null }),
        },
        `Enriching Row ${rowNumber} metadata via Kitsu + Apps Script...`
      );
      pushToast(
        "success",
        res.enriched_fields?.length
          ? `Enriched ${expectedName} (${res.enriched_fields.length} fields)`
          : `${expectedName}: M:P already populated`
      );
      await loadBootstrap(true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Enrich failed.");
    } finally {
      delete state.enrichingRows[rowNumber];
      render();
    }
  }

  async function quickAddFromCatalog(item, status) {
    const key = `${item.external_id}:${status}`;
    state.addingCatalogKey = key;
    renderSearchSectionsOnly();
    try {
      const payload = buildQuickAddPayload(item, status);
      const created = await apiRequest(
        "/anime",
        { method: "POST", body: JSON.stringify(payload) },
        `Adding '${item.title}' (${status}) via Apps Script...`
      );
      pushToast("success", `Added '${created.name}' (${created.status}) to Row ${created.row_number}`);
      await loadBootstrap(true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : `Failed to add '${item.title}'.`);
    } finally {
      state.addingCatalogKey = null;
      render();
    }
  }

  /* ---------------- Modals ---------------- */
  function openAnimeModal(record = null, prefill = null) {
    state.formOpen = true;
    state.editingRecord = record;
    const modal = document.getElementById("anime-modal");
    const errEl = document.getElementById("anime-modal-error");
    const delBtn = document.getElementById("form-delete-btn");
    const lookupBox = document.getElementById("modal-kitsu-lookup");
    errEl.classList.add("hidden");
    document.getElementById("modal-kitsu-results").innerHTML = "";
    document.getElementById("modal-kitsu-query").value = "";

    if (record) {
      document.getElementById("anime-modal-title").textContent = `Edit Row ${record.row_number}`;
      document.getElementById("anime-modal-subtitle").textContent = "Optimistic row lock • Protected B/F/G formulas";
      document.getElementById("form-row-number").value = String(record.row_number);
      document.getElementById("form-expected-name").value = record.name;
      document.getElementById("form-name").value = record.name;
      document.getElementById("form-status").value = record.status;
      document.getElementById("form-ep-now").value = String(record.episode_watching_now);
      document.getElementById("form-ep-total").value = String(record.episodes_in_season);
      document.getElementById("form-genre").value = record.genre || "";
      document.getElementById("form-platform").value = record.platform || "";
      document.getElementById("form-rating").value = record.rating !== null ? String(record.rating) : "";
      document.getElementById("form-franchise").value = record.franchise || "";
      document.getElementById("form-notes").value = record.notes || "";
      document.getElementById("form-cat-poster").value = record.catalogue_poster_url || "";
      document.getElementById("form-cat-year").value = record.catalogue_release_year || "";
      document.getElementById("form-cat-source").value = record.catalogue_source_url || "";
      document.getElementById("form-cat-synopsis").value = record.catalogue_synopsis || "";
      delBtn.classList.remove("hidden");
      lookupBox.classList.add("hidden");
    } else {
      document.getElementById("anime-modal-title").textContent = "Add Anime to Watchlist";
      document.getElementById("anime-modal-subtitle").textContent = "Prioritizes reserved rows 59–77 • Formula-safe";
      document.getElementById("form-row-number").value = "";
      document.getElementById("form-expected-name").value = "";
      document.getElementById("form-name").value = prefill ? prefill.title : "";
      document.getElementById("form-status").value = prefill ? "Plan to Watch" : "Ongoing";
      document.getElementById("form-ep-now").value = "0";
      document.getElementById("form-ep-total").value = prefill
        ? String(prefill.episode_count ?? 0)
        : "12";
      document.getElementById("form-genre").value = prefill ? (prefill.genres || []).slice(0, 3).join(", ") : "";
      document.getElementById("form-platform").value = "";
      document.getElementById("form-rating").value = "";
      document.getElementById("form-franchise").value = "";
      document.getElementById("form-notes").value = "";
      document.getElementById("form-cat-poster").value = prefill?.poster_url || "";
      document.getElementById("form-cat-year").value = prefill?.release_year || "";
      document.getElementById("form-cat-source").value = prefill?.source_url || "";
      document.getElementById("form-cat-synopsis").value = prefill?.synopsis || "";
      delBtn.classList.add("hidden");
      lookupBox.classList.remove("hidden");
    }
    modal.classList.remove("hidden");
    updateHeaderAndNavChrome();
  }

  function closeAnimeModal() {
    state.formOpen = false;
    state.editingRecord = null;
    document.getElementById("anime-modal").classList.add("hidden");
    updateHeaderAndNavChrome();
  }

  function openAuthModal() {
    state.authModalOpen = true;
    const cfg = getAuthConfig();
    document.getElementById("auth-mode").value = cfg.mode || "none";
    document.getElementById("auth-token").value = cfg.token || "";
    document.getElementById("auth-token-wrap").classList.toggle("hidden", cfg.mode === "none");
    document.getElementById("auth-modal").classList.remove("hidden");
    updateHeaderAndNavChrome();
  }

  function closeAuthModal() {
    state.authModalOpen = false;
    document.getElementById("auth-modal").classList.add("hidden");
    updateHeaderAndNavChrome();
  }

  /* ---------------- Renderers ---------------- */
  function statusBadgeClass(st) {
    if (st === "Ongoing") return "status-ongoing";
    if (st === "Completed") return "status-completed";
    if (st === "Plan to Watch") return "status-plan";
    if (st === "On Hold") return "status-hold";
    return "status-dropped";
  }

  function renderAnimeCard(rec) {
    const initials = rec.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase() || "?";
    const isUpdating = Boolean(state.updatingRows[rec.row_number]);
    const isEnriching = Boolean(state.enrichingRows[rec.row_number]);
    const canInc = !isUpdating && rec.episodes_in_season > 0 && rec.episode_watching_now < rec.episodes_in_season;
    const needsEnrich =
      !rec.catalogue_poster_url || !rec.catalogue_synopsis || rec.catalogue_release_year === null || !rec.catalogue_source_url;

    return `
      <article class="anime-card">
        <div class="poster-box">
          ${
            rec.resolved_poster_url
              ? `<img src="${esc(rec.resolved_poster_url)}" alt="${esc(rec.name)}" loading="lazy" />`
              : `<span class="poster-initials">${esc(initials)}</span><span class="poster-row">Row ${rec.row_number}</span>`
          }
          ${rec.rating !== null ? `<span class="rating-pill">★ ${rec.rating.toFixed(1)}</span>` : ""}
        </div>
        <div class="card-body">
          <div>
            <div class="card-top">
              <h4 class="card-title">${esc(rec.name)}</h4>
              <span class="status-badge ${statusBadgeClass(rec.status)}">${esc(rec.status)}</span>
            </div>
            <div class="meta-row">
              ${rec.platform ? `<span class="tag">${esc(rec.platform)}</span>` : ""}
              ${rec.genre ? `<span>${esc(rec.genre)}</span>` : ""}
              ${rec.catalogue_release_year ? `<span>• ${rec.catalogue_release_year}</span>` : ""}
            </div>
            ${rec.notes ? `<p class="notes-line">${esc(rec.notes)}</p>` : ""}
          </div>
          <div>
            <div class="progress-row">
              <span>Ep ${rec.episode_watching_now} / ${rec.episodes_in_season || "?"}</span>
              <span>${Math.round(rec.progress_percent)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${Math.min(100, Math.max(0, rec.progress_percent))}%"></div>
            </div>
            <div class="card-actions">
              <div class="btn-group">
                <button type="button" class="btn-watch" data-watch-row="${rec.row_number}">
                  ▶ Watch Now
                </button>
                <button type="button" class="btn-chip btn-chip-cyan" data-inc-row="${rec.row_number}" ${canInc ? "" : "disabled"}>
                  ${isUpdating ? "Saving..." : "+1 Ep"}
                </button>
              </div>
              <div class="btn-group">
                ${
                  needsEnrich
                    ? `<button type="button" class="btn-ghost" data-enrich-row="${rec.row_number}" ${isEnriching ? "disabled" : ""}>${
                        isEnriching ? "..." : "Enrich"
                      }</button>`
                    : ""
                }
                <button type="button" class="btn-ghost" data-edit-row="${rec.row_number}">Edit</button>
              </div>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderUniversalDiscoverSection(query) {
    const q = query.trim();
    if (!q) return "";
    if (q.length < 2) {
      return `
        <section>
          <div class="section-header">
            <h3 class="section-title indigo">Discover &amp; Watch Anywhere (0)</h3>
          </div>
          <div class="empty-box">Type at least 2 characters to search Anikoto streams &amp; Kitsu metadata.</div>
        </section>
      `;
    }
    const filtered = (state.catalogResults || []).filter((item) => !isInWatchlist(item));
    return `
      <section>
        <div class="section-header">
          <h3 class="section-title indigo">Discover &amp; Watch Anywhere (${filtered.length})</h3>
          <span class="hero-sub">Anikoto + Kitsu Catalogue</span>
        </div>
        ${
          state.catalogLoading
            ? `<div class="empty-box">Searching Anikoto &amp; Kitsu for "${esc(q)}"...</div>`
            : state.catalogError
            ? `<div class="alert-error">${esc(state.catalogError)}</div>`
            : filtered.length === 0
            ? `<div class="empty-box">No external titles found for "${esc(q)}".</div>`
            : `<div class="cards-grid">${filtered.map(renderUniversalCatalogCard).join("")}</div>`
        }
      </section>
    `;
  }

  function renderUniversalCatalogCard(item) {
    const busyPrefix = `${item.external_id}:`;
    const isBusy = Boolean(state.addingCatalogKey && state.addingCatalogKey.startsWith(busyPrefix));
    return `
      <article class="anime-card">
        <div class="poster-box">
          ${
            item.poster_url
              ? `<img src="${esc(item.poster_url)}" alt="${esc(item.title)}" loading="lazy" />`
              : `<span class="poster-row">No Art</span>`
          }
          ${item.rating !== null ? `<span class="rating-pill">★ ${item.rating.toFixed(1)}</span>` : ""}
        </div>
        <div class="card-body">
          <div>
            <div class="card-top">
              <h4 class="card-title">${esc(item.title)}</h4>
              ${
                item.dub_available
                  ? `<span class="status-badge status-ongoing">SUB/DUB</span>`
                  : item.watch_available
                  ? `<span class="status-badge status-plan">SUB</span>`
                  : ""
              }
            </div>
            <div class="meta-row">
              <span>${item.release_year ?? "TBA"}</span>
              <span>• ${item.episode_count !== null ? `${item.episode_count} eps` : "? eps"}</span>
              ${(item.genres || []).slice(0, 3).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}
            </div>
            ${item.synopsis ? `<p class="notes-line">${esc(item.synopsis)}</p>` : ""}
          </div>
          <div class="card-actions">
            <div class="btn-group">
              <button type="button" class="btn-watch" data-watch-ext-id="${esc(item.external_id)}">
                ▶ Watch Now
              </button>
              <button type="button" class="btn-chip btn-chip-indigo" data-qadd-id="${esc(item.external_id)}" data-qadd-status="Plan to Watch" ${isBusy ? "disabled" : ""}>
                ${state.addingCatalogKey === `${item.external_id}:Plan to Watch` ? "Adding..." : "Watch Later"}
              </button>
              <button type="button" class="btn-chip btn-chip-emerald" data-qadd-id="${esc(item.external_id)}" data-qadd-status="Completed" ${isBusy ? "disabled" : ""}>
                ${state.addingCatalogKey === `${item.external_id}:Completed` ? "Adding..." : "Already Watched"}
              </button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function filterRecords(records, q, statusFilter = "All") {
    const cleaned = q.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      if (!cleaned) return true;
      return (
        r.name.toLowerCase().includes(cleaned) ||
        r.genre.toLowerCase().includes(cleaned) ||
        r.platform.toLowerCase().includes(cleaned) ||
        r.franchise.toLowerCase().includes(cleaned) ||
        r.notes.toLowerCase().includes(cleaned)
      );
    });
  }

  function renderDashboard(boot) {
    const q = state.dashboardQuery;
    const matches = q.trim() ? filterRecords(boot.records, q) : [];
    const ongoing = boot.records.filter((r) => r.status === "Ongoing");
    const watchLater = boot.records.filter((r) => r.status === "Plan to Watch");

    return `
      <section>
        <div class="section-header">
          <h3 class="section-title">Continue Watching (${ongoing.length})</h3>
          ${ongoing.length ? `<button id="view-all-ongoing-btn" class="link-btn" type="button">View all →</button>` : ""}
        </div>
        ${
          ongoing.length === 0
            ? `<div class="empty-box">No ongoing anime right now. Tap <strong>+</strong> to start tracking.</div>`
            : `<div class="cards-grid">${ongoing.slice(0, 4).map(renderAnimeCard).join("")}</div>`
        }
      </section>

      <section class="hero-card">
        <div>
          <span class="hero-badge">PYTHON UI • APPS SCRIPT BRIDGE</span>
          <h2>Every story. One place.</h2>
          <p class="hero-sub">Synced with ${esc(CFG.animeTab)} via ${esc(CFG.storageMode)} • Rows 9–77 protected</p>
        </div>
        <div class="search-wrap hero-search-wrap">
          <input id="dashboard-search-input" class="search-input" type="search" value="${esc(q)}" placeholder="Search sheet or any anime on Kitsu..." />
          ${q ? `<button id="dashboard-search-clear" class="search-clear" type="button">✕</button>` : ""}
        </div>
      </section>

      <div id="universal-search-container" class="${q.trim() ? "" : "hidden"}">
        ${renderDashboardSearchSections(matches, q)}
      </div>

      <section>
        <div class="section-header">
          <h3 class="section-title">Watch Later (${watchLater.length})</h3>
        </div>
        ${
          watchLater.length === 0
            ? `<div class="empty-box">Plan to Watch queue is empty.</div>`
            : `<div class="cards-grid">${watchLater.slice(0, 4).map(renderAnimeCard).join("")}</div>`
        }
      </section>

      <section class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total Seasons</div><div class="kpi-value">${boot.kpis.total_seasons}</div></div>
        <div class="kpi-card"><div class="kpi-label">Completed</div><div class="kpi-value">${boot.kpis.completed_anime}</div></div>
        <div class="kpi-card"><div class="kpi-label">Episodes</div><div class="kpi-value">${boot.kpis.episodes_watched}</div></div>
        <div class="kpi-card"><div class="kpi-label">Hours</div><div class="kpi-value">${boot.kpis.hours_watched}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Series</div><div class="kpi-value">${boot.kpis.active_series}</div></div>
        <div class="kpi-card"><div class="kpi-label">Avg Rating</div><div class="kpi-value">${boot.kpis.average_rating}</div></div>
      </section>

      <section class="panels-grid">
        <div class="panel-card">
          <h3>Sheet Row Capacity</h3>
          <div class="kpi-value">${boot.capacity.used_slots} / ${boot.capacity.total_slots}</div>
          <p class="hero-sub" style="margin-top:6px;">
            Primary (9–58): ${boot.capacity.primary_used} used • ${boot.capacity.primary_remaining} free<br />
            Reserved (59–77): ${boot.capacity.reserved_used} used • ${boot.capacity.reserved_remaining} free
          </p>
        </div>
        <div class="panel-card">
          <h3>Status Mix</h3>
          ${CFG.statuses
            .map((st) => {
              const cnt = boot.records.filter((r) => r.status === st).length;
              return `<div class="diag-row" style="margin-bottom:4px;"><span style="color:#cbd5e1">${esc(st)}</span><strong>${cnt}</strong></div>`;
            })
            .join("")}
        </div>
        <div class="panel-card">
          <h3>Active Bridge</h3>
          <div class="diag-dl">
            <div class="diag-row"><dt>Mode</dt><dd>${esc(CFG.storageMode)}</dd></div>
            <div class="diag-row"><dt>Tab</dt><dd>${esc(CFG.animeTab)}</dd></div>
            <div class="diag-row"><dt>Cached</dt><dd>${boot.cached ? "Yes" : "Live"}</dd></div>
          </div>
        </div>
      </section>
    `;
  }

  function renderDashboardSearchSections(matches, q) {
    return `
      <div class="form-stack">
        <section>
          <div class="section-header">
            <h3 class="section-title cyan">In Your Watchlist (${matches.length})</h3>
            <button id="clear-dash-search-link" class="link-btn" type="button">Clear search</button>
          </div>
          ${
            matches.length === 0
              ? `<div class="empty-box">Not in your Anime Watchlist yet for "${esc(q.trim())}".</div>`
              : `<div class="cards-grid">${matches.map(renderAnimeCard).join("")}</div>`
          }
        </section>
        ${renderUniversalDiscoverSection(q)}
      </div>
    `;
  }

  function renderWatchlist(boot) {
    const q = state.watchlistQuery;
    const filtered = filterRecords(boot.records, q, state.watchlistFilter).sort((a, b) => {
      if (state.sortBy === "progress") return b.progress_percent - a.progress_percent;
      if (state.sortBy === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      if (state.sortBy === "name") return a.name.localeCompare(b.name);
      return a.row_number - b.row_number;
    });

    const pills = ["All", ...CFG.statuses]
      .map((st) => {
        const count = st === "All" ? boot.records.length : boot.records.filter((r) => r.status === st).length;
        return `<button type="button" class="pill-btn ${state.watchlistFilter === st ? "active" : ""}" data-status-pill="${esc(st)}">${esc(st)} (${count})</button>`;
      })
      .join("");

    return `
      <div class="toolbar-row">
        <div class="search-wrap" style="flex:1;">
          <input id="watchlist-search-input" class="search-input" type="search" value="${esc(q)}" placeholder="Search watchlist or discover new anime on Kitsu..." />
          ${q ? `<button id="watchlist-search-clear" class="search-clear" type="button">✕</button>` : ""}
        </div>
        <div class="toolbar-controls">
          <button id="group-franchise-btn" type="button" class="btn-ghost">${
            state.groupByFranchise ? "Franchises: On" : "Franchises"
          }</button>
          <select id="sort-select" class="select-input">
            <option value="row" ${state.sortBy === "row" ? "selected" : ""}>Sort: Sheet Row</option>
            <option value="progress" ${state.sortBy === "progress" ? "selected" : ""}>Sort: Progress %</option>
            <option value="rating" ${state.sortBy === "rating" ? "selected" : ""}>Sort: Rating</option>
            <option value="name" ${state.sortBy === "name" ? "selected" : ""}>Sort: Title A–Z</option>
          </select>
        </div>
      </div>

      <div class="filter-pills">${pills}</div>

      <div id="watchlist-search-container">
        ${renderWatchlistResults(filtered, q)}
      </div>
    `;
  }

  function renderWatchlistResults(filtered, q) {
    let listHtml = "";
    if (filtered.length === 0) {
      listHtml = `<div class="empty-box">No matching anime entries found in your watchlist.</div>`;
    } else if (state.groupByFranchise) {
      const buckets = {};
      filtered.forEach((r) => {
        const k = r.franchise?.trim() || "Standalone / Unassigned";
        if (!buckets[k]) buckets[k] = [];
        buckets[k].push(r);
      });
      listHtml = Object.entries(buckets)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([fname, recs]) => `
            <section>
              <div class="section-header">
                <h3 class="section-title cyan">${esc(fname)} (${recs.length})</h3>
              </div>
              <div class="cards-grid">${recs.map(renderAnimeCard).join("")}</div>
            </section>
          `
        )
        .join("");
    } else {
      listHtml = `<div class="cards-grid">${filtered.map(renderAnimeCard).join("")}</div>`;
    }

    return `
      <div class="form-stack">
        ${
          q.trim()
            ? `<div class="section-header"><h3 class="section-title cyan">In Your Watchlist (${filtered.length})</h3><button id="clear-wl-search-link" class="link-btn" type="button">Clear search</button></div>`
            : ""
        }
        ${listHtml}
        ${q.trim() ? renderUniversalDiscoverSection(q) : ""}
      </div>
    `;
  }

  function renderDiscover() {
    return `
      <div class="panel-card">
        <h3>Kitsu Anime Catalog</h3>
        <form id="discover-form" class="kitsu-row">
          <input id="discover-query-input" type="search" value="${esc(state.discoverQuery)}" placeholder="Search Kitsu (e.g. Frieren, Dandadan)..." />
          <button type="submit" class="btn-primary" ${state.discoverLoading ? "disabled" : ""}>${
            state.discoverLoading ? "Searching..." : "Search"
          }</button>
        </form>
      </div>
      ${state.discoverError ? `<div class="alert-error">${esc(state.discoverError)}</div>` : ""}
      <div class="cards-grid">
        ${(state.discoverResults || []).map(renderUniversalCatalogCard).join("")}
      </div>
    `;
  }

  function renderHealth() {
    const h = state.health;
    return `
      <div class="panel-card">
        <div class="section-header" style="margin:0;">
          <div>
            <h3 style="margin:0;">System Diagnostics</h3>
            <p class="hero-sub">Python → ${esc(CFG.storageMode)} → ${esc(CFG.animeTab)}</p>
          </div>
          <button id="run-health-btn" type="button" class="btn-ghost" ${state.healthLoading ? "disabled" : ""}>${
            state.healthLoading ? "Checking..." : "Run Check"
          }</button>
        </div>
      </div>
      ${state.healthError ? `<div class="alert-error">${esc(state.healthError)}</div>` : ""}
      ${
        h
          ? `
        <div class="panels-grid" style="grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));">
          <div class="panel-card">
            <h3>Connection Status (${esc(h.status).toUpperCase()})</h3>
            <dl class="diag-dl">
              <div class="diag-row"><dt>Connected</dt><dd>${h.sheet.connected ? "Yes" : "No"}</dd></div>
              <div class="diag-row"><dt>Spreadsheet ID</dt><dd>${esc(h.sheet.spreadsheet_id)}</dd></div>
              <div class="diag-row"><dt>Tab</dt><dd>${esc(h.sheet.tab_name)}</dd></div>
              <div class="diag-row"><dt>Source</dt><dd>${esc(h.sheet.credential_source || CFG.storageMode)}</dd></div>
              <div class="diag-row"><dt>Latency</dt><dd>${h.sheet.latency_ms !== null ? `${h.sheet.latency_ms} ms` : "—"}</dd></div>
            </dl>
            ${
              h.sheet.error
                ? `<div class="alert-error" style="margin-top:10px;"><div>${esc(h.sheet.error)}</div>${
                    h.sheet.diagnostic_hint ? `<div style="margin-top:4px;color:#fde68a">Next step: ${esc(h.sheet.diagnostic_hint)}</div>` : ""
                  }</div>`
                : ""
            }
          </div>
          <div class="panel-card">
            <h3>Formula &amp; KPI Protection</h3>
            <dl class="diag-dl">
              <div class="diag-row"><dt>B9 Poster MAP/REGEX</dt><dd>${
                h.formulas.b9_valid ? `Valid (${h.formulas.b9_regex_rules_count} rules)` : "Missing/Invalid"
              }</dd></div>
              <div class="diag-row"><dt>F/G Progress Formulas</dt><dd>${
                h.formulas.fg_healthy ? "Healthy" : `Check rows: ${h.formulas.rows_missing_fg.join(", ") || "Row 9"}`
              }</dd></div>
              <div class="diag-row"><dt>KPI Cells (A5:J5)</dt><dd>${
                h.kpis.valid ? "Valid" : `Check: ${h.kpis.missing_or_invalid.join(", ")}`
              }</dd></div>
            </dl>
          </div>
        </div>`
          : `<div class="empty-box">Running diagnostics...</div>`
      }
    `;
  }

  function renderMoviesSoon() {
    return `
      <div class="error-box" style="border-color: rgba(129, 140, 248, 0.4);">
        <h2>Movies Tracker — Coming Soon</h2>
        <p class="muted-note">Modular Omniverse domain ready for TMDB + Apps Script Movies Watchlist tab.</p>
        <button id="back-to-anime-btn" type="button" class="btn-primary">Return to Anime Tracker</button>
      </div>
    `;
  }

  function renderSearchSectionsOnly() {
    if (state.domain !== "anime") return;
    if (state.tab === "dashboard" && state.bootstrap) {
      const container = document.getElementById("universal-search-container");
      if (!container) return;
      const q = state.dashboardQuery;
      container.classList.toggle("hidden", !q.trim());
      if (q.trim()) {
        const matches = filterRecords(state.bootstrap.records, q);
        container.innerHTML = renderDashboardSearchSections(matches, q);
      } else {
        container.innerHTML = "";
      }
      bindDynamicContentEvents();
    } else if (state.tab === "watchlist" && state.bootstrap) {
      const container = document.getElementById("watchlist-search-container");
      if (!container) return;
      const filtered = filterRecords(state.bootstrap.records, state.watchlistQuery, state.watchlistFilter);
      container.innerHTML = renderWatchlistResults(filtered, state.watchlistQuery);
      bindDynamicContentEvents();
    } else if (state.tab === "discover") {
      render();
    }
  }

  function updateHeaderAndNavChrome() {
    document.querySelectorAll("[data-domain-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-domain-btn") === state.domain);
    });
    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab-btn") === state.tab);
    });
    const backBtn = document.getElementById("mobile-back-btn");
    if (backBtn) backBtn.classList.toggle("hidden", !canGoBack());
    const authBtn = document.getElementById("auth-btn");
    if (authBtn) authBtn.classList.toggle("auth-active", getAuthConfig().mode !== "none");
  }

  function render() {
    updateHeaderAndNavChrome();
    const main = document.getElementById("main-content");
    if (!main) return;

    const activeElId = document.activeElement?.id || "";
    const selectionStart =
      document.activeElement && "selectionStart" in document.activeElement
        ? document.activeElement.selectionStart
        : null;

    if (state.domain === "movies") {
      main.innerHTML = renderMoviesSoon();
    } else if (state.tab === "health") {
      main.innerHTML = renderHealth();
    } else if (state.tab === "discover") {
      main.innerHTML = renderDiscover();
    } else if (state.loading && !state.bootstrap) {
      main.innerHTML = `<div class="empty-box">Connecting Python UI → ${esc(CFG.storageMode)} → ${esc(CFG.animeTab)}...</div>`;
    } else if (state.loadError && !state.bootstrap) {
      main.innerHTML = `
        <div class="error-box">
          <h2>Unable to Connect to Spreadsheet Brain</h2>
          <p class="muted-note">${esc(state.loadError)}</p>
          <div class="btn-group" style="justify-content:center;">
            <button id="retry-boot-btn" type="button" class="btn-primary">Retry</button>
            <button id="open-diag-btn" type="button" class="btn-ghost">Open Diagnostics</button>
          </div>
        </div>
      `;
    } else if (state.bootstrap) {
      main.innerHTML = state.tab === "dashboard" ? renderDashboard(state.bootstrap) : renderWatchlist(state.bootstrap);
    }

    bindDynamicContentEvents();

    if (activeElId) {
      const restored = document.getElementById(activeElId);
      if (restored && typeof restored.focus === "function") {
        restored.focus();
        if (selectionStart !== null && typeof restored.setSelectionRange === "function") {
          restored.setSelectionRange(selectionStart, selectionStart);
        }
      }
    }
  }

  function bindDynamicContentEvents() {
    const dashInput = document.getElementById("dashboard-search-input");
    if (dashInput) {
      dashInput.oninput = (e) => {
        state.dashboardQuery = e.target.value;
        updateHeaderAndNavChrome();
        triggerUniversalCatalogSearch(state.dashboardQuery);
      };
    }
    const dashClear = document.getElementById("dashboard-search-clear");
    if (dashClear) {
      dashClear.onclick = () => {
        state.dashboardQuery = "";
        triggerUniversalCatalogSearch("");
        render();
      };
    }
    const clearDashLink = document.getElementById("clear-dash-search-link");
    if (clearDashLink) {
      clearDashLink.onclick = () => {
        state.dashboardQuery = "";
        triggerUniversalCatalogSearch("");
        render();
      };
    }

    const wlInput = document.getElementById("watchlist-search-input");
    if (wlInput) {
      wlInput.oninput = (e) => {
        state.watchlistQuery = e.target.value;
        updateHeaderAndNavChrome();
        triggerUniversalCatalogSearch(state.watchlistQuery);
      };
    }
    const wlClear = document.getElementById("watchlist-search-clear");
    if (wlClear) {
      wlClear.onclick = () => {
        state.watchlistQuery = "";
        triggerUniversalCatalogSearch("");
        render();
      };
    }
    const clearWlLink = document.getElementById("clear-wl-search-link");
    if (clearWlLink) {
      clearWlLink.onclick = () => {
        state.watchlistQuery = "";
        triggerUniversalCatalogSearch("");
        render();
      };
    }

    const viewAllOngoing = document.getElementById("view-all-ongoing-btn");
    if (viewAllOngoing) {
      viewAllOngoing.onclick = () =>
        navigateTo({ domain: "anime", tab: "watchlist", watchlistFilter: "Ongoing" });
    }

    document.querySelectorAll("[data-status-pill]").forEach((btn) => {
      btn.onclick = () => {
        state.watchlistFilter = btn.getAttribute("data-status-pill") || "All";
        render();
      };
    });

    const groupBtn = document.getElementById("group-franchise-btn");
    if (groupBtn) {
      groupBtn.onclick = () => {
        state.groupByFranchise = !state.groupByFranchise;
        render();
      };
    }
    const sortSel = document.getElementById("sort-select");
    if (sortSel) {
      sortSel.onchange = (e) => {
        state.sortBy = e.target.value;
        render();
      };
    }

    document.querySelectorAll("[data-watch-row]").forEach((btn) => {
      btn.onclick = () => {
        const row = Number(btn.getAttribute("data-watch-row"));
        const rec = state.bootstrap?.records.find((r) => r.row_number === row);
        if (!rec) return;
        const nextEp =
          rec.episodes_in_season > 0 && rec.episode_watching_now < rec.episodes_in_season
            ? rec.episode_watching_now + 1
            : Math.max(1, rec.episode_watching_now);
        void openWatchPlayer({
          title: rec.name,
          episode: nextEp,
          slug: "",
          metaItem: null,
        });
      };
    });
    document.querySelectorAll("[data-watch-ext-id]").forEach((btn) => {
      btn.onclick = () => {
        const extId = btn.getAttribute("data-watch-ext-id");
        const pool = state.tab === "discover" ? state.discoverResults : state.catalogResults;
        const item = (pool || []).find((i) => String(i.external_id) === String(extId));
        if (!item) return;
        void openWatchPlayer({
          title: item.title,
          episode: 1,
          slug: item.slug || "",
          metaItem: item,
        });
      };
    });
    document.querySelectorAll("[data-inc-row]").forEach((btn) => {
      btn.onclick = () => void incrementEpisode(Number(btn.getAttribute("data-inc-row")));
    });
    document.querySelectorAll("[data-edit-row]").forEach((btn) => {
      btn.onclick = () => {
        const row = Number(btn.getAttribute("data-edit-row"));
        const rec = state.bootstrap?.records.find((r) => r.row_number === row);
        if (rec) openAnimeModal(rec);
      };
    });
    document.querySelectorAll("[data-enrich-row]").forEach((btn) => {
      btn.onclick = () => {
        const row = Number(btn.getAttribute("data-enrich-row"));
        const rec = state.bootstrap?.records.find((r) => r.row_number === row);
        if (rec) void enrichRow(row, rec.name);
      };
    });
    document.querySelectorAll("[data-qadd-id]").forEach((btn) => {
      btn.onclick = () => {
        const extId = btn.getAttribute("data-qadd-id");
        const status = btn.getAttribute("data-qadd-status");
        const pool = state.tab === "discover" ? state.discoverResults : state.catalogResults;
        const item = (pool || []).find((i) => String(i.external_id) === String(extId));
        if (item && status) void quickAddFromCatalog(item, status);
      };
    });

    const retryBtn = document.getElementById("retry-boot-btn");
    if (retryBtn) retryBtn.onclick = () => void loadBootstrap(true);
    const openDiagBtn = document.getElementById("open-diag-btn");
    if (openDiagBtn) {
      openDiagBtn.onclick = () =>
        navigateTo({ domain: state.domain, tab: "health", watchlistFilter: state.watchlistFilter });
    }
    const runHealthBtn = document.getElementById("run-health-btn");
    if (runHealthBtn) runHealthBtn.onclick = () => void loadHealth();
    const backAnimeBtn = document.getElementById("back-to-anime-btn");
    if (backAnimeBtn) {
      backAnimeBtn.onclick = () =>
        navigateTo({ domain: "anime", tab: "dashboard", watchlistFilter: "All" });
    }

    const discoverForm = document.getElementById("discover-form");
    if (discoverForm) {
      discoverForm.onsubmit = async (e) => {
        e.preventDefault();
        const input = document.getElementById("discover-query-input");
        const q = (input?.value || "").trim();
        state.discoverQuery = input?.value || "";
        if (!q) return;
        state.discoverLoading = true;
        state.discoverError = null;
        render();
        try {
          const res = await apiRequest(
            `/watch/search?q=${encodeURIComponent(q)}&limit=10`,
            {},
            "Searching Anikoto + Kitsu catalogue..."
          );
          state.discoverResults = res.results || [];
        } catch (err) {
          state.discoverError = err instanceof Error ? err.message : "Catalog search failed.";
          state.discoverResults = [];
        } finally {
          state.discoverLoading = false;
          render();
        }
      };
    }
  }

  /* ---------------- Static Chrome Wiring ---------------- */
  function init() {
    document.getElementById("brand-home-btn")?.addEventListener("click", () => goHome());
    document.querySelectorAll("[data-domain-btn]").forEach((btn) => {
      btn.onclick = () =>
        navigateTo({
          domain: btn.getAttribute("data-domain-btn") || "anime",
          tab: state.tab,
          watchlistFilter: state.watchlistFilter,
        });
    });

    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.onclick = () => {
        const nextTab = btn.getAttribute("data-tab-btn") || "dashboard";
        navigateTo({
          domain: "anime",
          tab: nextTab,
          watchlistFilter: nextTab === "watchlist" ? "All" : state.watchlistFilter,
        });
      };
    });

    document.getElementById("mobile-back-btn").onclick = () => applyBack(false);
    document.getElementById("refresh-btn").onclick = () => {
      if (state.tab === "health") void loadHealth();
      else void loadBootstrap(true);
    };
    document.getElementById("fab-add-btn").onclick = () => openAnimeModal(null, null);
    document.getElementById("auth-btn").onclick = () => openAuthModal();

    document.getElementById("anime-modal-close").onclick = closeAnimeModal;
    document.getElementById("form-cancel-btn").onclick = closeAnimeModal;
    document.getElementById("auth-modal-close").onclick = closeAuthModal;
    document.getElementById("auth-cancel-btn").onclick = closeAuthModal;

    document.getElementById("auth-mode").onchange = (e) => {
      document.getElementById("auth-token-wrap").classList.toggle("hidden", e.target.value === "none");
    };
    document.getElementById("auth-form").onsubmit = (e) => {
      e.preventDefault();
      const mode = document.getElementById("auth-mode").value;
      const token = mode === "none" ? "" : document.getElementById("auth-token").value.trim();
      saveAuthConfig({ mode, token });
      closeAuthModal();
      void loadBootstrap(true);
    };

    document.getElementById("modal-kitsu-btn").onclick = async () => {
      const q = (
        document.getElementById("modal-kitsu-query").value ||
        document.getElementById("form-name").value
      ).trim();
      if (!q) return;
      const box = document.getElementById("modal-kitsu-results");
      box.innerHTML = `<span class="hero-sub">Searching Kitsu...</span>`;
      try {
        const res = await apiRequest(`/catalog/search?q=${encodeURIComponent(q)}&domain=anime&limit=4`);
        const items = res.results || [];
        box.innerHTML = items
          .map(
            (item, idx) => `
            <button type="button" class="kitsu-mini-item" data-mini-idx="${idx}">
              ${item.poster_url ? `<img src="${esc(item.poster_url)}" alt="${esc(item.title)}" />` : ""}
              <div>
                <div style="font-size:12px;font-weight:700;">${esc(item.title)}</div>
                <div style="font-size:10px;color:#94a3b8;">${item.release_year || "N/A"} • ${item.episode_count ?? "?"} eps</div>
              </div>
            </button>
          `
          )
          .join("");
        box.querySelectorAll("[data-mini-idx]").forEach((el) => {
          el.onclick = () => {
            const item = items[Number(el.getAttribute("data-mini-idx"))];
            if (!item) return;
            document.getElementById("form-name").value = item.title;
            if (item.episode_count !== null) document.getElementById("form-ep-total").value = String(item.episode_count);
            if (item.genres?.length) document.getElementById("form-genre").value = item.genres.slice(0, 3).join(", ");
            if (item.poster_url) document.getElementById("form-cat-poster").value = item.poster_url;
            if (item.synopsis) document.getElementById("form-cat-synopsis").value = item.synopsis;
            if (item.release_year) document.getElementById("form-cat-year").value = String(item.release_year);
            if (item.source_url) document.getElementById("form-cat-source").value = item.source_url;
            box.innerHTML = "";
          };
        });
      } catch {
        box.innerHTML = `<span class="hero-sub">Kitsu lookup failed; fill manually.</span>`;
      }
    };

    document.getElementById("anime-form").onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("anime-modal-error");
      errEl.classList.add("hidden");
      const rowNum = document.getElementById("form-row-number").value;
      const expectedName = document.getElementById("form-expected-name").value;
      const ratingRaw = document.getElementById("form-rating").value.trim();
      const yearRaw = document.getElementById("form-cat-year").value.trim();

      const body = {
        name: document.getElementById("form-name").value.trim(),
        status: document.getElementById("form-status").value,
        episode_watching_now: Number.parseInt(document.getElementById("form-ep-now").value || "0", 10),
        episodes_in_season: Number.parseInt(document.getElementById("form-ep-total").value || "0", 10),
        genre: document.getElementById("form-genre").value.trim(),
        platform: document.getElementById("form-platform").value.trim(),
        rating: ratingRaw ? Number.parseFloat(ratingRaw) : null,
        notes: document.getElementById("form-notes").value.trim(),
        franchise: document.getElementById("form-franchise").value.trim(),
        catalogue_poster_url: document.getElementById("form-cat-poster").value.trim() || null,
        catalogue_synopsis: document.getElementById("form-cat-synopsis").value.trim(),
        catalogue_release_year: yearRaw ? Number.parseInt(yearRaw, 10) : null,
        catalogue_source_url: document.getElementById("form-cat-source").value.trim() || null,
      };

      const submitBtn = document.getElementById("form-submit-btn");
      submitBtn.disabled = true;
      try {
        if (rowNum) {
          body.expected_name = expectedName;
          const updated = await apiRequest(
            `/anime/${rowNum}`,
            { method: "PATCH", body: JSON.stringify(body) },
            `Saving Row ${rowNum} via Apps Script...`
          );
          pushToast("success", `Updated '${updated.name}' (Row ${updated.row_number})`);
        } else {
          const created = await apiRequest(
            "/anime",
            { method: "POST", body: JSON.stringify(body) },
            "Adding anime via Apps Script..."
          );
          pushToast("success", `Added '${created.name}' to Row ${created.row_number}`);
        }
        closeAnimeModal();
        await loadBootstrap(true);
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : "Failed to save anime.";
        errEl.classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
      }
    };

    document.getElementById("form-delete-btn").onclick = async () => {
      const rowNum = document.getElementById("form-row-number").value;
      const expectedName = document.getElementById("form-expected-name").value;
      if (!rowNum || !expectedName) return;
      if (!window.confirm(`Clear writable cells for "${expectedName}" on Row ${rowNum}? (B, F, G formulas stay intact)`)) {
        return;
      }
      const errEl = document.getElementById("anime-modal-error");
      try {
        await apiRequest(
          `/anime/${rowNum}?expected_name=${encodeURIComponent(expectedName)}`,
          { method: "DELETE" },
          `Clearing Row ${rowNum} via Apps Script...`
        );
        pushToast("success", `Cleared writable cells on Row ${rowNum}`);
        closeAnimeModal();
        await loadBootstrap(true);
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : "Delete failed.";
        errEl.classList.remove("hidden");
      }
    };

    setupEdgeSwipeBack();
    setupWatchKeyboardShortcuts();
    void loadBootstrap(false);
  }

  /* ============================================================================
   * MODULAR WATCH PLAYER ARCHITECTURE
   *  1. PlayerPlugins      — extension registry (auto-next, playback speed, skip intro, movies)
   *  2. PlayerState        — normalized player state, active server, Sheet record lookup
   *  3. PlayerOverlayTimer — 3.5s auto-hide overlay timer manager (playing vs paused)
   *  4. PlayerFullscreen   — native / webkit / CSS fallback fullscreen + auto-hide sync
   *  5. PlayerControls     — Play/Pause, +/-10s seek, scrubber, volume, CC, sync
   *  6. PlayerGestures     — Center tap Play/Pause + Left/Right double-tap -10s/+10s + hover wake
   *  7. PlayerEngine       — Lifecycle (open/close/load/switch/failover/render/mount/cleanup)
   * ============================================================================ */

  const CONTROLS_HIDE_DELAY_MS = 3500;
  const DOUBLE_TAP_WINDOW_MS = 320;
  const LOCK_HINT_HIDE_DELAY_MS = 3000;
  const IFRAME_LOAD_TIMEOUT_MS = 8000;
  const AUTO_NEXT_COUNTDOWN_SEC = 5;
  const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

  const PlayerPlugins = {
    _plugins: [],
    register(plugin) {
      if (!plugin || typeof plugin !== "object") return;
      if (plugin.id && this._plugins.some((p) => p.id === plugin.id)) return;
      this._plugins.push(plugin);
    },
    unregister(pluginId) {
      if (!pluginId) return;
      this._plugins = this._plugins.filter((p) => p.id !== pluginId);
    },
    collectHtml(hookName, ctx) {
      return this._plugins
        .map((plugin) => (typeof plugin[hookName] === "function" ? String(plugin[hookName](ctx) || "") : ""))
        .filter(Boolean)
        .join("");
    },
    notify(hookName, ctx) {
      this._plugins.forEach((plugin) => {
        if (typeof plugin[hookName] === "function") {
          try {
            plugin[hookName](ctx);
          } catch {}
        }
      });
    },
  };

  const PlayerState = {
    resetForOpen({ slug = "", title = "", episode = 1, metaItem = null, mediaType = "anime" }) {
      const epNum = Math.max(1, Number(episode) || 1);
      Object.assign(state.player, {
        open: true,
        loading: true,
        error: null,
        slug: slug || "",
        title: title || slug,
        episode: epNum,
        audioType: "sub",
        serverIdx: 0,
        data: null,
        failedServers: {},
        fallbackPrompt: null,
        metaItem: metaItem || null,
        mediaType: mediaType || "anime",
        pendingSeekTime: null,
        playing: false,
        controlsVisible: true,
        isFullscreen: false,
        cssFullscreen: false,
        cssLandscape: false,
        screenLocked: false,
        lockHintVisible: false,
        settingsOpen: false,
        autoNextCountdown: null,
        autoNextCancelledEp: null,
        epRangeStart: Math.floor((epNum - 1) / 100) * 100 + 1,
        epFilterQuery: "",
        currentTime: 0,
        duration: 0,
        bufferedPct: 0,
        useProxy: false,
        popupBlockEnabled: true,
        rippleDir: null,
      });
    },
    getActiveServer() {
      const servers = state.player.data?.servers || [];
      return servers[state.player.serverIdx] || servers[0] || null;
    },
    findSheetRecord() {
      const records = state.bootstrap?.records || [];
      const targetTitle = state.player.data?.title || state.player.title;
      const tKey = normalizeTitle(targetTitle);
      const origKey = normalizeTitle(state.player.title);
      const srcUrl = state.player.metaItem?.source_url || "";
      return records.find((r) => {
        const n = normalizeTitle(r.name);
        return n === tKey || n === origKey || (srcUrl && r.catalogue_source_url === srcUrl);
      });
    },
  };

  const PlayerOverlayTimer = {
    _timerId: null,
    _lockHintTimerId: null,
    _scrubbing: false,
    _resolveVideo(videoEl = null) {
      return videoEl || document.getElementById("watch-video");
    },
    isPlaying(videoEl = null) {
      const video = this._resolveVideo(videoEl);
      if (video) return Boolean(!video.paused && !video.ended);
      return Boolean(state.player.playing);
    },
    applyVisibility(visible, videoEl = null) {
      const nextVisible = Boolean(visible);
      state.player.controlsVisible = nextVisible;
      if (!nextVisible && state.player.settingsOpen) {
        state.player.settingsOpen = false;
        const pop = document.getElementById("player-settings-popover");
        if (pop) pop.classList.add("hidden");
        const gear = document.getElementById("ctrl-settings-btn");
        if (gear) gear.classList.remove("active");
      }
      const stage = document.getElementById("player-stage");
      const controlsBar = document.getElementById("player-controls-bar");
      const playing = this.isPlaying(videoEl);
      if (stage) {
        stage.classList.toggle("controls-hidden", !nextVisible);
        stage.classList.toggle("is-playing", playing);
      }
      if (controlsBar) {
        controlsBar.setAttribute("aria-hidden", nextVisible ? "false" : "true");
      }
    },
    clear() {
      if (this._timerId !== null) {
        clearTimeout(this._timerId);
        this._timerId = null;
      }
    },
    clearLockHint() {
      if (this._lockHintTimerId !== null) {
        clearTimeout(this._lockHintTimerId);
        this._lockHintTimerId = null;
      }
    },
    revealUnlockHint() {
      state.player.lockHintVisible = true;
      const pill = document.getElementById("player-unlock-pill");
      if (pill) pill.classList.remove("hidden");
      this.clearLockHint();
      this._lockHintTimerId = setTimeout(() => {
        this._lockHintTimerId = null;
        state.player.lockHintVisible = false;
        const p = document.getElementById("player-unlock-pill");
        if (p) p.classList.add("hidden");
      }, LOCK_HINT_HIDE_DELAY_MS);
    },
    scheduleHide(videoEl = null) {
      this.clear();
      if (
        !state.player.open ||
        this._scrubbing ||
        state.player.settingsOpen ||
        state.player.screenLocked ||
        !this.isPlaying(videoEl)
      ) {
        return;
      }
      this._timerId = setTimeout(() => {
        this._timerId = null;
        if (
          state.player.open &&
          !this._scrubbing &&
          !state.player.settingsOpen &&
          !state.player.screenLocked &&
          this.isPlaying(videoEl)
        ) {
          this.applyVisibility(false, videoEl);
        }
      }, CONTROLS_HIDE_DELAY_MS);
    },
    showAndSchedule(videoEl = null) {
      if (state.player.screenLocked) {
        this.revealUnlockHint();
        return;
      }
      this.applyVisibility(true, videoEl);
      if (this.isPlaying(videoEl) && !this._scrubbing && !state.player.settingsOpen) {
        this.scheduleHide(videoEl);
      } else {
        this.clear();
      }
    },
    showPersistent(videoEl = null) {
      this.clear();
      this.applyVisibility(true, videoEl);
    },
    hideNow(videoEl = null) {
      if (!this.isPlaying(videoEl) || this._scrubbing) {
        this.showPersistent(videoEl);
        return;
      }
      this.clear();
      this.applyVisibility(false, videoEl);
    },
    toggleVisibility(videoEl = null) {
      if (state.player.screenLocked) {
        this.revealUnlockHint();
        return;
      }
      if (!this.isPlaying(videoEl)) {
        this.showPersistent(videoEl);
        return;
      }
      if (state.player.controlsVisible) {
        this.hideNow(videoEl);
      } else {
        this.showAndSchedule(videoEl);
      }
    },
    onUserActivity(videoEl = null) {
      this.showAndSchedule(videoEl);
    },
    setScrubbing(active, videoEl = null) {
      this._scrubbing = Boolean(active);
      if (this._scrubbing) {
        this.showPersistent(videoEl);
      } else {
        this.showAndSchedule(videoEl);
      }
    },
    onPlaybackStateChange(videoEl = null) {
      if (this.isPlaying(videoEl)) {
        this.showAndSchedule(videoEl);
      } else {
        this.showPersistent(videoEl);
      }
    },
    cleanup() {
      this.clear();
      this.clearLockHint();
      this._scrubbing = false;
      state.player.controlsVisible = true;
      state.player.lockHintVisible = false;
      const stage = document.getElementById("player-stage");
      if (stage) {
        stage.classList.remove("controls-hidden", "is-playing");
      }
    },
  };

  const PlayerFullscreen = {
    _bound: false,
    _hadNativeFs: false,
    _wantsLandscape: false,
    _switchingToCssLandscape: false,
    _landscapeCheckTimer: null,
    _savedDrawerScrollTop: null,
    _savedWindowScrollY: null,
    _savedBodyOverflow: null,
    _savedHtmlOverflow: null,
    _onChangeHandler: null,
    _onViewportHandler: null,
    _clearLandscapeTimer() {
      if (this._landscapeCheckTimer !== null) {
        clearTimeout(this._landscapeCheckTimer);
        this._landscapeCheckTimer = null;
      }
    },
    getNativeElement() {
      return (
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement ||
        null
      );
    },
    isPortraitViewport() {
      const w = Number(window.innerWidth || 0);
      const h = Number(window.innerHeight || 0);
      return h > w;
    },
    isMobileDevice() {
      const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      const uaMobile = /Android|iPhone|iPad|iPod|Mobile|webOS/i.test(String(navigator.userAgent || ""));
      const smallScreen =
        Number(window.innerWidth || 0) > 0 && (this.isPortraitViewport() || window.innerWidth <= 820);
      return Boolean(coarse || uaMobile || smallScreen);
    },
    isActive() {
      return Boolean(this.getNativeElement() || state.player.cssFullscreen || state.player.cssLandscape);
    },
    async _lockLandscape() {
      try {
        const orientation = window.screen?.orientation;
        const lockFn = orientation?.lock;
        if (typeof lockFn === "function") {
          try {
            await lockFn.call(orientation, "landscape");
            return true;
          } catch {
            try {
              await lockFn.call(orientation, "landscape-primary");
              return true;
            } catch {}
          }
        }
      } catch {}
      return false;
    },
    _unlockOrientation() {
      try {
        window.screen?.orientation?.unlock?.();
      } catch {}
    },
    _lockBodyScroll() {
      const drawer = document.getElementById("watch-player-drawer");
      if (drawer && this._savedDrawerScrollTop === null) {
        this._savedDrawerScrollTop = Number(drawer.scrollTop || 0);
      }
      if (this._savedWindowScrollY === null) {
        const sy = Number(window.scrollY || window.pageYOffset || 0);
        if (sy > 0) this._savedWindowScrollY = sy;
      }
      if (document.body) {
        if (this._savedBodyOverflow === null && document.body.style) {
          this._savedBodyOverflow = document.body.style.overflow || "";
        }
        document.body.classList?.add?.("watch-fs-lock");
        if (document.body.style) {
          document.body.style.overflow = "hidden";
        }
      }
      if (document.documentElement) {
        if (this._savedHtmlOverflow === null && document.documentElement.style) {
          this._savedHtmlOverflow = document.documentElement.style.overflow || "";
        }
        document.documentElement.classList?.add?.("watch-fs-lock");
        if (document.documentElement.style) {
          document.documentElement.style.overflow = "hidden";
        }
      }
    },
    _restoreBodyScroll() {
      document.body?.classList?.remove?.("watch-fs-lock");
      if (document.body?.style && this._savedBodyOverflow !== null) {
        document.body.style.overflow = this._savedBodyOverflow;
      }
      this._savedBodyOverflow = null;
      document.documentElement?.classList?.remove?.("watch-fs-lock");
      if (document.documentElement?.style && this._savedHtmlOverflow !== null) {
        document.documentElement.style.overflow = this._savedHtmlOverflow;
      }
      this._savedHtmlOverflow = null;
      if (this._savedDrawerScrollTop !== null) {
        const drawer = document.getElementById("watch-player-drawer");
        if (drawer && typeof drawer.scrollTop === "number") {
          drawer.scrollTop = this._savedDrawerScrollTop;
        }
        this._savedDrawerScrollTop = null;
      }
      if (this._savedWindowScrollY !== null) {
        const sy = this._savedWindowScrollY;
        this._savedWindowScrollY = null;
        try {
          if (typeof window.scrollTo === "function") {
            window.scrollTo(0, sy);
          }
        } catch {}
      }
    },
    _exitNativeForCssLandscape() {
      if (!this.getNativeElement()) return;
      this._switchingToCssLandscape = true;
      try {
        if (typeof document.exitFullscreen === "function") {
          void document.exitFullscreen().catch(() => {
            this._switchingToCssLandscape = false;
          });
          return;
        }
        if (typeof document.webkitExitFullscreen === "function") {
          document.webkitExitFullscreen();
          return;
        }
        if (typeof document.mozCancelFullScreen === "function") {
          document.mozCancelFullScreen();
          return;
        }
        if (typeof document.msExitFullscreen === "function") {
          document.msExitFullscreen();
          return;
        }
      } catch {}
      this._switchingToCssLandscape = false;
    },
    _syncViewportVars() {
      const stage = document.getElementById("player-stage");
      if (!stage || !stage.style) return;
      if (!this.isActive() || !state.player.cssLandscape) {
        stage.style.removeProperty?.("--watch-fs-vw");
        stage.style.removeProperty?.("--watch-fs-vh");
        return;
      }
      const rect = typeof stage.getBoundingClientRect === "function" ? stage.getBoundingClientRect() : null;
      const vw = Math.round(
        (rect && rect.width > 0 ? rect.width : 0) ||
          Number(stage.clientWidth || 0) ||
          Number(window.innerWidth || 0) ||
          Number(document.documentElement?.clientWidth || 0)
      );
      const vh = Math.round(
        (rect && rect.height > 0 ? rect.height : 0) ||
          Number(stage.clientHeight || 0) ||
          Number(window.innerHeight || 0) ||
          Number(document.documentElement?.clientHeight || 0)
      );
      if (vw > 0 && vh > 0 && typeof stage.style.setProperty === "function") {
        stage.style.setProperty("--watch-fs-vw", `${vw}px`);
        stage.style.setProperty("--watch-fs-vh", `${vh}px`);
      }
    },
    syncUi() {
      const active = this.isActive();
      state.player.isFullscreen = active;
      const stage = document.getElementById("player-stage");
      const drawer = document.getElementById("watch-player-drawer");
      const fsBtn = document.getElementById("ctrl-fs-btn");
      const fsFallback = document.getElementById("watch-fs-fallback");
      const useCssFs = Boolean(state.player.cssFullscreen || state.player.cssLandscape);
      if (active) {
        this._lockBodyScroll();
      } else {
        this._restoreBodyScroll();
      }
      if (stage) {
        stage.classList.toggle("is-fullscreen", active);
        stage.classList.toggle("is-css-fullscreen", useCssFs);
        stage.classList.toggle("is-css-landscape", Boolean(state.player.cssLandscape));
      }
      if (drawer) {
        drawer.classList.toggle("is-css-fullscreen", Boolean(useCssFs || active));
      }
      this._syncViewportVars();
      if (fsBtn) {
        fsBtn.classList.toggle("active", active);
        fsBtn.setAttribute("aria-label", active ? "Exit Fullscreen" : "Enter Fullscreen");
        fsBtn.setAttribute("title", active ? "Exit Fullscreen" : "Fullscreen");
      }
      if (fsFallback) {
        fsFallback.textContent = active ? "Exit Fullscreen" : "Fullscreen";
      }
      PlayerOverlayTimer.onPlaybackStateChange(document.getElementById("watch-video"));
    },
    enterCssFallback(forceLandscape = false) {
      state.player.cssFullscreen = true;
      state.player.cssLandscape = Boolean(
        forceLandscape || ((this._wantsLandscape || this.isMobileDevice()) && this.isPortraitViewport())
      );
      this.syncUi();
    },
    _schedulePortraitLandscapeFallback() {
      this._clearLandscapeTimer();
      this._landscapeCheckTimer = setTimeout(() => {
        this._landscapeCheckTimer = null;
        if (!state.player.open || !this.isActive()) return;
        if (this._wantsLandscape && this.isPortraitViewport()) {
          this.enterCssFallback(true);
        }
      }, 120);
    },
    enter() {
      const stage = document.getElementById("player-stage");
      if (!stage) return;
      this._clearLandscapeTimer();
      this._switchingToCssLandscape = false;
      if (state.player.screenLocked || state.player.lockHintVisible) {
        PlayerControls.setScreenLocked(false);
      }
      const portraitNow = this.isPortraitViewport();
      this._wantsLandscape = Boolean(this.isMobileDevice() || portraitNow);

      let nativePromise = null;
      let nativeSyncActive = false;
      try {
        if (typeof stage.requestFullscreen === "function") {
          const res = stage.requestFullscreen();
          if (res && typeof res.then === "function") {
            nativePromise = res.then(() => true).catch(() => false);
          } else {
            nativeSyncActive = Boolean(this.getNativeElement());
          }
        } else if (typeof stage.webkitRequestFullscreen === "function") {
          stage.webkitRequestFullscreen();
          nativeSyncActive = Boolean(this.getNativeElement());
        } else if (typeof stage.mozRequestFullScreen === "function") {
          stage.mozRequestFullScreen();
          nativeSyncActive = Boolean(this.getNativeElement());
        } else if (typeof stage.msRequestFullscreen === "function") {
          stage.msRequestFullscreen();
          nativeSyncActive = Boolean(this.getNativeElement());
        }
      } catch {}

      const immediateLockPromise = this._wantsLandscape ? this._lockLandscape() : Promise.resolve(false);

      if (portraitNow || !nativeSyncActive) {
        this.enterCssFallback(this._wantsLandscape && portraitNow);
      }

      const finalizeAfterNative = async (nativeOk) => {
        if (!state.player.open || !this.isActive()) return;
        if (nativeOk && this.getNativeElement()) {
          this._hadNativeFs = true;
        }
        let locked = await immediateLockPromise;
        if (!state.player.open || !this.isActive()) return;

        if (nativeOk && this._wantsLandscape && !locked) {
          locked = await this._lockLandscape();
          if (!state.player.open || !this.isActive()) return;
        }

        if (this.getNativeElement()) {
          this._hadNativeFs = true;
        }

        if (!this.isPortraitViewport()) {
          state.player.cssLandscape = false;
          state.player.cssFullscreen = !(nativeOk && this.getNativeElement());
          this.syncUi();
          return;
        }

        if (this._wantsLandscape) {
          this.enterCssFallback(true);
          if (locked && this.getNativeElement()) {
            this._schedulePortraitLandscapeFallback();
          }
          return;
        }

        if (!nativeOk && !this.getNativeElement()) {
          this.enterCssFallback(false);
        }
      };

      if (nativePromise) {
        void nativePromise.then((ok) => finalizeAfterNative(ok));
      } else {
        void finalizeAfterNative(nativeSyncActive);
      }
    },
    exit() {
      this._clearLandscapeTimer();
      this._wantsLandscape = false;
      this._hadNativeFs = false;
      this._switchingToCssLandscape = false;
      state.player.cssFullscreen = false;
      state.player.cssLandscape = false;
      this._restoreBodyScroll();
      this._unlockOrientation();
      if (this.getNativeElement()) {
        try {
          if (typeof document.exitFullscreen === "function") {
            void document.exitFullscreen().catch(() => {});
          } else if (typeof document.webkitExitFullscreen === "function") {
            document.webkitExitFullscreen();
          } else if (typeof document.mozCancelFullScreen === "function") {
            document.mozCancelFullScreen();
          } else if (typeof document.msExitFullscreen === "function") {
            document.msExitFullscreen();
          }
        } catch {}
      }
      this.syncUi();
    },
    toggle() {
      if (this.isActive()) {
        this.exit();
      } else {
        this.enter();
      }
    },
    bind() {
      if (this._bound) return;
      this._bound = true;
      this._hadNativeFs = Boolean(this.getNativeElement());
      this._onChangeHandler = () => {
        const nativeEl = this.getNativeElement();
        if (!nativeEl && this._switchingToCssLandscape) {
          this._switchingToCssLandscape = false;
          this._hadNativeFs = false;
          this.syncUi();
          return;
        }
        if (!nativeEl && this._hadNativeFs) {
          this._clearLandscapeTimer();
          this._wantsLandscape = false;
          state.player.cssFullscreen = false;
          state.player.cssLandscape = false;
          this._restoreBodyScroll();
          this._unlockOrientation();
        } else if (!nativeEl && state.player.cssFullscreen && !document.getElementById("player-stage")) {
          state.player.cssFullscreen = false;
          state.player.cssLandscape = false;
          this._restoreBodyScroll();
          this._unlockOrientation();
        }
        this._hadNativeFs = Boolean(nativeEl);
        this.syncUi();
      };
      this._onViewportHandler = () => {
        if (!this.isActive()) return;
        if (!this.isPortraitViewport()) {
          this._clearLandscapeTimer();
          if (state.player.cssLandscape) {
            state.player.cssLandscape = false;
            if (this.getNativeElement()) {
              state.player.cssFullscreen = false;
            }
            this.syncUi();
            return;
          }
        } else if (this._wantsLandscape && !state.player.cssLandscape) {
          this.enterCssFallback(true);
          return;
        }
        this._syncViewportVars();
      };
      document.addEventListener("fullscreenchange", this._onChangeHandler);
      document.addEventListener("webkitfullscreenchange", this._onChangeHandler);
      window.addEventListener("orientationchange", this._onViewportHandler);
      window.addEventListener("resize", this._onViewportHandler);
      try {
        window.screen?.orientation?.addEventListener?.("change", this._onViewportHandler);
      } catch {}
    },
    cleanup() {
      this._clearLandscapeTimer();
      this._wantsLandscape = false;
      this._hadNativeFs = false;
      this._switchingToCssLandscape = false;
      if (state.player.cssFullscreen || state.player.cssLandscape || this.getNativeElement()) {
        this.exit();
      } else {
        this._unlockOrientation();
        state.player.isFullscreen = false;
        state.player.cssFullscreen = false;
        state.player.cssLandscape = false;
        this._restoreBodyScroll();
      }
      if (this._bound) {
        if (this._onChangeHandler && typeof document.removeEventListener === "function") {
          document.removeEventListener("fullscreenchange", this._onChangeHandler);
          document.removeEventListener("webkitfullscreenchange", this._onChangeHandler);
        }
        if (this._onViewportHandler && typeof window.removeEventListener === "function") {
          window.removeEventListener("orientationchange", this._onViewportHandler);
          window.removeEventListener("resize", this._onViewportHandler);
        }
        try {
          window.screen?.orientation?.removeEventListener?.("change", this._onViewportHandler);
        } catch {}
      }
      this._bound = false;
      this._onChangeHandler = null;
      this._onViewportHandler = null;
    },
  };

  const PlayerControls = {
    _rippleTimer: null,
    cleanup() {
      if (this._rippleTimer !== null) {
        clearTimeout(this._rippleTimer);
        this._rippleTimer = null;
      }
    },
    formatTime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return "00:00";
      const total = Math.floor(sec);
      const hrs = Math.floor(total / 3600);
      const mins = Math.floor((total % 3600) / 60);
      const secs = total % 60;
      const mm = String(mins).padStart(2, "0");
      const ss = String(secs).padStart(2, "0");
      return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
    },
    applyTrackSelection(video) {
      if (!video || !video.textTracks) return;
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode =
          state.player.ccEnabled && i === state.player.selectedTrackIdx ? "showing" : "disabled";
      }
    },
    showStageRipple(side, label) {
      const stage = document.getElementById("player-stage-inner") || document.getElementById("player-stage");
      if (!stage) return;
      stage.querySelectorAll(".seek-ripple").forEach((el) => el.remove());
      const el = document.createElement("div");
      el.className = `seek-ripple ${side}`;
      el.textContent = label;
      stage.appendChild(el);
      if (this._rippleTimer !== null) clearTimeout(this._rippleTimer);
      this._rippleTimer = setTimeout(() => {
        this._rippleTimer = null;
        el.remove();
      }, 550);
    },
    setPlaybackRate(rate, videoEl = null) {
      const video = videoEl || document.getElementById("watch-video");
      const safeRate = PLAYBACK_SPEEDS.includes(Number(rate)) ? Number(rate) : 1;
      state.player.playbackRate = safeRate;
      if (video) video.playbackRate = safeRate;
      document.querySelectorAll("[data-speed-rate]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.getAttribute("data-speed-rate")) === safeRate);
      });
      const label = document.getElementById("settings-speed-val");
      if (label) label.textContent = `${safeRate}x`;
      PlayerOverlayTimer.onUserActivity(video);
    },
    toggleAspectFit() {
      const next = state.player.aspectFit === "cover" ? "contain" : "cover";
      state.player.aspectFit = next;
      const stage = document.getElementById("player-stage");
      if (stage) stage.classList.toggle("video-fit-cover", next === "cover");
      const btn = document.getElementById("ctrl-aspect-btn");
      if (btn) {
        btn.textContent = next === "cover" ? "Fill" : "Fit";
        btn.classList.toggle("active", next === "cover");
      }
      PlayerOverlayTimer.onUserActivity(document.getElementById("watch-video"));
    },
    getHorizontalAxisRatio(el, clientX, clientY) {
      if (!el || typeof el.getBoundingClientRect !== "function") return null;
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      const raw = state.player.cssLandscape
        ? (clientY - rect.top) / rect.height
        : (clientX - rect.left) / rect.width;
      return Math.max(0, Math.min(1, raw));
    },
    setSettingsOpen(nextOpen, videoEl = null) {
      const open = Boolean(nextOpen);
      state.player.settingsOpen = open;
      const pop = document.getElementById("player-settings-popover");
      const gear = document.getElementById("ctrl-settings-btn");
      if (pop) pop.classList.toggle("hidden", !open);
      if (gear) gear.classList.toggle("active", open);
      if (open) {
        PlayerOverlayTimer.showPersistent(videoEl);
      } else {
        PlayerOverlayTimer.onPlaybackStateChange(videoEl);
      }
    },
    setScreenLocked(locked) {
      const nextLocked = Boolean(locked);
      state.player.screenLocked = nextLocked;
      state.player.settingsOpen = false;
      const stage = document.getElementById("player-stage");
      const pop = document.getElementById("player-settings-popover");
      const gear = document.getElementById("ctrl-settings-btn");
      const lockBtn = document.getElementById("ctrl-lock-btn");
      const unlockPill = document.getElementById("player-unlock-pill");
      if (pop) pop.classList.add("hidden");
      if (gear) gear.classList.remove("active");
      if (stage) stage.classList.toggle("is-screen-locked", nextLocked);
      if (lockBtn) lockBtn.classList.toggle("active", nextLocked);
      if (nextLocked) {
        PlayerOverlayTimer.clear();
        PlayerOverlayTimer.revealUnlockHint();
      } else {
        PlayerOverlayTimer.clearLockHint();
        state.player.lockHintVisible = false;
        if (unlockPill) unlockPill.classList.add("hidden");
        PlayerOverlayTimer.onPlaybackStateChange(document.getElementById("watch-video"));
      }
    },
    syncFromVideo(video) {
      if (!video) return;
      const isPlaying = !video.paused && !video.ended;
      state.player.playing = isPlaying;
      state.player.currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      state.player.duration = Number.isFinite(video.duration) ? video.duration : 0;
      state.player.volume = Number.isFinite(video.volume) ? video.volume : state.player.volume;
      state.player.muted = Boolean(video.muted);

      if (video.buffered?.length && state.player.duration > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        state.player.bufferedPct = Math.min(100, (end / state.player.duration) * 100);
      }

      const playBtn = document.getElementById("ctrl-play-btn");
      const centerBtn = document.getElementById("player-center-play");
      const readout = document.getElementById("time-readout");
      const slider = document.getElementById("seek-slider");
      const played = document.getElementById("seek-played");
      const buffered = document.getElementById("seek-buffered");
      const volSlider = document.getElementById("volume-slider");
      const muteBtn = document.getElementById("ctrl-mute-btn");
      const stage = document.getElementById("player-stage");

      if (stage) stage.classList.toggle("is-playing", isPlaying);
      if (playBtn) playBtn.textContent = isPlaying ? "Pause" : "Play";
      if (centerBtn) {
        centerBtn.textContent = isPlaying ? "❚❚" : "▶";
        centerBtn.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
      }
      if (readout) {
        readout.textContent = `${this.formatTime(state.player.currentTime)} / ${this.formatTime(state.player.duration)}`;
      }
      const pct = state.player.duration > 0 ? (state.player.currentTime / state.player.duration) * 100 : 0;
      if (played) played.style.width = `${pct}%`;
      if (buffered) buffered.style.width = `${state.player.bufferedPct}%`;
      if (slider && document.activeElement !== slider && state.player.duration > 0) {
        slider.value = String(Math.round((state.player.currentTime / state.player.duration) * 1000));
      }
      if (volSlider && document.activeElement !== volSlider) {
        volSlider.value = String(state.player.muted ? 0 : state.player.volume);
      }
      if (muteBtn) {
        muteBtn.textContent = state.player.muted || state.player.volume === 0 ? "Muted" : "Mute";
      }
    },
    togglePlay(videoEl = null, showFeedback = false) {
      const video = videoEl || document.getElementById("watch-video");
      if (!video) return;
      if (video.paused || video.ended) {
        if (showFeedback) this.showStageRipple("center", "▶ Play");
        const p = video.play();
        this.syncFromVideo(video);
        PlayerOverlayTimer.onPlaybackStateChange(video);
        if (p && typeof p.then === "function") {
          p.then(() => {
            this.syncFromVideo(video);
            PlayerOverlayTimer.onPlaybackStateChange(video);
          }).catch(() => {
            this.syncFromVideo(video);
            PlayerOverlayTimer.onPlaybackStateChange(video);
          });
        }
      } else {
        video.pause();
        if (showFeedback) this.showStageRipple("center", "❚❚ Pause");
        this.syncFromVideo(video);
        PlayerOverlayTimer.onPlaybackStateChange(video);
      }
    },
    seekRelative(deltaSeconds, videoEl = null) {
      const video = videoEl || document.getElementById("watch-video");
      if (!video || !Number.isFinite(video.duration)) return;
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + deltaSeconds));
      this.showStageRipple(deltaSeconds < 0 ? "left" : "right", deltaSeconds < 0 ? "-10s" : "+10s");
      this.syncFromVideo(video);
      PlayerOverlayTimer.onUserActivity(video);
    },
    toggleFullscreen() {
      PlayerFullscreen.toggle();
    },
    bindControlBar(video) {
      if (!video) return;
      video.playbackRate = state.player.playbackRate || 1;
      const controlsBar = document.getElementById("player-controls-bar");
      const keepControlsAwake = (e) => {
        if (state.player.screenLocked) return;
        const t = e?.target;
        if (t && typeof t.closest === "function" && t.closest(".seek-track-wrap")) return;
        PlayerOverlayTimer.onUserActivity(video);
      };
      controlsBar?.addEventListener("click", (e) => {
        e.stopPropagation();
        keepControlsAwake(e);
      });
      controlsBar?.addEventListener("pointerdown", keepControlsAwake);
      controlsBar?.addEventListener(
        "touchstart",
        (e) => {
          e.stopPropagation();
          keepControlsAwake(e);
        },
        { passive: true }
      );
      controlsBar?.addEventListener(
        "touchend",
        (e) => {
          e.stopPropagation();
        },
        { passive: true }
      );

      document.getElementById("ctrl-play-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.togglePlay(video, false);
      });
      document.getElementById("ctrl-back10-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.seekRelative(-10, video);
      });
      document.getElementById("ctrl-fwd10-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.seekRelative(10, video);
      });
      document.getElementById("ctrl-fs-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleFullscreen();
      });
      document.getElementById("player-overlay-prev-ep")?.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.player.episode > 1) {
          void PlayerEngine.loadEpisode(state.player.episode - 1, state.player.audioType, false);
        }
      });
      document.getElementById("player-overlay-next-ep")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const maxEp = state.player.data?.total_episodes || state.player.episode;
        if (state.player.episode < maxEp) {
          void PlayerEngine.loadEpisode(state.player.episode + 1, state.player.audioType, false);
        }
      });

      document.getElementById("ctrl-lock-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setScreenLocked(true);
      });
      document.getElementById("player-unlock-pill")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setScreenLocked(false);
      });
      document.getElementById("ctrl-settings-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setSettingsOpen(!state.player.settingsOpen, video);
      });
      document.getElementById("player-settings-popover")?.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      document.querySelectorAll("[data-speed-rate]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.setPlaybackRate(Number(btn.getAttribute("data-speed-rate")), video);
        });
      });
      document.getElementById("ctrl-aspect-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleAspectFit();
      });
      document.getElementById("ctrl-autonext-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        state.player.autoNextEnabled = !state.player.autoNextEnabled;
        e.currentTarget.textContent = state.player.autoNextEnabled ? "ON" : "OFF";
        e.currentTarget.classList.toggle("active", state.player.autoNextEnabled);
        if (!state.player.autoNextEnabled) {
          PlayerPlugins.notify("onAutoNextDisabled", { state: state.player });
        }
        PlayerOverlayTimer.onUserActivity(video);
      });
      document.getElementById("ctrl-popover-lock-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setScreenLocked(true);
      });

      const syncHandler = () => this.syncFromVideo(video);
      const playbackStateHandler = () => {
        this.syncFromVideo(video);
        PlayerOverlayTimer.onPlaybackStateChange(video);
      };
      ["play", "playing", "pause", "ended"].forEach((evt) => {
        video.addEventListener(evt, playbackStateHandler);
      });
      video.addEventListener("loadedmetadata", () => {
        video.playbackRate = state.player.playbackRate || 1;
        this.syncFromVideo(video);
      });
      ["seeking", "seeked", "progress", "volumechange"].forEach((evt) => {
        video.addEventListener(evt, syncHandler);
      });
      video.addEventListener("timeupdate", () => {
        this.syncFromVideo(video);
        PlayerPlugins.notify("onTimeUpdate", { video, state: state.player, engine: PlayerEngine });
      });
      video.addEventListener("ended", () => {
        PlayerPlugins.notify("onEnded", { video, state: state.player, engine: PlayerEngine });
      });

      const seekWrap = document.querySelector("#player-controls-bar .seek-track-wrap");
      const seekSlider = document.getElementById("seek-slider");
      let landscapeScrubbing = false;
      const scrubAtPoint = (clientX, clientY) => {
        if (!Number.isFinite(video.duration) || video.duration <= 0) return;
        const ratio = this.getHorizontalAxisRatio(seekWrap || seekSlider, clientX, clientY);
        if (ratio === null) return;
        video.currentTime = ratio * video.duration;
        this.syncFromVideo(video);
        PlayerOverlayTimer.setScrubbing(true, video);
      };
      seekWrap?.addEventListener("pointerdown", (e) => {
        if (!state.player.cssLandscape) return;
        landscapeScrubbing = true;
        if (e.cancelable) e.preventDefault();
        try {
          if (e.pointerId !== undefined) seekWrap.setPointerCapture?.(e.pointerId);
        } catch {}
        scrubAtPoint(e.clientX, e.clientY);
      });
      seekWrap?.addEventListener("pointermove", (e) => {
        if (!landscapeScrubbing || !state.player.cssLandscape) return;
        scrubAtPoint(e.clientX, e.clientY);
      });
      const endLandscapeScrub = () => {
        if (!landscapeScrubbing) return;
        landscapeScrubbing = false;
        PlayerOverlayTimer.setScrubbing(false, video);
      };
      seekWrap?.addEventListener("pointerup", endLandscapeScrub);
      seekWrap?.addEventListener("pointercancel", endLandscapeScrub);
      seekWrap?.addEventListener(
        "touchstart",
        (e) => {
          if (!state.player.cssLandscape || !e.touches?.[0]) return;
          landscapeScrubbing = true;
          if (e.cancelable) e.preventDefault();
          scrubAtPoint(e.touches[0].clientX, e.touches[0].clientY);
        },
        { passive: false }
      );
      seekWrap?.addEventListener(
        "touchmove",
        (e) => {
          if (!landscapeScrubbing || !state.player.cssLandscape || !e.touches?.[0]) return;
          if (e.cancelable) e.preventDefault();
          scrubAtPoint(e.touches[0].clientX, e.touches[0].clientY);
        },
        { passive: false }
      );
      seekWrap?.addEventListener("touchend", endLandscapeScrub, { passive: true });
      seekWrap?.addEventListener("touchcancel", endLandscapeScrub, { passive: true });

      seekSlider?.addEventListener("pointerdown", () => PlayerOverlayTimer.setScrubbing(true, video));
      seekSlider?.addEventListener("touchstart", () => PlayerOverlayTimer.setScrubbing(true, video), { passive: true });
      seekSlider?.addEventListener("input", (e) => {
        if (landscapeScrubbing || state.player.cssLandscape) return;
        if (!Number.isFinite(video.duration) || video.duration <= 0) return;
        const frac = Number(e.target.value) / 1000;
        video.currentTime = frac * video.duration;
        this.syncFromVideo(video);
        PlayerOverlayTimer.setScrubbing(true, video);
      });
      seekSlider?.addEventListener("change", () => PlayerOverlayTimer.setScrubbing(false, video));
      seekSlider?.addEventListener("pointerup", () => PlayerOverlayTimer.setScrubbing(false, video));
      seekSlider?.addEventListener("touchend", () => PlayerOverlayTimer.setScrubbing(false, video), { passive: true });

      const updateVolume = (nextVol, nextMuted) => {
        state.player.volume = Math.max(0, Math.min(1, nextVol));
        state.player.muted = nextMuted;
        video.volume = state.player.volume;
        video.muted = state.player.muted;
        this.syncFromVideo(video);
        PlayerOverlayTimer.onUserActivity(video);
      };

      document.getElementById("volume-slider")?.addEventListener("input", (e) => {
        const val = Number(e.target.value);
        updateVolume(val, val === 0);
      });
      document.getElementById("ctrl-mute-btn")?.addEventListener("click", () => {
        updateVolume(state.player.volume || 0.8, !state.player.muted);
      });
      document.getElementById("ctrl-vol-down")?.addEventListener("click", () => {
        updateVolume((state.player.muted ? 0 : state.player.volume) - 0.1, false);
      });
      document.getElementById("ctrl-vol-up")?.addEventListener("click", () => {
        updateVolume((state.player.muted ? 0 : state.player.volume) + 0.1, false);
      });

      document.getElementById("ctrl-cc-btn")?.addEventListener("click", (e) => {
        state.player.ccEnabled = !state.player.ccEnabled;
        e.currentTarget.classList.toggle("active", state.player.ccEnabled);
        this.applyTrackSelection(video);
        PlayerOverlayTimer.onUserActivity(video);
      });
      document.getElementById("ctrl-cc-track")?.addEventListener("change", (e) => {
        state.player.selectedTrackIdx = Number(e.target.value) || 0;
        state.player.ccEnabled = true;
        document.getElementById("ctrl-cc-btn")?.classList.add("active");
        this.applyTrackSelection(video);
        PlayerOverlayTimer.onUserActivity(video);
      });
    },
  };

  const PlayerGestures = {
    _lastLeftTap: 0,
    _lastRightTap: 0,
    _lastMoveAt: 0,
    _singleTapTimer: null,
    _lastTouchUpAt: 0,
    _pointerDownPos: null,
    _boundStage: null,
    _stageMoveHandler: null,
    _clearSingleTapTimer() {
      if (this._singleTapTimer !== null) {
        clearTimeout(this._singleTapTimer);
        this._singleTapTimer = null;
      }
    },
    cleanup() {
      this._clearSingleTapTimer();
      if (this._boundStage && this._stageMoveHandler && typeof this._boundStage.removeEventListener === "function") {
        this._boundStage.removeEventListener("mousemove", this._stageMoveHandler);
        this._boundStage.removeEventListener("pointermove", this._stageMoveHandler);
      }
      this._boundStage = null;
      this._stageMoveHandler = null;
      this._lastLeftTap = 0;
      this._lastRightTap = 0;
      this._lastMoveAt = 0;
      this._lastTouchUpAt = 0;
      this._pointerDownPos = null;
    },
    _isBlockedTarget(target) {
      if (!target || typeof target.closest !== "function") return false;
      if (
        target.closest(
          "#player-controls-bar, #player-settings-popover, .player-top-overlay, .player-plugin-stage-slot, #player-unlock-pill, .modal-backdrop"
        )
      ) {
        return true;
      }
      const interactive = target.closest("button, input, select, a");
      return Boolean(interactive && interactive.id !== "player-center-play");
    },
    _wasRecentSwipeBack() {
      return Date.now() - lastSwipeConsumedAt < 350;
    },
    _resolveZone(e) {
      const layer = document.getElementById("player-gesture-layer");
      const rect = layer && typeof layer.getBoundingClientRect === "function" ? layer.getBoundingClientRect() : null;
      const cx = Number(e?.clientX);
      const cy = Number(e?.clientY);
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        Number.isFinite(cx) &&
        Number.isFinite(cy) &&
        (cx !== 0 || cy !== 0)
      ) {
        const ratio = state.player.cssLandscape
          ? (cy - rect.top) / rect.height
          : (cx - rect.left) / rect.width;
        if (ratio < 0.3) return "left";
        if (ratio > 0.7) return "right";
        return "center";
      }
      const target = e?.target;
      if (target?.id === "tap-zone-left" || target?.closest?.("#tap-zone-left")) return "left";
      if (target?.id === "tap-zone-right" || target?.closest?.("#tap-zone-right")) return "right";
      return "center";
    },
    _handleTap(zone, e, video) {
      if (this._wasRecentSwipeBack() || this._isBlockedTarget(e?.target)) return;
      if (typeof e?.stopPropagation === "function") e.stopPropagation();

      if (state.player.screenLocked) {
        this._clearSingleTapTimer();
        PlayerOverlayTimer.revealUnlockHint();
        return;
      }
      if (state.player.settingsOpen) {
        this._clearSingleTapTimer();
        PlayerControls.setSettingsOpen(false, video);
        return;
      }

      const now = Date.now();
      const isSide = zone === "left" || zone === "right";
      const isLeft = zone === "left";

      if (!state.player.controlsVisible) {
        this._clearSingleTapTimer();
        if (isSide) {
          if (isLeft) {
            this._lastLeftTap = now;
            this._lastRightTap = 0;
          } else {
            this._lastRightTap = now;
            this._lastLeftTap = 0;
          }
        } else {
          this._lastLeftTap = 0;
          this._lastRightTap = 0;
        }
        PlayerOverlayTimer.showAndSchedule(video);
        return;
      }

      if (!isSide) {
        this._clearSingleTapTimer();
        this._lastLeftTap = 0;
        this._lastRightTap = 0;
        if (PlayerOverlayTimer.isPlaying(video)) {
          PlayerOverlayTimer.hideNow(video);
        }
        return;
      }

      const lastSelf = isLeft ? this._lastLeftTap : this._lastRightTap;
      if (isLeft) this._lastRightTap = 0;
      else this._lastLeftTap = 0;

      if (lastSelf > 0 && now - lastSelf < DOUBLE_TAP_WINDOW_MS) {
        this._clearSingleTapTimer();
        if (isLeft) this._lastLeftTap = 0;
        else this._lastRightTap = 0;
        PlayerControls.seekRelative(isLeft ? -10 : 10, video);
        PlayerOverlayTimer.showAndSchedule(video);
        return;
      }

      if (isLeft) this._lastLeftTap = now;
      else this._lastRightTap = now;

      this._clearSingleTapTimer();
      this._singleTapTimer = setTimeout(() => {
        this._singleTapTimer = null;
        if (!state.player.open || state.player.screenLocked) return;
        if (state.player.controlsVisible && PlayerOverlayTimer.isPlaying(video)) {
          PlayerOverlayTimer.hideNow(video);
        }
      }, 260);
    },
    bindStageGestures(video) {
      this.cleanup();
      if (!video) return;

      const stage = document.getElementById("player-stage");
      const handlePointerMove = (e) => {
        if (e?.pointerType === "touch" || state.player.screenLocked) return;
        if (!PlayerOverlayTimer.isPlaying(video)) return;
        const now = Date.now();
        if (now - this._lastMoveAt < 200 && state.player.controlsVisible) return;
        this._lastMoveAt = now;
        PlayerOverlayTimer.showAndSchedule(video);
      };
      this._boundStage = stage || null;
      this._stageMoveHandler = handlePointerMove;
      stage?.addEventListener("mousemove", handlePointerMove);
      stage?.addEventListener("pointermove", handlePointerMove);

      document.getElementById("player-center-play")?.addEventListener("click", (e) => {
        if (this._wasRecentSwipeBack()) return;
        e.stopPropagation();
        if (state.player.screenLocked) {
          PlayerOverlayTimer.revealUnlockHint();
          return;
        }
        if (!state.player.controlsVisible) {
          PlayerOverlayTimer.showAndSchedule(video);
          return;
        }
        PlayerControls.togglePlay(video, true);
      });

      const gestureLayer = document.getElementById("player-gesture-layer");
      gestureLayer?.addEventListener("pointerdown", (e) => {
        if (e?.pointerType !== "touch") return;
        this._pointerDownPos = { x: Number(e.clientX || 0), y: Number(e.clientY || 0), id: e.pointerId };
      });
      gestureLayer?.addEventListener("pointerup", (e) => {
        if (e?.pointerType !== "touch") return;
        const down = this._pointerDownPos;
        this._pointerDownPos = null;
        if (down && (down.id === undefined || down.id === e.pointerId)) {
          const dx = Number(e.clientX || 0) - down.x;
          const dy = Number(e.clientY || 0) - down.y;
          if (Math.hypot(dx, dy) > 12) return;
        }
        this._lastTouchUpAt = Date.now();
        this._handleTap(this._resolveZone(e), e, video);
      });
      gestureLayer?.addEventListener("pointercancel", () => {
        this._pointerDownPos = null;
      });
      gestureLayer?.addEventListener("click", (e) => {
        if (Date.now() - this._lastTouchUpAt < 450) {
          e.stopPropagation();
          return;
        }
        this._handleTap(this._resolveZone(e), e, video);
      });
    },
  };

  const SmartAutoNextPlugin = {
    id: "core-auto-next",
    _timerId: null,
    _clearTimer() {
      if (this._timerId !== null) {
        clearTimeout(this._timerId);
        this._timerId = null;
      }
    },
    _canAutoNext() {
      const p = state.player;
      const totalEp = p.data?.total_episodes || (p.data?.episodes || []).length || p.episode;
      return Boolean(
        p.open &&
          p.autoNextEnabled &&
          p.episode < totalEp &&
          p.autoNextCancelledEp !== p.episode
      );
    },
    _renderCard() {
      const slot = document.getElementById("player-plugin-stage-slot");
      const stage = document.getElementById("player-stage");
      if (!slot) {
        stage?.classList.remove("has-auto-next");
        return;
      }
      const existing = document.getElementById("auto-next-card");
      if (state.player.autoNextCountdown === null || !this._canAutoNext()) {
        if (existing) existing.remove();
        stage?.classList.remove("has-auto-next");
        return;
      }
      stage?.classList.add("has-auto-next");
      const nextEp = state.player.episode + 1;
      const secs = state.player.autoNextCountdown;
      const html = `
        <div id="auto-next-card" class="auto-next-card" role="status">
          <span>Next Ep <strong>${nextEp}</strong> in <strong>${secs}s</strong></span>
          <button id="auto-next-now-btn" type="button" class="btn-chip btn-chip-cyan">Play Now</button>
          <button id="auto-next-cancel-btn" type="button" class="btn-ghost" style="padding:3px 7px;font-size:11px;">Cancel</button>
        </div>
      `;
      if (existing) {
        existing.outerHTML = html;
      } else {
        slot.insertAdjacentHTML("beforeend", html);
      }
      document.getElementById("auto-next-now-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this._clearTimer();
        state.player.autoNextCountdown = null;
        void PlayerEngine.loadEpisode(nextEp, state.player.audioType, false);
      });
      document.getElementById("auto-next-cancel-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.cancel();
      });
    },
    cancel() {
      this._clearTimer();
      state.player.autoNextCancelledEp = state.player.episode;
      state.player.autoNextCountdown = null;
      this._renderCard();
    },
    _startCountdown(startSeconds = AUTO_NEXT_COUNTDOWN_SEC) {
      if (!this._canAutoNext() || state.player.autoNextCountdown !== null) return;
      state.player.autoNextCountdown = startSeconds;
      this._renderCard();
      const tick = () => {
        if (!this._canAutoNext() || state.player.autoNextCountdown === null) {
          this._clearTimer();
          state.player.autoNextCountdown = null;
          this._renderCard();
          return;
        }
        if (state.player.autoNextCountdown <= 1) {
          this._clearTimer();
          const nextEp = state.player.episode + 1;
          state.player.autoNextCountdown = null;
          void PlayerEngine.loadEpisode(nextEp, state.player.audioType, false);
          return;
        }
        state.player.autoNextCountdown -= 1;
        this._renderCard();
        this._timerId = setTimeout(tick, 1000);
      };
      this._timerId = setTimeout(tick, 1000);
    },
    onTimeUpdate({ video }) {
      if (!video || !Number.isFinite(video.duration) || video.duration <= 30) return;
      const remaining = video.duration - video.currentTime;
      if (remaining <= AUTO_NEXT_COUNTDOWN_SEC && remaining > 0.2 && !video.paused && this._canAutoNext()) {
        this._startCountdown(Math.max(1, Math.ceil(remaining)));
      }
    },
    onEnded() {
      if (this._canAutoNext() && state.player.autoNextCountdown === null) {
        this._startCountdown(AUTO_NEXT_COUNTDOWN_SEC);
      }
    },
    onAutoNextDisabled() {
      this._clearTimer();
      state.player.autoNextCountdown = null;
      this._renderCard();
    },
    onCleanup() {
      this._clearTimer();
      state.player.autoNextCountdown = null;
      document.getElementById("player-stage")?.classList.remove("has-auto-next");
    },
  };
  PlayerPlugins.register(SmartAutoNextPlugin);

  const PlayerEngine = {
    _loadSeq: 0,
    cleanupMedia({ preserveFullscreen = false } = {}) {
      PlayerOverlayTimer.cleanup();
      PlayerControls.cleanup();
      PlayerGestures.cleanup();
      if (!preserveFullscreen) {
        PlayerFullscreen.cleanup();
      }
      PlayerPlugins.notify("onCleanup", { state: state.player });
      if (state.player.hlsInstance) {
        try {
          state.player.hlsInstance.stopLoad?.();
          state.player.hlsInstance.detachMedia?.();
          state.player.hlsInstance.destroy();
        } catch {}
        state.player.hlsInstance = null;
      }
      if (state.player.iframeTimer !== null) {
        clearTimeout(state.player.iframeTimer);
        state.player.iframeTimer = null;
      }
      const video = document.getElementById("watch-video");
      if (video) {
        try {
          video.pause();
          video.removeAttribute("src");
          video.load();
        } catch {}
      }
    },
    async open({ slug = "", title = "", episode = 1, metaItem = null, mediaType = "anime" }) {
      this.cleanupMedia();
      if (!state.player.open && window.history?.pushState) {
        internalBrowserDepth += 1;
        window.history.pushState({ omniverseInternal: true, watchPlayer: true }, "");
      }
      PlayerState.resetForOpen({ slug, title, episode, metaItem, mediaType });
      const drawer = document.getElementById("watch-player-drawer");
      if (drawer) drawer.classList.remove("hidden");
      updateHeaderAndNavChrome();
      await this.loadEpisode(state.player.episode, state.player.audioType, false);
    },
    close(fromPopState = false) {
      this._loadSeq += 1;
      this.cleanupMedia();
      state.player.open = false;
      state.player.data = null;
      const drawer = document.getElementById("watch-player-drawer");
      if (drawer) drawer.classList.add("hidden");
      const content = document.getElementById("watch-player-content");
      if (content) content.innerHTML = "";
      updateHeaderAndNavChrome();
      if (!fromPopState && internalBrowserDepth > 0 && window.history.state?.watchPlayer) {
        internalBrowserDepth -= 1;
        window.history.back();
      }
    },
    async loadEpisode(episode, audioType = "sub", preserveTime = false) {
      const videoEl = document.getElementById("watch-video");
      const savedTime = preserveTime && videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : null;
      const seq = ++this._loadSeq;
      this.cleanupMedia({ preserveFullscreen: true });
      state.player.loading = true;
      state.player.error = null;
      state.player.episode = Math.max(1, Number(episode) || 1);
      state.player.audioType = audioType;
      state.player.serverIdx = 0;
      state.player.failedServers = {};
      state.player.fallbackPrompt = null;
      state.player.pendingSeekTime = savedTime;
      state.player.useProxy = false;
      state.player.settingsOpen = false;
      state.player.autoNextCountdown = null;
      state.player.autoNextCancelledEp = null;
      state.player.epRangeStart = Math.floor((state.player.episode - 1) / 100) * 100 + 1;
      state.player.epFilterQuery = "";
      this.render();

      try {
        const qs = new URLSearchParams({
          episode: String(state.player.episode),
          audio: state.player.audioType,
        });
        if (state.player.slug) qs.set("slug", state.player.slug);
        if (state.player.title) qs.set("title", state.player.title);

        const resolved = await apiRequest(
          `/watch/resolve?${qs.toString()}`,
          {},
          `Resolving Episode ${state.player.episode} servers via Anikoto...`
        );
        if (!state.player.open || seq !== this._loadSeq) return;
        state.player.data = resolved;
        state.player.slug = resolved.slug;
        state.player.title = resolved.title || state.player.title;
        state.player.audioType = resolved.audio_type;
        const servers = resolved.servers || [];
        const firstHealthy = servers.findIndex((s) => s.healthy !== false);
        state.player.serverIdx = firstHealthy >= 0 ? firstHealthy : 0;
        const picked = servers[state.player.serverIdx];
        state.player.useProxy = Boolean(picked?.requires_proxy);
        if (servers.some((s) => s.healthy === false)) {
          servers.forEach((s, i) => {
            if (s.healthy === false) state.player.failedServers[i] = true;
          });
        }
        state.player.loading = false;
        this.render();
        this.mountMedia();
      } catch (err) {
        if (!state.player.open || seq !== this._loadSeq) return;
        state.player.loading = false;
        state.player.error = err instanceof Error ? err.message : "Failed to load episode streams.";
        this.render();
      }
    },
    switchServer(idx, autoFailedReason = null) {
      const servers = state.player.data?.servers || [];
      if (idx < 0 || idx >= servers.length) return;
      const videoEl = document.getElementById("watch-video");
      const savedTime = videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0 ? videoEl.currentTime : null;
      this.cleanupMedia({ preserveFullscreen: true });
      state.player.serverIdx = idx;
      state.player.pendingSeekTime = savedTime;
      state.player.useProxy = Boolean(servers[idx]?.requires_proxy);
      state.player.fallbackPrompt = autoFailedReason
        ? `${autoFailedReason} Switched to ${servers[idx].server_label} (${servers[idx].provider_server_name}).`
        : null;
      this.render();
      this.mountMedia();
    },
    handleServerFailure(reason) {
      const servers = state.player.data?.servers || [];
      const curIdx = state.player.serverIdx;
      state.player.failedServers[curIdx] = true;
      const nextIdx = servers.findIndex((_, idx) => idx > curIdx && !state.player.failedServers[idx]);
      if (nextIdx !== -1) {
        this.switchServer(nextIdx, reason);
        return;
      }
      state.player.fallbackPrompt = `${reason} Try another server above or tap Open Source.`;
      this.render();
    },
    renderSyncSlotHtml() {
      const p = state.player;
      const curEp = p.episode;
      const rec = PlayerState.findSheetRecord();
      if (rec) {
        return `<button id="watch-mark-ep-btn" type="button" class="btn-chip btn-chip-emerald" ${p.savingToSheet ? "disabled" : ""}>
          ${
            p.savingToSheet
              ? "Syncing Sheet..."
              : `✓ Mark Ep ${curEp} Watched (+1 Ep) • Sheet: ${rec.episode_watching_now}/${rec.episodes_in_season || "?"}`
          }
        </button>`;
      }
      return `<button id="watch-add-sheet-btn" type="button" class="btn-chip btn-chip-cyan" ${p.savingToSheet ? "disabled" : ""}>
        ${p.savingToSheet ? "Saving..." : `+ Add to Google Sheet (Ongoing · Ep ${curEp})`}
      </button>`;
    },
    refreshSyncSlot() {
      const slot = document.getElementById("watch-sheet-sync-slot");
      if (!slot) return;
      slot.innerHTML = this.renderSyncSlotHtml();
      document.getElementById("watch-mark-ep-btn")?.addEventListener("click", () => void this.syncEpisodeToSheet());
      document.getElementById("watch-add-sheet-btn")?.addEventListener("click", () => void this.addAnimeToSheet());
      const rec = PlayerState.findSheetRecord();
      if (rec) {
        document.querySelectorAll("[data-watch-ep]").forEach((btn) => {
          const epNum = Number(btn.getAttribute("data-watch-ep"));
          btn.classList.toggle("watched", epNum <= rec.episode_watching_now);
        });
      }
    },
    async syncEpisodeToSheet() {
      const rec = PlayerState.findSheetRecord();
      const ep = state.player.episode;
      if (!rec) {
        await this.addAnimeToSheet();
        return;
      }
      if (state.player.savingToSheet) return;
      state.player.savingToSheet = true;
      this.refreshSyncSlot();
      try {
        const patchBody = { expected_name: rec.name };
        if (rec.episodes_in_season > 0 && ep <= rec.episodes_in_season && ep > rec.episode_watching_now) {
          patchBody.episode_watching_now = ep;
        } else if (rec.episodes_in_season > 0 && rec.episode_watching_now < rec.episodes_in_season) {
          patchBody.episode_delta = 1;
        } else if (rec.episodes_in_season === 0) {
          patchBody.status = "Ongoing";
          patchBody.episodes_in_season = state.player.data?.total_episodes || ep;
          patchBody.episode_watching_now = ep;
        } else {
          pushToast("success", `${rec.name} is already at Ep ${rec.episode_watching_now} / ${rec.episodes_in_season}`);
          state.player.savingToSheet = false;
          this.refreshSyncSlot();
          return;
        }

        if (rec.episodes_in_season > 0 && (patchBody.episode_watching_now || rec.episode_watching_now + 1) >= rec.episodes_in_season) {
          patchBody.status = "Completed";
        } else if (rec.status === "Plan to Watch") {
          patchBody.status = "Ongoing";
        }

        const updated = await apiRequest(
          `/anime/${rec.row_number}`,
          { method: "PATCH", body: JSON.stringify(patchBody) },
          `Syncing ${rec.name} Ep ${ep} to Google Sheet...`
        );
        pushToast("success", `Synced '${updated.name}': Ep ${updated.episode_watching_now} / ${updated.episodes_in_season}`);
        await loadBootstrap(true);
      } catch (err) {
        pushToast("error", err instanceof Error ? err.message : "Failed to sync episode to Sheet.");
      } finally {
        state.player.savingToSheet = false;
        if (state.player.open) this.refreshSyncSlot();
      }
    },
    async addAnimeToSheet() {
      if (state.player.savingToSheet) return;
      state.player.savingToSheet = true;
      this.refreshSyncSlot();
      try {
        const meta = state.player.metaItem || {};
        const resolved = state.player.data || {};
        const totalEps = resolved.total_episodes || meta.episode_count || state.player.episode || 1;
        const epNow = Math.min(state.player.episode, totalEps);
        const payload = {
          name: String(resolved.title || meta.title || state.player.title).trim(),
          status: epNow >= totalEps && totalEps > 0 ? "Completed" : "Ongoing",
          episode_watching_now: epNow,
          episodes_in_season: totalEps,
          genre: (meta.genres || []).slice(0, 3).join(", "),
          platform: "Anikoto",
          rating: meta.rating ?? null,
          notes: "",
          franchise: "",
          catalogue_poster_url: resolved.poster_url || meta.poster_url || null,
          catalogue_synopsis: String(meta.synopsis || "").trim(),
          catalogue_release_year: meta.release_year || null,
          catalogue_source_url: meta.source_url || resolved.source_page_url || null,
        };
        const created = await apiRequest(
          "/anime",
          { method: "POST", body: JSON.stringify(payload) },
          `Adding '${payload.name}' to Google Sheet...`
        );
        pushToast("success", `Added '${created.name}' (Row ${created.row_number}, Ep ${created.episode_watching_now})`);
        await loadBootstrap(true);
      } catch (err) {
        pushToast("error", err instanceof Error ? err.message : "Failed to add anime to Sheet.");
      } finally {
        state.player.savingToSheet = false;
        if (state.player.open) this.refreshSyncSlot();
      }
    },
    renderEpisodeTilesHtml(episodes, curEp, rec) {
      const p = state.player;
      const q = String(p.epFilterQuery || "").trim();
      let visible = episodes;
      if (q) {
        visible = episodes.filter((ep) => String(ep.episode_number).includes(q));
      } else if (episodes.length > 100) {
        const start = p.epRangeStart || 1;
        const end = start + 99;
        visible = episodes.filter((ep) => ep.episode_number >= start && ep.episode_number <= end);
      }
      if (!visible.length) {
        return `<div class="empty-box" style="grid-column:1 / -1;padding:10px;">No episode matches "${esc(q)}".</div>`;
      }
      const exactNum = q ? Number.parseInt(q, 10) : null;
      return visible
        .map((ep) => {
          const n = ep.episode_number;
          const watched = rec && n <= rec.episode_watching_now;
          const highlight = exactNum === n;
          return `<button type="button" class="ep-tile ${n === curEp ? "active" : ""} ${watched ? "watched" : ""} ${
            highlight ? "ep-highlight" : ""
          }" data-watch-ep="${n}" aria-label="Episode ${n}">${n}</button>`;
        })
        .join("");
    },
    refreshEpisodeTiles() {
      const grid = document.getElementById("episode-grid");
      if (!grid) return;
      const episodes = state.player.data?.episodes || [];
      const rec = PlayerState.findSheetRecord();
      grid.innerHTML = this.renderEpisodeTilesHtml(episodes, state.player.episode, rec);
      grid.querySelectorAll("[data-watch-ep]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ep = Number(btn.getAttribute("data-watch-ep"));
          if (ep && ep !== state.player.episode) {
            void this.loadEpisode(ep, state.player.audioType, false);
          }
        });
      });
    },
    render() {
      const container = document.getElementById("watch-player-content");
      if (!container || !state.player.open) return;

      const p = state.player;
      const data = p.data;
      const servers = data?.servers || [];
      const activeSrv = PlayerState.getActiveServer();
      const rec = PlayerState.findSheetRecord();
      const isHlsOrMp4 = activeSrv && (activeSrv.playback_mode === "hls" || activeSrv.playback_mode === "mp4");
      const openExternalUrl = activeSrv?.embed_url || activeSrv?.stream_url || data?.source_page_url || "";
      const episodes = data?.episodes || [];
      const curEp = p.episode;
      const totalEp = data?.total_episodes || episodes.length || curEp;
      const pluginCtx = { state: p, server: activeSrv, data, record: rec, engine: this };
      const subtitleLine = `Ep ${curEp}${totalEp ? `/${totalEp}` : ""} • ${esc((p.audioType || "sub").toUpperCase())}${
        activeSrv ? ` • ${esc(activeSrv.server_label)} (${esc(activeSrv.provider_server_name)})` : ""
      }`;

      const ranges = [];
      if (episodes.length > 100) {
        const maxNum = episodes[episodes.length - 1]?.episode_number || episodes.length;
        for (let start = 1; start <= maxNum; start += 100) {
          const end = Math.min(maxNum, start + 99);
          ranges.push({ start, label: `${String(start).padStart(3, "0")}–${String(end).padStart(3, "0")}` });
        }
      }

      const preStageHtml = `
        <div class="watch-topbar">
          <div class="watch-title-group">
            <button id="watch-close-btn" type="button" class="icon-btn" aria-label="Exit Player">←</button>
            <div class="watch-title-text">
              <h2 title="${esc(p.title || "Watch Player")}">${esc(p.title || "Watch Player")}</h2>
              <p title="${esc(subtitleLine)}">${subtitleLine}</p>
            </div>
          </div>
          <div class="watch-topbar-actions">
            <button
              id="watch-popup-block-btn"
              type="button"
              class="ctrl-btn ${p.popupBlockEnabled ? "active" : ""}"
              title="Blocks new-tab popups and top redirects inside embedded players"
            >
              ${p.popupBlockEnabled ? "Popup Block: ON" : "Popup Block: OFF"}
            </button>
            ${
              openExternalUrl
                ? `<a class="btn-ghost" href="${esc(openExternalUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Source ↗</a>`
                : ""
            }
            <button id="watch-close-x" type="button" class="icon-btn" aria-label="Close">✕</button>
          </div>
        </div>

        ${
          p.fallbackPrompt
            ? `<div class="fallback-banner">
                <span>${esc(p.fallbackPrompt)}</span>
                ${
                  openExternalUrl
                    ? `<a class="btn-ghost" href="${esc(openExternalUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Open Source ↗</a>`
                    : ""
                }
              </div>`
            : ""
        }
      `;

      const stageClassName = `player-stage ${p.aspectFit === "cover" ? "video-fit-cover" : ""} ${p.screenLocked ? "is-screen-locked" : ""} ${p.isFullscreen ? "is-fullscreen" : ""} ${p.cssLandscape ? "is-css-landscape" : ""} ${p.cssFullscreen || p.cssLandscape ? "is-css-fullscreen" : ""}`;
      const stageInnerHtml = `
          ${
            p.loading
              ? `<div class="player-loading-overlay"><span class="sync-spinner"></span><span>Resolving Server 1 / 2 / 3 streams...</span></div>`
              : p.error
              ? `<div class="player-loading-overlay">
                  <div class="alert-error" style="margin:0;">${esc(p.error)}</div>
                  <div class="btn-group">
                    <button id="watch-retry-btn" type="button" class="btn-primary">Retry</button>
                    <button id="watch-err-back-btn" type="button" class="btn-ghost">Back</button>
                  </div>
                </div>`
              : isHlsOrMp4
              ? `
                <video id="watch-video" playsinline crossorigin="anonymous">
                  ${(activeSrv.subtitles || [])
                    .map(
                      (tr, idx) =>
                        `<track kind="subtitles" label="${esc(tr.label)}" srclang="${esc(tr.lang)}" src="/api/v1/watch/proxy?url=${encodeURIComponent(
                          tr.url
                        )}${
                          activeSrv.referer ? `&referer=${encodeURIComponent(activeSrv.referer)}` : ""
                        }" ${idx === p.selectedTrackIdx && p.ccEnabled ? "default" : ""} />`
                    )
                    .join("")}
                </video>
                <div id="player-gesture-layer" class="player-gesture-layer" aria-label="Player gesture surface">
                  <div id="tap-zone-left" class="player-tap-zone left" aria-label="Tap controls or double-tap rewind 10 seconds"></div>
                  <div id="tap-zone-center" class="player-tap-zone center" aria-label="Show or hide player controls"></div>
                  <div id="tap-zone-right" class="player-tap-zone right" aria-label="Tap controls or double-tap forward 10 seconds"></div>
                </div>
                <div class="player-top-overlay">
                  <button id="ctrl-lock-btn" type="button" class="ctrl-btn ${p.screenLocked ? "active" : ""}" aria-label="Lock Screen Touch Controls" title="Lock Touch Controls">🔒 Lock</button>
                </div>
                <button id="player-unlock-pill" type="button" class="player-unlock-pill ${p.screenLocked && p.lockHintVisible ? "" : "hidden"}">
                  🔒 Screen Locked • Tap to Unlock
                </button>
                <div id="player-center-cluster" class="player-center-cluster">
                  <button id="player-overlay-prev-ep" type="button" class="player-center-nav" aria-label="Previous Episode" title="Previous Episode" ${curEp <= 1 ? "disabled" : ""}>⏮</button>
                  <button id="player-center-play" type="button" class="player-center-play" aria-label="${p.playing ? "Pause" : "Play"}">
                    ${p.playing ? "❚❚" : "▶"}
                  </button>
                  <button id="player-overlay-next-ep" type="button" class="player-center-nav" aria-label="Next Episode" title="Next Episode" ${curEp >= totalEp ? "disabled" : ""}>⏭</button>
                </div>
                <div id="player-plugin-stage-slot" class="player-plugin-stage-slot">
                  ${PlayerPlugins.collectHtml("onRenderStageSlots", pluginCtx)}
                </div>
                <div id="player-settings-popover" class="player-settings-popover ${p.settingsOpen ? "" : "hidden"}" role="dialog" aria-label="Player Settings">
                  <div class="player-settings-row">
                    <div class="player-settings-label"><span>Playback Speed</span><span id="settings-speed-val">${p.playbackRate}x</span></div>
                    <div class="player-settings-pills">
                      ${PLAYBACK_SPEEDS.map(
                        (spd) =>
                          `<button type="button" class="ctrl-btn ${p.playbackRate === spd ? "active" : ""}" data-speed-rate="${spd}">${spd}x</button>`
                      ).join("")}
                    </div>
                  </div>
                  <div class="player-settings-inline">
                    <span class="player-settings-label">Aspect Ratio</span>
                    <button id="ctrl-aspect-btn" type="button" class="ctrl-btn ${p.aspectFit === "cover" ? "active" : ""}">${p.aspectFit === "cover" ? "Fill" : "Fit"}</button>
                  </div>
                  <div class="player-settings-inline">
                    <span class="player-settings-label">Auto-Next Ep</span>
                    <button id="ctrl-autonext-btn" type="button" class="ctrl-btn ${p.autoNextEnabled ? "active" : ""}">${p.autoNextEnabled ? "ON" : "OFF"}</button>
                  </div>
                  <div class="player-settings-inline">
                    <span class="player-settings-label">Touch Lock</span>
                    <button id="ctrl-popover-lock-btn" type="button" class="ctrl-btn">🔒 Lock</button>
                  </div>
                  ${
                    (data?.available_audio_types || []).length > 1
                      ? `<div class="player-settings-row">
                          <div class="player-settings-label"><span>Audio</span><span>${esc(p.audioType.toUpperCase())}</span></div>
                          <div class="player-settings-pills">
                            ${(data?.available_audio_types || [])
                              .map(
                                (lang) =>
                                  `<button type="button" class="ctrl-btn ${p.audioType === lang ? "active" : ""}" data-settings-audio-lang="${lang}">${lang.toUpperCase()}</button>`
                              )
                              .join("")}
                          </div>
                        </div>`
                      : ""
                  }
                </div>
                <div id="player-controls-bar" class="player-controls-bar" aria-hidden="false">
                  <div class="seek-track-wrap">
                    <div class="seek-rail">
                      <div id="seek-buffered" class="seek-buffered" style="width:${p.bufferedPct}%"></div>
                      <div id="seek-played" class="seek-played" style="width:${p.duration > 0 ? (p.currentTime / p.duration) * 100 : 0}%"></div>
                    </div>
                    <input id="seek-slider" class="seek-slider" type="range" min="0" max="1000" value="${
                      p.duration > 0 ? Math.round((p.currentTime / p.duration) * 1000) : 0
                    }" aria-label="Seek timeline" />
                  </div>
                  <div class="controls-row">
                    <div class="controls-left">
                      <button id="ctrl-play-btn" type="button" class="ctrl-btn">${p.playing ? "Pause" : "Play"}</button>
                      <button id="ctrl-back10-btn" type="button" class="ctrl-btn ctrl-seek-step ctrl-desktop-only" aria-label="Rewind 10 seconds">-10s</button>
                      <button id="ctrl-fwd10-btn" type="button" class="ctrl-btn ctrl-seek-step ctrl-desktop-only" aria-label="Forward 10 seconds">+10s</button>
                      <span id="time-readout" class="time-readout">${PlayerControls.formatTime(p.currentTime)} / ${PlayerControls.formatTime(p.duration)}</span>
                    </div>
                    <div class="controls-right">
                      <button id="ctrl-vol-down" type="button" class="ctrl-btn ctrl-desktop-only" title="Volume Down">Vol-</button>
                      <button id="ctrl-mute-btn" type="button" class="ctrl-btn" aria-label="Mute or Unmute">${p.muted || p.volume === 0 ? "Muted" : "Mute"}</button>
                      <input id="volume-slider" class="volume-slider ctrl-desktop-only" type="range" min="0" max="1" step="0.05" value="${p.muted ? 0 : p.volume}" aria-label="Volume" />
                      <button id="ctrl-vol-up" type="button" class="ctrl-btn ctrl-desktop-only" title="Volume Up">Vol+</button>
                      <button id="ctrl-cc-btn" type="button" class="ctrl-btn ${p.ccEnabled ? "active" : ""}">CC</button>
                      ${
                        (activeSrv.subtitles || []).length > 1
                          ? `<select id="ctrl-cc-track" class="select-input" style="padding:3px 6px;font-size:11px;">
                              ${(activeSrv.subtitles || [])
                                .map((tr, i) => `<option value="${i}" ${i === p.selectedTrackIdx ? "selected" : ""}>${esc(tr.label)}</option>`)
                                .join("")}
                            </select>`
                          : ""
                      }
                      <span id="player-plugin-controls-slot">${PlayerPlugins.collectHtml("onRenderControlExtras", pluginCtx)}</span>
                      <button id="ctrl-settings-btn" type="button" class="ctrl-btn ${p.settingsOpen ? "active" : ""}" aria-label="Player Settings" title="Speed, Aspect Ratio, Auto-Next">⚙</button>
                      <button id="ctrl-fs-btn" type="button" class="ctrl-btn" aria-label="Enter Fullscreen" title="Fullscreen">⛶</button>
                    </div>
                  </div>
                </div>
              `
              : activeSrv?.embed_url
              ? `<div id="iframe-loading-cue" class="player-loading-overlay">
                  <span class="sync-spinner"></span>
                  <span>Loading ${esc(activeSrv.server_label)} (${esc(activeSrv.provider_server_name)})...</span>
                </div>
                <iframe
                  id="watch-iframe"
                  src="${esc(activeSrv.embed_url)}"
                  ${p.popupBlockEnabled ? 'sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"' : ""}
                  allow="fullscreen; autoplay; encrypted-media; picture-in-picture"
                  allowfullscreen
                ></iframe>
                <button id="player-iframe-exit-fs" type="button" class="ctrl-btn player-iframe-exit-fs" aria-label="Exit Fullscreen">✕ Exit Fullscreen</button>`
              : `<div class="player-loading-overlay"><span>No playable source found for this server.</span></div>`
          }
      `;

      const postStageHtml = `
        <div class="server-bar-card">
          <div class="server-row">
            <div class="server-pills" role="group" aria-label="Stream Servers">
              ${
                servers.length
                  ? servers
                      .map(
                        (srv, idx) => `
                    <button
                      type="button"
                      class="server-pill ${idx === p.serverIdx ? "active" : ""} ${p.failedServers[idx] || srv.healthy === false ? "failed" : ""}"
                      data-server-idx="${idx}"
                      title="${esc(srv.health_note || srv.provider_server_name)}"
                    >
                      <span>${p.failedServers[idx] || srv.healthy === false ? "⚠ " : ""}${esc(srv.server_label)}</span>
                      <span class="server-sublabel">${esc(srv.provider_server_name)} • ${esc((srv.playback_mode || "embed").toUpperCase())}</span>
                    </button>`
                      )
                      .join("")
                  : `<span class="hero-sub">No servers loaded yet</span>`
              }
            </div>

            <div class="audio-pills" role="group" aria-label="Audio Language">
              ${(data?.available_audio_types || ["sub"])
                .map(
                  (lang) => `
                <button type="button" class="pill-btn ${p.audioType === lang ? "active" : ""}" data-audio-lang="${lang}">
                  ${lang.toUpperCase()}
                </button>`
                )
                .join("")}
            </div>
          </div>

          <div class="watch-utils-row">
            <div class="btn-group">
              <button id="watch-prev-ep" type="button" class="btn-ghost" ${curEp <= 1 ? "disabled" : ""}>← Prev Ep</button>
              <button id="watch-next-ep" type="button" class="btn-ghost" ${curEp >= totalEp ? "disabled" : ""}>Next Ep →</button>
              <button id="watch-fs-fallback" type="button" class="btn-ghost">Fullscreen</button>
              <span id="player-plugin-utils-slot">${PlayerPlugins.collectHtml("onRenderUtilsExtras", pluginCtx)}</span>
            </div>

            <div id="watch-sheet-sync-slot" class="btn-group">
              ${this.renderSyncSlotHtml()}
            </div>
          </div>

          ${
            episodes.length
              ? `<div class="episode-panel">
                  <div class="episode-toolbar">
                    <div class="episode-toolbar-left">
                      <span class="hero-sub" style="font-weight:700;color:#e2e8f0;">Episodes (${episodes.length})</span>
                      ${
                        ranges.length > 1
                          ? `<select id="ep-range-select" class="episode-range-select" aria-label="Episode range">
                              ${ranges
                                .map(
                                  (rg) =>
                                    `<option value="${rg.start}" ${rg.start === p.epRangeStart ? "selected" : ""}>${esc(rg.label)}</option>`
                                )
                                .join("")}
                            </select>`
                          : ""
                      }
                    </div>
                    <div class="episode-toolbar-right">
                      <input id="ep-find-input" class="episode-find-input" type="number" min="1" max="${totalEp}" value="${esc(p.epFilterQuery)}" placeholder="Find number" aria-label="Find episode number" />
                    </div>
                  </div>
                  <div id="episode-grid" class="episode-grid" aria-label="Episodes">
                    ${this.renderEpisodeTilesHtml(episodes, curEp, rec)}
                  </div>
                </div>`
              : ""
          }
        </div>
      `;

      const existingStage = document.getElementById("player-stage");
      const existingInner = document.getElementById("player-stage-inner");
      if (PlayerFullscreen.isActive() && existingStage && existingInner && existingStage.parentNode === container) {
        existingStage.className = stageClassName;
        existingInner.innerHTML = stageInnerHtml;
        Array.from(container.children).forEach((ch) => {
          if (ch !== existingStage) ch.remove();
        });
        existingStage.insertAdjacentHTML("beforebegin", preStageHtml);
        existingStage.insertAdjacentHTML("afterend", postStageHtml);
      } else {
        container.innerHTML = `${preStageHtml}<div id="player-stage" class="${stageClassName}"><div id="player-stage-inner" class="player-stage-inner">${stageInnerHtml}</div></div>${postStageHtml}`;
      }

      this.bindPlayerEvents();
    },
    bindPlayerEvents() {
      document.getElementById("watch-close-btn")?.addEventListener("click", () => this.close(false));
      document.getElementById("watch-close-x")?.addEventListener("click", () => this.close(false));
      document.getElementById("watch-popup-block-btn")?.addEventListener("click", () => {
        state.player.popupBlockEnabled = !state.player.popupBlockEnabled;
        const srv = PlayerState.getActiveServer();
        this.render();
        if (srv?.playback_mode === "embed") {
          this.mountMedia();
        }
        pushToast(
          "success",
          state.player.popupBlockEnabled
            ? "Popup Block ON: Embedded iframes are sandboxed against popups."
            : "Popup Block OFF: Sandbox removed for this session."
        );
      });
      document.getElementById("watch-err-back-btn")?.addEventListener("click", () => this.close(false));
      document.getElementById("watch-retry-btn")?.addEventListener("click", () => {
        void this.loadEpisode(state.player.episode, state.player.audioType, false);
      });
      document.getElementById("watch-fs-fallback")?.addEventListener("click", () => PlayerFullscreen.toggle());
      document.getElementById("player-iframe-exit-fs")?.addEventListener("click", () => PlayerFullscreen.exit());

      document.querySelectorAll("[data-server-idx]").forEach((btn) => {
        btn.addEventListener("click", () => this.switchServer(Number(btn.getAttribute("data-server-idx"))));
      });
      document.querySelectorAll("[data-audio-lang], [data-settings-audio-lang]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const lang = btn.getAttribute("data-audio-lang") || btn.getAttribute("data-settings-audio-lang");
          if (lang && lang !== state.player.audioType) {
            void this.loadEpisode(state.player.episode, lang, true);
          }
        });
      });
      document.querySelectorAll("[data-watch-ep]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ep = Number(btn.getAttribute("data-watch-ep"));
          if (ep && ep !== state.player.episode) {
            void this.loadEpisode(ep, state.player.audioType, false);
          }
        });
      });

      document.getElementById("ep-range-select")?.addEventListener("change", (e) => {
        state.player.epRangeStart = Number(e.target.value) || 1;
        state.player.epFilterQuery = "";
        const findInput = document.getElementById("ep-find-input");
        if (findInput) findInput.value = "";
        this.refreshEpisodeTiles();
      });
      document.getElementById("ep-find-input")?.addEventListener("input", (e) => {
        state.player.epFilterQuery = String(e.target.value || "").trim();
        this.refreshEpisodeTiles();
      });
      document.getElementById("ep-find-input")?.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const targetEp = Number.parseInt(String(e.target.value || "").trim(), 10);
        const episodes = state.player.data?.episodes || [];
        if (targetEp >= 1 && episodes.some((ep) => ep.episode_number === targetEp)) {
          void this.loadEpisode(targetEp, state.player.audioType, false);
        }
      });

      document.getElementById("watch-prev-ep")?.addEventListener("click", () => {
        if (state.player.episode > 1) void this.loadEpisode(state.player.episode - 1, state.player.audioType, false);
      });
      document.getElementById("watch-next-ep")?.addEventListener("click", () => {
        const maxEp = state.player.data?.total_episodes || state.player.episode;
        if (state.player.episode < maxEp) void this.loadEpisode(state.player.episode + 1, state.player.audioType, false);
      });
      document.getElementById("watch-mark-ep-btn")?.addEventListener("click", () => void this.syncEpisodeToSheet());
      document.getElementById("watch-add-sheet-btn")?.addEventListener("click", () => void this.addAnimeToSheet());

      PlayerFullscreen.bind();
      if (PlayerFullscreen.isActive()) {
        PlayerFullscreen.syncUi();
      }

      const video = document.getElementById("watch-video");
      if (!video) return;

      PlayerControls.bindControlBar(video);
      PlayerGestures.bindStageGestures(video);
      PlayerControls.syncFromVideo(video);
      PlayerOverlayTimer.onPlaybackStateChange(video);
      PlayerPlugins.notify("onBindMedia", {
        video,
        state: state.player,
        controls: PlayerControls,
        overlay: PlayerOverlayTimer,
        fullscreen: PlayerFullscreen,
        engine: this,
      });
    },
    mountMedia() {
      const activeSrv = PlayerState.getActiveServer();
      if (!activeSrv) return;

      if (activeSrv.playback_mode === "embed" && activeSrv.embed_url) {
        const iframe = document.getElementById("watch-iframe");
        const cue = document.getElementById("iframe-loading-cue");
        if (iframe) {
          state.player.iframeTimer = setTimeout(() => {
            state.player.iframeTimer = null;
            if (!state.player.open) return;
            if (cue) cue.classList.add("hidden");
            const servers = state.player.data?.servers || [];
            const nextIdx = servers.findIndex((_, idx) => idx > state.player.serverIdx && !state.player.failedServers[idx]);
            if (nextIdx !== -1) {
              this.handleServerFailure(`${activeSrv.server_label} timed out loading.`);
            }
          }, IFRAME_LOAD_TIMEOUT_MS);
          iframe.onload = () => {
            if (state.player.iframeTimer !== null) {
              clearTimeout(state.player.iframeTimer);
              state.player.iframeTimer = null;
            }
            if (cue) cue.classList.add("hidden");
          };
          iframe.onerror = () => this.handleServerFailure(`${activeSrv.server_label} failed to embed.`);
        }
        return;
      }

      const video = document.getElementById("watch-video");
      if (!video || !activeSrv.stream_url) return;

      const rawUrl = activeSrv.stream_url;
      const shouldProxy = Boolean(activeSrv.requires_proxy || state.player.useProxy);
      const mediaUrl = shouldProxy
        ? `/api/v1/watch/proxy?url=${encodeURIComponent(rawUrl)}${
            activeSrv.referer ? `&referer=${encodeURIComponent(activeSrv.referer)}` : ""
          }`
        : rawUrl;

      video.volume = state.player.volume;
      video.muted = state.player.muted;
      video.playbackRate = state.player.playbackRate || 1;

      const applySeekAndPlay = () => {
        if (state.player.pendingSeekTime !== null && Number.isFinite(state.player.pendingSeekTime)) {
          video.currentTime = state.player.pendingSeekTime;
          state.player.pendingSeekTime = null;
        }
        video.playbackRate = state.player.playbackRate || 1;
        PlayerControls.applyTrackSelection(video);
        void video.play().catch(() => {
          PlayerControls.syncFromVideo(video);
          PlayerOverlayTimer.onPlaybackStateChange(video);
        });
      };

      if (activeSrv.playback_mode === "hls" && window.Hls && window.Hls.isSupported()) {
        const auth = getAuthConfig();
        const hls = new window.Hls({
          enableWorker: true,
          startLevel: -1,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          xhrSetup: (xhr) => {
            if (auth.mode === "api_key" && auth.token) {
              xhr.setRequestHeader("X-API-Key", auth.token);
            } else if (auth.mode === "bearer" && auth.token) {
              xhr.setRequestHeader("Authorization", `Bearer ${auth.token}`);
            }
          },
        });
        state.player.hlsInstance = hls;
        hls.loadSource(mediaUrl);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, applySeekAndPlay);
        hls.on(window.Hls.Events.ERROR, (_, errData) => {
          if (!errData?.fatal) return;
          if (!shouldProxy && errData.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
            state.player.useProxy = true;
            this.cleanupMedia();
            this.mountMedia();
            return;
          }
          this.handleServerFailure(`${activeSrv.server_label} stream error.`);
        });
      } else if (activeSrv.playback_mode === "mp4" || video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = mediaUrl;
        video.addEventListener("loadedmetadata", applySeekAndPlay, { once: true });
        video.addEventListener(
          "error",
          () => {
            if (!shouldProxy) {
              state.player.useProxy = true;
              this.mountMedia();
            } else {
              this.handleServerFailure(`${activeSrv.server_label} playback failed.`);
            }
          },
          { once: true }
        );
      } else {
        this.handleServerFailure("Browser lacks HLS support for this stream.");
      }
    },
  };

  const openWatchPlayer = (opts) => PlayerEngine.open(opts);
  const closeWatchPlayer = (fromPopState = false) => PlayerEngine.close(fromPopState);
  const switchWatchServer = (idx, reason = null) => PlayerEngine.switchServer(idx, reason);
  const seekRelative = (deltaSeconds) => PlayerControls.seekRelative(deltaSeconds);
  const renderWatchPlayer = () => PlayerEngine.render();
  const mountWatchMedia = () => PlayerEngine.mountMedia();

  window.OmniversePlayerPlugins = PlayerPlugins;

  function setupWatchKeyboardShortcuts() {
    window.addEventListener("keydown", (e) => {
      if (!state.player.open) return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (state.player.screenLocked) {
          PlayerControls.setScreenLocked(false);
        } else if (PlayerFullscreen.isActive()) {
          PlayerFullscreen.exit();
        } else {
          closeWatchPlayer(false);
        }
        return;
      }
      const video = document.getElementById("watch-video");
      if (!video) return;
      if (e.code === "Space") {
        e.preventDefault();
        PlayerControls.togglePlay(video, false);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekRelative(-10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekRelative(10);
      } else if (e.key === "m" || e.key === "M") {
        video.muted = !video.muted;
        PlayerControls.syncFromVideo(video);
        PlayerOverlayTimer.onUserActivity(video);
      } else if (e.key === "f" || e.key === "F") {
        PlayerFullscreen.toggle();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
