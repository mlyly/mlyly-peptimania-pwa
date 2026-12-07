/**
 * Colour-scheme preference. Kept in LocalStorage (AGENTS.md §2.1: lightweight
 * UI preferences) rather than the IndexedDB settings store because it must be
 * readable synchronously before first paint — see `THEME_INIT_SCRIPT`.
 */
export type ThemePreference = "system" | "light" | "dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];

export const THEME_STORAGE_KEY = "peptimania.theme";

/** Fired on `window` after the preference changes (same tab). */
export const THEME_CHANGE_EVENT = "peptimania:theme";

export function readThemePreference(): ThemePreference {
    try {
        const value = window.localStorage.getItem(THEME_STORAGE_KEY);
        return value === "light" || value === "dark" ? value : "system";
    } catch {
        return "system";
    }
}

export function writeThemePreference(preference: ThemePreference): void {
    try {
        if (preference === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
        else window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
        /* private mode / quota — applies for this session only. */
    }
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, {detail: preference}));
}

/**
 * Inline <head> script: applies the stored preference (or the OS scheme)
 * before first paint, then follows OS changes while on "system" and
 * in-app changes via THEME_CHANGE_EVENT / other tabs via `storage`.
 */
export const THEME_INIT_SCRIPT = `
(function () {
  var KEY = ${JSON.stringify(THEME_STORAGE_KEY)};
  var root = document.documentElement;
  var mql = window.matchMedia("(prefers-color-scheme: dark)");
  function pref() {
    try { var v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; }
    catch (e) { return "system"; }
  }
  function apply() {
    var p = pref();
    var dark = p === "dark" || (p === "system" && mql.matches);
    root.classList.toggle("dark", dark);
    root.style.colorScheme = dark ? "dark" : "light";
    // Browser/PWA chrome follows the chosen scheme, not just the OS one.
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", dark ? "#0a0a0a" : "#ffffff");
  }
  apply();
  // theme-color metas are parsed after this <head> script; re-apply once ready.
  document.addEventListener("DOMContentLoaded", apply);
  mql.addEventListener("change", apply);
  window.addEventListener(${JSON.stringify(THEME_CHANGE_EVENT)}, apply);
  window.addEventListener("storage", function (e) { if (e.key === KEY) apply(); });
})();
`;
