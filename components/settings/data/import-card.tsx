"use client";

import * as React from "react";
import {
    AlertCircle,
    FileUp,
    Lock,
    RotateCcw,
} from "lucide-react";
import {ConfirmDialog} from "@/components/app/confirm-dialog";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {toast} from "@/lib/toast";
import {
    decryptEnvelope,
    type EncryptedEnvelope,
    type ExportPayload,
    isEncryptedEnvelope,
    LATEST_SCHEMA_VERSION,
    summarizePayload,
    validateExportPayload,
} from "@/lib/db";
import {errorMessage} from "@/components/app/form-fields";
import {BusyLine, RadioButton, applyImportedPayload} from "./shared";

// ---------------------------------------------------------------------------
// Import card
// ---------------------------------------------------------------------------

type ImportState =
    | { step: "idle"; name: null; envelope: null; payload: null }
    /** File read; contains an envelope that needs a passphrase to decrypt. */
    | { step: "encrypted"; name: string; envelope: EncryptedEnvelope; payload: null }
    /** Validated payload, awaiting mode choice + confirmation. */
    | { step: "ready"; name: string; envelope: null; payload: ExportPayload; encrypted: boolean };

type ImportMode = "merge" | "replace";

export function ImportCard({onImported}: { onImported: () => void }) {
    const fileInputRef = React.useRef<HTMLInputElement>(null);
    const [state, setState] = React.useState<ImportState>({
        step: "idle",
        name: null,
        envelope: null,
        payload: null,
    });
    const [passphrase, setPassphrase] = React.useState("");
    const [mode, setMode] = React.useState<ImportMode>("merge");
    const [busy, setBusy] = React.useState<string | null>(null);
    const [confirmOpen, setConfirmOpen] = React.useState(false);

    const handleFilePicked = async (file: File | undefined) => {
        if (!file) return;
        setPassphrase("");
        setBusy("Reading file…");
        try {
            const raw = await file.text();
            let parsed: unknown = null;
            try {
                parsed = JSON.parse(raw);
            } catch {
                // Falls through: validateExportPayload reports a precise error.
            }

            if (isEncryptedEnvelope(parsed)) {
                setState({step: "encrypted", name: file.name, envelope: parsed, payload: null});
                return;
            }

            const payload = await validateExportPayload(raw);
            setState({
                step: "ready",
                name: file.name,
                envelope: null,
                payload,
                encrypted: false,
            });
        } catch (error: unknown) {
            setState({step: "idle", name: null, envelope: null, payload: null});
            toast.error(`Cannot import: ${errorMessage(error)}`);
        } finally {
            setBusy(null);
        }
    };

    const handleDecrypt = async () => {
        if (state.step !== "encrypted") return;
        setBusy("Decrypting (PBKDF2, 600k iterations)…");
        try {
            const raw = await decryptEnvelope(state.envelope, passphrase);
            setBusy("Validating payload…");
            const payload = await validateExportPayload(raw);
            setState({
                step: "ready",
                name: state.name,
                envelope: null,
                payload,
                encrypted: true,
            });
        } catch (error: unknown) {
            toast.error(errorMessage(error));
        } finally {
            setBusy(null);
        }
    };

    const handleConfirmImport = async () => {
        if (state.step !== "ready") return;
        setConfirmOpen(false);
        setBusy("Writing data…");
        try {
            const total = await applyImportedPayload(state.payload, mode);
            toast.success(
                mode === "replace"
                    ? `Imported (replace) — restored ${total} records. Your previous data was saved under Automatic backups.`
                    : `Imported (merge) — ${total} records written; existing entries were kept unless the file overrode them.`
            );
            onImported();
        } catch (error: unknown) {
            toast.error(`Import failed: ${errorMessage(error)}`);
        } finally {
            setBusy(null);
        }
    };

    const summary = state.step === "ready" ? summarizePayload(state.payload) : null;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                    <FileUp className="size-4" aria-hidden/>
                    Import backup
                </CardTitle>
                <CardDescription>
                    Validate a previously exported file (checksum, schema version and every record),
                    then merge it into — or replace — the data in this browser.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json,.enc.json"
                    aria-label="Backup file"
                    tabIndex={-1}
                    className="sr-only"
                    onChange={(e) => {
                        void handleFilePicked(e.target.files?.[0]);
                        e.target.value = ""; // allow re-selecting the same file
                    }}
                />
                <Button
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy !== null}
                >
                    <FileUp className="size-4" aria-hidden/>
                    {state.step === "idle" ? "Choose backup file…" : "Choose another file…"}
                </Button>
                {state.step !== "idle" && state.name && (
                    <p className="text-muted-foreground truncate text-xs">
                        {state.name}
                        {state.step === "encrypted" && " · encrypted"}
                        {state.step === "ready" && state.encrypted && " · encrypted"}
                    </p>
                )}

                {state.step === "encrypted" && (
                    <div className="flex flex-col gap-2 rounded-lg border p-3">
                        <Label htmlFor="import-passphrase">Backup passphrase</Label>
                        <Input
                            id="import-passphrase"
                            type="password"
                            autoComplete="off"
                            value={passphrase}
                            onChange={(e) => setPassphrase(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && passphrase) void handleDecrypt();
                            }}
                        />
                        <Button
                            size="sm"
                            onClick={() => void handleDecrypt()}
                            disabled={!passphrase}
                        >
                            <Lock className="size-4" aria-hidden/>
                            Decrypt
                        </Button>
                    </div>
                )}

                {state.step === "ready" && summary && (
                    <>
                        <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="secondary">Checksum verified</Badge>
                                <Badge variant="secondary">
                                    Schema v{summary.schemaVersion} → v{LATEST_SCHEMA_VERSION}
                                </Badge>
                                {state.encrypted && <Badge variant="secondary">Decrypted</Badge>}
                                <span className="text-muted-foreground">
                                    Exported {summary.exportedAt.slice(0, 10)}
                                </span>
                            </div>
                            <div className="text-muted-foreground">
                                {summary.counts.medications} medications ·{" "}
                                {summary.counts.schedules} schedules ·{" "}
                                {summary.counts.doseLogs} dose logs ·{" "}
                                {summary.counts.measurementTypes} measurement types ·{" "}
                                {summary.counts.measurementLogs} measurement logs ·{" "}
                                {summary.counts.settings} settings
                            </div>
                        </div>

                        <fieldset className="flex flex-col gap-2.5">
                            <legend className="sr-only">Import mode</legend>
                            <RadioButton
                                name="import-mode"
                                checked={mode === "merge"}
                                onChange={() => setMode("merge")}
                                icon={<RotateCcw className="size-4" aria-hidden/>}
                                title="Merge (recommended)"
                                hint="Keep current data; entries in the file overwrite records with the same ID."
                            />
                            <RadioButton
                                name="import-mode"
                                checked={mode === "replace"}
                                onChange={() => setMode("replace")}
                                icon={<AlertCircle className="size-4" aria-hidden/>}
                                title="Replace"
                                hint="Delete all current data first, then restore only what is in the file."
                            />
                        </fieldset>

                        <Button
                            onClick={() => setConfirmOpen(true)}
                            variant={mode === "replace" ? "destructive" : "default"}
                        >
                            {mode === "replace" ? "Replace current data…" : "Merge data…"}
                        </Button>
                    </>
                )}

                {busy && <BusyLine message={busy}/>}
            </CardContent>

            {state.step === "ready" && (
                <ConfirmDialog
                    open={confirmOpen}
                    destructive={mode === "replace"}
                    title={mode === "replace" ? "Replace all current data?" : "Import this backup?"}
                    description={
                        mode === "replace"
                            ? "Every medication, schedule, dose log and measurement currently stored in this browser will be replaced by the file's contents. A snapshot of the current data is kept under Automatic backups first."
                            : "Records from the file will be written into this browser. Existing records are kept unless the file contains entries with the same ID."
                    }
                    confirmLabel={mode === "replace" ? "Delete & restore" : "Import"}
                    busy={busy !== null}
                    onConfirm={() => void handleConfirmImport()}
                    onCancel={() => setConfirmOpen(false)}
                />
            )}
        </Card>
    );
}
