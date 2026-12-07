"use client";

import * as React from "react";
import {ensureDatabase} from "@/lib/db";
import {LoadError} from "@/components/app/load-error";

import {BackupsCard} from "./data/backups-card";
import {DangerZoneCard} from "./data/danger-zone-card";
import {ExportCard} from "./data/export-card";
import {ImportCard} from "./data/import-card";

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

/** The complete Privacy & Data Management settings surface. */
export function DataManagement() {
    const [dbReady, setDbReady] = React.useState(false);
    const [dbError, setDbError] = React.useState<Error | null>(null);
    const [statsSignal, setStatsSignal] = React.useState(0);
    const bumpStats = React.useCallback(() => setStatsSignal((n) => n + 1), []);

    // The migration pipeline must complete before any table is touched
    // (mirrors the StorageStatus card rendered above this one on Settings).
    React.useEffect(() => {
        let active = true;
        ensureDatabase()
            .then(() => {
                if (active) setDbReady(true);
            })
            .catch((error: unknown) => {
                if (active) {
                    setDbError(error instanceof Error ? error : new Error(String(error)));
                }
            });
        return () => {
            active = false;
        };
    }, []);

    if (dbError) {
        return <LoadError what="Data management" message={dbError.message}/>;
    }

    if (!dbReady) {
        return (
            <p className="text-muted-foreground flex items-center gap-2 p-4 text-sm">
                <span
                    className="border-foreground border-t-transparent size-3.5 animate-spin rounded-full border-2"
                    aria-hidden
                />
                Opening local database…
            </p>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            <ExportCard refreshSignal={statsSignal}/>
            <ImportCard onImported={bumpStats}/>
            <BackupsCard refreshSignal={statsSignal} onRestored={bumpStats}/>
            <DangerZoneCard/>
        </div>
    );
}
