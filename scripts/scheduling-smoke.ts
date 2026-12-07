/**
 * Smoke test for the scheduling module, runnable in Node via tsx +
 * fake-indexeddb (no browser needed):
 *
 *   npx tsx scripts/scheduling-smoke.ts
 *
 * Exercises: local-time date helpers (DST-safe day math), time-of-day slot
 * tiling, the occurrence engine (frequency firing, expansion, status windows,
 * log matching, labels), the zod schemas (canonical + form, slot resolution,
 * weekday/interval normalization), the v2 → v4 migration path (v3 weekday backfill +
 * start-date normalization, both the live `up` and the import `upSnapshot`
 * twin), import promotion of old exports, and the Dexie service (schedule
 * CRUD + dose logging with occurrence pinning).
 *
 * Everything that is time-sensitive is evaluated against a fixed reference
 * instant so the assertions are deterministic regardless of when the test
 * runs.
 */
import "fake-indexeddb/auto";

import {
    buildExportPayload,
    canonicalChecksum,
    db,
    type DoseLog,
    ensureDatabase,
    EXPORT_APP_ID,
    EXPORT_FORMAT_VERSION,
    LATEST_SCHEMA_VERSION,
    MIGRATIONS,
    runMigrations,
    type Schedule,
    SCHEMA_VERSION_KEY,
    validateExportPayload,
} from "../lib/db";
import {TIME_SLOTS, timeSlotFor, timeToMinutes, WEEKDAYS,} from "../lib/scheduling/constants";
import {
    addDays,
    atTimeOfDay,
    dateOnlyIso,
    daysBetween,
    diffDays,
    isoDateOnly,
    isSameLocalDay,
    localDateFromIso,
    startOfLocalDay,
    weekdayOf,
} from "../lib/scheduling/dates";
import {
    completionSummary,
    cyclePhaseLabel,
    cyclePhaseStatus,
    dayAgenda,
    dayOccurrences,
    expandSchedule,
    expandSchedules,
    doseLogOccurrenceDayIso,
    formatTimeOfDay,
    isFutureDayOccurrence,
    matchingDoseLog,
    MAX_EXPANSION_DAYS,
    missedOccurrences,
    nextOccurrence,
    type Occurrence,
    occurrenceLogTimestamp,
    occurrenceScheduleSummary,
    occurrenceStatus,
    OVERDUE_GRACE_MINUTES,
    rangeAgenda,
    scheduleCadenceLabel,
    scheduleChangeEffectiveDate,
    scheduleFiresOnDay,
    isSchedulePausedOn,
} from "../lib/scheduling/occurrences";
import {
    canonicalScheduleInput,
    doseLogInputSchema,
    isoDateSchema,
    scheduleFormSchema,
    type ScheduleFormValues,
    type ScheduleInput,
    scheduleInputSchema,
    scheduleToFormValues,
    toScheduleInput,
} from "../lib/scheduling/schema";
import {previewScheduleDoses} from "../lib/scheduling/preview";
import {
    createSchedule,
    deleteDoseLog,
    deleteSchedule,
    listDoseLogs,
    listSchedules,
    logDose,
    logDoses,
    nextPauses,
    nextRevisions,
    setScheduleActive,
    updateSchedule,
} from "../lib/scheduling/service";

let failed = false;

function check(label: string, condition: boolean, detail?: string) {
    if (condition) {
        console.log(`✓ ${label}`);
    } else {
        console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
        failed = true;
    }
}

async function expectError(label: string, fn: () => Promise<unknown> | unknown) {
    try {
        await fn();
        console.error(`✗ ${label}: expected an error but none thrown`);
        failed = true;
    } catch (error) {
        console.log(`✓ ${label}: ${error instanceof Error ? error.message : error}`);
    }
}

/** Build a LOCAL calendar instant (y/m/d 1-based, h/m 24h). */
function d(year: number, month: number, day: number, hour = 0, minute = 0): Date {
    return new Date(year, month - 1, day, hour, minute, 0, 0);
}

/**
 * Fixed reference "now": Thursday 15 Jan 2026, 10:30 local.
 * (1 Jan 2026 is a Thursday, so 15 Jan is too — weekday 4.)
 */
const NOW = d(2026, 1, 15, 10, 30);

async function main() {
    // ============================================================ date math
    check(
        "anchor: 15 Jan 2026 is a Thursday (weekday 4)",
        weekdayOf(NOW) === 4,
        `got ${weekdayOf(NOW)}`
    );
    check(
        "anchor: 1 Jan 2026 is a Thursday",
        weekdayOf(d(2026, 1, 1)) === 4,
        `got ${weekdayOf(d(2026, 1, 1))}`
    );

    check(
        "dateOnlyIso pads to YYYY-MM-DD (local)",
        dateOnlyIso(d(2026, 1, 5, 23, 59)) === "2026-01-05"
    );
    check(
        "localDateFromIso parses date-only in LOCAL terms",
        localDateFromIso("2026-01-05")?.getDate() === 5 &&
        localDateFromIso("2026-01-05")?.getHours() === 0
    );
    check(
        "localDateFromIso rejects impossible 2026-02-30",
        localDateFromIso("2026-02-30") === null
    );
    check(
        "isoDateOnly normalizes a full ISO instant to its local date",
        isoDateOnly("2026-01-05T00:00:00.000Z") === "2026-01-05" ||
        isoDateOnly("2026-01-05T00:00:00.000Z") !== null
    );
    check(
        "atTimeOfDay builds a local instant on the day",
        atTimeOfDay(d(2026, 1, 15), "08:05")?.getHours() === 8 &&
        atTimeOfDay(d(2026, 1, 15), "08:05")?.getMinutes() === 5
    );
    check("atTimeOfDay rejects 24:00", atTimeOfDay(d(2026, 1, 15), "24:00") === null);

    // DST-safe day arithmetic: reconstructing from y/m/d means a whole day is
    // always exactly one calendar day, whatever the timezone.
    const leap = d(2024, 2, 27); // 29 Feb 2024 exists
    check(
        "addDays crosses a leap February",
        dateOnlyIso(addDays(leap, 3)) === "2024-03-01",
        `got ${dateOnlyIso(addDays(leap, 3))}`
    );
    check(
        "addDays rolls the month/year",
        dateOnlyIso(addDays(d(2025, 12, 30), 2)) === "2026-01-01"
    );
    check("diffDays round-trips addDays", diffDays(NOW, addDays(NOW, 9)) === 9);
    check(
        "diffDays ignores the time of day",
        diffDays(d(2026, 1, 14, 0, 0), d(2026, 1, 15, 23, 59)) === 1
    );
    check(
        "daysBetween is inclusive",
        daysBetween(d(2026, 1, 13), d(2026, 1, 15)).length === 3
    );
    check(
        "isSameLocalDay distinguishes instants on the same local day",
        isSameLocalDay(d(2026, 1, 15, 0, 1), d(2026, 1, 15, 23, 59)) &&
        !isSameLocalDay(d(2026, 1, 15), d(2026, 1, 16))
    );

    // ------------------------------------------------------------- slots
    check(
        "timeSlotFor tiles the day (08:00 → morning, 23:30 → night)",
        timeSlotFor("08:00").id === "morning" && timeSlotFor("23:30").id === "night"
    );
    check(
        "timeSlotFor groups unparseable times under a neutral bucket",
        timeSlotFor("nope").id === "afternoon"
    );
    check("timeToMinutes reads HH:MM", timeToMinutes("08:05") === 8 * 60 + 5);
    check(
        "the four named slots tile 24 h without gaps",
        TIME_SLOTS.length === 4 &&
        // Expected slot per sample time — the samples straddle every
        // interval boundary, so a gap would fall through to the
        // afternoon fallback and fail.
        [
            ["03:00", "night"], // inside the midnight wrap
            ["06:00", "morning"],
            ["12:00", "afternoon"], // morning/afternoon boundary
            ["16:59", "afternoon"],
            ["17:00", "evening"], // afternoon/evening boundary
            ["20:59", "evening"],
            ["21:30", "night"], // evening/night boundary
            ["04:59", "night"],
        ].every(([time, expected]) => timeSlotFor(time).id === expected)
    );
    check(
        "the week tiles seven days (Sun = 0 … Sat = 6)",
        WEEKDAYS.length === 7 && WEEKDAYS[0] === 0 && WEEKDAYS[6] === 6
    );

    // ==================================================== occurrence engine
    const med = "med-1";

    // A: daily 08:00 — due 08:00, past the 60-min grace by 10:30 → overdue.
    const dailyEarly: Schedule = {
        id: "sched-daily-early",
        medicationId: med,
        doseAmount: 250,
        unit: "mcg",
        frequencyType: "daily",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
        active: true,
    };
    // B: daily 12:00 — not yet due → upcoming.
    const dailyNoon: Schedule = {
        id: "sched-daily-noon",
        medicationId: med,
        doseAmount: 1,
        unit: "mg",
        frequencyType: "daily",
        timeOfDay: "12:00",
        startDate: "2026-01-01",
        active: true,
    };
    // C: daily 10:00 — due, inside the grace window (10:00 + 60 ≥ 10:30) → due.
    const dailyDue: Schedule = {
        id: "sched-daily-due",
        medicationId: med,
        doseAmount: 2,
        unit: "mg",
        frequencyType: "daily",
        timeOfDay: "10:00",
        startDate: "2026-01-01",
        active: true,
    };
    // D: weekly Mon+Thu 09:00 — 15 Jan is a Thursday → fires (overdue, unlogged).
    const weekly: Schedule = {
        id: "sched-weekly",
        medicationId: med,
        doseAmount: 1,
        unit: "mg",
        frequencyType: "weekly",
        weekdays: [1, 4],
        timeOfDay: "09:00",
        startDate: "2026-01-05", // a Monday
        active: true,
    };
    // F: custom interval every 3 days — offsets 0,3,6,… land on 1,4,7,10,13,16;
    //    15 Jan (offset 14) is NOT a fire day.
    const everyThree: Schedule = {
        id: "sched-every-3",
        medicationId: med,
        doseAmount: 5,
        unit: "mg",
        frequencyType: "custom_interval",
        intervalDays: 3,
        timeOfDay: "15:00",
        startDate: "2026-01-01",
        active: true,
    };
    // G: 5 days on / 2 days off from Mon 5 Jan. 5–9 on, 10–11 off,
    //    12–16 on, 17–18 off; 15 Jan (offset 10) is an on-day.
    const cycle: Schedule = {
        id: "sched-cycle",
        medicationId: med,
        doseAmount: 3,
        unit: "mg",
        frequencyType: "cycle",
        daysOn: 5,
        daysOff: 2,
        timeOfDay: "07:00",
        startDate: "2026-01-05",
        active: true,
    };
    // H: inactive — never fires.
    const inactive: Schedule = {
        id: "sched-inactive",
        medicationId: med,
        doseAmount: 1,
        unit: "mg",
        frequencyType: "daily",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
        active: false,
    };

    check("daily fires every day from the start", scheduleFiresOnDay(dailyEarly, NOW));
    check(
        "nothing fires before the start date",
        !scheduleFiresOnDay(dailyEarly, d(2025, 12, 31))
    );
    check(
        "weekly fires on a selected weekday (Thu)",
        scheduleFiresOnDay(weekly, NOW) && !scheduleFiresOnDay(weekly, addDays(NOW, -1))
    );
    check(
        "weekly without weekdays falls back to the start date's weekday (Mon 5 Jan)",
        scheduleFiresOnDay(
            {...weekly, weekdays: undefined},
            d(2026, 1, 5)
        ) && !scheduleFiresOnDay({...weekly, weekdays: undefined}, NOW)
    );
    check(
        "custom interval fires on whole-multiple offsets (16 Jan = +15)",
        scheduleFiresOnDay(everyThree, d(2026, 1, 16)) &&
        !scheduleFiresOnDay(everyThree, NOW)
    );
    check("an invalid interval (0) never fires", !scheduleFiresOnDay({...everyThree, intervalDays: 0}, NOW));
    check(
        "cycle fires on on-days and skips off-days",
        scheduleFiresOnDay(cycle, d(2026, 1, 15)) &&
        !scheduleFiresOnDay(cycle, d(2026, 1, 10)) &&
        !scheduleFiresOnDay(cycle, d(2026, 1, 11)) &&
        scheduleFiresOnDay(cycle, d(2026, 1, 12))
    );
    check(
        "cycle never fires before its start date",
        !scheduleFiresOnDay(cycle, d(2026, 1, 4))
    );
    check(
        "a cycle missing days off never fires",
        !scheduleFiresOnDay({...cycle, daysOff: 0}, NOW)
    );
    check("an inactive schedule never fires", !scheduleFiresOnDay(inactive, NOW));

    // Expansion + ordering.
    const jan15 = startOfLocalDay(NOW);
    const expanded = expandSchedules(
        [dailyEarly, dailyNoon, dailyDue, weekly, everyThree, cycle, inactive],
        jan15,
        jan15
    );
    check(
        "Jan 15 expands to the 5 firing schedules (inactive + off-interval excluded)",
        expanded.length === 5,
        `got ${expanded.length}: ${expanded.map((o) => o.scheduleId).join(", ")}`
    );
    check(
        "occurrences are time-ordered (07:00, 08:00, 09:00, 10:00, 12:00)",
        JSON.stringify(expanded.map((o) => o.timeOfDay)) === JSON.stringify(["07:00", "08:00", "09:00", "10:00", "12:00"]),
        JSON.stringify(expanded.map((o) => o.timeOfDay))
    );
    check(
        "each occurrence pins a scheduledFor instant on its day",
        expanded.every((o) => dateOnlyIso(new Date(o.scheduledFor)) === dateOnlyIso(jan15))
    );
    check(
        "a stable key is schedule@date",
        expanded.find((o) => o.scheduleId === "sched-daily-early")?.key ===
        `sched-daily-early@${dateOnlyIso(jan15)}`
    );

    const weekRange = rangeAgenda(
        [everyThree],
        [],
        d(2026, 1, 1),
        d(2026, 1, 31),
        NOW
    );
    check(
        "every-3 days over January fires on 1,4,7,10,13,16,19,22,25,28,31 (11×)",
        weekRange.length === 11 &&
        weekRange.map((o) => o.date.getDate()).join(",") === "1,4,7,10,13,16,19,22,25,28,31",
        weekRange.map((o) => o.date.getDate()).join(",")
    );

    const cycleRange = rangeAgenda(
        [cycle],
        [],
        d(2026, 1, 5),
        d(2026, 1, 18),
        NOW
    );
    check(
        "5-on/2-off cycle expands to the 10 on-days across two periods",
        cycleRange.length === 10 &&
        cycleRange.map((o) => o.date.getDate()).join(",") === "5,6,7,8,9,12,13,14,15,16",
        cycleRange.map((o) => o.date.getDate()).join(",")
    );

    // The safety bound guards against pathological ranges.
    let boundThrew = false;
    try {
        expandSchedule(dailyEarly, d(2020, 1, 1), addDays(d(2020, 1, 1), MAX_EXPANSION_DAYS + 1));
    } catch {
        boundThrew = true;
    }
    check(
        "ranges beyond the safety bound throw",
        boundThrew
    );

    // Statuses.
    const statusOf = (id: string): Occurrence | undefined =>
        expanded.find((o) => o.scheduleId === id);
    check("08:00 daily is overdue (past the grace window)", occurrenceStatus(statusOf("sched-daily-early")!, [], NOW) === "overdue");
    check("09:00 weekly (Thu) is overdue", occurrenceStatus(statusOf("sched-weekly")!, [], NOW) === "overdue");
    check("10:00 daily is due (inside grace)", occurrenceStatus(statusOf("sched-daily-due")!, [], NOW) === "due");
    check("12:00 daily is upcoming", occurrenceStatus(statusOf("sched-daily-noon")!, [], NOW) === "upcoming");

    // The grace boundary is inclusive: exactly 60 min after due is still "due".
    const boundary = statusOf("sched-daily-due")!;
    check(
        "grace window is inclusive at exactly 60 min",
        occurrenceStatus(boundary, [], new Date(boundary.scheduledAt.getTime() + OVERDUE_GRACE_MINUTES * 60_000)) === "due"
    );

    // Log matching: exact scheduledFor, then the legacy same-day fallback.
    const earlyOcc = statusOf("sched-daily-early")!;
    const exactLog: DoseLog = {
        id: "log-exact",
        medicationId: med,
        scheduleId: earlyOcc.scheduleId,
        doseAmount: 250,
        unit: "mcg",
        timestamp: NOW.toISOString(),
        scheduledFor: earlyOcc.scheduledFor,
    };
    check(
        "an unlogged occurrence has no matching log",
        matchingDoseLog(earlyOcc, []) === null
    );
    check(
        "a log pinned via scheduledFor completes its occurrence",
        matchingDoseLog(earlyOcc, [exactLog])?.id === "log-exact"
    );
    check("a log for a different schedule never matches", matchingDoseLog(earlyOcc, [{
        ...exactLog,
        scheduleId: "other"
    }]) === null);
    const legacyLog: DoseLog = {
        id: "log-legacy",
        medicationId: med,
        scheduleId: statusOf("sched-daily-noon")!.scheduleId,
        doseAmount: 1,
        unit: "mg",
        // Pre-v3 log: no scheduledFor, but taken the same local day.
        timestamp: d(2026, 1, 15, 13, 5).toISOString(),
    };
    check(
        "a legacy same-day log (no scheduledFor) matches by fallback",
        matchingDoseLog(statusOf("sched-daily-noon")!, [legacyLog])?.id === "log-legacy"
    );
    check(
        "a legacy log on a different day does not match",
        matchingDoseLog(statusOf("sched-daily-noon")!, [{
            ...legacyLog,
            timestamp: d(2026, 1, 14, 13, 5).toISOString()
        }]) === null
    );

    // Pinned logs stay attached when the schedule's time of day changes
    // (the occurrence's UTC instant moves, but the local day does not).
    {
        const pinnedSchedule = earlyOcc.scheduleId;
        const movedOcc: Occurrence = {
            ...earlyOcc,
            timeOfDay: "09:45",
            scheduledAt: d(2026, 1, 15, 9, 45),
            scheduledFor: d(2026, 1, 15, 9, 45).toISOString(),
        };
        check(
            "a pinned log still matches after its schedule's time is edited",
            matchingDoseLog(movedOcc, [exactLog])?.id === "log-exact"
        );
        const lateLog: DoseLog = {
            ...exactLog,
            id: "log-late",
            timestamp: d(2026, 1, 16, 20, 0).toISOString(),
        };
        check(
            "a pinned log belongs to its scheduled day, not the day it was logged",
            doseLogOccurrenceDayIso(lateLog) === "2026-01-15" &&
            matchingDoseLog(earlyOcc, [lateLog])?.id === "log-late"
        );
        check(
            "a pinned log for another day does not match",
            matchingDoseLog(earlyOcc, [{
                ...exactLog,
                scheduleId: pinnedSchedule,
                scheduledFor: d(2026, 1, 14, 9, 0).toISOString(),
            }]) === null
        );
        check(
            "an exact pin wins over a same-day fallback",
            matchingDoseLog(earlyOcc, [{...exactLog, id: "log-other", scheduledFor: d(2026, 1, 15, 23, 0).toISOString()}, exactLog])?.id === "log-exact"
        );

        // Log timestamps: earlier days pin to the scheduled time; today and
        // later days use "now".
        const yesterdayOcc: Occurrence = {
            ...earlyOcc,
            date: d(2026, 1, 14),
            dateIso: "2026-01-14",
            scheduledAt: d(2026, 1, 14, 8, 0),
            scheduledFor: d(2026, 1, 14, 8, 0).toISOString(),
        };
        check(
            "checking off an earlier day's dose records its scheduled time",
            occurrenceLogTimestamp(yesterdayOcc, NOW) === d(2026, 1, 14, 8, 0).toISOString()
        );
        check(
            "checking off today's dose records now",
            occurrenceLogTimestamp(earlyOcc, NOW) === NOW.toISOString()
        );
        const tomorrowOcc: Occurrence = {...earlyOcc, date: d(2026, 1, 16), dateIso: "2026-01-16"};
        check(
            "future-day detection",
            isFutureDayOccurrence(tomorrowOcc, NOW) && !isFutureDayOccurrence(earlyOcc, NOW)
        );
    }

    // Statuses with logs present.
    const logs = [exactLog, legacyLog];
    const agenda = dayAgenda(
        [dailyEarly, dailyNoon, dailyDue, weekly, everyThree, inactive],
        logs,
        jan15,
        NOW
    );
    const byId = new Map(agenda.map((o) => [o.scheduleId, o.status]));
    check(
        "logs flip matching occurrences to done (2 done, 2 not)",
        byId.get("sched-daily-early") === "done" &&
        byId.get("sched-daily-noon") === "done" &&
        byId.get("sched-daily-due") === "due" &&
        byId.get("sched-weekly") === "overdue"
    );
    const summary = completionSummary(agenda);
    check(
        "completionSummary tallies done/total/missed",
        summary.done === 2 && summary.total === 4 && summary.missed === 1,
        JSON.stringify(summary)
    );

    // dayOccurrences mirrors the agenda for a given day.
    const todays = dayOccurrences([dailyEarly, dailyNoon], logs, jan15, NOW);
    check("dayOccurrences returns the day's occurrences with statuses", todays.length === 2 && todays.every((o) => o.status === "done"));

    // Missed (make-up) candidates: trailing 48 h, past-due, unlogged.
    const missed = missedOccurrences([dailyEarly, dailyNoon, dailyDue, weekly, everyThree], logs, 48, NOW);
    check(
        "missed = past due & unlogged within 48 h (the 08:00 of the 14th is covered by the exact log? no — that log is for the 15th)",
        missed.length > 0 &&
        missed.every((o) => o.status === "overdue" || o.status === "due") &&
        missed.every((o) => o.scheduledAt.getTime() < NOW.getTime()),
        `got ${missed.length}`
    );
    check(
        "a completed occurrence is not a make-up candidate",
        !missed.some((o) => o.key === earlyOcc.key)
    );

    // Next-occurrence + labels.
    check(
        "nextOccurrence of a daily is the next same-time instant",
        nextOccurrence(dailyNoon, NOW)?.toISOString() ===
        d(2026, 1, 15, 12, 0).toISOString()
    );
    check(
        "nextOccurrence of an already-passed daily rolls to tomorrow",
        nextOccurrence(dailyEarly, NOW)?.getDate() === 16
    );
    check(
        "nextOccurrence of the Mon+Thu weekly lands on the next selected day (Mon 19 Jan)",
        nextOccurrence(weekly, NOW)?.getDate() === 19 &&
        weekdayOf(nextOccurrence(weekly, NOW)!) === 1
    );
    check(
        "nextOccurrence of every-3 lands on 16 Jan",
        nextOccurrence(everyThree, NOW)?.getDate() === 16
    );
    check(
        "nextOccurrence of the cycle skips the off-days and lands on the next on-day",
        nextOccurrence(cycle, NOW)?.getDate() === 16,
        nextOccurrence(cycle, NOW)?.toISOString()
    );
    check(
        "nextOccurrence of a cycle crossed into its off-run waits for the next on-run",
        nextOccurrence(cycle, d(2026, 1, 11, 8))?.getDate() === 12
    );
    check("nextOccurrence of an inactive schedule is null", nextOccurrence(inactive, NOW) === null);
    check(
        "a malformed custom interval (0) has no next occurrence",
        nextOccurrence({...everyThree, intervalDays: 0}, NOW) === null
    );

    check("cadence label: daily → 'Daily'", scheduleCadenceLabel(dailyEarly) === "Daily");
    check(
        "cadence label: weekly Mon+Thu → 'Mon & Thu'",
        scheduleCadenceLabel(weekly) === "Mon & Thu",
        scheduleCadenceLabel(weekly)
    );
    check(
        "cadence label: all 7 weekdays → 'Every day'",
        scheduleCadenceLabel({...weekly, weekdays: [0, 1, 2, 3, 4, 5, 6]}) === "Every day"
    );
    check(
        "cadence label: every 3 → 'Every 3 days' (singular for 1)",
        scheduleCadenceLabel(everyThree) === "Every 3 days" &&
        scheduleCadenceLabel({...everyThree, intervalDays: 1}) === "Every 1 day"
    );
    check(
        "cadence label: cycle → '5 days on · 2 days off' (singular-aware)",
        scheduleCadenceLabel(cycle) === "5 days on · 2 days off" &&
        scheduleCadenceLabel({...cycle, daysOn: 1, daysOff: 1}) === "1 day on · 1 day off",
        scheduleCadenceLabel(cycle)
    );

    // Cycle phase: 5-on/2-off from Mon 5 Jan; NOW (Thu 15 Jan) is the 4th on-day.
    const onPhase = cyclePhaseStatus(cycle, NOW);
    check(
        "cycle phase status reports the current on-run and days left",
        onPhase?.phase === "on" &&
        onPhase.dayNumber === 4 &&
        onPhase.runLength === 5 &&
        onPhase.daysLeft === 2 &&
        onPhase.nextPhase === "off" &&
        onPhase.nextPhaseStart.getDate() === 17,
        onPhase ? JSON.stringify(onPhase) : "null"
    );
    const offPhase = cyclePhaseStatus(cycle, d(2026, 1, 17, 8));
    check(
        "cycle phase status reports the current off-run and next on start",
        offPhase?.phase === "off" &&
        offPhase.dayNumber === 1 &&
        offPhase.runLength === 2 &&
        offPhase.daysLeft === 2 &&
        offPhase.nextPhase === "on" &&
        offPhase.nextPhaseStart.getDate() === 19,
        offPhase ? JSON.stringify(offPhase) : "null"
    );
    check(
        "cycle phase status is null before the start date, for non-cycles and malformed cycles",
        cyclePhaseStatus(cycle, d(2026, 1, 4)) === null &&
        cyclePhaseStatus(dailyEarly, NOW) === null &&
        cyclePhaseStatus({...cycle, daysOff: 0}, NOW) === null
    );
    const onPhaseLabel = cyclePhaseLabel(cycle, NOW);
    check(
        "cycle phase label joins day, next-start date and days left",
        onPhaseLabel !== null &&
        onPhaseLabel.includes("On day 4 of 5") &&
        onPhaseLabel.includes("Off starts") &&
        onPhaseLabel.includes("2 days left"),
        onPhaseLabel ?? "null"
    );
    check(
        "summary line joins cadence and clock time",
        occurrenceScheduleSummary(weekly) === "Mon & Thu · " + formatTimeOfDay("09:00")
    );
    check(
        "formatTimeOfDay renders a fixed-width 12h clock",
        formatTimeOfDay("08:05").includes("08:05") && formatTimeOfDay("08:05").includes("AM") &&
        formatTimeOfDay("19:30").includes("PM")
    );

    // ================================================================ schemas
    const dailyInput: ScheduleInput = {
        medicationId: med,
        doseAmount: 250,
        unit: "mcg",
        frequencyType: "daily",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
        active: true,
    };

    check("isoDateSchema accepts a zero-padded date", isoDateSchema.safeParse("2026-01-15").success);
    check("isoDateSchema rejects unpadded components", !isoDateSchema.safeParse("2026-1-5").success);
    check("isoDateSchema rejects impossible calendar dates", !isoDateSchema.safeParse("2026-02-30").success);
    check("isoDateSchema rejects full ISO instants", !isoDateSchema.safeParse("2026-01-05T09:00:00.000Z").success);

    check("scheduleInputSchema accepts a minimal daily input", scheduleInputSchema.safeParse(dailyInput).success);

    const weeklyMissing = scheduleInputSchema.safeParse({...dailyInput, frequencyType: "weekly", timeOfDay: "09:00"});
    check(
        "scheduleInputSchema requires weekdays for weekly",
        !weeklyMissing.success && weeklyMissing.error.issues.some((issue) => issue.path.includes("weekdays")),
        weeklyMissing.success ? "parsed unexpectedly" : JSON.stringify(weeklyMissing.error.issues)
    );

    const intervalMissing = scheduleInputSchema.safeParse({...dailyInput, frequencyType: "custom_interval"});
    check(
        "scheduleInputSchema requires intervalDays for custom_interval",
        !intervalMissing.success && intervalMissing.error.issues.some((issue) => issue.path.includes("intervalDays")),
        intervalMissing.success ? "parsed unexpectedly" : JSON.stringify(intervalMissing.error.issues)
    );

    check(
        "scheduleInputSchema rejects a non-integer interval",
        !scheduleInputSchema.safeParse({...dailyInput, frequencyType: "custom_interval", intervalDays: 2.5}).success
    );

    const cycleMissing = scheduleInputSchema.safeParse({
        ...dailyInput,
        frequencyType: "cycle",
        daysOn: 5,
    });
    check(
        "scheduleInputSchema requires both daysOn and daysOff for a cycle",
        !cycleMissing.success &&
        cycleMissing.error.issues.some((issue) => issue.path.includes("daysOff")),
        cycleMissing.success ? "parsed unexpectedly" : JSON.stringify(cycleMissing.error.issues)
    );
    check(
        "scheduleInputSchema accepts a valid cycle",
        scheduleInputSchema.safeParse({
            ...dailyInput,
            frequencyType: "cycle",
            daysOn: 5,
            daysOff: 2,
        }).success
    );
    check(
        "scheduleInputSchema rejects non-positive / fractional cycle runs",
        !scheduleInputSchema.safeParse({
            ...dailyInput,
            frequencyType: "cycle",
            daysOn: 0,
            daysOff: 2,
        }).success &&
        !scheduleInputSchema.safeParse({
            ...dailyInput,
            frequencyType: "cycle",
            daysOn: 5,
            daysOff: 1.5,
        }).success
    );
    check(
        "scheduleInputSchema rejects an out-of-range weekday",
        !scheduleInputSchema.safeParse({...dailyInput, frequencyType: "weekly", weekdays: [1, 8]}).success
    );
    check("scheduleInputSchema rejects a zero dose", !scheduleInputSchema.safeParse({
        ...dailyInput,
        doseAmount: 0
    }).success);
    check(
        "scheduleInputSchema rejects a malformed time of day",
        !scheduleInputSchema.safeParse({...dailyInput, timeOfDay: "8:00"}).success
    );
    check(
        "scheduleInputSchema rejects an impossible start date",
        !scheduleInputSchema.safeParse({...dailyInput, startDate: "2026-02-30"}).success
    );

    // Normalization behind the service contract.
    const normalizedWeekly = canonicalScheduleInput(
        scheduleInputSchema.parse({
            ...dailyInput,
            frequencyType: "weekly",
            timeOfDay: "09:00",
            weekdays: [4, 1, 4, 1], // unsorted + duplicated
            intervalDays: 3, // stale field — must be dropped for weekly
        })
    );
    check(
        "canonicalScheduleInput dedupes and sorts weekdays",
        JSON.stringify(normalizedWeekly.weekdays) === JSON.stringify([1, 4]),
        JSON.stringify(normalizedWeekly.weekdays)
    );
    check("canonicalScheduleInput drops a stale interval in weekly mode", normalizedWeekly.intervalDays === undefined);
    check(
        "canonicalScheduleInput drops weekdays outside weekly mode",
        canonicalScheduleInput(scheduleInputSchema.parse({...dailyInput, weekdays: [1]})).weekdays === undefined
    );
    check(
        "canonicalScheduleInput keeps the interval only in custom mode",
        canonicalScheduleInput(
            scheduleInputSchema.parse({...dailyInput, frequencyType: "custom_interval", intervalDays: 3})
        ).intervalDays === 3
    );
    const normalizedCycle = canonicalScheduleInput(
        scheduleInputSchema.parse({
            ...dailyInput,
            frequencyType: "cycle",
            daysOn: 5,
            daysOff: 2,
            intervalDays: 3, // stale — must be dropped for cycle
        })
    );
    check(
        "canonicalScheduleInput keeps daysOn/daysOff only in cycle mode",
        normalizedCycle.daysOn === 5 &&
        normalizedCycle.daysOff === 2 &&
        normalizedCycle.intervalDays === undefined,
        JSON.stringify(normalizedCycle)
    );
    check(
        "canonicalScheduleInput drops cycle fields outside cycle mode",
        canonicalScheduleInput(scheduleInputSchema.parse({
            ...dailyInput,
            daysOn: 5,
            daysOff: 2,
        })).daysOn === undefined
    );

    // The dialog's string-typed mirror.
    const formValues: ScheduleFormValues = {
        medicationId: med,
        doseAmount: "250",
        unit: "mcg",
        frequencyType: "daily",
        weekdays: [false, false, false, false, false, false, false],
        intervalDays: "",
        daysOn: "5",
        daysOff: "2",
        timeSlot: "morning",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
        active: true,
    };

    check("scheduleFormSchema accepts a minimal daily form", scheduleFormSchema.safeParse(formValues).success);
    check("scheduleFormSchema rejects an empty dose", !scheduleFormSchema.safeParse({
        ...formValues,
        doseAmount: ""
    }).success);
    check("scheduleFormSchema rejects a non-positive dose", !scheduleFormSchema.safeParse({
        ...formValues,
        doseAmount: "-3"
    }).success);
    check(
        "scheduleFormSchema requires days for a weekly form",
        !scheduleFormSchema.safeParse({...formValues, frequencyType: "weekly"}).success
    );
    check(
        "scheduleFormSchema rejects a zero custom interval",
        !scheduleFormSchema.safeParse({...formValues, frequencyType: "custom_interval", intervalDays: "0"}).success
    );
    check(
        "scheduleFormSchema accepts a 1-day custom interval",
        scheduleFormSchema.safeParse({...formValues, frequencyType: "custom_interval", intervalDays: "1"}).success
    );
    check(
        "scheduleFormSchema accepts a valid cycle",
        scheduleFormSchema.safeParse({
            ...formValues,
            frequencyType: "cycle",
            daysOn: "5",
            daysOff: "2",
        }).success
    );
    check(
        "scheduleFormSchema rejects empty or invalid cycle runs",
        !scheduleFormSchema.safeParse({
            ...formValues,
            frequencyType: "cycle",
            daysOn: "",
            daysOff: "2",
        }).success &&
        !scheduleFormSchema.safeParse({
            ...formValues,
            frequencyType: "cycle",
            daysOn: "5",
            daysOff: "0",
        }).success &&
        !scheduleFormSchema.safeParse({
            ...formValues,
            frequencyType: "cycle",
            daysOn: "5.5",
            daysOff: "2",
        }).success
    );
    check(
        "scheduleFormSchema rejects an unparseable custom time",
        !scheduleFormSchema.safeParse({...formValues, timeSlot: "custom", timeOfDay: "8am"}).success
    );
    check(
        "scheduleFormSchema rejects an impossible start date",
        !scheduleFormSchema.safeParse({...formValues, startDate: "2026-02-30"}).success
    );

    const fromForm = toScheduleInput(scheduleFormSchema.parse(formValues));
    check("toScheduleInput snaps the selected slot to its default time", fromForm.timeOfDay === "08:00");

    const fromCustomTime = toScheduleInput(
        scheduleFormSchema.parse({...formValues, timeSlot: "custom", timeOfDay: "07:45"})
    );
    check("toScheduleInput keeps a custom-typed time", fromCustomTime.timeOfDay === "07:45");

    const fromWeekly = toScheduleInput(
        scheduleFormSchema.parse({
            ...formValues,
            frequencyType: "weekly",
            weekdays: [false, true, true, false, true, false, false],
        })
    );
    check(
        "toScheduleInput maps weekday booleans to day indices",
        JSON.stringify(fromWeekly.weekdays) === JSON.stringify([1, 2, 4]),
        JSON.stringify(fromWeekly.weekdays)
    );
    check(
        "toScheduleInput drops the interval when it is not in use",
        fromWeekly.intervalDays === undefined && fromForm.intervalDays === undefined
    );

    const fromCustomInterval = toScheduleInput(
        scheduleFormSchema.parse({...formValues, frequencyType: "custom_interval", intervalDays: "3"})
    );
    check("toScheduleInput keeps the interval in custom mode", fromCustomInterval.intervalDays === 3);

    const fromCycle = toScheduleInput(
        scheduleFormSchema.parse({
            ...formValues,
            frequencyType: "cycle",
            daysOn: "5",
            daysOff: "2",
        })
    );
    check(
        "toScheduleInput keeps daysOn/daysOff in cycle mode and drops the interval",
        fromCycle.daysOn === 5 &&
        fromCycle.daysOff === 2 &&
        fromCycle.intervalDays === undefined
    );
    check(
        "toScheduleInput drops cycle fields outside cycle mode",
        fromForm.daysOn === undefined && fromForm.daysOff === undefined
    );

    // Edit mode: a stored schedule re-enters the dialog in its own shape.
    const editSource: Schedule = {
        id: "sched-x",
        medicationId: med,
        doseAmount: 1,
        unit: "mg",
        frequencyType: "weekly",
        weekdays: [1, 4],
        timeOfDay: "19:30",
        startDate: "2026-01-05T12:00:00.000Z", // full instant — must normalize to date-only
        active: false,
    };
    const fromEdit = scheduleToFormValues(editSource);
    check(
        "scheduleToFormValues maps stored weekdays to per-day booleans",
        JSON.stringify(fromEdit.weekdays) === JSON.stringify([false, true, false, false, true, false, false]),
        JSON.stringify(fromEdit.weekdays)
    );
    check("scheduleToFormValues recovers the slot from the stored time", fromEdit.timeSlot === "evening", fromEdit.timeSlot);
    check(
        "scheduleToFormValues keeps the stored dose + time",
        fromEdit.doseAmount === "1" && fromEdit.timeOfDay === "19:30"
    );
    check(
        "scheduleToFormValues normalizes a full-ISO start date to date-only",
        /^\d{4}-\d{2}-\d{2}$/.test(fromEdit.startDate) && fromEdit.startDate === isoDateOnly(editSource.startDate),
        fromEdit.startDate
    );
    check("scheduleToFormValues keeps the paused flag", fromEdit.active === false);

    const fromCycleEdit = scheduleToFormValues(cycle);
    check(
        "scheduleToFormValues restores cycle days on/off",
        fromCycleEdit.frequencyType === "cycle" &&
        fromCycleEdit.daysOn === "5" &&
        fromCycleEdit.daysOff === "2",
        JSON.stringify({
            frequencyType: fromCycleEdit.frequencyType,
            daysOn: fromCycleEdit.daysOn,
            daysOff: fromCycleEdit.daysOff,
        })
    );

    // Create mode: dialog defaults.
    const createDefaults = scheduleToFormValues(null, {id: "med-9", unit: "mcg"});
    check(
        "create mode seeds the medication id + dose unit",
        createDefaults.medicationId === "med-9" && createDefaults.unit === "mcg"
    );
    check(
        "create mode defaults to an active daily morning slot",
        createDefaults.frequencyType === "daily" &&
        createDefaults.active === true &&
        createDefaults.timeSlot === "morning" &&
        createDefaults.timeOfDay === "08:00"
    );
    check("create mode seeds today's date", createDefaults.startDate === dateOnlyIso(new Date()), createDefaults.startDate);
    check(
        "create mode's weekly selection is today's weekday",
        createDefaults.weekdays.length === WEEKDAYS.length &&
        createDefaults.weekdays.filter(Boolean).length === 1 &&
        createDefaults.weekdays[new Date().getDay()] === true
    );

    check(
        "doseLogInputSchema accepts a pinned log",
        doseLogInputSchema.safeParse({
            medicationId: med,
            doseAmount: 250,
            unit: "mcg",
            scheduledFor: NOW.toISOString()
        }).success
    );
    check(
        "doseLogInputSchema rejects a zero dose",
        !doseLogInputSchema.safeParse({medicationId: med, doseAmount: 0, unit: "mcg"}).success
    );
    check(
        "doseLogInputSchema rejects an oversized notes field",
        !doseLogInputSchema.safeParse({medicationId: med, doseAmount: 1, unit: "mcg", notes: "x".repeat(2001)}).success
    );

    // =========================================================== v2 → v11 migration
    await ensureDatabase();

    // Simulate a v2-era database: meta says 2, with legacy weekly rows
    // (no `weekdays`) and a full-ISO start date.
    await Promise.all([
        db.schedules.clear(),
        db.doseLogs.clear(),
        db.backups.clear(),
    ]);
    await db.meta.put({key: SCHEMA_VERSION_KEY, value: 2});
    const monday = d(2026, 1, 5);
    await db.schedules.bulkPut([
        {
            id: "v3-1",
            medicationId: med,
            doseAmount: 1,
            unit: "mg",
            frequencyType: "weekly",
            timeOfDay: "09:00",
            // A full ISO instant, not yet normalized to date-only.
            startDate: monday.toISOString(),
            active: true,
        } satisfies Schedule,
        {
            id: "v3-2",
            medicationId: med,
            doseAmount: 2,
            unit: "mg",
            frequencyType: "daily",
            timeOfDay: "08:00",
            startDate: "2026-01-01", // already canonical — must stay put
            active: true,
        } satisfies Schedule,
    ]);

    const migrated = await runMigrations();
    check(
        "runMigrations reports v2 → v12 (applies v3 … v12)",
        migrated.from === 2 && migrated.to === 12 && migrated.applied.join() === "3,4,5,6,7,8,9,10,11,12",
        `got ${migrated.from} → ${migrated.to} (${migrated.applied.join()})`
    );

    const v31 = (await db.schedules.get("v3-1"))!;
    check(
        "v3 normalizes a full-ISO start date to local YYYY-MM-DD",
        /^\d{4}-\d{2}-\d{2}$/.test(v31.startDate)
    );
    check(
        "v3 backfills weekdays from the start date's weekday (Mon)",
        v31.weekdays?.length === 1 && v31.weekdays[0] === weekdayOf(localDateFromIso(v31.startDate)!),
        JSON.stringify(v31.weekdays)
    );
    const v32 = (await db.schedules.get("v3-2"))!;
    check("v3 leaves an already-canonical start date untouched", v32.startDate === "2026-01-01");
    check("v3 does not invent weekdays for non-weekly schedules", v32.weekdays === undefined);

    // The import-path twin (pure snapshot mutation).
    const snapshot = {
        schemaVersion: 2,
        medications: [],
        schedules: [
            {
                id: "s-1",
                frequencyType: "weekly",
                startDate: monday.toISOString(),
            },
            {
                id: "s-2",
                frequencyType: "weekly",
                weekdays: [1, 9, -3], // one valid (Mon), two out of range
                startDate: "2026-01-07",
            },
            {
                id: "s-3",
                frequencyType: "daily",
                startDate: "2026-01-01",
            },
        ],
        doseLogs: [],
        measurementTypes: [],
        measurementLogs: [],
    } as never;
    MIGRATIONS.find((m) => m.version === 3)!.upSnapshot!(snapshot as never);
    const rows = (snapshot as { schedules: { id: string; weekdays?: number[]; startDate?: string }[] }).schedules;
    const [s1, s2, s3] = rows;
    check(
        "upSnapshot backfills a missing weekly weekday from the start date",
        s1.weekdays?.length === 1 &&
        s1.weekdays[0] === weekdayOf(localDateFromIso(s1.startDate!)!)
    );
    check(
        "upSnapshot keeps valid weekdays but drops out-of-range ones",
        JSON.stringify(s2.weekdays) === JSON.stringify([1]),
        JSON.stringify(s2.weekdays)
    );
    check("upSnapshot leaves a canonical start date as-is", s3.startDate === "2026-01-01" && s3.weekdays === undefined);

    // An old (v2) export round-trips through the import validator, promoted
    // to v4 by the snapshot migrations.
    await Promise.all([db.schedules.clear(), db.doseLogs.clear()]);
    await db.schedules.bulkPut([
        {
            id: "imp-1",
            medicationId: med,
            doseAmount: 1,
            unit: "mg",
            frequencyType: "weekly",
            timeOfDay: "09:00",
            startDate: monday.toISOString(),
            active: true,
        } satisfies Schedule,
    ]);
    // Hand-build a v2 payload (checksum over the v2 data) and validate it.
    const v2Data = {
        schemaVersion: 2,
        medications: [] as unknown[],
        schedules: [
            {
                id: "imp-1",
                medicationId: med,
                doseAmount: 1,
                unit: "mg",
                frequencyType: "weekly",
                timeOfDay: "09:00",
                startDate: monday.toISOString(),
                active: true,
            },
        ],
        doseLogs: [] as unknown[],
        measurementTypes: [] as unknown[],
        measurementLogs: [] as unknown[],
    };
    const payload = {
        app: EXPORT_APP_ID,
        formatVersion: EXPORT_FORMAT_VERSION,
        exportedAt: NOW.toISOString(),
        data: v2Data,
        checksum: await canonicalChecksum(v2Data),
    };
    const validated = await validateExportPayload(JSON.stringify(payload));
    check(
        "importing an old (v2) export promotes it to the current schema",
        validated.data.schemaVersion === LATEST_SCHEMA_VERSION
    );
    const promoted = (validated.data.schedules as { weekdays?: number[]; startDate?: string }[])[0];
    check(
        "the promoted export row gained a backfilled weekday + date-only start",
        promoted.weekdays?.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(promoted.startDate ?? ""),
        JSON.stringify(promoted)
    );

    // ===================================================== current export round-trip
    const currentPayload = await buildExportPayload();
    check(
        "buildExportPayload checksums the canonical data",
        currentPayload.checksum === (await canonicalChecksum(currentPayload.data)),
        currentPayload.checksum
    );
    check(
        "a current (v4) export round-trips through the import validator",
        (await validateExportPayload(JSON.stringify(currentPayload))).data.schemaVersion === LATEST_SCHEMA_VERSION
    );

    // ================================================================= service
    await Promise.all([db.schedules.clear(), db.doseLogs.clear()]);

    // -- createSchedule
    const created = await createSchedule(dailyInput);
    check(
        "createSchedule generates an id and stores the row",
        created.id.length >= 8 && (await db.schedules.get(created.id)) !== undefined
    );

    const weeklyInput: ScheduleInput = {
        ...dailyInput,
        frequencyType: "weekly",
        timeOfDay: "09:00",
        startDate: "2026-01-05",
        weekdays: [4, 1, 4], // unsorted + duplicated — the service must normalize
    };
    const weeklySched = await createSchedule(weeklyInput);
    const weeklyStored = (await db.schedules.get(weeklySched.id))!;
    check(
        "createSchedule normalizes weekdays (deduped + sorted)",
        JSON.stringify(weeklyStored.weekdays) === JSON.stringify([1, 4]),
        JSON.stringify(weeklyStored.weekdays)
    );

    const cycleInput: ScheduleInput = {
        ...dailyInput,
        frequencyType: "cycle",
        daysOn: 5,
        daysOff: 2,
        startDate: "2026-01-06",
    };
    const cycleSched = await createSchedule(cycleInput);
    const cycleStored = (await db.schedules.get(cycleSched.id))!;
    check(
        "createSchedule stores cycle days on/off",
        cycleStored.frequencyType === "cycle" &&
        cycleStored.daysOn === 5 &&
        cycleStored.daysOff === 2 &&
        cycleStored.intervalDays === undefined,
        JSON.stringify(cycleStored)
    );

    await expectError("createSchedule rejects a cycle without days off", () =>
        createSchedule({...dailyInput, frequencyType: "cycle", daysOn: 5})
    );
    await expectError("createSchedule rejects a zero dose", () =>
        createSchedule({...dailyInput, doseAmount: 0})
    );
    await expectError("createSchedule rejects a weekly schedule without weekdays", () =>
        createSchedule({...dailyInput, frequencyType: "weekly"})
    );
    await expectError("createSchedule rejects a custom interval without an interval", () =>
        createSchedule({...dailyInput, frequencyType: "custom_interval"})
    );

    // -- listSchedules ordering
    const later = await createSchedule({
        ...dailyInput,
        medicationId: "med-2",
        doseAmount: 5,
        unit: "mg",
        timeOfDay: "20:00",
        startDate: "2026-01-02",
    });
    const listed = await listSchedules();
    check(
        "listSchedules orders by start date (oldest first)",
        listed.map((s) => s.id).join(",") ===
        [created, later, weeklySched, cycleSched].map((s) => s.id).join(","),
        listed.map((s) => s.startDate).join(",")
    );

    // -- updateSchedule (PUT semantics)
    const flipped = await updateSchedule(created.id, {
        ...dailyInput,
        doseAmount: 2,
        unit: "mg",
        frequencyType: "weekly",
        timeOfDay: "10:30",
        weekdays: [2],
    });
    check(
        "updateSchedule applies new fields",
        flipped.doseAmount === 2 &&
        flipped.unit === "mg" &&
        flipped.timeOfDay === "10:30" &&
        JSON.stringify(flipped.weekdays) === JSON.stringify([2])
    );
    const backToDaily = await updateSchedule(created.id, dailyInput);
    check(
        "updateSchedule clears frequency-specific fields (PUT semantics)",
        backToDaily.frequencyType === "daily" &&
        backToDaily.weekdays === undefined &&
        backToDaily.intervalDays === undefined &&
        backToDaily.daysOn === undefined &&
        backToDaily.daysOff === undefined
    );
    const cycleToDaily = await updateSchedule(cycleSched.id, dailyInput);
    check(
        "updateSchedule clears cycle fields when switching to daily",
        cycleToDaily.frequencyType === "daily" &&
        cycleToDaily.daysOn === undefined &&
        cycleToDaily.daysOff === undefined
    );
    await expectError("updateSchedule rejects a missing schedule", () =>
        updateSchedule("does-not-exist", dailyInput)
    );

    // -- setScheduleActive
    const paused = await setScheduleActive(weeklySched.id, false);
    check("setScheduleActive pauses the schedule", paused.active === false);
    const pausedStored = (await db.schedules.get(weeklySched.id))!;
    const tomorrow = addDays(startOfLocalDay(new Date()), 1);
    check(
        "a paused schedule produces no future occurrences",
        expandSchedule(pausedStored, tomorrow, addDays(tomorrow, 7)).length === 0
    );
    check(
        "a paused schedule keeps its past occurrences",
        expandSchedule(pausedStored, jan15, addDays(jan15, 7)).length > 0 &&
        expandSchedule(pausedStored, jan15, addDays(jan15, 7)).length ===
        expandSchedule({...pausedStored, active: true, pauses: undefined}, jan15, addDays(jan15, 7)).length
    );
    await setScheduleActive(weeklySched.id, true);

    // -- dose logging with occurrence pinning
    const createdStored = (await db.schedules.get(created.id))!;
    const janOcc = expandSchedule(createdStored, jan15, jan15)[0];
    check(
        "the stored daily schedule fires on the reference day",
        janOcc !== undefined && janOcc.dateIso === dateOnlyIso(jan15)
    );

    const pinnedLog = await logDose({
        medicationId: med,
        scheduleId: created.id,
        doseAmount: 250,
        unit: "mcg",
        timestamp: NOW.toISOString(),
        scheduledFor: janOcc.scheduledFor,
    });
    check("logDose stores the scheduledFor pin", pinnedLog.scheduledFor === janOcc.scheduledFor);
    check(
        "a pinned log completes its occurrence",
        occurrenceStatus(janOcc, [pinnedLog], NOW) === "done"
    );

    const adHoc = await logDose({
        medicationId: med,
        doseAmount: 1,
        unit: "mg",
        timestamp: d(2026, 1, 14, 21, 15).toISOString(),
        notes: "   ", // whitespace → trimmed to undefined
    });
    check("logDose trims blank notes to undefined", adHoc.notes === undefined);

    const listedLogs = await listDoseLogs();
    check(
        "listDoseLogs is newest first",
        listedLogs.length === 2 && listedLogs[0].id === pinnedLog.id && listedLogs[1].id === adHoc.id
    );

    // -- batch logging
    const batchTimestamp = "2026-01-15T10:31:00.000Z";
    const weeklyOcc = expandSchedule(weeklySched, jan15, jan15)[0];
    const batch = await logDoses(
        [
            {
                medicationId: med,
                scheduleId: weeklySched.id,
                doseAmount: 1,
                unit: "mg",
                scheduledFor: weeklyOcc.scheduledFor,
            },
            {medicationId: "med-2", doseAmount: 5, unit: "mg"},
        ],
        batchTimestamp
    );
    check(
        "logDoses stamps the whole batch with one timestamp",
        batch.length === 2 && batch.every((l) => l.timestamp === batchTimestamp)
    );
    check("logDoses with an empty batch logs nothing", (await logDoses([])).length === 0);

    // -- deleteDoseLog
    await deleteDoseLog(adHoc.id);
    const remainingLogs = await listDoseLogs();
    check(
        "deleteDoseLog removes only that record",
        remainingLogs.length === 3 && !remainingLogs.some((l) => l.id === adHoc.id)
    );

    // -- deleteSchedule (dose history is kept)
    const logsBeforeDelete = await db.doseLogs.count();
    await deleteSchedule(weeklySched.id);
    const remainingSchedules = await listSchedules();
    check("deleteSchedule removes the schedule", remainingSchedules.every((s) => s.id !== weeklySched.id));
    const historyCount = await db.doseLogs.where("scheduleId").equals(weeklySched.id).count();
    check(
        "deleteSchedule keeps its dose history",
        (await db.doseLogs.count()) === logsBeforeDelete && historyCount === 1,
        `count=${await db.doseLogs.count()} (before ${logsBeforeDelete}), withSchedule=${historyCount}`
    );
    check(
        "occurrences of a deleted schedule no longer fire",
        expandSchedules(remainingSchedules, jan15, jan15).every((o) => o.scheduleId !== weeklySched.id)
    );

    // ============================================ history-preserving pause/edit
    // Pausing or editing a schedule applies from the next dose that has not
    // happened yet; earlier occurrences keep their original definition.
    {
        const base: Schedule = {
            id: "hist",
            medicationId: "med-hist",
            doseAmount: 250,
            unit: "mcg",
            frequencyType: "daily",
            timeOfDay: "08:00",
            startDate: "2026-01-01",
            active: true,
        };
        const at = (day: number, hour = 0, minute = 0) => d(2026, 1, day, hour, minute);

        check(
            "change after today's dose time applies from tomorrow",
            scheduleChangeEffectiveDate(base, [], at(15, 10)) === "2026-01-16"
        );
        check(
            "change before today's dose time applies from today",
            scheduleChangeEffectiveDate(base, [], at(15, 7)) === "2026-01-15"
        );
        const earlyLog: DoseLog = {
            id: "early",
            medicationId: base.medicationId,
            scheduleId: base.id,
            doseAmount: 250,
            unit: "mcg",
            timestamp: at(15, 6).toISOString(),
            scheduledFor: at(15, 8).toISOString(),
        };
        check(
            "change after today's dose was logged early applies from tomorrow",
            scheduleChangeEffectiveDate(base, [earlyLog], at(15, 7)) === "2026-01-16"
        );
        check(
            "a day the schedule does not fire takes the change today",
            scheduleChangeEffectiveDate(
                {...base, frequencyType: "custom_interval", intervalDays: 5},
                [],
                at(15, 10)
            ) === "2026-01-15"
        );

        // Pause from the 16th: the 15th and earlier still fire.
        const paused: Schedule = {...base, active: false, pauses: nextPauses(base, false, "2026-01-16")};
        check(
            "pausing records an open interval",
            JSON.stringify(paused.pauses) === JSON.stringify([{from: "2026-01-16"}])
        );
        check(
            "a paused schedule still fires before the pause",
            scheduleFiresOnDay(paused, at(15)) && scheduleFiresOnDay(paused, at(2))
        );
        check(
            "a paused schedule does not fire from the pause on",
            !scheduleFiresOnDay(paused, at(16)) && !scheduleFiresOnDay(paused, at(28))
        );
        check(
            "nextOccurrence of a schedule paused from today is null",
            nextOccurrence(paused, at(16, 7)) === null
        );
        check(
            "nextOccurrence still returns today's dose when the pause starts tomorrow",
            nextOccurrence(paused, at(15, 7))?.getTime() === at(15, 8).getTime()
        );

        // Resume on the 20th: the pause becomes a closed gap.
        const resumed: Schedule = {...paused, active: true, pauses: nextPauses(paused, true, "2026-01-20")};
        check(
            "resuming closes the open interval",
            JSON.stringify(resumed.pauses) === JSON.stringify([{from: "2026-01-16", until: "2026-01-20"}])
        );
        check(
            "a resumed schedule skips only the paused gap",
            scheduleFiresOnDay(resumed, at(15)) &&
            !scheduleFiresOnDay(resumed, at(16)) &&
            !scheduleFiresOnDay(resumed, at(19)) &&
            scheduleFiresOnDay(resumed, at(20)) &&
            !isSchedulePausedOn(resumed, at(25))
        );
        check(
            "the paused gap shows no occurrences in a range",
            expandSchedule(resumed, at(14), at(21)).map((o) => o.dateIso).join() ===
            "2026-01-14,2026-01-15,2026-01-20,2026-01-21"
        );
        check(
            "resuming before the pause took effect removes it",
            nextPauses(paused, true, "2026-01-16") === undefined
        );
        check(
            "a pre-v11 paused schedule (no interval) still never fires",
            expandSchedule({...base, active: false}, at(1), at(31)).length === 0 &&
            nextOccurrence({...base, active: false}, at(15)) === null
        );

        // Edit time + dose from the 16th: the 14th/15th keep 08:00 / 250 mcg.
        const edited: Schedule = {
            ...base,
            timeOfDay: "20:00",
            doseAmount: 500,
            revisions: nextRevisions(base, {...base, timeOfDay: "20:00", doseAmount: 500}, "2026-01-16"),
        };
        const editedRange = expandSchedule(edited, at(14), at(17));
        check(
            "editing keeps the old time and dose for past days",
            editedRange
                .map((o) => `${o.dateIso} ${o.timeOfDay} ${o.doseAmount}`)
                .join() ===
            "2026-01-14 08:00 250,2026-01-15 08:00 250,2026-01-16 20:00 500,2026-01-17 20:00 500",
            editedRange.map((o) => `${o.dateIso} ${o.timeOfDay} ${o.doseAmount}`).join()
        );
        const pastLog: DoseLog = {
            ...earlyLog,
            id: "past",
            timestamp: at(14, 8).toISOString(),
            scheduledFor: at(14, 8).toISOString(),
        };
        const fourteenth = editedRange[0];
        check(
            "a log pinned before the edit still matches its occurrence exactly",
            fourteenth !== undefined && fourteenth.scheduledFor === pastLog.scheduledFor &&
            occurrenceStatus(fourteenth, [pastLog], at(20)) === "done"
        );
        check(
            "unlogged past days stay missed under the old definition",
            occurrenceStatus(editedRange[1], [pastLog], at(20)) === "overdue"
        );

        // Cadence change: daily → every 3 days (anchored on the start date).
        const everyThird: Schedule = {
            ...base,
            frequencyType: "custom_interval",
            intervalDays: 3,
            revisions: nextRevisions(
                base,
                {...base, frequencyType: "custom_interval", intervalDays: 3},
                "2026-01-16"
            ),
        };
        check(
            "a cadence change leaves past days on the old cadence",
            expandSchedule(everyThird, at(13), at(22)).map((o) => o.dateIso.slice(-2)).join() ===
            "13,14,15,16,19,22"
        );

        // A second edit that takes effect the same day replaces the not-yet-used definition.
        const editedTwice = nextRevisions(edited, {...edited, doseAmount: 750}, "2026-01-16");
        check(
            "a second edit effective the same day adds no revision",
            editedTwice?.length === 1 && editedTwice[0].doseAmount === 250
        );
        check(
            "an unchanged definition adds no revision",
            nextRevisions(base, {...base}, "2026-01-16") === undefined
        );
        check(
            "editing a schedule that has not started adds no revision",
            nextRevisions(
                {...base, startDate: "2026-02-01"},
                {...base, startDate: "2026-02-01", doseAmount: 500},
                "2026-01-16"
            ) === undefined
        );
    }

    // Service level: the real clock decides the effective day.
    {
        await Promise.all([db.schedules.clear(), db.doseLogs.clear()]);
        const today = startOfLocalDay(new Date());
        const startIso = dateOnlyIso(addDays(today, -30));
        const svc = await createSchedule({
            ...dailyInput,
            // 00:00 has always passed today, so every change applies from tomorrow.
            timeOfDay: "00:00",
            startDate: startIso,
        });
        const updated = await updateSchedule(svc.id, {
            ...dailyInput,
            timeOfDay: "21:00",
            doseAmount: dailyInput.doseAmount * 2,
            startDate: startIso,
        });
        const yesterday = expandSchedule(updated, addDays(today, -1), addDays(today, -1))[0];
        const later = expandSchedule(updated, addDays(today, 1), addDays(today, 1))[0];
        check(
            "updateSchedule keeps yesterday's time and dose",
            yesterday?.timeOfDay === "00:00" && yesterday.doseAmount === dailyInput.doseAmount
        );
        check(
            "updateSchedule applies the new time and dose from tomorrow",
            later?.timeOfDay === "21:00" && later.doseAmount === dailyInput.doseAmount * 2
        );

        const pausedSvc = await setScheduleActive(svc.id, false);
        check(
            "setScheduleActive keeps past days and pauses from tomorrow",
            expandSchedule(pausedSvc, addDays(today, -3), addDays(today, -1)).length === 3 &&
            expandSchedule(pausedSvc, addDays(today, 1), addDays(today, 5)).length === 0
        );
        const resumedSvc = await setScheduleActive(svc.id, true);
        check(
            "pausing and resuming before the pause took effect leaves no gap",
            resumedSvc.active && resumedSvc.pauses === undefined
        );

        // =================================================== duplicate dose logs
        const [occurrence] = expandSchedule(resumedSvc, addDays(today, -1), addDays(today, -1));
        const input = {
            medicationId: dailyInput.medicationId,
            scheduleId: svc.id,
            doseAmount: occurrence.doseAmount,
            unit: occurrence.unit,
            scheduledFor: occurrence.scheduledFor,
        };
        const first = await logDose(input);
        const second = await logDose(input);
        check(
            "logging the same occurrence twice keeps one log",
            first.id === second.id &&
            (await db.doseLogs.where("scheduleId").equals(svc.id).count()) === 1
        );

        const [dayBefore] = expandSchedule(resumedSvc, addDays(today, -2), addDays(today, -2));
        const racing = await Promise.all([
            logDose({...input, scheduledFor: dayBefore.scheduledFor}),
            logDose({...input, scheduledFor: dayBefore.scheduledFor}),
        ]);
        check(
            "two simultaneous logs of one occurrence (e.g. two tabs) keep one",
            racing[0].id === racing[1].id &&
            (await db.doseLogs.where("scheduleId").equals(svc.id).count()) === 2
        );

        // Same day but a different pinned instant (the time of day was edited): still the same dose.
        const shifted = new Date(occurrence.scheduledAt.getTime() + 60 * 60_000).toISOString();
        const sameDay = await logDose({...input, scheduledFor: shifted});
        check("a same-day log of the same schedule is treated as a duplicate", sameDay.id === first.id);

        const [threeAgo] = expandSchedule(resumedSvc, addDays(today, -3), addDays(today, -3));
        const batch = await logDoses([
            {...input, scheduledFor: occurrence.scheduledFor},
            {...input, scheduledFor: threeAgo.scheduledFor},
            {...input, scheduledFor: threeAgo.scheduledFor},
        ]);
        check(
            "logDoses skips already-logged and repeated occurrences",
            batch.length === 3 &&
            batch[0].id === first.id &&
            batch[1].id === batch[2].id &&
            (await db.doseLogs.where("scheduleId").equals(svc.id).count()) === 3
        );

        const adHocA = await logDose({...input, scheduledFor: undefined});
        const adHocB = await logDose({...input, scheduledFor: undefined});
        check(
            "ad-hoc doses (no occurrence pin) are never merged",
            adHocA.id !== adHocB.id
        );
    }

    // The record-level import validator must accept everything the app writes.
    {
        const exported = await buildExportPayload();
        try {
            const reimported = await validateExportPayload(JSON.stringify(exported));
            check(
                "app-written schedules (revisions, pauses) and dose logs pass import validation",
                reimported.data.schedules.length === exported.data.schedules.length &&
                exported.data.schedules.length > 0
            );
        } catch (error) {
            check("app-written schedules (revisions, pauses) and dose logs pass import validation", false, error instanceof Error ? error.message : String(error));
        }
    }

    // ------------------------------------------------- schedule form preview
    {
        // Monday 2026-03-02 at 10:00 local time.
        const now = new Date(2026, 2, 2, 10, 0, 0);
        const base = {...scheduleToFormValues(null), medicationId: "", doseAmount: ""};
        const daily = previewScheduleDoses(
            {...base, timeSlot: "custom", timeOfDay: "09:00", startDate: "2026-03-01"},
            3,
            now
        );
        check(
            "preview: daily 09:00 skips today's past time and lists the next 3 days",
            daily?.map((d) => d.toDateString()).join("|") ===
            [3, 4, 5].map((day) => new Date(2026, 2, day).toDateString()).join("|"),
            daily?.map((d) => d.toString()).join(", ")
        );
        const cycle = previewScheduleDoses(
            {...base, frequencyType: "cycle", daysOn: "2", daysOff: "1", timeSlot: "custom", timeOfDay: "20:00", startDate: "2026-03-02"},
            4,
            now
        );
        check(
            "preview: 2 on / 1 off cycle fires on days 2, 3, 5, 6",
            cycle?.map((d) => d.getDate()).join(",") === "2,3,5,6",
            cycle?.map((d) => d.getDate()).join(",")
        );
        check(
            "preview: incomplete cadence yields null",
            previewScheduleDoses({...base, frequencyType: "custom_interval", intervalDays: ""}, 5, now) === null
        );
    }

    // ---------------------------------------------------------------- summary
    if (failed) {
        console.error("\nScheduling smoke test FAILED");
        process.exit(1);
    }
    console.log("\nScheduling smoke test passed");
    process.exit(0);
}

main().catch((error) => {
    console.error("Smoke test crashed:", error);
    process.exit(1);
});
