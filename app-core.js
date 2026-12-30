/**
 * ============================================================================
 * MEDIARADAR QnT WORKSPACE v2 — PART 4: CORE ENGINE (app-core.js)
 * ============================================================================
 * Includes:
 * - Google SSO + Google Profile Avatar Sync (referrerpolicy="no-referrer")
 * - Direct Google Sheets API v4 + Single-Call Targeted Row Updates
 * - 3-State Circuit Breaker (CLOSED / OPEN / HALF_OPEN) + SWR Cache Loader
 * - Request Coalescing + Offline Write Queue + Visibility-Aware Sync
 * - 10-Second Undo Write Buffer + Dynamic Island + Shake / Progress Toasts
 * - Circular View-Transition Theme Wipe + Cursor Specular Glass Tracking
 * - Multi-Session Cross-Midnight Shift Engine (Fixes 7PM->4AM then 7PM Same-Day)
 * - Exact-Minute Time Picker & Resolver (e.g., 4:06 PM -> 5:57 PM + (+1d))
 * - Private Sheet-Backed AI Copilot (Supports AQ. / AIza keys + Local Fallback)
 * ============================================================================
 */
(function () {
  "use strict";

  const CFG = window.QNT_CONFIG || {};
  const DEF = CFG.DEFAULTS || {};
  const STORAGE_PREFIX = "qnt_v2_";
  const CHANNEL_NAME = "qnt_v2_broadcast";

  // 7-Tab Google Sheets Schema (Backwards-compatible with v1 + Avatar_URL col J on Users)
  const SHEET_SCHEMA = {
    App_Config: ["Key", "JSON_Value", "Updated_At", "Updated_By"],
    Users: [
      "Email", "Name", "Process", "Role", "Shift_Name",
      "Shift_Start", "Shift_End", "WOFF_Preset", "Status", "Avatar_URL"
    ],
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
  // CENTRAL STATE & CIRCUIT BREAKER
  // ==========================================================================
  const state = {
    mode: "sso", // "sso" | "demo"
    activeView: "tracker",
    user: null,
    accessToken: null,
    tokenExpiry: 0,
    tokenClient: null,

    settings: JSON.parse(JSON.stringify(DEF)),
    lockedMonths: {},
    privateAiKey: "", // Stored inside App_Config in private Google Sheet (never in GitHub code)

    users: [],
    attendanceLogs: [],
    productivityLogs: [],
    rosterEntries: {}, // `${email}|${YYYY-MM-DD}` -> entry
    tasksMaster: [],
    leaveRequests: [],

    // Row index cache for 1-call targeted PUT updates (Shift_ID -> Sheet Row Number)
    attendanceRowMap: {},

    pinnedTasks: [],
    offlineQueue: [],

    // Shift States:
    // activeShift holds ONLY a currently running/auto-capped shift (WORKING | ON_BREAK | AUTO_CAPPED)
    // pendingTaskShifts holds logged-out shifts awaiting task allocation — NEVER blocks starting a new 7PM shift!
    activeShift: null,
    pendingTaskShifts: [],
    editingShiftId: null,
    draftsByShiftId: {},

    // Cache & Circuit Breaker State
    lastSyncEpoch: 0,
    inflightSyncPromise: null,
    circuit: {
      state: "CLOSED", // "CLOSED" | "OPEN" | "HALF_OPEN"
      failures: 0,
      nextAttemptEpoch: 0
    },

    // Pending 10-second Undo timer
    pendingUndo: null,

    // Shared Month State (Topbar Prev / Month / Next)
    activeMonthKey: getTodayDateStr().slice(0, 7),

    // Personal Roster & Calendar UI State
    myRosterUI: {
      selectMode: "range", // "range" | "multi"
      rangeAnchor: null,
      selectedDates: new Set([getTodayDateStr()]),
      baseProcess: "",
      baseShiftId: "general",
      baseStart: "11:00",
      baseEnd: "20:00",
      baseWoff: "Sat-Sun",
      leaveFrom: getTodayDateStr(),
      leaveTo: getTodayDateStr(),
      leaveType: "Planned Leave",
      skipWoffOnLeave: true,
      overrideFrom: getTodayDateStr(),
      overrideTo: getTodayDateStr(),
      overrideShiftId: "general",
      keepWoffAndLeavesOnOverride: true,
      updateListedTimingOnOverride: false
    },

    // Read-Only Team Roster UI State
    teamRosterUI: {
      search: "",
      process: "ALL",
      shift: "ALL",
      statusOnToday: "ALL"
    },

    // Admin View UI State (Includes Interactive Process Bifurcation)
    adminUI: {
      date: getTodayDateStr(),
      subTab: "matrix", // "matrix" | "payroll" | "audit"
      focusedProcess: null,
      expandedMemberEmail: null,
      search: "",
      filterProcess: "ALL",
      filterShift: "ALL",
      filterStatus: "ALL",
      selectedMatrixCells: new Set(),
      payrollStart: getDefaultPayrollStart(),
      aiBriefText: "",
      aiBriefLoading: false
    }
  };

  let clockInterval = null;
  let bcChannel = null;
  let islandHideTimer = null;

  // ==========================================================================
  // DATE, TIME & EXACT-MINUTE CROSS-MIDNIGHT UTILITIES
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
    if (now.getDate() >= 15) return `${y}-${pad2(m + 1)}-15`;
    return getTodayDateStr(new Date(y, m - 1, 15));
  }

  function addDaysStr(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return getTodayDateStr(new Date(y, m - 1, d + deltaDays));
  }

  function stepMonthKey(monthKey, delta) {
    const [y, m] = monthKey.split("-").map(Number);
    const dt = new Date(y, m - 1 + delta, 1);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
  }

  function formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split("-").map(Number);
    const dt = new Date(y, m - 1, 1);
    return dt.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }

  function getMonthDays(monthKey) {
    const [y, m] = monthKey.split("-").map(Number);
    const total = new Date(y, m, 0).getDate();
    const list = [];
    for (let d = 1; d <= total; d++) {
      const dateObj = new Date(y, m - 1, d);
      const dateStr = `${y}-${pad2(m)}-${pad2(d)}`;
      const dowShort = dateObj.toLocaleDateString("en-US", { weekday: "short" });
      // Monday-first index (0 = Mon ... 6 = Sun) matching Screenshot 1
      const jsDow = dateObj.getDay();
      const monFirstIdx = jsDow === 0 ? 6 : jsDow - 1;
      list.push({ day: d, dateStr, dowShort, jsDow, monFirstIdx });
    }
    return list;
  }

  function enumerateDateRange(fromStr, toStr) {
    if (!fromStr || !toStr) return [];
    const start = fromStr <= toStr ? fromStr : toStr;
    const end = fromStr <= toStr ? toStr : fromStr;
    const out = [];
    let cur = start;
    let safety = 0;
    while (cur <= end && safety < 370) {
      out.push(cur);
      cur = addDaysStr(cur, 1);
      safety++;
    }
    return out;
  }

  function formatHMS(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  function formatHMFromMin(mins) {
    const tot = Math.max(0, Math.round(Number(mins) || 0));
    return `${Math.floor(tot / 60)}h ${pad2(tot % 60)}m`;
  }

  function format24To12(hhmm) {
    if (!hhmm || !hhmm.includes(":")) return hhmm || "";
    const [hRaw, mRaw] = hhmm.split(":").map(Number);
    const ampm = hRaw >= 12 ? "PM" : "AM";
    const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
    return `${pad2(h12)}:${pad2(mRaw)} ${ampm}`;
  }

  function formatTimeShort(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
  }

  function formatDateTimeAnchored(isoStr, anchorDateStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const tStr = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    if (anchorDateStr && getTodayDateStr(d) !== anchorDateStr) {
      return `${tStr} (+1d)`;
    }
    return tStr;
  }

  function isoTo12Parts(isoStr, anchorDateStr) {
    const d = new Date(isoStr);
    const h24 = d.getHours();
    const m = d.getMinutes();
    const ampm = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const isNextDay = !!(anchorDateStr && getTodayDateStr(d) !== anchorDateStr);
    return { h12, minute: m, ampm, isNextDay };
  }

  // Exact-minute resolver within [loginIso, logoutIso] supporting 4:06 PM -> 5:57 PM & cross-midnight (+1d)
  function resolveTimeInShift(loginIso, logoutIso, h12, minute, ampm) {
    const loginDt = new Date(loginIso);
    const logoutDt = new Date(logoutIso);
    if (isNaN(loginDt.getTime()) || isNaN(logoutDt.getTime())) return null;

    const cleanH12 = Math.min(12, Math.max(1, Number(h12) || 12));
    const cleanMin = Math.min(59, Math.max(0, Number(minute) || 0));
    const h24 = (cleanH12 % 12) + (String(ampm).toUpperCase() === "PM" ? 12 : 0);

    const loFloor = new Date(loginDt);
    loFloor.setSeconds(0, 0);
    const hiCeil = new Date(logoutDt);
    hiCeil.setSeconds(59, 999);

    // Candidate 1: Login calendar day
    const c1 = new Date(loginDt.getFullYear(), loginDt.getMonth(), loginDt.getDate(), h24, cleanMin, 0, 0);
    if (c1 >= loFloor && c1 <= hiCeil) return c1.toISOString();

    // Candidate 2: Next calendar day (+1d) for overnight shifts (e.g., 7:00 PM -> 4:00 AM)
    const c2 = new Date(loginDt.getFullYear(), loginDt.getMonth(), loginDt.getDate() + 1, h24, cleanMin, 0, 0);
    if (c2 >= loFloor && c2 <= hiCeil) return c2.toISOString();

    return null;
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

  function safeJsonParse(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; }
  }

  // ==========================================================================
  // LOCAL STORAGE, SPECULAR HOVER & CIRCULAR VIEW-TRANSITION THEME WIPE
  // ==========================================================================
  function saveLocal(key, val) {
    try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(val)); } catch (_) {}
  }

  function loadLocal(key, fallback = null) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function broadcastSync(topic) {
    if (bcChannel) {
      try { bcChannel.postMessage({ topic, ts: Date.now() }); } catch (_) {}
    }
  }

  function applyThemeAttr(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    saveLocal("theme", theme);
    document.querySelectorAll("[data-settheme]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.settheme === theme);
    });
  }

  function toggleThemeWithCircularWipe(ev, explicitTheme) {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const next = explicitTheme || (current === "dark" ? "light" : "dark");
    if (next === current) return;

    const x = ev && typeof ev.clientX === "number" ? ev.clientX : window.innerWidth - 48;
    const y = ev && typeof ev.clientY === "number" ? ev.clientY : 26;

    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduceMotion) {
      applyThemeAttr(next);
      return;
    }

    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      applyThemeAttr(next);
    });

    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`
          ]
        },
        {
          duration: 520,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)"
        }
      );
    }).catch(() => {});
  }

  // Cursor-tracked specular border glow on .glass-card
  function attachSpecularGlassTracking() {
    document.addEventListener("pointermove", (e) => {
      const card = e.target && e.target.closest ? e.target.closest(".glass-card") : null;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
      card.style.setProperty("--my", `${e.clientY - rect.top}px`);
    }, { passive: true });
  }

  // ==========================================================================
  // DYNAMIC ISLAND & CLAUDE TOAST NOTIFICATION ENGINE (#03, #04, #05, #06, #07)
  // ==========================================================================
  function setDynamicIsland(text, tone = "teal", autoHideMs = 0) {
    const island = document.getElementById("dynamicIsland");
    const dot = document.getElementById("islandDot");
    const txt = document.getElementById("islandText");
    if (!island || !dot || !txt) return;

    txt.textContent = text;
    dot.className = "island-dot" + (tone === "amber" ? " amber" : tone === "rose" ? " rose" : "");
    island.classList.add("active");

    if (islandHideTimer) clearTimeout(islandHideTimer);
    if (autoHideMs > 0) {
      islandHideTimer = setTimeout(() => {
        // Keep visible if user is actively clocked in and scrolled down
        if (state.activeShift && window.scrollY > 180) {
          updateDynamicIslandMiniTimer();
        } else {
          island.classList.remove("active");
        }
      }, autoHideMs);
    }
  }

  function updateDynamicIslandMiniTimer() {
    const island = document.getElementById("dynamicIsland");
    const timerSpan = document.getElementById("islandTimer");
    const txt = document.getElementById("islandText");
    const dot = document.getElementById("islandDot");
    if (!island || !timerSpan || !txt) return;

    if (state.activeShift && (state.activeShift.phase === "WORKING" || state.activeShift.phase === "ON_BREAK") && window.scrollY > 180) {
      const m = computeShiftMetrics(state.activeShift);
      const onBrk = state.activeShift.phase === "ON_BREAK";
      dot.className = "island-dot" + (onBrk ? " amber" : "");
      txt.textContent = onBrk ? "On Break" : `Active Shift (${state.activeShift.workMode})`;
      timerSpan.textContent = formatHMS(onBrk ? m.currentBreakMs : m.grossMs);
      timerSpan.classList.remove("hidden");
      island.classList.add("active");
    } else {
      timerSpan.classList.add("hidden");
    }
  }

  function showToast(message, opts = {}) {
    // opts: { variant: "default" | "shake" | "sparkle" | "progress", durationMs, progressPct }
    const stack = document.getElementById("toastStack");
    if (!stack) return null;

    const card = document.createElement("div");
    card.className = "toast-card" +
      (opts.variant === "shake" ? " shake" : "") +
      (opts.variant === "sparkle" ? " sparkle" : "");

    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:0.84rem;font-weight:500;";
    const msgSpan = document.createElement("span");
    msgSpan.textContent = message;
    row.appendChild(msgSpan);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn-sm btn-ghost";
    closeBtn.style.cssText = "padding:2px 6px;min-height:22px;color:#94a3b8;";
    closeBtn.textContent = "Dismiss";
    closeBtn.onclick = () => dismissCard(card);
    row.appendChild(closeBtn);
    card.appendChild(row);

    let bar = null;
    if (opts.variant === "progress") {
      bar = document.createElement("div");
      bar.className = "toast-progress-bar";
      bar.style.transform = `scaleX(${Math.min(1, Math.max(0.05, (opts.progressPct || 15) / 100))})`;
      bar.style.transition = "transform 240ms ease";
      card.appendChild(bar);
    }

    stack.appendChild(card);
    const dur = opts.durationMs || (opts.variant === "shake" ? 4800 : 3400);
    if (opts.variant !== "progress") {
      setTimeout(() => dismissCard(card), dur);
    }

    return {
      el: card,
      setProgress(pct, newText) {
        if (newText) msgSpan.textContent = newText;
        if (bar) bar.style.transform = `scaleX(${Math.min(1, Math.max(0, pct / 100))})`;
      },
      close() { dismissCard(card); }
    };
  }

  function dismissCard(card) {
    if (!card || !card.parentNode) return;
    card.style.opacity = "0";
    card.style.transform = "translateY(8px) scale(0.97)";
    card.style.transition = "opacity 180ms ease, transform 180ms ease";
    setTimeout(() => card.remove(), 190);
  }

  // 10-Second Undo Write Buffer (#06 Undo Toast — Cancels accidental clicks with ZERO API calls!)
  function scheduleUndoableAction({ label, commitFn, undoFn }) {
    // Commit any earlier pending undo immediately so actions never collide
    flushPendingUndoSync();

    const windowMs = Number(CFG.UNDO_WINDOW_MS) || 10000;
    const stack = document.getElementById("toastStack");
    const card = document.createElement("div");
    card.className = "toast-card";

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div style="font-size:0.84rem;font-weight:600;">${escapeHtml(label)}</div>
        <button type="button" class="btn btn-sm btn-amber" data-undobtn="1" style="padding:3px 11px;min-height:26px;">Undo</button>
      </div>
      <div class="toast-countdown-bar"></div>
    `;
    if (stack) stack.appendChild(card);

    const bar = card.querySelector(".toast-countdown-bar");
    if (bar && bar.animate) {
      bar.animate(
        [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
        { duration: windowMs, easing: "linear", fill: "forwards" }
      );
    }

    const timerId = setTimeout(() => {
      state.pendingUndo = null;
      dismissCard(card);
      Promise.resolve().then(() => commitFn());
    }, windowMs);

    state.pendingUndo = { timerId, commitFn, card };

    const undoBtn = card.querySelector("[data-undobtn]");
    if (undoBtn) {
      undoBtn.onclick = () => {
        if (!state.pendingUndo || state.pendingUndo.timerId !== timerId) return;
        clearTimeout(timerId);
        state.pendingUndo = null;
        dismissCard(card);
        if (typeof undoFn === "function") undoFn();
        showToast("Action undone — nothing was written to Google Sheets.");
      };
    }
  }

  function flushPendingUndoSync() {
    if (!state.pendingUndo) return;
    const p = state.pendingUndo;
    state.pendingUndo = null;
    clearTimeout(p.timerId);
    dismissCard(p.card);
    try { p.commitFn(); } catch (_) {}
  }

  // ==========================================================================
  // CUSTOM GLASS DROPDOWN & EXACT-MINUTE TIME PICKER WIDGETS
  // ==========================================================================
  function createCustomSelect(cfg) {
    const wrap = document.createElement("div");
    wrap.className = "cselect" + (cfg.alignRight ? " align-right" : "");

    const currentOpt = cfg.options.find(o => String(o.value) === String(cfg.value));
    const labelText = currentOpt ? currentOpt.label : (cfg.placeholder || "Select...");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cselect-trigger";
    trigger.innerHTML = `
      <span class="cselect-label">${escapeHtml(labelText)}</span>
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
      searchInput.placeholder = cfg.searchPlaceholder || "Filter options...";
      sw.appendChild(searchInput);
      menu.appendChild(sw);
    }

    const listEl = document.createElement("div");
    listEl.className = "cselect-list";
    menu.appendChild(listEl);

    if (cfg.addLabel && typeof cfg.onAddOption === "function") {
      const foot = document.createElement("div");
      foot.className = "cselect-footer";
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "cselect-add-btn";
      addBtn.textContent = `+ ${cfg.addLabel}`;
      addBtn.onclick = (e) => {
        e.stopPropagation();
        wrap.classList.remove("open");
        cfg.onAddOption();
      };
      foot.appendChild(addBtn);
      menu.appendChild(foot);
    }

    function renderList(qRaw = "") {
      listEl.innerHTML = "";
      const q = qRaw.trim().toLowerCase();
      let items = cfg.options.filter(o => !q || o.label.toLowerCase().includes(q));
      if (cfg.allowPin) {
        items = items.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
      }
      if (!items.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "padding:10px;font-size:0.8rem;color:var(--text-muted);text-align:center;";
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
        left.textContent = opt.label;
        row.appendChild(left);

        if (cfg.allowPin && typeof cfg.onPinToggle === "function") {
          const pinBtn = document.createElement("button");
          pinBtn.type = "button";
          pinBtn.className = "cselect-pin" + (opt.pinned ? " pinned" : "");
          pinBtn.title = opt.pinned ? "Unpin task" : "Pin frequent task";
          pinBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="${opt.pinned ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
          pinBtn.onclick = (ev) => {
            ev.stopPropagation();
            cfg.onPinToggle(opt.value);
            opt.pinned = !opt.pinned;
            renderList(searchInput ? searchInput.value : "");
          };
          row.appendChild(pinBtn);
        }

        row.onclick = (ev) => {
          ev.stopPropagation();
          cfg.value = opt.value;
          trigger.querySelector(".cselect-label").textContent = opt.label;
          wrap.classList.remove("open");
          if (typeof cfg.onChange === "function") cfg.onChange(opt.value, opt);
        };
        listEl.appendChild(row);
      });
    }

    trigger.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = wrap.classList.contains("open");
      document.querySelectorAll(".cselect.open").forEach(x => x.classList.remove("open"));
      if (!wasOpen) {
        renderList(searchInput ? searchInput.value : "");
        wrap.classList.add("open");
        if (searchInput) setTimeout(() => searchInput.focus(), 30);
      }
    };
    if (searchInput) {
      searchInput.onclick = e => e.stopPropagation();
      searchInput.oninput = () => renderList(searchInput.value);
    }

    wrap.append(trigger, menu);
    return wrap;
  }

  // Exact-Minute Time Picker (Allows typing 04 : 06 PM or 05 : 57 PM within shift bounds!)
  function createExactTimePicker({ isoValue, shiftObj, onValidChange }) {
    const parts = isoTo12Parts(isoValue, shiftObj.shiftDate);
    const box = document.createElement("div");
    box.className = "exact-time-picker";

    const hInp = document.createElement("input");
    hInp.type = "number";
    hInp.min = "1";
    hInp.max = "12";
    hInp.className = "etp-num";
    hInp.value = pad2(parts.h12);
    hInp.setAttribute("aria-label", "Hour");

    const sep = document.createElement("span");
    sep.className = "etp-sep";
    sep.textContent = ":";

    const mInp = document.createElement("input");
    mInp.type = "number";
    mInp.min = "0";
    mInp.max = "59";
    mInp.className = "etp-num";
    mInp.value = pad2(parts.minute);
    mInp.setAttribute("aria-label", "Minute");

    const apBtn = document.createElement("button");
    apBtn.type = "button";
    apBtn.className = "etp-ampm";
    apBtn.textContent = parts.ampm;

    const nextBadge = document.createElement("span");
    nextBadge.className = "etp-nextday" + (parts.isNextDay ? "" : " hidden");
    nextBadge.textContent = "+1d";

    let curAmPm = parts.ampm;
    let lastValidIso = isoValue;

    function commitCandidate() {
      const hVal = Number(hInp.value);
      const mVal = Number(mInp.value);
      if (!hVal || hVal < 1 || hVal > 12 || isNaN(mVal) || mVal < 0 || mVal > 59) {
        restoreLast();
        return;
      }
      const endIso = shiftObj.logoutIso || shiftObj.cappedLogoutIso || new Date().toISOString();
      const resolved = resolveTimeInShift(shiftObj.loginIso, endIso, hVal, mVal, curAmPm);
      if (!resolved) {
        const rangeTxt = `${formatDateTimeAnchored(shiftObj.loginIso, shiftObj.shiftDate)} to ${formatDateTimeAnchored(endIso, shiftObj.shiftDate)}`;
        showToast(`Time ${pad2(hVal)}:${pad2(mVal)} ${curAmPm} is outside your shift span (${rangeTxt}).`, { variant: "shake" });
        restoreLast();
        return;
      }
      lastValidIso = resolved;
      const p2 = isoTo12Parts(resolved, shiftObj.shiftDate);
      hInp.value = pad2(p2.h12);
      mInp.value = pad2(p2.minute);
      curAmPm = p2.ampm;
      apBtn.textContent = p2.ampm;
      nextBadge.classList.toggle("hidden", !p2.isNextDay);
      if (typeof onValidChange === "function") onValidChange(resolved);
    }

    function restoreLast() {
      const prev = isoTo12Parts(lastValidIso, shiftObj.shiftDate);
      hInp.value = pad2(prev.h12);
      mInp.value = pad2(prev.minute);
      curAmPm = prev.ampm;
      apBtn.textContent = prev.ampm;
      nextBadge.classList.toggle("hidden", !prev.isNextDay);
    }

    hInp.onchange = commitCandidate;
    mInp.onchange = commitCandidate;
    hInp.onfocus = () => hInp.select();
    mInp.onfocus = () => mInp.select();
    apBtn.onclick = () => {
      curAmPm = curAmPm === "AM" ? "PM" : "AM";
      apBtn.textContent = curAmPm;
      commitCandidate();
    };

    box.append(hInp, sep, mInp, apBtn, nextBadge);
    return box;
  }

  // Render Google Avatar with referrerpolicy="no-referrer" + initials fallback
  function renderAvatarHtml(userObj, sizeCls = "") {
    const name = (userObj && userObj.name) || "U";
    const parts = name.trim().split(/\s+/);
    const initials = ((parts[0] ? parts[0][0] : "U") + (parts[1] ? parts[1][0] : "")).toUpperCase();
    const url = userObj && userObj.avatarUrl;
    if (url) {
      return `<div class="avatar ${sizeCls}">
        <img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer"
             onerror="this.style.display='none';this.nextElementSibling.style.display='inline';" />
        <span style="display:none;">${escapeHtml(initials)}</span>
      </div>`;
    }
    return `<div class="avatar ${sizeCls}"><span>${escapeHtml(initials)}</span></div>`;
  }

  // ==========================================================================
  // 3-STATE CIRCUIT BREAKER, SWR CACHE & GOOGLE SHEETS API v4 ENGINE
  // ==========================================================================
  function updateSyncBadge(label, tone = "ok") {
    const pill = document.getElementById("btnSyncStatus");
    const txt = document.getElementById("lblSyncState");
    if (txt) txt.textContent = label;
    if (pill) {
      pill.classList.remove("warn", "danger");
      if (tone === "warn") pill.classList.add("warn");
      if (tone === "danger") pill.classList.add("danger");
    }
  }

  function checkCircuitBeforeCall() {
    const cb = state.circuit;
    if (cb.state === "OPEN") {
      const now = Date.now();
      if (now >= cb.nextAttemptEpoch) {
        cb.state = "HALF_OPEN";
        setDynamicIsland("Circuit Half-Open: probing Google Sheets API...", "amber", 3000);
      } else {
        const waitSec = Math.ceil((cb.nextAttemptEpoch - now) / 1000);
        const err = new Error(`Circuit Breaker cooling down (${waitSec}s remaining) to protect 60-user Sheets quota.`);
        err.isCircuitOpen = true;
        throw err;
      }
    }
  }

  function recordCircuitSuccess() {
    if (state.circuit.state !== "CLOSED" || state.circuit.failures > 0) {
      state.circuit.state = "CLOSED";
      state.circuit.failures = 0;
      state.circuit.nextAttemptEpoch = 0;
      updateSyncBadge("Synced", "ok");
    }
  }

  function recordCircuitFailure(status) {
    if (status !== 429 && status < 500) return;
    const cb = state.circuit;
    cb.failures += 1;
    const threshold = Number(CFG.CIRCUIT_BREAKER_THRESHOLD) || 3;
    if (cb.failures >= threshold || status === 429) {
      const baseCool = Number(CFG.CIRCUIT_BREAKER_COOLDOWN_MS) || 18000;
      const jitter = Math.floor(Math.random() * 2500);
      cb.state = "OPEN";
      cb.nextAttemptEpoch = Date.now() + baseCool + jitter;
      updateSyncBadge("Quota Guard", "warn");
      setDynamicIsland("High 60-user traffic: Circuit Breaker buffering writes safely for 18s", "amber", 6500);
    }
  }

  function refreshAccessToken(interactive = false) {
    return new Promise((resolve, reject) => {
      if (state.mode === "demo") return resolve("DEMO_TOKEN");
      if (!state.tokenClient) {
        return reject(new Error("Google Identity Services SDK is still loading. Refresh the page."));
      }
      state.tokenClient.callback = (resp) => {
        if (resp.error) {
          if (!interactive) {
            state.tokenClient.requestAccessToken({ prompt: "select_account" });
            return;
          }
          reject(new Error(resp.error_description || resp.error));
          return;
        }
        state.accessToken = resp.access_token;
        state.tokenExpiry = Date.now() + ((Number(resp.expires_in) || 3500) - 180) * 1000;
        showDiagnostic(null);
        resolve(state.accessToken);
      };
      state.tokenClient.requestAccessToken({ prompt: interactive ? "select_account" : "" });
    });
  }

  async function ensureValidToken() {
    if (state.mode === "demo") return "DEMO_TOKEN";
    if (state.accessToken && Date.now() < state.tokenExpiry) return state.accessToken;
    return refreshAccessToken(false);
  }

  async function sheetsFetch(endpoint, options = {}, attempt = 0) {
    checkCircuitBeforeCall();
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

    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const delay = (950 * Math.pow(2, attempt)) + Math.floor(Math.random() * 800);
      await new Promise(r => setTimeout(r, delay));
      return sheetsFetch(endpoint, options, attempt + 1);
    }

    if (res.status === 401 && attempt === 0) {
      await refreshAccessToken(false);
      return sheetsFetch(endpoint, options, attempt + 1);
    }

    if (!res.ok) {
      recordCircuitFailure(res.status);
      let detail = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        detail = (j.error && j.error.message) || detail;
      } catch (_) {}
      const err = new Error(detail);
      err.status = res.status;
      throw err;
    }

    recordCircuitSuccess();
    return res.json();
  }

  // Diagnostic Error Helper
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
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <strong style="font-size:0.92rem;color:var(--amber-400);">${escapeHtml(diag.title)}</strong>
          <button type="button" class="btn btn-sm btn-ghost" id="${containerId}_close">Dismiss</button>
        </div>
        <div style="font-size:0.83rem;color:var(--text-secondary);margin-top:5px;">
          <strong>Location:</strong> ${escapeHtml(diag.where)} &nbsp;|&nbsp;
          <strong>Cause:</strong> ${escapeHtml(diag.reason)}
        </div>
        ${stepsHtml ? `<ol style="margin:8px 0 10px;padding-left:18px;font-size:0.82rem;color:var(--text-secondary);">${stepsHtml}</ol>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;" id="${containerId}_acts"></div>
      </div>
    `;
    const cls = document.getElementById(`${containerId}_close`);
    if (cls) cls.onclick = () => area.classList.add("hidden");
    const acts = document.getElementById(`${containerId}_acts`);
    (diag.actions || []).forEach(a => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm " + (a.primary ? "btn-amber" : "");
      b.textContent = a.label;
      b.onclick = a.onClick;
      acts.appendChild(b);
    });
  }

  function diagnoseApiError(err, where) {
    if (err && err.isCircuitOpen) {
      return {
        title: "Quota Circuit Breaker Active — Changes Queued Locally",
        where,
        reason: err.message,
        steps: ["Your timer and edits are saved locally and sync automatically once cooldown ends."],
        actions: [{ label: "Probe Sync Now", primary: true, onClick: () => { state.circuit.nextAttemptEpoch = 0; syncAllFromSheets({ force: true }); } }]
      };
    }
    const st = err && err.status;
    const msg = (err && err.message) || String(err);

    if (!navigator.onLine || msg.includes("Failed to fetch")) {
      return {
        title: "Offline Mode — Queued in Browser Storage",
        where,
        reason: "Network connection interrupted while contacting Google Sheets.",
        steps: ["Continue working normally; queued logs flush automatically as soon as Wi-Fi returns."],
        actions: [{ label: "Retry Sync", primary: true, onClick: () => flushOfflineQueueAndSync() }]
      };
    }
    if (st === 400 && msg.toLowerCase().includes("range")) {
      return {
        title: "Initialize Google Sheet Tabs (1-Click Setup)",
        where,
        reason: "Connected to your Google Sheet, and the 7 workspace tabs need to be created.",
        steps: ["Click the button below once to create App_Config, Users, Attendance_Logs, Productivity_Logs, Roster_Entries, Tasks_Master & Leave_Requests."],
        actions: [{ label: "Initialize All 7 Sheet Tabs Now", primary: true, onClick: () => initializeGoogleSheetTabs() }]
      };
    }
    if (st === 403) {
      return {
        title: "Google Sheet Editor Access Needed (HTTP 403)",
        where,
        reason: `Account ${state.user ? state.user.email : ""} does not have Editor access on Sheet ${CFG.SPREADSHEET_ID}.`,
        steps: [
          "Open the Google Sheet as owner, click Share, add your team emails/group as Editor (uncheck Notify people), and click Retry."
        ],
        actions: [{ label: "Retry Sync", primary: true, onClick: () => syncAllFromSheets({ force: true }) }]
      };
    }
    if (st === 401) {
      return {
        title: "Google OAuth Token Expired (60-Min Session)",
        where,
        reason: "Google requires refreshing your browser access token after 1 hour. Active timers are untouched.",
        steps: ["Click Reconnect below to refresh your token in 1 click."],
        actions: [{ label: "Reconnect Google SSO", primary: true, onClick: () => refreshAccessToken(true) }]
      };
    }
    return {
      title: "Google Sheets Sync Notice",
      where,
      reason: msg,
      steps: ["Click Retry Sync or verify your network connection."],
      actions: [{ label: "Retry Sync", primary: true, onClick: () => syncAllFromSheets({ force: true }) }]
    };
  }

  // 1-Click Initializer / Non-Destructive Schema Upgrader
  async function initializeGoogleSheetTabs() {
    if (state.mode === "demo") {
      showToast("Sandbox database is ready.");
      return;
    }
    const prog = showToast("Creating 7 Google Sheet tabs...", { variant: "progress", progressPct: 25 });
    try {
      const meta = await sheetsFetch("?fields=sheets.properties.title");
      const existing = new Set((meta.sheets || []).map(s => s.properties.title));
      const addReqs = [];
      Object.keys(SHEET_SCHEMA).forEach(tab => {
        if (!existing.has(tab)) addReqs.push({ addSheet: { properties: { title: tab } } });
      });
      if (addReqs.length) {
        await sheetsFetch(":batchUpdate", { method: "POST", body: JSON.stringify({ requests: addReqs }) });
      }
      if (prog) prog.setProgress(65, "Writing headers & QnT seed roster...");

      const payload = Object.entries(SHEET_SCHEMA).map(([tab, cols]) => ({
        range: `${tab}!A1`,
        values: [cols]
      }));

      // Only seed Users & Tasks_Master if empty
      if (!state.users.length) {
        const seedU = buildSeedUsers();
        payload.push({
          range: "Users!A1",
          values: [SHEET_SCHEMA.Users].concat(
            seedU.map(u => [u.email, u.name, u.process, u.role, u.shiftName, u.shiftStart, u.shiftEnd, u.woffPreset, u.status, u.avatarUrl || ""])
          )
        });
      }
      if (!state.tasksMaster.length) {
        payload.push({
          range: "Tasks_Master!A1",
          values: [SHEET_SCHEMA.Tasks_Master].concat(
            (DEF.defaultTasks || []).map(t => [t.name, String(!!t.countable), String(!!t.isBreakTask), "system"])
          )
        });
      }

      await sheetsFetch("/values:batchUpdate", {
        method: "POST",
        body: JSON.stringify({ valueInputOption: "RAW", data: payload })
      });

      if (prog) { prog.setProgress(100, "Database initialized!"); setTimeout(() => prog.close(), 700); }
      showDiagnostic(null);
      await syncAllFromSheets({ force: true });
    } catch (err) {
      if (prog) prog.close();
      showDiagnostic(diagnoseApiError(err, "Initialize Google Sheet Tabs"));
    }
  }

  function buildSeedUsers() {
    const list = (DEF.seedMembers || []).map(m => ({ ...m }));
    if (state.user && !list.some(u => u.email === state.user.email)) {
      list.unshift({
        email: state.user.email,
        name: state.user.name,
        process: (DEF.processes && DEF.processes[0]) || "VXO US Attribution",
        role: isAdminEmail(state.user.email) ? "admin" : "employee",
        shiftName: "General",
        shiftStart: "11:00",
        shiftEnd: "20:00",
        woffPreset: "Sat-Sun",
        status: "active",
        avatarUrl: state.user.avatarUrl || ""
      });
    }
    return list;
  }

  // Coalesced SWR Batch Loader (1 single API read call for all 7 tabs!)
  async function syncAllFromSheets(opts = {}) {
    const force = !!opts.force;
    const showSkel = !!opts.showSkeleton;

    if (state.mode === "demo") {
      loadDemoDb();
      reconcileSignedInUser();
      triggerViewRender();
      return;
    }

    // SWR Cache Hit: Skip network read if within TTL and not forced
    const ttl = Number(CFG.CACHE_TTL_MS) || 90000;
    if (!force && state.lastSyncEpoch > 0 && (Date.now() - state.lastSyncEpoch < ttl)) {
      return;
    }

    // Request Coalescing: Share in-flight promise across rapid clicks
    if (state.inflightSyncPromise) return state.inflightSyncPromise;

    const skel = document.getElementById("workspaceSkeleton");
    if (showSkel && skel) skel.classList.remove("hidden");
    updateSyncBadge("Syncing...", "warn");
    setDynamicIsland("Syncing workspace with Google Sheets...", "teal");

    state.inflightSyncPromise = (async () => {
      try {
        const ranges = Object.keys(SHEET_SCHEMA)
          .map(t => `ranges=${encodeURIComponent(t + "!A1:R6000")}`)
          .join("&");
        const resp = await sheetsFetch(`/values:batchGet?${ranges}`);
        const vr = resp.valueRanges || [];
        const byTab = {};
        Object.keys(SHEET_SCHEMA).forEach((t, i) => {
          byTab[t] = (vr[i] && vr[i].values) || [];
        });

        hydrateStateFromTables(byTab);
        state.lastSyncEpoch = Date.now();
        saveLocal("swr_snapshot", {
          ts: state.lastSyncEpoch,
          settings: state.settings,
          lockedMonths: state.lockedMonths,
          users: state.users,
          attendanceLogs: state.attendanceLogs,
          productivityLogs: state.productivityLogs,
          rosterEntries: state.rosterEntries,
          tasksMaster: state.tasksMaster,
          leaveRequests: state.leaveRequests
        });

        await reconcileSignedInUserAndAvatar();
        showDiagnostic(null);
        updateSyncBadge("Synced", "ok");
        setDynamicIsland("Synced with Google Sheets", "teal", 2200);
        renderTopChrome();
        triggerViewRender();
      } catch (err) {
        updateSyncBadge("Sync Notice", "danger");
        showDiagnostic(diagnoseApiError(err, "Batch Read (SWR Loader)"));
      } finally {
        state.inflightSyncPromise = null;
        if (skel) skel.classList.add("hidden");
      }
    })();

    return state.inflightSyncPromise;
  }

  function hydrateStateFromTables(byTab) {
    // 1. App_Config (Settings + Locked Months + Private Sheet-Stored AI Key)
    const mergedSettings = JSON.parse(JSON.stringify(DEF));
    const locks = {};
    let aiKey = "";
    (byTab.App_Config || []).slice(1).forEach(r => {
      const k = r[0];
      const v = r[1];
      if (!k || v == null) return;
      if (k === "ai_api_key") {
        aiKey = String(v).trim();
        return;
      }
      const parsed = safeJsonParse(v, null);
      if (parsed && k === "settings_override") Object.assign(mergedSettings, parsed);
      if (parsed && k === "locked_months") Object.assign(locks, parsed);
    });
    state.settings = mergedSettings;
    state.lockedMonths = locks;
    if (aiKey) state.privateAiKey = aiKey;

    // 2. Users (Includes Avatar_URL col J)
    const uRows = (byTab.Users || []).slice(1).filter(r => r[0]);
    state.users = uRows.length
      ? uRows.map((r, idx) => ({
          _rowNumber: idx + 2,
          email: String(r[0]).trim().toLowerCase(),
          name: r[1] || r[0],
          process: r[2] || mergedSettings.processes[0],
          role: isAdminEmail(r[0]) ? "admin" : (r[3] || "employee").toLowerCase(),
          shiftName: r[4] || "General",
          shiftStart: r[5] || "11:00",
          shiftEnd: r[6] || "20:00",
          woffPreset: r[7] || "Sat-Sun",
          status: r[8] || "active",
          avatarUrl: r[9] || ""
        }))
      : buildSeedUsers();

    // 3. Attendance_Logs (Track exact row number for 1-call PUT updates!)
    const rowMap = {};
    state.attendanceLogs = (byTab.Attendance_Logs || []).slice(1).map((r, idx) => {
      if (!r[0]) return null;
      const rowNum = idx + 2;
      rowMap[r[0]] = rowNum;
      return {
        _rowNumber: rowNum,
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
      };
    }).filter(Boolean);
    state.attendanceRowMap = rowMap;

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
      const e = {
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
      rMap[`${e.email}|${e.date}`] = e;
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

  // Targeted 1-Call Write for Attendance (Captures updatedRange row number on append!)
  async function writeAttendanceRecord(rec) {
    const idx = state.attendanceLogs.findIndex(a => a.shiftId === rec.shiftId);
    if (idx >= 0) {
      rec._rowNumber = state.attendanceLogs[idx]._rowNumber;
      state.attendanceLogs[idx] = rec;
    } else {
      state.attendanceLogs.push(rec);
    }

    if (state.mode === "demo") {
      persistDemoDb();
      broadcastSync("data");
      return;
    }

    const rowValues = [[
      rec.shiftId, rec.shiftDate, rec.email, rec.name, rec.process, rec.workMode,
      rec.loginIso, rec.logoutIso || "", rec.autoCapped ? "TRUE" : "FALSE",
      JSON.stringify(rec.breakIntervals || []),
      rec.liveBreakMin || 0, rec.manualBreakMin || 0, rec.totalShiftMin || 0,
      rec.lateReason || "", rec.breakReason || "", rec.tasksSubmitted ? "TRUE" : "FALSE",
      rec.updatedBy || (state.user ? state.user.email : "")
    ]];

    try {
      let knownRow = rec._rowNumber || state.attendanceRowMap[rec.shiftId];
      if (!knownRow) {
        const appResp = await sheetsFetch(
          `/values/${encodeURIComponent("Attendance_Logs!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: JSON.stringify({ values: rowValues }) }
        );
        const updRange = appResp && appResp.updates && appResp.updates.updatedRange;
        const m = updRange && updRange.match(/!A(\d+):/);
        if (m) {
          knownRow = Number(m[1]);
          rec._rowNumber = knownRow;
          state.attendanceRowMap[rec.shiftId] = knownRow;
        }
      } else {
        await sheetsFetch(
          `/values/${encodeURIComponent(`Attendance_Logs!A${knownRow}:Q${knownRow}`)}?valueInputOption=RAW`,
          { method: "PUT", body: JSON.stringify({ values: rowValues }) }
        );
      }
      updateSyncBadge("Synced", "ok");
      broadcastSync("data");
    } catch (err) {
      enqueueOffline({ type: "attendance", payload: rec });
      showDiagnostic(diagnoseApiError(err, "Write Attendance Record"));
    }
  }

  async function appendProductivityRows(rows) {
    rows.forEach(r => state.productivityLogs.push(r));
    if (state.mode === "demo") {
      persistDemoDb();
      broadcastSync("data");
      return;
    }
    const values = rows.map(r => [
      r.taskId, r.shiftId, r.shiftDate, r.email, r.name, r.process,
      r.taskName, r.startIso, r.endIso, r.durationMin,
      r.productionCount === "" ? "" : r.productionCount,
      r.isBreakTask ? "TRUE" : "FALSE", r.remarks || ""
    ]);
    try {
      await sheetsFetch(
        `/values/${encodeURIComponent("Productivity_Logs!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: "POST", body: JSON.stringify({ values }) }
      );
      broadcastSync("data");
    } catch (err) {
      enqueueOffline({ type: "productivity", payload: rows });
      showDiagnostic(diagnoseApiError(err, "Write Production Tasks"));
    }
  }

  // Targeted Batch Roster Upsert (Updates existing rows in-place & appends only new keys — NEVER clears the whole tab!)
  async function upsertRosterBatch(entries) {
    const prog = entries.length > 5
      ? showToast(`Syncing ${entries.length} roster dates...`, { variant: "progress", progressPct: 30 })
      : null;

    const toPut = [];
    const toAppend = [];

    entries.forEach(e => {
      const key = `${e.email}|${e.date}`;
      const existing = state.rosterEntries[key];
      const rowArr = [
        key, e.monthKey || e.date.slice(0, 7), e.date, e.email, e.name, e.process,
        e.statusCode, e.shiftName, e.shiftStart, e.shiftEnd, e.updatedBy || state.user.email
      ];
      if (existing && existing._rowNumber) {
        e._rowNumber = existing._rowNumber;
        toPut.push({ range: `Roster_Entries!A${existing._rowNumber}:K${existing._rowNumber}`, values: [rowArr] });
      } else {
        toAppend.push({ entry: e, rowArr });
      }
      state.rosterEntries[key] = e;
    });

    if (state.mode === "demo") {
      if (prog) { prog.setProgress(100, "Roster saved!"); setTimeout(() => prog.close(), 500); }
      persistDemoDb();
      broadcastSync("data");
      return;
    }

    try {
      if (toPut.length) {
        await sheetsFetch("/values:batchUpdate", {
          method: "POST",
          body: JSON.stringify({ valueInputOption: "RAW", data: toPut })
        });
      }
      if (prog) prog.setProgress(75);
      if (toAppend.length) {
        const appResp = await sheetsFetch(
          `/values/${encodeURIComponent("Roster_Entries!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: JSON.stringify({ values: toAppend.map(x => x.rowArr) }) }
        );
        const updRange = appResp && appResp.updates && appResp.updates.updatedRange;
        const m = updRange && updRange.match(/!A(\d+):/);
        if (m) {
          const startRow = Number(m[1]);
          toAppend.forEach((item, idx) => { item.entry._rowNumber = startRow + idx; });
        }
      }
      if (prog) { prog.setProgress(100, "Roster synced to Google Sheets!"); setTimeout(() => prog.close(), 650); }
      broadcastSync("data");
    } catch (err) {
      if (prog) prog.close();
      showDiagnostic(diagnoseApiError(err, "Batch Roster Sync"));
    }
  }

  async function saveFullTab(tabName, headerArr, rowArrays, whereLabel) {
    if (state.mode === "demo") {
      persistDemoDb();
      broadcastSync("data");
      return;
    }
    try {
      await sheetsFetch(`/values/${encodeURIComponent(tabName + "!A1:Z6000")}:clear`, { method: "POST", body: "{}" });
      await sheetsFetch(`/values/${encodeURIComponent(tabName + "!A1")}?valueInputOption=RAW`, {
        method: "PUT",
        body: JSON.stringify({ values: [headerArr].concat(rowArrays) })
      });
      broadcastSync("data");
    } catch (err) {
      showDiagnostic(diagnoseApiError(err, whereLabel || `Save ${tabName}`));
    }
  }

  async function saveConfigAndAiKeyToSheets() {
    if (state.mode === "demo") {
      saveLocal("demo_ai_key", state.privateAiKey);
      persistDemoDb();
      renderTopChrome();
      return;
    }
    const nowIso = new Date().toISOString();
    const who = state.user ? state.user.email : "admin";
    const rows = [
      ["settings_override", JSON.stringify(state.settings), nowIso, who],
      ["locked_months", JSON.stringify(state.lockedMonths), nowIso, who],
      ["ai_api_key", state.privateAiKey || "", nowIso, who]
    ];
    await saveFullTab("App_Config", SHEET_SCHEMA.App_Config, rows, "Save Workspace Configuration");
    renderTopChrome();
  }

  async function persistUsersDirectory() {
    const rows = state.users.map((u, idx) => {
      u._rowNumber = idx + 2;
      return [
        u.email, u.name, u.process, u.role, u.shiftName,
        u.shiftStart, u.shiftEnd, u.woffPreset, u.status, u.avatarUrl || ""
      ];
    });
    await saveFullTab("Users", SHEET_SCHEMA.Users, rows, "Save Team Directory");
  }

  function enqueueOffline(item) {
    state.offlineQueue.push(item);
    saveLocal("offline_queue", state.offlineQueue);
    updateSyncBadge(`Queued (${state.offlineQueue.length})`, "warn");
  }

  async function flushOfflineQueueAndSync() {
    flushPendingUndoSync();
    const q = loadLocal("offline_queue", []);
    if (q.length && state.mode === "sso") {
      state.offlineQueue = [];
      saveLocal("offline_queue", []);
      for (const item of q) {
        if (item.type === "attendance") await writeAttendanceRecord(item.payload);
        if (item.type === "productivity") await appendProductivityRows(item.payload);
      }
    }
    await syncAllFromSheets({ force: true });
  }

  // ==========================================================================
  // MULTI-SESSION NIGHT-SHIFT ENGINE (FIXES 7PM->4AM LOGOUT THEN 7PM SAME-DAY!)
  // ==========================================================================
  function getUserShiftsOnDate(email, dateStr) {
    const lower = email.toLowerCase();
    return state.attendanceLogs.filter(a => a.email === lower && a.shiftDate === dateStr);
  }

  function getAutoCapMs() {
    return Number((state.settings && state.settings.autoLogoutHours) || 10) * 3600000;
  }

  function evaluateRetroactiveAutoCap() {
    const sh = state.activeShift;
    if (!sh || (sh.phase !== "WORKING" && sh.phase !== "ON_BREAK")) return;
    const loginMs = new Date(sh.loginIso).getTime();
    const capMs = getAutoCapMs();
    if (Date.now() - loginMs >= capMs) {
      const capEpoch = loginMs + capMs;
      (sh.breakIntervals || []).forEach(b => {
        if (!b.end || b.end > capEpoch) b.end = capEpoch;
      });
      sh.phase = "AUTO_CAPPED";
      sh.autoCapped = true;
      sh.cappedLogoutIso = new Date(capEpoch).toISOString();
      persistUserShiftState();
    }
  }

  function computeShiftMetrics(sh, refNow = Date.now()) {
    if (!sh) return { grossMs: 0, breakMs: 0, netMs: 0, currentBreakMs: 0 };
    const loginMs = new Date(sh.loginIso).getTime();
    const capEpoch = loginMs + getAutoCapMs();
    let endMs = refNow;
    if (sh.logoutIso) endMs = new Date(sh.logoutIso).getTime();
    else if (sh.cappedLogoutIso) endMs = new Date(sh.cappedLogoutIso).getTime();
    else if (endMs > capEpoch) endMs = capEpoch;

    const grossMs = Math.max(0, endMs - loginMs);
    let breakMs = 0;
    let currentBreakMs = 0;
    (sh.breakIntervals || []).forEach(b => {
      const bs = Number(b.start);
      const be = b.end ? Math.min(Number(b.end), endMs) : endMs;
      const d = Math.max(0, be - bs);
      breakMs += d;
      if (!b.end && sh.phase === "ON_BREAK") currentBreakMs = d;
    });
    return { grossMs, breakMs, netMs: Math.max(0, grossMs - breakMs), currentBreakMs };
  }

  function persistUserShiftState() {
    if (!state.user) return;
    const em = state.user.email;
    saveLocal(`activeShift_${em}`, state.activeShift);
    saveLocal(`pendingShifts_${em}`, state.pendingTaskShifts);
    saveLocal(`drafts_${em}`, state.draftsByShiftId);
    broadcastSync("shift");
  }

  function startShiftClockLoop() {
    if (clockInterval) clearInterval(clockInterval);
    clockInterval = setInterval(() => {
      if (!state.activeShift) return;
      if (state.activeShift.phase === "WORKING" || state.activeShift.phase === "ON_BREAK") {
        const before = state.activeShift.phase;
        evaluateRetroactiveAutoCap();
        if (state.activeShift.phase !== before) {
          triggerViewRender();
          return;
        }
        updateLiveTrackerDomDigits();
        updateDynamicIslandMiniTimer();
      }
    }, 1000);
  }

  function updateLiveTrackerDomDigits() {
    const sh = state.activeShift;
    if (!sh) return;
    const m = computeShiftMetrics(sh);
    const targetHrs = sh.targetHours || Number(state.settings.standardShiftHours || 9);
    const targetMs = targetHrs * 3600000;
    const pct = Math.min(100, (m.grossMs / targetMs) * 100);

    const gEl = document.getElementById("liveGrossClock");
    const nEl = document.getElementById("liveNetClock");
    const bEl = document.getElementById("liveBreakClock");
    const cEl = document.getElementById("liveCountdownClock");
    const curBEl = document.getElementById("liveActiveBreakClock");
    const barEl = document.getElementById("liveShiftBarFill");

    if (gEl) gEl.textContent = formatHMS(m.grossMs);
    if (nEl) nEl.textContent = formatHMS(m.netMs);
    if (bEl) bEl.textContent = formatHMS(m.breakMs);
    if (cEl) {
      cEl.textContent = m.grossMs > targetMs
        ? `+${formatHMS(m.grossMs - targetMs)} OT`
        : formatHMS(Math.max(0, targetMs - m.grossMs));
    }
    if (curBEl && sh.phase === "ON_BREAK") curBEl.textContent = formatHMS(m.currentBreakMs);
    if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
  }

  // Shift Lifecycle Actions with 10-Second Undo Support!
  function startNewShiftLogin(workMode = "WFH") {
    if (state.activeShift) {
      showToast("You already have an open shift running.", { variant: "shake" });
      return;
    }
    const prevSnapshot = null;
    const now = new Date();
    const shiftDate = getTodayDateStr(now); // Strictly anchored to Login Calendar Date!
    const eff = getEffectiveRosterCell(state.user, shiftDate);
    const isHalf = (eff.statusCode || "").toLowerCase().includes("half");
    const targetHours = isHalf
      ? Number(state.settings.halfDayShiftHours || 4.5)
      : Number(state.settings.standardShiftHours || 9);

    // Count session number on this Shift_Date (supports multi-session same day without conflict)
    const existingTodayCount = getUserShiftsOnDate(state.user.email, shiftDate).length;

    const newShift = {
      shiftId: `${state.user.email}_${shiftDate}_s${existingTodayCount + 1}_${uid("sh")}`,
      shiftDate,
      email: state.user.email,
      name: state.user.name,
      process: eff.process || state.user.process,
      workMode,
      targetHours,
      phase: "WORKING",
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
    persistUserShiftState();
    triggerViewRender();

    scheduleUndoableAction({
      label: `Clocked in (${workMode}) for ${shiftDate}`,
      commitFn: () => writeAttendanceRecord(newShift),
      undoFn: () => {
        state.activeShift = prevSnapshot;
        state.attendanceLogs = state.attendanceLogs.filter(a => a.shiftId !== newShift.shiftId);
        persistUserShiftState();
        triggerViewRender();
      }
    });
  }

  function toggleShiftBreak() {
    const sh = state.activeShift;
    if (!sh) return;
    const snapshot = JSON.parse(JSON.stringify(sh));
    const now = Date.now();
    let msg = "";

    if (sh.phase === "WORKING") {
      sh.phase = "ON_BREAK";
      sh.breakIntervals.push({ start: now, end: null });
      msg = "Break started";
    } else if (sh.phase === "ON_BREAK") {
      sh.phase = "WORKING";
      const openB = sh.breakIntervals.find(b => !b.end);
      if (openB) openB.end = now;
      msg = "Break ended — shift resumed";
    } else {
      return;
    }

    sh.liveBreakMin = Math.round(computeShiftMetrics(sh).breakMs / 60000);
    persistUserShiftState();
    triggerViewRender();

    scheduleUndoableAction({
      label: msg,
      commitFn: () => writeAttendanceRecord(sh),
      undoFn: () => {
        state.activeShift = snapshot;
        persistUserShiftState();
        triggerViewRender();
      }
    });
  }

  function completeShiftLogout() {
    const sh = state.activeShift;
    if (!sh) return;
    const prevActiveSnapshot = JSON.parse(JSON.stringify(sh));
    const prevPendingSnapshot = JSON.parse(JSON.stringify(state.pendingTaskShifts));

    const now = Date.now();
    if (sh.phase === "AUTO_CAPPED") {
      sh.logoutIso = sh.cappedLogoutIso;
    } else {
      (sh.breakIntervals || []).forEach(b => { if (!b.end) b.end = now; });
      sh.logoutIso = new Date(now).toISOString();
    }

    const m = computeShiftMetrics(sh);
    sh.liveBreakMin = Math.round(m.breakMs / 60000);
    sh.totalShiftMin = Math.max(1, Math.round(m.grossMs / 60000));
    sh.phase = "CLOSED_AWAITING_TASKS";

    // Move closed shift into pendingTaskShifts & clear activeShift so user is NEVER blocked on future logins!
    state.pendingTaskShifts.unshift(sh);
    state.editingShiftId = sh.shiftId;
    state.activeShift = null;

    if (!state.draftsByShiftId[sh.shiftId]) {
      state.draftsByShiftId[sh.shiftId] = {
        tasks: [createDefaultTaskSlot(sh)],
        lateReason: "",
        breakReason: ""
      };
    }

    persistUserShiftState();
    triggerViewRender();

    scheduleUndoableAction({
      label: `Logged out of ${sh.shiftDate} shift — task builder unlocked`,
      commitFn: () => writeAttendanceRecord(sh),
      undoFn: () => {
        state.activeShift = prevActiveSnapshot;
        state.pendingTaskShifts = prevPendingSnapshot;
        state.editingShiftId = prevPendingSnapshot[0] ? prevPendingSnapshot[0].shiftId : null;
        persistUserShiftState();
        triggerViewRender();
      }
    });
  }

  function createDefaultTaskSlot(sh) {
    const defName = state.pinnedTasks[0] ||
      ((state.tasksMaster.find(t => !t.isBreakTask) || { name: "Creative Attribution" }).name);
    return {
      id: uid("slot"),
      taskName: defName,
      startIso: sh.loginIso,
      endIso: sh.logoutIso || new Date(new Date(sh.loginIso).getTime() + 3600000).toISOString(),
      productionCount: "",
      remarks: ""
    };
  }

  // ==========================================================================
  // ROSTER CELL EFFECTIVE RESOLUTION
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
    if (state.rosterEntries[key]) return state.rosterEntries[key];

    const hol = getHolidayMap()[dateStr];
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
        statusCode: "W-Off",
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

  function getStatusWeight(code) {
    if (!code) return 1;
    const s = code.toLowerCase();
    if (s === "1st half" || s === "2nd half") return 0.5;
    if (
      s === "w-off" || s === "wk-off" || s === "holiday" || s === "optional holiday" ||
      s.includes("leave")
    ) return 0;
    return 1;
  }

  function getStatusPillClass(code) {
    const s = (code || "").toLowerCase();
    if (s.includes("night")) return "st-night";
    if (s.includes("evening")) return "st-evening";
    if (s.includes("morning") || s.includes("noon")) return "st-morning";
    if (s === "w-off" || s === "wk-off") return "st-woff";
    if (s === "holiday" || s === "optional holiday") return "st-holiday";
    if (s === "holiday working") return "st-holwork";
    if (s === "1st half" || s === "2nd half") return "st-half";
    if (s.includes("leave")) return "st-leave";
    return "st-general";
  }

  // ==========================================================================
  // FREE AI COPILOT ENGINE (GEMINI / VERTEX AQ. / CHROME LOCAL AI + FALLBACK)
  // ==========================================================================
  async function callGeminiPrompt(promptText) {
    const key = (state.privateAiKey || loadLocal("demo_ai_key", "") || "").trim();
    const model = (state.settings && state.settings.aiModel) || "gemini-2.5-flash";

    // 1. Try Cloud Gemini / Vertex Express endpoint if Admin stored an AI key in App_Config
    if (key) {
      const endpoints = key.startsWith("AQ.")
        ? [
            `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
          ]
        : [
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
          ];

      for (const url of endpoints) {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: promptText }] }],
              generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
            })
          });
          if (res.ok) {
            const data = await res.json();
            const text = data && data.candidates && data.candidates[0] &&
              data.candidates[0].content && data.candidates[0].content.parts &&
              data.candidates[0].content.parts.map(p => p.text || "").join("");
            if (text) return { text: text.trim(), source: "Gemini Cloud AI" };
          }
        } catch (_) {}
      }
    }

    // 2. Try Chrome Built-in On-Device Gemini Nano (Free, Zero Key)
    try {
      if (window.LanguageModel && typeof window.LanguageModel.create === "function") {
        const session = await window.LanguageModel.create();
        const out = await session.prompt(promptText);
        if (out) return { text: String(out).trim(), source: "Chrome On-Device AI" };
      }
    } catch (_) {}

    return null;
  }

  // AI Feature 1: Member "Magic Task Fill" from natural sentence
  async function aiParseTaskSentence(sentence, sh) {
    const knownTasks = state.tasksMaster.map(t => t.name);
    const endIso = sh.logoutIso || sh.cappedLogoutIso || new Date().toISOString();
    const prompt = [
      "Extract work/break time slots from the employee's note as a pure JSON array.",
      `Shift Date: ${sh.shiftDate}. Allowed Shift Window: ${sh.loginIso} to ${endIso}.`,
      `Available Task Names: ${knownTasks.join(", ")}.`,
      "Each array item MUST have: {\"taskName\": string, \"startHHMM12\": \"HH:MM AM/PM\", \"endHHMM12\": \"HH:MM AM/PM\", \"productionCount\": number|\"\", \"remarks\": string}.",
      "Return ONLY valid JSON array, no markdown fences.",
      `Employee Note: ${sentence}`
    ].join("\n");

    const aiRes = await callGeminiPrompt(prompt);
    if (aiRes && aiRes.text) {
      const cleaned = aiRes.text.replace(/```json|```/g, "").trim();
      const parsed = safeJsonParse(cleaned, null);
      if (Array.isArray(parsed) && parsed.length) {
        const mapped = [];
        parsed.forEach(item => {
          const sIso = parse12StrInShift(item.startHHMM12, sh, endIso);
          const eIso = parse12StrInShift(item.endHHMM12, sh, endIso);
          if (sIso && eIso && new Date(eIso) > new Date(sIso)) {
            mapped.push({
              id: uid("slot"),
              taskName: matchClosestTaskName(item.taskName, knownTasks),
              startIso: sIso,
              endIso: eIso,
              productionCount: item.productionCount === "" || item.productionCount == null ? "" : Number(item.productionCount),
              remarks: item.remarks || ""
            });
          }
        });
        if (mapped.length) return { slots: mapped, source: aiRes.source };
      }
    }

    // Deterministic Local Smart Parser Fallback (Always works instantly!)
    return { slots: localSmartParseSentence(sentence, sh, endIso, knownTasks), source: "Smart Local Parser" };
  }

  function parse12StrInShift(str, sh, endIso) {
    if (!str) return null;
    const m = String(str).trim().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
    if (!m) return null;
    return resolveTimeInShift(sh.loginIso, endIso, Number(m[1]), Number(m[2] || 0), m[3].toUpperCase());
  }

  function matchClosestTaskName(raw, knownTasks) {
    if (!raw) return knownTasks[1] || "Creative Attribution";
    const q = raw.toLowerCase();
    if (q.includes("break") || q.includes("lunch") || q.includes("dinner")) {
      return (knownTasks.find(k => k.toLowerCase().includes("break")) || "Break (Forgot to punch)");
    }
    const exact = knownTasks.find(k => k.toLowerCase() === q);
    if (exact) return exact;
    const partial = knownTasks.find(k => k.toLowerCase().includes(q) || q.includes(k.toLowerCase().split(" ")[0]));
    return partial || raw.trim();
  }

  function localSmartParseSentence(sentence, sh, endIso, knownTasks) {
    const chunks = sentence.split(/,|;|\band\b/i).map(s => s.trim()).filter(Boolean);
    const out = [];
    chunks.forEach(ch => {
      const times = [...ch.matchAll(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)/gi)];
      if (times.length >= 2) {
        const sIso = resolveTimeInShift(sh.loginIso, endIso, Number(times[0][1]), Number(times[0][2] || 0), times[0][3]);
        const eIso = resolveTimeInShift(sh.loginIso, endIso, Number(times[1][1]), Number(times[1][2] || 0), times[1][3]);
        const cleanedText = ch.replace(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)/gi, "").replace(/\b(to|till|until|from|-)\b/gi, " ");
        const cntMatch = cleanedText.match(/\b(\d{1,5})\b/);
        const countVal = cntMatch ? Number(cntMatch[1]) : "";
        const nameGuess = cleanedText.replace(/\b\d+\b/g, "").trim();
        if (sIso && eIso && new Date(eIso) > new Date(sIso)) {
          out.push({
            id: uid("slot"),
            taskName: matchClosestTaskName(nameGuess, knownTasks),
            startIso: sIso,
            endIso: eIso,
            productionCount: countVal,
            remarks: ""
          });
        }
      }
    });
    return out;
  }

  // AI Feature 2: Admin Daily Executive Bandwidth & Production Brief
  async function aiGenerateAdminBrief(dateStr, summaryStats) {
    const prompt = [
      `Write a concise 4-bullet executive operational brief for MediaRadar QnT managers for ${dateStr}.`,
      "No emojis, no fluff — highlight staffing coverage %, processes under 80% coverage, leave/off headcount, logged production volume, and any overtime or extended breaks.",
      `Metrics JSON: ${JSON.stringify(summaryStats)}`
    ].join("\n");

    const aiRes = await callGeminiPrompt(prompt);
    if (aiRes && aiRes.text) {
      return { text: aiRes.text, source: aiRes.source };
    }

    // Crisp deterministic fallback brief
    const lowProcs = (summaryStats.processes || [])
      .filter(p => p.total > 0 && (p.working / p.total) < 0.75)
      .map(p => `${p.name} (${p.working}/${p.total})`);
    const lines = [
      `Coverage Overview (${dateStr}): ${summaryStats.workingHeads} of ${summaryStats.totalRostered} rostered associates scheduled active (${summaryStats.coveragePct}% net coverage), with ${summaryStats.leaveCount} on leave and ${summaryStats.woffCount} on W-Off/Holiday.`,
      `Live Floor Activity: ${summaryStats.clockedInCount} shift session(s) recorded on ${dateStr} across WFH/WFO, delivering ${summaryStats.totalProduction} countable production units.`,
      lowProcs.length
        ? `Bandwidth Watchlist: Lower headcount coverage noted in ${lowProcs.join(", ")} — consider cross-process balancing if queue volume spikes.`
        : `Bandwidth Health: All active QnT processes are operating at healthy staffing coverage above 75%.`,
      summaryStats.flaggedExceptions > 0
        ? `Exceptions Logged: ${summaryStats.flaggedExceptions} shift(s) recorded extended hours (>9h) or extended breaks (>60m) with explanations available in Member Dossiers.`
        : `Compliance Check: Zero unacknowledged 10h auto-caps or unexplained extended breaks on ${dateStr}.`
    ];
    return { text: lines.map(l => `• ${l}`).join("\n"), source: "Built-in Analytics Engine (Add AQ./Gemini key in Admin Config for generative AI)" };
  }

  // ==========================================================================
  // GOOGLE SSO AUTHENTICATION, AVATAR CAPTURE & DEMO SANDBOX
  // ==========================================================================
  function isAdminEmail(email) {
    if (!email) return false;
    const lower = String(email).trim().toLowerCase();
    return (CFG.SUPER_ADMIN_EMAILS || []).some(e => e.toLowerCase() === lower);
  }

  function startGoogleSignIn() {
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      showDiagnostic({
        title: "Google Identity Script Blocked",
        where: "Google SSO",
        reason: "accounts.google.com/gsi/client did not load (check ad-blocker or internet connection).",
        steps: ["Disable strict script-blocking extensions for this domain and reload."],
        actions: []
      }, "authDiagArea");
      return;
    }

    const cfg = {
      client_id: CFG.GOOGLE_CLIENT_ID,
      scope: "openid email profile https://www.googleapis.com/auth/spreadsheets",
      callback: async (resp) => {
        if (resp.error) {
          showDiagnostic({
            title: "Google Sign-In Interrupted",
            where: "OAuth 2.0 Authorization",
            reason: resp.error_description || resp.error,
            steps: [
              "Ensure https://aniketchatterjee777.github.io is listed under Authorized JavaScript origins in Google Cloud Console.",
              "If OAuth Audience is in Testing mode, ensure the signing-in email is listed under Test users (or click Publish app)."
            ],
            actions: []
          }, "authDiagArea");
          return;
        }
        state.mode = "sso";
        state.accessToken = resp.access_token;
        state.tokenExpiry = Date.now() + ((Number(resp.expires_in) || 3500) - 180) * 1000;
        await fetchGoogleUserInfoAndBoot();
      }
    };
    if (CFG.ALLOWED_COMPANY_DOMAIN) cfg.hd = CFG.ALLOWED_COMPANY_DOMAIN;
    state.tokenClient = window.google.accounts.oauth2.initTokenClient(cfg);
    state.tokenClient.requestAccessToken({ prompt: "select_account" });
  }

  async function fetchGoogleUserInfoAndBoot() {
    setBootSplashStage("Verifying Google profile & avatar...", true);
    try {
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${state.accessToken}` }
      });
      const info = await res.json();
      if (CFG.ALLOWED_COMPANY_DOMAIN && info.hd !== CFG.ALLOWED_COMPANY_DOMAIN) {
        hideBootSplash();
        showDiagnostic({
          title: "Company Domain Required",
          where: "Domain Check",
          reason: `${info.email} is outside @${CFG.ALLOWED_COMPANY_DOMAIN}.`,
          steps: [`Sign in using your @${CFG.ALLOWED_COMPANY_DOMAIN} Google account.`],
          actions: []
        }, "authDiagArea");
        return;
      }

      state.user = {
        email: String(info.email).toLowerCase(),
        name: info.name || info.email.split("@")[0],
        avatarUrl: info.picture || "",
        role: isAdminEmail(info.email) ? "admin" : "employee",
        process: "VXO US Attribution",
        shiftName: "General",
        shiftStart: "11:00",
        shiftEnd: "20:00",
        woffPreset: "Sat-Sun",
        status: "active"
      };

      // Hydrate instant SWR snapshot if available before live fetch
      const snap = loadLocal("swr_snapshot", null);
      if (snap && snap.users) {
        state.settings = snap.settings || state.settings;
        state.lockedMonths = snap.lockedMonths || {};
        state.users = snap.users;
        state.attendanceLogs = snap.attendanceLogs || [];
        state.productivityLogs = snap.productivityLogs || [];
        state.rosterEntries = snap.rosterEntries || {};
        state.tasksMaster = snap.tasksMaster || [];
        state.leaveRequests = snap.leaveRequests || [];
      }

      enterWorkspaceShell();
      setBootSplashStage("Syncing Google Sheets workspace...", true);
      await syncAllFromSheets({ force: true, showSkeleton: !snap });
      hideBootSplash();
    } catch (err) {
      hideBootSplash();
      showDiagnostic(diagnoseApiError(err, "Google Profile Lookup"), "authDiagArea");
    }
  }

  async function reconcileSignedInUserAndAvatar() {
    if (!state.user) return;
    const em = state.user.email.toLowerCase();
    const googlePic = state.user.avatarUrl || "";
    let existing = state.users.find(u => u.email === em);
    const adminRole = isAdminEmail(em) || (existing && existing.role === "admin");

    if (!existing) {
      existing = {
        email: em,
        name: state.user.name,
        process: state.settings.processes[0] || "VXO US Attribution",
        role: adminRole ? "admin" : "employee",
        shiftName: "General",
        shiftStart: "11:00",
        shiftEnd: "20:00",
        woffPreset: "Sat-Sun",
        status: "active",
        avatarUrl: googlePic
      };
      state.users.push(existing);
      if (state.mode === "sso") {
        try {
          await sheetsFetch(
            `/values/${encodeURIComponent("Users!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
            {
              method: "POST",
              body: JSON.stringify({
                values: [[existing.email, existing.name, existing.process, existing.role, existing.shiftName, existing.shiftStart, existing.shiftEnd, existing.woffPreset, existing.status, existing.avatarUrl]]
              })
            }
          );
        } catch (_) {}
      }
    } else {
      if (adminRole) existing.role = "admin";
      // Auto-sync fresh Google Profile Picture into Users tab Column J!
      if (googlePic && existing.avatarUrl !== googlePic) {
        existing.avatarUrl = googlePic;
        if (state.mode === "sso" && existing._rowNumber) {
          try {
            await sheetsFetch(
              `/values/${encodeURIComponent(`Users!J${existing._rowNumber}`)}?valueInputOption=RAW`,
              { method: "PUT", body: JSON.stringify({ values: [[googlePic]] }) }
            );
          } catch (_) {}
        }
      }
    }

    state.user = { ...existing };
    loadPerUserLocalShiftStates();
  }

  function reconcileSignedInUser() {
    if (!state.user) return;
    const em = state.user.email.toLowerCase();
    const ex = state.users.find(u => u.email === em);
    if (ex) {
      if (isAdminEmail(em)) ex.role = "admin";
      state.user = { ...ex };
    }
    loadPerUserLocalShiftStates();
  }

  function loadPerUserLocalShiftStates() {
    const em = state.user.email;
    state.pinnedTasks = loadLocal(`pins_${em}`, ["Creative Attribution", "VX0 Classification Audit"]);
    state.activeShift = loadLocal(`activeShift_${em}`, null);
    state.pendingTaskShifts = loadLocal(`pendingShifts_${em}`, []);
    state.draftsByShiftId = loadLocal(`drafts_${em}`, {});
    state.editingShiftId = state.pendingTaskShifts[0] ? state.pendingTaskShifts[0].shiftId : null;

    // Populate user defaults into My Roster planner
    state.myRosterUI.baseProcess = state.user.process;
    const matchedSh = (state.settings.shifts || DEF.shifts).find(s => s.name === state.user.shiftName);
    state.myRosterUI.baseShiftId = matchedSh ? matchedSh.id : "general";
    state.myRosterUI.baseStart = state.user.shiftStart || "11:00";
    state.myRosterUI.baseEnd = state.user.shiftEnd || "20:00";
    state.myRosterUI.baseWoff = state.user.woffPreset || "Sat-Sun";

    evaluateRetroactiveAutoCap();
  }

  // Interactive Local Demo Sandbox
  function loadDemoDb() {
    const saved = loadLocal("demo_db_v2", null);
    state.privateAiKey = loadLocal("demo_ai_key", "");
    if (saved) {
      state.settings = saved.settings || JSON.parse(JSON.stringify(DEF));
      state.lockedMonths = saved.lockedMonths || {};
      state.users = saved.users || buildSeedUsers();
      state.attendanceLogs = saved.attendanceLogs || [];
      state.productivityLogs = saved.productivityLogs || [];
      state.rosterEntries = saved.rosterEntries || {};
      state.tasksMaster = saved.tasksMaster || JSON.parse(JSON.stringify(DEF.defaultTasks || []));
      state.leaveRequests = saved.leaveRequests || [];
      return;
    }

    state.settings = JSON.parse(JSON.stringify(DEF));
    state.lockedMonths = {};
    state.users = buildSeedUsers();
    state.tasksMaster = JSON.parse(JSON.stringify(DEF.defaultTasks || []));
    state.rosterEntries = {};
    state.leaveRequests = [];

    const today = getTodayDateStr();
    const yesterday = addDaysStr(today, -1);

    // Seed realistic multi-process logs including a 7PM->4AM Night Shift on yesterday!
    const aniket = state.users.find(u => u.email === "aniket.chatterjee@mediaradar.com") || state.users[0];
    state.attendanceLogs = [
      {
        shiftId: `night_demo_${yesterday}`,
        shiftDate: yesterday,
        email: aniket.email,
        name: aniket.name,
        process: aniket.process,
        workMode: "WFH",
        loginIso: `${yesterday}T19:00:00`,
        logoutIso: `${today}T04:00:00`,
        autoCapped: false,
        breakIntervals: [{ start: new Date(`${yesterday}T23:15:00`).getTime(), end: new Date(`${yesterday}T23:55:00`).getTime() }],
        liveBreakMin: 40,
        manualBreakMin: 0,
        totalShiftMin: 540,
        lateReason: "",
        breakReason: "",
        tasksSubmitted: true,
        updatedBy: aniket.email
      }
    ];

    state.users.slice(0, 14).forEach((u, i) => {
      if (u.email === aniket.email) return;
      const loginDt = new Date();
      loginDt.setHours(11, (i * 4) % 45, 0, 0);
      const done = i % 3 === 0;
      const outDt = done ? new Date(loginDt.getTime() + 9 * 3600000) : null;
      const sid = `demo_${i}_${today}`;
      state.attendanceLogs.push({
        shiftId: sid,
        shiftDate: today,
        email: u.email,
        name: u.name,
        process: u.process,
        workMode: i % 3 === 0 ? "WFO" : "WFH",
        loginIso: loginDt.toISOString(),
        logoutIso: outDt ? outDt.toISOString() : "",
        autoCapped: false,
        breakIntervals: i === 2 ? [{ start: Date.now() - 18 * 60000, end: null }] : [],
        liveBreakMin: i === 2 ? 18 : 35,
        manualBreakMin: 0,
        totalShiftMin: done ? 540 : 0,
        lateReason: "",
        breakReason: "",
        tasksSubmitted: done,
        updatedBy: u.email
      });
      if (done) {
        state.productivityLogs.push({
          taskId: uid("pt"),
          shiftId: sid,
          shiftDate: today,
          email: u.email,
          name: u.name,
          process: u.process,
          taskName: "Creative Attribution",
          startIso: loginDt.toISOString(),
          endIso: outDt.toISOString(),
          durationMin: 505,
          productionCount: 118 + i * 9,
          isBreakTask: false,
          remarks: "Priority queue completed"
        });
      }
    });

    persistDemoDb();
  }

  function persistDemoDb() {
    saveLocal("demo_db_v2", {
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

  function startDemoMode(role) {
    state.mode = "demo";
    loadDemoDb();
    const chosen = role === "admin"
      ? (state.users.find(u => u.email === "aniket.chatterjee@mediaradar.com") || state.users[0])
      : (state.users.find(u => u.role === "employee") || state.users[4]);
    state.user = { ...chosen, role };
    reconcileSignedInUser();
    enterWorkspaceShell();
    triggerViewRender();
  }

  // ==========================================================================
  // SHELL CHROME, DRAWER & BOOT INITIALIZATION
  // ==========================================================================
  function setBootSplashStage(msg, show = false) {
    const sp = document.getElementById("bootSplash");
    const st = document.getElementById("bootStageText");
    if (st) st.textContent = msg;
    if (sp && show) sp.classList.remove("fade-out");
  }

  function hideBootSplash() {
    const sp = document.getElementById("bootSplash");
    if (sp) sp.classList.add("fade-out");
  }

  function enterWorkspaceShell() {
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("appShell").classList.remove("hidden");
    renderTopChrome();
    startShiftClockLoop();
  }

  function renderTopChrome() {
    const s = state.settings || DEF;
    document.title = `${s.appName || "QnT Attendance & Roster"} — MediaRadar`;

    const tTitle = document.getElementById("topBrandTitle");
    if (tTitle) tTitle.textContent = s.appName || "QnT Attendance & Roster";
    const aTitle = document.getElementById("authAppName");
    if (aTitle) aTitle.textContent = s.appName || "QnT Attendance & Roster";
    const aSub = document.getElementById("authAppSub");
    if (aSub) aSub.textContent = s.appSubtitle || "";

    const mLbl = document.getElementById("lblActiveMonth");
    if (mLbl) mLbl.textContent = formatMonthLabel(state.activeMonthKey);

    const ann = document.getElementById("announceStrip");
    if (ann) {
      ann.textContent = s.announcement || "";
      ann.classList.toggle("hidden", !s.announcement);
    }

    if (state.user) {
      const isAdmin = state.user.role === "admin";
      const sub = document.getElementById("topUserSubline");
      if (sub) sub.textContent = `${formatMonthLabel(state.activeMonthKey)} | ${state.user.email}`;

      const avHost = document.getElementById("topUserAvatar");
      if (avHost) avHost.outerHTML = renderAvatarHtml(state.user, "").replace('class="avatar "', 'id="topUserAvatar" class="avatar"');

      const nm = document.getElementById("topUserNameShort");
      if (nm) nm.textContent = state.user.name;

      const rl = document.getElementById("topUserRoleTag");
      if (rl) rl.textContent = isAdmin ? "ADMIN" : "MEMBER";

      document.getElementById("navAdminBtn").classList.toggle("hidden", !isAdmin);
      document.getElementById("btnAdminConfigTop").classList.toggle("hidden", !isAdmin);

      const sheetLink = document.getElementById("btnOpenSheetLink");
      if (sheetLink) {
        sheetLink.classList.toggle("hidden", !isAdmin || !CFG.SPREADSHEET_ID);
        sheetLink.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(CFG.SPREADSHEET_ID)}/edit`;
      }

      const pend = state.leaveRequests.filter(r => r.status === "PENDING").length;
      const badge = document.getElementById("navPendingBadge");
      if (badge) {
        badge.textContent = String(pend);
        badge.classList.toggle("hidden", pend === 0);
      }
    }
  }

  function openDrawer({ title, subtitle, bodyHtml, footerButtons = [] }) {
    document.getElementById("drawerTitle").textContent = title || "Details";
    document.getElementById("drawerSubtitle").textContent = subtitle || "";
    document.getElementById("drawerBody").innerHTML = bodyHtml || "";
    const foot = document.getElementById("drawerFooter");
    foot.innerHTML = "";
    footerButtons.forEach(b => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn " + (b.primary ? "btn-amber" : b.teal ? "btn-teal" : "");
      btn.textContent = b.label;
      btn.onclick = b.onClick;
      foot.appendChild(btn);
    });
    document.getElementById("drawerBackdrop").classList.add("open");
    document.getElementById("drawerPanel").classList.add("open");
  }

  function closeDrawer() {
    document.getElementById("drawerBackdrop").classList.remove("open");
    document.getElementById("drawerPanel").classList.remove("open");
  }

  function switchActiveView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll("#primaryNav .seg-tab").forEach(b => {
      b.classList.toggle("active", b.dataset.view === viewName);
    });
    document.querySelectorAll(".ws-view").forEach(sec => sec.classList.add("hidden"));
    const target = document.getElementById(`view-${viewName}`);
    if (target) {
      target.classList.remove("hidden");
      target.classList.remove("view-animate");
      void target.offsetWidth;
      target.classList.add("view-animate");
    }
    triggerViewRender();
  }

  function triggerViewRender() {
    if (window.QNT_VIEWS && typeof window.QNT_VIEWS.renderCurrent === "function") {
      window.QNT_VIEWS.renderCurrent();
    }
  }

  function bootCore() {
    const savedTheme = loadLocal("theme", "dark");
    applyThemeAttr(savedTheme);
    attachSpecularGlassTracking();

    if (CFG.ENABLE_DEMO_MODE === false) {
      const dw = document.getElementById("demoAccessWrap");
      if (dw) dw.classList.add("hidden");
    }

    // Close open dropdowns on outside click / Escape
    document.addEventListener("click", () => {
      document.querySelectorAll(".cselect.open").forEach(x => x.classList.remove("open"));
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".cselect.open").forEach(x => x.classList.remove("open"));
        closeDrawer();
        if (state.adminUI.focusedProcess) {
          state.adminUI.focusedProcess = null;
          state.adminUI.expandedMemberEmail = null;
          triggerViewRender();
        }
      }
    });

    // Dynamic Island scroll mini-clock
    window.addEventListener("scroll", updateDynamicIslandMiniTimer, { passive: true });

    // Immediate Undo Buffer flush if user closes/refreshes tab during 10s window
    window.addEventListener("pagehide", flushPendingUndoSync);
    window.addEventListener("beforeunload", flushPendingUndoSync);

    // Visibility-aware SWR refresh & online auto-flush
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.user && state.mode === "sso") {
        syncAllFromSheets({ force: false });
      }
    });
    window.addEventListener("online", () => {
      setDynamicIsland("Connection restored — syncing queued records...", "teal", 3200);
      flushOfflineQueueAndSync();
    });

    if ("BroadcastChannel" in window) {
      bcChannel = new BroadcastChannel(CHANNEL_NAME);
      bcChannel.onmessage = (ev) => {
        if (!state.user) return;
        if (ev.data && ev.data.topic === "shift") {
          loadPerUserLocalShiftStates();
          triggerViewRender();
        } else if (ev.data && ev.data.topic === "data" && state.mode === "demo") {
          loadDemoDb();
          triggerViewRender();
        }
      };
    }

    // Wire Header & Auth Buttons
    document.getElementById("btnGoogleSignIn").onclick = startGoogleSignIn;
    document.getElementById("btnDemoAdmin").onclick = () => startDemoMode("admin");
    document.getElementById("btnDemoMember").onclick = () => startDemoMode("employee");
    document.getElementById("authThemeToggle").onclick = (ev) => toggleThemeWithCircularWipe(ev);
    document.querySelectorAll("#themeSegBar [data-settheme]").forEach(btn => {
      btn.onclick = (ev) => toggleThemeWithCircularWipe(ev, btn.dataset.settheme);
    });

    document.getElementById("btnMonthPrev").onclick = () => {
      state.activeMonthKey = stepMonthKey(state.activeMonthKey, -1);
      state.myRosterUI.selectedDates.clear();
      renderTopChrome();
      triggerViewRender();
    };
    document.getElementById("btnMonthNext").onclick = () => {
      state.activeMonthKey = stepMonthKey(state.activeMonthKey, 1);
      state.myRosterUI.selectedDates.clear();
      renderTopChrome();
      triggerViewRender();
    };

    document.querySelectorAll("#primaryNav .seg-tab").forEach(btn => {
      btn.onclick = () => switchActiveView(btn.dataset.view);
    });

    document.getElementById("btnSyncStatus").onclick = () => flushOfflineQueueAndSync();
    document.getElementById("btnCloseDrawer").onclick = closeDrawer;
    document.getElementById("drawerBackdrop").onclick = closeDrawer;

    document.getElementById("btnAdminConfigTop").onclick = () => {
      if (window.QNT_VIEWS && window.QNT_VIEWS.openAdminConfigurationDrawer) {
        window.QNT_VIEWS.openAdminConfigurationDrawer();
      }
    };

    document.getElementById("btnSignOut").onclick = () => {
      flushPendingUndoSync();
      state.user = null;
      state.accessToken = null;
      document.getElementById("appShell").classList.add("hidden");
      document.getElementById("authScreen").classList.remove("hidden");
    };

    renderTopChrome();
    setTimeout(hideBootSplash, 340);
  }

  document.addEventListener("DOMContentLoaded", bootCore);

  // Export clean API for Part 5 (app-views.js)
  window.QNT_CORE = {
    CFG, DEF, SHEET_SCHEMA, state,
    pad2, getTodayDateStr, addDaysStr, stepMonthKey, formatMonthLabel, getMonthDays, enumerateDateRange,
    formatHMS, formatHMFromMin, format24To12, formatTimeShort, formatDateTimeAnchored, isoTo12Parts,
    resolveTimeInShift, escapeHtml, uid,
    saveLocal, loadLocal, broadcastSync,
    setDynamicIsland, showToast, scheduleUndoableAction, flushPendingUndoSync,
    createCustomSelect, createExactTimePicker, renderAvatarHtml,
    syncAllFromSheets, initializeGoogleSheetTabs, writeAttendanceRecord, appendProductivityRows,
    upsertRosterBatch, saveFullTab, saveConfigAndAiKeyToSheets, persistUsersDirectory,
    getUserShiftsOnDate, computeShiftMetrics, persistUserShiftState,
    startNewShiftLogin, toggleShiftBreak, completeShiftLogout, createDefaultTaskSlot,
    getHolidayMap, getEffectiveRosterCell, getStatusWeight, getStatusPillClass,
    aiParseTaskSentence, aiGenerateAdminBrief,
    openDrawer, closeDrawer, switchActiveView, renderTopChrome
  };
})();
