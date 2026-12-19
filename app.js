(() => {
  "use strict";

  // =========================================================================
  // Constants & Storage Keys
  // =========================================================================
  const KG_PER_LB = 0.45359237;
  const LB_PER_KG = 2.2046226218;

  const STORAGE_KEYS = {
    ENTRIES: "weightlog_entries_v1",
    PREFS: "weightlog_prefs_v1",
    SUPABASE: "weightlog_supabase_v1",
    THEME: "weightlog_theme_v1",
  };

  const SCHEMA_SQL = `-- Run in Supabase Dashboard -> SQL Editor -> New Query
create table if not exists public.weight_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  weight_kg numeric(6, 2) not null check (weight_kg > 0 and weight_kg < 500),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_weight_entries_user_date
  on public.weight_entries (user_id, entry_date desc);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  unit text not null default 'kg' check (unit in ('kg', 'lbs')),
  goal_weight_kg numeric(6, 2) check (goal_weight_kg is null or (goal_weight_kg > 0 and goal_weight_kg < 500)),
  updated_at timestamptz not null default now()
);

alter table public.weight_entries enable row level security;
alter table public.user_preferences enable row level security;

create policy "Users can view own weight entries" on public.weight_entries for select using (auth.uid() = user_id);
create policy "Users can insert own weight entries" on public.weight_entries for insert with check (auth.uid() = user_id);
create policy "Users can update own weight entries" on public.weight_entries for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own weight entries" on public.weight_entries for delete using (auth.uid() = user_id);

create policy "Users can view own preferences" on public.user_preferences for select using (auth.uid() = user_id);
create policy "Users can insert own preferences" on public.user_preferences for insert with check (auth.uid() = user_id);
create policy "Users can update own preferences" on public.user_preferences for update using (auth.uid() = user_id) with check (auth.uid() = user_id);`;

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    entries: [], // { id, entry_date: 'YYYY-MM-DD', weight_kg: number, note: string, created_at, updated_at, deleted_at }
    prefs: {
      unit: "kg",
      goal_weight_kg: null,
      updated_at: null,
    },
    chartRange: "30",
    searchQuery: "",
    editingId: null,
    authMode: "signin",
    supabaseClient: null,
    session: null,
    syncState: "local", // 'local' | 'syncing' | 'synced' | 'error'
    lastSyncedAt: null,
    parsedImports: [],
    undoBackup: null,
  };

  let syncDebounceTimer = null;
  let toastTimer = null;

  // =========================================================================
  // DOM References
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  const dom = {
    unitKgBtn: $("unit-kg-btn"),
    unitLbsBtn: $("unit-lbs-btn"),
    openImportBtn: $("open-import-btn"),
    openSyncBtn: $("open-sync-btn"),
    syncStatusLabel: $("sync-status-label"),
    themeToggleBtn: $("theme-toggle-btn"),
    themeIconMoon: $("theme-icon-moon"),
    themeIconSun: $("theme-icon-sun"),

    weightForm: $("weight-form"),
    editingEntryId: $("editing-entry-id"),
    weightInput: $("weight-input"),
    dateInput: $("date-input"),
    noteInput: $("note-input"),
    submitEntryBtn: $("submit-entry-btn"),
    submitBtnText: $("submit-btn-text"),
    cancelEditBtn: $("cancel-edit-btn"),
    formError: $("form-error"),
    quickLogHeading: $("quick-log-heading"),
    formModeHint: $("form-mode-hint"),

    statLatest: $("stat-latest"),
    statLatestDelta: $("stat-latest-delta"),
    statLatestDate: $("stat-latest-date"),
    statAvg: $("stat-avg"),
    statTotalChange: $("stat-total-change"),
    statStartRef: $("stat-start-ref"),
    statGoal: $("stat-goal"),
    editGoalBtn: $("edit-goal-btn"),
    goalProgressWrap: $("goal-progress-wrap"),
    goalBarFill: $("goal-bar-fill"),
    statGoalRemaining: $("stat-goal-remaining"),
    statGoalEmpty: $("stat-goal-empty"),

    chartEmpty: $("chart-empty"),
    loadSampleBtn: $("load-sample-btn"),
    trendSvg: $("trend-svg"),
    chartTooltip: $("chart-tooltip"),
    legendGoalItem: $("legend-goal-item"),
    chartContainer: $("chart-container"),

    entriesList: $("entries-list"),
    entriesCountLabel: $("entries-count-label"),
    searchInput: $("search-input"),
    exportCsvBtn: $("export-csv-btn"),

    // Goal Modal
    goalModal: $("goal-modal"),
    goalForm: $("goal-form"),
    goalWeightInput: $("goal-weight-input"),
    clearGoalBtn: $("clear-goal-btn"),

    // Import Modal
    importModal: $("import-modal"),
    notesPasteInput: $("notes-paste-input"),
    importDefaultUnit: $("import-default-unit"),
    importPreviewSection: $("import-preview-section"),
    importPreviewCount: $("import-preview-count"),
    importSkippedCount: $("import-skipped-count"),
    importPreviewList: $("import-preview-list"),
    confirmImportBtn: $("confirm-import-btn"),

    // Sync Modal
    syncModal: $("sync-modal"),
    supabaseConnBadge: $("supabase-conn-badge"),
    supabaseConfigForm: $("supabase-config-form"),
    supabaseUrlInput: $("supabase-url-input"),
    supabaseKeyInput: $("supabase-key-input"),
    disconnectSupabaseBtn: $("disconnect-supabase-btn"),
    syncAuthPanel: $("sync-auth-panel"),
    syncLastTime: $("sync-last-time"),
    authSignedOut: $("auth-signed-out"),
    authSignedIn: $("auth-signed-in"),
    tabSignin: $("tab-signin"),
    tabSignup: $("tab-signup"),
    authForm: $("auth-form"),
    authEmailInput: $("auth-email-input"),
    authPasswordInput: $("auth-password-input"),
    authMessage: $("auth-message"),
    authSubmitBtn: $("auth-submit-btn"),
    magicLinkBtn: $("magic-link-btn"),
    accountEmailDisplay: $("account-email-display"),
    accountSyncDetail: $("account-sync-detail"),
    signoutBtn: $("signout-btn"),
    manualSyncBtn: $("manual-sync-btn"),
    syncFeedback: $("sync-feedback"),
    copySqlBtn: $("copy-sql-btn"),

    // Toast
    toast: $("toast"),
    toastMessage: $("toast-message"),
    toastActionBtn: $("toast-action-btn"),
  };

  // =========================================================================
  // Utility Helpers
  // =========================================================================
  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate) return "";
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function formatShortDate(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function kgToDisplay(kg, unit = state.prefs.unit) {
    return unit === "lbs" ? kg * LB_PER_KG : kg;
  }

  function displayToKg(val, unit = state.prefs.unit) {
    return unit === "lbs" ? val * KG_PER_LB : val;
  }

  function formatWeight(kg, unit = state.prefs.unit, withUnit = true) {
    const v = kgToDisplay(kg, unit);
    const rounded = (Math.round(v * 10) / 10).toFixed(1);
    return withUnit ? `${rounded} ${unit}` : rounded;
  }

  function formatDelta(deltaKg, unit = state.prefs.unit) {
    const v = kgToDisplay(deltaKg, unit);
    const rounded = Math.round(v * 10) / 10;
    const sign = rounded > 0 ? "+" : "";
    return `${sign}${rounded.toFixed(1)} ${unit}`;
  }

  function activeEntriesAsc() {
    return state.entries
      .filter((e) => !e.deleted_at)
      .sort((a, b) => {
        if (a.entry_date !== b.entry_date) return a.entry_date.localeCompare(b.entry_date);
        return (a.created_at || "").localeCompare(b.created_at || "");
      });
  }

  function activeEntriesDesc() {
    return activeEntriesAsc().reverse();
  }

  function computeMovingAverage(ascEntries, windowDays = 7) {
    return ascEntries.map((entry, idx) => {
      const targetTime = new Date(entry.entry_date + "T00:00:00").getTime();
      const cutoff = targetTime - (windowDays - 1) * 86400000;
      let sum = 0;
      let count = 0;
      for (let j = idx; j >= 0; j--) {
        const t = new Date(ascEntries[j].entry_date + "T00:00:00").getTime();
        if (t < cutoff) break;
        sum += Number(ascEntries[j].weight_kg);
        count++;
      }
      return {
        ...entry,
        avg_kg: count > 0 ? sum / count : Number(entry.weight_kg),
      };
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // =========================================================================
  // Persistence (Local Storage)
  // =========================================================================
  function loadLocalData() {
    try {
      const rawEntries = localStorage.getItem(STORAGE_KEYS.ENTRIES);
      if (rawEntries) {
        const parsed = JSON.parse(rawEntries);
        if (Array.isArray(parsed)) state.entries = parsed;
      }
    } catch (_) {
      state.entries = [];
    }

    try {
      const rawPrefs = localStorage.getItem(STORAGE_KEYS.PREFS);
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs);
        if (parsed && typeof parsed === "object") {
          state.prefs = { ...state.prefs, ...parsed };
        }
      }
    } catch (_) {}
  }

  function saveLocalData() {
    localStorage.setItem(STORAGE_KEYS.ENTRIES, JSON.stringify(state.entries));
    localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(state.prefs));
  }

  function getSavedSupabaseConfig() {
    const fileCfg = window.WEIGHTLOG_CONFIG || {};
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.SUPABASE) || "{}");
    } catch (_) {}
    return {
      url: (stored.url || fileCfg.supabaseUrl || "").trim(),
      anonKey: (stored.anonKey || fileCfg.supabaseAnonKey || "").trim(),
      fromFile: !stored.url && Boolean(fileCfg.supabaseUrl),
    };
  }

  // =========================================================================
  // Theme
  // =========================================================================
  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    dom.themeIconMoon.classList.toggle("hidden", isDark);
    dom.themeIconSun.classList.toggle("hidden", !isDark);
    localStorage.setItem(STORAGE_KEYS.THEME, isDark ? "dark" : "light");
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    if (saved === "dark" || saved === "light") {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      applyTheme("dark");
    } else {
      applyTheme("light");
    }
  }

  // =========================================================================
  // Toast Notifications
  // =========================================================================
  function showToast(message, actionLabel = null, onAction = null) {
    clearTimeout(toastTimer);
    dom.toastMessage.textContent = message;
    if (actionLabel && onAction) {
      dom.toastActionBtn.textContent = actionLabel;
      dom.toastActionBtn.classList.remove("hidden");
      dom.toastActionBtn.onclick = () => {
        onAction();
        dom.toast.classList.add("hidden");
      };
    } else {
      dom.toastActionBtn.classList.add("hidden");
      dom.toastActionBtn.onclick = null;
    }
    dom.toast.classList.remove("hidden");
    toastTimer = setTimeout(() => {
      dom.toast.classList.add("hidden");
    }, 4500);
  }

  // =========================================================================
  // Rendering: Units, Summary, Entries, Chart
  // =========================================================================
  function renderUnits() {
    const unit = state.prefs.unit;
    dom.unitKgBtn.classList.toggle("active", unit === "kg");
    dom.unitLbsBtn.classList.toggle("active", unit === "lbs");
    document.querySelectorAll(".unit-label").forEach((el) => {
      el.textContent = unit;
    });
    dom.weightInput.placeholder = unit === "kg" ? "75.4" : "166.2";
    dom.goalWeightInput.placeholder = unit === "kg" ? "72.0" : "158.5";
    dom.importDefaultUnit.value = unit;
  }

  function renderSummary() {
    const asc = activeEntriesAsc();
    const withAvg = computeMovingAverage(asc, 7);
    const latest = withAvg[withAvg.length - 1] || null;
    const prev = withAvg[withAvg.length - 2] || null;
    const first = withAvg[0] || null;

    if (!latest) {
      dom.statLatest.textContent = "—";
      dom.statLatestDelta.classList.add("hidden");
      dom.statLatestDate.textContent = "No entries yet";
      dom.statAvg.textContent = "—";
      dom.statTotalChange.textContent = "—";
      dom.statStartRef.textContent = "Since first weigh-in";
    } else {
      dom.statLatest.textContent = formatWeight(latest.weight_kg);
      dom.statLatestDate.textContent = formatDisplayDate(latest.entry_date);
      dom.statAvg.textContent = formatWeight(latest.avg_kg);

      if (prev) {
        const diff = Number(latest.weight_kg) - Number(prev.weight_kg);
        dom.statLatestDelta.textContent = formatDelta(diff);
        dom.statLatestDelta.className = `delta-badge ${diff < -0.04 ? "down" : diff > 0.04 ? "up" : "neutral"}`;
        dom.statLatestDelta.classList.remove("hidden");
      } else {
        dom.statLatestDelta.classList.add("hidden");
      }

      if (first && asc.length > 1) {
        const totalDiff = Number(latest.weight_kg) - Number(first.weight_kg);
        dom.statTotalChange.textContent = formatDelta(totalDiff);
        dom.statStartRef.textContent = `From ${formatWeight(first.weight_kg)} on ${formatShortDate(first.entry_date)}`;
      } else {
        dom.statTotalChange.textContent = "0.0 " + state.prefs.unit;
        dom.statStartRef.textContent = "Baseline logged";
      }
    }

    // Goal card
    const goalKg = state.prefs.goal_weight_kg;
    if (goalKg && Number(goalKg) > 0) {
      dom.statGoal.textContent = formatWeight(goalKg);
      dom.editGoalBtn.textContent = "Edit";
      dom.legendGoalItem.classList.remove("hidden");

      if (latest && first) {
        const startKg = Number(first.weight_kg);
        const currKg = Number(latest.weight_kg);
        const remainingKg = currKg - Number(goalKg);
        const totalDistance = Math.abs(startKg - Number(goalKg));
        let pct = 0;

        if (totalDistance < 0.05) {
          pct = 100;
        } else {
          const covered = startKg > goalKg ? startKg - currKg : currKg - startKg;
          pct = Math.max(0, Math.min(100, (covered / totalDistance) * 100));
        }

        dom.goalBarFill.style.width = `${pct.toFixed(0)}%`;
        dom.goalProgressWrap.classList.remove("hidden");
        dom.statGoalEmpty.classList.add("hidden");

        if (Math.abs(remainingKg) < 0.1) {
          dom.statGoalRemaining.textContent = "Goal reached!";
        } else {
          const dir = remainingKg > 0 ? "to lose" : "to gain";
          dom.statGoalRemaining.textContent = `${formatWeight(Math.abs(remainingKg))} ${dir} (${pct.toFixed(0)}%)`;
        }
      } else {
        dom.goalProgressWrap.classList.add("hidden");
        dom.statGoalEmpty.textContent = "Log a weigh-in to track progress";
        dom.statGoalEmpty.classList.remove("hidden");
      }
    } else {
      dom.statGoal.textContent = "Not set";
      dom.editGoalBtn.textContent = "Set goal";
      dom.goalProgressWrap.classList.add("hidden");
      dom.statGoalEmpty.textContent = "Track distance to target";
      dom.statGoalEmpty.classList.remove("hidden");
      dom.legendGoalItem.classList.add("hidden");
    }
  }

  function renderEntries() {
    const desc = activeEntriesDesc();
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = q
      ? desc.filter(
          (e) =>
            e.entry_date.includes(q) ||
            formatDisplayDate(e.entry_date).toLowerCase().includes(q) ||
            (e.note || "").toLowerCase().includes(q)
        )
      : desc;

    dom.entriesCountLabel.textContent = `${desc.length} ${desc.length === 1 ? "weigh-in" : "weigh-ins"} logged`;

    if (filtered.length === 0) {
      dom.entriesList.innerHTML = `<div class="entries-empty">${
        desc.length === 0
          ? "No entries yet. Log your first weight above or import from your notes app."
          : "No entries match your filter."
      }</div>`;
      return;
    }

    // Build lookup of previous entry for delta badge
    const asc = activeEntriesAsc();
    const prevMap = new Map();
    for (let i = 1; i < asc.length; i++) {
      prevMap.set(asc[i].id, Number(asc[i].weight_kg) - Number(asc[i - 1].weight_kg));
    }

    const html = filtered
      .map((entry) => {
        const delta = prevMap.has(entry.id) ? prevMap.get(entry.id) : null;
        let deltaHtml = `<span class="delta-badge neutral entry-delta">—</span>`;
        if (delta !== null) {
          const cls = delta < -0.04 ? "down" : delta > 0.04 ? "up" : "neutral";
          deltaHtml = `<span class="delta-badge ${cls} entry-delta">${escapeHtml(formatDelta(delta))}</span>`;
        }

        const noteText = (entry.note || "").trim();
        const noteHtml = noteText
          ? `<span class="entry-note" title="${escapeHtml(noteText)}">${escapeHtml(noteText)}</span>`
          : `<span class="entry-note empty">No note</span>`;

        return `
          <div class="entry-row" role="listitem" data-id="${escapeHtml(entry.id)}">
            <span class="entry-date">${escapeHtml(formatDisplayDate(entry.entry_date))}</span>
            <span class="entry-weight">${escapeHtml(formatWeight(entry.weight_kg))}</span>
            ${deltaHtml}
            ${noteHtml}
            <div class="entry-actions">
              <button type="button" class="entry-action-btn edit" data-action="edit" data-id="${escapeHtml(entry.id)}">Edit</button>
              <button type="button" class="entry-action-btn delete" data-action="delete" data-id="${escapeHtml(entry.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join("");

    dom.entriesList.innerHTML = html;
  }

  // =========================================================================
  // Custom Responsive Interactive SVG Chart
  // =========================================================================
  function renderChart() {
    const asc = activeEntriesAsc();
    const withAvg = computeMovingAverage(asc, 7);

    if (withAvg.length === 0) {
      dom.chartEmpty.classList.remove("hidden");
      dom.trendSvg.classList.add("hidden");
      dom.chartTooltip.classList.add("hidden");
      return;
    }

    dom.chartEmpty.classList.add("hidden");
    dom.trendSvg.classList.remove("hidden");

    // Filter by selected range
    let series = withAvg;
    if (state.chartRange !== "all") {
      const days = Number(state.chartRange);
      const latestTime = new Date(withAvg[withAvg.length - 1].entry_date + "T00:00:00").getTime();
      const cutoff = latestTime - (days - 1) * 86400000;
      const inRange = withAvg.filter((d) => new Date(d.entry_date + "T00:00:00").getTime() >= cutoff);
      series = inRange.length > 0 ? inRange : withAvg.slice(-1);
    }

    const width = Math.max(dom.chartContainer.clientWidth || 760, 320);
    const height = 270;
    const pad = { top: 18, right: 20, bottom: 32, left: 50 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const unit = state.prefs.unit;
    const values = series.flatMap((d) => [kgToDisplay(d.weight_kg, unit), kgToDisplay(d.avg_kg, unit)]);
    const goalVal = state.prefs.goal_weight_kg ? kgToDisplay(state.prefs.goal_weight_kg, unit) : null;
    if (goalVal !== null) values.push(goalVal);

    let minVal = Math.min(...values);
    let maxVal = Math.max(...values);
    const span = maxVal - minVal;
    const margin = span < 1 ? 1.5 : span * 0.16;
    minVal = Math.floor((minVal - margin) * 2) / 2;
    maxVal = Math.ceil((maxVal + margin) * 2) / 2;
    if (maxVal === minVal) {
      minVal -= 1;
      maxVal += 1;
    }

    const times = series.map((d) => new Date(d.entry_date + "T00:00:00").getTime());
    const minT = times[0];
    const maxT = times[times.length - 1];

    const xScale = (t) => {
      if (maxT === minT) return pad.left + plotW / 2;
      return pad.left + ((t - minT) / (maxT - minT)) * plotW;
    };

    const yScale = (v) => pad.top + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

    // Build SVG parts
    const parts = [];
    parts.push(`<defs>
      <linearGradient id="avgAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--chart-avg)" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="var(--chart-avg)" stop-opacity="0.0"/>
      </linearGradient>
    </defs>`);

    // Horizontal grid lines & Y labels
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const val = minVal + ((maxVal - minVal) * i) / yTicks;
      const y = yScale(val);
      parts.push(
        `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />`
      );
      parts.push(
        `<text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${val.toFixed(1)}</text>`
      );
    }

    // X-axis date labels (up to 5 evenly spaced)
    const xLabelCount = Math.min(series.length, width < 480 ? 3 : 5);
    if (xLabelCount === 1) {
      const x = xScale(times[0]);
      parts.push(
        `<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${escapeHtml(formatShortDate(series[0].entry_date))}</text>`
      );
    } else {
      for (let i = 0; i < xLabelCount; i++) {
        const idx = Math.round((i * (series.length - 1)) / (xLabelCount - 1));
        const x = xScale(times[idx]);
        const anchor = i === 0 ? "start" : i === xLabelCount - 1 ? "end" : "middle";
        parts.push(
          `<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${escapeHtml(formatShortDate(series[idx].entry_date))}</text>`
        );
      }
    }

    // Goal dashed line
    if (goalVal !== null) {
      const gy = yScale(goalVal);
      parts.push(
        `<line x1="${pad.left}" y1="${gy.toFixed(1)}" x2="${width - pad.right}" y2="${gy.toFixed(1)}" stroke="var(--chart-goal)" stroke-width="1.5" stroke-dasharray="5 5" />`
      );
      parts.push(
        `<text x="${width - pad.right}" y="${(gy - 6).toFixed(1)}" text-anchor="end" fill="var(--chart-goal)" font-family="var(--font-mono)" font-size="10.5" font-weight="500">Goal ${goalVal.toFixed(1)} ${unit}</text>`
      );
    }

    // Coordinates
    const pts = series.map((d, i) => ({
      entry: d,
      x: xScale(times[i]),
      yDaily: yScale(kgToDisplay(d.weight_kg, unit)),
      yAvg: yScale(kgToDisplay(d.avg_kg, unit)),
    }));

    // Subtle daily polyline
    if (pts.length > 1) {
      const dailyPath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yDaily.toFixed(1)}`).join(" ");
      parts.push(`<path d="${dailyPath}" fill="none" stroke="var(--chart-daily)" stroke-width="1.25" stroke-opacity="0.45" />`);

      // Smooth 7-day average path (Catmull-Rom -> cubic Bezier)
      const avgPath = buildSmoothPath(pts.map((p) => ({ x: p.x, y: p.yAvg })));
      const areaPath = `${avgPath} L${pts[pts.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
      parts.push(`<path d="${areaPath}" fill="url(#avgAreaGrad)" />`);
      parts.push(`<path d="${avgPath}" fill="none" stroke="var(--chart-avg)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />`);
    }

    // Daily dots + invisible hit targets
    pts.forEach((p, idx) => {
      parts.push(
        `<circle cx="${p.x.toFixed(1)}" cy="${p.yDaily.toFixed(1)}" r="3.6" fill="var(--surface)" stroke="var(--chart-daily)" stroke-width="1.8" />`
      );
      parts.push(
        `<circle class="chart-hit" data-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.yDaily.toFixed(1)}" r="14" fill="transparent" style="cursor:pointer" />`
      );
    });

    dom.trendSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    dom.trendSvg.innerHTML = parts.join("");

    // Bind tooltip hover
    dom.trendSvg.querySelectorAll(".chart-hit").forEach((circle) => {
      const showTip = () => {
        const idx = Number(circle.getAttribute("data-idx"));
        const p = pts[idx];
        if (!p) return;
        const noteLine = p.entry.note ? `<div style="opacity:0.8;max-width:200px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.entry.note)}</div>` : "";
        dom.chartTooltip.innerHTML = `
          <div>${escapeHtml(formatDisplayDate(p.entry.entry_date))}</div>
          <div><strong>${escapeHtml(formatWeight(p.entry.weight_kg))}</strong> <span style="opacity:0.75">· 7d avg ${escapeHtml(formatWeight(p.entry.avg_kg))}</span></div>
          ${noteLine}
        `;
        dom.chartTooltip.style.left = `${(p.x / width) * 100}%`;
        dom.chartTooltip.style.top = `${p.yDaily}px`;
        dom.chartTooltip.classList.remove("hidden");
      };
      circle.addEventListener("mouseenter", showTip);
      circle.addEventListener("click", showTip);
    });

    dom.trendSvg.onmouseleave = () => {
      dom.chartTooltip.classList.add("hidden");
    };
  }

  function buildSmoothPath(points) {
    if (points.length === 0) return "";
    if (points.length === 1) return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
    let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i === 0 ? i : i - 1];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2 < points.length ? i + 2 : i + 1];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
  }

  function renderAll() {
    renderUnits();
    renderSummary();
    renderChart();
    renderEntries();
    renderSyncStatus();
  }

  // =========================================================================
  // CRUD Operations
  // =========================================================================
  function handleFormSubmit(e) {
    e.preventDefault();
    dom.formError.classList.add("hidden");

    const rawWeight = parseFloat(dom.weightInput.value);
    const entryDate = dom.dateInput.value;
    const note = dom.noteInput.value.trim();

    if (!entryDate) {
      showFormError("Please select a date.");
      return;
    }
    if (Number.isNaN(rawWeight) || rawWeight <= 0) {
      showFormError("Please enter a valid weight.");
      return;
    }

    const weightKg = Math.round(displayToKg(rawWeight) * 100) / 100;
    if (weightKg < 15 || weightKg > 450) {
      showFormError(`Weight seems out of range (${formatWeight(weightKg)}). Check your selected unit.`);
      return;
    }

    const now = new Date().toISOString();

    if (state.editingId) {
      const existing = state.entries.find((item) => item.id === state.editingId);
      if (existing) {
        existing.entry_date = entryDate;
        existing.weight_kg = weightKg;
        existing.note = note;
        existing.updated_at = now;
        existing.deleted_at = null;
      }
      resetFormMode();
      showToast("Entry updated");
    } else {
      state.entries.push({
        id: generateId(),
        entry_date: entryDate,
        weight_kg: weightKg,
        note,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      dom.weightInput.value = "";
      dom.noteInput.value = "";
      showToast(`Logged ${formatWeight(weightKg)}`);
    }

    saveLocalData();
    renderAll();
    scheduleCloudSync();
  }

  function showFormError(msg) {
    dom.formError.textContent = msg;
    dom.formError.classList.remove("hidden");
  }

  function startEditEntry(id) {
    const entry = state.entries.find((e) => e.id === id && !e.deleted_at);
    if (!entry) return;
    state.editingId = id;
    dom.editingEntryId.value = id;
    dom.weightInput.value = formatWeight(entry.weight_kg, state.prefs.unit, false);
    dom.dateInput.value = entry.entry_date;
    dom.noteInput.value = entry.note || "";
    dom.quickLogHeading.textContent = "Edit weigh-in";
    dom.submitBtnText.textContent = "Save Changes";
    dom.cancelEditBtn.classList.remove("hidden");
    dom.weightInput.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetFormMode() {
    state.editingId = null;
    dom.editingEntryId.value = "";
    dom.quickLogHeading.textContent = "Log today's weight";
    dom.submitBtnText.textContent = "Log Weight";
    dom.cancelEditBtn.classList.add("hidden");
    dom.weightInput.value = "";
    dom.noteInput.value = "";
    dom.dateInput.value = todayISO();
    dom.formError.classList.add("hidden");
  }

  function deleteEntry(id) {
    const entry = state.entries.find((e) => e.id === id && !e.deleted_at);
    if (!entry) return;

    const prevUpdated = entry.updated_at;
    entry.deleted_at = new Date().toISOString();
    entry.updated_at = entry.deleted_at;

    if (state.editingId === id) resetFormMode();

    saveLocalData();
    renderAll();
    scheduleCloudSync();

    showToast(`Deleted entry from ${formatShortDate(entry.entry_date)}`, "Undo", () => {
      entry.deleted_at = null;
      entry.updated_at = new Date().toISOString() > prevUpdated ? new Date().toISOString() : prevUpdated;
      saveLocalData();
      renderAll();
      scheduleCloudSync();
    });
  }

  function loadSampleData() {
    const now = new Date();
    const sampleOffsets = [
      { daysAgo: 28, kg: 82.4, note: "Starting point — morning fasted" },
      { daysAgo: 26, kg: 82.1, note: "" },
      { daysAgo: 24, kg: 82.3, note: "Salty dinner last night" },
      { daysAgo: 21, kg: 81.7, note: "30 min jog" },
      { daysAgo: 19, kg: 81.5, note: "" },
      { daysAgo: 16, kg: 81.2, note: "Consistent sleep this week" },
      { daysAgo: 14, kg: 81.4, note: "Weekend brunch" },
      { daysAgo: 11, kg: 80.8, note: "" },
      { daysAgo: 9, kg: 80.5, note: "Feeling lighter" },
      { daysAgo: 6, kg: 80.3, note: "" },
      { daysAgo: 4, kg: 80.0, note: "Hit 80 kg milestone" },
      { daysAgo: 2, kg: 79.8, note: "Morning fasted" },
      { daysAgo: 0, kg: 79.6, note: "Steady progress" },
    ];

    const ts = new Date().toISOString();
    sampleOffsets.forEach((item) => {
      const d = new Date(now);
      d.setDate(d.getDate() - item.daysAgo);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      state.entries.push({
        id: generateId(),
        entry_date: iso,
        weight_kg: item.kg,
        note: item.note,
        created_at: ts,
        updated_at: ts,
        deleted_at: null,
      });
    });

    if (!state.prefs.goal_weight_kg) {
      state.prefs.goal_weight_kg = 76.0;
      state.prefs.updated_at = ts;
    }

    saveLocalData();
    renderAll();
    scheduleCloudSync();
    showToast("Sample data loaded");
  }

  // =========================================================================
  // Notes App Importer
  // =========================================================================
  const MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };

  function parseNotesText(rawText, defaultUnit) {
    const lines = rawText.split(/\r?\n/);
    const currentYear = new Date().getFullYear();
    const parsed = [];
    let skipped = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      let working = line;
      let entryDate = null;

      // 1) ISO date: YYYY-MM-DD or YYYY/MM/DD
      const isoMatch = working.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
      if (isoMatch) {
        entryDate = makeValidISO(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
        working = working.replace(isoMatch[0], " ");
      }

      // 2) Month name first: "Dec 12, 2026" or "Dec 12"
      if (!entryDate) {
        const m1 = working.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?\b/i);
        if (m1) {
          const month = MONTHS[m1[1].toLowerCase()];
          const day = Number(m1[2]);
          const year = m1[3] ? Number(m1[3]) : currentYear;
          entryDate = makeValidISO(year, month, day);
          working = working.replace(m1[0], " ");
        }
      }

      // 3) Day first with month name: "12 Dec 2026" or "12 Dec"
      if (!entryDate) {
        const m2 = working.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:,?\s*(20\d{2}))?\b/i);
        if (m2) {
          const day = Number(m2[1]);
          const month = MONTHS[m2[2].toLowerCase()];
          const year = m2[3] ? Number(m2[3]) : currentYear;
          entryDate = makeValidISO(year, month, day);
          working = working.replace(m2[0], " ");
        }
      }

      // 4) Slash/dash numeric date: MM/DD/YYYY, DD/MM/YYYY, or MM/DD
      if (!entryDate) {
        const slashMatch = working.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](20\d{2}|\d{2}))?\b/);
        if (slashMatch) {
          const a = Number(slashMatch[1]);
          const b = Number(slashMatch[2]);
          let year = currentYear;
          if (slashMatch[3]) {
            year = slashMatch[3].length === 2 ? 2000 + Number(slashMatch[3]) : Number(slashMatch[3]);
          }
          // If first number > 12, treat as DD/MM; otherwise MM/DD
          const month = a > 12 ? b : a;
          const day = a > 12 ? a : b;
          entryDate = makeValidISO(year, month, day);
          working = working.replace(slashMatch[0], " ");
        }
      }

      if (!entryDate) {
        skipped++;
        continue;
      }

      // Extract weight with optional unit
      const weightMatch = working.match(/(\d{2,3}(?:\.\d{1,2})?)\s*(kg|kgs|kilograms?|lb|lbs|pounds?)?\b/i);
      if (!weightMatch) {
        skipped++;
        continue;
      }

      const num = parseFloat(weightMatch[1]);
      const rawUnit = (weightMatch[2] || "").toLowerCase();
      const unit = rawUnit.startsWith("lb") || rawUnit.startsWith("pound")
        ? "lbs"
        : rawUnit.startsWith("kg") || rawUnit.startsWith("kilo")
          ? "kg"
          : defaultUnit;

      const weightKg = Math.round(displayToKg(num, unit) * 100) / 100;
      if (weightKg < 15 || weightKg > 450) {
        skipped++;
        continue;
      }

      working = working.replace(weightMatch[0], " ");
      const note = working.replace(/^[\s,:;\-–—|]+|[\s,:;\-–—|]+$/g, "").replace(/\s{2,}/g, " ");

      parsed.push({ entry_date: entryDate, weight_kg: weightKg, note });
    }

    return { parsed, skipped };
  }

  function makeValidISO(year, month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function updateImportPreview() {
    const raw = dom.notesPasteInput.value;
    const { parsed, skipped } = parseNotesText(raw, dom.importDefaultUnit.value);
    state.parsedImports = parsed;

    if (!raw.trim()) {
      dom.importPreviewSection.classList.add("hidden");
      dom.confirmImportBtn.disabled = true;
      return;
    }

    dom.importPreviewSection.classList.remove("hidden");
    dom.importPreviewCount.textContent = `${parsed.length} ${parsed.length === 1 ? "entry" : "entries"} recognized`;
    dom.importSkippedCount.textContent = skipped > 0 ? `${skipped} line${skipped === 1 ? "" : "s"} skipped` : "";
    dom.confirmImportBtn.disabled = parsed.length === 0;

    dom.importPreviewList.innerHTML = parsed
      .slice(0, 50)
      .map(
        (item) => `
        <div class="preview-row">
          <span>${escapeHtml(item.entry_date)}</span>
          <span>${escapeHtml(formatWeight(item.weight_kg))}</span>
          <span>${escapeHtml(item.note || "—")}</span>
        </div>
      `
      )
      .join("");
  }

  function confirmImport() {
    if (state.parsedImports.length === 0) return;
    const ts = new Date().toISOString();
    let count = 0;
    state.parsedImports.forEach((item) => {
      state.entries.push({
        id: generateId(),
        entry_date: item.entry_date,
        weight_kg: item.weight_kg,
        note: item.note,
        created_at: ts,
        updated_at: ts,
        deleted_at: null,
      });
      count++;
    });

    saveLocalData();
    renderAll();
    scheduleCloudSync();
    closeModal("import-modal");
    dom.notesPasteInput.value = "";
    state.parsedImports = [];
    showToast(`Imported ${count} ${count === 1 ? "entry" : "entries"}`);
  }

  // =========================================================================
  // CSV Export
  // =========================================================================
  function exportCsv() {
    const asc = activeEntriesAsc();
    if (asc.length === 0) {
      showToast("No entries to export yet");
      return;
    }
    const header = ["date", "weight_kg", "weight_lbs", "note"];
    const rows = asc.map((e) => [
      e.entry_date,
      Number(e.weight_kg).toFixed(2),
      (Number(e.weight_kg) * LB_PER_KG).toFixed(2),
      `"${String(e.note || "").replace(/"/g, '""')}"`,
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `weightlog-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Exported CSV");
  }

  // =========================================================================
  // Supabase Client & Cloud Sync
  // =========================================================================
  function renderSyncStatus() {
    const pill = dom.openSyncBtn;
    pill.setAttribute("data-state", state.syncState);

    if (state.syncState === "synced") {
      dom.syncStatusLabel.textContent = "Cloud synced";
      dom.formModeHint.textContent = `Synced to Supabase (${state.session?.user?.email || "connected"})`;
    } else if (state.syncState === "syncing") {
      dom.syncStatusLabel.textContent = "Syncing...";
    } else if (state.syncState === "error") {
      dom.syncStatusLabel.textContent = "Sync error";
    } else if (state.supabaseClient && !state.session) {
      dom.syncStatusLabel.textContent = "Sign in to sync";
      dom.formModeHint.textContent = "Supabase connected — sign in to enable cloud sync";
    } else {
      dom.syncStatusLabel.textContent = "Local only";
      dom.formModeHint.textContent = "Saved locally — connect Supabase for cloud sync";
    }

    // Update modal UI
    const hasClient = Boolean(state.supabaseClient);
    dom.supabaseConnBadge.textContent = hasClient ? "Connected" : "Not configured";
    dom.supabaseConnBadge.classList.toggle("connected", hasClient);
    dom.disconnectSupabaseBtn.classList.toggle("hidden", !hasClient);
    dom.syncAuthPanel.classList.toggle("hidden", !hasClient);

    if (state.session?.user) {
      dom.authSignedOut.classList.add("hidden");
      dom.authSignedIn.classList.remove("hidden");
      dom.accountEmailDisplay.textContent = state.session.user.email;
    } else {
      dom.authSignedOut.classList.remove("hidden");
      dom.authSignedIn.classList.add("hidden");
    }

    if (state.lastSyncedAt) {
      dom.syncLastTime.textContent = `Last synced ${state.lastSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    } else {
      dom.syncLastTime.textContent = "";
    }
  }

  async function initSupabaseFromConfig() {
    const cfg = getSavedSupabaseConfig();
    dom.supabaseUrlInput.value = cfg.url;
    dom.supabaseKeyInput.value = cfg.anonKey;

    if (!cfg.url || !cfg.anonKey) {
      state.supabaseClient = null;
      state.session = null;
      state.syncState = "local";
      renderSyncStatus();
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      state.syncState = "error";
      renderSyncStatus();
      return;
    }

    try {
      state.supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
      const { data, error } = await state.supabaseClient.auth.getSession();
      if (error) throw error;
      state.session = data.session || null;

      state.supabaseClient.auth.onAuthStateChange((_event, session) => {
        const hadUser = Boolean(state.session?.user);
        state.session = session || null;
        if (session?.user && !hadUser) {
          syncWithSupabase();
        } else if (!session) {
          state.syncState = "local";
          renderSyncStatus();
        }
      });

      if (state.session?.user) {
        await syncWithSupabase();
      } else {
        state.syncState = "local";
        renderSyncStatus();
      }
    } catch (err) {
      console.error("Supabase init error:", err);
      state.syncState = "error";
      renderSyncStatus();
    }
  }

  function scheduleCloudSync() {
    if (!state.supabaseClient || !state.session?.user) return;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncWithSupabase();
    }, 600);
  }

  async function syncWithSupabase() {
    if (!state.supabaseClient || !state.session?.user) return;

    const userId = state.session.user.id;
    state.syncState = "syncing";
    dom.syncFeedback.textContent = "Syncing with Supabase...";
    renderSyncStatus();

    try {
      // 1. Fetch remote weight_entries
      const { data: remoteEntries, error: fetchErr } = await state.supabaseClient
        .from("weight_entries")
        .select("*")
        .eq("user_id", userId);

      if (fetchErr) throw fetchErr;

      // 2. Merge local and remote by id using updated_at (last-write-wins)
      const mergedMap = new Map();
      for (const local of state.entries) {
        mergedMap.set(local.id, { ...local });
      }

      const toPush = [];
      const remoteMap = new Map((remoteEntries || []).map((r) => [r.id, r]));

      for (const remote of remoteEntries || []) {
        const local = mergedMap.get(remote.id);
        if (!local) {
          mergedMap.set(remote.id, {
            id: remote.id,
            entry_date: remote.entry_date,
            weight_kg: Number(remote.weight_kg),
            note: remote.note || "",
            created_at: remote.created_at,
            updated_at: remote.updated_at,
            deleted_at: remote.deleted_at || null,
          });
        } else {
          const localTime = new Date(local.updated_at || 0).getTime();
          const remoteTime = new Date(remote.updated_at || 0).getTime();
          if (remoteTime > localTime) {
            mergedMap.set(remote.id, {
              id: remote.id,
              entry_date: remote.entry_date,
              weight_kg: Number(remote.weight_kg),
              note: remote.note || "",
              created_at: remote.created_at,
              updated_at: remote.updated_at,
              deleted_at: remote.deleted_at || null,
            });
          } else if (localTime > remoteTime) {
            toPush.push(local);
          }
        }
      }

      // Local-only entries not yet in remote
      for (const local of state.entries) {
        if (!remoteMap.has(local.id)) {
          toPush.push(local);
        }
      }

      // 3. Upsert local changes to Supabase
      if (toPush.length > 0) {
        const payload = toPush.map((e) => ({
          id: e.id,
          user_id: userId,
          entry_date: e.entry_date,
          weight_kg: Number(e.weight_kg),
          note: e.note || "",
          created_at: e.created_at || new Date().toISOString(),
          updated_at: e.updated_at || new Date().toISOString(),
          deleted_at: e.deleted_at || null,
        }));

        const { error: upsertErr } = await state.supabaseClient
          .from("weight_entries")
          .upsert(payload, { onConflict: "id" });

        if (upsertErr) throw upsertErr;
      }

      // 4. Sync user_preferences (unit + goal)
      const { data: remotePref, error: prefFetchErr } = await state.supabaseClient
        .from("user_preferences")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();

      if (prefFetchErr) throw prefFetchErr;

      const localPrefTime = new Date(state.prefs.updated_at || 0).getTime();
      const remotePrefTime = remotePref ? new Date(remotePref.updated_at || 0).getTime() : 0;

      if (remotePref && remotePrefTime > localPrefTime) {
        state.prefs.unit = remotePref.unit === "lbs" ? "lbs" : "kg";
        state.prefs.goal_weight_kg = remotePref.goal_weight_kg ? Number(remotePref.goal_weight_kg) : null;
        state.prefs.updated_at = remotePref.updated_at;
      } else {
        const now = state.prefs.updated_at || new Date().toISOString();
        state.prefs.updated_at = now;
        const { error: prefUpsertErr } = await state.supabaseClient
          .from("user_preferences")
          .upsert(
            {
              user_id: userId,
              unit: state.prefs.unit,
              goal_weight_kg: state.prefs.goal_weight_kg,
              updated_at: now,
            },
            { onConflict: "user_id" }
          );
        if (prefUpsertErr) throw prefUpsertErr;
      }

      state.entries = Array.from(mergedMap.values());
      saveLocalData();

      state.syncState = "synced";
      state.lastSyncedAt = new Date();
      dom.syncFeedback.textContent = "All changes synced.";
      renderAll();
    } catch (err) {
      console.error("Sync failed:", err);
      state.syncState = "error";
      dom.syncFeedback.textContent = err?.message || "Sync failed. Check SQL schema & RLS policies.";
      renderSyncStatus();
    }
  }

  function showAuthMessage(msg, isError = false) {
    dom.authMessage.textContent = msg;
    dom.authMessage.classList.toggle("error", isError);
    dom.authMessage.classList.remove("hidden");
  }

  // =========================================================================
  // Modal Helpers
  // =========================================================================
  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove("hidden");
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.add("hidden");
  }

  // =========================================================================
  // Event Bindings
  // =========================================================================
  function bindEvents() {
    // Unit toggle
    [dom.unitKgBtn, dom.unitLbsBtn].forEach((btn) => {
      btn.addEventListener("click", () => {
        const unit = btn.getAttribute("data-unit");
        if (state.prefs.unit === unit) return;
        state.prefs.unit = unit;
        state.prefs.updated_at = new Date().toISOString();
        saveLocalData();
        renderAll();
        scheduleCloudSync();
      });
    });

    // Theme toggle
    dom.themeToggleBtn.addEventListener("click", () => {
      const curr = document.documentElement.getAttribute("data-theme");
      applyTheme(curr === "dark" ? "light" : "dark");
    });

    // Quick log form
    dom.weightForm.addEventListener("submit", handleFormSubmit);
    dom.cancelEditBtn.addEventListener("click", resetFormMode);

    // Chart range buttons
    document.querySelectorAll(".range-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartRange = btn.getAttribute("data-range");
        renderChart();
      });
    });

    // Resize redraw for SVG chart
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderChart, 120);
    });

    // Sample data
    dom.loadSampleBtn.addEventListener("click", loadSampleData);

    // Search & Export
    dom.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderEntries();
    });
    dom.exportCsvBtn.addEventListener("click", exportCsv);

    // Entries list delegation
    dom.entriesList.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const id = btn.getAttribute("data-id");
      const action = btn.getAttribute("data-action");
      if (action === "edit") startEditEntry(id);
      if (action === "delete") deleteEntry(id);
    });

    // Goal Modal
    dom.editGoalBtn.addEventListener("click", () => {
      dom.goalWeightInput.value = state.prefs.goal_weight_kg
        ? formatWeight(state.prefs.goal_weight_kg, state.prefs.unit, false)
        : "";
      openModal("goal-modal");
      dom.goalWeightInput.focus();
    });

    dom.goalForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = dom.goalWeightInput.value.trim();
      if (!raw) {
        state.prefs.goal_weight_kg = null;
      } else {
        const val = parseFloat(raw);
        if (Number.isNaN(val) || val <= 0) return;
        state.prefs.goal_weight_kg = Math.round(displayToKg(val) * 100) / 100;
      }
      state.prefs.updated_at = new Date().toISOString();
      saveLocalData();
      renderAll();
      scheduleCloudSync();
      closeModal("goal-modal");
      showToast(state.prefs.goal_weight_kg ? `Goal set to ${formatWeight(state.prefs.goal_weight_kg)}` : "Goal cleared");
    });

    dom.clearGoalBtn.addEventListener("click", () => {
      dom.goalWeightInput.value = "";
      state.prefs.goal_weight_kg = null;
      state.prefs.updated_at = new Date().toISOString();
      saveLocalData();
      renderAll();
      scheduleCloudSync();
      closeModal("goal-modal");
      showToast("Goal cleared");
    });

    // Import Modal
    dom.openImportBtn.addEventListener("click", () => {
      openModal("import-modal");
      dom.notesPasteInput.focus();
    });
    dom.notesPasteInput.addEventListener("input", updateImportPreview);
    dom.importDefaultUnit.addEventListener("change", updateImportPreview);
    dom.confirmImportBtn.addEventListener("click", confirmImport);

    // Sync Modal
    dom.openSyncBtn.addEventListener("click", () => {
      dom.authMessage.classList.add("hidden");
      openModal("sync-modal");
    });

    dom.supabaseConfigForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const url = dom.supabaseUrlInput.value.trim();
      const anonKey = dom.supabaseKeyInput.value.trim();
      if (!url || !anonKey) {
        showToast("Enter both your Supabase Project URL and Anon Key");
        return;
      }
      localStorage.setItem(STORAGE_KEYS.SUPABASE, JSON.stringify({ url, anonKey }));
      await initSupabaseFromConfig();
      showToast("Supabase project connected");
    });

    dom.disconnectSupabaseBtn.addEventListener("click", async () => {
      if (state.supabaseClient && state.session) {
        await state.supabaseClient.auth.signOut();
      }
      localStorage.removeItem(STORAGE_KEYS.SUPABASE);
      state.supabaseClient = null;
      state.session = null;
      state.syncState = "local";
      state.lastSyncedAt = null;
      dom.supabaseUrlInput.value = "";
      dom.supabaseKeyInput.value = "";
      renderSyncStatus();
      showToast("Disconnected from Supabase");
    });

    // Auth tabs
    [dom.tabSignin, dom.tabSignup].forEach((tab) => {
      tab.addEventListener("click", () => {
        state.authMode = tab.getAttribute("data-auth-mode");
        dom.tabSignin.classList.toggle("active", state.authMode === "signin");
        dom.tabSignup.classList.toggle("active", state.authMode === "signup");
        dom.authSubmitBtn.textContent = state.authMode === "signin" ? "Sign In" : "Create Account";
        dom.authPasswordInput.setAttribute(
          "autocomplete",
          state.authMode === "signin" ? "current-password" : "new-password"
        );
        dom.authMessage.classList.add("hidden");
      });
    });

    dom.authForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.supabaseClient) return;
      const email = dom.authEmailInput.value.trim();
      const password = dom.authPasswordInput.value;
      if (!email || !password) return;

      dom.authSubmitBtn.disabled = true;
      dom.authMessage.classList.add("hidden");

      try {
        if (state.authMode === "signup") {
          const { data, error } = await state.supabaseClient.auth.signUp({ email, password });
          if (error) throw error;
          if (data.session) {
            state.session = data.session;
            await syncWithSupabase();
            showToast("Account created & synced");
          } else {
            showAuthMessage("Check your inbox to confirm your email, then sign in.");
          }
        } else {
          const { data, error } = await state.supabaseClient.auth.signInWithPassword({ email, password });
          if (error) throw error;
          state.session = data.session;
          await syncWithSupabase();
          showToast("Signed in & synced");
        }
      } catch (err) {
        showAuthMessage(err?.message || "Authentication failed", true);
      } finally {
        dom.authSubmitBtn.disabled = false;
      }
    });

    dom.magicLinkBtn.addEventListener("click", async () => {
      if (!state.supabaseClient) return;
      const email = dom.authEmailInput.value.trim();
      if (!email) {
        showAuthMessage("Enter your email address first.", true);
        return;
      }
      try {
        const { error } = await state.supabaseClient.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: window.location.href },
        });
        if (error) throw error;
        showAuthMessage("Magic link sent! Open the link in your email to sign in.");
      } catch (err) {
        showAuthMessage(err?.message || "Could not send magic link", true);
      }
    });

    dom.signoutBtn.addEventListener("click", async () => {
      if (!state.supabaseClient) return;
      await state.supabaseClient.auth.signOut();
      state.session = null;
      state.syncState = "local";
      renderSyncStatus();
      showToast("Signed out (local entries kept)");
    });

    dom.manualSyncBtn.addEventListener("click", () => {
      syncWithSupabase();
    });

    dom.copySqlBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(SCHEMA_SQL);
        showToast("SQL schema copied to clipboard");
      } catch (_) {
        showToast("Open supabase/schema.sql to copy the schema");
      }
    });

    // Modal close buttons & backdrop clicks
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
    });

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((m) => m.classList.add("hidden"));
      }
    });
  }

  // =========================================================================
  // Boot
  // =========================================================================
  function init() {
    initTheme();
    loadLocalData();
    dom.dateInput.value = todayISO();
    bindEvents();
    renderAll();
    initSupabaseFromConfig();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
