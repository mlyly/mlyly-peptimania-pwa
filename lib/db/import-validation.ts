/**
 * Record-level validation for import payloads.
 *
 * The export checksum only detects accidental corruption: anyone editing a
 * file can recompute it. Before anything is written to IndexedDB, every
 * record is checked for the fields and types the app reads without further
 * guards (ids, units, enums, numbers, the inventory lot list, schedule pause
 * intervals and revisions …). A file that fails is rejected as a whole, so a
 * bad import can never leave half-written or crash-inducing data behind.
 *
 * Validation is strict on *types* and lenient on *values*: a backup the app
 * itself wrote must always restore, so ranges (e.g. a zero dose in an old
 * log) and unknown extra fields are accepted. Runs after older payloads have
 * been promoted to the current schema (`upSnapshot`).
 */
import {MEASUREMENT_VALUE_KINDS} from "@/lib/measurements/constants";
import {DOSE_UNITS, MASS_UNITS, MEDICATION_TYPES} from "@/lib/medications/constants";
import {z} from "@/lib/zod";

const id = z.string().min(1, "must be a non-empty string");
const text = z.string();
const number = z.number();
/** Optional fields the app writes as absent; `null` is tolerated, never relied on. */
const optionalText = text.nullish();
const optionalNumber = number.nullish();
const doseUnit = z.enum(DOSE_UNITS);

const inventoryLot = z.looseObject({
    id,
    vialCount: number,
    contentAmount: number,
    contentUnit: doseUnit,
    orderDate: optionalText,
    deliveryDate: optionalText,
    vendor: optionalText,
    pricePerContainer: optionalNumber,
    coaUrls: z.array(text).nullish(),
    notes: optionalText,
});

const medication = z.looseObject({
    id,
    name: text,
    type: z.enum(MEDICATION_TYPES),
    unit: doseUnit,
    reconstitution: z
        .looseObject({
            vialQuantity: number,
            vialQuantityUnit: z.enum(MASS_UNITS),
            bacWaterAmountMl: number,
        })
        .nullish(),
    inventory: z.looseObject({
        lots: z.array(inventoryLot),
        lowStockThreshold: optionalNumber,
    }),
    halfLifeHours: optionalNumber,
    absorptionRatePerHour: optionalNumber,
    absorptionHalfLifeHours: optionalNumber,
    notes: optionalText,
    createdAt: text,
    updatedAt: text,
});

const scheduleDefinitionShape = {
    medicationId: id,
    doseAmount: number,
    unit: doseUnit,
    frequencyType: z.enum(["daily", "weekly", "custom_interval", "cycle"]),
    weekdays: z.array(z.number().int().min(0).max(6)).nullish(),
    intervalDays: optionalNumber,
    daysOn: optionalNumber,
    daysOff: optionalNumber,
    timeOfDay: text,
    startDate: text,
};

const schedule = z.looseObject({
    id,
    ...scheduleDefinitionShape,
    active: z.boolean(),
    // v11 fields are only ever written by the app as absent or a string, so
    // they are strict: a `null` `until` would read as a closed interval.
    pauses: z.array(z.looseObject({from: text, until: text.optional()})).optional(),
    revisions: z.array(z.looseObject({...scheduleDefinitionShape, until: text})).optional(),
});

const doseLog = z.looseObject({
    id,
    medicationId: id,
    scheduleId: optionalText,
    doseAmount: number,
    unit: doseUnit,
    timestamp: text,
    scheduledFor: optionalText,
    injectionSite: optionalText,
    notes: optionalText,
    mgPerMl: optionalNumber,
});

const measurementType = z.looseObject({
    id,
    name: text,
    unit: text,
    isCustom: z.boolean(),
    valueKind: z.enum(MEASUREMENT_VALUE_KINDS).nullish(),
});

const measurementLog = z.looseObject({
    id,
    measurementTypeId: id,
    value: z.union([number, text]),
    timestamp: text,
    notes: optionalText,
});

/** Keys are app-defined; values are validated per key when read (`lib/settings`). */
const setting = z.looseObject({
    key: id,
    value: z.unknown(),
});

const TABLES = {
    medications: medication,
    schedules: schedule,
    doseLogs: doseLog,
    measurementTypes: measurementType,
    measurementLogs: measurementLog,
    settings: setting,
} as const;

export type ImportTable = keyof typeof TABLES;

/** At most this many problems are listed in the error message. */
const MAX_REPORTED_ISSUES = 5;

function issuePath(path: readonly PropertyKey[]): string {
    return path
        .map((segment) => (typeof segment === "number" ? `[${segment}]` : `.${String(segment)}`))
        .join("");
}

/**
 * Checks every table of an (already promoted) payload `data` object.
 * Returns human-readable problems, e.g.
 * `medications[2].inventory.lots[0].vialCount: Invalid input: expected number, received string`;
 * an empty list means the data is safe to write. `settings` may be absent
 * (≡ empty); every other table must be a list.
 */
export function findImportIssues(data: unknown): string[] {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        return ["data: expected an object with one list per table"];
    }
    const record = data as Record<string, unknown>;
    const issues: string[] = [];

    for (const [table, schema] of Object.entries(TABLES) as [ImportTable, z.ZodType][]) {
        const rows = record[table];
        if (rows === undefined && table === "settings") continue;
        if (!Array.isArray(rows)) {
            issues.push(`${table}: expected a list of records`);
            continue;
        }
        const seen = new Set<string>();
        rows.forEach((row, index) => {
            const result = schema.safeParse(row);
            if (!result.success) {
                for (const issue of result.error.issues) {
                    issues.push(`${table}[${index}]${issuePath(issue.path)}: ${issue.message}`);
                }
                return;
            }
            // Duplicate keys would silently collapse into one record on write.
            const key = table === "settings"
                ? (row as { key: string }).key
                : (row as { id: string }).id;
            if (seen.has(key)) issues.push(`${table}[${index}]: duplicate ${table === "settings" ? "key" : "id"} "${key}"`);
            seen.add(key);
        });
    }
    return issues;
}

/** One-line summary of `findImportIssues` output for an error message. */
export function describeImportIssues(issues: readonly string[]): string {
    const shown = issues.slice(0, MAX_REPORTED_ISSUES).join("; ");
    const more = issues.length - MAX_REPORTED_ISSUES;
    return more > 0 ? `${shown}; and ${more} more` : shown;
}
