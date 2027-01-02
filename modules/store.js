(function (global) {
  "use strict";

  const KEYS = Object.freeze({
    data: "daybook.data.v1",
    settings: "daybook.settings.v1",
    session: "daybook.session.v1",
    notifications: "daybook.notified.v1"
  });
  const DEFAULT_SETTINGS = Object.freeze({ supabaseUrl: "", supabaseKey: "", currency: "USD" });

  function emptyData() {
    return {
      expenses: [],
      incomes: [],
      recurringExpenses: [],
      routines: [],
      routineLogs: [],
      events: [],
      recurringEvents: [],
      reminders: [],
      goals: [],
      balance: { scores: {}, hours: {}, sleep: 7.5, work: 40, fixed: 35, updatedAt: "" },
      preferences: null
    };
  }

  function loadJson(key, fallback) {
    try {
      const value = JSON.parse(global.localStorage.getItem(key));
      return value && typeof value === "object" ? value : fallback;
    } catch {
      return fallback;
    }
  }

  function loadData() {
    const saved = loadJson(KEYS.data, {});
    return { ...emptyData(), ...(!Array.isArray(saved) ? saved : {}) };
  }

  function loadSettings() {
    return { ...DEFAULT_SETTINGS, ...loadJson(KEYS.settings, {}) };
  }

  function saveData(data, settings) {
    global.localStorage.setItem(KEYS.data, JSON.stringify(data));
    global.localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  }

  function saveSession(session) {
    if (session) global.localStorage.setItem(KEYS.session, JSON.stringify(session));
    else global.localStorage.removeItem(KEYS.session);
  }

  function saveNotifications(notifications) {
    global.localStorage.setItem(KEYS.notifications, JSON.stringify(notifications));
  }

  function makeId() {
    return global.crypto?.randomUUID ? global.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  global.DaybookStore = Object.freeze({
    KEYS,
    emptyData,
    loadJson,
    loadData,
    loadSettings,
    saveData,
    saveSession,
    saveNotifications,
    makeId
  });
})(typeof window === "undefined" ? globalThis : window);
