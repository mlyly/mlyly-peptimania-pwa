"use client";

import * as React from "react";
import {ChartSpline} from "lucide-react";

import type {TrackerData} from "@/components/scheduling/use-tracker-data";
import {buildPkConcentrationSeries} from "@/lib/pharmacokinetics";
import {
    buildConcentrationChartRows,
    concentrationAtInstant,
    convertConcentration,
    formatConcentration,
    hasHalfLife,
    SERIES_COLORS,
    seriesKey,
} from "@/lib/pharmacokinetics/charting";
import {useAppSettings} from "@/lib/settings";

import {DashboardCard} from "./dashboard-card";

const HOUR_MS = 3_600_000;
const PAST_MS = 7 * 24 * HOUR_MS;
const FUTURE_MS = 3 * 24 * HOUR_MS;
const WIDTH = 300;
const HEIGHT = 72;

/**
 * Pharmacokinetic module (AGENTS.md §5): a lightweight SVG sparkline of the
 * last 7 days plus a 3-day projection, honouring the chart page's unit and
 * hidden-medication settings. Deliberately Recharts-free so the dashboard
 * bundle stays small; the full chart lives on /pharmacokinetics.
 */
export function PkSnapshotCard({data}: { data: TrackerData }) {
    const {settings} = useAppSettings();
    const unit = settings["pk.chartUnit"];
    const hidden = settings["pk.hiddenMedicationIds"];

    // Minute-resolution "now" is plenty for a 10-day overview.
    const [nowMs] = React.useState(() => Date.now());

    const model = React.useMemo(() => {
        const hiddenIds = new Set(hidden);
        const medications = data.medications.filter(
            (medication) => hasHalfLife(medication) && !hiddenIds.has(medication.id)
        );
        if (medications.length === 0) return null;
        try {
            const result = buildPkConcentrationSeries(
                {medications, schedules: data.schedules, doseLogs: data.doseLogs},
                {
                    start: nowMs - PAST_MS,
                    end: nowMs + FUTURE_MS,
                    now: nowMs,
                    stepMinutes: 120,
                    maxPoints: 240,
                    includePastScheduledDoses: false,
                }
            );
            const series = result.series.filter((item) => item.points.length > 1);
            if (series.length === 0) return null;
            const rows = buildConcentrationChartRows(series, unit);
            let max = 0;
            for (const row of rows) {
                for (const item of series) max = Math.max(max, row[seriesKey(item.medicationId)] ?? 0);
            }
            // All-zero curves (no doses in the window) read better as text.
            if (max <= 0) return null;
            return {series, rows, max};
        } catch {
            return null;
        }
    }, [data.medications, data.schedules, data.doseLogs, hidden, unit, nowMs]);

    const colorById = React.useMemo(
        () =>
            new Map(
                data.medications.map((medication, index) => [
                    medication.id,
                    SERIES_COLORS[index % SERIES_COLORS.length],
                ])
            ),
        [data.medications]
    );

    if (!data.medications.some(hasHalfLife)) return null;

    const start = nowMs - PAST_MS;
    const span = PAST_MS + FUTURE_MS;
    const x = (t: number) => ((t - start) / span) * WIDTH;
    const y = (v: number) => (model && model.max > 0 ? HEIGHT - 2 - (v / model.max) * (HEIGHT - 4) : HEIGHT - 2);
    const nowX = x(nowMs);

    return (
        <DashboardCard icon={ChartSpline} title="Concentration" href="/pharmacokinetics" linkLabel="Full chart">
            {model ? (
                <div className="flex flex-col gap-2">
                    <svg
                        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                        preserveAspectRatio="none"
                        className="h-18 w-full overflow-visible"
                        role="img"
                        aria-label="Estimated concentration over the last 7 days and next 3 days"
                    >
                        <line x1={nowX} x2={nowX} y1={0} y2={HEIGHT} className="stroke-border" strokeDasharray="3 3"/>
                        {model.series.map((item) => {
                            const key = seriesKey(item.medicationId);
                            const path = model.rows
                                .map((row, i) => `${i === 0 ? "M" : "L"}${x(row.timestamp).toFixed(1)},${y(row[key] ?? 0).toFixed(1)}`)
                                .join("");
                            return (
                                <path
                                    key={key}
                                    d={path}
                                    fill="none"
                                    stroke={colorById.get(item.medicationId) ?? "var(--chart-1)"}
                                    strokeWidth={1.75}
                                    vectorEffect="non-scaling-stroke"
                                    strokeLinejoin="round"
                                />
                            );
                        })}
                    </svg>
                    <div className="text-muted-foreground flex justify-between text-2xs">
                        <span>7 days ago</span>
                        <span>now</span>
                        <span>+3 days</span>
                    </div>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {model.series.slice(0, 4).map((item) => (
                            <li key={item.medicationId} className="flex items-center gap-1.5">
                                <span
                                    className="size-2 rounded-full"
                                    style={{backgroundColor: colorById.get(item.medicationId)}}
                                    aria-hidden
                                />
                                <span className="font-medium">{item.medicationName}</span>
                                <span className="text-muted-foreground tabular-nums">
                                    {formatConcentration(
                                        convertConcentration(concentrationAtInstant(item.points, nowMs), unit),
                                        unit
                                    )}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : (
                <p className="text-muted-foreground text-sm">
                    No doses in the last week or scheduled ahead to plot.
                </p>
            )}
        </DashboardCard>
    );
}
