import * as React from "react";
import type {LucideIcon} from "lucide-react";

import {cn} from "@/lib/utils";

export interface EmptyStateProps {
    icon: LucideIcon;
    title: React.ReactNode;
    description?: React.ReactNode;
    /** Buttons/links; laid out in a centred wrapping row. */
    actions?: React.ReactNode;
    className?: string;
}

/**
 * The one "nothing here yet" block: dashed frame, icon disc, title, a short
 * explanation and the next step. Use for empty lists and unmet
 * prerequisites so every page reads the same way.
 */
export function EmptyState({icon: Icon, title, description, actions, className}: EmptyStateProps) {
    return (
        <div
            data-slot="empty-state"
            className={cn(
                "flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center",
                className
            )}
        >
            <div className="bg-muted rounded-full border p-3">
                <Icon className="text-muted-foreground size-6" aria-hidden/>
            </div>
            <div>
                <p className="text-sm font-medium">{title}</p>
                {description && (
                    <p className="text-muted-foreground mx-auto mt-1 max-w-sm text-sm">{description}</p>
                )}
            </div>
            {actions && (
                <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
            )}
        </div>
    );
}

/** Compact variant for "no results for this search/filter". */
export function NoResults({icon: Icon, children}: { icon: LucideIcon; children: React.ReactNode }) {
    return (
        <div
            data-slot="no-results"
            className="text-muted-foreground flex items-center justify-center gap-2 rounded-xl border border-dashed py-10 text-sm"
        >
            <Icon className="size-4" aria-hidden/>
            {children}
        </div>
    );
}
