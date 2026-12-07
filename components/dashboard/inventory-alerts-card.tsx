"use client";

import * as React from "react";
import {CircleCheck, Package} from "lucide-react";

import type {TrackerData} from "@/components/scheduling/use-tracker-data";
import {Badge} from "@/components/ui/badge";
import {
    daysOfStockRemaining,
    formatStockDuration,
    inventoryQuantity,
    inventoryStatus,
} from "@/lib/medications/derived";
import {formatAmount} from "@/lib/units";

import {DashboardCard} from "./dashboard-card";

/** Runway (days) under which a stocked medication is still flagged. */
const RUNWAY_WARNING_DAYS = 14;
const MAX_ROWS = 5;

/**
 * Active Inventory module (AGENTS.md §5): only what needs attention — out of
 * stock, under its low-stock threshold, or running out within two weeks at
 * the current schedule.
 */
export function InventoryAlertsCard({data}: { data: TrackerData }) {
    const alerts = React.useMemo(() => {
        const rows = data.medications.map((medication) => {
            const status = inventoryStatus(medication);
            const days = daysOfStockRemaining(medication, data.schedules);
            return {medication, status, days};
        });
        const flagged = rows.filter(
            ({status, days}) => status !== "ok" || (days !== null && days < RUNWAY_WARNING_DAYS)
        );
        const rank = {out: 0, low: 1, ok: 2} as const;
        return flagged.sort(
            (a, b) => rank[a.status] - rank[b.status] || (a.days ?? Infinity) - (b.days ?? Infinity)
        );
    }, [data.medications, data.schedules]);

    if (data.medications.length === 0) return null;

    return (
        <DashboardCard icon={Package} title="Inventory" href="/medications" linkLabel="All stock">
            {alerts.length === 0 ? (
                <p className="text-success flex items-center gap-2 text-sm">
                    <CircleCheck className="size-4" aria-hidden/>
                    Everything is stocked.
                </p>
            ) : (
                <ul className="flex flex-col divide-y">
                    {alerts.slice(0, MAX_ROWS).map(({medication, status, days}) => (
                        <li key={medication.id} className="flex items-center gap-2 py-1.5 text-sm first:pt-0 last:pb-0">
                            <span className="min-w-0 flex-1 truncate font-medium">{medication.name}</span>
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {formatAmount(inventoryQuantity(medication), medication.unit)}
                                {days !== null && status !== "out" && ` · ${formatStockDuration(days)}`}
                            </span>
                            {status === "out" ? (
                                <Badge variant="destructive" className="text-2xs px-1.5 py-0">Out</Badge>
                            ) : status === "low" ? (
                                <Badge variant="warning" className="text-2xs px-1.5 py-0">Low</Badge>
                            ) : (
                                <Badge variant="info" className="text-2xs px-1.5 py-0">Soon</Badge>
                            )}
                        </li>
                    ))}
                    {alerts.length > MAX_ROWS && (
                        <li className="text-muted-foreground pt-1.5 text-xs">
                            +{alerts.length - MAX_ROWS} more
                        </li>
                    )}
                </ul>
            )}
        </DashboardCard>
    );
}
