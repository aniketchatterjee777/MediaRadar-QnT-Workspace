/**
 * ============================================================================
 * MEDIARADAR QnT WORKSPACE — CORE APPLICATION ENGINE (app.js)
 * Pure HTML/CSS/JS for GitHub Pages + Direct Google Sheets API v4 + Google SSO
 * ============================================================================
 */
(function () {
  "use strict";

  const CFG = window.QNT_CONFIG || {};
  const DEF = CFG.DEFAULTS || {};
  const STORAGE_PREFIX = "qnt_ws_v1_";
  const CHANNEL_NAME = "qnt_workspace_sync_channel";

  // Google Sheets Tab Schema (7 Tabs)
  const SHEET_SCHEMA = {
    App_Config: ["Key", "JSON_Value", "Updated_At", "Updated_By"],
    Users: ["Email", "Name", "Process", "Role", "Shift_Name", "Shift_Start", "Shift_End", "WOFF_Preset", "Status"],
    Attendance_Logs: [
      "Shift_ID", "Shift_Date", "Email", "Name", "Process", "Work_Mode",
      "Login_ISO", "Logout_ISO", "Auto_Capped", "Break_Intervals_JSON",
      "Live_Break_Min", "Manual_Break_Min", "Total_Shift_Min",
      "Late_Reason", "Break_Reason", "Tasks_Submitted", "Updated_By"
    ],
    Productivity_Logs: [
      "Task_ID", "Shift_ID", "Shift_Date", "Email", "Name", "Process",
      "Task_Name", "Start_ISO", "End_ISO", "Duration_Min",
      "Production_Count", "Is_Break_Task", "Remarks"
    ],
    Roster_Entries: [
      "Entry_Key", "Month_Key", "Date", "Email", "Name", "Process",
      "Status_Code", "Shift_Name", "Shift_Start", "Shift_End", "Updated_By"
    ],
    Tasks_Master: ["Task_Name", "Countable", "Is_Break_Task", "Created_By"],
    Leave_Requests: [
      "Req_ID", "Month_Key", "Dates_JSON", "Email", "Name", "Process",
      "Leave_Type", "Reason", "Status", "Reviewed_By", "Created_At"
    ]
  };

  // ==========================================================================
  // CENTRAL APPLICATION STATE
  // ==========================================================================
  const state = {
    mode: "sso", // "sso" | "demo"
    activeTab: "tracker",
    user: null, // { email, name, role, process, shiftName, shiftStart, shiftEnd, woffPreset }
    accessToken: null,
    tokenExpiry: 0,
    tokenClient: null,

    settings: null, // Merged DEFAULTS + App_Config overrides
    lockedMonths: {}, // { "2027-01": true }

    users: [],
    attendanceLogs: [],
    productivityLogs: [],
    rosterEntries: {}, // key: `${email}|${YYYY-MM-DD}` -> entry
    tasksMaster: [],
    leaveRequests: [],

    pinnedTasks: [],
    offlineQueue: [],

    // Active / Unfinished Shift State (persisted locally for zero-lag & crash recovery)
    activeShift: null,
    deferredShift: null, // When user uses "Clock In Now & Finish Yesterday's Log"
    draftPostLogout: {
      shiftId: null,
      tasks: [],
      lateReason: "",
      breakReason: "",
      savedAt: null
    },

    // Roster View UI State
    rosterUI: {
      monthKey: getTodayDateStr().slice(0, 7), // YYYY-MM
      filterProcess: "ALL",
      selectMode: "multi", // "single" | "multi"
      selectedCells: new Set(), // `${email}|${date}`
      isDragging: false,
      plannerProcess: "",
      plannerShiftId: "general",
      plannerStart: "11:00",
      plannerEnd: "20:00",
      plannerWoff: "Sat-Sun",
      plannerStatus: "SHIFT"
    },

    // Admin Dashboard UI State
    adminUI: {
      date: getTodayDateStr(),
      process: "ALL",
      shift: "ALL",
      subView: "overview", // "overview" | "payroll"
      payrollCycleStart: getDefaultPayrollStart()
    }
  };

  let tickTimer = null;
  let bcChannel = null;

  // ==========================================================================
  // DATE, TIME & CROSS-MIDNIGHT UTILITIES
  // ==========================================================================
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function getTodayDateStr(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function getDefaultPayrollStart() {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    if (now.getDate() >= 15) {
      return `${y}-${pad2(m + 1)}-15`;
    }
    const prev = new Date(y, m - 1, 15);
    return getTodayDateStr(prev);
  }

  function addDaysStr(dateStr, days) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d + days);
    return getTodayDateStr(dt);
  }

  function formatHMS(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  function formatHMFromMin(mins) {
    const mTotal = Math.max(0, Math.round(Number(mins) || 0));
    const h = Math.floor(mTotal / 60);
    const m = mTotal % 60;
    return `${h}h ${pad2(m)}m`;
  }

  function formatTimeShort(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: true });
  }

  function formatDateTimeShort(isoStr, anchorDateStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const dStr = getTodayDateStr(d);
    const timePart = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: true });
    if (anchorDateStr && dStr !== anchorDateStr) {
      return `${timePart} (+1d)`;
    }
    return timePart;
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .split('"').join("&quot;");
  }

  function uid(prefix = "id") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  // ==========================================================================
  // LOCAL STORAGE, AUTO-SAVE & MULTI-TAB BROADCAST SYNC
  // ==========================================================================
  function saveLocal(key, val) {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(val));
    } catch (e) {
      console.warn("Local storage quota notice:", e);
    }
  }

  function loadLocal(key, fallback = null) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function broadcastUpdate(type) {
    if (bcChannel) {
      try { bcChannel.postMessage({ type, ts: Date.now() }); } catch (_) {}
    }
  }

  function markDraftSaved(msg = "Draft saved locally") {
    const el = document.getElementById("saveIndicator");
    if (el) {
      const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      el.textContent = `${msg} · ${nowStr}`;
    }
  }

  function showToast(msg) {
    const stack = document.getElementById("toastStack");
    if (!stack) return;
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    stack.appendChild(t);
    setTimeout(() => {
      t.style.opacity = "0";
      t.style.transition = "opacity 220ms ease";
      setTimeout(() => t.remove(), 240);
    }, 3400);
  }

  function setSyncRibbon(active) {
    const el = document.getElementById("syncRibbon");
    if (el) el.classList.toggle("active", !!active);
  }

  // ==========================================================================
  // CUSTOM ANIMATED MONOCHROME DROPDOWN COMPONENT (NO NATIVE <select>)
  // ==========================================================================
  function createCustomSelect(cfg) {
    // cfg: { options:[{value,label,pinned}], value, placeholder, searchable, allowPin, onPinToggle, addLabel, onAddOption, alignRight, onChange }
    const wrap = document.createElement("div");
    wrap.className = "cselect" + (cfg.alignRight ? " align-right" : "");

    const currentOpt = cfg.options.find(o => String(o.value) === String(cfg.value));
    const displayLabel = currentOpt ? currentOpt.label : (cfg.placeholder || "Select...");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cselect-trigger";
    trigger.innerHTML = `
      <span class="cselect-label">${escapeHtml(displayLabel)}</span>
      <svg class="cselect-chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8">
        <path d="M5 7.5L10 12.5L15 7.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;

    const menu = document.createElement("div");
    menu.className = "cselect-menu";

    const useSearch = cfg.searchable || cfg.options.length > 6;
    let searchInput = null;
    if (useSearch) {
      const sw = document.createElement("div");
      sw.className = "cselect-search-wrap";
      searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "cselect-search";
      searchInput.placeholder = cfg.searchPlaceholder || "Search options...";
      sw.appendChild(searchInput);
      menu.appendChild(sw);
    }

    const listEl = document.createElement("div");
    listEl.className = "cselect-list";
    menu.appendChild(listEl);

    if (cfg.addLabel && typeof cfg.onAddOption === "function") {
      const foot = document.createElement("div");
      foot.className = "cselect-add-footer";
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "cselect-add-btn";
      addBtn.innerHTML = `<span>＋</span> <span>${escapeHtml(cfg.addLabel)}</span>`;
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wrap.classList.remove("open");
        cfg.onAddOption();
      });
      foot.appendChild(addBtn);
      menu.appendChild(foot);
    }

    function renderItems(filterText = "") {
      listEl.innerHTML = "";
      const q = filterText.trim().toLowerCase();
      let items = cfg.options.filter(o => !q || o.label.toLowerCase().includes(q));
      if (cfg.allowPin) {
        items = items.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
      }
      if (!items.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "padding:10px;font-size:0.82rem;color:var(--text-muted);text-align:center;";
        empty.textContent = "No matching option";
        listEl.appendChild(empty);
        return;
      }
      items.forEach(opt => {
        const row = document.createElement("div");
        const isSel = String(opt.value) === String(cfg.value);
        row.className = "cselect-option" + (isSel ? " selected" : "");

        const left = document.createElement("span");
        left.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
        left.textContent = (opt.pinned ? "★ " : "") + opt.label;
        row.appendChild(left);

        const rightBox = document.createElement("span");
        rightBox.style.cssText = "display:inline-flex;align-items:center;gap:6px;";
        if (isSel) {
          const chk = document.createElement("span");
          chk.textContent = "✓";
          chk.style.fontWeight = "700";
          rightBox.appendChild(chk);
        }
        if (cfg.allowPin && typeof cfg.onPinToggle === "function") {
          const pBtn = document.createElement("button");
          pBtn.type = "button";
          pBtn.className = "pin-btn" + (opt.pinned ? " pinned" : "");
          pBtn.title = opt.pinned ? "Unpin task" : "Pin frequent task";
          pBtn.textContent = opt.pinned ? "★" : "☆";
          pBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            cfg.onPinToggle(opt.value);
            opt.pinned = !opt.pinned;
            renderItems(searchInput ? searchInput.value : "");
          });
          rightBox.appendChild(pBtn);
        }
        row.appendChild(rightBox);

        row.addEventListener("click", (ev) => {
          ev.stopPropagation();
          cfg.value = opt.value;
          trigger.querySelector(".cselect-label").textContent = opt.label;
          wrap.classList.remove("open");
          if (typeof cfg.onChange === "function") cfg.onChange(opt.value, opt);
        });
        listEl.appendChild(row);
      });
    }

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const alreadyOpen = wrap.classList.contains("open");
      document.querySelectorAll(".cselect.open").forEach(el => el.classList.remove("open"));
      if (!alreadyOpen) {
        renderItems(searchInput ? searchInput.value : "");
        wrap.classList.add("open");
        if (searchInput) setTimeout(() => searchInput.focus(), 40);
      }
    });

    if (searchInput) {
      searchInput.addEventListener("click", e => e.stopPropagation());
      searchInput.addEventListener("input", () => renderItems(searchInput.value));
    }

    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    return wrap;
  }

  document.addEventListener("click", () => {
    document.querySelectorAll(".cselect.open").forEach(el => el.classList.remove("open"));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".cselect.open").forEach(el => el.classList.remove("open"));
      closeDrawer();
    }
  });

  // ==========================================================================
  // ACTIONABLE DIAGNOSTIC & ERROR RECOVERY ENGINE
  // ==========================================================================
  function showDiagnostic(diag, containerId = "globalDiagArea") {
    const area = document.getElementById(containerId);
    if (!area) return;
    if (!diag) {
      area.innerHTML = "";
      area.classList.add("hidden");
      return;
    }
    area.classList.remove("hidden");
    const stepsHtml = (diag.steps || []).map(s => `<li>${escapeHtml(s)}</li>`).join("");
    area.innerHTML = `
      <div class="diag-banner">
        <div class="diag-title">
          <span>⚠ ${escapeHtml(diag.title)}</span>
          <button class="btn btn-sm btn-ghost" id="${containerId}_dismiss">Dismiss</button>
        </div>
        <div class="diag-body">
          <strong>Where:</strong> ${escapeHtml(diag.where || "Google Sheets Sync")} &nbsp;|&nbsp;
          <strong>What happened:</strong> ${escapeHtml(diag.reason)}
        </div>
        ${stepsHtml ? `<ol class="diag-steps">${stepsHtml}</ol>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;" id="${containerId}_actions"></div>
      </div>
    `;
    const dis = document.getElementById(`${containerId}_dismiss`);
    if (dis) dis.onclick = () => { area.innerHTML = ""; };

    const actWrap = document.getElementById(`${containerId}_actions`);
    (diag.actions || []).forEach(act => {
      const b = document.createElement("button");
      b.className = "btn btn-sm " + (act.primary ? "btn-primary" : "");
      b.textContent = act.label;
      b.onclick = act.onClick;
      actWrap.appendChild(b);
    });
  }

  function diagnoseApiError(err, whereContext) {
    const status = err && err.status;
    const msg = (err && err.message) || String(err);

    if (!navigator.onLine || msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
      return {
        title: "Network Offline — Saved Locally in Browser",
        where: whereContext,
        reason: "Your internet connection dropped while contacting Google Sheets. Your timer and edits are safely stored in local browser storage.",
        steps: [
          "Keep working normally — do not clear browser data.",
          "Once Wi-Fi reconnects, click 'Retry Sync Now' to push queued logs to Google Sheets."
        ],
        actions: [
          { label: "Retry Sync Now", primary: true, onClick: () => flushOfflineQueueAndSync() }
        ]
      };
    }

    if (status === 401) {
      return {
        title: "Google SSO Session Expired (1-Hour Token Limit)",
        where: whereContext,
        reason: "Google OAuth tokens expire after 60 minutes for security. Your active timer and task drafts are preserved.",
        steps: ["Click 'Reconnect Google SSO' below to refresh your token in 1 click without losing any work."],
        actions: [
          { label: "Reconnect Google SSO", primary: true, onClick: () => refreshAccessToken(true) }
        ]
      };
    }

    if (status === 403) {
      return {
        title: "Missing Edit Permission on Google Sheet (HTTP 403)",
        where: whereContext,
        reason: `Signed-in account (${state.user ? state.user.email : "current user"}) does not have Editor access to the configured Google Sheet, or Google Sheets API is not enabled in Google Cloud.`,
        steps: [
          "Ask your Admin to share the Google Sheet with your company email/group as 'Editor' (uncheck 'Notify people' if you don't want an email sent).",
          "Admin check: Ensure 'Google Sheets API' is Enabled in Google Cloud Console -> APIs & Services."
        ],
        actions: [
          { label: "Retry After Permission Granted", primary: true, onClick: () => syncAllFromSheets() }
        ]
      };
    }

    if (status === 404) {
      return {
        title: "Google Sheet Not Found (Invalid SPREADSHEET_ID)",
        where: whereContext,
        reason: "The SPREADSHEET_ID in config.js does not match an existing Google Sheet.",
        steps: [
          "Open your Google Sheet in Chrome and copy the ID between '/d/' and '/edit' in the URL.",
          "Paste that exact ID into SPREADSHEET_ID inside config.js on GitHub."
        ],
        actions: []
      };
    }

    if (status === 400 && (msg.includes("Unable to parse range") || msg.includes("range"))) {
      return {
        title: "Google Sheet Tabs Not Initialized Yet",
        where: whereContext,
        reason: "Your blank Google Sheet is connected, but the 7 required tabs (App_Config, Users, Attendance_Logs, etc.) haven't been created yet.",
        steps: [
          "Click 'Initialize All 7 Sheet Tabs Automatically' below to build the entire database structure in 2 seconds."
        ],
        actions: [
          { label: "Initialize All 7 Sheet Tabs Automatically", primary: true, onClick: () => initializeGoogleSheetTabs() }
        ]
      };
    }

    if (status === 429) {
      return {
        title: "High Simultaneous Traffic — Google Sheets Quota Spike (HTTP 429)",
        where: whereContext,
        reason: "Many team members synced in the exact same second. Automatic retry backoff ran, and your data is queued safely.",
        steps: ["Wait 5–10 seconds and click 'Retry Queued Sync'."],
        actions: [
          { label: "Retry Queued Sync", primary: true, onClick: () => flushOfflineQueueAndSync() }
        ]
      };
    }

    return {
      title: "Google Sheets Sync Notice",
      where: whereContext,
      reason: msg,
      steps: ["Check your internet connection or click Retry Sync."],
      actions: [
        { label: "Retry Sync", primary: true, onClick: () => syncAllFromSheets() }
      ]
    };
  }

  // ==========================================================================
  // GOOGLE SHEETS API v4 CLIENT (WITH SILENT REFRESH + BACKOFF RETRY)
  // ==========================================================================
  function isPlaceholderConfig() {
    return !CFG.GOOGLE_CLIENT_ID ||
      CFG.GOOGLE_CLIENT_ID.includes("PASTE_YOUR_") ||
      !CFG.SPREADSHEET_ID ||
      CFG.SPREADSHEET_ID.includes("PASTE_YOUR_");
  }

  function refreshAccessToken(interactiveFallback = false) {
    return new Promise((resolve, reject) => {
      if (state.mode === "demo") return resolve("DEMO_TOKEN");
      if (!state.tokenClient) {
        return reject(new Error("Google Identity Services SDK not loaded yet. Check ad-blocker or refresh."));
      }
      state.tokenClient.callback = (resp) => {
        if (resp.error) {
          if (!interactiveFallback) {
            // Try interactive consent if silent prompt failed
            state.tokenClient.requestAccessToken({ prompt: "select_account" });
            return;
          }
          reject(new Error(resp.error_description || resp.error));
          return;
        }
        state.accessToken = resp.access_token;
        state.tokenExpiry = Date.now() + ((Number(resp.expires_in) || 3500) - 180) * 1000;
        saveLocal("session_token", { token: state.accessToken, expiry: state.tokenExpiry });
        showDiagnostic(null);
        resolve(state.accessToken);
      };
      state.tokenClient.requestAccessToken({ prompt: interactiveFallback ? "select_account" : "" });
    });
  }

  async function ensureValidToken() {
    if (state.mode === "demo") return "DEMO_TOKEN";
    if (state.accessToken && Date.now() < state.tokenExpiry) {
      return state.accessToken;
    }
    return await refreshAccessToken(false);
  }

  async function sheetsFetch(endpoint, options = {}, attempt = 0) {
    const token = await ensureValidToken();
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CFG.SPREADSHEET_ID)}`;
    const url = endpoint.startsWith("http") ? endpoint : `${base}${endpoint}`;

    const res = await fetch(url, {
      ...options,
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });

    if (res.status === 429 && attempt < 3) {
      const waitMs = (900 * Math.pow(2, attempt)) + Math.floor(Math.random() * 650);
      await new Promise(r => setTimeout(r, waitMs));
      return sheetsFetch(endpoint, options, attempt + 1);
    }

    if (res.status === 401 && attempt === 0) {
      await refreshAccessToken(false);
      return sheetsFetch(endpoint, options, attempt + 1);
    }

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = (errJson.error && errJson.error.message) || detail;
      } catch (_) {}
      const err = new Error(detail);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  // 1-Click Auto-Initializer for Blank Google Sheet
  async function initializeGoogleSheetTabs() {
    if (state.mode === "demo") {
      showToast("Demo database is already initialized.");
      return;
    }
    setSyncRibbon(true);
    try {
      const meta = await sheetsFetch("?fields=sheets.properties.title");
      const existing = new Set((meta.sheets || []).map(s => s.properties.title));
      const requests = [];
      Object.keys(SHEET_SCHEMA).forEach(tab => {
        if (!existing.has(tab)) {
          requests.push({ addSheet: { properties: { title: tab } } });
        }
      });
      if (requests.length) {
        await sheetsFetch(":batchUpdate", {
          method: "POST",
          body: JSON.stringify({ requests })
        });
      }

      // Write headers + seed config + default tasks + seed members
      const dataPayload = Object.entries(SHEET_SCHEMA).map(([tab, headers]) => ({
        range: `${tab}!A1`,
        values: [headers]
      }));

      // Seed Tasks_Master
      const taskRows = [SHEET_SCHEMA.Tasks_Master].concat(
        (DEF.defaultTasks || []).map(t => [t.name, String(!!t.countable), String(!!t.isBreakTask), "system"])
      );
      dataPayload.push({ range: "Tasks_Master!A1", values: taskRows });

      // Seed Users (include current signed-in admin + QnT seed roster)
      const seedUsers = buildInitialUsersList();
      const userRows = [SHEET_SCHEMA.Users].concat(
        seedUsers.map(u => [u.email, u.name, u.process, u.role, u.shiftName, u.shiftStart, u.shiftEnd, u.woffPreset, u.status])
      );
      dataPayload.push({ range: "Users!A1", values: userRows });

      await sheetsFetch("/values:batchUpdate", {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "RAW",
          data: dataPayload
        })
      });

      showDiagnostic(null);
      showToast("All 7 Google Sheet tabs initialized with QnT defaults!");
      await syncAllFromSheets();
    } catch (err) {
      showDiagnostic(diagnoseApiError(err, "Initialize Google Sheet Structure"));
    } finally {
      setSyncRibbon(false);
    }
  }

  function buildInitialUsersList() {
    const list = (DEF.seedMembers || []).map(m => ({ ...m }));
    if (state.user && !list.some(u => u.email.toLowerCase() === state.user.email.toLowerCase())) {
      list.unshift({
        email: state.user.email.toLowerCase(),
        name: state.user.name,
        process: (DEF.processes && DEF.processes[0]) || "Canada All Process",
        role: "admin",
        shiftName: "General",
        shiftStart: "11:00",
        shiftEnd: "20:00",
        woffPreset: "Sat-Sun",
        status: "active"
      });
    }
    return list;
  }

  // Single batchGet call reads all 7 tabs at once (saves 85% read quota!)
  async function syncAllFromSheets(showSkeleton = false) {
    if (state.mode === "demo") {
      loadDemoDataset();
      refreshCurrentUserProfile();
      renderActiveView();
      return;
    }

    const skel = document.getElementById("loadingSkeleton");
    if (showSkeleton && skel) skel.classList.remove("hidden");
    setSyncRibbon(true);

    try {
      const ranges = Object.keys(SHEET_SCHEMA)
        .map(t => `ranges=${encodeURIComponent(t + "!A1:R5000")}`)
        .join("&");
      const resp = await sheetsFetch(`/values:batchGet?${ranges}`);
      const vRanges = resp.valueRanges || [];

      const byTab = {};
      Object.keys(SHEET_SCHEMA).forEach((tab, idx) => {
        byTab[tab] = (vRanges[idx] && vRanges[idx].values) || [];
      });

      parseSheetTables(byTab);
      refreshCurrentUserProfile();
      saveLocal("cached_snapshot", {
        settings: state.settings,
        lockedMonths: state.lockedMonths,
        users: state.users,
        attendanceLogs: state.attendanceLogs,
        productivityLogs: state.productivityLogs,
        rosterEntries: state.rosterEntries,
        tasksMaster: state.tasksMaster,
        leaveRequests: state.leaveRequests
      });

      showDiagnostic(null);
      markDraftSaved("Synced with Google Sheets");
      renderChromeMeta();
      renderActiveView();
    } catch (err) {
      showDiagnostic(diagnoseApiError(err, "Batch Sync from Google Sheets"));
    } finally {
      if (skel) skel.classList.add("hidden");
      setSyncRibbon(false);
    }
  }

  function parseSheetTables(byTab) {
    // 1. App_Config
    const baseSettings = JSON.parse(JSON.stringify(DEF));
    const locks = {};
    (byTab.App_Config || []).slice(1).forEach(r => {
      const k = r[0];
      const rawVal = r[1];
      if (!k || !rawVal) return;
      try {
        const parsed = JSON.parse(rawVal);
        if (k === "settings_override") Object.assign(baseSettings, parsed);
        if (k === "locked_months") Object.assign(locks, parsed);
      } catch (_) {}
    });
    state.settings = baseSettings;
    state.lockedMonths = locks;

    // 2. Users
    const uRows = (byTab.Users || []).slice(1);
    state.users = uRows.filter(r => r[0]).map(r => ({
      email: String(r[0]).trim().toLowerCase(),
      name: r[1] || r[0],
      process: r[2] || (baseSettings.processes[0] || "General"),
      role: (r[3] || "employee").toLowerCase(),
      shiftName: r[4] || "General",
      shiftStart: r[5] || "11:00",
      shiftEnd: r[6] || "20:00",
      woffPreset: r[7] || "Sat-Sun",
      status: r[8] || "active"
    }));
    if (!state.users.length) {
      state.users = buildInitialUsersList();
    }

    // 3. Attendance_Logs
    state.attendanceLogs = (byTab.Attendance_Logs || []).slice(1).filter(r => r[0]).map((r, idx) => ({
      _rowNumber: idx + 2,
      shiftId: r[0],
      shiftDate: r[1],
      email: String(r[2] || "").toLowerCase(),
      name: r[3] || "",
      process: r[4] || "",
      workMode: r[5] || "WFH",
      loginIso: r[6] || "",
      logoutIso: r[7] || "",
      autoCapped: r[8] === "TRUE" || r[8] === true,
      breakIntervals: safeJsonParse(r[9], []),
      liveBreakMin: Number(r[10]) || 0,
      manualBreakMin: Number(r[11]) || 0,
      totalShiftMin: Number(r[12]) || 0,
      lateReason: r[13] || "",
      breakReason: r[14] || "",
      tasksSubmitted: r[15] === "TRUE" || r[15] === true,
      updatedBy: r[16] || ""
    }));

    // 4. Productivity_Logs
    state.productivityLogs = (byTab.Productivity_Logs || []).slice(1).filter(r => r[0]).map((r, idx) => ({
      _rowNumber: idx + 2,
      taskId: r[0],
      shiftId: r[1],
      shiftDate: r[2],
      email: String(r[3] || "").toLowerCase(),
      name: r[4] || "",
      process: r[5] || "",
      taskName: r[6] || "",
      startIso: r[7] || "",
      endIso: r[8] || "",
      durationMin: Number(r[9]) || 0,
      productionCount: r[10] === "" || r[10] == null ? "" : Number(r[10]),
      isBreakTask: r[11] === "TRUE" || r[11] === true,
      remarks: r[12] || ""
    }));

    // 5. Roster_Entries
    const rMap = {};
    (byTab.Roster_Entries || []).slice(1).filter(r => r[0]).forEach((r, idx) => {
      const entry = {
        _rowNumber: idx + 2,
        entryKey: r[0],
        monthKey: r[1],
        date: r[2],
        email: String(r[3] || "").toLowerCase(),
        name: r[4] || "",
        process: r[5] || "",
        statusCode: r[6] || "General",
        shiftName: r[7] || "General",
        shiftStart: r[8] || "11:00",
        shiftEnd: r[9] || "20:00",
        updatedBy: r[10] || ""
      };
      rMap[`${entry.email}|${entry.date}`] = entry;
    });
    state.rosterEntries = rMap;

    // 6. Tasks_Master
    const tRows = (byTab.Tasks_Master || []).slice(1).filter(r => r[0]);
    state.tasksMaster = tRows.length
      ? tRows.map(r => ({
          name: r[0],
          countable: r[1] !== "false" && r[1] !== "FALSE",
          isBreakTask: r[2] === "true" || r[2] === "TRUE"
        }))
      : JSON.parse(JSON.stringify(DEF.defaultTasks || []));

    // 7. Leave_Requests
    state.leaveRequests = (byTab.Leave_Requests || []).slice(1).filter(r => r[0]).map((r, idx) => ({
      _rowNumber: idx + 2,
      reqId: r[0],
      monthKey: r[1],
      dates: safeJsonParse(r[2], []),
      email: String(r[3] || "").toLowerCase(),
      name: r[4] || "",
      process: r[5] || "",
      leaveType: r[6] || "Planned Leave",
      reason: r[7] || "",
      status: r[8] || "PENDING",
      reviewedBy: r[9] || "",
      createdAt: r[10] || ""
    }));
  }

  function safeJsonParse(str, fallback) {
    try { return str ? JSON.parse(str) : fallback; } catch (_) { return fallback; }
  }

  // Write Helpers (Direct Sheets API or Local Demo Persistence)
  async function writeAttendanceRecord(rec) {
    // Upsert local memory
    const idx = state.attendanceLogs.findIndex(a => a.shiftId === rec.shiftId);
    if (idx >= 0) {
      rec._rowNumber = state.attendanceLogs[idx]._rowNumber;
      state.attendanceLogs[idx] = rec;
    } else {
      state.attendanceLogs.push(rec);
    }

    if (state.mode === "demo") {
      persistDemoDataset();
      broadcastUpdate("data");
      return;
    }

    const rowValues = [[
      rec.shiftId, rec.shiftDate, rec.email, rec.name, rec.process, rec.workMode,
      rec.loginIso, rec.logoutIso || "", rec.autoCapped ? "TRUE" : "FALSE",
      JSON.stringify(rec.breakIntervals || []),
      rec.liveBreakMin || 0, rec.manualBreakMin || 0, rec.totalShiftMin || 0,
      rec.lateReason || "", rec.breakReason || "", rec.tasksSubmitted ? "TRUE" : "FALSE",
      rec.updatedBy || state.user.email
    ]];

    setSyncRibbon(true);
    try {
      // Dynamic lookup by Shift_ID column A so concurrent inserts never overwrite wrong row!
      const colA = await sheetsFetch(`/values/${encodeURIComponent("Attendance_Logs!A:A")}`);
      const ids = (colA.values || []).map(r => r[0]);
      const foundRow = ids.indexOf(rec.shiftId);
      if (foundRow > 0) {
        const rowNum = foundRow + 1;
        await sheetsFetch(`/values/${encodeURIComponent(`Attendance_Logs!A${rowNum}:Q${rowNum}`)}?valueInputOption=RAW`, {
          method: "PUT",
          body: JSON.stringify({ values: rowValues })
        });
      } else {
        await sheetsFetch(`/values/${encodeURIComponent("Attendance_Logs!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
          method: "POST",
          body: JSON.stringify({ values: rowValues })
        });
      }
      markDraftSaved("Saved to Google Sheets");
      broadcastUpdate("data");
    } catch (err) {
      queueOfflineWrite({ type: "attendance", payload: rec });
      showDiagnostic(diagnoseApiError(err, "Save Attendance Shift Log"));
    } finally {
      setSyncRibbon(false);
    }
  }

  async function appendProductivityRows(rows) {
    rows.forEach(r => state.productivityLogs.push(r));
    if (state.mode === "demo") {
      persistDemoDataset();
      broadcastUpdate("data");
      return;
    }
    const values = rows.map(r => [
      r.taskId, r.shiftId, r.shiftDate, r.email, r.name, r.process,
      r.taskName, r.startIso, r.endIso, r.durationMin,
      r.productionCount === "" ? "" : r.productionCount,
      r.isBreakTask ? "TRUE" : "FALSE", r.remarks || ""
    ]);
    setSyncRibbon(true);
    try {
      await sheetsFetch(`/values/${encodeURIComponent("Productivity_Logs!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: "POST",
        body: JSON.stringify({ values })
      });
      markDraftSaved("Production logged to Sheets");
      broadcastUpdate("data");
    } catch (err) {
      queueOfflineWrite({ type: "productivity", payload: rows });
      showDiagnostic(diagnoseApiError(err, "Submit Post-Logout Production Tasks"));
    } finally {
      setSyncRibbon(false);
    }
  }

  async function saveFullTab(tabName, headerArr, rowArrays, contextLabel) {
    if (state.mode === "demo") {
      persistDemoDataset();
      broadcastUpdate("data");
      return;
    }
    setSyncRibbon(true);
    try {
      await sheetsFetch(`/values/${encodeURIComponent(tabName + "!A1:Z5000")}:clear`, { method: "POST", body: "{}" });
      await sheetsFetch(`/values/${encodeURIComponent(tabName + "!A1")}?valueInputOption=RAW`, {
        method: "PUT",
        body: JSON.stringify({ values: [headerArr].concat(rowArrays) })
      });
      markDraftSaved("Saved to Google Sheets");
      broadcastUpdate("data");
    } catch (err) {
      showDiagnostic(diagnoseApiError(err, contextLabel || `Save ${tabName}`));
    } finally {
      setSyncRibbon(false);
    }
  }

  async function upsertRosterBatch(entries) {
    entries.forEach(e => {
      state.rosterEntries[`${e.email}|${e.date}`] = e;
    });
    if (state.mode === "demo") {
      persistDemoDataset();
      broadcastUpdate("data");
      return;
    }
    const allRows = Object.values(state.rosterEntries).map(e => [
      e.entryKey, e.monthKey, e.date, e.email, e.name, e.process,
      e.statusCode, e.shiftName, e.shiftStart, e.shiftEnd, e.updatedBy
    ]);
    await saveFullTab("Roster_Entries", SHEET_SCHEMA.Roster_Entries, allRows, "Update Monthly Roster");
  }

  async function saveConfigToSheets() {
    if (state.mode === "demo") {
      persistDemoDataset();
      renderChromeMeta();
      broadcastUpdate("data");
      return;
    }
    const nowIso = new Date().toISOString();
    const rows = [
      ["settings_override", JSON.stringify(state.settings), nowIso, state.user.email],
      ["locked_months", JSON.stringify(state.lockedMonths), nowIso, state.user.email]
    ];
    await saveFullTab("App_Config", SHEET_SCHEMA.App_Config, rows, "Save App Customization");
    renderChromeMeta();
  }

  function queueOfflineWrite(item) {
    state.offlineQueue.push(item);
    saveLocal("offline_queue", state.offlineQueue);
  }

  async function flushOfflineQueueAndSync() {
    const q = loadLocal("offline_queue", []);
    if (q.length && state.mode === "sso") {
      state.offlineQueue = [];
      saveLocal("offline_queue", []);
      for (const item of q) {
        if (item.type === "attendance") await writeAttendanceRecord(item.payload);
        if (item.type === "productivity") await appendProductivityRows(item.payload);
      }
    }
    await syncAllFromSheets();
  }

  // ==========================================================================
  // INTERACTIVE SANDBOX DEMO DATASET (SO NON-CODERS CAN PREVIEW IMMEDIATELY)
  // ==========================================================================
  function loadDemoDataset() {
    const saved = loadLocal("demo_db", null);
    if (saved) {
      state.settings = saved.settings || JSON.parse(JSON.stringify(DEF));
      state.lockedMonths = saved.lockedMonths || {};
      state.users = saved.users || buildInitialUsersList();
      state.attendanceLogs = saved.attendanceLogs || [];
      state.productivityLogs = saved.productivityLogs || [];
      state.rosterEntries = saved.rosterEntries || {};
      state.tasksMaster = saved.tasksMaster || JSON.parse(JSON.stringify(DEF.defaultTasks || []));
      state.leaveRequests = saved.leaveRequests || [];
      return;
    }

    state.settings = JSON.parse(JSON.stringify(DEF));
    state.lockedMonths = {};
    state.users = buildInitialUsersList();
    state.tasksMaster = JSON.parse(JSON.stringify(DEF.defaultTasks || []));
    state.rosterEntries = {};
    state.leaveRequests = [];

    // Seed sample today attendance logs for realistic Admin Bandwidth preview
    const today = getTodayDateStr();
    const sampleWorking = state.users.slice(0, 12);
    state.attendanceLogs = sampleWorking.map((u, idx) => {
      const loginDt = new Date();
      loginDt.setHours(Math.max(0, loginDt.getHours() - (3 + (idx % 5))), (idx * 7) % 55, 0, 0);
      const isDone = idx % 4 === 0;
      const onBrk = idx === 2;
      const logoutDt = isDone ? new Date(loginDt.getTime() + 9 * 3600000) : null;
      return {
        shiftId: `demo_${idx}_${today}`,
        shiftDate: today,
        email: u.email,
        name: u.name,
        process: u.process,
        workMode: idx % 3 === 0 ? "WFO" : "WFH",
        loginIso: loginDt.toISOString(),
        logoutIso: logoutDt ? logoutDt.toISOString() : "",
        autoCapped: false,
        breakIntervals: onBrk
          ? [{ start: Date.now() - 14 * 60000, end: null }]
          : [{ start: loginDt.getTime() + 2 * 3600000, end: loginDt.getTime() + 2 * 3600000 + 30 * 60000 }],
        liveBreakMin: onBrk ? 14 : 30,
        manualBreakMin: 0,
        totalShiftMin: isDone ? 540 : 0,
        lateReason: "",
        breakReason: "",
        tasksSubmitted: isDone,
        updatedBy: u.email
      };
    });

    state.productivityLogs = [
      {
        taskId: "t_demo_1",
        shiftId: `demo_0_${today}`,
        shiftDate: today,
        email: sampleWorking[0].email,
        name: sampleWorking[0].name,
        process: sampleWorking[0].process,
        taskName: "VX0 Classification Audit",
        startIso: state.attendanceLogs[0].loginIso,
        endIso: state.attendanceLogs[0].logoutIso,
        durationMin: 480,
        productionCount: 145,
        isBreakTask: false,
        remarks: "Completed priority queue"
      }
    ];
    persistDemoDataset();
  }

  function persistDemoDataset() {
    saveLocal("demo_db", {
      settings: state.settings,
      lockedMonths: state.lockedMonths,
      users: state.users,
      attendanceLogs: state.attendanceLogs,
      productivityLogs: state.productivityLogs,
      rosterEntries: state.rosterEntries,
      tasksMaster: state.tasksMaster,
      leaveRequests: state.leaveRequests
    });
  }

  // ==========================================================================
  // AUTHENTICATION & USER PROFILE RESOLUTION
  // ==========================================================================
  function isAdminUser(email) {
    if (!email) return false;
    const lower = email.toLowerCase();
    const superList = (CFG.SUPER_ADMIN_EMAILS || []).map(e => e.toLowerCase());
    if (superList.includes(lower)) return true;
    const found = state.users.find(u => u.email === lower);
    return !!(found && found.role === "admin");
  }

  function refreshCurrentUserProfile() {
    if (!state.user) return;
    const lower = state.user.email.toLowerCase();
    let existing = state.users.find(u => u.email === lower);
    const adminFlag = isAdminUser(lower) || state.user.role === "admin";
    if (!existing) {
      existing = {
        email: lower,
        name: state.user.name || lower.split("@")[0],
        process: (state.settings && state.settings.processes[0]) || "Canada All Process",
        role: adminFlag ? "admin" : "employee",
        shiftName: "General",
        shiftStart: "11:00",
        shiftEnd: "20:00",
        woffPreset: "Sat-Sun",
        status: "active"
      };
      state.users.push(existing);
    } else if (adminFlag) {
      existing.role = "admin";
    }
    state.user = { ...existing };

    // Load user-specific local states
    state.pinnedTasks = loadLocal(`pins_${lower}`, ["Creative Attribution", "Team Huddle / Calibration Meeting"]);
    state.activeShift = loadLocal(`activeShift_${lower}`, null);
    state.deferredShift = loadLocal(`deferredShift_${lower}`, null);
    const savedDraft = loadLocal(`draftTasks_${lower}`, null);
    if (savedDraft) state.draftPostLogout = savedDraft;

    // Retroactive 10-Hour Auto-Logout Evaluation (Loop 5 Fix!)
    evaluateRetroactiveAutoCap();
  }

  function startGoogleSSO() {
    if (isPlaceholderConfig()) {
      showDiagnostic({
        title: "Google Client ID & Spreadsheet ID Needed in config.js",
        where: "Google SSO Setup",
        reason: "You haven't pasted your GOOGLE_CLIENT_ID and SPREADSHEET_ID into config.js yet.",
        steps: [
          "Open config.js in a text editor or directly on GitHub and paste your Google Cloud OAuth Client ID and Google Sheet ID.",
          "Want to test the entire app right now before setting up Google Cloud? Click 'Preview as Admin' below!"
        ],
        actions: [
          { label: "Launch Interactive Admin Preview Now", primary: true, onClick: () => enterDemoSession("admin") }
        ]
      }, "authDiagBox");
      return;
    }

    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      showDiagnostic({
        title: "Google Sign-In Script Blocked",
        where: "Browser Network / Extension",
        reason: "accounts.google.com/gsi/client could not load (often blocked by strict ad-blockers or offline Wi-Fi).",
        steps: ["Disable ad-blocker for this domain and refresh the page."],
        actions: []
      }, "authDiagBox");
      return;
    }

    const clientCfg = {
      client_id: CFG.GOOGLE_CLIENT_ID,
      scope: "openid email profile https://www.googleapis.com/auth/spreadsheets",
      callback: async (tokenResp) => {
        if (tokenResp.error) {
          showDiagnostic({
            title: "Google Sign-In Cancelled or Domain Restricted",
            where: "Google OAuth Consent",
            reason: tokenResp.error_description || tokenResp.error,
            steps: [
              "Ensure your GitHub Pages URL (e.g., https://yourname.github.io) is added under 'Authorized JavaScript origins' in Google Cloud Console.",
              "Sign in using your company Google Workspace email."
            ],
            actions: []
          }, "authDiagBox");
          return;
        }
        state.mode = "sso";
        state.accessToken = tokenResp.access_token;
        state.tokenExpiry = Date.now() + ((Number(tokenResp.expires_in) || 3500) - 180) * 1000;
        await fetchGoogleUserProfileAndEnter();
      }
    };
    if (CFG.ALLOWED_COMPANY_DOMAIN) {
      clientCfg.hd = CFG.ALLOWED_COMPANY_DOMAIN;
    }
    state.tokenClient = window.google.accounts.oauth2.initTokenClient(clientCfg);
    state.tokenClient.requestAccessToken({ prompt: "select_account" });
  }

  async function fetchGoogleUserProfileAndEnter() {
    try {
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${state.accessToken}` }
      });
      const info = await res.json();
      if (CFG.ALLOWED_COMPANY_DOMAIN && info.hd !== CFG.ALLOWED_COMPANY_DOMAIN) {
        showDiagnostic({
          title: "Company Domain Required",
          where: "Domain Verification",
          reason: `Signed in as ${info.email}, which is outside @${CFG.ALLOWED_COMPANY_DOMAIN}.`,
          steps: [`Please sign in with your @${CFG.ALLOWED_COMPANY_DOMAIN} Google account.`],
          actions: []
        }, "authDiagBox");
        return;
      }
      state.user = {
        email: info.email.toLowerCase(),
        name: info.name || info.email.split("@")[0],
        role: isAdminUser(info.email) ? "admin" : "employee"
      };
      saveLocal("last_sso_user", state.user);
      launchAuthenticatedShell(true);
    } catch (err) {
      showDiagnostic(diagnoseApiError(err, "Google Profile Lookup"), "authDiagBox");
    }
  }

  function enterDemoSession(roleType) {
    state.mode = "demo";
    loadDemoDataset();
    const pick = roleType === "admin"
      ? { ...state.users[0], role: "admin" }
      : { ...(state.users[3] || state.users[0]), role: "employee" };
    state.user = pick;
    refreshCurrentUserProfile();
    launchAuthenticatedShell(false);
  }

  function launchAuthenticatedShell(fetchRemote) {
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("appShell").classList.remove("hidden");

    state.rosterUI.plannerProcess = state.user.process;
    const matchedShift = (state.settings ? state.settings.shifts : DEF.shifts).find(s => s.name === state.user.shiftName);
    if (matchedShift) {
      state.rosterUI.plannerShiftId = matchedShift.id;
      state.rosterUI.plannerStart = state.user.shiftStart || matchedShift.start;
      state.rosterUI.plannerEnd = state.user.shiftEnd || matchedShift.end;
    }

    renderChromeMeta();
    startLiveClockLoop();

    if (fetchRemote) {
      syncAllFromSheets(true);
    } else {
      renderActiveView();
    }
  }

  function renderChromeMeta() {
    const s = state.settings || DEF;
    document.title = s.appName || "MediaRadar QnT Workspace";
    const nb = document.getElementById("navBrandName");
    if (nb) nb.textContent = s.appName;
    const ab = document.getElementById("authBrandName");
    if (ab) ab.textContent = s.appName;
    const asub = document.getElementById("authBrandSub");
    if (asub) asub.textContent = s.appSubtitle || "";

    const mb = document.getElementById("modeBadge");
    if (mb) {
      mb.textContent = state.mode === "demo" ? "Sandbox Preview (Switchable)" : "Google Sheets Live";
    }

    const meta = document.getElementById("navUserMeta");
    if (meta && state.user) {
      meta.textContent = `${state.user.name} · ${state.user.process} · ${state.user.role.toUpperCase()}`;
    }

    const annBar = document.getElementById("announcementBar");
    const annTxt = document.getElementById("announcementText");
    if (annBar && annTxt) {
      if (s.announcement) {
        annBar.classList.remove("hidden");
        annTxt.textContent = s.announcement;
      } else {
        annBar.classList.add("hidden");
      }
    }

    const isAdmin = state.user && state.user.role === "admin";
    document.getElementById("adminTabBtn").classList.toggle("hidden", !isAdmin);
    document.getElementById("customizeBtn").classList.toggle("hidden", !isAdmin);

    const pendingCount = state.leaveRequests.filter(r => r.status === "PENDING").length;
    const badge = document.getElementById("pendingReqBadge");
    if (badge) {
      badge.textContent = String(pendingCount);
      badge.classList.toggle("hidden", pendingCount === 0);
    }
  }

  // ==========================================================================
  // ROSTER CELL EFFECTIVE RESOLUTION (HOLIDAYS + WOFF + OVERRIDES)
  // ==========================================================================
  function getHolidayMap() {
    const map = {};
    ((state.settings && state.settings.holidays) || DEF.holidays || []).forEach(h => {
      map[h.date] = h;
    });
    return map;
  }

  function getEffectiveRosterCell(userObj, dateStr) {
    const key = `${userObj.email}|${dateStr}`;
    if (state.rosterEntries[key]) {
      return state.rosterEntries[key];
    }
    const holMap = getHolidayMap();
    const hol = holMap[dateStr];
    if (hol && hol.type === "Mandatory") {
      return {
        date: dateStr,
        email: userObj.email,
        name: userObj.name,
        process: userObj.process,
        statusCode: "Holiday",
        shiftName: userObj.shiftName || "General",
        shiftStart: userObj.shiftStart || "11:00",
        shiftEnd: userObj.shiftEnd || "20:00",
        isDefault: true
      };
    }
    const [y, m, d] = dateStr.split("-").map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    const preset = ((state.settings && state.settings.woffPresets) || DEF.woffPresets || [])
      .find(p => p.id === (userObj.woffPreset || "Sat-Sun")) || { days: [6, 0] };
    if (preset.days.includes(dow)) {
      return {
        date: dateStr,
        email: userObj.email,
        name: userObj.name,
        process: userObj.process,
        statusCode: "WK-off",
        shiftName: userObj.shiftName || "General",
        shiftStart: userObj.shiftStart || "11:00",
        shiftEnd: userObj.shiftEnd || "20:00",
        isDefault: true
      };
    }
    return {
      date: dateStr,
      email: userObj.email,
      name: userObj.name,
      process: userObj.process,
      statusCode: userObj.shiftName || "General",
      shiftName: userObj.shiftName || "General",
      shiftStart: userObj.shiftStart || "11:00",
      shiftEnd: userObj.shiftEnd || "20:00",
      isDefault: true
    };
  }

  function getStatusHeadcountWeight(statusCode) {
    if (!statusCode) return 1;
    const lower = statusCode.toLowerCase();
    if (lower === "1st half" || lower === "2nd half") return 0.5;
    const zeroSet = [
      "wk-off", "w-off", "holiday", "optional holiday",
      "planned leave", "earned leave", "compensatory leave",
      "sick leave", "casual leave", "unplanned leave", "leave"
    ];
    if (zeroSet.includes(lower)) return 0;
    return 1;
  }

  function getStatusPillClass(statusCode) {
    const s = (statusCode || "").toLowerCase();
    if (s.includes("night")) return "st-night";
    if (s.includes("evening")) return "st-evening";
    if (s.includes("morning") || s.includes("noon")) return "st-morning";
    if (s === "wk-off" || s === "w-off") return "st-woff";
    if (s === "holiday" || s === "optional holiday") return "st-holiday";
    if (s === "holiday working") return "st-holwork";
    if (s === "1st half" || s === "2nd half") return "st-half";
    if (s.includes("leave")) return "st-leave";
    return "st-general";
  }

  // ==========================================================================
  // LIVE TIMER, BREAKS & 10-HOUR INTERNAL AUTO-LOGOUT ENGINE
  // ==========================================================================
  function getAutoCapMs() {
    const hrs = Number((state.settings && state.settings.autoLogoutHours) || 10);
    return hrs * 3600000;
  }

  function evaluateRetroactiveAutoCap() {
    const sh = state.activeShift;
    if (!sh || sh.phase !== "WORKING" && sh.phase !== "ON_BREAK") return;

    const capMs = getAutoCapMs();
    const loginEpoch = new Date(sh.loginIso).getTime();
    const now = Date.now();
    if (now - loginEpoch >= capMs) {
      const capEpoch = loginEpoch + capMs;
      // Close any open break at capEpoch
      (sh.breakIntervals || []).forEach(b => {
        if (!b.end || b.end > capEpoch) b.end = capEpoch;
      });
      sh.phase = "AUTO_CAPPED_PENDING_ACK";
      sh.autoCapped = true;
      sh.cappedLogoutIso = new Date(capEpoch).toISOString();
      persistActiveShift();
    }
  }

  function computeShiftMetrics(sh, refNow = Date.now()) {
    if (!sh) return { grossMs: 0, breakMs: 0, netMs: 0, currentBreakMs: 0 };
    const loginEpoch = new Date(sh.loginIso).getTime();
    const capEpoch = loginEpoch + getAutoCapMs();
    let endEpoch = refNow;
    if (sh.logoutIso) {
      endEpoch = new Date(sh.logoutIso).getTime();
    } else if (sh.cappedLogoutIso) {
      endEpoch = new Date(sh.cappedLogoutIso).getTime();
    } else if (endEpoch > capEpoch) {
      endEpoch = capEpoch;
    }

    const grossMs = Math.max(0, endEpoch - loginEpoch);
    let breakMs = 0;
    let currentBreakMs = 0;
    (sh.breakIntervals || []).forEach(b => {
      const bs = Number(b.start);
      const be = b.end ? Math.min(Number(b.end), endEpoch) : endEpoch;
      const dur = Math.max(0, be - bs);
      breakMs += dur;
      if (!b.end && sh.phase === "ON_BREAK") {
        currentBreakMs = dur;
      }
    });
    const netMs = Math.max(0, grossMs - breakMs);
    return { grossMs, breakMs, netMs, currentBreakMs };
  }

  function persistActiveShift() {
    if (!state.user) return;
    saveLocal(`activeShift_${state.user.email}`, state.activeShift);
    saveLocal(`deferredShift_${state.user.email}`, state.deferredShift);
    broadcastUpdate("shift");
  }

  function startLiveClockLoop() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (!state.activeShift) return;
      if (state.activeShift.phase === "WORKING" || state.activeShift.phase === "ON_BREAK") {
        const prevPhase = state.activeShift.phase;
        evaluateRetroactiveAutoCap();
        if (state.activeShift.phase !== prevPhase) {
          // Crossed 10h cap live! Re-render tracker to display awareness banner
          renderActiveView();
          return;
        }
        updateLiveClockDomOnly();
      }
    }, 1000);
  }

  function updateLiveClockDomOnly() {
    const sh = state.activeShift;
    if (!sh) return;
    const m = computeShiftMetrics(sh);
    const dig = document.getElementById("liveGrossDigits");
    const netEl = document.getElementById("liveNetDigits");
    const brkEl = document.getElementById("liveBreakDigits");
    const remEl = document.getElementById("liveCountdownDigits");
    const curBrkEl = document.getElementById("liveCurrentBreakElapsed");
    const barEl = document.getElementById("liveShiftProgressFill");

    const targetHrs = sh.targetHours || Number((state.settings && state.settings.standardShiftHours) || 9);
    const targetMs = targetHrs * 3600000;
    const remMs = Math.max(0, targetMs - m.grossMs);
    const pct = Math.min(100, (m.grossMs / targetMs) * 100);

    if (dig) dig.textContent = formatHMS(m.grossMs);
    if (netEl) netEl.textContent = formatHMS(m.netMs);
    if (brkEl) brkEl.textContent = formatHMS(m.breakMs);
    if (remEl) {
      remEl.textContent = m.grossMs > targetMs
        ? `+${formatHMS(m.grossMs - targetMs)} OT`
        : formatHMS(remMs);
    }
    if (curBrkEl && sh.phase === "ON_BREAK") {
      curBrkEl.textContent = formatHMS(m.currentBreakMs);
    }
    if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
  }

  // Shift Actions: Login, Break Start, Break End, Logout
  async function handleShiftLogin(workMode = "WFH") {
    const now = new Date();
    const shiftDate = getTodayDateStr(now); // Cross-midnight anchor = Login Calendar Date!
    const rosterCell = getEffectiveRosterCell(state.user, shiftDate);
    const isHalf = (rosterCell.statusCode || "").toLowerCase().includes("half");
    const s = state.settings || DEF;
    const targetHours = isHalf ? Number(s.halfDayShiftHours || 4.5) : Number(s.standardShiftHours || 9);

    const newShift = {
      shiftId: `${state.user.email}_${shiftDate}_${uid("sh")}`,
      shiftDate,
      email: state.user.email,
      name: state.user.name,
      process: rosterCell.process || state.user.process,
      rosteredStatus: rosterCell.statusCode,
      workMode,
      targetHours,
      phase: "WORKING", // WORKING | ON_BREAK | AUTO_CAPPED_PENDING_ACK | LOGGED_OUT_NEEDS_TASKS
      loginIso: now.toISOString(),
      logoutIso: "",
      autoCapped: false,
      breakIntervals: [],
      liveBreakMin: 0,
      manualBreakMin: 0,
      totalShiftMin: 0,
      lateReason: "",
      breakReason: "",
      tasksSubmitted: false
    };

    state.activeShift = newShift;
    state.draftPostLogout = {
      shiftId: newShift.shiftId,
      tasks: [createBlankTaskDraftRow(newShift)],
      lateReason: "",
      breakReason: "",
      savedAt: Date.now()
    };
    saveLocal(`draftTasks_${state.user.email}`, state.draftPostLogout);
    persistActiveShift();
    renderActiveView();

    await writeAttendanceRecord(newShift);
    showToast(`Clocked in (${workMode}) for Shift Date ${shiftDate}`);
  }

  async function handleBreakToggle() {
    const sh = state.activeShift;
    if (!sh) return;
    const now = Date.now();
    if (sh.phase === "WORKING") {
      sh.phase = "ON_BREAK";
      sh.breakIntervals.push({ start: now, end: null });
      showToast("Break started — timer tracking break duration.");
    } else if (sh.phase === "ON_BREAK") {
      sh.phase = "WORKING";
      const openBrk = sh.breakIntervals.find(b => !b.end);
      if (openBrk) openBrk.end = now;
      showToast("Welcome back! Resumed active shift.");
    }
    const m = computeShiftMetrics(sh);
    sh.liveBreakMin = Math.round(m.breakMs / 60000);
    persistActiveShift();
    renderActiveView();
    await writeAttendanceRecord(sh);
  }

  async function handleShiftLogout() {
    const sh = state.activeShift;
    if (!sh) return;
    const now = Date.now();

    if (sh.phase === "AUTO_CAPPED_PENDING_ACK") {
      // User explicitly clicked Logout after seeing the 10-hour auto-cap alert!
      sh.logoutIso = sh.cappedLogoutIso;
    } else {
      (sh.breakIntervals || []).forEach(b => {
        if (!b.end) b.end = now;
      });
      sh.logoutIso = new Date(now).toISOString();
    }

    const m = computeShiftMetrics(sh);
    sh.liveBreakMin = Math.round(m.breakMs / 60000);
    sh.totalShiftMin = Math.round(m.grossMs / 60000);
    sh.phase = "LOGGED_OUT_NEEDS_TASKS";

    // Initialize default task slot spanning [Login -> Logout] if draft empty
    if (!state.draftPostLogout || state.draftPostLogout.shiftId !== sh.shiftId || !state.draftPostLogout.tasks.length) {
      state.draftPostLogout = {
        shiftId: sh.shiftId,
        tasks: [createBlankTaskDraftRow(sh)],
        lateReason: "",
        breakReason: "",
        savedAt: Date.now()
      };
      saveLocal(`draftTasks_${state.user.email}`, state.draftPostLogout);
    } else {
      // Clamp draft end time to actual logout
      const first = state.draftPostLogout.tasks[0];
      if (first && !first.endOffsetMin) {
        first.endOffsetMin = Math.max(5, sh.totalShiftMin);
      }
      saveLocal(`draftTasks_${state.user.email}`, state.draftPostLogout);
    }

    persistActiveShift();
    renderActiveView();
    await writeAttendanceRecord(sh);
    showToast("Logged out! Task & Production section is now unlocked below.");
  }

  function createBlankTaskDraftRow(sh) {
    const defTask = state.pinnedTasks[0] ||
      ((state.tasksMaster.find(t => !t.isBreakTask) || { name: "Creative Attribution" }).name);
    return {
      id: uid("draft"),
      taskName: defTask,
      startOffsetMin: 0,
      endOffsetMin: Math.max(15, sh.totalShiftMin || 60),
      productionCount: "",
      remarks: ""
    };
  }

  // Generate 5-minute offset options within [Login_ISO, Logout_ISO] supporting cross-midnight (+1d)
  function buildShiftWindowTimeOptions(sh) {
    const loginEpoch = new Date(sh.loginIso).getTime();
    const totalMin = Math.max(5, sh.totalShiftMin || 60);
    const opts = [];
    for (let m = 0; m <= totalMin; m += 5) {
      const iso = new Date(loginEpoch + m * 60000).toISOString();
      opts.push({
        value: String(m),
        label: formatDateTimeShort(iso, sh.shiftDate)
      });
    }
    if (totalMin % 5 !== 0) {
      const iso = new Date(loginEpoch + totalMin * 60000).toISOString();
      opts.push({
        value: String(totalMin),
        label: formatDateTimeShort(iso, sh.shiftDate)
      });
    }
    return opts;
  }

  // ==========================================================================
  // VIEW 1: LIVE TRACKER & FROSTED POST-LOGOUT PRODUCTION BUILDER
  // ==========================================================================
  function renderTrackerView() {
    const container = document.getElementById("view-tracker");
    if (!container || !state.user) return;

    const todayStr = getTodayDateStr();
    const sh = state.activeShift;
    const displayShiftDate = sh ? sh.shiftDate : todayStr;
    const rosterCell = getEffectiveRosterCell(state.user, displayShiftDate);
    const hol = getHolidayMap()[displayShiftDate];
    const s = state.settings || DEF;

    const isWorking = sh && sh.phase === "WORKING";
    const isOnBreak = sh && sh.phase === "ON_BREAK";
    const isAutoCapped = sh && sh.phase === "AUTO_CAPPED_PENDING_ACK";
    const isPostLogout = sh && sh.phase === "LOGGED_OUT_NEEDS_TASKS";
    const metrics = computeShiftMetrics(sh);

    const targetHrs = (sh && sh.targetHours) ||
      ((rosterCell.statusCode || "").toLowerCase().includes("half") ? Number(s.halfDayShiftHours || 4.5) : Number(s.standardShiftHours || 9));
    const targetMs = targetHrs * 3600000;
    const pct = sh ? Math.min(100, (metrics.grossMs / targetMs) * 100) : 0;

    let statusText = "Ready to Clock In";
    if (isWorking) statusText = `Clocked In (${sh.workMode})`;
    if (isOnBreak) statusText = "On Break";
    if (isAutoCapped) statusText = `Auto-Capped at ${s.autoLogoutHours || 10}h — Action Needed`;
    if (isPostLogout) statusText = "Shift Ended — Log Production Below";

    const offDayWarn = (!sh && getStatusHeadcountWeight(rosterCell.statusCode) === 0)
      ? `<div style="margin-bottom:14px;padding:10px 13px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px dashed var(--border-strong);font-size:0.84rem;">
           <strong>Schedule Note:</strong> Today (${displayShiftDate}) is marked as <strong>${escapeHtml(rosterCell.statusCode)}</strong>${hol ? ` (${escapeHtml(hol.name)})` : ""}.
           You still have full flexibility to clock in — doing so automatically records Holiday / WOFF Working for Comp-Off &amp; payroll credit.
         </div>`
      : "";

    const deferredBanner = state.deferredShift
      ? `<div class="diag-banner" style="margin-bottom:16px;">
           <div class="diag-title">
             <span>Pending Previous Shift Tasks (${escapeHtml(state.deferredShift.shiftDate)})</span>
             <button class="btn btn-sm btn-primary" id="resumeDeferredBtn">Switch &amp; Complete Previous Log</button>
           </div>
           <div class="diag-body">You clocked into today's shift urgently. Remember to submit tasks for your ${escapeHtml(state.deferredShift.shiftDate)} shift once free.</div>
         </div>`
      : "";

    const autoCapAlert = isAutoCapped
      ? `<div class="diag-banner" style="margin-top:14px;">
           <div class="diag-title"><span>10-Hour Maximum Shift Limit Reached (Internal Auto-Logout)</span></div>
           <div class="diag-body">
             You stayed logged in past <strong>${s.autoLogoutHours || 10} hours</strong> from ${escapeHtml(formatDateTimeShort(sh.loginIso, sh.shiftDate))}, so your timer was capped internally at
             <strong>${escapeHtml(formatDateTimeShort(sh.cappedLogoutIso, sh.shiftDate))}</strong>.
             Please click <strong>Confirm Logout &amp; Unlock Tasks</strong> below to close this shift properly before starting a new login.
           </div>
           <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
             <button class="btn btn-primary" id="ackAutoLogoutBtn">Confirm Logout &amp; Unlock Tasks</button>
             ${sh.shiftDate !== todayStr ? `<button class="btn" id="urgentClockInEscapeBtn">Urgent Call? Clock In Today Now &amp; Finish ${escapeHtml(sh.shiftDate)} Later</button>` : ""}
           </div>
         </div>`
      : "";

    // Open break start time details
    let openBreakInfoHtml = "";
    if (isOnBreak) {
      const openB = (sh.breakIntervals || []).find(b => !b.end);
      const startedStr = openB ? formatTimeShort(new Date(openB.start).toISOString()) : "—";
      openBreakInfoHtml = `
        <div style="margin-top:12px;padding:11px 14px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border-strong);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-size:0.76rem;text-transform:uppercase;color:var(--text-muted);font-weight:700;">Active Break Started At ${escapeHtml(startedStr)}</div>
            <div style="font-size:0.84rem;color:var(--text-secondary);">Take over 60m if needed — you'll simply add a short note on submit.</div>
          </div>
          <div class="mono" id="liveCurrentBreakElapsed" style="font-size:1.35rem;font-weight:700;">${formatHMS(metrics.currentBreakMs)}</div>
        </div>
      `;
    }

    container.innerHTML = `
      ${deferredBanner}
      ${offDayWarn}

      <div class="grid-2">
        <!-- LEFT: LIVE SHIFT & BREAK CLOCK HERO -->
        <div class="timer-hero">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <span class="status-pill">
                <span class="pulse-dot ${(isWorking || isOnBreak) ? "live" : ""}"></span>
                <span>${escapeHtml(statusText)}</span>
              </span>
              <span class="mono" style="font-size:0.8rem;color:var(--text-secondary);">
                Shift Date: <strong>${escapeHtml(displayShiftDate)}</strong> (Locked)
              </span>
            </div>

            <div class="clock-digits" id="liveGrossDigits">${formatHMS(metrics.grossMs)}</div>
            <div style="font-size:0.84rem;color:var(--text-secondary);display:flex;gap:16px;flex-wrap:wrap;">
              <span>Login: <strong class="mono">${sh ? escapeHtml(formatDateTimeShort(sh.loginIso, sh.shiftDate)) : "—"}</strong></span>
              <span>Logout: <strong class="mono">${sh && (sh.logoutIso || sh.cappedLogoutIso) ? escapeHtml(formatDateTimeShort(sh.logoutIso || sh.cappedLogoutIso, sh.shiftDate)) : "—"}</strong></span>
              <span>Target: <strong class="mono">${targetHrs}h</strong></span>
            </div>

            <div class="progress-track">
              <div class="progress-fill" id="liveShiftProgressFill" style="width:${pct.toFixed(1)}%;"></div>
            </div>

            <div class="grid-3" style="margin-top:12px;">
              <div class="stat-tile" style="padding:10px 12px;">
                <div class="stat-label">Net Working</div>
                <div class="stat-value mono" id="liveNetDigits" style="font-size:1.2rem;">${formatHMS(metrics.netMs)}</div>
              </div>
              <div class="stat-tile" style="padding:10px 12px;">
                <div class="stat-label">Break Taken</div>
                <div class="stat-value mono" id="liveBreakDigits" style="font-size:1.2rem;">${formatHMS(metrics.breakMs)}</div>
              </div>
              <div class="stat-tile" style="padding:10px 12px;">
                <div class="stat-label">${metrics.grossMs > targetMs ? "Overtime" : "Shift Countdown"}</div>
                <div class="stat-value mono" id="liveCountdownDigits" style="font-size:1.2rem;">
                  ${metrics.grossMs > targetMs ? "+" + formatHMS(metrics.grossMs - targetMs) : formatHMS(Math.max(0, targetMs - metrics.grossMs))}
                </div>
              </div>
            </div>

            ${openBreakInfoHtml}
            ${autoCapAlert}
          </div>

          <!-- ACTION CONTROLS -->
          <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            ${!sh ? `
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;width:100%;justify-content:space-between;">
                ${s.enableWfoToggle !== false ? `
                  <div class="seg-group" id="workModeSeg">
                    <button type="button" class="seg-btn active" data-mode="WFH">WFH</button>
                    <button type="button" class="seg-btn" data-mode="WFO">WFO (Office)</button>
                  </div>
                ` : `<div></div>`}
                <button type="button" class="btn btn-primary btn-lg" id="btnClockIn">▶ Start Shift Login</button>
              </div>
            ` : ""}

            ${(isWorking || isOnBreak) ? `
              <div style="display:flex;gap:10px;flex-wrap:wrap;width:100%;">
                <button type="button" class="btn btn-lg" id="btnBreakToggle" style="flex:1;">
                  ${isOnBreak ? "▶ End Break & Resume" : "⏸ Take Break"}
                </button>
                <button type="button" class="btn btn-primary btn-lg" id="btnClockOut" style="flex:1;">
                  ■ Logout &amp; Log Tasks
                </button>
              </div>
            ` : ""}

            ${isPostLogout ? `
              <div style="font-size:0.86rem;color:var(--text-secondary);">
                Shift closed at <strong>${escapeHtml(formatDateTimeShort(sh.logoutIso, sh.shiftDate))}</strong>. Submit your tasks below to complete this shift &amp; re-enable Login.
              </div>
            ` : ""}
          </div>
        </div>

        <!-- RIGHT: TODAY'S ROSTER SYNC & BREAK TIMELINE CARD -->
        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div class="card-header">
              <div>
                <h3 class="card-title">Welcome, ${escapeHtml(state.user.name.split(" ")[0])}</h3>
                <p class="card-subtitle">Synced with Monthly Roster &amp; MediaRadar 2027 Calendar</p>
              </div>
              <span class="st-pill ${getStatusPillClass(rosterCell.statusCode)}" style="width:auto;padding:4px 10px;">
                ${escapeHtml(rosterCell.statusCode)}
              </span>
            </div>

            <div class="grid-2" style="gap:10px;margin-bottom:14px;">
              <div class="stat-tile" style="padding:11px 13px;">
                <div class="stat-label">Assigned Process</div>
                <div style="font-weight:700;margin-top:3px;">${escapeHtml(rosterCell.process || state.user.process)}</div>
              </div>
              <div class="stat-tile" style="padding:11px 13px;">
                <div class="stat-label">Rostered Shift (IST)</div>
                <div class="mono" style="font-weight:700;margin-top:3px;">${escapeHtml(rosterCell.shiftStart)} - ${escapeHtml(rosterCell.shiftEnd)}</div>
              </div>
            </div>

            <div style="font-size:0.8rem;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px;">
              Break Intervals This Shift
            </div>
            <div id="breakHistoryList" style="font-size:0.84rem;color:var(--text-secondary);">
              ${(!sh || !sh.breakIntervals || !sh.breakIntervals.length)
                ? `<div style="padding:10px;background:var(--bg-subtle);border-radius:var(--radius-xs);">No live breaks recorded in this shift yet. Forgot to punch break? You can also log Break as a task after logout.</div>`
                : sh.breakIntervals.map((b, i) => {
                    const st = formatTimeShort(new Date(b.start).toISOString());
                    const en = b.end ? formatTimeShort(new Date(b.end).toISOString()) : "Ongoing...";
                    const mins = Math.round(((b.end || Date.now()) - b.start) / 60000);
                    return `<div style="display:flex;justify-content:space-between;padding:6px 10px;background:var(--bg-subtle);border-radius:var(--radius-xs);margin-bottom:4px;">
                              <span>Break #${i + 1}: ${escapeHtml(st)} → ${escapeHtml(en)}</span>
                              <strong class="mono">${mins}m</strong>
                            </div>`;
                  }).join("")}
            </div>
          </div>

          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;font-size:0.8rem;color:var(--text-muted);">
            <span>Overnight shifts stay anchored to Login Date (${escapeHtml(displayShiftDate)})</span>
            ${state.mode === "demo" ? `<button class="btn btn-sm" id="sim10hBtn" title="Test 10-Hour Auto-Logout behavior instantly">⚡ Simulate 10h Cap</button>` : ""}
          </div>
        </div>
      </div>

      <!-- BOTTOM: FROSTED / BLURRED POST-LOGOUT TASK & PRODUCTION BUILDER -->
      <div class="lockable-wrap ${isPostLogout ? "" : "is-locked"}" id="postLogoutSection">
        <div class="lock-overlay">
          <div class="lock-badge-card">
            <div style="font-size:1.3rem;margin-bottom:4px;">🔒</div>
            <div style="font-weight:700;font-size:0.98rem;">Task &amp; Production Entry Unlocks After Logout</div>
            <p style="font-size:0.84rem;color:var(--text-secondary);margin:6px 0 0;">
              Focus on your shift without distractions. Once you click <strong>Logout</strong>, this workspace unblurs so you can allocate your worked hours, add optional production counts, or log any forgotten break.
            </p>
          </div>
        </div>

        <div class="lockable-content card" id="taskBuilderCard"></div>
      </div>
    `;

    // Wire Left Card Buttons
    let chosenMode = "WFH";
    const seg = document.getElementById("workModeSeg");
    if (seg) {
      seg.querySelectorAll(".seg-btn").forEach(b => {
        b.onclick = () => {
          seg.querySelectorAll(".seg-btn").forEach(x => x.classList.remove("active"));
          b.classList.add("active");
          chosenMode = b.dataset.mode;
        };
      });
    }

    const btnIn = document.getElementById("btnClockIn");
    if (btnIn) btnIn.onclick = () => handleShiftLogin(chosenMode);

    const btnBrk = document.getElementById("btnBreakToggle");
    if (btnBrk) btnBrk.onclick = () => handleBreakToggle();

    const btnOut = document.getElementById("btnClockOut");
    if (btnOut) btnOut.onclick = () => handleShiftLogout();

    const btnAck = document.getElementById("ackAutoLogoutBtn");
    if (btnAck) btnAck.onclick = () => handleShiftLogout();

    const btnEsc = document.getElementById("urgentClockInEscapeBtn");
    if (btnEsc) {
      btnEsc.onclick = () => {
        state.deferredShift = JSON.parse(JSON.stringify(state.activeShift));
        state.activeShift = null;
        persistActiveShift();
        handleShiftLogin("WFH");
      };
    }

    const btnResDef = document.getElementById("resumeDeferredBtn");
    if (btnResDef) {
      btnResDef.onclick = () => {
        if (state.activeShift && (state.activeShift.phase === "WORKING" || state.activeShift.phase === "ON_BREAK")) {
          showToast("Log out of your current active shift first, or finish right after.");
          return;
        }
        state.activeShift = state.deferredShift;
        state.deferredShift = null;
        persistActiveShift();
        renderActiveView();
      };
    }

    const sim10 = document.getElementById("sim10hBtn");
    if (sim10) {
      sim10.onclick = () => {
        if (!state.activeShift) {
          const fakeLogin = new Date(Date.now() - (getAutoCapMs() + 5 * 60000));
          state.activeShift = {
            shiftId: `${state.user.email}_${todayStr}_${uid("sim")}`,
            shiftDate: todayStr,
            email: state.user.email,
            name: state.user.name,
            process: state.user.process,
            workMode: "WFH",
            targetHours: 9,
            phase: "WORKING",
            loginIso: fakeLogin.toISOString(),
            logoutIso: "",
            autoCapped: false,
            breakIntervals: [],
            liveBreakMin: 0,
            manualBreakMin: 0,
            totalShiftMin: 0
          };
        } else {
          state.activeShift.loginIso = new Date(Date.now() - (getAutoCapMs() + 5 * 60000)).toISOString();
          state.activeShift.phase = "WORKING";
        }
        evaluateRetroactiveAutoCap();
        renderActiveView();
      };
    }

    renderPostLogoutBuilder(document.getElementById("taskBuilderCard"), sh, targetHrs);
  }

  function renderPostLogoutBuilder(host, sh, targetHrs) {
    if (!host) return;
    const dummyShift = sh || {
      shiftId: "preview",
      shiftDate: getTodayDateStr(),
      loginIso: new Date().toISOString(),
      logoutIso: new Date(Date.now() + 9 * 3600000).toISOString(),
      totalShiftMin: 540,
      liveBreakMin: 30
    };

    const draft = state.draftPostLogout && state.draftPostLogout.shiftId === dummyShift.shiftId
      ? state.draftPostLogout
      : { shiftId: dummyShift.shiftId, tasks: [createBlankTaskDraftRow(dummyShift)], lateReason: "", breakReason: "" };

    const timeOpts = buildShiftWindowTimeOptions(dummyShift);
    const s = state.settings || DEF;
    const maxBreakMin = Number(s.maxBreakMinutes || 60);
    const targetShiftMin = Math.round((targetHrs || 9) * 60);

    // Compute accounted minutes + manual break minutes
    let manualBreakMin = 0;
    let loggedWorkMin = 0;
    draft.tasks.forEach(t => {
      const dur = Math.max(0, Number(t.endOffsetMin) - Number(t.startOffsetMin));
      const tMeta = state.tasksMaster.find(m => m.name.toLowerCase() === (t.taskName || "").toLowerCase());
      const isBrk = (tMeta && tMeta.isBreakTask) || (t.taskName || "").toLowerCase().includes("break");
      if (isBrk) manualBreakMin += dur;
      else loggedWorkMin += dur;
    });

    const combinedBreakMin = (Number(dummyShift.liveBreakMin) || 0) + manualBreakMin;
    const netExpectedWorkMin = Math.max(0, (dummyShift.totalShiftMin || 0) - combinedBreakMin);
    const needsExtendedBreakReason = combinedBreakMin > maxBreakMin;
    const needsLateShiftReason = (dummyShift.totalShiftMin || 0) > (targetShiftMin + 15);

    host.innerHTML = `
      <div class="card-header">
        <div>
          <h3 class="card-title">Post-Logout Work Allocation &amp; Production Count</h3>
          <p class="card-subtitle">
            Shift Window: <strong class="mono">${escapeHtml(formatDateTimeShort(dummyShift.loginIso, dummyShift.shiftDate))} → ${escapeHtml(formatDateTimeShort(dummyShift.logoutIso || dummyShift.cappedLogoutIso, dummyShift.shiftDate))}</strong>
            &nbsp;·&nbsp; Accounted Work: <strong class="mono">${formatHMFromMin(loggedWorkMin)} / ${formatHMFromMin(netExpectedWorkMin)}</strong>
            &nbsp;·&nbsp; Combined Break: <strong class="mono">${combinedBreakMin}m</strong>
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btnCopyPrevTasks">↺ Copy My Recent Tasks</button>
          <button type="button" class="btn btn-sm" id="btnAddTaskRow">＋ Add Time Slot</button>
        </div>
      </div>

      <!-- PINNED FREQUENT TASKS QUICK BAR -->
      <div class="chip-row" id="pinnedTaskChips"></div>

      <!-- DYNAMIC TASK ROWS -->
      <div id="draftTaskRowsWrap" style="display:flex;flex-direction:column;gap:10px;"></div>

      <!-- CONDITIONAL REASON BOXES (>60m Break OR >9h Shift) -->
      <div id="conditionalReasonWrap" style="margin-top:14px;display:grid;gap:12px;">
        ${needsExtendedBreakReason ? `
          <div style="padding:12px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border-strong);">
            <label class="field-label">Extended Break Reason (Total Break ${combinedBreakMin}m &gt; ${maxBreakMin}m)</label>
            <textarea class="textarea" id="inpBreakReason" placeholder="Briefly share why break extended past ${maxBreakMin} minutes (e.g., doctor visit, power cut, personal errand)...">${escapeHtml(draft.breakReason || "")}</textarea>
          </div>
        ` : ""}
        ${needsLateShiftReason ? `
          <div style="padding:12px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border-strong);">
            <label class="field-label">Extended Shift / Late Stay Reason (Logged ${formatHMFromMin(dummyShift.totalShiftMin)} &gt; ${targetHrs}h shift)</label>
            <textarea class="textarea" id="inpLateReason" placeholder="Briefly state what happened (e.g., client escalation, month-end volume spike, forgot to log out on time)...">${escapeHtml(draft.lateReason || "")}</textarea>
          </div>
        ` : ""}
      </div>

      <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <span style="font-size:0.8rem;color:var(--text-muted);">All edits auto-save in your browser immediately — refresh safe.</span>
        <button type="button" class="btn btn-primary btn-lg" id="btnSubmitShiftTasks">✓ Submit Shift &amp; Production Log</button>
      </div>
    `;

    // Render Pinned Task Chips
    const chipRow = host.querySelector("#pinnedTaskChips");
    if (state.pinnedTasks.length) {
      const lbl = document.createElement("span");
      lbl.style.cssText = "font-size:0.76rem;color:var(--text-muted);align-self:center;margin-right:4px;font-weight:600;";
      lbl.textContent = "★ Pinned:";
      chipRow.appendChild(lbl);
      state.pinnedTasks.forEach(tName => {
        const c = document.createElement("button");
        c.type = "button";
        c.className = "chip";
        c.textContent = `★ ${tName}`;
        c.title = "Click to add a slot with this pinned task";
        c.onclick = () => {
          const lastEnd = draft.tasks.length ? Number(draft.tasks[draft.tasks.length - 1].endOffsetMin) : 0;
          draft.tasks.push({
            id: uid("draft"),
            taskName: tName,
            startOffsetMin: Math.min(lastEnd, dummyShift.totalShiftMin),
            endOffsetMin: dummyShift.totalShiftMin,
            productionCount: "",
            remarks: ""
          });
          persistDraftAndRerender(dummyShift, targetHrs);
        };
        chipRow.appendChild(c);
      });
    }

    // Render Task Rows with Custom Monochrome Dropdowns
    const rowsWrap = host.querySelector("#draftTaskRowsWrap");
    draft.tasks.forEach((row, rIdx) => {
      const rowEl = document.createElement("div");
      rowEl.style.cssText = "display:grid;grid-template-columns:1.8fr 1fr 1fr 0.8fr 1.2fr auto;gap:8px;align-items:end;padding:10px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-subtle);";

      // 1. Task Name Custom Select (Searchable + Pin Star + Add New Task!)
      const colTask = document.createElement("div");
      colTask.innerHTML = `<label class="field-label">Task / Activity</label>`;
      const taskOptions = state.tasksMaster.map(tm => ({
        value: tm.name,
        label: tm.name,
        pinned: state.pinnedTasks.includes(tm.name)
      }));
      if (row.taskName && !taskOptions.some(o => o.value === row.taskName)) {
        taskOptions.unshift({ value: row.taskName, label: row.taskName, pinned: false });
      }
      colTask.appendChild(createCustomSelect({
        options: taskOptions,
        value: row.taskName,
        searchable: true,
        searchPlaceholder: "Search or pin task...",
        allowPin: true,
        onPinToggle: (val) => togglePinTask(val),
        addLabel: "Add New Shared Task...",
        onAddOption: () => promptAddNewSharedTask(row, dummyShift, targetHrs),
        onChange: (val) => {
          row.taskName = val;
          persistDraftAndRerender(dummyShift, targetHrs);
        }
      }));

      // 2. Start Time within Shift Window
      const colStart = document.createElement("div");
      colStart.innerHTML = `<label class="field-label">From</label>`;
      colStart.appendChild(createCustomSelect({
        options: timeOpts,
        value: String(row.startOffsetMin),
        searchable: true,
        onChange: (val) => {
          row.startOffsetMin = Number(val);
          if (Number(row.endOffsetMin) <= row.startOffsetMin) {
            row.endOffsetMin = Math.min(dummyShift.totalShiftMin, row.startOffsetMin + 15);
          }
          persistDraftAndRerender(dummyShift, targetHrs);
        }
      }));

      // 3. End Time within Shift Window
      const colEnd = document.createElement("div");
      colEnd.innerHTML = `<label class="field-label">To</label>`;
      colEnd.appendChild(createCustomSelect({
        options: timeOpts,
        value: String(row.endOffsetMin),
        searchable: true,
        onChange: (val) => {
          row.endOffsetMin = Number(val);
          persistDraftAndRerender(dummyShift, targetHrs);
        }
      }));

      // 4. Optional Production Count
      const isBreakRow = (row.taskName || "").toLowerCase().includes("break");
      const colCount = document.createElement("div");
      colCount.innerHTML = `<label class="field-label">Prod. Count</label>`;
      const countInp = document.createElement("input");
      countInp.type = "number";
      countInp.min = "0";
      countInp.className = "input mono";
      countInp.placeholder = isBreakRow ? "N/A" : "Optional";
      countInp.disabled = isBreakRow;
      countInp.value = isBreakRow ? "" : (row.productionCount === "" ? "" : row.productionCount);
      countInp.oninput = () => {
        row.productionCount = countInp.value === "" ? "" : Number(countInp.value);
        saveDraftOnly();
      };
      colCount.appendChild(countInp);

      // 5. Remarks
      const colRem = document.createElement("div");
      colRem.innerHTML = `<label class="field-label">Notes (Optional)</label>`;
      const remInp = document.createElement("input");
      remInp.type = "text";
      remInp.className = "input";
      remInp.placeholder = "Batch / details...";
      remInp.value = row.remarks || "";
      remInp.oninput = () => {
        row.remarks = remInp.value;
        saveDraftOnly();
      };
      colRem.appendChild(remInp);

      // 6. Remove Row
      const colDel = document.createElement("div");
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-sm btn-ghost";
      delBtn.textContent = "✕";
      delBtn.title = "Remove slot";
      delBtn.disabled = draft.tasks.length <= 1;
      delBtn.onclick = () => {
        draft.tasks.splice(rIdx, 1);
        persistDraftAndRerender(dummyShift, targetHrs);
      };
      colDel.appendChild(delBtn);

      rowEl.append(colTask, colStart, colEnd, colCount, colRem, colDel);
      rowsWrap.appendChild(rowEl);
    });

    // Reason listeners
    const brkArea = host.querySelector("#inpBreakReason");
    if (brkArea) {
      brkArea.oninput = () => { draft.breakReason = brkArea.value; saveDraftOnly(); };
    }
    const lateArea = host.querySelector("#inpLateReason");
    if (lateArea) {
      lateArea.oninput = () => { draft.lateReason = lateArea.value; saveDraftOnly(); };
    }

    // Add Row & Copy Recent Tasks
    host.querySelector("#btnAddTaskRow").onclick = () => {
      const lastEnd = draft.tasks.length ? Number(draft.tasks[draft.tasks.length - 1].endOffsetMin) : 0;
      draft.tasks.push({
        id: uid("draft"),
        taskName: state.pinnedTasks[0] || "Creative Attribution",
        startOffsetMin: Math.min(lastEnd, dummyShift.totalShiftMin),
        endOffsetMin: dummyShift.totalShiftMin,
        productionCount: "",
        remarks: ""
      });
      persistDraftAndRerender(dummyShift, targetHrs);
    };

    host.querySelector("#btnCopyPrevTasks").onclick = () => {
      const myPrev = state.productivityLogs
        .filter(p => p.email === state.user.email && !p.isBreakTask)
        .map(p => p.taskName);
      const uniqueRecent = [...new Set(myPrev)].slice(-3);
      if (!uniqueRecent.length) {
        showToast("No previous submitted tasks found yet — try pinning frequent tasks!");
        return;
      }
      const chunk = Math.max(15, Math.floor((dummyShift.totalShiftMin || 60) / uniqueRecent.length / 5) * 5);
      draft.tasks = uniqueRecent.map((name, idx) => ({
        id: uid("draft"),
        taskName: name,
        startOffsetMin: idx * chunk,
        endOffsetMin: idx === uniqueRecent.length - 1 ? dummyShift.totalShiftMin : (idx + 1) * chunk,
        productionCount: "",
        remarks: ""
      }));
      persistDraftAndRerender(dummyShift, targetHrs);
      showToast("Pre-filled your recent task template!");
    };

    host.querySelector("#btnSubmitShiftTasks").onclick = () =>
      submitPostLogoutTasks(dummyShift, draft, needsExtendedBreakReason, needsLateShiftReason, combinedBreakMin, manualBreakMin);
  }

  function saveDraftOnly() {
    if (!state.user) return;
    state.draftPostLogout.savedAt = Date.now();
    saveLocal(`draftTasks_${state.user.email}`, state.draftPostLogout);
    markDraftSaved("Draft auto-saved");
  }

  function persistDraftAndRerender(sh, targetHrs) {
    saveDraftOnly();
    renderPostLogoutBuilder(document.getElementById("taskBuilderCard"), sh, targetHrs);
  }

  function togglePinTask(taskName) {
    const idx = state.pinnedTasks.indexOf(taskName);
    if (idx >= 0) state.pinnedTasks.splice(idx, 1);
    else state.pinnedTasks.push(taskName);
    saveLocal(`pins_${state.user.email}`, state.pinnedTasks);
  }

  function promptAddNewSharedTask(targetRow, sh, targetHrs) {
    openDrawer({
      title: "Add New Shared Task Name",
      subtitle: "Once added, this task becomes selectable for everyone without page lag.",
      bodyHtml: `
        <div style="display:grid;gap:14px;">
          <div>
            <label class="field-label">Task Name</label>
            <input type="text" id="newSharedTaskInput" class="input" placeholder="e.g., VX2 Digital Attribution QC" />
          </div>
          <div id="dupTaskNotice" style="font-size:0.83rem;color:var(--text-secondary);"></div>
        </div>
      `,
      footerButtons: [
        { label: "Cancel", onClick: closeDrawer },
        {
          label: "Add Task",
          primary: true,
          onClick: async () => {
            const val = (document.getElementById("newSharedTaskInput").value || "").trim();
            if (!val) return;
            const dup = state.tasksMaster.find(t => t.name.toLowerCase() === val.toLowerCase());
            if (dup) {
              targetRow.taskName = dup.name;
              closeDrawer();
              persistDraftAndRerender(sh, targetHrs);
              showToast(`Selected existing task "${dup.name}"`);
              return;
            }
            const newObj = { name: val, countable: true, isBreakTask: false };
            state.tasksMaster.push(newObj);
            targetRow.taskName = val;
            closeDrawer();
            persistDraftAndRerender(sh, targetHrs);

            if (state.mode === "sso") {
              try {
                await sheetsFetch(`/values/${encodeURIComponent("Tasks_Master!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
                  method: "POST",
                  body: JSON.stringify({ values: [[val, "true", "false", state.user.email]] })
                });
              } catch (e) {
                showDiagnostic(diagnoseApiError(e, "Add New Task to Tasks_Master"));
              }
            } else {
              persistDemoDataset();
            }
            showToast(`Task "${val}" added for all members!`);
          }
        }
      ]
    });

    const inp = document.getElementById("newSharedTaskInput");
    const notice = document.getElementById("dupTaskNotice");
    if (inp && notice) {
      inp.focus();
      inp.oninput = () => {
        const q = inp.value.trim().toLowerCase();
        if (!q) { notice.textContent = ""; return; }
        const sim = state.tasksMaster.filter(t => t.name.toLowerCase().includes(q)).slice(0, 3);
        notice.textContent = sim.length
          ? `Similar existing tasks: ${sim.map(s => s.name).join(", ")}`
          : "New unique task — ready to add.";
      };
    }
  }

  async function submitPostLogoutTasks(sh, draft, needsBreakReason, needsLateReason, combinedBreakMin, manualBreakMin) {
    if (!sh || sh.phase !== "LOGGED_OUT_NEEDS_TASKS") return;

    // Validate time intervals within [0, totalShiftMin] & check overlaps
    const sorted = draft.tasks.slice().sort((a, b) => Number(a.startOffsetMin) - Number(b.startOffsetMin));
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      if (!cur.taskName) {
        showToast("Please select a task name for every slot.");
        return;
      }
      if (Number(cur.endOffsetMin) <= Number(cur.startOffsetMin)) {
        showToast(`End time must be after Start time for "${cur.taskName}".`);
        return;
      }
      if (Number(cur.endOffsetMin) > sh.totalShiftMin + 1) {
        showToast(`Task "${cur.taskName}" exceeds your logout timestamp.`);
        return;
      }
      if (i > 0 && Number(cur.startOffsetMin) < Number(sorted[i - 1].endOffsetMin)) {
        showToast(`Overlapping time slots detected between "${sorted[i - 1].taskName}" and "${cur.taskName}".`);
        return;
      }
    }

    if (needsBreakReason && !(draft.breakReason || "").trim()) {
      showToast(`Total break is ${combinedBreakMin}m (>60m). Please fill in the Extended Break Reason box.`);
      const el = document.getElementById("inpBreakReason");
      if (el) el.focus();
      return;
    }
    if (needsLateReason && !(draft.lateReason || "").trim()) {
      showToast("Shift exceeded target hours. Please fill in the Extended Shift / Late Stay Reason box.");
      const el = document.getElementById("inpLateReason");
      if (el) el.focus();
      return;
    }

    const loginEpoch = new Date(sh.loginIso).getTime();
    const prodRows = sorted.map(row => {
      const isBrk = (row.taskName || "").toLowerCase().includes("break");
      return {
        taskId: uid("task"),
        shiftId: sh.shiftId,
        shiftDate: sh.shiftDate, // Anchored to Login Date even for 7PM -> 4AM shifts!
        email: sh.email,
        name: sh.name,
        process: sh.process,
        taskName: row.taskName,
        startIso: new Date(loginEpoch + Number(row.startOffsetMin) * 60000).toISOString(),
        endIso: new Date(loginEpoch + Number(row.endOffsetMin) * 60000).toISOString(),
        durationMin: Number(row.endOffsetMin) - Number(row.startOffsetMin),
        productionCount: isBrk || row.productionCount === "" ? "" : Number(row.productionCount),
        isBreakTask: isBrk,
        remarks: row.remarks || ""
      };
    });

    sh.manualBreakMin = manualBreakMin;
    sh.breakReason = (draft.breakReason || "").trim();
    sh.lateReason = (draft.lateReason || "").trim();
    sh.tasksSubmitted = true;

    await appendProductivityRows(prodRows);
    await writeAttendanceRecord(sh);

    // Clear finished activeShift so user can start their next shift cleanly
    state.activeShift = null;
    state.draftPostLogout = { shiftId: null, tasks: [], lateReason: "", breakReason: "" };
    saveLocal(`draftTasks_${state.user.email}`, null);
    persistActiveShift();
    renderActiveView();
    showToast(`Shift & production logged under ${sh.shiftDate}!`);
  }

  // ==========================================================================
  // VIEW 2: EXCEL-STYLE MONTHLY ROSTER & LEAVE CALENDAR SYSTEM
  // ==========================================================================
  function getMonthDaysArray(monthKey) {
    const [y, m] = monthKey.split("-").map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const arr = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${y}-${pad2(m)}-${pad2(d)}`;
      const dow = new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short" });
      arr.push({ day: d, dateStr, dow });
    }
    return arr;
  }

  function countUserOptionalHolidaysInYear(email, yearStr) {
    let count = 0;
    Object.values(state.rosterEntries).forEach(e => {
      if (e.email === email && e.date.startsWith(yearStr) && e.statusCode === "Optional Holiday") {
        count++;
      }
    });
    return count;
  }

  function renderRosterView() {
    const container = document.getElementById("view-roster");
    if (!container || !state.user) return;

    const s = state.settings || DEF;
    const ui = state.rosterUI;
    const isAdmin = state.user.role === "admin";
    const isMonthLocked = !!state.lockedMonths[ui.monthKey];
    const days = getMonthDaysArray(ui.monthKey);
    const holMap = getHolidayMap();
    const optUsed = countUserOptionalHolidaysInYear(state.user.email, ui.monthKey.slice(0, 4));
    const maxOpt = Number(s.maxOptionalHolidaysPerYear || 2);

    // Month options (Oct 2026 -> Dec 2027)
    const monthOpts = [
      { value: "2026-10", label: "October 2026" },
      { value: "2026-11", label: "November 2026" },
      { value: "2026-12", label: "December 2026" },
      { value: "2027-01", label: "January 2027" },
      { value: "2027-02", label: "February 2027" },
      { value: "2027-03", label: "March 2027" },
      { value: "2027-04", label: "April 2027" },
      { value: "2027-05", label: "May 2027" },
      { value: "2027-06", label: "June 2027" },
      { value: "2027-07", label: "July 2027" },
      { value: "2027-08", label: "August 2027" },
      { value: "2027-09", label: "September 2027" },
      { value: "2027-10", label: "October 2027" },
      { value: "2027-11", label: "November 2027" },
      { value: "2027-12", label: "December 2027" }
    ];

    container.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header" style="margin-bottom:12px;">
          <div>
            <h3 class="card-title">
              Team Sheet Roster &amp; Shift / Leave Planner
              ${isMonthLocked ? `<span class="status-pill" style="margin-left:8px;">🔒 Month Locked by Admin</span>` : ""}
            </h3>
            <p class="card-subtitle">
              Click or drag across cells to select single or mid-month date ranges without altering earlier dates.
              Optional Holidays used (${ui.monthKey.slice(0, 4)}): <strong>${optUsed} / ${maxOpt}</strong>
            </p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <div class="seg-group" id="rosterSelectModeSeg">
              <button type="button" class="seg-btn ${ui.selectMode === "single" ? "active" : ""}" data-m="single">Single Select</button>
              <button type="button" class="seg-btn ${ui.selectMode === "multi" ? "active" : ""}" data-m="multi">Multi / Drag Select</button>
            </div>
            ${isAdmin ? `
              <button type="button" class="btn btn-sm ${isMonthLocked ? "btn-outline-strong" : ""}" id="btnToggleMonthLock">
                ${isMonthLocked ? "🔓 Unlock Month" : "🔒 Lock Month"}
              </button>
            ` : ""}
            <button type="button" class="btn btn-sm" id="btnExportRosterCsv">↓ Export Sheet CSV</button>
          </div>
        </div>

        <!-- TOP CONTROLS: MONTH + FILTER + SHIFT/WOFF/LEAVE ACTION BAR -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;align-items:end;padding:12px;background:var(--bg-subtle);border-radius:var(--radius-md);border:1px solid var(--border-subtle);">
          <div id="rColMonth"><label class="field-label">Roster Month</label></div>
          <div id="rColProcFilter"><label class="field-label">View Process Filter</label></div>
          <div id="rColMyProc"><label class="field-label">Assign Process</label></div>
          <div id="rColShift"><label class="field-label">Shift Preset</label></div>
          <div>
            <label class="field-label">Custom Shift Start–End</label>
            <div style="display:flex;gap:4px;">
              <input type="time" id="rShiftStartInp" class="input mono" value="${escapeHtml(ui.plannerStart)}" style="padding:7px 6px;" />
              <input type="time" id="rShiftEndInp" class="input mono" value="${escapeHtml(ui.plannerEnd)}" style="padding:7px 6px;" />
            </div>
          </div>
          <div id="rColWoff"><label class="field-label">WOFF Days</label></div>
          <div id="rColStatusAction"><label class="field-label">Mark Shift / Leave / Holiday</label></div>
        </div>

        <!-- APPLY TOOLBAR -->
        <div style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <div style="font-size:0.83rem;color:var(--text-secondary);">
            Selected Cells: <strong class="mono" id="selCellCountLbl">${ui.selectedCells.size}</strong>
            ${ui.selectedCells.size > 0 ? `<button type="button" class="btn btn-sm btn-ghost" id="btnClearSel" style="margin-left:6px;">Clear Selection</button>` : ""}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${(!isMonthLocked || isAdmin) ? `
              <button type="button" class="btn btn-sm" id="btnApplyFullMonth">Apply My Default Shift &amp; WOFF to My Full Month</button>
              <button type="button" class="btn btn-sm btn-primary" id="btnApplySelectedCells">
                ✓ Apply to Selected Dates (${ui.selectedCells.size})
              </button>
            ` : `
              <button type="button" class="btn btn-sm btn-primary" id="btnRequestLockedLeave">
                ✉ Request Leave / Change for Selected Dates (${ui.selectedCells.size})
              </button>
            `}
          </div>
        </div>
      </div>

      <!-- EXCEL-FORMAT STICKY ROSTER MATRIX -->
      <div class="roster-table-wrap" id="rosterMatrixWrap"></div>
    `;

    // Mount Custom Monochrome Dropdowns
    document.getElementById("rColMonth").appendChild(createCustomSelect({
      options: monthOpts,
      value: ui.monthKey,
      onChange: (val) => {
        ui.monthKey = val;
        ui.selectedCells.clear();
        renderRosterView();
      }
    }));

    const procFilterOpts = [{ value: "ALL", label: "All Processes (" + state.users.filter(u => u.status !== "inactive").length + ")" }]
      .concat(s.processes.map(p => ({ value: p, label: p })));
    document.getElementById("rColProcFilter").appendChild(createCustomSelect({
      options: procFilterOpts,
      value: ui.filterProcess,
      searchable: true,
      onChange: (val) => {
        ui.filterProcess = val;
        renderRosterMatrixOnly(days, holMap);
      }
    }));

    document.getElementById("rColMyProc").appendChild(createCustomSelect({
      options: s.processes.map(p => ({ value: p, label: p })),
      value: ui.plannerProcess || state.user.process,
      searchable: true,
      addLabel: "Add New Process...",
      onAddOption: () => promptQuickAddConfigOption("process"),
      onChange: (val) => { ui.plannerProcess = val; }
    }));

    document.getElementById("rColShift").appendChild(createCustomSelect({
      options: s.shifts.map(sh => ({ value: sh.id, label: `${sh.name} (${sh.start}-${sh.end})` })),
      value: ui.plannerShiftId,
      addLabel: "Add Shift Preset...",
      onAddOption: () => promptQuickAddConfigOption("shift"),
      onChange: (val) => {
        ui.plannerShiftId = val;
        const found = s.shifts.find(x => x.id === val);
        if (found) {
          ui.plannerStart = found.start;
          ui.plannerEnd = found.end;
          document.getElementById("rShiftStartInp").value = found.start;
          document.getElementById("rShiftEndInp").value = found.end;
        }
      }
    }));

    document.getElementById("rColWoff").appendChild(createCustomSelect({
      options: s.woffPresets.map(w => ({ value: w.id, label: w.label })),
      value: ui.plannerWoff,
      addLabel: "Add WOFF Option...",
      onAddOption: () => promptQuickAddConfigOption("woff"),
      onChange: (val) => { ui.plannerWoff = val; }
    }));

    const statusOptions = [
      { value: "SHIFT", label: "Working Shift (Selected Preset)" },
      { value: "WK-off", label: "WK-off (Weekly Off)" },
      { value: "Holiday", label: "Mandatory Holiday" }
    ].concat((s.leaveTypes || []).map(lt => ({ value: lt.code, label: lt.label })));

    document.getElementById("rColStatusAction").appendChild(createCustomSelect({
      options: statusOptions,
      value: ui.plannerStatus,
      searchable: true,
      alignRight: true,
      onChange: (val) => { ui.plannerStatus = val; }
    }));

    // Time input listeners
    document.getElementById("rShiftStartInp").onchange = (e) => { ui.plannerStart = e.target.value; };
    document.getElementById("rShiftEndInp").onchange = (e) => { ui.plannerEnd = e.target.value; };

    // Single / Multi select toggle
    document.getElementById("rosterSelectModeSeg").querySelectorAll(".seg-btn").forEach(b => {
      b.onclick = () => {
        ui.selectMode = b.dataset.m;
        renderRosterView();
      };
    });

    const clr = document.getElementById("btnClearSel");
    if (clr) clr.onclick = () => { ui.selectedCells.clear(); renderRosterView(); };

    const lockBtn = document.getElementById("btnToggleMonthLock");
    if (lockBtn && isAdmin) {
      lockBtn.onclick = async () => {
        state.lockedMonths[ui.monthKey] = !state.lockedMonths[ui.monthKey];
        await saveConfigToSheets();
        renderRosterView();
        showToast(state.lockedMonths[ui.monthKey] ? `Locked ${ui.monthKey} roster.` : `Unlocked ${ui.monthKey} roster.`);
      };
    }

    const expBtn = document.getElementById("btnExportRosterCsv");
    if (expBtn) expBtn.onclick = () => exportRosterMonthCsv(ui.monthKey, days);

    const btnFull = document.getElementById("btnApplyFullMonth");
    if (btnFull) btnFull.onclick = () => applyFullMonthScheduleForCurrentUser(days, holMap);

    const btnSel = document.getElementById("btnApplySelectedCells");
    if (btnSel) btnSel.onclick = () => applyStatusToSelectedCells(holMap);

    const btnReq = document.getElementById("btnRequestLockedLeave");
    if (btnReq) btnReq.onclick = () => openLockedMonthLeaveRequestModal();

    renderRosterMatrixOnly(days, holMap);
  }

  function renderRosterMatrixOnly(days, holMap) {
    const wrap = document.getElementById("rosterMatrixWrap");
    if (!wrap) return;
    const ui = state.rosterUI;
    const isAdmin = state.user.role === "admin";

    const activeUsers = state.users
      .filter(u => u.status !== "inactive")
      .filter(u => ui.filterProcess === "ALL" || u.process === ui.filterProcess);

    // Put signed-in user at the top row so they always see their own schedule immediately
    activeUsers.sort((a, b) => {
      if (a.email === state.user.email) return -1;
      if (b.email === state.user.email) return 1;
      return a.process.localeCompare(b.process) || a.name.localeCompare(b.name);
    });

    // Track daily bandwidth totals for footer
    const dayBandwidth = days.map(() => ({ workingHeads: 0, leaveHeads: 0 }));

    const theadCols = days.map(d => {
      const hol = holMap[d.dateStr];
      const holBadge = hol
        ? `<div class="hol-dot" title="${escapeHtml(hol.name)} (${hol.type})">${hol.type === "Mandatory" ? "HOL" : "OPT"}</div>`
        : "";
      return `<th title="${hol ? escapeHtml(hol.name + " - " + hol.type + " Holiday") : d.dateStr}">
                <div>${pad2(d.day)}</div>
                <div style="font-weight:500;font-size:0.68rem;color:var(--text-muted);">${d.dow}</div>
                ${holBadge}
              </th>`;
    }).join("");

    const tbodyRows = activeUsers.map(u => {
      const isMe = u.email === state.user.email;
      const cellsHtml = days.map((d, dIdx) => {
        const eff = getEffectiveRosterCell(u, d.dateStr);
        const w = getStatusHeadcountWeight(eff.statusCode);
        dayBandwidth[dIdx].workingHeads += w;
        if ((eff.statusCode || "").toLowerCase().includes("leave")) {
          dayBandwidth[dIdx].leaveHeads += 1;
        }
        const cellKey = `${u.email}|${d.dateStr}`;
        const isSel = ui.selectedCells.has(cellKey);
        const pillCls = getStatusPillClass(eff.statusCode);
        return `<td class="r-cell ${isSel ? "selected-cell" : ""}"
                    data-cell="${escapeHtml(cellKey)}"
                    data-email="${escapeHtml(u.email)}"
                    data-date="${escapeHtml(d.dateStr)}"
                    title="${escapeHtml(u.name)} · ${d.dateStr} · ${escapeHtml(eff.statusCode)} (${escapeHtml(eff.shiftStart)}-${escapeHtml(eff.shiftEnd)})">
                  <span class="st-pill ${pillCls}">${escapeHtml(eff.statusCode)}</span>
                </td>`;
      }).join("");

      return `<tr>
        <td class="sticky-col-1" title="${escapeHtml(u.email)}">
          ${escapeHtml(u.name)} ${isMe ? `<span style="font-size:0.68rem;color:var(--text-muted);">(You)</span>` : ""}
        </td>
        <td class="sticky-col-2" title="${escapeHtml(u.process)}">${escapeHtml(u.process)}</td>
        <td class="sticky-col-3">${escapeHtml(u.shiftStart)} - ${escapeHtml(u.shiftEnd)}</td>
        ${cellsHtml}
      </tr>`;
    }).join("");

    const tfootCols = dayBandwidth.map((bw, idx) => {
      const d = days[idx];
      return `<td style="text-align:center;cursor:pointer;" data-footdate="${d.dateStr}" title="Click to inspect working vs on-leave members for ${d.dateStr}">
                <div class="mono">${Number.isInteger(bw.workingHeads) ? bw.workingHeads : bw.workingHeads.toFixed(1)}W</div>
                <div style="font-size:0.68rem;color:var(--text-muted);font-weight:500;">${bw.leaveHeads}L</div>
              </td>`;
    }).join("");

    wrap.innerHTML = `
      <table class="roster-table">
        <thead>
          <tr>
            <th class="sticky-col-1">QA Name (${activeUsers.length})</th>
            <th class="sticky-col-2">MR QnT Process</th>
            <th class="sticky-col-3">Shift (IST) Time</th>
            ${theadCols}
          </tr>
        </thead>
        <tbody>${tbodyRows}</tbody>
        <tfoot>
          <tr>
            <td class="sticky-col-1">Daily Active Bandwidth</td>
            <td class="sticky-col-2">${ui.filterProcess === "ALL" ? "All Processes" : escapeHtml(ui.filterProcess)}</td>
            <td class="sticky-col-3">Work / Leave</td>
            ${tfootCols}
          </tr>
        </tfoot>
      </table>
    `;

    // Interactive Cell Selection (Single + Drag Multi-Select!)
    const toggleCell = (cellEl, forceAdd = false) => {
      const email = cellEl.dataset.email;
      if (!isAdmin && email !== state.user.email) {
        showToast("Members can only edit their own schedule row (Admins can edit anyone).");
        return;
      }
      const key = cellEl.dataset.cell;
      if (ui.selectMode === "single" && !forceAdd) {
        ui.selectedCells.clear();
        ui.selectedCells.add(key);
        wrap.querySelectorAll(".r-cell.selected-cell").forEach(el => el.classList.remove("selected-cell"));
        cellEl.classList.add("selected-cell");
      } else {
        if (ui.selectedCells.has(key) && !forceAdd) {
          ui.selectedCells.delete(key);
          cellEl.classList.remove("selected-cell");
        } else {
          ui.selectedCells.add(key);
          cellEl.classList.add("selected-cell");
        }
      }
      updateRosterSelectionCounters();
    };

    wrap.querySelectorAll(".r-cell").forEach(td => {
      td.addEventListener("mousedown", (e) => {
        e.preventDefault();
        ui.isDragging = true;
        toggleCell(td, false);
      });
      td.addEventListener("mouseenter", () => {
        if (ui.isDragging && ui.selectMode === "multi") {
          toggleCell(td, true);
        }
      });
    });
    window.onmouseup = () => { ui.isDragging = false; };

    // Click daily bandwidth footer cell -> slide-over showing Working vs On Leave!
    wrap.querySelectorAll("[data-footdate]").forEach(ftd => {
      ftd.onclick = () => openDayBandwidthBreakdownDrawer(ftd.dataset.footdate, ui.filterProcess);
    });
  }

  function updateRosterSelectionCounters() {
    const n = state.rosterUI.selectedCells.size;
    const lbl = document.getElementById("selCellCountLbl");
    if (lbl) lbl.textContent = String(n);
    const b1 = document.getElementById("btnApplySelectedCells");
    if (b1) b1.textContent = `✓ Apply to Selected Dates (${n})`;
    const b2 = document.getElementById("btnRequestLockedLeave");
    if (b2) b2.textContent = `✉ Request Leave / Change for Selected Dates (${n})`;
  }

  async function applyFullMonthScheduleForCurrentUser(days, holMap) {
    const ui = state.rosterUI;
    const s = state.settings || DEF;
    const shiftObj = s.shifts.find(x => x.id === ui.plannerShiftId) || { name: "General" };
    const woffObj = s.woffPresets.find(w => w.id === ui.plannerWoff) || { days: [6, 0] };

    // Update user's default profile as well
    state.user.process = ui.plannerProcess || state.user.process;
    state.user.shiftName = shiftObj.name;
    state.user.shiftStart = ui.plannerStart;
    state.user.shiftEnd = ui.plannerEnd;
    state.user.woffPreset = ui.plannerWoff;
    const uRef = state.users.find(u => u.email === state.user.email);
    if (uRef) Object.assign(uRef, state.user);

    const batch = days.map(d => {
      const hol = holMap[d.dateStr];
      const [y, m, day] = d.dateStr.split("-").map(Number);
      const dow = new Date(y, m - 1, day).getDay();
      let st = shiftObj.name;
      if (hol && hol.type === "Mandatory") st = "Holiday";
      else if (woffObj.days.includes(dow)) st = "WK-off";
      return {
        entryKey: `${state.user.email}|${d.dateStr}`,
        monthKey: ui.monthKey,
        date: d.dateStr,
        email: state.user.email,
        name: state.user.name,
        process: state.user.process,
        statusCode: st,
        shiftName: shiftObj.name,
        shiftStart: ui.plannerStart,
        shiftEnd: ui.plannerEnd,
        updatedBy: state.user.email
      };
    });

    await upsertRosterBatch(batch);
    renderRosterView();
    showToast(`Applied ${shiftObj.name} (${ui.plannerStart}-${ui.plannerEnd}) & ${ui.plannerWoff} across ${ui.monthKey}!`);
  }

  async function applyStatusToSelectedCells(holMap) {
    const ui = state.rosterUI;
    if (!ui.selectedCells.size) {
      showToast("Click or drag across one or more calendar cells first.");
      return;
    }
    const s = state.settings || DEF;
    const shiftObj = s.shifts.find(x => x.id === ui.plannerShiftId) || { name: "General" };
    const chosenStatus = ui.plannerStatus === "SHIFT" ? shiftObj.name : ui.plannerStatus;

    // Check Optional Holiday 2/year limit warning
    if (chosenStatus === "Optional Holiday") {
      const maxOpt = Number(s.maxOptionalHolidaysPerYear || 2);
      const yearStr = ui.monthKey.slice(0, 4);
      const existingUsed = countUserOptionalHolidaysInYear(state.user.email, yearStr);
      if (existingUsed + ui.selectedCells.size > maxOpt && state.user.role !== "admin") {
        showToast(`Policy reminder: Maximum ${maxOpt} Optional Holidays can be availed per year (currently ${existingUsed} used). Remember to apply in HiBob too!`);
      }
    }

    const batch = [];
    ui.selectedCells.forEach(cellKey => {
      const [email, dateStr] = cellKey.split("|");
      const targetUser = state.users.find(u => u.email === email) || state.user;
      batch.push({
        entryKey: cellKey,
        monthKey: dateStr.slice(0, 7),
        date: dateStr,
        email,
        name: targetUser.name,
        process: ui.plannerProcess || targetUser.process,
        statusCode: chosenStatus,
        shiftName: shiftObj.name,
        shiftStart: ui.plannerStart,
        shiftEnd: ui.plannerEnd,
        updatedBy: state.user.email
      });
    });

    ui.selectedCells.clear();
    await upsertRosterBatch(batch);
    renderRosterView();
    showToast(`Updated ${batch.length} selected date(s) to "${chosenStatus}" without affecting previous dates!`);
  }

  function openLockedMonthLeaveRequestModal() {
    const ui = state.rosterUI;
    if (!ui.selectedCells.size) {
      showToast("Select the date(s) on your row first to request leave or a shift change.");
      return;
    }
    const dates = Array.from(ui.selectedCells).map(k => k.split("|")[1]).sort();
    const s = state.settings || DEF;
    const defaultLeave = ui.plannerStatus !== "SHIFT" ? ui.plannerStatus : "Sick Leave";

    openDrawer({
      title: `Request Leave / Change (Locked Month ${ui.monthKey})`,
      subtitle: `${dates.length} date(s): ${dates.join(", ")}`,
      bodyHtml: `
        <div style="display:grid;gap:14px;">
          <div id="reqLeaveTypeMount"><label class="field-label">Leave / Status Requested</label></div>
          <div>
            <label class="field-label">Reason for Unplanned / Sick Leave or Change</label>
            <textarea id="reqLeaveReason" class="textarea" placeholder="Provide brief context for Admin approval..."></textarea>
          </div>
        </div>
      `,
      footerButtons: [
        { label: "Cancel", onClick: closeDrawer },
        {
          label: "Submit for Admin Approval",
          primary: true,
          onClick: async () => {
            const reason = (document.getElementById("reqLeaveReason").value || "").trim();
            if (!reason) {
              showToast("Please enter a short reason for your request.");
              return;
            }
            const reqObj = {
              reqId: uid("req"),
              monthKey: ui.monthKey,
              dates,
              email: state.user.email,
              name: state.user.name,
              process: state.user.process,
              leaveType: chosenLeave,
              reason,
              status: "PENDING",
              reviewedBy: "",
              createdAt: new Date().toISOString()
            };
            state.leaveRequests.push(reqObj);
            ui.selectedCells.clear();
            closeDrawer();
            renderChromeMeta();
            renderRosterView();

            if (state.mode === "sso") {
              try {
                await sheetsFetch(`/values/${encodeURIComponent("Leave_Requests!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
                  method: "POST",
                  body: JSON.stringify({
                    values: [[
                      reqObj.reqId, reqObj.monthKey, JSON.stringify(reqObj.dates),
                      reqObj.email, reqObj.name, reqObj.process, reqObj.leaveType,
                      reqObj.reason, reqObj.status, "", reqObj.createdAt
                    ]]
                  })
                });
              } catch (e) {
                showDiagnostic(diagnoseApiError(e, "Submit Locked-Month Leave Request"));
              }
            } else {
              persistDemoDataset();
            }
            showToast("Request submitted! Admin will review & approve in the Roster queue.");
          }
        }
      ]
    });

    let chosenLeave = defaultLeave;
    const opts = (s.leaveTypes || []).map(l => ({ value: l.code, label: l.label }));
    document.getElementById("reqLeaveTypeMount").appendChild(createCustomSelect({
      options: opts,
      value: chosenLeave,
      onChange: (v) => { chosenLeave = v; }
    }));
  }

  function promptQuickAddConfigOption(kind) {
    const s = state.settings || DEF;
    if (kind === "process") {
      openDrawer({
        title: "Add New Process Option",
        subtitle: "Immediately selectable across Roster, Tracker & Admin Filters.",
        bodyHtml: `<div><label class="field-label">Process Name</label><input id="qaProcName" class="input" placeholder="e.g., VX3 CTV Attribution" /></div>`,
        footerButtons: [
          { label: "Cancel", onClick: closeDrawer },
          {
            label: "Add Process",
            primary: true,
            onClick: async () => {
              const v = (document.getElementById("qaProcName").value || "").trim();
              if (!v) return;
              if (!s.processes.some(p => p.toLowerCase() === v.toLowerCase())) {
                s.processes.push(v);
                state.rosterUI.plannerProcess = v;
                await saveConfigToSheets();
              }
              closeDrawer();
              renderActiveView();
              showToast(`Process "${v}" added!`);
            }
          }
        ]
      });
    } else if (kind === "shift") {
      openDrawer({
        title: "Add New Shift Preset",
        subtitle: "Supports both daytime and overnight cross-midnight timings.",
        bodyHtml: `
          <div style="display:grid;gap:12px;">
            <div><label class="field-label">Shift Label</label><input id="qaShiftLbl" class="input" placeholder="e.g., Mid-Evening" /></div>
            <div class="grid-2">
              <div><label class="field-label">Start (IST)</label><input type="time" id="qaShiftSt" class="input mono" value="14:00" /></div>
              <div><label class="field-label">End (IST)</label><input type="time" id="qaShiftEn" class="input mono" value="23:00" /></div>
            </div>
          </div>
        `,
        footerButtons: [
          { label: "Cancel", onClick: closeDrawer },
          {
            label: "Save Shift Preset",
            primary: true,
            onClick: async () => {
              const name = (document.getElementById("qaShiftLbl").value || "").trim();
              const start = document.getElementById("qaShiftSt").value || "14:00";
              const end = document.getElementById("qaShiftEn").value || "23:00";
              if (!name) return;
              const id = uid("shpreset");
              s.shifts.push({ id, name, start, end });
              state.rosterUI.plannerShiftId = id;
              state.rosterUI.plannerStart = start;
              state.rosterUI.plannerEnd = end;
              await saveConfigToSheets();
              closeDrawer();
              renderActiveView();
              showToast(`Shift "${name} (${start}-${end})" added!`);
            }
          }
        ]
      });
    } else if (kind === "woff") {
      openDrawer({
        title: "Add Custom Weekly Off (WOFF) Option",
        subtitle: "Pick the days of the week for this WOFF preset.",
        bodyHtml: `
          <div style="display:grid;gap:12px;">
            <div><label class="field-label">Preset Name</label><input id="qaWoffLbl" class="input" placeholder="e.g., Tue & Wed" /></div>
            <div>
              <label class="field-label">Select Weekly Off Days</label>
              <div style="display:flex;gap:6px;flex-wrap:wrap;" id="qaWoffDays">
                ${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((d, i) =>
                  `<label class="chip"><input type="checkbox" value="${i}" style="margin-right:4px;"/> ${d}</label>`
                ).join("")}
              </div>
            </div>
          </div>
        `,
        footerButtons: [
          { label: "Cancel", onClick: closeDrawer },
          {
            label: "Add WOFF Preset",
            primary: true,
            onClick: async () => {
              const label = (document.getElementById("qaWoffLbl").value || "").trim();
              const checked = Array.from(document.querySelectorAll("#qaWoffDays input:checked")).map(c => Number(c.value));
              if (!label || !checked.length) {
                showToast("Enter a label and pick at least 1 off day.");
                return;
              }
              const id = label.replace(/\s+/g, "-");
              s.woffPresets.push({ id, label, days: checked });
              state.rosterUI.plannerWoff = id;
              await saveConfigToSheets();
              closeDrawer();
              renderActiveView();
              showToast(`WOFF option "${label}" added!`);
            }
          }
        ]
      });
    }
  }

  // ==========================================================================
  // VIEW 3: MY PERSONAL LOGS & OPTIONAL HOLIDAY TRACKER
  // ==========================================================================
  function renderMyStatsView() {
    const container = document.getElementById("view-mystats");
    if (!container || !state.user) return;

    const myShifts = state.attendanceLogs
      .filter(a => a.email === state.user.email)
      .slice()
      .sort((a, b) => (b.loginIso || "").localeCompare(a.loginIso || ""));
    const myTasks = state.productivityLogs.filter(p => p.email === state.user.email);
    const totalProd = myTasks.reduce((acc, t) => acc + (Number(t.productionCount) || 0), 0);
    const totalHours = (myShifts.reduce((acc, a) => acc + (Number(a.totalShiftMin) || 0), 0) / 60).toFixed(1);
    const optUsed2027 = countUserOptionalHolidaysInYear(state.user.email, "2027");
    const maxOpt = Number((state.settings && state.settings.maxOptionalHolidaysPerYear) || 2);
    const myReqs = state.leaveRequests.filter(r => r.email === state.user.email);

    container.innerHTML = `
      <div class="grid-4" style="margin-bottom:18px;">
        <div class="stat-tile">
          <div class="stat-label">Logged Shifts</div>
          <div class="stat-value mono">${myShifts.length}</div>
          <div class="stat-meta">Anchored to Login Shift Date</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Cumulative Hours</div>
          <div class="stat-value mono">${totalHours}h</div>
          <div class="stat-meta">Verified shift logs</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Total Production Count</div>
          <div class="stat-value mono">${totalProd}</div>
          <div class="stat-meta">${myTasks.length} task entries</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">2027 Optional Holidays</div>
          <div class="stat-value mono">${optUsed2027} / ${maxOpt}</div>
          <div class="stat-meta">Apply in HiBob portal as well</div>
        </div>
      </div>

      ${myReqs.length ? `
        <div class="card" style="margin-bottom:18px;">
          <h3 class="card-title" style="margin-bottom:10px;">My Locked-Month Leave Requests</h3>
          <table class="data-table">
            <thead><tr><th>Dates</th><th>Type</th><th>Reason</th><th>Status</th></tr></thead>
            <tbody>
              ${myReqs.map(r => `
                <tr>
                  <td class="mono">${escapeHtml((r.dates || []).join(", "))}</td>
                  <td>${escapeHtml(r.leaveType)}</td>
                  <td>${escapeHtml(r.reason)}</td>
                  <td><span class="status-pill">${escapeHtml(r.status)}</span></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      ` : ""}

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">My Shift &amp; Production History (Read-Only)</h3>
            <p class="card-subtitle">Past records are locked for members to keep audit logs clean. Need a correction? Ask an Admin.</p>
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Shift Date</th>
                <th>Mode</th>
                <th>Login → Logout</th>
                <th>Duration</th>
                <th>Break</th>
                <th>Tasks &amp; Production</th>
              </tr>
            </thead>
            <tbody>
              ${!myShifts.length ? `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:20px;">No shifts logged yet.</td></tr>` :
                myShifts.map(sh => {
                  const sTasks = myTasks.filter(t => t.shiftId === sh.shiftId);
                  const tSummary = sTasks.length
                    ? sTasks.map(t => `${escapeHtml(t.taskName)}${t.productionCount !== "" ? ` (<strong>${t.productionCount}</strong>)` : ""}`).join(", ")
                    : "—";
                  return `<tr>
                    <td class="mono"><strong>${escapeHtml(sh.shiftDate)}</strong></td>
                    <td>${escapeHtml(sh.workMode || "WFH")}</td>
                    <td class="mono">${escapeHtml(formatDateTimeShort(sh.loginIso, sh.shiftDate))} → ${escapeHtml(formatDateTimeShort(sh.logoutIso, sh.shiftDate))}</td>
                    <td class="mono">${formatHMFromMin(sh.totalShiftMin)}</td>
                    <td class="mono">${(Number(sh.liveBreakMin) || 0) + (Number(sh.manualBreakMin) || 0)}m</td>
                    <td>${tSummary}</td>
                  </tr>`;
                }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // VIEW 4: ADMIN BANDWIDTH, PRODUCTIVITY, PAST-DATE INSPECTOR & PAYROLL
  // ==========================================================================
  function renderAdminView() {
    const container = document.getElementById("view-admin");
    if (!container || !state.user || state.user.role !== "admin") return;

    const ui = state.adminUI;
    const s = state.settings || DEF;
    const activeMembers = state.users.filter(u => u.status !== "inactive");
    const filteredMembers = activeMembers.filter(u => {
      const eff = getEffectiveRosterCell(u, ui.date);
      const procOk = ui.process === "ALL" || eff.process === ui.process;
      const shiftOk = ui.shift === "ALL" || eff.shiftName === ui.shift;
      return procOk && shiftOk;
    });

    // Cross-reference Roster + Live Attendance + Production for selected ui.date
    let scheduledHeads = 0;
    let workingNowCount = 0;
    let onBreakNowCount = 0;
    let completedShiftCount = 0;
    let onLeaveCount = 0;
    let woffHolidayCount = 0;

    const processSummary = {};
    const memberRows = filteredMembers.map(u => {
      const eff = getEffectiveRosterCell(u, ui.date);
      const w = getStatusHeadcountWeight(eff.statusCode);
      scheduledHeads += w;

      const att = state.attendanceLogs.find(a => a.email === u.email && a.shiftDate === ui.date);
      const tasks = state.productivityLogs.filter(p => p.email === u.email && p.shiftDate === ui.date);
      const prodTotal = tasks.reduce((sum, t) => sum + (Number(t.productionCount) || 0), 0);

      let liveState = "Upcoming / Not Logged In";
      const stLower = (eff.statusCode || "").toLowerCase();
      if (stLower.includes("leave")) {
        liveState = `On Leave (${eff.statusCode})`;
        onLeaveCount++;
      } else if (w === 0) {
        liveState = eff.statusCode;
        woffHolidayCount++;
      }

      if (att) {
        const hasOpenBreak = (att.breakIntervals || []).some(b => !b.end) && !att.logoutIso;
        if (!att.logoutIso && hasOpenBreak) {
          liveState = "On Break (Live)";
          onBreakNowCount++;
        } else if (!att.logoutIso) {
          liveState = `Working Live (${att.workMode})`;
          workingNowCount++;
        } else {
          liveState = `Shift Completed (${att.workMode})`;
          completedShiftCount++;
        }
      }

      const procKey = eff.process || u.process;
      if (!processSummary[procKey]) {
        processSummary[procKey] = {
          process: procKey,
          totalMembers: 0,
          scheduledHeads: 0,
          loggedHeads: 0,
          leaveHeads: 0,
          woffHeads: 0,
          scheduledHours: 0,
          loggedHours: 0,
          prodCount: 0
        };
      }
      const ps = processSummary[procKey];
      ps.totalMembers++;
      ps.scheduledHeads += w;
      ps.scheduledHours += w * Number(s.standardShiftHours || 9);
      if (att) {
        ps.loggedHeads++;
        const mins = att.totalShiftMin || Math.round((Date.now() - new Date(att.loginIso).getTime()) / 60000);
        ps.loggedHours += mins / 60;
      }
      if (stLower.includes("leave")) ps.leaveHeads++;
      else if (w === 0) ps.woffHeads++;
      ps.prodCount += prodTotal;

      return { user: u, eff, att, tasks, prodTotal, liveState, weight: w };
    });

    const totalProdDay = memberRows.reduce((sum, r) => sum + r.prodTotal, 0);
    const pendingReqs = state.leaveRequests.filter(r => r.status === "PENDING");

    container.innerHTML = `
      <!-- PENDING LOCKED-MONTH LEAVE APPROVALS -->
      ${pendingReqs.length ? `
        <div class="diag-banner" style="margin-bottom:18px;">
          <div class="diag-title"><span>Pending Locked-Month Roster / Leave Approvals (${pendingReqs.length})</span></div>
          <div style="overflow-x:auto;margin-top:10px;">
            <table class="data-table">
              <thead><tr><th>Member</th><th>Process</th><th>Dates</th><th>Requested</th><th>Reason</th><th>Action</th></tr></thead>
              <tbody>
                ${pendingReqs.map(req => `
                  <tr>
                    <td><strong>${escapeHtml(req.name)}</strong></td>
                    <td>${escapeHtml(req.process)}</td>
                    <td class="mono">${escapeHtml((req.dates || []).join(", "))}</td>
                    <td><span class="st-pill ${getStatusPillClass(req.leaveType)}" style="width:auto;">${escapeHtml(req.leaveType)}</span></td>
                    <td>${escapeHtml(req.reason)}</td>
                    <td style="display:flex;gap:6px;">
                      <button class="btn btn-sm btn-primary" data-approve="${escapeHtml(req.reqId)}">Approve</button>
                      <button class="btn btn-sm" data-reject="${escapeHtml(req.reqId)}">Reject</button>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      ` : ""}

      <!-- ADMIN FILTER & MODE BAR -->
      <div class="card" style="margin-bottom:18px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
          <div class="seg-group" id="adminSubViewSeg">
            <button type="button" class="seg-btn ${ui.subView === "overview" ? "active" : ""}" data-sv="overview">Daily Bandwidth &amp; Member Productivity</button>
            <button type="button" class="seg-btn ${ui.subView === "payroll" ? "active" : ""}" data-sv="payroll">15th–14th NSA / OT / Holiday Payroll Report</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnAdminAddAnyLog">＋ Add / Edit Any Member Date</button>
            <button type="button" class="btn btn-sm" id="btnExportDayProdCsv">↓ Export Day Report CSV</button>
          </div>
        </div>

        ${ui.subView === "overview" ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;align-items:end;">
            <div>
              <label class="field-label">Inspect Any Date (Past / Today / Future)</label>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="admPrevDay">◀</button>
                <input type="date" id="admDatePicker" class="input mono" value="${escapeHtml(ui.date)}" />
                <button type="button" class="btn btn-sm" id="admNextDay">▶</button>
              </div>
            </div>
            <div id="admProcFilterMount"><label class="field-label">Filter Process</label></div>
            <div id="admShiftFilterMount"><label class="field-label">Filter Shift</label></div>
          </div>
        ` : `
          <div style="display:flex;align-items:end;justify-content:space-between;flex-wrap:wrap;gap:12px;">
            <div>
              <label class="field-label">Payroll Cycle Start Date (15th → 14th Next Month)</label>
              <input type="date" id="admPayrollStartInp" class="input mono" value="${escapeHtml(ui.payrollCycleStart)}" style="width:210px;" />
            </div>
            <button type="button" class="btn btn-primary" id="btnExportPayrollCsv">↓ Export 15th–14th NSA / OT / HW CSV</button>
          </div>
        `}
      </div>

      ${ui.subView === "payroll" ? renderPayrollCycleHtml() : `
        <!-- KPI SUMMARY TILES -->
        <div class="grid-4" style="margin-bottom:18px;">
          <div class="stat-tile">
            <div class="stat-label">Scheduled Bandwidth (${escapeHtml(ui.date)})</div>
            <div class="stat-value mono">${Number.isInteger(scheduledHeads) ? scheduledHeads : scheduledHeads.toFixed(1)} <span style="font-size:0.95rem;font-weight:500;color:var(--text-secondary);">/ ${filteredMembers.length} heads</span></div>
            <div class="stat-meta">${(scheduledHeads * Number(s.standardShiftHours || 9)).toFixed(1)}h expected capacity</div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Live Attendance Status</div>
            <div class="stat-value mono">${workingNowCount + onBreakNowCount + completedShiftCount}</div>
            <div class="stat-meta">${workingNowCount} working · ${onBreakNowCount} on break · ${completedShiftCount} done</div>
          </div>
          <div class="stat-tile" style="cursor:pointer;" id="tileLeaveBreakdown">
            <div class="stat-label">On Leave / Off Today</div>
            <div class="stat-value mono">${onLeaveCount} <span style="font-size:0.95rem;font-weight:500;color:var(--text-secondary);">leave · ${woffHolidayCount} off</span></div>
            <div class="stat-meta">Click to view who is on leave vs working →</div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Logged Production Output</div>
            <div class="stat-value mono">${totalProdDay}</div>
            <div class="stat-meta">Across countable tasks on ${escapeHtml(ui.date)}</div>
          </div>
        </div>

        <!-- PROCESS-WISE BANDWIDTH MATRIX (CLICK ANY PROCESS TO INSPECT WORKING VS LEAVE) -->
        <div class="card" style="margin-bottom:18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Process-Wise Bandwidth &amp; Output (${escapeHtml(ui.date)})</h3>
              <p class="card-subtitle">Click any process row to see who is working vs who is on leave/WOFF.</p>
            </div>
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>MR QnT Process</th>
                  <th>Scheduled Heads</th>
                  <th>Clocked In</th>
                  <th>On Leave</th>
                  <th>WOFF / Holiday</th>
                  <th>Scheduled vs Logged Hrs</th>
                  <th>Production Count</th>
                </tr>
              </thead>
              <tbody>
                ${Object.values(processSummary).map(ps => `
                  <tr style="cursor:pointer;" data-procrow="${escapeHtml(ps.process)}">
                    <td><strong>${escapeHtml(ps.process)}</strong></td>
                    <td class="mono">${Number.isInteger(ps.scheduledHeads) ? ps.scheduledHeads : ps.scheduledHeads.toFixed(1)} / ${ps.totalMembers}</td>
                    <td class="mono">${ps.loggedHeads}</td>
                    <td class="mono">${ps.leaveHeads}</td>
                    <td class="mono">${ps.woffHeads}</td>
                    <td class="mono">${ps.scheduledHours.toFixed(1)}h / ${ps.loggedHours.toFixed(1)}h</td>
                    <td class="mono"><strong>${ps.prodCount}</strong></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <!-- MEMBER-WISE DRILLDOWN TABLE (CLICK ANY MEMBER TO VIEW/EDIT LOGIN, LOGOUT & TASKS) -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Member Attendance &amp; Production Metrics — ${escapeHtml(ui.date)}</h3>
              <p class="card-subtitle">Click any member row to inspect full break history, task breakdown, or edit their record as Admin.</p>
            </div>
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Process</th>
                  <th>Rostered Shift</th>
                  <th>Status</th>
                  <th>Login → Logout</th>
                  <th>Worked / Break</th>
                  <th>Prod. Count</th>
                  <th>Admin</th>
                </tr>
              </thead>
              <tbody>
                ${memberRows.map(r => {
                  const brkTot = r.att ? (Number(r.att.liveBreakMin) || 0) + (Number(r.att.manualBreakMin) || 0) : 0;
                  const wrkMin = r.att
                    ? (r.att.totalShiftMin || Math.round((Date.now() - new Date(r.att.loginIso).getTime()) / 60000))
                    : 0;
                  return `<tr style="cursor:pointer;" data-memberemail="${escapeHtml(r.user.email)}">
                    <td><strong>${escapeHtml(r.user.name)}</strong></td>
                    <td>${escapeHtml(r.eff.process)}</td>
                    <td class="mono">${escapeHtml(r.eff.shiftStart)}-${escapeHtml(r.eff.shiftEnd)} <span class="st-pill ${getStatusPillClass(r.eff.statusCode)}" style="width:auto;margin-left:4px;">${escapeHtml(r.eff.statusCode)}</span></td>
                    <td>${escapeHtml(r.liveState)}</td>
                    <td class="mono">${r.att ? `${escapeHtml(formatDateTimeShort(r.att.loginIso, ui.date))} → ${escapeHtml(formatDateTimeShort(r.att.logoutIso, ui.date))}` : "—"}</td>
                    <td class="mono">${r.att ? `${formatHMFromMin(wrkMin)} / ${brkTot}m` : "—"}</td>
                    <td class="mono"><strong>${r.prodTotal || (r.tasks.length ? "0" : "—")}</strong></td>
                    <td><button type="button" class="btn btn-sm">Inspect / Edit</button></td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `}
    `;

    // Wire Admin Approval Buttons
    container.querySelectorAll("[data-approve]").forEach(b => {
      b.onclick = () => reviewLeaveRequest(b.dataset.approve, "APPROVED");
    });
    container.querySelectorAll("[data-reject]").forEach(b => {
      b.onclick = () => reviewLeaveRequest(b.dataset.reject, "REJECTED");
    });

    // Subview toggle
    container.querySelectorAll("#adminSubViewSeg .seg-btn").forEach(b => {
      b.onclick = () => { ui.subView = b.dataset.sv; renderAdminView(); };
    });

    const addAnyBtn = document.getElementById("btnAdminAddAnyLog");
    if (addAnyBtn) addAnyBtn.onclick = () => openMemberDayInspectorDrawer(state.users[0].email, ui.date);

    const expDayBtn = document.getElementById("btnExportDayProdCsv");
    if (expDayBtn) expDayBtn.onclick = () => exportAdminDayCsv(ui.date, memberRows);

    if (ui.subView === "overview") {
      const dp = document.getElementById("admDatePicker");
      dp.onchange = () => { ui.date = dp.value || getTodayDateStr(); renderAdminView(); };
      document.getElementById("admPrevDay").onclick = () => { ui.date = addDaysStr(ui.date, -1); renderAdminView(); };
      document.getElementById("admNextDay").onclick = () => { ui.date = addDaysStr(ui.date, 1); renderAdminView(); };

      document.getElementById("admProcFilterMount").appendChild(createCustomSelect({
        options: [{ value: "ALL", label: "All Processes" }].concat(s.processes.map(p => ({ value: p, label: p }))),
        value: ui.process,
        searchable: true,
        onChange: (v) => { ui.process = v; renderAdminView(); }
      }));

      const uniqueShiftNames = [...new Set(s.shifts.map(x => x.name))];
      document.getElementById("admShiftFilterMount").appendChild(createCustomSelect({
        options: [{ value: "ALL", label: "All Shifts" }].concat(uniqueShiftNames.map(n => ({ value: n, label: n }))),
        value: ui.shift,
        onChange: (v) => { ui.shift = v; renderAdminView(); }
      }));

      const tileLv = document.getElementById("tileLeaveBreakdown");
      if (tileLv) tileLv.onclick = () => openDayBandwidthBreakdownDrawer(ui.date, ui.process);

      container.querySelectorAll("[data-procrow]").forEach(tr => {
        tr.onclick = () => openDayBandwidthBreakdownDrawer(ui.date, tr.dataset.procrow);
      });

      container.querySelectorAll("[data-memberemail]").forEach(tr => {
        tr.onclick = () => openMemberDayInspectorDrawer(tr.dataset.memberemail, ui.date);
      });
    } else {
      const psInp = document.getElementById("admPayrollStartInp");
      if (psInp) psInp.onchange = () => { ui.payrollCycleStart = psInp.value; renderAdminView(); };
      const expPay = document.getElementById("btnExportPayrollCsv");
      if (expPay) expPay.onclick = () => exportPayrollCycleCsv();
    }
  }

  function computePayrollCycleRows() {
    const startStr = state.adminUI.payrollCycleStart || getDefaultPayrollStart();
    const [y, m] = startStr.split("-").map(Number);
    const endDt = new Date(y, m, 14); // 14th of next month
    const endStr = getTodayDateStr(endDt);
    const holMap = getHolidayMap();
    const stdMin = Number((state.settings && state.settings.standardShiftHours) || 9) * 60;

    const rows = state.users.filter(u => u.status !== "inactive").map(u => {
      let nightShiftDays = 0;
      let holidayWorkDays = 0;
      let otHours = 0;
      let workedDays = 0;

      let cur = startStr;
      let guard = 0;
      while (cur <= endStr && guard < 35) {
        const eff = getEffectiveRosterCell(u, cur);
        const att = state.attendanceLogs.find(a => a.email === u.email && a.shiftDate === cur);
        const isNight = (eff.shiftName || "").toLowerCase().includes("night") ||
          (eff.shiftStart && Number(eff.shiftStart.split(":")[0]) >= 19);
        const isHol = !!(holMap[cur] && holMap[cur].type === "Mandatory") || eff.statusCode === "Holiday working";

        if (att && att.logoutIso) {
          workedDays++;
          if (isNight) nightShiftDays++;
          if (isHol) holidayWorkDays++;
          if ((att.totalShiftMin || 0) > stdMin + 30) {
            otHours += ((att.totalShiftMin - stdMin) / 60);
          }
        }
        cur = addDaysStr(cur, 1);
        guard++;
      }
      return { user: u, startStr, endStr, workedDays, nightShiftDays, holidayWorkDays, otHours: Number(otHours.toFixed(1)) };
    });
    return { startStr, endStr, rows };
  }

  function renderPayrollCycleHtml() {
    const { startStr, endStr, rows } = computePayrollCycleRows();
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">15th–14th NSA / OT / Holiday Working Summary (${escapeHtml(startStr)} → ${escapeHtml(endStr)})</h3>
            <p class="card-subtitle">Auto-compiled from verified Login/Logout shifts + Roster Night Shift &amp; Holiday flags (replaces manual NSAOTHW side-sheets).</p>
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Employee Name</th>
                <th>MR QnT Process</th>
                <th>Default Timings</th>
                <th>Worked Shifts</th>
                <th>Night Shift Days (NSA)</th>
                <th>Holiday Working (HW)</th>
                <th>Overtime Hours (OT)</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => `
                <tr>
                  <td><strong>${escapeHtml(r.user.name)}</strong></td>
                  <td>${escapeHtml(r.user.process)}</td>
                  <td class="mono">${escapeHtml(r.user.shiftStart)} - ${escapeHtml(r.user.shiftEnd)}</td>
                  <td class="mono">${r.workedDays}</td>
                  <td class="mono"><strong>${r.nightShiftDays}</strong></td>
                  <td class="mono"><strong>${r.holidayWorkDays}</strong></td>
                  <td class="mono"><strong>${r.otHours}h</strong></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function reviewLeaveRequest(reqId, decision) {
    const req = state.leaveRequests.find(r => r.reqId === reqId);
    if (!req) return;
    req.status = decision;
    req.reviewedBy = state.user.email;

    if (decision === "APPROVED") {
      const u = state.users.find(x => x.email === req.email) || {
        email: req.email, name: req.name, process: req.process,
        shiftName: "General", shiftStart: "11:00", shiftEnd: "20:00"
      };
      const batch = (req.dates || []).map(d => ({
        entryKey: `${req.email}|${d}`,
        monthKey: d.slice(0, 7),
        date: d,
        email: req.email,
        name: u.name,
        process: u.process,
        statusCode: req.leaveType,
        shiftName: u.shiftName,
        shiftStart: u.shiftStart,
        shiftEnd: u.shiftEnd,
        updatedBy: state.user.email
      }));
      await upsertRosterBatch(batch);
    }

    const reqRows = state.leaveRequests.map(r => [
      r.reqId, r.monthKey, JSON.stringify(r.dates || []), r.email, r.name,
      r.process, r.leaveType, r.reason, r.status, r.reviewedBy, r.createdAt
    ]);
    await saveFullTab("Leave_Requests", SHEET_SCHEMA.Leave_Requests, reqRows, "Review Leave Request");
    renderChromeMeta();
    renderAdminView();
    showToast(`Request ${decision.toLowerCase()}!`);
  }

  // Slide-over 1: Who is Working vs On Leave Breakdown for Any Date & Process
  function openDayBandwidthBreakdownDrawer(dateStr, filterProc) {
    const members = state.users
      .filter(u => u.status !== "inactive")
      .filter(u => !filterProc || filterProc === "ALL" || getEffectiveRosterCell(u, dateStr).process === filterProc);

    const working = [];
    const leaves = [];
    const woffs = [];

    members.forEach(u => {
      const eff = getEffectiveRosterCell(u, dateStr);
      const att = state.attendanceLogs.find(a => a.email === u.email && a.shiftDate === dateStr);
      const w = getStatusHeadcountWeight(eff.statusCode);
      if ((eff.statusCode || "").toLowerCase().includes("leave")) leaves.push({ u, eff, att });
      else if (w === 0) woffs.push({ u, eff, att });
      else working.push({ u, eff, att });
    });

    openDrawer({
      title: `Bandwidth Breakdown — ${dateStr}`,
      subtitle: `${filterProc && filterProc !== "ALL" ? filterProc : "All Processes"} · ${working.length} Scheduled Working · ${leaves.length} On Leave · ${woffs.length} WOFF/Holiday`,
      bodyHtml: `
        <div style="display:grid;gap:16px;">
          <div>
            <div class="field-label">On Leave (${leaves.length})</div>
            ${!leaves.length ? `<div style="font-size:0.84rem;color:var(--text-muted);">Nobody on leave for this selection.</div>` :
              leaves.map(x => `
                <div style="display:flex;justify-content:space-between;padding:7px 10px;background:var(--bg-subtle);border-radius:var(--radius-xs);margin-bottom:4px;font-size:0.85rem;">
                  <span><strong>${escapeHtml(x.u.name)}</strong> · ${escapeHtml(x.eff.process)}</span>
                  <span class="st-pill ${getStatusPillClass(x.eff.statusCode)}" style="width:auto;">${escapeHtml(x.eff.statusCode)}</span>
                </div>
              `).join("")}
          </div>

          <div>
            <div class="field-label">Scheduled Working (${working.length})</div>
            ${working.map(x => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;border:1px solid var(--border-subtle);border-radius:var(--radius-xs);margin-bottom:4px;font-size:0.85rem;">
                <div>
                  <strong>${escapeHtml(x.u.name)}</strong>
                  <div style="font-size:0.75rem;color:var(--text-secondary);">${escapeHtml(x.eff.process)} · ${escapeHtml(x.eff.shiftStart)}-${escapeHtml(x.eff.shiftEnd)}</div>
                </div>
                <span class="mono" style="font-size:0.78rem;">
                  ${x.att ? (x.att.logoutIso ? "✓ Completed" : "● Clocked In") : "Not clocked in"}
                </span>
              </div>
            `).join("")}
          </div>
        </div>
      `,
      footerButtons: [{ label: "Close", primary: true, onClick: closeDrawer }]
    });
  }

  // Slide-over 2: Admin Member Day Inspector & Full Override Editor (Any Member, Any Date!)
  function openMemberDayInspectorDrawer(memberEmail, dateStr) {
    let selectedEmail = memberEmail;
    let selectedDate = dateStr;

    function renderInspectorContent() {
      const targetUser = state.users.find(u => u.email === selectedEmail) || state.users[0];
      const eff = getEffectiveRosterCell(targetUser, selectedDate);
      const att = state.attendanceLogs.find(a => a.email === targetUser.email && a.shiftDate === selectedDate);
      const tasks = state.productivityLogs.filter(p => p.email === targetUser.email && p.shiftDate === selectedDate);

      const loginTimeVal = att && att.loginIso ? toLocalDatetimeInputValue(att.loginIso) : `${selectedDate}T${eff.shiftStart || "11:00"}`;
      const logoutTimeVal = att && att.logoutIso ? toLocalDatetimeInputValue(att.logoutIso) : `${selectedDate}T${eff.shiftEnd || "20:00"}`;

      const body = document.getElementById("drawerBody");
      document.getElementById("drawerTitle").textContent = `${targetUser.name} — ${selectedDate}`;
      document.getElementById("drawerSubtitle").textContent = `${eff.process} · Roster: ${eff.statusCode} (${eff.shiftStart}-${eff.shiftEnd})`;

      body.innerHTML = `
        <div style="display:grid;gap:14px;">
          <div class="grid-2" style="padding:10px;background:var(--bg-subtle);border-radius:var(--radius-sm);">
            <div id="admInspMemberMount"><label class="field-label">Switch Member</label></div>
            <div>
              <label class="field-label">Switch Date</label>
              <input type="date" id="admInspDateInp" class="input mono" value="${escapeHtml(selectedDate)}" />
            </div>
          </div>

          <!-- PRODUCTION METRICS LOGGED THAT DAY -->
          <div style="padding:12px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="field-label" style="margin:0;">Logged Tasks &amp; Production Metrics (${tasks.length})</span>
              <button type="button" class="btn btn-sm" id="admAddTaskForMemberBtn">＋ Add Task Entry</button>
            </div>
            ${!tasks.length ? `<div style="font-size:0.84rem;color:var(--text-muted);">No task entries submitted for ${selectedDate}.</div>` : `
              <table class="data-table">
                <thead><tr><th>Task</th><th>Duration</th><th>Count</th><th>Remarks</th><th></th></tr></thead>
                <tbody>
                  ${tasks.map(t => `
                    <tr>
                      <td>${escapeHtml(t.taskName)}</td>
                      <td class="mono">${t.durationMin}m</td>
                      <td class="mono"><strong>${t.productionCount === "" ? "—" : t.productionCount}</strong></td>
                      <td>${escapeHtml(t.remarks || "")}</td>
                      <td><button type="button" class="btn btn-sm btn-ghost" data-deltask="${escapeHtml(t.taskId)}">✕</button></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `}
          </div>

          <!-- ADMIN EDIT / OVERRIDE ATTENDANCE RECORD -->
          <div style="padding:12px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);display:grid;gap:10px;">
            <div class="field-label" style="margin:0;">Admin Attendance Override / Edit (${selectedDate})</div>
            <div class="grid-2">
              <div>
                <label class="field-label">Login Date &amp; Time</label>
                <input type="datetime-local" id="admEditLogin" class="input mono" value="${escapeHtml(loginTimeVal)}" />
              </div>
              <div>
                <label class="field-label">Logout Date &amp; Time</label>
                <input type="datetime-local" id="admEditLogout" class="input mono" value="${escapeHtml(logoutTimeVal)}" />
              </div>
            </div>
            <div class="grid-3">
              <div>
                <label class="field-label">Work Mode</label>
                <input type="text" id="admEditMode" class="input" value="${escapeHtml(att ? att.workMode : "WFH")}" placeholder="WFH or WFO" />
              </div>
              <div>
                <label class="field-label">Live Break (min)</label>
                <input type="number" id="admEditBreak" class="input mono" value="${att ? att.liveBreakMin : 30}" />
              </div>
              <div>
                <label class="field-label">Roster Cell Status</label>
                <input type="text" id="admEditRosterSt" class="input" value="${escapeHtml(eff.statusCode)}" />
              </div>
            </div>
            ${att && (att.lateReason || att.breakReason) ? `
              <div style="font-size:0.82rem;background:var(--bg-subtle);padding:8px 10px;border-radius:var(--radius-xs);">
                ${att.lateReason ? `<div><strong>Late Shift Reason:</strong> ${escapeHtml(att.lateReason)}</div>` : ""}
                ${att.breakReason ? `<div><strong>Extended Break Reason:</strong> ${escapeHtml(att.breakReason)}</div>` : ""}
              </div>
            ` : ""}
            <button type="button" class="btn btn-primary" id="admSaveMemberOverrideBtn">✓ Save Admin Attendance &amp; Roster Edit</button>
          </div>
        </div>
      `;

      document.getElementById("admInspMemberMount").appendChild(createCustomSelect({
        options: state.users.map(u => ({ value: u.email, label: `${u.name} (${u.process})` })),
        value: targetUser.email,
        searchable: true,
        onChange: (v) => { selectedEmail = v; renderInspectorContent(); }
      }));

      document.getElementById("admInspDateInp").onchange = (e) => {
        selectedDate = e.target.value || selectedDate;
        renderInspectorContent();
      };

      // Delete task entry (Admin edit)
      body.querySelectorAll("[data-deltask]").forEach(btn => {
        btn.onclick = async () => {
          const tid = btn.dataset.deltask;
          state.productivityLogs = state.productivityLogs.filter(p => p.taskId !== tid);
          const allRows = state.productivityLogs.map(r => [
            r.taskId, r.shiftId, r.shiftDate, r.email, r.name, r.process,
            r.taskName, r.startIso, r.endIso, r.durationMin,
            r.productionCount === "" ? "" : r.productionCount,
            r.isBreakTask ? "TRUE" : "FALSE", r.remarks || ""
          ]);
          await saveFullTab("Productivity_Logs", SHEET_SCHEMA.Productivity_Logs, allRows, "Admin Delete Task Entry");
          renderInspectorContent();
          renderAdminView();
        };
      });

      // Quick Admin Add Task entry
      document.getElementById("admAddTaskForMemberBtn").onclick = async () => {
        const tName = prompt("Task Name:", state.tasksMaster[1] ? state.tasksMaster[1].name : "Creative Attribution");
        if (!tName) return;
        const dur = Number(prompt("Duration in minutes:", "120")) || 60;
        const cntRaw = prompt("Production Count (leave blank if N/A):", "");
        const newRow = {
          taskId: uid("admtask"),
          shiftId: att ? att.shiftId : `adm_${targetUser.email}_${selectedDate}`,
          shiftDate: selectedDate,
          email: targetUser.email,
          name: targetUser.name,
          process: eff.process,
          taskName: tName,
          startIso: new Date(loginTimeVal).toISOString(),
          endIso: new Date(logoutTimeVal).toISOString(),
          durationMin: dur,
          productionCount: cntRaw === "" || cntRaw == null ? "" : Number(cntRaw),
          isBreakTask: tName.toLowerCase().includes("break"),
          remarks: "Added by Admin"
        };
        await appendProductivityRows([newRow]);
        renderInspectorContent();
        renderAdminView();
      };

      // Save Admin Override
      document.getElementById("admSaveMemberOverrideBtn").onclick = async () => {
        const lIn = new Date(document.getElementById("admEditLogin").value);
        const lOut = new Date(document.getElementById("admEditLogout").value);
        if (isNaN(lIn.getTime()) || isNaN(lOut.getTime()) || lOut <= lIn) {
          showToast("Check Login and Logout timestamps — Logout must be after Login (for overnight shifts choose next calendar day in Logout).");
          return;
        }
        const totalMin = Math.round((lOut.getTime() - lIn.getTime()) / 60000);
        const rec = {
          shiftId: att ? att.shiftId : `${targetUser.email}_${selectedDate}_${uid("adm")}`,
          shiftDate: selectedDate,
          email: targetUser.email,
          name: targetUser.name,
          process: eff.process,
          workMode: (document.getElementById("admEditMode").value || "WFH").trim().toUpperCase(),
          loginIso: lIn.toISOString(),
          logoutIso: lOut.toISOString(),
          autoCapped: false,
          breakIntervals: att ? att.breakIntervals : [],
          liveBreakMin: Number(document.getElementById("admEditBreak").value) || 0,
          manualBreakMin: att ? att.manualBreakMin : 0,
          totalShiftMin: totalMin,
          lateReason: att ? att.lateReason : "Admin edited",
          breakReason: att ? att.breakReason : "",
          tasksSubmitted: true,
          updatedBy: state.user.email
        };
        await writeAttendanceRecord(rec);

        const newRosterSt = (document.getElementById("admEditRosterSt").value || "").trim();
        if (newRosterSt && newRosterSt !== eff.statusCode) {
          await upsertRosterBatch([{
            entryKey: `${targetUser.email}|${selectedDate}`,
            monthKey: selectedDate.slice(0, 7),
            date: selectedDate,
            email: targetUser.email,
            name: targetUser.name,
            process: eff.process,
            statusCode: newRosterSt,
            shiftName: eff.shiftName,
            shiftStart: eff.shiftStart,
            shiftEnd: eff.shiftEnd,
            updatedBy: state.user.email
          }]);
        }

        showToast(`Saved Admin override for ${targetUser.name} (${selectedDate})`);
        renderInspectorContent();
        renderAdminView();
      };
    }

    openDrawer({
      title: "Member Day Inspector",
      subtitle: "",
      bodyHtml: "<div></div>",
      footerButtons: [{ label: "Done", primary: true, onClick: closeDrawer }]
    });
    renderInspectorContent();
  }

  function toLocalDatetimeInputValue(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // ==========================================================================
  // ZERO-CODE ADMIN CUSTOMIZATION DRAWER (BRANDING, PROCESSES, HOLIDAYS, TEAM)
  // ==========================================================================
  function openZeroCodeCustomizationDrawer() {
    let tab = "branding";
    const s = state.settings || DEF;

    function paint() {
      const body = document.getElementById("drawerBody");
      body.innerHTML = `
        <div class="seg-group" style="width:100%;margin-bottom:16px;display:grid;grid-template-columns:repeat(4,1fr);">
          <button class="seg-btn ${tab === "branding" ? "active" : ""}" data-ct="branding">Branding &amp; Rules</button>
          <button class="seg-btn ${tab === "processes" ? "active" : ""}" data-ct="processes">Processes &amp; Shifts</button>
          <button class="seg-btn ${tab === "holidays" ? "active" : ""}" data-ct="holidays">Holidays (${(s.holidays || []).length})</button>
          <button class="seg-btn ${tab === "members" ? "active" : ""}" data-ct="members">Team &amp; Admins</button>
        </div>
        <div id="custTabHost"></div>
      `;
      body.querySelectorAll("[data-ct]").forEach(b => {
        b.onclick = () => { tab = b.dataset.ct; paint(); };
      });
      const host = document.getElementById("custTabHost");

      if (tab === "branding") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div>
              <label class="field-label">Dashboard Title</label>
              <input id="cAppName" class="input" value="${escapeHtml(s.appName || "")}" />
            </div>
            <div>
              <label class="field-label">Subtitle</label>
              <input id="cAppSub" class="input" value="${escapeHtml(s.appSubtitle || "")}" />
            </div>
            <div>
              <label class="field-label">Top Announcement Strip (leave blank to hide)</label>
              <input id="cAnnounce" class="input" value="${escapeHtml(s.announcement || "")}" />
            </div>
            <div class="grid-3">
              <div>
                <label class="field-label">Std Shift (Hrs)</label>
                <input type="number" step="0.5" id="cStdHrs" class="input mono" value="${s.standardShiftHours || 9}" />
              </div>
              <div>
                <label class="field-label">Auto-Logout Cap (Hrs)</label>
                <input type="number" step="0.5" id="cCapHrs" class="input mono" value="${s.autoLogoutHours || 10}" />
              </div>
              <div>
                <label class="field-label">Max Break w/o Note (Min)</label>
                <input type="number" id="cBrkMin" class="input mono" value="${s.maxBreakMinutes || 60}" />
              </div>
            </div>
            <button class="btn btn-primary" id="cSaveBrandingBtn">✓ Save Branding &amp; Shift Rules</button>
            ${state.mode === "sso" ? `<button class="btn" id="cInitTabsBtn">⚙ Verify / Initialize All 7 Google Sheet Tabs</button>` : ""}
          </div>
        `;
        document.getElementById("cSaveBrandingBtn").onclick = async () => {
          s.appName = document.getElementById("cAppName").value.trim() || "MediaRadar QnT Workspace";
          s.appSubtitle = document.getElementById("cAppSub").value.trim();
          s.announcement = document.getElementById("cAnnounce").value.trim();
          s.standardShiftHours = Number(document.getElementById("cStdHrs").value) || 9;
          s.autoLogoutHours = Number(document.getElementById("cCapHrs").value) || 10;
          s.maxBreakMinutes = Number(document.getElementById("cBrkMin").value) || 60;
          await saveConfigToSheets();
          renderActiveView();
          showToast("Branding & rules updated live!");
        };
        const initB = document.getElementById("cInitTabsBtn");
        if (initB) initB.onclick = () => initializeGoogleSheetTabs();
      }

      if (tab === "processes") {
        host.innerHTML = `
          <div style="display:grid;gap:14px;">
            <div>
              <label class="field-label">Processes (One per line — edit, rename, reorder or add easily!)</label>
              <textarea id="cProcListArea" class="textarea mono" style="min-height:190px;">${escapeHtml((s.processes || []).join("\n"))}</textarea>
            </div>
            <button class="btn btn-primary" id="cSaveProcListBtn">✓ Save Processes List</button>
          </div>
        `;
        document.getElementById("cSaveProcListBtn").onclick = async () => {
          const lines = document.getElementById("cProcListArea").value
            .split("\n").map(x => x.trim()).filter(Boolean);
          if (!lines.length) return;
          s.processes = [...new Set(lines)];
          await saveConfigToSheets();
          renderActiveView();
          showToast(`Saved ${s.processes.length} processes!`);
        };
      }

      if (tab === "holidays") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div style="padding:10px;background:var(--bg-subtle);border-radius:var(--radius-sm);display:grid;grid-template-columns:1fr 1.4fr 1fr auto;gap:6px;align-items:end;">
              <div><label class="field-label">Date</label><input type="date" id="cHolDate" class="input mono" value="2027-01-26"/></div>
              <div><label class="field-label">Holiday Name</label><input id="cHolName" class="input" placeholder="Holiday name"/></div>
              <div><label class="field-label">Type</label><input id="cHolType" class="input" value="Mandatory" placeholder="Mandatory / Optional"/></div>
              <button class="btn btn-primary" id="cAddHolBtn">＋ Add</button>
            </div>
            <div style="max-height:360px;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Holiday</th><th>Type</th><th></th></tr></thead>
                <tbody>
                  ${(s.holidays || []).slice().sort((a, b) => a.date.localeCompare(b.date)).map(h => `
                    <tr>
                      <td class="mono">${escapeHtml(h.date)}</td>
                      <td>${escapeHtml(h.name)}</td>
                      <td>${escapeHtml(h.type)}</td>
                      <td><button class="btn btn-sm btn-ghost" data-delhol="${escapeHtml(h.date)}">✕</button></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
        document.getElementById("cAddHolBtn").onclick = async () => {
          const date = document.getElementById("cHolDate").value;
          const name = document.getElementById("cHolName").value.trim();
          const type = document.getElementById("cHolType").value.trim().toLowerCase().startsWith("opt") ? "Optional" : "Mandatory";
          if (!date || !name) return;
          s.holidays = (s.holidays || []).filter(h => h.date !== date);
          s.holidays.push({ date, name, type });
          await saveConfigToSheets();
          paint();
          renderActiveView();
          showToast(`Holiday "${name}" saved!`);
        };
        host.querySelectorAll("[data-delhol]").forEach(b => {
          b.onclick = async () => {
            s.holidays = (s.holidays || []).filter(h => h.date !== b.dataset.delhol);
            await saveConfigToSheets();
            paint();
            renderActiveView();
          };
        });
      }

      if (tab === "members") {
        host.innerHTML = `
          <div style="display:grid;gap:14px;">
            <div style="padding:11px;background:var(--bg-subtle);border-radius:var(--radius-sm);">
              <label class="field-label">Bulk Add / Update Members (Paste from Excel: Email, Name, Process, Role)</label>
              <textarea id="cBulkUsersArea" class="textarea mono" placeholder="rahul@mediaradar.com, Rahul Sharma, Canada All Process, employee&#10;priya@mediaradar.com, Priya Nair, EWS, admin"></textarea>
              <button class="btn btn-sm btn-primary" id="cBulkImportBtn" style="margin-top:8px;">＋ Import / Update Pasted Members</button>
            </div>

            <div style="max-height:330px;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
              <table class="data-table">
                <thead><tr><th>Name &amp; Email</th><th>Process</th><th>Role</th><th>Status</th></tr></thead>
                <tbody>
                  ${state.users.map(u => `
                    <tr>
                      <td>
                        <strong>${escapeHtml(u.name)}</strong>
                        <div class="mono" style="font-size:0.73rem;color:var(--text-muted);">${escapeHtml(u.email)}</div>
                      </td>
                      <td>${escapeHtml(u.process)}</td>
                      <td>
                        <button class="btn btn-sm" data-togglerole="${escapeHtml(u.email)}">${escapeHtml(u.role.toUpperCase())}</button>
                      </td>
                      <td>
                        <button class="btn btn-sm btn-ghost" data-togglestatus="${escapeHtml(u.email)}">${escapeHtml(u.status)}</button>
                      </td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;

        const persistUsersTable = async () => {
          const rows = state.users.map(u => [
            u.email, u.name, u.process, u.role, u.shiftName, u.shiftStart, u.shiftEnd, u.woffPreset, u.status
          ]);
          await saveFullTab("Users", SHEET_SCHEMA.Users, rows, "Update Team Directory");
        };

        document.getElementById("cBulkImportBtn").onclick = async () => {
          const lines = document.getElementById("cBulkUsersArea").value.split("\n").map(l => l.trim()).filter(Boolean);
          if (!lines.length) return;
          lines.forEach(line => {
            const parts = line.split(/\t|,/).map(x => x.trim());
            const email = (parts[0] || "").toLowerCase();
            if (!email || !email.includes("@")) return;
            const name = parts[1] || email.split("@")[0];
            const process = parts[2] || s.processes[0];
            const role = (parts[3] || "employee").toLowerCase() === "admin" ? "admin" : "employee";
            const ex = state.users.find(u => u.email === email);
            if (ex) { ex.name = name; ex.process = process; ex.role = role; ex.status = "active"; }
            else {
              state.users.push({
                email, name, process, role,
                shiftName: "General", shiftStart: "11:00", shiftEnd: "20:00",
                woffPreset: "Sat-Sun", status: "active"
              });
            }
          });
          await persistUsersTable();
          paint();
          renderActiveView();
          showToast(`Imported/updated ${lines.length} member(s)!`);
        };

        host.querySelectorAll("[data-togglerole]").forEach(b => {
          b.onclick = async () => {
            const u = state.users.find(x => x.email === b.dataset.togglerole);
            if (!u) return;
            u.role = u.role === "admin" ? "employee" : "admin";
            await persistUsersTable();
            paint();
          };
        });
        host.querySelectorAll("[data-togglestatus]").forEach(b => {
          b.onclick = async () => {
            const u = state.users.find(x => x.email === b.dataset.togglestatus);
            if (!u) return;
            u.status = u.status === "inactive" ? "active" : "inactive";
            await persistUsersTable();
            paint();
            renderActiveView();
          };
        });
      }
    }

    openDrawer({
      title: "Zero-Code Workspace Customization",
      subtitle: "All changes sync directly to App_Config & Users in Google Sheets.",
      bodyHtml: "<div></div>",
      footerButtons: [{ label: "Close", primary: true, onClick: closeDrawer }]
    });
    paint();
  }

  // ==========================================================================
  // CSV EXPORTERS (ROSTER MATRIX, DAILY ADMIN REPORT & 15th–14th PAYROLL)
  // ==========================================================================
  function downloadCsvFile(filename, rows2d) {
    const csv = rows2d.map(r => r.map(cell => '"' + String(cell == null ? "" : cell).split('"').join('""') + '"').join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  function exportRosterMonthCsv(monthKey, days) {
    const header = ["QA Name", "MR QnT Process", "Shift (IST) Time"].concat(days.map(d => d.dateStr));
    const rows = [header];
    state.users.filter(u => u.status !== "inactive").forEach(u => {
      const r = [u.name, u.process, `${u.shiftStart} - ${u.shiftEnd}`];
      days.forEach(d => r.push(getEffectiveRosterCell(u, d.dateStr).statusCode));
      rows.push(r);
    });
    downloadCsvFile(`QnT_Roster_${monthKey}.csv`, rows);
  }

  function exportAdminDayCsv(dateStr, memberRows) {
    const rows = [["Date", "Name", "Email", "Process", "Roster Status", "Live State", "Login", "Logout", "Total Min", "Production Count"]];
    memberRows.forEach(r => {
      rows.push([
        dateStr, r.user.name, r.user.email, r.eff.process, r.eff.statusCode, r.liveState,
        r.att ? r.att.loginIso : "", r.att ? r.att.logoutIso : "",
        r.att ? r.att.totalShiftMin : 0, r.prodTotal
      ]);
    });
    downloadCsvFile(`QnT_Admin_Report_${dateStr}.csv`, rows);
  }

  function exportPayrollCycleCsv() {
    const { startStr, endStr, rows } = computePayrollCycleRows();
    const out = [["Cycle Start", "Cycle End", "Employee Name", "Email", "Process", "Timings", "Worked Days", "Night Shift Days (NSA)", "Holiday Working (HW)", "OT Hours"]];
    rows.forEach(r => {
      out.push([
        startStr, endStr, r.user.name, r.user.email, r.user.process,
        `${r.user.shiftStart} - ${r.user.shiftEnd}`, r.workedDays, r.nightShiftDays, r.holidayWorkDays, r.otHours
      ]);
    });
    downloadCsvFile(`QnT_NSA_OT_HW_${startStr}_to_${endStr}.csv`, out);
  }

  // ==========================================================================
  // SLIDE-OVER DRAWER HELPERS, NAVIGATION & THEME INITIALIZATION
  // ==========================================================================
  function openDrawer({ title, subtitle, bodyHtml, footerButtons = [] }) {
    document.getElementById("drawerTitle").textContent = title || "Details";
    document.getElementById("drawerSubtitle").textContent = subtitle || "";
    document.getElementById("drawerBody").innerHTML = bodyHtml || "";
    const foot = document.getElementById("drawerFooter");
    foot.innerHTML = "";
    footerButtons.forEach(fb => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn " + (fb.primary ? "btn-primary" : "");
      b.textContent = fb.label;
      b.onclick = fb.onClick;
      foot.appendChild(b);
    });
    document.getElementById("drawerBackdrop").classList.add("open");
    document.getElementById("drawerPanel").classList.add("open");
  }

  function closeDrawer() {
    document.getElementById("drawerBackdrop").classList.remove("open");
    document.getElementById("drawerPanel").classList.remove("open");
  }

  function renderActiveView() {
    document.querySelectorAll(".app-view").forEach(el => el.classList.add("hidden"));
    const target = document.getElementById(`view-${state.activeTab}`);
    if (target) target.classList.remove("hidden");

    if (state.activeTab === "tracker") renderTrackerView();
    if (state.activeTab === "roster") renderRosterView();
    if (state.activeTab === "mystats") renderMyStatsView();
    if (state.activeTab === "admin") renderAdminView();
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    saveLocal("theme", next);
  }

  function initApp() {
    const savedTheme = loadLocal("theme", "light");
    document.documentElement.setAttribute("data-theme", savedTheme);

    if (CFG.ENABLE_DEMO_MODE === false) {
      const db = document.getElementById("demoModeBlock");
      if (db) db.classList.add("hidden");
    }

    // Multi-tab BroadcastChannel sync
    if ("BroadcastChannel" in window) {
      bcChannel = new BroadcastChannel(CHANNEL_NAME);
      bcChannel.onmessage = (ev) => {
        if (!state.user) return;
        if (ev.data && ev.data.type === "shift") {
          state.activeShift = loadLocal(`activeShift_${state.user.email}`, null);
          renderActiveView();
        }
        if (ev.data && ev.data.type === "data" && state.mode === "demo") {
          loadDemoDataset();
          renderActiveView();
        }
      };
    }

    // Online auto-recovery
    window.addEventListener("online", () => {
      showToast("Back online! Syncing queued updates...");
      flushOfflineQueueAndSync();
    });

    // Auth & Topbar Wire-up
    document.getElementById("googleSignInBtn").onclick = startGoogleSSO;
    document.getElementById("demoAdminBtn").onclick = () => enterDemoSession("admin");
    document.getElementById("demoEmpBtn").onclick = () => enterDemoSession("employee");
    document.getElementById("authThemeBtn").onclick = toggleTheme;
    document.getElementById("themeToggleBtn").onclick = toggleTheme;
    document.getElementById("drawerCloseBtn").onclick = closeDrawer;
    document.getElementById("drawerBackdrop").onclick = closeDrawer;
    document.getElementById("syncNowBtn").onclick = () => flushOfflineQueueAndSync();
    document.getElementById("customizeBtn").onclick = openZeroCodeCustomizationDrawer;

    document.getElementById("signOutBtn").onclick = () => {
      state.user = null;
      state.accessToken = null;
      document.getElementById("appShell").classList.add("hidden");
      document.getElementById("authScreen").classList.remove("hidden");
    };

    document.querySelectorAll(".nav-pill").forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll(".nav-pill").forEach(x => x.classList.remove("active"));
        btn.classList.add("active");
        state.activeTab = btn.dataset.tab;
        renderActiveView();
      };
    });

    renderChromeMeta();
  }

  document.addEventListener("DOMContentLoaded", initApp);
})();
