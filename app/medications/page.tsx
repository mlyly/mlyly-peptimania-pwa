import type {Metadata} from "next";

import {PageShell} from "@/components/app/page-shell";
import {MedicationsManager} from "@/components/medications/medications-manager";

export const metadata: Metadata = {
    title: "Medications",
    description:
        "Manage medications, peptides and supplements — inventory, low-stock alerts, reconstitutions and schedule-linked dose volumes.",
};

export default function MedicationsPage() {
    return (
        <PageShell
            title="Medications"
            description="Stock, low-stock alerts and how much to draw for each scheduled dose."
        >
            <MedicationsManager/>
        </PageShell>
    );
}
