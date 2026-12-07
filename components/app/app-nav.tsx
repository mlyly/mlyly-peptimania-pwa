"use client";

import * as React from "react";
import Link from "next/link";
import {usePathname, useRouter} from "next/navigation";
import {
    Activity,
    BellRing,
    CalendarCheck2,
    ChartSpline,
    ClipboardList,
    House,
    type LucideIcon,
    Menu,
    Pill,
    Plus,
    Settings,
} from "lucide-react";

import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {requestUrlIntent} from "@/components/app/use-url-intent";
import {cn} from "@/lib/utils";

interface NavItem {
    href: string;
    label: string;
    icon: LucideIcon;
}

const TODAY: NavItem = {href: "/", label: "Today", icon: House};
const SCHEDULES: NavItem = {href: "/schedules", label: "Schedules", icon: CalendarCheck2};
const MEDICATIONS: NavItem = {href: "/medications", label: "Medications", icon: Pill};
const DOSE_LOG: NavItem = {href: "/dose-logs", label: "Dose Log", icon: ClipboardList};
const CHART: NavItem = {href: "/pharmacokinetics", label: "Chart", icon: ChartSpline};
const METRICS: NavItem = {href: "/measurements", label: "Metrics", icon: Activity};
const REMINDERS: NavItem = {href: "/notifications", label: "Reminders", icon: BellRing};
const SETTINGS: NavItem = {href: "/settings", label: "Settings", icon: Settings};

/** Desktop top bar: every module, in workflow order. */
const ALL_ITEMS = [TODAY, SCHEDULES, MEDICATIONS, DOSE_LOG, CHART, METRICS, REMINDERS, SETTINGS];

/** Phone tab bar: Today · Medications · [Log] · Chart · More. */
const TAB_ITEMS = [TODAY, MEDICATIONS, CHART];
const MORE_ITEMS = [SCHEDULES, DOSE_LOG, METRICS, REMINDERS, SETTINGS];

const DOSE_LOG_INTENT = "new";

function isActive(pathname: string, href: string): boolean {
    return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * App-wide navigation, rendered once by the root layout.
 *
 *  - lg+: sticky top bar with the brand and every module; the current page
 *    is highlighted (`aria-current="page"`).
 *  - below lg: fixed bottom tab bar (thumb reach) with a central "Log"
 *    action that opens the dose form on the Dose Log page, and a "More"
 *    sheet for the remaining modules.
 */
export function AppNav() {
    const pathname = usePathname();
    const router = useRouter();
    const [moreOpen, setMoreOpen] = React.useState(false);

    const logDose = React.useCallback(() => {
        if (pathname === DOSE_LOG.href) requestUrlIntent(DOSE_LOG_INTENT);
        else router.push(`${DOSE_LOG.href}?${DOSE_LOG_INTENT}=1`);
    }, [pathname, router]);

    const moreActive = MORE_ITEMS.some((item) => isActive(pathname, item.href));

    return (
        <>
            {/* Desktop top bar */}
            <header className="bg-background/85 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-40 hidden border-b backdrop-blur lg:block">
                <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-6 px-4">
                    <Link href="/" className="text-base font-semibold tracking-tight">
                        Peptimania
                    </Link>
                    <nav aria-label="Main" className="flex min-w-0 flex-1 items-center gap-0.5">
                        {ALL_ITEMS.map(({href, label, icon: Icon}) => {
                            const active = isActive(pathname, href);
                            return (
                                <Link
                                    key={href}
                                    href={href}
                                    aria-current={active ? "page" : undefined}
                                    className={cn(
                                        "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors",
                                        active
                                            ? "bg-accent text-foreground"
                                            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                                    )}
                                >
                                    <Icon className="size-4" aria-hidden/>
                                    {label}
                                </Link>
                            );
                        })}
                    </nav>
                </div>
            </header>

            {/* Phone/tablet bottom tab bar */}
            <nav
                aria-label="Main"
                className="bg-background/95 supports-[backdrop-filter]:bg-background/85 fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur lg:hidden"
                style={{paddingBottom: "env(safe-area-inset-bottom)"}}
            >
                <ul className="mx-auto grid h-16 max-w-md grid-cols-5 items-stretch">
                    <TabLink item={TAB_ITEMS[0]} active={isActive(pathname, TAB_ITEMS[0].href)}/>
                    <TabLink item={TAB_ITEMS[1]} active={isActive(pathname, TAB_ITEMS[1].href)}/>
                    <li className="flex items-center justify-center">
                        <button
                            type="button"
                            onClick={logDose}
                            aria-label="Log a dose"
                            className="bg-primary text-primary-foreground focus-visible:ring-ring/50 flex size-12 items-center justify-center rounded-full shadow-md transition-transform outline-none focus-visible:ring-[3px] active:scale-95"
                        >
                            <Plus className="size-6" aria-hidden/>
                        </button>
                    </li>
                    <TabLink item={TAB_ITEMS[2]} active={isActive(pathname, TAB_ITEMS[2].href)}/>
                    <li className="flex">
                        <button
                            type="button"
                            onClick={() => setMoreOpen(true)}
                            aria-haspopup="dialog"
                            aria-expanded={moreOpen}
                            className={tabClass(moreActive)}
                        >
                            <Menu className="size-5" aria-hidden/>
                            More
                        </button>
                    </li>
                </ul>
            </nav>

            <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>More</DialogTitle>
                        <DialogDescription className="sr-only">Other sections of the app</DialogDescription>
                    </DialogHeader>
                    <ul className="grid grid-cols-3 gap-2">
                        {MORE_ITEMS.map(({href, label, icon: Icon}) => {
                            const active = isActive(pathname, href);
                            return (
                                <li key={href}>
                                    <Link
                                        href={href}
                                        onClick={() => setMoreOpen(false)}
                                        aria-current={active ? "page" : undefined}
                                        className={cn(
                                            "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-medium transition-colors",
                                            active
                                                ? "border-primary/40 bg-accent text-foreground"
                                                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                                        )}
                                    >
                                        <Icon className="size-5" aria-hidden/>
                                        {label}
                                    </Link>
                                </li>
                            );
                        })}
                    </ul>
                </DialogContent>
            </Dialog>
        </>
    );
}

function tabClass(active: boolean): string {
    return cn(
        "flex flex-1 flex-col items-center justify-center gap-0.5 text-2xs font-medium transition-colors outline-none focus-visible:bg-accent",
        active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
    );
}

function TabLink({item, active}: { item: NavItem; active: boolean }) {
    const Icon = item.icon;
    return (
        <li className="flex">
            <Link href={item.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                <Icon className={cn("size-5", active && "stroke-[2.25]")} aria-hidden/>
                {item.label}
            </Link>
        </li>
    );
}
