const { KEYS, emptyData, loadJson, loadData, loadSettings, saveData, saveSession, saveNotifications, makeId } = window.DaybookStore;
const { todayISO, localDate, dateLabel, dateTimeLabel } = window.DaybookDates;
const { escapeHtml, checkButton, iconActionButton, progressFill, emptyState, sectionHeader, pageHeading: heading } = window.DaybookComponents;
const { LIFE_AREAS, normalizeBalance } = window.DaybookBalance;
const { GOAL_UNITS, GOAL_LABELS, GOAL_COLORS, goalActivityKey, goalActivityDone, goalProgress, goalDaysRemaining } = window.DaybookGoals;
const { calendarRange, shiftCalendarDate, recurringOccurrences } = window.DaybookCalendar;
const { getState: getServerState, initialize: initializeServerState, save: saveServerState } = window.DaybookServerStore;
const HOME_SECTIONS = ["spending", "routines", "consistency", "calendar", "reminders", "goals"];
const HOME_SECTION_LABELS = { spending: "Money overview", routines: "Today’s routines", consistency: "Consistency chart", calendar: "Coming up", reminders: "To-dos", goals: "Goal progress" };
const CALENDAR_TYPES = { "one-time": "One-time", recurring: "Recurring", todo: "To-do" };
const CALENDAR_FILTERS = { ...CALENDAR_TYPES, goal: "Goal deadlines", routine: "Routine check-ins" };
const app = {
  data: loadData(),
  settings: loadSettings(),
  session: loadJson(KEYS.session, null),
  view: "home",
  expensePeriod: "month",
  routinePeriod: loadJson(KEYS.settings, {}).routinePeriod || "30",
  consistencyMode: "week",
  consistencyDate: todayISO(),
  calendarMode: "month",
  selectedDate: todayISO(),
  calendarFilters: { "one-time": true, recurring: true, todo: true, goal: true, routine: true },
  notificationShown: loadJson(KEYS.notifications, {}),
  dataRevision: 0,
  initialized: false,
  serverMode: false,
  serverRevision: 0,
  serverSaveTimer: null,
  serverRetryTimer: null,
  serverSavePromise: null,
  serverSavePending: false,
  serverRefreshPromise: null,
  lastServerError: "",
  settingsSnapshot: "",
  syncTimer: null,
  syncPromise: null,
  lastSyncError: "",
  toastTimer: null
};
const root = document.querySelector("#view-root");

function save(sync = true) {
  app.dataRevision++;
  if (app.settingsSnapshot && JSON.stringify(app.settings) !== app.settingsSnapshot) app.settings.updatedAt = new Date().toISOString();
  app.settingsSnapshot = JSON.stringify(app.settings);
  saveData(app.data, app.settings);
  setSyncStatus();
  if (app.serverMode) scheduleServerSave();
  if (sync && app.session?.access_token) scheduleSync();
}
function setSyncStatus(message) {
  const label = document.querySelector("#sync-status");
  if (!label) return;
  label.textContent = message || (app.serverMode ? "Saved on your NAS" : app.session ? `Signed in · ${app.session.user?.email || "Sync ready"}` : "Saved on this device");
}
function scheduleServerSave(delay = 450) {
  if (!app.serverMode) return;
  clearTimeout(app.serverRetryTimer);
  clearTimeout(app.serverSaveTimer);
  setSyncStatus("Changes waiting to save on your NAS");
  app.serverSaveTimer = setTimeout(() => {
    app.serverSaveTimer = null;
    persistServerState();
  }, delay);
}
async function persistServerState() {
  if (!app.serverMode) return;
  if (app.serverSavePromise) {
    app.serverSavePending = true;
    return app.serverSavePromise;
  }
  app.serverSavePromise = (async () => {
    do {
      app.serverSavePending = false;
      const state = await saveServerState(app.data, app.settings);
      app.serverRevision = state.revision;
      const mergedData = mergeData(app.data, state.data);
      const mergedSettings = mergeServerSettings(app.settings, state.settings);
      const dataChanged = !dataMatches(mergedData, app.data);
      const settingsChanged = stableStringify(mergedSettings) !== stableStringify(app.settings);
      const needsSave = !dataMatches(mergedData, state.data) || stableStringify(mergedSettings) !== stableStringify(state.settings);
      if (dataChanged || settingsChanged) {
        app.data = mergedData;
        app.settings = mergedSettings;
        applySyncedPreferences(app.data.preferences);
        app.dataRevision++;
        app.settingsSnapshot = JSON.stringify(app.settings);
        saveData(app.data, app.settings);
        render();
      }
      if (needsSave || app.serverSavePending) {
        app.serverSavePending = true;
        setSyncStatus("Changes waiting to save on your NAS");
      } else if (!app.serverSaveTimer) {
        app.lastServerError = "";
        setSyncStatus("Saved on your NAS");
      }
    } while (app.serverSavePending);
  })();
  try {
    await app.serverSavePromise;
  } catch (error) {
    setSyncStatus("NAS save failed · retrying");
    if (app.lastServerError !== error.message) toast(`Could not save to NAS: ${error.message}`);
    app.lastServerError = error.message;
    console.error("NAS database save failed:", error);
    app.serverRetryTimer = setTimeout(() => scheduleServerSave(0), 5000);
  } finally {
    app.serverSavePromise = null;
    if (app.serverSavePending) {
      app.serverSavePending = false;
      scheduleServerSave(0);
    }
  }
}
function mergeServerSettings(localSettings, serverSettings) {
  return (localSettings.updatedAt || "") > (serverSettings.updatedAt || "") ? localSettings : serverSettings;
}
async function refreshServerData() {
  if (!app.serverMode || app.serverRefreshPromise) return app.serverRefreshPromise;
  app.serverRefreshPromise = (async () => {
    const state = await getServerState();
    if (!state?.initialized) throw new Error("The NAS database is not initialized.");
    app.serverRevision = state.revision;
    const mergedData = mergeData(app.data, state.data);
    const mergedSettings = mergeServerSettings(app.settings, state.settings);
    const dataChanged = !dataMatches(mergedData, app.data);
    const settingsChanged = stableStringify(mergedSettings) !== stableStringify(app.settings);
    const needsSave = !dataMatches(mergedData, state.data) || stableStringify(mergedSettings) !== stableStringify(state.settings);
    if (dataChanged || settingsChanged) {
      app.data = mergedData;
      app.settings = mergedSettings;
      applySyncedPreferences(app.data.preferences);
      app.dataRevision++;
      app.settingsSnapshot = JSON.stringify(app.settings);
      saveData(app.data, app.settings);
      render();
    }
    app.lastServerError = "";
    if (needsSave) scheduleServerSave(0);
  })();
  try {
    await app.serverRefreshPromise;
  } finally {
    app.serverRefreshPromise = null;
  }
}
function scheduleSync() {
  clearTimeout(app.syncTimer);
  setSyncStatus("Changes waiting to sync");
  app.syncTimer = setTimeout(async () => {
    try { await syncData(); }
    catch (error) {
      setSyncStatus("Sync failed · open settings");
      toast(`Could not sync: ${error.message}`);
    }
  }, 900);
}
function visible(items) { return items.filter(item => !item.deletedAt); }
function money(value) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: app.settings.currency || "USD" }).format(Number(value) || 0);
}
function lifeBalance() {
  return normalizeBalance(app.data.balance);
}
function liveGoals() { return visible(app.data.goals || []); }
function toast(message) {
  const element = document.querySelector("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(app.toastTimer);
  app.toastTimer = setTimeout(() => element.classList.remove("show"), 2800);
}
function switchView(view) {
  if (view === "calendar") {
    app.calendarMode = "month";
    app.calendarFilters = { "one-time": true, recurring: true, todo: true, goal: true, routine: true };
  }
  app.view = view;
  updateNavigation();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function updateNavigation() {
  const activeView = app.view === "calendar" ? "calendar" : app.view;
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === activeView));
}
function homeLayout() {
  const savedOrder = Array.isArray(app.settings.homeOrder) ? app.settings.homeOrder : [];
  const order = [...new Set(savedOrder.filter(section => HOME_SECTIONS.includes(section)))];
  for (const section of HOME_SECTIONS) if (!order.includes(section)) order.push(section);
  const savedVisibility = app.settings.homeVisible || {};
  const visible = Object.fromEntries(HOME_SECTIONS.map(section => [section, savedVisibility[section] !== false]));
  return { order, visible };
}
function saveUserPreferences() {
  const layout = homeLayout();
  app.data.preferences = { homeOrder: layout.order, homeVisible: layout.visible, routinePeriod: app.routinePeriod, updatedAt: new Date().toISOString() };
  save();
}
function applySyncedPreferences(preferences) {
  if (!preferences) return;
  if (Array.isArray(preferences.homeOrder)) app.settings.homeOrder = preferences.homeOrder.filter(section => HOME_SECTIONS.includes(section));
  if (preferences.homeVisible && typeof preferences.homeVisible === "object" && !Array.isArray(preferences.homeVisible)) app.settings.homeVisible = preferences.homeVisible;
  if (["7", "30", "90"].includes(String(preferences.routinePeriod))) {
    app.routinePeriod = String(preferences.routinePeriod);
    app.settings.routinePeriod = app.routinePeriod;
  }
  if (preferences.updatedAt) app.settings.updatedAt = preferences.updatedAt;
}
function openHomeLayoutModal() {
  const { order, visible } = homeLayout();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<section class="modal home-layout-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">Customize your home</h2><p class="subheading">Choose what appears and move your priorities to the top.</p></div><button class="modal-close" aria-label="Close">×</button></div><form id="home-layout-form"><div class="home-layout-list">${order.map((section, index) => `<div class="home-layout-row" data-section="${section}"><label><input name="visible" type="checkbox" value="${section}" ${visible[section] ? "checked" : ""}><span>${HOME_SECTION_LABELS[section]}</span></label><div class="home-layout-move"><button type="button" class="button-secondary" data-home-move="up" aria-label="Move ${HOME_SECTION_LABELS[section]} up" ${index === 0 ? "disabled" : ""}>↑</button><button type="button" class="button-secondary" data-home-move="down" aria-label="Move ${HOME_SECTION_LABELS[section]} down" ${index === order.length - 1 ? "disabled" : ""}>↓</button></div></div>`).join("")}</div><div class="form-actions"><button type="button" class="button-secondary modal-cancel">Cancel</button><button type="submit" class="button-primary">Save layout</button></div></form></section>`;
  document.body.append(backdrop);
  const close = () => backdrop.remove();
  const updateMoveButtons = () => {
    const rows = [...backdrop.querySelectorAll(".home-layout-row")];
    rows.forEach((row, index) => {
      row.querySelector('[data-home-move="up"]').disabled = index === 0;
      row.querySelector('[data-home-move="down"]').disabled = index === rows.length - 1;
    });
  };
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop || event.target.closest(".modal-close, .modal-cancel")) return close();
    const button = event.target.closest("[data-home-move]");
    if (!button) return;
    const row = button.closest(".home-layout-row");
    const rows = [...backdrop.querySelectorAll(".home-layout-row")];
    const index = rows.indexOf(row);
    if (button.dataset.homeMove === "up" && index > 0) row.parentNode.insertBefore(row, rows[index - 1]);
    if (button.dataset.homeMove === "down" && index < rows.length - 1) row.parentNode.insertBefore(rows[index + 1], row);
    updateMoveButtons();
  });
  backdrop.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    app.settings.homeOrder = [...backdrop.querySelectorAll(".home-layout-row")].map(row => row.dataset.section);
    const selected = new Set(new FormData(event.currentTarget).getAll("visible"));
    app.settings.homeVisible = Object.fromEntries(HOME_SECTIONS.map(section => [section, selected.has(section)]));
    saveUserPreferences();
    close();
    render();
    toast("Home layout saved.");
  });
}
function liveRoutines() { return visible(app.data.routines); }
function liveEvents() { return visible(app.data.events); }
function liveRecurringEvents() { return visible(app.data.recurringEvents || []); }
function liveReminders() { return visible(app.data.reminders); }
function liveExpenses() { return visible(app.data.expenses); }
function liveIncomes() { return visible(app.data.incomes || []); }
function liveRecurringExpenses() { return visible(app.data.recurringExpenses || []); }
let routineLogIndexCache = null;
function routineLogIndex() {
  if (routineLogIndexCache?.revision === app.dataRevision) return routineLogIndexCache;
  const completedByRoutine = new Map();
  const completedByMonth = new Map();
  const completedOccurrencesByRoutine = new Map();
  for (const log of app.data.routineLogs) {
    if (!log.completed || log.deletedAt || typeof log.occurrence !== "string") continue;
    let occurrences = completedByRoutine.get(log.routineId);
    if (!occurrences) completedByRoutine.set(log.routineId, occurrences = new Set());
    occurrences.add(log.occurrence);
    let datedOccurrences = completedOccurrencesByRoutine.get(log.routineId);
    if (!datedOccurrences) completedOccurrencesByRoutine.set(log.routineId, datedOccurrences = []);
    datedOccurrences.push(log.occurrence);
    if (/^\d{4}-\d{2}-/.test(log.occurrence)) {
      let months = completedByMonth.get(log.routineId);
      if (!months) completedByMonth.set(log.routineId, months = new Map());
      const month = log.occurrence.slice(0, 7);
      months.set(month, (months.get(month) || 0) + 1);
    }
  }
  for (const occurrences of completedOccurrencesByRoutine.values()) occurrences.sort();
  routineLogIndexCache = { revision: app.dataRevision, completedByRoutine, completedByMonth, completedOccurrencesByRoutine };
  return routineLogIndexCache;
}
function countOccurrencesInRange(occurrences, first, last) {
  if (!occurrences) return 0;
  let low = 0;
  let high = occurrences.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (occurrences[middle] < first) low = middle + 1;
    else high = middle;
  }
  const start = low;
  high = occurrences.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (occurrences[middle] <= last) low = middle + 1;
    else high = middle;
  }
  return low - start;
}
function calendarItemsBetween(start, end, filters = app.calendarFilters) {
  const items = [];
  if (filters["one-time"]) {
    items.push(...liveEvents().filter(event => event.date >= start && event.date < end)
      .map(event => ({ ...event, calendarType: "one-time", occurrenceDate: event.date })));
  }
  if (filters.recurring) {
    items.push(...recurringOccurrences(liveRecurringEvents(), start, end)
      .map(event => ({ ...event, calendarType: "recurring" })));
  }
  if (filters.todo) {
    items.push(...liveReminders().filter(item => !item.completed && item.dueDate && item.dueDate >= start && item.dueDate < end)
      .map(item => ({ ...item, date: item.dueDate, time: item.dueTime, calendarType: "todo", occurrenceDate: item.dueDate })));
  }
  return items.sort((a, b) => `${a.date}${a.time || ""}`.localeCompare(`${b.date}${b.time || ""}`));
}
function routineFrequency(routine) {
  if (Array.isArray(routine.weekDays)) return "weekly";
  if (Number.isInteger(routine.monthlyTarget)) return "monthly";
  if (routine.cadence === "weekly") return "legacy-weekly";
  if (routine.cadence === "monthly") return "legacy-monthly";
  return "daily";
}
function occurrenceKey(date, routine) {
  const frequency = routineFrequency(routine);
  if (frequency === "weekly" || (frequency === "monthly" && Number.isInteger(routine.monthlyTarget))) return date;
  const day = new Date(`${date}T12:00:00`);
  if (frequency === "legacy-monthly") return date.slice(0, 7);
  if (frequency === "legacy-weekly") {
    const monday = new Date(day);
    monday.setDate(day.getDate() - ((day.getDay() + 6) % 7));
    return `week:${localDate(monday)}`;
  }
  return date;
}
function isRoutineDone(routine, date = todayISO()) {
  const key = occurrenceKey(date, routine);
  return routineLogIndex().completedByRoutine.get(routine.id)?.has(key) || false;
}
function routineDueToday(routine, date = todayISO()) {
  if (isRoutineDone(routine, date)) return true;
  const frequency = routineFrequency(routine);
  if (frequency === "weekly") return routine.weekDays.includes(new Date(`${date}T12:00:00`).getDay());
  if (frequency === "monthly") return routineMonthCount(routine, date) < routine.monthlyTarget;
  if (frequency === "daily") return true;
  return !isRoutineDone(routine, date);
}
function routineScheduledOn(routine, date) {
  const frequency = routineFrequency(routine);
  if (frequency === "weekly") return routine.weekDays.includes(new Date(`${date}T12:00:00`).getDay());
  return frequency === "daily";
}
function routineMonthCount(routine, date = todayISO()) {
  const month = date.slice(0, 7);
  if (routineFrequency(routine) === "legacy-monthly") return isRoutineDone(routine, date) ? 1 : 0;
  return routineLogIndex().completedByMonth.get(routine.id)?.get(month) || 0;
}
function routineDates(days) {
  return Array.from({ length: days }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (days - index - 1));
    return localDate(date);
  });
}
function routineRangeStats(routine, dates) {
  const frequency = routineFrequency(routine);
  if (frequency === "daily" || frequency === "weekly") {
    const scheduled = dates.filter(date => routineScheduledOn(routine, date));
    return { done: scheduled.filter(date => isRoutineDone(routine, date)).length, target: scheduled.length };
  }
  if (frequency === "legacy-weekly" || frequency === "legacy-monthly") {
    const periods = new Map();
    for (const date of dates) {
      const key = occurrenceKey(date, routine);
      if (!periods.has(key)) periods.set(key, date);
    }
    const datesToCheck = [...periods.values()];
    return { done: datesToCheck.filter(date => isRoutineDone(routine, date)).length, target: datesToCheck.length };
  }
  const months = new Map();
  for (const date of dates) {
    const month = date.slice(0, 7);
    months.set(month, (months.get(month) || 0) + 1);
  }
  let target = 0;
  for (const [month, daysInRange] of months) {
    const [year, monthNumber] = month.split("-").map(Number);
    target += daysInRange / new Date(year, monthNumber, 0).getDate() * routine.monthlyTarget;
  }
  const first = dates[0];
  const last = dates[dates.length - 1];
  const done = countOccurrencesInRange(routineLogIndex().completedOccurrencesByRoutine.get(routine.id), first, last);
  return { done, target };
}
function consistencyDays() {
  return Number(app.routinePeriod) || 30;
}
function formattedCount(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
function routineStats(routine) {
  const days = consistencyDays();
  const stats = routineRangeStats(routine, routineDates(days));
  return { ...stats, label: `${formattedCount(stats.done)} of ${formattedCount(stats.target)} checks · last ${days} days` };
}
function consistencyBuckets(days) {
  const dates = routineDates(days);
  if (days === 7) return dates.map(date => ({ key: date, label: new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" }), dates: [date] }));
  const buckets = new Map();
  for (const date of dates) {
    const monday = new Date(`${date}T12:00:00`);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const key = localDate(monday);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(date);
  }
  return [...buckets.entries()].map(([key, bucketDates]) => ({ key, label: dateLabel(key), dates: bucketDates }));
}
function routineScheduleLabel(routine) {
  const frequency = routineFrequency(routine);
  if (frequency === "weekly") return routine.weekDays.map(day => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(" · ");
  if (frequency === "monthly") return `${routine.monthlyTarget} days / month`;
  if (frequency === "legacy-weekly") return "Once a week";
  if (frequency === "legacy-monthly") return "Once a month";
  return "Every day";
}
function migrateLegacyRoutineLogs(routine, frequency, weekDays, updatedAt) {
  if (!routine?.cadence) return;
  for (const log of app.data.routineLogs) {
    if (log.routineId !== routine.id) continue;
    if (routine.cadence === "weekly" && log.occurrence?.startsWith("week:")) {
      const monday = new Date(`${log.occurrence.slice(5)}T12:00:00`);
      if (frequency === "weekly" && weekDays.length) {
        const firstWeekdayOffset = Math.min(...weekDays.map(day => (day + 6) % 7));
        monday.setDate(monday.getDate() + firstWeekdayOffset);
      }
      log.occurrence = localDate(monday);
      log.updatedAt = updatedAt;
    } else if (routine.cadence === "monthly" && /^\d{4}-\d{2}$/.test(log.occurrence || "")) {
      const firstDay = new Date(`${log.occurrence}-01T12:00:00`);
      if (frequency === "weekly" && weekDays.length) {
        while (!weekDays.includes(firstDay.getDay()) && firstDay.getDate() < new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate()) {
          firstDay.setDate(firstDay.getDate() + 1);
        }
      }
      log.occurrence = localDate(firstDay);
      log.updatedAt = updatedAt;
    }
  }
}
function upsertRoutine({ id, name, frequency, weekDays = [], monthlyTarget }) {
  const cleanName = name.trim();
  if (!cleanName || (frequency === "weekly" && !weekDays.length) || (frequency === "monthly" && (!Number.isInteger(monthlyTarget) || monthlyTarget < 1 || monthlyTarget > 31))) return null;
  const existing = id && app.data.routines.find(routine => routine.id === id);
  const updatedAt = new Date().toISOString();
  const routine = existing || { id: makeId() };
  migrateLegacyRoutineLogs(existing, frequency, weekDays, updatedAt);
  Object.assign(routine, { name: cleanName, frequency, updatedAt, deletedAt: null });
  delete routine.cadence;
  if (frequency === "weekly") {
    routine.weekDays = [...weekDays];
    delete routine.monthlyTarget;
  } else {
    routine.monthlyTarget = monthlyTarget;
    delete routine.weekDays;
  }
  if (!existing) app.data.routines.push(routine);
  return { routine, updated: Boolean(existing) };
}
function toggleRoutine(id, date = todayISO()) {
  const routine = app.data.routines.find(item => item.id === id);
  if (!routine) return;
  const key = occurrenceKey(date, routine);
  const existing = app.data.routineLogs.find(log => log.routineId === id && log.occurrence === key);
  const completed = !isRoutineDone(routine, date);
  if (existing) Object.assign(existing, { completed, updatedAt: new Date().toISOString(), deletedAt: null });
  else app.data.routineLogs.push({ id: makeId(), routineId: id, occurrence: key, completed, updatedAt: new Date().toISOString() });
  save();
  render();
}
function periodRange(period, date = new Date()) {
  if (period === "week") {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return [start, end];
  }
  if (period === "year") return [new Date(date.getFullYear(), 0, 1, 12), new Date(date.getFullYear() + 1, 0, 1, 12)];
  return [new Date(date.getFullYear(), date.getMonth(), 1, 12), new Date(date.getFullYear(), date.getMonth() + 1, 1, 12)];
}
function periodExpenses(period) {
  const [start, end] = periodRange(period);
  return liveExpenses().filter(item => item.date >= localDate(start) && item.date < localDate(end));
}
function expenseSum(items) { return items.reduce((total, item) => total + Number(item.amount || 0), 0); }
function categoryTotals(items, period) {
  const categories = new Map();
  for (const item of items) {
    const category = item.category || "Other";
    categories.set(category, (categories.get(category) || 0) + Number(item.amount || 0));
  }
  for (const expense of liveRecurringExpenses()) {
    const schedule = { ...expense, nextPayDate: expense.nextDueDate };
    const occurrences = period === "year" ? annualOccurrences(expense.frequency) : countOccurrences(schedule, period);
    const category = expense.category || "Other";
    categories.set(category, (categories.get(category) || 0) + Number(expense.amount || 0) * occurrences);
  }
  return [...categories.entries()].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
}
function categoryChart(items, period) {
  const categories = categoryTotals(items, period);
  const total = categories.reduce((sum, [, amount]) => sum + amount, 0);
  if (!total) return "";
  const colors = ["#ff4f9a", "#ffc04d", "#a66bff", "#4de0df", "#ff8c55", "#79d59b", "#789cff", "#d681e8"];
  let position = 0;
  const stops = categories.map(([, amount], index) => {
    const end = position + amount / total * 100;
    const segment = `${colors[index % colors.length]} ${position}% ${end}%`;
    position = end;
    return segment;
  }).join(", ");
  return `<div class="category-chart-layout"><div class="category-donut" role="img" aria-label="Category breakdown totaling ${escapeHtml(money(total))}" style="--category-chart:conic-gradient(${stops})"><div><small>Planned + logged</small><strong>${money(total)}</strong></div></div><div class="category-chart-legend">${categories.map(([category, amount], index) => `<div><i style="--category-color:${colors[index % colors.length]}"></i><span>${escapeHtml(category)}</span><strong>${money(amount)}</strong></div>`).join("")}</div></div>`;
}
function expenseTrend(items, period) {
  const [start, end] = periodRange(period);
  const buckets = [];
  if (period === "week") {
    for (let day = new Date(start); day < end; day.setDate(day.getDate() + 1)) {
      const next = new Date(day);
      next.setDate(next.getDate() + 1);
      buckets.push({ start: localDate(day), end: localDate(next), label: day.toLocaleDateString(undefined, { weekday: "short" }) });
    }
  } else if (period === "month") {
    const lastDay = end.getDate() === 1 ? new Date(end.getFullYear(), end.getMonth(), 0).getDate() : end.getDate();
    for (let day = 1; day <= lastDay; day += 7) {
      const nextDay = Math.min(day + 7, lastDay + 1);
      const bucketStart = new Date(start.getFullYear(), start.getMonth(), day, 12);
      const bucketEnd = new Date(start.getFullYear(), start.getMonth(), nextDay, 12);
      buckets.push({ start: localDate(bucketStart), end: localDate(bucketEnd), label: `${day}–${nextDay - 1}` });
    }
  } else {
    for (let month = 0; month < 12; month++) {
      const bucketStart = new Date(start.getFullYear(), month, 1, 12);
      const bucketEnd = new Date(start.getFullYear(), month + 1, 1, 12);
      buckets.push({ start: localDate(bucketStart), end: localDate(bucketEnd), label: bucketStart.toLocaleDateString(undefined, { month: "short" }) });
    }
  }
  return buckets.map(bucket => ({
    ...bucket,
    amount: expenseSum(items.filter(item => item.date >= bucket.start && item.date < bucket.end))
  }));
}
function expenseTrendChart(items, period) {
  const buckets = expenseTrend(items, period);
  const max = Math.max(...buckets.map(bucket => bucket.amount), 0);
  return `<div class="expense-trend-chart" role="group" aria-label="Logged spending by ${period === "week" ? "day" : period === "month" ? "week" : "month"}"><div class="trend-bars" style="grid-template-columns:repeat(${buckets.length},minmax(0,1fr))">${buckets.map((bucket, index) => {
    const height = max ? Math.round(bucket.amount / max * 100) : 0;
    return `<div class="trend-column" role="img" aria-label="${escapeHtml(`${bucket.label}: ${money(bucket.amount)}`)}" title="${escapeHtml(`${bucket.label}: ${money(bucket.amount)}`)}"><div class="trend-track"><span style="--bar-height:${height}%;--bar-delay:${index * 35}ms"></span></div><small>${escapeHtml(bucket.label)}</small></div>`;
  }).join("")}</div></div>`;
}
function countOccurrences(schedule, period) {
  if (!schedule.nextPayDate || !Number.isFinite(Number(schedule.amount)) || Number(schedule.amount) <= 0) return 0;
  const [start, end] = periodRange(period);
  const first = new Date(`${schedule.nextPayDate}T12:00:00`);
  if (Number.isNaN(first.getTime())) return 0;
  const inRange = date => date >= start && date < end;
  if (schedule.frequency === "weekly" || schedule.frequency === "biweekly") {
    const interval = schedule.frequency === "weekly" ? 7 : 14;
    const dayNumber = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
    const elapsed = Math.max(0, Math.ceil((dayNumber(start) - dayNumber(first)) / interval));
    const payDate = new Date(first);
    payDate.setDate(payDate.getDate() + elapsed * interval);
    let count = 0;
    while (payDate < end) {
      if (inRange(payDate)) count++;
      payDate.setDate(payDate.getDate() + interval);
    }
    return count;
  }
  const anchorDay = first.getDate();
  let count = 0;
  if (schedule.frequency === "monthly") {
    for (let year = first.getFullYear(), month = first.getMonth(); new Date(year, month, 1, 12) < end; month++) {
      const currentYear = year + Math.floor(month / 12);
      const currentMonth = month % 12;
      const lastDay = new Date(currentYear, currentMonth + 1, 0).getDate();
      const paydayDay = schedule.monthlyTiming === "start" ? 1 : schedule.monthlyTiming === "end" ? lastDay : Math.min(anchorDay, lastDay);
      const payday = new Date(currentYear, currentMonth, paydayDay, 12);
      if (payday >= first && inRange(payday)) count++;
    }
  } else if (schedule.frequency === "yearly") {
    for (let year = first.getFullYear(); year <= end.getFullYear(); year++) {
      const lastDay = new Date(year, first.getMonth() + 1, 0).getDate();
      const payday = new Date(year, first.getMonth(), Math.min(anchorDay, lastDay), 12);
      if (payday >= first && inRange(payday)) count++;
    }
  }
  return count;
}
function nextPayday(income) {
  if (!income.nextPayDate) return null;
  const first = new Date(`${income.nextPayDate}T12:00:00`);
  if (Number.isNaN(first.getTime())) return null;
  const reference = new Date(`${todayISO()}T12:00:00`);
  if (income.frequency === "weekly" || income.frequency === "biweekly") {
    const interval = income.frequency === "weekly" ? 7 : 14;
    const dayNumber = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
    const elapsed = Math.max(0, Math.ceil((dayNumber(reference) - dayNumber(first)) / interval));
    const payday = new Date(first);
    payday.setDate(payday.getDate() + elapsed * interval);
    return payday;
  }
  if (income.frequency === "monthly") {
    const start = first > reference ? first : reference;
    const anchorDay = first.getDate();
    for (let offset = 0; offset < 240; offset++) {
      const month = new Date(start.getFullYear(), start.getMonth() + offset, 1, 12);
      const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      const day = income.monthlyTiming === "start" ? 1 : income.monthlyTiming === "end" ? lastDay : Math.min(anchorDay, lastDay);
      const payday = new Date(month.getFullYear(), month.getMonth(), day, 12);
      if (payday >= first && payday >= reference) return payday;
    }
  }
  if (income.frequency === "yearly") {
    for (let year = Math.max(first.getFullYear(), reference.getFullYear()); year < reference.getFullYear() + 10; year++) {
      const lastDay = new Date(year, first.getMonth() + 1, 0).getDate();
      const payday = new Date(year, first.getMonth(), Math.min(first.getDate(), lastDay), 12);
      if (payday >= first && payday >= reference) return payday;
    }
  }
  return null;
}
function incomeTotal(period) {
  return liveIncomes().reduce((total, income) => total + Number(income.amount) * (period === "year" ? annualOccurrences(income.frequency) : countOccurrences(income, period)), 0);
}
function annualOccurrences(frequency) {
  return ({ weekly: 52, biweekly: 26, monthly: 12, yearly: 1 })[frequency] || 0;
}
function recurringExpenseTotal(period) {
  return liveRecurringExpenses().reduce((total, expense) => {
    const schedule = { ...expense, nextPayDate: expense.nextDueDate };
    const occurrences = period === "year" ? annualOccurrences(expense.frequency) : countOccurrences(schedule, period);
    return total + Number(expense.amount) * occurrences;
  }, 0);
}
function expensePeriodTotal(period) {
  return expenseSum(periodExpenses(period)) + recurringExpenseTotal(period);
}
function incomeFrequencyLabel(frequency) {
  return ({ weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly", yearly: "Yearly" })[frequency] || frequency;
}
function monthlyTimingLabel(timing) {
  return ({ start: "start of month", end: "end of month" })[timing] || "same date monthly";
}
function incomeRow(income) {
  const next = nextPayday(income) || new Date(`${income.nextPayDate}T12:00:00`);
  const nextDate = Number.isNaN(next.getTime()) ? income.nextPayDate : localDate(next);
  const timing = income.frequency === "monthly" ? ` · ${monthlyTimingLabel(income.monthlyTiming)}` : "";
  return `<div class="list-row"><div class="summary-icon">$</div><div class="row-main"><div class="row-title">${escapeHtml(income.title)}</div><div class="row-detail">${incomeFrequencyLabel(income.frequency)}${timing} · ${money(income.amount)} per payday · next ${dateLabel(nextDate, { month: "short", day: "numeric", year: "numeric" })}</div></div>${iconActionButton({ action: "delete-income", id: income.id, label: "Delete salary" })}</div>`;
}
function recurringExpenseRow(expense) {
  const next = nextPayday({ ...expense, nextPayDate: expense.nextDueDate });
  const nextDate = next ? localDate(next) : expense.nextDueDate;
  const timing = expense.frequency === "monthly" ? ` · ${monthlyTimingLabel(expense.monthlyTiming)}` : "";
  return `<div class="list-row"><div class="summary-icon">${escapeHtml((expense.category || "O").slice(0, 1).toUpperCase())}</div><div class="row-main"><div class="row-title">${escapeHtml(expense.title)}</div><div class="row-detail">${incomeFrequencyLabel(expense.frequency)}${timing} · ${money(expense.amount)} per charge · ${escapeHtml(expense.category)} · next ${dateLabel(nextDate, { month: "short", day: "numeric", year: "numeric" })}</div></div>${iconActionButton({ action: "delete-recurring-expense", id: expense.id, label: "Delete recurring expense" })}</div>`;
}
function taskRow(routine) {
  const done = isRoutineDone(routine);
  return `<div class="task-row">${checkButton({ action: "check-routine", id: routine.id, checked: done, label: done ? "Mark incomplete" : "Mark complete" })}<span class="task-name ${done ? "done" : ""}">${escapeHtml(routine.name)}</span><span class="task-cadence">${escapeHtml(routineScheduleLabel(routine))}</span></div>`;
}
function eventRow(event, withDate = true) {
  const typeLabel = CALENDAR_TYPES[event.calendarType] ? `${CALENDAR_TYPES[event.calendarType]} · ` : "";
  return `<div class="list-row">${withDate ? `<div class="event-date"><b>${new Date(`${event.date}T12:00:00`).getDate()}</b><small>${escapeHtml(new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" }))}</small></div>` : ""}<div class="row-main"><div class="row-title">${escapeHtml(event.title)}</div><div class="row-detail">${typeLabel}${dateTimeLabel(event.date, event.time)}${event.location ? ` · ${escapeHtml(event.location)}` : ""}</div></div></div>`;
}
function reminderRow(item, compact = false, finished = false) {
  const deleteButton = compact ? "" : finished
    ? `<button class="text-button" data-delete-reminder="${escapeHtml(item.id)}">Delete permanently</button>`
    : iconActionButton({ action: "delete-reminder", id: item.id, label: "Delete to-do" });
  return `<div class="list-row ${item.completed ? "completed-row" : ""}">${checkButton({ action: "toggle-reminder", id: item.id, checked: item.completed, label: `${item.completed ? "Reopen" : "Complete"} to-do` })}<div class="row-main"><div class="row-title">${escapeHtml(item.title)}</div><div class="row-detail">${item.dueDate ? dateTimeLabel(item.dueDate, item.dueTime) : "No due date"}${item.notes ? ` · ${escapeHtml(item.notes)}` : ""}</div></div>${deleteButton}</div>`;
}
function routinePeriodControl() {
  return `<select class="period-select" aria-label="Consistency time range" data-routine-period>${[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]].map(([value, label]) => `<option value="${value}" ${String(app.routinePeriod) === value ? "selected" : ""}>${label}</option>`).join("")}</select>`;
}
function consistencyChart() {
  const days = consistencyDays();
  const buckets = consistencyBuckets(days);
  const routines = liveRoutines();
  const bars = buckets.map((bucket, index) => {
    const totals = routines.reduce((sum, routine) => {
      const stats = routineRangeStats(routine, bucket.dates);
      return { done: sum.done + stats.done, target: sum.target + stats.target };
    }, { done: 0, target: 0 });
    const percent = totals.target ? Math.min(100, Math.round((totals.done / totals.target) * 100)) : 0;
    const label = days === 7
      ? bucket.label
      : days === 90
        ? index % 2 === 0 ? dateLabel(bucket.key, { month: "numeric", day: "numeric" }) : ""
        : bucket.label;
    return `<div class="chart-col"><div class="chart-track"><div class="chart-fill" style="height:${percent}%"></div></div><span class="chart-label">${label}</span></div>`;
  }).join("");
  const note = routines.length ? `Routine consistency over the last ${days} days. Each task is measured against its own schedule.` : "Add routines to start building your consistency chart.";
  return `<div class="chart-bars ${days === 90 ? "dense" : ""}" style="grid-template-columns:repeat(${buckets.length},minmax(0,1fr))">${bars}</div><p class="chart-note">${note}</p>`;
}
function dayIntro(todayRoutines) {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const complete = todayRoutines.filter(item => isRoutineDone(item)).length;
  const percent = todayRoutines.length ? Math.round(complete / todayRoutines.length * 100) : 0;
  const focus = liveGoals().sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"))[0];
  const dueReminders = liveReminders().filter(item => !item.completed && (!item.dueDate || item.dueDate <= todayISO())).slice(0, 2);
  const focusLabel = focus ? `${escapeHtml(focus.title)} · ${goalProgress(focus)}% there` : "Choose one thing that matters today";
  const tasks = [
    ...dueReminders.map(item => `<div class="priority-row"><span class="priority-dot"></span><span>${escapeHtml(item.title)}</span></div>`),
    ...todayRoutines.slice(0, Math.max(0, 3 - dueReminders.length)).map(item => `<div class="priority-row"><span class="priority-dot routine-dot"></span><span>${escapeHtml(item.name)}</span></div>`)
  ];
  return `<section class="day-intro">
    <div class="day-greeting"><div><p class="eyebrow">YOUR DAY, AT A GLANCE</p><h1>${greeting}, you.</h1></div><p>Make a little room for what matters.</p></div>
    <div class="day-date-card"><div class="date-label">${now.toLocaleDateString(undefined, { weekday: "long" })}</div><strong>${now.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong><small>${now.getFullYear()} · ${todayRoutines.length} ${todayRoutines.length === 1 ? "thing" : "things"} on today’s plan</small></div>
    <div class="day-progress-card"><div class="day-orbit" style="--progress:${percent}%"><span>${percent}<small>%</small></span></div><div><span class="summary-label">Today, so far</span><strong>${complete} of ${todayRoutines.length} routines</strong><small>Every small step counts.</small></div></div>
    <div class="day-focus-card">
      <div class="section-header"><div><span class="summary-label">One big thing</span><h2>${focusLabel}</h2></div><button class="text-button" data-go="goals">Goals →</button></div>
      ${tasks.length ? tasks.join("") : `<div class="priority-row"><span class="priority-dot"></span><span>Leave a little space to breathe</span></div>`}
      <form class="quick-capture-form" data-quick-reminder><label for="quick-capture-title">Quick capture <span>Undated to-do</span></label><div><input id="quick-capture-title" name="title" maxlength="120" placeholder="Jot something down…" autocomplete="off" required><button class="button-primary" type="submit">Add</button></div></form>
    <div class="day-shortcuts"><button class="button-secondary" data-modal="expense">＋ Log expense</button><button class="button-secondary" data-modal="event">＋ Plan something</button></div></div>
  </section>`;
}
function renderHome() {
  const today = new Date();
  const routines = liveRoutines();
  const todayRoutines = routines.filter(item => routineDueToday(item));
  const dueReminders = liveReminders().filter(item => !item.completed && (!item.dueDate || item.dueDate <= todayISO())).length;
  const upcoming = calendarItemsBetween(todayISO(), shiftCalendarDate(todayISO(), "day", 365), { "one-time": true, recurring: true, todo: true })
    .filter(item => item.calendarType !== "todo" || !item.completed)
    .slice(0, 3);
  const spend = expensePeriodTotal("month");
  const salary = incomeTotal("month");
  const leftover = salary - spend;
  const completedToday = todayRoutines.filter(item => isRoutineDone(item)).length;
  const sections = {
    spending: `<div class="panel summary-card"><div class="summary-top"><span class="summary-label">Left over this month</span><span class="summary-icon">$</span></div><div><div class="summary-value ${leftover < 0 ? "negative-text" : ""}">${money(leftover)}</div><div class="summary-note">${salary ? `${money(salary)} scheduled salary − ${money(spend)} expenses` : "Add salary in Expenses to see your balance"}</div></div></div>`,
    routines: `<div class="panel panel-pad">${sectionHeader("Today’s routines", `${completedToday} of ${todayRoutines.length} checked off`, `<button class="text-button" data-go="habits">Consistency →</button>`)}<div class="task-list">${todayRoutines.length ? todayRoutines.map(taskRow).join("") : emptyState("Make a little rhythm.", "Add routines you want to come back to.")}</div></div>`,
    consistency: `<div class="panel panel-pad streak-panel"><div class="section-header"><div><h2 class="section-title">Your consistency</h2><span class="section-meta">Scheduled check-ins over time</span></div>${routinePeriodControl()}</div>${consistencyChart()}<button class="text-button" data-go="habits">Open consistency tracker →</button></div>`,
    calendar: `<div class="panel panel-pad">${sectionHeader("Coming up", upcoming.length ? "Your next calendar plans" : "A little breathing room", `<button class="text-button" data-go="calendar">Calendar →</button>`)}${upcoming.length ? upcoming.map(event => eventRow(event)).join("") : emptyState("Nothing on the calendar yet.", "Add an event when something is worth remembering.")}</div>`,
    reminders: `<div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">To-dos</h2><span class="section-meta">${dueReminders} due or undated</span></div><button class="text-button" data-go="reminders">View list →</button></div>${liveReminders().filter(item => !item.completed).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999")).slice(0, 3).map(item => reminderRow(item, true)).join("") || `<div class="empty-state"><strong>All caught up.</strong>Add a to-do whenever something needs a place to land.</div>`}</div>`,
    goals: `<div class="panel panel-pad">${sectionHeader("Goals in motion", `${liveGoals().length} ${liveGoals().length === 1 ? "life goal" : "life goals"}`, `<button class="text-button" data-go="goals">View goals →</button>`)}${liveGoals().slice(0, 2).map(goal => `<div class="goal-mini"><div class="section-header"><strong>${escapeHtml(goal.title)}</strong><span>${goalProgress(goal)}%</span></div><div class="routine-progress">${progressFill(goalProgress(goal), GOAL_COLORS[goal.area] || "#ed91a8")}</div></div>`).join("") || emptyState("", "Choose something you want to grow toward.")}</div>`
  };
  const { order, visible: visibility } = homeLayout();
  const tiles = order.filter(section => visibility[section]).map(section => `<div class="home-block home-${section}">${sections[section]}</div>`).join("");
  return `${dayIntro(todayRoutines)}
    <div class="home-toolbar"><span>YOUR PLANNER</span><button class="text-button" data-modal="home-layout">Customize home</button></div>
    <section class="home-custom-grid">${tiles || `<div class="panel panel-pad empty-state"><strong>Your home is cleared.</strong>Use Customize home to show a section.</div>`}</section>`;
}
function renderExpenses() {
  const periods = { week: "This week", month: "This month", year: "This year" };
  const items = periodExpenses(app.expensePeriod).sort((a, b) => b.date.localeCompare(a.date));
  const recurringSpending = recurringExpenseTotal(app.expensePeriod);
  const total = expensePeriodTotal(app.expensePeriod);
  const earnings = incomeTotal(app.expensePeriod);
  const leftover = earnings - total;
  const action = `<button class="button-secondary" data-modal="income">＋ Add salary</button><button class="button-secondary" data-modal="recurring-expense">＋ Recurring expense</button><button class="button-primary" data-modal="expense">＋ Add expense</button>`;
  return `${heading("MONEY, MADE CLEAR", "Expenses", "Compare scheduled income with what you spend.", action)}
    <div class="period-tabs" role="tablist">${Object.entries(periods).map(([key, label]) => `<button class="period-tab ${app.expensePeriod === key ? "active" : ""}" data-period="${key}" role="tab" aria-selected="${app.expensePeriod === key}">${label}</button>`).join("")}</div>
    <div class="money-summary-grid">
      <div class="panel money-summary-card"><span class="summary-label">Expenses · ${periods[app.expensePeriod]}</span><div class="summary-value">${money(total)}</div><span class="summary-note">${items.length} recorded ${items.length === 1 ? "expense" : "expenses"}${recurringSpending ? ` + ${money(recurringSpending)} recurring` : ""}</span></div>
      <div class="panel money-summary-card"><span class="summary-label">Scheduled salary</span><div class="summary-value">${money(earnings)}</div><span class="summary-note">${liveIncomes().length ? app.expensePeriod === "year" ? "Annualized from recurring salary rates" : `${liveIncomes().length} recurring ${liveIncomes().length === 1 ? "income" : "incomes"}` : "Add a salary to compare"}</span></div>
      <div class="panel money-summary-card ${leftover < 0 ? "negative" : ""}"><span class="summary-label">Left over</span><div class="summary-value">${money(leftover)}</div><span class="summary-note">${earnings ? "Salary minus recorded and recurring expenses" : "Add salary to see your balance"}</span></div>
    </div>
    <div class="panel panel-pad expense-list"><div class="section-header"><div><h2 class="section-title">Recurring salary</h2><span class="section-meta">${liveIncomes().length ? app.expensePeriod === "year" ? "Annualized from salary rates" : "Estimated by payday in the selected period" : "Add one or more income schedules"}</span></div></div>
      ${liveIncomes().map(incomeRow).join("") || `<div class="empty-state"><strong>No salary added yet.</strong>Add a recurring income and we’ll count paydays in each selected period.</div>`}
    </div>
    <div class="panel panel-pad expense-list"><div class="section-header"><div><h2 class="section-title">Recurring expenses</h2><span class="section-meta">${liveRecurringExpenses().length ? app.expensePeriod === "year" ? `${money(recurringSpending)} annualized` : `${money(recurringSpending)} due in ${periods[app.expensePeriod].toLowerCase()}` : "Rent, subscriptions, bills, and other repeat charges"}</span></div><button class="text-button" data-modal="recurring-expense">＋ Add</button></div>
      ${liveRecurringExpenses().map(recurringExpenseRow).join("") || `<div class="empty-state">No recurring charges yet.</div>`}
    </div>
    <div class="panel panel-pad category-panel"><div class="section-header"><div><h2 class="section-title">Spending trend</h2><span class="section-meta">${periods[app.expensePeriod]} · logged expenses</span></div><button class="text-button" data-modal="expense">＋ Log expense</button></div>
      ${expenseTrendChart(items, app.expensePeriod)}<p class="chart-note">Recurring charges are excluded from this trend and shown in your category totals.</p>
    </div>
    <div class="panel panel-pad category-panel"><div class="section-header"><div><h2 class="section-title">Spending by category</h2><span class="section-meta">${periods[app.expensePeriod]} · includes recurring estimates</span></div></div>
      ${categoryChart(items, app.expensePeriod) || `<div class="empty-state">Categories will appear as you add expenses.</div>`}
    </div>
    <div class="panel panel-pad expense-list"><div class="section-header"><h2 class="section-title">Recent expenses</h2><span class="section-meta">${items.length ? `Showing ${items.length}` : "Nothing recorded yet"}</span></div>
    ${items.map(item => `<div class="list-row"><div class="summary-icon">${escapeHtml((item.category || "O").slice(0, 1).toUpperCase())}</div><div class="row-main"><div class="row-title">${escapeHtml(item.title)}</div><div class="row-detail">${escapeHtml(item.category)} · ${dateLabel(item.date, { month: "short", day: "numeric", year: "numeric" })}</div></div><span class="row-amount">${money(item.amount)}</span>${iconActionButton({ action: "delete-expense", id: item.id, label: "Delete expense" })}</div>`).join("") || emptyState("Your spending, without the guesswork.", "Add your first expense to start a clear picture of where your money goes.")}
    </div>`;
}
function datesInRange(start, end) {
  const dates = [];
  const date = new Date(`${start}T12:00:00`);
  while (localDate(date) < end) {
    dates.push(localDate(date));
    date.setDate(date.getDate() + 1);
  }
  return dates;
}
function routinePeriodStats(routines, dates) {
  return routines.reduce((total, routine) => {
    const stats = routineRangeStats(routine, dates);
    return { done: total.done + stats.done, target: total.target + stats.target };
  }, { done: 0, target: 0 });
}
function routineDayStats(routines, date) {
  const scheduled = routines.filter(routine => routineScheduledOn(routine, date));
  const completed = scheduled.filter(routine => isRoutineDone(routine, date)).length;
  const flexibleDone = routines.filter(routine => !routineScheduledOn(routine, date) && isRoutineDone(routine, date)).length;
  const denominator = scheduled.length + flexibleDone;
  return {
    done: completed + flexibleDone,
    target: denominator,
    scheduled: scheduled.length,
    flexibleDone,
    percent: denominator ? Math.round((completed + flexibleDone) / denominator * 100) : 0
  };
}
function consistencyRoutineRow(routine, date) {
  const done = isRoutineDone(routine, date);
  return `<div class="task-row">${checkButton({ action: "check-routine", id: routine.id, checked: done, label: `${done ? "Mark incomplete" : "Mark complete"}: ${routine.name} on ${dateLabel(date)}`, data: { "routine-date": date } })}<span class="task-name ${done ? "done" : ""}">${escapeHtml(routine.name)}</span><span class="task-cadence">${escapeHtml(routineScheduleLabel(routine))}</span></div>`;
}
function renderWeekStrip(routines, dates) {
  const cells = dates.map(key => {
    const date = new Date(`${key}T12:00:00`);
    const scheduled = routines.filter(routine => routineDueToday(routine, key));
    const done = scheduled.filter(routine => isRoutineDone(routine, key)).length;
    return `<div class="week-day ${key === todayISO() ? "is-today" : ""} ${key === app.consistencyDate ? "is-selected" : ""}"><button class="week-day-heading" data-consistency-date="${key}"><span>${date.toLocaleDateString(undefined, { weekday: "short" })}</span><strong>${date.getDate()}</strong></button><div class="week-day-checks">${scheduled.map(routine => checkButton({ action: "check-routine", id: routine.id, checked: isRoutineDone(routine, key), label: `${isRoutineDone(routine, key) ? "Mark incomplete" : "Mark complete"}: ${routine.name} on ${dateLabel(key)}`, className: "check-button week-check", data: { "routine-date": key } })).join("") || `<span class="week-empty">—</span>`}</div><small>${done}/${scheduled.length} checks</small></div>`;
  }).join("");
  return `<div class="week-days">${cells}</div>`;
}
function consistencyMonthCell(date, routines, compact = false) {
  const key = localDate(date);
  const stats = routineDayStats(routines, key);
  const level = Math.min(100, stats.percent);
  const classes = [
    compact ? "consistency-year-day" : "consistency-month-day",
    key === todayISO() ? "today" : "",
    key === app.consistencyDate ? "selected" : "",
    stats.done ? "has-checkin" : ""
  ].filter(Boolean).join(" ");
  const status = stats.target ? `${stats.done} of ${stats.scheduled} scheduled${stats.flexibleDone ? ` + ${stats.flexibleDone} flexible` : ""}` : stats.flexibleDone ? `${stats.flexibleDone} flexible check-ins` : "No scheduled check-ins";
  return `<button class="${classes}" style="--consistency:${level}%" data-consistency-date="${key}" aria-label="${escapeHtml(dateLabel(key, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}: ${escapeHtml(status)}" title="${escapeHtml(status)}"><span>${date.getDate()}</span>${compact ? `<i class="consistency-year-fill"></i>` : `<small>${stats.target ? `${stats.done}/${stats.scheduled}` : stats.flexibleDone ? `+${stats.flexibleDone}` : "—"}</small><i class="consistency-month-fill"></i>`}</button>`;
}
function consistencyMonthGrid(year, month, routines, compact = false) {
  const first = new Date(year, month, 1, 12);
  const startOffset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const cells = Array.from({ length: totalCells }, (_, index) => {
    const day = index - startOffset + 1;
    if (day < 1 || day > daysInMonth) return `<span class="${compact ? "consistency-year-day" : "consistency-month-day"} blank"></span>`;
    return consistencyMonthCell(new Date(year, month, day, 12), routines, compact);
  }).join("");
  const monthDates = datesInRange(`${year}-${String(month + 1).padStart(2, "0")}-01`, `${year + (month === 11 ? 1 : 0)}-${String((month + 1) % 12 + 1).padStart(2, "0")}-01`);
  const stats = routinePeriodStats(routines, monthDates);
  const percent = stats.target ? Math.min(100, Math.round(stats.done / stats.target * 100)) : 0;
  const weekdayLabels = `<div class="consistency-weekday-labels">${["M", "T", "W", "T", "F", "S", "S"].map(day => `<span>${day}</span>`).join("")}</div>`;
  return `<section class="${compact ? "consistency-year-month" : "consistency-month-card"} panel"><div class="consistency-month-heading"><h3>${first.toLocaleDateString(undefined, { month: "long" })}</h3>${compact ? `<small>${percent}%</small>` : ""}</div>${weekdayLabels}<div class="${compact ? "consistency-year-days" : "consistency-month-days"}">${cells}</div></section>`;
}
function renderConsistency() {
  const routines = liveRoutines();
  const range = calendarRange(app.consistencyMode, app.consistencyDate);
  const dates = datesInRange(range.start, range.end);
  const stats = routinePeriodStats(routines, dates);
  const percent = stats.target ? Math.min(100, Math.round(stats.done / stats.target * 100)) : 0;
  const anchor = new Date(`${app.consistencyDate}T12:00:00`);
  const modes = ["week", "month", "year"].map(mode => `<button class="period-tab ${app.consistencyMode === mode ? "active" : ""}" aria-pressed="${app.consistencyMode === mode}" data-consistency-mode="${mode}">${mode[0].toUpperCase()}${mode.slice(1)}</button>`).join("");
  const title = app.consistencyMode === "week"
    ? `${dateLabel(range.start, { month: "short", day: "numeric" })} – ${dateLabel(dates[dates.length - 1], { month: "short", day: "numeric", year: "numeric" })}`
    : app.consistencyMode === "month"
      ? anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : String(anchor.getFullYear());
  const periodContent = app.consistencyMode === "week"
    ? renderWeekStrip(routines, dates)
    : app.consistencyMode === "month"
      ? `<div class="consistency-month-grid">${consistencyMonthGrid(anchor.getFullYear(), anchor.getMonth(), routines)}</div>`
      : `<div class="consistency-year-grid">${Array.from({ length: 12 }, (_, month) => consistencyMonthGrid(anchor.getFullYear(), month, routines, true)).join("")}</div>`;
  const selectedRoutines = routines.filter(routine => routineDueToday(routine, app.consistencyDate));
  const modeName = app.consistencyMode;
  const routineList = routines.map(routine => {
    const routineStats = routineRangeStats(routine, dates);
    const ratio = routineStats.target ? Math.min(1, routineStats.done / routineStats.target) : 0;
    return `<div class="habit-row"><span class="row-main"><span class="habit-title-line"><span class="row-title">${escapeHtml(routine.name)}</span><strong class="habit-percent">${Math.round(ratio * 100)}%</strong></span><div class="row-detail">${escapeHtml(routineScheduleLabel(routine))} · ${formattedCount(routineStats.done)} of ${formattedCount(routineStats.target)} checks this ${modeName}</div><span class="routine-progress">${progressFill(ratio * 100)}</span></span><div class="habit-actions">${iconActionButton({ action: "edit-routine", id: routine.id, label: `Edit ${routine.name} schedule`, className: "habit-edit", icon: "Edit" })}${iconActionButton({ action: "delete-routine", id: routine.id, label: "Delete routine" })}</div></div>`;
  }).join("");
  return `${heading("SMALL THINGS, OFTEN", "Consistency", "See how your routines add up across the week, month, or year.", `<button class="button-primary" data-modal="routine">＋ Add a routine</button>`)}
    <section class="panel panel-pad consistency-panel"><div class="consistency-controls"><div class="period-tabs" aria-label="Consistency period">${modes}</div><div class="toolbar"><button class="button-secondary" data-consistency-shift="-1" aria-label="Previous ${modeName}">‹</button><button class="button-secondary" data-consistency-today>Today</button><button class="button-secondary" data-consistency-shift="1" aria-label="Next ${modeName}">›</button></div></div>
      <div class="consistency-period-heading"><h2 class="section-title">${escapeHtml(title)}</h2><div><strong>${percent}%</strong><span>${formattedCount(stats.done)} of ${formattedCount(stats.target)} scheduled checks</span></div></div>
      ${periodContent}
    </section>
    <section class="panel panel-pad consistency-day-panel"><div class="section-header"><div><h2 class="section-title">${dateLabel(app.consistencyDate, { weekday: "long", month: "long", day: "numeric" })}</h2><span class="section-meta">${selectedRoutines.length} routine${selectedRoutines.length === 1 ? "" : "s"} to check in on</span></div></div><div class="task-list">${selectedRoutines.map(routine => consistencyRoutineRow(routine, app.consistencyDate)).join("") || emptyState("A little space to breathe.", routines.length ? "No routines are scheduled for this date." : "Add a routine to start tracking consistency.")}</div></section>
    <section class="panel panel-pad list-panel"><div class="section-header"><div><h2 class="section-title">Your routines</h2><span class="section-meta">${routines.length} ${routines.length === 1 ? "routine" : "routines"} · progress for this ${modeName}</span></div></div>${routineList || `<div class="empty-state">No routines yet.</div>`}</section>`;
}
function renderGoals() {
  const goals = liveGoals();
  const overall = goals.length ? Math.round(goals.reduce((sum, goal) => sum + goalProgress(goal), 0) / goals.length) : 0;
  const cards = goals.map(goal => {
    const color = GOAL_COLORS[goal.area] || "#ed91a8";
    const remaining = goalDaysRemaining(goal);
    const activityList = (goal.activities || []).map(activity => `<div class="goal-activity ${goalActivityDone(activity) ? "done" : ""}">${checkButton({ action: "toggle-goal-activity", id: goal.id, checked: goalActivityDone(activity), label: `${goalActivityDone(activity) ? "Undo" : "Complete"} ${activity.title}`, data: { "activity-id": activity.id } })}<div class="row-main"><strong>${escapeHtml(activity.title)}</strong><small>${Number(activity.minutes) || 0} min · ${activity.cadence === "weekly" ? "weekly" : "daily"}</small></div>${iconActionButton({ action: "delete-goal-activity", id: goal.id, label: "Remove activity", data: { "activity-id": activity.id } })}</div>`).join("");
    const dueText = remaining == null ? "No deadline" : remaining < 0 ? `${Math.abs(remaining)} days overdue` : remaining === 0 ? "Due today" : `${remaining} days left`;
    return `<article class="goal-card panel" style="--goal-color:${color}"><div class="goal-card-top"><span class="goal-category"><i>${escapeHtml(LIFE_AREAS.find(area => area.id === goal.area)?.icon || "✦")}</i>${escapeHtml(GOAL_LABELS[goal.area] || "Personal")}</span><div class="toolbar">${iconActionButton({ action: "edit-goal", id: goal.id, label: "Edit goal", className: "habit-edit", icon: "Edit" })}${iconActionButton({ action: "delete-goal", id: goal.id, label: "Delete goal" })}</div></div><h2>${escapeHtml(goal.title)}</h2><div class="goal-inputs"><label>By<input type="date" value="${escapeHtml(goal.dueDate || "")}" data-goal-due="${escapeHtml(goal.id)}" aria-label="Goal deadline"></label><label>Target, ${escapeHtml(goal.unit || "steps")}<input type="number" min="1" step="any" value="${Number(goal.target) || 1}" data-goal-target="${escapeHtml(goal.id)}" aria-label="Goal target"></label><label>Done so far<input type="number" min="0" step="any" value="${Number(goal.current) || 0}" data-goal-current="${escapeHtml(goal.id)}" aria-label="Current goal progress"></label></div><div class="goal-meter">${progressFill(goalProgress(goal), color)}</div><div class="goal-status"><strong>${goalProgress(goal)}% complete</strong><span>${escapeHtml(dueText)}</span></div><p class="goal-nudge">${goalProgress(goal) >= 100 ? "You did it. Take a moment to celebrate." : goal.nudge ? escapeHtml(goal.nudge) : "A small, steady step will bring you closer."}</p><div class="goal-milestone"><span>By ${goal.dueDate ? dateLabel(goal.dueDate, { month: "short", day: "numeric" }) : "your deadline"}</span><strong>${moneyOrCount(Math.max(0, Number(goal.target) - Number(goal.current)), goal.unit)} to go</strong></div><form class="goal-progress-form" data-goal-progress="${escapeHtml(goal.id)}"><input name="amount" type="number" min="0.01" step="any" placeholder="Log progress" aria-label="Progress to add"><button class="button-secondary" type="submit">＋ Log</button></form><div class="goal-activities"><div class="section-header"><div><h3>Recommended activities</h3><small>Check off what you actually do.</small></div></div>${activityList || `<p class="empty-state">Add small actions that move this goal along.</p>`}<form class="goal-add-activity" data-add-goal-activity="${escapeHtml(goal.id)}"><input name="title" maxlength="80" placeholder="Add your own activity" aria-label="New goal activity" required><input name="minutes" type="number" min="1" max="1440" value="15" aria-label="Activity duration in minutes"><select name="cadence" aria-label="Activity frequency"><option value="daily">Every day</option><option value="weekly">Once a week</option></select><button class="button-secondary" type="submit">Add</button></form></div></article>`;
  }).join("");
  return `${heading("SMALL STEPS, BIG THINGS", "Goals for the life you want", "Turn your plans into doable actions across the areas that matter.", `<button class="button-primary" data-modal="goal">＋ Add a goal</button>`)}
    <div class="goals-overview"><div class="goal-overview-orbit" style="--progress:${overall}%"><span>${overall}<small>%</small></span></div><div><span class="summary-label">Your year in motion</span><h2>${goals.length ? `${goals.length} ${goals.length === 1 ? "goal" : "goals"}, one step at a time` : "Make a little room to grow."}</h2><p>${goals.length ? "Goals track outcomes separately; completing a to-do does not change goal progress." : "Pick a life area and give yourself something meaningful to move toward."}</p></div><button class="button-secondary" data-go="reminders">Open to-dos →</button></div>
    <div class="goals-grid">${cards || `<div class="panel panel-pad empty-state"><strong>Your next chapter starts small.</strong>Add a goal to see milestones, suggested habits, and progress here.</div>`}</div>`;
}
function moneyOrCount(value, unit) {
  return unit === "$" ? money(value) : `${formattedCount(value)} ${escapeHtml(unit || "steps")}`;
}
function renderBalance() {
  const balance = lifeBalance();
  const areas = LIFE_AREAS.map(area => ({ ...area, score: balance.scores[area.id], hours: balance.hours[area.id] }));
  const total = areas.reduce((sum, area) => sum + area.hours, 0);
  const totalScore = areas.reduce((sum, area) => sum + area.score, 0);
  const unavailable = balance.sleep * 7 + balance.work + balance.fixed;
  const spare = 168 - unavailable - total;
  let position = 0;
  const stops = areas.map(area => {
    const start = position;
    position += area.score;
    return `${area.color} ${start / totalScore * 100}% ${position / totalScore * 100}%`;
  }).join(", ");
  const scoreControls = areas.map(area => `<label class="balance-control"><span class="balance-label"><i style="--area-color:${area.color}">${escapeHtml(area.icon)}</i>${escapeHtml(area.label)}<strong>${area.score}</strong></span><input type="range" min="1" max="10" value="${area.score}" data-balance-score="${area.id}" aria-label="${area.label} life satisfaction"><span class="balance-track" style="--amount:${area.score * 10}%;--area-color:${area.color}"></span></label>`).join("");
  const hourRows = areas.map(area => `<div class="balance-hour-row"><span class="balance-label"><i style="--area-color:${area.color}">${escapeHtml(area.icon)}</i>${escapeHtml(area.label)}</span><strong><input type="number" min="0" max="168" step="0.1" value="${area.hours}" data-balance-hours="${area.id}" aria-label="Hours per week for ${area.label}"> h / week</strong></div>`).join("");
  return `${heading("A LIFE THAT FEELS LIKE YOURS", "Find your balance", "Check in with what matters, then make a little room for it.", `<button class="button-secondary" data-balance-reset>Reset to a gentle starting point</button>`)}
    <div class="balance-grid"><section class="panel balance-score-card"><h2>What needs you most?</h2><p>Rate each area from 1 to 10. Update these once a week.</p><div class="balance-visual"><div class="balance-wheel" style="--balance-chart:conic-gradient(${stops})"><div><strong>Life<br>balance</strong><small>6 areas</small></div></div><div class="balance-legend">${areas.map(area => `<span><i style="--area-color:${area.color}"></i>${escapeHtml(area.label)}</span>`).join("")}</div></div><div class="balance-score-controls">${scoreControls}</div></section>
    <section class="panel balance-time-card"><h2>This life fits, with <span class="${spare < 0 ? "negative-text" : ""}">${formattedCount(Math.round(Math.abs(spare)))} hours ${spare < 0 ? "overbooked" : "to spare"}</span></h2><p>A week has 168 hours. Your week leaves some open, and open is good.</p><div class="time-budget-bar"><span style="flex:${Math.max(0, unavailable)}" class="time-fixed"></span>${areas.map(area => `<span class="time-area" style="flex:${area.hours};--area-color:${area.color}" title="${escapeHtml(area.label)}: ${area.hours} hours"></span>`).join("")}<span class="time-spare" style="flex:${Math.max(0, spare)}"></span></div><div class="time-fixed-fields"><label>Sleep a night<input type="number" min="0" max="24" step="0.1" value="${balance.sleep}" data-balance-fixed="sleep"></label><label>Work a week<input type="number" min="0" max="168" step="0.5" value="${balance.work}" data-balance-fixed="work"></label><label>Meals, chores, commute<input type="number" min="0" max="168" step="0.5" value="${balance.fixed}" data-balance-fixed="fixed"></label></div><div class="balance-hour-list">${hourRows}</div></section></div>`;
}
function calendarItemRow(item) {
  const detail = [
    CALENDAR_TYPES[item.calendarType],
    item.time ? escapeHtml(item.time) : "Any time",
    item.calendarType === "recurring" ? `${item.frequency[0].toUpperCase()}${item.frequency.slice(1)}` : "",
    item.location ? escapeHtml(item.location) : "",
    item.notes ? escapeHtml(item.notes) : ""
  ].filter(Boolean).join(" · ");
  const completion = item.calendarType === "todo"
    ? checkButton({ action: "toggle-reminder", id: item.id, checked: item.completed, label: `${item.completed ? "Reopen" : "Complete"} ${item.title}` })
    : `<span class="calendar-type-dot ${item.calendarType}"></span>`;
  const deleteAction = item.calendarType === "todo" ? "delete-reminder" : item.calendarType === "recurring" ? "delete-recurring-event" : "delete-event";
  return `<div class="list-row calendar-item-row ${item.completed ? "completed-row" : ""} calendar-${item.calendarType}">${completion}<div class="row-main"><div class="row-title">${escapeHtml(item.title)}</div><div class="row-detail">${detail}</div></div>${iconActionButton({ action: deleteAction, id: item.id, label: item.calendarType === "recurring" ? "Delete recurring event" : item.calendarType === "todo" ? "Delete to-do" : "Delete event" })}</div>`;
}
function calendarMarkerClasses(date, items) {
  const types = [...new Set(items.map(item => item.calendarType))];
  const hasGoal = app.calendarFilters.goal && liveGoals().some(goal => goal.dueDate === date);
  const hasRoutine = app.calendarFilters.routine && liveRoutines().some(routine => isRoutineDone(routine, date));
  return {
    markers: types.map(type => `<i class="calendar-type-dot ${type}" aria-hidden="true"></i>`).join("") + (hasGoal ? `<i class="calendar-type-dot goal" aria-hidden="true"></i>` : "") + (hasRoutine ? `<i class="calendar-type-dot routine" aria-hidden="true"></i>` : ""),
    labels: [...types.map(type => CALENDAR_TYPES[type]), hasGoal ? "Goal deadline" : "", hasRoutine ? "Completed routine" : ""].filter(Boolean)
  };
}
function calendarMonthCell(date, itemsByDate, options = {}) {
  const key = localDate(date);
  const items = itemsByDate.get(key) || [];
  const markers = calendarMarkerClasses(key, items);
  const isYearView = options.year === true;
  const classes = [
    isYearView ? "year-day" : "calendar-day",
    options.outside ? "outside" : "",
    key === todayISO() ? "today" : "",
    key === app.selectedDate ? "selected" : "",
    items.some(item => item.calendarType === "one-time") ? "has-event" : "",
    items.some(item => item.calendarType === "recurring") ? "has-recurring" : "",
    items.some(item => item.calendarType === "todo") ? "has-todo" : "",
    app.calendarFilters.goal && liveGoals().some(goal => goal.dueDate === key) ? "has-goal" : "",
    app.calendarFilters.routine && liveRoutines().some(routine => isRoutineDone(routine, key)) ? "has-routine" : ""
  ].filter(Boolean).join(" ");
  const label = `${dateLabel(key, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}${markers.labels.length ? ` · ${markers.labels.join(", ")}` : ""}`;
  return `<button class="${classes}" ${isYearView ? `data-select-date="${key}" data-calendar-drill` : `data-select-date="${key}"`} aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"><span>${date.getDate()}</span><span class="calendar-markers">${markers.markers}</span></button>`;
}
function calendarMonthGrid(year, month, itemsByDate, yearView = false) {
  const first = new Date(year, month, 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const dayCount = new Date(year, month + 1, 0).getDate();
  const cells = [];
  if (yearView) {
    for (let index = 0; index < offset; index++) cells.push(`<span class="year-day blank" aria-hidden="true"></span>`);
    for (let day = 1; day <= dayCount; day++) {
      cells.push(calendarMonthCell(new Date(year, month, day, 12), itemsByDate, { year: true }));
    }
    return `<section class="year-month panel"><h3>${first.toLocaleDateString(undefined, { month: "short" })}</h3><div class="year-weekdays"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div><div class="year-month-days">${cells.join("")}</div></section>`;
  }
  const start = new Date(year, month, 1 - offset, 12);
  for (let index = 0; index < 42; index++) {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    cells.push(calendarMonthCell(day, itemsByDate, { outside: day.getMonth() !== month }));
  }
  return `<div class="calendar-head">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => `<span>${day}</span>`).join("")}</div><div class="calendar-grid">${cells.join("")}</div>`;
}
function calendarDateList(date, items) {
  const onDate = items.filter(item => item.date === date);
  return `<section class="calendar-agenda-day panel"><div class="section-header"><div><h2 class="section-title">${dateLabel(date, { weekday: "long", month: "long", day: "numeric" })}</h2><span class="section-meta">${onDate.length ? `${onDate.length} plans` : "Nothing planned"}</span></div><button class="text-button" data-event-date="${date}">＋ Add here</button></div>${onDate.map(calendarItemRow).join("") || emptyState("", "Nothing planned for this day.")}</section>`;
}
function renderReminders() {
  const todos = liveReminders();
  const active = todos.filter(item => !item.completed).sort((a, b) => `${a.dueDate || "9999"}${a.dueTime || ""}`.localeCompare(`${b.dueDate || "9999"}${b.dueTime || ""}`));
  const finished = todos.filter(item => item.completed).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  return `${heading("SMALL THINGS, IN ONE PLACE", "To-dos", "Active to-dos appear here and on the calendar. Check one off to move it to Finished.", `<button class="button-primary" data-modal="reminder">＋ Add to-do</button>`)}
    <section class="panel panel-pad list-panel"><div class="section-header"><div><h2 class="section-title">Active</h2><span class="section-meta">${active.length} open</span></div></div>${active.map(item => reminderRow(item)).join("") || emptyState("All caught up.", "Add a to-do whenever something needs a place to land.")}</section>
    <section class="panel panel-pad list-panel"><div class="section-header"><div><h2 class="section-title">Finished</h2><span class="section-meta">${finished.length} completed</span></div></div>${finished.map(item => reminderRow(item, false, true)).join("") || emptyState("Nothing finished yet.", "Checked-off to-dos will collect here.")}</section>`;
}
function renderCalendar() {
  const mode = app.calendarMode;
  const anchor = new Date(`${app.selectedDate}T12:00:00`);
  const range = calendarRange(mode, app.selectedDate);
  let start = range.start;
  let end = range.end;
  let items;
  let content;
  let title;
  if (mode === "month") {
    const first = new Date(`${range.start}T12:00:00`);
    const gridStart = new Date(first);
    gridStart.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    const gridEnd = new Date(gridStart);
    gridEnd.setDate(gridStart.getDate() + 42);
    start = localDate(gridStart);
    end = localDate(gridEnd);
    items = calendarItemsBetween(start, end);
    const itemsByDate = new Map();
    for (const item of items) itemsByDate.set(item.date, [...(itemsByDate.get(item.date) || []), item]);
    content = calendarMonthGrid(anchor.getFullYear(), anchor.getMonth(), itemsByDate);
    const monthItems = items.filter(item => item.date >= range.start && item.date < range.end);
    const selectedItems = items.filter(item => item.date === app.selectedDate);
    content += `<div class="calendar-detail"><div class="section-header"><div><h2 class="section-title">${dateLabel(app.selectedDate, { weekday: "long", month: "long", day: "numeric" })}</h2><span class="section-meta">${selectedItems.length ? `${selectedItems.length} plans` : "Nothing planned"}</span></div><button class="text-button" data-event-date="${app.selectedDate}">＋ Add here</button></div>${selectedItems.map(calendarItemRow).join("") || emptyState("", "No plans on this day.")}</div>`;
    title = anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    items = monthItems;
  } else {
    items = calendarItemsBetween(start, end);
    if (mode === "day") {
      content = calendarDateList(app.selectedDate, items);
      title = dateLabel(app.selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    } else if (mode === "week") {
      const first = new Date(`${start}T12:00:00`);
      const days = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(first);
        date.setDate(first.getDate() + index);
        return calendarDateList(localDate(date), items);
      });
      content = `<div class="calendar-week-grid">${days.join("")}</div>`;
      const last = new Date(`${end}T12:00:00`);
      last.setDate(last.getDate() - 1);
      title = `${dateLabel(start, { month: "short", day: "numeric" })} – ${dateLabel(localDate(last), { month: "short", day: "numeric", year: "numeric" })}`;
    } else {
      const year = anchor.getFullYear();
      const itemsByDate = new Map();
      for (const item of items) itemsByDate.set(item.date, [...(itemsByDate.get(item.date) || []), item]);
      content = `<div class="year-grid">${Array.from({ length: 12 }, (_, month) => calendarMonthGrid(year, month, itemsByDate, true)).join("")}</div><div class="year-legend"><span><i class="calendar-type-dot one-time"></i>One-time</span><span><i class="calendar-type-dot recurring"></i>Recurring</span><span><i class="calendar-type-dot todo"></i>To-do</span><span><i class="calendar-type-dot goal"></i>Goal deadline</span><span><i class="calendar-type-dot routine"></i>Routine check-in</span></div>`;
      title = String(year);
    }
  }
  const filters = Object.entries(CALENDAR_FILTERS).map(([type, label]) => `<button class="calendar-filter ${app.calendarFilters[type] ? "active" : ""}" aria-pressed="${app.calendarFilters[type]}" data-calendar-filter="${type}"><i class="calendar-type-dot ${type}"></i>${label}</button>`).join("");
  const undatedTodos = app.calendarFilters.todo
    ? liveReminders().filter(item => !item.completed && !item.dueDate)
    : [];
  const modeControls = ["day", "week", "month", "year"].map(value => `<button class="period-tab ${mode === value ? "active" : ""}" aria-pressed="${mode === value}" data-calendar-mode="${value}">${value[0].toUpperCase()}${value.slice(1)}</button>`).join("");
  const titleText = mode === "year" ? "Year at a glance" : "Calendar";
  return `${heading("MAKE SPACE FOR WHAT’S AHEAD", titleText, "View plans, routine check-ins, and goal deadlines together or filter by type.", `<div class="calendar-actions"><button class="button-secondary" data-modal="event">＋ One-time</button><button class="button-secondary" data-modal="recurring-event">＋ Recurring</button><button class="button-primary" data-modal="reminder">＋ To-do</button></div>`)}
    <section class="panel panel-pad calendar-panel"><div class="calendar-controls"><div class="period-tabs" aria-label="Calendar view">${modeControls}</div><div class="toolbar"><button class="button-secondary" data-calendar-shift="-1" aria-label="Previous ${mode}">‹</button><button class="button-secondary" data-calendar-today>Today</button><button class="button-secondary" data-calendar-shift="1" aria-label="Next ${mode}">›</button></div></div>
      <div class="calendar-period-heading"><h2 class="section-title">${escapeHtml(title)}</h2><span class="section-meta">${items.length} ${items.length === 1 ? "plan" : "plans"}</span></div>
      <div class="calendar-filters" aria-label="Filter calendar by type">${filters}</div>
      ${content}
    </section>
    ${undatedTodos.length ? `<section class="panel panel-pad undated-todos"><div class="section-header"><div><h2 class="section-title">To-dos without a date</h2><span class="section-meta">${undatedTodos.length} still to do</span></div><button class="text-button" data-modal="reminder">＋ Add to-do</button></div>${undatedTodos.map(item => calendarItemRow({ ...item, calendarType: "todo" })).join("")}</section>` : ""}`;
}
function renderSettings() {
  const connected = Boolean(app.session?.access_token);
  const accountForm = connected ? `<div class="info-banner">Signed in as <strong>${escapeHtml(app.session.user?.email || "your account")}</strong>. Syncing merges records by their last update; deleted items remain as sync markers.</div>
    <div class="sync-actions"><button class="button-primary" data-sync-now>Sync now</button><button class="button-secondary" data-export>Export backup</button><button class="button-secondary" data-sign-out>Sign out</button></div>` :
    `<form id="auth-form"><div class="form-field"><label for="auth-email">Email</label><input id="auth-email" name="email" type="email" autocomplete="email" required></div><div class="form-field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" autocomplete="current-password" minlength="8" required></div><div class="form-actions"><button class="button-secondary" type="button" data-auth="signup">Create account</button><button class="button-primary" type="submit">Sign in</button></div></form>`;
  return `${heading("YOUR DATA, YOUR CALL", "Settings & sync", "Choose how Daybook stores and protects your information.")}
    ${app.serverMode ? `<section class="panel panel-pad nas-database-card"><h2>NAS database</h2><p>Connected. Your planner is stored in the shared SQLite database on this NAS, so devices using this address see the same data.</p><p id="nas-save-help">Wait for “Saved on your NAS” in the footer before powering the NAS down. Keep a separate backup with Export backup.</p><button class="button-secondary" data-server-retry-save>Save now</button></section>` : ""}
    <div class="settings-grid">
      <section class="panel"><h2>Cloud sync</h2><p>Connect your own Supabase project to sync this tracker between devices. NAS-hosted mode already shares data through the NAS database; standalone mode stores data locally until you sign in and sync.</p>
        <div class="form-field"><label for="supabase-url">Supabase project URL</label><input id="supabase-url" value="${escapeHtml(app.settings.supabaseUrl)}" placeholder="https://your-project.supabase.co" inputmode="url"></div>
        <div class="form-field"><label for="supabase-key">Supabase anon / publishable key</label><input id="supabase-key" value="${escapeHtml(app.settings.supabaseKey)}" placeholder="Public client key" autocomplete="off"></div>
        <div class="form-actions"><button class="button-secondary" data-save-cloud>Save connection</button></div>
        ${connected ? accountForm : `<div class="info-banner">Create a Supabase project, run the included <code>supabase-schema.sql</code>, then enter its URL and public client key here. Your password is only sent to Supabase Auth.</div>${accountForm}`}
      </section>
      <section class="panel"><h2>Preferences</h2><p>Pick the currency used for expense totals.</p>
        <div class="form-field"><label for="currency-select">Currency</label><select id="currency-select">${["USD", "CAD", "EUR", "GBP", "AUD", "JPY", "INR"].map(currency => `<option ${app.settings.currency === currency ? "selected" : ""}>${currency}</option>`).join("")}</select></div>
        <div class="form-actions"><button class="button-secondary" data-save-preferences>Save preferences</button><button class="button-secondary" data-export>Export backup</button><label class="button-secondary import-label">Import backup<input type="file" id="import-file" accept="application/json" hidden></label></div>
        <div class="info-banner">${app.serverMode ? "Planner records are stored on your NAS. Currency and display preferences are shared with that database. Export a backup before changing or deleting the NAS data folder." : "This app currently saves to this browser on this device. Export a backup before clearing site data."} Browser notifications are best-effort while the app is open; dependable background reminders require a push-notification service.</div>
      </section>
    </div>`;
}
function render() {
  const renderers = { home: renderHome, expenses: renderExpenses, habits: renderConsistency, goals: renderGoals, balance: renderBalance, calendar: renderCalendar, reminders: renderReminders, settings: renderSettings };
  root.innerHTML = (renderers[app.view] || renderHome)();
  updateNavigation();
  setSyncStatus();
}
function showStorageError(error) {
  app.initialized = false;
  setSyncStatus("NAS database unavailable");
  root.innerHTML = `<section class="panel panel-pad server-error"><h1>Couldn’t load your planner</h1><p>${escapeHtml(error.message || "The NAS database is unavailable.")}</p><button class="button-primary" data-storage-retry>Retry connection</button></section>`;
  console.error("Daybook storage initialization failed:", error);
}
async function initializeApp() {
  if (location.protocol === "file:") {
    app.settingsSnapshot = JSON.stringify(app.settings);
    app.initialized = true;
    render();
    if (app.session?.access_token && app.settings.supabaseUrl && app.settings.supabaseKey) setTimeout(refreshCloud, 0);
    return;
  }
  root.innerHTML = `<section class="panel panel-pad server-error"><p>Loading your planner…</p></section>`;
  setSyncStatus("Loading planner data…");
  const state = await getServerState();
  if (!state) {
    app.serverMode = false;
    app.settingsSnapshot = JSON.stringify(app.settings);
    app.initialized = true;
    render();
    if (app.session?.access_token && app.settings.supabaseUrl && app.settings.supabaseKey) setTimeout(refreshCloud, 0);
    return;
  }

  app.serverMode = true;
  const serverState = state.initialized ? state : await initializeServerState(app.data, app.settings);
  app.data = mergeData(app.data, serverState.data);
  app.settings = mergeServerSettings(app.settings, serverState.settings);
  app.serverRevision = serverState.revision;
  applySyncedPreferences(app.data.preferences);
  app.settingsSnapshot = JSON.stringify(app.settings);
  saveData(app.data, app.settings);
  app.initialized = true;
  render();
  if (!dataMatches(app.data, serverState.data) || stableStringify(app.settings) !== stableStringify(serverState.settings)) scheduleServerSave(0);
  if (app.session?.access_token && app.settings.supabaseUrl && app.settings.supabaseKey) setTimeout(refreshCloud, 0);
}
function refreshCurrentData() {
  if (!app.initialized) return;
  if (app.serverMode) {
    refreshServerData().catch(error => {
      setSyncStatus("NAS connection interrupted");
      console.error("Could not refresh NAS data:", error);
    });
  }
  refreshCloud();
}
function openModal(type, preset = {}) {
  if (type === "home-layout") return openHomeLayoutModal();
  const editingRoutine = preset.routine || null;
  const editingGoal = preset.goal || null;
  const defaultPlanDate = preset.date || (app.view === "calendar" ? app.selectedDate : todayISO());
  const initialRoutineFrequency = editingRoutine && (Number.isInteger(editingRoutine.monthlyTarget) || editingRoutine.cadence === "monthly") ? "monthly" : "weekly";
  const initialWeekDays = editingRoutine?.weekDays || (editingRoutine?.cadence === "daily" ? [0, 1, 2, 3, 4, 5, 6] : editingRoutine?.cadence === "weekly" ? [1] : [1, 3, 5]);
  const initialMonthlyTarget = editingRoutine?.monthlyTarget || (editingRoutine?.cadence === "monthly" ? 1 : 12);
  const fields = {
    expense: { title: "Add an expense", content: `<div class="form-grid"><div class="form-field full"><label>Description</label><input name="title" placeholder="Groceries, coffee…" maxlength="120" required></div><div class="form-field"><label>Amount</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Category</label><select name="category"><option>Food</option><option>Home</option><option>Transport</option><option>Health</option><option>Shopping</option><option>Entertainment</option><option>Other</option></select></div><div class="form-field full"><label>Date</label><input name="date" type="date" value="${todayISO()}" required></div></div>` },
    income: { title: "Add recurring salary", content: `<div class="form-grid"><div class="form-field full"><label>Salary or income source</label><input name="title" placeholder="Main salary, freelance…" maxlength="80" required></div><div class="form-field"><label>Amount per payday</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Paid</label><select name="frequency"><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option><option value="yearly">Once a year</option></select></div><div class="form-field full" id="monthly-payday-field" hidden><label>Monthly payday</label><select name="monthlyTiming" disabled><option value="start">At the start of every month</option><option value="end">At the end of every month</option><option value="date">On the same date each month</option></select></div><div class="form-field full"><label>Next payday</label><input name="nextPayDate" type="date" value="${todayISO()}" required></div></div>` },
    "recurring-expense": { title: "Add recurring expense", content: `<div class="form-grid"><div class="form-field full"><label>Expense</label><input name="title" placeholder="Rent, phone plan…" maxlength="120" required></div><div class="form-field"><label>Amount per charge</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Category</label><select name="category"><option>Home</option><option>Food</option><option>Transport</option><option>Health</option><option>Shopping</option><option>Entertainment</option><option>Other</option></select></div><div class="form-field"><label>Repeats</label><select name="frequency"><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option><option value="yearly">Once a year</option></select></div><div class="form-field full" id="monthly-payday-field" hidden><label>Monthly due date</label><select name="monthlyTiming" disabled><option value="start">At the start of every month</option><option value="end">At the end of every month</option><option value="date">On the same date each month</option></select></div><div class="form-field full"><label>Next due date</label><input name="nextDueDate" type="date" value="${todayISO()}" required></div></div>` },
    routine: { title: editingRoutine ? "Edit routine" : "Add a routine", content: `<div class="form-grid"><div class="form-field full"><label>What would you like to keep up with?</label><input name="name" value="${escapeHtml(editingRoutine?.name || "")}" placeholder="Move your body, tidy up…" maxlength="80" required></div><div class="form-field full"><label>Schedule</label><select name="frequency"><option value="weekly" ${initialRoutineFrequency === "weekly" ? "selected" : ""}>Choose days each week</option><option value="monthly" ${initialRoutineFrequency === "monthly" ? "selected" : ""}>Choose days per month</option></select></div><fieldset class="form-field full weekday-field" id="weekday-options"><legend>Which days?</legend><div class="weekday-options">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => { const value = (index + 1) % 7; return `<label class="weekday-option"><input name="weekDays" type="checkbox" value="${value}" ${initialWeekDays.includes(value) ? "checked" : ""}><span>${day}</span></label>`; }).join("")}</div></fieldset><div class="form-field full" id="monthly-goal-field" hidden><label>How many days per month?</label><input name="monthlyTarget" type="number" min="1" max="31" value="${initialMonthlyTarget}" required disabled></div></div>` },
    event: { title: "Add a one-time event", content: `<div class="form-grid"><div class="form-field full"><label>Event</label><input name="title" placeholder="Dinner, appointment…" maxlength="120" required></div><div class="form-field"><label>Date</label><input name="date" type="date" value="${escapeHtml(defaultPlanDate)}" required></div><div class="form-field"><label>Time (optional)</label><input name="time" type="time"></div><div class="form-field full"><label>Location (optional)</label><input name="location" placeholder="Where is it?" maxlength="120"></div><div class="form-field full"><label>Notes (optional)</label><textarea name="notes" placeholder="Anything helpful to remember?" maxlength="500"></textarea></div></div>` },
    "recurring-event": { title: "Add a recurring event", content: `<div class="form-grid"><div class="form-field full"><label>Event</label><input name="title" placeholder="Team meeting, class…" maxlength="120" required></div><div class="form-field"><label>Starts on</label><input name="date" type="date" value="${escapeHtml(defaultPlanDate)}" required></div><div class="form-field"><label>Repeats</label><select name="frequency"><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option><option value="yearly">Every year</option></select></div><div class="form-field"><label>Time (optional)</label><input name="time" type="time"></div><div class="form-field"><label>Repeat until (optional)</label><input name="endDate" type="date"></div><div class="form-field full"><label>Location (optional)</label><input name="location" placeholder="Where?" maxlength="120"></div><div class="form-field full"><label>Notes (optional)</label><textarea name="notes" placeholder="Anything helpful to remember?" maxlength="500"></textarea></div></div>` },
    reminder: { title: "Add a to-do", content: `<div class="form-grid"><div class="form-field full"><label>What do you need to remember?</label><input name="title" placeholder="Pick up a parcel…" maxlength="120" required></div><div class="form-field"><label>Due date (optional)</label><input name="dueDate" type="date" value="${escapeHtml(defaultPlanDate)}"></div><div class="form-field"><label>Time (optional)</label><input name="dueTime" type="time"></div><div class="form-field full"><label>Notes (optional)</label><textarea name="notes" placeholder="A detail to go with it" maxlength="500"></textarea></div></div>` },
    goal: { title: editingGoal ? "Edit your goal" : "Create a goal", content: `<div class="form-grid"><div class="form-field full"><label>Life area</label><select name="area">${LIFE_AREAS.map(area => `<option value="${area.id}" ${(editingGoal?.area || preset.area || "health") === area.id ? "selected" : ""}>${escapeHtml(area.label)}</option>`).join("")}</select></div><div class="form-field full"><label>What are you working toward?</label><input name="title" value="${escapeHtml(editingGoal?.title || "")}" placeholder="Run a half marathon…" maxlength="100" required></div><div class="form-field"><label>Target date</label><input name="dueDate" type="date" value="${escapeHtml(editingGoal?.dueDate || `${new Date().getFullYear()}-12-31`)}"></div><div class="form-field"><label>Measure in</label><input name="unit" value="${escapeHtml(editingGoal?.unit || GOAL_UNITS[editingGoal?.area || preset.area || "health"])}" maxlength="20" required></div><div class="form-field"><label>Target</label><input name="target" type="number" min="1" step="any" value="${Number(editingGoal?.target) || ""}" placeholder="10" required></div><div class="form-field"><label>Done so far</label><input name="current" type="number" min="0" step="any" value="${Number(editingGoal?.current) || 0}" required></div><div class="form-field full"><label>A kind nudge to yourself (optional)</label><input name="nudge" value="${escapeHtml(editingGoal?.nudge || "")}" maxlength="140" placeholder="One extra session will put you back on pace."></div></div>` }
  };
  const spec = fields[type];
  if (!spec) return;
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">${spec.title}</h2><p class="subheading">A small note for your daybook.</p></div><button class="modal-close" aria-label="Close">×</button></div><form id="entry-form">${spec.content}<div class="form-actions"><button type="button" class="button-secondary modal-cancel">Cancel</button><button class="button-primary" type="submit">Save</button></div></form></section>`;
  document.body.append(backdrop);
  backdrop.querySelector("input, select, textarea")?.focus();
  if (type === "routine") {
    const frequency = backdrop.querySelector('[name="frequency"]');
    const weekdays = backdrop.querySelector("#weekday-options");
    const monthlyGoal = backdrop.querySelector("#monthly-goal-field");
    const updateScheduleFields = () => {
      const weekly = frequency.value === "weekly";
      weekdays.hidden = !weekly;
      weekdays.querySelectorAll("input").forEach(input => { input.disabled = !weekly; });
      monthlyGoal.hidden = weekly;
      monthlyGoal.querySelector("input").disabled = weekly;
    };
    frequency.addEventListener("change", updateScheduleFields);
    updateScheduleFields();
  }
  if (type === "income" || type === "recurring-expense") {
    const frequency = backdrop.querySelector('[name="frequency"]');
    const monthlyPayday = backdrop.querySelector("#monthly-payday-field");
    const monthlyTiming = monthlyPayday.querySelector("select");
    const updatePaydayFields = () => {
      const monthly = frequency.value === "monthly";
      monthlyPayday.hidden = !monthly;
      monthlyTiming.disabled = !monthly;
    };
    frequency.addEventListener("change", updatePaydayFields);
    updatePaydayFields();
  }
  const close = () => backdrop.remove();
  backdrop.addEventListener("click", event => { if (event.target === backdrop || event.target.closest(".modal-close, .modal-cancel")) close(); });
  backdrop.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const values = Object.fromEntries(formData.entries());
    if (type === "recurring-event" && values.endDate && values.endDate < values.date) {
      return toast("The repeat-until date must be on or after the start date.");
    }
    const item = { id: makeId(), updatedAt: new Date().toISOString(), ...values };
    if (type === "expense") { item.amount = Number(item.amount); app.data.expenses.push(item); }
    if (type === "income") {
      item.amount = Number(item.amount);
      app.data.incomes.push(item);
    }
    if (type === "recurring-expense") {
      item.amount = Number(item.amount);
      app.data.recurringExpenses.push(item);
    }
    if (type === "routine") {
      const frequency = values.frequency;
      const weekDays = frequency === "weekly" ? formData.getAll("weekDays").map(Number) : [];
      const saved = upsertRoutine({
        id: editingRoutine?.id,
        name: values.name,
        frequency,
        weekDays,
        monthlyTarget: Number(values.monthlyTarget)
      });
      if (!saved) return toast(frequency === "weekly" ? "Choose at least one weekday." : "Choose a name and a monthly target from 1 to 31.");
    }
    if (type === "event") app.data.events.push(item);
    if (type === "recurring-event") app.data.recurringEvents.push(item);
    if (type === "reminder") { item.completed = false; app.data.reminders.push(item); }
    if (type === "goal") {
      const goal = editingGoal || { id: makeId(), activities: [] };
      Object.assign(goal, {
        area: values.area,
        title: values.title.trim(),
        dueDate: values.dueDate,
        unit: values.unit.trim(),
        target: Number(values.target),
        current: Number(values.current),
        nudge: values.nudge.trim(),
        updatedAt: new Date().toISOString(),
        deletedAt: null
      });
      if (!editingGoal) app.data.goals.push(goal);
    }
    save();
    close();
    render();
    toast(type === "routine" ? editingRoutine ? "Routine updated." : "Routine added." : type === "goal" ? editingGoal ? "Goal updated." : "Goal saved." : type === "income" ? "Salary schedule added." : type === "recurring-expense" ? "Recurring expense added." : type === "recurring-event" ? "Recurring event added to your calendar." : type === "event" ? "Event added to your calendar." : type === "reminder" ? "To-do saved." : "Expense saved.");
  });
}
function markDeleted(collection, id, message = "Removed.") {
  const item = app.data[collection].find(record => record.id === id);
  if (!item) return;
  item.deletedAt = new Date().toISOString();
  item.updatedAt = item.deletedAt;
  save(); render(); toast(message);
}
function toggleGoalActivity(goalId, activityId) {
  const goal = app.data.goals.find(item => item.id === goalId);
  const activity = goal?.activities?.find(item => item.id === activityId);
  if (!goal || !activity) return;
  const key = goalActivityKey(todayISO(), activity.cadence);
  activity.logs ||= [];
  activity.logs = activity.logs.includes(key) ? activity.logs.filter(item => item !== key) : [...activity.logs, key];
  goal.updatedAt = new Date().toISOString();
  save(); render();
}
function updateGoalField(id, field, value) {
  const goal = app.data.goals.find(item => item.id === id);
  if (!goal) return;
  if (field === "dueDate") goal.dueDate = value;
  else {
    const number = Number(value);
    if (!Number.isFinite(number) || number < (field === "target" ? 1 : 0)) return;
    goal[field] = number;
  }
  goal.updatedAt = new Date().toISOString();
  save(); render();
}
function updateBalance(field, value, areaId = "") {
  const balance = lifeBalance();
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return;
  if (areaId && field === "score") balance.scores[areaId] = Math.max(1, Math.min(10, number));
  else if (areaId && field === "hours") balance.hours[areaId] = Math.min(168, number);
  else if (["sleep", "work", "fixed"].includes(field)) balance[field] = Math.min(field === "sleep" ? 24 : 168, number);
  else return;
  balance.updatedAt = new Date().toISOString();
  app.data.balance = balance;
  save();
  render();
}
function toggleReminder(id) {
  const item = app.data.reminders.find(reminder => reminder.id === id);
  if (!item) return;
  item.completed = !item.completed; item.updatedAt = new Date().toISOString();
  save(); render();
}
function mergeData(left, right) {
  const merged = emptyData();
  for (const key of Object.keys(merged)) {
    if (key === "preferences" || key === "balance") {
      const localValue = left[key];
      const remoteValue = right[key];
      merged[key] = !localValue ? remoteValue : !remoteValue ? localValue : (localValue.updatedAt || "") >= (remoteValue.updatedAt || "") ? localValue : remoteValue;
      continue;
    }
    const byId = new Map();
    for (const item of [...(left[key] || []), ...(right[key] || [])]) {
      const previous = byId.get(item.id);
      if (!previous || (item.updatedAt || "") >= (previous.updatedAt || "")) byId.set(item.id, item);
    }
    merged[key] = [...byId.values()];
  }
  return merged;
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
}
function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}
function stableDataString(data) {
  const normalized = stableValue(data);
  for (const key of Object.keys(emptyData())) {
    if (Array.isArray(normalized[key])) {
      normalized[key].sort((left, right) => String(left?.id ?? "").localeCompare(String(right?.id ?? "")));
    }
  }
  return JSON.stringify(normalized);
}
function dataMatches(left, right) {
  return stableDataString(left) === stableDataString(right);
}
function cloudConfig() {
  const url = app.settings.supabaseUrl.replace(/\/+$/, "");
  const key = app.settings.supabaseKey;
  if (!url || !key) throw new Error("Save your Supabase project URL and public key first.");
  return { url, key };
}
async function authRequest(path, body) {
  const { url, key } = cloudConfig();
  const response = await fetch(`${url}/auth/v1/${path}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: key }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.msg || payload.message || payload.error_description || "Supabase authentication failed.");
  return payload;
}
function persistSession(session) {
  app.session = session;
  saveSession(session);
}
async function validAccessToken() {
  if (!app.session?.access_token) throw new Error("Sign in before syncing.");
  if (app.session.expires_at && app.session.expires_at * 1000 > Date.now() + 30000) return app.session.access_token;
  if (!app.session.refresh_token) throw new Error("Your session expired. Sign in again.");
  const session = await authRequest("token?grant_type=refresh_token", { refresh_token: app.session.refresh_token });
  session.expires_at = Math.floor(Date.now() / 1000) + (session.expires_in || 3600);
  persistSession(session);
  return session.access_token;
}
async function syncData({ notify = true } = {}) {
  if (app.syncPromise) return app.syncPromise;
  app.syncPromise = performSync({ notify });
  try { await app.syncPromise; }
  finally { app.syncPromise = null; }
}
async function performSync({ notify }) {
  const { url, key } = cloudConfig();
  const token = await validAccessToken();
  const headers = { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const table = `${url}/rest/v1/life_tracker?id=eq.main&select=data`;
  const response = await fetch(table, { headers });
  if (!response.ok) throw new Error(`Could not read cloud data (${response.status}). Check the project setup and network.`);
  const rows = await response.json();
  const revision = app.dataRevision;
  const remoteData = rows[0]?.data || emptyData();
  const merged = mergeData(app.data, remoteData);
  const receivedRemoteChanges = !dataMatches(merged, app.data);
  const userId = app.session.user?.id;
  if (!userId) throw new Error("The signed-in session has no user ID. Sign in again.");
  const needsWrite = !rows.length || !dataMatches(merged, remoteData);
  if (needsWrite) {
    const write = await fetch(`${url}/rest/v1/life_tracker?on_conflict=user_id,id`, {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "main", user_id: userId, data: merged, updated_at: new Date().toISOString() })
    });
    if (!write.ok) throw new Error(`Could not save cloud data (${write.status}). Check the included database schema and permissions.`);
  }
  const changedDuringSync = revision !== app.dataRevision;
  app.data = changedDuringSync ? mergeData(merged, app.data) : merged;
  applySyncedPreferences(app.data.preferences);
  save(false);
  if (receivedRemoteChanges) render();
  if (changedDuringSync) scheduleSync();
  else setSyncStatus("Synced just now");
  if (notify) toast(changedDuringSync ? "Cloud saved. Syncing your latest changes…" : "Your devices are in sync.");
}
async function refreshCloud() {
  if (!app.session?.access_token || !app.settings.supabaseUrl || !app.settings.supabaseKey || navigator.onLine === false) return;
  try {
    await syncData({ notify: false });
    app.lastSyncError = "";
  } catch (error) {
    setSyncStatus("Sync failed · open settings");
    console.error("Automatic cloud refresh failed:", error);
    if (app.lastSyncError !== error.message) toast(`Could not refresh cloud data: ${error.message}`);
    app.lastSyncError = error.message;
  }
}
function exportData() {
  const payload = { version: 1, exportedAt: new Date().toISOString(), data: app.data, settings: { currency: app.settings.currency, homeOrder: app.settings.homeOrder, homeVisible: app.settings.homeVisible, routinePeriod: app.routinePeriod } };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = `daybook-backup-${todayISO()}.json`; anchor.click();
  URL.revokeObjectURL(url);
}
async function importData(file) {
  try {
    const payload = JSON.parse(await file.text());
    const requiredCollections = ["expenses", "routines", "routineLogs", "events", "reminders"];
    if (!payload.data || !requiredCollections.every(key => Array.isArray(payload.data[key])) || (payload.data.incomes !== undefined && !Array.isArray(payload.data.incomes)) || (payload.data.recurringExpenses !== undefined && !Array.isArray(payload.data.recurringExpenses)) || (payload.data.recurringEvents !== undefined && !Array.isArray(payload.data.recurringEvents)) || (payload.data.goals !== undefined && !Array.isArray(payload.data.goals)) || (payload.data.balance != null && (typeof payload.data.balance !== "object" || Array.isArray(payload.data.balance))) || (payload.data.preferences != null && (typeof payload.data.preferences !== "object" || Array.isArray(payload.data.preferences)))) throw new Error("This file is not a valid Daybook backup.");
    app.data = mergeData(app.data, { ...emptyData(), ...payload.data });
    applySyncedPreferences(app.data.preferences);
    if (payload.settings?.currency) app.settings.currency = payload.settings.currency;
    save(); render(); toast("Backup imported and merged.");
  } catch (error) { toast(error.message || "Could not read this backup."); }
}
async function enableNotifications() {
  if (!("Notification" in window)) return toast("This browser does not support notifications.");
  const permission = await Notification.requestPermission();
  toast(permission === "granted" ? "Notifications enabled while Daybook is open." : "Notification permission was not granted.");
}
function checkNotifications() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date();
  const due = [
    ...liveEvents().map(item => ({ ...item, kind: "event" })),
    ...recurringOccurrences(liveRecurringEvents(), todayISO(), shiftCalendarDate(todayISO(), "day", 1)).map(item => ({ ...item, kind: "event" })),
    ...liveReminders().filter(item => !item.completed).map(item => ({ ...item, kind: "reminder" }))
  ].filter(item => item.date || item.dueDate).filter(item => {
    const date = item.date || item.dueDate;
    if (date !== todayISO()) return false;
    if (item.time || item.dueTime) {
      const time = item.time || item.dueTime;
      const [hours, minutes] = time.split(":").map(Number);
      const target = new Date(now); target.setHours(hours, minutes, 0, 0);
      return now >= target && now - target < 60000;
    }
    return item.kind === "reminder";
  });
  for (const item of due) {
    const key = `${item.kind}:${item.id}:${todayISO()}`;
    if (app.notificationShown[key]) continue;
    new Notification(item.kind === "event" ? "Calendar event" : "Reminder", { body: item.title });
    app.notificationShown[key] = true;
  }
  saveNotifications(app.notificationShown);
}

document.addEventListener("click", async event => {
  const target = event.target.closest("button, [data-export], .import-label");
  if (!target) return;
  if (target.hasAttribute("data-storage-retry")) {
    initializeApp().catch(showStorageError);
    return;
  }
  if (!app.initialized) return;
  if (target.hasAttribute("data-server-retry-save")) {
    scheduleServerSave(0);
    return;
  }
  if (target.dataset.view) return switchView(target.dataset.view);
  if (target.dataset.go) return switchView(target.dataset.go);
  if (target.dataset.modal) return openModal(target.dataset.modal);
  if (target.dataset.eventDate) return openModal("event", { date: target.dataset.eventDate });
  if (target.dataset.checkRoutine) return toggleRoutine(target.dataset.checkRoutine, target.dataset.routineDate || todayISO());
  if (target.dataset.calendarDrill !== undefined) {
    app.selectedDate = target.dataset.selectDate;
    app.calendarMode = "day";
    app.view = "calendar";
    updateNavigation();
    return render();
  }
  if (target.dataset.editGoal) {
    const goal = app.data.goals.find(item => item.id === target.dataset.editGoal);
    if (goal) return openModal("goal", { goal });
  }
  if (target.dataset.deleteGoal) return markDeleted("goals", target.dataset.deleteGoal);
  if (target.dataset.toggleGoalActivity) return toggleGoalActivity(target.dataset.toggleGoalActivity, target.dataset.activityId);
  if (target.dataset.deleteGoalActivity) {
    const goal = app.data.goals.find(item => item.id === target.dataset.deleteGoalActivity);
    if (!goal) return;
    goal.activities = (goal.activities || []).filter(item => item.id !== target.dataset.activityId);
    goal.updatedAt = new Date().toISOString();
    save(); render(); toast("Goal activity removed."); return;
  }
  if (target.hasAttribute("data-balance-reset")) {
    if (!confirm("Reset life area ratings and weekly time allocations to the starting values?")) return;
    const defaults = lifeBalance();
    defaults.scores = Object.fromEntries(LIFE_AREAS.map(area => [area.id, area.score]));
    defaults.hours = Object.fromEntries(LIFE_AREAS.map(area => [area.id, area.hours]));
    defaults.sleep = 7.5; defaults.work = 40; defaults.fixed = 35;
    defaults.updatedAt = new Date().toISOString();
    app.data.balance = defaults;
    save(); render(); toast("Balance plan reset."); return;
  }
  if (target.dataset.toggleReminder) return toggleReminder(target.dataset.toggleReminder);
  if (target.dataset.deleteExpense) return markDeleted("expenses", target.dataset.deleteExpense);
  if (target.dataset.deleteIncome) return markDeleted("incomes", target.dataset.deleteIncome);
  if (target.dataset.deleteRecurringExpense) return markDeleted("recurringExpenses", target.dataset.deleteRecurringExpense);
  if (target.dataset.deleteRoutine) return markDeleted("routines", target.dataset.deleteRoutine);
  if (target.dataset.editRoutine) {
    const routine = app.data.routines.find(item => item.id === target.dataset.editRoutine);
    if (routine) return openModal("routine", { routine });
  }
  if (target.dataset.deleteEvent) return markDeleted("events", target.dataset.deleteEvent);
  if (target.dataset.deleteRecurringEvent) return markDeleted("recurringEvents", target.dataset.deleteRecurringEvent);
  if (target.dataset.deleteReminder) {
    const item = app.data.reminders.find(reminder => reminder.id === target.dataset.deleteReminder);
    if (item?.completed && !confirm("Permanently delete this finished to-do? This cannot be undone.")) return;
    return markDeleted("reminders", target.dataset.deleteReminder, "To-do permanently deleted.");
  }
  if (target.dataset.period) { app.expensePeriod = target.dataset.period; return render(); }
  if (target.dataset.consistencyMode) {
    app.consistencyMode = target.dataset.consistencyMode;
    return render();
  }
  if (target.dataset.consistencyShift !== undefined) {
    app.consistencyDate = shiftCalendarDate(app.consistencyDate, app.consistencyMode, Number(target.dataset.consistencyShift));
    return render();
  }
  if (target.hasAttribute("data-consistency-today")) {
    app.consistencyDate = todayISO();
    return render();
  }
  if (target.dataset.consistencyDate) {
    app.consistencyDate = target.dataset.consistencyDate;
    return render();
  }
  if (target.dataset.selectDate) { app.selectedDate = target.dataset.selectDate; return render(); }
  if (target.dataset.calendarMode) {
    app.calendarMode = target.dataset.calendarMode;
    app.view = "calendar";
    updateNavigation();
    return render();
  }
  if (target.dataset.calendarFilter) {
    const type = target.dataset.calendarFilter;
    app.calendarFilters[type] = !app.calendarFilters[type];
    return render();
  }
  if (target.dataset.calendarShift !== undefined) {
    app.selectedDate = shiftCalendarDate(app.selectedDate, app.calendarMode, Number(target.dataset.calendarShift));
    return render();
  }
  if (target.hasAttribute("data-calendar-today")) {
    app.selectedDate = todayISO();
    return render();
  }
  if (target.id === "notifications-button") return enableNotifications();
  if (target.hasAttribute("data-save-cloud")) {
    app.settings.supabaseUrl = document.querySelector("#supabase-url").value.trim();
    app.settings.supabaseKey = document.querySelector("#supabase-key").value.trim();
    save(); toast("Cloud connection saved."); return;
  }
  if (target.hasAttribute("data-save-preferences")) {
    app.settings.currency = document.querySelector("#currency-select").value;
    save(); render(); toast("Preferences saved."); return;
  }
  if (target.hasAttribute("data-auth")) {
    const form = document.querySelector("#auth-form");
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    try {
      cloudConfig();
      const result = await authRequest("signup", { email, password });
      if (result.access_token) {
        result.expires_at = Math.floor(Date.now() / 1000) + (result.expires_in || 3600);
        persistSession(result);
        render(); toast("Account created. Loading your cloud data…");
        try { await syncData(); render(); }
        catch (error) { setSyncStatus("Sync failed · open settings"); toast(`Signed in, but sync failed: ${error.message}`); }
      } else toast("Check your email to confirm your account, then sign in.");
    } catch (error) { toast(error.message); }
    return;
  }
  if (target.hasAttribute("data-sync-now")) {
    target.disabled = true; target.textContent = "Syncing…";
    try { await syncData(); render(); }
    catch (error) { toast(error.message); }
    finally { target.disabled = false; target.textContent = "Sync now"; }
    return;
  }
  if (target.hasAttribute("data-sign-out")) {
    persistSession(null); render(); toast("Signed out. Your local data is still here.");
    return;
  }
  if (target.hasAttribute("data-export")) return exportData();
});
document.addEventListener("submit", async event => {
  if (event.target.matches("[data-quick-reminder]")) {
    event.preventDefault();
    const form = event.target;
    const title = new FormData(form).get("title").trim();
    if (!title) return toast("Add a short note before saving.");
    app.data.reminders.push({
      id: makeId(),
      title,
      dueDate: "",
      dueTime: "",
      notes: "",
      completed: false,
      updatedAt: new Date().toISOString()
    });
    save(); render(); toast("To-do captured. Add a date whenever you’re ready."); return;
  }
  if (event.target.matches("[data-goal-progress]")) {
    event.preventDefault();
    const form = event.target;
    const amount = Number(new FormData(form).get("amount"));
    const goal = app.data.goals.find(item => item.id === form.dataset.goalProgress);
    if (!goal || !Number.isFinite(amount) || amount <= 0) return toast("Enter a positive amount to log.");
    goal.current = Number(goal.current || 0) + amount;
    goal.updatedAt = new Date().toISOString();
    save(); render(); toast("Goal progress logged."); return;
  }
  if (event.target.matches("[data-add-goal-activity]")) {
    event.preventDefault();
    const form = event.target;
    const goal = app.data.goals.find(item => item.id === form.dataset.addGoalActivity);
    const values = Object.fromEntries(new FormData(form));
    if (!goal || !values.title.trim()) return toast("Give your activity a name.");
    goal.activities ||= [];
    goal.activities.push({ id: makeId(), title: values.title.trim(), minutes: Math.max(1, Number(values.minutes) || 15), cadence: values.cadence === "weekly" ? "weekly" : "daily", logs: [] });
    goal.updatedAt = new Date().toISOString();
    save(); render(); toast("Activity added to your goal."); return;
  }
  if (event.target.id !== "auth-form") return;
  event.preventDefault();
  const form = event.target;
  try {
    cloudConfig();
    const session = await authRequest("token?grant_type=password", { email: form.elements.email.value.trim(), password: form.elements.password.value });
    session.expires_at = Math.floor(Date.now() / 1000) + (session.expires_in || 3600);
    persistSession(session); render(); toast("Signed in. Loading your cloud data…");
    try { await syncData(); render(); }
    catch (error) { setSyncStatus("Sync failed · open settings"); toast(`Signed in, but sync failed: ${error.message}`); }
  } catch (error) { toast(error.message); }
});
document.addEventListener("change", event => {
  if (event.target.matches("[data-routine-period]")) {
    app.routinePeriod = event.target.value;
    app.settings.routinePeriod = app.routinePeriod;
    saveUserPreferences();
    render();
  }
  if (event.target.matches("[data-goal-current]")) return updateGoalField(event.target.dataset.goalCurrent, "current", event.target.value);
  if (event.target.matches("[data-goal-target]")) return updateGoalField(event.target.dataset.goalTarget, "target", event.target.value);
  if (event.target.matches("[data-goal-due]")) return updateGoalField(event.target.dataset.goalDue, "dueDate", event.target.value);
  if (event.target.matches("[data-balance-score]")) return updateBalance("score", event.target.value, event.target.dataset.balanceScore);
  if (event.target.matches("[data-balance-hours]")) return updateBalance("hours", event.target.value, event.target.dataset.balanceHours);
  if (event.target.matches("[data-balance-fixed]")) return updateBalance(event.target.dataset.balanceFixed, event.target.value);
  if (event.target.id === "import-file" && event.target.files?.[0]) importData(event.target.files[0]);
});
document.addEventListener("input", event => {
  if (!event.target.matches("[data-balance-score]")) return;
  const score = Number(event.target.value);
  const control = event.target.closest(".balance-control");
  control.querySelector(".balance-label strong").textContent = String(score);
  control.querySelector(".balance-track").style.setProperty("--amount", `${score * 10}%`);
});
initializeApp().catch(showStorageError);
setInterval(() => {
  if (app.initialized) checkNotifications();
}, 30000);
setInterval(() => {
  if (document.visibilityState === "visible") refreshCurrentData();
}, 60000);
window.addEventListener("online", refreshCurrentData);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshCurrentData();
});
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(error => console.error("Service worker registration failed:", error)));
}
