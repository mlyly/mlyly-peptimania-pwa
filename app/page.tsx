import {PageShell} from "@/components/app/page-shell";
import {Dashboard} from "@/components/dashboard/dashboard";

export default function Home() {
    return (
        <PageShell
            title="Today"
            description="A privacy-first peptide & medication tracker. Everything runs in your browser and keeps working offline."
        >
            <Dashboard/>
        </PageShell>
    );
}
