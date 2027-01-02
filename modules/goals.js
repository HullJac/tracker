(function (global) {
  "use strict";

  const { LIFE_AREAS } = global.DaybookBalance;
  const { todayISO, localDate } = global.DaybookDates;
  const GOAL_UNITS = Object.freeze({ health: "%", money: "$", growth: "books", family: "dinners", travel: "places", calm: "hours" });
  const GOAL_LABELS = Object.freeze(Object.fromEntries(LIFE_AREAS.map(area => [area.id, area.label])));
  const GOAL_COLORS = Object.freeze(Object.fromEntries(LIFE_AREAS.map(area => [area.id, area.color])));

  function goalActivityKey(date, cadence = "daily") {
    if (cadence !== "weekly") return date;
    const monday = new Date(`${date}T12:00:00`);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return `week:${localDate(monday)}`;
  }

  function goalActivityDone(activity, date = todayISO()) {
    return Array.isArray(activity.logs) && activity.logs.includes(goalActivityKey(date, activity.cadence));
  }

  function goalProgress(goal) {
    const target = Number(goal.target);
    const current = Number(goal.current);
    const ratio = (Number.isFinite(current) ? current : 0) / (Number.isFinite(target) && target > 0 ? target : 1);
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  }

  function goalDaysRemaining(goal, date = todayISO()) {
    if (!goal.dueDate) return null;
    const due = new Date(`${goal.dueDate}T12:00:00`);
    const current = new Date(`${date}T12:00:00`);
    if (Number.isNaN(due.getTime()) || Number.isNaN(current.getTime())) return null;
    return Math.ceil((due - current) / 86400000);
  }

  global.DaybookGoals = Object.freeze({ GOAL_UNITS, GOAL_LABELS, GOAL_COLORS, goalActivityKey, goalActivityDone, goalProgress, goalDaysRemaining });
})(typeof window === "undefined" ? globalThis : window);
