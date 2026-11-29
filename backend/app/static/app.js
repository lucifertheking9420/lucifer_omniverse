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
  };

  let catalogDebounceTimer = null;
  let catalogSeq = 0;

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
    if (state.formOpen || state.authModalOpen) return true;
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

  function applyBack(fromPopState = false) {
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
          `/catalog/search?q=${encodeURIComponent(q)}&domain=anime&limit=10`,
          {},
          "Searching Kitsu global anime catalogue..."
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
              <button type="button" class="btn-chip btn-chip-cyan" data-inc-row="${rec.row_number}" ${canInc ? "" : "disabled"}>
                ${isUpdating ? "Saving..." : "+1 Ep"}
              </button>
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
            <h3 class="section-title indigo">Discover &amp; Add to Tracker (0)</h3>
          </div>
          <div class="empty-box">Type at least 2 characters to search Kitsu global anime catalogue.</div>
        </section>
      `;
    }
    const filtered = (state.catalogResults || []).filter((item) => !isInWatchlist(item));
    return `
      <section>
        <div class="section-header">
          <h3 class="section-title indigo">Discover &amp; Add to Tracker (${filtered.length})</h3>
          <span class="hero-sub">Global Kitsu Catalogue</span>
        </div>
        ${
          state.catalogLoading
            ? `<div class="empty-box">Searching Kitsu global catalogue for "${esc(q)}"...</div>`
            : state.catalogError
            ? `<div class="alert-error">${esc(state.catalogError)}</div>`
            : filtered.length === 0
            ? `<div class="empty-box">No new Kitsu titles found for "${esc(q)}".</div>`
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
              <button type="button" class="btn-chip btn-chip-cyan" data-qadd-id="${esc(item.external_id)}" data-qadd-status="Ongoing" ${isBusy ? "disabled" : ""}>
                ${state.addingCatalogKey === `${item.external_id}:Ongoing` ? "Adding..." : "+ Watching"}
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

      <section class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total Seasons</div><div class="kpi-value">${boot.kpis.total_seasons}</div></div>
        <div class="kpi-card"><div class="kpi-label">Completed</div><div class="kpi-value">${boot.kpis.completed_anime}</div></div>
        <div class="kpi-card"><div class="kpi-label">Episodes</div><div class="kpi-value">${boot.kpis.episodes_watched}</div></div>
        <div class="kpi-card"><div class="kpi-label">Hours</div><div class="kpi-value">${boot.kpis.hours_watched}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Series</div><div class="kpi-value">${boot.kpis.active_series}</div></div>
        <div class="kpi-card"><div class="kpi-label">Avg Rating</div><div class="kpi-value">${boot.kpis.average_rating}</div></div>
      </section>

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
            `/catalog/search?q=${encodeURIComponent(q)}&domain=anime&limit=10`,
            {},
            "Searching Kitsu global catalogue..."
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
    void loadBootstrap(false);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
