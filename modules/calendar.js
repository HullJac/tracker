(function (global) {
  "use strict";

  function parseDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day, 12);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  function localDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function calendarRange(mode, value) {
    const date = parseDate(value) || new Date();
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    if (mode === "day") {
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      return { start: localDate(start), end: localDate(end) };
    }
    if (mode === "week") {
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      return { start: localDate(start), end: localDate(end) };
    }
    if (mode === "year") {
      return { start: `${date.getFullYear()}-01-01`, end: `${date.getFullYear() + 1}-01-01` };
    }
    return {
      start: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`,
      end: `${date.getFullYear() + (date.getMonth() === 11 ? 1 : 0)}-${String((date.getMonth() + 1) % 12 + 1).padStart(2, "0")}-01`
    };
  }

  function shiftCalendarDate(value, mode, amount) {
    const date = parseDate(value) || new Date();
    const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    if (mode === "day") shifted.setDate(shifted.getDate() + amount);
    else if (mode === "week") shifted.setDate(shifted.getDate() + amount * 7);
    else if (mode === "year") {
      const day = shifted.getDate();
      const month = shifted.getMonth();
      shifted.setDate(1);
      shifted.setFullYear(shifted.getFullYear() + amount);
      shifted.setMonth(month);
      shifted.setDate(Math.min(day, new Date(shifted.getFullYear(), month + 1, 0).getDate()));
    }
    else {
      const day = shifted.getDate();
      shifted.setDate(1);
      shifted.setMonth(shifted.getMonth() + amount);
      shifted.setDate(Math.min(day, new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate()));
    }
    return localDate(shifted);
  }

  function dayDifference(left, right) {
    const a = Date.UTC(left.getFullYear(), left.getMonth(), left.getDate());
    const b = Date.UTC(right.getFullYear(), right.getMonth(), right.getDate());
    return Math.round((a - b) / 86400000);
  }

  function recurringOccurrences(records, startValue, endValue) {
    const rangeStart = parseDate(startValue);
    const rangeEnd = parseDate(endValue);
    if (!rangeStart || !rangeEnd || rangeStart >= rangeEnd) return [];
    const result = [];
    for (const record of records) {
      const anchor = parseDate(record.date);
      if (!anchor || !["daily", "weekly", "monthly", "yearly"].includes(record.frequency)) continue;
      const until = parseDate(record.endDate);
      let current = new Date(Math.max(anchor.getTime(), rangeStart.getTime()));
      for (; current < rangeEnd; current.setDate(current.getDate() + 1)) {
        if (until && current > until) break;
        const offset = dayDifference(current, anchor);
        const matches = record.frequency === "daily"
          || (record.frequency === "weekly" && offset % 7 === 0)
          || (record.frequency === "monthly" && current.getDate() === Math.min(anchor.getDate(), new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate()))
          || (record.frequency === "yearly" && current.getMonth() === anchor.getMonth() && current.getDate() === Math.min(anchor.getDate(), new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate()));
        if (matches) result.push({ ...record, date: localDate(current), occurrenceDate: localDate(current) });
      }
    }
    return result;
  }

  global.DaybookCalendar = Object.freeze({ calendarRange, shiftCalendarDate, recurringOccurrences });
})(typeof window === "undefined" ? globalThis : window);
