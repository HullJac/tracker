const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const modulesPath = path.join(__dirname, "..", "modules");
let testsRun = 0;

function test(name, run) {
  run();
  testsRun++;
  console.log(`ok ${testsRun} - ${name}`);
}

function loadModules(names, window = {}) {
  window.localStorage ||= {
    values: new Map(),
    getItem(key) { return this.values.get(key) ?? null; },
    setItem(key, value) { this.values.set(key, String(value)); },
    removeItem(key) { this.values.delete(key); }
  };
  window.crypto ||= { randomUUID: () => "test-id" };
  const context = vm.createContext({ window, globalThis: window });
  for (const name of names) {
    vm.runInContext(fs.readFileSync(path.join(modulesPath, name), "utf8"), context, { filename: name });
  }
  return window;
}

test("shared controls escape imported IDs, labels, and additional data", () => {
  const { DaybookComponents } = loadModules(["components.js"]);
  const markup = DaybookComponents.checkButton({
    action: "toggle-reminder",
    id: 'x" onclick="alert(1)',
    label: "<Complete>",
    data: { "activity-id": '" onmouseover="alert(1)' }
  });

  assert.match(markup, /data-toggle-reminder="x&quot; onclick=&quot;alert\(1\)"/);
  assert.match(markup, /data-activity-id="&quot; onmouseover=&quot;alert\(1\)"/);
  assert.match(markup, /aria-label="&lt;Complete&gt;"/);
  assert.throws(() => DaybookComponents.checkButton({ action: "bad action", id: "1", label: "test" }), /Invalid control action/);
});

test("date labels safely display invalid imported date and time strings", () => {
  const { DaybookDates } = loadModules(["components.js", "dates.js"]);

  assert.equal(DaybookDates.dateLabel('<img src=x onerror="alert(1)">'), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.match(DaybookDates.dateTimeLabel("2026-12-31", '" onmouseover="alert(1)'), /&quot; onmouseover=&quot;alert\(1\)/);
});

test("store helpers merge defaults, recover from malformed JSON, and persist state", () => {
  const window = loadModules(["store.js"]);
  const { DaybookStore } = window;

  window.localStorage.setItem(DaybookStore.KEYS.data, JSON.stringify({ expenses: [{ id: "a" }] }));
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookStore.loadData())).expenses, [{ id: "a" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookStore.loadData())).recurringEvents, []);
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookStore.loadData())).goals, []);

  window.localStorage.setItem(DaybookStore.KEYS.data, "{invalid");
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookStore.loadData())).expenses, []);
  DaybookStore.saveData({ expenses: [] }, { currency: "USD" });
  DaybookStore.saveSession({ access_token: "token" });
  DaybookStore.saveNotifications({ "reminder:a": true });
  assert.equal(DaybookStore.loadJson(DaybookStore.KEYS.session, null).access_token, "token");
  assert.equal(DaybookStore.loadJson(DaybookStore.KEYS.notifications, {})["reminder:a"], true);
  assert.equal(DaybookStore.makeId(), "test-id");
});

test("goal and balance domain helpers clamp values and calculate activity cadence", () => {
  const { DaybookBalance, DaybookGoals } = loadModules(["components.js", "dates.js", "balance.js", "goals.js"]);
  const balance = DaybookBalance.normalizeBalance({ scores: { health: 99 }, hours: { health: -4 }, sleep: 30 });
  assert.equal(balance.scores.health, 10);
  assert.equal(balance.hours.health, 0);
  assert.equal(balance.sleep, 24);
  assert.equal(DaybookGoals.goalProgress({ current: 20, target: 10 }), 100);
  assert.equal(DaybookGoals.goalActivityKey("2026-12-30", "weekly"), "week:2026-12-28");
});

test("calendar views calculate correct day, week, month, and year ranges", () => {
  const { DaybookCalendar } = loadModules(["calendar.js"]);
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookCalendar.calendarRange("day", "2026-12-31"))), { start: "2026-12-31", end: "2027-01-01" });
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookCalendar.calendarRange("week", "2026-12-31"))), { start: "2026-12-28", end: "2027-01-04" });
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookCalendar.calendarRange("month", "2026-12-31"))), { start: "2026-12-01", end: "2027-01-01" });
  assert.deepEqual(JSON.parse(JSON.stringify(DaybookCalendar.calendarRange("year", "2026-12-31"))), { start: "2026-01-01", end: "2027-01-01" });
  assert.equal(DaybookCalendar.shiftCalendarDate("2026-01-31", "month", 1), "2026-02-28");
  assert.equal(DaybookCalendar.shiftCalendarDate("2024-02-29", "year", 1), "2025-02-28");
});

test("recurring calendar events expand only matching dates and respect end dates", () => {
  const { DaybookCalendar } = loadModules(["calendar.js"]);
  const weekly = {
    id: "weekly",
    date: "2026-12-02",
    endDate: "2026-12-23",
    frequency: "weekly",
    title: "Weekly"
  };
  const monthly = { id: "monthly", date: "2026-12-31", frequency: "monthly", title: "Month end" };
  const occurrences = DaybookCalendar.recurringOccurrences([weekly, monthly], "2026-12-01", "2027-01-01");
  assert.deepEqual(JSON.parse(JSON.stringify(occurrences.map(item => `${item.id}:${item.occurrenceDate}`))), [
    "weekly:2026-12-02",
    "weekly:2026-12-09",
    "weekly:2026-12-16",
    "weekly:2026-12-23",
    "monthly:2026-12-31"
  ]);
  const leapYear = DaybookCalendar.recurringOccurrences(
    [{ id: "leap", date: "2024-02-29", frequency: "yearly", title: "Leap day" }],
    "2025-01-01",
    "2026-01-01"
  );
  assert.deepEqual(JSON.parse(JSON.stringify(leapYear.map(item => item.occurrenceDate))), ["2025-02-28"]);
});

console.log(`${testsRun} module tests passed`);
