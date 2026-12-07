import type {Metadata} from "next";
import {Suspense} from "react";

import {PageShell} from "@/components/app/page-shell";
import {NotificationCentre} from "@/components/notifications/notification-centre";
import {Card, CardContent, CardHeader} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";

export const metadata: Metadata = {
    title: "Reminders",
    description:
        "Due and upcoming doses with one-tap logging, 15-minute snooze and per-occurrence skip. Local-only; background delivery is optional.",
};

function CentreSkeleton() {
    return (
        <Card aria-busy="true">
            <CardHeader className="gap-2">
                <Skeleton className="h-5 w-40"/>
                <Skeleton className="h-3 w-64"/>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
                <Skeleton className="h-16 w-full rounded-lg"/>
                <Skeleton className="h-16 w-full rounded-lg"/>
            </CardContent>
        </Card>
    );
}

export default function NotificationsPage() {
    return (
        <PageShell
            title="Reminders"
            description="What is due now — log it, snooze it for 15 minutes or skip this occurrence."
        >
            <Suspense fallback={<CentreSkeleton/>}>
                <NotificationCentre/>
            </Suspense>
        </PageShell>
    );
}
