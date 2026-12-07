import type {Metadata} from "next";

import {PageShell} from "@/components/app/page-shell";
import {MeasurementsManager} from "@/components/measurements/measurements-manager";

export const metadata: Metadata = {
    title: "Body Metrics",
    description:
        "Track weight, blood pressure and any custom measurement — trend charts, history logs and quick add/delete, all stored locally.",
};

export default function MeasurementsPage() {
    return (
        <PageShell
            title="Body Metrics"
            description="Weight, blood pressure and any custom tracker, with trend charts and history."
        >
            <MeasurementsManager/>
        </PageShell>
    );
}
