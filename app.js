"use strict";
/* =====================================================================
   Study Time Tracker - app.js  (Part 2: core)
   Sections:
   1. Constants        2. State and storage     3. Helpers
   4. Queries          5. Theme and UI helpers  6. Home dashboard
   7. Subjects         8. Timer                 9. Sessions (add/edit/delete)
   10. Settings        11. Events and start-up
   ===================================================================== */

/* ---------- 1. Constants ---------- */
const STORAGE_KEY = "studyTracker.v1";
const DATA_VERSION = 1;
const RING_LENGTH = 2 * Math.PI * 52;            // same radius as the SVG ring
const COLORS = ["#b8f34a", "#8d65ff", "#38bdf8", "#fb923c", "#f472b6",
                "#facc15", "#34d399", "#f87171", "#a78bfa", "#94a3b8"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* Part 3 adds its own render functions into this list */
const extraRenderers = [];

/* ---------- 2. State and storage ---------- */
let state = null;
let storageWorks = true;
let corruptNotice = false;
let lastRenderedDay = "";
let pendingStopAt = null;       // time when Stop was pressed
let editingSessionId = null;
let editingSubjectId = null;
let chosenColor = COLORS[0];

function defaultState() {
  return {
    version: DATA_VERSION,
    settings: { dailyTargetMinutes: 240, theme: "dark", defaultSubjectId: null, timeFormat: "24", accent: "lime" },
    subjects: [],
    sessions: [],
    activeTimer: null
  };
}

/* Makes any loaded/imported object safe. Bad items are dropped, never trusted. */
function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;

  const s = raw.settings || {};
  if (Number.isInteger(s.dailyTargetMinutes) && s.dailyTargetMinutes > 0 && s.dailyTargetMinutes <= 1440) {
    base.settings.dailyTargetMinutes = s.dailyTargetMinutes;
  }
  base.settings.theme = s.theme === "light" ? "light" : "dark"; base.settings.accent = ACCENT_IDS.includes(s.accent) ? s.accent : "lime";
  base.settings.timeFormat = s.timeFormat === "12" ? "12" : "24";
  base.settings.defaultSubjectId = typeof s.defaultSubjectId === "string" ? s.defaultSubjectId : null;

  if (Array.isArray(raw.subjects)) {
    base.subjects = raw.subjects
      .filter(x => x && typeof x.id === "string" && typeof x.name === "string" && x.name.trim())
      .map(x => ({ id: x.id, name: x.name.trim().slice(0, 40),
                   color: typeof x.color === "string" ? x.color : COLORS[0], archived: !!x.archived }));
  }
  if (Array.isArray(raw.sessions)) {
    base.sessions = raw.sessions
      .filter(x => x && typeof x.id === "string" && Number.isFinite(x.seconds) && x.seconds > 0
                   && typeof x.date === "string" && DATE_RE.test(x.date))
      .map(x => ({ id: x.id, subjectId: String(x.subjectId || ""), seconds: Math.round(x.seconds),
                   date: x.date, start: typeof x.start === "string" ? x.start : "",
                   end: typeof x.end === "string" ? x.end : "",
                   note: typeof x.note === "string" ? x.note.slice(0, 200) : "",
                   createdAt: Number.isFinite(x.createdAt) ? x.createdAt : Date.now() }));
  }
  const t = raw.activeTimer;
  if (t && typeof t.subjectId === "string" && Number.isFinite(t.startedAt) &&
      Number.isFinite(t.accumulatedMs) && t.accumulatedMs >= 0 &&
      (t.status === "running" || t.status === "paused")) {
    base.activeTimer = { subjectId: t.subjectId, startedAt: t.startedAt, accumulatedMs: t.accumulatedMs,
      runningSince: t.status === "running" && Number.isFinite(t.runningSince) ? t.runningSince : null,
      status: t.status };
    if (base.activeTimer.status === "running" && base.activeTimer.runningSince === null) {
      base.activeTimer.status = "paused";
    }
  }
  return base;
}

function loadState() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); }
  catch (e) { storageWorks = false; return defaultState(); }
  if (!raw) return defaultState();
  try { return normalizeState(JSON.parse(raw)); }
  catch (e) {
    // Broken data: keep a copy so nothing is lost, then start clean
    try { localStorage.setItem(STORAGE_KEY + ".corrupt", raw); } catch (_) {}
    corruptNotice = true;
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageWorks = true;
    return true;
  } catch (e) {
    storageWorks = false;
    showToast("Warning: data could not be saved (storage full or blocked)");
    return false;
  }
}

/* ---------- 3. Helpers ---------- */
const $ = id => document.getElementById(id);
const pad2 = n => String(n).padStart(2, "0");

function esc(v) {
  return String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/* LOCAL calendar dates (not UTC) so Sri Lanka dates are always correct */
function localDateStr(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function todayStr() { return localDateStr(new Date()); }
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return localDateStr(new Date(y, m - 1, d + n));
}
function hhmm(d) { return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }

function fmtDur(sec) {
  sec = Math.round(sec);
  if (sec <= 0) return "0 min";
  if (sec < 60) return sec + " sec";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h && m) return h + " h " + m + " min";
  if (h) return h + " h";
  return m + " min";
}
function fmtClock(sec) {
  return pad2(Math.floor(sec / 3600)) + ":" + pad2(Math.floor((sec % 3600) / 60)) + ":" + pad2(sec % 60);
}
function fmtTime(t) {
  if (!t || state.settings.timeFormat === "24") return t || "";
  const [h, m] = t.split(":").map(Number);
  return (h % 12 || 12) + ":" + pad2(m) + " " + (h < 12 ? "AM" : "PM");
}
function fmtDateNice(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/* ---------- 4. Queries (all numbers come from saved sessions) ---------- */
const subjectById = id => state.subjects.find(s => s.id === id);
const activeSubjects = () => state.subjects.filter(s => !s.archived);
const sessionsOn = date => state.sessions.filter(s => s.date === date);
const sumSeconds = list => list.reduce((a, s) => a + s.seconds, 0);

function subjectLabel(session) {
  const s = subjectById(session.subjectId);
  if (!s) return "Unknown subject (archived)";
  return s.archived ? s.name + " (archived)" : s.name;
}
function subjectTotalSeconds(id) { return sumSeconds(state.sessions.filter(s => s.subjectId === id)); }

/* newest first: date, then start time, then creation time */
function compareSessions(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if ((a.start || "") !== (b.start || "")) return (a.start || "") < (b.start || "") ? 1 : -1;
  return b.createdAt - a.createdAt;
}

function dayTotals() {
  const totals = {};
  state.sessions.forEach(s => { totals[s.date] = (totals[s.date] || 0) + s.seconds; });
  return totals;
}

/* A study day = at least 1 minute. Current streak is still alive if you studied yesterday. */
function computeStreaks() {
  const totals = dayTotals();
  const days = Object.keys(totals).filter(d => totals[d] >= 60).sort();
  let longest = 0, run = 0, prev = null;
  days.forEach(d => {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  });
  const set = new Set(days);
  let cursor = todayStr();
  if (!set.has(cursor)) cursor = addDays(cursor, -1);
  let current = 0;
  while (set.has(cursor)) { current++; cursor = addDays(cursor, -1); }
  return { current, longest, total: days.length };
}

/* ---------- 5. Theme and UI helpers ---------- */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme; applyAccent();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f6f7f9" : "#101114");
}

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
}

function openDialog(dlg) { if (!dlg.open) dlg.showModal(); }

/* Returns a Promise: true if the user pressed the confirm button */
function confirmBox(title, text, okLabel) {
  return new Promise(resolve => {
    const dlg = $("confirmDialog");
    $("confirmTitle").textContent = title;
    $("confirmText").textContent = text;
    $("confirmOk").textContent = okLabel || "Confirm";
    dlg.returnValue = "";
    const onClose = () => { dlg.removeEventListener("close", onClose); resolve(dlg.returnValue === "ok"); };
    dlg.addEventListener("close", onClose);
    openDialog(dlg);
  });
}

/* Fills a <select> with subjects. Keeps the preferred one, else default, else first. */
function fillSubjectSelect(sel, preferredId, includeArchivedId) {
  const list = activeSubjects().slice();
  if (includeArchivedId) {
    const a = subjectById(includeArchivedId);
    if (a && a.archived) list.push(a);
  }
  if (!list.length) { sel.innerHTML = '<option value="">Add a subject first</option>'; return; }
  sel.innerHTML = list.map(s =>
    `<option value="${esc(s.id)}">${esc(s.name)}${s.archived ? " (archived)" : ""}</option>`).join("");
  const def = state.settings.defaultSubjectId;
  const pick = [preferredId, def].find(id => id && list.some(s => s.id === id)) || list[0].id;
  sel.value = pick;
}

/* One session row. Part 3 reuses this for History. */
function sessionItemHTML(s) {
  const sub = subjectById(s.subjectId);
  const color = sub ? sub.color : "#94a3b8";
  const archived = !sub || sub.archived;
  const parts = [fmtDateNice(s.date)];
  if (s.start || s.end) parts.push((s.start ? fmtTime(s.start) : "?") + " - " + (s.end ? fmtTime(s.end) : "?"));
  if (s.note) parts.push(s.note);
  return `<div class="item">
    <span class="dot" style="background:${esc(color)}"></span>
    <div class="item-main">
      <div class="item-title${archived ? " archived" : ""}">${esc(subjectLabel(s))}</div>
      <div class="item-sub">${esc(parts.join(" · "))}</div>
    </div>
    <div class="item-dur">${esc(fmtDur(s.seconds))}</div>
    <div class="item-actions">
      <button type="button" data-edit-session="${esc(s.id)}" aria-label="Edit session"><svg class="ic"><use href="#i-edit"/></svg></button>
      <button type="button" data-del-session="${esc(s.id)}" aria-label="Delete session"><svg class="ic"><use href="#i-trash"/></svg></button>
    </div></div>`;
}

function renderAll() {
  lastRenderedDay = todayStr();
  renderHome();
  renderTimer();
  renderSettings();
  extraRenderers.forEach(fn => fn());
}

/* ---------- 6. Home dashboard ---------- */
function renderHome() {
  const today = todayStr();
  const target = state.settings.dailyTargetMinutes * 60;
  const list = sessionsOn(today).sort(compareSessions);
  const studied = sumSeconds(list);
  const remaining = Math.max(0, target - studied);
  const pct = target > 0 ? (studied / target) * 100 : 0;

  $("todayLabel").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("ringFg").style.strokeDashoffset = String(RING_LENGTH * (1 - Math.min(pct, 100) / 100));
  $("homePercent").textContent = (Math.round(pct * 10) / 10) + "%";
  $("homeStudied").textContent = fmtDur(studied);
  $("homeTarget").textContent = fmtDur(target);
  $("homeRemaining").textContent = fmtDur(remaining);
  $("homeSessions").textContent = list.length;
  $("homeSubjects").textContent = new Set(list.map(s => s.subjectId)).size;
  $("homeStreak").textContent = computeStreaks().current;

  const msg = $("goalMessage");
  msg.hidden = false;
  if (studied >= target) {
    const extra = studied - target;
    msg.className = "banner ok";
    msg.textContent = "Target achieved!" + (extra >= 60 ? " Extra study time: " + fmtDur(extra) : "");
  } else if (studied === 0) {
    msg.className = "banner warn";
    msg.textContent = "You have not studied today yet. Start a session!";
  } else {
    msg.className = "banner warn";
    msg.textContent = "Target not reached yet. " + fmtDur(remaining) + " to go.";
  }

  $("homeSessionList").innerHTML = list.length
    ? list.map(sessionItemHTML).join("")
    : '<div class="empty">No sessions yet today.</div>';
}

/* ---------- 7. Subjects ---------- */
function renderSubjectList() {
  const subs = activeSubjects();
  $("subjectList").innerHTML = subs.length ? subs.map(s => `
    <div class="item">
      <span class="dot" style="background:${esc(s.color)}"></span>
      <div class="item-main">
        <div class="item-title">${esc(s.name)}</div>
        <div class="item-sub">Total: ${esc(fmtDur(subjectTotalSeconds(s.id)))}</div>
      </div>
      <div class="item-actions">
        <button type="button" data-edit-subject="${esc(s.id)}" aria-label="Edit subject"><svg class="ic"><use href="#i-edit"/></svg></button>
        <button type="button" data-del-subject="${esc(s.id)}" aria-label="Delete subject"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>`).join("") : '<div class="empty">No subjects yet. Tap "+ New" to add one.</div>';
}

function openSubjectDialog(id) {
  editingSubjectId = id || null;
  const sub = id ? subjectById(id) : null;
  $("subjectDialogTitle").textContent = sub ? "Edit subject" : "New subject";
  $("subName").value = sub ? sub.name : "";
  chosenColor = sub ? sub.color : COLORS[state.subjects.length % COLORS.length];
  $("subjectError").hidden = true;
  drawSwatches();
  openDialog($("subjectDialog"));
}

function drawSwatches() {
  const colors = COLORS.includes(chosenColor) ? COLORS : COLORS.concat(chosenColor);
  $("subColors").innerHTML = colors.map(c =>
    `<button type="button" data-color="${esc(c)}" style="background:${esc(c)}" class="${c === chosenColor ? "active" : ""}" aria-label="Color ${esc(c)}"></button>`).join("");
}

function onSubjectSubmit(e) {
  e.preventDefault();
  const name = $("subName").value.trim();
  const err = $("subjectError");
  let problem = "";
  if (!name) problem = "Please enter a subject name.";
  else if (name.length > 40) problem = "Name is too long (max 40 characters).";
  else if (state.subjects.some(s => !s.archived && s.id !== editingSubjectId &&
           s.name.toLowerCase() === name.toLowerCase())) problem = "A subject with this name already exists.";
  if (problem) { err.textContent = problem; err.hidden = false; return; }

  if (editingSubjectId) {
    const sub = subjectById(editingSubjectId);
    sub.name = name; sub.color = chosenColor;
  } else {
    state.subjects.push({ id: uid(), name, color: chosenColor, archived: false });
  }
  saveState();
  $("subjectDialog").close("saved");
  renderAll();
  showToast("Subject saved");
}

async function deleteSubject(id) {
  const sub = subjectById(id);
  if (!sub) return;
  if (state.activeTimer && state.activeTimer.subjectId === id) {
    showToast("Stop the running timer before deleting this subject");
    return;
  }
  const ok = await confirmBox("Delete subject?",
    '"' + sub.name + '" will be removed from the lists. Your old study sessions are kept and shown as archived.', "Delete");
  if (!ok) return;
  sub.archived = true;                         // archived, NOT erased
  if (state.settings.defaultSubjectId === id) state.settings.defaultSubjectId = null;
  saveState();
  renderAll();
  showToast("Subject archived");
}

/* ---------- 8. Timer ---------- */
function timerElapsedMs(t) {
  // saved time + time since the last resume. Uses timestamps, so locking the phone is safe.
  return t.accumulatedMs + (t.status === "running" && t.runningSince ? Date.now() - t.runningSince : 0);
}

function renderTimer() {
  const t = state.activeTimer;
  const sel = $("timerSubject");
  fillSubjectSelect(sel, t ? t.subjectId : sel.value, t ? t.subjectId : null);
  sel.disabled = !!t;

  $("btnStart").hidden = !!t;
  $("btnPause").hidden = !(t && t.status === "running");
  $("btnResume").hidden = !(t && t.status === "paused");
  $("btnStop").hidden = !t;
  $("btnReset").hidden = !t;

  const st = $("timerStatus");
  st.className = "status" + (t ? " " + t.status : "");
  st.querySelector("span").textContent = !t ? "Ready" : t.status === "running" ? "Studying" : "Paused";
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const t = state.activeTimer;
  const sec = t ? Math.floor(timerElapsedMs(t) / 1000) : 0;
  $("timerDisplay").textContent = fmtClock(sec);
  document.title = t && t.status === "running" ? fmtClock(sec) + " - Studying" : "Study Time Tracker";
}

function startTimer() {
  if (state.activeTimer) return;                       // never two timers
  const subjectId = $("timerSubject").value;
  if (!subjectId || !subjectById(subjectId)) {
    showToast("Add a subject first");
    openSubjectDialog(null);
    return;
  }
  const now = Date.now();
  state.activeTimer = { subjectId, startedAt: now, accumulatedMs: 0, runningSince: now, status: "running" };
  saveState();
  renderTimer();
}

function pauseTimer() {
  const t = state.activeTimer;
  if (!t || t.status !== "running") return;
  t.accumulatedMs += Date.now() - t.runningSince;      // paused time is NOT counted
  t.runningSince = null;
  t.status = "paused";
  saveState();
  renderTimer();
}

function resumeTimer() {
  const t = state.activeTimer;
  if (!t || t.status !== "paused") return;
  t.runningSince = Date.now();
  t.status = "running";
  saveState();
  renderTimer();
}

function stopTimer() {
  const t = state.activeTimer;
  if (!t) return;
  const now = Date.now();
  if (t.status === "running") {
    t.accumulatedMs += now - t.runningSince;
    t.runningSince = null;
    t.status = "paused";
  }
  pendingStopAt = now;
  saveState();
  renderTimer();
  const secs = Math.round(t.accumulatedMs / 1000);
  if (secs < 1) {
    state.activeTimer = null;
    saveState();
    renderTimer();
    showToast("Too short to save");
    return;
  }
  const sub = subjectById(t.subjectId);
  $("timerSaveSummary").textContent = (sub ? sub.name : "Subject") + " - " + fmtDur(secs);
  $("timerNote").value = "";
  openDialog($("timerSaveDialog"));
}

function onTimerSave(e) {
  e.preventDefault();
  const t = state.activeTimer;
  if (!t) { $("timerSaveDialog").close(); return; }
  const secs = Math.round(t.accumulatedMs / 1000);
  const startDate = new Date(t.startedAt);
  state.sessions.push({
    id: uid(), subjectId: t.subjectId, seconds: secs,
    date: localDateStr(startDate), start: hhmm(startDate),
    end: hhmm(new Date(pendingStopAt || Date.now())),
    note: $("timerNote").value.trim().slice(0, 200), createdAt: Date.now()
  });
  state.activeTimer = null;
  saveState();
  $("timerSaveDialog").close("saved");
  renderAll();
  showToast("Session saved: " + fmtDur(secs));
}

async function discardTimer() {
  if (!state.activeTimer) return;
  const ok = await confirmBox("Discard this session?",
    "The time you studied in this session will be lost and not saved.", "Discard");
  if (!ok) return;
  state.activeTimer = null;
  saveState();
  $("timerSaveDialog").close("discarded");
  renderTimer();
  showToast("Session discarded");
}

/* ---------- 9. Sessions (add / edit / delete) ---------- */
function openSessionDialog(id) {
  editingSessionId = id || null;
  const s = id ? state.sessions.find(x => x.id === id) : null;
  $("sessionDialogTitle").textContent = s ? "Edit session" : "Add session";
  fillSubjectSelect($("sSubject"), s ? s.subjectId : "", s ? s.subjectId : null);
  const mins = s ? Math.round(s.seconds / 60) : 0;
  $("sHours").value = Math.floor(mins / 60);
  $("sMinutes").value = mins % 60;
  $("sDate").value = s ? s.date : todayStr();
  $("sDate").max = todayStr();
  $("sStart").value = s ? s.start : "";
  $("sEnd").value = s ? s.end : "";
  $("sNote").value = s ? s.note : "";
  $("sessionError").hidden = true;
  openDialog($("sessionDialog"));
}

function onSessionSubmit(e) {
  e.preventDefault();
  const err = $("sessionError");
  const subjectId = $("sSubject").value;
  const h = parseInt($("sHours").value || "0", 10);
  const m = parseInt($("sMinutes").value || "0", 10);
  const date = $("sDate").value;
  let problem = "";

  if (!subjectId || !subjectById(subjectId)) problem = "Please choose a subject.";
  else if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0 || m > 59 || h > 24) problem = "Enter valid hours (0-24) and minutes (0-59).";
  else if (h * 60 + m <= 0) problem = "Study duration must be greater than zero.";
  else if (h * 60 + m > 1440) problem = "Duration cannot be more than 24 hours.";
  else if (!DATE_RE.test(date)) problem = "Please choose a date.";
  else if (date > todayStr()) problem = "Date cannot be in the future.";
  if (problem) { err.textContent = problem; err.hidden = false; return; }

  const minutes = h * 60 + m;
  const fields = { subjectId, date, start: $("sStart").value, end: $("sEnd").value,
                   note: $("sNote").value.trim().slice(0, 200) };

  if (editingSessionId) {
    const s = state.sessions.find(x => x.id === editingSessionId);
    // keep exact seconds if the user did not change the duration
    const seconds = minutes === Math.round(s.seconds / 60) ? s.seconds : minutes * 60;
    Object.assign(s, fields, { seconds });
  } else {
    state.sessions.push(Object.assign({ id: uid(), seconds: minutes * 60, createdAt: Date.now() }, fields));
  }
  saveState();
  $("sessionDialog").close("saved");
  renderAll();
  showToast("Session saved");
}

async function deleteSession(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return;
  const ok = await confirmBox("Delete session?",
    subjectLabel(s) + " - " + fmtDur(s.seconds) + " on " + fmtDateNice(s.date) + ". This cannot be undone.", "Delete");
  if (!ok) return;
  state.sessions = state.sessions.filter(x => x.id !== id);
  saveState();
  renderAll();
  showToast("Session deleted");
}

/* ---------- 10. Settings ---------- */
function renderSettings() {
  const mins = state.settings.dailyTargetMinutes;
  $("targetH").value = Math.floor(mins / 60);
  $("targetM").value = mins % 60;
  highlightChips();
  $("setTheme").value = state.settings.theme;
  $("setTimeFormat").value = state.settings.timeFormat;

  const ds = $("setDefaultSubject");
  ds.innerHTML = '<option value="">None</option>' + activeSubjects().map(s =>
    `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  ds.value = state.settings.defaultSubjectId && activeSubjects().some(s => s.id === state.settings.defaultSubjectId)
    ? state.settings.defaultSubjectId : "";
  renderSubjectList();
}

function highlightChips() {
  const total = (parseInt($("targetH").value, 10) || 0) * 60 + (parseInt($("targetM").value, 10) || 0);
  document.querySelectorAll("#targetChips button").forEach(b =>
    b.classList.toggle("active", Number(b.dataset.min) === total));
}

function saveTarget() {
  const h = parseInt($("targetH").value || "0", 10);
  const m = parseInt($("targetM").value || "0", 10);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0 || m > 59 || h > 23) {
    showToast("Enter hours (0-23) and minutes (0-59)"); return;
  }
  if (h * 60 + m <= 0) { showToast("Target must be greater than zero"); return; }
  state.settings.dailyTargetMinutes = h * 60 + m;
  saveState();
  renderAll();
  showToast("Target saved");
}

async function resetAllData() {
  const first = await confirmBox("Reset all data?",
    "ALL subjects, sessions, the running timer and settings will be deleted from this device.", "Continue");
  if (!first) return;
  const second = await confirmBox("Last warning",
    "This cannot be undone. Tip: export a backup first. Delete everything now?", "Yes, delete everything");
  if (!second) return;
  state = defaultState();
  saveState();
  applyTheme(state.settings.theme);
  renderAll();
  showToast("All data has been reset");
}

/* ---------- 11. Events and start-up ---------- */
function bindEvents() {
  // Theme button
  $("themeToggle").addEventListener("click", () => {
    state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
    applyTheme(state.settings.theme);
    saveState();
    $("setTheme").value = state.settings.theme;
  });

  // Timer buttons
  $("btnStart").addEventListener("click", startTimer);
  $("btnPause").addEventListener("click", pauseTimer);
  $("btnResume").addEventListener("click", resumeTimer);
  $("btnStop").addEventListener("click", stopTimer);
  $("btnReset").addEventListener("click", discardTimer);
  $("timerDiscard").addEventListener("click", discardTimer);
  $("timerSaveForm").addEventListener("submit", onTimerSave);

  // Forms
  $("sessionForm").addEventListener("submit", onSessionSubmit);
  $("subjectForm").addEventListener("submit", onSubjectSubmit);
  $("btnAddSubject").addEventListener("click", () => openSubjectDialog(null));
  $("confirmOk").addEventListener("click", () => $("confirmDialog").close("ok"));

  // Subject colors
  $("subColors").addEventListener("click", e => {
    const b = e.target.closest("button[data-color]");
    if (!b) return;
    chosenColor = b.dataset.color;
    drawSwatches();
  });

  // Settings
  $("targetChips").addEventListener("click", e => {
    const b = e.target.closest("button[data-min]");
    if (!b) return;
    const mins = Number(b.dataset.min);
    $("targetH").value = Math.floor(mins / 60);
    $("targetM").value = mins % 60;
    highlightChips();
  });
  $("targetH").addEventListener("input", highlightChips);
  $("targetM").addEventListener("input", highlightChips);
  $("saveTarget").addEventListener("click", saveTarget);
  $("setTheme").addEventListener("change", e => {
    state.settings.theme = e.target.value === "light" ? "light" : "dark";
    applyTheme(state.settings.theme);
    saveState();
  });
  $("setTimeFormat").addEventListener("change", e => {
    state.settings.timeFormat = e.target.value === "12" ? "12" : "24";
    saveState();
    renderAll();
  });
  $("setDefaultSubject").addEventListener("change", e => {
    state.settings.defaultSubjectId = e.target.value || null;
    saveState();
    renderTimer();
  });
  $("btnReset2").addEventListener("click", resetAllData);

  // One click handler for every button that is created dynamically
  document.addEventListener("click", e => {
    const t = e.target;
    const close = t.closest("[data-close]");
    if (close) { close.closest("dialog").close("cancel"); return; }
    const add = t.closest('[data-action="add-session"]');
    if (add) { openSessionDialog(null); return; }
    let b;
    if ((b = t.closest("[data-edit-session]"))) openSessionDialog(b.dataset.editSession);
    else if ((b = t.closest("[data-del-session]"))) deleteSession(b.dataset.delSession);
    else if ((b = t.closest("[data-edit-subject]"))) openSubjectDialog(b.dataset.editSubject);
    else if ((b = t.closest("[data-del-subject]"))) deleteSubject(b.dataset.delSubject);
  });

  // Go to top when the page changes
  window.addEventListener("hashchange", () => window.scrollTo(0, 0));

  // Timer display refresh + midnight rollover check
  setInterval(updateTimerDisplay, 250);
  setInterval(() => { if (todayStr() !== lastRenderedDay) renderAll(); }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { updateTimerDisplay(); if (todayStr() !== lastRenderedDay) renderAll(); }
  });

  // Another tab changed the data: reload it so we never overwrite newer data
  window.addEventListener("storage", e => {
    if (e.key !== STORAGE_KEY) return;
    state = loadState();
    applyTheme(state.settings.theme);
    renderAll();
  });
}

function init() {
  state = loadState();
  applyTheme(state.settings.theme);
  bindEvents();
  renderAll();
  if (!storageWorks) showToast("Warning: storage is unavailable. Data will not be saved.");
  else if (corruptNotice) showToast("Saved data was damaged. A copy was kept and the app was reset.");
}

// Runs after the whole file (including Part 3 code) is loaded
document.addEventListener("DOMContentLoaded", init);

/* =====================================================================
   Part 3: History, Calendar, Statistics, Backup (Export / Import)
   ===================================================================== */

let historyTab = "sessions";      // sessions | days | calendar
let statsPeriod = "today";        // today | week | month
let calYear = null;
let calMonth = null;              // 0-11
let calSelected = null;           // "YYYY-MM-DD"
let pendingImport = null;         // validated backup waiting for the user's choice

/* ---------- Date and format helpers ---------- */
function weekStart(dateStr) {     // Monday of that week (local date)
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;
  return addDays(dateStr, -dow);
}
function dayDiff(a, b) {          // number of days from a to b
  const pa = a.split("-").map(Number), pb = b.split("-").map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}
const inRange = (date, from, to) => date >= from && date <= to;
const sessionsBetween = (from, to) => state.sessions.filter(s => inRange(s.date, from, to));

function fmtShort(sec) {          // very short text for calendar cells and chart bars
  if (sec <= 0) return "";
  if (sec < 60) return "<1m";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h && m) return h + "h" + pad2(m);
  if (h) return h + "h";
  return m + "m";
}
function longDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB",
    { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function subjectNameById(id) {
  const s = subjectById(id);
  return s ? s.name + (s.archived ? " (archived)" : "") : "Unknown subject (archived)";
}
function subjectColorById(id) {
  const s = subjectById(id);
  return s && !s.archived ? s.color : "#94a3b8";
}

/* ---------- History: filters ---------- */
function getFilteredSessions() {
  const subj = $("fSubject").value;
  const range = $("fRange").value;
  const q = $("fSearch").value.trim().toLowerCase();
  const today = todayStr();
  let from = "0000-01-01", to = "9999-12-31";

  if (range === "today") { from = today; to = today; }
  else if (range === "week") { from = weekStart(today); to = addDays(from, 6); }
  else if (range === "month") { from = today.slice(0, 8) + "01"; to = today.slice(0, 8) + "31"; }
  else if (range === "custom") {
    if ($("fFrom").value) from = $("fFrom").value;
    if ($("fTo").value) to = $("fTo").value;
    if (from > to) { const tmp = from; from = to; to = tmp; }
  }

  const list = state.sessions.filter(s => {
    if (subj && s.subjectId !== subj) return false;
    if (!inRange(s.date, from, to)) return false;
    if (q) {
      const hay = (subjectLabel(s) + " " + s.note + " " + s.date + " " +
                   fmtDateNice(s.date) + " " + longDate(s.date)).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  list.sort(compareSessions);                        // newest first
  if ($("fSort").value === "oldest") list.reverse();
  return list;
}

/* ---------- History: render ---------- */
function renderHistory() {
  // Subject filter list (keep the current choice if it still exists)
  const sel = $("fSubject");
  const prev = sel.value;
  const subs = state.subjects.slice().sort((a, b) => a.name.localeCompare(b.name));
  sel.innerHTML = '<option value="">All subjects</option>' + subs.map(s =>
    `<option value="${esc(s.id)}">${esc(s.name)}${s.archived ? " (archived)" : ""}</option>`).join("");
  sel.value = subs.some(s => s.id === prev) ? prev : "";

  $("customRange").hidden = $("fRange").value !== "custom";
  document.querySelectorAll("#historyTabs button").forEach(b =>
    b.classList.toggle("active", b.dataset.tab === historyTab));
  $("historyFilters").hidden = historyTab === "calendar";
  $("tabSessions").hidden = historyTab !== "sessions";
  $("tabDays").hidden = historyTab !== "days";
  $("tabCalendar").hidden = historyTab !== "calendar";

  const list = getFilteredSessions();
  $("historyTotal").textContent = fmtDur(sumSeconds(list));

  // Tab 1: all sessions
  $("sessionList").innerHTML = list.length
    ? list.map(sessionItemHTML).join("")
    : '<div class="empty">No study sessions found.</div>';

  // Tab 2: grouped by date
  const groups = new Map();
  list.forEach(s => { if (!groups.has(s.date)) groups.set(s.date, []); groups.get(s.date).push(s); });
  let html = "";
  groups.forEach((items, date) => {
    html += `<div class="day-group">
      <div class="day-head">${esc(fmtDateNice(date))}<span>${esc(fmtDur(sumSeconds(items)))}</span></div>
      <div class="list">${items.map(sessionItemHTML).join("")}</div></div>`;
  });
  $("dayGroups").innerHTML = html || '<div class="empty">No study sessions found.</div>';

  // Tab 3: calendar
  renderCalendar();
}

/* ---------- Calendar ---------- */
function renderCalendar() {
  const today = todayStr();
  if (calYear === null) {
    calYear = Number(today.slice(0, 4));
    calMonth = Number(today.slice(5, 7)) - 1;
    calSelected = today;
  }
  const first = new Date(calYear, calMonth, 1);
  $("calTitle").textContent = first.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const offset = (first.getDay() + 6) % 7;                         // Monday first
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const totals = dayTotals();
  const target = state.settings.dailyTargetMinutes * 60;

  let html = "";
  for (let i = 0; i < offset; i++) html += '<div class="cal-cell blank"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = calYear + "-" + pad2(calMonth + 1) + "-" + pad2(d);
    const t = totals[ds] || 0;
    const cls = ["cal-cell"];
    if (t > 0) cls.push(t >= target ? "goal" : "studied");
    if (ds === today) cls.push("today");
    if (ds === calSelected) cls.push("selected");
    html += `<button type="button" class="${cls.join(" ")}" data-cal-date="${ds}">${d}${t ? "<small>" + esc(fmtShort(t)) + "</small>" : ""}</button>`;
  }
  $("calGrid").innerHTML = html;

  const dayList = sessionsOn(calSelected).sort(compareSessions);
  $("calDayTitle").textContent = fmtDateNice(calSelected) +
    (dayList.length ? " - " + fmtDur(sumSeconds(dayList)) : "");
  $("calDayList").innerHTML = dayList.length
    ? dayList.map(sessionItemHTML).join("")
    : '<div class="empty">No study sessions on this day.</div>';
}

/* ---------- Statistics ---------- */
function statsRange() {
  const today = todayStr();
  if (statsPeriod === "week") {
    const from = weekStart(today);
    return { from, to: addDays(from, 6), elapsed: dayDiff(from, today) + 1 };
  }
  if (statsPeriod === "month") {
    const from = today.slice(0, 8) + "01";
    return { from, to: today.slice(0, 8) + "31", elapsed: Number(today.slice(8, 10)) };
  }
  return { from: today, to: today, elapsed: 1 };
}

function barsHTML(items) {
  const max = Math.max(0, ...items.map(i => i.sec));
  return items.map(i => {
    const h = max > 0 ? Math.max((i.sec / max) * 78, i.sec > 0 ? 4 : 0) : 0;
    return `<div class="bar" title="${esc(i.title)}">
      <span class="bar-val">${esc(fmtShort(i.sec))}</span>
      <div class="bar-fill" style="height:${h}%"></div>
      <span class="bar-label">${esc(i.label)}</span></div>`;
  }).join("");
}

function renderStats() {
  document.querySelectorAll("#statsTabs button").forEach(b =>
    b.classList.toggle("active", b.dataset.period === statsPeriod));

  const r = statsRange();
  const list = sessionsBetween(r.from, r.to);
  const total = sumSeconds(list);
  const target = state.settings.dailyTargetMinutes * 60;

  // per-day and per-subject totals for the chosen period
  const dayMap = {}, subMap = {};
  list.forEach(s => {
    dayMap[s.date] = (dayMap[s.date] || 0) + s.seconds;
    subMap[s.subjectId] = (subMap[s.subjectId] || 0) + s.seconds;
  });
  const studiedDays = Object.keys(dayMap).filter(d => dayMap[d] >= 60).length;
  const goalDays = Object.keys(dayMap).filter(d => dayMap[d] >= target).length;
  const rows = Object.keys(subMap).map(id => ({ id, sec: subMap[id] })).sort((a, b) => b.sec - a.sec);
  const top = rows.length ? subjectNameById(rows[0].id) : "-";

  const card = (label, value, small) =>
    `<div class="card stat"><span class="muted">${esc(label)}</span><strong${small ? ' class="small"' : ""}>${esc(value)}</strong></div>`;
  let cards;
  if (statsPeriod === "today") {
    cards = [card("Total today", fmtDur(total)), card("Sessions", list.length),
      card("Daily target", total >= target ? "Achieved" : Math.round(total / target * 100) + "%"),
      card("Top subject", top, true)];
  } else if (statsPeriod === "week") {
    cards = [card("Total this week", fmtDur(total)), card("Daily average", fmtDur(total / r.elapsed)),
      card("Days studied", studiedDays + " of " + r.elapsed), card("Top subject", top, true),
      card("Weekly target", Math.round(total / (target * 7) * 100) + "%"),
      card("Days target met", goalDays + " of " + r.elapsed)];
  } else {
    cards = [card("Total this month", fmtDur(total)), card("Average per day", fmtDur(total / r.elapsed)),
      card("Sessions", list.length), card("Top subject", top, true),
      card("Days studied", studiedDays + " of " + r.elapsed),
      card("Consistency", Math.round(studiedDays / r.elapsed * 100) + "%")];
  }
  $("statCards").innerHTML = cards.join("");

  // Doughnut chart (conic-gradient, no library needed)
  const donut = $("chartDonut");
  if (total > 0) {
    let acc = 0;
    const stops = rows.map(x => {
      const a = acc / total * 100;
      acc += x.sec;
      return subjectColorById(x.id) + " " + a + "% " + (acc / total * 100) + "%";
    });
    donut.style.background = "conic-gradient(" + stops.join(",") + ")";
    $("chartLegend").innerHTML = rows.map(x =>
      `<li><span class="dot" style="background:${esc(subjectColorById(x.id))}"></span>${esc(subjectNameById(x.id))}<b>${esc(fmtDur(x.sec))}</b></li>`).join("");
  } else {
    donut.style.background = "";
    $("chartLegend").innerHTML = '<li class="muted">No study data for this period.</li>';
  }

  // Bar chart 1: last 7 days
  const today = todayStr();
  const totals = dayTotals();
  const daily = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    const [y, m, dd] = d.split("-").map(Number);
    daily.push({ sec: totals[d] || 0,
      label: new Date(y, m - 1, dd).toLocaleDateString("en-GB", { weekday: "short" }),
      title: fmtDateNice(d) + ": " + fmtDur(totals[d] || 0) });
  }
  $("chartDaily").innerHTML = barsHTML(daily);

  // Bar chart 2: last 8 weeks
  const weekly = [];
  for (let i = 7; i >= 0; i--) {
    const start = addDays(weekStart(today), -7 * i);
    const sec = sumSeconds(sessionsBetween(start, addDays(start, 6)));
    weekly.push({ sec, label: start.slice(8) + "/" + start.slice(5, 7),
      title: "Week of " + fmtDateNice(start) + ": " + fmtDur(sec) });
  }
  $("chartWeekly").innerHTML = barsHTML(weekly);

  // Bar chart 3: last 6 months
  const monthly = [];
  const y0 = Number(today.slice(0, 4)), m0 = Number(today.slice(5, 7)) - 1;
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(y0, m0 - i, 1);
    const key = dt.getFullYear() + "-" + pad2(dt.getMonth() + 1);
    const sec = sumSeconds(state.sessions.filter(s => s.date.startsWith(key)));
    monthly.push({ sec, label: dt.toLocaleDateString("en-GB", { month: "short" }),
      title: dt.toLocaleDateString("en-GB", { month: "long", year: "numeric" }) + ": " + fmtDur(sec) });
  }
  $("chartMonthly").innerHTML = barsHTML(monthly);

  // Streak card
  const st = computeStreaks();
  $("stStreak").textContent = st.current;
  $("stLongest").textContent = st.longest;
  $("stDays").textContent = st.total;
}

/* ---------- Backup: export ---------- */
function exportData() {
  const payload = {
    app: "study-time-tracker",
    version: DATA_VERSION,
    exportedAt: new Date().toISOString(),
    data: { settings: state.settings, subjects: state.subjects, sessions: state.sessions }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "study-tracker-backup-" + todayStr() + ".json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast("Backup file created");
}

/* ---------- Backup: import (validate first, change nothing until it passes) ---------- */
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

function validDate(str) {
  if (typeof str !== "string" || !DATE_RE.test(str)) return false;
  const [y, m, d] = str.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/* Returns { error } or { data, exportedAt }. Strict: one bad item rejects the whole file. */
function validateBackup(obj) {
  if (!isObj(obj)) return { error: "This file is not a valid backup." };
  if (!Number.isInteger(obj.version) || obj.version < 1) return { error: "Backup version number is missing." };
  if (obj.version > DATA_VERSION) return { error: "This backup was made by a newer version of the app." };
  const d = obj.data;
  if (!isObj(d)) return { error: "Backup data section is missing." };

  const st = d.settings;
  if (!isObj(st)) return { error: "Backup settings are missing." };
  if (!Number.isInteger(st.dailyTargetMinutes) || st.dailyTargetMinutes < 1 || st.dailyTargetMinutes > 1440)
    return { error: "Daily target in the backup is invalid." };
  if (st.theme !== "dark" && st.theme !== "light") return { error: "Theme in the backup is invalid." };
  if (st.timeFormat !== undefined && st.timeFormat !== "24" && st.timeFormat !== "12")
    return { error: "Time format in the backup is invalid." };
  if (st.defaultSubjectId !== undefined && st.defaultSubjectId !== null && typeof st.defaultSubjectId !== "string")
    return { error: "Default subject in the backup is invalid." };

  if (!Array.isArray(d.subjects) || !Array.isArray(d.sessions)) return { error: "Subjects or sessions list is missing." };
  if (d.subjects.length > 1000 || d.sessions.length > 50000) return { error: "The backup is too large." };

  const subjects = [], sessions = [];
  const subIds = new Set(), sesIds = new Set();

  for (let i = 0; i < d.subjects.length; i++) {
    const s = d.subjects[i];
    const n = "Subject #" + (i + 1);
    if (!isObj(s)) return { error: n + " is invalid." };
    if (typeof s.id !== "string" || !s.id || s.id.length > 100) return { error: n + " has an invalid id." };
    if (subIds.has(s.id)) return { error: n + " has a duplicate id." };
    if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 40) return { error: n + " has an invalid name." };
    if (typeof s.color !== "string" || !COLOR_RE.test(s.color)) return { error: n + " has an invalid color." };
    if (s.archived !== undefined && typeof s.archived !== "boolean") return { error: n + " has an invalid archived flag." };
    subIds.add(s.id);
    subjects.push({ id: s.id, name: s.name.trim(), color: s.color, archived: !!s.archived });
  }

  for (let i = 0; i < d.sessions.length; i++) {
    const s = d.sessions[i];
    const n = "Session #" + (i + 1);
    if (!isObj(s)) return { error: n + " is invalid." };
    if (typeof s.id !== "string" || !s.id || s.id.length > 100) return { error: n + " has an invalid id." };
    if (sesIds.has(s.id)) return { error: n + " has a duplicate id." };
    if (typeof s.subjectId !== "string") return { error: n + " has an invalid subject." };
    if (!Number.isFinite(s.seconds) || s.seconds <= 0 || s.seconds > 86400) return { error: n + " has an invalid duration." };
    if (!validDate(s.date)) return { error: n + " has an invalid date." };
    for (const k of ["start", "end"]) {
      if (s[k] !== undefined && s[k] !== "" && (typeof s[k] !== "string" || !TIME_RE.test(s[k])))
        return { error: n + " has an invalid " + k + " time." };
    }
    if (s.note !== undefined && (typeof s.note !== "string" || s.note.length > 200)) return { error: n + " has an invalid note." };
    sesIds.add(s.id);
    sessions.push({ id: s.id, subjectId: s.subjectId, seconds: Math.round(s.seconds), date: s.date,
      start: s.start || "", end: s.end || "", note: s.note || "",
      createdAt: Number.isFinite(s.createdAt) ? s.createdAt : Date.now() });
  }

  return {
    data: { settings: { dailyTargetMinutes: st.dailyTargetMinutes, theme: st.theme,
              timeFormat: st.timeFormat || "24", defaultSubjectId: st.defaultSubjectId || null, accent: ACCENT_IDS.includes(st.accent) ? st.accent : "lime" },
            subjects, sessions },
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : ""
  };
}

function showMessage(title, text) { return confirmBox(title, text, "OK"); }

function onImportFile(e) {
  const file = e.target.files[0];
  e.target.value = "";                         // lets you pick the same file again later
  if (!file) return;
  if (state.activeTimer) {
    showMessage("Timer is running", "Stop or discard the running timer before importing a backup.");
    return;
  }
  if (file.size > 5 * 1024 * 1024) { showMessage("File too large", "Backup files must be smaller than 5 MB."); return; }

  const reader = new FileReader();
  reader.onerror = () => showMessage("Import failed", "The file could not be read.");
  reader.onload = () => {
    let obj;
    try { obj = JSON.parse(String(reader.result)); }
    catch (err) { showMessage("Import failed", "This file is not valid JSON."); return; }
    const res = validateBackup(obj);
    if (res.error) { showMessage("Import failed", res.error + " Nothing was changed."); return; }
    pendingImport = res;
    const when = res.exportedAt ? new Date(res.exportedAt).toLocaleString("en-GB") : "unknown date";
    $("importSummary").textContent = "Backup from " + when + ": " + res.data.subjects.length +
      " subjects, " + res.data.sessions.length + " sessions. You currently have " +
      state.subjects.length + " subjects and " + state.sessions.length + " sessions.";
    openDialog($("importDialog"));
  };
  reader.readAsText(file);
}

function applyImport(mode) {
  if (!pendingImport) return;
  if (state.activeTimer) { showMessage("Timer is running", "Stop or discard the timer first."); return; }
  const incoming = pendingImport.data;
  const oldState = state;
  let next, message;

  if (mode === "replace") {
    next = normalizeState({ settings: incoming.settings, subjects: incoming.subjects,
                            sessions: incoming.sessions, activeTimer: null });
    message = "Data replaced: " + next.sessions.length + " sessions";
  } else {
    next = normalizeState(JSON.parse(JSON.stringify(state)));    // safe copy of current data
    const idMap = {};
    const byName = {};
    next.subjects.filter(s => !s.archived).forEach(s => { byName[s.name.toLowerCase()] = s.id; });
    const subIds = new Set(next.subjects.map(s => s.id));
    let addedSub = 0;

    incoming.subjects.forEach(s => {
      if (subIds.has(s.id)) return;                               // same id = already here
      const sameName = !s.archived && byName[s.name.toLowerCase()];
      if (sameName) { idMap[s.id] = sameName; return; }           // no duplicate names
      next.subjects.push(s);
      subIds.add(s.id);
      if (!s.archived) byName[s.name.toLowerCase()] = s.id;
      addedSub++;
    });

    const sesIds = new Set(next.sessions.map(s => s.id));
    let addedSes = 0;
    incoming.sessions.forEach(s => {
      if (sesIds.has(s.id)) return;                               // no duplicate sessions
      next.sessions.push(Object.assign({}, s, { subjectId: idMap[s.subjectId] || s.subjectId }));
      sesIds.add(s.id);
      addedSes++;
    });
    message = "Merged: " + addedSes + " new sessions, " + addedSub + " new subjects";
  }

  state = next;
  if (!saveState()) { state = oldState; return; }                 // save failed: keep old data
  pendingImport = null;
  $("importDialog").close("done");
  applyTheme(state.settings.theme);
  renderAll();
  showToast(message);
}

/* ---------- Part 3 events ---------- */
function bindPart3Events() {
  $("historyTabs").addEventListener("click", e => {
    const b = e.target.closest("button[data-tab]");
    if (!b) return;
    historyTab = b.dataset.tab;
    renderHistory();
  });
  $("fSearch").addEventListener("input", renderHistory);
  ["fSubject", "fRange", "fFrom", "fTo", "fSort"].forEach(id => $(id).addEventListener("change", renderHistory));

  $("calPrev").addEventListener("click", () => {
    calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
    renderCalendar();
  });
  $("calNext").addEventListener("click", () => {
    calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
    renderCalendar();
  });
  $("calGrid").addEventListener("click", e => {
    const b = e.target.closest("button[data-cal-date]");
    if (!b) return;
    calSelected = b.dataset.calDate;
    renderCalendar();
  });

  $("statsTabs").addEventListener("click", e => {
    const b = e.target.closest("button[data-period]");
    if (!b) return;
    statsPeriod = b.dataset.period;
    renderStats();
  });

  $("btnExport").addEventListener("click", exportData);
  $("btnImport").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", onImportFile);
  $("importMerge").addEventListener("click", () => applyImport("merge"));
  $("importReplace").addEventListener("click", () => applyImport("replace"));
  $("importDialog").addEventListener("close", () => { pendingImport = null; });
}

// Part 2 render loop will now also draw History and Stats
extraRenderers.push(renderHistory, renderStats);
document.addEventListener("DOMContentLoaded", bindPart3Events);

/* =====================================================================
   Part 4: Service worker registration (offline + updates)
   ===================================================================== */
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("service-worker.js").catch(err => console.warn("Service worker failed:", err));
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // Only tell the user when an OLD version was replaced (not on the very first install)
      if (hadController) showToast("App updated. Close and reopen it to use the new version.");
    });
  });
}

/* =====================================================================
   Part 5: UI effects (splash timing, ripple, haptic feedback)
   ===================================================================== */
(function () {
  const splash = document.getElementById("splash");

  // Page animations start when the splash begins to fade out
  setTimeout(() => document.body.classList.add("ready"), splash ? 2100 : 0);
  if (splash) setTimeout(() => splash.remove(), 3000);

  const RIPPLE_TARGETS = ".btn, .icon-btn, .chips button, .segmented button, .item-actions button, .cal-cell:not(.blank), .fab, .bottom-nav a, .link-btn";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  document.addEventListener("pointerdown", e => {
    const el = e.target.closest(RIPPLE_TARGETS);
    if (!el || el.disabled) return;

    // Ripple starts exactly where the finger touched
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2;
    const dot = document.createElement("span");
    dot.className = "ripple";
    dot.style.width = dot.style.height = size + "px";
    dot.style.left = (e.clientX - r.left - size / 2) + "px";
    dot.style.top = (e.clientY - r.top - size / 2) + "px";
    el.appendChild(dot);
    dot.addEventListener("animationend", () => dot.remove());

    // Small vibration (Android only; iPhone does not support it)
    if (!reduceMotion && navigator.vibrate) {
      try { navigator.vibrate(el.matches(".btn.primary, .fab") ? 14 : 8); } catch (err) {}
    }
  }, { passive: true });
})();

/* =====================================================================
   Part 6: Color themes (accent colors + black and white)
   ===================================================================== */
const ACCENTS = [
  { id: "lime",   name: "Lime",          a: "#b8f34a", b: "#8d65ff" },
  { id: "ocean",  name: "Ocean",         a: "#38bdf8", b: "#6366f1" },
  { id: "sunset", name: "Sunset",        a: "#fb923c", b: "#f43f5e" },
  { id: "rose",   name: "Rose",          a: "#f472b6", b: "#a855f7" },
  { id: "forest", name: "Forest",        a: "#4ade80", b: "#facc15" },
  { id: "mono",   name: "Black & White", a: "#ffffff", b: "#111111", hard: true }
];
const ACCENT_IDS = ACCENTS.map(a => a.id);

/* Sets <html data-accent="..."> . "lime" is the default, so it has no attribute. */
function applyAccent() {
  const id = state && ACCENT_IDS.includes(state.settings.accent) ? state.settings.accent : "lime";
  if (id === "lime") delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = id;
}

/* Draws the theme buttons in Settings */
function renderAccentPicker() {
  const box = $("accentPicker");
  if (!box) return;
  const current = state.settings.accent;
  box.innerHTML = ACCENTS.map(a => {
    const bg = a.hard
      ? "linear-gradient(135deg," + a.a + " 50%," + a.b + " 50%)"
      : "linear-gradient(135deg," + a.a + "," + a.b + ")";
    return `<button type="button" class="theme-opt${a.id === current ? " active" : ""}" data-accent="${esc(a.id)}" aria-pressed="${a.id === current}">
      <span class="theme-swatch" style="background:${bg}"></span>
      <span class="theme-name">${esc(a.name)}</span></button>`;
  }).join("");
}

extraRenderers.push(renderAccentPicker);

document.addEventListener("DOMContentLoaded", () => {
  const box = $("accentPicker");
  if (!box) return;
  box.addEventListener("click", e => {
    const b = e.target.closest("button[data-accent]");
    if (!b || !ACCENT_IDS.includes(b.dataset.accent)) return;
    state.settings.accent = b.dataset.accent;
    applyAccent();
    saveState();
    renderAccentPicker();
    showToast("Theme: " + ACCENTS.find(a => a.id === b.dataset.accent).name);
  });
});

