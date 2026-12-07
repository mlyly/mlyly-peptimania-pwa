import * as React from "react";

import {HomeLink} from "@/components/app/home-link";
import {HomeNav} from "@/components/app/home-nav";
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
    width?: keyof typeof WIDTH;
    /** The dashboard has no home link (it *is* home). */
    home?: boolean;
    children: React.ReactNode;
}

/**
 * Page frame shared by every route: header row (home link, title, nav),
 * optional description and the content column. Keeps widths, spacing and
 * heading levels identical across pages.
 */
export function PageShell({title, description, width = "default", home = false, children}: PageShellProps) {
    const column = cn("flex w-full flex-col", WIDTH[width]);
    return (
        <div className="flex flex-1 flex-col items-center gap-4 px-4 pb-12 sm:gap-6">
            <header className={cn(column, "gap-2 pt-2")}>
                <div className={cn("flex items-center", home ? "gap-3" : "gap-1")}>
                    {!home && <HomeLink/>}
                    <h1 className="shrink-0 text-2xl font-semibold tracking-tight">{title}</h1>
                    <HomeNav/>
                </div>
                {description && (
                    <p className="text-muted-foreground hidden max-w-2xl text-sm sm:block">{description}</p>
                )}
            </header>
            <main className={cn(column, "gap-4")}>{children}</main>
        </div>
    );
}
