import {PageShell} from "@/components/app/page-shell";
import {DashboardChecklist} from "@/components/scheduling/dashboard-checklist";
import {NotificationDueBanner} from "@/components/notifications/due-banner";

export default function Home() {
    return (
        <PageShell
            title="Peptimania"
            home
            description="A privacy-first peptide & medication tracker. Everything runs in your browser and keeps working offline."
        >
            <NotificationDueBanner/>
            {/* Live "Today's Doses" checklist (Quick Log) — the dashboard's
                working module. Boots the local DB itself. */}
            <DashboardChecklist manageHref="/schedules"/>
        </PageShell>
    );
}
