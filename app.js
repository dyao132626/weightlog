(() => {
  "use strict";

  // =========================================================================
  // Constants & Storage Keys
  // =========================================================================
  const KG_PER_LB = 0.45359237;
  const LB_PER_KG = 2.2046226218;

  const STORAGE_KEYS = {
    ENTRIES: "weightlog_entries_v1",
    LIFTS: "weightlog_lifts_v1",
    LIFTS_SEEDED: "weightlog_lifts_seeded_v1",
    PREFS: "weightlog_prefs_v1",
    PROFILE: "weightlog_profile_name_v1",
    THEME: "weightlog_theme_v1",
    MODE: "weightlog_mode_v1",
  };

  // Pre-seeded working weights (No Bar / Rep Weights UK David)
  const INITIAL_DAVID_LIFTS = [
    { exercise_name: "Bench Press", category: "Push", weight: 60, unit: "kg", reps_sets: "", note: "No Bar" },
    { exercise_name: "Incline Bench (Dumbbells)", category: "Push", weight: 20, unit: "kg", reps_sets: "", note: "Each" },
    { exercise_name: "Shoulder Dumbbells", category: "Push", weight: 17.5, unit: "kg", reps_sets: "", note: "Each" },
    { exercise_name: "Lat Raises Cable", category: "Push", weight: 25, unit: "kg", reps_sets: "", note: "Cable" },
    { exercise_name: "Lat Machine", category: "Pull", weight: 90, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Low Row (One Side)", category: "Pull", weight: 30, unit: "kg", reps_sets: "", note: "One Side" },
    { exercise_name: "Overhead Triceps Cable", category: "Arms", weight: 30, unit: "kg", reps_sets: "", note: "Cable" },
    { exercise_name: "Bicep Curl Preacher", category: "Arms", weight: 12.5, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Forearm", category: "Arms", weight: 10, unit: "kg", reps_sets: "8, 15, 8", note: "" },
    { exercise_name: "Leg Press", category: "Legs", weight: 200, unit: "kg", reps_sets: "", note: "Leg Press / Squat" },
    { exercise_name: "Calf Raise", category: "Legs", weight: 200, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Bulgarian Split Squat", category: "Legs", weight: 20, unit: "kg", reps_sets: "", note: "Each" },
    { exercise_name: "Leg Curl", category: "Legs", weight: 85, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Leg Extension", category: "Legs", weight: 190, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Squat", category: "Legs", weight: 50, unit: "kg", reps_sets: "", note: "Each side (No Bar)" },
    { exercise_name: "External Rotator", category: "Rotators", weight: 20, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Internal Rotator", category: "Rotators", weight: 35, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "External Diagonal", category: "Rotators", weight: 20, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Incline Crunches", category: "Core", weight: 7.5, unit: "kg", reps_sets: "", note: "" },
    { exercise_name: "Leg Raises", category: "Core", weight: 5, unit: "kg", reps_sets: "", note: "" },
  ];

  const SCHEMA_SQL = `-- Run in Supabase Dashboard -> SQL Editor -> New Query
create table if not exists public.personal_weight_entries (
  id uuid primary key,
  profile_name text not null,
  entry_date date not null,
  weight_kg numeric(6, 2) not null check (weight_kg > 0 and weight_kg < 500),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_personal_weight_profile_date on public.personal_weight_entries (profile_name, entry_date desc);

create table if not exists public.personal_lift_entries (
  id uuid primary key,
  profile_name text not null,
  exercise_name text not null,
  category text not null default 'Other',
  weight numeric(7, 2) not null check (weight >= 0 and weight < 2000),
  unit text not null default 'kg' check (unit in ('kg', 'lbs', 'level')),
  reps_sets text not null default '',
  entry_date date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_personal_lift_profile_exercise on public.personal_lift_entries (profile_name, exercise_name, entry_date desc);

create table if not exists public.personal_preferences (
  profile_name text primary key,
  unit text not null default 'kg' check (unit in ('kg', 'lbs')),
  goal_weight_kg numeric(6, 2) check (goal_weight_kg is null or (goal_weight_kg > 0 and goal_weight_kg < 500)),
  updated_at timestamptz not null default now()
);

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.personal_weight_entries to authenticated;
grant select, insert, update, delete on table public.personal_lift_entries to authenticated;
grant select, insert, update, delete on table public.personal_preferences to authenticated;

alter table public.personal_weight_entries enable row level security;
alter table public.personal_lift_entries enable row level security;
alter table public.personal_preferences enable row level security;

drop policy if exists "Allow personal weight sync" on public.personal_weight_entries;
create policy "Allow personal weight sync" on public.personal_weight_entries for all to authenticated using (profile_name = lower(auth.jwt() ->> 'email')) with check (profile_name = lower(auth.jwt() ->> 'email'));
drop policy if exists "Allow personal lift sync" on public.personal_lift_entries;
create policy "Allow personal lift sync" on public.personal_lift_entries for all to authenticated using (profile_name = lower(auth.jwt() ->> 'email')) with check (profile_name = lower(auth.jwt() ->> 'email'));
drop policy if exists "Allow personal preferences sync" on public.personal_preferences;
create policy "Allow personal preferences sync" on public.personal_preferences for all to authenticated using (profile_name = lower(auth.jwt() ->> 'email')) with check (profile_name = lower(auth.jwt() ->> 'email'));`;

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    mode: "overview", // 'overview' | 'lifting' | 'body'
    entries: [], // body weight entries
    lifts: [], // lifting entries
    prefs: {
      unit: "kg",
      goal_weight_kg: null,
      updated_at: null,
    },
    chartRange: "30",
    searchQuery: "",
    editingId: null,

    // Lifting UI state
    liftCategoryFilter: "All",
    liftSearchQuery: "",
    selectedExercise: null,
    editingLiftId: null,
    parsedLiftImports: [],

    // Google Auth & Cloud Sync state
    session: null,
    profileName: "",
    supabaseClient: null,
    syncState: "local", // 'local' | 'syncing' | 'synced' | 'error'
    lastSyncedAt: null,
    parsedImports: [],
  };

  let syncDebounceTimer = null;
  let toastTimer = null;

  // =========================================================================
  // DOM References
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  const dom = {
    // Google Sign-In Gate
    authGate: $("auth-gate"),
    appShell: $("app-shell"),
    googleSigninBtn: $("google-signin-btn"),
    googleSigninLabel: $("google-signin-label"),
    authGateError: $("auth-gate-error"),
    authGateStatus: $("auth-gate-status"),

    unitKgBtn: $("unit-kg-btn"),
    unitLbsBtn: $("unit-lbs-btn"),
    openImportBtn: $("open-import-btn"),
    openSyncBtn: $("open-sync-btn"),
    syncStatusLabel: $("sync-status-label"),
    themeToggleBtn: $("theme-toggle-btn"),
    themeIconMoon: $("theme-icon-moon"),
    themeIconSun: $("theme-icon-sun"),

    // Mode tabs
    tabModeOverview: $("tab-mode-overview"),
    tabModeLifting: $("tab-mode-lifting"),
    tabModeBody: $("tab-mode-body"),
    liftingCountPill: $("lifting-count-pill"),
    bodyCountPill: $("body-count-pill"),
    viewOverview: $("view-overview"),
    viewLifting: $("view-lifting"),
    viewBody: $("view-body"),

    // Overview DOM (Option C + Mini Sparklines)
    overviewDate: $("overview-date"),
    ovLogLiftBtn: $("ov-log-lift-btn"),
    ovLogWeightBtn: $("ov-log-weight-btn"),
    ovSplitGrid: $("ov-split-grid"),
    ovBodyWeight: $("ov-body-weight"),
    ovBodyDelta: $("ov-body-delta"),
    ovBodySub: $("ov-body-sub"),
    ovOpenBodyBtn: $("ov-open-body-btn"),
    ovSparklineWrap: $("ov-sparkline-wrap"),
    ovBodySparkline: $("ov-body-sparkline"),
    ovBodyEmpty: $("ov-body-empty"),
    ovEmptyWeightBtn: $("ov-empty-weight-btn"),
    ovStreakSummary: $("ov-streak-summary"),
    ovHeatmapGrid: $("ov-heatmap-grid"),
    ovHeatmapMonths: $("ov-heatmap-months"),
    ovOpenLiftsBtn: $("ov-open-lifts-btn"),
    ovMoversList: $("ov-movers-list"),
    ovPlateauBox: $("ov-plateau-box"),

    // Lifting DOM
    liftForm: $("lift-form"),
    editingLiftId: $("editing-lift-id"),
    liftLogHeading: $("lift-log-heading"),
    liftExerciseInput: $("lift-exercise-input"),
    exerciseDatalist: $("exercise-datalist"),
    liftCategorySelect: $("lift-category-select"),
    liftWeightInput: $("lift-weight-input"),
    liftUnitSelect: $("lift-unit-select"),
    submitLiftBtnText: $("submit-lift-btn-text"),
    cancelLiftEditBtn: $("cancel-lift-edit-btn"),
    liftFormError: $("lift-form-error"),
    openLiftImportBtn: $("open-lift-import-btn"),
    liftSearchInput: $("lift-search-input"),
    exportLiftsCsvBtn: $("export-lifts-csv-btn"),
    liftsBoardGrid: $("lifts-board-grid"),
    liftsBoardSubtitle: $("lifts-board-subtitle"),

    // Lift detail panel
    liftDetailCard: $("lift-detail-card"),
    liftDetailTitle: $("lift-detail-title"),
    liftDetailCategory: $("lift-detail-category"),
    liftDetailMeta: $("lift-detail-meta"),
    liftDetailCurrent: $("lift-detail-current"),
    liftDetailPr: $("lift-detail-pr"),
    liftDetailSessions: $("lift-detail-sessions"),
    quickLogSelectedBtn: $("quick-log-selected-btn"),
    closeLiftDetailBtn: $("close-lift-detail-btn"),
    liftChartContainer: $("lift-chart-container"),
    liftTrendSvg: $("lift-trend-svg"),
    liftChartTooltip: $("lift-chart-tooltip"),
    liftHistoryList: $("lift-history-list"),

    // Lift import modal
    liftImportModal: $("lift-import-modal"),
    liftNotesPasteInput: $("lift-notes-paste-input"),
    liftImportDate: $("lift-import-date"),
    liftImportPreviewSection: $("lift-import-preview-section"),
    liftImportPreviewCount: $("lift-import-preview-count"),
    liftImportSkippedCount: $("lift-import-skipped-count"),
    liftImportPreviewList: $("lift-import-preview-list"),
    confirmLiftImportBtn: $("confirm-lift-import-btn"),

    // Body weight DOM
    weightForm: $("weight-form"),
    editingEntryId: $("editing-entry-id"),
    weightInput: $("weight-input"),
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

    // Body Import Modal
    importModal: $("import-modal"),
    notesPasteInput: $("notes-paste-input"),
    importDefaultUnit: $("import-default-unit"),
    importPreviewSection: $("import-preview-section"),
    importPreviewCount: $("import-preview-count"),
    importSkippedCount: $("import-skipped-count"),
    importPreviewList: $("import-preview-list"),
    confirmImportBtn: $("confirm-import-btn"),

    // Account & Sync Modal
    syncModal: $("sync-modal"),
    profileSignedIn: $("profile-signed-in"),
    profileNameDisplay: $("profile-name-display"),
    syncLastTime: $("sync-last-time"),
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

  function formatLiftWeight(weight, unit) {
    const num = Number(weight);
    const clean = Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100);
    const u = unit === "lbs" ? "lbs" : "kg";
    return `${clean} ${u}`;
  }

  function formatLiftDelta(delta, unit) {
    const rounded = Math.round(delta * 100) / 100;
    const sign = rounded > 0 ? "+" : "";
    const u = unit === "lbs" ? "lbs" : "kg";
    return `${sign}${rounded} ${u}`;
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

  function activeLiftsAsc() {
    return state.lifts
      .filter((l) => !l.deleted_at)
      .sort((a, b) => {
        if (a.entry_date !== b.entry_date) return a.entry_date.localeCompare(b.entry_date);
        return (a.created_at || "").localeCompare(b.created_at || "");
      });
  }

  function guessCategory(name) {
    const s = String(name || "").toLowerCase();
    if (/rotator|diagonal|rehab|cuff/.test(s)) return "Rotators";
    if (/crunch|leg raise|plank|ab\b|abs\b|core|sit.?up/.test(s)) return "Core";
    if (/squat|leg press|calf|bulgarian|leg curl|leg ext|lunge|hamstring|quad|glute|deadlift|rdl/.test(s)) return "Legs";
    if (/bicep|tricep|preacher|forearm|curl|hammer|wrist/.test(s)) return "Arms";
    if (/lat machine|pulldown|pull.?up|chin.?up|row|face pull|shrug|back/.test(s)) return "Pull";
    if (/bench|shoulder|press|fly|dip|chest|lat raise|lateral raise|deltoid|push/.test(s)) return "Push";
    return "Other";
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
      const rawLifts = localStorage.getItem(STORAGE_KEYS.LIFTS);
      if (rawLifts) {
        const parsed = JSON.parse(rawLifts);
        if (Array.isArray(parsed)) {
          let migrated = false;
          const now = new Date().toISOString();
          state.lifts = parsed.map((l) => {
            if (l && l.unit === "level") {
              migrated = true;
              return { ...l, unit: "kg", updated_at: now };
            }
            return l;
          });
          if (migrated) localStorage.setItem(STORAGE_KEYS.LIFTS, JSON.stringify(state.lifts));
        }
      }
    } catch (_) {
      state.lifts = [];
    }

    // Seed David's 20 rep weights once if user has no lifts yet
    if (state.lifts.length === 0 && !localStorage.getItem(STORAGE_KEYS.LIFTS_SEEDED)) {
      const today = todayISO();
      const now = new Date().toISOString();
      state.lifts = INITIAL_DAVID_LIFTS.map((item) => ({
        id: generateId(),
        exercise_name: item.exercise_name,
        category: item.category,
        weight: item.weight,
        unit: item.unit,
        reps_sets: item.reps_sets,
        entry_date: today,
        note: item.note,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      }));
      localStorage.setItem(STORAGE_KEYS.LIFTS_SEEDED, "1");
      localStorage.setItem(STORAGE_KEYS.LIFTS, JSON.stringify(state.lifts));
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

    // Always open on Overview as the main screen
    state.mode = "overview";
  }

  function saveLocalData() {
    localStorage.setItem(STORAGE_KEYS.ENTRIES, JSON.stringify(state.entries));
    localStorage.setItem(STORAGE_KEYS.LIFTS, JSON.stringify(state.lifts));
    localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(state.prefs));
  }

  // =========================================================================
  // Theme & Mode Switching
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

  function setMode(mode) {
    state.mode = mode === "body" || mode === "lifting" ? mode : "overview";
    const isOverview = state.mode === "overview";
    const isLifting = state.mode === "lifting";
    const isBody = state.mode === "body";

    dom.viewOverview.classList.toggle("hidden", !isOverview);
    dom.viewLifting.classList.toggle("hidden", !isLifting);
    dom.viewBody.classList.toggle("hidden", !isBody);

    dom.tabModeOverview.classList.toggle("active", isOverview);
    dom.tabModeOverview.setAttribute("aria-selected", String(isOverview));
    dom.tabModeLifting.classList.toggle("active", isLifting);
    dom.tabModeLifting.setAttribute("aria-selected", String(isLifting));
    dom.tabModeBody.classList.toggle("active", isBody);
    dom.tabModeBody.setAttribute("aria-selected", String(isBody));

    // Re-render charts after tab becomes visible so SVG width is accurate
    if (isOverview) {
      renderOverview();
    } else if (isLifting) {
      if (state.selectedExercise) renderLiftDetail();
    } else {
      renderChart();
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
  // LIFTING WEIGHTS: Grouping, Board, Detail Chart, CRUD & Notes Importer
  // =========================================================================
  function getExerciseSummaries() {
    const asc = activeLiftsAsc();
    const byKey = new Map();

    for (const item of asc) {
      const key = item.exercise_name.trim().toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          name: item.exercise_name.trim(),
          category: item.category || "Other",
          sessions: [],
        });
      }
      const grp = byKey.get(key);
      grp.name = item.exercise_name.trim();
      grp.category = item.category || grp.category;
      grp.sessions.push(item);
    }

    const result = [];
    for (const grp of byKey.values()) {
      const latest = grp.sessions[grp.sessions.length - 1];
      const prev = grp.sessions.length > 1 ? grp.sessions[grp.sessions.length - 2] : null;
      const pr = grp.sessions.reduce((best, s) => (Number(s.weight) > Number(best.weight) ? s : best), grp.sessions[0]);
      const delta = prev && prev.unit === latest.unit ? Number(latest.weight) - Number(prev.weight) : null;
      result.push({
        ...grp,
        latest,
        prev,
        pr,
        delta,
      });
    }

    const catOrder = ["Push", "Pull", "Legs", "Arms", "Rotators", "Core", "Other"];
    result.sort((a, b) => {
      const ca = catOrder.indexOf(a.category);
      const cb = catOrder.indexOf(b.category);
      if (ca !== cb) return (ca === -1 ? 99 : ca) - (cb === -1 ? 99 : cb);
      return a.name.localeCompare(b.name);
    });

    return result;
  }

  function renderLiftsBoard() {
    const summaries = getExerciseSummaries();
    dom.liftingCountPill.textContent = String(summaries.length);

    // Update datalist autocomplete
    dom.exerciseDatalist.innerHTML = summaries
      .map((s) => `<option value="${escapeHtml(s.name)}"></option>`)
      .join("");

    const q = state.liftSearchQuery.trim().toLowerCase();
    const cat = state.liftCategoryFilter;
    const filtered = summaries.filter((s) => {
      if (cat !== "All" && s.category !== cat) return false;
      if (q) {
        const hay = `${s.name} ${s.category} ${s.latest.note || ""} ${s.latest.reps_sets || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    dom.liftsBoardSubtitle.textContent = `${summaries.length} exercises tracked · tap any card for progression`;

    if (filtered.length === 0) {
      dom.liftsBoardGrid.innerHTML = `<div class="entries-empty" style="grid-column:1/-1;">${
        summaries.length === 0
          ? "No exercises logged yet. Add a lift above or click Paste Lift Notes."
          : "No exercises match your filter."
      }</div>`;
      return;
    }

    dom.liftsBoardGrid.innerHTML = filtered
      .map((s) => {
        const isSelected = state.selectedExercise && state.selectedExercise.toLowerCase() === s.key;
        let deltaHtml = "";
        if (s.delta !== null && Math.abs(s.delta) > 0.001) {
          // For lifting, going UP is progress (green/down-class styling)
          const cls = s.delta > 0 ? "down" : "up";
          deltaHtml = `<span class="delta-badge ${cls}">${escapeHtml(formatLiftDelta(s.delta, s.latest.unit))}</span>`;
        }

        const metaParts = [];
        if (s.latest.reps_sets) metaParts.push(s.latest.reps_sets);
        if (s.latest.note) metaParts.push(s.latest.note);
        const metaText = metaParts.join(" · ") || formatShortDate(s.latest.entry_date);

        return `
          <article class="lift-tile ${isSelected ? "selected" : ""}" data-exercise="${escapeHtml(s.name)}">
            <div class="lift-tile-top">
              <span class="lift-tile-name">${escapeHtml(s.name)}</span>
              <span class="category-chip">${escapeHtml(s.category)}</span>
            </div>
            <div class="lift-tile-mid">
              <strong class="lift-tile-weight">${escapeHtml(formatLiftWeight(s.latest.weight, s.latest.unit))}</strong>
              ${deltaHtml}
            </div>
            <div class="lift-tile-meta">
              <span class="lift-tile-note" title="${escapeHtml(metaText)}">${escapeHtml(metaText)}</span>
              <button type="button" class="lift-bump-btn" data-bump="${escapeHtml(s.name)}">+ Log</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderLiftDetail() {
    if (!state.selectedExercise) {
      dom.liftDetailCard.classList.add("hidden");
      return;
    }

    const summaries = getExerciseSummaries();
    const summary = summaries.find((s) => s.key === state.selectedExercise.toLowerCase());
    if (!summary) {
      state.selectedExercise = null;
      dom.liftDetailCard.classList.add("hidden");
      return;
    }

    dom.liftDetailCard.classList.remove("hidden");
    dom.liftDetailTitle.textContent = summary.name;
    dom.liftDetailCategory.textContent = summary.category;
    dom.liftDetailMeta.textContent = `Latest logged ${formatDisplayDate(summary.latest.entry_date)}`;
    dom.liftDetailCurrent.textContent = formatLiftWeight(summary.latest.weight, summary.latest.unit);
    dom.liftDetailPr.textContent = formatLiftWeight(summary.pr.weight, summary.pr.unit);
    dom.liftDetailSessions.textContent = String(summary.sessions.length);

    // Render SVG progression chart
    renderLiftSvg(summary.sessions);

    // Render session history (newest first)
    const desc = [...summary.sessions].reverse();
    dom.liftHistoryList.innerHTML = desc
      .map((item, idx) => {
        const prev = desc[idx + 1] || null;
        let deltaHtml = `<span class="delta-badge neutral entry-delta">—</span>`;
        if (prev && prev.unit === item.unit) {
          const diff = Number(item.weight) - Number(prev.weight);
          const cls = diff > 0.001 ? "down" : diff < -0.001 ? "up" : "neutral";
          deltaHtml = `<span class="delta-badge ${cls} entry-delta">${escapeHtml(formatLiftDelta(diff, item.unit))}</span>`;
        }

        const noteParts = [];
        if (item.reps_sets) noteParts.push(`Reps: ${item.reps_sets}`);
        if (item.note) noteParts.push(item.note);
        const noteStr = noteParts.join(" · ");

        return `
          <div class="entry-row" role="listitem" data-lift-id="${escapeHtml(item.id)}">
            <span class="entry-date">${escapeHtml(formatDisplayDate(item.entry_date))}</span>
            <span class="entry-weight">${escapeHtml(formatLiftWeight(item.weight, item.unit))}</span>
            ${deltaHtml}
            <span class="entry-note ${noteStr ? "" : "empty"}" title="${escapeHtml(noteStr)}">${escapeHtml(noteStr || "No note")}</span>
            <div class="entry-actions">
              <button type="button" class="entry-action-btn edit" data-lift-action="edit" data-id="${escapeHtml(item.id)}">Edit</button>
              <button type="button" class="entry-action-btn delete" data-lift-action="delete" data-id="${escapeHtml(item.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderLiftSvg(sessions) {
    const width = Math.max(dom.liftChartContainer.clientWidth || 760, 320);
    const height = 200;
    const pad = { top: 16, right: 20, bottom: 28, left: 48 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const vals = sessions.map((s) => Number(s.weight));
    let minVal = Math.min(...vals);
    let maxVal = Math.max(...vals);
    const span = maxVal - minVal;
    const margin = span < 2 ? Math.max(2.5, minVal * 0.08) : span * 0.18;
    minVal = Math.max(0, Math.floor((minVal - margin) * 2) / 2);
    maxVal = Math.ceil((maxVal + margin) * 2) / 2;
    if (maxVal <= minVal) maxVal = minVal + 5;

    const xScale = (idx) => {
      if (sessions.length === 1) return pad.left + plotW / 2;
      return pad.left + (idx / (sessions.length - 1)) * plotW;
    };
    const yScale = (v) => pad.top + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

    const parts = [];
    const yTicks = 3;
    for (let i = 0; i <= yTicks; i++) {
      const val = minVal + ((maxVal - minVal) * i) / yTicks;
      const y = yScale(val);
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />`);
      parts.push(`<text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${val.toFixed(1)}</text>`);
    }

    const pts = sessions.map((s, idx) => ({
      entry: s,
      x: xScale(idx),
      y: yScale(Number(s.weight)),
    }));

    if (pts.length > 1) {
      const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      parts.push(`<path d="${path}" fill="none" stroke="var(--chart-avg)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />`);
    }

    const xLabelCount = Math.min(pts.length, 5);
    for (let i = 0; i < xLabelCount; i++) {
      const idx = xLabelCount === 1 ? 0 : Math.round((i * (pts.length - 1)) / (xLabelCount - 1));
      const anchor = xLabelCount === 1 ? "middle" : i === 0 ? "start" : i === xLabelCount - 1 ? "end" : "middle";
      parts.push(`<text x="${pts[idx].x.toFixed(1)}" y="${height - 6}" text-anchor="${anchor}" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${escapeHtml(formatShortDate(pts[idx].entry.entry_date))}</text>`);
    }

    pts.forEach((p, idx) => {
      parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" fill="var(--surface)" stroke="var(--chart-avg)" stroke-width="2.2" />`);
      parts.push(`<circle class="lift-hit" data-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="14" fill="transparent" style="cursor:pointer" />`);
    });

    dom.liftTrendSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    dom.liftTrendSvg.innerHTML = parts.join("");

    dom.liftTrendSvg.querySelectorAll(".lift-hit").forEach((circle) => {
      const showTip = () => {
        const p = pts[Number(circle.getAttribute("data-idx"))];
        if (!p) return;
        const extra = [p.entry.reps_sets, p.entry.note].filter(Boolean).join(" · ");
        dom.liftChartTooltip.innerHTML = `
          <div>${escapeHtml(formatDisplayDate(p.entry.entry_date))}</div>
          <div><strong>${escapeHtml(formatLiftWeight(p.entry.weight, p.entry.unit))}</strong></div>
          ${extra ? `<div style="opacity:0.8">${escapeHtml(extra)}</div>` : ""}
        `;
        dom.liftChartTooltip.style.left = `${(p.x / width) * 100}%`;
        dom.liftChartTooltip.style.top = `${p.y}px`;
        dom.liftChartTooltip.classList.remove("hidden");
      };
      circle.addEventListener("mouseenter", showTip);
      circle.addEventListener("click", showTip);
    });

    dom.liftTrendSvg.onmouseleave = () => dom.liftChartTooltip.classList.add("hidden");
  }

  function prefillLiftFormForExercise(exerciseName) {
    const summaries = getExerciseSummaries();
    const found = summaries.find((s) => s.key === exerciseName.trim().toLowerCase());
    resetLiftFormMode();
    dom.liftExerciseInput.value = found ? found.name : exerciseName;
    if (found) {
      dom.liftCategorySelect.value = found.category || "Other";
      dom.liftWeightInput.value = found.latest.weight;
      dom.liftUnitSelect.value = found.latest.unit || "kg";
    }
    dom.liftWeightInput.focus();
    dom.liftWeightInput.select();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleLiftFormSubmit(e) {
    e.preventDefault();
    dom.liftFormError.classList.add("hidden");

    const exerciseName = dom.liftExerciseInput.value.trim();
    const category = dom.liftCategorySelect.value || "Other";
    const weight = parseFloat(dom.liftWeightInput.value);
    const unit = dom.liftUnitSelect.value || "kg";
    const entryDate = todayISO();

    if (!exerciseName) {
      dom.liftFormError.textContent = "Please enter an exercise name.";
      dom.liftFormError.classList.remove("hidden");
      return;
    }
    if (Number.isNaN(weight) || weight < 0 || weight > 1500) {
      dom.liftFormError.textContent = "Please enter a valid weight.";
      dom.liftFormError.classList.remove("hidden");
      return;
    }

    const now = new Date().toISOString();

    if (state.editingLiftId) {
      const existing = state.lifts.find((l) => l.id === state.editingLiftId);
      if (existing) {
        existing.exercise_name = exerciseName;
        existing.category = category;
        existing.weight = Math.round(weight * 100) / 100;
        existing.unit = unit;
        existing.updated_at = now;
        existing.deleted_at = null;
      }
      resetLiftFormMode();
      showToast(`Updated ${exerciseName}`);
    } else {
      state.lifts.push({
        id: generateId(),
        exercise_name: exerciseName,
        category,
        weight: Math.round(weight * 100) / 100,
        unit,
        reps_sets: "",
        entry_date: entryDate,
        note: "",
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      dom.liftWeightInput.value = "";
      showToast(`Logged ${exerciseName} — ${formatLiftWeight(weight, unit)}`);
    }

    state.selectedExercise = exerciseName;
    saveLocalData();
    renderAll();
    scheduleCloudSync();
  }

  function startEditLift(id) {
    const item = state.lifts.find((l) => l.id === id && !l.deleted_at);
    if (!item) return;
    state.editingLiftId = id;
    dom.editingLiftId.value = id;
    dom.liftLogHeading.textContent = `Edit ${item.exercise_name}`;
    dom.liftExerciseInput.value = item.exercise_name;
    dom.liftCategorySelect.value = item.category || "Other";
    dom.liftWeightInput.value = item.weight;
    dom.liftUnitSelect.value = item.unit || "kg";
    dom.submitLiftBtnText.textContent = "Save Changes";
    dom.cancelLiftEditBtn.classList.remove("hidden");
    dom.liftWeightInput.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetLiftFormMode() {
    state.editingLiftId = null;
    dom.editingLiftId.value = "";
    dom.liftLogHeading.textContent = "Log a lift (No Bar / Rep Weights)";
    dom.submitLiftBtnText.textContent = "Log Lift";
    dom.cancelLiftEditBtn.classList.add("hidden");
    dom.liftFormError.classList.add("hidden");
  }

  function deleteLift(id) {
    const item = state.lifts.find((l) => l.id === id && !l.deleted_at);
    if (!item) return;
    const prevUpdated = item.updated_at;
    item.deleted_at = new Date().toISOString();
    item.updated_at = item.deleted_at;

    if (state.editingLiftId === id) resetLiftFormMode();

    saveLocalData();
    renderAll();
    scheduleCloudSync();

    showToast(`Deleted ${item.exercise_name} (${formatLiftWeight(item.weight, item.unit)})`, "Undo", () => {
      item.deleted_at = null;
      item.updated_at = new Date().toISOString() > prevUpdated ? new Date().toISOString() : prevUpdated;
      saveLocalData();
      renderAll();
      scheduleCloudSync();
    });
  }

  function parseLiftNotesText(rawText) {
    const lines = rawText.split(/\r?\n/);
    const parsed = [];
    let skipped = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Match "Exercise Name - 60 kg optional note" or "Exercise Name: 25"
      const match = line.match(/^(.+?)\s*[-–—:]\s*(\d+(?:\.\d{1,2})?)\s*(kg|kgs|lb|lbs|lvl|level)?(.*)$/i);
      if (!match) {
        skipped++;
        continue;
      }

      let name = match[1].trim();
      const weight = parseFloat(match[2]);
      const rawUnit = (match[3] || "").toLowerCase();
      let tail = (match[4] || "").replace(/^[\s/,;-]+|[\s/,;-]+$/g, "").trim();

      if (!name || Number.isNaN(weight)) {
        skipped++;
        continue;
      }

      const unit = rawUnit.startsWith("lb") ? "lbs" : "kg";

      // Pull out parenthesized rep scheme like "(8, 15, 8)" if present
      let repsSets = "";
      const repParen = name.match(/\(([\d,\sx×-]+)\)/i);
      if (repParen) {
        repsSets = repParen[1].trim();
        name = name.replace(repParen[0], "").replace(/\s{2,}/g, " ").trim();
      }

      parsed.push({
        exercise_name: name,
        category: guessCategory(name),
        weight: Math.round(weight * 100) / 100,
        unit,
        reps_sets: repsSets,
        note: tail,
      });
    }

    return { parsed, skipped };
  }

  function updateLiftImportPreview() {
    const raw = dom.liftNotesPasteInput.value;
    const { parsed, skipped } = parseLiftNotesText(raw);
    state.parsedLiftImports = parsed;

    if (!raw.trim()) {
      dom.liftImportPreviewSection.classList.add("hidden");
      dom.confirmLiftImportBtn.disabled = true;
      return;
    }

    dom.liftImportPreviewSection.classList.remove("hidden");
    dom.liftImportPreviewCount.textContent = `${parsed.length} ${parsed.length === 1 ? "lift" : "lifts"} recognized`;
    dom.liftImportSkippedCount.textContent = skipped > 0 ? `${skipped} line${skipped === 1 ? "" : "s"} skipped` : "";
    dom.confirmLiftImportBtn.disabled = parsed.length === 0;

    dom.liftImportPreviewList.innerHTML = parsed
      .slice(0, 50)
      .map(
        (item) => `
        <div class="preview-row">
          <span>${escapeHtml(item.category)}</span>
          <span>${escapeHtml(formatLiftWeight(item.weight, item.unit))}</span>
          <span>${escapeHtml(item.exercise_name)}${item.note ? ` · ${escapeHtml(item.note)}` : ""}</span>
        </div>
      `
      )
      .join("");
  }

  function confirmLiftImport() {
    if (state.parsedLiftImports.length === 0) return;
    const entryDate = dom.liftImportDate.value || todayISO();
    const ts = new Date().toISOString();
    let count = 0;

    state.parsedLiftImports.forEach((item) => {
      state.lifts.push({
        id: generateId(),
        exercise_name: item.exercise_name,
        category: item.category,
        weight: item.weight,
        unit: item.unit,
        reps_sets: item.reps_sets,
        entry_date: entryDate,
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
    closeModal("lift-import-modal");
    dom.liftNotesPasteInput.value = "";
    state.parsedLiftImports = [];
    showToast(`Imported ${count} ${count === 1 ? "lift" : "lifts"}`);
  }

  function exportLiftsCsv() {
    const asc = activeLiftsAsc();
    if (asc.length === 0) {
      showToast("No lift entries to export yet");
      return;
    }
    const header = ["date", "exercise", "category", "weight", "unit", "reps_sets", "note"];
    const rows = asc.map((l) => [
      l.entry_date,
      `"${String(l.exercise_name || "").replace(/"/g, '""')}"`,
      l.category || "Other",
      l.weight,
      l.unit || "kg",
      `"${String(l.reps_sets || "").replace(/"/g, '""')}"`,
      `"${String(l.note || "").replace(/"/g, '""')}"`,
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `weightlog-lifts-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Exported lifting CSV");
  }

  // =========================================================================
  // BODY WEIGHT: Rendering (Units, Summary, Entries, Chart)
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
    dom.bodyCountPill.textContent = String(asc.length);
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

    const asc = activeEntriesAsc();
    const prevMap = new Map();
    for (let i = 1; i < asc.length; i++) {
      prevMap.set(asc[i].id, Number(asc[i].weight_kg) - Number(asc[i - 1].weight_kg));
    }

    dom.entriesList.innerHTML = filtered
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
  }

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

    const parts = [];
    parts.push(`<defs>
      <linearGradient id="avgAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--chart-avg)" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="var(--chart-avg)" stop-opacity="0.0"/>
      </linearGradient>
    </defs>`);

    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const val = minVal + ((maxVal - minVal) * i) / yTicks;
      const y = yScale(val);
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />`);
      parts.push(`<text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${val.toFixed(1)}</text>`);
    }

    const xLabelCount = Math.min(series.length, width < 480 ? 3 : 5);
    if (xLabelCount === 1) {
      const x = xScale(times[0]);
      parts.push(`<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${escapeHtml(formatShortDate(series[0].entry_date))}</text>`);
    } else {
      for (let i = 0; i < xLabelCount; i++) {
        const idx = Math.round((i * (series.length - 1)) / (xLabelCount - 1));
        const x = xScale(times[idx]);
        const anchor = i === 0 ? "start" : i === xLabelCount - 1 ? "end" : "middle";
        parts.push(`<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="11">${escapeHtml(formatShortDate(series[idx].entry_date))}</text>`);
      }
    }

    if (goalVal !== null) {
      const gy = yScale(goalVal);
      parts.push(`<line x1="${pad.left}" y1="${gy.toFixed(1)}" x2="${width - pad.right}" y2="${gy.toFixed(1)}" stroke="var(--chart-goal)" stroke-width="1.5" stroke-dasharray="5 5" />`);
      parts.push(`<text x="${width - pad.right}" y="${(gy - 6).toFixed(1)}" text-anchor="end" fill="var(--chart-goal)" font-family="var(--font-mono)" font-size="10.5" font-weight="500">Goal ${goalVal.toFixed(1)} ${unit}</text>`);
    }

    const pts = series.map((d, i) => ({
      entry: d,
      x: xScale(times[i]),
      yDaily: yScale(kgToDisplay(d.weight_kg, unit)),
      yAvg: yScale(kgToDisplay(d.avg_kg, unit)),
    }));

    if (pts.length > 1) {
      const dailyPath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yDaily.toFixed(1)}`).join(" ");
      parts.push(`<path d="${dailyPath}" fill="none" stroke="var(--chart-daily)" stroke-width="1.25" stroke-opacity="0.45" />`);
      const avgPath = buildSmoothPath(pts.map((p) => ({ x: p.x, y: p.yAvg })));
      const areaPath = `${avgPath} L${pts[pts.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
      parts.push(`<path d="${areaPath}" fill="url(#avgAreaGrad)" />`);
      parts.push(`<path d="${avgPath}" fill="none" stroke="var(--chart-avg)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />`);
    }

    pts.forEach((p, idx) => {
      parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.yDaily.toFixed(1)}" r="3.6" fill="var(--surface)" stroke="var(--chart-daily)" stroke-width="1.8" />`);
      parts.push(`<circle class="chart-hit" data-idx="${idx}" cx="${p.x.toFixed(1)}" cy="${p.yDaily.toFixed(1)}" r="14" fill="transparent" style="cursor:pointer" />`);
    });

    dom.trendSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    dom.trendSvg.innerHTML = parts.join("");

    dom.trendSvg.querySelectorAll(".chart-hit").forEach((circle) => {
      const showTip = () => {
        const p = pts[Number(circle.getAttribute("data-idx"))];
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

    dom.trendSvg.onmouseleave = () => dom.chartTooltip.classList.add("hidden");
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

  // =========================================================================
  // OVERVIEW: Gym Cockpit (Option C + Mini Progression Sparklines)
  // =========================================================================
  function daysBetweenISO(isoA, isoB) {
    const a = new Date(isoA + "T00:00:00").getTime();
    const b = new Date(isoB + "T00:00:00").getTime();
    return Math.max(0, Math.round((b - a) / 86400000));
  }

  function buildMiniSparklineSvg(values, highlightPositive = true) {
    const w = 78;
    const h = 26;
    const pad = 3;
    const nums = values.map(Number).filter((v) => !Number.isNaN(v));
    if (nums.length === 0) return "";

    const stroke = highlightPositive ? "var(--chart-avg)" : "var(--text-muted)";
    if (nums.length === 1) {
      const y = h / 2;
      return `<svg class="mini-spark-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
        <line x1="${pad}" y1="${y}" x2="${w - pad}" y2="${y}" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="3 3" stroke-opacity="0.65" />
        <circle cx="${w - pad}" cy="${y}" r="2.6" fill="${stroke}" />
      </svg>`;
    }

    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min || 1;
    const pts = nums.map((v, i) => ({
      x: pad + (i / (nums.length - 1)) * (w - pad * 2),
      y: pad + (h - pad * 2) - ((v - min) / span) * (h - pad * 2),
    }));

    const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${h} L${pts[0].x.toFixed(1)},${h} Z`;
    const last = pts[pts.length - 1];

    return `<svg class="mini-spark-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <path d="${area}" fill="${stroke}" fill-opacity="0.14" />
      <path d="${line}" fill="none" stroke="${stroke}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.6" fill="${stroke}" />
    </svg>`;
  }

  function renderOverview() {
    const today = todayISO();
    dom.overviewDate.textContent = new Date().toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
    });

    const summaries = getExerciseSummaries();

    // 1. Split Readiness (4 cards: Push, Pull & Arms, Legs, Core & Rehab)
    const splits = [
      { label: "Push", filterCat: "Push", cats: ["Push"], preferredLead: "bench press" },
      { label: "Pull & Arms", filterCat: "Pull", cats: ["Pull", "Arms"], preferredLead: "lat machine" },
      { label: "Legs", filterCat: "Legs", cats: ["Legs"], preferredLead: "leg press" },
      { label: "Core & Rehab", filterCat: "Rotators", cats: ["Core", "Rotators"], preferredLead: "internal rotator" },
    ];

    dom.ovSplitGrid.innerHTML = splits
      .map((sp) => {
        const groupExercises = summaries.filter((s) => sp.cats.includes(s.category));
        let lastDate = null;
        for (const ex of groupExercises) {
          if (!lastDate || ex.latest.entry_date > lastDate) lastDate = ex.latest.entry_date;
        }
        const daysAgo = lastDate ? daysBetweenISO(lastDate, today) : null;
        const isReady = daysAgo === null || daysAgo >= 3;
        const statusText =
          daysAgo === null
            ? "Ready"
            : isReady
              ? "Ready"
              : daysAgo === 0
                ? "Today"
                : `${daysAgo}d ago`;

        const lead =
          groupExercises.find((e) => e.key === sp.preferredLead) ||
          [...groupExercises].sort((a, b) => Number(b.latest.weight) - Number(a.latest.weight))[0] ||
          null;

        const sparkVals = lead ? lead.sessions.slice(-8).map((s) => Number(s.weight)) : [];
        const sparkSvg = buildMiniSparklineSvg(sparkVals, true);

        return `
          <article class="split-card ${isReady ? "is-ready" : ""}" data-split-cat="${escapeHtml(sp.filterCat)}" ${lead ? `data-split-lead="${escapeHtml(lead.name)}"` : ""}>
            <div class="split-card-top">
              <span class="split-name">${escapeHtml(sp.label)}</span>
              <span class="split-status ${isReady ? "ready" : ""}">
                <span class="split-status-dot" aria-hidden="true"></span>
                ${escapeHtml(statusText)}
              </span>
            </div>
            <div class="split-lead">
              <span class="split-lead-name">${lead ? escapeHtml(lead.name) : "No lifts yet"}</span>
              <strong class="split-lead-weight">${lead ? escapeHtml(formatLiftWeight(lead.latest.weight, lead.latest.unit)) : "—"}</strong>
            </div>
            <div class="split-card-bottom">
              ${sparkSvg}
              <button type="button" class="split-log-btn" data-split-log="${escapeHtml(sp.filterCat)}">Log</button>
            </div>
          </article>
        `;
      })
      .join("");

    // 2. Body Weight Card + Trend Curve
    const bodyAsc = activeEntriesAsc();
    const bodyWithAvg = computeMovingAverage(bodyAsc, 7);
    const latestBody = bodyWithAvg[bodyWithAvg.length - 1] || null;
    const prevBody = bodyWithAvg[bodyWithAvg.length - 2] || null;

    if (latestBody) {
      dom.ovBodyWeight.textContent = formatWeight(latestBody.weight_kg);
      if (prevBody) {
        const diff = Number(latestBody.weight_kg) - Number(prevBody.weight_kg);
        dom.ovBodyDelta.textContent = formatDelta(diff);
        dom.ovBodyDelta.className = `delta-badge ${diff < -0.04 ? "down" : diff > 0.04 ? "up" : "neutral"}`;
        dom.ovBodyDelta.classList.remove("hidden");
      } else {
        dom.ovBodyDelta.classList.add("hidden");
      }
      dom.ovBodySub.textContent = `7-day average ${formatWeight(latestBody.avg_kg)} · ${formatShortDate(latestBody.entry_date)}`;
    } else {
      dom.ovBodyWeight.textContent = "—";
      dom.ovBodyDelta.classList.add("hidden");
      dom.ovBodySub.textContent = "7-day average · no weigh-ins yet";
    }
    renderOverviewSparkline(bodyWithAvg);

    // 3. 12-Week Consistency Heatmap (84 days)
    renderConsistencyHeatmap(today, bodyAsc, activeLiftsAsc());

    // 4. Biggest Movers (30-Day Progress + Mini Sparklines)
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 30);
    const cutoffISO = `${cutoffDate.getFullYear()}-${String(cutoffDate.getMonth() + 1).padStart(2, "0")}-${String(cutoffDate.getDate()).padStart(2, "0")}`;

    const moverCandidates = summaries.map((s) => {
      const recentSessions = s.sessions.filter((x) => x.entry_date >= cutoffISO);
      const baseline = recentSessions.length > 1 ? recentSessions[0] : s.sessions[0];
      const latest = s.latest;
      const gain = Number(latest.weight) - Number(baseline.weight);
      const pct = Number(baseline.weight) > 0 ? (gain / Number(baseline.weight)) * 100 : 0;
      return {
        summary: s,
        gain,
        pct,
        sessionCount: s.sessions.length,
        sparkVals: s.sessions.slice(-8).map((x) => Number(x.weight)),
      };
    });

    const gainers = moverCandidates
      .filter((m) => m.gain > 0.001)
      .sort((a, b) => b.pct - a.pct || b.gain - a.gain);

    // If user hasn't logged multiple sessions yet, spotlight their key flagship lifts
    const flagshipOrder = ["bench press", "lat machine", "leg press", "squat", "leg curl"];
    const fallbackFlagships = moverCandidates
      .filter((m) => !gainers.includes(m))
      .sort((a, b) => {
        const ia = flagshipOrder.indexOf(a.summary.key);
        const ib = flagshipOrder.indexOf(b.summary.key);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return Number(b.summary.latest.weight) - Number(a.summary.latest.weight);
      });

    const moversToShow = [...gainers, ...fallbackFlagships].slice(0, 4);

    if (moversToShow.length === 0) {
      dom.ovMoversList.innerHTML = `<div class="ov-mini-empty"><p>Log lifts to track your 30-day movers.</p></div>`;
    } else {
      dom.ovMoversList.innerHTML = moversToShow
        .map((m) => {
          const s = m.summary;
          const hasGain = m.gain > 0.001;
          const deltaLabel = hasGain ? formatLiftDelta(m.gain, s.latest.unit) : formatLiftWeight(s.latest.weight, s.latest.unit);
          const subRight = hasGain ? `+${m.pct.toFixed(1)}%` : `${s.sessions.length === 1 ? "Baseline" : "Steady"}`;
          const sparkSvg = buildMiniSparklineSvg(m.sparkVals, hasGain);

          return `
            <div class="mover-row" data-ov-exercise="${escapeHtml(s.name)}" role="button" tabindex="0">
              <div class="mover-info">
                <span class="mover-name">${escapeHtml(s.name)}</span>
                <span class="mover-sub">${escapeHtml(s.category)} &middot; ${escapeHtml(formatLiftWeight(s.latest.weight, s.latest.unit))}</span>
              </div>
              ${sparkSvg}
              <div class="mover-gain">
                <span class="mover-delta ${hasGain ? "" : "neutral"}">${escapeHtml(deltaLabel)}</span>
                <span class="mover-pct">${escapeHtml(subRight)}</span>
              </div>
            </div>
          `;
        })
        .join("");
    }

    // 5. Plateau / Push Next Watch
    const shownKeys = new Set(moversToShow.map((m) => m.summary.key));
    const plateauCandidate =
      moverCandidates
        .filter((m) => m.gain <= 0.001 && !shownKeys.has(m.summary.key))
        .sort((a, b) => a.summary.latest.entry_date.localeCompare(b.summary.latest.entry_date))[0] ||
      moverCandidates.find((m) => m.gain <= 0.001) ||
      null;

    if (plateauCandidate) {
      const s = plateauCandidate.summary;
      dom.ovPlateauBox.setAttribute("data-ov-exercise", s.name);
      dom.ovPlateauBox.innerHTML = `
        <div class="plateau-left">
          <div class="plateau-title-row">
            <span class="plateau-name">${escapeHtml(s.name)}</span>
            <span class="plateau-pill">Push next &middot; ${escapeHtml(formatLiftWeight(s.latest.weight, s.latest.unit))}</span>
          </div>
          <span class="plateau-sub">0 kg change recently &middot; tap to log a bump</span>
        </div>
        ${buildMiniSparklineSvg(plateauCandidate.sparkVals, false)}
      `;
      dom.ovPlateauBox.classList.remove("hidden");
    } else {
      dom.ovPlateauBox.classList.add("hidden");
    }
  }

  function renderConsistencyHeatmap(todayStr, bodyAsc, liftsAsc) {
    const countsByDate = new Map();
    for (const l of liftsAsc) {
      countsByDate.set(l.entry_date, (countsByDate.get(l.entry_date) || 0) + 1);
    }
    for (const b of bodyAsc) {
      countsByDate.set(b.entry_date, (countsByDate.get(b.entry_date) || 0) + 1);
    }

    const end = new Date(todayStr + "T00:00:00");
    // Build 12 columns of 7 days ending today (84 days total)
    const totalDays = 84;
    const start = new Date(end);
    start.setDate(end.getDate() - (totalDays - 1));

    let activeDays = 0;
    const colsHtml = [];
    const monthLabels = [];

    for (let col = 0; col < 12; col++) {
      const cells = [];
      for (let row = 0; row < 7; row++) {
        const d = new Date(start);
        d.setDate(start.getDate() + col * 7 + row);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const count = countsByDate.get(iso) || 0;
        if (count > 0) activeDays++;
        const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 3;
        cells.push(
          `<span class="heatmap-cell" data-level="${level}" title="${escapeHtml(formatDisplayDate(iso))}: ${count} ${count === 1 ? "log" : "logs"}"></span>`
        );
        if (row === 0 && (col === 0 || col === 5 || col === 11)) {
          monthLabels.push(d.toLocaleDateString(undefined, { month: "short" }));
        }
      }
      colsHtml.push(`<div class="heatmap-col">${cells.join("")}</div>`);
    }

    dom.ovHeatmapGrid.innerHTML = colsHtml.join("");
    dom.ovHeatmapMonths.innerHTML = monthLabels.map((m) => `<span>${escapeHtml(m)}</span>`).join("");
    dom.ovStreakSummary.textContent = `${activeDays} active ${activeDays === 1 ? "day" : "days"}`;
  }

  function renderOverviewSparkline(bodyWithAvg) {
    if (bodyWithAvg.length === 0) {
      dom.ovBodySparkline.classList.add("hidden");
      dom.ovBodyEmpty.classList.remove("hidden");
      return;
    }

    dom.ovBodySparkline.classList.remove("hidden");
    dom.ovBodyEmpty.classList.add("hidden");

    const series = bodyWithAvg.slice(-30);
    const width = Math.max(dom.ovSparklineWrap.clientWidth || 380, 260);
    const height = 145;
    const pad = { top: 14, right: 14, bottom: 22, left: 40 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const unit = state.prefs.unit;
    const vals = series.map((d) => kgToDisplay(d.avg_kg, unit));
    const goalVal = state.prefs.goal_weight_kg ? kgToDisplay(state.prefs.goal_weight_kg, unit) : null;
    const allVals = goalVal !== null ? [...vals, goalVal] : vals;

    let minVal = Math.min(...allVals);
    let maxVal = Math.max(...allVals);
    const span = maxVal - minVal;
    const margin = span < 1 ? 1.5 : span * 0.2;
    minVal = Math.floor((minVal - margin) * 2) / 2;
    maxVal = Math.ceil((maxVal + margin) * 2) / 2;
    if (maxVal <= minVal) {
      minVal -= 1;
      maxVal += 1;
    }

    const xScale = (idx) => (series.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (series.length - 1)) * plotW);
    const yScale = (v) => pad.top + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

    const parts = [];
    parts.push(`<defs>
      <linearGradient id="ovPulseGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--chart-avg)" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="var(--chart-avg)" stop-opacity="0.0"/>
      </linearGradient>
    </defs>`);

    for (let i = 0; i <= 2; i++) {
      const v = minVal + ((maxVal - minVal) * i) / 2;
      const y = yScale(v);
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />`);
      parts.push(`<text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="10">${v.toFixed(1)}</text>`);
    }

    if (goalVal !== null) {
      const gy = yScale(goalVal);
      parts.push(`<line x1="${pad.left}" y1="${gy.toFixed(1)}" x2="${width - pad.right}" y2="${gy.toFixed(1)}" stroke="var(--chart-goal)" stroke-width="1.2" stroke-dasharray="4 4" />`);
    }

    const pts = series.map((d, i) => ({ x: xScale(i), y: yScale(kgToDisplay(d.avg_kg, unit)) }));
    if (pts.length > 1) {
      const linePath = buildSmoothPath(pts);
      const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
      parts.push(`<path d="${areaPath}" fill="url(#ovPulseGrad)" />`);
      parts.push(`<path d="${linePath}" fill="none" stroke="var(--chart-avg)" stroke-width="2.2" stroke-linecap="round" />`);
    }

    pts.forEach((p, idx) => {
      const isLast = idx === pts.length - 1;
      parts.push(
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isLast ? 4 : 2.6}" fill="var(--surface)" stroke="var(--chart-avg)" stroke-width="${isLast ? 2.4 : 1.5}" />`
      );
    });

    parts.push(`<text x="${pad.left}" y="${height - 4}" text-anchor="start" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="10">${escapeHtml(formatShortDate(series[0].entry_date))}</text>`);
    if (series.length > 1) {
      parts.push(`<text x="${width - pad.right}" y="${height - 4}" text-anchor="end" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="10">${escapeHtml(formatShortDate(series[series.length - 1].entry_date))}</text>`);
    }

    dom.ovBodySparkline.setAttribute("viewBox", `0 0 ${width} ${height}`);
    dom.ovBodySparkline.innerHTML = parts.join("");
  }

  function renderAll() {
    renderUnits();
    renderLiftsBoard();
    renderLiftDetail();
    renderSummary();
    renderChart();
    renderEntries();
    renderSyncStatus();
    renderOverview();
  }

  // =========================================================================
  // BODY WEIGHT CRUD
  // =========================================================================
  function handleFormSubmit(e) {
    e.preventDefault();
    dom.formError.classList.add("hidden");

    const rawWeight = parseFloat(dom.weightInput.value);
    const entryDate = todayISO();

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
        existing.weight_kg = weightKg;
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
        note: "",
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      dom.weightInput.value = "";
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
    dom.quickLogHeading.textContent = "Edit weigh-in";
    dom.submitBtnText.textContent = "Save Changes";
    dom.cancelEditBtn.classList.remove("hidden");
    dom.weightInput.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetFormMode() {
    state.editingId = null;
    dom.editingEntryId.value = "";
    dom.quickLogHeading.textContent = "Log today's body weight";
    dom.submitBtnText.textContent = "Log Weight";
    dom.cancelEditBtn.classList.add("hidden");
    dom.weightInput.value = "";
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
  // Body Weight Notes App Importer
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

      const isoMatch = working.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
      if (isoMatch) {
        entryDate = makeValidISO(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
        working = working.replace(isoMatch[0], " ");
      }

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

      if (!entryDate) {
        const slashMatch = working.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](20\d{2}|\d{2}))?\b/);
        if (slashMatch) {
          const a = Number(slashMatch[1]);
          const b = Number(slashMatch[2]);
          let year = currentYear;
          if (slashMatch[3]) {
            year = slashMatch[3].length === 2 ? 2000 + Number(slashMatch[3]) : Number(slashMatch[3]);
          }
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
    a.download = `weightlog-body-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Exported CSV");
  }

  // =========================================================================
  // Google Sign-In Gate & Supabase Cloud Sync
  // =========================================================================
  function getAuthEmailKey() {
    return (state.session?.user?.email || "").trim().toLowerCase();
  }

  function getDisplayName() {
    const user = state.session?.user;
    if (!user) return "";
    const meta = user.user_metadata || {};
    const full = meta.full_name || meta.name || "";
    if (full) return full.split(" ")[0];
    return (user.email || "").split("@")[0];
  }

  function updateAuthGate() {
    const signedIn = Boolean(state.session?.user);
    dom.authGate.classList.toggle("hidden", signedIn);
    dom.appShell.classList.toggle("hidden", !signedIn);
    if (signedIn) {
      state.profileName = getDisplayName();
      setMode(state.mode);
    }
  }

  function renderSyncStatus() {
    const pill = dom.openSyncBtn;
    pill.setAttribute("data-state", state.syncState);
    const displayName = getDisplayName();
    const email = state.session?.user?.email || "";

    if (state.session?.user && state.syncState === "synced") {
      dom.syncStatusLabel.textContent = `Synced · ${displayName}`;
      dom.formModeHint.textContent = `Synced as ${email}`;
    } else if (state.syncState === "syncing") {
      dom.syncStatusLabel.textContent = "Syncing...";
    } else if (state.syncState === "error") {
      dom.syncStatusLabel.textContent = "Sync error";
      dom.formModeHint.textContent = "Sync error — click Sync error in top bar for details";
    } else if (state.session?.user) {
      dom.syncStatusLabel.textContent = displayName;
      dom.formModeHint.textContent = `Signed in as ${email}`;
    } else {
      dom.syncStatusLabel.textContent = "Not signed in";
    }

    dom.profileNameDisplay.textContent = email || displayName;

    if (state.lastSyncedAt) {
      dom.syncLastTime.textContent = `Last synced ${state.lastSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    } else {
      dom.syncLastTime.textContent = "Auto-sync is on";
    }
  }

  async function initSupabaseFromConfig() {
    const cfg = window.WEIGHTLOG_CONFIG || {};
    const url = (cfg.supabaseUrl || "").trim();
    const anonKey = (cfg.supabaseAnonKey || "").trim();

    if (!url || !anonKey || !window.supabase || typeof window.supabase.createClient !== "function") {
      dom.authGateError.textContent = "Supabase is not configured in config.js.";
      dom.authGateError.classList.remove("hidden");
      dom.googleSigninBtn.disabled = true;
      return;
    }

    dom.authGateStatus.classList.remove("hidden");

    try {
      state.supabaseClient = window.supabase.createClient(url, anonKey);
      const { data, error } = await state.supabaseClient.auth.getSession();
      if (error) throw error;
      state.session = data.session || null;
      dom.authGateStatus.classList.add("hidden");
      updateAuthGate();
      renderSyncStatus();

      state.supabaseClient.auth.onAuthStateChange((_event, session) => {
        const prevUid = state.session?.user?.id || null;
        state.session = session || null;
        updateAuthGate();
        renderSyncStatus();
        if (session?.user && session.user.id !== prevUid) {
          syncWithSupabase();
        }
      });

      if (state.session?.user) {
        await syncWithSupabase();
      }
    } catch (err) {
      console.error("Supabase auth init error:", err);
      dom.authGateStatus.classList.add("hidden");
      dom.authGateError.textContent = err?.message || "Could not initialize Google Sign-In.";
      dom.authGateError.classList.remove("hidden");
    }
  }

  function scheduleCloudSync() {
    if (!state.supabaseClient || !state.session?.user) return;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncWithSupabase();
    }, 600);
  }

  function mergeCollection(localItems, remoteItems, normalizeRemote) {
    const mergedMap = new Map();
    for (const local of localItems) mergedMap.set(local.id, { ...local });
    const remoteMap = new Map((remoteItems || []).map((r) => [r.id, r]));
    const toPush = [];

    for (const remote of remoteItems || []) {
      const normalized = normalizeRemote(remote);
      const local = mergedMap.get(remote.id);
      if (!local) {
        mergedMap.set(remote.id, normalized);
      } else {
        const localTime = new Date(local.updated_at || 0).getTime();
        const remoteTime = new Date(normalized.updated_at || 0).getTime();
        if (remoteTime > localTime) {
          mergedMap.set(remote.id, normalized);
        } else if (localTime > remoteTime) {
          toPush.push(local);
        }
      }
    }

    for (const local of localItems) {
      if (!remoteMap.has(local.id)) toPush.push(local);
    }

    return { merged: Array.from(mergedMap.values()), toPush };
  }

  async function syncWithSupabase() {
    if (!state.supabaseClient || !state.session?.user) return;

    const profileKey = getAuthEmailKey();
    if (!profileKey) return;

    state.syncState = "syncing";
    dom.syncFeedback.textContent = "Syncing...";
    renderSyncStatus();

    try {
      // 1. Sync body weight entries
      const { data: remoteEntries, error: fetchErr } = await state.supabaseClient
        .from("personal_weight_entries")
        .select("*")
        .eq("profile_name", profileKey);
      if (fetchErr) throw fetchErr;

      const weightMerge = mergeCollection(state.entries, remoteEntries, (r) => ({
        id: r.id,
        entry_date: r.entry_date,
        weight_kg: Number(r.weight_kg),
        note: r.note || "",
        created_at: r.created_at,
        updated_at: r.updated_at,
        deleted_at: r.deleted_at || null,
      }));

      if (weightMerge.toPush.length > 0) {
        const payload = weightMerge.toPush.map((e) => ({
          id: e.id,
          profile_name: profileKey,
          entry_date: e.entry_date,
          weight_kg: Number(e.weight_kg),
          note: e.note || "",
          created_at: e.created_at || new Date().toISOString(),
          updated_at: e.updated_at || new Date().toISOString(),
          deleted_at: e.deleted_at || null,
        }));
        const { error: upsertErr } = await state.supabaseClient
          .from("personal_weight_entries")
          .upsert(payload, { onConflict: "id" });
        if (upsertErr) throw upsertErr;
      }
      state.entries = weightMerge.merged;

      // 2. Sync lifting entries
      const { data: remoteLifts, error: liftFetchErr } = await state.supabaseClient
        .from("personal_lift_entries")
        .select("*")
        .eq("profile_name", profileKey);
      if (liftFetchErr) throw liftFetchErr;

      const liftMerge = mergeCollection(state.lifts, remoteLifts, (r) => ({
        id: r.id,
        exercise_name: r.exercise_name,
        category: r.category || "Other",
        weight: Number(r.weight),
        unit: r.unit === "lbs" ? "lbs" : "kg",
        reps_sets: r.reps_sets || "",
        entry_date: r.entry_date,
        note: r.note || "",
        created_at: r.created_at,
        updated_at: r.updated_at,
        deleted_at: r.deleted_at || null,
      }));

      if (liftMerge.toPush.length > 0) {
        const payload = liftMerge.toPush.map((l) => ({
          id: l.id,
          profile_name: profileKey,
          exercise_name: l.exercise_name,
          category: l.category || "Other",
          weight: Number(l.weight),
          unit: l.unit === "lbs" ? "lbs" : "kg",
          reps_sets: l.reps_sets || "",
          entry_date: l.entry_date,
          note: l.note || "",
          created_at: l.created_at || new Date().toISOString(),
          updated_at: l.updated_at || new Date().toISOString(),
          deleted_at: l.deleted_at || null,
        }));
        const { error: liftUpsertErr } = await state.supabaseClient
          .from("personal_lift_entries")
          .upsert(payload, { onConflict: "id" });
        if (liftUpsertErr) throw liftUpsertErr;
      }
      state.lifts = liftMerge.merged;

      // 3. Sync preferences
      const { data: remotePref, error: prefFetchErr } = await state.supabaseClient
        .from("personal_preferences")
        .select("*")
        .eq("profile_name", profileKey)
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
          .from("personal_preferences")
          .upsert(
            {
              profile_name: profileKey,
              unit: state.prefs.unit,
              goal_weight_kg: state.prefs.goal_weight_kg,
              updated_at: now,
            },
            { onConflict: "profile_name" }
          );
        if (prefUpsertErr) throw prefUpsertErr;
      }

      saveLocalData();
      state.syncState = "synced";
      state.lastSyncedAt = new Date();
      dom.syncFeedback.textContent = "All synced.";
      renderAll();
    } catch (err) {
      console.error("Sync failed:", err);
      state.syncState = "error";
      dom.syncFeedback.textContent = err?.message || "Sync failed. Make sure you ran supabase/schema.sql in Supabase.";
      renderSyncStatus();
    }
  }

  // =========================================================================
  // Modal Helpers
  // =========================================================================
  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove("hidden");
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add("hidden");
  }

  // =========================================================================
  // Event Bindings
  // =========================================================================
  function bindEvents() {
    // Google Sign-In Gate button
    dom.googleSigninBtn.addEventListener("click", async () => {
      if (!state.supabaseClient) return;
      dom.authGateError.classList.add("hidden");
      dom.googleSigninBtn.disabled = true;
      dom.googleSigninLabel.textContent = "Redirecting to Google...";
      try {
        const redirectTo = window.location.origin + window.location.pathname;
        const { error } = await state.supabaseClient.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo },
        });
        if (error) throw error;
      } catch (err) {
        dom.googleSigninBtn.disabled = false;
        dom.googleSigninLabel.textContent = "Continue with Google";
        dom.authGateError.textContent = err?.message || "Google Sign-In failed. Enable the Google provider in Supabase Authentication.";
        dom.authGateError.classList.remove("hidden");
      }
    });

    // Primary Mode Tabs
    dom.tabModeOverview.addEventListener("click", () => setMode("overview"));
    dom.tabModeLifting.addEventListener("click", () => setMode("lifting"));
    dom.tabModeBody.addEventListener("click", () => setMode("body"));

    // Overview Quick Actions & Interactive Drill-downs (Option C)
    dom.ovLogLiftBtn.addEventListener("click", () => {
      setMode("lifting");
      dom.liftExerciseInput.focus();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    const openBodyLog = () => {
      setMode("body");
      dom.weightInput.focus();
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    dom.ovLogWeightBtn.addEventListener("click", openBodyLog);
    dom.ovEmptyWeightBtn.addEventListener("click", openBodyLog);
    dom.ovOpenBodyBtn.addEventListener("click", () => setMode("body"));
    dom.ovOpenLiftsBtn.addEventListener("click", () => setMode("lifting"));

    dom.ovSplitGrid.addEventListener("click", (e) => {
      const logBtn = e.target.closest("[data-split-log]");
      const card = e.target.closest(".split-card");
      if (!card) return;
      const cat = (logBtn ? logBtn.getAttribute("data-split-log") : card.getAttribute("data-split-cat")) || "All";
      state.liftCategoryFilter = cat;
      document.querySelectorAll(".cat-filter-btn").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-cat") === cat);
      });
      renderLiftsBoard();
      setMode("lifting");
      if (logBtn) {
        const lead = card.getAttribute("data-split-lead");
        if (lead) prefillLiftFormForExercise(lead);
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    const openExerciseFromOverview = (exName) => {
      if (!exName) return;
      state.liftCategoryFilter = "All";
      document.querySelectorAll(".cat-filter-btn").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-cat") === "All");
      });
      state.selectedExercise = exName;
      renderLiftsBoard();
      setMode("lifting");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    dom.ovMoversList.addEventListener("click", (e) => {
      const row = e.target.closest("[data-ov-exercise]");
      if (row) openExerciseFromOverview(row.getAttribute("data-ov-exercise"));
    });

    dom.ovPlateauBox.addEventListener("click", () => {
      const ex = dom.ovPlateauBox.getAttribute("data-ov-exercise");
      if (ex) {
        openExerciseFromOverview(ex);
        prefillLiftFormForExercise(ex);
      }
    });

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

    // Lifting form & auto-category (fires immediately on dropdown selection)
    const syncExerciseMeta = (allowOtherFallback) => {
      const val = dom.liftExerciseInput.value.trim();
      if (!val || state.editingLiftId) return;
      const existing = getExerciseSummaries().find((s) => s.key === val.toLowerCase());
      if (existing) {
        dom.liftCategorySelect.value = existing.category || "Other";
        dom.liftUnitSelect.value = existing.latest.unit || "kg";
      } else {
        const guessed = guessCategory(val);
        if (guessed !== "Other" || allowOtherFallback) {
          dom.liftCategorySelect.value = guessed;
        }
      }
    };
    dom.liftExerciseInput.addEventListener("input", () => syncExerciseMeta(false));
    dom.liftExerciseInput.addEventListener("change", () => syncExerciseMeta(true));
    dom.liftExerciseInput.addEventListener("blur", () => syncExerciseMeta(true));
    dom.liftForm.addEventListener("submit", handleLiftFormSubmit);
    dom.cancelLiftEditBtn.addEventListener("click", () => {
      resetLiftFormMode();
      dom.liftExerciseInput.value = "";
      dom.liftWeightInput.value = "";
    });

    // Lifting category filters & search
    document.querySelectorAll(".cat-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".cat-filter-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.liftCategoryFilter = btn.getAttribute("data-cat");
        renderLiftsBoard();
      });
    });

    dom.liftSearchInput.addEventListener("input", (e) => {
      state.liftSearchQuery = e.target.value;
      renderLiftsBoard();
    });

    dom.exportLiftsCsvBtn.addEventListener("click", exportLiftsCsv);

    // Lifting board clicks
    dom.liftsBoardGrid.addEventListener("click", (e) => {
      const bumpBtn = e.target.closest("button[data-bump]");
      if (bumpBtn) {
        e.stopPropagation();
        prefillLiftFormForExercise(bumpBtn.getAttribute("data-bump"));
        return;
      }
      const tile = e.target.closest(".lift-tile");
      if (!tile) return;
      const exName = tile.getAttribute("data-exercise");
      state.selectedExercise = exName;
      renderLiftsBoard();
      renderLiftDetail();
      dom.liftDetailCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    dom.quickLogSelectedBtn.addEventListener("click", () => {
      if (state.selectedExercise) prefillLiftFormForExercise(state.selectedExercise);
    });
    dom.closeLiftDetailBtn.addEventListener("click", () => {
      state.selectedExercise = null;
      renderLiftsBoard();
      renderLiftDetail();
    });

    // Lift history edit/delete
    dom.liftHistoryList.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-lift-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-lift-action");
      const id = btn.getAttribute("data-id");
      if (action === "edit") startEditLift(id);
      if (action === "delete") deleteLift(id);
    });

    // Lift Import Modal
    dom.openLiftImportBtn.addEventListener("click", () => {
      dom.liftImportDate.value = todayISO();
      openModal("lift-import-modal");
      dom.liftNotesPasteInput.focus();
    });
    dom.liftNotesPasteInput.addEventListener("input", updateLiftImportPreview);
    dom.confirmLiftImportBtn.addEventListener("click", confirmLiftImport);

    // Body Weight form
    dom.weightForm.addEventListener("submit", handleFormSubmit);
    dom.cancelEditBtn.addEventListener("click", resetFormMode);

    document.querySelectorAll(".range-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartRange = btn.getAttribute("data-range");
        renderChart();
      });
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.mode === "body") renderChart();
        else if (state.selectedExercise) renderLiftDetail();
      }, 120);
    });

    dom.loadSampleBtn.addEventListener("click", loadSampleData);
    dom.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderEntries();
    });
    dom.exportCsvBtn.addEventListener("click", exportCsv);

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

    // Body Import Modal
    dom.openImportBtn.addEventListener("click", () => {
      openModal("import-modal");
      dom.notesPasteInput.focus();
    });
    dom.notesPasteInput.addEventListener("input", updateImportPreview);
    dom.importDefaultUnit.addEventListener("change", updateImportPreview);
    dom.confirmImportBtn.addEventListener("click", confirmImport);

    // Account & Sync Modal
    dom.openSyncBtn.addEventListener("click", () => {
      openModal("sync-modal");
    });

    dom.signoutBtn.addEventListener("click", async () => {
      closeModal("sync-modal");
      if (state.supabaseClient) {
        await state.supabaseClient.auth.signOut();
      }
      state.session = null;
      state.profileName = "";
      state.syncState = "local";
      state.lastSyncedAt = null;
      updateAuthGate();
      renderSyncStatus();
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
    dom.liftImportDate.value = todayISO();
    bindEvents();
    renderAll();
    setMode(state.mode);
    initSupabaseFromConfig();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
