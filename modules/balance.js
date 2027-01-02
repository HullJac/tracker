(function (global) {
  "use strict";

  const LIFE_AREAS = Object.freeze([
    Object.freeze({ id: "health", label: "Health", icon: "↗", color: "#ff3f91", score: 8, hours: 2.4 }),
    Object.freeze({ id: "family", label: "Family", icon: "⌂", color: "#ff874b", score: 9, hours: 3 }),
    Object.freeze({ id: "money", label: "Money", icon: "$", color: "#ffbf38", score: 7, hours: 0.3 }),
    Object.freeze({ id: "travel", label: "Fun and travel", icon: "➤", color: "#b052ff", score: 7, hours: 2.3 }),
    Object.freeze({ id: "growth", label: "Growth", icon: "▥", color: "#ff62bf", score: 8, hours: 3.3 }),
    Object.freeze({ id: "calm", label: "Calm mind", icon: "≈", color: "#7770ff", score: 5, hours: 1.3 })
  ]);

  function normalizeBalance(stored = {}) {
    const source = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    const scores = { ...(source.scores || {}) };
    const hours = { ...(source.hours || {}) };
    for (const area of LIFE_AREAS) {
      const score = Number(scores[area.id]);
      const weeklyHours = Number(hours[area.id]);
      scores[area.id] = Number.isFinite(score) ? Math.max(1, Math.min(10, score)) : area.score;
      hours[area.id] = Number.isFinite(weeklyHours) ? Math.max(0, weeklyHours) : area.hours;
    }
    const boundedNumber = (value, fallback, max) => {
      const number = Number(value);
      return Number.isFinite(number) ? Math.max(0, Math.min(max, number)) : fallback;
    };
    return {
      ...source,
      scores,
      hours,
      sleep: boundedNumber(source.sleep, 7.5, 24),
      work: boundedNumber(source.work, 40, 168),
      fixed: boundedNumber(source.fixed, 35, 168)
    };
  }

  global.DaybookBalance = Object.freeze({ LIFE_AREAS, normalizeBalance });
})(typeof window === "undefined" ? globalThis : window);
