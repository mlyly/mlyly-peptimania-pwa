"use client";

import {CircleAlert} from "lucide-react";

import {Button} from "@/components/ui/button";

/**
 * The one error block for a failed initial load. The Settings → Storage card
 * carries the full database diagnosis; this only says what failed and offers
 * a retry (a full reload by default — a failed database boot cannot be
 * retried in place).
 */
export function LoadError({
                              what,
                              message,
                              onRetry,
                          }: {
    /** e.g. "Medications" → "Medications could not be loaded". */
    what: string;
    message: string;
    onRetry?: () => void;
}) {
    return (
        <div
            role="alert"
            className="border-destructive/40 bg-destructive/5 flex flex-wrap items-start gap-3 rounded-xl border p-4 text-sm"
        >
            <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden/>
            <div className="min-w-0 flex-1">
                <p className="text-destructive font-medium">{what} could not be loaded</p>
                <p className="text-muted-foreground mt-0.5 break-words text-xs">{message}</p>
            </div>
            <Button
                size="sm"
                variant="outline"
                onClick={onRetry ?? (() => window.location.reload())}
            >
                Retry
            </Button>
        </div>
    );
}
