/**
 * Pure PK math kernels: profile validation, single-point evaluation and a
 * streaming curve builder.
 *
 * The curve builder is O(D + S) after the dose list is sorted (D = dose events,
 * S = sample points). Instead of re-summing every historical dose at every
 * sample, it decays the running total forward and folds in doses as their
 * timestamps are crossed. That keeps large logs cheap on the client.
 */
import type {PkDoseEvent, PkPeak, PkProfile, PkProfileResolution, ResolvedPkProfile,} from "./types";

export const MS_PER_HOUR = 3_600_000;

/**
 * Hard safety cap on the wash-out lookback (~100 years). Keeps pathological
 * half-lives from producing nonsensical timestamps while remaining far larger
 * than any clinically relevant window.
 */
export const MAX_LOOKBACK_HOURS = 24 * 366 * 100;

/** Converts a half-life (hours) to a first-order elimination rate (h⁻¹). */
export function halfLifeToRate(halfLifeHours: number): number {
    return Math.LN2 / halfLifeHours;
}

/** Converts an elimination rate (h⁻¹) to a half-life (hours). */
export function rateToHalfLife(eliminationRatePerHour: number): number {
    return Math.LN2 / eliminationRatePerHour;
}

/**
 * Validates a user-supplied profile and resolves it into the numbers used by
 * the hot loop. Returns a structured failure instead of throwing so callers
 * can skip one medication without breaking the whole chart.
 */
export function resolvePkProfile(profile: PkProfile): PkProfileResolution {
    let rate: number;

    if (profile.eliminationRatePerHour !== undefined) {
        if (
            !Number.isFinite(profile.eliminationRatePerHour) ||
            profile.eliminationRatePerHour <= 0
        ) {
            return {
                ok: false,
                code: "invalid-elimination-rate",
                message: "Elimination rate must be a positive, finite number (h⁻¹).",
            };
        }
        rate = profile.eliminationRatePerHour;
    } else if (profile.halfLifeHours !== undefined) {
        if (!Number.isFinite(profile.halfLifeHours) || profile.halfLifeHours <= 0) {
            return {
                ok: false,
                code: "invalid-half-life",
                message: "Half-life must be a positive, finite number of hours.",
            };
        }
        rate = halfLifeToRate(profile.halfLifeHours);
    } else {
        return {
            ok: false,
            code: "missing-elimination-data",
            message:
                "No half-life or elimination rate configured, so a concentration curve cannot be computed.",
        };
    }

    const bioavailability = profile.bioavailability ?? 1;
    if (
        !Number.isFinite(bioavailability) ||
        bioavailability <= 0 ||
        bioavailability > 1
    ) {
        return {
            ok: false,
            code: "invalid-bioavailability",
            message: "Bioavailability must be greater than 0 and at most 1.",
        };
    }

    if (
        profile.volumeOfDistributionL !== undefined &&
        (!Number.isFinite(profile.volumeOfDistributionL) ||
            profile.volumeOfDistributionL <= 0)
    ) {
        return {
            ok: false,
            code: "invalid-volume",
            message: "Volume of distribution must be a positive, finite number of litres.",
        };
    }

    let absorptionRatePerHour: number | undefined;
    if (profile.absorptionRatePerHour !== undefined) {
        if (
            !Number.isFinite(profile.absorptionRatePerHour) ||
            profile.absorptionRatePerHour <= 0
        ) {
            return {
                ok: false,
                code: "invalid-elimination-rate",
                message: "Absorption rate must be a positive, finite number (h⁻¹).",
            };
        }
        absorptionRatePerHour = profile.absorptionRatePerHour;
    } else if (profile.absorptionHalfLifeHours !== undefined) {
        if (
            !Number.isFinite(profile.absorptionHalfLifeHours) ||
            profile.absorptionHalfLifeHours <= 0
        ) {
            return {
                ok: false,
                code: "invalid-half-life",
                message: "Absorption half-life must be a positive, finite number of hours.",
            };
        }
        absorptionRatePerHour = halfLifeToRate(profile.absorptionHalfLifeHours);
    }

    const volume = profile.volumeOfDistributionL;
    return {
        ok: true,
        profile: {
            halfLifeHours: rateToHalfLife(rate),
            eliminationRatePerHour: rate,
            absorptionRatePerHour,
            absorptionHalfLifeHours:
                absorptionRatePerHour !== undefined
                    ? rateToHalfLife(absorptionRatePerHour)
                    : undefined,
            bioavailability,
            volumeOfDistributionL: volume,
            concentrationPerMg: bioavailability / (volume ?? 1),
            concentrationUnit: volume === undefined ? "mg-eq" : "mg/L",
        },
    };
}

/**
 * Hours of wash-out needed for a dose's remaining fraction to fall below
 * `threshold` (e.g. 1e-6 ≈ 20 half-lives), capped for numerical safety.
 */
export function lookbackHours(
    profile: ResolvedPkProfile,
    threshold = 1e-6
): number {
    const hours = Math.log(1 / threshold) / profile.eliminationRatePerHour;
    return Math.min(Number.isFinite(hours) ? hours : MAX_LOOKBACK_HOURS, MAX_LOOKBACK_HOURS);
}

/** Remaining fraction of a dose after `elapsedHours`. */
export function remainingFraction(
    profile: ResolvedPkProfile,
    elapsedHours: number
): number {
    return Math.exp(-profile.eliminationRatePerHour * Math.max(0, elapsedHours));
}

/** A single dose's contribution at an instant, in concentration units. */
export function doseContribution(
    profile: ResolvedPkProfile,
    dose: PkDoseEvent,
    atMs: number
): number {
    const elapsedHours = (atMs - dose.timestamp) / MS_PER_HOUR;
    if (elapsedHours < 0) return 0;
    if (profile.absorptionRatePerHour !== undefined) {
        const ka = profile.absorptionRatePerHour;
        const ke = profile.eliminationRatePerHour;
        if (ratesCoincide(ka, ke)) {
            // Limit of the Bateman function as ka → ke (avoids 0/0 cancellation).
            return (
                dose.amountMg *
                profile.concentrationPerMg *
                ka *
                elapsedHours *
                Math.exp(-ke * elapsedHours)
            );
        }
        return (
            (dose.amountMg *
                profile.concentrationPerMg *
                ka) /
            (ka - ke) *
            (Math.exp(-ke * elapsedHours) - Math.exp(-ka * elapsedHours))
        );
    }
    return (
        dose.amountMg *
        profile.concentrationPerMg *
        Math.exp(-profile.eliminationRatePerHour * elapsedHours)
    );
}

/**
 * Concentration at one instant: Σ dose × F/V × e^(-λ·age) over doses taken at
 * or before `atMs` (post-dose semantics for a dose exactly at that instant).
 */
export function concentrationAt(
    doses: readonly PkDoseEvent[],
    atMs: number,
    profile: ResolvedPkProfile
): number {
    const sorted = ensureSorted(doses);
    let total = 0;
    for (const dose of sorted) {
        if (dose.timestamp > atMs) break;
        total += doseContribution(profile, dose, atMs);
    }
    return total;
}

/**
 * Builds a concentration curve for arbitrary, ascending sample times.
 *
 * Doses before the first sample establish the starting residual level; each
 * subsequent sample decays the running total and adds any doses crossed since
 * the previous sample. Returns one value per sample time.
 */
export function concentrationSeries(
    doses: readonly PkDoseEvent[],
    sampleTimes: readonly number[],
    profile: ResolvedPkProfile
): number[] {
    if (sampleTimes.length === 0) return [];

    const sorted = ensureSorted(doses);
    const out = new Array<number>(sampleTimes.length);

    if (profile.absorptionRatePerHour !== undefined) {
        for (let i = 0; i < sampleTimes.length; i += 1) {
            const time = sampleTimes[i];
            if (!Number.isFinite(time)) {
                throw new RangeError("Sample times must be finite epoch milliseconds.");
            }
            let total = 0;
            for (const dose of sorted) {
                if (dose.timestamp > time) break;
                total += doseContribution(profile, dose, time);
            }
            out[i] = total;
        }
        return out;
    }

    const rate = profile.eliminationRatePerHour;

    let index = 0;
    let level = 0;
    let previous = sampleTimes[0];

    if (!Number.isFinite(previous)) {
        throw new RangeError("Sample times must be finite epoch milliseconds.");
    }

    while (index < sorted.length && sorted[index].timestamp <= previous) {
        level += doseContribution(profile, sorted[index], previous);
        index += 1;
    }
    out[0] = level;

    for (let i = 1; i < sampleTimes.length; i += 1) {
        const time = sampleTimes[i];
        if (!Number.isFinite(time)) {
            throw new RangeError("Sample times must be finite epoch milliseconds.");
        }
        if (time < previous) {
            throw new RangeError("Sample times must be sorted ascending.");
        }

        if (time > previous) {
            level *= Math.exp((-rate * (time - previous)) / MS_PER_HOUR);
        }

        while (index < sorted.length && sorted[index].timestamp <= time) {
            level += doseContribution(profile, sorted[index], time);
            index += 1;
        }

        out[i] = level;
        previous = time;
    }

    return out;
}

/**
 * Relative tolerance below which the absorption and elimination rates are
 * treated as equal. The Bateman form ka/(ka−ke)·(e^(−ke·t) − e^(−ka·t)) loses
 * all precision to cancellation as the rates converge, so the analytic limit
 * ka·t·e^(−k·t) is used instead.
 */
const RATE_COINCIDENCE_TOLERANCE = 1e-9;

function ratesCoincide(ka: number, ke: number): boolean {
    return Math.abs(ka - ke) <= RATE_COINCIDENCE_TOLERANCE * Math.max(ka, ke);
}

/**
 * Exact highest concentration in [from, to].
 *
 * Instantaneous (bolus) dosing: local maxima can only occur at dose times
 * (or at `from`), so this is O(D) and independent of chart sampling.
 *
 * First-order absorption: the curve rises after each dose, so the maximum
 * lies *between* dose instants. Within a dose-free interval the summed curve
 * collapses to A·e^(−ke·τ) − B·e^(−ka·τ), which has at most one stationary
 * point with a closed form, so the exact peak is still found in O(D).
 */
export function peakConcentration(
    doses: readonly PkDoseEvent[],
    profile: ResolvedPkProfile,
    from: number,
    to: number
): PkPeak {
    if (to < from) {
        throw new RangeError("Peak window end must not precede its start.");
    }

    if (profile.absorptionRatePerHour !== undefined) {
        return absorptionPeak(ensureSorted(doses), profile, profile.absorptionRatePerHour, from, to);
    }

    const sorted = ensureSorted(doses);
    let index = 0;
    let level = 0;

    while (index < sorted.length && sorted[index].timestamp <= from) {
        level += doseContribution(profile, sorted[index], from);
        index += 1;
    }

    let peak: PkPeak = {timestamp: from, concentration: level};
    let previous = from;

    while (index < sorted.length && sorted[index].timestamp <= to) {
        const dose = sorted[index];
        if (dose.timestamp > previous) {
            level *=
                Math.exp(
                    (-profile.eliminationRatePerHour *
                        (dose.timestamp - previous)) /
                    MS_PER_HOUR
                );
            previous = dose.timestamp;
        }
        level += dose.amountMg * profile.concentrationPerMg;
        if (level > peak.concentration) {
            peak = {timestamp: dose.timestamp, concentration: level};
        }
        index += 1;
    }

    return peak;
}

function absorptionPeak(
    sorted: readonly PkDoseEvent[],
    profile: ResolvedPkProfile,
    ka: number,
    from: number,
    to: number
): PkPeak {
    const ke = profile.eliminationRatePerHour;
    const degenerate = ratesCoincide(ka, ke);

    // Running state at instant `at`, summed over every dose taken so far:
    //  - Bateman: a = Σ c·e^(−ke·age), b = Σ c·e^(−ka·age), c = D·F/V·ka/(ka−ke); C = a − b.
    //  - ka ≈ ke: q = Σ d·e^(−ke·age), p = Σ d·age·e^(−ke·age), d = D·F/V·ka;   C = p.
    let a = 0;
    let b = 0;
    let p = 0;
    let q = 0;
    let at = from;

    const level = () => (degenerate ? p : a - b);
    const addDose = (dose: PkDoseEvent, ageHours: number) => {
        const amount = dose.amountMg * profile.concentrationPerMg * ka;
        if (degenerate) {
            const decay = Math.exp(-ke * ageHours);
            q += amount * decay;
            p += amount * ageHours * decay;
        } else {
            const coefficient = amount / (ka - ke);
            a += coefficient * Math.exp(-ke * ageHours);
            b += coefficient * Math.exp(-ka * ageHours);
        }
    };
    const advanceTo = (target: number) => {
        const hours = (target - at) / MS_PER_HOUR;
        if (hours <= 0) return;
        if (degenerate) {
            const decay = Math.exp(-ke * hours);
            p = (p + q * hours) * decay;
            q *= decay;
        } else {
            a *= Math.exp(-ke * hours);
            b *= Math.exp(-ka * hours);
        }
        at = target;
    };

    let index = 0;
    while (index < sorted.length && sorted[index].timestamp <= from) {
        addDose(sorted[index], (from - sorted[index].timestamp) / MS_PER_HOUR);
        index += 1;
    }

    let peak: PkPeak = {timestamp: from, concentration: level()};
    const consider = (timestamp: number, concentration: number) => {
        if (concentration > peak.concentration) peak = {timestamp, concentration};
    };

    /** Checks the interior stationary point of (at, end), then moves to `end`. */
    const scanUntil = (end: number) => {
        const spanHours = (end - at) / MS_PER_HOUR;
        if (spanHours <= 0) return;
        let tau: number | null = null;
        if (degenerate) {
            if (q > 0) tau = 1 / ke - p / q;
        } else if (a !== 0) {
            const ratio = (ka * b) / (ke * a);
            if (ratio > 0 && Number.isFinite(ratio)) tau = Math.log(ratio) / (ka - ke);
        }
        if (tau !== null && tau > 0 && tau < spanHours) {
            const value = degenerate
                ? Math.exp(-ke * tau) * (p + q * tau)
                : a * Math.exp(-ke * tau) - b * Math.exp(-ka * tau);
            consider(at + Math.round(tau * MS_PER_HOUR), value);
        }
        advanceTo(end);
        consider(end, level());
    };

    while (index < sorted.length && sorted[index].timestamp <= to) {
        const dose = sorted[index];
        scanUntil(dose.timestamp);
        // A dose contributes nothing at its own instant (it has not been absorbed yet).
        addDose(dose, 0);
        index += 1;
    }
    scanUntil(to);

    return peak;
}

/**
 * Sorts a copy only when the input is out of order, so the engine's already
 * sorted arrays are passed straight through without an allocation.
 */
export function ensureSorted(doses: readonly PkDoseEvent[]): readonly PkDoseEvent[] {
    for (let i = 1; i < doses.length; i += 1) {
        if (doses[i - 1].timestamp > doses[i].timestamp) {
            return [...doses].sort(
                (a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id)
            );
        }
    }
    return doses;
}
