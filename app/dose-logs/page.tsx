import type {Metadata} from "next";

import {PageShell} from "@/components/app/page-shell";
import {DoseLogsManager} from "@/components/dose-logs/dose-logs-manager";

export const metadata: Metadata = {
    title: "Dose Log",
    description:
        "Every dose you've recorded — scheduled check-offs and one-offs — with times, amounts, sites and notes, in a day-grouped history.",
};

export default function DoseLogsPage() {
    return (
        <PageShell
            title="Dose Log"
            description="Every dose you’ve recorded — search, filter, edit or delete any entry."
        >
            <DoseLogsManager/>
        </PageShell>
    );
}
