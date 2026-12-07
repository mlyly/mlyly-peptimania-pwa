/**
 * Push-endpoint allowlist.
 *
 * Registration is unauthenticated, and the relay makes outbound HTTPS
 * requests to whatever endpoint a subscription carries. Accepting any URL
 * would let a caller point the server at internal services (SSRF) or at a
 * host that never answers. Only the browser push services are accepted;
 * `NOTIFICATIONS_EXTRA_PUSH_HOSTS` can add more.
 */
import {getNotificationServerConfig} from "./config";

/** Push services used by current browsers. Each entry also matches its subdomains. */
export const BUILT_IN_PUSH_HOSTS: readonly string[] = [
    // Chrome, Edge (Chromium on Android), Opera, Brave, Samsung Internet …
    "fcm.googleapis.com",
    "android.googleapis.com",
    // Firefox
    "push.services.mozilla.com",
    // Safari (macOS / iOS 16.4+): web.push.apple.com
    "push.apple.com",
    // Edge on Windows: wns2-*.notify.windows.com
    "notify.windows.com",
];

function hostMatches(hostname: string, allowed: string): boolean {
    return hostname === allowed || hostname.endsWith(`.${allowed}`);
}

/** True when `endpoint` is an HTTPS URL on an allowed push-service host. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        return false;
    }
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const allowed = [...BUILT_IN_PUSH_HOSTS, ...getNotificationServerConfig().extraPushHosts];
    return allowed.some((entry) => hostMatches(hostname, entry));
}
