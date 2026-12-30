/**
 * ============================================================================
 * MEDIARADAR QnT WORKSPACE v2 — PART 5: INTERACTIVE VIEWS (app-views.js)
 * ============================================================================
 * Renders all 5 workspace views & Admin Configuration / AI Vault Drawer:
 * 1. Live Tracker + Exact-Minute (4:06 PM -> 5:57 PM) Post-Logout Task Builder
 *    + AI Magic Task Fill + Multi-Session Night-Shift Support
 * 2. My Roster & Leaves (1. Base Setup -> 2. Leaves & Holidays -> 3. Shift Override
 *    + Interactive 7-Column MON-SUN Monthly Calendar)
 * 3. Team Roster (Read-Only Sticky Matrix for All Associates)
 * 4. My Logs (Read-Only Personal Attendance, Production & Optional Holiday Stats)
 * 5. Admin View (Interactive Process Bifurcation with Focus-Blur, Granular Member
 *    Dossier & Any-Date Override, Click-to-Edit Matrix, 15th-14th NSA/OT/HW, AI Brief)
 * ============================================================================
 */
(function () {
  "use strict";

  const C = window.QNT_CORE;
  if (!C) {
    console.error("QNT_CORE must load before app-views.js");
    return;
  }
  const { state, DEF, SHEET_SCHEMA } = C;

  // ==========================================================================
  // MASTER VIEW ROUTER
  // ==========================================================================
  function renderCurrent() {
    if (!state.user) return;
    if (state.activeView === "tracker") renderTrackerView();
    else if (state.activeView === "myroster") renderMyRosterView();
    else if (state.activeView === "teamroster") renderTeamRosterView();
    else if (state.activeView === "mylogs") renderMyLogsView();
    else if (state.activeView === "admin") renderAdminView();
  }

  // ==========================================================================
  // VIEW 1: LIVE TRACKER & EXACT-MINUTE POST-LOGOUT PRODUCTION BUILDER
  // ==========================================================================
  function renderTrackerView() {
    const host = document.getElementById("view-tracker");
    if (!host || !state.user) return;

    const s = state.settings || DEF;
    const todayStr = C.getTodayDateStr();
    const sh = state.activeShift;
    const displayDate = sh ? sh.shiftDate : todayStr;
    const effRoster = C.getEffectiveRosterCell(state.user, displayDate);
    const hol = C.getHolidayMap()[displayDate];

    const isWorking = sh && sh.phase === "WORKING";
    const isOnBreak = sh && sh.phase === "ON_BREAK";
    const isAutoCapped = sh && sh.phase === "AUTO_CAPPED";
    const metrics = C.computeShiftMetrics(sh);

    const targetHrs = (sh && sh.targetHours) ||
      ((effRoster.statusCode || "").toLowerCase().includes("half")
        ? Number(s.halfDayShiftHours || 4.5)
        : Number(s.standardShiftHours || 9));
    const targetMs = targetHrs * 3600000;
    const pct = sh ? Math.min(100, (metrics.grossMs / targetMs) * 100) : 0;

    let badgeLabel = "Ready for Shift Login";
    let pulseCls = "idle";
    if (isWorking) { badgeLabel = `Active Shift (${sh.workMode})`; pulseCls = ""; }
    if (isOnBreak) { badgeLabel = "Break in Progress"; pulseCls = "amber"; }
    if (isAutoCapped) { badgeLabel = `Auto-Capped at ${s.autoLogoutHours || 10}h — Confirm Logout`; pulseCls = "amber"; }

    // Today's completed sessions (shows e.g. if user had an earlier session or yesterday's 4AM logout)
    const todaySessions = C.getUserShiftsOnDate(state.user.email, todayStr);

    // Non-blocking Pending Task Shifts switcher (Never blocks starting a new 7PM login!)
    const pendingList = state.pendingTaskShifts || [];
    if (pendingList.length && (!state.editingShiftId || !pendingList.some(p => p.shiftId === state.editingShiftId))) {
      state.editingShiftId = pendingList[0].shiftId;
    }
    const editingShift = pendingList.find(p => p.shiftId === state.editingShiftId) || null;

    const pendingBannerHtml = pendingList.length > 0
      ? `<div class="pending-shift-banner">
           <div>
             <div style="font-weight:700;font-size:0.9rem;">
               ${pendingList.length === 1
                 ? `Shift Closed (${C.escapeHtml(pendingList[0].shiftDate)}) — Allocate Tasks & Production Below`
                 : `${pendingList.length} Closed Shifts Awaiting Task Allocation`}
             </div>
             <div style="font-size:0.79rem;color:var(--text-secondary);margin-top:2px;">
               You can still start a new shift anytime without lockout. Select a closed shift below to submit its exact-minute task breakdown.
             </div>
           </div>
           ${pendingList.length > 1 ? `
             <div style="display:flex;gap:6px;flex-wrap:wrap;">
               ${pendingList.map(ps => `
                 <button type="button" class="btn btn-sm ${ps.shiftId === state.editingShiftId ? "btn-amber" : ""}" data-pickpending="${C.escapeHtml(ps.shiftId)}">
                   ${C.escapeHtml(ps.shiftDate)} (${C.escapeHtml(C.formatDateTimeAnchored(ps.loginIso, ps.shiftDate))})
                 </button>
               `).join("")}
             </div>
           ` : ""}
         </div>`
      : "";

    const offDayNoticeHtml = (!sh && C.getStatusWeight(effRoster.statusCode) === 0)
      ? `<div class="diag-banner" style="border-left-color:var(--teal-500);border-color:var(--teal-border);">
           <div style="font-size:0.84rem;">
             <strong>Roster Notice:</strong> Today (${C.escapeHtml(displayDate)}) is scheduled as
             <strong>${C.escapeHtml(effRoster.statusCode)}</strong>${hol ? ` — ${C.escapeHtml(hol.name)}` : ""}.
             Clocking in remains unlocked and records Holiday / W-Off Working automatically.
           </div>
         </div>`
      : "";

    let activeBreakBoxHtml = "";
    if (isOnBreak) {
      const openB = (sh.breakIntervals || []).find(b => !b.end);
      const stTime = openB ? C.formatTimeShort(new Date(openB.start).toISOString()) : "—";
      activeBreakBoxHtml = `
        <div style="margin-top:12px;padding:11px 14px;border-radius:var(--radius-sm);background:var(--amber-soft);border:1px solid var(--amber-border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:0.74rem;font-weight:700;color:var(--amber-400);text-transform:uppercase;">Break Started at ${C.escapeHtml(stTime)}</div>
            <div style="font-size:0.8rem;color:var(--text-secondary);">Breaks above ${s.maxBreakMinutes || 60}m remain flexible — add a brief reason on task submit.</div>
          </div>
          <div id="liveActiveBreakClock" class="mono" style="font-size:1.35rem;font-weight:700;color:var(--amber-400);">${C.formatHMS(metrics.currentBreakMs)}</div>
        </div>
      `;
    }

    const autoCapBoxHtml = isAutoCapped
      ? `<div class="diag-banner" style="margin-top:14px;">
           <div style="font-weight:700;font-size:0.9rem;color:var(--amber-400);">
             ${s.autoLogoutHours || 10}-Hour Shift Limit Reached (Internal Auto-Logout)
           </div>
           <div style="font-size:0.82rem;color:var(--text-secondary);margin-top:5px;">
             Your shift from <strong>${C.escapeHtml(C.formatDateTimeAnchored(sh.loginIso, sh.shiftDate))}</strong> crossed ${s.autoLogoutHours || 10} hours and was internally capped at
             <strong>${C.escapeHtml(C.formatDateTimeAnchored(sh.cappedLogoutIso, sh.shiftDate))}</strong>.
             Click <strong>Confirm Logout &amp; Unlock Tasks</strong> to close this session properly before logging in again.
           </div>
           <div style="margin-top:10px;">
             <button type="button" class="btn btn-amber" id="btnConfirmAutoCapLogout">Confirm Logout &amp; Unlock Tasks</button>
           </div>
         </div>`
      : "";

    host.innerHTML = `
      ${pendingBannerHtml}
      ${offDayNoticeHtml}

      <div class="tracker-grid">
        <!-- LEFT: LIVE SHIFT & BREAK CLOCK -->
        <div class="glass-card" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <span class="status-badge">
                <span class="live-pulse ${pulseCls}"></span>
                <span>${C.escapeHtml(badgeLabel)}</span>
              </span>
              <span class="mono" style="font-size:0.78rem;color:var(--text-secondary);">
                Shift Date: <strong>${C.escapeHtml(displayDate)}</strong>
              </span>
            </div>

            <div id="liveGrossClock" class="clock-readout">${C.formatHMS(metrics.grossMs)}</div>

            <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:0.82rem;color:var(--text-secondary);margin-bottom:10px;">
              <span>Login: <strong class="mono">${sh ? C.escapeHtml(C.formatDateTimeAnchored(sh.loginIso, sh.shiftDate)) : "—"}</strong></span>
              <span>Logout: <strong class="mono">${sh && (sh.logoutIso || sh.cappedLogoutIso) ? C.escapeHtml(C.formatDateTimeAnchored(sh.logoutIso || sh.cappedLogoutIso, sh.shiftDate)) : "—"}</strong></span>
              <span>Target: <strong class="mono">${targetHrs}h</strong></span>
            </div>

            <div class="bar-track">
              <div id="liveShiftBarFill" class="${isOnBreak ? "bar-fill-amber" : "bar-fill-teal"}" style="width:${pct.toFixed(1)}%;"></div>
            </div>

            <div class="grid-3" style="margin-top:14px;">
              <div class="kpi-card" style="padding:11px 13px;">
                <div class="kpi-label">Net Active Time</div>
                <div id="liveNetClock" class="mono" style="font-size:1.18rem;font-weight:700;margin-top:3px;color:var(--teal-400);">${C.formatHMS(metrics.netMs)}</div>
              </div>
              <div class="kpi-card" style="padding:11px 13px;">
                <div class="kpi-label">Live Break Time</div>
                <div id="liveBreakClock" class="mono" style="font-size:1.18rem;font-weight:700;margin-top:3px;color:var(--amber-400);">${C.formatHMS(metrics.breakMs)}</div>
              </div>
              <div class="kpi-card" style="padding:11px 13px;">
                <div class="kpi-label">${metrics.grossMs > targetMs ? "Overtime" : "Shift Countdown"}</div>
                <div id="liveCountdownClock" class="mono" style="font-size:1.18rem;font-weight:700;margin-top:3px;">
                  ${metrics.grossMs > targetMs ? "+" + C.formatHMS(metrics.grossMs - targetMs) + " OT" : C.formatHMS(Math.max(0, targetMs - metrics.grossMs))}
                </div>
              </div>
            </div>

            ${activeBreakBoxHtml}
            ${autoCapBoxHtml}
          </div>

          <div style="margin-top:20px;padding-top:15px;border-top:1px solid var(--border-glass);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            ${!sh ? `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;width:100%;">
                ${s.enableWfoToggle !== false ? `
                  <div class="seg-nav seg-nav-compact" id="loginModeSeg">
                    <button type="button" class="seg-tab active" data-wmode="WFH">WFH</button>
                    <button type="button" class="seg-tab" data-wmode="WFO">WFO (Office)</button>
                  </div>
                ` : `<div></div>`}
                <button type="button" class="btn btn-amber btn-lg" id="btnStartShift">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  <span>Start Shift Login</span>
                </button>
              </div>
            ` : ""}

            ${(isWorking || isOnBreak) ? `
              <div style="display:flex;gap:10px;flex-wrap:wrap;width:100%;">
                <button type="button" class="btn ${isOnBreak ? "btn-teal" : ""} btn-lg" id="btnToggleBreak" style="flex:1;">
                  <span>${isOnBreak ? "End Break & Resume Shift" : "Take Break"}</span>
                </button>
                <button type="button" class="btn btn-amber btn-lg" id="btnEndShift" style="flex:1;">
                  <span>Logout &amp; Unlock Tasks</span>
                </button>
              </div>
            ` : ""}
          </div>
        </div>

        <!-- RIGHT: ROSTER SYNC, PROFILE CARD & BREAK / SESSION TIMELINE -->
        <div class="glass-card" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div class="card-head-row">
              <div style="display:flex;align-items:center;gap:11px;">
                ${C.renderAvatarHtml(state.user, "md")}
                <div>
                  <h3 class="card-title">Welcome, ${C.escapeHtml(state.user.name.split(" ")[0])}</h3>
                  <p class="card-sub">Synced with Roster &amp; Overnight Shift Anchor (${C.escapeHtml(displayDate)})</p>
                </div>
              </div>
              <span class="st-pill ${C.getStatusPillClass(effRoster.statusCode)}">${C.escapeHtml(effRoster.statusCode)}</span>
            </div>

            <div class="grid-2" style="margin-bottom:14px;">
              <div class="kpi-card" style="padding:11px 13px;">
                <div class="kpi-label">MR QnT Process</div>
                <div style="font-weight:700;font-size:0.92rem;margin-top:3px;">${C.escapeHtml(effRoster.process || state.user.process)}</div>
              </div>
              <div class="kpi-card" style="padding:11px 13px;">
                <div class="kpi-label">Scheduled Shift (IST)</div>
                <div class="mono" style="font-weight:700;font-size:0.9rem;margin-top:3px;">
                  ${C.escapeHtml(C.format24To12(effRoster.shiftStart))} - ${C.escapeHtml(C.format24To12(effRoster.shiftEnd))}
                </div>
              </div>
            </div>

            <div class="field-label"><span>Break Intervals (Current Session)</span></div>
            <div style="display:flex;flex-direction:column;gap:5px;margin-bottom:12px;">
              ${(!sh || !sh.breakIntervals || !sh.breakIntervals.length)
                ? `<div style="padding:10px 12px;border-radius:var(--radius-sm);background:var(--bg-subtle);font-size:0.81rem;color:var(--text-secondary);">
                     No live break punched yet. Forgot to punch a break? You can log Break as an activity after logout.
                   </div>`
                : sh.breakIntervals.map((b, idx) => {
                    const st = C.formatTimeShort(new Date(b.start).toISOString());
                    const en = b.end ? C.formatTimeShort(new Date(b.end).toISOString()) : "Active";
                    const mins = Math.round(((b.end || Date.now()) - b.start) / 60000);
                    return `<div style="display:flex;justify-content:space-between;padding:7px 11px;border-radius:var(--radius-xs);background:var(--bg-subtle);font-size:0.82rem;">
                              <span>Break #${idx + 1}: ${C.escapeHtml(st)} to ${C.escapeHtml(en)}</span>
                              <strong class="mono">${mins}m</strong>
                            </div>`;
                  }).join("")}
            </div>

            ${todaySessions.length > 0 ? `
              <div class="field-label"><span>Sessions Recorded Under ${C.escapeHtml(todayStr)} (${todaySessions.length})</span></div>
              <div style="display:flex;flex-direction:column;gap:4px;">
                ${todaySessions.map((sItem, idx) => `
                  <div class="mono" style="font-size:0.77rem;padding:6px 10px;border-radius:var(--radius-xs);background:var(--bg-subtle);display:flex;justify-content:space-between;">
                    <span>#${idx + 1} · ${C.escapeHtml(C.formatDateTimeAnchored(sItem.loginIso, sItem.shiftDate))} → ${sItem.logoutIso ? C.escapeHtml(C.formatDateTimeAnchored(sItem.logoutIso, sItem.shiftDate)) : "Running"}</span>
                    <span>${sItem.tasksSubmitted ? "Tasks Logged" : "Open"}</span>
                  </div>
                `).join("")}
              </div>
            ` : ""}
          </div>

          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-glass);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:0.76rem;color:var(--text-muted);">
            <span>10s Undo active on Login, Break &amp; Logout</span>
            ${state.mode === "demo" ? `<button type="button" class="btn btn-sm" id="btnDemoSim10h">Simulate 10h Auto-Cap</button>` : ""}
          </div>
        </div>
      </div>

      <!-- BOTTOM: FROSTED POST-LOGOUT EXACT-MINUTE WORK ALLOCATION & PRODUCTION BUILDER -->
      <div class="frosted-stage ${editingShift ? "" : "locked"}">
        <div class="frosted-lock-layer">
          <div class="lock-card">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="color:var(--amber-400);margin-bottom:6px;">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
            <div style="font-weight:700;font-size:0.98rem;">Task &amp; Production Allocation Unlocks After Logout</div>
            <p style="font-size:0.82rem;color:var(--text-secondary);margin:6px 0 0;line-height:1.5;">
              Once you click <strong>Logout</strong>, this panel unblurs so you can pick exact start/end minutes (such as 04:06 PM to 05:57 PM), use AI Magic Fill, and enter countable production units.
            </p>
          </div>
        </div>

        <div class="frosted-stage-body glass-card" id="postLogoutBuilderHost"></div>
      </div>
    `;

    // Wire pending shift selector buttons
    host.querySelectorAll("[data-pickpending]").forEach(b => {
      b.onclick = () => {
        state.editingShiftId = b.dataset.pickpending;
        renderTrackerView();
      };
    });

    // Wire WFH / WFO mode toggle & Start Shift Login
    let selectedMode = "WFH";
    const modeSeg = document.getElementById("loginModeSeg");
    if (modeSeg) {
      modeSeg.querySelectorAll("[data-wmode]").forEach(b => {
        b.onclick = () => {
          modeSeg.querySelectorAll("[data-wmode]").forEach(x => x.classList.remove("active"));
          b.classList.add("active");
          selectedMode = b.dataset.wmode;
        };
      });
    }

    const startBtn = document.getElementById("btnStartShift");
    if (startBtn) startBtn.onclick = () => C.startNewShiftLogin(selectedMode);

    const brkBtn = document.getElementById("btnToggleBreak");
    if (brkBtn) brkBtn.onclick = () => C.toggleShiftBreak();

    const endBtn = document.getElementById("btnEndShift");
    if (endBtn) endBtn.onclick = () => C.completeShiftLogout();

    const capBtn = document.getElementById("btnConfirmAutoCapLogout");
    if (capBtn) capBtn.onclick = () => C.completeShiftLogout();

    const simBtn = document.getElementById("btnDemoSim10h");
    if (simBtn) {
      simBtn.onclick = () => {
        const tenPlus = (Number(s.autoLogoutHours || 10) * 3600000) + 120000;
        if (!state.activeShift) {
          state.activeShift = {
            shiftId: `${state.user.email}_${todayStr}_sim_${C.uid("s")}`,
            shiftDate: todayStr,
            email: state.user.email,
            name: state.user.name,
            process: state.user.process,
            workMode: "WFH",
            targetHours: 9,
            phase: "AUTO_CAPPED",
            loginIso: new Date(Date.now() - tenPlus).toISOString(),
            cappedLogoutIso: new Date(Date.now() - 120000).toISOString(),
            logoutIso: "",
            autoCapped: true,
            breakIntervals: [],
            liveBreakMin: 0,
            manualBreakMin: 0,
            totalShiftMin: 600
          };
        } else {
          state.activeShift.loginIso = new Date(Date.now() - tenPlus).toISOString();
          state.activeShift.cappedLogoutIso = new Date(Date.now() - 120000).toISOString();
          state.activeShift.phase = "AUTO_CAPPED";
          state.activeShift.autoCapped = true;
        }
        C.persistUserShiftState();
        renderTrackerView();
      };
    }

    renderExactMinuteTaskBuilder(document.getElementById("postLogoutBuilderHost"), editingShift);
  }

  function renderExactMinuteTaskBuilder(container, editingShift) {
    if (!container) return;
    const s = state.settings || DEF;
    const previewShift = editingShift || {
      shiftId: "locked_preview",
      shiftDate: C.getTodayDateStr(),
      loginIso: new Date().toISOString(),
      logoutIso: new Date(Date.now() + 9 * 3600000).toISOString(),
      totalShiftMin: 540,
      liveBreakMin: 30,
      targetHours: 9
    };

    if (!state.draftsByShiftId[previewShift.shiftId]) {
      state.draftsByShiftId[previewShift.shiftId] = {
        tasks: [C.createDefaultTaskSlot(previewShift)],
        lateReason: "",
        breakReason: ""
      };
    }
    const draft = state.draftsByShiftId[previewShift.shiftId];

    // Calculate accounted work minutes & combined break minutes from exact ISO timestamps
    let manualBreakMin = 0;
    let accountedWorkMin = 0;
    draft.tasks.forEach(slot => {
      const dur = Math.max(0, Math.round((new Date(slot.endIso) - new Date(slot.startIso)) / 60000));
      const isBrk = (slot.taskName || "").toLowerCase().includes("break");
      if (isBrk) manualBreakMin += dur;
      else accountedWorkMin += dur;
    });

    const combinedBreakMin = (Number(previewShift.liveBreakMin) || 0) + manualBreakMin;
    const maxBreak = Number(s.maxBreakMinutes || 60);
    const targetMin = Math.round((previewShift.targetHours || s.standardShiftHours || 9) * 60);
    const netExpectedMin = Math.max(0, (previewShift.totalShiftMin || 0) - combinedBreakMin);

    const requiresBreakReason = combinedBreakMin > maxBreak;
    const requiresLateReason = (previewShift.totalShiftMin || 0) > (targetMin + 15);

    container.innerHTML = `
      <div class="card-head-row">
        <div>
          <h3 class="card-title">
            <span>Exact-Minute Work Allocation &amp; Production</span>
            <span class="st-pill st-general mono">${C.escapeHtml(previewShift.shiftDate)}</span>
          </h3>
          <p class="card-sub">
            Allowed Shift Span:
            <strong class="mono">${C.escapeHtml(C.formatDateTimeAnchored(previewShift.loginIso, previewShift.shiftDate))} to ${C.escapeHtml(C.formatDateTimeAnchored(previewShift.logoutIso, previewShift.shiftDate))}</strong>
            &nbsp;|&nbsp; Logged Work: <strong class="mono">${C.formatHMFromMin(accountedWorkMin)} / ${C.formatHMFromMin(netExpectedMin)}</strong>
            &nbsp;|&nbsp; Total Break: <strong class="mono">${combinedBreakMin}m</strong>
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btnCopyRecentTemplate">Copy Recent Tasks</button>
          <button type="button" class="btn btn-sm btn-teal" id="btnAddSlot">+ Add Time Slot</button>
        </div>
      </div>

      <!-- AI COPILOT: MAGIC FILL FROM ONE SENTENCE -->
      <div class="ai-magic-box">
        <div class="field-label" style="margin-bottom:6px;">
          <span style="color:var(--teal-300);font-weight:700;">AI Copilot — Magic Fill Exact-Minute Slots</span>
          <span style="font-size:0.71rem;color:var(--text-muted);">Supports exact minutes like 4:06 PM to 5:57 PM</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input type="text" id="inpAiSentence" class="input" style="flex:1;min-width:230px;"
                 placeholder="Example: VX0 Classification Audit 11:05 am to 3:18 pm 142, break 3:18 pm to 3:52 pm, Creative Attribution 3:52 pm to 5:57 pm 64" />
          <button type="button" class="btn btn-teal" id="btnRunAiFill">Auto-Fill Slots</button>
        </div>
      </div>

      <!-- PINNED FREQUENT TASKS BAR -->
      <div class="pin-chip-bar" id="pinnedBarMount"></div>

      <!-- EXACT-MINUTE TASK SLOTS -->
      <div id="taskSlotsMount" style="display:flex;flex-direction:column;gap:10px;"></div>

      <!-- CONDITIONAL EXTENDED BREAK (>60m) & EXTENDED SHIFT (>9h) REASON BOXES -->
      <div style="margin-top:14px;display:grid;gap:12px;">
        ${requiresBreakReason ? `
          <div style="padding:12px;border-radius:var(--radius-sm);background:var(--amber-soft);border:1px solid var(--amber-border);">
            <label class="field-label"><span>Extended Break Reason Required (Combined Break ${combinedBreakMin}m exceeds ${maxBreak}m)</span></label>
            <textarea id="txtBreakReason" class="textarea" placeholder="State the reason for extended break (e.g., medical appointment, power/internet outage)...">${C.escapeHtml(draft.breakReason || "")}</textarea>
          </div>
        ` : ""}
        ${requiresLateReason ? `
          <div style="padding:12px;border-radius:var(--radius-sm);background:var(--amber-soft);border:1px solid var(--amber-border);">
            <label class="field-label"><span>Extended Shift / Late Stay Reason Required (Logged ${C.formatHMFromMin(previewShift.totalShiftMin)} vs ${previewShift.targetHours || 9}h shift)</span></label>
            <textarea id="txtLateReason" class="textarea" placeholder="State what happened (e.g., priority release, volume spike, forgot to log out on time)...">${C.escapeHtml(draft.lateReason || "")}</textarea>
          </div>
        ` : ""}
      </div>

      <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border-glass);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <span class="mono" style="font-size:0.75rem;color:var(--text-muted);">Every keystroke auto-saves in local browser storage</span>
        <button type="button" class="btn btn-amber btn-lg" id="btnSubmitProduction">Submit Shift &amp; Production Log</button>
      </div>
    `;

    // Pinned chips
    const pinMount = container.querySelector("#pinnedBarMount");
    if (state.pinnedTasks.length) {
      const lbl = document.createElement("span");
      lbl.style.cssText = "font-size:0.74rem;font-weight:700;color:var(--text-secondary);margin-right:4px;";
      lbl.textContent = "Pinned Tasks:";
      pinMount.appendChild(lbl);

      state.pinnedTasks.forEach(tName => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "pin-chip";
        chip.textContent = tName;
        chip.onclick = () => {
          const lastSlot = draft.tasks[draft.tasks.length - 1];
          const nextStart = lastSlot ? lastSlot.endIso : previewShift.loginIso;
          draft.tasks.push({
            id: C.uid("slot"),
            taskName: tName,
            startIso: nextStart,
            endIso: previewShift.logoutIso,
            productionCount: "",
            remarks: ""
          });
          C.persistUserShiftState();
          renderExactMinuteTaskBuilder(container, editingShift);
        };
        pinMount.appendChild(chip);
      });
    }

    // Mount task rows
    const slotsMount = container.querySelector("#taskSlotsMount");
    draft.tasks.forEach((slot, idx) => {
      const row = document.createElement("div");
      row.className = "task-row-grid";

      // 1. Task Dropdown (Search + Pin + Add Shared Task)
      const cTask = document.createElement("div");
      cTask.innerHTML = `<label class="field-label"><span>Task / Activity</span></label>`;
      const opts = state.tasksMaster.map(tm => ({
        value: tm.name,
        label: tm.name,
        pinned: state.pinnedTasks.includes(tm.name)
      }));
      if (slot.taskName && !opts.some(o => o.value === slot.taskName)) {
        opts.unshift({ value: slot.taskName, label: slot.taskName, pinned: false });
      }
      cTask.appendChild(C.createCustomSelect({
        options: opts,
        value: slot.taskName,
        searchable: true,
        searchPlaceholder: "Search or pin task...",
        allowPin: true,
        onPinToggle: (val) => {
          const pIdx = state.pinnedTasks.indexOf(val);
          if (pIdx >= 0) state.pinnedTasks.splice(pIdx, 1);
          else state.pinnedTasks.push(val);
          C.saveLocal(`pins_${state.user.email}`, state.pinnedTasks);
        },
        addLabel: "Add New Shared Task",
        onAddOption: () => openAddSharedTaskDrawer(slot, container, editingShift),
        onChange: (val) => {
          slot.taskName = val;
          C.persistUserShiftState();
          renderExactMinuteTaskBuilder(container, editingShift);
        }
      }));

      // 2. Exact-Minute Start Time Picker
      const cStart = document.createElement("div");
      cStart.innerHTML = `<label class="field-label"><span>Start (Exact Min)</span></label>`;
      cStart.appendChild(C.createExactTimePicker({
        isoValue: slot.startIso,
        shiftObj: previewShift,
        onValidChange: (newIso) => {
          slot.startIso = newIso;
          if (new Date(slot.endIso) <= new Date(newIso)) {
            const bumped = Math.min(new Date(previewShift.logoutIso).getTime(), new Date(newIso).getTime() + 15 * 60000);
            slot.endIso = new Date(bumped).toISOString();
          }
          C.persistUserShiftState();
          renderExactMinuteTaskBuilder(container, editingShift);
        }
      }));

      // 3. Exact-Minute End Time Picker
      const durMin = Math.max(0, Math.round((new Date(slot.endIso) - new Date(slot.startIso)) / 60000));
      const cEnd = document.createElement("div");
      cEnd.innerHTML = `<label class="field-label"><span>End (${durMin}m)</span></label>`;
      cEnd.appendChild(C.createExactTimePicker({
        isoValue: slot.endIso,
        shiftObj: previewShift,
        onValidChange: (newIso) => {
          slot.endIso = newIso;
          C.persistUserShiftState();
          renderExactMinuteTaskBuilder(container, editingShift);
        }
      }));

      // 4. Optional Production Count
      const isBreakTask = (slot.taskName || "").toLowerCase().includes("break");
      const cProd = document.createElement("div");
      cProd.innerHTML = `<label class="field-label"><span>Prod. Count</span></label>`;
      const pInp = document.createElement("input");
      pInp.type = "number";
      pInp.min = "0";
      pInp.className = "input mono";
      pInp.placeholder = isBreakTask ? "Break" : "Optional";
      pInp.disabled = isBreakTask;
      pInp.value = isBreakTask ? "" : (slot.productionCount === "" ? "" : slot.productionCount);
      pInp.oninput = () => {
        slot.productionCount = pInp.value === "" ? "" : Number(pInp.value);
        C.persistUserShiftState();
      };
      cProd.appendChild(pInp);

      // 5. Remarks
      const cRem = document.createElement("div");
      cRem.innerHTML = `<label class="field-label"><span>Remarks</span></label>`;
      const rInp = document.createElement("input");
      rInp.type = "text";
      rInp.className = "input";
      rInp.placeholder = "Optional note...";
      rInp.value = slot.remarks || "";
      rInp.oninput = () => {
        slot.remarks = rInp.value;
        C.persistUserShiftState();
      };
      cRem.appendChild(rInp);

      // 6. Remove Slot
      const cDel = document.createElement("div");
      const dBtn = document.createElement("button");
      dBtn.type = "button";
      dBtn.className = "btn btn-sm btn-ghost";
      dBtn.textContent = "Remove";
      dBtn.disabled = draft.tasks.length <= 1;
      dBtn.onclick = () => {
        draft.tasks.splice(idx, 1);
        C.persistUserShiftState();
        renderExactMinuteTaskBuilder(container, editingShift);
      };
      cDel.appendChild(dBtn);

      row.append(cTask, cStart, cEnd, cProd, cRem, cDel);
      slotsMount.appendChild(row);
    });

    // Reason auto-save
    const bTxt = container.querySelector("#txtBreakReason");
    if (bTxt) bTxt.oninput = () => { draft.breakReason = bTxt.value; C.persistUserShiftState(); };
    const lTxt = container.querySelector("#txtLateReason");
    if (lTxt) lTxt.oninput = () => { draft.lateReason = lTxt.value; C.persistUserShiftState(); };

    // Add Slot
    container.querySelector("#btnAddSlot").onclick = () => {
      const last = draft.tasks[draft.tasks.length - 1];
      const nextStart = last ? last.endIso : previewShift.loginIso;
      draft.tasks.push({
        id: C.uid("slot"),
        taskName: state.pinnedTasks[0] || "Creative Attribution",
        startIso: nextStart,
        endIso: previewShift.logoutIso,
        productionCount: "",
        remarks: ""
      });
      C.persistUserShiftState();
      renderExactMinuteTaskBuilder(container, editingShift);
    };

    // Copy Recent Template
    container.querySelector("#btnCopyRecentTemplate").onclick = () => {
      const recent = [...new Set(
        state.productivityLogs
          .filter(p => p.email === state.user.email && !p.isBreakTask)
          .map(p => p.taskName)
      )].slice(-3);
      if (!recent.length) {
        C.showToast("No prior submitted tasks found yet — pin your top tasks with the star icon.");
        return;
      }
      const startMs = new Date(previewShift.loginIso).getTime();
      const endMs = new Date(previewShift.logoutIso).getTime();
      const span = Math.max(60000, endMs - startMs);
      const step = Math.floor(span / recent.length);
      draft.tasks = recent.map((tName, i) => ({
        id: C.uid("slot"),
        taskName: tName,
        startIso: new Date(startMs + i * step).toISOString(),
        endIso: i === recent.length - 1 ? previewShift.logoutIso : new Date(startMs + (i + 1) * step).toISOString(),
        productionCount: "",
        remarks: ""
      }));
      C.persistUserShiftState();
      renderExactMinuteTaskBuilder(container, editingShift);
      C.showToast("Loaded your recent task template.");
    };

    // AI Magic Fill Handler
    container.querySelector("#btnRunAiFill").onclick = async () => {
      const sentence = (container.querySelector("#inpAiSentence").value || "").trim();
      if (!sentence) {
        C.showToast("Type a short line with task names and start/end times first.", { variant: "shake" });
        return;
      }
      const btn = container.querySelector("#btnRunAiFill");
      btn.disabled = true;
      btn.textContent = "Parsing...";
      try {
        const res = await C.aiParseTaskSentence(sentence, previewShift);
        if (res.slots && res.slots.length) {
          draft.tasks = res.slots;
          C.persistUserShiftState();
          renderExactMinuteTaskBuilder(container, editingShift);
          C.showToast(`Filled ${res.slots.length} slot(s) via ${res.source}.`, { variant: "sparkle" });
        } else {
          C.showToast("Could not match times inside your shift window — check AM/PM.", { variant: "shake" });
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "Auto-Fill Slots";
      }
    };

    // Submit Shift & Production Log
    container.querySelector("#btnSubmitProduction").onclick = () =>
      submitShiftProduction(editingShift, draft, requiresBreakReason, requiresLateReason, combinedBreakMin, manualBreakMin);
  }

  function openAddSharedTaskDrawer(targetSlot, builderContainer, editingShift) {
    C.openDrawer({
      title: "Add New Shared Task",
      subtitle: "Saved to Tasks_Master once — available for all associates without auto-refresh lag.",
      bodyHtml: `
        <div style="display:grid;gap:12px;">
          <div>
            <label class="field-label"><span>Task / Activity Name</span></label>
            <input id="inpNewSharedTask" type="text" class="input" placeholder="e.g., VX2 CTV Attribution QC" />
          </div>
          <div id="lblDupCheck" style="font-size:0.8rem;color:var(--text-secondary);"></div>
        </div>
      `,
      footerButtons: [
        { label: "Cancel", onClick: C.closeDrawer },
        {
          label: "Save Shared Task",
          primary: true,
          onClick: async () => {
            const name = (document.getElementById("inpNewSharedTask").value || "").trim();
            if (!name) return;
            const dup = state.tasksMaster.find(t => t.name.toLowerCase() === name.toLowerCase());
            if (dup) {
              targetSlot.taskName = dup.name;
              C.closeDrawer();
              C.persistUserShiftState();
              renderExactMinuteTaskBuilder(builderContainer, editingShift);
              return;
            }
            state.tasksMaster.push({ name, countable: true, isBreakTask: false });
            targetSlot.taskName = name;
            C.closeDrawer();
            C.persistUserShiftState();
            renderExactMinuteTaskBuilder(builderContainer, editingShift);
            await C.saveFullTab(
              "Tasks_Master",
              SHEET_SCHEMA.Tasks_Master,
              state.tasksMaster.map(t => [t.name, String(!!t.countable), String(!!t.isBreakTask), state.user.email]),
              "Add Shared Task"
            );
            C.showToast(`Added shared task "${name}".`);
          }
        }
      ]
    });

    const inp = document.getElementById("inpNewSharedTask");
    const msg = document.getElementById("lblDupCheck");
    if (inp && msg) {
      inp.focus();
      inp.oninput = () => {
        const q = inp.value.trim().toLowerCase();
        if (!q) { msg.textContent = ""; return; }
        const matches = state.tasksMaster.filter(t => t.name.toLowerCase().includes(q)).slice(0, 3);
        msg.textContent = matches.length
          ? `Similar existing tasks: ${matches.map(m => m.name).join(", ")}`
          : "Unique task name — ready to add.";
      };
    }
  }

  async function submitShiftProduction(sh, draft, reqBreakReason, reqLateReason, combinedBreakMin, manualBreakMin) {
    if (!sh) return;
    C.flushPendingUndoSync();

    const loMs = new Date(sh.loginIso).setSeconds(0, 0);
    const hiMs = new Date(sh.logoutIso).setSeconds(59, 999);

    const sorted = draft.tasks.slice().sort((a, b) => new Date(a.startIso) - new Date(b.startIso));
    for (let i = 0; i < sorted.length; i++) {
      const slot = sorted[i];
      const sMs = new Date(slot.startIso).getTime();
      const eMs = new Date(slot.endIso).getTime();
      if (!slot.taskName) {
        C.showToast("Select a task name for every row.", { variant: "shake" });
        return;
      }
      if (eMs <= sMs) {
        C.showToast(`End time must be after Start time on "${slot.taskName}".`, { variant: "shake" });
        return;
      }
      if (sMs < loMs || eMs > hiMs) {
        C.showToast(`"${slot.taskName}" falls outside your login/logout window.`, { variant: "shake" });
        return;
      }
      if (i > 0 && sMs < new Date(sorted[i - 1].endIso).getTime()) {
        C.showToast(`Time overlap detected between "${sorted[i - 1].taskName}" and "${slot.taskName}".`, { variant: "shake" });
        return;
      }
    }

    if (reqBreakReason && !(draft.breakReason || "").trim()) {
      C.showToast(`Combined break is ${combinedBreakMin}m — please provide an Extended Break Reason.`, { variant: "shake" });
      return;
    }
    if (reqLateReason && !(draft.lateReason || "").trim()) {
      C.showToast("Shift exceeded target hours — please provide an Extended Shift Reason.", { variant: "shake" });
      return;
    }

    const rows = sorted.map(slot => {
      const isBrk = (slot.taskName || "").toLowerCase().includes("break");
      const durMin = Math.max(1, Math.round((new Date(slot.endIso) - new Date(slot.startIso)) / 60000));
      return {
        taskId: C.uid("tsk"),
        shiftId: sh.shiftId,
        shiftDate: sh.shiftDate, // Anchored to Login Date (e.g. Dec 23 for 7PM Dec 23 -> 4AM Dec 24)
        email: sh.email,
        name: sh.name,
        process: sh.process,
        taskName: slot.taskName,
        startIso: slot.startIso,
        endIso: slot.endIso,
        durationMin: durMin,
        productionCount: isBrk || slot.productionCount === "" ? "" : Number(slot.productionCount),
        isBreakTask: isBrk,
        remarks: slot.remarks || ""
      };
    });

    sh.manualBreakMin = manualBreakMin;
    sh.breakReason = (draft.breakReason || "").trim();
    sh.lateReason = (draft.lateReason || "").trim();
    sh.tasksSubmitted = true;

    await C.appendProductivityRows(rows);
    await C.writeAttendanceRecord(sh);

    // Remove submitted shift from pendingTaskShifts
    state.pendingTaskShifts = state.pendingTaskShifts.filter(p => p.shiftId !== sh.shiftId);
    delete state.draftsByShiftId[sh.shiftId];
    state.editingShiftId = state.pendingTaskShifts[0] ? state.pendingTaskShifts[0].shiftId : null;
    C.persistUserShiftState();
    renderTrackerView();
    C.showToast(`Production & shift log submitted under ${sh.shiftDate}.`, { variant: "sparkle" });
  }

  // ==========================================================================
  // VIEW 2: MY ROSTER & LEAVES (1. Base -> 2. Leaves -> 3. Override + 7-Col Calendar)
  // ==========================================================================
  function countOptionalHolidaysUsed(email, yearStr) {
    let n = 0;
    Object.values(state.rosterEntries).forEach(e => {
      if (e.email === email && e.date.startsWith(yearStr) && e.statusCode === "Optional Holiday") n++;
    });
    return n;
  }

  function renderMyRosterView() {
    const host = document.getElementById("view-myroster");
    if (!host || !state.user) return;

    const s = state.settings || DEF;
    const ui = state.myRosterUI;
    const mKey = state.activeMonthKey;
    const days = C.getMonthDays(mKey);
    const holMap = C.getHolidayMap();
    const isAdmin = state.user.role === "admin";
    const isLocked = !!state.lockedMonths[mKey];
    const todayStr = C.getTodayDateStr();

    // Ensure selected dates default to active month if empty
    const selArr = Array.from(ui.selectedDates).filter(d => d.startsWith(mKey)).sort();
    if (selArr.length) {
      ui.leaveFrom = selArr[0];
      ui.leaveTo = selArr[selArr.length - 1];
      ui.overrideFrom = selArr[0];
      ui.overrideTo = selArr[selArr.length - 1];
    } else {
      const defDay = todayStr.startsWith(mKey) ? todayStr : days[0].dateStr;
      ui.leaveFrom = defDay;
      ui.leaveTo = defDay;
      ui.overrideFrom = defDay;
      ui.overrideTo = defDay;
    }

    // Tally Working / W-Off & Hol / Leaves for this month
    let workingDaysCount = 0;
    let offHolDaysCount = 0;
    let leaveDaysCount = 0;
    days.forEach(d => {
      const eff = C.getEffectiveRosterCell(state.user, d.dateStr);
      const stLower = (eff.statusCode || "").toLowerCase();
      if (stLower.includes("leave")) leaveDaysCount++;
      else if (C.getStatusWeight(eff.statusCode) === 0) offHolDaysCount++;
      else workingDaysCount++;
    });

    const optUsed = countOptionalHolidaysUsed(state.user.email, mKey.slice(0, 4));
    const maxOpt = Number(s.maxOptionalHolidaysPerYear || 2);

    // Monday-first leading empty padding cells
    const leadingBlanks = days[0].monFirstIdx;

    host.innerHTML = `
      <div class="planner-split">
        <!-- LEFT SIDEBAR: 1. BASE SETUP -> 2. MARK LEAVES & HOLIDAYS -> 3. SHIFT OVERRIDE -->
        <div class="planner-sidebar">

          <!-- CARD 1: MONTHLY BASE SETUP -->
          <div class="glass-card">
            <div class="card-head-row" style="margin-bottom:12px;">
              <h3 class="card-title">
                <span class="section-step-badge">1</span>
                <span>Monthly Base Setup</span>
              </h3>
              ${isLocked ? `<span class="st-pill st-leave">Month Locked</span>` : ""}
            </div>

            <div style="display:grid;gap:11px;">
              <div>
                <div class="field-label">
                  <span>MR QnT Process *</span>
                  <button type="button" class="btn btn-sm" id="btnAddProcInline" style="min-height:22px;padding:2px 8px;">Add Process</button>
                </div>
                <div id="mountBaseProcess"></div>
              </div>

              <div>
                <div class="field-label"><span>Default Shift for Month *</span></div>
                <div id="mountBaseShift"></div>
              </div>

              <div>
                <div class="field-label">
                  <span>Shift Timing (IST) *</span>
                  <span class="mono" style="color:var(--amber-400);">${C.escapeHtml(C.format24To12(ui.baseStart))} - ${C.escapeHtml(C.format24To12(ui.baseEnd))}</span>
                </div>
                <div class="grid-2">
                  <input type="time" id="inpBaseStart" class="input mono" value="${C.escapeHtml(ui.baseStart)}" />
                  <input type="time" id="inpBaseEnd" class="input mono" value="${C.escapeHtml(ui.baseEnd)}" />
                </div>
              </div>

              <div>
                <div class="field-label">
                  <span>Weekly Off Pattern</span>
                  <button type="button" class="btn btn-sm" id="btnAddWoffInline" style="min-height:22px;padding:2px 8px;">Add Option</button>
                </div>
                <div id="mountBaseWoff"></div>
              </div>

              <button type="button" class="btn btn-amber btn-block" id="btnSaveBaseMonth" ${(isLocked && !isAdmin) ? "disabled" : ""}>
                Save &amp; Sync Roster
              </button>
            </div>
          </div>

          <!-- CARD 2 (2ND IN LINE): MARK LEAVES & HOLIDAYS -->
          <div class="glass-card">
            <div class="card-head-row" style="margin-bottom:12px;">
              <h3 class="card-title">
                <span class="section-step-badge">2</span>
                <span>Mark Leaves &amp; Holidays</span>
              </h3>
              <button type="button" class="btn btn-sm" id="btnAddLeaveInline" style="min-height:24px;padding:2px 8px;">Add Leave Type</button>
            </div>

            <div style="display:grid;gap:10px;">
              <div class="grid-2">
                <div>
                  <label class="field-label"><span>From Date</span></label>
                  <input type="date" id="inpLeaveFrom" class="input mono" value="${C.escapeHtml(ui.leaveFrom)}" />
                </div>
                <div>
                  <label class="field-label"><span>To Date</span></label>
                  <input type="date" id="inpLeaveTo" class="input mono" value="${C.escapeHtml(ui.leaveTo)}" />
                </div>
              </div>

              <div>
                <label class="field-label">
                  <span>Leave / Holiday Category</span>
                  <span class="mono" style="font-size:0.7rem;color:var(--teal-300);">Opt Hol: ${optUsed}/${maxOpt}</span>
                </label>
                <div id="mountLeaveType"></div>
              </div>

              <label class="check-row">
                <input type="checkbox" id="chkSkipWoffLeave" ${ui.skipWoffOnLeave ? "checked" : ""} />
                <span>Skip scheduled Week-Offs on multi-day leave range</span>
              </label>

              <div style="display:flex;gap:8px;margin-top:4px;">
                <button type="button" class="btn btn-amber" id="btnApplyLeave" style="flex:1;">
                  ${(isLocked && !isAdmin) ? "Request Leave Approval" : "Apply Leave"}
                </button>
                <button type="button" class="btn" id="btnClearLeave" ${(isLocked && !isAdmin) ? "disabled" : ""}>Clear Leave</button>
              </div>

              <div class="policy-note-box">
                <strong>Policy Note:</strong> Up to ${maxOpt} Optional Holidays may be availed per year (apply in HiBob portal as well).
                ${isLocked && !isAdmin ? "This month is locked by Admin — submitting sends an instant approval request." : "Mandatory holidays mark as Holiday by default; choose Holiday Working to opt in."}
              </div>
            </div>
          </div>

          <!-- CARD 3 (3RD IN LINE): SHIFT OVERRIDE (DATE / MULTI-DATE) -->
          <div class="glass-card">
            <div class="card-head-row" style="margin-bottom:10px;">
              <h3 class="card-title">
                <span class="section-step-badge">3</span>
                <span>Shift Override (Date / Multi-Date)</span>
              </h3>
            </div>

            <div style="padding:8px 11px;border-radius:var(--radius-sm);background:var(--amber-soft);border:1px solid var(--amber-border);font-size:0.77rem;display:flex;justify-content:space-between;margin-bottom:10px;">
              <strong style="color:var(--amber-400);">Target: ${C.escapeHtml(ui.overrideFrom)} (${selArr.length || 1}d)</strong>
              <span style="color:var(--text-secondary);">Click calendar or pick below</span>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
              <button type="button" class="btn btn-sm" id="btnQuickToEnd">From Date to Month End</button>
              <button type="button" class="btn btn-sm" id="btnQuickFirstHalf">1st - 15th</button>
              <button type="button" class="btn btn-sm" id="btnQuickSecondHalf">16th - End</button>
            </div>

            <div style="display:grid;gap:10px;">
              <div class="grid-2">
                <div>
                  <label class="field-label"><span>From Date</span></label>
                  <input type="date" id="inpOverFrom" class="input mono" value="${C.escapeHtml(ui.overrideFrom)}" />
                </div>
                <div>
                  <label class="field-label"><span>To Date</span></label>
                  <input type="date" id="inpOverTo" class="input mono" value="${C.escapeHtml(ui.overrideTo)}" />
                </div>
              </div>

              <div>
                <div class="field-label">
                  <span>New Shift for Selected Dates</span>
                  <button type="button" class="btn btn-sm" id="btnAddShiftInline" style="min-height:22px;padding:2px 8px;">Add Shift</button>
                </div>
                <div id="mountOverrideShift"></div>
              </div>

              <div>
                <label class="check-row">
                  <input type="checkbox" id="chkKeepWoffLeaves" ${ui.keepWoffAndLeavesOnOverride ? "checked" : ""} />
                  <span>Keep Week-Offs &amp; Leaves intact on multi-day range</span>
                </label>
                <label class="check-row">
                  <input type="checkbox" id="chkUpdateListedShift" ${ui.updateListedTimingOnOverride ? "checked" : ""} />
                  <span>Also update my listed Shift Timing when switching</span>
                </label>
              </div>

              <div style="display:flex;gap:8px;margin-top:4px;">
                <button type="button" class="btn btn-amber" id="btnApplyOverride" style="flex:1;" ${(isLocked && !isAdmin) ? "disabled" : ""}>Apply Shift Override</button>
                <button type="button" class="btn" id="btnResetSelection">Reset Dates</button>
              </div>
            </div>
          </div>

        </div>

        <!-- RIGHT: 7-COLUMN PERSONAL MONTHLY CALENDAR -->
        <div class="glass-card">
          <div class="cal-header-bar">
            <div>
              <h2 style="margin:0;font-size:1.22rem;font-weight:800;letter-spacing:-0.02em;">
                ${C.escapeHtml(C.formatMonthLabel(mKey))} | ${C.escapeHtml(ui.baseProcess || state.user.process)}
              </h2>
              <div style="font-size:0.8rem;color:var(--text-secondary);margin-top:2px;">
                Click any date to select, or hold Shift + Click another date to select a continuous range
              </div>
            </div>
            <div style="display:flex;gap:7px;flex-wrap:wrap;">
              <span class="st-pill st-general">Working: ${workingDaysCount}</span>
              <span class="st-pill st-woff">W-Off / Hol: ${offHolDaysCount}</span>
              <span class="st-pill st-leave">Leaves: ${leaveDaysCount}</span>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:0.78rem;color:var(--text-secondary);font-weight:600;">Date Selection Mode:</span>
              <div class="seg-nav seg-nav-compact" id="calSelectModeSeg">
                <button type="button" class="seg-tab ${ui.selectMode === "range" ? "active" : ""}" data-csm="range">Single / Range</button>
                <button type="button" class="seg-tab ${ui.selectMode === "multi" ? "active" : ""}" data-csm="multi">Multi-Pick Dates</button>
              </div>
            </div>
            <span class="mono" style="font-size:0.78rem;color:var(--amber-400);font-weight:700;">
              ${selArr.length} date${selArr.length === 1 ? "" : "s"} selected
            </span>
          </div>

          <!-- LEGEND PILLS -->
          <div class="cal-legend-row">
            <span class="st-pill st-general">General</span>
            <span class="st-pill st-night">Night</span>
            <span class="st-pill st-evening">Evening</span>
            <span class="st-pill st-noon">Noon / Morning</span>
            <span class="st-pill st-woff">W-Off</span>
            <span class="st-pill st-leave">Leave</span>
            <span class="st-pill st-half">Half-Day</span>
            <span class="st-pill st-holiday">Holiday</span>
            <span class="st-pill st-holwork">Holiday Working</span>
          </div>

          <!-- WEEKDAY HEADERS (MON -> SUN) -->
          <div class="cal-weekday-row">
            ${["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map(w => `<div class="cal-weekday-cell">${w}</div>`).join("")}
          </div>

          <!-- 7-COLUMN CALENDAR GRID -->
          <div class="cal-days-grid" id="personalCalGrid">
            ${Array.from({ length: leadingBlanks }).map(() => `<div class="cal-day-card empty-pad"></div>`).join("")}
            ${days.map(d => {
              const eff = C.getEffectiveRosterCell(state.user, d.dateStr);
              const hol = holMap[d.dateStr];
              const isToday = d.dateStr === todayStr;
              const isSelected = ui.selectedDates.has(d.dateStr);
              return `
                <div class="cal-day-card ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}"
                     data-caldate="${C.escapeHtml(d.dateStr)}"
                     title="${C.escapeHtml(d.dateStr)} · ${C.escapeHtml(eff.statusCode)} (${C.escapeHtml(eff.shiftStart)}-${C.escapeHtml(eff.shiftEnd)})">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                    <span class="cal-day-num">${C.pad2(d.day)}</span>
                    ${isToday ? `<span class="today-tag">TODAY</span>` : ""}
                  </div>
                  ${hol ? `<div class="cal-hol-tag" title="${C.escapeHtml(hol.name)} (${hol.type})">${C.escapeHtml(hol.name)}</div>` : `<div></div>`}
                  <span class="st-pill block ${C.getStatusPillClass(eff.statusCode)}">${C.escapeHtml(eff.statusCode)}</span>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    `;

    // Mount Card 1 Dropdowns
    document.getElementById("mountBaseProcess").appendChild(C.createCustomSelect({
      options: s.processes.map(p => ({ value: p, label: p })),
      value: ui.baseProcess || state.user.process,
      searchable: true,
      onChange: (val) => { ui.baseProcess = val; }
    }));

    document.getElementById("mountBaseShift").appendChild(C.createCustomSelect({
      options: s.shifts.map(sh => ({ value: sh.id, label: `${sh.name} (${sh.start} - ${sh.end})` })),
      value: ui.baseShiftId,
      onChange: (val) => {
        ui.baseShiftId = val;
        const found = s.shifts.find(x => x.id === val);
        if (found) {
          ui.baseStart = found.start;
          ui.baseEnd = found.end;
          renderMyRosterView();
        }
      }
    }));

    document.getElementById("mountBaseWoff").appendChild(C.createCustomSelect({
      options: s.woffPresets.map(w => ({ value: w.id, label: w.label })),
      value: ui.baseWoff,
      onChange: (val) => { ui.baseWoff = val; }
    }));

    document.getElementById("inpBaseStart").onchange = (e) => { ui.baseStart = e.target.value; renderMyRosterView(); };
    document.getElementById("inpBaseEnd").onchange = (e) => { ui.baseEnd = e.target.value; renderMyRosterView(); };

    // Mount Card 2 Dropdown
    document.getElementById("mountLeaveType").appendChild(C.createCustomSelect({
      options: (s.leaveTypes || []).map(lt => ({ value: lt.code, label: lt.label })),
      value: ui.leaveType,
      searchable: true,
      onChange: (val) => { ui.leaveType = val; }
    }));

    // Mount Card 3 Dropdown
    document.getElementById("mountOverrideShift").appendChild(C.createCustomSelect({
      options: s.shifts.map(sh => ({ value: sh.id, label: `${sh.name} (${sh.start} - ${sh.end})` })),
      value: ui.overrideShiftId,
      onChange: (val) => { ui.overrideShiftId = val; }
    }));

    // Inline Quick Add Buttons (Process / WOFF / Leave / Shift)
    document.getElementById("btnAddProcInline").onclick = () => openQuickAddSettingModal("process");
    document.getElementById("btnAddWoffInline").onclick = () => openQuickAddSettingModal("woff");
    document.getElementById("btnAddLeaveInline").onclick = () => openQuickAddSettingModal("leave");
    document.getElementById("btnAddShiftInline").onclick = () => openQuickAddSettingModal("shift");

    // Date Selection Mode Toggle
    document.querySelectorAll("#calSelectModeSeg [data-csm]").forEach(b => {
      b.onclick = () => {
        ui.selectMode = b.dataset.csm;
        renderMyRosterView();
      };
    });

    // Calendar Cell Click & Shift+Click Range Selection
    document.querySelectorAll("#personalCalGrid [data-caldate]").forEach(card => {
      card.onclick = (ev) => {
        const dStr = card.dataset.caldate;
        if (ui.selectMode === "range") {
          if (ev.shiftKey && ui.rangeAnchor) {
            ui.selectedDates = new Set(C.enumerateDateRange(ui.rangeAnchor, dStr));
          } else {
            ui.rangeAnchor = dStr;
            ui.selectedDates = new Set([dStr]);
          }
        } else {
          if (ui.selectedDates.has(dStr)) ui.selectedDates.delete(dStr);
          else ui.selectedDates.add(dStr);
          ui.rangeAnchor = dStr;
        }
        renderMyRosterView();
      };
    });

    // Card 1 Save & Sync Full Month Base Setup
    document.getElementById("btnSaveBaseMonth").onclick = async () => {
      const shObj = s.shifts.find(x => x.id === ui.baseShiftId) || s.shifts[0];
      const woffObj = s.woffPresets.find(w => w.id === ui.baseWoff) || { days: [6, 0] };

      state.user.process = ui.baseProcess || state.user.process;
      state.user.shiftName = shObj.name;
      state.user.shiftStart = ui.baseStart;
      state.user.shiftEnd = ui.baseEnd;
      state.user.woffPreset = ui.baseWoff;
      const dirRef = state.users.find(u => u.email === state.user.email);
      if (dirRef) Object.assign(dirRef, state.user);

      const entries = days.map(d => {
        const hol = holMap[d.dateStr];
        let st = shObj.name;
        if (hol && hol.type === "Mandatory") st = "Holiday";
        else if (woffObj.days.includes(d.jsDow)) st = "W-Off";
        return {
          entryKey: `${state.user.email}|${d.dateStr}`,
          monthKey: mKey,
          date: d.dateStr,
          email: state.user.email,
          name: state.user.name,
          process: state.user.process,
          statusCode: st,
          shiftName: shObj.name,
          shiftStart: ui.baseStart,
          shiftEnd: ui.baseEnd,
          updatedBy: state.user.email
        };
      });

      await C.upsertRosterBatch(entries);
      await C.persistUsersDirectory();
      C.renderTopChrome();
      renderMyRosterView();
      C.showToast(`Saved ${C.formatMonthLabel(mKey)} base schedule.`);
    };

    // Card 2 Inputs & Apply Leave / Request Approval
    document.getElementById("inpLeaveFrom").onchange = (e) => { ui.leaveFrom = e.target.value; ui.selectedDates = new Set(C.enumerateDateRange(ui.leaveFrom, ui.leaveTo)); renderMyRosterView(); };
    document.getElementById("inpLeaveTo").onchange = (e) => { ui.leaveTo = e.target.value; ui.selectedDates = new Set(C.enumerateDateRange(ui.leaveFrom, ui.leaveTo)); renderMyRosterView(); };
    document.getElementById("chkSkipWoffLeave").onchange = (e) => { ui.skipWoffOnLeave = e.target.checked; };

    document.getElementById("btnApplyLeave").onclick = async () => {
      const targetDates = ui.selectMode === "multi" && selArr.length > 1
        ? selArr
        : C.enumerateDateRange(document.getElementById("inpLeaveFrom").value, document.getElementById("inpLeaveTo").value);
      if (!targetDates.length) return;

      const filteredDates = targetDates.filter(dStr => {
        if (!ui.skipWoffOnLeave || targetDates.length === 1) return true;
        const eff = C.getEffectiveRosterCell(state.user, dStr);
        return (eff.statusCode || "").toLowerCase() !== "w-off";
      });

      if (isLocked && !isAdmin) {
        openLockedMonthRequestDrawer(filteredDates, ui.leaveType);
        return;
      }

      if (ui.leaveType === "Optional Holiday" && (optUsed + filteredDates.length > maxOpt) && !isAdmin) {
        C.showToast(`Optional Holiday cap is ${maxOpt} per year (currently ${optUsed} used).`, { variant: "shake" });
        return;
      }

      const entries = filteredDates.map(dStr => {
        const prev = C.getEffectiveRosterCell(state.user, dStr);
        return {
          entryKey: `${state.user.email}|${dStr}`,
          monthKey: dStr.slice(0, 7),
          date: dStr,
          email: state.user.email,
          name: state.user.name,
          process: prev.process || state.user.process,
          statusCode: ui.leaveType,
          shiftName: prev.shiftName || state.user.shiftName,
          shiftStart: prev.shiftStart || state.user.shiftStart,
          shiftEnd: prev.shiftEnd || state.user.shiftEnd,
          updatedBy: state.user.email
        };
      });

      await C.upsertRosterBatch(entries);
      renderMyRosterView();
      C.showToast(`Marked ${entries.length} date(s) as ${ui.leaveType}.`);
    };

    document.getElementById("btnClearLeave").onclick = async () => {
      const targetDates = selArr.length ? selArr : C.enumerateDateRange(ui.leaveFrom, ui.leaveTo);
      const woffObj = s.woffPresets.find(w => w.id === (state.user.woffPreset || "Sat-Sun")) || { days: [6, 0] };
      const entries = targetDates.map(dStr => {
        const [y, m, d] = dStr.split("-").map(Number);
        const dow = new Date(y, m - 1, d).getDay();
        const hol = holMap[dStr];
        let st = state.user.shiftName || "General";
        if (hol && hol.type === "Mandatory") st = "Holiday";
        else if (woffObj.days.includes(dow)) st = "W-Off";
        return {
          entryKey: `${state.user.email}|${dStr}`,
          monthKey: dStr.slice(0, 7),
          date: dStr,
          email: state.user.email,
          name: state.user.name,
          process: state.user.process,
          statusCode: st,
          shiftName: state.user.shiftName || "General",
          shiftStart: state.user.shiftStart || "11:00",
          shiftEnd: state.user.shiftEnd || "20:00",
          updatedBy: state.user.email
        };
      });
      await C.upsertRosterBatch(entries);
      renderMyRosterView();
      C.showToast(`Restored ${entries.length} date(s) to base schedule.`);
    };

    // Card 3 Quick Range Pills & Mid-Month Shift Override (Preserves Earlier Dates!)
    const lastDayStr = days[days.length - 1].dateStr;
    document.getElementById("btnQuickToEnd").onclick = () => {
      const anchor = selArr[0] || ui.overrideFrom;
      ui.selectedDates = new Set(C.enumerateDateRange(anchor, lastDayStr));
      renderMyRosterView();
    };
    document.getElementById("btnQuickFirstHalf").onclick = () => {
      ui.selectedDates = new Set(C.enumerateDateRange(`${mKey}-01`, `${mKey}-15`));
      renderMyRosterView();
    };
    document.getElementById("btnQuickSecondHalf").onclick = () => {
      ui.selectedDates = new Set(C.enumerateDateRange(`${mKey}-16`, lastDayStr));
      renderMyRosterView();
    };

    document.getElementById("inpOverFrom").onchange = (e) => { ui.overrideFrom = e.target.value; ui.selectedDates = new Set(C.enumerateDateRange(ui.overrideFrom, ui.overrideTo)); renderMyRosterView(); };
    document.getElementById("inpOverTo").onchange = (e) => { ui.overrideTo = e.target.value; ui.selectedDates = new Set(C.enumerateDateRange(ui.overrideFrom, ui.overrideTo)); renderMyRosterView(); };
    document.getElementById("chkKeepWoffLeaves").onchange = (e) => { ui.keepWoffAndLeavesOnOverride = e.target.checked; };
    document.getElementById("chkUpdateListedShift").onchange = (e) => { ui.updateListedTimingOnOverride = e.target.checked; };

    document.getElementById("btnResetSelection").onclick = () => {
      ui.selectedDates = new Set([todayStr.startsWith(mKey) ? todayStr : days[0].dateStr]);
      renderMyRosterView();
    };

    document.getElementById("btnApplyOverride").onclick = async () => {
      const shObj = s.shifts.find(x => x.id === ui.overrideShiftId) || s.shifts[0];
      const rangeDates = ui.selectMode === "multi" && selArr.length > 1
        ? selArr
        : C.enumerateDateRange(document.getElementById("inpOverFrom").value, document.getElementById("inpOverTo").value);

      const entries = [];
      rangeDates.forEach(dStr => {
        const cur = C.getEffectiveRosterCell(state.user, dStr);
        if (ui.keepWoffAndLeavesOnOverride && rangeDates.length > 1 && C.getStatusWeight(cur.statusCode) === 0) {
          return;
        }
        entries.push({
          entryKey: `${state.user.email}|${dStr}`,
          monthKey: dStr.slice(0, 7),
          date: dStr,
          email: state.user.email,
          name: state.user.name,
          process: cur.process || state.user.process,
          statusCode: shObj.name,
          shiftName: shObj.name,
          shiftStart: shObj.start,
          shiftEnd: shObj.end,
          updatedBy: state.user.email
        });
      });

      if (ui.updateListedTimingOnOverride) {
        state.user.shiftName = shObj.name;
        state.user.shiftStart = shObj.start;
        state.user.shiftEnd = shObj.end;
        const dirRef = state.users.find(u => u.email === state.user.email);
        if (dirRef) Object.assign(dirRef, state.user);
        await C.persistUsersDirectory();
      }

      await C.upsertRosterBatch(entries);
      renderMyRosterView();
      C.showToast(`Applied ${shObj.name} override to ${entries.length} date(s) — earlier dates untouched.`);
    };
  }

  function openLockedMonthRequestDrawer(dates, leaveType) {
    C.openDrawer({
      title: `Request Leave Approval (Locked Month ${state.activeMonthKey})`,
      subtitle: `${dates.length} date(s): ${dates.join(", ")}`,
      bodyHtml: `
        <div style="display:grid;gap:12px;">
          <div>
            <label class="field-label"><span>Requested Category</span></label>
            <input type="text" class="input" value="${C.escapeHtml(leaveType)}" disabled />
          </div>
          <div>
            <label class="field-label"><span>Reason for Admin Review *</span></label>
            <textarea id="inpLockedReqReason" class="textarea" placeholder="Share short context for sick / unplanned leave..."></textarea>
          </div>
        </div>
      `,
      footerButtons: [
        { label: "Cancel", onClick: C.closeDrawer },
        {
          label: "Send Request to Admin",
          primary: true,
          onClick: async () => {
            const reason = (document.getElementById("inpLockedReqReason").value || "").trim();
            if (!reason) {
              C.showToast("Enter a brief reason before submitting.", { variant: "shake" });
              return;
            }
            const req = {
              reqId: C.uid("lreq"),
              monthKey: state.activeMonthKey,
              dates,
              email: state.user.email,
              name: state.user.name,
              process: state.user.process,
              leaveType,
              reason,
              status: "PENDING",
              reviewedBy: "",
              createdAt: new Date().toISOString()
            };
            state.leaveRequests.push(req);
            C.closeDrawer();
            await C.saveFullTab(
              "Leave_Requests",
              SHEET_SCHEMA.Leave_Requests,
              state.leaveRequests.map(r => [r.reqId, r.monthKey, JSON.stringify(r.dates), r.email, r.name, r.process, r.leaveType, r.reason, r.status, r.reviewedBy, r.createdAt]),
              "Submit Locked-Month Leave Request"
            );
            C.renderTopChrome();
            C.showToast("Leave request submitted for Admin approval.");
          }
        }
      ]
    });
  }

  function openQuickAddSettingModal(kind) {
    const s = state.settings || DEF;
    if (kind === "process") {
      C.openDrawer({
        title: "Add New MR QnT Process",
        subtitle: "Available across Roster, Tracker & Admin Coverage Filters.",
        bodyHtml: `<div><label class="field-label"><span>Process Name</span></label><input id="qaInpProc" class="input" placeholder="e.g., VX3 CTV Attribution" /></div>`,
        footerButtons: [
          { label: "Cancel", onClick: C.closeDrawer },
          {
            label: "Add Process",
            primary: true,
            onClick: async () => {
              const v = (document.getElementById("qaInpProc").value || "").trim();
              if (!v) return;
              if (!s.processes.some(p => p.toLowerCase() === v.toLowerCase())) {
                s.processes.push(v);
                state.myRosterUI.baseProcess = v;
                await C.saveConfigAndAiKeyToSheets();
              }
              C.closeDrawer();
              renderCurrent();
              C.showToast(`Process "${v}" added.`);
            }
          }
        ]
      });
    } else if (kind === "woff") {
      C.openDrawer({
        title: "Add Weekly Off Pattern",
        subtitle: "Select the recurring weekly off days.",
        bodyHtml: `
          <div style="display:grid;gap:12px;">
            <div><label class="field-label"><span>Pattern Label</span></label><input id="qaInpWoffLbl" class="input" placeholder="e.g., Tuesday & Wednesday" /></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;" id="qaWoffChecks">
              ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) =>
                `<label class="pin-chip"><input type="checkbox" value="${i}" style="margin-right:4px;" />${d}</label>`
              ).join("")}
            </div>
          </div>
        `,
        footerButtons: [
          { label: "Cancel", onClick: C.closeDrawer },
          {
            label: "Save Pattern",
            primary: true,
            onClick: async () => {
              const label = (document.getElementById("qaInpWoffLbl").value || "").trim();
              const days = Array.from(document.querySelectorAll("#qaWoffChecks input:checked")).map(c => Number(c.value));
              if (!label || !days.length) {
                C.showToast("Enter a label and check at least one day.", { variant: "shake" });
                return;
              }
              const id = label.replace(/\s+/g, "-");
              s.woffPresets.push({ id, label, days });
              state.myRosterUI.baseWoff = id;
              await C.saveConfigAndAiKeyToSheets();
              C.closeDrawer();
              renderCurrent();
            }
          }
        ]
      });
    } else if (kind === "shift") {
      C.openDrawer({
        title: "Add Shift Preset",
        subtitle: "Supports both standard and cross-midnight timings.",
        bodyHtml: `
          <div style="display:grid;gap:12px;">
            <div><label class="field-label"><span>Shift Name</span></label><input id="qaShiftName" class="input" placeholder="e.g., Late Evening" /></div>
            <div class="grid-2">
              <div><label class="field-label"><span>Start (IST)</span></label><input type="time" id="qaShiftStart" class="input mono" value="18:00" /></div>
              <div><label class="field-label"><span>End (IST)</span></label><input type="time" id="qaShiftEnd" class="input mono" value="03:00" /></div>
            </div>
          </div>
        `,
        footerButtons: [
          { label: "Cancel", onClick: C.closeDrawer },
          {
            label: "Save Shift",
            primary: true,
            onClick: async () => {
              const name = (document.getElementById("qaShiftName").value || "").trim();
              const start = document.getElementById("qaShiftStart").value || "18:00";
              const end = document.getElementById("qaShiftEnd").value || "03:00";
              if (!name) return;
              const id = C.uid("sh");
              s.shifts.push({ id, name, start, end });
              state.myRosterUI.overrideShiftId = id;
              await C.saveConfigAndAiKeyToSheets();
              C.closeDrawer();
              renderCurrent();
            }
          }
        ]
      });
    } else if (kind === "leave") {
      C.openDrawer({
        title: "Add Leave Category",
        subtitle: "Adds a selectable leave option to Mark Leaves & Holidays.",
        bodyHtml: `<div><label class="field-label"><span>Leave Label</span></label><input id="qaLeaveName" class="input" placeholder="e.g., Paternity / Bereavement Leave" /></div>`,
        footerButtons: [
          { label: "Cancel", onClick: C.closeDrawer },
          {
            label: "Add Category",
            primary: true,
            onClick: async () => {
              const code = (document.getElementById("qaLeaveName").value || "").trim();
              if (!code) return;
              s.leaveTypes.push({ code, label: code, headcountWeight: 0 });
              state.myRosterUI.leaveType = code;
              await C.saveConfigAndAiKeyToSheets();
              C.closeDrawer();
              renderCurrent();
            }
          }
        ]
      });
    }
  }

  // ==========================================================================
  // VIEW 3: TEAM ROSTER (STRICTLY READ-ONLY MATRIX FOR REGULAR USERS)
  // ==========================================================================
  function renderTeamRosterView() {
    const host = document.getElementById("view-teamroster");
    if (!host || !state.user) return;

    const s = state.settings || DEF;
    const ui = state.teamRosterUI;
    const mKey = state.activeMonthKey;
    const days = C.getMonthDays(mKey);
    const todayStr = C.getTodayDateStr();
    const refDate = todayStr.startsWith(mKey) ? todayStr : days[0].dateStr;

    const activeUsers = state.users.filter(u => u.status !== "inactive");
    const filtered = activeUsers.filter(u => {
      const q = ui.search.trim().toLowerCase();
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      if (ui.process !== "ALL" && u.process !== ui.process) return false;
      if (ui.shift !== "ALL" && u.shiftName !== ui.shift) return false;
      if (ui.statusOnToday !== "ALL") {
        const st = C.getEffectiveRosterCell(u, refDate).statusCode;
        if (ui.statusOnToday === "WORKING" && C.getStatusWeight(st) === 0) return false;
        if (ui.statusOnToday === "LEAVE" && !st.toLowerCase().includes("leave")) return false;
        if (ui.statusOnToday === "OFF" && !(st.toLowerCase().includes("off") || st.toLowerCase().includes("holiday"))) return false;
      }
      return true;
    });

    host.innerHTML = `
      <div class="glass-card">
        <div class="card-head-row">
          <div>
            <h3 class="card-title">
              <span>Team Roster Matrix — ${C.escapeHtml(C.formatMonthLabel(mKey))}</span>
              <span class="st-pill st-woff">View Only</span>
            </h3>
            <p class="card-sub">Read-only team schedule visibility (${filtered.length} of ${activeUsers.length} associates shown). Use "My Roster &amp; Leaves" to edit your own schedule.</p>
          </div>
          <button type="button" class="btn btn-sm" id="btnExportTeamCsv">Export CSV</button>
        </div>

        <div class="filter-toolbar">
          <div>
            <label class="field-label"><span>Search Name / Email</span></label>
            <input type="text" id="trSearchInp" class="input" placeholder="Filter by associate name or email..." value="${C.escapeHtml(ui.search)}" />
          </div>
          <div id="trProcMount"><label class="field-label"><span>Filter by Process</span></label></div>
          <div id="trShiftMount"><label class="field-label"><span>Filter by Shift</span></label></div>
          <div id="trStatusMount"><label class="field-label"><span>Status on ${C.escapeHtml(refDate)}</span></label></div>
          <div>
            <button type="button" class="btn" id="trResetBtn">Reset Filters</button>
          </div>
        </div>

        ${buildRosterMatrixHtml(filtered, days, false, new Set())}
      </div>
    `;

    const sInp = document.getElementById("trSearchInp");
    sInp.oninput = () => {
      ui.search = sInp.value;
      renderTeamRosterView();
      const el = document.getElementById("trSearchInp");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };

    document.getElementById("trProcMount").appendChild(C.createCustomSelect({
      options: [{ value: "ALL", label: "All Processes" }].concat(s.processes.map(p => ({ value: p, label: p }))),
      value: ui.process,
      searchable: true,
      onChange: (v) => { ui.process = v; renderTeamRosterView(); }
    }));

    const shiftNames = [...new Set(s.shifts.map(x => x.name))];
    document.getElementById("trShiftMount").appendChild(C.createCustomSelect({
      options: [{ value: "ALL", label: "All Shifts" }].concat(shiftNames.map(n => ({ value: n, label: n }))),
      value: ui.shift,
      onChange: (v) => { ui.shift = v; renderTeamRosterView(); }
    }));

    document.getElementById("trStatusMount").appendChild(C.createCustomSelect({
      options: [
        { value: "ALL", label: "All Statuses" },
        { value: "WORKING", label: "Working" },
        { value: "LEAVE", label: "On Leave" },
        { value: "OFF", label: "W-Off / Holiday" }
      ],
      value: ui.statusOnToday,
      alignRight: true,
      onChange: (v) => { ui.statusOnToday = v; renderTeamRosterView(); }
    }));

    document.getElementById("trResetBtn").onclick = () => {
      ui.search = ""; ui.process = "ALL"; ui.shift = "ALL"; ui.statusOnToday = "ALL";
      renderTeamRosterView();
    };

    document.getElementById("btnExportTeamCsv").onclick = () => exportMatrixCsv(filtered, days, `QnT_Team_Roster_${mKey}.csv`);
  }

  function buildRosterMatrixHtml(usersList, days, editable, selectedSet) {
    const holMap = C.getHolidayMap();
    return `
      <div class="matrix-scroll">
        <table class="matrix-table">
          <thead>
            <tr>
              <th class="m-col-1">Associate Name</th>
              <th class="m-col-2">Process</th>
              <th class="m-col-3">Base Shift (IST)</th>
              ${days.map(d => {
                const hol = holMap[d.dateStr];
                return `<th title="${hol ? C.escapeHtml(hol.name + " (" + hol.type + ")") : d.dateStr}">
                          <div>${C.pad2(d.day)} ${C.escapeHtml(d.dowShort)}</div>
                        </th>`;
              }).join("")}
            </tr>
          </thead>
          <tbody>
            ${usersList.map(u => `
              <tr>
                <td class="m-col-1">
                  <div style="display:flex;align-items:center;gap:8px;">
                    ${C.renderAvatarHtml(u)}
                    <div style="overflow:hidden;text-overflow:ellipsis;">
                      <div style="font-weight:700;">${C.escapeHtml(u.name)}</div>
                    </div>
                  </div>
                </td>
                <td class="m-col-2" title="${C.escapeHtml(u.process)}">${C.escapeHtml(u.process)}</td>
                <td class="m-col-3">
                  <div style="font-weight:600;font-size:0.74rem;">${C.escapeHtml(u.shiftName)}</div>
                  <div class="mono" style="font-size:0.68rem;color:var(--text-muted);">${C.escapeHtml(C.format24To12(u.shiftStart))} - ${C.escapeHtml(C.format24To12(u.shiftEnd))}</div>
                </td>
                ${days.map(d => {
                  const eff = C.getEffectiveRosterCell(u, d.dateStr);
                  const key = `${u.email}|${d.dateStr}`;
                  const selCls = selectedSet && selectedSet.has(key) ? "selected-cell" : "";
                  return `<td class="m-cell ${editable ? "editable" : ""} ${selCls}"
                              data-mcell="${C.escapeHtml(key)}"
                              data-memail="${C.escapeHtml(u.email)}"
                              data-mdate="${C.escapeHtml(d.dateStr)}">
                            <span class="st-pill ${C.getStatusPillClass(eff.statusCode)}">${C.escapeHtml(eff.statusCode)}</span>
                          </td>`;
                }).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================================================
  // VIEW 4: MY PERSONAL SHIFT & PRODUCTION LOGS (READ-ONLY FOR MEMBERS)
  // ==========================================================================
  function renderMyLogsView() {
    const host = document.getElementById("view-mylogs");
    if (!host || !state.user) return;

    const myShifts = state.attendanceLogs
      .filter(a => a.email === state.user.email)
      .slice()
      .sort((a, b) => (b.loginIso || "").localeCompare(a.loginIso || ""));
    const myTasks = state.productivityLogs.filter(p => p.email === state.user.email);
    const totalUnits = myTasks.reduce((sum, t) => sum + (Number(t.productionCount) || 0), 0);
    const totalHrs = (myShifts.reduce((sum, a) => sum + (Number(a.totalShiftMin) || 0), 0) / 60).toFixed(1);
    const optUsed = countOptionalHolidaysUsed(state.user.email, "2027");
    const maxOpt = Number((state.settings && state.settings.maxOptionalHolidaysPerYear) || 2);
    const myReqs = state.leaveRequests.filter(r => r.email === state.user.email);

    host.innerHTML = `
      <div class="kpi-grid-4" style="margin-bottom:18px;">
        <div class="kpi-card">
          <div class="kpi-label">Logged Shifts</div>
          <div class="kpi-value mono">${myShifts.length}</div>
          <div class="kpi-meta">Anchored to Login Shift Date</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Verified Shift Hours</div>
          <div class="kpi-value teal mono">${totalHrs}h</div>
          <div class="kpi-meta">Cumulative shift time</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Countable Production</div>
          <div class="kpi-value amber mono">${totalUnits}</div>
          <div class="kpi-meta">${myTasks.length} activity slots submitted</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">2027 Optional Holidays</div>
          <div class="kpi-value mono">${optUsed} / ${maxOpt}</div>
          <div class="kpi-meta">Sync in HiBob portal</div>
        </div>
      </div>

      ${myReqs.length ? `
        <div class="glass-card" style="margin-bottom:18px;">
          <h3 class="card-title" style="margin-bottom:10px;">My Locked-Month Leave Requests</h3>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>Dates</th><th>Category</th><th>Reason</th><th>Status</th></tr></thead>
              <tbody>
                ${myReqs.map(r => `
                  <tr>
                    <td class="mono">${C.escapeHtml((r.dates || []).join(", "))}</td>
                    <td><span class="st-pill ${C.getStatusPillClass(r.leaveType)}">${C.escapeHtml(r.leaveType)}</span></td>
                    <td>${C.escapeHtml(r.reason)}</td>
                    <td><span class="status-badge">${C.escapeHtml(r.status)}</span></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      ` : ""}

      <div class="glass-card">
        <div class="card-head-row">
          <div>
            <h3 class="card-title">My Shift &amp; Exact-Minute Production History</h3>
            <p class="card-sub">Historical entries are read-only for members to preserve audit integrity. Contact an Admin for adjustments.</p>
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Shift Date</th>
                <th>Mode</th>
                <th>Login → Logout</th>
                <th>Gross / Break</th>
                <th>Exact-Minute Tasks &amp; Production</th>
              </tr>
            </thead>
            <tbody>
              ${!myShifts.length
                ? `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:24px;">No shift sessions recorded yet.</td></tr>`
                : myShifts.map(sh => {
                    const sTasks = myTasks.filter(t => t.shiftId === sh.shiftId);
                    const brkTot = (Number(sh.liveBreakMin) || 0) + (Number(sh.manualBreakMin) || 0);
                    return `<tr>
                      <td class="mono"><strong>${C.escapeHtml(sh.shiftDate)}</strong></td>
                      <td>${C.escapeHtml(sh.workMode || "WFH")}</td>
                      <td class="mono">${C.escapeHtml(C.formatDateTimeAnchored(sh.loginIso, sh.shiftDate))} → ${C.escapeHtml(C.formatDateTimeAnchored(sh.logoutIso, sh.shiftDate))}</td>
                      <td class="mono">${C.formatHMFromMin(sh.totalShiftMin)} / ${brkTot}m</td>
                      <td>
                        ${!sTasks.length ? "—" : sTasks.map(t =>
                          `<div style="font-size:0.8rem;">
                             <span class="mono" style="color:var(--text-secondary);">${C.escapeHtml(C.formatDateTimeAnchored(t.startIso, sh.shiftDate))}-${C.escapeHtml(C.formatDateTimeAnchored(t.endIso, sh.shiftDate))}</span>
                             · <strong>${C.escapeHtml(t.taskName)}</strong>
                             ${t.productionCount !== "" ? `<span class="st-pill st-general mono" style="margin-left:4px;">${t.productionCount}</span>` : ""}
                           </div>`
                        ).join("")}
                      </td>
                    </tr>`;
                  }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // VIEW 5: ADMIN VIEW — INTERACTIVE PROCESS BIFURCATION, GRANULAR DOSSIER,
  // CLICK-TO-EDIT MATRIX, 15th-14th NSA/OT/HW & AI EXECUTIVE BRIEF
  // ==========================================================================
  function renderAdminView() {
    const host = document.getElementById("view-admin");
    if (!host || !state.user || state.user.role !== "admin") return;

    const s = state.settings || DEF;
    const ui = state.adminUI;
    const mKey = state.activeMonthKey;
    const days = C.getMonthDays(mKey);
    const isLocked = !!state.lockedMonths[mKey];
    const activeUsers = state.users.filter(u => u.status !== "inactive");

    // Aggregate Daily Coverage & Per-Process Bifurcation Stats for ui.date
    let workingHeads = 0;
    let leaveCount = 0;
    let woffHolCount = 0;
    let totalProdOnDate = 0;
    let clockedInSessionsCount = 0;
    let flaggedExceptions = 0;

    const byProcess = {};
    activeUsers.forEach(u => {
      const eff = C.getEffectiveRosterCell(u, ui.date);
      const proc = eff.process || u.process;
      if (!byProcess[proc]) {
        byProcess[proc] = { name: proc, total: 0, working: 0, leave: 0, off: 0, prod: 0, members: [] };
      }
      const bucket = byProcess[proc];
      bucket.total += 1;

      const w = C.getStatusWeight(eff.statusCode);
      const stLower = (eff.statusCode || "").toLowerCase();
      if (stLower.includes("leave") || stLower.includes("half")) {
        leaveCount += 1;
        bucket.leave += 1;
      }
      if (w === 0 && !stLower.includes("leave")) {
        woffHolCount += 1;
        bucket.off += 1;
      }
      workingHeads += w;
      bucket.working += w;

      const sessions = C.getUserShiftsOnDate(u.email, ui.date);
      const tasks = state.productivityLogs.filter(p => p.email === u.email && p.shiftDate === ui.date);
      const prodUnits = tasks.reduce((sum, t) => sum + (Number(t.productionCount) || 0), 0);

      if (sessions.length) clockedInSessionsCount += sessions.length;
      sessions.forEach(ses => {
        if (ses.autoCapped || ses.lateReason || ses.breakReason) flaggedExceptions++;
      });

      totalProdOnDate += prodUnits;
      bucket.prod += prodUnits;
      bucket.members.push({ user: u, eff, sessions, tasks, prodUnits, weight: w });
    });

    const coveragePct = activeUsers.length ? Math.round((workingHeads / activeUsers.length) * 100) : 0;
    const procCardsList = Object.values(byProcess).sort((a, b) => b.total - a.total);
    const pendingReqs = state.leaveRequests.filter(r => r.status === "PENDING");

    // Focused Process Bifurcation Data
    const focusedBucket = ui.focusedProcess ? byProcess[ui.focusedProcess] : null;
    if (ui.focusedProcess && !focusedBucket) {
      ui.focusedProcess = null;
      ui.expandedMemberEmail = null;
    }

    host.innerHTML = `
      <!-- PENDING LOCKED-MONTH LEAVE APPROVAL QUEUE -->
      ${pendingReqs.length ? `
        <div class="diag-banner" style="margin-bottom:18px;">
          <div style="font-weight:700;font-size:0.92rem;color:var(--amber-400);margin-bottom:8px;">
            Pending Locked-Month Roster / Leave Requests (${pendingReqs.length})
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>Associate</th><th>Process</th><th>Dates</th><th>Category</th><th>Reason</th><th>Decision</th></tr></thead>
              <tbody>
                ${pendingReqs.map(req => `
                  <tr>
                    <td><strong>${C.escapeHtml(req.name)}</strong></td>
                    <td>${C.escapeHtml(req.process)}</td>
                    <td class="mono">${C.escapeHtml((req.dates || []).join(", "))}</td>
                    <td><span class="st-pill ${C.getStatusPillClass(req.leaveType)}">${C.escapeHtml(req.leaveType)}</span></td>
                    <td>${C.escapeHtml(req.reason)}</td>
                    <td style="display:flex;gap:6px;">
                      <button type="button" class="btn btn-sm btn-amber" data-reqapprove="${C.escapeHtml(req.reqId)}">Approve</button>
                      <button type="button" class="btn btn-sm btn-rose" data-reqreject="${C.escapeHtml(req.reqId)}">Reject</button>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      ` : ""}

      <!-- TOP PANEL: LIVE HEADCOUNT & INTERACTIVE PROCESS BIFURCATION -->
      <div class="glass-card" style="margin-bottom:18px;">
        <div class="card-head-row">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h2 style="margin:0;font-size:1.1rem;font-weight:800;">Live Headcount &amp; Process Coverage</h2>
            <input type="date" id="admDateInp" class="input mono" value="${C.escapeHtml(ui.date)}" style="width:155px;" />
            <button type="button" class="btn btn-sm" id="admTodayBtn">Today</button>
            <button type="button" class="btn btn-sm btn-teal" id="admAiBriefBtn">
              ${ui.aiBriefLoading ? "Generating Brief..." : "AI Executive Brief"}
            </button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm ${isLocked ? "btn-amber" : ""}" id="admLockMonthBtn">
              ${isLocked ? `Unlock ${mKey}` : `Lock Month (${mKey})`}
            </button>
            <button type="button" class="btn btn-sm" id="admOpenConfigBtn">Admin Configuration</button>
            <button type="button" class="btn btn-sm" id="admRefreshBtn">Refresh Data</button>
          </div>
        </div>

        <!-- 4 TOP KPI TILES -->
        <div class="kpi-grid-4">
          <div class="kpi-card">
            <div class="kpi-label">Total Rostered (${C.escapeHtml(mKey)})</div>
            <div class="kpi-value mono">${activeUsers.length}</div>
            <div class="kpi-meta">Date: ${C.escapeHtml(ui.date)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Working on ${C.escapeHtml(ui.date)}</div>
            <div class="kpi-value teal mono">${Number.isInteger(workingHeads) ? workingHeads : workingHeads.toFixed(1)}</div>
            <div class="kpi-meta">Active Coverage: ${coveragePct}% · ${clockedInSessionsCount} logged session(s)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">On Leave / Half-Day</div>
            <div class="kpi-value rose mono">${leaveCount}</div>
            <div class="kpi-meta">Planned, Sick &amp; Unplanned</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Week-Off / Holiday</div>
            <div class="kpi-value mono">${woffHolCount}</div>
            <div class="kpi-meta">Production on Date: <strong class="mono" style="color:var(--amber-400);">${totalProdOnDate}</strong></div>
          </div>
        </div>

        ${ui.aiBriefText ? `
          <div class="ai-brief-panel">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong style="color:var(--teal-300);font-size:0.82rem;text-transform:uppercase;letter-spacing:0.04em;">AI Operational Brief — ${C.escapeHtml(ui.date)}</strong>
              <button type="button" class="btn btn-sm btn-ghost" id="admCloseBriefBtn">Hide</button>
            </div>
            <div style="white-space:pre-line;color:var(--text-primary);">${C.escapeHtml(ui.aiBriefText)}</div>
          </div>
        ` : ""}

        <!-- CLICKABLE PROCESS COVERAGE CARDS (BIFURCATES & BLURS OTHERS ON CLICK!) -->
        <div style="margin-top:14px;display:flex;align-items:center;justify-content:space-between;">
          <span style="font-size:0.76rem;color:var(--text-secondary);font-weight:600;">
            Click any Process card below to bifurcate, blur other processes, and inspect members &amp; production
          </span>
          ${focusedBucket ? `<button type="button" class="btn btn-sm" id="btnClearBifurcation">Clear Focus (Show All)</button>` : ""}
        </div>

        <div class="proc-coverage-grid ${focusedBucket ? "bifurcated" : ""}" id="admProcCardsGrid">
          ${procCardsList.map(pc => {
            const pPct = pc.total ? Math.round((pc.working / pc.total) * 100) : 0;
            const isFoc = ui.focusedProcess === pc.name;
            return `
              <div class="proc-cov-card ${isFoc ? "focused" : ""}" data-procname="${C.escapeHtml(pc.name)}">
                <div style="font-weight:700;font-size:0.88rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${C.escapeHtml(pc.name)}">
                  ${C.escapeHtml(pc.name)}
                </div>
                <div style="display:flex;justify-content:space-between;font-size:0.77rem;color:var(--text-secondary);margin:6px 0;">
                  <span>Working: <strong class="mono" style="color:var(--text-primary);">${Number.isInteger(pc.working) ? pc.working : pc.working.toFixed(1)} / ${pc.total}</strong></span>
                  <span class="mono">${pPct}%</span>
                </div>
                <div class="bar-track" style="height:5px;">
                  <div class="bar-fill-teal" style="width:${pPct}%;"></div>
                </div>
              </div>
            `;
          }).join("")}
        </div>

        <!-- PROGRESSIVE STAGE 1 & 2: FOCUSED PROCESS BIFURCATION STRIP + GRANULAR MEMBER DOSSIER -->
        ${focusedBucket ? renderBifurcatedProcessPanelHtml(focusedBucket, ui.date) : ""}
      </div>

      <!-- BOTTOM PANEL: EXCEL ROSTER TABLE | MONTHLY SUMMARY (NSA/OT/LEAVES) | AUDIT LOG -->
      <div class="glass-card">
        <div class="card-head-row">
          <div class="seg-nav" id="admBottomSubTabs">
            <button type="button" class="seg-tab ${ui.subTab === "matrix" ? "active" : ""}" data-ast="matrix">Excel Roster Table</button>
            <button type="button" class="seg-tab ${ui.subTab === "payroll" ? "active" : ""}" data-ast="payroll">Monthly Summary (NSA, OT &amp; Leaves)</button>
            <button type="button" class="seg-tab ${ui.subTab === "audit" ? "active" : ""}" data-ast="audit">Production &amp; Audit Log</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-teal" id="btnAdminEditAnyDate">+ Edit / Add Any Member Date</button>
          </div>
        </div>

        <div id="admBottomHost"></div>
      </div>
    `;

    // Wire Approval Queue
    host.querySelectorAll("[data-reqapprove]").forEach(b => {
      b.onclick = () => handleAdminLeaveReview(b.dataset.reqapprove, "APPROVED");
    });
    host.querySelectorAll("[data-reqreject]").forEach(b => {
      b.onclick = () => handleAdminLeaveReview(b.dataset.reqreject, "REJECTED");
    });

    // Wire Top Controls
    document.getElementById("admDateInp").onchange = (e) => {
      ui.date = e.target.value || C.getTodayDateStr();
      ui.aiBriefText = "";
      renderAdminView();
    };
    document.getElementById("admTodayBtn").onclick = () => {
      ui.date = C.getTodayDateStr();
      ui.aiBriefText = "";
      renderAdminView();
    };
    document.getElementById("admLockMonthBtn").onclick = async () => {
      state.lockedMonths[mKey] = !state.lockedMonths[mKey];
      await C.saveConfigAndAiKeyToSheets();
      renderAdminView();
      C.showToast(state.lockedMonths[mKey] ? `Locked ${mKey} roster for non-admins.` : `Unlocked ${mKey} roster.`);
    };
    document.getElementById("admOpenConfigBtn").onclick = () => openAdminConfigurationDrawer();
    document.getElementById("admRefreshBtn").onclick = () => C.syncAllFromSheets({ force: true });

    // AI Brief Trigger
    document.getElementById("admAiBriefBtn").onclick = async () => {
      ui.aiBriefLoading = true;
      renderAdminView();
      const summaryStats = {
        date: ui.date,
        totalRostered: activeUsers.length,
        workingHeads,
        coveragePct,
        leaveCount,
        woffCount: woffHolCount,
        clockedInCount: clockedInSessionsCount,
        totalProduction: totalProdOnDate,
        flaggedExceptions,
        processes: procCardsList.map(p => ({ name: p.name, working: p.working, total: p.total, prod: p.prod }))
      };
      const res = await C.aiGenerateAdminBrief(ui.date, summaryStats);
      ui.aiBriefLoading = false;
      ui.aiBriefText = `${res.text}\n\n(Generated via ${res.source})`;
      renderAdminView();
    };
    const clsBrief = document.getElementById("admCloseBriefBtn");
    if (clsBrief) clsBrief.onclick = () => { ui.aiBriefText = ""; renderAdminView(); };

    // Wire Process Bifurcation Clicks
    host.querySelectorAll("#admProcCardsGrid [data-procname]").forEach(card => {
      card.onclick = () => {
        const clicked = card.dataset.procname;
        if (ui.focusedProcess === clicked) {
          ui.focusedProcess = null;
          ui.expandedMemberEmail = null;
        } else {
          ui.focusedProcess = clicked;
          ui.expandedMemberEmail = null;
        }
        renderAdminView();
      };
    });
    const clrBif = document.getElementById("btnClearBifurcation");
    if (clrBif) clrBif.onclick = () => { ui.focusedProcess = null; ui.expandedMemberEmail = null; renderAdminView(); };

    // Wire Bifurcated Member Mini-Card Clicks (Stage 2 Granular Expand!)
    host.querySelectorAll("[data-bifmember]").forEach(mc => {
      mc.onclick = () => {
        const em = mc.dataset.bifmember;
        ui.expandedMemberEmail = ui.expandedMemberEmail === em ? null : em;
        renderAdminView();
      };
    });
    const btnEditDossier = document.getElementById("btnOpenFullOverrideDrawer");
    if (btnEditDossier && ui.expandedMemberEmail) {
      btnEditDossier.onclick = () => openAdminMemberOverrideDrawer(ui.expandedMemberEmail, ui.date);
    }

    // Sub-tabs & Any-Date Editor
    document.querySelectorAll("#admBottomSubTabs [data-ast]").forEach(b => {
      b.onclick = () => { ui.subTab = b.dataset.ast; renderAdminView(); };
    });
    document.getElementById("btnAdminEditAnyDate").onclick = () =>
      openAdminMemberOverrideDrawer(ui.expandedMemberEmail || activeUsers[0].email, ui.date);

    // Render Bottom Sub-Tab Content
    const bottomHost = document.getElementById("admBottomHost");
    if (ui.subTab === "matrix") renderAdminMatrixSubTab(bottomHost, activeUsers, days);
    else if (ui.subTab === "payroll") renderAdminPayrollSubTab(bottomHost, activeUsers);
    else renderAdminAuditSubTab(bottomHost);
  }

  function renderBifurcatedProcessPanelHtml(bucket, dateStr) {
    const ui = state.adminUI;
    const expandedItem = ui.expandedMemberEmail
      ? bucket.members.find(m => m.user.email === ui.expandedMemberEmail)
      : null;

    return `
      <div class="bifurcation-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <h3 style="margin:0;font-size:1.02rem;font-weight:800;">
              ${C.escapeHtml(bucket.name)} — ${C.escapeHtml(dateStr)} Breakdown
            </h3>
            <div style="font-size:0.79rem;color:var(--text-secondary);margin-top:2px;">
              Working: <strong>${bucket.working}</strong> &nbsp;|&nbsp;
              On Leave: <strong>${bucket.leave}</strong> &nbsp;|&nbsp;
              W-Off / Hol: <strong>${bucket.off}</strong> &nbsp;|&nbsp;
              Process Production: <strong class="mono" style="color:var(--amber-400);">${bucket.prod}</strong>
              &nbsp;— Click any associate card for granular Login/Logout &amp; Task metrics
            </div>
          </div>
        </div>

        <div class="bifurcated-members-grid">
          ${bucket.members.map(m => {
            const isExp = ui.expandedMemberEmail === m.user.email;
            const latestSes = m.sessions[m.sessions.length - 1];
            let liveTag = "Not Clocked In";
            if (latestSes) {
              const openBrk = !latestSes.logoutIso && (latestSes.breakIntervals || []).some(b => !b.end);
              if (!latestSes.logoutIso && openBrk) liveTag = "On Break (Live)";
              else if (!latestSes.logoutIso) liveTag = `Active (${latestSes.workMode})`;
              else liveTag = `Completed (${C.formatHMFromMin(latestSes.totalShiftMin)})`;
            } else if (C.getStatusWeight(m.eff.statusCode) === 0) {
              liveTag = m.eff.statusCode;
            }
            return `
              <div class="member-mini-card ${isExp ? "expanded" : ""}" data-bifmember="${C.escapeHtml(m.user.email)}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div style="display:flex;align-items:center;gap:9px;min-width:0;">
                    ${C.renderAvatarHtml(m.user)}
                    <div style="min-width:0;">
                      <div style="font-weight:700;font-size:0.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${C.escapeHtml(m.user.name)}</div>
                      <div class="mono" style="font-size:0.71rem;color:var(--text-secondary);">${C.escapeHtml(C.format24To12(m.eff.shiftStart))} - ${C.escapeHtml(C.format24To12(m.eff.shiftEnd))}</div>
                    </div>
                  </div>
                  <span class="st-pill ${C.getStatusPillClass(m.eff.statusCode)}">${C.escapeHtml(m.eff.statusCode)}</span>
                </div>
                <div style="margin-top:9px;padding-top:7px;border-top:1px solid var(--border-glass);display:flex;justify-content:space-between;font-size:0.76rem;color:var(--text-secondary);">
                  <span>${C.escapeHtml(liveTag)}</span>
                  <span class="mono">Prod: <strong style="color:var(--amber-400);">${m.prodUnits}</strong></span>
                </div>
              </div>
            `;
          }).join("")}
        </div>

        ${expandedItem ? renderInlineMemberDossierHtml(expandedItem, dateStr) : ""}
      </div>
    `;
  }

  function renderInlineMemberDossierHtml(item, dateStr) {
    return `
      <div class="member-dossier-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
          <div style="display:flex;align-items:center;gap:10px;">
            ${C.renderAvatarHtml(item.user, "md")}
            <div>
              <div style="font-weight:800;font-size:0.96rem;">${C.escapeHtml(item.user.name)} — Granular Dossier (${C.escapeHtml(dateStr)})</div>
              <div class="mono" style="font-size:0.75rem;color:var(--text-secondary);">
                ${C.escapeHtml(item.user.email)} · Rostered: ${C.escapeHtml(item.eff.statusCode)} (${C.escapeHtml(item.eff.shiftStart)}-${C.escapeHtml(item.eff.shiftEnd)})
              </div>
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-amber" id="btnOpenFullOverrideDrawer">Edit Attendance / Tasks / Roster</button>
        </div>

        <div class="grid-2">
          <div>
            <div class="field-label"><span>Shift Sessions &amp; Breaks on ${C.escapeHtml(dateStr)}</span></div>
            ${!item.sessions.length
              ? `<div style="font-size:0.81rem;color:var(--text-muted);padding:8px;background:var(--bg-subtle);border-radius:var(--radius-xs);">No login recorded for ${C.escapeHtml(dateStr)}.</div>`
              : item.sessions.map((ses, idx) => `
                  <div style="padding:9px 11px;border-radius:var(--radius-xs);background:var(--bg-glass);border:1px solid var(--border-glass);margin-bottom:6px;font-size:0.81rem;">
                    <div class="mono"><strong>Session #${idx + 1} (${C.escapeHtml(ses.workMode)}):</strong> ${C.escapeHtml(C.formatDateTimeAnchored(ses.loginIso, dateStr))} → ${ses.logoutIso ? C.escapeHtml(C.formatDateTimeAnchored(ses.logoutIso, dateStr)) : "Active"}</div>
                    <div style="color:var(--text-secondary);margin-top:3px;">
                      Gross: <strong>${C.formatHMFromMin(ses.totalShiftMin)}</strong> · Live Break: <strong>${ses.liveBreakMin}m</strong> · Manual Break: <strong>${ses.manualBreakMin}m</strong>
                    </div>
                    ${ses.lateReason ? `<div style="color:var(--amber-400);margin-top:3px;">Late Reason: ${C.escapeHtml(ses.lateReason)}</div>` : ""}
                    ${ses.breakReason ? `<div style="color:var(--amber-400);margin-top:3px;">Break Reason: ${C.escapeHtml(ses.breakReason)}</div>` : ""}
                  </div>
                `).join("")}
          </div>

          <div>
            <div class="field-label"><span>Submitted Exact-Minute Tasks &amp; Production (${item.tasks.length})</span></div>
            ${!item.tasks.length
              ? `<div style="font-size:0.81rem;color:var(--text-muted);padding:8px;background:var(--bg-subtle);border-radius:var(--radius-xs);">No production slots submitted for ${C.escapeHtml(dateStr)}.</div>`
              : item.tasks.map(t => `
                  <div style="display:flex;justify-content:space-between;padding:7px 10px;border-radius:var(--radius-xs);background:var(--bg-glass);border:1px solid var(--border-glass);margin-bottom:5px;font-size:0.8rem;">
                    <span>
                      <span class="mono" style="color:var(--text-secondary);">${C.escapeHtml(C.formatDateTimeAnchored(t.startIso, dateStr))}-${C.escapeHtml(C.formatDateTimeAnchored(t.endIso, dateStr))}</span>
                      · <strong>${C.escapeHtml(t.taskName)}</strong>
                    </span>
                    <strong class="mono" style="color:var(--amber-400);">${t.productionCount === "" ? `${t.durationMin}m` : `${t.productionCount} units`}</strong>
                  </div>
                `).join("")}
          </div>
        </div>
      </div>
    `;
  }

  function renderAdminMatrixSubTab(container, activeUsers, days) {
    const s = state.settings || DEF;
    const ui = state.adminUI;
    const mKey = state.activeMonthKey;

    const filtered = activeUsers.filter(u => {
      const q = ui.search.trim().toLowerCase();
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      if (ui.filterProcess !== "ALL" && u.process !== ui.filterProcess) return false;
      if (ui.filterShift !== "ALL" && u.shiftName !== ui.filterShift) return false;
      if (ui.filterStatus !== "ALL") {
        const st = C.getEffectiveRosterCell(u, ui.date).statusCode;
        if (ui.filterStatus === "WORKING" && C.getStatusWeight(st) === 0) return false;
        if (ui.filterStatus === "LEAVE" && !st.toLowerCase().includes("leave")) return false;
        if (ui.filterStatus === "OFF" && !(st.toLowerCase().includes("off") || st.toLowerCase().includes("holiday"))) return false;
      }
      return true;
    });

    const allStatuses = ["General", "Night", "Evening", "Noon", "Morning", "W-Off", "Holiday", "Holiday working"]
      .concat((s.leaveTypes || []).map(l => l.code));
    const uniqueStatuses = [...new Set(allStatuses)];

    container.innerHTML = `
      <div class="filter-toolbar">
        <div>
          <label class="field-label"><span>Search Name / Email</span></label>
          <input type="text" id="admMatSearch" class="input" placeholder="Filter by associate name or email..." value="${C.escapeHtml(ui.search)}" />
        </div>
        <div id="admMatProcMount"><label class="field-label"><span>Filter by Process</span></label></div>
        <div id="admMatShiftMount"><label class="field-label"><span>Filter by Shift</span></label></div>
        <div id="admMatStatusMount"><label class="field-label"><span>Status on ${C.escapeHtml(ui.date)}</span></label></div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn" id="admMatReset">Reset Filters</button>
          <button type="button" class="btn" id="admMatExport">Export CSV</button>
        </div>
      </div>

      ${ui.selectedMatrixCells.size > 0 ? `
        <div style="margin-bottom:12px;padding:10px 14px;border-radius:var(--radius-sm);background:var(--amber-soft);border:1px solid var(--amber-border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <span style="font-size:0.82rem;font-weight:700;color:var(--amber-400);">
            ${ui.selectedMatrixCells.size} matrix cell(s) selected for Admin bulk update
          </span>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div id="admBulkStatusMount" style="min-width:190px;"></div>
            <button type="button" class="btn btn-sm btn-amber" id="admApplyBulkCells">Apply Status</button>
            <button type="button" class="btn btn-sm" id="admClearBulkCells">Clear</button>
          </div>
        </div>
      ` : `<div style="font-size:0.76rem;color:var(--text-muted);margin-bottom:8px;">Showing ${filtered.length} of ${activeUsers.length} members — Click any cell(s) to edit anyone's roster or double-click a row to open full date override.</div>`}

      ${buildRosterMatrixHtml(filtered, days, true, ui.selectedMatrixCells)}
    `;

    const sInp = document.getElementById("admMatSearch");
    sInp.oninput = () => {
      ui.search = sInp.value;
      renderAdminMatrixSubTab(container, activeUsers, days);
      const el = document.getElementById("admMatSearch");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };

    document.getElementById("admMatProcMount").appendChild(C.createCustomSelect({
      options: [{ value: "ALL", label: "All Processes" }].concat(s.processes.map(p => ({ value: p, label: p }))),
      value: ui.filterProcess,
      searchable: true,
      onChange: (v) => { ui.filterProcess = v; renderAdminMatrixSubTab(container, activeUsers, days); }
    }));

    const shNames = [...new Set(s.shifts.map(x => x.name))];
    document.getElementById("admMatShiftMount").appendChild(C.createCustomSelect({
      options: [{ value: "ALL", label: "All Shifts" }].concat(shNames.map(n => ({ value: n, label: n }))),
      value: ui.filterShift,
      onChange: (v) => { ui.filterShift = v; renderAdminMatrixSubTab(container, activeUsers, days); }
    }));

    document.getElementById("admMatStatusMount").appendChild(C.createCustomSelect({
      options: [
        { value: "ALL", label: "All Statuses" },
        { value: "WORKING", label: "Working" },
        { value: "LEAVE", label: "On Leave" },
        { value: "OFF", label: "W-Off / Holiday" }
      ],
      value: ui.filterStatus,
      alignRight: true,
      onChange: (v) => { ui.filterStatus = v; renderAdminMatrixSubTab(container, activeUsers, days); }
    }));

    document.getElementById("admMatReset").onclick = () => {
      ui.search = ""; ui.filterProcess = "ALL"; ui.filterShift = "ALL"; ui.filterStatus = "ALL";
      renderAdminMatrixSubTab(container, activeUsers, days);
    };
    document.getElementById("admMatExport").onclick = () => exportMatrixCsv(filtered, days, `QnT_Admin_Roster_${mKey}.csv`);

    // Bulk status bar wiring
    let bulkChosenStatus = "General";
    const bulkMount = document.getElementById("admBulkStatusMount");
    if (bulkMount) {
      bulkMount.appendChild(C.createCustomSelect({
        options: uniqueStatuses.map(st => ({ value: st, label: st })),
        value: bulkChosenStatus,
        searchable: true,
        onChange: (v) => { bulkChosenStatus = v; }
      }));
      document.getElementById("admApplyBulkCells").onclick = async () => {
        const batch = [];
        ui.selectedMatrixCells.forEach(cellKey => {
          const [em, dStr] = cellKey.split("|");
          const u = state.users.find(x => x.email === em);
          if (!u) return;
          const prev = C.getEffectiveRosterCell(u, dStr);
          batch.push({
            entryKey: cellKey,
            monthKey: dStr.slice(0, 7),
            date: dStr,
            email: em,
            name: u.name,
            process: prev.process || u.process,
            statusCode: bulkChosenStatus,
            shiftName: prev.shiftName || u.shiftName,
            shiftStart: prev.shiftStart || u.shiftStart,
            shiftEnd: prev.shiftEnd || u.shiftEnd,
            updatedBy: state.user.email
          });
        });
        ui.selectedMatrixCells.clear();
        await C.upsertRosterBatch(batch);
        renderAdminView();
        C.showToast(`Admin updated ${batch.length} roster cell(s) to ${bulkChosenStatus}.`);
      };
      document.getElementById("admClearBulkCells").onclick = () => {
        ui.selectedMatrixCells.clear();
        renderAdminMatrixSubTab(container, activeUsers, days);
      };
    }

    // Matrix cell click & double-click
    container.querySelectorAll("[data-mcell]").forEach(td => {
      td.onclick = () => {
        const k = td.dataset.mcell;
        if (ui.selectedMatrixCells.has(k)) ui.selectedMatrixCells.delete(k);
        else ui.selectedMatrixCells.add(k);
        renderAdminMatrixSubTab(container, activeUsers, days);
      };
      td.ondblclick = () => {
        openAdminMemberOverrideDrawer(td.dataset.memail, td.dataset.mdate);
      };
    });
  }

  function renderAdminPayrollSubTab(container, activeUsers) {
    const ui = state.adminUI;
    const startStr = ui.payrollStart;
    const [y, m] = startStr.split("-").map(Number);
    const endStr = C.getTodayDateStr(new Date(y, m, 14));
    const rangeDates = C.enumerateDateRange(startStr, endStr);
    const holMap = C.getHolidayMap();
    const stdMin = Number((state.settings && state.settings.standardShiftHours) || 9) * 60;

    const summaryRows = activeUsers.map(u => {
      let workedShifts = 0;
      let nsaDays = 0;
      let hwDays = 0;
      let leaveDays = 0;
      let otHours = 0;
      let prodCount = 0;

      rangeDates.forEach(dStr => {
        const eff = C.getEffectiveRosterCell(u, dStr);
        if ((eff.statusCode || "").toLowerCase().includes("leave")) leaveDays++;
        const sessions = C.getUserShiftsOnDate(u.email, dStr);
        const dayTasks = state.productivityLogs.filter(p => p.email === u.email && p.shiftDate === dStr);
        prodCount += dayTasks.reduce((s, t) => s + (Number(t.productionCount) || 0), 0);

        const isNight = (eff.shiftName || "").toLowerCase().includes("night") ||
          (eff.shiftStart && Number(eff.shiftStart.split(":")[0]) >= 19);
        const isHol = !!(holMap[dStr] && holMap[dStr].type === "Mandatory") || eff.statusCode === "Holiday working";

        if (sessions.some(ses => ses.logoutIso)) {
          workedShifts++;
          if (isNight) nsaDays++;
          if (isHol) hwDays++;
          const dayMin = sessions.reduce((s, ses) => s + (Number(ses.totalShiftMin) || 0), 0);
          if (dayMin > stdMin + 30) otHours += (dayMin - stdMin) / 60;
        }
      });

      return { user: u, workedShifts, nsaDays, hwDays, leaveDays, otHours: Number(otHours.toFixed(1)), prodCount };
    });

    container.innerHTML = `
      <div style="display:flex;align-items:end;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
        <div>
          <label class="field-label"><span>Payroll Cycle Start (15th to 14th Next Month)</span></label>
          <input type="date" id="inpPayrollStart" class="input mono" value="${C.escapeHtml(startStr)}" style="width:190px;" />
        </div>
        <div style="font-size:0.82rem;color:var(--text-secondary);">
          Active Cycle Window: <strong class="mono">${C.escapeHtml(startStr)} → ${C.escapeHtml(endStr)}</strong> (${rangeDates.length} days)
        </div>
        <button type="button" class="btn btn-amber" id="btnExportPayrollCsv">Export NSA / OT / Leaves CSV</button>
      </div>

      <div style="overflow-x:auto;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Associate</th>
              <th>Process</th>
              <th>Base Timings</th>
              <th>Worked Shifts</th>
              <th>Night Shift (NSA)</th>
              <th>Holiday Work (HW)</th>
              <th>Leaves</th>
              <th>Overtime (OT)</th>
              <th>Production</th>
            </tr>
          </thead>
          <tbody>
            ${summaryRows.map(r => `
              <tr>
                <td><strong>${C.escapeHtml(r.user.name)}</strong></td>
                <td>${C.escapeHtml(r.user.process)}</td>
                <td class="mono">${C.escapeHtml(r.user.shiftStart)}-${C.escapeHtml(r.user.shiftEnd)}</td>
                <td class="mono">${r.workedShifts}</td>
                <td class="mono"><strong>${r.nsaDays}</strong></td>
                <td class="mono"><strong>${r.hwDays}</strong></td>
                <td class="mono">${r.leaveDays}</td>
                <td class="mono">${r.otHours}h</td>
                <td class="mono"><strong>${r.prodCount}</strong></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById("inpPayrollStart").onchange = (e) => {
      ui.payrollStart = e.target.value || startStr;
      renderAdminPayrollSubTab(container, activeUsers);
    };

    document.getElementById("btnExportPayrollCsv").onclick = () => {
      const csvRows = [["Cycle Start", "Cycle End", "Name", "Email", "Process", "Worked Shifts", "NSA Days", "Holiday Working", "Leaves", "OT Hours", "Production"]];
      summaryRows.forEach(r => {
        csvRows.push([startStr, endStr, r.user.name, r.user.email, r.user.process, r.workedShifts, r.nsaDays, r.hwDays, r.leaveDays, r.otHours, r.prodCount]);
      });
      downloadCsv(`QnT_NSA_OT_Summary_${startStr}_to_${endStr}.csv`, csvRows);
    };
  }

  function renderAdminAuditSubTab(container) {
    const recent = state.attendanceLogs
      .slice()
      .sort((a, b) => (b.loginIso || "").localeCompare(a.loginIso || ""))
      .slice(0, 80);

    container.innerHTML = `
      <div style="overflow-x:auto;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Shift Date</th>
              <th>Associate</th>
              <th>Process</th>
              <th>Mode</th>
              <th>Login → Logout</th>
              <th>Gross / Break</th>
              <th>Flags &amp; Notes</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${!recent.length
              ? `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:20px;">No attendance sessions recorded yet.</td></tr>`
              : recent.map(ses => `
                  <tr>
                    <td class="mono"><strong>${C.escapeHtml(ses.shiftDate)}</strong></td>
                    <td>${C.escapeHtml(ses.name)}</td>
                    <td>${C.escapeHtml(ses.process)}</td>
                    <td>${C.escapeHtml(ses.workMode)}</td>
                    <td class="mono">${C.escapeHtml(C.formatDateTimeAnchored(ses.loginIso, ses.shiftDate))} → ${ses.logoutIso ? C.escapeHtml(C.formatDateTimeAnchored(ses.logoutIso, ses.shiftDate)) : "Running"}</td>
                    <td class="mono">${C.formatHMFromMin(ses.totalShiftMin)} / ${(Number(ses.liveBreakMin) || 0) + (Number(ses.manualBreakMin) || 0)}m</td>
                    <td style="font-size:0.78rem;">
                      ${ses.autoCapped ? `<span class="st-pill st-leave">10h Auto-Cap</span> ` : ""}
                      ${ses.lateReason ? `Late: ${C.escapeHtml(ses.lateReason)} ` : ""}
                      ${ses.breakReason ? `Break: ${C.escapeHtml(ses.breakReason)}` : ""}
                    </td>
                    <td>
                      <button type="button" class="btn btn-sm" data-auditopen="${C.escapeHtml(ses.email)}|${C.escapeHtml(ses.shiftDate)}">Edit</button>
                    </td>
                  </tr>
                `).join("")}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll("[data-auditopen]").forEach(b => {
      b.onclick = () => {
        const [em, dt] = b.dataset.auditopen.split("|");
        openAdminMemberOverrideDrawer(em, dt);
      };
    });
  }

  async function handleAdminLeaveReview(reqId, decision) {
    const req = state.leaveRequests.find(r => r.reqId === reqId);
    if (!req) return;
    req.status = decision;
    req.reviewedBy = state.user.email;

    if (decision === "APPROVED") {
      const targetUser = state.users.find(u => u.email === req.email) || state.user;
      const batch = (req.dates || []).map(dStr => ({
        entryKey: `${req.email}|${dStr}`,
        monthKey: dStr.slice(0, 7),
        date: dStr,
        email: req.email,
        name: targetUser.name,
        process: targetUser.process,
        statusCode: req.leaveType,
        shiftName: targetUser.shiftName,
        shiftStart: targetUser.shiftStart,
        shiftEnd: targetUser.shiftEnd,
        updatedBy: state.user.email
      }));
      await C.upsertRosterBatch(batch);
    }

    await C.saveFullTab(
      "Leave_Requests",
      SHEET_SCHEMA.Leave_Requests,
      state.leaveRequests.map(r => [r.reqId, r.monthKey, JSON.stringify(r.dates), r.email, r.name, r.process, r.leaveType, r.reason, r.status, r.reviewedBy, r.createdAt]),
      "Review Leave Request"
    );
    C.renderTopChrome();
    renderAdminView();
    C.showToast(`Leave request ${decision.toLowerCase()}.`);
  }

  // ==========================================================================
  // ADMIN ANY-MEMBER / ANY-DATE FULL OVERRIDE DRAWER
  // ==========================================================================
  function toLocalDtInput(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${C.pad2(d.getMonth() + 1)}-${C.pad2(d.getDate())}T${C.pad2(d.getHours())}:${C.pad2(d.getMinutes())}`;
  }

  function openAdminMemberOverrideDrawer(initialEmail, initialDate) {
    let curEmail = initialEmail;
    let curDate = initialDate;

    function paint() {
      const u = state.users.find(x => x.email === curEmail) || state.users[0];
      const eff = C.getEffectiveRosterCell(u, curDate);
      const sessions = C.getUserShiftsOnDate(u.email, curDate);
      const ses = sessions[sessions.length - 1] || null;
      const tasks = state.productivityLogs.filter(p => p.email === u.email && p.shiftDate === curDate);

      const defIn = ses && ses.loginIso ? toLocalDtInput(ses.loginIso) : `${curDate}T${eff.shiftStart || "11:00"}`;
      const crossMid = (eff.shiftEnd || "20:00") < (eff.shiftStart || "11:00");
      const outDateBase = crossMid ? C.addDaysStr(curDate, 1) : curDate;
      const defOut = ses && ses.logoutIso ? toLocalDtInput(ses.logoutIso) : `${outDateBase}T${eff.shiftEnd || "20:00"}`;

      document.getElementById("drawerTitle").textContent = `Admin Editor — ${u.name}`;
      document.getElementById("drawerSubtitle").textContent = `Any-Date Override (${curDate}) · ${eff.process}`;

      const body = document.getElementById("drawerBody");
      body.innerHTML = `
        <div style="display:grid;gap:14px;">
          <div class="grid-2" style="padding:10px;background:var(--bg-subtle);border-radius:var(--radius-sm);">
            <div id="ovMemberMount"><label class="field-label"><span>Select Associate</span></label></div>
            <div>
              <label class="field-label"><span>Select Any Date</span></label>
              <input type="date" id="ovDateInp" class="input mono" value="${C.escapeHtml(curDate)}" />
            </div>
          </div>

          <div style="padding:12px;border-radius:var(--radius-sm);border:1px solid var(--border-glass);display:grid;gap:10px;">
            <div class="field-label"><span>Attendance &amp; Roster Status Override (${C.escapeHtml(curDate)})</span></div>
            <div class="grid-2">
              <div>
                <label class="field-label"><span>Login Timestamp</span></label>
                <input type="datetime-local" id="ovLoginInp" class="input mono" value="${C.escapeHtml(defIn)}" />
              </div>
              <div>
                <label class="field-label"><span>Logout Timestamp</span></label>
                <input type="datetime-local" id="ovLogoutInp" class="input mono" value="${C.escapeHtml(defOut)}" />
              </div>
            </div>
            <div class="grid-3">
              <div>
                <label class="field-label"><span>Mode (WFH/WFO)</span></label>
                <input type="text" id="ovModeInp" class="input" value="${C.escapeHtml(ses ? ses.workMode : "WFH")}" />
              </div>
              <div>
                <label class="field-label"><span>Break (Min)</span></label>
                <input type="number" id="ovBreakInp" class="input mono" value="${ses ? ses.liveBreakMin : 30}" />
              </div>
              <div>
                <label class="field-label"><span>Roster Status</span></label>
                <input type="text" id="ovRosterInp" class="input" value="${C.escapeHtml(eff.statusCode)}" />
              </div>
            </div>
            <button type="button" class="btn btn-amber" id="ovSaveAttBtn">Save Attendance &amp; Roster Override</button>
          </div>

          <div style="padding:12px;border-radius:var(--radius-sm);border:1px solid var(--border-glass);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="field-label" style="margin:0;">Production Tasks on ${C.escapeHtml(curDate)} (${tasks.length})</span>
            </div>
            ${tasks.map(t => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 9px;background:var(--bg-subtle);border-radius:var(--radius-xs);margin-bottom:5px;font-size:0.8rem;">
                <span><strong>${C.escapeHtml(t.taskName)}</strong> (${t.durationMin}m) · Count: <strong class="mono">${t.productionCount === "" ? "—" : t.productionCount}</strong></span>
                <button type="button" class="btn btn-sm btn-ghost" data-ovdeltask="${C.escapeHtml(t.taskId)}">Delete</button>
              </div>
            `).join("")}

            <div style="display:grid;grid-template-columns:1.4fr 0.7fr 0.7fr auto;gap:6px;margin-top:10px;align-items:end;">
              <div><label class="field-label"><span>Add Task Name</span></label><input id="ovNewTaskName" class="input" value="${C.escapeHtml(state.tasksMaster[1] ? state.tasksMaster[1].name : "Creative Attribution")}" /></div>
              <div><label class="field-label"><span>Minutes</span></label><input type="number" id="ovNewTaskMin" class="input mono" value="120" /></div>
              <div><label class="field-label"><span>Count</span></label><input type="number" id="ovNewTaskCnt" class="input mono" placeholder="Opt" /></div>
              <button type="button" class="btn btn-teal" id="ovAddTaskBtn">Add</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById("ovMemberMount").appendChild(C.createCustomSelect({
        options: state.users.map(x => ({ value: x.email, label: `${x.name} (${x.process})` })),
        value: u.email,
        searchable: true,
        onChange: (v) => { curEmail = v; paint(); }
      }));

      document.getElementById("ovDateInp").onchange = (e) => { curDate = e.target.value || curDate; paint(); };

      document.getElementById("ovSaveAttBtn").onclick = async () => {
        const dIn = new Date(document.getElementById("ovLoginInp").value);
        const dOut = new Date(document.getElementById("ovLogoutInp").value);
        if (isNaN(dIn.getTime()) || isNaN(dOut.getTime()) || dOut <= dIn) {
          C.showToast("Logout must be after Login (select next calendar date for overnight shifts).", { variant: "shake" });
          return;
        }
        const rec = {
          _rowNumber: ses ? ses._rowNumber : undefined,
          shiftId: ses ? ses.shiftId : `${u.email}_${curDate}_adm_${C.uid("s")}`,
          shiftDate: curDate,
          email: u.email,
          name: u.name,
          process: eff.process || u.process,
          workMode: (document.getElementById("ovModeInp").value || "WFH").trim().toUpperCase(),
          loginIso: dIn.toISOString(),
          logoutIso: dOut.toISOString(),
          autoCapped: false,
          breakIntervals: ses ? ses.breakIntervals : [],
          liveBreakMin: Number(document.getElementById("ovBreakInp").value) || 0,
          manualBreakMin: ses ? ses.manualBreakMin : 0,
          totalShiftMin: Math.round((dOut - dIn) / 60000),
          lateReason: ses ? ses.lateReason : "Admin override",
          breakReason: ses ? ses.breakReason : "",
          tasksSubmitted: true,
          updatedBy: state.user.email
        };
        await C.writeAttendanceRecord(rec);

        const newSt = (document.getElementById("ovRosterInp").value || "").trim();
        if (newSt && newSt !== eff.statusCode) {
          await C.upsertRosterBatch([{
            entryKey: `${u.email}|${curDate}`,
            monthKey: curDate.slice(0, 7),
            date: curDate,
            email: u.email,
            name: u.name,
            process: eff.process || u.process,
            statusCode: newSt,
            shiftName: eff.shiftName || u.shiftName,
            shiftStart: eff.shiftStart || u.shiftStart,
            shiftEnd: eff.shiftEnd || u.shiftEnd,
            updatedBy: state.user.email
          }]);
        }
        paint();
        renderCurrent();
        C.showToast(`Saved Admin override for ${u.name} (${curDate}).`);
      };

      document.getElementById("ovAddTaskBtn").onclick = async () => {
        const tName = (document.getElementById("ovNewTaskName").value || "").trim();
        const mins = Number(document.getElementById("ovNewTaskMin").value) || 60;
        const cntRaw = document.getElementById("ovNewTaskCnt").value;
        if (!tName) return;
        const dIn = new Date(document.getElementById("ovLoginInp").value);
        const startIso = isNaN(dIn.getTime()) ? new Date().toISOString() : dIn.toISOString();
        const endIso = new Date(new Date(startIso).getTime() + mins * 60000).toISOString();

        await C.appendProductivityRows([{
          taskId: C.uid("admtsk"),
          shiftId: ses ? ses.shiftId : `adm_${u.email}_${curDate}`,
          shiftDate: curDate,
          email: u.email,
          name: u.name,
          process: eff.process || u.process,
          taskName: tName,
          startIso,
          endIso,
          durationMin: mins,
          productionCount: cntRaw === "" ? "" : Number(cntRaw),
          isBreakTask: tName.toLowerCase().includes("break"),
          remarks: "Added by Admin"
        }]);
        paint();
        renderCurrent();
      };

      body.querySelectorAll("[data-ovdeltask]").forEach(b => {
        b.onclick = async () => {
          state.productivityLogs = state.productivityLogs.filter(p => p.taskId !== b.dataset.ovdeltask);
          await C.saveFullTab(
            "Productivity_Logs",
            SHEET_SCHEMA.Productivity_Logs,
            state.productivityLogs.map(r => [r.taskId, r.shiftId, r.shiftDate, r.email, r.name, r.process, r.taskName, r.startIso, r.endIso, r.durationMin, r.productionCount === "" ? "" : r.productionCount, r.isBreakTask ? "TRUE" : "FALSE", r.remarks || ""]),
            "Delete Task Entry"
          );
          paint();
          renderCurrent();
        };
      });
    }

    C.openDrawer({
      title: "Admin Member Override",
      subtitle: "",
      bodyHtml: "<div></div>",
      footerButtons: [{ label: "Done", primary: true, onClick: C.closeDrawer }]
    });
    paint();
  }

  // ==========================================================================
  // ZERO-CODE ADMIN CONFIGURATION & PRIVATE SHEET AI VAULT DRAWER
  // ==========================================================================
  function openAdminConfigurationDrawer() {
    let tab = "branding";
    const s = state.settings || DEF;

    function paint() {
      const body = document.getElementById("drawerBody");
      body.innerHTML = `
        <div class="seg-nav" style="width:100%;margin-bottom:16px;display:flex;flex-wrap:wrap;">
          <button type="button" class="seg-tab ${tab === "branding" ? "active" : ""}" data-cfg="branding">Branding &amp; Rules</button>
          <button type="button" class="seg-tab ${tab === "processes" ? "active" : ""}" data-cfg="processes">Processes</button>
          <button type="button" class="seg-tab ${tab === "holidays" ? "active" : ""}" data-cfg="holidays">Holidays (${(s.holidays || []).length})</button>
          <button type="button" class="seg-tab ${tab === "team" ? "active" : ""}" data-cfg="team">Team (${state.users.length})</button>
          <button type="button" class="seg-tab ${tab === "ai" ? "active" : ""}" data-cfg="ai">AI Copilot Vault</button>
        </div>
        <div id="cfgTabBody"></div>
      `;

      body.querySelectorAll("[data-cfg]").forEach(b => {
        b.onclick = () => { tab = b.dataset.cfg; paint(); };
      });

      const host = document.getElementById("cfgTabBody");

      if (tab === "branding") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div><label class="field-label"><span>Workspace Title</span></label><input id="cfgName" class="input" value="${C.escapeHtml(s.appName || "")}" /></div>
            <div><label class="field-label"><span>Workspace Subtitle</span></label><input id="cfgSub" class="input" value="${C.escapeHtml(s.appSubtitle || "")}" /></div>
            <div><label class="field-label"><span>Announcement Strip</span></label><input id="cfgAnn" class="input" value="${C.escapeHtml(s.announcement || "")}" /></div>
            <div class="grid-3">
              <div><label class="field-label"><span>Std Shift (Hrs)</span></label><input type="number" step="0.5" id="cfgStdH" class="input mono" value="${s.standardShiftHours || 9}" /></div>
              <div><label class="field-label"><span>Auto-Cap (Hrs)</span></label><input type="number" step="0.5" id="cfgCapH" class="input mono" value="${s.autoLogoutHours || 10}" /></div>
              <div><label class="field-label"><span>Max Break (Min)</span></label><input type="number" id="cfgBrkM" class="input mono" value="${s.maxBreakMinutes || 60}" /></div>
            </div>
            <button type="button" class="btn btn-amber" id="cfgSaveBrandBtn">Save Branding &amp; Rules</button>
            <button type="button" class="btn btn-teal" id="cfgInitTabsBtn">Initialize / Verify All 7 Google Sheet Tabs</button>
          </div>
        `;
        document.getElementById("cfgSaveBrandBtn").onclick = async () => {
          s.appName = document.getElementById("cfgName").value.trim() || "QnT Attendance & Roster";
          s.appSubtitle = document.getElementById("cfgSub").value.trim();
          s.announcement = document.getElementById("cfgAnn").value.trim();
          s.standardShiftHours = Number(document.getElementById("cfgStdH").value) || 9;
          s.autoLogoutHours = Number(document.getElementById("cfgCapH").value) || 10;
          s.maxBreakMinutes = Number(document.getElementById("cfgBrkM").value) || 60;
          await C.saveConfigAndAiKeyToSheets();
          renderCurrent();
          C.showToast("Workspace branding & shift rules saved.");
        };
        document.getElementById("cfgInitTabsBtn").onclick = () => C.initializeGoogleSheetTabs();
      }

      if (tab === "processes") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div>
              <label class="field-label"><span>MR QnT Processes (One per line — rename, reorder or add)</span></label>
              <textarea id="cfgProcArea" class="textarea mono" style="min-height:220px;">${C.escapeHtml((s.processes || []).join("\n"))}</textarea>
            </div>
            <button type="button" class="btn btn-amber" id="cfgSaveProcsBtn">Save Processes List</button>
          </div>
        `;
        document.getElementById("cfgSaveProcsBtn").onclick = async () => {
          const list = document.getElementById("cfgProcArea").value.split("\n").map(x => x.trim()).filter(Boolean);
          if (!list.length) return;
          s.processes = [...new Set(list)];
          await C.saveConfigAndAiKeyToSheets();
          renderCurrent();
          C.showToast(`Saved ${s.processes.length} QnT processes.`);
        };
      }

      if (tab === "holidays") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div style="display:grid;grid-template-columns:1fr 1.3fr 1fr auto;gap:6px;align-items:end;padding:10px;background:var(--bg-subtle);border-radius:var(--radius-sm);">
              <div><label class="field-label"><span>Date</span></label><input type="date" id="cfgHolDate" class="input mono" value="2027-01-26" /></div>
              <div><label class="field-label"><span>Holiday Name</span></label><input id="cfgHolName" class="input" placeholder="Holiday" /></div>
              <div><label class="field-label"><span>Type</span></label><input id="cfgHolType" class="input" value="Mandatory" /></div>
              <button type="button" class="btn btn-amber" id="cfgAddHolBtn">Add</button>
            </div>
            <div style="max-height:340px;overflow-y:auto;border:1px solid var(--border-glass);border-radius:var(--radius-sm);">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Name</th><th>Type</th><th></th></tr></thead>
                <tbody>
                  ${(s.holidays || []).slice().sort((a, b) => a.date.localeCompare(b.date)).map(h => `
                    <tr>
                      <td class="mono">${C.escapeHtml(h.date)}</td>
                      <td>${C.escapeHtml(h.name)}</td>
                      <td>${C.escapeHtml(h.type)}</td>
                      <td><button type="button" class="btn btn-sm btn-ghost" data-delhol="${C.escapeHtml(h.date)}">Remove</button></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
        document.getElementById("cfgAddHolBtn").onclick = async () => {
          const date = document.getElementById("cfgHolDate").value;
          const name = document.getElementById("cfgHolName").value.trim();
          const type = document.getElementById("cfgHolType").value.trim().toLowerCase().startsWith("opt") ? "Optional" : "Mandatory";
          if (!date || !name) return;
          s.holidays = (s.holidays || []).filter(h => h.date !== date);
          s.holidays.push({ date, name, type });
          await C.saveConfigAndAiKeyToSheets();
          paint();
          renderCurrent();
        };
        host.querySelectorAll("[data-delhol]").forEach(b => {
          b.onclick = async () => {
            s.holidays = (s.holidays || []).filter(h => h.date !== b.dataset.delhol);
            await C.saveConfigAndAiKeyToSheets();
            paint();
            renderCurrent();
          };
        });
      }

      if (tab === "team") {
        host.innerHTML = `
          <div style="display:grid;gap:12px;">
            <div style="padding:10px;background:var(--bg-subtle);border-radius:var(--radius-sm);">
              <label class="field-label"><span>Bulk Paste Associates (Email, Name, Process, Role)</span></label>
              <textarea id="cfgBulkTeam" class="textarea mono" placeholder="member@mediaradar.com, Full Name, VXO US Attribution, employee"></textarea>
              <button type="button" class="btn btn-sm btn-amber" id="cfgImportTeamBtn" style="margin-top:8px;">Import / Update Associates</button>
            </div>
            <div style="max-height:320px;overflow-y:auto;border:1px solid var(--border-glass);border-radius:var(--radius-sm);">
              <table class="data-table">
                <thead><tr><th>Associate</th><th>Process</th><th>Role</th><th>Status</th></tr></thead>
                <tbody>
                  ${state.users.map(u => `
                    <tr>
                      <td>
                        <div style="display:flex;align-items:center;gap:8px;">
                          ${C.renderAvatarHtml(u)}
                          <div>
                            <div style="font-weight:700;">${C.escapeHtml(u.name)}</div>
                            <div class="mono" style="font-size:0.71rem;color:var(--text-muted);">${C.escapeHtml(u.email)}</div>
                          </div>
                        </div>
                      </td>
                      <td>${C.escapeHtml(u.process)}</td>
                      <td><button type="button" class="btn btn-sm" data-trole="${C.escapeHtml(u.email)}">${C.escapeHtml(u.role.toUpperCase())}</button></td>
                      <td><button type="button" class="btn btn-sm btn-ghost" data-tstat="${C.escapeHtml(u.email)}">${C.escapeHtml(u.status)}</button></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
        document.getElementById("cfgImportTeamBtn").onclick = async () => {
          const lines = document.getElementById("cfgBulkTeam").value.split("\n").map(l => l.trim()).filter(Boolean);
          if (!lines.length) return;
          lines.forEach(line => {
            const p = line.split(/\t|,/).map(x => x.trim());
            const email = (p[0] || "").toLowerCase();
            if (!email.includes("@")) return;
            const name = p[1] || email.split("@")[0];
            const proc = p[2] || s.processes[0];
            const role = (p[3] || "employee").toLowerCase() === "admin" ? "admin" : "employee";
            const ex = state.users.find(u => u.email === email);
            if (ex) { ex.name = name; ex.process = proc; ex.role = role; ex.status = "active"; }
            else {
              state.users.push({ email, name, process: proc, role, shiftName: "General", shiftStart: "11:00", shiftEnd: "20:00", woffPreset: "Sat-Sun", status: "active", avatarUrl: "" });
            }
          });
          await C.persistUsersDirectory();
          paint();
          renderCurrent();
          C.showToast(`Updated ${lines.length} associate record(s).`);
        };
        host.querySelectorAll("[data-trole]").forEach(b => {
          b.onclick = async () => {
            const u = state.users.find(x => x.email === b.dataset.trole);
            if (!u) return;
            u.role = u.role === "admin" ? "employee" : "admin";
            await C.persistUsersDirectory();
            paint();
          };
        });
        host.querySelectorAll("[data-tstat]").forEach(b => {
          b.onclick = async () => {
            const u = state.users.find(x => x.email === b.dataset.tstat);
            if (!u) return;
            u.status = u.status === "inactive" ? "active" : "inactive";
            await C.persistUsersDirectory();
            paint();
            renderCurrent();
          };
        });
      }

      if (tab === "ai") {
        const maskedStatus = state.privateAiKey
          ? `Key stored in private Google Sheet (${state.privateAiKey.slice(0, 6)}...${state.privateAiKey.slice(-4)})`
          : "No cloud key saved yet — currently using Chrome Local AI / Smart Parser fallback";

        host.innerHTML = `
          <div style="display:grid;gap:14px;">
            <div class="policy-note-box" style="margin-top:0;">
              <strong>Why paste your key here instead of GitHub?</strong><br/>
              GitHub Pages repositories are public — committing any <code>AQ.</code> or <code>AIza</code> key into <code>config.js</code> causes automated scanners to revoke it. Saving it here writes it directly into your private Google Sheet's <code>App_Config</code> tab so only authenticated Sheet editors can load it.
            </div>
            <div>
              <label class="field-label"><span>Current Vault Status</span></label>
              <div class="mono" style="font-size:0.8rem;padding:8px 10px;border-radius:var(--radius-xs);background:var(--bg-subtle);color:var(--teal-300);">${C.escapeHtml(maskedStatus)}</div>
            </div>
            <div>
              <label class="field-label"><span>Paste Gemini / Vertex Express API Key (AQ.... or AIza...)</span></label>
              <input type="password" id="cfgAiKeyInp" class="input mono" value="${C.escapeHtml(state.privateAiKey || "")}" placeholder="Paste your AQ. or AIza key here..." />
            </div>
            <div>
              <label class="field-label"><span>Gemini Model ID</span></label>
              <input type="text" id="cfgAiModelInp" class="input mono" value="${C.escapeHtml(s.aiModel || "gemini-2.5-flash")}" />
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-amber" id="cfgSaveAiBtn">Save Key to Private Google Sheet</button>
              <button type="button" class="btn btn-teal" id="cfgTestAiBtn">Test AI Connection</button>
            </div>
            <div id="cfgAiTestOut" class="mono" style="font-size:0.78rem;color:var(--text-secondary);"></div>
          </div>
        `;
        document.getElementById("cfgSaveAiBtn").onclick = async () => {
          state.privateAiKey = document.getElementById("cfgAiKeyInp").value.trim();
          s.aiModel = document.getElementById("cfgAiModelInp").value.trim() || "gemini-2.5-flash";
          await C.saveConfigAndAiKeyToSheets();
          paint();
          C.showToast("AI key stored privately in Google Sheet App_Config.", { variant: "sparkle" });
        };
        document.getElementById("cfgTestAiBtn").onclick = async () => {
          state.privateAiKey = document.getElementById("cfgAiKeyInp").value.trim();
          s.aiModel = document.getElementById("cfgAiModelInp").value.trim() || "gemini-2.5-flash";
          const outEl = document.getElementById("cfgAiTestOut");
          outEl.textContent = "Testing AI response...";
          const res = await C.aiGenerateAdminBrief(C.getTodayDateStr(), {
            totalRostered: state.users.length, workingHeads: state.users.length, coveragePct: 100,
            leaveCount: 0, woffCount: 0, clockedInCount: 1, totalProduction: 100, flaggedExceptions: 0, processes: []
          });
          outEl.textContent = `Connected via: ${res.source}`;
        };
      }
    }

    C.openDrawer({
      title: "Admin Workspace Configuration",
      subtitle: "Live zero-code customization stored in Google Sheets.",
      bodyHtml: "<div></div>",
      footerButtons: [{ label: "Close", primary: true, onClick: C.closeDrawer }]
    });
    paint();
  }

  // ==========================================================================
  // CSV EXPORT HELPERS
  // ==========================================================================
  function downloadCsv(filename, rows2d) {
    const csv = rows2d
      .map(r => r.map(cell => '"' + String(cell == null ? "" : cell).split('"').join('""') + '"').join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  function exportMatrixCsv(usersList, days, filename) {
    const header = ["Associate Name", "Email", "Process", "Base Shift", "Shift Timing"].concat(days.map(d => d.dateStr));
    const rows = [header];
    usersList.forEach(u => {
      const r = [u.name, u.email, u.process, u.shiftName, `${u.shiftStart} - ${u.shiftEnd}`];
      days.forEach(d => r.push(C.getEffectiveRosterCell(u, d.dateStr).statusCode));
      rows.push(r);
    });
    downloadCsv(filename, rows);
  }

  window.QNT_VIEWS = {
    renderCurrent,
    openAdminConfigurationDrawer,
    openAdminMemberOverrideDrawer
  };
})();
