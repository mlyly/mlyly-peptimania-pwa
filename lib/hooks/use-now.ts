"use client";

import * as React from "react";

/** Default refresh cadence for `useNow` (ms). */
export const NOW_TICK_MS = 30_000;

/**
 * The current time, kept fresh while the page is open.
 *
 * Ticks every `intervalMs` and also refreshes immediately when the page
 * becomes visible again or regains focus. Installed PWAs are often resumed
 * from the background hours or days later, so a once-per-mount `new Date()`
 * leaves "today", due/overdue states and the recent-site window stale.
 */
export function useNow(intervalMs: number = NOW_TICK_MS): Date {
    const [now, setNow] = React.useState(() => new Date());
    React.useEffect(() => {
        const refresh = () => setNow(new Date());
        const onVisibility = () => {
            if (document.visibilityState === "visible") refresh();
        };
        const timer = window.setInterval(refresh, intervalMs);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", refresh);
        window.addEventListener("pageshow", refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", refresh);
            window.removeEventListener("pageshow", refresh);
        };
    }, [intervalMs]);
    return now;
}
