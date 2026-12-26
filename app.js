const STORAGE_KEY = "daybook.data.v1";
const SETTINGS_KEY = "daybook.settings.v1";
const SESSION_KEY = "daybook.session.v1";
const HOME_SECTIONS = ["welcome", "spending", "routines", "consistency", "calendar", "reminders"];
const HOME_SECTION_LABELS = { welcome: "Welcome card", spending: "Money overview", routines: "Today’s routines", consistency: "Consistency chart", calendar: "Coming up", reminders: "Reminders" };
const emptyData = () => ({ expenses: [], incomes: [], recurringExpenses: [], routines: [], routineLogs: [], events: [], reminders: [], preferences: null });
const todayISO = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const makeId = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const loadJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; }
  catch { return fallback; }
};
const app = {
  data: { ...emptyData(), ...loadJson(STORAGE_KEY, {}) },
  settings: loadJson(SETTINGS_KEY, { supabaseUrl: "", supabaseKey: "", currency: "USD" }),
  session: loadJson(SESSION_KEY, null),
  view: "home",
  expensePeriod: "month",
  routinePeriod: loadJson(SETTINGS_KEY, {}).routinePeriod || "30",
  calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: todayISO(),
  notificationShown: loadJson("daybook.notified.v1", {}),
  dataRevision: 0,
  syncTimer: null,
  syncPromise: null,
  lastSyncError: "",
  toastTimer: null
};
const root = document.querySelector("#view-root");

function save(sync = true) {
  app.dataRevision++;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(app.data));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(app.settings));
  setSyncStatus();
  if (sync && app.session?.access_token) scheduleSync();
}
function setSyncStatus(message) {
  const label = document.querySelector("#sync-status");
  if (!label) return;
  label.textContent = message || (app.session ? `Signed in · ${app.session.user?.email || "Sync ready"}` : "Saved on this device");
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
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function money(value) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: app.settings.currency || "USD" }).format(Number(value) || 0);
}
function dateLabel(value, options = { month: "short", day: "numeric" }) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, options);
}
function dateTimeLabel(date, time) {
  if (!date) return "";
  return `${dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}${time ? ` · ${time}` : ""}`;
}
function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function toast(message) {
  const element = document.querySelector("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(app.toastTimer);
  app.toastTimer = setTimeout(() => element.classList.remove("show"), 2800);
}
function switchView(view) {
  app.view = view;
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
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
function liveReminders() { return visible(app.data.reminders); }
function liveExpenses() { return visible(app.data.expenses); }
function liveIncomes() { return visible(app.data.incomes || []); }
function liveRecurringExpenses() { return visible(app.data.recurringExpenses || []); }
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
  return app.data.routineLogs.some(log => log.routineId === routine.id && log.occurrence === key && log.completed && !log.deletedAt);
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
  return app.data.routineLogs.filter(log => log.routineId === routine.id && log.completed && !log.deletedAt && log.occurrence?.startsWith(`${month}-`)).length;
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
  const done = app.data.routineLogs.filter(log => log.routineId === routine.id && log.completed && !log.deletedAt && log.occurrence >= first && log.occurrence <= last).length;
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
function toggleRoutine(id) {
  const routine = app.data.routines.find(item => item.id === id);
  if (!routine) return;
  const key = occurrenceKey(todayISO(), routine);
  const existing = app.data.routineLogs.find(log => log.routineId === id && log.occurrence === key);
  const completed = !isRoutineDone(routine);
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
function categoryBreakdown(items, period) {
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
  const total = [...categories.values()].reduce((sum, amount) => sum + amount, 0);
  return [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([category, amount]) => {
    const percent = total ? Math.round((amount / total) * 100) : 0;
    return `<div class="category-row"><div class="category-label"><span>${escapeHtml(category)}</span><strong>${money(amount)}</strong></div><div class="category-track"><span style="width:${percent}%"></span></div></div>`;
  }).join("");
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
  return `<div class="list-row"><div class="summary-icon">$</div><div class="row-main"><div class="row-title">${escapeHtml(income.title)}</div><div class="row-detail">${incomeFrequencyLabel(income.frequency)}${timing} · ${money(income.amount)} per payday · next ${dateLabel(nextDate, { month: "short", day: "numeric", year: "numeric" })}</div></div><button class="habit-delete" data-delete-income="${income.id}" aria-label="Delete salary">×</button></div>`;
}
function recurringExpenseRow(expense) {
  const next = nextPayday({ ...expense, nextPayDate: expense.nextDueDate });
  const nextDate = next ? localDate(next) : expense.nextDueDate;
  const timing = expense.frequency === "monthly" ? ` · ${monthlyTimingLabel(expense.monthlyTiming)}` : "";
  return `<div class="list-row"><div class="summary-icon">${escapeHtml((expense.category || "O").slice(0, 1).toUpperCase())}</div><div class="row-main"><div class="row-title">${escapeHtml(expense.title)}</div><div class="row-detail">${incomeFrequencyLabel(expense.frequency)}${timing} · ${money(expense.amount)} per charge · ${escapeHtml(expense.category)} · next ${dateLabel(nextDate, { month: "short", day: "numeric", year: "numeric" })}</div></div><button class="habit-delete" data-delete-recurring-expense="${expense.id}" aria-label="Delete recurring expense">×</button></div>`;
}
function heading(kicker, title, description, action = "") {
  return `<div class="page-heading"><div><p class="eyebrow">${kicker}</p><h1>${title}</h1><p class="subheading">${description}</p></div>${action ? `<div class="toolbar">${action}</div>` : ""}</div>`;
}
function taskRow(routine) {
  const done = isRoutineDone(routine);
  return `<div class="task-row"><button class="check-button ${done ? "checked" : ""}" data-check-routine="${routine.id}" aria-label="${done ? "Mark incomplete" : "Mark complete"}">${done ? "✓" : ""}</button><span class="task-name ${done ? "done" : ""}">${escapeHtml(routine.name)}</span><span class="task-cadence">${escapeHtml(routineScheduleLabel(routine))}</span></div>`;
}
function eventRow(event, withDate = true) {
  return `<div class="list-row">${withDate ? `<div class="event-date"><b>${new Date(`${event.date}T12:00:00`).getDate()}</b><small>${escapeHtml(new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" }))}</small></div>` : ""}<div class="row-main"><div class="row-title">${escapeHtml(event.title)}</div><div class="row-detail">${dateTimeLabel(event.date, event.time)}${event.location ? ` · ${escapeHtml(event.location)}` : ""}</div></div></div>`;
}
function reminderRow(item, compact = false) {
  return `<div class="list-row ${item.completed ? "completed-row" : ""}"><button class="check-button ${item.completed ? "checked" : ""}" data-toggle-reminder="${item.id}" aria-label="${item.completed ? "Reopen" : "Complete"} reminder">${item.completed ? "✓" : ""}</button><div class="row-main"><div class="row-title">${escapeHtml(item.title)}</div><div class="row-detail">${item.dueDate ? dateTimeLabel(item.dueDate, item.dueTime) : "No due date"}${item.notes ? ` · ${escapeHtml(item.notes)}` : ""}</div></div>${!compact ? `<button class="habit-delete" data-delete-reminder="${item.id}" aria-label="Delete reminder">×</button>` : ""}</div>`;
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
function renderHome() {
  const today = new Date();
  const routines = liveRoutines();
  const todayRoutines = routines.filter(item => routineDueToday(item));
  const dueReminders = liveReminders().filter(item => !item.completed && (!item.dueDate || item.dueDate <= todayISO())).length;
  const upcoming = liveEvents().filter(item => item.date >= todayISO()).sort((a, b) => `${a.date}${a.time || ""}`.localeCompare(`${b.date}${b.time || ""}`)).slice(0, 3);
  const spend = expensePeriodTotal("month");
  const salary = incomeTotal("month");
  const leftover = salary - spend;
  const completedToday = todayRoutines.filter(item => isRoutineDone(item)).length;
  const sections = {
    welcome: `<div class="welcome-card"><button class="welcome-close" data-dismiss-welcome aria-label="Hide welcome card" title="Hide welcome card">×</button><p class="eyebrow">MAKE ROOM FOR WHAT MATTERS</p><h2>One day at a time<br>is a good place to start.</h2><p>Keep your plans, patterns, and spending in one thoughtful place.</p><span class="welcome-mark">d</span></div>`,
    spending: `<div class="panel summary-card"><div class="summary-top"><span class="summary-label">Left over this month</span><span class="summary-icon">$</span></div><div><div class="summary-value ${leftover < 0 ? "negative-text" : ""}">${money(leftover)}</div><div class="summary-note">${salary ? `${money(salary)} scheduled salary − ${money(spend)} expenses` : "Add salary in Expenses to see your balance"}</div></div></div>`,
    routines: `<div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">Today’s routines</h2><span class="section-meta">${completedToday} of ${todayRoutines.length} checked off</span></div><button class="text-button" data-go="habits">See all →</button></div><div class="task-list">${todayRoutines.length ? todayRoutines.map(taskRow).join("") : `<div class="empty-state"><strong>Make a little rhythm.</strong>Add routines you want to come back to.</div>`}</div></div>`,
    consistency: `<div class="panel panel-pad streak-panel"><div class="section-header"><div><h2 class="section-title">Your consistency</h2><span class="section-meta">Scheduled check-ins over time</span></div>${routinePeriodControl()}</div>${consistencyChart()}</div>`,
    calendar: `<div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">Coming up</h2><span class="section-meta">${upcoming.length ? "Your next calendar plans" : "A little breathing room"}</span></div><button class="text-button" data-go="calendar">Calendar →</button></div>${upcoming.length ? upcoming.map(event => eventRow(event)).join("") : `<div class="empty-state"><strong>Nothing on the calendar yet.</strong>Add an event when something is worth remembering.</div>`}</div>`,
    reminders: `<div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">Reminders</h2><span class="section-meta">${dueReminders} to come back to</span></div><button class="text-button" data-go="reminders">View list →</button></div>${liveReminders().filter(item => !item.completed).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999")).slice(0, 3).map(item => reminderRow(item, true)).join("") || `<div class="empty-state"><strong>Clear head, clear list.</strong>Your reminder list is all caught up.</div>`}</div>`
  };
  const { order, visible: visibility } = homeLayout();
  const tiles = order.filter(section => visibility[section]).map(section => `<div class="home-block home-${section}">${sections[section]}</div>`).join("");
  return `${heading("YOUR DAY, AT A GLANCE", "A little more in view.", `A fresh page for ${today.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}.`, `<button class="button-secondary" data-modal="home-layout">Customize home</button>`)}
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
    <div class="panel panel-pad category-panel"><div class="section-header"><div><h2 class="section-title">Spending by category</h2><span class="section-meta">${periods[app.expensePeriod]}</span></div></div>
      ${categoryBreakdown(items, app.expensePeriod) || `<div class="empty-state">Categories will appear as you add expenses.</div>`}
    </div>
    <div class="panel panel-pad expense-list"><div class="section-header"><h2 class="section-title">Recent expenses</h2><span class="section-meta">${items.length ? `Showing ${items.length}` : "Nothing recorded yet"}</span></div>
    ${items.map(item => `<div class="list-row"><div class="summary-icon">${escapeHtml((item.category || "O").slice(0, 1).toUpperCase())}</div><div class="row-main"><div class="row-title">${escapeHtml(item.title)}</div><div class="row-detail">${escapeHtml(item.category)} · ${dateLabel(item.date, { month: "short", day: "numeric", year: "numeric" })}</div></div><span class="row-amount">${money(item.amount)}</span><button class="habit-delete" data-delete-expense="${item.id}" aria-label="Delete expense">×</button></div>`).join("") || `<div class="empty-state"><strong>Your spending, without the guesswork.</strong>Add your first expense to start a clear picture of where your money goes.</div>`}
    </div>`;
}
function renderHabits() {
  const routines = liveRoutines();
  const todayRoutines = routines.filter(item => routineDueToday(item));
  const completedToday = todayRoutines.filter(item => isRoutineDone(item)).length;
  return `${heading("SMALL THINGS, OFTEN", "Your routines", "Build consistency gently. Check things off when they happen.", `<button class="button-primary" data-modal="routine">＋ Add a routine</button>`)}
    <div class="overview-lower">
      <div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">Today</h2><span class="section-meta">${completedToday} of ${todayRoutines.length} checked off</span></div></div>
        <div class="task-list">${todayRoutines.length ? todayRoutines.map(taskRow).join("") : `<div class="empty-state"><strong>Start with what feels doable.</strong>Add a weekday or monthly routine.</div>`}</div>
      </div>
      <div class="panel panel-pad streak-panel"><div class="section-header"><div><h2 class="section-title">Consistency</h2><span class="section-meta">Your scheduled check-ins · last ${consistencyDays()} days</span></div>${routinePeriodControl()}</div>${consistencyChart()}</div>
    </div>
    <div class="panel panel-pad list-panel"><div class="section-header"><h2 class="section-title">Your rhythm</h2><span class="section-meta">${routines.length} ${routines.length === 1 ? "routine" : "routines"}</span></div>
    ${routines.map(item => {
      const stats = routineStats(item);
      const ratio = stats.target ? Math.min(1, stats.done / stats.target) : 0;
      return `<div class="habit-row"><span class="row-main"><span class="habit-title-line"><span class="row-title">${escapeHtml(item.name)}</span><strong class="habit-percent">${Math.round(ratio * 100)}%</strong></span><div class="row-detail">${escapeHtml(routineScheduleLabel(item))} · ${stats.label}</div><span class="routine-progress"><span style="width:${Math.round(ratio * 100)}%"></span></span></span><div class="habit-actions"><button class="habit-edit" data-edit-routine="${item.id}" aria-label="Edit ${escapeHtml(item.name)} schedule">Edit</button><button class="habit-delete" data-delete-routine="${item.id}" aria-label="Delete routine">×</button></div></div>`;
    }).join("") || `<div class="empty-state">No routines yet.</div>`}
    </div>`;
}
function renderCalendar() {
  const year = app.calendarMonth.getFullYear();
  const month = app.calendarMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((firstDay.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start); day.setDate(start.getDate() + index);
    const date = localDate(day);
    const hasEvent = liveEvents().some(event => event.date === date);
    return `<button class="calendar-day ${day.getMonth() === month ? "" : "outside"} ${date === todayISO() ? "today" : ""} ${date === app.selectedDate ? "selected" : ""} ${hasEvent ? "has-event" : ""}" data-select-date="${date}" aria-label="${date}${hasEvent ? ", has events" : ""}">${day.getDate()}</button>`;
  }).join("");
  const selectedEvents = liveEvents().filter(event => event.date === app.selectedDate).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  return `${heading("MAKE SPACE FOR WHAT’S AHEAD", "Calendar", "A clear view of your plans, at your own pace.", `<button class="button-primary" data-modal="event">＋ Add event</button>`)}
    <div class="panel panel-pad"><div class="section-header"><div class="toolbar"><button class="button-secondary" data-month-shift="-1" aria-label="Previous month">‹</button><button class="button-secondary" data-month-shift="0">Today</button><button class="button-secondary" data-month-shift="1" aria-label="Next month">›</button></div><h2 class="section-title">${app.calendarMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2><span class="section-meta">${liveEvents().length} events</span></div>
      <div class="calendar-head">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => `<span>${day}</span>`).join("")}</div><div class="calendar-grid">${cells}</div>
      <div class="calendar-detail"><div class="section-header"><div><h2 class="section-title">${dateLabel(app.selectedDate, { weekday: "long", month: "long", day: "numeric" })}</h2><span class="section-meta">${selectedEvents.length ? `${selectedEvents.length} plans` : "Nothing planned"}</span></div><button class="text-button" data-event-date="${app.selectedDate}">＋ Add here</button></div>
      ${selectedEvents.map(event => `<div class="list-row"><div class="summary-icon">▦</div><div class="row-main"><div class="row-title">${escapeHtml(event.title)}</div><div class="row-detail">${event.time ? escapeHtml(event.time) : "Any time"}${event.location ? ` · ${escapeHtml(event.location)}` : ""}${event.notes ? ` · ${escapeHtml(event.notes)}` : ""}</div></div><button class="habit-delete" data-delete-event="${event.id}" aria-label="Delete event">×</button></div>`).join("") || `<div class="empty-state">No plans on this day.</div>`}
      </div>
    </div>`;
}
function renderReminders() {
  const reminders = liveReminders().sort((a, b) => Number(a.completed) - Number(b.completed) || (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  return `${heading("OUT OF YOUR HEAD, IN YOUR HANDS", "Reminders", "A flexible to-do list, separate from your routines.", `<button class="button-primary" data-modal="reminder">＋ Add reminder</button>`)}
    <div class="panel panel-pad"><div class="section-header"><div><h2 class="section-title">Your list</h2><span class="section-meta">${reminders.filter(item => !item.completed).length} still to do</span></div></div>
    ${reminders.map(item => reminderRow(item)).join("") || `<div class="empty-state"><strong>Keep the little things here.</strong>Add a reminder whenever you want it off your mind.</div>`}
    </div>`;
}
function renderSettings() {
  const connected = Boolean(app.session?.access_token);
  const accountForm = connected ? `<div class="info-banner">Signed in as <strong>${escapeHtml(app.session.user?.email || "your account")}</strong>. Syncing merges records by their last update; deleted items remain as sync markers.</div>
    <div class="sync-actions"><button class="button-primary" data-sync-now>Sync now</button><button class="button-secondary" data-export>Export backup</button><button class="button-secondary" data-sign-out>Sign out</button></div>` :
    `<form id="auth-form"><div class="form-field"><label for="auth-email">Email</label><input id="auth-email" name="email" type="email" autocomplete="email" required></div><div class="form-field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" autocomplete="current-password" minlength="8" required></div><div class="form-actions"><button class="button-secondary" type="button" data-auth="signup">Create account</button><button class="button-primary" type="submit">Sign in</button></div></form>`;
  return `${heading("YOUR DATA, YOUR CALL", "Settings & sync", "Choose how Daybook stores and protects your information.")}
    <div class="settings-grid">
      <section class="panel"><h2>Cloud sync</h2><p>Connect your own Supabase project to sync this tracker between devices. The app stores data locally until you sign in and sync.</p>
        <div class="form-field"><label for="supabase-url">Supabase project URL</label><input id="supabase-url" value="${escapeHtml(app.settings.supabaseUrl)}" placeholder="https://your-project.supabase.co" inputmode="url"></div>
        <div class="form-field"><label for="supabase-key">Supabase anon / publishable key</label><input id="supabase-key" value="${escapeHtml(app.settings.supabaseKey)}" placeholder="Public client key" autocomplete="off"></div>
        <div class="form-actions"><button class="button-secondary" data-save-cloud>Save connection</button></div>
        ${connected ? accountForm : `<div class="info-banner">Create a Supabase project, run the included <code>supabase-schema.sql</code>, then enter its URL and public client key here. Your password is only sent to Supabase Auth.</div>${accountForm}`}
      </section>
      <section class="panel"><h2>Preferences</h2><p>Pick the currency used for expense totals.</p>
        <div class="form-field"><label for="currency-select">Currency</label><select id="currency-select">${["USD", "CAD", "EUR", "GBP", "AUD", "JPY", "INR"].map(currency => `<option ${app.settings.currency === currency ? "selected" : ""}>${currency}</option>`).join("")}</select></div>
        <div class="form-actions"><button class="button-secondary" data-save-preferences>Save preferences</button><button class="button-secondary" data-export>Export backup</button><label class="button-secondary import-label">Import backup<input type="file" id="import-file" accept="application/json" hidden></label></div>
        <div class="info-banner">This app currently saves to this browser on this device. Export a backup before clearing site data. Browser notifications are best-effort while the app is open; dependable background reminders require a push-notification service.</div>
      </section>
    </div>`;
}
function render() {
  const renderers = { home: renderHome, expenses: renderExpenses, habits: renderHabits, calendar: renderCalendar, reminders: renderReminders, settings: renderSettings };
  root.innerHTML = (renderers[app.view] || renderHome)();
  document.querySelector("#today-label").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  setSyncStatus();
}
function openModal(type, preset = {}) {
  if (type === "home-layout") return openHomeLayoutModal();
  const editingRoutine = preset.routine || null;
  const initialRoutineFrequency = editingRoutine && (Number.isInteger(editingRoutine.monthlyTarget) || editingRoutine.cadence === "monthly") ? "monthly" : "weekly";
  const initialWeekDays = editingRoutine?.weekDays || (editingRoutine?.cadence === "daily" ? [0, 1, 2, 3, 4, 5, 6] : editingRoutine?.cadence === "weekly" ? [1] : [1, 3, 5]);
  const initialMonthlyTarget = editingRoutine?.monthlyTarget || (editingRoutine?.cadence === "monthly" ? 1 : 12);
  const fields = {
    expense: { title: "Add an expense", content: `<div class="form-grid"><div class="form-field full"><label>Description</label><input name="title" placeholder="Groceries, coffee…" maxlength="120" required></div><div class="form-field"><label>Amount</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Category</label><select name="category"><option>Food</option><option>Home</option><option>Transport</option><option>Health</option><option>Shopping</option><option>Entertainment</option><option>Other</option></select></div><div class="form-field full"><label>Date</label><input name="date" type="date" value="${todayISO()}" required></div></div>` },
    income: { title: "Add recurring salary", content: `<div class="form-grid"><div class="form-field full"><label>Salary or income source</label><input name="title" placeholder="Main salary, freelance…" maxlength="80" required></div><div class="form-field"><label>Amount per payday</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Paid</label><select name="frequency"><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option><option value="yearly">Once a year</option></select></div><div class="form-field full" id="monthly-payday-field" hidden><label>Monthly payday</label><select name="monthlyTiming" disabled><option value="start">At the start of every month</option><option value="end">At the end of every month</option><option value="date">On the same date each month</option></select></div><div class="form-field full"><label>Next payday</label><input name="nextPayDate" type="date" value="${todayISO()}" required></div></div>` },
    "recurring-expense": { title: "Add recurring expense", content: `<div class="form-grid"><div class="form-field full"><label>Expense</label><input name="title" placeholder="Rent, phone plan…" maxlength="120" required></div><div class="form-field"><label>Amount per charge</label><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></div><div class="form-field"><label>Category</label><select name="category"><option>Home</option><option>Food</option><option>Transport</option><option>Health</option><option>Shopping</option><option>Entertainment</option><option>Other</option></select></div><div class="form-field"><label>Repeats</label><select name="frequency"><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option><option value="yearly">Once a year</option></select></div><div class="form-field full" id="monthly-payday-field" hidden><label>Monthly due date</label><select name="monthlyTiming" disabled><option value="start">At the start of every month</option><option value="end">At the end of every month</option><option value="date">On the same date each month</option></select></div><div class="form-field full"><label>Next due date</label><input name="nextDueDate" type="date" value="${todayISO()}" required></div></div>` },
    routine: { title: editingRoutine ? "Edit routine" : "Add a routine", content: `<div class="form-grid"><div class="form-field full"><label>What would you like to keep up with?</label><input name="name" value="${escapeHtml(editingRoutine?.name || "")}" placeholder="Move your body, tidy up…" maxlength="80" required></div><div class="form-field full"><label>Schedule</label><select name="frequency"><option value="weekly" ${initialRoutineFrequency === "weekly" ? "selected" : ""}>Choose days each week</option><option value="monthly" ${initialRoutineFrequency === "monthly" ? "selected" : ""}>Choose days per month</option></select></div><fieldset class="form-field full weekday-field" id="weekday-options"><legend>Which days?</legend><div class="weekday-options">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => { const value = (index + 1) % 7; return `<label class="weekday-option"><input name="weekDays" type="checkbox" value="${value}" ${initialWeekDays.includes(value) ? "checked" : ""}><span>${day}</span></label>`; }).join("")}</div></fieldset><div class="form-field full" id="monthly-goal-field" hidden><label>How many days per month?</label><input name="monthlyTarget" type="number" min="1" max="31" value="${initialMonthlyTarget}" required disabled></div></div>` },
    event: { title: "Add a calendar event", content: `<div class="form-grid"><div class="form-field full"><label>Event</label><input name="title" placeholder="Dinner, appointment…" maxlength="120" required></div><div class="form-field"><label>Date</label><input name="date" type="date" value="${escapeHtml(preset.date || app.selectedDate || todayISO())}" required></div><div class="form-field"><label>Time (optional)</label><input name="time" type="time"></div><div class="form-field full"><label>Location (optional)</label><input name="location" placeholder="Where is it?" maxlength="120"></div><div class="form-field full"><label>Notes (optional)</label><textarea name="notes" placeholder="Anything helpful to remember?" maxlength="500"></textarea></div></div>` },
    reminder: { title: "Add a reminder", content: `<div class="form-grid"><div class="form-field full"><label>What do you need to remember?</label><input name="title" placeholder="Pick up a parcel…" maxlength="120" required></div><div class="form-field"><label>Due date (optional)</label><input name="dueDate" type="date" value="${todayISO()}"></div><div class="form-field"><label>Time (optional)</label><input name="dueTime" type="time"></div><div class="form-field full"><label>Notes (optional)</label><textarea name="notes" placeholder="A detail to go with it" maxlength="500"></textarea></div></div>` }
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
    if (type === "reminder") { item.completed = false; app.data.reminders.push(item); }
    save();
    close();
    render();
    toast(type === "routine" ? editingRoutine ? "Routine updated." : "Routine added." : type === "income" ? "Salary schedule added." : type === "recurring-expense" ? "Recurring expense added." : type === "event" ? "Event added to your calendar." : type === "reminder" ? "Reminder saved." : "Expense saved.");
  });
}
function markDeleted(collection, id) {
  const item = app.data[collection].find(record => record.id === id);
  if (!item) return;
  item.deletedAt = new Date().toISOString();
  item.updatedAt = item.deletedAt;
  save(); render(); toast("Removed.");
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
    if (key === "preferences") {
      const local = left.preferences;
      const remote = right.preferences;
      merged.preferences = !local ? remote : !remote ? local : (local.updatedAt || "") >= (remote.updatedAt || "") ? local : remote;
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
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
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
  const receivedRemoteChanges = JSON.stringify(merged) !== JSON.stringify(app.data);
  const userId = app.session.user?.id;
  if (!userId) throw new Error("The signed-in session has no user ID. Sign in again.");
  const needsWrite = !rows.length || JSON.stringify(merged) !== JSON.stringify(remoteData);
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
    if (!payload.data || !requiredCollections.every(key => Array.isArray(payload.data[key])) || (payload.data.incomes !== undefined && !Array.isArray(payload.data.incomes)) || (payload.data.recurringExpenses !== undefined && !Array.isArray(payload.data.recurringExpenses)) || (payload.data.preferences != null && (typeof payload.data.preferences !== "object" || Array.isArray(payload.data.preferences)))) throw new Error("This file is not a valid Daybook backup.");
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
  localStorage.setItem("daybook.notified.v1", JSON.stringify(app.notificationShown));
}

document.addEventListener("click", async event => {
  const target = event.target.closest("button, [data-export], .import-label");
  if (!target) return;
  if (target.dataset.view) return switchView(target.dataset.view);
  if (target.dataset.go) return switchView(target.dataset.go);
  if (target.hasAttribute("data-dismiss-welcome")) {
    app.settings.homeVisible = { ...homeLayout().visible, welcome: false };
    saveUserPreferences();
    render();
    toast("Welcome card hidden. You can show it again in Customize home.");
    return;
  }
  if (target.dataset.modal) return openModal(target.dataset.modal);
  if (target.dataset.eventDate) return openModal("event", { date: target.dataset.eventDate });
  if (target.dataset.checkRoutine) return toggleRoutine(target.dataset.checkRoutine);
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
  if (target.dataset.deleteReminder) return markDeleted("reminders", target.dataset.deleteReminder);
  if (target.dataset.period) { app.expensePeriod = target.dataset.period; return render(); }
  if (target.dataset.selectDate) { app.selectedDate = target.dataset.selectDate; return render(); }
  if (target.dataset.monthShift !== undefined) {
    const shift = Number(target.dataset.monthShift);
    app.calendarMonth = shift ? new Date(app.calendarMonth.getFullYear(), app.calendarMonth.getMonth() + shift, 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    if (!shift) app.selectedDate = todayISO();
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
  if (event.target.id === "import-file" && event.target.files?.[0]) importData(event.target.files[0]);
});
render();
setInterval(checkNotifications, 30000);
setInterval(() => {
  if (document.visibilityState === "visible") refreshCloud();
}, 60000);
window.addEventListener("online", refreshCloud);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshCloud();
});
if (app.session?.access_token && app.settings.supabaseUrl && app.settings.supabaseKey) {
  setTimeout(refreshCloud, 0);
}
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(error => console.error("Service worker registration failed:", error)));
}
