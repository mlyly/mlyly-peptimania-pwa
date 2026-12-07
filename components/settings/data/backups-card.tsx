"use client";

import * as React from "react";
import {
    Download,
    History,
    RotateCcw,
    Trash2,
} from "lucide-react";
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
import {
    backupPayloadJson,
    type BackupSummary,
    deleteBackup,
    downloadJsonString,
    listBackups,
    loadBackupPayload,
} from "@/lib/db";
import {formatDateTimeCompact} from "@/lib/scheduling/dates";
import {errorMessage} from "@/components/app/form-fields";
import {BusyLine, applyImportedPayload} from "./shared";

// ---------------------------------------------------------------------------
// Automatic backups card
// ---------------------------------------------------------------------------

const BACKUP_KIND_LABELS: Record<BackupSummary["kind"], string> = {
    "pre-migration": "Before app update",
    "pre-import": "Before import / restore",
    manual: "Manual",
};

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BackupsCard({refreshSignal, onRestored}: { refreshSignal: number; onRestored: () => void }) {
    const [backups, setBackups] = React.useState<BackupSummary[] | null>(null);
    const [busy, setBusy] = React.useState<string | null>(null);
    const [restoreTarget, setRestoreTarget] = React.useState<BackupSummary | null>(null);
    const [deleteTarget, setDeleteTarget] = React.useState<BackupSummary | null>(null);
    const [reloadSignal, setReloadSignal] = React.useState(0);

    React.useEffect(() => {
        let active = true;
        listBackups()
            .then((value) => {
                if (active) setBackups(value);
            })
            .catch((error: unknown) => {
                if (active) toast.error(errorMessage(error));
            });
        return () => {
            active = false;
        };
    }, [refreshSignal, reloadSignal]);

    const handleDownload = async (backup: BackupSummary) => {
        try {
            const json = await backupPayloadJson(backup.id);
            downloadJsonString(
                json,
                `peptimania-${backup.kind}-backup-${backup.createdAt.slice(0, 10)}.json`
            );
        } catch (error: unknown) {
            toast.error(errorMessage(error));
        }
    };

    const handleRestore = async () => {
        const target = restoreTarget;
        if (!target) return;
        setRestoreTarget(null);
        setBusy("Restoring backup…");
        try {
            // Full validation (checksum, schema upgrade, record checks) before
            // anything is replaced.
            const payload = await loadBackupPayload(target.id);
            const total = await applyImportedPayload(payload, "replace");
            toast.success(
                `Backup restored — ${total} records. The data it replaced was saved as a new backup.`
            );
            setReloadSignal((n) => n + 1);
            onRestored();
        } catch (error: unknown) {
            toast.error(`Restore failed: ${errorMessage(error)}`);
        } finally {
            setBusy(null);
        }
    };

    const handleDelete = async () => {
        const target = deleteTarget;
        if (!target) return;
        setDeleteTarget(null);
        try {
            await deleteBackup(target.id);
            setReloadSignal((n) => n + 1);
        } catch (error: unknown) {
            toast.error(errorMessage(error));
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                    <History className="size-4" aria-hidden/>
                    Automatic backups
                </CardTitle>
                <CardDescription>
                    Snapshots taken in this browser before an app update changes the
                    data format, and before an import or restore replaces your data.
                    The newest five of each kind are kept. They are stored next to
                    your data, so export a backup file too.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
                {backups === null && (
                    <p className="text-muted-foreground text-sm">Loading…</p>
                )}
                {backups !== null && backups.length === 0 && (
                    <p className="text-muted-foreground text-sm">No automatic backups yet.</p>
                )}
                {backups?.map((backup) => (
                    <div
                        key={backup.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5 text-sm"
                    >
                        <div className="flex min-w-0 flex-1 flex-col">
                            <span className="font-medium">{BACKUP_KIND_LABELS[backup.kind]}</span>
                            <span className="text-muted-foreground text-xs">
                                {formatDateTimeCompact(new Date(backup.createdAt))} · schema v
                                {backup.schemaVersion} · {formatSize(backup.sizeBytes)}
                            </span>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleDownload(backup)}
                            disabled={busy !== null}
                            aria-label="Download this backup"
                        >
                            <Download className="size-4" aria-hidden/>
                            Download
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setRestoreTarget(backup)}
                            disabled={busy !== null}
                        >
                            <RotateCcw className="size-4" aria-hidden/>
                            Restore…
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeleteTarget(backup)}
                            disabled={busy !== null}
                            aria-label="Delete this backup"
                        >
                            <Trash2 className="size-4" aria-hidden/>
                        </Button>
                    </div>
                ))}
                {busy && <BusyLine message={busy}/>}
            </CardContent>

            <ConfirmDialog
                open={restoreTarget !== null}
                destructive
                title="Restore this backup?"
                description={
                    restoreTarget
                        ? `All current data in this browser will be replaced by the backup from ${formatDateTimeCompact(new Date(restoreTarget.createdAt))}. Your current data is saved as a new automatic backup first, so this can be undone.`
                        : ""
                }
                confirmLabel="Replace & restore"
                busy={busy !== null}
                onConfirm={() => void handleRestore()}
                onCancel={() => setRestoreTarget(null)}
            />
            <ConfirmDialog
                open={deleteTarget !== null}
                destructive
                title="Delete this backup?"
                description="The snapshot is removed from this browser. Your current data is not affected."
                confirmLabel="Delete backup"
                onConfirm={() => void handleDelete()}
                onCancel={() => setDeleteTarget(null)}
            />
        </Card>
    );
}
