"use client";

import * as React from "react";

import {type DoseLog, ensureDatabase, type Medication, type Schedule} from "@/lib/db";
import {listDoseLogs, listSchedules} from "@/lib/scheduling/service";
import {listMedications} from "@/lib/medications/service";

export interface TrackerData {
    medications: Medication[];
    schedules: Schedule[];
    doseLogs: DoseLog[];
}

export type TrackerPhase =
    | { phase: "loading" }
    | { phase: "ready" }
    | { phase: "error"; message: string };

const EMPTY_DATA: TrackerData = {medications: [], schedules: [], doseLogs: []};

export interface TrackerDataState {
    phase: TrackerPhase;
    data: TrackerData;
    /** True while a background reload is in flight (after boot). */
    reloading: boolean;
    /** Re-reads all three tables (call after any mutation). */
    reload: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Shared store (one copy for the whole app session)
// ---------------------------------------------------------------------------

interface TrackerSnapshot {
    phase: TrackerPhase;
    data: TrackerData;
    reloading: boolean;
}

const INITIAL_SNAPSHOT: TrackerSnapshot = {
    phase: {phase: "loading"},
    data: EMPTY_DATA,
    // Starts true: the initial boot read counts as a reload in flight.
    reloading: true,
};

let snapshot: TrackerSnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
/** Set when a reload or local mutation lands while a read is in flight. */
let rerun = false;

function emit(next: Partial<TrackerSnapshot>) {
    snapshot = {...snapshot, ...next};
    for (const listener of listeners) listener();
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Re-reads medications, schedules and dose logs into the shared store.
 *
 * Concurrent calls share one read. A call made while a read is in flight
 * schedules one more pass, so the returned promise always settles on data
 * read *after* the call (a mutation followed by `reload()` never resolves
 * with the pre-write snapshot).
 */
export function reloadTrackerData(): Promise<void> {
    if (inFlight) {
        rerun = true;
        return inFlight;
    }
    inFlight = (async () => {
        if (!snapshot.reloading) emit({reloading: true});
        try {
            await ensureDatabase();
            do {
                rerun = false;
                const [medications, schedules, doseLogs] = await Promise.all([
                    listMedications(),
                    listSchedules(),
                    listDoseLogs(),
                ]);
                if (!rerun) emit({data: {medications, schedules, doseLogs}, phase: {phase: "ready"}});
            } while (rerun);
        } catch (error: unknown) {
            emit({phase: {phase: "error", message: errorText(error)}});
        } finally {
            inFlight = null;
            emit({reloading: false});
        }
    })();
    return inFlight;
}

/**
 * Applies an optimistic local change (the caller has already written it to
 * IndexedDB). A read that started before the write is discarded and redone.
 */
export function mutateTrackerData(update: (data: TrackerData) => TrackerData) {
    if (inFlight) rerun = true;
    emit({data: update(snapshot.data)});
}

function onVisibility() {
    // A resumed PWA (or a dose logged in another tab) must not keep showing
    // stale logs. Only after the first successful boot read.
    if (document.visibilityState === "visible" && snapshot.phase.phase === "ready") {
        void reloadTrackerData();
    }
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) document.addEventListener("visibilitychange", onVisibility);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) document.removeEventListener("visibilitychange", onVisibility);
    };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => INITIAL_SNAPSHOT;

/**
 * Client-side data source for every tracker surface (Today, Medications,
 * Schedules, Dose Log, Chart, Reminders). All of them share one in-memory
 * copy: navigating between pages renders the cached data instantly and
 * revalidates it in the background (stale-while-revalidate), and a reload
 * or optimistic update from one surface reaches every mounted one.
 *
 * The first read boots the database (migration pipeline) exactly once.
 */
export function useTrackerData(): TrackerDataState {
    const state = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

    // Revalidate on mount: writes made outside the store (import, restore,
    // wipe, the measurements page) are picked up on the next visit.
    React.useEffect(() => {
        void reloadTrackerData();
    }, []);

    return {...state, reload: reloadTrackerData};
}

/** Medications indexed by id for O(1) lookups from occurrences. */
export function medicationIndex(
    medications: Medication[]
): Map<string, Medication> {
    return new Map(medications.map((medication) => [medication.id, medication]));
}
