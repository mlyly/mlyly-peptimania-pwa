/**
 * Zod entry point for client-side schemas.
 *
 * Zod's JIT probes `new Function("")` on first use. The app's
 * Content-Security-Policy deliberately omits `'unsafe-eval'` (see
 * `next.config.ts`), so the probe would throw — Zod falls back silently, but
 * the browser still reports a CSP violation. `jitless` skips the probe.
 * Import `z` from here, not from "zod", so the config runs before any schema
 * is built.
 */
import {z} from "zod";

z.config({jitless: true});

export {z};
