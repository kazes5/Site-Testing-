"use client";

// Theme preference: system (follow prefers-color-scheme) / light / dark.
// - light/dark set data-theme on <html>; system removes it (globals.css then follows the OS).
// - Remembered in localStorage under THEME_KEY; every access is wrapped in try/catch
//   (private windows and blocked storage throw).
// - Applied before first paint by THEME_INIT_SCRIPT, inlined in the layout <head>, so a stored
//   theme never flashes. This control only reads the stored value after mount.
import { useEffect, useState } from "react";

export const THEME_KEY = "se-theme";
export type ThemePref = "system" | "light" | "dark";

/** Runs in <head> before the body is parsed. Keep it tiny and dependency-free. */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t);}catch(e){}})();`;

function readPref(): ThemePref {
  try {
    const t = window.localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function applyPref(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
}

function storePref(pref: ThemePref) {
  try {
    if (pref === "system") window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage unavailable: the choice lasts for this page view only */
  }
}

export default function ThemeToggle() {
  // The server can't know the stored value; render "system" and correct it after mount.
  const [pref, setPref] = useState<ThemePref>("system");

  useEffect(() => {
    setPref(readPref());
    // Keep other tabs in sync.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== THEME_KEY) return;
      const next = readPref();
      applyPref(next);
      setPref(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return (
    <div className="theme-toggle">
      <label htmlFor="theme-select">Theme</label>
      <select
        id="theme-select"
        value={pref}
        onChange={(e) => {
          const next = e.target.value as ThemePref;
          setPref(next);
          applyPref(next);
          storePref(next);
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  );
}
