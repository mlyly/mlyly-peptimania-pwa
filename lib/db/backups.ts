/**
 * Automatic local backups: list, download, restore.
 *
 * A snapshot of every table is stored in the `backups` store before a schema
 * migration ("pre-migration") and before an import or restore replaces the
 * data ("pre-import"), keeping the newest `MAX_AUTO_BACKUPS` of each kind.
 * Backups live in the same browser as the data (they protect against a bad
 * upgrade or import, not against losing the device) and are not exported.
 */
import {db} from "./database";
import {
    buildExportPayload,
    canonicalChecksum,
    type ExportPayload,
    validateExportPayload,
    writeImportedPayload,
} from "./export";
import {LATEST_SCHEMA_VERSION} from "./migrations";
import type {BackupEntry} from "./types";

/** Newest automatic backups kept per kind. */
export const MAX_AUTO_BACKUPS = 5;

export type AutoBackupKind = "pre-migration" | "pre-import";

export interface BackupSummary {
    id: string;
    kind: BackupEntry["kind"];
    createdAt: string;
    schemaVersion: number;
    /** Size of the stored JSON payload, in bytes (UTF-16 code units ≈ bytes for ASCII JSON). */
    sizeBytes: number;
}

/**
 * Snapshots the live database into the `backups` store. `schemaVersion` is
 * the version the stored data is at right now (the pre-upgrade version during
 * a migration).
 */
export async function createBackup(
    kind: AutoBackupKind,
    schemaVersion: number = LATEST_SCHEMA_VERSION
): Promise<string> {
    const payload = await buildExportPayload(schemaVersion);
    const createdAt = new Date().toISOString();
    const id = `${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    await db.backups.add({
        id,
        kind,
        createdAt,
        schemaVersion,
        payload: JSON.stringify(payload),
    } satisfies BackupEntry);
    await pruneBackups(kind);
    return id;
}

async function pruneBackups(kind: AutoBackupKind): Promise<void> {
    const entries = await db.backups.where("kind").equals(kind).toArray();
    entries.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    const stale = entries.slice(MAX_AUTO_BACKUPS).map((entry) => entry.id);
    if (stale.length > 0) await db.backups.bulkDelete(stale);
}

/** Every stored backup, newest first (without the payloads). */
export async function listBackups(): Promise<BackupSummary[]> {
    const entries = await db.backups.toArray();
    return entries
        .map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            createdAt: entry.createdAt,
            schemaVersion: entry.schemaVersion,
            sizeBytes: entry.payload.length,
        }))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

export async function deleteBackup(id: string): Promise<void> {
    await db.backups.delete(id);
}

/**
 * The backup as an export file (JSON), ready to download or validate.
 *
 * Pre-migration backups written before this fix stamped their payload with
 * the *latest* schema version even though the data was still at the old one.
 * The entry's own `schemaVersion` has always been right, so it is written
 * back into the payload (and the checksum recomputed) — that way restoring
 * runs the upgrade steps the data actually needs.
 */
export async function backupPayloadJson(id: string): Promise<string> {
    const entry = await db.backups.get(id);
    if (!entry) throw new Error("Backup not found — it may have been deleted.");
    const payload = JSON.parse(entry.payload) as ExportPayload;
    if (payload?.data && payload.data.schemaVersion !== entry.schemaVersion) {
        payload.data.schemaVersion = entry.schemaVersion;
        payload.checksum = await canonicalChecksum(payload.data);
    }
    return JSON.stringify(payload, null, 2);
}

/** Validated (checksum, schema promotion, record checks) payload of a backup. */
export async function loadBackupPayload(id: string): Promise<ExportPayload> {
    return validateExportPayload(await backupPayloadJson(id));
}

/**
 * Writes a validated payload. Replacing first snapshots the current data as a
 * "pre-import" backup, so an import or restore can itself be undone.
 * Returns the safety backup's id (replace mode only).
 */
export async function importPayload(
    payload: ExportPayload,
    mode: "replace" | "merge"
): Promise<string | undefined> {
    const safetyBackupId = mode === "replace" ? await createBackup("pre-import") : undefined;
    await writeImportedPayload(payload, mode);
    return safetyBackupId;
}
