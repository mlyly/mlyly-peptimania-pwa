import * as React from "react";

import {OfflineIndicator} from "@/components/app/offline-indicator";
import {cn} from "@/lib/utils";

const WIDTH = {
    narrow: "max-w-2xl",
    default: "max-w-3xl",
    wide: "max-w-5xl",
} as const;

export interface PageShellProps {
    title: React.ReactNode;
    /** One or two sentences. Hidden on phones to keep content above the fold. */
    description?: React.ReactNode;
    /** Page-level buttons, right-aligned in the title row. */
    actions?: React.ReactNode;
    width?: keyof typeof WIDTH;
    children: React.ReactNode;
}

/**
 * Page frame shared by every route (rendered inside the layout's single
 * `<main>`, so it uses plain divs to avoid duplicate landmarks): title row (with offline indicator and
 * optional actions), optional description and the content column. Global
 * navigation lives in `AppNav` (root layout), so pages only declare content.
 */
export function PageShell({title, description, actions, width = "default", children}: PageShellProps) {
    const column = cn("flex w-full flex-col", WIDTH[width]);
    return (
        <div className="flex flex-1 flex-col items-center gap-4 px-4 pt-4 pb-8 sm:gap-6 lg:pt-6">
            <div className={cn(column, "gap-1.5")}>
                <div className="flex min-h-9 items-center gap-2">
                    <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{title}</h1>
                    <OfflineIndicator/>
                    {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
                </div>
                {description && (
                    <p className="text-muted-foreground hidden max-w-2xl text-sm sm:block">{description}</p>
                )}
            </div>
            <div className={cn(column, "gap-4")}>{children}</div>
        </div>
    );
}
