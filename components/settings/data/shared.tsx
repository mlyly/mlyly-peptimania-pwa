"use client";

import * as React from "react";
import {type ExportPayload, importPayload, summarizePayload} from "@/lib/db";
import {hasCurrentNotificationConsent} from "@/lib/notifications";
import {disableNotificationRelay} from "@/lib/notifications/relay";
import {requestNotificationSync} from "@/lib/notifications/sync-events";
import {invalidateSettings} from "@/lib/settings";
import {loadSettings} from "@/lib/settings/service";

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

/**
 * Inline progress indicator for long-running local operations (export,
 * decrypt, wipe). Completion notifications go through app toasts instead.
 */
export function BusyLine({message}: { message: string }) {
    return (
        <p
            role="status"
            aria-live="polite"
            className="text-muted-foreground flex items-center gap-1.5 text-sm"
        >
            <span
                className="border-foreground border-t-transparent size-3.5 animate-spin rounded-full border-2"
                aria-hidden
            />
            {message}
        </p>
    );
}

export function RadioButton({
                         checked,
                         onChange,
                         title,
                         hint,
                         icon,
                         name,
                     }: {
    checked: boolean;
    onChange: () => void;
    title: string;
    hint: string;
    icon: React.ReactNode;
    name: string;
}) {
    return (
        <label
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                checked ? "border-ring bg-accent/40" : "hover:bg-accent/20"
            }`}
        >
            <input
                type="radio"
                name={name}
                checked={checked}
                onChange={onChange}
                className="accent-primary mt-0.5"
            />
            <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-medium">
                    {icon}
                    {title}
                </span>
                <span className="text-muted-foreground mt-1 block text-xs">{hint}</span>
            </span>
        </label>
    );
}

/**
 * Writes a validated payload (replace mode first saves a "pre-import" safety
 * backup) and brings the rest of the app in line with the new data. Returns
 * the number of records written.
 */
export async function applyImportedPayload(
    payload: ExportPayload,
    mode: "replace" | "merge"
): Promise<number> {
    await importPayload(payload, mode);
    // Settings rows may have been replaced — refresh the shared snapshot so
    // chart controls show the imported values.
    await invalidateSettings();
    // The imported schedules/logs changed the reminder horizon (and may have
    // enabled background delivery). Re-sync once the data is committed; when
    // the backup has notifications off, remove the relay subscription instead
    // so background pushes stop here too.
    const importedSettings = await loadSettings();
    const consentCurrent = hasCurrentNotificationConsent(
        importedSettings["notifications.consentAt"],
        importedSettings["notifications.consentVersion"]
    );
    if (importedSettings["notifications.enabled"] && consentCurrent) {
        requestNotificationSync({immediate: true});
    } else {
        await disableNotificationRelay();
    }
    const {counts} = summarizePayload(payload);
    return counts.medications + counts.schedules + counts.doseLogs +
        counts.measurementTypes + counts.measurementLogs + counts.settings;
}
