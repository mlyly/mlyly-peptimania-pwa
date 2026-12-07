/**
 * Smoke test for the IndexedDB storage layer, runnable in Node via tsx +
 * fake-indexeddb (no browser needed):
 *
 *   npx tsx scripts/storage-smoke.ts
 *
 * Exercises: migration pipeline, version stamping, checksummed export,
 * tampered-payload rejection, replace-mode import, record-level import
 * validation, and automatic backups (labelling, restore, safety snapshots).
 */
import "fake-indexeddb/auto";

import {
    backupPayloadJson,
    buildExportPayload,
    canonicalChecksum,
    createBackup,
    db,
    ensureDatabase,
    type ExportPayload,
    ImportError,
    importPayload,
    LATEST_SCHEMA_VERSION,
    listBackups,
    loadBackupPayload,
    MAX_AUTO_BACKUPS,
    runMigrations,
    SCHEMA_VERSION_KEY,
    validateExportPayload,
    writeImportedPayload,
} from "../lib/db";

let failed = false;

function check(label: string, condition: boolean, detail?: string) {
    if (condition) {
        console.log(`✓ ${label}`);
    } else {
        console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
        failed = true;
    }
}

/** A copy of `payload` with `mutate` applied to its data and a valid checksum. */
async function tampered(
    payload: ExportPayload,
    mutate: (data: Record<string, unknown>) => void
): Promise<string> {
    const copy = JSON.parse(JSON.stringify(payload)) as ExportPayload;
    mutate(copy.data as unknown as Record<string, unknown>);
    copy.checksum = await canonicalChecksum(copy.data);
    return JSON.stringify(copy);
}

/** Expects an `invalid-records` rejection whose message mentions `fragment`. */
async function expectInvalid(label: string, raw: string, fragment: string) {
    try {
        await validateExportPayload(raw);
        check(label, false, "accepted");
    } catch (error) {
        check(
            `${label}: ${error instanceof Error ? error.message : error}`,
            error instanceof ImportError &&
            error.code === "invalid-records" &&
            error.message.includes(fragment)
        );
    }
}

async function expectError(label: string, fn: () => Promise<unknown>) {
    try {
        await fn();
        console.error(`✗ ${label}: expected an error but none thrown`);
        failed = true;
    } catch (error) {
        console.log(`✓ ${label}: ${error instanceof Error ? error.message : error}`);
    }
}

async function main() {
    const result = await ensureDatabase();
    console.log("migration result:", result);

    if (result.to !== LATEST_SCHEMA_VERSION) {
        console.error("✗ schema version stamp mismatch");
        failed = true;
    } else {
        console.log(`✓ meta.schema_version = ${LATEST_SCHEMA_VERSION}`);
    }

    // Persist a sample medication and export it.
    const now = new Date().toISOString();
    await db.medications.put({
        id: "test-med-1",
        name: "BPC-157",
        type: "peptide",
        unit: "mcg",
        reconstitution: {
            vialQuantity: 5,
            vialQuantityUnit: "mg",
            bacWaterAmountMl: 2,
        },
        inventory: {
            lots: [{id: "lot-1", vialCount: 1, contentAmount: 5, contentUnit: "mcg"}],
            lowStockThreshold: 1,
        },
        halfLifeHours: 4,
        createdAt: now,
        updatedAt: now,
    });

    const payload = await buildExportPayload();
    console.log(`export checksum: ${payload.checksum.slice(0, 16)}…`);

    // Well-formed payload round-trips.
    const validated = await validateExportPayload(JSON.stringify(payload));
    await db.medications.clear();
    await writeImportedPayload(validated, "replace");
    const count = await db.medications.count();
    if (count === 1) {
        console.log("✓ replace-mode import restored 1 medication");
    } else {
        console.error(`✗ expected 1 medication after reimport, got ${count}`);
        failed = true;
    }

    // Tampered payloads must be rejected.
    await expectError("checksum mismatch detected", async () => {
        await validateExportPayload(
            JSON.stringify({...payload, checksum: "deadbeef"})
        );
    });
    await expectError("foreign payload rejected", () =>
        validateExportPayload(JSON.stringify({...payload, app: "someone-else"}))
    );
    await expectError("corrupt JSON rejected", () =>
        validateExportPayload("{not json")
    );

    // ------------------------------------------------------------------
    // Record-level validation: a correct checksum is not enough.
    await db.schedules.put({
        id: "sched-1",
        medicationId: "test-med-1",
        doseAmount: 250,
        unit: "mcg",
        frequencyType: "daily",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
        active: false,
        pauses: [{from: "2026-02-01"}],
        revisions: [{
            medicationId: "test-med-1",
            doseAmount: 100,
            unit: "mcg",
            frequencyType: "daily",
            timeOfDay: "07:00",
            startDate: "2026-01-01",
            until: "2026-01-10",
        }],
    });
    await db.doseLogs.put({
        id: "log-1",
        medicationId: "test-med-1",
        scheduleId: "sched-1",
        doseAmount: 250,
        unit: "mcg",
        timestamp: new Date().toISOString(),
    });
    await db.measurementTypes.put({id: "mt-1", name: "Weight", unit: "kg", isCustom: false, valueKind: "numeric"});
    await db.measurementLogs.put({id: "ml-1", measurementTypeId: "mt-1", value: 80.5, timestamp: new Date().toISOString()});
    await db.measurementLogs.put({id: "ml-2", measurementTypeId: "mt-1", value: "120/80", timestamp: new Date().toISOString()});
    await db.settings.put({key: "chart.range", value: "1W"});
    const rich = await buildExportPayload();
    const richValidated = await validateExportPayload(JSON.stringify(rich));
    check(
        "an export the app wrote (pauses, revisions, BP strings, settings) validates",
        richValidated.data.schedules.length === 1 && richValidated.data.measurementLogs.length === 2
    );

    await expectInvalid(
        "medication without an inventory is rejected",
        await tampered(rich, (data) => {
            delete (data.medications as Record<string, unknown>[])[0].inventory;
        }),
        "medications[0].inventory"
    );
    await expectInvalid(
        "a lot count stored as text is rejected",
        await tampered(rich, (data) => {
            const med = (data.medications as {inventory: {lots: Record<string, unknown>[]}}[])[0];
            med.inventory.lots[0].vialCount = "3";
        }),
        "medications[0].inventory.lots[0].vialCount"
    );
    await expectInvalid(
        "a table that is not a list is rejected",
        await tampered(rich, (data) => {
            data.schedules = {"sched-1": {}};
        }),
        "schedules: expected a list"
    );
    await expectInvalid(
        "a missing table is rejected",
        await tampered(rich, (data) => {
            delete data.doseLogs;
        }),
        "doseLogs: expected a list"
    );
    await expectInvalid(
        "an unknown dose unit is rejected",
        await tampered(rich, (data) => {
            (data.doseLogs as Record<string, unknown>[])[0].unit = "grams";
        }),
        "doseLogs[0].unit"
    );
    await expectInvalid(
        "a numeric timestamp is rejected",
        await tampered(rich, (data) => {
            (data.doseLogs as Record<string, unknown>[])[0].timestamp = 1767225600000;
        }),
        "doseLogs[0].timestamp"
    );
    await expectInvalid(
        "a record without an id is rejected",
        await tampered(rich, (data) => {
            delete (data.measurementLogs as Record<string, unknown>[])[0].id;
        }),
        "measurementLogs[0].id"
    );
    await expectInvalid(
        "a null pause end is rejected (it would read as a closed pause)",
        await tampered(rich, (data) => {
            (data.schedules as {pauses: Record<string, unknown>[]}[])[0].pauses[0].until = null;
        }),
        "schedules[0].pauses[0].until"
    );
    await expectInvalid(
        "duplicate ids are rejected",
        await tampered(rich, (data) => {
            const logs = data.measurementLogs as Record<string, unknown>[];
            logs[1].id = logs[0].id;
        }),
        "duplicate id"
    );
    await expectInvalid(
        "many problems are summarised",
        await tampered(rich, (data) => {
            data.doseLogs = Array.from({length: 8}, (_, i) => ({id: `x${i}`}));
        }),
        "more"
    );
    const beforeRejected = await db.medications.count();
    try {
        await validateExportPayload(await tampered(rich, (data) => {
            (data.medications as Record<string, unknown>[])[0].type = "potion";
        }));
    } catch {
        // expected
    }
    check("a rejected file changes nothing", (await db.medications.count()) === beforeRejected);

    // Unknown extra fields and nulls in optional fields are tolerated.
    const lenient = await validateExportPayload(await tampered(rich, (data) => {
        const med = (data.medications as Record<string, unknown>[])[0];
        med.futureField = {nested: true};
        med.notes = null;
    }));
    check(
        "extra fields and null optional fields are accepted and kept",
        (lenient.data.medications[0] as Record<string, unknown>).futureField !== undefined
    );

    // ------------------------------------------------------------------
    // Automatic backups.
    await db.backups.clear();

    // A replace import first snapshots the current data.
    const safetyId = await importPayload(richValidated, "replace");
    const backups = await listBackups();
    check(
        "a replace import first saves a pre-import backup",
        safetyId !== undefined && backups.length === 1 && backups[0].kind === "pre-import" &&
        backups[0].schemaVersion === LATEST_SCHEMA_VERSION
    );
    check(
        "a merge import does not create a backup",
        (await importPayload(richValidated, "merge")) === undefined && (await listBackups()).length === 1
    );
    const safetyPayload = await loadBackupPayload(backups[0].id);
    check(
        "the safety backup validates and holds the replaced data",
        safetyPayload.data.medications.length === 1 && safetyPayload.data.schedules.length === 1
    );

    for (let i = 0; i < MAX_AUTO_BACKUPS + 2; i += 1) {
        await createBackup("pre-import");
    }
    check(
        `at most ${MAX_AUTO_BACKUPS} backups are kept per kind`,
        (await listBackups()).filter((b) => b.kind === "pre-import").length === MAX_AUTO_BACKUPS
    );

    // The migration manager labels its backup with the version the data is at.
    await db.backups.clear();
    await db.meta.put({key: SCHEMA_VERSION_KEY, value: LATEST_SCHEMA_VERSION - 1});
    const migration = await runMigrations();
    const [migrationBackup] = await listBackups();
    const migrationJson = JSON.parse(await backupPayloadJson(migrationBackup.id)) as ExportPayload;
    const storedPayload = JSON.parse((await db.backups.get(migrationBackup.id))!.payload) as ExportPayload;
    check(
        "a pre-migration backup is labelled with the pre-upgrade version",
        migration.backupId === migrationBackup.id &&
        migrationBackup.kind === "pre-migration" &&
        migrationBackup.schemaVersion === LATEST_SCHEMA_VERSION - 1 &&
        storedPayload.data.schemaVersion === LATEST_SCHEMA_VERSION - 1 &&
        migrationJson.data.schemaVersion === LATEST_SCHEMA_VERSION - 1
    );

    // A backup written before this fix: payload claims the latest version but
    // holds v5 data (aggregate inventory). Restoring must run the upgrades.
    const legacyData = {
        schemaVersion: LATEST_SCHEMA_VERSION,
        medications: [{
            id: "legacy-med",
            name: "Legacy",
            type: "peptide",
            unit: "mg",
            inventory: {currentQuantity: 10, lowStockThreshold: 2},
            createdAt: now,
            updatedAt: now,
        }],
        schedules: [],
        doseLogs: [],
        measurementTypes: [],
        measurementLogs: [],
    };
    await db.backups.put({
        id: "legacy-backup",
        kind: "pre-migration",
        createdAt: now,
        schemaVersion: 5,
        payload: JSON.stringify({
            app: payload.app,
            formatVersion: payload.formatVersion,
            exportedAt: now,
            data: legacyData,
            checksum: await canonicalChecksum(legacyData),
        }),
    });
    await expectError("the mislabeled legacy payload alone fails validation", async () => {
        const raw = (await db.backups.get("legacy-backup"))!.payload;
        await validateExportPayload(raw);
    });
    const restored = await loadBackupPayload("legacy-backup");
    const restoredMed = restored.data.medications[0] as {type: string; inventory: {lots: unknown[]}};
    check(
        "a mislabeled pre-migration backup restores via its entry's version",
        restoredMed.type === "peptide" && restoredMed.inventory.lots.length === 1 &&
        restored.data.schemaVersion === LATEST_SCHEMA_VERSION
    );

    if (failed) {
        console.error("\nSmoke test FAILED");
        process.exit(1);
    }
    console.log("\nSmoke test passed");
    process.exit(0);
}

main().catch((error) => {
    console.error("Smoke test crashed:", error);
    process.exit(1);
});
