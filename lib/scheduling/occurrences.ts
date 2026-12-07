/**
 * The occurrence engine: expands schedules into concrete, calendar-day dose
 * occurrences and matches them against dose logs to derive completion status.
 *
 * Pure functions (no DB access) so the UI and smoke tests can reason about
 * scheduling deterministically. All day math is local-time (see `dates.ts`).
 */
import type {DoseLog, Schedule, ScheduleDefinition} from "@/lib/db/types";

import {
    addDays,
    atTimeOfDay,
    dateOnlyIso,
    daysBetween,
    diffDays,
    formatDay,
    localDateFromIso,
    startOfLocalDay,
    weekdayOf,
} from "./dates";
import {WEEKDAY_LABELS} from "./constants";

/**
 * A concrete instance of a schedule: one dose, on one local calendar day,
 * at the schedule's time of day.
 */
export interface Occurrence {
    /** Stable identity: `${scheduleId}@${YYYY-MM-DD}` — one per schedule per day. */
    key: string;
    scheduleId: string;
    medicationId: string;
    /** The scheduled dose as defined on the schedule. */
    doseAmount: number;
    unit: Schedule["unit"];
    /** Local calendar day (midnight) the dose is due on. */
    date: Date;
    /** Local date-only "YYYY-MM-DD". */
    dateIso: string;
    /** The schedule's time of day, "HH:MM". */
    timeOfDay: string;
    /** Local instant the dose is due at (day + timeOfDay). */
    scheduledAt: Date;
    /** ISO form of `scheduledAt` — the canonical match key against `DoseLog.scheduledFor`. */
    scheduledFor: string;
}

export type OccurrenceStatus = "upcoming" | "due" | "overdue" | "done";

/**
 * Grace window after the due time during which an occurrence is still "due"
 * rather than "overdue" (minutes).
 */
export const OVERDUE_GRACE_MINUTES = 60;

/** Safety bound for range expansion (guards against pathological ranges). */
export const MAX_EXPANSION_DAYS = 400;

/**
 * How far ahead `nextOccurrence` scans. A cycle can be up to 365 on + 365 off
 * days, so one full period plus a day is enough to find the next on-day.
 */
const MAX_NEXT_LOOKAHEAD_DAYS = 731;

/**
 * True when the schedule is paused on the given calendar day: inside one of
 * its pause intervals, or — for a pre-v11 paused schedule that has no
 * recorded interval — on every day.
 */
export function isSchedulePausedOn(schedule: Schedule, day: Date): boolean {
    const iso = dateOnlyIso(day);
    const pauses = schedule.pauses ?? [];
    for (const pause of pauses) {
        if (pause.from <= iso && (pause.until === undefined || iso < pause.until)) return true;
    }
    return !schedule.active && !pauses.some((pause) => pause.until === undefined);
}

/** True for a paused schedule that has no pause interval (paused before v11): it never fires. */
function isLegacyPaused(schedule: Schedule): boolean {
    return !schedule.active && !(schedule.pauses ?? []).some((pause) => pause.until === undefined);
}

/**
 * The definition (dose, cadence, time, start date) in force on a day: the
 * earliest revision whose `until` is after the day, otherwise the schedule's
 * current fields.
 */
export function scheduleDefinitionOn(schedule: Schedule, day: Date): ScheduleDefinition {
    const revisions = schedule.revisions;
    if (!revisions || revisions.length === 0) return schedule;
    const iso = dateOnlyIso(day);
    let best: ScheduleDefinition & { until: string } | null = null;
    for (const revision of revisions) {
        if (iso < revision.until && (best === null || revision.until < best.until)) {
            best = revision;
        }
    }
    return best ?? schedule;
}

/** Cadence rule of one definition, ignoring pauses. */
function definitionFiresOnDay(definition: ScheduleDefinition, day: Date): boolean {
    const start = localDateFromIso(definition.startDate);
    if (!start) return false;
    const offset = diffDays(start, day);
    if (offset < 0) return false;

    switch (definition.frequencyType) {
        case "daily":
            return true;
        case "weekly": {
            const weekdays =
                definition.weekdays && definition.weekdays.length > 0
                    ? definition.weekdays
                    : [weekdayOf(start)];
            return weekdays.includes(weekdayOf(day));
        }
        case "custom_interval": {
            const interval = definition.intervalDays;
            if (!interval || interval < 1) return false;
            return offset % interval === 0;
        }
        case "cycle": {
            const daysOn = definition.daysOn;
            const daysOff = definition.daysOff;
            if (!daysOn || daysOn < 1 || !daysOff || daysOff < 1) return false;
            return offset % (daysOn + daysOff) < daysOn;
        }
    }
}

/**
 * True when the schedule fires on the given calendar day, using the
 * definition in force on that day (see `scheduleDefinitionOn`). A schedule
 * never fires on a paused day (see `isSchedulePausedOn`).
 *
 *  - `daily`: every day from `startDate` onward.
 *  - `weekly`: days whose weekday is in `weekdays` (pre-v3 rows fall back to
 *    the weekday of `startDate`, matching the legacy "once a week" behavior).
 *  - `custom_interval`: every `intervalDays` days, anchored on `startDate`
 *    (i.e. days at whole-multiple offsets from the start).
 *  - `cycle`: `daysOn` consecutive dosing days followed by `daysOff` skipped
 *    days, repeating from `startDate`.
 */
export function scheduleFiresOnDay(schedule: Schedule, day: Date): boolean {
    if (isSchedulePausedOn(schedule, day)) return false;
    return definitionFiresOnDay(scheduleDefinitionOn(schedule, day), day);
}

/**
 * Expands a schedule into occurrences for every day in [from, to] (both
 * inclusive, local calendar days). Only days the schedule fires on produce
 * an occurrence. An inactive schedule yields none.
 */
export function expandSchedule(
    schedule: Schedule,
    from: Date,
    to: Date
): Occurrence[] {
    if (isLegacyPaused(schedule)) return [];
    const range = daysBetween(from, to);
    if (range.length > MAX_EXPANSION_DAYS) {
        throw new Error(
            `Occurrence range of ${range.length} days exceeds the ${MAX_EXPANSION_DAYS}-day safety bound.`
        );
    }

    const occurrences: Occurrence[] = [];
    for (const day of range) {
        if (!scheduleFiresOnDay(schedule, day)) continue;
        const definition = scheduleDefinitionOn(schedule, day);
        const scheduledAt = atTimeOfDay(day, definition.timeOfDay);
        if (!scheduledAt) continue;
        occurrences.push({
            key: `${schedule.id}@${dateOnlyIso(day)}`,
            scheduleId: schedule.id,
            medicationId: definition.medicationId,
            doseAmount: definition.doseAmount,
            unit: definition.unit,
            date: day,
            dateIso: dateOnlyIso(day),
            timeOfDay: definition.timeOfDay,
            scheduledAt,
            scheduledFor: scheduledAt.toISOString(),
        });
    }
    return occurrences;
}

/**
 * Expands every schedule in the list for [from, to] and returns the merged,
 * time-ordered occurrence list (earliest first; ties broken by schedule id
 * for stable rendering).
 */
export function expandSchedules(
    schedules: Schedule[],
    from: Date,
    to: Date
): Occurrence[] {
    const all = schedules.flatMap((schedule) => expandSchedule(schedule, from, to));
    return all.sort(
        (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime() || a.key.localeCompare(b.key)
    );
}

/**
 * Local calendar day ("YYYY-MM-DD") a schedule-linked dose log belongs to:
 * the day of its pinned `scheduledFor` instant when present (so a dose
 * logged late still belongs to the day it was due), otherwise the day of its
 * `timestamp` (pre-v3 logs). Null when neither parses.
 */
export function doseLogOccurrenceDayIso(log: DoseLog): string | null {
    for (const value of [log.scheduledFor, log.timestamp]) {
        if (!value) continue;
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return dateOnlyIso(new Date(parsed));
    }
    return null;
}

/**
 * Finds the dose log that completed the occurrence, if any:
 *  1. Exact: a log created for this occurrence (`scheduledFor` matches).
 *  2. Fallback: a log against the same schedule on the same local calendar
 *     day (see `doseLogOccurrenceDayIso`). This keeps pinned logs attached
 *     after the schedule's time of day is edited or the device changes time
 *     zone (both shift the occurrence's UTC instant), and covers pre-v3 logs
 *     that have no `scheduledFor`. A schedule fires at most once per day, so
 *     the fallback cannot attach a log to the wrong occurrence.
 * Returns null when the occurrence is uncompleted.
 */
export function matchingDoseLog(
    occurrence: Occurrence,
    doseLogs: readonly DoseLog[]
): DoseLog | null {
    let sameDay: DoseLog | null = null;
    for (const log of doseLogs) {
        if (log.scheduleId !== occurrence.scheduleId) continue;
        if (log.scheduledFor === occurrence.scheduledFor) return log;
        if (sameDay === null && doseLogOccurrenceDayIso(log) === occurrence.dateIso) {
            sameDay = log;
        }
    }
    return sameDay;
}

/**
 * The `timestamp` to record when an occurrence is checked off at `now`:
 *  - due on an earlier day → its scheduled instant (catching up on a dose
 *    that was taken but not logged; editable afterwards in the history);
 *  - due today or later → `now` (taken now, possibly early).
 */
export function occurrenceLogTimestamp(occurrence: Occurrence, now: Date = new Date()): string {
    return diffDays(now, occurrence.date) < 0
        ? occurrence.scheduledAt.toISOString()
        : now.toISOString();
}

/** True when the occurrence falls on a local day after `now`'s. */
export function isFutureDayOccurrence(occurrence: Occurrence, now: Date = new Date()): boolean {
    return diffDays(now, occurrence.date) > 0;
}

/**
 * Status of an occurrence relative to `now`:
 *  - `done`: a matching dose log exists.
 *  - `due`: the due instant is now (or within the grace window).
 *  - `overdue`: past the grace window, unlogged.
 *  - `upcoming`: not yet due.
 */
export function occurrenceStatus(
    occurrence: Occurrence,
    doseLogs: readonly DoseLog[],
    now: Date = new Date()
): OccurrenceStatus {
    if (matchingDoseLog(occurrence, doseLogs) !== null) return "done";
    const graceMs = OVERDUE_GRACE_MINUTES * 60 * 1000;
    if (occurrence.scheduledAt.getTime() + graceMs < now.getTime()) return "overdue";
    return occurrence.scheduledAt.getTime() <= now.getTime() ? "due" : "upcoming";
}

/**
 * Attach statuses to a list of occurrences in one pass over the log set.
 * (Returns new objects; input list is not mutated.)
 */
export function withStatuses(
    occurrences: readonly Occurrence[],
    doseLogs: readonly DoseLog[],
    now: Date = new Date()
): (Occurrence & { status: OccurrenceStatus })[] {
    return occurrences.map((occurrence) => ({
        ...occurrence,
        status: occurrenceStatus(occurrence, doseLogs, now),
    }));
}

/**
 * Occurrences due on a single calendar day (the "agenda" for that day),
 * time-ordered, with statuses.
 */
export function dayAgenda(
    schedules: Schedule[],
    doseLogs: readonly DoseLog[],
    day: Date,
    now: Date = new Date()
): (Occurrence & { status: OccurrenceStatus })[] {
    return withStatuses(expandSchedules(schedules, day, day), doseLogs, now);
}

/**
 * Occurrences in [from, to] with statuses — the building block for the
 * calendar's "upcoming N days" preview and range queries.
 */
export function rangeAgenda(
    schedules: Schedule[],
    doseLogs: readonly DoseLog[],
    from: Date,
    to: Date,
    now: Date = new Date()
): (Occurrence & { status: OccurrenceStatus })[] {
    return withStatuses(expandSchedules(schedules, from, to), doseLogs, now);
}

/**
 * "Today's doses" (AGENTS.md §5.1 Quick Log): every active schedule's
 * occurrence on the given day (default: today), time-ordered, with statuses.
 */
export function dayOccurrences(
    schedules: Schedule[],
    doseLogs: readonly DoseLog[],
    day?: Date,
    now: Date = new Date()
): (Occurrence & { status: OccurrenceStatus })[] {
    const target = day ?? now;
    return dayAgenda(schedules, doseLogs, target, now);
}

/**
 * Past occurrences in the trailing window (default 48 h) that were never
 * logged — candidates for "make up" logging from the checklist.
 */
export function missedOccurrences(
    schedules: Schedule[],
    doseLogs: readonly DoseLog[],
    windowHours = 48,
    now: Date = new Date()
): (Occurrence & { status: OccurrenceStatus })[] {
    const windowStart = new Date(now.getTime() - windowHours * 60 * 60 * 1000);
    const startDay = localDateFromIso(dateOnlyIso(windowStart)) ?? windowStart;
    const occurrences = rangeAgenda(schedules, doseLogs, startDay, now, now);
    return occurrences.filter(
        (o) => o.scheduledAt.getTime() < now.getTime() && o.status !== "done"
    );
}

/** Occurrences on a day that have completed, for "x of y" progress lines. */
export function completionSummary(
    occurrences: readonly (Occurrence & { status: OccurrenceStatus })[]
): { done: number; total: number; missed: number } {
    let done = 0;
    let missed = 0;
    for (const occurrence of occurrences) {
        if (occurrence.status === "done") done += 1;
        else if (occurrence.status === "overdue") missed += 1;
    }
    return {done, total: occurrences.length, missed};
}

/**
 * Next occurrence of a schedule at or after `from` (scans far enough ahead to
 * cover the longest custom interval or on/off cycle). Returns null for
 * schedules that never fire (e.g. a malformed custom interval) or that are
 * inactive.
 */
export function nextOccurrence(schedule: Schedule, from: Date = new Date()): Date | null {
    if (isLegacyPaused(schedule)) return null;
    // Paused for good from (or before) today: nothing is coming.
    const fromIso = dateOnlyIso(from);
    if ((schedule.pauses ?? []).some((pause) => pause.until === undefined && pause.from <= fromIso)) {
        return null;
    }
    for (let offset = 0; offset <= MAX_NEXT_LOOKAHEAD_DAYS; offset += 1) {
        const day = addDays(from, offset);
        if (!scheduleFiresOnDay(schedule, day)) continue;
        const at = atTimeOfDay(day, scheduleDefinitionOn(schedule, day).timeOfDay);
        if (!at) continue;
        if (offset === 0 && at.getTime() < from.getTime()) continue;
        return at;
    }
    return null;
}

/**
 * First local day ("YYYY-MM-DD") a pause, resume or edit of the schedule
 * should apply to: today, unless today's dose (under the definition in force
 * today, ignoring pauses) is already logged or its time has passed — that
 * occurrence is history, so the change starts tomorrow.
 */
export function scheduleChangeEffectiveDate(
    schedule: Schedule,
    doseLogs: readonly DoseLog[],
    now: Date = new Date()
): string {
    const today = startOfLocalDay(now);
    const todayIso = dateOnlyIso(today);
    const definition = scheduleDefinitionOn(schedule, today);
    if (definitionFiresOnDay(definition, today)) {
        const at = atTimeOfDay(today, definition.timeOfDay);
        const loggedToday = doseLogs.some(
            (log) => log.scheduleId === schedule.id && doseLogOccurrenceDayIso(log) === todayIso
        );
        if (loggedToday || (at !== null && at.getTime() <= now.getTime())) {
            return dateOnlyIso(addDays(today, 1));
        }
    }
    return todayIso;
}

/**
 * Human summary of a schedule's cadence alone, e.g. "Daily", "Mon & Fri" or
 * "Every 3 days" (re-used by the medications module's row labels).
 */
export function scheduleCadenceLabel(schedule: Schedule): string {
    switch (schedule.frequencyType) {
        case "daily":
            return "Daily";
        case "weekly":
            return weekdaySummary(schedule);
        case "custom_interval":
            return schedule.intervalDays
                ? `Every ${schedule.intervalDays} ${schedule.intervalDays === 1 ? "day" : "days"}`
                : "Custom";
        case "cycle":
            return schedule.daysOn && schedule.daysOff
                ? `${schedule.daysOn} ${schedule.daysOn === 1 ? "day" : "days"} on · ` +
                `${schedule.daysOff} ${schedule.daysOff === 1 ? "day" : "days"} off`
                : "Days on/off";
    }
}

/** Current position inside an on/off (`cycle`) schedule. */
export interface CyclePhaseStatus {
    /** Whether the schedule is currently in its on- or off-run. */
    phase: "on" | "off";
    /** 1-based day within the current run (e.g. 3 for the third on-day). */
    dayNumber: number;
    /** Length of the current run in days (`daysOn` or `daysOff`). */
    runLength: number;
    /** Days remaining in the current run, including today. */
    daysLeft: number;
    /** The phase that begins when the current run ends. */
    nextPhase: "on" | "off";
    /** Local midnight of the first day of the next run. */
    nextPhaseStart: Date;
}

/**
 * Where a cycle schedule sits in its on/off rhythm on `from`'s local day.
 * Returns null for non-cycle schedules, malformed cycles, invalid start dates
 * and dates before the schedule starts.
 */
export function cyclePhaseStatus(
    schedule: Schedule,
    from: Date = new Date()
): CyclePhaseStatus | null {
    if (schedule.frequencyType !== "cycle") return null;
    const daysOn = schedule.daysOn;
    const daysOff = schedule.daysOff;
    if (!daysOn || daysOn < 1 || !daysOff || daysOff < 1) return null;
    const start = localDateFromIso(schedule.startDate);
    if (!start) return null;
    const offset = diffDays(start, from);
    if (offset < 0) return null;

    const cycleLength = daysOn + daysOff;
    const position = offset % cycleLength;
    const phase = position < daysOn ? "on" : "off";
    const dayNumber = phase === "on" ? position + 1 : position - daysOn + 1;
    const runLength = phase === "on" ? daysOn : daysOff;
    const daysLeft = runLength - dayNumber + 1;

    return {
        phase,
        dayNumber,
        runLength,
        daysLeft,
        nextPhase: phase === "on" ? "off" : "on",
        nextPhaseStart: addDays(startOfLocalDay(from), daysLeft),
    };
}

/**
 * Human line for an active on/off run, e.g.
 * "On day 3 of 5 · Off starts Tue, Feb 10 · 3 days left".
 * Returns null when the schedule is not a cycle or has not started yet.
 */
export function cyclePhaseLabel(
    schedule: Schedule,
    from: Date = new Date()
): string | null {
    const status = cyclePhaseStatus(schedule, from);
    if (!status) return null;
    const phase = status.phase === "on" ? "On" : "Off";
    const nextPhase = status.nextPhase === "on" ? "On" : "Off";
    const days = status.daysLeft === 1 ? "day" : "days";
    return (
        `${phase} day ${status.dayNumber} of ${status.runLength} · ` +
        `${nextPhase} starts ${formatDay(status.nextPhaseStart)} · ` +
        `${status.daysLeft} ${days} left`
    );
}

/**
 * Full schedule summary, e.g. "Daily · 8:00 AM", "Mon & Fri · 9:00 PM" or
 * "Every 3 days · 7:30 AM".
 */
export function occurrenceScheduleSummary(schedule: Schedule): string {
    return `${scheduleCadenceLabel(schedule)} · ${formatTimeOfDay(schedule.timeOfDay)}`;
}

function weekdaySummary(schedule: Schedule): string {
    const days =
        schedule.weekdays && schedule.weekdays.length > 0
            ? [...schedule.weekdays].sort((a, b) => a - b)
            : [weekdayOf(localDateFromIso(schedule.startDate) ?? new Date())];
    if (days.length === 7) return "Every day";
    const labels = days.map((day) => WEEKDAY_LABELS[day]);
    if (labels.length === 1) return labels[0];
    return `${labels.slice(0, -1).join(", ")} & ${labels[labels.length - 1]}`;
}

/** "08:00" → "08:00 AM" (locale-aware clock rendering). */
export function formatTimeOfDay(timeOfDay: string): string {
    const match = /^(\d{2}):(\d{2})$/.exec(timeOfDay.trim());
    if (!match) return timeOfDay;
    const date = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
    return date.toLocaleTimeString(undefined, {hour: "2-digit", minute: "2-digit"});
}
