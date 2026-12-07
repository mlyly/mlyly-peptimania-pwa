/**
 * Scheduling CRUD + dose logging on top of Dexie. Every write is validated
 * with the canonical zod schema (defense in depth behind the form).
 *
 * Dose logs are consumption *records*: logging a dose never mutates
 * inventory (stock stays container-driven via the medications module's
 * stepper). Un-logging simply removes the record.
 *
 * The caller is responsible for having run `ensureDatabase()` first (mirrors
 * `lib/medications/service.ts`).
 */
import {
    db,
    type DoseLog,
    type Schedule,
    type ScheduleDefinition,
    type SchedulePause,
    type ScheduleRevision,
} from "@/lib/db";
import {reconstitutionConcentration} from "@/lib/medications/derived";
import {requestNotificationSync} from "@/lib/notifications/sync-events";

import {doseLogOccurrenceDayIso, scheduleChangeEffectiveDate} from "./occurrences";

import {
    canonicalScheduleInput,
    type DoseLogInput,
    doseLogInputSchema,
    type DoseLogUpdateInput,
    doseLogUpdateInputSchema,
    type ScheduleInput,
    scheduleInputSchema,
} from "./schema";

function newId(): string {
    return crypto.randomUUID();
}

function nowIso(): string {
    return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

/** All schedules, oldest start date first (stable tie-break on id). */
export async function listSchedules(): Promise<Schedule[]> {
    const schedules = await db.schedules.toArray();
    return schedules.sort(
        (a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id)
    );
}

export async function getSchedule(id: string): Promise<Schedule | undefined> {
    return db.schedules.get(id);
}

/** Schedules for one medication, ordered by time of day. */
export async function listSchedulesForMedication(medicationId: string): Promise<Schedule[]> {
    const schedules = await db.schedules.where("medicationId").equals(medicationId).toArray();
    return schedules.sort(
        (a, b) => a.timeOfDay.localeCompare(b.timeOfDay) || a.id.localeCompare(b.id)
    );
}

export async function createSchedule(input: ScheduleInput): Promise<Schedule> {
    const parsed = canonicalScheduleInput(scheduleInputSchema.parse(input));
    const schedule: Schedule = {
        id: newId(),
        medicationId: parsed.medicationId,
        doseAmount: parsed.doseAmount,
        unit: parsed.unit,
        frequencyType: parsed.frequencyType,
        weekdays: parsed.weekdays?.length ? parsed.weekdays : undefined,
        intervalDays: parsed.intervalDays,
        daysOn: parsed.daysOn,
        daysOff: parsed.daysOff,
        timeOfDay: parsed.timeOfDay,
        startDate: parsed.startDate,
        active: parsed.active,
    };
    await db.schedules.put(schedule);
    requestNotificationSync();
    return schedule;
}

function definitionOf(schedule: ScheduleDefinition): ScheduleDefinition {
    return {
        medicationId: schedule.medicationId,
        doseAmount: schedule.doseAmount,
        unit: schedule.unit,
        frequencyType: schedule.frequencyType,
        weekdays: schedule.weekdays?.length ? [...schedule.weekdays] : undefined,
        intervalDays: schedule.intervalDays,
        daysOn: schedule.daysOn,
        daysOff: schedule.daysOff,
        timeOfDay: schedule.timeOfDay,
        startDate: schedule.startDate,
    };
}

function sameDefinition(a: ScheduleDefinition, b: ScheduleDefinition): boolean {
    const left = definitionOf(a);
    const right = definitionOf(b);
    return (Object.keys(left) as (keyof ScheduleDefinition)[]).every((key) =>
        key === "weekdays"
            ? (left.weekdays ?? []).join(",") === (right.weekdays ?? []).join(",")
            : left[key] === right[key]
    );
}

/**
 * Pause intervals after switching `existing` to `active`, effective from
 * `effective` (see `scheduleChangeEffectiveDate`). Pausing opens an interval;
 * resuming closes the open one, or drops it when it never took effect.
 */
export function nextPauses(
    existing: Schedule,
    active: boolean,
    effective: string
): SchedulePause[] | undefined {
    const pauses = [...(existing.pauses ?? [])];
    if (active === existing.active) return existing.pauses;
    if (!active) {
        pauses.push({from: effective});
    } else {
        const open = pauses.findIndex((pause) => pause.until === undefined);
        if (open >= 0) {
            const pause = pauses[open];
            if (pause.from >= effective) pauses.splice(open, 1);
            else pauses[open] = {...pause, until: effective};
        }
    }
    return pauses.length > 0 ? pauses : undefined;
}

/**
 * Revisions after replacing `existing`'s definition with `next`, effective
 * from `effective`. The old definition is kept for the days it already
 * governed, so editing never rewrites past occurrences. Nothing is recorded
 * when the definition is unchanged, when it never applied to a day before
 * `effective` (start date not reached, or it was itself only just set).
 */
export function nextRevisions(
    existing: Schedule,
    next: ScheduleDefinition,
    effective: string
): ScheduleRevision[] | undefined {
    const revisions = existing.revisions ?? [];
    if (sameDefinition(existing, next)) return existing.revisions;
    const governedPastDays =
        existing.startDate < effective &&
        !revisions.some((revision) => revision.until >= effective);
    if (!governedPastDays) return existing.revisions;
    return [...revisions, {...definitionOf(existing), until: effective}];
}

async function changeEffectiveDate(schedule: Schedule): Promise<string> {
    const logs = await db.doseLogs.where("scheduleId").equals(schedule.id).toArray();
    return scheduleChangeEffectiveDate(schedule, logs);
}

/**
 * Full-replace (PUT) semantics, mirroring the medications service: optional
 * fields the input leaves unset are cleared, so the dialog can remove a
 * weekday set or an interval. Changes apply from the next dose that has not
 * happened yet; earlier days keep the previous definition (see
 * `nextRevisions`), and pausing/resuming here records a pause interval.
 */
export async function updateSchedule(id: string, input: ScheduleInput): Promise<Schedule> {
    const parsed = canonicalScheduleInput(scheduleInputSchema.parse(input));
    const existing = await db.schedules.get(id);
    if (!existing) throw new Error("Schedule not found — it may have been deleted.");
    const effective = await changeEffectiveDate(existing);
    const pauses = nextPauses(existing, parsed.active, effective);
    const revisions = nextRevisions(existing, parsed, effective);

    const schedule: Schedule = {
        id,
        medicationId: parsed.medicationId,
        doseAmount: parsed.doseAmount,
        unit: parsed.unit,
        frequencyType: parsed.frequencyType,
        weekdays: parsed.weekdays?.length ? parsed.weekdays : undefined,
        intervalDays: parsed.intervalDays,
        daysOn: parsed.daysOn,
        daysOff: parsed.daysOff,
        timeOfDay: parsed.timeOfDay,
        startDate: parsed.startDate,
        active: parsed.active,
        pauses,
        revisions,
    };
    await db.schedules.put(schedule);
    requestNotificationSync();
    return schedule;
}

/**
 * Pauses / resumes a schedule without touching its definition. The pause
 * starts (or ends) at the next dose that has not happened yet, so the
 * schedule's past occurrences stay in the calendar and history.
 */
export async function setScheduleActive(id: string, active: boolean): Promise<Schedule> {
    const existing = await db.schedules.get(id);
    if (!existing) throw new Error("Schedule not found — it may have been deleted.");
    if (existing.active === active) return existing;
    const effective = await changeEffectiveDate(existing);
    const updated: Schedule = {...existing, active, pauses: nextPauses(existing, active, effective)};
    await db.schedules.put(updated);
    requestNotificationSync();
    return updated;
}

/**
 * Deletes a schedule. Dose logs referencing it are KEPT — the dose history
 * is a permanent record (the schedule is only the source of future doses).
 */
export async function deleteSchedule(id: string): Promise<void> {
    await db.schedules.delete(id);
    requestNotificationSync();
}

// ---------------------------------------------------------------------------
// Dose logs
// ---------------------------------------------------------------------------

/** All dose logs, newest first. */
export async function listDoseLogs(): Promise<DoseLog[]> {
    const logs = await db.doseLogs.toArray();
    return logs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function getDoseLog(id: string): Promise<DoseLog | undefined> {
    return db.doseLogs.get(id);
}

/**
 * The log that already completed the occurrence `input` is pinned to, if any.
 * Mirrors `matchingDoseLog`: the same schedule on the same local day (a
 * schedule fires at most once a day). Must run inside a `doseLogs`
 * transaction so the check and the insert are atomic across tabs.
 */
async function existingOccurrenceLog(
    input: { scheduleId?: string; scheduledFor?: string }
): Promise<DoseLog | undefined> {
    if (!input.scheduleId || !input.scheduledFor) return undefined;
    const day = doseLogOccurrenceDayIso({scheduledFor: input.scheduledFor} as DoseLog);
    if (!day) return undefined;
    const logs = await db.doseLogs.where("scheduleId").equals(input.scheduleId).toArray();
    return (
        logs.find((log) => log.scheduledFor === input.scheduledFor) ??
        logs.find((log) => doseLogOccurrenceDayIso(log) === day)
    );
}

/**
 * The concentration (mg/mL) a volume dose of `medicationId` is drawn at right
 * now, recorded on the log so later reconstitution changes do not rewrite it.
 */
async function currentMgPerMl(medicationId: string, unit: DoseLog["unit"]): Promise<number | undefined> {
    if (unit !== "mL") return undefined;
    const medication = await db.medications.get(medicationId);
    return medication ? reconstitutionConcentration(medication)?.mgPerMl : undefined;
}

/**
 * Logs a dose. When `scheduledFor` is provided (checklist / calendar logging)
 * the log is pinned to that occurrence; `scheduleId` without `scheduledFor`
 * records a logged-from-a-schedule ad-hoc dose.
 *
 * Logging an occurrence that is already logged (a double tap, a second tab,
 * the checklist and the notification centre at once) returns the existing
 * log instead of recording the dose twice.
 */
export async function logDose(input: DoseLogInput): Promise<DoseLog> {
    const parsed = doseLogInputSchema.parse(input);
    const log = await db.transaction("rw", db.doseLogs, db.medications, async () => {
        const existing = await existingOccurrenceLog(parsed);
        if (existing) return existing;
        const mgPerMl = await currentMgPerMl(parsed.medicationId, parsed.unit);
        const created: DoseLog = {
            id: newId(),
            medicationId: parsed.medicationId,
            scheduleId: parsed.scheduleId,
            doseAmount: parsed.doseAmount,
            unit: parsed.unit,
            timestamp: parsed.timestamp ?? nowIso(),
            scheduledFor: parsed.scheduledFor,
            injectionSite: parsed.injectionSite || undefined,
            notes: parsed.notes?.trim() || undefined,
            ...(mgPerMl !== undefined ? {mgPerMl} : {}),
        };
        await db.doseLogs.add(created);
        return created;
    });
    requestNotificationSync();
    return log;
}

/**
 * Updates an existing dose log. Medication, amount, unit, timestamp, site
 * and notes are PUT (unset optional fields clear the stored value). The
 * provenance fields `scheduleId` / `scheduledFor` are preserved — they pin
 * the log to the occurrence it completed, and the checklist's matching
 * depends on that — unless the medication changes: a dose of another
 * medication cannot have completed that schedule's occurrence, so the log
 * becomes a one-off and the occurrence shows as not logged again.
 *
 * The recorded concentration of a volume dose (`mgPerMl`) is kept while the
 * log stays an mL dose of the same medication; otherwise it is re-read from
 * the (new) medication's current reconstitution, or dropped for mass units.
 */
export async function updateDoseLog(id: string, input: DoseLogUpdateInput): Promise<DoseLog> {
    const parsed = doseLogUpdateInputSchema.parse(input);
    const log = await db.transaction("rw", db.doseLogs, db.medications, async () => {
        const existing = await db.doseLogs.get(id);
        if (!existing) throw new Error("Dose log not found — it may have been deleted.");

        const sameMedication = parsed.medicationId === existing.medicationId;
        const {scheduleId, scheduledFor, mgPerMl: previousMgPerMl, ...rest} = existing;
        const mgPerMl =
            parsed.unit !== "mL"
                ? undefined
                : sameMedication && existing.unit === "mL" && previousMgPerMl !== undefined
                    ? previousMgPerMl
                    : await currentMgPerMl(parsed.medicationId, parsed.unit);

        const updated: DoseLog = {
            ...rest,
            ...(sameMedication && scheduleId !== undefined ? {scheduleId} : {}),
            ...(sameMedication && scheduledFor !== undefined ? {scheduledFor} : {}),
            medicationId: parsed.medicationId,
            doseAmount: parsed.doseAmount,
            unit: parsed.unit,
            timestamp: parsed.timestamp,
            injectionSite: parsed.injectionSite || undefined,
            notes: parsed.notes?.trim() || undefined,
            ...(mgPerMl !== undefined ? {mgPerMl} : {}),
        };
        await db.doseLogs.put(updated);
        return updated;
    });
    requestNotificationSync();
    return log;
}

/** Removes a dose log record (undo). Nothing else is touched. */
export async function deleteDoseLog(id: string): Promise<void> {
    await db.doseLogs.delete(id);
    requestNotificationSync();
}

/**
 * Logs a whole batch of occurrences in a single transaction (the checklist's
 * "Log all" action). Each input's own `timestamp` wins; inputs without one
 * share `timestampIso` (default: now). Returns the created logs.
 */
export async function logDoses(
    inputs: DoseLogInput[],
    timestampIso?: string
): Promise<DoseLog[]> {
    if (inputs.length === 0) return [];
    const timestamp = timestampIso ?? nowIso();
    const logs = await db.transaction("rw", db.doseLogs, db.medications, async () => {
        const created: DoseLog[] = [];
        for (const input of inputs) {
            const parsed = doseLogInputSchema.parse(input);
            const existing = await existingOccurrenceLog(parsed);
            if (existing) {
                created.push(existing);
                continue;
            }
            const log: DoseLog = {
                id: newId(),
                medicationId: parsed.medicationId,
                scheduleId: parsed.scheduleId,
                doseAmount: parsed.doseAmount,
                unit: parsed.unit,
                timestamp: parsed.timestamp ?? timestamp,
                scheduledFor: parsed.scheduledFor,
                injectionSite: parsed.injectionSite || undefined,
                notes: parsed.notes?.trim() || undefined,
            };
            const mgPerMl = await currentMgPerMl(parsed.medicationId, parsed.unit);
            if (mgPerMl !== undefined) log.mgPerMl = mgPerMl;
            await db.doseLogs.add(log);
            created.push(log);
        }
        return created;
    });
    requestNotificationSync();
    return logs;
}
