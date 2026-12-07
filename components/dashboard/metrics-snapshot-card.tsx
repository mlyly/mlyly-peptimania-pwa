"use client";

import * as React from "react";
import Link from "next/link";
import {Activity, Plus} from "lucide-react";

import {useMeasurementsData} from "@/components/measurements/use-measurements-data";
import {Button} from "@/components/ui/button";
import {isBuiltinMeasurementType} from "@/lib/measurements/constants";
import {effectiveKind, formatDelta, formatStoredValue} from "@/lib/measurements/derived";

import {DashboardCard} from "./dashboard-card";

const MAX_CUSTOM = 2;

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {month: "short", day: "numeric"});

/**
 * Metrics module (AGENTS.md §5): latest Weight and Blood Pressure (plus up to
 * two custom trackers that have readings), each with a one-tap "log" link
 * that opens the reading form on the Metrics page.
 */
export function MetricsSnapshotCard() {
    const {phase, data} = useMeasurementsData();

    const rows = React.useMemo(() => {
        // Logs arrive newest first.
        const byType = new Map<string, typeof data.logs>();
        for (const log of data.logs) {
            const list = byType.get(log.measurementTypeId);
            if (list) list.push(log);
            else byType.set(log.measurementTypeId, [log]);
        }
        const builtins = data.types.filter((type) => isBuiltinMeasurementType(type.id));
        const custom = data.types
            .filter((type) => !isBuiltinMeasurementType(type.id) && byType.has(type.id))
            .slice(0, MAX_CUSTOM);
        return [...builtins, ...custom].map((type) => {
            const logs = byType.get(type.id) ?? [];
            const kind = effectiveKind(type);
            const latest = logs[0] ?? null;
            const previous = logs[1] ?? null;
            const delta =
                kind === "numeric" && latest && previous
                    ? Number(latest.value) - Number(previous.value)
                    : null;
            return {type, kind, latest, delta: delta !== null && Number.isFinite(delta) ? delta : null};
        });
    }, [data]);

    if (phase.phase !== "ready") return null;

    return (
        <DashboardCard icon={Activity} title="Body metrics" href="/measurements" linkLabel="Trends">
            <ul className="flex flex-col divide-y">
                {rows.map(({type, kind, latest, delta}) => (
                    <li key={type.id} className="flex items-center gap-2 py-1.5 text-sm first:pt-0 last:pb-0">
                        <span className="min-w-0 flex-1 truncate">{type.name}</span>
                        {latest ? (
                            <span className="flex items-baseline gap-1.5 tabular-nums">
                                <span className="font-medium">
                                    {formatStoredValue(latest.value, kind, type.unit)}
                                </span>
                                {delta !== null && delta !== 0 && (
                                    <span className="text-muted-foreground text-xs">{formatDelta(delta)}</span>
                                )}
                                <span className="text-muted-foreground text-xs">
                                    {DATE_FORMAT.format(new Date(latest.timestamp))}
                                </span>
                            </span>
                        ) : (
                            <span className="text-muted-foreground text-xs">No readings</span>
                        )}
                        <Button
                            asChild
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={`Log ${type.name}`}
                        >
                            <Link href={`/measurements?log=${encodeURIComponent(type.id)}`}>
                                <Plus className="size-4" aria-hidden/>
                            </Link>
                        </Button>
                    </li>
                ))}
            </ul>
        </DashboardCard>
    );
}
