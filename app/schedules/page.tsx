import type {Metadata} from "next";
import {Suspense} from "react";

import {PageShell} from "@/components/app/page-shell";
import {SchedulesManager} from "@/components/scheduling/schedules-manager";
import {Skeleton} from "@/components/ui/skeleton";

export const metadata: Metadata = {
    title: "Schedules",
    description:
        "Dose schedules with daily, weekly and custom-interval frequencies — check off today's doses, browse the calendar agenda, and manage recurring doses.",
};

export default function SchedulesPage() {
    return (
        <PageShell
            title="Schedules"
            description="How often and when to take each medication — check off today’s doses or browse the calendar."
        >
            {/*
                Suspense is required: the manager reads `?date=` via
                useSearchParams, which is client-side rendered (Next 16).
                The shell above stays in the initial HTML.
            */}
            <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl"/>}>
                <SchedulesManager/>
            </Suspense>
        </PageShell>
    );
}
