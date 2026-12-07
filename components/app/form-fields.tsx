"use client";

import * as React from "react";
import {TriangleAlert} from "lucide-react";

import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import type {DoseUnit} from "@/lib/db/types";
import {DOSE_UNITS, doseUnitLabel} from "@/lib/medications/constants";
import {cn} from "@/lib/utils";

/**
 * Numeric text input with a unit suffix drawn inside the field ("hours",
 * "mg", "$"). Defaults to the decimal keypad on phones and tabular digits.
 * Everything except `unit`/`wrapperClassName` goes to the <input>, so it can
 * sit directly inside `<FormControl>` (id, aria-*, ref, field props).
 */
export function UnitInput({
                              unit,
                              wrapperClassName,
                              className,
                              inputMode = "decimal",
                              ...props
                          }: React.ComponentProps<"input"> & {
    unit: React.ReactNode;
    wrapperClassName?: string;
}) {
    return (
        <div className={cn("relative", wrapperClassName)}>
            <Input
                inputMode={inputMode}
                autoComplete="off"
                className={cn("pr-14 tabular-nums", className)}
                {...props}
            />
            <span
                aria-hidden
                className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs tabular-nums"
            >
                {unit}
            </span>
        </div>
    );
}

/**
 * Dose-unit picker (mg, mcg, IU, mL, pcs) shared by every dose form.
 * Spread the remaining trigger props (id, aria-*) from `<FormControl>`.
 */
export function UnitSelect({
                               value,
                               onValueChange,
                               units = DOSE_UNITS,
                               disabled,
                               ...triggerProps
                           }: {
    value: DoseUnit | undefined;
    onValueChange: (value: DoseUnit) => void;
    units?: readonly DoseUnit[];
    disabled?: boolean;
} & Omit<React.ComponentProps<typeof SelectTrigger>, "onChange">) {
    return (
        <Select value={value} onValueChange={(next) => onValueChange(next as DoseUnit)} disabled={disabled}>
            <SelectTrigger className="w-full" {...triggerProps}>
                <SelectValue/>
            </SelectTrigger>
            <SelectContent>
                {units.map((unit) => (
                    <SelectItem key={unit} value={unit}>
                        {doseUnitLabel(unit)}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/**
 * Submit-level error under a form (a failed save, not a field rule).
 * Announced by screen readers as it appears.
 */
export function FormError({message}: { message: string | null | undefined }) {
    if (!message) return null;
    return (
        <p role="alert" className="text-destructive flex items-start gap-1.5 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden/>
            {message}
        </p>
    );
}

/** Uniform message from anything a save can throw. */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
