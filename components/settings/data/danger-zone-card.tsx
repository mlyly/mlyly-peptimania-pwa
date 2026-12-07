"use client";

import * as React from "react";
import {ShieldAlert, Trash2} from "lucide-react";
import {ConfirmDialog} from "@/components/app/confirm-dialog";
import {Button} from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import {toast} from "@/lib/toast";
import {wipeAllLocalData} from "@/lib/db";
import {disableNotificationRelay} from "@/lib/notifications/relay";
import {errorMessage} from "@/components/app/form-fields";
import {BusyLine} from "./shared";

// ---------------------------------------------------------------------------
// Danger zone card
// ---------------------------------------------------------------------------

const WIPE_PHRASE = "WIPE";

export function DangerZoneCard() {
    const [confirmOpen, setConfirmOpen] = React.useState(false);
    const [busy, setBusy] = React.useState<string | null>(null);

    const handleWipe = async () => {
        setConfirmOpen(false);
        setBusy("Erasing local data…");
        try {
            // Best-effort: remove the relay subscription before the local
            // credentials are erased, so a wiped device cannot keep receiving
            // (or leave orphaned) background reminders. Offline wipes still
            // proceed: unregistering the service worker ends the browser's
            // push subscription (the relay revokes it on the push service's
            // 404/410), and the relay deletes subscriptions that stop syncing
            // after NOTIFICATIONS_SUBSCRIPTION_RETENTION_DAYS.
            await disableNotificationRelay();
            await wipeAllLocalData();
            setBusy("Local data erased. Reloading…");
            window.setTimeout(() => window.location.reload(), 800);
        } catch (error: unknown) {
            setBusy(null);
            toast.error(`Wipe failed: ${errorMessage(error)}`);
        }
    };

    return (
        <Card className="border-destructive/50">
            <CardHeader>
                <CardTitle className="text-destructive flex items-center gap-2 text-base">
                    <ShieldAlert className="size-4" aria-hidden/>
                    Danger zone
                </CardTitle>
                <CardDescription>
                    Permanently delete everything this app stores in this browser:
                    medications, schedules, logs, measurements, backups, the cached
                    app shell and the offline service worker. The app reloads empty.
                    Nothing is transmitted anywhere at any point.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
                <Button variant="destructive" onClick={() => setConfirmOpen(true)}>
                    <Trash2 className="size-4" aria-hidden/>
                    Wipe all local data…
                </Button>
                <p className="text-muted-foreground text-xs">
                    Export a backup first if you might want this data later.
                </p>
                {busy && <BusyLine message={busy}/>}
            </CardContent>

            <ConfirmDialog
                open={confirmOpen}
                destructive
                busy={busy !== null}
                title="Wipe everything from this browser?"
                description="All Peptimania data in IndexedDB, localStorage, sessionStorage and the offline cache will be deleted. This cannot be undone."
                confirmLabel="Erase everything"
                requirePhrase={WIPE_PHRASE}
                requirePhraseLabel={`Type ${WIPE_PHRASE} to confirm`}
                onConfirm={() => void handleWipe()}
                onCancel={() => setConfirmOpen(false)}
            />
        </Card>
    );
}
