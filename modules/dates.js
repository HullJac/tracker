(function (global) {
  "use strict";

  const { escapeHtml } = global.DaybookComponents;

  function todayISO() {
    const date = new Date();
    return localDate(date);
  }

  function localDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function dateLabel(value, options = { month: "short", day: "numeric" }) {
    if (!value) return "";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? escapeHtml(value) : escapeHtml(date.toLocaleDateString(undefined, options));
  }

  function dateTimeLabel(date, time) {
    if (!date) return "";
    return `${dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}${time ? ` · ${escapeHtml(time)}` : ""}`;
  }

  global.DaybookDates = Object.freeze({ todayISO, localDate, dateLabel, dateTimeLabel });
})(typeof window === "undefined" ? globalThis : window);
