"use client";

import * as React from "react";
import {ChevronLeft, ChevronRight} from "lucide-react";

import type {MedicationType} from "@/lib/db/types";
import {isInjectableMedicationType} from "@/lib/medications/constants";
import {addDays, dateOnlyIso, formatMonthYear, isSameLocalDay, startOfLocalDay,} from "@/lib/scheduling/dates";
import {useNow} from "@/lib/hooks/use-now";
import {
    isFutureDayOccurrence,
    matchingDoseLog,
    type Occurrence,
    occurrenceLogTimestamp,
    rangeAgenda,
} from "@/lib/scheduling/occurrences";
import {recentInjectionSites} from "@/lib/scheduling/derived";
import {deleteDoseLog, logDose} from "@/lib/scheduling/service";
import {cn} from "@/lib/utils";

import {InjectionSiteDialog} from "@/components/dose-logs/injection-site-dialog";
import {Button} from "@/components/ui/button";
import {type ChecklistItem, ChecklistRow,} from "./today-checklist";
import type {TrackerData} from "./use-tracker-data";

type StatusedOccurrence = Occurrence & { status: "upcoming" | "due" | "overdue" | "done" };

/** Dot colors per medication type (calendar heat cells). */
const DOT_CLASS: Record<MedicationType, string> = {
    peptide: "bg-type-peptide",
    injection: "bg-type-injection",
    pill: "bg-type-pill",
    liquid: "bg-type-liquid",
    supplement: "bg-type-supplement",
    other: "bg-muted-foreground/50",
};

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface ScheduleCalendarProps {
    data: TrackerData;
    /** Local calendar day currently selected (controlled by the parent). */
    selectedDate: Date;
    onSelectDate: (date: Date) => void;
    /** Called after a log/un-log mutation. */
    onChanged: () => void;
    /** Called when a mutation fails (the manager shows an error toast). */
    onError?: (error: unknown, prefix: string) => void;
    busy?: boolean;
}

/**
 * Month grid + day agenda: the calendar/agenda view of the scheduling module.
 *
 * Each day cell shows one dot per medication with doses that day; selecting a
 * day reveals its agenda below, where occurrences can be checked off (logging
 * them) or un-checked (undoing checklist-created logs) — past days included,
 * which doubles as the make-up flow.
 */
export function ScheduleCalendar({
                                     data,
                                     selectedDate,
                                     onSelectDate,
                                     onChanged,
                                     onError,
                                     busy = false,
                                 }: ScheduleCalendarProps) {
    const now = useNow();
    const medications = React.useMemo(
        () => new Map(data.medications.map((m) => [m.id, m])),
        [data.medications]
    );
    const schedules = React.useMemo(
        () => new Map(data.schedules.map((s) => [s.id, s])),
        [data.schedules]
    );
    const recentSites = React.useMemo(
        () => recentInjectionSites(data.doseLogs, now),
        [data.doseLogs, now]
    );
    const [actingKey, setActingKey] = React.useState<string | null>(null);
    /** Occurrence waiting for its injection site in the body-map dialog. */
    const [sitePrompt, setSitePrompt] = React.useState<ChecklistItem | null>(null);

    const viewYear = selectedDate.getFullYear();
    const viewMonth = selectedDate.getMonth();
    const monthStart = new Date(viewYear, viewMonth, 1);
    // Anchor the 6×7 grid to the Sunday on/before the 1st.
    const gridStart = addDays(monthStart, -monthStart.getDay());
    const gridEnd = addDays(gridStart, 41);

    const cells = React.useMemo(
        () => Array.from({length: 42}, (_, index) => addDays(gridStart, index)),
        [gridStart]
    );

    // Occurrences across the whole visible grid, keyed by calendar day.
    const occurrencesByDay = React.useMemo(() => {
        const list = rangeAgenda(data.schedules, data.doseLogs, gridStart, gridEnd, now);
        const byDay = new Map<string, StatusedOccurrence[]>();
        for (const occurrence of list) {
            const bucket = byDay.get(occurrence.dateIso) ?? [];
            bucket.push(occurrence as StatusedOccurrence);
            byDay.set(occurrence.dateIso, bucket);
        }
        return byDay;
    }, [data.schedules, data.doseLogs, gridStart, gridEnd, now]);

    const selectedDay = React.useMemo(() => startOfLocalDay(selectedDate), [selectedDate]);
    const selectedOccurrences = React.useMemo(
        () => occurrencesByDay.get(dateOnlyIso(selectedDay)) ?? [],
        [occurrencesByDay, selectedDay]
    );

    const agendaItems = React.useMemo(
        () =>
            selectedOccurrences.map((occurrence): ChecklistItem => {
                const matched = matchingDoseLog(occurrence, data.doseLogs);
                return {
                    occurrence: {...occurrence, status: matched ? "done" : occurrence.status},
                    medication: medications.get(occurrence.medicationId) ?? null,
                    schedule: schedules.get(occurrence.scheduleId) ?? null,
                    // Logs pinned to an occurrence (checklist / calendar /
                    // notification centre) can be un-logged from here.
                    canUndo: Boolean(matched?.scheduledFor),
                    lockedUntilDay: !matched && isFutureDayOccurrence(occurrence, now),
                };
            }),
        [selectedOccurrences, data.doseLogs, medications, schedules, now]
    );

    const logItem = React.useCallback(
        async (item: ChecklistItem, injectionSite: string | undefined): Promise<boolean> => {
            const {occurrence} = item;
            setActingKey(occurrence.key);
            try {
                await logDose({
                    medicationId: occurrence.medicationId,
                    scheduleId: occurrence.scheduleId,
                    doseAmount: occurrence.doseAmount,
                    unit: occurrence.unit,
                    scheduledFor: occurrence.scheduledFor,
                    timestamp: occurrenceLogTimestamp(occurrence, new Date()),
                    injectionSite,
                });
                onChanged();
                return true;
            } catch (error: unknown) {
                onError?.(error, "Could not update the dose log");
                return false;
            } finally {
                setActingKey(null);
            }
        },
        [onChanged, onError]
    );

    const toggleItem = React.useCallback(
        async (item: ChecklistItem) => {
            const {occurrence} = item;
            const done = occurrence.status === "done";
            if (!done && item.lockedUntilDay) return; // future day — can't be taken yet
            if (!done && isInjectableMedicationType(item.medication?.type)) {
                // Ask for the approximate injection site before writing the log.
                setSitePrompt(item);
                return;
            }
            setActingKey(occurrence.key);
            try {
                if (done) {
                    if (!item.canUndo) return;
                    const matched = matchingDoseLog(occurrence, data.doseLogs);
                    if (matched) await deleteDoseLog(matched.id);
                } else {
                    await logDose({
                        medicationId: occurrence.medicationId,
                        scheduleId: occurrence.scheduleId,
                        doseAmount: occurrence.doseAmount,
                        unit: occurrence.unit,
                        scheduledFor: occurrence.scheduledFor,
                        timestamp: occurrenceLogTimestamp(occurrence, new Date()),
                    });
                }
                onChanged();
            } catch (error: unknown) {
                onError?.(error, "Could not update the dose log");
            } finally {
                setActingKey(null);
            }
        },
        [data.doseLogs, onChanged, onError]
    );

    const moveMonth = (delta: number) => {
        onSelectDate(new Date(viewYear, viewMonth + delta, 1));
    };

    return (
        <div className="flex flex-col gap-4">
            {/* Month navigation */}
            <div className="flex items-center justify-between">
                <Button
                    variant="outline"
                    size="icon"
                    className="size-8"
                    onClick={() => moveMonth(-1)}
                    aria-label="Previous month"
                >
                    <ChevronLeft className="size-4" aria-hidden/>
                </Button>
                <h2 className="text-sm font-semibold tabular-nums">
                    {formatMonthYear(selectedDate)}
                </h2>
                <div className="flex items-center gap-1">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onSelectDate(now)}
                        className="h-8"
                    >
                        Today
                    </Button>
                    <Button
                        variant="outline"
                        size="icon"
                        className="size-8"
                        onClick={() => moveMonth(1)}
                        aria-label="Next month"
                    >
                        <ChevronRight className="size-4" aria-hidden/>
                    </Button>
                </div>
            </div>

            {/* Grid */}
            <div className="grid grid-cols-7 gap-1">
                {WEEKDAY_HEADERS.map((label) => (
                    <div
                        key={label}
                        className="text-muted-foreground text-center text-2xs font-medium"
                    >
                        {label}
                    </div>
                ))}
                {cells.map((day) => {
                    const iso = dateOnlyIso(day);
                    const dayLabel = String(day.getDate()).padStart(2, "0");
                    const inMonth = day.getMonth() === viewMonth;
                    const isToday = isSameLocalDay(day, now);
                    const isSelected = isSameLocalDay(day, selectedDate);
                    const dayOccurrences = occurrencesByDay.get(iso) ?? [];
                    const visible = dayOccurrences.slice(0, 3);
                    const overflow = dayOccurrences.length - visible.length;
                    return (
                        <button
                            key={iso}
                            type="button"
                            onClick={() => onSelectDate(day)}
                            aria-pressed={isSelected}
                            aria-label={`${formatMonthYear(day)} ${dayLabel}, ${
                                dayOccurrences.length
                            } dose${dayOccurrences.length === 1 ? "" : "s"}`}
                            className={cn(
                                "relative flex h-11 flex-col items-center justify-center gap-0.5 rounded-lg border text-xs tabular-nums transition-colors sm:h-14",
                                !inMonth && "text-muted-foreground/50",
                                isSelected
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "hover:bg-accent",
                                isToday && !isSelected && "border-ring font-semibold"
                            )}
                        >
                            <span>{dayLabel}</span>
                            {dayOccurrences.length > 0 && (
                                <span className="flex items-center gap-0.5">
                                    {visible.map((occurrence) => {
                                        const medication = medications.get(
                                            occurrence.medicationId
                                        );
                                        const done = occurrence.status === "done";
                                        const type = medication?.type ?? "other";
                                        return (
                                            <span
                                                key={occurrence.key}
                                                className={cn(
                                                    "size-1.5 rounded-full",
                                                    DOT_CLASS[type],
                                                    !inMonth && "opacity-60",
                                                    done && "opacity-40",
                                                    isSelected && "bg-primary-foreground/90"
                                                )}
                                            />
                                        );
                                    })}
                                    {overflow > 0 && (
                                        <span className="text-[9px] leading-none">+{overflow}</span>
                                    )}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Agenda for the selected day */}
            <section className="flex flex-col gap-2">
                <p className="text-muted-foreground inline-flex items-center gap-1.5 text-2xs font-medium tracking-wide uppercase">
                    <span className="text-foreground text-xs font-semibold normal-case">
                        {selectedOccurrences.length}
                    </span>
                    dose{selectedOccurrences.length === 1 ? "" : "s"} ·{" "}
                    {selectedDate.toLocaleDateString(undefined, {
                        weekday: "long",
                        month: "long",
                        day: "2-digit",
                        year: "numeric",
                    })}
                </p>
                {selectedOccurrences.length === 0 ? (
                    <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-6 text-center text-sm">
                        Nothing scheduled for this day.
                    </p>
                ) : (
                    <ul className="flex flex-col gap-1.5">
                        {agendaItems.map((item) => (
                            <ChecklistRow
                                key={item.occurrence.key}
                                item={item}
                                busy={busy || actingKey === item.occurrence.key}
                                onToggle={() => void toggleItem(item)}
                            />
                        ))}
                    </ul>
                )}
                {selectedDate < startOfLocalDay(now) && (
                    <p className="text-muted-foreground text-xs">
                        Tip: checking off a past dose records it at its scheduled time — adjust
                        the time in the dose history if you took it later.
                    </p>
                )}
            </section>

            <InjectionSiteDialog
                open={sitePrompt !== null}
                onOpenChange={(open) => {
                    if (!open) setSitePrompt(null);
                }}
                medicationName={sitePrompt?.medication?.name}
                busy={busy || actingKey !== null}
                recentSites={recentSites}
                onConfirm={(site) =>
                    sitePrompt ? logItem(sitePrompt, site) : Promise.resolve(false)
                }
            />
        </div>
    );
}
