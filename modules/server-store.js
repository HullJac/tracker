(function (global) {
  "use strict";

  async function readResponse(response) {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new Error("The Daybook server returned an invalid response.");
    }
  }

  async function getState() {
    const response = await fetch("/api/state", { headers: { Accept: "application/json" } });
    if (response.status === 404) return null;
    const state = await readResponse(response);
    if (!response.ok) throw new Error(state.error || `Could not load the NAS database (${response.status}).`);
    return state;
  }

  async function initialize(data, settings) {
    const response = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ data, settings })
    });
    const state = await readResponse(response);
    if (!response.ok) throw new Error(state.error || `Could not initialize the NAS database (${response.status}).`);
    return state;
  }

  async function save(data, settings) {
    const response = await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ data, settings })
    });
    const state = await readResponse(response);
    if (!response.ok) throw new Error(state.error || `Could not save to the NAS database (${response.status}).`);
    return state;
  }

  global.DaybookServerStore = Object.freeze({ getState, initialize, save });
})(typeof window === "undefined" ? globalThis : window);
