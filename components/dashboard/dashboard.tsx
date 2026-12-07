"use client";

import * as React from "react";

import {LoadError} from "@/components/app/load-error";
import {DueBanner} from "@/components/notifications/due-banner";
import {TodayChecklist} from "@/components/scheduling/today-checklist";
import {useTrackerData} from "@/components/scheduling/use-tracker-data";
import {Skeleton} from "@/components/ui/skeleton";
import {storageAwareMessage} from "@/lib/db/quota";
import {toast} from "@/lib/toast";

import {InventoryAlertsCard} from "./inventory-alerts-card";
import {MetricsSnapshotCard} from "./metrics-snapshot-card";
import {PkSnapshotCard} from "./pk-snapshot-card";

/**
 * Home dashboard (AGENTS.md §5): due banner, Today's doses (Quick Log), then
 * inventory alerts, a concentration sparkline and the latest body metrics.
 * Medications, schedules and dose logs are read once here and shared by
 * every module.
 */
export function Dashboard() {
    const {phase, data, reloading, reload} = useTrackerData();

    const onChanged = React.useCallback(() => {
        void reload();
    }, [reload]);

    const onError = React.useCallback((error: unknown, prefix: string) => {
        toast.error(storageAwareMessage(error, prefix));
    }, []);

    if (phase.phase === "loading") {
        return (
            <div className="flex flex-col gap-4" aria-busy="true">
                <Skeleton className="h-64 w-full rounded-xl"/>
                <div className="grid gap-4 md:grid-cols-2">
                    <Skeleton className="h-36 rounded-xl"/>
                    <Skeleton className="h-36 rounded-xl"/>
                </div>
            </div>
        );
    }

    if (phase.phase === "error") {
        return <LoadError what="Today’s doses" message={phase.message}/>;
    }

    return (
        <>
            <DueBanner data={data}/>
            <TodayChecklist
                data={data}
                onChanged={onChanged}
                onError={onError}
                busy={reloading}
                manageHref="/schedules"
            />
            <div className="grid items-start gap-4 md:grid-cols-2">
                <InventoryAlertsCard data={data}/>
                <PkSnapshotCard data={data}/>
                <MetricsSnapshotCard/>
            </div>
        </>
    );
}
