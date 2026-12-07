/**
 * Live "next doses" preview for the schedule form: the upcoming dose
 * instants of the definition being edited, computed with the same
 * `scheduleFiresOnDay` rule as Today, the calendar and the PK projection.
 */
import type {Schedule} from "@/lib/db/types";

import {addDays, atTimeOfDay, startOfLocalDay} from "./dates";
import {scheduleFiresOnDay} from "./occurrences";
import {
    canonicalScheduleInput,
    scheduleInputSchema,
    type ScheduleFormValues,
    toScheduleInput,
} from "./schema";

/** Covers the longest custom interval or on/off cycle the form allows. */
const MAX_LOOKAHEAD_DAYS = 400;

/**
 * The next `count` dose instants (at or after `now`) for the form's current
 * cadence, time and start date. Returns null while those fields are
 * incomplete or invalid — the dose amount and medication are not needed.
 */
export function previewScheduleDoses(
    values: ScheduleFormValues,
    count = 5,
    now: Date = new Date()
): Date[] | null {
    let raw;
    try {
        raw = toScheduleInput(values);
    } catch {
        return null;
    }
    const parsed = scheduleInputSchema.safeParse({...raw, medicationId: "preview", doseAmount: 1});
    if (!parsed.success) return null;

    const schedule = {
        id: "preview",
        ...canonicalScheduleInput(parsed.data),
        active: true,
    } as Schedule;

    const today = startOfLocalDay(now);
    const doses: Date[] = [];
    for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS && doses.length < count; offset += 1) {
        const day = addDays(today, offset);
        if (!scheduleFiresOnDay(schedule, day)) continue;
        const at = atTimeOfDay(day, schedule.timeOfDay);
        if (at && at.getTime() >= now.getTime()) doses.push(at);
    }
    return doses;
}
