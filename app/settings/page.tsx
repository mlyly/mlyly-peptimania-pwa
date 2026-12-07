import type {Metadata} from "next";

import {PageShell} from "@/components/app/page-shell";
import {StorageStatus} from "@/components/app/storage-status";
import {AboutCard} from "@/components/settings/about-card";
import {AppearanceSettings} from "@/components/settings/appearance-settings";
import {ChartSettings} from "@/components/settings/chart-settings";
import {DataManagement} from "@/components/settings/data-management";
import {NotificationSettings} from "@/components/settings/notification-settings";

export const metadata: Metadata = {
    title: "Settings",
    description:
        "Privacy and data management — export, import or wipe all locally stored data. Local-only by default; optional notifications are the only server-assisted feature.",
};

export default function SettingsPage() {
    return (
        <PageShell
            title="Settings"
            width="narrow"
            description="Your data lives only in this browser. Nothing leaves your device unless you enable the optional notification relay."
        >
            <StorageStatus/>
            <AppearanceSettings/>
            <ChartSettings/>
            <NotificationSettings/>
            <DataManagement/>
            <AboutCard/>
        </PageShell>
    );
}
