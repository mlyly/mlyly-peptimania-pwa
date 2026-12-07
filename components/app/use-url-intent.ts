"use client";

import * as React from "react";

const INTENT_EVENT = "peptimania:intent";

/**
 * Triggers an intent on the page that is already open (e.g. the "Log" tab
 * pressed while on Dose Log), where a same-URL navigation would not.
 */
export function requestUrlIntent(param: string): void {
    window.dispatchEvent(new CustomEvent<string>(INTENT_EVENT, {detail: param}));
}

/**
 * One-shot URL intent such as `/dose-logs?new=1` (used by the quick "Log"
 * tab and dashboard shortcuts). Once `ready`, calls `handler` with the
 * query parameters if `param` is present, then strips the query from the URL
 * (history.replaceState, which Next's router observes) so a reload or a back
 * navigation does not re-trigger it.
 *
 * Reads `window.location` instead of `useSearchParams` so statically
 * prerendered pages need no Suspense boundary. `requestUrlIntent(param)`
 * re-triggers it while the page stays mounted.
 */
export function useUrlIntent(
    param: string,
    ready: boolean,
    handler: (params: URLSearchParams) => void
): void {
    const handled = React.useRef(false);
    const handlerRef = React.useRef(handler);
    React.useEffect(() => {
        handlerRef.current = handler;
    });

    React.useEffect(() => {
        if (!ready || handled.current) return;
        const params = new URLSearchParams(window.location.search);
        if (!params.has(param)) return;
        handled.current = true;
        window.history.replaceState(window.history.state, "", window.location.pathname);
        handlerRef.current(params);
    }, [param, ready]);

    React.useEffect(() => {
        if (!ready) return;
        const onIntent = (event: Event) => {
            if ((event as CustomEvent<string>).detail === param) {
                handlerRef.current(new URLSearchParams([[param, "1"]]));
            }
        };
        window.addEventListener(INTENT_EVENT, onIntent);
        return () => window.removeEventListener(INTENT_EVENT, onIntent);
    }, [param, ready]);
}
