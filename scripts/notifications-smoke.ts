/**
 * Smoke test for the notification relay contract and the pure client helpers,
 * runnable in Node via tsx (no browser, no network):
 *
 *   npx tsx scripts/notifications-smoke.ts
 *
 * Exercises: consent gating, snooze re-arming of already-sent reminders,
 * attempt counting and retry/failed classification, idempotent DELETE, the
 * generic payload contents, override retention and the 500-entry cap; removal
 * of past-due reminders once their dose is logged, endpoint takeover
 * protection, the push-service allowlist and the push request timeout.
 */
import {createECDH, randomBytes} from "node:crypto";
import {rmSync} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import * as webpush from "web-push";

import {NOTIFICATIONS_CONSENT_VERSION} from "../lib/notifications/consent";
import {pruneOverrides} from "../lib/notifications/overrides";
import {settingDefinition} from "../lib/settings/definitions";
import {
    authenticateAnySubscription,
    authenticateSubscription,
    claimDueReminders,
    closeNotificationDatabase,
    markReminderFailed,
    markReminderRetry,
    getSubscription,
    markReminderSent,
    pruneNotificationData,
    replaceReminders,
    upsertSubscription,
} from "../lib/server/notifications/db";
import {clientIp} from "../lib/server/notifications/auth";
import {BodyTooLargeError, InvalidJsonError, readJsonBody} from "../lib/server/notifications/body";
import {isAllowedPushEndpoint} from "../lib/server/notifications/endpoints";
import {buildReminderPayload, type PushPayload} from "../lib/server/notifications/push";
import {
    createSubscription,
    deleteSubscription,
    processDueReminders,
    RelayError,
    updateSubscription,
} from "../lib/server/notifications/service";

const dbPath = path.join(os.tmpdir(), `peptimania-notifications-smoke-${process.pid}.sqlite`);
for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, {force: true});

const vapid = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
process.env.NOTIFICATIONS_DB_PATH = dbPath;
process.env.NOTIFICATIONS_SCHEDULER = "0";
// Loopback stands in for a push service in the transport tests below.
process.env.NOTIFICATIONS_EXTRA_PUSH_HOSTS = "127.0.0.1";
process.env.NOTIFICATIONS_PUSH_TIMEOUT_MS = "300";

let failed = false;

function check(label: string, condition: boolean) {
    if (condition) {
        console.log(`✓ ${label}`);
    } else {
        console.error(`✗ ${label}`);
        failed = true;
    }
}

const MINUTE = 60_000;

/** A push subscription with real P-256 / auth key material so web-push can encrypt. */
function newSubscription(endpoint: string) {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return {
        endpoint,
        keys: {
            p256dh: ecdh.getPublicKey().toString("base64url"),
            auth: randomBytes(16).toString("base64url"),
        },
    };
}

async function main(): Promise<void> {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();

    const client = {timezone: "UTC"};
    const preferences = {detailLevel: "generic" as const, leadMinutes: 0};
    const consent = {version: NOTIFICATIONS_CONSENT_VERSION, acceptedAt: iso(now)};
    const subscription = newSubscription("https://fcm.googleapis.com/fcm/send/smoke-main");
    const KEY = "sched-1@2026-11-14";

    // Consent gate: a sync carrying an outdated disclosure version is refused.
    try {
        createSubscription({
            subscription,
            client,
            preferences,
            consent: {version: "outdated", acceptedAt: iso(now)},
            reminders: [],
        } as never);
        check("outdated consent is rejected", false);
    } catch (error) {
        check(
            "outdated consent is rejected",
            error instanceof RelayError && error.code === "consent-outdated"
        );
    }

    const created = createSubscription({
        subscription,
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: KEY, dueAt: iso(now - MINUTE)}],
    } as never);

    const [first] = claimDueReminders(10, new Date(now));
    check("first claim is attempt 1", first?.attempts === 1);
    markReminderSent(first.id, new Date(now));

    // Re-syncing the same instant must not re-arm a delivered reminder.
    updateSubscription(created.subscriptionId, {
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: KEY, dueAt: iso(now - MINUTE)}],
    } as never);
    check(
        "unchanged re-sync keeps a delivered reminder sent",
        claimDueReminders(10, new Date(now)).length === 0
    );

    // Snoozing moves the due time, so the already-delivered occurrence fires again.
    updateSubscription(created.subscriptionId, {
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: KEY, dueAt: iso(now + 15 * MINUTE)}],
    } as never);
    const snoozed = claimDueReminders(10, new Date(now + 16 * MINUTE));
    check("snoozed occurrence is re-armed and claimable", snoozed.length === 1);
    if (snoozed[0]) markReminderSent(snoozed[0].id, new Date(now + 16 * MINUTE));

    // Transient retry: not claimable until retry_at, then attempt numbers keep counting.
    updateSubscription(created.subscriptionId, {
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "sched-2@2026-11-14", dueAt: iso(now + 20 * MINUTE)}],
    } as never);
    const [retryable] = claimDueReminders(10, new Date(now + 21 * MINUTE));
    if (retryable) markReminderRetry(retryable.id, "http-503", new Date(now + 40 * MINUTE));
    check(
        "retry is not claimable before retry_at",
        claimDueReminders(10, new Date(now + 30 * MINUTE)).length === 0
    );
    const [retried] = claimDueReminders(10, new Date(now + 41 * MINUTE));
    check("retry is claimable after retry_at with attempt 2", retried?.attempts === 2);
    if (retried) markReminderFailed(retried.id, "http-400");
    check(
        "permanent failure is never claimed again",
        claimDueReminders(10, new Date(now + 90 * MINUTE)).length === 0
    );

    // Transport failure (no HTTP status) is transient and goes to retry, not failed.
    const unreachable = createSubscription({
        subscription: newSubscription("https://127.0.0.1:9/smoke-net"),
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "net@2026-11-14", dueAt: iso(now - MINUTE)}],
    } as never);
    const tick = await processDueReminders(10);
    check("connection failure is counted as retry", tick.retried === 1 && tick.failed === 0);
    deleteSubscription(unreachable.subscriptionId);

    // DELETE is idempotent: the original token still authenticates the tombstone.
    deleteSubscription(created.subscriptionId);
    check(
        "repeat DELETE with the original token is accepted",
        authenticateAnySubscription(created.subscriptionId, created.token)
    );
    check(
        "revoked subscription no longer serves normal requests",
        authenticateSubscription(created.subscriptionId, created.token) === null
    );
    check(
        "wrong token is rejected on DELETE",
        !authenticateAnySubscription(created.subscriptionId, "not-the-token")
    );

    // Generic payloads never carry medication data, even if ciphertext is present.
    const genericPayload: PushPayload = buildReminderPayload({
        id: "x",
        subscriptionId: "x",
        occurrenceKey: KEY,
        dueAt: iso(now),
        status: "sending",
        payloadCiphertext: "should-not-appear",
        payloadIv: "iv",
        sentAt: null,
        attempts: 1,
        lastError: null,
        expiresAt: iso(now),
        retryAt: null,
        claimedAt: null,
        endpoint: "",
        p256dh: "",
        auth: "",
        detailLevel: "generic",
    } as never);
    check(
        "generic payload has only the fixed fields",
        Object.keys(genericPayload).sort().join(",") === "body,tag,title,type,url,v"
    );
    check(
        "generic payload never includes ciphertext",
        !JSON.stringify(genericPayload).includes("should-not-appear")
    );

    // Notification overrides: old days are pruned, and the cap keeps the newest actions.
    const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
    const pruned = pruneOverrides(
        {
            [`s@${day(-10)}`]: {skippedAt: iso(now)},
            [`s@${day(0)}`]: {skippedAt: iso(now)},
        },
        new Date(now)
    );
    check("overrides older than the centre window are pruned", Object.keys(pruned).length === 1);

    const overrideDef = settingDefinition("notifications.overrides");
    const raw: Record<string, { skippedAt: string }> = {};
    for (let index = 0; index < 510; index += 1) {
        raw[`s-${index}@${day(0)}`] = {skippedAt: iso(now - (510 - index) * MINUTE)};
    }
    const capped = overrideDef.parse(raw);
    check("override cap keeps 500 entries", Object.keys(capped).length === 500);
    check("override cap keeps the newest action", `s-509@${day(0)}` in capped);
    check("override cap drops the oldest action", !(`s-0@${day(0)}` in capped));

    // ------------------------------------------------------------------
    // A dose logged after its due time, before the reminder went out (next
    // tick, or waiting for a retry), must not be pushed afterwards.
    const logged = createSubscription({
        subscription: newSubscription("https://fcm.googleapis.com/fcm/send/smoke-logged"),
        client,
        preferences,
        consent,
        reminders: [
            {occurrenceKey: "late@2026-12-07", dueAt: iso(now - 30_000)},
            {occurrenceKey: "later@2026-12-07", dueAt: iso(now + 60 * MINUTE)},
        ],
    } as never);
    // The user logs the overdue dose: the client syncs a horizon without it.
    updateSubscription(logged.subscriptionId, {
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "later@2026-12-07", dueAt: iso(now + 60 * MINUTE)}],
    } as never);
    check(
        "past-due reminder is dropped once its dose is logged",
        claimDueReminders(10, new Date(now + MINUTE)).length === 0
    );
    check(
        "future reminders still in the horizon are kept",
        claimDueReminders(10, new Date(now + 61 * MINUTE)).map((r) => r.occurrenceKey).join() ===
        "later@2026-12-07"
    );

    // Same for a reminder parked in retry backoff.
    replaceReminders(logged.subscriptionId, [
        {
            occurrenceKey: "retry@2026-12-07",
            dueAt: iso(now - MINUTE),
            expiresAt: iso(now + 86_400_000),
        },
    ]);
    const [backoff] = claimDueReminders(10, new Date(now));
    if (backoff) markReminderRetry(backoff.id, "http-503", new Date(now + 5 * MINUTE));
    replaceReminders(logged.subscriptionId, []);
    check(
        "reminder waiting for a retry is dropped once its dose is logged",
        backoff !== undefined && claimDueReminders(10, new Date(now + 10 * MINUTE)).length === 0
    );
    deleteSubscription(logged.subscriptionId);

    // ------------------------------------------------------------------
    // Endpoint takeover: knowing a push endpoint URL is not enough to
    // re-register it; the caller must hold the subscription's keys.
    const victimSubscription = newSubscription("https://fcm.googleapis.com/fcm/send/smoke-victim");
    const victim = createSubscription({
        subscription: victimSubscription,
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "victim@2026-12-07", dueAt: iso(now + 30 * MINUTE)}],
    } as never);
    const attackerKeys = newSubscription(victimSubscription.endpoint);
    try {
        createSubscription({
            subscription: attackerKeys,
            client,
            preferences,
            consent,
            reminders: [],
        } as never);
        check("re-registering an endpoint with other keys is refused", false);
    } catch (error) {
        check(
            "re-registering an endpoint with other keys is refused",
            error instanceof RelayError && error.code === "endpoint-in-use" && error.status === 409
        );
    }
    check(
        "the owner's token keeps working after a takeover attempt",
        authenticateSubscription(victim.subscriptionId, victim.token) !== null
    );
    check(
        "the owner's reminders survive a takeover attempt",
        claimDueReminders(10, new Date(now + 31 * MINUTE)).some(
            (r) => r.occurrenceKey === "victim@2026-12-07"
        )
    );
    check(
        "the store layer also refuses a key mismatch",
        upsertSubscription({
            endpoint: victimSubscription.endpoint,
            p256dh: attackerKeys.keys.p256dh,
            auth: attackerKeys.keys.auth,
            timezone: "UTC",
            detailLevel: "generic",
            leadMinutes: 0,
            consentVersion: NOTIFICATIONS_CONSENT_VERSION,
        }) === null
    );

    // The real owner (same keys, e.g. after clearing site data) may re-register.
    const reRegistered = createSubscription({
        subscription: victimSubscription,
        client,
        preferences,
        consent,
        reminders: [],
    } as never);
    check(
        "the same browser subscription can re-register and gets a fresh token",
        reRegistered.subscriptionId === victim.subscriptionId &&
        authenticateSubscription(victim.subscriptionId, reRegistered.token) !== null &&
        authenticateSubscription(victim.subscriptionId, victim.token) === null
    );

    // A revoked tombstone cannot be revived by someone without the keys.
    deleteSubscription(victim.subscriptionId);
    try {
        createSubscription({
            subscription: attackerKeys,
            client,
            preferences,
            consent,
            reminders: [],
        } as never);
        check("a revoked endpoint cannot be revived with other keys", false);
    } catch (error) {
        check(
            "a revoked endpoint cannot be revived with other keys",
            error instanceof RelayError && error.code === "endpoint-in-use" &&
            authenticateSubscription(victim.subscriptionId, reRegistered.token) === null
        );
    }

    // ------------------------------------------------------------------
    // Push-service allowlist: the relay only talks to browser push services.
    const allowed = [
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://web.push.apple.com/QH4abc",
        "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ];
    const refused = [
        "http://fcm.googleapis.com/fcm/send/abc",
        "https://169.254.169.254/latest/meta-data",
        "https://internal.example.com/admin",
        "https://fcm.googleapis.com.evil.example/fcm/send/abc",
        "https://evilfcm.googleapis.com.example/x",
        "https://notfcm.googleapis.example/x",
        "https://user:pass@fcm.googleapis.com/fcm/send/abc",
        "not a url",
    ];
    check(
        "browser push services are allowed",
        allowed.every((endpoint) => isAllowedPushEndpoint(endpoint))
    );
    for (const endpoint of refused) {
        check(`refused endpoint: ${endpoint}`, !isAllowedPushEndpoint(endpoint));
    }
    try {
        createSubscription({
            subscription: newSubscription("https://169.254.169.254/latest/meta-data"),
            client,
            preferences,
            consent,
            reminders: [],
        } as never);
        check("registering a non-push-service endpoint is refused", false);
    } catch (error) {
        check(
            "registering a non-push-service endpoint is refused",
            error instanceof RelayError && error.code === "endpoint-not-allowed"
        );
    }

    // A row stored before the allowlist existed is never contacted.
    const legacy = upsertSubscription({
        endpoint: "https://internal.example.com/legacy",
        p256dh: newSubscription("x").keys.p256dh,
        auth: newSubscription("x").keys.auth,
        timezone: "UTC",
        detailLevel: "generic",
        leadMinutes: 0,
        consentVersion: NOTIFICATIONS_CONSENT_VERSION,
    });
    if (legacy) {
        replaceReminders(legacy.id, [
            {occurrenceKey: "legacy@2026-12-07", dueAt: iso(now - MINUTE), expiresAt: iso(now + 86_400_000)},
        ]);
    }
    const legacyTick = await processDueReminders(10);
    check(
        "a stored non-push-service endpoint is failed without a request",
        legacy !== null && legacyTick.failed === 1 && legacyTick.sent === 0
    );
    if (legacy) deleteSubscription(legacy.id);

    // ------------------------------------------------------------------
    // Timeout: an endpoint that accepts the connection and never answers
    // must not stall the delivery tick (and every other user's reminders).
    const sockets = new Set<net.Socket>();
    const hangServer = net.createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => hangServer.listen(0, "127.0.0.1", resolve));
    const port = (hangServer.address() as net.AddressInfo).port;
    const hanging = createSubscription({
        subscription: newSubscription(`https://127.0.0.1:${port}/hang`),
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "hang@2026-12-07", dueAt: iso(now - MINUTE)}],
    } as never);
    const started = Date.now();
    const hangTick = await Promise.race([
        processDueReminders(10),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
    ]);
    const elapsed = Date.now() - started;
    check(
        `a hanging push endpoint times out and is retried (${elapsed} ms)`,
        hangTick !== null && hangTick.retried === 1 && elapsed < 2_000
    );
    deleteSubscription(hanging.subscriptionId);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => hangServer.close(() => resolve()));

    // ------------------------------------------------------------------
    // Snooze synced while the reminder is mid-delivery: the push that just
    // went out was for the old instant, so the new one must still fire.
    const racing = createSubscription({
        subscription: newSubscription("https://fcm.googleapis.com/fcm/send/smoke-race"),
        client,
        preferences,
        consent,
        reminders: [
            {occurrenceKey: "race-sent@2026-12-07", dueAt: iso(now - MINUTE)},
            {occurrenceKey: "race-retry@2026-12-07", dueAt: iso(now - MINUTE)},
            {occurrenceKey: "race-plain@2026-12-07", dueAt: iso(now - MINUTE)},
        ],
    } as never);
    const inFlight = claimDueReminders(10, new Date(now));
    const byKey = new Map(inFlight.map((r) => [r.occurrenceKey, r]));
    updateSubscription(racing.subscriptionId, {
        client,
        preferences,
        consent,
        reminders: [
            {occurrenceKey: "race-sent@2026-12-07", dueAt: iso(now + 15 * MINUTE)},
            {occurrenceKey: "race-retry@2026-12-07", dueAt: iso(now + 15 * MINUTE)},
            {occurrenceKey: "race-plain@2026-12-07", dueAt: iso(now - MINUTE)},
        ],
    } as never);
    const sentRow = byKey.get("race-sent@2026-12-07");
    const retryRow = byKey.get("race-retry@2026-12-07");
    const plainRow = byKey.get("race-plain@2026-12-07");
    if (sentRow) markReminderSent(sentRow.id, new Date(now), sentRow.dueAt);
    if (retryRow) markReminderRetry(retryRow.id, "http-503", new Date(now + MINUTE), retryRow.dueAt);
    if (plainRow) markReminderSent(plainRow.id, new Date(now), plainRow.dueAt);
    check(
        "a snooze synced mid-send is not claimable before its new time",
        claimDueReminders(10, new Date(now + 5 * MINUTE)).length === 0
    );
    const afterSnooze = claimDueReminders(10, new Date(now + 16 * MINUTE))
        .map((r) => `${r.occurrenceKey}#${r.attempts}`)
        .sort()
        .join();
    check(
        `a snooze synced mid-send still fires at the snoozed time (fresh attempts): ${afterSnooze}`,
        afterSnooze === "race-retry@2026-12-07#1,race-sent@2026-12-07#1"
    );
    deleteSubscription(racing.subscriptionId);

    // ------------------------------------------------------------------
    // Retention: a subscription that stops syncing is eventually deleted
    // with its reminders (wiped offline, uninstalled, or abandoned).
    const idle = createSubscription({
        subscription: newSubscription("https://fcm.googleapis.com/fcm/send/smoke-idle"),
        client,
        preferences,
        consent,
        reminders: [{occurrenceKey: "idle@2026-12-07", dueAt: iso(now + 10 * 86_400_000)}],
    } as never);
    pruneNotificationData(new Date(now + 30 * 86_400_000));
    check(
        "a recently seen subscription survives pruning",
        getSubscription(idle.subscriptionId) !== null
    );
    const pruneResult = pruneNotificationData(new Date(now + 91 * 86_400_000));
    check(
        "a subscription unseen for the retention window is deleted",
        getSubscription(idle.subscriptionId) === null &&
        !authenticateAnySubscription(idle.subscriptionId, idle.token) &&
        pruneResult.subscriptions >= 1
    );

    // ---- Bounded body reads (issue: body read in full before the size check)
    const LIMIT = 1024;
    const streamOf = (chunks: number, size: number, onPull?: () => void) =>
        new ReadableStream<Uint8Array>({
            pull(controller) {
                onPull?.();
                if (chunks-- <= 0) controller.close();
                else controller.enqueue(new Uint8Array(size).fill(0x20));
            },
        });
    const chunkedRequest = (body: ReadableStream<Uint8Array>) =>
        new Request("http://relay.test/v1/sync", {method: "POST", body, duplex: "half"} as RequestInit);
    const rejects = async (request: Request, type: new () => Error) => {
        try {
            await readJsonBody(request, LIMIT);
            return false;
        } catch (error) {
            return error instanceof type;
        }
    };

    check("a small JSON body is parsed",
        JSON.stringify(await readJsonBody(new Request("http://relay.test/", {method: "POST", body: '{"a":1}'}), LIMIT)) === '{"a":1}');
    check("an oversized declared Content-Length is refused",
        await rejects(new Request("http://relay.test/", {
            method: "POST",
            body: "{}",
            headers: {"content-length": String(LIMIT + 1)},
        }), BodyTooLargeError));
    let pulls = 0;
    check("a chunked body without Content-Length is cut off past the limit",
        await rejects(chunkedRequest(streamOf(1_000_000, 512, () => pulls++)), BodyTooLargeError));
    check(`…after reading only what the limit needs (${pulls} chunks of 1,000,000)`, pulls <= 4);
    check("the limit counts bytes, not characters (600 × 'é' = 1,200 bytes)",
        await rejects(new Request("http://relay.test/", {method: "POST", body: JSON.stringify("é".repeat(600))}),
            BodyTooLargeError));
    const atLimit = JSON.stringify("a".repeat(LIMIT - 2)); // exactly LIMIT bytes
    check("a body exactly at the limit is accepted",
        (await readJsonBody(new Request("http://relay.test/", {method: "POST", body: atLimit}), LIMIT)) ===
        "a".repeat(LIMIT - 2));
    check("malformed JSON is reported as such",
        await rejects(new Request("http://relay.test/", {method: "POST", body: "{nope"}), InvalidJsonError));

    // ---- Client address behind trusted proxies
    const withXff = (value: string, realIp?: string) =>
        new Request("http://relay.test/", {
            headers: {"x-forwarded-for": value, ...(realIp ? {"x-real-ip": realIp} : {})},
        });
    check("one trusted proxy: the last hop is the client",
        clientIp(withXff("6.6.6.6, 203.0.113.7"), 1) === "203.0.113.7");
    check("two trusted proxies: the second-to-last hop is the client (spoofed first hop ignored)",
        clientIp(withXff("6.6.6.6, 203.0.113.7, 172.64.0.1"), 2) === "203.0.113.7");
    check("fewer hops than configured: the earliest hop is used",
        clientIp(withXff("203.0.113.7"), 2) === "203.0.113.7");
    check("no trusted proxy: forwarding headers are ignored",
        clientIp(withXff("6.6.6.6", "7.7.7.7"), 0) === "direct");
    check("X-Real-IP is used when there is no X-Forwarded-For",
        clientIp(new Request("http://relay.test/", {headers: {"x-real-ip": "198.51.100.4"}}), 1) === "198.51.100.4");
    check("the hop count defaults to 1 from the environment",
        clientIp(withXff("6.6.6.6, 203.0.113.7")) === "203.0.113.7");

    closeNotificationDatabase();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, {force: true});

    if (failed) {
        console.error("\nNotification smoke test FAILED");
        process.exitCode = 1;
    } else {
        console.log("\nNotification smoke test passed");
    }
}

void main();
