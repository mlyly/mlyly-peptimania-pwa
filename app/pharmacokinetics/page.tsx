import type {Metadata} from "next";

import {PageShell} from "@/components/app/page-shell";
import {PkChartDashboard} from "@/components/pharmacokinetics/pk-chart-dashboard";

export const metadata: Metadata = {
    title: "Concentration Chart",
    description:
        "Interactive pharmacokinetic concentration curves with multi-medication overlays, calendar windows and mcg/mg/IU display units.",
};

export default function PharmacokineticsPage() {
    return (
        <PageShell
            title="Concentration Chart"
            width="wide"
            description="Estimated first-order elimination curves from your logged and scheduled doses."
        >
            <PkChartDashboard/>
        </PageShell>
    );
}
