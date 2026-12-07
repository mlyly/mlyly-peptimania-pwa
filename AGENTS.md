# AGENTS.md - Peptide & Medication Tracker (PWA)

## Project Overview

A privacy-first, offline-capable Progressive Web Application (PWA) built with Next.js, React, and Tailwind CSS / shadcn
components. The application tracks medications/peptides, inventory, scheduling, dose logs, pharmacokinetic concentration
models, reconstitutions, and customizable body metrics.

All application data resides strictly in browser local storage (e.g., IndexedDB / LocalStorage). No data is transmitted
to external servers. The only exception is the optional, explicitly opted-in Web Push relay (see §4.4), which stores
push endpoints and reminder timestamps in a server-side SQLite file — never medication history.

---

## 1. Tech Stack & Architecture

- **Framework**: Next.js (App Router, server build — `next start`). The app is local-first but no longer a static
  export, because the optional notification relay runs as a route handler in the same deployment.
  NOTE: This is NOT the Next.js you know, breaking changes — APIs, conventions, and file structure may all
  differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/`
  (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root)
  before writing any code. Heed deprecation notices.
- **UI & Components**: React, Tailwind CSS, shadcn/ui (Radix UI primitives), Lucide React icons
- **State & Storage**: IndexedDB (via `idb` or `Dexie.js`) for local persistence; LocalStorage for lightweight user
  preferences.
- **Charts**: Recharts or Chart.js for concentration decay curves and metrics tracking.
- **PWA & Offline**: `next-pwa` or custom Service Worker with Cache Storage API.
- **Form Handling**: React Hook Form + Zod schema validation.

---

## 2. Privacy & Data Management

### 2.1 Storage Policy

- **Local Only**: Zero server calls or external API dependencies for storing user data.
- **Data Export**: JSON file export with version metadata and payload checksum.
- **Data Import**: File reader validation with migration checks before database replacement/merging.
  After older payloads are promoted (`upSnapshot`), every record is checked by
  `lib/db/import-validation.ts` (types strict, values lenient, unknown fields kept); any problem
  rejects the whole file before anything is written.
- **Automatic backups** (`lib/db/backups.ts`): a snapshot is stored in the `backups` store before a
  schema migration (`pre-migration`, labelled with the *pre*-upgrade version) and before a
  replace-mode import or restore (`pre-import`); the newest 5 of each kind are kept. Settings →
  Automatic backups lists them for download, restore (fully validated, itself undoable) or
  deletion. Backups are local only and never exported.

### 2.2 Schema Migration System

To handle future app updates without breaking user data:

- Database must maintain a `schema_version` integer in storage metadata.
- Implement an explicit migration pipeline:
  ```ts
  type Migration = {
    version: number;
    up: (db: IDBPDatabase) => Promise<void>;
  };
  ```
- On initial load, execute `runMigrations(currentVersion, latestVersion)` sequentially.

---

## 3. Data Schema Specifications

### 3.1 Medication & Inventory

> **v2:** types are granular (`peptide`/`injection`/`pill`/`liquid`/`supplement`/`other`),
> dose units include `mL`, and the v1 → v2 migration (see `lib/db/migrations.ts`) remaps the
> legacy generic `"medication"` type to `"pill"`, preserving an automatic pre-migration backup.
>
> **v6:** the single aggregate inventory becomes a list of purchase/delivery lots.
> Each lot stores containers on hand, content per container, order/delivery dates, vendor,
> COA links and notes. Totals are always derived from the lots; the v5 → v6 migration folds
> the legacy inventory into one synthetic lot.
>
> **v7:** each lot gains an optional `pricePerContainer` (USD per vial/container,
> not per content unit). Lot value = `vialCount × pricePerContainer`; medication value = the
> sum of priced lots (unpriced lots are excluded). Additive, so the v6 → v7 migration is a
> no-op.
>
> **v8:** a new `settings` store holds application-configuration
> entries — one `{key, value}` row per toggleable feature setting (chart time
> range, chart display unit, hidden medications on the concentration chart,
> per-table list page sizes, notification opt-in/consent and reminder
> preferences)
> plus the `legal.termsAcceptedAt` acknowledgement record shown by the startup
> Terms gate (re-confirmed every 30 days; excluded from "restore defaults").
> Value shapes are declared and validated per key by
> `lib/settings/definitions.ts`; a missing or invalid entry falls back to the
> app default, and unknown keys are ignored (forward compatible). Settings are
> part of the export/import payload (`data.settings`; absent in pre-v8
> payloads ≡ empty). Additive — the v7 → v8 migration only creates the store.

```ts
type MassUnit = "mg" | "mcg" | "IU";
type VolumeUnit = "mL";   // only converts via reconstitution
type CountUnit = "pcs";   // counts; only converts to itself
type DoseUnit = MassUnit | VolumeUnit | CountUnit;

interface InventoryLot {
  id: string; // UUID
  vialCount: number;        // containers/vials/bottles currently on hand
  contentAmount: number;    // medication amount in one container
  contentUnit: DoseUnit;    // e.g., mg, mL, pcs
  orderDate?: string;       // "YYYY-MM-DD"
  deliveryDate?: string;    // "YYYY-MM-DD"
  vendor?: string;
  pricePerContainer?: number; // USD per vial/container (v7)
  coaUrls?: string[];       // http(s) certificate-of-analysis links
  notes?: string;
}

interface Medication {
    id: string; // UUID
    name: string; // e.g., "Semaglutide", "BPC-157"
  type: "peptide" | "injection" | "pill" | "liquid" | "supplement" | "other";
  unit: DoseUnit; // primary unit for doses, inventory and thresholds

  // Reconstitution Info (peptides only; linked to active schedules for dose volumes)
    reconstitution?: {
      vialQuantity: number;      // explicit vial mass, e.g., 5 (mg)
      vialQuantityUnit: MassUnit;
      bacWaterAmountMl: number;  // e.g., 2 (ml) → concentration 2.5 mg/mL
    };

  // Inventory Tracking — totals derived from the lots
    inventory: {
      lots: InventoryLot[];
      lowStockThreshold?: number; // in `unit`
    };

    halfLifeHours?: number; // For concentration model (e.g., 168 hours for 7 days)
    notes?: string;
    createdAt: string; // ISO Date
    updatedAt: string; // ISO Date
}
```

### 3.2 Schedule & Dosing Log

> **v10:** schedules gain a `cycle` frequency — `daysOn` consecutive dosing days followed by
> `daysOff` skipped days, repeating from `startDate` (e.g. 5 days on / 2 days off). One dose is due
> on each on-day. Occurrence expansion, next-dose lookup, stock-runway averages and PK chart
> projections all derive from the same `scheduleFiresOnDay` rule.
>
> **v11:** pausing or editing a schedule no longer rewrites its past. Changes apply from the next
> dose that has not happened yet (`scheduleChangeEffectiveDate`: today, or tomorrow when today's
> dose is logged or its time has passed). Pausing records a `pauses` interval (`{from, until?}`,
> local dates, `until` exclusive); editing the dose, cadence, time, start date or medication keeps
> the old definition as a `revisions` entry (`{...definition, until}`) for the days it governed.
> Occurrences keep their `${scheduleId}@${date}` keys. A pre-v11 paused schedule (`active: false`,
> no open interval) never fires, as before. Logging a scheduled occurrence that is already logged
> (same schedule, same local day) returns the existing log instead of adding a duplicate.
>
> **v12:** a volume (`mL`) dose log records the reconstitution concentration it was drawn at
> (`mgPerMl`), and the PK model converts it with that value rather than the medication's current
> reconstitution, so re-mixing a vial at a new strength no longer rewrites past doses. The v11 → v12
> migration (and import promotion) stamps existing mL logs with the concentration current at upgrade
> time. Editing a dose log to a different medication drops its `scheduleId`/`scheduledFor` pin —
> it becomes a one-off, and the schedule's occurrence shows as not logged again.
>
> **Injection-site capture:** checking off a peptide/injection dose opens a body-map dialog
> (`components/dose-logs/injection-site-dialog.tsx`). The abdomen offers a 4 × 2 grid of
> approximate areas (each side's love handle and abdomen, upper/lower), alongside upper arms,
> upper/lower thighs and buttocks. The chosen label — e.g. "Left lower abdomen", "Right upper thigh",
> "Left buttock" — is stored verbatim in the existing free-text `injectionSite` field.
> Non-injectable types log directly, and "Skip site" leaves the field unset. Mobile shows one
> body side at a time behind a Front/Back switch; desktop shows both. Zones used by any dose in the
> last 7 days are highlighted red (`recentInjectionSites()` in `lib/scheduling/derived.ts`), and a
> legend explains the colour; selecting a zone still overrides the red with the emerald selection.
> The same map is available as a picker from the one-off dose dialog and the dose-history
> log/edit form (the latter via "Choose on body map", which fills the free-text site field).

```ts
interface Schedule {
    id: string;
    medicationId: string;
    doseAmount: number;
  unit: DoseUnit;
  frequencyType: 'daily' | 'weekly' | 'custom_interval' | 'cycle';
    intervalDays?: number; // Used if frequencyType === 'custom_interval'
  daysOn?: number;       // Used if frequencyType === 'cycle'
  daysOff?: number;      // Used if frequencyType === 'cycle'
    timeOfDay: string; // "HH:MM"
    startDate: string; // ISO Date
    active: boolean;
  pauses?: { from: string; until?: string }[];   // v11
  revisions?: (ScheduleDefinition & { until: string })[]; // v11
}

interface DoseLog {
    id: string;
    medicationId: string;
    scheduleId?: string; // Optional reference if logged from a schedule
    doseAmount: number;
  unit: DoseUnit;
    timestamp: string; // ISO Date String
  // v4: optional injection site (e.g. "Abdomen") — free text; the form
  // offers presets plus an "other" free-text field.
  injectionSite?: string;
    notes?: string;
  mgPerMl?: number; // v12: concentration an mL dose was drawn at
}
```

### 3.3 Body Measurements

> **v5:** measurement types gain an optional `valueKind`
> (`"numeric" | "blood_pressure"`; absent ≡ numeric). The two built-in
> trackers (Weight, Blood Pressure — fixed ids, not deletable, kind locked)
> are seeded idempotently by `lib/measurements/service.ts`; a BP reading is
> stored as the string `"120/80"`. Deleting a custom tracker cascades to its
> logs.

```ts
type MeasurementValueKind = "numeric" | "blood_pressure";

interface MeasurementType {
    id: string;
    name: string; // e.g., "Weight", "Blood Pressure", "Waist Circumference"
  unit: string; // e.g., "kg", "lbs", "mmHg", "cm", "%", "mmol/L", "bpm"
    isCustom: boolean;
  valueKind?: MeasurementValueKind; // v5 — drives input shape & trend series
}

interface MeasurementLog {
    id: string;
    measurementTypeId: string;
    value: number | string; // Numeric for standard measurements, string allowed for BP ("120/80")
    timestamp: string; // ISO Date
    notes?: string;
}
```

---

## 4. Key Features & Implementation Logic

### 4.1 Unit Conversions

Standardize calculation units internally to base units (`mg` or standard SI units) and convert for display:

- `1 mg = 1000 mcg`
- `IU` conversions require user-specified weight per IU when applicable, or a default 1:1 fallback warning flag.

### 4.2 Concentration Calculations (Pharmacokinetics)

- **Model**: First-order elimination single-compartment model.
- **Formula**:
  $$\text{Concentration}(t) = \sum_{i} C_i \cdot e^{-\lambda (t - t_i)}$$
  Where $\lambda = \frac{\ln(2)}{t_{1/2}}$ (half-life in hours) and $C_i$ is the dose administered at time $t_i$.
- **Calculation Data Sources**: Combine **past logged doses** (`DoseLog`) with **future projected doses** (`Schedule`)
  for continuous concentration modeling.
- **Chart Ranges**: Options for `24h`, `1W`, `2W`, `1M`, `2M`, `3M`, `6M`.

### 4.3 Reconstitution Info

- Display calculate dosage volume in syringe ticks or `mL`:
  $$\text{Dose Volume (mL)} = \frac{\text{Desired Dose}}{\text{Vial Quantity}} \times \text{BAC Water (mL)}$$
- Standard U-100 syringe visualizer context where $1\text{ mL} = 100\text{ units}$.

### 4.4 Optional Web Push relay

Background dose reminders are the only optional feature that leaves the device, and they are off until the user accepts
the versioned notification disclosure.

- **Same deployment**: the relay is implemented in `app/v1/[...path]/route.ts` and
  `lib/server/notifications/*`; there is no separate service.
- **Storage**: `node:sqlite` (`DatabaseSync`) with a single file selected by `NOTIFICATIONS_DB_PATH`
  (local default `.data/notifications.sqlite`; Dokploy uses `/data/notifications.sqlite` on a persistent volume).
  Tables:
  `push_subscriptions` and `reminders`. No medication, schedule, dose-log or measurement tables.
- **Secrets**: VAPID keys come from server env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); only the
  public key is exposed through `GET /v1/config`. The relay bearer token and the detailed-mode AES-GCM key live in the
  non-exported IndexedDB database `peptimania-notifications`; they are never part of an export and are removed by a
  wipe.
- **Content modes**: generic (default) sends only “a dose is due”. Detailed mode encrypts
  `{title, body}` in the browser and sends `{iv, ct}`; the service worker decrypts it and falls back to generic text on
  failure.
- **Delivery**: `instrumentation.ts` starts an in-process minute timer; `db.claimDueReminders` uses a `BEGIN IMMEDIATE`
  transaction plus a 5-minute `sending` lease, with `retry_at` backoff (max 5 attempts) and `404`/`410` revocation.
- **Client sync**: `lib/notifications/relay.ts` syncs a 30-day (configurable) horizon of concrete UTC instants, capped
  at
  1,000, after boot, visibility, schedule/dose-log writes, settings changes, import/replace, reconnect and
  `pushsubscriptionchange`. It is a no-op when reminders are off, consent is stale or the relay is unconfigured.
- **Notification centre**: `/notifications` lists due/upcoming/recent occurrences with Log, Snooze 15m, Skip and
  Restore;
  overrides are stored exportably in `notifications.overrides`. The dashboard shows a due/overdue banner when enabled.
- **Deployment**: Docker/Dokploy runs `npm run build` (Next build + Serwist) and `next start`; `GET /v1/health` is the
  health probe. Web Push requires HTTPS (and an installed PWA on iOS).

Full contract and operations: `docs/notifications-plan.md`. Environment template: `.env.example`.

---

## 5. UI/UX Design System

- **Style**: Modern, compact, dense data presentation. Modern dark/light mode toggle.
- **Density**: Minimal padding, clear iconography, quick inline logging buttons.
- **Dashboard Modules**:
    1. **Quick Log**: One-tap completion of scheduled doses for today.
    2. **Active Inventory**: Compact status cards with low-stock badges.
    3. **Pharmacokinetic Chart**: Toggleable overlay curves for multi-medication visual comparison.
    4. **Metrics Widget**: Quick log form and recent entries graph.

---

## 6. Development Workflow Guidelines

1. **Components First**: Maintain strict modularity using standard `shadcn/ui` primitives.
2. **Offline Testing**: Ensure service workers properly cache all app assets (`next build` + Serwist configurator).
3. **Data Protection**: Prompt confirmation on bulk operations or schema upgrades; auto-backup generation before
   migrations.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read
the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next`
package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at
`node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted
change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
