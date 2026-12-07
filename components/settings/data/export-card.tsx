"use client";

import * as React from "react";
import {Download, FileJson, FileLock} from "lucide-react";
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
    buildExportPayload,
    downloadJsonString,
    encryptJson,
    estimatePasswordStrength,
    exportFilename,
    type ExportStats,
    getExportStats,
} from "@/lib/db";
import {errorMessage} from "@/components/app/form-fields";
import {BusyLine, RadioButton} from "./shared";

// ---------------------------------------------------------------------------
// Export card
// ---------------------------------------------------------------------------

const EXPORT_TABLES: { key: keyof ExportStats; label: string }[] = [
    {key: "medications", label: "Medications"},
    {key: "schedules", label: "Schedules"},
    {key: "doseLogs", label: "Dose logs"},
    {key: "measurementTypes", label: "Measurement types"},
    {key: "measurementLogs", label: "Measurement logs"},
    {key: "settings", label: "App settings"},
];

export function ExportCard({refreshSignal}: { refreshSignal: number }) {
    const [mode, setMode] = React.useState<"plain" | "encrypted">("encrypted");
    const [password, setPassword] = React.useState("");
    const [confirmPassword, setConfirmPassword] = React.useState("");
    const [busy, setBusy] = React.useState<string | null>(null);
    const [stats, setStats] = React.useState<ExportStats | null>(null);

    React.useEffect(() => {
        let active = true;
        // Re-reads live counts on mount and whenever the parent signals that
        // data changed (e.g. after an import).
        getExportStats()
            .then((value) => {
                if (active) setStats(value);
            })
            .catch((error: unknown) => {
                if (active) toast.error(errorMessage(error));
            });
        return () => {
            active = false;
        };
    }, [refreshSignal]);

    const strength = React.useMemo(
        () => estimatePasswordStrength(password),
        [password]
    );
    const passwordsMatch = password === confirmPassword;
    const canExport =
        mode === "plain" || (password.length > 0 && passwordsMatch && strength.score >= 1);

    const handleExport = async () => {
        setBusy("Building backup…");
        try {
            const payload = await buildExportPayload();
            if (mode === "encrypted") {
                const envelope = await encryptJson(payload, password);
                downloadJsonString(
                    JSON.stringify(envelope, null, 2),
                    exportFilename(payload.exportedAt, true)
                );
            } else {
                downloadJsonString(
                    JSON.stringify(payload, null, 2),
                    exportFilename(payload.exportedAt, false)
                );
            }
            toast.success(
                mode === "encrypted"
                    ? "Backup downloaded — encrypted with your passphrase (AES-256-GCM)."
                    : "Backup downloaded as plain JSON — readable by anyone with the file."
            );
        } catch (error: unknown) {
            toast.error(errorMessage(error));
        } finally {
            setBusy(null);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                    <Download className="size-4" aria-hidden/>
                    Export backup
                </CardTitle>
                <CardDescription>
                    Download everything stored in this browser as a JSON file.
                    Files are generated entirely offline and never transmitted.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <div className="grid gap-1.5 text-sm sm:grid-cols-2">
                    {stats
                        ? EXPORT_TABLES.map(({key, label}) => (
                            <div
                                key={key}
                                className="flex items-center justify-between rounded-md border px-3 py-1.5"
                            >
                                <span className="text-muted-foreground">{label}</span>
                                <span className="tabular-nums">{stats[key]}</span>
                            </div>
                        ))
                        : Array.from({length: EXPORT_TABLES.length}).map((_, i) => (
                            <div key={i} className="bg-muted h-9 animate-pulse rounded-md border"/>
                        ))}
                </div>

                <fieldset className="flex flex-col gap-2.5">
                    <legend className="sr-only">Backup format</legend>
                    <RadioButton
                        name="export-mode"
                        checked={mode === "plain"}
                        onChange={() => setMode("plain")}
                        icon={<FileJson className="size-4" aria-hidden/>}
                        title="Plain JSON"
                        hint="Maximum portability. Unencrypted — store the file somewhere safe."
                    />
                    <RadioButton
                        name="export-mode"
                        checked={mode === "encrypted"}
                        onChange={() => setMode("encrypted")}
                        icon={<FileLock className="size-4" aria-hidden/>}
                        title="Encrypted (recommended)"
                        hint="AES-256-GCM with a passphrase-derived key (PBKDF2, 600k iterations)."
                    />
                </fieldset>

                {mode === "encrypted" && (
                    <div className="flex flex-col gap-3 rounded-lg border p-3">
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="export-password">Passphrase</Label>
                            <Input
                                id="export-password"
                                type="password"
                                autoComplete="new-password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                            {password && (
                                <>
                                    <div className="flex items-center gap-2 text-xs">
                                        <div className="bg-muted h-1 flex-1 overflow-hidden rounded-full">
                                            <div
                                                className={`size-full rounded-full transition-all ${
                                                    ["bg-destructive w-1/4", "bg-destructive w-1/4", "bg-warning-solid w-2/4", "bg-success-solid/60 w-3/4", "bg-success-solid w-full"][strength.score]
                                                }`}
                                            />
                                        </div>
                                        <span className="text-muted-foreground whitespace-nowrap">
                                            {strength.label}
                                        </span>
                                    </div>
                                    {strength.hints.length > 0 && (
                                        <p className="text-muted-foreground text-xs">
                                            Hints: {strength.hints.join(" · ")}
                                        </p>
                                    )}
                                </>
                            )}
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="export-password-confirm">Confirm passphrase</Label>
                            <Input
                                id="export-password-confirm"
                                type="password"
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                aria-invalid={confirmPassword.length > 0 && !passwordsMatch}
                            />
                            {confirmPassword.length > 0 && !passwordsMatch && (
                                <p className="text-destructive text-xs">
                                    Passphrases do not match.
                                </p>
                            )}
                        </div>
                        <p className="text-muted-foreground text-xs">
                            A forgotten passphrase has <strong className="text-foreground">no
                            recovery</strong> — the key is derived locally and never stored.
                        </p>
                    </div>
                )}

                <div className="flex flex-col gap-2">
                    <Button
                        onClick={() => void handleExport()}
                        disabled={!canExport || busy !== null}
                    >
                        <Download className="size-4" aria-hidden/>
                        Download backup
                    </Button>
                    {busy && <BusyLine message={busy}/>}
                </div>
            </CardContent>
        </Card>
    );
}
