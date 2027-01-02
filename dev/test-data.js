(() => {
  const DATA_KEY = "daybook.data.v1";
  const SETTINGS_KEY = "daybook.settings.v1";
  const SESSION_KEY = "daybook.session.v1";
  const DEMO_PREFIX = "demo-";
  const collectionNames = ["expenses", "incomes", "recurringExpenses", "routines", "routineLogs", "events", "reminders", "goals"];

  function dateOffset(days) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function readData() {
    const stored = localStorage.getItem(DATA_KEY);
    if (!stored) return {};
    const data = JSON.parse(stored);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Daybook local data is not a valid object; no changes were made.");
    }
    return data;
  }

  function requireSignedOut() {
    if (localStorage.getItem(SESSION_KEY)) {
      throw new Error("Sign out of Daybook before using local test data so fixtures are not synced to your account.");
    }
  }

  function fixtureData() {
    const updatedAt = new Date().toISOString();
    const today = dateOffset(0);
    const walkDays = [1, 3, 5];
    const weekendDays = [0, 6];
    const routines = [
      { id: "demo-routine-walk", name: "Take a walk", frequency: "weekly", weekDays: walkDays, updatedAt },
      { id: "demo-routine-reading", name: "Read for 20 minutes", frequency: "monthly", monthlyTarget: 12, updatedAt },
      { id: "demo-routine-tidy", name: "Tidy up", frequency: "weekly", weekDays: weekendDays, updatedAt }
    ];
    const routineLogs = [];
    for (let offset = 0; offset < 30; offset++) {
      const occurrence = dateOffset(-offset);
      const weekday = new Date(`${occurrence}T12:00:00`).getDay();
      if (walkDays.includes(weekday) && offset % 4 !== 0) {
        routineLogs.push({ id: `demo-log-walk-${offset}`, routineId: "demo-routine-walk", occurrence, completed: true, updatedAt });
      }
      if (offset % 3 === 0) {
        routineLogs.push({ id: `demo-log-reading-${offset}`, routineId: "demo-routine-reading", occurrence, completed: true, updatedAt });
      }
      if (weekendDays.includes(weekday) && offset % 2 === 0) {
        routineLogs.push({ id: `demo-log-tidy-${offset}`, routineId: "demo-routine-tidy", occurrence, completed: true, updatedAt });
      }
    }

    return {
      expenses: [
        { id: "demo-expense-groceries", title: "Groceries", amount: 86.42, category: "Food", date: dateOffset(-2), updatedAt },
        { id: "demo-expense-transit", title: "Transit pass", amount: 32, category: "Transport", date: dateOffset(-5), updatedAt },
        { id: "demo-expense-coffee", title: "Coffee and lunch", amount: 19.75, category: "Food", date: dateOffset(-1), updatedAt }
      ],
      incomes: [
        { id: "demo-income-salary", title: "Demo salary", amount: 4800, frequency: "monthly", monthlyTiming: "end", nextPayDate: today, updatedAt }
      ],
      recurringExpenses: [
        { id: "demo-recurring-rent", title: "Rent", amount: 1550, category: "Home", frequency: "monthly", monthlyTiming: "end", nextDueDate: today, updatedAt },
        { id: "demo-recurring-phone", title: "Phone plan", amount: 48, category: "Utilities", frequency: "monthly", monthlyTiming: "start", nextDueDate: today, updatedAt },
        { id: "demo-recurring-gym", title: "Gym membership", amount: 18, category: "Health", frequency: "weekly", nextDueDate: today, updatedAt }
      ],
      routines,
      routineLogs,
      events: [
        { id: "demo-event-checkup", title: "Annual checkup", date: dateOffset(1), time: "09:30", location: "Clinic", notes: "Bring insurance card", updatedAt },
        { id: "demo-event-dinner", title: "Dinner with friends", date: dateOffset(4), time: "18:00", location: "Downtown", notes: "", updatedAt }
      ],
      reminders: [
        { id: "demo-reminder-parcel", title: "Pick up a parcel", dueDate: dateOffset(1), dueTime: "", notes: "Bring the pickup code", completed: false, updatedAt },
        { id: "demo-reminder-water", title: "Water the plants", dueDate: dateOffset(0), dueTime: "", notes: "", completed: false, updatedAt }
      ],
      goals: [
        { id: "demo-goal-run", area: "health", title: "Run a half marathon", dueDate: dateOffset(290), unit: "%", target: 100, current: 10, nudge: "Two more easy runs will help you build momentum.", updatedAt, activities: [
          { id: "demo-goal-run-easy", title: "Easy run you can talk through", minutes: 35, cadence: "weekly", logs: [] },
          { id: "demo-goal-run-stretch", title: "Stretch before bed", minutes: 10, cadence: "daily", logs: [] }
        ] },
        { id: "demo-goal-books", area: "growth", title: "Read 24 books", dueDate: dateOffset(365), unit: "books", target: 24, current: 2, updatedAt, activities: [
          { id: "demo-goal-books-read", title: "Read 18 pages", minutes: 27, cadence: "daily", logs: [] }
        ] }
      ]
    };
  }

  function seed() {
    requireSignedOut();
    const data = readData();
    const fixtures = fixtureData();
    for (const name of collectionNames) {
      const existing = Array.isArray(data[name]) ? data[name] : [];
      data[name] = [...existing.filter(item => !String(item.id || "").startsWith(DEMO_PREFIX)), ...fixtures[name]];
    }
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
    console.info("Daybook demo data saved locally. Reloading the app.");
    window.location.reload();
  }

  function clearDemoData() {
    requireSignedOut();
    const data = readData();
    let removed = 0;
    for (const name of collectionNames) {
      const existing = Array.isArray(data[name]) ? data[name] : [];
      data[name] = existing.filter(item => {
        const isDemoRecord = String(item.id || "").startsWith(DEMO_PREFIX);
        if (isDemoRecord) removed++;
        return !isDemoRecord;
      });
    }
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
    console.info(`Removed ${removed} demo records. Reloading the app.`);
    window.location.reload();
  }

  function clearLocalData() {
    const confirmed = window.confirm("Delete all local Daybook data, settings, and sign-in state from this browser? Export a backup first if you may need it. This does not delete Supabase cloud data.");
    if (!confirmed) return false;
    for (const key of [DATA_KEY, SETTINGS_KEY, SESSION_KEY, "daybook.notified.v1"]) localStorage.removeItem(key);
    console.info("Local Daybook data cleared. Reloading the app.");
    window.location.reload();
    return true;
  }

  window.daybookTestData = Object.freeze({ seed, clearDemoData, clearLocalData });
})();
