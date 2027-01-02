(function (global) {
  "use strict";

  function escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function classNames(value) {
    const names = String(value).split(/\s+/).filter(Boolean);
    if (names.some(name => !/^[a-z][a-z0-9_-]*$/i.test(name))) throw new TypeError("Invalid component class name.");
    return names.join(" ");
  }

  function dataAttributes(action, id, additional = {}) {
    const attributes = { [`data-${action}`]: id };
    for (const [name, value] of Object.entries(additional)) {
      if (!/^[a-z][a-z0-9-]*$/i.test(name)) throw new TypeError("Invalid data attribute name.");
      attributes[`data-${name}`] = value;
    }
    return Object.entries(attributes)
      .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
      .join(" ");
  }

  function checkButton({ action, id, checked = false, label, data = {}, className = "check-button" }) {
    if (!/^[a-z][a-z0-9-]*$/i.test(action)) throw new TypeError("Invalid control action.");
    const classes = classNames(`${className} ${checked ? "checked" : ""}`);
    return `<button type="button" class="${classes}" ${dataAttributes(action, id, data)} aria-label="${escapeHtml(label)}">${checked ? "✓" : ""}</button>`;
  }

  function iconActionButton({ action, id, label, className = "habit-delete", icon = "×", data = {} }) {
    if (!/^[a-z][a-z0-9-]*$/i.test(action)) throw new TypeError("Invalid control action.");
    return `<button type="button" class="${classNames(className)}" ${dataAttributes(action, id, data)} aria-label="${escapeHtml(label)}">${escapeHtml(icon)}</button>`;
  }

  function progressFill(value, color = "") {
    const percent = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Math.round(Number(value)))) : 0;
    if (color && !/^#[\da-f]{3,8}$/i.test(color)) throw new TypeError("Invalid progress color.");
    return `<span style="width:${percent}%;${color ? `background:${color};` : ""}"></span>`;
  }

  function emptyState(title, description = "") {
    return `<div class="empty-state">${title ? `<strong>${escapeHtml(title)}</strong>` : ""}${escapeHtml(description)}</div>`;
  }

  function sectionHeader(title, meta = "", actionHtml = "") {
    return `<div class="section-header"><div><h2 class="section-title">${escapeHtml(title)}</h2>${meta ? `<span class="section-meta">${escapeHtml(meta)}</span>` : ""}</div>${actionHtml}</div>`;
  }

  function pageHeading(kicker, title, description, actionsHtml = "") {
    return `<div class="page-heading"><div><p class="eyebrow">${escapeHtml(kicker)}</p><h1>${escapeHtml(title)}</h1><p class="subheading">${escapeHtml(description)}</p></div>${actionsHtml ? `<div class="toolbar">${actionsHtml}</div>` : ""}</div>`;
  }

  global.DaybookComponents = Object.freeze({
    escapeHtml,
    checkButton,
    iconActionButton,
    progressFill,
    emptyState,
    sectionHeader,
    pageHeading
  });
})(typeof window === "undefined" ? globalThis : window);
