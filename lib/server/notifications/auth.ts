/**
 * Bearer authentication for subscription mutations.
 *
 * The raw token is returned once at registration; only its SHA-256 hash is
 * stored. Comparison is constant-time (see `db.authenticateSubscription`).
 */
import type {SubscriptionRow} from "./db";
import {getNotificationServerConfig} from "./config";
import {authenticateSubscription} from "./db";

export function bearerToken(request: Request): string | null {
    const header = request.headers.get("authorization");
    if (!header) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    return match ? match[1] : null;
}

export function authenticate(
    request: Request,
    subscriptionId: string
): SubscriptionRow | null {
    const token = bearerToken(request);
    if (!token) return null;
    return authenticateSubscription(subscriptionId, token);
}

/**
 * Client IP for coarse rate limiting only — never logged or stored.
 *
 * Each trusted reverse proxy appends the address it received the request
 * from to `X-Forwarded-For`, so with `trustedHops` proxies in front of the
 * app the real client is the `trustedHops`-th address from the end. Anything
 * before that was supplied by the caller and must not be trusted, otherwise
 * a caller could rotate its rate-limit bucket at will. Configure the count
 * with `NOTIFICATIONS_TRUSTED_PROXY_HOPS` (default 1 — one proxy such as
 * Traefik; 2 for e.g. Cloudflare → Traefik; 0 when nothing sits in front, in
 * which case forwarding headers are ignored and all callers share one bucket).
 * If the header has fewer hops than configured, the earliest one is used.
 */
export function clientIp(
    request: Request,
    trustedHops: number = getNotificationServerConfig().trustedProxyHops
): string {
    if (trustedHops <= 0) return "direct";
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
        const hops = forwarded
            .split(",")
            .map((hop) => hop.trim())
            .filter(Boolean);
        if (hops.length > 0) return hops[Math.max(0, hops.length - trustedHops)];
    }
    return request.headers.get("x-real-ip")?.trim() || "unknown";
}
